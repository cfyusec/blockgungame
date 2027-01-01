'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');
const { createBotRuntime } = require('./bot-runtime');

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT) || 8787;
const MAX_PLAYERS = 32;
const MAX_SNAPSHOT_RATE = 18;
const MAX_RAGDOLL_RATE = 15;
const MAX_SPEED = 1150;
const rooms = new Map();
const hash = value => crypto.createHash('sha256').update(String(value)).digest();
const token = () => crypto.randomBytes(32).toString('base64url');
const safeText = (v, n=24) => String(v || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0,n) || 'Player';
const safeCode = v => /^[A-Z0-9]{4}$/.test(String(v || '').toUpperCase());
const same = (a,b) => { try { const x=Buffer.isBuffer(a)?a:Buffer.from(String(a)), y=Buffer.isBuffer(b)?b:Buffer.from(String(b)); return x.length===y.length && crypto.timingSafeEqual(x,y); } catch { return false; } };
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const weapons = {
  ak47:[36,.98,95,8000,30],m4a1:[33,.97,88,8000,30],aug:[32,.96,82.5,8000,30],sg552:[33,.955,82.5,8000,30],galil:[30,.98,87.5,8000,35],famas:[30,.96,82.5,8000,25],
  awp:[115,.99,1500,12000,10],scout:[75,.98,1250,9000,10],g3sg1:[80,.98,250,10000,20],sg550:[70,.98,250,10000,30],
  deagle:[54,.81,1000,7000,7],glock18:[25,.75,1000,6000,20],usp:[34,.79,1000,6500,12],p228:[32,.8,1000,6000,13],fiveseven:[20,.885,1000,6000,20],elite:[36,.75,1000,6000,30],
  mp5:[26,.84,75,6500,30],mp5navy:[26,.84,75,6500,30],p90:[26,.84,70,6500,50],tmp:[20,.85,70,6000,30],mac10:[29,.82,75,6000,30],ump45:[30,.82,105,6500,25],m249:[18,.97,80,8000,100],
  m3:[30,.72,880,4200,8],xm1014:[20,.7,250,4200,7],knife:[34,1,350,100,0]
};
const botRuntime = createBotRuntime(weapons);
function publicPlayer(p) {
  return {id:p.id,name:p.name,team:p.team,k:p.k,d:p.d,dead:!!p.dead,ready:!!p.ready,hp:p.hp,ar:p.ar,x:p.x,y:p.y,z:p.z,yaw:p.yaw,pitch:p.pitch,duck:!!p.duck,role:p.role,connected:p.ws.readyState===WebSocket.OPEN};
}
function roster(room) { return [...room.players.values()].map(publicPlayer); }
function send(ws,msg) { if(ws && ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify(msg)); }
function broadcast(room,msg,except=null) { for(const p of room.players.values()) if(p.ws!==except) send(p.ws,msg); }
function sendRoster(room) { broadcast(room,{type:'roster',players:roster(room)}); }
function admin(p) { return p && (p.role==='owner'||p.role==='admin'); }
function json(res,status,data) {
  const b=Buffer.from(JSON.stringify(data));
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':b.length,'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'content-type','cache-control':'no-store'});
  res.end(b);
}
function readJson(req) {
  return new Promise((resolve,reject)=>{let body='';req.on('data',c=>{body+=c;if(body.length>32768){reject(new Error('Request too large'));req.destroy();}});req.on('end',()=>{try{resolve(body?JSON.parse(body):{});}catch{reject(new Error('Invalid JSON'));}});req.on('error',reject);});
}
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(req.method==='OPTIONS')return json(res,204,{});
  if(req.method==='GET'&&url.pathname==='/health')return json(res,200,{ok:true,service:'blockgungame-hybrid-socket',rooms:rooms.size});
  if(req.method==='POST'&&url.pathname==='/api/rooms/register'){
    try{
      const b=await readJson(req),code=String(b.code||'').toUpperCase();
      if(!safeCode(code))return json(res,400,{ok:false,error:'Room code must be four characters'});
      const suppliedOwnerToken=String(b.ownerToken||'');
      if(rooms.has(code)){const existing=rooms.get(code);if(suppliedOwnerToken&&same(existing.ownerHash,hash(suppliedOwnerToken)))return json(res,200,{ok:true,ownerToken:suppliedOwnerToken,existing:true});return json(res,409,{ok:false,error:'This room is already registered on the game server'});}
      const ownerToken=suppliedOwnerToken.length>=32?suppliedOwnerToken:token(),cfg=b.cfg||{};
      const room={code,name:safeText(b.name||code,32),passwordHash:String(b.passwordHash||'').slice(0,80),
        ownerHash:hash(ownerToken),cfg:{mode:['dm','tdm','bomb','knife','sniper','pistol','train'].includes(cfg.mode)?cfg.mode:'dm',
        max:clamp(+cfg.max||10,2,MAX_PLAYERS),ff:!!cfg.ff,frag:clamp(+cfg.frag||30,5,200),bots:clamp(Math.round(+cfg.bots||0),0,16),diff:clamp(Math.round(Number.isFinite(+cfg.diff)?+cfg.diff:1),0,3),botAuthority:'server'},
        players:new Map(),drops:new Map(),bans:new Set(),chatModeration:new Map(),round:1,createdAt:Date.now(),lastEmpty:0,lastRosterAt:0,startedAt:0,warmupUntil:0,readyGate:false,botAuthority:'server',botMap:null,botMapUpload:null,botStates:[],botLastBroadcast:0,botSounds:[],botObjective:null};
      rooms.set(code,room);
      return json(res,201,{ok:true,ownerToken});
    }catch(e){return json(res,400,{ok:false,error:e.message||'Could not register room'});}
  }
  return json(res,404,{ok:false,error:'Not found'});
});
const wss=new WebSocketServer({server,path:'/ws',maxPayload:5*1024*1024,perMessageDeflate:false});

