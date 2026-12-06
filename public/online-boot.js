(()=>{
const modal=document.querySelector('#modal');
let epoch=0,observedUser,started=false,legacy=null;
try{legacy=JSON.parse(localStorage.getItem('touchline-online-profile')||'null');}catch{}
function show(html){modal.innerHTML=html;modal.oncancel=e=>e.preventDefault();if(!modal.open)modal.showModal();}
function login(message='Log in to create a club or continue your saved team.'){
 show('<span class="eyebrow">TOUCHLINE · SHARED LEAGUES</span><h2>Manage your club.</h2><p id="login-message" class="subheading"></p><button class="primary full" id="club-login">Log in / sign up</button><button class="full" id="retry-clubs">Try again</button><p><button type="button" onclick="window.showTouchlineHelp()">How to play</button> <a href="/solo.html">Play a solo career</a></p>');
 document.querySelector('#login-message').textContent=message;
 document.querySelector('#club-login').onclick=()=>{modal.close();window.dispatchEvent(new CustomEvent('shaurya:auth-open'));};
 document.querySelector('#retry-clubs').onclick=loadClubs;
}
async function decode(response){let data;try{data=await response.json();}catch{throw Error('The club server could not be reached. Try again.');}if(!response.ok){const error=Error(data.error||'Your clubs could not be loaded. Try again.');error.status=response.status;throw error;}return data;}
async function request(path,body){const current=epoch;const response=await fetch(path,{credentials:'same-origin',cache:'no-store',method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})});const result=await decode(response);if(current!==epoch)throw Error('Account changed. Open your club again.');return result;}
function code(){const value=document.querySelector('#world-code').value.trim().toUpperCase();if(!/^[A-Z0-9-]{4,20}$/.test(value))throw Error('Use 4–20 letters, numbers or hyphens for the world code.');return value;}
function forgetLegacy(){try{localStorage.removeItem('touchline-online-profile');}catch{}legacy=null;}
function lobby(clubs,message=''){
 show('<span class="eyebrow">TOUCHLINE · YOUR ACCOUNT</span><h2>Your clubs</h2><p class="subheading">Continue your team on any computer. Your login saves your progress.</p><div id="saved-clubs"></div><label for="world-code">World code</label><input class="online-input" id="world-code" maxlength="20" autocomplete="off" value="TOUCHLINE"><label for="new-club-name">New club name</label><input class="online-input" id="new-club-name" maxlength="30" autocomplete="off" placeholder="e.g. Riverside Rovers"><button class="primary full" id="join-world">Create club / join world</button><button class="full" id="open-world">Open my club in this world</button><details><summary>Link an older club</summary><p class="subheading">Only needed once for a club that has not been assigned to your account.</p><label for="restore-key">Existing manager key</label><input class="online-input" id="restore-key" type="password" autocomplete="off"><button class="full" id="restore-world">Link club to my login</button></details><p class="online-error" id="join-error" role="alert"></p><p><button type="button" onclick="window.showTouchlineHelp()">How to play</button> <a href="/solo.html">Play a solo career</a></p>');
 document.querySelector('#join-error').textContent=message;
 const list=document.querySelector('#saved-clubs');
 for(const club of clubs){const button=document.createElement('button');button.className='full';button.textContent=club.name+' · '+club.code+' · League '+club.division;button.onclick=()=>open(club.code);list.appendChild(button);}
 if(!clubs.length)list.textContent='No clubs linked yet. Create one below or open your existing world.';
 document.querySelector('#world-code').value=clubs[0]?.code||legacy?.code||'TOUCHLINE';
 document.querySelector('#join-world').onclick=()=>connect('join');document.querySelector('#open-world').onclick=()=>connect('state');document.querySelector('#restore-world').onclick=()=>connect('claim');
}
async function connect(kind){const buttons=['#join-world','#open-world','#restore-world'];for(const id of buttons)document.querySelector(id).disabled=true;try{
 const world=code(),body=kind==='join'?{clubName:document.querySelector('#new-club-name').value}:kind==='claim'?{managerKey:document.querySelector('#restore-key').value.trim()}:null;
 const snap=await request('/api/worlds/'+world+'/'+kind,body);window.onlineProfile={code:world,account:true};if(kind==='claim')forgetLegacy();start(snap);
 }catch(error){if(error.status===401)login(error.message);else document.querySelector('#join-error').textContent=error.message;}finally{for(const id of buttons){const button=document.querySelector(id);if(button)button.disabled=false;}}}
async function open(world){try{const snap=await request('/api/worlds/'+world+'/state');window.onlineProfile={code:world,account:true};start(snap);}catch(error){if(error.status===401)login(error.message);else{const box=document.querySelector('#join-error');if(box)box.textContent=error.message;}}}
window.onlineRequest=(endpoint,body)=>{const profile=window.onlineProfile;if(!profile)throw Error('Open your account club first.');return request('/api/worlds/'+profile.code+'/'+endpoint,body);};
function start(snap){if(started)return;started=true;window.onlineSnapshot=snap;modal.oncancel=null;modal.close();const script=document.createElement('script');script.src='/online-game.js?v=help-15';script.onerror=()=>{started=false;login('The game could not load. Try again.');};document.body.appendChild(script);}
async function loadClubs(){const current=++epoch;try{
 const {clubs}=await request('/api/account/clubs');if(current!==epoch)return;
 if(legacy?.code&&legacy?.key){try{const snap=await request('/api/worlds/'+legacy.code+'/claim',{managerKey:legacy.key});const club={code:legacy.code,name:snap.state.clubs[0].name,division:snap.state.division};if(!clubs.some(c=>c.code===club.code))clubs.push(club);forgetLegacy();}catch(error){if(error.status>=500)throw error;}}
 if(current!==epoch)return;
 let choosing=false;try{choosing=sessionStorage.getItem('touchline-choose-club')==='1';sessionStorage.removeItem('touchline-choose-club');}catch{}
 if(clubs.length===1&&!choosing){const world=clubs[0].code;const snap=await request('/api/worlds/'+world+'/state');if(legacy?.code===world)forgetLegacy();window.onlineProfile={code:world,account:true};start(snap);}else lobby(clubs);
 }catch(error){if(current===epoch)login(error.message);}}
window.addEventListener('shaurya:auth-changed',event=>{
 const id=event.detail?.user?.id||null;if(observedUser===id)return;const previous=observedUser;observedUser=id;
 if(started&&(id===null||previous!==undefined)){epoch++;window.onlineProfile=null;window.onlineSnapshot=null;location.reload();return;}
 loadClubs();
});
loadClubs();
})();
