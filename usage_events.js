const UsageEvents = (() => {
  const ping = typeof module === "undefined" ? UsagePing : require("./usage_ping.js");
  const lessonEvents = new Set(["lesson_open","bookmark","quiz_start","quiz_answer","quiz_set_open","quiz_set_completed"]);
  const basicEvents = new Set(["tab_open","evidence_open","search","chat_open","chat_question","lang_switch","dark_mode"]);
  const reasons = new Map([
    ["Sai lệch số liệu / Guideline","accuracy"],["Thiếu phiên bản đối chiếu","coverage"],
    ["Lỗi hiển thị / Dịch thuật","display"],["Đề xuất cải tiến sản phẩm","product"]
  ]);

  function create({storage,random,request = ping.rpc,now = () => new Date(),
    later = setTimeout,cancel = clearTimeout} = {}) {
    let queue = [], day, timer, voteChain = Promise.resolve();
    const enabled = () => ping.enabled(storage);
    const clear = () => { cancel(timer); timer = undefined; queue = []; };
    async function send(name, params, keepalive = false) {
      try {
        const p_browser_id = ping.browserId(storage,random);
        const result = await request(name,{p_browser_id,...params},{keepalive});
        return result.ok && (await result.json()).ok === true;
      } catch (_) { return false; }
    }
    function flush() {
      const events = queue;
      clear();
      if (events.length && enabled()) {
        void send("record_events",{p_day:day,p_events:events},true);
      }
    }
    function record(event,{lesson,tab,value = 1} = {}) {
      if (!enabled()) { clear(); return; }
      if (!lessonEvents.has(event) && !basicEvents.has(event)) return;
      const row = {event,value:value === 0 ? 0 : 1};
      if (lessonEvents.has(event)) {
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(lesson?.id || "")) return;
        row.lesson_id = lesson.id;
        const pillar = Number(lesson.pillar_id);
        if (Number.isInteger(pillar) && pillar >= 1 && pillar <= 10) row.pillar = pillar;
      } else if (event === "tab_open") {
        if (tab !== "home" && tab !== "quiz") return;
        row.tab = tab;
      }
      const nextDay = ping.day(now());
      if (day !== nextDay) flush();
      day = nextDay;
      queue.push(row);
      if (queue.length === 20) flush();
      else if (timer === undefined) timer = later(flush,4000);
    }
    return {record,flush,clear,
      vote(lesson, vote) {
        voteChain = voteChain.then(() => send("record_vote",{p_lesson_id:lesson,p_vote:vote}));
        return voteChain;
      },
      report(lesson,reason,message,lang) {
        return send("submit_feedback",{p_lesson_id:lesson,p_reason:reasons.get(reason),p_message:message,p_lang:lang});
      }
    };
  }

  function mount(checkbox) {
    if (!ping.onPages(location)) return;
    let storage;
    try { storage = localStorage; } catch (_) { return; }
    const events = create({storage,random:bytes => crypto.getRandomValues(bytes)});
    checkbox.addEventListener("change", () => { if (checkbox.checked) events.clear(); });
    window.addEventListener("storage", event => {
      if (event.key === ping.consent || event.key === null) events.clear();
    });
    // Beacon cannot set the Supabase apikey header; flush with keepalive instead.
    window.addEventListener("pagehide",events.flush);
    document.addEventListener("visibilitychange", () => { if (document.hidden) events.flush(); });
    globalThis.dlhUsageEvents = events;
  }

  return {create,mount};
})();

if (typeof module !== "undefined") module.exports = UsageEvents;
