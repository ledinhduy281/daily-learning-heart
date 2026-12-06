const UsagePing = (() => {
  const endpoint = "https://cwaelsjhjortmdkcwuvd.supabase.co/rest/v1/rpc/record_ping";
  const publishableKey = "sb_publishable_-H9GoQNm4dQrAorrlrIN4w_j-4lsUer";
  const consent = "dlh-usage-consent";
  const identity = "dlh-usage-identity";
  const lastDay = "dlh-usage-last-day";
  const dateFormat = new Intl.DateTimeFormat("en",{timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"});

  function day(instant) {
    const parts = Object.fromEntries(dateFormat.formatToParts(instant).map(({type,value}) => [type,value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function browserId(storage, random) {
    let id = storage.getItem(identity);
    if (!/^[0-9a-f]{32}$/.test(id || "")) {
      id = Array.from(random(new Uint8Array(16)), byte => byte.toString(16).padStart(2,"0")).join("");
      storage.setItem(identity,id);
    }
    return id;
  }

  function onPages(page) {
    return page.origin === "https://ledinhduy281.github.io" && /^\/daily-learning-heart\/(?:index\.html)?$/.test(page.pathname);
  }

  function enabled(storage) {
    try { return storage.getItem(consent) !== "no"; }
    catch (_) { return false; }
  }

  function rpc(name, params, {url = endpoint, key = publishableKey, fetcher = fetch, keepalive = false} = {}) {
    return fetcher(url.replace(/record_ping$/,name),{
      method:"POST", headers:{"Content-Type":"application/json",apikey:key,Authorization:`Bearer ${key}`},
      body:JSON.stringify(params), keepalive,
      redirect:"error", credentials:"omit", referrerPolicy:"no-referrer",
      ...(keepalive ? {} : {signal:AbortSignal.timeout(8000)})
    });
  }

  function create({url = endpoint, key = publishableKey, storage, online, random, fetcher, now = () => new Date(), locks} = {}) {
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/rest\/v1\/rpc\/record_ping$/.test(url) || !key) return null;
    let inFlight = false;
    let nextAttempt = 0;
    const send = async () => {
      const instant = now();
      if (!enabled(storage) || !online() || instant.getTime() < nextAttempt) return;
      const date = day(instant);
      if (storage.getItem(lastDay) === date) return;
      const id = browserId(storage,random);
      nextAttempt = instant.getTime() + 60000;
      const response = await rpc("record_ping",{browser_id:id,day:date},{url,key,fetcher});
      if (response.ok && (await response.json()).ok === true) storage.setItem(lastDay,date);
    };
    const ping = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        if (locks) await locks.request("dlh-usage-ping",send);
        else await send();
      } catch (_) {
      } finally {
        inFlight = false;
      }
    };
    return {
      enabled:() => enabled(storage),ping,
      setEnabled(value) {
        try { storage.setItem(consent,value ? "yes" : "no"); }
        catch (_) { return; }
        if (value) void ping();
      }
    };
  }

  function mount(checkbox) {
    if (!endpoint || !onPages(location)) return;
    let storage;
    try { storage = window.localStorage; } catch (_) { return; }
    const usage = create({
      storage, online:() => navigator.onLine, random:bytes => crypto.getRandomValues(bytes),
      fetcher:(...args) => fetch(...args), locks:navigator.locks
    });
    if (!usage) return;
    checkbox.closest("label").hidden = false;
    checkbox.checked = !usage.enabled();
    checkbox.addEventListener("change", () => { usage.setEnabled(!checkbox.checked); checkbox.checked = !usage.enabled(); });
    window.addEventListener("online",usage.ping);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) { checkbox.checked = !usage.enabled(); void usage.ping(); }
    });
    if (!document.hidden) void usage.ping();
  }
  return {create,mount,onPages,enabled,browserId,day,rpc,consent};
})();

if (typeof module !== "undefined") module.exports = UsagePing;
