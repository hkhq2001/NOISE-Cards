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
let roundGeneration = 0;

function freshGame() {
  return { status:"lobby", round:0, roundDuration:60, roundEndsAt:null, teams:[], regions:regionNames.map((name,i)=>({id:i+1,name,owner:null,discovered:false,kind:["energy","intel","signal","risk"][i%4]})), feed:[], winner:null };
}
function code(n=6) { return crypto.randomBytes(4).toString("hex").slice(0,n).toUpperCase(); }
function safeTeam(t) {
  const players=t.players.map(p=>({id:p.token,name:p.name,isCaptain:p.token===t.captainId,online:!!p.online,vote:t.votes[p.token]||null}));
  return {id:t.id,name:t.name,joinCode:t.joinCode,energy:t.energy,score:t.score,signals:t.signals,regions:t.regions,ability:t.ability,players,captainId:t.captainId,shielded:t.shielded,confirmed:!!t.confirmed,decision:t.decision||null,votes:Object.fromEntries(players.filter(p=>p.vote).map(p=>[p.id,p.vote]))};
}
function publicState() {
  return {status:game.status,round:game.round,roundDuration:game.roundDuration,roundEndsAt:game.roundEndsAt,teams:game.teams.map(t=>({id:t.id,name:t.name,energy:t.energy,score:t.score,signals:t.signals,regions:t.regions,players:t.players.filter(p=>p.online).length})),regions:game.regions.map(({id,name,owner,discovered})=>({id,name,owner,discovered})),feed:game.feed.slice(-20),winner:game.winner};
}
function adminState() {
  return {...publicState(),teams:game.teams.map(safeTeam),regions:game.regions.map(r=>({...r})),feed:game.feed.slice(-40)};
}
function teamState(t) {
  return {...publicState(),myTeam:safeTeam(t),votes:t.votes||{},myDecision:t.decision||null,confirmed:!!t.confirmed};
}
function log(message) { game.feed.push({at:Date.now(),message}); game.feed=game.feed.slice(-80); }
function adminOk(socket) { return !!ADMIN_KEY && socket.data.admin===true; }
function stopTimer() { roundGeneration++; if(roundTimer) clearTimeout(roundTimer); roundTimer=null; }
function broadcast() {
  const pub=publicState();
  io.emit("publicState",pub);
  for (const [sid,info] of sockets) {
    const t=game.teams.find(x=>x.id===info.teamId);
    if(t) io.to(sid).emit("teamState",teamState(t));
    if(info.admin) io.to(sid).emit("adminState",adminState());
  }
}
function choiceKey(v) { return [v.action,v.target||"",v.region||""].join("|"); }
function chooseByVote(t) {
  const online=new Set(t.players.filter(p=>p.online).map(p=>p.token));
  const entries=Object.entries(t.votes||{}).filter(([token])=>online.has(token)).map(([,v])=>v);
  if(!entries.length) return null;
  const counts=new Map();
  for(const v of entries) { const k=choiceKey(v); counts.set(k,(counts.get(k)||0)+1); }
  const max=Math.max(...counts.values());
  const winners=[...counts.entries()].filter(([,n])=>n===max);
  if(winners.length!==1) return null;
  return entries.find(v=>choiceKey(v)===winners[0][0])||null;
}
function startRound() {
  if(game.status!=="running") return;
  stopTimer();
  game.round++;
  game.status="round";
  game.roundEndsAt=Date.now()+game.roundDuration*1000;
  for(const t of game.teams){t.votes={};t.decision=null;t.confirmed=false;t.shielded=false;}
  log("بدأت الجولة "+game.round+" — جميع الفرق تتحرك بالتزامن");
  broadcast();
  const generation=roundGeneration;
  roundTimer=setTimeout(()=>{if(generation===roundGeneration)resolveRound();},game.roundDuration*1000);
}
function resolveRound() {
  if(game.status!=="round") return;
  stopTimer();
  const intents=[];
  for(const t of game.teams) {
    const decision=t.confirmed?t.decision:chooseByVote(t);
    if(decision) intents.push({team:t,...decision});
    else if(t.players.some(p=>p.online)) log(t.name+" لم ينفذ حركة (لا تصويت أو تعادل)");
  }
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
        } else {t.energy=Math.min(12,t.energy+1);log(t.name+" لم يتمكن من استكشاف المنطقة المختارة");}
        break;
      }
      case "intercept":
        if(target && target.id!==t.id) steals.push({from:target,to:t});
        else t.energy=Math.min(12,t.energy+1);
        break;
      case "shield":
        t.shielded=true;t.energy=Math.min(12,t.energy+1);if(t.ability==="الحارس")t.score+=1;
        log(t.name+" فعّل الحماية");break;
      case "alliance":
        if(target && target.id!==t.id){t.energy=Math.min(12,t.energy+1);target.energy=Math.min(12,target.energy+1);t.score+=t.ability==="المتخفي"?2:1;target.score+=1;log("تحالف مؤقت بين "+t.name+" و"+target.name);}
        else t.energy=Math.min(12,t.energy+1);
        break;
      case "activate":
        if(t.energy>=3 && t.signals>=1){t.energy-=3;t.signals--;t.score+=8;log(t.name+" فعّل الإشارة الكبرى وحصل على 8 نقاط");}
        else {t.energy=Math.min(12,t.energy+1);log(t.name+" لم يمتلك الموارد الكافية لتفعيل الإشارة");}
        break;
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
function attachPlayer(socket,team,player) {
  if(player.socketId && player.socketId!==socket.id) { sockets.delete(player.socketId); io.to(player.socketId).emit("sessionReplaced"); }
  player.online=true;player.socketId=socket.id;
  if(!team.players.some(p=>p.token===team.captainId&&p.online))team.captainId=player.token;
  sockets.set(socket.id,{teamId:team.id,playerToken:player.token});
  socket.emit("joinResult",{ok:true,teamId:team.id,teamName:team.name,isCaptain:team.captainId===player.token,token:player.token});
  socket.emit("teamState",teamState(team));
  broadcast();
}
io.on("connection",socket=>{
  sockets.set(socket.id,{teamId:null});
  socket.emit("publicState",publicState());
  socket.on("adminLogin",key=>{
    if(ADMIN_KEY && key===ADMIN_KEY) {
      socket.data.admin=true;sockets.set(socket.id,{teamId:null,admin:true});
      socket.emit("adminAuth",{ok:true});socket.emit("adminState",adminState());
    } else socket.emit("adminAuth",{ok:false,error:"رمز المشرف غير صحيح أو غير مضبوط على الخادم"});
  });
  socket.on("resumePlayer",token=>{
    if(typeof token!=="string"||token.length<20)return;
    for(const t of game.teams) {
      const p=t.players.find(x=>x.token===token);
      if(p){attachPlayer(socket,t,p);log(p.name+" عاد إلى الاتصال");broadcast();return;}
    }
    socket.emit("resumeResult",{ok:false});
  });
  socket.on("adminCreateGame",data=>{
    if(!adminOk(socket)) return;
    stopTimer();
    for(const [sid,info] of sockets) if(info.teamId) {io.to(sid).emit("gameReset");sockets.set(sid,{teamId:null});}
    const count=Math.max(2,Math.min(100,Number(data.count)||2));
    const names=Array.isArray(data.names)?data.names:[];
    game=freshGame();game.roundDuration=60;
    const regionCount=Math.max(12,count*2);
    game.regions=Array.from({length:regionCount},(_,i)=>({id:i+1,name:regionNames[i%regionNames.length]+(i>=regionNames.length?" · "+(Math.floor(i/regionNames.length)+1):""),owner:null,discovered:false,kind:["energy","intel","signal","risk"][i%4]}));
    for(let i=0;i<count;i++) game.teams.push({id:crypto.randomUUID(),name:String(names[i]||("الفريق "+String(i+1).padStart(2,"0"))).slice(0,28),joinCode:code(6),energy:5,score:0,signals:0,regions:0,players:[],captainId:null,ability:["المستكشف","الحارس","المخترق","المتخفي"][i%4],votes:{},decision:null,confirmed:false,shielded:false});
    log("تم إنشاء البطولة بعدد "+count+" فريقاً");
    broadcast();
  });
  socket.on("adminStart",()=>{if(!adminOk(socket)||game.teams.length<2||game.status!=="lobby")return;game.status="running";log("انطلقت بطولة آخر إشارة");startRound();});
  socket.on("adminNextRound",()=>{if(!adminOk(socket))return;if(game.status==="round")resolveRound();if(game.status==="running")startRound();});
  socket.on("adminResolve",()=>{if(adminOk(socket)&&game.status==="round")resolveRound();});
  socket.on("adminEnd",()=>{if(!adminOk(socket))return;stopTimer();game.status="ended";game.roundEndsAt=null;game.winner=[...game.teams].sort((a,b)=>b.score-a.score)[0]?.name||null;log("انتهت البطولة — الفائز: "+(game.winner||"لا يوجد"));broadcast();});
  socket.on("adminAdjust",data=>{if(!adminOk(socket))return;const t=game.teams.find(x=>x.id===data.teamId);if(!t)return;t.score=Math.max(0,t.score+(Number(data.points)||0));log("تعديل نقاط "+t.name);broadcast();});
  socket.on("joinTeam",data=>{
    const name=String(data.name||"").trim().slice(0,24),joinCode=String(data.joinCode||"").trim().toUpperCase();
    const t=game.teams.find(x=>x.joinCode===joinCode);
    if(!name||!t||game.status!=="lobby"){socket.emit("joinResult",{ok:false,error:"تحقق من الاسم ورمز الفريق؛ التسجيل مغلق بعد بدء البطولة"});return;}
    const player={token:crypto.randomBytes(24).toString("hex"),name,online:true};
    t.players.push(player);if(!t.captainId)t.captainId=player.token;
    attachPlayer(socket,t,player);log(name+" انضم إلى "+t.name);broadcast();
  });
  socket.on("vote",data=>{
    const info=sockets.get(socket.id),t=game.teams.find(x=>x.id===info?.teamId);
    const p=t?.players.find(x=>x.token===info?.playerToken);
    if(!t||!p||game.status!=="round"||t.confirmed||Date.now()>game.roundEndsAt)return;
    const allowed=["explore","intercept","shield","alliance","activate"];
    if(!allowed.includes(data.action))return;
    const target=["intercept","alliance"].includes(data.action)&&data.target?String(data.target):null,region=data.action==="explore"?(Number(data.region)||null):null;
    if(data.action==="explore"&&(!region||!game.regions.some(r=>r.id===region&&!r.owner))) {socket.emit("voteResult",{ok:false,error:"اختر منطقة متاحة للاستكشاف"});return;}
    if(["intercept","alliance"].includes(data.action)&&(!target||!game.teams.some(x=>x.id===target&&x.id!==t.id))) {socket.emit("voteResult",{ok:false,error:"اختر فريقاً مستهدفاً"});return;}
    t.votes[p.token]={action:data.action,target,region,playerName:p.name,at:Date.now()};
    socket.emit("voteResult",{ok:true});broadcast();
  });
  socket.on("confirmDecision",()=>{
    const info=sockets.get(socket.id),t=game.teams.find(x=>x.id===info?.teamId);
    const p=t?.players.find(x=>x.token===info?.playerToken);
    if(!t||!p||t.captainId!==p.token||game.status!=="round"||t.confirmed)return;
    const online=t.players.filter(x=>x.online);
    const votes=online.filter(x=>t.votes[x.token]);
    if(votes.length<online.length){socket.emit("decisionConfirmed",{ok:false,error:"انتظر تصويت الأعضاء المتصلين"});return;}
    const decision=chooseByVote(t);
    if(!decision){socket.emit("decisionConfirmed",{ok:false,error:"حدث تعادل في التصويت؛ لن تُنفذ حركة ما لم يُحسم التصويت"});return;}
    t.decision=decision;t.confirmed=true;
    socket.emit("decisionConfirmed",{ok:true});log("اعتمد قائد "+t.name+" القرار: "+decision.action);broadcast();
  });
  socket.on("disconnect",()=>{
    const info=sockets.get(socket.id);
    if(info?.teamId) {
      const t=game.teams.find(x=>x.id===info.teamId),p=t?.players.find(x=>x.token===info.playerToken);
      if(p&&p.socketId===socket.id){p.online=false;p.socketId=null;if(t.captainId===p.token){const next=t.players.find(x=>x.online);t.captainId=next?.token||p.token;}log(p.name+" انقطع اتصاله");}
    }
    sockets.delete(socket.id);broadcast();
  });
});
server.listen(PORT,()=>console.log("NOISE: The Last Signal listening on "+PORT));
