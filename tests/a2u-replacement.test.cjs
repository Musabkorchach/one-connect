const {test}=require("node:test");
const assert=require("node:assert/strict");
const ts=require("typescript");
const source=require("node:fs").readFileSync(require("node:path").join(__dirname,
  "../components/connect/a2u-replacement-consent.tsx"),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,
  module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;

for(const locale of ["ar","en","fr"])test("explicit replacement consent "+locale,async()=>{
  const text=await import("../lib/pi-testnet-a2u-invitation.mjs");
  const values=[],calls=[],out={};
  let index=0;
  const react={
    useState(value){const i=index++; if(!(i in values))values[i]=value;return [values[i],x=>{values[i]=x}];},
    useRef(value){const i=index++;return values[i]??={current:value};},
  };
  const jsx=(type,props)=>({type,props});
  const pi={authenticate:async scopes=>{calls.push(scopes);return {accessToken:"fixture",user:{uid:"synthetic"}};}};
  const mock=async(url,options)=>{
    calls.push({url,body:JSON.parse(options.body)});
    return Response.json({match:"012345",until:Date.now()+100000});
  };
  new Function("require","exports","Pi","fetch",js)(key=>({
    react,"react/jsx-runtime":{jsx,jsxs:jsx},"./ui":{Button:"button"},
    "@/lib/pi-testnet-a2u-invitation.mjs":text,"@/lib/pi-testnet-a2u-consent.mjs":{registrationEndpoint:"/register"},
  })[key],out,pi,mock);
  function render(){index=0;return out.ReplacementConsent({origin:"https://fixture.invalid",locale});}
  const tree=render();
  const [input,label,button]=tree.props.children[1].props.children;
  assert.equal(label.props.children.at(-1),text.statements[locale]);
  const box=label.props.children[0].props.ref;
  input.props.ref.current={value:"fixture-code"};
  box.current={checked:false};
  button.props.onClick();
  assert.equal(calls.length,0);
  box.current.checked=true;
  button.props.onClick();
  button.props.onClick();
  for(let i=0;i<100&&!values[2];i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0],[]);
  assert.equal(calls[1].url,"https://fixture.invalid/register/replacement");
  assert.equal(calls[1].body.accept,true);
  assert.equal(calls[1].body.language,locale);
  assert.equal(calls[1].body.uid,undefined);
  assert.equal(input.props.ref.current.value,"");
  assert.equal(box.current.checked,false);
  const displayed=JSON.stringify(render());
  assert.ok(displayed.includes("012345"));
  assert.ok(!displayed.includes("fixture")&&!displayed.includes("synthetic"));
});
