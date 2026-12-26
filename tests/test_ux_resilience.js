const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const offlineSource = fs.readFileSync(path.join(root, "offline.js"), "utf8");
const ciWorkflow = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");

// 1. CDN scripts deferred & marked pinned; device_profile.js stays synchronous
assert.match(html, /<link rel="preconnect" href="https:\/\/cdn\.jsdelivr\.net" crossorigin>/);
assert.match(html, /<script defer src="https:\/\/cdn\.jsdelivr\.net\/npm\/katex@0\.16\.9\/dist\/katex\.min\.js"><\/script>/);
assert.match(html, /<script defer src="https:\/\/cdn\.jsdelivr\.net\/npm\/katex@0\.16\.9\/dist\/contrib\/auto-render\.min\.js"><\/script>/);
assert.match(html, /<script defer src="https:\/\/cdn\.jsdelivr\.net\/npm\/marked@12\.0\.2\/marked\.min\.js"><\/script>/);
assert.match(html, /<script src="device_profile\.js"><\/script>/);
assert.doesNotMatch(html, /<script[^>]*\bdefer\b[^>]*src="device_profile\.js"/);

// 2. Accessibility & scroll-progress CSS / HTML hooks
assert.match(html, /<a href="#readingConsole" class="skip-link" id="skipToContentLink">/);
assert.match(html, /<nav class="nav-right" id="primaryNav" aria-label="/);
assert.match(html, /<div id="readingProgressBar" class="reading-progress-bar" aria-hidden="true"><\/div>/);
assert.match(html, /@supports\s*\(animation-timeline:\s*scroll\(\)\)/);
assert.match(html, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

// 3. Safe offline markdown fallback
const escapeMatch = html.match(/    function escapeHtml\(str\) \{[\s\S]*?\n    \}/);
const fallbackMatch = html.match(/    function renderFallbackMarkdown\(md\) \{[\s\S]*?\n    \}/);
assert.ok(escapeMatch, "escapeHtml not found in index.html");
assert.ok(fallbackMatch, "renderFallbackMarkdown not found in index.html");

const mdContext = vm.createContext({});
vm.runInContext(`${escapeMatch[0]}\n${fallbackMatch[0]}\nthis.renderFallbackMarkdown = renderFallbackMarkdown;`, mdContext);
const renderFallbackMarkdown = mdContext.renderFallbackMarkdown;

const sampleMd = [
  "# Top Heading",
  "## Sub Heading",
  "> Clinical note line 1",
  "> line 2",
  "",
  "- **Bold** item with *italic* and `code *raw*`",
  "- [PubMed](https://pubmed.ncbi.nlm.nih.gov/12345678/)",
  "- [Bad](javascript:alert(1))",
  "",
  "1. First step",
  "2. Second step",
  "",
  "---",
  "<script>alert('xss')</script>",
].join("\n");

const rendered = renderFallbackMarkdown(sampleMd);
assert.match(rendered, /<h2>Top Heading<\/h2>/);
assert.match(rendered, /<h2>Sub Heading<\/h2>/);
assert.match(rendered, /<blockquote>Clinical note line 1<br>line 2<\/blockquote>/);
assert.match(rendered, /<ul>[\s\S]*<strong>Bold<\/strong> item with <em>italic<\/em> and <code>code \*raw\*<\/code>/);
assert.ok(rendered.includes("<code>code *raw*</code>"), "inline code should remain untouched by italic parsing");
assert.ok(rendered.includes('<a href="https://pubmed.ncbi.nlm.nih.gov/12345678/" target="_blank" rel="noopener noreferrer">PubMed</a>'));
assert.ok(!rendered.includes("javascript:"), "javascript: links must be rejected");
assert.match(rendered, /<li>Bad<\/li>/);
assert.match(rendered, /<ol>[\s\S]*<li>First step<\/li>[\s\S]*<li>Second step<\/li>[\s\S]*<\/ol>/);
assert.ok(rendered.includes("<hr>"));
assert.ok(!rendered.includes("<script>"), "raw script tags must be escaped");
assert.ok(rendered.includes("&lt;script&gt;"));

// 4. Service worker (offline.js) timeout + background cache refresh
async function runSwTests() {
  assert.match(offlineSource, /const CACHE = "daily-learning-heart-shell-v5";/);

  function createSwHarness({ cachedBody = null, fetchImpl }) {
    const handlers = {};
    const store = new Map();
    const origin = "https://example.test";
    const scope = `${origin}/daily-learning-heart/`;
    const homeUrl = `${scope}index.html`;
    if (cachedBody !== null) {
      store.set(homeUrl, { body: cachedBody, ok: true, clone() { return { ...this }; } });
    }
    const cacheObj = {
      async match(key) { return store.get(key); },
      async put(key, resp) { store.set(key, resp); },
      async addAll() {},
    };
    const sandbox = {
      URL,
      Map,
      Set,
      Promise,
      setTimeout,
      clearTimeout,
      caches: {
        async open() { return cacheObj; },
        async keys() { return []; },
        async delete() { return true; },
      },
      fetch: fetchImpl,
      self: {
        registration: { scope },
        location: { origin },
        clients: { claim: async () => {} },
        addEventListener(type, fn) { handlers[type] = fn; },
      },
    };
    vm.runInNewContext(offlineSource, sandbox);

    async function dispatchFetch(url = homeUrl) {
      let respondedWith;
      const waitUntilPromises = [];
      const event = {
        request: { method: "GET", url },
        respondWith(promise) { respondedWith = promise; },
        waitUntil(promise) { waitUntilPromises.push(promise); },
      };
      handlers.fetch(event);
      const response = await respondedWith;
      return { response, waitUntilPromises, store };
    }

    return { dispatchFetch, homeUrl, store };
  }

  // 4a. Fast network returns fresh response and updates cache
  {
    const h = createSwHarness({
      cachedBody: "old",
      fetchImpl: async () => ({ body: "fresh", ok: true, clone() { return { ...this }; } }),
    });
    const res = await h.dispatchFetch();
    assert.equal(res.response.body, "fresh");
    assert.equal(res.store.get(h.homeUrl).body, "fresh");
  }

  // 4b. Network rejection falls back to cached copy
  {
    const h = createSwHarness({
      cachedBody: "cached-offline",
      fetchImpl: async () => { throw new Error("network down"); },
    });
    const res = await h.dispatchFetch();
    assert.equal(res.response.body, "cached-offline");
  }

  // 4c. Slow network past timeout returns cached copy immediately and updates cache via waitUntil
  {
    let resolveSlowFetch;
    const fastSwSource = offlineSource.replace("const NETWORK_TIMEOUT_MS = 3500;", "const NETWORK_TIMEOUT_MS = 30;");
    const handlers = {};
    const store = new Map();
    const origin = "https://example.test";
    const scope = `${origin}/daily-learning-heart/`;
    const homeUrl = `${scope}index.html`;
    store.set(homeUrl, { body: "stale-fast", ok: true, clone() { return { ...this }; } });
    const cacheObj = {
      async match(key) { return store.get(key); },
      async put(key, resp) { store.set(key, resp); },
      async addAll() {},
    };
    vm.runInNewContext(fastSwSource, {
      URL, Map, Set, Promise, setTimeout, clearTimeout,
      caches: { async open() { return cacheObj; }, async keys() { return []; }, async delete() { return true; } },
      fetch: () => new Promise(resolve => { resolveSlowFetch = resolve; }),
      self: {
        registration: { scope },
        location: { origin },
        clients: { claim: async () => {} },
        addEventListener(type, fn) { handlers[type] = fn; },
      },
    });
    let respondedWith;
    const waitUntilPromises = [];
    handlers.fetch({
      request: { method: "GET", url: homeUrl },
      respondWith(p) { respondedWith = p; },
      waitUntil(p) { waitUntilPromises.push(p); },
    });
    const response = await respondedWith;
    assert.equal(response.body, "stale-fast");
    assert.equal(waitUntilPromises.length, 1, "slow network must be tracked with event.waitUntil");
    resolveSlowFetch({ body: "updated-late", ok: true, clone() { return { ...this }; } });
    await Promise.all(waitUntilPromises);
    assert.equal(store.get(homeUrl).body, "updated-late", "cache must refresh in background once slow fetch resolves");
  }
}

// 5. CI workflow covers Python, Node, and lesson validation
assert.match(ciWorkflow, /unittest discover -s tests/);
assert.match(ciWorkflow, /tests\/\*\.js/);
assert.match(ciWorkflow, /pipeline\.validate_lesson/);

// 6. Legacy retired AI-quiz UI and Groq quiz copy are removed from index.html
for (const retired of ["btnNewQuizSet", "labelNewQuizSet", "newQuizStatus", "AI (Groq) soạn", "AI-written (Groq)"]) {
  assert.equal(html.includes(retired), false, `index.html must not contain retired AI-quiz marker: ${retired}`);
}

runSwTests().then(() => {
  console.log("UX & resilience tests: OK");
}).catch(err => {
  console.error(err);
  process.exit(1);
});
