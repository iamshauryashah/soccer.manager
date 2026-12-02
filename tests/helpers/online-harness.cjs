const assert=require('node:assert/strict');
exports.harness=async function(){const {default:worker,LeagueWorld,TransferMarket}=await import('../../src/worker.js');
class Storage{constructor(){this.map=new Map();this.alarm=null;}async get(k){return structuredClone(this.map.get(k));}async transaction(fn){const copy=new Map(this.map);await fn({put:async(k,v)=>{assert.ok(Buffer.byteLength(String(v))<128*1024);copy.set(k,structuredClone(v));},delete:async k=>copy.delete(k)});this.map=copy;}async setAlarm(t){this.alarm=t;}async deleteAlarm(){this.alarm=null;}}
const worlds=new Map(),stores=new Map(),tasks=new Set(),marketStorage=new Storage(),clock={now:Date.now()};let market;
const context=storage=>({storage,blockConcurrencyWhile:fn=>fn(),waitUntil(p){tasks.add(p);p.then(()=>tasks.delete(p),()=>tasks.delete(p));}});
const getWorld=code=>{if(!worlds.has(code)){const storage=stores.get(code)||new Storage();stores.set(code,storage);worlds.set(code,new LeagueWorld(context(storage),env));}return worlds.get(code);};
const getMarket=()=>{if(!market){market=new TransferMarket(context(marketStorage),env);market.now=()=>clock.now;}return market;};
let allowAutoReady=true;const identities=new Map();let nextAccount=1;
const env={AUTH_SERVICE:{fetch:async request=>new URL(request.url).pathname==='/api/me'?Response.json(identities.get(request.headers.get('Cookie'))||null):Response.json({allowed:allowAutoReady})},LEAGUE_WORLDS:{idFromName:x=>x,get:code=>({fetch:r=>getWorld(code).fetch(r)})},TRANSFER_MARKET:{idFromName:x=>x,get:()=>({fetch:r=>getMarket().fetch(r)})}};
async function accountApi(user,code,endpoint,body,extraHeaders={}){
 const cookie=user?'session='+user.id:'';if(user)identities.set(cookie,user);
 const path=code?'/api/worlds/'+code+'/'+endpoint:endpoint;
 const response=await worker.fetch(new Request('https://game.test'+path,{method:body?'POST':'GET',headers:{...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...extraHeaders},...(body?{body:JSON.stringify(body)}:{})}),env);
 return{status:response.status,data:await response.json()};
}
// Test-only handles represent simulated logged-in users in the existing game suites.
const handles=new Map();
async function api(code,endpoint,key,body,origin){
 let user=handles.get(key);if(endpoint==='join')user={id:'test-account-'+nextAccount++,email:'player'+nextAccount+'@example.test'};
 const result=await accountApi(user,code,endpoint,body,origin?{Origin:origin}:{});
 if(endpoint==='join'&&result.status===201){const handle=crypto.randomUUID();handles.set(handle,user);result.data.managerKey=handle;}return result;
}
async function state(code,key){const r=await api(code,'state',key);assert.equal(r.status,200,JSON.stringify(r.data));return r.data;}
async function action(code,key,action,args={},snapshot){const s=snapshot||await state(code,key);return api(code,'action',key,{action,args,season:s.state.season,round:s.state.round});}
async function join(code,name){const r=await api(code,'join',null,{clubName:name});assert.equal(r.status,201,JSON.stringify(r.data));return r.data.managerKey;}
async function flush(){for(let i=0;i<20;i++){if(tasks.size)await Promise.all([...tasks]);await getMarket().flushOutbox();if(!tasks.size&&!getMarket().data.outbox.length)break;}}
return{api,accountApi,userFor:key=>handles.get(key),state,action,join,flush,clock,env,setAutoReadyAccess:value=>{allowAutoReady=value;},world:getWorld,market:getMarket,storage:code=>stores.get(code),async restartWorld(code){worlds.delete(code);const actor=getWorld(code);await actor.loaded;return actor;},async restartMarket(){market=null;const actor=getMarket();await actor.loaded;return actor;}};
};

