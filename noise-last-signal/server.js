const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || "";
app.use(express.static("public"));
app.get("/health", (_req, res) => res.json({ ok: true, game: "NOISE: The Last Signal" }));

const regionNames = ["بوابة الصدى","وادي الرماد","محطة النبض","مرصد الظلال","ممر الضباب","قلب الإشارة","أطلال الموجة","منارة الصمت","مصفوفة الشفق","مرفأ الوميض","القطاع المحظور","المركز الأخير"];
let game = freshGame();
const sockets = new Map();
let roundTimer = null;

function freshGame() {
  return { status:"lobby", round:0, roundDuration:60, roundEndsAt:null, teams:[], regions:regionNames.map((name,i)=>({id:i+1,name,owner:null,discovered:false,kind:["energy","intel","signal","risk"][i%4]})), feed:[], winner:null };
}
function code(n=5) { return crypto.randomBytes(4).toString("hex").slice(0,n).toUpperCase(); }
function safeTeam(t) {
  return {id:t.id,name:t.name,joinCode:t.joinCode,energy:t.energy,score:t.score,signals:t.signals,regions:t.regions,ability:t.ability,players:t.players.map(p=>({id:p.id,name:p.name,isCaptain:p.id===t.captainId})),captainId:t.captainId,shielded:t.shielded};
}
function publicState() {
  return {status:game.status,round:game.round,roundDuration:game.roundDuration,roundEndsAt:game.roundEndsAt,teams:game.teams.map(t=>({id:t.id,name:t.name,energy:t.energy,score:t.score,signals:t.signals,regions:t.regions,players:t.players.length})),regions:game.regions.map(({id,name,owner,discovered})=>({id,name,owner,discovered})),feed:game.feed.slice(-12),winner:game.winner};
}
function teamState(t) {
  return {...publicState(),myTeam:safeTeam(t),votes:t.votes||{},myDecision:t.decision||null,confirmed:!!t.confirmed};
}
function broadcast() {
  io.emit("publicState",publicState());
  for (const [sid,info] of sockets) {
    const t=game.teams.find(x=>x.id===info.teamId);
    if(t) io.to(sid).emit("teamState",teamState(t));
  }
}
function log(message) { game.feed.push({at:Date.now(),message}); game.feed=game.feed.slice(-40); }
function adminOk(socket) { return !!ADMIN_KEY && socket.data.admin===true; }
function stopTimer() { if(roundTimer) clearTimeout(roundTimer); roundTimer=null; }
function startRound() {
  if(game.status!=="running") return;
  game.round++;
  game.status="round";
  game.roundEndsAt=Date.now()+game.roundDuration*1000;
  for(const t of game.teams){t.votes={};t.decision=null;t.confirmed=false;t.shielded=false;}
  log("بدأت الجولة "+game.round+" — جميع الفرق تتحرك بالتزامن");
  broadcast();
  stopTimer();
  roundTimer=setTimeout(resolveRound,game.roundDuration*1000);
}
function resolveRound() {
  if(game.status!=="round") return;
  stopTimer();
  const intents=[];
  for(const t of game.teams) {
    const entries=Object.values(t.votes||{});
    let decision=t.decision;
    if(!decision && entries.length) {
      const counts={}; for(const v of entries) counts[v.action]=(counts[v.action]||0)+1;
      const action=Object.keys(counts).sort((a,b)=>counts[b]-counts[a]||a.localeCompare(b))[0];
      decision=entries.find(v=>v.action===action)||null;
    }
    if(decision) intents.push({team:t, ...decision});
  }
  // Resolve all choices from the same round snapshot; team order grants no advantage.
  const before=game.teams.map(t=>({id:t.id,energy:t.energy,shielded:t.shielded}));
  const getTarget=id=>game.teams.find(t=>t.id===id);
  const steals=[];
  for(const x of intents) {
    const t=x.team, target=getTarget(x.target);
    switch(x.action) {
      case "explore": {
        const r=game.regions.find(z=>z.id===Number(x.region));
        if(r && !r.owner) {
          r.owner=t.id;r.discovered=true;t.regions++;t.score+=3;
          if(t.ability==="المستكشف") t.score+=1;
          if(r.kind==="energy") t.energy+=2;
          else if(r.kind==="signal") t.signals++;
          else if(r.kind==="intel") t.score+=2;
          else t.energy+=1;
          log(t.name+" اكتشف "+r.name+" وسيطر عليها");
        } else {t.energy=Math.min(12,t.energy+1);log(t.name+" حاول استكشاف منطقة مأهولة أو غير متاحة");}
        break;
      }
      case "intercept":
        if(target && target.id!==t.id) steals.push({from:target,to:t});
        else t.energy=Math.min(12,t.energy+1);
        break;
      case "shield": t.shielded=true;t.energy=Math.min(12,t.energy+1);if(t.ability==="الحارس")t.score+=1;log(t.name+" فعّل الحماية");break;
      case "alliance":
        if(target && target.id!==t.id){t.energy=Math.min(12,t.energy+1);target.energy=Math.min(12,target.energy+1);t.score+=t.ability==="المتخفي"?2:1;target.score+=1;log("تحالف مؤقت بين "+t.name+" و"+target.name);}
        else t.energy=Math.min(12,t.energy+1);
        break;
      case "activate":
        if(t.energy>=3 && t.signals>=1){t.energy-=3;t.signals--;t.score+=8;log(t.name+" فعّل الإشارة الكبرى وحصل على 8 نقاط");}
        else {t.energy=Math.min(12,t.energy+1);log(t.name+" لم يمتلك الموارد الكافية لتفعيل الإشارة");}
        break;
      default: t.energy=Math.min(12,t.energy+1);
    }
  }
  for(const s of steals) {
    if(s.from.shielded){s.to.score+=1;log("فشلت محاولة اعتراض "+s.from.name+" بسبب الحماية");}
    else {s.from.energy=Math.max(0,s.from.energy-2);s.to.energy=Math.min(12,s.to.energy+2);s.to.score+=2;log(s.to.name+" اعترض إشارة من "+s.from.name);}
  }
  game.teams.forEach(t=>{t.energy=Math.max(0,Math.min(12,t.energy));});
  game.status="running";game.roundEndsAt=null;
  log("انتهت الجولة "+game.round+" وتم تحديث الخريطة والموارد");
  broadcast();
}
io.on("connection",socket=>{
  sockets.set(socket.id,{teamId:null});
  socket.emit("publicState",publicState());
  socket.on("adminLogin",key=>{
    if(ADMIN_KEY && key===ADMIN_KEY){socket.data.admin=true;socket.emit("adminAuth",{ok:true});socket.emit("adminState",{...publicState(),teams:game.teams.map(safeTeam)});}
    else socket.emit("adminAuth",{ok:false,error:"رمز المشرف غير صحيح أو غير مضبوط على الخادم"});
  });
  socket.on("adminCreateGame",data=>{
    if(!adminOk(socket)) return;
    const count=Math.max(2,Math.min(100,Number(data.count)||2));
    const names=Array.isArray(data.names)?data.names:[];
    game=freshGame();game.roundDuration=60;
    const regionCount=Math.max(12,count*2);
    game.regions=Array.from({length:regionCount},(_,i)=>({id:i+1,name:regionNames[i%regionNames.length]+(i>=regionNames.length?" · "+(Math.floor(i/regionNames.length)+1):""),owner:null,discovered:false,kind:["energy","intel","signal","risk"][i%4]}));
    for(let i=0;i<count;i++) game.teams.push({id:crypto.randomUUID(),name:String(names[i]||("الفريق "+String(i+1).padStart(2,"0"))).slice(0,28),joinCode:code(6),energy:5,score:0,signals:0,regions:0,players:[],captainId:null,ability:["المستكشف","الحارس","المخترق","المتخفي"][i%4],votes:{},decision:null,confirmed:false,shielded:false});
    log("تم إنشاء البطولة بعدد "+count+" فريقاً");
    socket.emit("adminState",{...publicState(),teams:game.teams.map(safeTeam)});broadcast();
  });
  socket.on("adminStart",()=>{if(!adminOk(socket)||game.teams.length<2)return;game.status="running";log("انطلقت بطولة آخر إشارة");startRound();});
  socket.on("adminNextRound",()=>{if(!adminOk(socket))return;if(game.status==="round")resolveRound();if(game.status==="running")startRound();});
  socket.on("adminResolve",()=>{if(adminOk(socket)&&game.status==="round")resolveRound();});
  socket.on("adminEnd",()=>{if(!adminOk(socket))return;stopTimer();game.status="ended";game.roundEndsAt=null;game.winner=[...game.teams].sort((a,b)=>b.score-a.score)[0]?.name||null;log("انتهت البطولة — الفائز: "+(game.winner||"لا يوجد"));broadcast();});
  socket.on("adminAdjust",data=>{if(!adminOk(socket))return;const t=game.teams.find(x=>x.id===data.teamId);if(!t)return;t.score=Math.max(0,t.score+(Number(data.points)||0));log("تعديل نقاط "+t.name);broadcast();});
  socket.on("joinTeam",data=>{
    const name=String(data.name||"").trim().slice(0,24),joinCode=String(data.joinCode||"").trim().toUpperCase();
    const t=game.teams.find(x=>x.joinCode===joinCode);
    if(!name||!t||game.status!=="lobby"){socket.emit("joinResult",{ok:false,error:"تحقق من الاسم ورمز الفريق؛ التسجيل مغلق بعد بدء البطولة"});return;}
    const player={id:socket.id,name};t.players.push(player);if(!t.captainId)t.captainId=player.id;
    sockets.set(socket.id,{teamId:t.id});socket.emit("joinResult",{ok:true,teamId:t.id,teamName:t.name,isCaptain:t.captainId===socket.id});
    log(name+" انضم إلى "+t.name);broadcast();
  });
  socket.on("vote",data=>{
    const info=sockets.get(socket.id),t=game.teams.find(x=>x.id===info?.teamId);
    if(!t||game.status!=="round"||t.confirmed||Date.now()>game.roundEndsAt)return;
    const allowed=["explore","intercept","shield","alliance","activate"];
    if(!allowed.includes(data.action))return;
    t.votes[socket.id]={action:data.action,target:data.target||null,region:Number(data.region)||null};
    socket.emit("voteResult",{ok:true});broadcast();
  });
  socket.on("confirmDecision",()=>{
    const info=sockets.get(socket.id),t=game.teams.find(x=>x.id===info?.teamId);
    if(!t||t.captainId!==socket.id||game.status!=="round"||t.confirmed)return;
    const votes=Object.values(t.votes||{});if(votes.length<t.players.length){socket.emit("decisionConfirmed",{ok:false,error:"انتظر تصويت جميع أعضاء الفريق"});return;}
    const counts={};votes.forEach(v=>counts[v.action]=(counts[v.action]||0)+1);
    const action=Object.keys(counts).sort((a,b)=>counts[b]-counts[a]||a.localeCompare(b))[0];
    t.decision=votes.find(v=>v.action===action);t.confirmed=true;
    socket.emit("decisionConfirmed",{ok:true});broadcast();
  });
  socket.on("disconnect",()=>{const info=sockets.get(socket.id);if(info?.teamId){const t=game.teams.find(x=>x.id===info.teamId);if(t){t.players=t.players.filter(p=>p.id!==socket.id);if(t.captainId===socket.id)t.captainId=t.players[0]?.id||null;}}sockets.delete(socket.id);broadcast();});
});
server.listen(PORT,()=>console.log("NOISE: The Last Signal listening on "+PORT));
