const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

test("standalone lookup requests no scopes, transmits only a token and displays only a number", async () => {
  const page = readFileSync(join(__dirname,"../public/identify-recipient.html"),"utf8");
  const script = page.split("<script>")[1].split("</script>")[0];
  const check = {}, result = {}, events = {}, calls = [];
  let recipient = 3, onResponse;
  const location = { origin:"https://one-connect-git-develop-musabkorchachs-projects.vercel.app" };
  vm.runInNewContext(script, {
    location, window:{addEventListener:(event,fn)=>{events[event]=fn;}},
    document:{getElementById:id=>({check,result})[id]},
    Pi:{init:async()=>{},authenticate:async scopes=>{
      calls.push(Array.from(scopes));
      return {accessToken:"fixture",user:{uid:"ignore"}};
    }},
    fetch:async (url,options)=>{
      calls.push([url,options.method,JSON.parse(options.body)]);
      onResponse?.();
      return Response.json({recipient,ignored:"private"});
    }
  });
  assert.equal(calls.length,0);
  await check.onclick();
  assert.equal(result.textContent,"3");
  assert.deepEqual(calls,[[],["https://oneconnect-a2u-owner-pilot-testnet.onrender.com/api/pi-testnet/a2u/registration/identify","POST",{accessToken:"fixture"}]]);
  events.pagehide();
  assert.equal(result.textContent,"");
  onResponse=events.pagehide;
  await check.onclick();
  assert.equal(result.textContent,"");
  assert.equal(check.disabled,false);
  onResponse=undefined;
  recipient=6;
  await check.onclick();
  assert.equal(result.textContent,"تعذّر التحقق");
  assert.equal(calls.length,6);
  location.origin="https://wrong.invalid";
  await check.onclick();
  assert.equal(calls.length,6);
});
