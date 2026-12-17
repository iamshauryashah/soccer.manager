import { pageAccess } from './page-access.js';
import {assignedClubs,assignmentFor,clubDescriptor,migrateAssignedClub,isReservedClub,pendingAssignment,reservedName} from './account-clubs.js';
import {createGame} from './engine.js';
export {TransferMarket} from './market.js';
import {fail,cleanClubName,nameKey,newWorld,memberDivision,project,storeCareer,newIds,refreshMarkets,snapshot as baseSnapshot,advanceRound,actions,marketCall} from './world.js';
import {expireOffers,offersFor,squadView,directOfferAction} from './direct-offers.js';
import {removeManagedClub,applyRequestedCleanup} from './club-deletion.js';
function snapshot(world,manager){const result=baseSnapshot(world,manager);result.world.directOffers=offersFor(world,manager);return result;}
const DAY=86400000;
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
async function readBody(request){const reader=request.body?.getReader();if(!reader)throw fail(400,'Request body required.');let text='',bytes=0;const decoder=new TextDecoder();while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2048){await reader.cancel();throw fail(413,'Request too large.');}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();let body;try{body=JSON.parse(text);}catch{throw fail(400,'Invalid request.');}if(!body||typeof body!=='object'||Array.isArray(body))throw fail(400,'Invalid request.');return body;}
async function digest(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(n=>n.toString(16).padStart(2,'0')).join('');}
export class LeagueWorld{
 constructor(ctx,env){this.ctx=ctx;this.env=env;this.world=null;this.parts=0;this.queue=Promise.resolve();this.now=()=>Date.now();this.loaded=ctx.blockConcurrencyWhile(async()=>{this.parts=await ctx.storage.get('parts')||0;if(this.parts){let text='';for(let i=0;i<this.parts;i++)text+=await ctx.storage.get('part:'+i);this.world=JSON.parse(text);if(this.world.catalogVersion!==2){await refreshMarkets(this.world,this.env);this.world.revision++;await this.persist();}}this.committed=structuredClone(this.world);});}
 async persist(){const text=JSON.stringify(this.world),parts=Math.ceil(text.length/24000),old=this.parts;await this.ctx.storage.transaction(async tx=>{for(let i=0;i<parts;i++)await tx.put('part:'+i,text.slice(i*24000,(i+1)*24000));await tx.put('parts',parts);for(let i=parts;i<old;i++)await tx.delete('part:'+i);});this.parts=parts;this.committed=structuredClone(this.world);const alarms=[];if(this.world.deadline)alarms.push(this.world.deadline);if(this.world.pendingSales?.length||this.world.pendingOwnership?.length||this.world.pendingClosures?.length)alarms.push(this.now()+5000);for(const manager of this.world.managers){const a=manager.autoReady;if(a?.enabled&&!manager.ready&&a.nextAt)alarms.push(a.nextAt);}if(alarms.length)await this.ctx.storage.setAlarm(Math.min(...alarms));else await this.ctx.storage.deleteAlarm();}
 async fetch(request){const task=this.queue.then(async()=>{await this.loaded;try{await this.flushClosures();await this.flushOwnership();await this.flushSales();await this.requestedCleanup();await this.advanceIfExpired();await this.processAutoReady();return await this.handle(request);}catch(e){this.world=structuredClone(this.committed);return reply({error:e.status?e.message:'The league could not save that action. Try again.'},e.status||503);}});this.queue=task.then(()=>{},()=>{});return task;}
 async advanceIfExpired(){if(this.world?.deadline&&this.now()>=this.world.deadline){try{await this.advanceWorld();this.world.revision++;await this.persist();}catch(e){this.world=structuredClone(this.committed);throw e;}}}
 async alarm(){const task=this.queue.then(async()=>{await this.loaded;try{await this.flushClosures();await this.flushOwnership();await this.flushSales();await this.requestedCleanup();await this.advanceIfExpired();await this.processAutoReady();}catch(e){this.world=structuredClone(this.committed);throw e;}});this.queue=task.then(()=>{},()=>{});return task;}
 async advanceWorld(){
  await advanceRound(this.world,this.env);
  for(const manager of this.world.managers){if(manager.autoReady?.enabled){manager.autoReady.nextAt=this.world.round<38?this.now()+manager.autoReady.minutes*60000:null;manager.autoReady.message=this.world.round===38?'Paused at season end. Start the next season to resume.':null;}}
 }
 async processAutoReady(){
  const world=this.world;if(!world||world.round===38)return;
  const due=world.managers.filter(m=>m.autoReady?.enabled&&!m.ready&&m.autoReady.nextAt&&m.autoReady.nextAt<=this.now());if(!due.length)return;
  for(const manager of due){
   const game=createGame({initialState:project(world,manager)});if(!game.validLineup())game.autoPick();
   manager.autoReady.nextAt=null;
   if(!game.validLineup()){manager.autoReady.enabled=false;manager.autoReady.message='Paused: select a valid starting XI, then enable Auto-ready again.';continue;}
   storeCareer(world,manager,game);manager.ready=true;manager.autoReady.message=null;
  }
  if(world.managers.every(m=>m.ready))await this.advanceWorld();
  else if(world.managers.some(m=>m.ready)&&!world.deadline)world.deadline=this.now()+DAY;
  world.revision++;await this.persist();
 }
 async requestedCleanup(){if(applyRequestedCleanup(this.world,this.now())){this.world.revision++;await this.persist();await this.flushClosures();}}
 async flushClosures(){
  if(!this.world?.pendingClosures?.length)return;
  for(const closure of [...this.world.pendingClosures]){try{await marketCall(this.env,'close-manager',closure);}catch{continue;}this.world.pendingClosures=this.world.pendingClosures.filter(c=>c.manager!==closure.manager);this.world.revision++;await this.persist();}
  if(this.world.pendingClosures.length)await this.persist();
 }
 async deleteClub(manager,args){
  const world=this.world,division=memberDivision(world,manager.clubId),club=world.leagues[division].find(c=>c.id===manager.clubId);
  if(args.confirmName!==club.name)throw fail(400,'Type your club name exactly to confirm deletion.');
  if(world.pendingSales?.some(s=>s.manager===manager.id)||world.pendingOwnership?.some(t=>t.from===manager.id||t.to===manager.id))throw fail(409,'A player transfer is still being confirmed. Try deleting the club again shortly.');
  const replacement=removeManagedClub(world,manager,this.now());
  world.revision++;await this.persist();await this.flushClosures();return{deleted:true,replacement};
 }
 async flushOwnership(){
  if(!this.world?.pendingOwnership?.length)return;
  for(const transfer of [...this.world.pendingOwnership]){try{await marketCall(this.env,'reassign',transfer);}catch{continue;}this.world.pendingOwnership=this.world.pendingOwnership.filter(p=>p.dealId!==transfer.dealId);this.world.revision++;await this.persist();}
  if(this.world.pendingOwnership.length)await this.persist();
 }
 async flushSales(){
  if(!this.world?.pendingSales?.length)return;
  for(const sale of [...this.world.pendingSales]){try{await marketCall(this.env,'resell',sale);}catch{continue;}this.world.pendingSales=this.world.pendingSales.filter(p=>p.saleId!==sale.saleId);this.world.revision++;await this.persist();}
  if(this.world.pendingSales.length)await this.persist();
 }
 async sellPlayer(manager,args){
  if(this.world.pendingOwnership?.some(p=>p.playerId===args.id))throw fail(409,'This player’s transfer is still being confirmed. Try again shortly.');
  const world=this.world,game=createGame({initialState:project(world,manager)}),player=structuredClone(game.state.squad.find(p=>p.id===args.id));
  if(player)player.value=game.currentPlayerValue(player);
  actions.sell(game,args);game.save();storeCareer(world,manager,game);
  const division=memberDivision(world,manager.clubId),club=world.leagues[division].find(c=>c.id===manager.clubId).name;
  world.pendingSales??=[];world.pendingSales.push({saleId:crypto.randomUUID(),world:world.code,manager:manager.id,division,club,player});world.revision++;await this.persist();
  await this.flushSales();try{await refreshMarkets(world,this.env);}catch{}return snapshot(world,manager);
 }
 ledger(career,amount,label){career.cash+=amount;career.ledger.unshift({round:this.world.round+1,label,amount});career.ledger=career.ledger.slice(0,90);}
 async submitPending(manager,playerId,silent=false){const career=this.world.careers[manager.id],hold=career.auctionHolds?.[playerId];if(!hold||hold.status!=='pending')return;try{const receipt=await marketCall(this.env,'bid',hold.payload);career.auctionHolds[playerId]={bidId:hold.bidId,playerId:hold.playerId,playerName:hold.playerName,amount:hold.amount,status:'leading',endsAt:receipt.endsAt};this.world.revision++;await this.persist();}
 catch(e){if(e.status&&e.status<500){this.ledger(career,hold.amount-(hold.previous?.amount||0),'Bid not accepted · '+hold.playerName);if(hold.previous)career.auctionHolds[playerId]=hold.previous;else delete career.auctionHolds[playerId];this.world.revision++;await this.persist();if(!silent)throw e;}else if(!silent)throw fail(503,'Your bid funds are reserved while the market confirms the offer. Refresh shortly.');}}
 async placeBid(manager,args){const world=this.world,career=world.careers[manager.id],division=memberDivision(world,manager.clubId),listing=world.markets[division].find(p=>p.id===args.id);if(!listing)throw fail(409,'That player is no longer available. Refresh the market.');const amount=args.amount;if(!Number.isSafeInteger(amount)||amount<listing.value)throw fail(400,'Enter a whole-pound bid at least as high as the guide fee.');career.auctionHolds??={};const previous=career.auctionHolds[args.id];if(previous?.status==='pending')throw fail(409,'Your previous offer is still being confirmed.');if(career.squad.length+Object.keys(career.auctionHolds).length-(previous?1:0)>=25)throw fail(400,'You need a free squad slot for this bid.');const difference=amount-(previous?.amount||0);if(difference<=0)throw fail(400,'Your new bid must exceed your current offer.');if(career.cash<difference)throw fail(400,'Not enough available cash for this bid.');const bidId=crypto.randomUUID(),club=world.leagues[division].find(c=>c.id===manager.clubId).name;this.ledger(career,-difference,'Transfer bid held · '+listing.name);career.auctionHolds[args.id]={bidId,playerId:args.id,playerName:listing.name,amount,status:'pending',previous:previous||null,payload:{interestCheck:true,bidId,playerId:args.id,amount,division,world:world.code,manager:manager.id,club}};world.revision++;await this.persist();await this.submitPending(manager,args.id);}
 async marketEvent(event){if(!this.world)return reply({applied:false});const world=this.world;world.marketEvents??={};if(world.marketEvents[event.id])return reply({applied:true});const manager=world.managers.find(m=>m.id===event.manager);if(!manager)return reply({applied:false});const career=world.careers[manager.id],hold=career.auctionHolds?.[event.playerId];
 if(event.type==='release'){if(hold?.bidId===event.bidId){this.ledger(career,hold.amount,'Outbid refund · '+hold.playerName);delete career.auctionHolds[event.playerId];career.news.unshift({season:world.season,week:world.round+1,text:'Your bid for '+hold.playerName+' was outbid or could not complete. All held funds were returned.'});}}
 else if(event.type==='award'){if(!hold||hold.bidId!==event.bidId||hold.amount!==event.amount||career.squad.length>=25)return reply({applied:false});if(!career.squad.some(p=>p.id===event.playerId))career.squad.push(event.player);delete career.auctionHolds[event.playerId];career.ledger.unshift({round:world.round+1,label:'Auction won · '+event.player.name+' · £'+event.amount.toLocaleString('en-GB'),amount:0});career.news.unshift({season:world.season,week:world.round+1,text:'Auction won: '+event.player.name+' joins your club for £'+event.amount.toLocaleString('en-GB')+'. The bid funds were already held.'});}
 else return reply({applied:false});career.news=career.news.slice(0,30);career.ledger=career.ledger.slice(0,90);world.marketEvents[event.id]=true;world.revision++;await this.persist();return reply({applied:true});}
 async handle(request){const url=new URL(request.url);if(url.pathname==='/internal/market'&&request.method==='POST'){let event;try{event=await request.json();}catch{throw fail(400,'Invalid market event.');}return this.marketEvent(event);}
 // Internal account index uses the existing namespace but a separate actor per account.
 if(url.pathname==='/internal/account-clubs'){
  if(request.method==='GET')return reply({clubs:await this.ctx.storage.get('accountClubs')||[]});
  const body=await readBody(request),clubs=await this.ctx.storage.get('accountClubs')||[];
  const next=clubs.filter(c=>c.code!==body.code);if(!body.deleted)next.push(body.club);
  await this.ctx.storage.transaction(tx=>tx.put('accountClubs',next));return reply({saved:true});
 }
 const accountId=request.headers.get('X-Touchline-Account');if(!accountId)throw fail(401,'Log in to manage a club.');
 const user={id:accountId,avatarName:decodeURIComponent(request.headers.get('X-Touchline-Avatar')||''),email:decodeURIComponent(request.headers.get('X-Touchline-Email')||'')};
 if(url.pathname==='/internal/account-club'){
  if(this.world&&migrateAssignedClub(this.world,user)){this.world.revision++;await this.persist();}
  const manager=this.world?.managers.find(m=>m.accountId===accountId);
  return reply({club:manager?clubDescriptor(this.world,manager):null});
 }
 const match=url.pathname.match(/^\/api\/worlds\/([A-Z0-9-]{4,20})\/(join|claim|state|action|bid|auto-ready|club|offer)$/);if(!match)throw fail(404,'Endpoint not found.');const [,code,endpoint]=match;if(this.world&&this.world.code!==code)throw fail(400,'Wrong world.');if(request.method==='POST'){const origin=request.headers.get('Origin');if(origin&&origin!==url.origin)throw fail(403,'Use the game page to make changes.');if(Number(request.headers.get('Content-Length')||0)>2048)throw fail(413,'Request too large.');}
 if(this.world&&migrateAssignedClub(this.world,user)){this.world.revision++;await this.persist();}
 if(endpoint==='join'&&request.method==='POST'){const body=await readBody(request),name=cleanClubName(body.clubName);if(!this.world){this.world=newWorld(code);await refreshMarkets(this.world,this.env);}const world=this.world;const existing=world.managers.find(m=>m.accountId===accountId);if(existing)return reply(snapshot(world,existing));if(pendingAssignment(world,user))throw fail(409,'Your assigned club is not available yet. Contact the site owner before creating another club.');if(reservedName(world,name))throw fail(403,'This club name is reserved for its existing manager.');if(Object.values(world.leagues).flat().some(c=>nameKey(c.name)===nameKey(name)))throw fail(409,'That club name is already used in this world.');const club=world.leagues[3].find(c=>!world.managers.some(m=>m.clubId===c.id));if(!club)throw fail(409,'League 3 has no free clubs. Use another world code or wait for a new season.');const manager={id:crypto.randomUUID(),clubId:club.id,accountId,ready:false};club.name=name;world.managers.push(manager);const game=createGame({seedNames:world.usedNames});newIds(world,game.state.squad);game.autoPick();game.state.auctionHolds={};game.state.news=[{season:world.season,week:world.round+1,text:'Welcome to '+name+' in shared world '+code+'. Transfer auctions are global across all worlds. '+(world.round?'You take over the club’s existing league record.':'All clubs begin in League 3.')}];storeCareer(world,manager,game);await refreshMarkets(world,this.env);world.revision++;await this.persist();return reply(snapshot(world,manager),201);}
 if(!this.world)throw fail(404,'That world has not been created.');if(endpoint==='claim'&&request.method==='POST'){
  const body=await readBody(request),key=body.managerKey;
  if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw fail(400,'Enter the existing manager key to link this club once.');
  const hash=await digest(key),existing=this.world.managers.find(m=>m.tokenHash===hash);
  if(!existing)throw fail(401,'This key does not belong to an unlinked club in this world.');
  if(existing.accountId&&existing.accountId!==accountId)throw fail(403,'This club belongs to another account.');
  if(isReservedClub(this.world,existing))throw fail(403,'This club is reserved for its assigned login account.');
  if(this.world.managers.some(m=>m.accountId===accountId&&m.id!==existing.id))throw fail(409,'You already manage a club in this world.');
  existing.accountId=accountId;delete existing.tokenHash;this.world.revision++;await this.persist();return reply(snapshot(this.world,existing));
 }
 const manager=this.world.managers.find(m=>m.accountId===accountId);if(!manager)throw fail(403,'This login does not manage a club in this world.');const world=this.world;
 if(expireOffers(world,this.now())){world.revision++;await this.persist();}
 if(endpoint==='club'&&request.method==='GET')return reply(squadView(world,Number(url.searchParams.get('clubId'))));
 const body=['action','bid','auto-ready','offer'].includes(endpoint)&&request.method==='POST'?await readBody(request):null;
 if(endpoint==='action'&&body?.action==='deleteClub')return reply(await this.deleteClub(manager,body.args||{}));
 for(const id of Object.keys(world.careers[manager.id].auctionHolds||{}))await this.submitPending(manager,id,true);await refreshMarkets(world,this.env);
 if(endpoint==='state'&&request.method==='GET'){const result=snapshot(world,manager);if(url.searchParams.has('clubId'))result.clubSquad=squadView(world,Number(url.searchParams.get('clubId')));return reply(result);}if(!['action','bid','auto-ready','offer'].includes(endpoint)||request.method!=='POST')throw fail(405,'Method not allowed.');if(endpoint==='bid')body.action='bid';if(endpoint==='auto-ready')body.action='autoReady';if(body.season!==world.season||body.round!==world.round)throw fail(409,'The matchday has advanced. Refresh and try again.');const args=body.args||{};
 const directActions=['offerPlayer','acceptOffer','rejectOffer','cancelOffer'];
 if(endpoint==='offer'&&!directActions.includes(body.action))throw fail(400,'Unknown transfer offer action.');
 if(directActions.includes(body.action)){
  directOfferAction(world,manager,body.action,args,this.now());world.revision++;await this.persist();await this.flushOwnership();return reply(snapshot(world,manager));
 }
 if(body.action==='interest'){
  await marketCall(this.env,'interest',{playerId:args.id,interested:args.interested,world:world.code,manager:manager.id,division:memberDivision(world,manager.clubId)});
  await refreshMarkets(world,this.env);world.revision++;await this.persist();return reply(snapshot(world,manager));
 }
 if(body.action==='autoReady'){
  if(typeof args.enabled!=='boolean')throw fail(400,'Choose Auto-ready on or off.');
  const minutes=args.enabled?args.minutes:(manager.autoReady?.minutes||5);
  if(!Number.isInteger(minutes)||minutes<1||minutes>1440)throw fail(400,'Choose a whole number of minutes from 1 to 1440.');
  manager.autoReady={enabled:args.enabled,minutes,nextAt:args.enabled&&!manager.ready&&world.round<38?this.now()+minutes*60000:null,message:args.enabled&&world.round===38?'Paused at season end. Start the next season to resume.':null};
  world.revision++;await this.persist();return reply(snapshot(world,manager));
 }
 if(body.action==='ready'){if(typeof args.ready!=='boolean')throw fail(400,'Choose ready or not ready.');if(args.ready&&world.round<38){const game=createGame({initialState:project(world,manager)});if(!game.validLineup())throw fail(400,'Select 11 uninjured players in the correct positions first.');}manager.ready=args.ready;if(!args.ready&&manager.autoReady?.enabled){manager.autoReady.enabled=false;manager.autoReady.nextAt=null;manager.autoReady.message='Stopped when you marked your club unready.';}if(world.managers.every(m=>m.ready))await this.advanceWorld();else if(world.managers.some(m=>m.ready)&&!world.deadline)world.deadline=this.now()+DAY;else if(!world.managers.some(m=>m.ready))world.deadline=null;}
 else{if(manager.ready)throw fail(409,'Unready before changing your club.');if(world.round===38&&body.action!=='rename')throw fail(409,'Ready up to start the next season.');if(body.action==='rename'){const name=cleanClubName(args.name);if(Object.values(world.leagues).flat().some(c=>c.id!==manager.clubId&&nameKey(c.name)===nameKey(name)))throw fail(409,'That club name is already used.');world.leagues[memberDivision(world,manager.clubId)].find(c=>c.id===manager.clubId).name=name;}
 else if(body.action==='sell')return reply(await this.sellPlayer(manager,args));
 else if(['bid','buy'].includes(body.action))await this.placeBid(manager,args);
 else{const handler=actions[body.action];if(!Object.hasOwn(actions,body.action)||typeof handler!=='function')throw fail(400,'Unknown club action.');const game=createGame({initialState:project(world,manager)}),before=JSON.stringify(game.state);handler(game,args);game.save();if(before===JSON.stringify(game.state)&&!['autoPick','sort','ticket','tactic','formation'].includes(body.action))throw fail(400,game.message||'That action is not available.');storeCareer(world,manager,game);}}
 await refreshMarkets(world,this.env);world.revision++;await this.persist();return reply(snapshot(world,manager));
 }
}
// Account entitlements are checked at the public Worker edge, before forwarding
// commands to a Durable Object. Never trust a role supplied by the browser.
async function autoReadyPermission(request,env){
 if(!env.AUTH_SERVICE)return null;
 try{
  const verified=await env.AUTH_SERVICE.fetch(new Request('https://auth.shauryaswebsites.com/api/feature-access/touchline-auto-ready',{
   method:'GET',headers:{Cookie:request.headers.get('Cookie')||''}
  }));
  if(!verified.ok)return null;
  const decision=await verified.json();
  return typeof decision.allowed==='boolean'?decision.allowed:null;
 }catch{return null;}
}
// The shared login service is the only authority for account identity.
async function loggedInUser(request,env){
 if(!env.AUTH_SERVICE)throw fail(503,'Login is temporarily unavailable. Try again.');
 let response;try{response=await env.AUTH_SERVICE.fetch(new Request('https://auth.shauryaswebsites.com/api/me',{headers:{Cookie:request.headers.get('Cookie')||''},signal:AbortSignal.timeout(10000)}));}catch{throw fail(503,'Login could not be verified. Try again.');}
 if(!response.ok)throw fail(503,'Login could not be verified. Try again.');
 let user;try{user=await response.json();}catch{throw fail(503,'Login could not be verified. Try again.');}
 if(!user)throw fail(401,'Log in to create or manage a club.');
 if(typeof user.id!=='string'||!user.id||user.id.length>200)throw fail(503,'Login could not be verified. Try again.');
 return user;
}
function trustedHeaders(request,user){
 const headers=new Headers(request.headers);headers.delete('Authorization');
 for(const name of [...headers.keys()])if(name.toLowerCase().startsWith('x-touchline-')||name.toLowerCase().startsWith('x-shaurya-'))headers.delete(name);
 headers.set('X-Touchline-Account',user.id);headers.set('X-Touchline-Avatar',encodeURIComponent(user.avatarName||''));headers.set('X-Touchline-Email',encodeURIComponent(user.email||''));return headers;
}
export default{async fetch(request,env){
 const url=new URL(request.url);
 const denied=await pageAccess(request,env);
 if(denied)return denied;
 if(url.pathname==='/api/health')return reply({online:!!env.LEAGUE_WORLDS,auctions:!!env.TRANSFER_MARKET,accountClubs:true});
 if(!url.pathname.startsWith('/api/'))return env.ASSETS.fetch(request);
 try{
  if(!['GET','POST'].includes(request.method))throw fail(405,'Method not allowed.');
  if(request.method==='POST'){
   const origin=request.headers.get('Origin');if(origin&&origin!==url.origin)throw fail(403,'Use the game page to make changes.');
   if(request.headers.get('Sec-Fetch-Site')==='cross-site')throw fail(403,'Use the game page to make changes.');
   if(!(request.headers.get('Content-Type')||'').toLowerCase().startsWith('application/json'))throw fail(415,'JSON required.');
   if(Number(request.headers.get('Content-Length')||0)>2048)throw fail(413,'Request too large.');
  }
  if(url.pathname==='/api/feature-access/auto-ready'&&request.method==='GET'){
   const allowed=await autoReadyPermission(request,env);return reply({allowed:allowed===true},allowed===null?503:200);
  }
  const listing=url.pathname==='/api/account/clubs';
  const match=url.pathname.match(/^\/api\/worlds\/([A-Z0-9-]{4,20})\/(join|claim|state|action|bid|auto-ready|club|offer)$/);
  if(!listing&&!match)throw fail(404,'Endpoint not found.');
  if(listing&&request.method!=='GET')throw fail(405,'Method not allowed.');
  if(!env.LEAGUE_WORLDS)throw fail(503,'Shared leagues are not configured.');
  const user=await loggedInUser(request,env),headers=trustedHeaders(request,user);
  const index=env.LEAGUE_WORLDS.get(env.LEAGUE_WORLDS.idFromName('account:'+await digest(user.id)));
  const remember=async(code,club,deleted=false)=>{
   const saved=await index.fetch(new Request('https://league.internal/internal/account-clubs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,club,deleted})}));
   if(!saved.ok)throw fail(503,'Your club is saved, but the account list could not update. Open the same world again to reconnect.');
  };
  if(listing){
   for(const code of [...new Set(assignedClubs.filter(a=>assignmentFor(user,a.world)===a).map(a=>a.world))]){
    const response=await env.LEAGUE_WORLDS.get(env.LEAGUE_WORLDS.idFromName(code)).fetch(new Request('https://league.internal/internal/account-club',{headers}));
    const data=await response.json();if(!response.ok)throw fail(response.status,data.error);if(data.club)await remember(code,data.club);
   }
   const savedResponse=await index.fetch(new Request('https://league.internal/internal/account-clubs'));
   if(!savedResponse.ok)throw fail(503,'Your saved clubs could not be loaded. Try again.');
   const saved=await savedResponse.json(),clubs=[];
   for(const entry of saved.clubs){
    const response=await env.LEAGUE_WORLDS.get(env.LEAGUE_WORLDS.idFromName(entry.code)).fetch(new Request('https://league.internal/internal/account-club',{headers}));
    const data=await response.json();if(!response.ok)throw fail(response.status,data.error);
    if(data.club)clubs.push(data.club);else await remember(entry.code,null,true);
   }
   return reply({clubs});
  }
  const code=match[1],endpoint=match[2];
  if(request.method==='POST'&&['auto-ready','action'].includes(endpoint)){
   const data=await readBody(request.clone());
   if(data?.args?.enabled===true&&(endpoint==='auto-ready'||data.action==='autoReady')){
    const allowed=await autoReadyPermission(request,env);if(allowed!==true)throw fail(allowed===false?403:503,allowed===false?'Upgrade to Premium':'Unable to verify Premium access. Try again.');
   }
  }
  const response=await env.LEAGUE_WORLDS.get(env.LEAGUE_WORLDS.idFromName(code)).fetch(new Request(request,{headers}));
  if(response.ok){const result=await response.clone().json();if(result.deleted)await remember(code,null,true);else if(result.world&&result.state)await remember(code,{code,clubId:result.state.worldClubId,name:result.state.clubs[0].name,division:result.state.division});}
  return response;
 }catch(error){return reply({error:error.status?error.message:'The club service is temporarily unavailable. Try again.'},error.status||503);}
}};
