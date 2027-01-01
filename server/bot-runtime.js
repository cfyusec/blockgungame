'use strict';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const TAU = Math.PI * 2;
const BOT_DIFFICULTY = [
  {skill:.34,reaction:[620,900],headshot:.015,accuracy:.19,track:.18,spread:.105,aimNoise:20,turn:135,crouch:.08},
  {skill:.50,reaction:[430,650],headshot:.04,accuracy:.29,track:.22,spread:.082,aimNoise:15,turn:165,crouch:.13},
  {skill:.66,reaction:[300,480],headshot:.10,accuracy:.39,track:.27,spread:.064,aimNoise:10,turn:195,crouch:.18},
  {skill:.80,reaction:[210,360],headshot:.18,accuracy:.49,track:.31,spread:.050,aimNoise:7,turn:220,crouch:.23}
];
const difficultyOf = room => clamp(Math.round(Number.isFinite(+room?.cfg?.diff)?+room.cfg.diff:1),0,3);
const normAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
const dist2 = (a,b) => (a.x-b.x)**2 + (a.z-b.z)**2;

function makeHeap() {
  const a=[];
  return {
    push(v){let i=a.length;a.push(v);while(i){const p=(i-1)>>1;if(a[p].f<=v.f)break;a[i]=a[p];i=p;}a[i]=v;},
    pop(){if(!a.length)return null;const root=a[0],last=a.pop();if(a.length){let i=0;while(true){let l=i*2+1,r=l+1;if(l>=a.length)break;let c=r<a.length&&a[r].f<a[l].f?r:l;if(a[c].f>=last.f)break;a[i]=a[c];i=c;}a[i]=last;}return root;},
    get size(){return a.length;}
  };
}

function rayAabb(o,d,max,b) {
  let lo=0,hi=max;
  for(const k of ['x','y','z']){
    const v=o[k],dv=d[k],mn=b[k+'0'],mx=b[k+'1'];
    if(Math.abs(dv)<1e-9){if(v<mn||v>mx)return Infinity;continue;}
    let a=(mn-v)/dv,c=(mx-v)/dv;if(a>c){const t=a;a=c;c=t;}
    lo=Math.max(lo,a);hi=Math.min(hi,c);if(lo>hi)return Infinity;
  }
  return lo>=0&&lo<=max?lo:Infinity;
}
function rayTri(o,d,max,t) {
  const ax=t[0],ay=t[1],az=t[2],e1x=t[3]-ax,e1y=t[4]-ay,e1z=t[5]-az,e2x=t[6]-ax,e2y=t[7]-ay,e2z=t[8]-az;
  const px=d.y*e2z-d.z*e2y,py=d.z*e2x-d.x*e2z,pz=d.x*e2y-d.y*e2x,det=e1x*px+e1y*py+e1z*pz;
  if(Math.abs(det)<1e-8)return Infinity;
  const inv=1/det,tx=o.x-ax,ty=o.y-ay,tz=o.z-az,u=(tx*px+ty*py+tz*pz)*inv;
  if(u<0||u>1)return Infinity;
  const qx=ty*e1z-tz*e1y,qy=tz*e1x-tx*e1z,qz=tx*e1y-ty*e1x,v=(d.x*qx+d.y*qy+d.z*qz)*inv;
  if(v<0||u+v>1)return Infinity;
  const hit=(e2x*qx+e2y*qy+e2z*qz)*inv;
  return hit>1&&hit<max?hit:Infinity;
}
function rayCylinder(o,d,max,p,r=20,height=76) {
  const ox=o.x-p.x,oz=o.z-p.z,a=d.x*d.x+d.z*d.z;
  if(a<1e-8)return Infinity;
  const b=2*(ox*d.x+oz*d.z),c=ox*ox+oz*oz-r*r,disc=b*b-4*a*c;
  if(disc<0)return Infinity;
  const root=Math.sqrt(disc),t1=(-b-root)/(2*a),t2=(-b+root)/(2*a);
  for(const t of [t1,t2])if(t>1&&t<max){const y=o.y+d.y*t;if(y>=p.y-3&&y<=p.y+height)return t;}
  return Infinity;
}
function nearestNode(map,p) {
  if(!map||!map.nodes.length)return -1;
  const ix=Math.floor((p.x-map.B.x0)/map.C),iz=Math.floor((p.z-map.B.z0)/map.C);
  let best=-1,score=Infinity;
  for(let r=0;r<=2;r++)for(let x=-r;x<=r;x++)for(let z=-r;z<=r;z++){
    if(r&&Math.abs(x)!==r&&Math.abs(z)!==r)continue;
    const ids=map.grid.get((ix+x)*map.nz+iz+z);if(!ids)continue;
    for(const id of ids){const n=map.nodes[id],v=dist2(n,p)+(n.y-p.y)**2*2;if(v<score){score=v;best=id;}}
  }
  if(best>=0)return best;
  for(let i=0;i<map.nodes.length;i++){const n=map.nodes[i],v=dist2(n,p)+(n.y-p.y)**2*2;if(v<score){score=v;best=i;}}
  return best;
}
function findPath(map,start,goal,team) {
  if(start<0||goal<0||start===goal)return start===goal?[start]:null;
  if(map.component&&map.component[start]!==map.component[goal])return null;
  const open=makeHeap(),g=new Map([[start,0]]),from=new Map(),closed=new Set(),goalN=map.nodes[goal],danger=map.danger[team]||[];
  const heuristic=i=>{const n=map.nodes[i];return Math.hypot(n.x-goalN.x,n.z-goalN.z)+Math.abs(n.y-goalN.y)*.55;};
  open.push({i:start,f:heuristic(start)});
  let visits=0;
  while(open.size&&visits++<Math.min(16000,map.nodes.length*2)){
    const cur=open.pop();if(closed.has(cur.i))continue;
    if(cur.i===goal){const path=[goal];let q=goal;while(from.has(q)){q=from.get(q);path.push(q);}path.reverse();return path;}
    closed.add(cur.i);const n=map.nodes[cur.i],base=g.get(cur.i)||0;
    for(const edge of (map.edgeMeta&&map.edgeMeta[cur.i])||n.a.map(to=>({to,len:Math.hypot(map.nodes[to].x-n.x,map.nodes[to].z-n.z),dy:map.nodes[to].y-n.y,jump:false,crouch:false}))){const id=edge.to;if(closed.has(id))continue;const len=edge.len+Math.abs(edge.dy)*1.1+(edge.jump?24:0)+(edge.crouch?8:0);
      const risk=clamp(Number(danger[id])||0,0,100)*.7,ng=base+len+risk;
      if(ng<(g.get(id)??Infinity)){g.set(id,ng);from.set(id,cur.i);open.push({i:id,f:ng+heuristic(id)});}
    }
  }
  return null;
}