function completeReadyGate(room){if(!room||!room.readyGate)return;const players=[...room.players.values()];if(!players.length||!players.every(p=>p.ready))return;room.readyGate=false;room.startedAt=Date.now();room.warmupUntil=room.cfg.mode==='bomb'?room.startedAt+40000:0;for(const p of players){p.bombWarmupReset=false;p.bombWarmupResetAt=0;}if(room.botMap)botRuntime.resetRound(room,Date.now());broadcast(room,{type:'match-ready',startedAt:room.startedAt,warmupUntil:room.warmupUntil});sendRoster(room);}
function handleJoin(ws,b) {
  const code=String(b.room||'').toUpperCase(),room=rooms.get(code),id=String(b.id||'');
  if(!room)return send(ws,{type:'error',error:'Room not registered. The host must recreate the room after the game server restarts.'});
  if(!/^[A-Za-z0-9_-]{6,40}$/.test(id))return send(ws,{type:'error',error:'Invalid player identity'});
  if(room.bans.has(id)){send(ws,{type:'kicked',reason:'Banned from this room'});setTimeout(()=>{try{ws.close(4003,'Banned from this room');}catch(_){}},80).unref();return;}
  if(room.players.size>=room.cfg.max&&!room.players.has(id))return send(ws,{type:'error',error:'Room is full'});
  if(room.passwordHash&&!same(room.passwordHash,String(b.passwordHash||'')))return send(ws,{type:'error',error:'Wrong room password'});
  const role=b.ownerToken&&same(room.ownerHash,hash(b.ownerToken))?'owner':'player';
  const previous=room.players.get(id);if(previous){try{previous.ws.close(4000,'Reconnected');}catch{}room.players.delete(id);}
  const chatState=(room.chatModeration||(room.chatModeration=new Map())).get(id)||{};
  const p={id,name:safeText(b.name),team:['T','CT','p'].includes(b.team)?b.team:'p',role,ws,ready:false,
    x:null,y:null,z:null,yaw:0,pitch:0,duck:false,dead:false,hp:100,ar:100,k:0,d:0,active:'',weapons:[],
    joined:Date.now(),lastState:0,lastRag:0,lastShot:0,lastShotData:null,lastHe:0,teamKills:[],strikes:0,chatLastAt:Number(chatState.lastAt)||0,chatViolations:Number(chatState.violations)||0,chatMutedUntil:Number(chatState.mutedUntil)||0};
  room.players.set(id,p);room.lastEmpty=0;ws.player=p;ws.room=room;
  send(ws,{type:'welcome',id,role,config:room.cfg,botAuthority:room.botAuthority,botMapReady:!!room.botMap,players:roster(room),startedAt:room.startedAt||0,warmupUntil:room.warmupUntil||0});
  sendRoster(room);
}
function strike(room,p,reason) {
  p.strikes++;send(p.ws,{type:'anti-cheat',message:reason,strikes:p.strikes});
  if(p.strikes>=7)removePlayer(room,p,'Repeated invalid packets',true);
}
function removePlayer(room,p,reason,ban=false) {
  if(!p)return;
  if(ban)room.bans.add(p.id);
  room.players.delete(p.id);p.ws.room=null;p.ws.player=null;
  send(p.ws,{type:'kicked',reason:safeText(reason,100)});
  try{p.ws.close(4001,'Removed from room');}catch{}
  sendRoster(room);completeReadyGate(room);if(!room.players.size)room.lastEmpty=Date.now();
}
const DROP_GUNS=new Set(Object.keys(weapons).filter(id=>id!=='knife'));
function registerDeathWeaponDrops(room,victim,events,now=Date.now()){
  if(!room||room.cfg.mode==='dm'||room.cfg.mode==='tdm')return;
  if(!victim||victim.deathDropIssued||!Number.isFinite(victim.x)||!Number.isFinite(victim.y)||!Number.isFinite(victim.z))return;
  victim.deathDropIssued=true;
  const inventory=Array.isArray(victim.weapons)?victim.weapons.map(v=>String(v||'').toLowerCase()):[],active=String(victim.active||'').toLowerCase();
  const ids=[...(inventory.includes(active)?[active]:[]),...inventory].filter((id,i,a)=>DROP_GUNS.has(id)&&a.indexOf(id)===i).slice(0,2);
  const yaw=Number(victim.yaw)||0,dx=-Math.sin(yaw),dz=-Math.cos(yaw);
  ids.forEach((id,i)=>{
    const uid='pd'+crypto.randomBytes(6).toString('hex'),pos=[victim.x,victim.y+24,victim.z],vel=[dx*115+(i?34:-34),105,dz*115];
    room.drops.set(uid,{uid,id,pos,owner:victim.id,created:now});
    events.push({t:'p',server:true,uid,id,p:pos,v:vel,a:null,by:victim.id});
  });
  victim.weapons=(victim.weapons||[]).filter(id=>!ids.includes(id));victim.active='';
}
function registerBotDeathWeaponDrop(room,bot,now=Date.now()){
  if(!room||room.cfg.mode==='dm'||room.cfg.mode==='tdm')return null;
  const id=String(bot&&(bot.dropW||bot.weapon||bot.w)||'').toLowerCase();if(!bot||!DROP_GUNS.has(id))return null;
  const uid='bd'+crypto.randomBytes(6).toString('hex'),yaw=Number(bot.yaw)||0,pos=[+bot.x,+bot.y+24,+bot.z],vel=[-Math.sin(yaw)*115,105,-Math.cos(yaw)*115];
  if(!pos.every(Number.isFinite))return null;
  room.drops.set(uid,{uid,id,pos,owner:'bot:'+bot.i,created:now});
  return{t:'p',server:true,uid,id,p:pos,v:vel,a:null,by:'bot:'+bot.i};
}
function acceptSnapshot(room,p,msg) {
  const a=msg.a;
  if(!Array.isArray(a)||a.length<11)return strike(room,p,'Malformed player snapshot');
  const x=Number(a[1]),y=Number(a[2]),z=Number(a[3]),yaw=Number(a[4]),pitch=Number(a[5]);
  if(![x,y,z,yaw,pitch].every(Number.isFinite)||Math.max(Math.abs(x),Math.abs(y),Math.abs(z))>2e6)return strike(room,p,'Invalid position/rotation');
  const now=Date.now();
  const events=Array.isArray(msg.e)?msg.e.slice(0,20):[];
  const requestedWarmupRespawn=events.some(e=>e&&e.t==='r'&&e.id===p.id);
  const diedDuringBombWarmup=room.cfg.mode==='bomb'&&room.warmupUntil>0&&p.deathAt>0&&p.deathAt<=room.warmupUntil;
  const acceptedWarmupRespawn=!!(p.dead&&requestedWarmupRespawn&&diedDuringBombWarmup&&now-p.deathAt>=2200);
  const acceptedNormalRespawn=!!(p.dead&&requestedWarmupRespawn&&room.cfg.mode!=='bomb'&&now-p.deathAt>=2200);
  if(acceptedNormalRespawn){p.dead=false;p.hp=100;p.ar=100;p.deathAt=0;p.deathDropIssued=false;p.lastShot=0;p.lastShotData=null;p.x=p.y=p.z=null;p.lastState=0;}
  const requestedBombWarmupReset=events.some(e=>e&&e.t==='bomb-warmup-reset'&&e.id===p.id);
  const bombWarmupResetWindow=room.cfg.mode==='bomb'&&room.warmupUntil>0&&now>=room.warmupUntil;
  const acceptedBombWarmupReset=!!(requestedBombWarmupReset&&bombWarmupResetWindow&&!p.bombWarmupReset);
  const repeatedBombWarmupReset=!!(requestedBombWarmupReset&&bombWarmupResetWindow&&p.bombWarmupReset&&now-(p.bombWarmupResetAt||0)<5000);
  const acknowledgeBombWarmupReset=acceptedBombWarmupReset||repeatedBombWarmupReset;
  if(acceptedWarmupRespawn){p.dead=false;p.hp=100;p.ar=100;p.deathAt=0;p.deathDropIssued=false;p.x=null;p.y=null;p.z=null;p.lastState=0;}
  // Allow exactly one client-authorized spawn reset after the server's warm-up deadline.
  // Clearing the old authoritative position prevents the anti-teleport speed check
  // from mistaking the legitimate round-start spawn move for a speed hack.
  if(acknowledgeBombWarmupReset){const pistol=p.team==='T'?'glock18':'usp';if(acceptedBombWarmupReset){p.bombWarmupReset=true;p.bombWarmupResetAt=now;p.dead=false;p.hp=100;p.ar=0;p.deathAt=0;p.deathDropIssued=false;p.active=pistol;p.weapons=[pistol,'knife'];}p.x=null;p.y=null;p.z=null;p.lastState=0;}
  if(p.lastState&&now-p.lastState<1000/MAX_SNAPSHOT_RATE-3)return;
  if(p.x!==null&&p.lastState){
    const dt=clamp((now-p.lastState)/1000,.03,.5),speed=Math.hypot(x-p.x,y-p.y,z-p.z)/dt;
    if(speed>MAX_SPEED){send(p.ws,{type:'state-correction',x:p.x,y:p.y,z:p.z});strike(room,p,'Movement speed exceeded server limit');return;}
  }
  if(p.x!==null&&p.lastState){
    const footDt=Math.max(.02,(now-p.lastState)/1000),footSpeed=Math.hypot(x-p.x,z-p.z)/footDt;
    if(footSpeed>115&&now-(p.lastFootstep||0)>420){p.lastFootstep=now;botRuntime.noteSound(room,{x,y,z},p.team,'footstep',now);}
  }
  p.lastState=now;p.x=x;p.y=y;p.z=z;p.yaw=yaw;p.pitch=clamp(pitch,-1.6,1.6);p.duck=!!a[6];
  const active=String(a[8]||'');if(p.weapons.includes(active)||active==='')p.active=active;
  const accepted=[];let rosterChanged=acceptedNormalRespawn||acceptedWarmupRespawn||acceptedBombWarmupReset;
  if(acceptedNormalRespawn)accepted.push({t:'r',server:true,id:p.id,f:p.id});
  // Only the room owner may publish authoritative bot snapshots. Other clients cannot
  // inject, replace, or steer bots by sending a "bots" field in their own snapshots.
  if(room.botAuthority!=='server'&&p.role==='owner'&&Array.isArray(msg.bots)){
    const seenBots=new Set(),nextBots=[];
    for(const raw of msg.bots.slice(0,16)){
      if(!raw||!Number.isInteger(raw.i)||raw.i<0||raw.i>=room.cfg.bots||seenBots.has(raw.i))continue;
      const x=Number(raw.x),y=Number(raw.y),z=Number(raw.z),yaw=Number(raw.yaw);
      if(![x,y,z,yaw].every(Number.isFinite)||Math.max(Math.abs(x),Math.abs(y),Math.abs(z))>2e6)continue;
      const team=['T','CT','p'].includes(raw.team)?raw.team:'p';
      const state=['IDLE','PATROL','INVESTIGATE','ENGAGE','RETREAT','COVER','PLANT','DEFUSE','ESCORT','HOLD_SITE','WAIT'].includes(String(raw.state||''))?String(raw.state):'PATROL';
      const weapon=String(raw.w||'').toLowerCase();
      const previous=Array.isArray(room.botStates)?room.botStates.find(b=>b.i===raw.i):null;
      const pitch=clamp(Number(raw.pitch)||0,-1.2,1.2);
      nextBots.push({i:raw.i,n:safeText(raw.n,24),team,x,y,z,yaw,pitch,duck:!!raw.duck,dead:!!raw.dead,
        hp:clamp(Number(raw.hp)||0,0,100),ar:clamp(Number(raw.ar)||0,0,100),
        w:weapons[weapon]?weapon:'',dropW:DROP_GUNS.has(String(raw.dropW||'').toLowerCase())?String(raw.dropW).toLowerCase():'',ragSeed:Number.isInteger(raw.ragSeed)?raw.ragSeed:previous&&previous.ragSeed||0,fr:Math.max(previous&&previous.fr||0,clamp(Number(raw.fr)||0,0,999999)),de:Math.max(previous&&previous.de||0,clamp(Number(raw.de)||0,0,999999)),state});
      seenBots.add(raw.i);
    }
    room.botStates=nextBots;
    room.botStateAt=now;
  }
  if(acceptedWarmupRespawn)accepted.push({t:'r',server:true,id:p.id,f:p.id});
  if(acceptedBombWarmupReset)accepted.push({t:'bomb-warmup-reset',server:true,id:p.id,f:p.id});
  for(const raw of events){
    if(!raw||typeof raw!=='object')continue;
    const t=String(raw.t||'');
    if(t==='s'){if(room.readyGate)continue;
      const w=String(raw.w||'').toLowerCase(),spec=weapons[w],o=raw.o,d=raw.d;
      if(!spec||!p.weapons.includes(w)||!Array.isArray(o)||!Array.isArray(d)||o.length!==3||d.length!==3||![...o,...d].every(v=>Number.isFinite(+v)))continue;
      const ms=spec[2],time=Date.now();if(p.lastShot&&time-p.lastShot<ms*.8)continue;
      if(Math.hypot(+o[0]-p.x,+o[1]-(p.y+(p.duck?36:64)),+o[2]-p.z)>220)continue;
      const len=Math.hypot(+d[0],+d[1],+d[2]);if(len<.8||len>1.2)continue;
      p.lastShot=time;p.lastShotData={at:time,weapon:w,o:o.map(Number),d:d.map(v=>Number(v)/len),silent:!!raw.sl};
      botRuntime.noteSound(room,{x:+o[0],y:+o[1],z:+o[2]},p.team,'gunfire',time);
      if(room.botAuthority==='server'){
        const botEvents=botRuntime.playerShot(room,p,p.lastShotData,time);
        for(const ev of botEvents){accepted.push(ev);if(ev.t==='bot-kill'){rosterChanged=true;const deadBot=room.botStates.find(b=>b.i===ev.bot),drop=registerBotDeathWeaponDrop(room,deadBot,time);if(drop)accepted.push(drop);}}
      }
      accepted.push({...raw,f:p.id,w,sl:raw.sl?1:0});continue;
    }
    if(t==='h'){if(room.readyGate)continue;
      const target=room.players.get(String(raw.to||'')),w=String(raw.w||'').toLowerCase(),shot=p.lastShotData,spec=weapons[w],point=raw.p;
      if(!target||target===p||target.dead||p.dead||!spec||!shot||shot.weapon!==w||Date.now()-shot.at>380||!Array.isArray(point)||point.length!==3||!point.every(v=>Number.isFinite(+v)))continue;
      const sameTeam=(room.cfg.mode==='tdm'||room.cfg.mode==='bomb')&&target.team===p.team;
      if(sameTeam&&!(room.cfg.mode==='bomb'&&room.cfg.ff&&(!room.warmupUntil||Date.now()>=room.warmupUntil)))continue;
      const px=+point[0],py=+point[1],pz=+point[2],ty=target.y,th=target.duck?54:88;
      if(Math.hypot(px-target.x,pz-target.z)>39||py<ty-8||py>ty+th)continue;
      const vx=px-shot.o[0],vy=py-shot.o[1],vz=pz-shot.o[2],along=vx*shot.d[0]+vy*shot.d[1]+vz*shot.d[2];
      const off=Math.hypot(vx-shot.d[0]*along,vy-shot.d[1]*along,vz-shot.d[2]*along);
      const dist=Math.hypot(vx,vy,vz);
      if(along<0||dist>spec[3]||off>Math.max(35,dist*.025))continue;
      const group=raw.g==='h'&&py>ty+th*.58?'h':(py<ty+22?'l':'c');
      const base=Math.max(1,spec[0]*Math.pow(spec[1],dist/500)),mult=group==='h'?4:group==='l'?.75:1;
      const dmg=base*mult*(sameTeam?.75:1),ratio=group==='l'?1:1.2;
      let actual=dmg;
      if(target.ar>0&&group!=='l'){const absorbed=(dmg-dmg*ratio*.5)*.5;if(absorbed>target.ar){actual=dmg-target.ar*2;target.ar=0;}else{target.ar-=absorbed;actual=dmg*ratio*.5;}}
      target.hp=Math.max(0,target.hp-actual);
      const hit={t:'h',server:true,f:p.id,to:target.id,d:Math.round(dmg),ar:ratio,g:group,w,p:[px,py,pz],n:Array.isArray(raw.n)?raw.n.slice(0,3):shot.d.map(v=>-v),m:raw.m==='slash'?'slash':'bullet'};
      accepted.push(hit);p.lastShotData=null;
      if(target.hp<=0){
        target.dead=true;target.hp=0;target.de++;p.k++;target.deathAt=Date.now();target.deathPos=[target.x,target.y,target.z];rosterChanged=true;
        const seed=crypto.randomInt(1,2147483646);
        accepted.push({t:'d',server:true,id:target.id,by:p.id,w,h:group==='h',g:group,dmg:Math.round(dmg),rs:seed,
          kp:[p.x,p.y,p.z],vp:[target.x,target.y,target.z],vy:p.yaw});
        registerDeathWeaponDrops(room,target,accepted,Date.now());
        if(sameTeam&&room.cfg.mode==='bomb'&&room.cfg.ff&&(!room.warmupUntil||Date.now()>=room.warmupUntil)){
          p.teamKills=p.teamKills.filter(r=>r>=room.round-1&&r<=room.round);p.teamKills.push(room.round);
          p.money=Math.max(0,(p.money||0)-2500);
          accepted.push({t:'teamkill-penalty',server:true,f:p.id,id:p.id,amount:2500});
          if(p.teamKills.length>=3){removePlayer(room,p,'3 team kills within 2 rounds',true);break;}
        }
      }
      continue;
    }
    if(t==='bot-hit'){
      if(room.botAuthority==='server'||p.role!=='owner'||room.readyGate)continue;
      const target=room.players.get(String(raw.to||'')),botId=Number(raw.bot),bot=Array.isArray(room.botStates)?room.botStates.find(b=>b.i===botId):null;
      const w=String(raw.w||'').toLowerCase(),spec=weapons[w],group=['h','c','s','l'].includes(raw.g)?raw.g:'c';
      const point=raw.p,base=Number(raw.d),ratio=clamp(Number(raw.ar)||1,0.5,2);
      if(!target||target.dead||!bot||!spec||!Number.isFinite(base)||base<=0||base>spec[0]*1.05||!Array.isArray(point)||point.length!==3||!point.every(v=>Number.isFinite(+v)))continue;
      const hitNow=Date.now();
      const sameTeam=(room.cfg.mode==='tdm'||room.cfg.mode==='bomb')&&bot.team===target.team;
      // Warm-up friendly fire may deal damage when enabled, but team-kill penalties are only counted in live rounds.
      if(sameTeam&&!(room.cfg.mode==='bomb'&&room.cfg.ff&&(!room.warmupUntil||hitNow>=room.warmupUntil)))continue;
      const px=+point[0],py=+point[1],pz=+point[2],th=target.duck?54:88;
      if(Math.hypot(px-target.x,pz-target.z)>48||py<target.y-12||py>target.y+th+12)continue;
      let dmg=base*(group==='h'?4:group==='l'?.75:group==='s'?1.25:1)*(sameTeam?.75:1);
      if(target.ar>0&&group!=='l'){const absorbed=(dmg-dmg*ratio*.5)*.5;if(absorbed>target.ar){dmg-=target.ar*2;target.ar=0;}else{target.ar-=absorbed;dmg=dmg*ratio*.5;}}
      target.hp=Math.max(0,target.hp-dmg);
      accepted.push({t:'h',server:true,bot:true,bi:botId,bn:bot.n,bt:bot.team,f:p.id,to:target.id,d:Math.round(base*(sameTeam?.75:1)),ar:ratio,g:group,w,p:[px,py,pz],n:Array.isArray(raw.n)?raw.n.slice(0,3):[0,1,0],m:'bullet'});
      if(target.hp<=0){
        target.dead=true;target.hp=0;target.de++;target.deathAt=hitNow;target.deathPos=[target.x,target.y,target.z];rosterChanged=true;
        bot.fr=(bot.fr||0)+1;
        const seed=crypto.randomInt(1,2147483646);
        accepted.push({t:'d',server:true,bot:true,id:target.id,by:'bot:'+botId,bn:bot.n,bt:bot.team,w,h:group==='h',g:group,dmg:Math.round(base),rs:seed,kp:[bot.x,bot.y,bot.z],vp:[target.x,target.y,target.z],vy:bot.yaw});
        registerDeathWeaponDrops(room,target,accepted,hitNow);
      }
      continue;
    }
    if(t==='bot-kill'){
      if(room.botAuthority==='server'||p.role!=='owner')continue;
      const botId=Number(raw.bot),bot=Array.isArray(room.botStates)?room.botStates.find(b=>b.i===botId):null,shooter=room.players.get(String(raw.by||''));
      if(!bot||!shooter)continue;
      bot.dead=true;bot.hp=0;shooter.k=(shooter.k||0)+1;rosterChanged=true;
      accepted.push({t:'bot-kill',server:true,bot:botId,by:shooter.id,bn:bot.n,bt:bot.team,w:weapons[String(raw.w||'').toLowerCase()]?String(raw.w).toLowerCase():'',g:['h','c','s','l'].includes(raw.g)?raw.g:'c',hs:!!raw.hs});
      const botDrop=registerBotDeathWeaponDrop(room,bot,Date.now());if(botDrop)accepted.push(botDrop);
      continue;
    }
    if(t==='d'||t==='teamkill-kick'||t==='teamkill-penalty')continue;
    if(t==='r'){
      if(p.dead&&Date.now()-p.deathAt>=2200&&room.cfg.mode!=='bomb'){
        p.dead=false;p.hp=100;p.ar=100;p.deathDropIssued=false;p.lastShot=0;p.lastShotData=null;p.x=p.y=p.z=null;p.lastState=0;rosterChanged=true;
        accepted.push({t:'r',server:true,id:p.id,f:p.id});
      }
      continue;
    }
    if(t==='p'){
      const id=String(raw.id||''),uid=String(raw.uid||'');
      if(!weapons[id]||!p.weapons.includes(id)||!Array.isArray(raw.p)||!Array.isArray(raw.v)||raw.p.length!==3||raw.v.length!==3||![...raw.p,...raw.v].every(v=>Number.isFinite(+v)))continue;
      p.weapons=p.weapons.filter(w=>w!==id);if(p.active===id)p.active=p.weapons.find(w=>DROP_GUNS.has(w))||'';
      room.drops.set(uid,{uid,id,pos:raw.p.map(Number),owner:p.id,created:Date.now()});
      accepted.push({...raw,f:p.id});continue;
    }
    if(t==='u'){
      const uid=String(raw.uid||''),drop=room.drops.get(uid);if(!drop||p.x===null||Math.hypot(p.x-drop.pos[0],p.y-drop.pos[1],p.z-drop.pos[2])>220)continue;
      room.drops.delete(uid);p.weapons.push(drop.id);accepted.push({...raw,f:p.id});continue;
    }
    if(t==='g'){if(room.readyGate)continue;
      if(!['hegrenade','flashbang','smokegrenade'].includes(raw.id)||!Array.isArray(raw.p)||!Array.isArray(raw.v)||raw.p.length!==3||raw.v.length!==3||![...raw.p,...raw.v].every(v=>Number.isFinite(+v)))continue;
      p.lastGrenade={id:raw.id,at:Date.now(),origin:raw.p.map(Number)};
      if(raw.id==='hegrenade'){p.lastHe=Date.now();p.lastHePos=raw.p.map(Number);}
      accepted.push({...raw,f:p.id,team:p.team});continue;
    }
    if(t==='bot-melee'){
      if(room.botAuthority!=='server'||room.readyGate||p.dead||p.active!=='knife')continue;
      for(const ev of botRuntime.playerMelee(room,p,Number(raw.bot),raw.g,Date.now())){accepted.push(ev);if(ev.t==='bot-kill'){rosterChanged=true;const deadBot=room.botStates.find(b=>b.i===ev.bot),drop=registerBotDeathWeaponDrop(room,deadBot,Date.now());if(drop)accepted.push(drop);}}
      continue;
    }
    if(t==='bot-grenade'||t==='bot-flash'){
      const g=p.lastGrenade,now=Date.now(),pos=raw.p,expected=t==='bot-flash'?'flashbang':'hegrenade';
      if(room.botAuthority!=='server'||room.readyGate||!g||g.id!==expected||now-g.at<600||now-g.at>8500||
         !Array.isArray(pos)||pos.length!==3||!pos.every(v=>Number.isFinite(+v))||
         Math.hypot(+pos[0]-g.origin[0],+pos[1]-g.origin[1],+pos[2]-g.origin[2])>2200)continue;
      p.lastGrenade=null;
      if(t==='bot-grenade')for(const ev of botRuntime.grenade(room,p,pos,now)){accepted.push(ev);if(ev.t==='bot-kill'){rosterChanged=true;const deadBot=room.botStates.find(b=>b.i===ev.bot),drop=registerBotDeathWeaponDrop(room,deadBot,now);if(drop)accepted.push(drop);}}
      else botRuntime.flash(room,p,pos,now);
      continue;
    }
    if(t==='bomb-warmup-reset'){continue;}
    if(t==='bomb-newround'){
      if(p.role!=='owner'&&p.role!=='admin')continue;
      const r=Math.max(room.round+1,Number(raw.round)||room.round+1);room.round=r;if(room.botMap)botRuntime.resetRound(room,Date.now());accepted.push({...raw,f:p.id,round:r});continue;
    }
    if(t==='bomb-plant'){
      room.bombPlanted=true;room.bombPos=Array.isArray(raw.p)?raw.p.map(Number):null;
      accepted.push({...raw,f:p.id});continue;
    }
    if(t==='bomb-drop'){room.bombPlanted=false;room.bombPos=null;room.bombCarrier=null;accepted.push({...raw,f:p.id});continue;}
    if(t==='bomb-pick'){room.bombCarrier=String(raw.by||p.id);accepted.push({...raw,f:p.id});continue;}
    if(t==='bomb-round'){room.bombPlanted=false;room.bombPos=null;room.bombCarrier=null;accepted.push({...raw,f:p.id});continue;}
    if(t==='rl'||t==='in'){accepted.push({...raw,f:p.id});}
  }
  const statePayload={a:[p.id,x,y,z,p.yaw,p.pitch,p.duck?1:0,p.dead?1:0,p.active||a[8]||'',a[9],a[10]],e:accepted,
    ...(p.role==='owner'&&Array.isArray(room.botStates)?{bots:room.botStates}:{})};
  broadcast(room,{type:'snapshot',payload:statePayload},p.ws);
  if(acknowledgeBombWarmupReset){p.x=p.y=p.z=null;p.lastState=0;send(p.ws,{type:'bomb-warmup-reset-ok'});}
  if(room.botAuthority!=='server'&&p.role==='owner'&&accepted.some(ev=>(ev.t==='h'&&ev.bot)||(ev.t==='d'&&ev.bot)||ev.t==='bot-kill'))send(p.ws,{type:'bot-stats',bots:room.botStates||[]});
  const botAckEvents=accepted.filter(ev=>((ev.t==='bot-hurt'||ev.t==='bot-kill')&&ev.by===p.id)||(ev.t==='p'&&String(ev.by||'').startsWith('bot:')));
  if(room.botAuthority==='server'&&botAckEvents.length)send(p.ws,{type:'bot-state',bots:botRuntime.snapshot(room),events:botAckEvents});
  const attackerEvents=accepted.filter(ev=>ev.t==='d'||ev.t==='teamkill-penalty');
  if(attackerEvents.length)send(p.ws,{type:'snapshot',payload:{a:statePayload.a,e:attackerEvents}});
  const selfDropEvents=accepted.filter(ev=>ev.t==='p'&&ev.by===p.id);
  if(selfDropEvents.length)send(p.ws,{type:'snapshot',payload:{a:statePayload.a,e:selfDropEvents}});
  if(rosterChanged){room.lastRosterAt=now;sendRoster(room);}else if(!room.lastRosterAt||now-room.lastRosterAt>1000){room.lastRosterAt=now;sendRoster(room);}
}
function botMapMessage(room,p,m){
  if(!room||p.role!=='owner'||room.botAuthority!=='server')return;
  if(m.type==='bot-map-start'){
    const nodeCount=+m.nodeCount,triangleCount=+m.triangleCount||0,boxCount=+m.boxCount||0;
    const nodeChunks=+m.nodeChunks,triangleChunks=+m.triangleChunks||0,boxChunks=+m.boxChunks||0;
    if(!Number.isInteger(nodeCount)||nodeCount<1||nodeCount>60000||!Number.isInteger(nodeChunks)||nodeChunks<1||nodeChunks>750||
       !Number.isInteger(triangleCount)||triangleCount<0||triangleCount>120000||
       !Number.isInteger(boxCount)||boxCount<0||boxCount>12000||
       nodeChunks!==Math.ceil(nodeCount/100)||triangleChunks!==Math.ceil(triangleCount/120)||boxChunks!==Math.ceil(boxCount/100)){
      return send(p.ws,{type:'bot-map-error',error:'Navigation/collision package exceeds limits'});
    }
    room.botMapUpload={id:String(m.id||''),nodeCount,triangleCount,boxCount,nodeChunks,triangleChunks,boxChunks,
      nodes:new Array(nodeChunks),triangles:new Array(triangleChunks),boxes:new Array(boxChunks),
      B:m.B,C:clamp(+m.C||64,16,256),nx:+m.nx||1,nz:+m.nz||1,spawns:m.spawns||{},sites:m.sites||[],killY:+m.killY||-1e6,
      createdAt:Date.now()};
    return;
  }
  const u=room.botMapUpload;if(!u||String(m.id||'')!==u.id)return;
  if(m.type==='bot-map-nodes'){
    const q=+m.seq;if(!Number.isInteger(q)||q<0||q>=u.nodeChunks||!Array.isArray(m.rows)||m.rows.length>100)return;
    u.nodes[q]=m.rows;return;
  }
  if(m.type==='bot-map-triangles'){
    const q=+m.seq;if(!Number.isInteger(q)||q<0||q>=u.triangleChunks||!Array.isArray(m.values)||m.values.length>1080||m.values.length%9)return;
    u.triangles[q]=m.values;return;
  }
  if(m.type==='bot-map-boxes'){
    const q=+m.seq;if(!Number.isInteger(q)||q<0||q>=u.boxChunks||!Array.isArray(m.rows)||m.rows.length>100)return;
    u.boxes[q]=m.rows;return;
  }
  if(m.type==='bot-map-end'){
    if(u.nodes.some(v=>!v)||u.triangleChunks&&u.triangles.some(v=>!v)||u.boxChunks&&u.boxes.some(v=>!v)){room.botMapUpload=null;return send(p.ws,{type:'bot-map-error',error:'Incomplete navigation upload'});}
    try{
      const nodes=u.nodes.flat(),triangles=u.triangles.flat(),boxes=u.boxes.flat();
      if(nodes.length!==u.nodeCount||triangles.length!==u.triangleCount*9||boxes.length!==u.boxCount)throw new Error('Map chunk count mismatch');
      room.botMap=botRuntime.buildMap({B:u.B,C:u.C,nx:u.nx,nz:u.nz,nodes,triangles,boxes,spawns:u.spawns,sites:u.sites,killY:u.killY});
      room.botMapUpload=null;botRuntime.resetRoom(room,Date.now());
      send(p.ws,{type:'bot-map-ready',nodes:room.botMap.nodes.length,triangles:room.botMap.triangles.length,boxes:room.botMap.boxes.length});
      broadcast(room,{type:'bot-map-status',ready:true,bots:room.cfg.bots});
    }catch(e){room.botMapUpload=null;console.warn('[bot-map]',e.message);send(p.ws,{type:'bot-map-error',error:e.message||'Could not build server bot map'});}
  }
}
function handleAdmin(room,p,m){
  if(!admin(p))return send(p.ws,{type:'admin-result',ok:false,error:'Admin permission required'});
  const target=room.players.get(String(m.target||'')),action=String(m.action||'');
  if(action==='start'){room.startedAt=0;room.warmupUntil=0;room.readyGate=true;for(const q of room.players.values())q.ready=false;broadcast(room,{type:'start',startedAt:Date.now(),warmupUntil:0,waiting:true});return send(p.ws,{type:'admin-result',ok:true,message:'Match starting · waiting for players to choose teams'});}
  if(!target)return send(p.ws,{type:'admin-result',ok:false,error:'Player not found'});
  if(target.role==='owner')return send(p.ws,{type:'admin-result',ok:false,error:'Room owner is protected'});
  if(action==='kick'||action==='ban'){
    if(action==='ban')room.bans.add(target.id);
    room.players.delete(target.id);send(target.ws,{type:'kicked',reason:action==='ban'?'Banned by room owner/admin':'Kicked by room owner/admin'});
    try{target.ws.close(4001,'Removed from room');}catch{}
    sendRoster(room);completeReadyGate(room);send(p.ws,{type:'admin-result',ok:true,message:action.toUpperCase()+' complete'});return;
  }
  if(p.role!=='owner')return send(p.ws,{type:'admin-result',ok:false,error:'Only owner can change admin roles'});
  if(action==='promote')target.role='admin';
  else if(action==='demote')target.role='player';
  else return send(p.ws,{type:'admin-result',ok:false,error:'Unknown action'});
  sendRoster(room);send(p.ws,{type:'admin-result',ok:true,message:'Role updated'});
}
function handleMessage(ws,m){
  if(m.type==='ping'){send(ws,{type:'pong',time:Number(m.time)||Date.now()});return;}
  const p=ws.player,room=ws.room;
  if(!p){if(m.type==='join')return handleJoin(ws,m);return send(ws,{type:'error',error:'Join a room first'});}
  if(!room||room.players.get(p.id)!==p)return;
  if(m.type==='chat'){
    const now=Date.now(),channel=m.channel==='team'?'team':m.channel==='global'?'global':'';
    const text=String(m.text||'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,180);
    if(!channel||!text)return;
    const persist=()=>room.chatModeration.set(p.id,{lastAt:p.chatLastAt||0,violations:p.chatViolations||0,mutedUntil:p.chatMutedUntil||0});
    if(p.chatMutedUntil>now){
      send(p.ws,{type:'chat-status',state:'muted',remainingMs:p.chatMutedUntil-now});return;
    }
    if(p.chatMutedUntil&&p.chatMutedUntil<=now)p.chatMutedUntil=0;
    if(p.chatLastAt&&now-p.chatLastAt<1500){
      p.chatViolations=(p.chatViolations||0)+1;
      const remainingMs=1500-(now-p.chatLastAt);
      p.chatLastAt=now;
      if(p.chatViolations>=4){
        p.chatMutedUntil=now+30000;p.chatViolations=0;persist();
        send(p.ws,{type:'chat-status',state:'muted',remainingMs:30000});return;
      }
      persist();send(p.ws,{type:'chat-status',state:'cooldown',remainingMs});return;
    }
    p.chatLastAt=now;p.chatViolations=0;persist();
    const payload={type:'chat',channel,id:p.id,name:p.name,text,team:p.team,at:now};
    if(channel==='team'){
      for(const recipient of room.players.values())if(recipient.team===p.team)send(recipient.ws,payload);
    }else{
      for(const activeRoom of rooms.values())for(const recipient of activeRoom.players.values())send(recipient.ws,payload);
    }
    return;
  }
  if(m.type==='fall-death'){
    if(p.dead)return;
    const x=Number(m.x),y=Number(m.y),z=Number(m.z),killY=Number(m.killY);
    if(![x,y,z,killY].every(Number.isFinite)||Math.max(Math.abs(x),Math.abs(y),Math.abs(z),Math.abs(killY))>2e6||y>killY+2)return;
    if(p.x!==null&&p.x!==undefined&&Math.hypot(x-p.x,z-p.z)>1800)return;
    if(p.y!==null&&p.y!==undefined&&y>p.y+120)return;
    const now=Date.now();p.x=x;p.y=y;p.z=z;p.lastState=now;p.dead=true;p.hp=0;p.de=(p.de||0)+1;p.deathAt=now;p.deathPos=[x,y,z];p.deathDropIssued=false;p.lastShot=0;p.lastShotData=null;
    const events=[{t:'d',server:true,id:p.id,by:'world',w:'fall',h:false,g:'c',dmg:0,rs:crypto.randomInt(1,2147483646),kp:null,vp:[x,y,z],vy:p.yaw||0}];
    registerDeathWeaponDrops(room,p,events,now);
    const payload={a:[p.id,x,y,z,p.yaw||0,p.pitch||0,p.duck?1:0,1,p.active||'',-1,-1],e:events};
    broadcast(room,{type:'snapshot',payload},p.ws);send(p.ws,{type:'snapshot',payload});sendRoster(room);return;
  }
  if(m.type==='bot-map-start'||m.type==='bot-map-nodes'||m.type==='bot-map-triangles'||m.type==='bot-map-boxes'||m.type==='bot-map-end')return botMapMessage(room,p,m);
  if(m.type==='snapshot')return acceptSnapshot(room,p,m);
  if(m.type==='bot-objective'){
    if(p.role!=='owner'||room.cfg.mode!=='bomb')return;
    const v=m,validPoint=q=>q&&[q.x,q.y,q.z].every(n=>Number.isFinite(+n)&&Math.abs(+n)<2e6)?{x:+q.x,y:+q.y,z:+q.z}:null;
    const carrier=v.carrier&&((v.carrier.kind==='bot'&&Number.isInteger(+v.carrier.index)&&+v.carrier.index>=0&&+v.carrier.index<16)?{kind:'bot',index:+v.carrier.index}:(v.carrier.kind==='player'&&typeof v.carrier.id==='string'&&v.carrier.id.length<=40?{kind:'player',id:v.carrier.id}:null));
    room.botObjective={round:clamp(Math.round(+v.round||1),1,9999),phase:['waiting','warmup','freeze','live','end'].includes(v.phase)?v.phase:'live',planted:!!v.planted,timeLeft:clamp(Number.isFinite(+v.timeLeft)?+v.timeLeft:0,0,180),bomb:validPoint(v.bomb),site:validPoint(v.site)?Object.assign(validPoint(v.site),{r:clamp(+v.site.r||260,50,1200)}):null,carrier,drop:validPoint(v.drop),at:Date.now()};
    return;
  }
  if(m.type==='team'){if(['T','CT','p'].includes(m.team))p.team=m.team;sendRoster(room);return;}
  if(m.type==='ready'){p.ready=true;completeReadyGate(room);sendRoster(room);return;}
  if(m.type==='loadout'){
    if(!Array.isArray(m.weapons)||m.weapons.length>8)return strike(room,p,'Invalid weapon inventory');
    p.weapons=m.weapons.filter(x=>typeof x==='string'&&weapons[x.toLowerCase()]).map(x=>x.toLowerCase());if(!p.weapons.includes(p.active))p.active=p.weapons.find(id=>DROP_GUNS.has(id))||p.weapons[0]||'';return;
  }
  if(m.type==='graffiti'){
    const v=[m.x,m.y,m.z,m.nx,m.ny,m.nz].map(Number),idx=Number(m.index)||0,custom=typeof m.custom==='string'?m.custom:'',iw=Math.round(Number(m.w)||128),ih=Math.round(Number(m.h)||128);
    if(!v.every(Number.isFinite)||v.slice(0,3).some(n=>Math.abs(n)>2e6)||v.slice(3).some(n=>Math.abs(n)>1.01)||Math.hypot(v[3],v[4],v[5])<.9||Math.hypot(v[3],v[4],v[5])>1.1||idx<0||idx>7||iw<1||ih<1||iw>1028||ih>1028||custom.length>4000000||!/^$|^data:image\/png;base64,/.test(custom))return;
    const now=Date.now();if(now-(p.lastGraffiti||0)<1500)return;p.lastGraffiti=now;
    broadcast(room,{type:'graffiti',id:p.id,x:v[0],y:v[1],z:v[2],nx:v[3],ny:v[4],nz:v[5],index:idx,w:iw,h:ih,custom},p.ws);return;
  }
  if(m.type==='ragdoll'){
    const pts=m.points,now=Date.now();
    // Ragdolls are cosmetic physics and may be launched by bullets, grenades or C4.
    // Drop invalid corpse snapshots; never turn ragdoll motion into player strikes/kicks.
    if(!p.dead||!Array.isArray(pts)||pts.length<24||pts.length>120||pts.length%6||pts.some(v=>!Number.isFinite(+v)||Math.abs(+v)>2e6))return;
    if(now-p.lastRag<1000/MAX_RAGDOLL_RATE-2)return;
    p.lastRag=now;broadcast(room,{type:'ragdoll',id:p.id,points:pts.map(Number),rest:!!m.rest},p.ws);return;
  }
  if(m.type==='admin')return handleAdmin(room,p,m);
  if(m.type==='leave'){room.players.delete(p.id);ws.room=null;ws.player=null;sendRoster(room);completeReadyGate(room);return;}
}
wss.on('connection',(ws)=>{
  ws.isAlive=true;
  ws.on('pong',()=>{ws.isAlive=true;});
  ws.on('message',raw=>{let m;try{m=JSON.parse(raw.toString());}catch{return send(ws,{type:'error',error:'Bad JSON'});}try{handleMessage(ws,m);}catch(e){console.error('[ws]',e);send(ws,{type:'error',error:'Server error'});}});
  ws.on('close',()=>{const p=ws.player,r=ws.room;if(p&&r&&r.players.get(p.id)===p){r.players.delete(p.id);sendRoster(r);completeReadyGate(r);if(!r.players.size)r.lastEmpty=Date.now();}});
  ws.on('error',e=>console.warn('[ws]',e.message));
});

let botServerLast=Date.now();
setInterval(()=>{
  const now=Date.now(),dt=clamp((now-botServerLast)/1000,.01,.1);botServerLast=now;
  for(const room of rooms.values()){
    if(room.botAuthority!=='server'||!room.botMap||!room.cfg.bots||room.readyGate||!room.startedAt)continue;
    let events=[];
    try{events=botRuntime.tick(room,dt,now)||[];}catch(e){console.error('[server bot AI]',room.code,e);}
    for(const ev of events.slice()){
      if(ev&&ev.t==='bot-kill'&&Number.isInteger(ev.bot)){const deadBot=room.botStates.find(b=>b.i===ev.bot),drop=registerBotDeathWeaponDrop(room,deadBot,now);if(drop)events.push(drop);}
      if(ev&&ev.t==='d'&&ev.server&&ev.bot){const victim=room.players.get(String(ev.id||''));if(victim)registerDeathWeaponDrops(room,victim,events,now);}
    }
    if(now-(room.botLastBroadcast||0)>=100||events.length){
      room.botLastBroadcast=now;
      broadcast(room,{type:'bot-state',bots:botRuntime.snapshot(room),events});
      if(events.some(e=>e.t==='d'))sendRoster(room);
    }
  }
},50).unref();

setInterval(()=>{for(const ws of wss.clients){if(ws.isAlive===false){try{ws.terminate();}catch(_){}continue;}ws.isAlive=false;try{ws.ping();}catch(_){}}},30000).unref();
setInterval(()=>{const now=Date.now();for(const [code,r] of rooms)if(!r.players.size&&r.lastEmpty&&now-r.lastEmpty>30*60*1000)rooms.delete(code);},60000).unref();
server.listen(PORT,HOST,()=>console.log('Block Gun Game socket listening on '+PORT));
