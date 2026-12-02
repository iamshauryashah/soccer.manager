const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('public/online-boot.js','utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function browser(respond,legacy=null){
 const nodes={},listeners={},calls=[],scripts=[],stored=new Map(legacy?[['touchline-online-profile',JSON.stringify(legacy)]]:[]);let reloads=0;
 const node=s=>nodes[s]??={innerHTML:'',textContent:'',value:'',disabled:false,open:false,children:[],appendChild(v){this.children.push(v)},showModal(){this.open=true},close(){this.open=false}};
 const ctx={console,location:{reload(){reloads++}},CustomEvent:class{constructor(type){this.type=type}},localStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)},sessionStorage:{getItem(){return null},removeItem(){}},document:{querySelector:node,createElement:()=>node('created-'+Math.random()),body:{appendChild:s=>scripts.push(s)}},addEventListener:(type,fn)=>{listeners[type]=fn},dispatchEvent:e=>{listeners[e.type]?.(e)},fetch:async(path,options)=>{calls.push({path,options});return respond(path,options)}};
 ctx.window=ctx;vm.createContext(ctx);vm.runInContext(source,ctx);return{ctx,nodes,calls,scripts,stored,listeners,reloads:()=>reloads};
}
(async()=>{
 // Guests are offered the common login; no join mutation happens during a visit.
 const guest=browser(()=>Response.json({error:'Log in to create or manage a club.'},{status:401}));await tick();assert.match(guest.nodes['#modal'].innerHTML,/Log in \/ sign up/);assert.equal(guest.scripts.length,0);assert.ok(!guest.calls.some(c=>c.options.method==='POST'));let opened=false;guest.listeners['shaurya:auth-open']=()=>{opened=true};guest.nodes['#club-login'].onclick();assert.ok(opened);assert.equal(guest.nodes['#modal'].open,false);
 // A different computer needs only its session cookie. Its sole club resumes,
 // with neither a saved key nor an Authorization header.
 const snap={revision:1,world:{code:'WORLD'},state:{clubs:[{name:'Club A'}],division:3}};
 const signed=browser(path=>Response.json(path==='/api/account/clubs'?{clubs:[{code:'WORLD',name:'Club A',division:3}]}:snap));await tick();await tick();assert.equal(signed.scripts.length,1);assert.match(signed.scripts[0].src,/account-clubs-14/);assert.equal(signed.ctx.onlineProfile.code,'WORLD');assert.ok(!signed.ctx.onlineProfile.key);assert.ok(signed.calls.every(c=>c.options.credentials==='same-origin'&&!c.options.headers.Authorization));
 signed.listeners['shaurya:auth-changed']({detail:{user:null}});assert.equal(signed.reloads(),1);assert.equal(signed.ctx.onlineProfile,null);assert.equal(signed.ctx.onlineSnapshot,null);
 // No club: creation is explicit and sends only its name, then receives no key.
 const fresh=browser((path,options)=>Response.json(path==='/api/account/clubs'?{clubs:[]}:snap));await tick();assert.equal(fresh.scripts.length,0);fresh.nodes['#world-code'].value='world';fresh.ctx.document.querySelector('#new-club-name').value='Club A';await fresh.nodes['#join-world'].onclick();assert.equal(fresh.scripts.length,1);const join=fresh.calls.find(c=>c.path.endsWith('/join'));assert.deepEqual(JSON.parse(join.options.body),{clubName:'Club A'});assert.ok(!fresh.stored.has('touchline-online-profile'));
 // An old profile is removed only after a successful authenticated link.
 const profile={code:'WORLD',key:'a'.repeat(64)};
 const restored=browser(path=>Response.json(path==='/api/account/clubs'?{clubs:[]}:snap),profile);await tick();await tick();assert.ok(restored.calls.some(c=>c.path.endsWith('/claim')));assert.ok(!restored.stored.has('touchline-online-profile'));assert.equal(restored.scripts.length,1);
 const failed=browser(path=>path==='/api/account/clubs'?Response.json({clubs:[]}):Response.json({error:'Unavailable'},{status:503}),profile);await tick();await tick();assert.ok(failed.stored.has('touchline-online-profile'));assert.equal(failed.scripts.length,0);
 // Responses started before an account change cannot boot the previous squad.
 let resolve;const delayed=browser(()=>new Promise(r=>resolve=r));delayed.listeners['shaurya:auth-changed']({detail:{user:null}});resolve(Response.json({clubs:[]}));await tick();assert.equal(delayed.scripts.length,0);
 const html=fs.readFileSync('public/index.html','utf8');for(const script of ['auth.shauryaswebsites.com/widget.js','navigation.shauryaswebsites.com/launcher.js','feedback.shauryaswebsites.com/widget.js'])assert.equal(html.split(script).length-1,1);assert.match(html,/lead your club to Soccer Championship Glory/);
 console.log('PASS: guest common-login prompt, cross-device resume without keys, explicit creation, one-time legacy profile migration, error preservation, logout clearing and shared widgets/tagline.');
})().catch(error=>{console.error(error);process.exit(1)});
