const assert = require("node:assert/strict");
const {create} = require("../usage_ping.js");

async function main() {
  const state = new Map();
  const requests = [];
  let current = new Date("2026-11-28T16:59:00Z"), connected = true, ok = true;
  const storage = {getItem:key => state.get(key),setItem:(key,value) => state.set(key,value)};
  const config = {
    url:"https://mock.supabase.co/rest/v1/rpc/record_ping", key:"sb_publishable_mock", storage, online:() => connected,
    random:bytes => bytes.fill(10), now:() => current,
    fetcher:async (url,request) => { requests.push({url,...request}); return {ok:true,json:async () => ({ok})}; }
  };
  assert.equal(create({...config,key:""}),null);
  assert.equal(create({...config,url:"https://other.example/exec"}),null);
  const usage = create(config);
  assert.equal(usage.enabled(),true);
  connected = false;
  await usage.ping();
  assert.equal(requests.length,0);
  connected = true;
  await Promise.all([usage.ping(),usage.ping()]);
  await usage.ping();
  assert.equal(requests.length,1);
  assert.equal(requests[0].url,config.url);
  assert.equal(requests[0].method,"POST");
  assert.deepEqual(requests[0].headers,{
    "Content-Type":"application/json",apikey:config.key,Authorization:`Bearer ${config.key}`
  });
  assert.deepEqual(JSON.parse(requests[0].body),{browser_id:"0a".repeat(16),day:"2026-11-28"});
  assert.equal(requests[0].credentials,"omit");
  assert.equal(requests[0].redirect,"error");
  assert.equal(requests[0].referrerPolicy,"no-referrer");
  current = new Date("2026-11-28T17:00:00Z");
  ok = false;
  await usage.ping();
  await usage.ping();
  assert.equal(requests.length,2);
  assert.equal(state.get("dlh-usage-last-day"),"2026-11-28");
  current = new Date("2026-11-28T17:02:00Z");
  ok = true;
  await usage.ping();
  assert.equal(requests.length,3);
  assert.equal(state.get("dlh-usage-last-day"),"2026-11-29");
  assert.equal(JSON.parse(requests[2].body).browser_id,JSON.parse(requests[0].body).browser_id);
  usage.setEnabled(false);
  assert.equal(state.get("dlh-usage-consent"),"no");
  current = new Date("2026-11-29T17:02:00Z");
  await usage.ping();
  assert.equal(requests.length,3);
  const reopened = create(config);
  assert.equal(reopened.enabled(),false);
  await reopened.ping();
  assert.equal(requests.length,3);
  reopened.setEnabled(true);
  assert.equal(reopened.enabled(),true);
  assert.equal(requests.length,4);
  console.log("usage ping tests passed");
}
main().catch(error => {console.error(error); process.exitCode = 1;});
