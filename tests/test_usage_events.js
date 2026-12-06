const assert = require("node:assert/strict");
const {create} = require("../usage_events.js");
const ping = require("../usage_ping.js");

async function main() {
  const data = new Map(), calls = [];
  const storage = {getItem:key => data.get(key),setItem:(key,value) => data.set(key,value)};
  let current = new Date("2026-11-28T16:59Z");
  const events = create({storage,random:bytes => bytes.fill(42),now:() => current,
    request:async (name,params,options) => {
      calls.push({name,params,options});
      return {ok:true,json:async () => ({ok:true})};
    }});
  const lesson = {id:"lesson-1",pillar_id:3,sync:"private"};
  events.record("lesson_open",{lesson,value:0});
  events.record("search",{query:"private"});
  events.record("chat_question",{message:"private"});
  events.record("tab_open",{tab:"unknown"});
  events.record("not_allowlisted");
  current = new Date("2026-11-28T17:01Z");
  events.record("quiz_answer",{lesson,value:1});
  assert.deepEqual(calls[0],{name:"record_events",params:{p_browser_id:"2a".repeat(16),p_day:"2026-11-28",
    p_events:[{event:"lesson_open",value:0,lesson_id:"lesson-1",pillar:3},{event:"search",value:1},{event:"chat_question",value:1}]},
    options:{keepalive:true}});
  for (let i = 0; i < 19; i++) events.record("chat_open");
  assert.equal(calls[1].params.p_events.length,20);
  assert.equal(calls[1].params.p_day,"2026-11-29");
  events.record("tab_open",{tab:"quiz"});
  storage.setItem(ping.consent,"no");
  events.flush();
  events.record("quiz_set_completed",{lesson});
  assert.equal(calls.length,2);
  await Promise.all([events.vote(lesson.id,1),events.vote(lesson.id,-1),events.vote(lesson.id,0)]);
  assert.deepEqual(calls.slice(2).map(c => c.params.p_vote),[1,-1,0]);
  assert.equal(await events.report(lesson.id,"Đề xuất cải tiến sản phẩm","Use larger text","en"),true);
  assert.deepEqual(calls.at(-1).params,{p_browser_id:"2a".repeat(16),p_lesson_id:"lesson-1",p_reason:"product",p_message:"Use larger text",p_lang:"en"});
  const feedback = create({storage,request:(name,params,options) => ping.rpc(name,params,{
    ...options,url:"https://mock.supabase.co/rest/v1/rpc/record_ping",key:"sb_publishable_mock",
    fetcher:async (_url,request) => {
      assert.equal(request.keepalive,true);
      assert.ok(request.signal instanceof AbortSignal);
      return {ok:true,json:async () => ({ok:true})};
    }
  })});
  assert.equal(await feedback.vote(lesson.id,1),true);
  assert.equal(await feedback.report(lesson.id,"Đề xuất cải tiến sản phẩm","Use larger text","en"),true);
  assert.ok(calls.every(c => c.params.p_browser_id === ping.browserId(storage)));
  const offline = create({storage,request:async () => { throw new Error("offline"); }});
  assert.equal(await offline.vote(lesson.id,1),false);
  console.log("Usage event batches, privacy, opt-out and explicit feedback passed");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
