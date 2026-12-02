const assert=require('node:assert/strict');
const {harness}=require('./helpers/online-harness.cjs');
const hash=async key=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))).toString('hex');
(async()=>{
 const h=await harness(),alice={id:'alice-permanent',avatarName:'Alice',email:'alice@example.test'},bob={id:'bob-permanent',avatarName:'Bob',email:'bob@example.test'};
 const api=(user,code,endpoint,body,headers)=>h.accountApi(user,code,endpoint,body,headers);
 const list=user=>api(user,null,'/api/account/clubs');
 assert.equal((await api(null,'LOGIN','join',{clubName:'Guest FC'})).status,401);
 assert.equal((await api(null,'LOGIN','state',null,{'X-Touchline-Account':alice.id,'X-Shaurya-User-Id':alice.id,Authorization:'Bearer '+'a'.repeat(64)})).status,401);
 assert.equal((await list(null)).status,401);
 let result=await api(alice,'LOGIN','join',{clubName:'Alice United'});assert.equal(result.status,201);assert.ok(!result.data.managerKey);const a=result.data;
 assert.ok(!JSON.stringify(a).includes(alice.id));assert.ok(!JSON.stringify(a).includes(alice.email));
 const actor=h.world('LOGIN');assert.equal(actor.world.managers.length,1);assert.equal(actor.world.managers[0].accountId,alice.id);assert.ok(!actor.world.managers[0].tokenHash);
 assert.deepEqual((await list(alice)).data.clubs,[{code:'LOGIN',clubId:0,name:'Alice United',division:3}]);assert.deepEqual((await list(bob)).data.clubs,[]);
 assert.equal((await api(bob,'LOGIN','state',null,{'X-Touchline-Account':alice.id})).status,403);
 assert.equal((await api(bob,'LOGIN','action',{action:'rename',args:{name:'Stolen FC'},season:1,round:0})).status,403);
 result=await api(alice,'LOGIN','join',{clubName:'Retry FC'});assert.equal(result.status,200);assert.equal(actor.world.managers.length,1);assert.equal(result.data.state.clubs[0].name,'Alice United');
 await h.restartWorld('LOGIN');result=await api(alice,'LOGIN','state');assert.equal(result.data.state.clubs[0].name,'Alice United');
 result=await api(alice,'LOGIN','action',{action:'rename',args:{name:'Alice City'},season:1,round:0});assert.equal(result.status,200);assert.equal((await list(alice)).data.clubs[0].name,'Alice City');
 await api(alice,'OTHER','join',{clubName:'Away City'});assert.equal((await list(alice)).data.clubs.length,2);
 assert.equal((await api(alice,'LOGIN','action',{action:'ticket',args:{value:20},season:1,round:0},{Origin:'https://evil.test'})).status,403);
 // An unassigned old club can be linked once by a signed-in holder of its key.
 const old=await h.join('LEGACY','Old Rovers'),legacy=h.world('LEGACY'),manager=legacy.world.managers[0],key='a'.repeat(64);
 delete manager.accountId;manager.tokenHash=await hash(key);await legacy.persist();const before=structuredClone(legacy.world.careers[manager.id]);
 assert.equal((await api(null,'LEGACY','claim',{managerKey:key})).status,401);
 assert.equal((await api(alice,'LEGACY','state',null,{Authorization:'Bearer '+key})).status,403);
 assert.equal((await api(alice,'LEGACY','claim',{managerKey:'b'.repeat(64)})).status,401);
 result=await api(alice,'LEGACY','claim',{managerKey:key});assert.equal(result.status,200);assert.deepEqual(legacy.world.careers[manager.id],before);assert.equal(legacy.world.managers[0].accountId,alice.id);assert.ok(!legacy.world.managers[0].tokenHash);
 assert.equal((await api(bob,'LEGACY','claim',{managerKey:key})).status,401);assert.equal((await api(bob,'LEGACY','state',null,{Authorization:'Bearer '+key})).status,403);
 // Owner-specified migrations touch only the exact named club in the named world.
 const seed=await harness();for(const name of ['Temporary A','Temporary B','Temporary C','Lanesra'])await seed.join('SNS123',name);
 const world=seed.world('SNS123'),names=['Lanesra Club','Die Club','SuperNS','Lanesra'];
 for(let i=0;i<4;i++){const m=world.world.managers[i];delete m.accountId;m.tokenHash=await hash(String(i+1).repeat(64));world.world.leagues[3].find(c=>c.id===m.clubId).name=names[i];}
 await world.persist();const saved=structuredClone(world.world),owners=[{id:'stable-shaurya',avatarName:'thegoodShaurya',email:'s@example.test'},{id:'stable-shipra',avatarName:'Ships',email:'shipra@example.test'},{id:'stable-nakul',avatarName:'Nakul',email:'nakulshah@gmail.com'}];
 assert.equal((await seed.accountApi(bob,'SNS123','claim',{managerKey:'1'.repeat(64)})).status,403);
 for(let i=0;i<3;i++){
  const listed=await seed.accountApi(owners[i],null,'/api/account/clubs');assert.equal(listed.status,200,JSON.stringify(listed.data));assert.equal(listed.data.clubs[0].name,names[i]);
  const m=world.world.managers[i];assert.equal(m.accountId,owners[i].id);assert.ok(!m.tokenHash);assert.deepEqual(world.world.careers[m.id],saved.careers[m.id]);assert.deepEqual(world.world.leagues,saved.leagues);
  assert.equal((await seed.accountApi(owners[i],'SNS123','state')).data.state.clubs[0].name,names[i]);
 }
 assert.deepEqual(world.world.managers[3],saved.managers[3]);assert.equal(world.world.managers.length,4);
 await seed.restartWorld('SNS123');assert.equal((await seed.accountApi(owners[0],null,'/api/account/clubs')).data.clubs[0].name,'Lanesra Club');
 // A subsequent avatar rename never loses ownership; another account using an old
 // avatar cannot repeat a completed migration or take over the linked club.
 const renamed={...owners[0],avatarName:'NewAvatar'};assert.equal((await seed.accountApi(renamed,'SNS123','state')).status,200);
 assert.equal((await seed.accountApi({...bob,avatarName:'thegoodShaurya'},'SNS123','state')).status,403);
 // Concurrent logins claiming one legacy club cannot attach it to two accounts.
 const race=await harness(),handle=await race.join('RACES','Race FC'),rw=race.world('RACES'),rm=rw.world.managers[0];delete rm.accountId;rm.tokenHash=await hash(key);await rw.persist();
 const claims=await Promise.all([race.accountApi(alice,'RACES','claim',{managerKey:key}),race.accountApi(bob,'RACES','claim',{managerKey:key})]);assert.equal(claims.filter(r=>r.status===200).length,1);
 // Deletion removes the account entry without deleting anyone else's club.
 result=await api(alice,'LOGIN','action',{action:'deleteClub',args:{confirmName:'Alice City'},season:1,round:0});assert.equal(result.status,200);assert.ok(!(await list(alice)).data.clubs.some(c=>c.code==='LOGIN'));assert.equal((await api(alice,'LOGIN','state')).status,403);
 // A lost account-index write must not allocate a second club on retry.
 const recovering=await harness(),get=recovering.env.LEAGUE_WORLDS.get;let outage=true;
 recovering.env.LEAGUE_WORLDS.get=id=>id.startsWith('account:')&&outage?{fetch:async()=>{throw Error('index offline')}}:get(id);
 result=await recovering.accountApi(alice,'RETRY','join',{clubName:'Saved Once'});assert.equal(result.status,503);assert.equal(recovering.world('RETRY').world.managers.length,1);
 outage=false;result=await recovering.accountApi(alice,'RETRY','join',{clubName:'Saved Once'});assert.equal(result.status,200);assert.equal(recovering.world('RETRY').world.managers.length,1);assert.equal((await recovering.accountApi(alice,null,'/api/account/clubs')).data.clubs.length,1);
 // Authentication outages fail closed and never create a replacement club.
 const auth=h.env.AUTH_SERVICE;h.env.AUTH_SERVICE={fetch:async()=>{throw Error('offline')}};assert.equal((await api(bob,'DOWN','join',{clubName:'Not Created'})).status,503);h.env.AUTH_SERVICE=auth;
 console.log('PASS: login-only creation, verified ownership, cross-device account list, header spoofing/CSRF denial, one-time legacy claims, exact-name owner migrations, preserved careers and tables, stable account IDs, concurrent claims, deletion and authentication outages.');
})().catch(error=>{console.error(error);process.exit(1)});
