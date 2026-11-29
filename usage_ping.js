const UsagePing = (() => {
  const endpoint = "";
  const consent = "dlh-usage-consent";
  const identity = "dlh-usage-identity";
  const lastDay = "dlh-usage-last-day";
  const dateFormat = new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Ho_Chi_Minh"});

  function create({url = endpoint, storage, online, random, fetcher, now = () => new Date(), locks} = {}) {
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) return null;
    let inFlight = false;
    let nextAttempt = 0;
    const allowed = () => {
      try { return storage.getItem(consent) === "yes"; }
      catch (_) { return false; }
    };
    const send = async () => {
      const instant = now();
      if (!allowed() || !online() || instant.getTime() < nextAttempt) return;
      const date = dateFormat.format(instant);
      if (storage.getItem(lastDay) === date) return;
      let id = storage.getItem(identity);
      if (!/^[0-9a-f]{32}$/.test(id || "")) {
        id = Array.from(random(new Uint8Array(16)), byte => byte.toString(16).padStart(2,"0")).join("");
        storage.setItem(identity,id);
      }
      nextAttempt = instant.getTime() + 60000;
      const response = await fetcher(url,{
        method:"POST", headers:{"Content-Type":"text/plain"}, body:JSON.stringify({id,date}),
        redirect:"follow", credentials:"omit", referrerPolicy:"no-referrer", signal:AbortSignal.timeout(8000)
      });
      if (response.ok && (await response.json()).ok === true && allowed()) storage.setItem(lastDay,date);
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
      allowed,ping,
      setConsent(value) {
        try { storage.setItem(consent,value ? "yes" : "no"); }
        catch (_) { return; }
        if (value) void ping();
      }
    };
  }

  function mount(checkbox) {
    if (!endpoint || location.origin !== "https://ledinhduy281.github.io" ||
        !/^\/daily-learning-heart\/(?:index\.html)?$/.test(location.pathname)) return;
    let storage;
    try { storage = window.localStorage; } catch (_) { return; }
    const usage = create({
      storage, online:() => navigator.onLine, random:bytes => crypto.getRandomValues(bytes),
      fetcher:(...args) => fetch(...args), locks:navigator.locks
    });
    if (!usage) return;
    checkbox.closest("label").hidden = false;
    checkbox.checked = usage.allowed();
    checkbox.addEventListener("change", () => { usage.setConsent(checkbox.checked); checkbox.checked = usage.allowed(); });
    window.addEventListener("online",usage.ping);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) { checkbox.checked = usage.allowed(); void usage.ping(); }
    });
    if (!document.hidden) void usage.ping();
  }
  return {create,mount};
})();

if (typeof module !== "undefined") module.exports = UsagePing;
