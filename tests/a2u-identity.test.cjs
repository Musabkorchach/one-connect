const fs=require('fs'),ts=require('typescript'),assert=require('node:assert/strict')
const {test}=require('node:test')
const code=fs.readFileSync(require('node:path').join(__dirname,'../components/connect/a2u-testnet-consent.tsx'),'utf8')+'\nexport { A2uRegistration };'
const js=ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
for(const language of ['ar','en','fr']) for(const mode of ['fresh','reload','denied']) {
test('registration '+language+' '+mode, async()=>{
 const api=await import('../lib/pi-registration.mjs')
 const store=[],effects=[];let n=0,saved=mode==='reload',calls=0,receipt=false
 const hooks={useState(v){let i=n++;if(!(i in store))store[i]=v;return [store[i],x=>store[i]=x]},useRef(v){let i=n++;return store[i]??={current:v}},useEffect(f){let i=n++;if(!store[i]){store[i]=true;effects.push(f)}}}
 const out={},pi={authenticate:async scopes=>{if(scopes.length){assert.deepEqual(scopes,['username','payments','wallet_address']);calls++}return {accessToken:'fake',user:{uid:'fake-user'}}}}
 const mock=async (url,options)=>{
 if(url.endsWith('/verify')) {const body=JSON.parse(options.body);assert.ok(body.accountProof);receipt=body.receipt==='a'.repeat(48);return Response.json({sessionToken:'session'})}
 if(url.endsWith('/diagnostics'))return Response.json({consent:'CONSENT_SAVED',payments:saved?'PAYMENTS_GRANTED':'PAYMENTS_NOT_VERIFIED',walletAddressPermission:saved?'GRANTED':'NOT_VERIFIED',wallet:'WALLET_ADDRESS_UNAVAILABLE',registration:'REGISTRATION_INCOMPLETE',identityVerified:receipt&&saved,handoffAvailable:false})
 assert.ok(url.endsWith('/identity'));if(mode==='denied')return Response.json({state:'wallet_scope_missing'},{status:422})
 saved=true;return Response.json({state:'RECIPIENT_IDENTITY_AND_CONSENT_VERIFIED',receipt:'a'.repeat(48),flags:{IDENTITY_REGISTRATION_VERIFIED:true,WALLET_BINDING_VERIFIED:false,WALLET_NETWORK_VERIFIED:false,CONSENT_VERIFIED:true,RECIPIENT_UID_VERIFIED:true,USERNAME_PERMISSION_GRANTED:true,PAYMENTS_PERMISSION_GRANTED:true,WALLET_PERMISSION_GRANTED:true,EXECUTION_AUTHORIZED:false,PAYMENT_DESTINATION_VERIFIED:false}})
 }
 const jsx=(type,props)=>({type,props})
 new Function('require','exports','Pi','fetch',js)(name=>({'react':hooks,'react/jsx-runtime':{jsx,jsxs:jsx},'./ui':{Button:'button'},'@/lib/pi-registration.mjs':api,'@/lib/pi-testnet-a2u-consent.mjs':{registrationEndpoint:'/register'},'@/lib/api-client':{}})[name],out,pi,mock)
 function render(){n=0;return out.A2uRegistration({language,apiOrigin:'https://mock.invalid'})}
 render();effects.forEach(f=>f());for(let wait=0;wait<100&&store.includes('checking');wait++)await new Promise(r=>setTimeout(r,10))
 let tree=render()
 if(mode!=='reload'){const b=tree.props.children.find(x=>x?.type==='button');assert.ok(b);b.props.onClick();for(let wait=0;wait<100&&store.includes('checking');wait++)await new Promise(r=>setTimeout(r,10));tree=render()}
 const text=JSON.stringify(tree)
 const success={ar:'تم تأكيد هويتك وموافقتك',en:'Your identity and consent',fr:'Votre identité et votre consentement'}
 assert.equal(text.includes(success[language]),mode==='fresh')
 assert.equal(calls,mode==='reload'?0:1)
 if(mode==='reload')assert.ok(tree.props.children.some(x=>x?.type==='button'))
 if(mode==='denied')assert.ok(store.includes('wallet_scope_missing'))
 assert.equal(receipt,mode==='fresh')
})
}