function createBotRuntime(weaponSpecs) {
  const specs=weaponSpecs||{};
  function buildMap(data) {
    if(!data||!Array.isArray(data.nodes)||!data.nodes.length||data.nodes.length>60000)throw new Error('Invalid bot navigation nodes');
    const nodes=data.nodes.map((a,i)=>{
      if(!Array.isArray(a)||a.length<6)throw new Error('Malformed navigation node '+i);
      const x=+a[0],y=+a[1],z=+a[2],ix=+a[3],iz=+a[4],edges=Array.isArray(a[5])?a[5].filter(v=>Number.isInteger(v)&&v>=0&&v<data.nodes.length):[];
      if(![x,y,z,ix,iz].every(Number.isFinite))throw new Error('Non-finite navigation node');
      return{x,y,z,ix,iz,a:edges};
    });
    const B=data.B||{x0:-2000,x1:2000,z0:-2000,z1:2000},C=clamp(+data.C||64,16,256),nz=clamp(Math.round(+data.nz||1),1,10000),grid=new Map();
    nodes.forEach((n,i)=>{const k=n.ix*nz+n.iz;let q=grid.get(k);if(!q)grid.set(k,q=[]);q.push(i);});
    const boxes=[];
    for(const b of (Array.isArray(data.boxes)?data.boxes:[]).slice(0,12000)){
      if(!Array.isArray(b)||b.length<6)continue;const q={x0:+b[0],y0:+b[1],z0:+b[2],x1:+b[3],y1:+b[4],z1:+b[5]};
      if(Object.values(q).every(Number.isFinite)&&q.x0<q.x1&&q.y0<q.y1&&q.z0<q.z1)boxes.push(q);
    }
    const triangles=[];
    if(Array.isArray(data.triangles))for(let i=0;i+8<data.triangles.length;i+=9){const t=data.triangles.slice(i,i+9).map(Number);if(t.every(Number.isFinite))triangles.push(t);}
    // Pre-scan every validated nav edge before the map becomes available to bots.
    const edgeMeta=nodes.map(n=>n.a.map(to=>{const m=nodes[to],dy=m.y-n.y,len=Math.hypot(m.x-n.x,m.z-n.z);return{to,len,dy,jump:dy>18&&dy<=112,drop:dy< -24,crouch:boxes.some(w=>w.x0<=((n.x+m.x)*.5)&&w.x1>=((n.x+m.x)*.5)&&w.z0<=((n.z+m.z)*.5)&&w.z1>=((n.z+m.z)*.5)&&w.y0>Math.min(n.y,m.y)+34&&w.y0<Math.min(n.y,m.y)+72)};}));
    const component=new Int32Array(nodes.length);component.fill(-1);let componentCount=0;
    for(let i=0;i<nodes.length;i++)if(component[i]<0){const stack=[i];component[i]=componentCount;while(stack.length){const u=stack.pop();for(const e of edgeMeta[u])if(component[e.to]<0){component[e.to]=componentCount;stack.push(e.to);}}componentCount++;}
    const cell=384,geoGrid=new Map(),globalTris=[];
    const addTri=(t,i)=>{
      const xs=[t[0],t[3],t[6]],zs=[t[2],t[5],t[8]],x0=Math.floor(Math.min(...xs)/cell),x1=Math.floor(Math.max(...xs)/cell),z0=Math.floor(Math.min(...zs)/cell),z1=Math.floor(Math.max(...zs)/cell);
      if((x1-x0+1)*(z1-z0+1)>36){globalTris.push(i);return;}
      for(let x=x0;x<=x1;x++)for(let z=z0;z<=z1;z++){const k=x+','+z;let a=geoGrid.get(k);if(!a)geoGrid.set(k,a=[]);a.push(i);}
    };
    triangles.forEach(addTri);
    const spawns=data.spawns||{},sites=Array.isArray(data.sites)?data.sites.filter(q=>q&&[q.x,q.y,q.z].every(Number.isFinite)).slice(0,8):[];
    return{B,C,nz,nodes,grid,boxes,triangles,geoGrid,globalTris,cell,spawns,sites,edgeMeta,component,componentCount,killY:Number(data.killY)||-1e6,danger:{T:new Float32Array(nodes.length),CT:new Float32Array(nodes.length)}};
  }
  function blocked(map,o,d,max) {
    if(!map)return false;
    let nearest=Infinity;
    for(const b of map.boxes){const t=rayAabb(o,d,max,b);if(t<nearest)nearest=t;}
    const steps=Math.max(1,Math.ceil(max/(map.cell*.75))),seen=new Set(),ids=new Set(map.globalTris);
    for(let i=0;i<=steps;i++){const t=max*i/steps,k=Math.floor((o.x+d.x*t)/map.cell)+','+Math.floor((o.z+d.z*t)/map.cell),a=map.geoGrid.get(k);if(a)for(const id of a)ids.add(id);}
    for(const id of ids){const t=rayTri(o,d,max,map.triangles[id]);if(t<nearest)nearest=t;}
    return nearest<max-4;
  }
  function canSee(map,bot,p) {
    const dx=p.x-bot.x,dy=(p.y+(p.duck?38:52))-(bot.y+64),dz=p.z-bot.z,h=Math.hypot(dx,dz),len=Math.hypot(h,dy);
    if(len<1||len>2450)return false;
    const wanted=Math.atan2(-dx,-dz),da=Math.abs(normAngle(wanted-bot.yaw));
    if(da>140*Math.PI/360)return false;
    const pitch=Math.atan2(dy,Math.max(1,h));if(Math.abs(normAngle(pitch-bot.pitch))>78*Math.PI/360)return false;
    const d={x:dx/len,y:dy/len,z:dz/len},o={x:bot.x,y:bot.y+64,z:bot.z};
    return !blocked(map,o,d,len);
  }
  function spawnBot(room,b,now) {
    const map=room.botMap,team=b.team,list=(map.spawns[team]&&map.spawns[team].length?map.spawns[team]:map.spawns.p)||[];
    let p=list.length?list[(Math.random()*list.length)|0]:null;
    if(!p){let best=0;for(let i=1;i<map.nodes.length;i++)if(Math.random()<.02)best=i;const n=map.nodes[best];p=n;}
    b.x=p.x;b.y=p.y;b.z=p.z;b.yaw=Number(p.yaw)||0;b.pitch=0;b.hp=100;b.ar=100;b.dead=false;b.deadAt=0;b.plantProgress=0;b.plantSentRound=0;b.defuseProgress=0;b.defuseSentRound=0;b.weapon=b.baseWeapon;
    b.clip=(specs[b.weapon]&&specs[b.weapon][4])||30;b.blindUntil=0;b.reloadAt=0;b.nextFire=now+300+Math.random()*500;b.reactionAt=0;b.target=null;b.aimHead=false;b.aimNoise=0;b.lastSeen=null;b.investigate=null;b.aimTrack=0;b.path=null;b.pathAt=0;b.pathGoal=-1;b.jumping=false;b.jumpVy=0;b.jumpTargetX=0;b.jumpTargetY=0;b.jumpTargetZ=0;b.jumpAt=0;b.duck=false;b.duckUntil=0;b.nextDuck=now+900;b.state='PATROL';b.strafeAt=now+500;b.strafe=1;b.fr=b.fr||0;b.de=b.de||0;b.ragSeed=0;
  }
  function resetRoom(room,now=Date.now()) {
    if(!room.botMap)return;
    const count=room.cfg.bots,tdm=['tdm','bomb'].includes(room.cfg.mode),Tcount=tdm?Math.ceil(count/2):0;
    room.botStates=[];
    for(let i=0;i<count;i++){
      const team=tdm?(i<Tcount?'T':'CT'):'p',weapon=room.cfg.mode==='sniper'?'awp':room.cfg.mode==='pistol'?'deagle':room.cfg.mode==='knife'?'knife':(team==='T'?'ak47':'m4a1'),profile=BOT_DIFFICULTY[difficultyOf(room)];
      const b={i,n:(tdm?team+' Bot ':'Bot ')+(i+1),team,x:0,y:0,z:0,yaw:0,pitch:0,duck:false,dead:false,hp:100,ar:100,weapon,baseWeapon:weapon,fr:0,de:0,state:'PATROL',path:null,target:null,skill:clamp(profile.skill+((i%5)-2)*.018,.2,.9),turnSpeed:profile.turn};
      room.botStates.push(b);spawnBot(room,b,now);
    }
    room.botStateAt=0;room.botLastTick=now;room.botLastBroadcast=0;room.botSounds=[];room.botRound=room.round||1;
  }
  function resetRound(room,now=Date.now()) {
    if(!room.botMap||!Array.isArray(room.botStates))return;
    for(const b of room.botStates){const fr=b.fr||0,de=b.de||0;spawnBot(room,b,now);b.fr=fr;b.de=de;}
    room.botSounds=[];room.botRound=room.round||1;room.botLastTick=now;
  }
  function snapshot(room) {
    return (room.botStates||[]).map(b=>({i:b.i,n:b.n,team:b.team,x:+b.x.toFixed(1),y:+b.y.toFixed(1),z:+b.z.toFixed(1),yaw:+b.yaw.toFixed(3),pitch:+b.pitch.toFixed(3),duck:!!b.duck,dead:!!b.dead,hp:b.hp,ar:b.ar,w:b.weapon,fr:b.fr||0,de:b.de||0,state:b.state,spotted:b.target||'',spotTeam:b.target?b.team:'',ragSeed:b.ragSeed||0}));
  }
  function noteSound(room,point,team,kind,now=Date.now()) {
    if(!room.botMap||!point||![point.x,point.y,point.z].every(Number.isFinite))return;
    const nav=room.botMap,id=nearestNode(nav,point);if(id>=0){const t=team==='CT'?'T':'CT';nav.danger[t][id]=Math.min(100,nav.danger[t][id]+(kind==='gunfire'?30:12));}
    room.botSounds=room.botSounds||[];room.botSounds.push({x:point.x,y:point.y,z:point.z,team,kind,at:now});if(room.botSounds.length>40)room.botSounds.splice(0,room.botSounds.length-40);
  }
  function applyDamage(room,bot,damage,group,now) {
    const ratio=group==='l'?1:1.2;let actual=damage;
    if(bot.ar>0&&group!=='l'){const absorbed=(damage-damage*ratio*.5)*.5;if(absorbed>bot.ar){actual=damage-bot.ar*2;bot.ar=0;}else{bot.ar-=absorbed;actual=damage*ratio*.5;}}
    bot.hp=Math.max(0,bot.hp-actual);
    if(bot.hp<=0&&!bot.dead){bot.dead=true;bot.deadAt=now;bot.de++;bot.ragSeed=((bot.i+1)*7919+(room.round||1)*104729+now)|0;bot.state='DEAD';return true;}
    return false;
  }
  function playerShot(room,p,shot,now) {
    if(!room.botMap||!Array.isArray(room.botStates)||!shot)return [];
    const o=shot.o,d=shot.d,w=shot.weapon,spec=specs[w];if(!spec)return [];
    let best=Infinity,hit=null,group='c';
    for(const b of room.botStates){if(b.dead||b.team===p.team&&['tdm','bomb'].includes(room.cfg.mode))continue;
      const t=rayCylinder(o,d,Math.min(best,spec[3]),b,22,76);if(t>=best)continue;
      const end={x:o.x+d.x*t,y:o.y+d.y*t,z:o.z+d.z*t};if(blocked(room.botMap,o,d,t))continue;
      best=t;hit=b;const headY=b.y+58;group=end.y>headY?'h':(end.y<b.y+22?'l':'c');
    }
    if(!hit)return [];
    const base=Math.max(1,spec[0]*Math.pow(spec[1],best/500)),damage=base*(group==='h'?4:group==='l'?.75:1),dead=applyDamage(room,hit,damage,group,now);
    const events=[{t:'bot-hurt',server:true,bot:hit.i,hp:hit.hp,ar:hit.ar,by:p.id,w,p:[o.x+d.x*best,o.y+d.y*best,o.z+d.z*best],g:group}];
    if(dead){p.k=(p.k||0)+1;events.push({t:'bot-kill',server:true,bot:hit.i,by:p.id,bn:hit.n,bt:hit.team,w,g:group,hs:group==='h'});}
    return events;
  }
  function playerMelee(room,p,botId,group,now) {
    if(!room.botMap||!Array.isArray(room.botStates)||p.dead)return [];
    const bot=room.botStates.find(b=>b.i===botId);if(!bot||bot.dead)return [];
    const teamMode=['tdm','bomb'].includes(room.cfg.mode),sameTeam=teamMode&&bot.team===p.team;
    if(sameTeam&&!(room.cfg.mode==='bomb'&&room.cfg.ff))return [];
    const dx=bot.x-p.x,dz=bot.z-p.z,d=Math.hypot(dx,dz)||1;
    if(d>102||Math.abs(bot.y-p.y)>72)return [];
    const fx=-Math.sin(p.yaw||0),fz=-Math.cos(p.yaw||0);
    if((dx*fx+dz*fz)/d<.25)return [];
    const oy=p.y+(p.duck?36:64),ty=bot.y+40,len=Math.hypot(dx,ty-oy,dz)||1;
    if(blocked(room.botMap,{x:p.x,y:oy,z:p.z},{x:dx/len,y:(ty-oy)/len,z:dz/len},len))return [];
    const g=group==='h'?'h':'c',base=(specs.knife&&specs.knife[0])||34,damage=base*(g==='h'?4:1);
    const dead=applyDamage(room,bot,damage,g,now),events=[{t:'bot-hurt',server:true,bot:bot.i,hp:bot.hp,ar:bot.ar,by:p.id,w:'knife',p:[bot.x,bot.y+42,bot.z],g}];
    if(dead){p.k=(p.k||0)+1;events.push({t:'bot-kill',server:true,bot:bot.i,by:p.id,bn:bot.n,bt:bot.team,w:'knife',g,hs:g==='h'});}
    return events;
  }
  function grenade(room,p,point,now) {
    if(!room.botMap||!Array.isArray(room.botStates)||!point||point.length!==3)return [];
    const center={x:+point[0],y:+point[1]+10,z:+point[2]},events=[];
    for(const bot of room.botStates){
      if(bot.dead)continue;
      const sameTeam=['tdm','bomb'].includes(room.cfg.mode)&&bot.team===p.team;
      if(sameTeam&&!(room.cfg.mode==='bomb'&&room.cfg.ff))continue;
      const dx=bot.x-center.x,dy=bot.y+40-center.y,dz=bot.z-center.z,len=Math.hypot(dx,dy,dz)||1;
      if(len>=450||blocked(room.botMap,center,{x:dx/len,y:dy/len,z:dz/len},len))continue;
      const damage=180*(1-len/450),dead=applyDamage(room,bot,damage,'c',now);
      events.push({t:'bot-hurt',server:true,bot:bot.i,hp:bot.hp,ar:bot.ar,by:p.id,w:'hegrenade',p:[bot.x,bot.y+40,bot.z],g:'c'});
      if(dead){p.k=(p.k||0)+1;events.push({t:'bot-kill',server:true,bot:bot.i,by:p.id,bn:bot.n,bt:bot.team,w:'hegrenade',g:'c',hs:false});}
    }
    return events;
  }
  function flash(room,p,point,now) {
    if(!room.botMap||!Array.isArray(room.botStates)||!point||point.length!==3)return;
    const center={x:+point[0],y:+point[1]+10,z:+point[2]},teamMode=['tdm','bomb'].includes(room.cfg.mode);
    for(const bot of room.botStates){
      if(bot.dead)continue;
      const dx=bot.x-center.x,dy=bot.y+60-center.y,dz=bot.z-center.z,len=Math.hypot(dx,dy,dz)||1;
      if(len>=1450||blocked(room.botMap,center,{x:dx/len,y:dy/len,z:dz/len},len))continue;
      bot.blindUntil=Math.max(bot.blindUntil||0,now+(1-len/1450)*4300+500);
    }
  }
  function bombGuardGoal(map,b,bomb) {
    if(!map||!bomb||!map.nodes.length)return bomb;
    const now=Date.now();if(b.bombGuardGoal&&now<(b.bombGuardUntil||0)&&b.bombGuardPoint&&Math.hypot(b.bombGuardPoint.x-bomb.x,b.bombGuardPoint.y-bomb.y,b.bombGuardPoint.z-bomb.z)<8)return b.bombGuardGoal;
    const start=nearestNode(map,b),component=map.component&&start>=0?map.component[start]:-1,angle=(b.i+1)*2.399963229728653,danger=map.danger[b.team==='CT'?'CT':'T'];
    let best=null,score=Infinity;const stride=Math.max(1,Math.ceil(map.nodes.length/3500));
    for(let i=0;i<map.nodes.length;i+=stride){const n=map.nodes[i],radius=Math.hypot(n.x-bomb.x,n.y-bomb.y,n.z-bomb.z);if(radius<170||radius>650||Math.abs(n.y-bomb.y)>190)continue;if(component>=0&&map.component&&map.component[i]!==component)continue;
      const a=Math.atan2(n.z-bomb.z,n.x-bomb.x),da=Math.abs(Math.atan2(Math.sin(a-angle),Math.cos(a-angle))),travel=Math.hypot(n.x-b.x,n.y-b.y,n.z-b.z);
      const value=travel+Math.abs(radius-350)*.65+da*125+(Number(danger&&danger[i])||0)*2.5;
      if(value<score){score=value;best=n;}
    }
    b.bombGuardGoal=best||bomb;b.bombGuardPoint={x:bomb.x,y:bomb.y,z:bomb.z};b.bombGuardUntil=now+1800;return b.bombGuardGoal;
  }
  function safeBombEscape(map,b,bomb) {
    if(!bomb||!map.nodes.length)return null;
    const now=Date.now();if(b.bombEscapeGoal&&now<(b.bombEscapeUntil||0)&&b.bombEscapePoint&&Math.hypot(b.bombEscapePoint.x-bomb.x,b.bombEscapePoint.y-bomb.y,b.bombEscapePoint.z-bomb.z)<8)return b.bombEscapeGoal;
    let best=null,score=Infinity;
    for(let i=0;i<map.nodes.length;i++){const n=map.nodes[i],away=Math.hypot(n.x-bomb.x,n.y-bomb.y,n.z-bomb.z);if(away<900||Math.abs(n.y-b.y)>220)continue;const travel=Math.hypot(n.x-b.x,n.y-b.y,n.z-b.z),value=travel+Math.max(0,1250-away)*1.8;if(value<score){score=value;best=n;}}
    b.bombEscapeGoal=best;b.bombEscapePoint={x:bomb.x,y:bomb.y,z:bomb.z};b.bombEscapeUntil=now+1800;return best;
  }
  function objectiveRouteCost(map,bot,goal,now){
 const direct=Math.hypot(bot.x-goal.x,bot.y-goal.y,bot.z-goal.z),key=[Math.round(goal.x/32),Math.round(goal.y/32),Math.round(goal.z/32)].join(':');
 if(bot.objectiveRoute&&bot.objectiveRoute.key===key&&now-bot.objectiveRoute.at<1500)return bot.objectiveRoute.distance;
 if(now-(map.objectiveRouteBudgetAt||0)>=100){map.objectiveRouteBudgetAt=now;map.objectiveRouteBudget=1;}
 if(!(map.objectiveRouteBudget>0))return direct*1.12;
 map.objectiveRouteBudget--;
 const start=nearestNode(map,bot),end=nearestNode(map,goal);if(start<0||end<0)return direct*1.4;
 const path=findPath(map,start,end,bot.team);if(!path||!path.length)return direct*1.7;
 let distance=Math.hypot(bot.x-map.nodes[path[0]].x,bot.y-map.nodes[path[0]].y,bot.z-map.nodes[path[0]].z);
 for(let i=1;i<path.length;i++){const a=map.nodes[path[i-1]],n=map.nodes[path[i]];distance+=Math.hypot(n.x-a.x,n.y-a.y,n.z-a.z);}
 const last=map.nodes[path[path.length-1]];distance+=Math.hypot(goal.x-last.x,goal.y-last.y,goal.z-last.z);
 bot.objectiveRoute={key,at:now,distance};return distance;
}
function combatCoverGoal(map,b,target,now){
 if(b.coverGoal&&now<(b.coverUntil||0))return b.coverGoal;
 const start=nearestNode(map,b),component=start>=0&&map.component?map.component[start]:-1,enemy={x:target.x,y:target.y+(target.duck?38:52),z:target.z};
 let best=null,bestScore=Infinity;const stride=Math.max(1,Math.ceil(map.nodes.length/1400)),danger=map.danger[b.team]||[];
 for(let i=0;i<map.nodes.length;i+=stride){
  const n=map.nodes[i],travel=Math.hypot(n.x-b.x,n.y-b.y,n.z-b.z),vertical=Math.abs(n.y-b.y);
  if(travel<90||travel>650||vertical>170)continue;
  if(component>=0&&map.component&&map.component[i]!==component)continue;
  const dx=enemy.x-n.x,dy=enemy.y-(n.y+58),dz=enemy.z-n.z,len=Math.hypot(dx,dy,dz)||1;
  if(!blocked(map,enemy,{x:-dx/len,y:-dy/len,z:-dz/len},len))continue;
  const value=travel+Math.abs(len-300)*.28+(Number(danger[i])||0)*3;
  if(value<bestScore){bestScore=value;best=n;}
 }
 b.coverGoal=best;b.coverUntil=now+950;return best;
}
function stepBotJump(map,b,dt,now) {
    if(!b.jumping)return;
    b.jumpVy-=720*dt;b.y+=b.jumpVy*dt;
    const dx=b.jumpTargetX-b.x,dz=b.jumpTargetZ-b.z,near=Math.hypot(dx,dz)<=Math.max(54,map.C*1.15);
    if(b.jumpVy<=0&&b.y<=b.jumpTargetY&&near){b.y=b.jumpTargetY;b.jumping=false;b.jumpVy=0;b.duckUntil=now+220;}
    else if(now-(b.jumpAt||now)>1150){
      const floor=nearestNode(map,{x:b.x,y:b.jumpTargetY,z:b.z});
      if(floor>=0&&Math.hypot(map.nodes[floor].x-b.x,map.nodes[floor].z-b.z)<=map.C*1.5)b.y=map.nodes[floor].y;
      b.jumping=false;b.jumpVy=0;b.duckUntil=now+180;
    }
    b.duck=!!b.jumping||now<(b.duckUntil||0);
  }
  function tick(room,dt,now) {
    if(!room.botMap||!room.botStates||!room.botStates.length)return [];
    const map=room.botMap,players=[...room.players.values()].filter(p=>!p.dead&&p.x!==null&&p.ws&&p.ws.readyState===1),profile=BOT_DIFFICULTY[difficultyOf(room)],objective=room.cfg.mode==='bomb'&&room.botObjective&&room.botObjective.round===(room.round||1)&&now-(room.botObjective.at||0)<1800?room.botObjective:null;
    if(now-(map.dangerAt||0)>3000){map.dangerAt=now;for(const a of Object.values(map.danger))for(let i=0;i<a.length;i++)a[i]*=.91;}
    const events=[];
    for(const b of room.botStates){
      if(b.dead){if(room.cfg.mode!=='bomb'&&now-b.deadAt>3200)spawnBot(room,b,now);continue;}
      stepBotJump(map,b,dt,now);if(!b.jumping&&now>=(b.duckUntil||0))b.duck=false;
      let target=null,targetD=Infinity;
      if(now>=(b.blindUntil||0))for(const p of players){if(p.team===b.team&&['tdm','bomb'].includes(room.cfg.mode))continue;const dx=p.x-b.x,dy=p.y-b.y,dz=p.z-b.z,d=Math.hypot(dx,dy,dz);if(d<targetD&&d<2450&&canSee(map,b,p)){target=p;targetD=d;}}
      const sounds=(room.botSounds||[]).filter(q=>q.team!==b.team&&now-q.at<6200);
      if(target){
        if(b.target!==target.id){
          b.reactionAt=now+profile.reaction[0]+Math.random()*(profile.reaction[1]-profile.reaction[0]);
          b.aimHead=Math.random()<profile.headshot*(.72+.28*b.skill);
          b.aimNoise=(Math.random()-.5)*profile.aimNoise;
        }
        b.target=target.id;b.lastSeen={x:target.x,y:target.y,z:target.z,at:now};b.aimTrack=clamp(b.aimTrack+dt*(.65+b.skill*.95),0,1);
      }else{b.target=null;b.aimTrack=Math.max(0,b.aimTrack-dt*.45);}
      let goal=null,objectiveGoal=null,objectiveState='';
      const liveObjective=objective&&objective.phase==='live';
      const carrierIsBot=objective&&objective.carrier&&objective.carrier.kind==='bot';
      const isCarrier=!!(carrierIsBot&&objective.carrier.index===b.i);
      const isDroppedPicker=!!(objective&&objective.drop&&b.team==='T'&&room.botStates.filter(q=>!q.dead&&q.team==='T').sort((a,c)=>objectiveRouteCost(map,a,objective.drop,now)-objectiveRouteCost(map,c,objective.drop,now))[0]===b);
      const retreatBomb=!!(liveObjective&&objective.planted&&objective.timeLeft<=10&&objective.bomb);
      if(liveObjective&&retreatBomb){objectiveGoal=safeBombEscape(map,b,objective.bomb);objectiveState='RETREAT';}
      else if(liveObjective&&objective.planted&&objective.bomb){
        if(b.team==='CT'){
          const defuser=room.botStates.filter(q=>!q.dead&&q.team==='CT').sort((a,c)=>objectiveRouteCost(map,a,objective.bomb,now)-objectiveRouteCost(map,c,objective.bomb,now))[0];
          if(defuser===b){objectiveGoal=objective.bomb;objectiveState='DEFUSE';const dy=b.y-objective.bomb.y,d=Math.hypot(b.x-objective.bomb.x,dy,b.z-objective.bomb.z);if(d<50&&dy>=-2){b.defuseProgress=(b.defuseProgress||0)+dt;if(b.defuseProgress>=10&&!b.defuseSentRound){b.defuseSentRound=objective.round;events.push({t:'bot-defuse',bot:b.i,round:objective.round});}}else b.defuseProgress=0;}
          else{b.defuseProgress=0;objectiveGoal=bombGuardGoal(map,b,objective.bomb);objectiveState='GUARD';}
        }else{const a=b.i*2.399963229728653;objectiveGoal={x:objective.bomb.x+Math.cos(a)*220,y:objective.bomb.y,z:objective.bomb.z+Math.sin(a)*220};objectiveState='GUARD';}
      }else if(liveObjective&&!objective.planted){
        const site=objective.site||(map.sites[0]||null);
        if(objective.drop&&isDroppedPicker){objectiveGoal=objective.drop;objectiveState='PICKUP';}
        else if(b.team==='T'&&site){
          if(isCarrier){objectiveGoal=site;objectiveState='PLANT';const radius=clamp(+site.r*.28,60,150);if(Math.hypot(b.x-site.x,b.y-site.y,b.z-site.z)<=radius+45){b.plantProgress=(b.plantProgress||0)+dt;if(b.plantProgress>=3.2&&!b.plantSentRound){b.plantSentRound=objective.round;events.push({t:'bot-plant',bot:b.i,round:objective.round,p:[b.x,b.y,b.z]});}}else b.plantProgress=0;}
          else if(objective.carrier&&objective.carrier.kind==='player'){if(b.i%5===1||b.i%5===3){const a=(b.i%5)*1.2566;objectiveGoal={x:site.x+Math.cos(a)*260,y:site.y,z:site.z+Math.sin(a)*260};objectiveState='FLANK';}else{const carrier=players.find(p=>p.id===objective.carrier.id);if(carrier){objectiveGoal={x:carrier.x+Math.cos(b.i*2.4)*115,y:carrier.y,z:carrier.z+Math.sin(b.i*2.4)*115};objectiveState='ESCORT';}else{objectiveGoal=site;objectiveState='RUSH';}}}
          else if(b.i%5===1||b.i%5===3){const a=(b.i%5)*1.2566;objectiveGoal={x:site.x+Math.cos(a)*260,y:site.y,z:site.z+Math.sin(a)*260};objectiveState='FLANK';}
          else{objectiveGoal=site;objectiveState='RUSH';}
        }else if(b.team==='CT'&&site){objectiveGoal=site;objectiveState='DEFEND';}
      }
      const retreating=!!(target&&(b.hp<=36||b.clip<=2||now<(b.reloadAt||0))),cover=retreating?combatCoverGoal(map,b,target,now):null;
      if(target&&now>=b.reactionAt&&targetD<1700){
        b.state=cover?'RETREAT':'ENGAGE';const dx=target.x-b.x,dz=target.z-b.z;
        const desired=Math.atan2(-dx,-dz),step=profile.turn*Math.PI/180*dt;b.yaw=normAngle(b.yaw+clamp(normAngle(desired-b.yaw),-step,step));
        const horizontalD=Math.hypot(dx,dz)||1,aimHeight=target.duck?(b.aimHead?45:25):(b.aimHead?66:39),aimY=target.y+aimHeight+(b.aimNoise||0),vy=aimY-(b.y+58),pitch=Math.atan2(vy,horizontalD);b.pitch=clamp(b.pitch+clamp(normAngle(pitch-b.pitch),-step*.8,step*.8),-.95,.95);
        b.strafeAt=b.strafeAt||now;if(now>b.strafeAt){b.strafeAt=now+600+Math.random()*600;b.strafe=Math.random()<.5?-1:1;}
        const ideal=400,forward=targetD>ideal?1:targetD<190?-.45:0,side=b.strafe*.55;
        if(retreatBomb&&objectiveGoal){followGoal(map,b,objectiveGoal,dt);}
        else if(cover){followGoal(map,b,cover,dt);}
        else if(targetD>280){const horizontal=Math.hypot(dx,dz)||1,vx=dx/horizontal*forward-dz/horizontal*side,vz=dz/horizontal*forward+dx/horizontal*side;moveOnNav(map,b,vx*180*dt,vz*180*dt,dt);}
        const spec=specs[b.weapon]||specs.ak47;
        if(now>=b.nextFire&&now>=b.reloadAt&&(!cover||canSee(map,b,target))){
          const magazine=(spec&&spec[4])||30;
          if(b.clip<=0){b.reloadAt=now+2.2;b.clip=magazine;b.state='RETREAT';}
          else{
            const fireIntervalMs=Number(spec&&spec[2]);
            b.nextFire=now+(Number.isFinite(fireIntervalMs)&&fireIntervalMs>0?fireIntervalMs:180);
            b.clip--;
            events.push({t:'bot-fire',server:true,bot:b.i,n:b.n,team:b.team,w:b.weapon,o:[b.x,b.y+58,b.z],yaw:b.yaw,pitch:b.pitch});
            const rangeFactor=targetD<500?1:clamp(1-targetD/4200,.38,.9),accuracy=clamp((profile.accuracy+b.aimTrack*profile.track)*(.72+b.skill*.35)*rangeFactor,.07,.86);
            const spread=(1-accuracy)*profile.spread,shotYaw=b.yaw+(Math.random()-.5)*spread,shotPitch=b.pitch+(Math.random()-.5)*spread*.7,dir={x:-Math.sin(shotYaw)*Math.cos(shotPitch),y:Math.sin(shotPitch),z:-Math.cos(shotYaw)*Math.cos(shotPitch)},origin={x:b.x,y:b.y+58,z:b.z};
            const t=rayCylinder(origin,dir,targetD+80,target,22,target.duck?54:76);
            if(t<Infinity&&!blocked(map,origin,dir,t)){
              const point=[origin.x+dir.x*t,origin.y+dir.y*t,origin.z+dir.z*t],g=point[1]>target.y+(target.duck?54:76)*.68?'h':point[1]<target.y+20?'l':'c';
              const damage=Math.max(1,(spec&&spec[0]||28)*Math.pow(spec&&spec[1]||.98,t/500)),dead=target.ar>0&&g!=='l'?false:false;
              const ratio=g==='l'?1:1.2,raw=damage*(g==='h'?4:g==='l'?.75:1),arm=target.ar>0&&g!=='l';
              let actual=raw;if(arm){const absorb=(raw-raw*ratio*.5)*.5;if(absorb>target.ar){actual=raw-target.ar*2;target.ar=0;}else{target.ar-=absorb;actual=raw*ratio*.5;}}
              target.hp=Math.max(0,target.hp-actual);const teamHit=target.team===b.team&&['tdm','bomb'].includes(room.cfg.mode);
              events.push({t:'h',server:true,bot:true,bi:b.i,bn:b.n,bt:b.team,f:'bot:'+b.i,to:target.id,d:Math.round(damage),ar:ratio,g,w:b.weapon,p:point,n:[-dir.x,-dir.y,-dir.z],m:'bullet'});
              if(target.hp<=0){target.dead=true;target.de=(target.de||0)+1;target.deathAt=now;target.deathPos=[target.x,target.y,target.z];b.fr++;events.push({t:'d',server:true,bot:true,id:target.id,by:'bot:'+b.i,bn:b.n,bt:b.team,w:b.weapon,h:g==='h',g,dmg:Math.round(raw),rs:cryptoSeed(),kp:[b.x,b.y,b.z],vp:[target.x,target.y,target.z],vy:b.yaw});}
            }
          }
        }
      }else{
        if(objectiveGoal){goal=objectiveGoal;b.state=objectiveState;}
        const sound=sounds.sort((a,c)=>dist2(a,b)-dist2(c,b))[0];
        if(!objectiveGoal&&sound){b.state='INVESTIGATE';goal=sound;}
        else if(!objectiveGoal&&b.lastSeen&&now-b.lastSeen.at<6200){b.state='INVESTIGATE';goal=b.lastSeen;}
        else{
          const tm=b.team==='CT'?'CT':'T',danger=map.danger[tm];let best=-Infinity,idx=-1;
          for(let i=0;i<Math.min(map.nodes.length,600);i++){const n=map.nodes[(i*37+b.i*19)%map.nodes.length],v=danger[(i*37+b.i*19)%map.nodes.length]||0,d=Math.hypot(n.x-b.x,n.z-b.z);const score=v*2-d*.025;if(score>best&&d<900){best=score;idx=(i*37+b.i*19)%map.nodes.length;}}
          if(!objectiveGoal&&idx>=0&&best>12){b.state='INVESTIGATE';goal=map.nodes[idx];}
          else if(!objectiveGoal){b.state='PATROL';if(!b.patrolGoal||Math.hypot(b.patrolGoal.x-b.x,b.patrolGoal.z-b.z)<100||now>(b.patrolAt||0)){b.patrolGoal=map.nodes[Math.floor(Math.random()*map.nodes.length)];b.patrolAt=now+3500+Math.random()*3000;}goal=b.patrolGoal;}
        }
      }
      if(target&&now>=b.reactionAt&&targetD<1700&&now>=(b.nextDuck||0)){
        b.nextDuck=now+1500+Math.random()*1800;
        if(Math.random()<profile.crouch){b.duckUntil=now+260+Math.random()*420;b.duck=true;}
      }
      if(goal&&!(target&&now>=b.reactionAt&&targetD<1700))followGoal(map,b,goal,dt);
    }
    room.botSounds=(room.botSounds||[]).filter(q=>now-q.at<6500);
    return events;
  }
  function cryptoSeed(){return (Math.random()*2147483646|0)+1;}
  function moveOnNav(map,b,dx,dz,dt) {
    const speed=Math.hypot(dx,dz);if(speed<.001)return;
    const dest={x:b.x+dx,y:b.y,z:b.z+dz},id=nearestNode(map,dest);if(id<0)return;
    const n=map.nodes[id],max=Math.max(20,map.C*.85);
    if(Math.hypot(n.x-dest.x,n.z-dest.z)>max)return;
    b.x=dest.x;b.z=dest.z;if(!b.jumping)b.y+=(n.y-b.y)*Math.min(1,dt*8);
  }
  function followGoal(map,b,g,dt) {
    const now=Date.now();if(!b.path||now>(b.pathAt||0)||!Number.isFinite(b.pathGoal)){const a=nearestNode(map,b),z=nearestNode(map,g);b.path=a>=0&&z>=0?findPath(map,a,z,b.team):null;b.pathIndex=1;b.pathGoal=z;b.pathAt=now+700;}
    if(!b.path||b.pathIndex>=b.path.length)return;
    let n=map.nodes[b.path[b.pathIndex]];
    if(Math.hypot(n.x-b.x,n.z-b.z)<40&&Math.abs(n.y-b.y)<28){b.pathIndex++;if(b.pathIndex>=b.path.length)return;n=map.nodes[b.path[b.pathIndex]];}
    const dx=n.x-b.x,dz=n.z-b.z,d=Math.hypot(dx,dz)||1;
    if(!b.jumping&&n.y-b.y>18&&n.y-b.y<=112&&d<=Math.max(125,map.C*2)){
      b.jumping=true;b.jumpVy=280;b.jumpTargetX=n.x;b.jumpTargetY=n.y;b.jumpTargetZ=n.z;b.jumpAt=now;b.duck=true;b.duckUntil=now+800;
    }
    const speed=185*dt,k=Math.min(1,speed/d);b.x+=dx*k;b.z+=dz*k;if(!b.jumping)b.y+=(n.y-b.y)*Math.min(1,dt*6);
    else b.duck=true;
    const fromNode=nearestNode(map,b),nextNode=b.path[b.pathIndex],edge=(map.edgeMeta&&map.edgeMeta[fromNode]||[]).find(e=>e.to===nextNode);
    if(edge&&edge.crouch&&!b.jumping){b.duck=true;b.duckUntil=Math.max(b.duckUntil||0,now+180);}
    const wanted=Math.atan2(-dx,-dz),step=(b.turnSpeed||165)*Math.PI/180*dt;b.yaw=normAngle(b.yaw+clamp(normAngle(wanted-b.yaw),-step,step));
  }
  return{buildMap,resetRoom,resetRound,snapshot,tick,noteSound,playerShot,playerMelee,grenade,flash,blocked};
}
module.exports={createBotRuntime,nearestNode,findPath,rayAabb,rayTri,rayCylinder};
