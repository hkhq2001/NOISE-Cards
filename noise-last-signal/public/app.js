const socket=io();
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search),view=params.get("view")||"player";
let myTeamId=null,admin=false,selectedAction=null,lastState=null;
function show(id,on=true){const el=$(id);if(el)el.classList.toggle("hidden",!on);}
if(view==="admin"){show("joinView",false);show("adminView");}
if(view==="map"){show("joinView",false);show("mapView");}
socket.on("connect",()=>{
  $("connection").textContent="متصل";
  const token=localStorage.getItem("noiseLastSignalToken");
  if(token&&view!=="admin")socket.emit("resumePlayer",token);
});
socket.on("disconnect",()=>{$("connection").textContent="انقطع الاتصال";});
socket.on("publicState",renderPublic);
socket.on("gameReset",()=>{
  localStorage.removeItem("noiseLastSignalToken");myTeamId=null;
  show("teamView",false);if(view==="player")show("joinView",true);
});
socket.on("teamState",s=>{
  lastState=s;renderPublic(s);
  if(!s.myTeam)return;
  myTeamId=s.myTeam.id;show("joinView",false);show("teamView",true);
  $("myTeamName").textContent=s.myTeam.name;$("energy").textContent=s.myTeam.energy;
  $("score").textContent=s.myTeam.score;$("signals").textContent=s.myTeam.signals;
  $("roundTag").textContent=s.status==="round"?"الجولة "+s.round:"بانتظار الجولة";
  $("turnText").textContent=s.status==="round"?"ناقشوا قراركم وصوّتوا قبل انتهاء الوقت.":"بانتظار فتح الجولة التالية.";
  const isCaptain=s.myTeam.players.some(p=>p.isCaptain&&p.online);
  show("confirmBtn",isCaptain&&s.status==="round"&&!s.confirmed);
  const online=s.myTeam.players.filter(p=>p.online);
  $("confirmBtn").disabled=online.some(p=>!s.votes[p.id])||s.confirmed;
  $("voteBtn").disabled=s.status!=="round"||s.confirmed;
  $("teamMembers").innerHTML=s.myTeam.players.map(p=>'<div class="member">'+esc(p.name)+(p.isCaptain?' · قائد الفريق':'')+(p.online?' · متصل':' · غير متصل')+'</div>').join("");
  const sel=$("targetSelect"),previous=sel.value;
  sel.innerHTML='<option value="">اختر الهدف عند الحاجة</option>'+s.teams.filter(t=>t.id!==myTeamId).map(t=>'<option value="'+t.id+'">'+esc(t.name)+'</option>').join("")+"<optgroup label='المناطق'>"+s.regions.filter(r=>!r.owner).map(r=>'<option value="region:'+r.id+'">'+esc(r.name)+'</option>').join("")+"</optgroup>";
  if([...sel.options].some(o=>o.value===previous))sel.value=previous;
  if(s.status==="round"&&s.roundEndsAt)tick(s.roundEndsAt);
});
socket.on("joinResult",r=>{
  $("joinMsg").textContent=r.ok?"تم الانضمام بنجاح. أنت "+(r.isCaptain?"قائد الفريق":"عضو في الفريق"):r.error;
  if(r.ok&&r.token)localStorage.setItem("noiseLastSignalToken",r.token);
});
socket.on("resumeResult",r=>{if(!r.ok)localStorage.removeItem("noiseLastSignalToken");});
socket.on("adminAuth",r=>{
  if(r.ok){admin=true;show("adminControls");$("adminMsg").textContent="تم تسجيل الدخول. تظهر لك الآن تفاصيل جميع الفرق والتصويتات مباشرة.";}
  else $("adminMsg").textContent=r.error;
});
socket.on("adminState",s=>{if(!admin)return;renderPublic(s);renderAdmin(s);});
socket.on("voteResult",r=>{$("voteMsg").textContent=r.ok?"تم تسجيل صوتك. انتظر اعتماد القائد.":(r.error||"تعذر تسجيل التصويت");});
socket.on("decisionConfirmed",r=>{$("voteMsg").textContent=r.ok?"تم اعتماد قرار الفريق.":(r.error||"تعذر اعتماد القرار");});
document.querySelectorAll("[data-action]").forEach(btn=>btn.addEventListener("click",()=>{
  selectedAction=btn.dataset.action;
  document.querySelectorAll("[data-action]").forEach(b=>b.classList.toggle("selected",b===btn));
  $("voteBtn").disabled=false;
}));
$("joinBtn").onclick=()=>socket.emit("joinTeam",{name:$("playerName").value,joinCode:$("joinCode").value});
$("voteBtn").onclick=()=>{
  if(!selectedAction)return;
  const raw=$("targetSelect").value;
  socket.emit("vote",{action:selectedAction,target:raw&&!raw.startsWith("region:")?raw:null,region:raw.startsWith("region:")?raw.split(":")[1]:null});
};
$("confirmBtn").onclick=()=>socket.emit("confirmDecision");
$("adminLogin").onclick=()=>socket.emit("adminLogin",$("adminKey").value);
$("createGame").onclick=()=>{
  const count=Math.max(2,Math.min(100,Number($("teamCount").value)||2));
  const names=$("teamNames").value.split("\n").map(x=>x.trim()).filter(Boolean);
  socket.emit("adminCreateGame",{count,names});
};
$("startGame").onclick=()=>socket.emit("adminStart");
$("resolveRound").onclick=()=>socket.emit("adminResolve");
$("nextRound").onclick=()=>socket.emit("adminNextRound");
$("endGame").onclick=()=>socket.emit("adminEnd");
function renderPublic(s){
  if(!s)return;lastState=s;
  $("mapRound").textContent=s.round?"الجولة "+s.round:"اللوبي";
  $("map").innerHTML=(s.regions||[]).map(r=>'<div class="region '+(r.owner?'owned':'')+'"><b>'+esc(r.name)+'</b><small>'+(r.owner?(s.teams.find(t=>t.id===r.owner)?.name||"محتلة"):"منطقة مجهولة")+'</small></div>').join("");
  $("feed").innerHTML=(s.feed||[]).slice().reverse().map(f=>'<div class="feedline">'+esc(f.message)+'</div>').join("")||'<p class="muted">بانتظار أول إشارة...</p>';
  $("leaderboard").innerHTML=(s.teams||[]).slice().sort((a,b)=>b.score-a.score).map((t,i)=>'<div class="teamrow"><span>'+(i+1)+'. '+esc(t.name)+' · '+(Array.isArray(t.players)?t.players.length:t.players)+' لاعبين</span><strong>'+t.score+' نقطة</strong></div>').join("");
}
function renderAdmin(s){
  const status=({lobby:"اللوبي",running:"البطولة جارية",round:"الجولة جارية",ended:"انتهت البطولة"})[s.status]||s.status;
  $("adminTeams").innerHTML='<div class="admin-summary"><b>حالة البطولة:</b> '+status+' · <b>الجولة:</b> '+s.round+' · <b>عدد الفرق:</b> '+s.teams.length+' · <b>المناطق:</b> '+s.regions.length+'</div>'+
  (s.teams||[]).map(t=>{
    const players=(t.players||[]).map(p=>{
      const v=p.vote;
      const voteText=v?('صوّت: '+actionName(v.action)+(v.target?' — الهدف: '+(s.teams.find(x=>x.id===v.target)?.name||'فريق'):'')+(v.region?' — المنطقة: '+(s.regions.find(r=>r.id===v.region)?.name||v.region):'')):'لم يصوّت بعد';
      return '<div class="member"><b>'+esc(p.name)+'</b>'+(p.isCaptain?' · القائد':'')+(p.online?' · متصل':' · غير متصل')+'<small> — '+esc(voteText)+'</small></div>';
    }).join("");
    const decision=t.decision?('القرار المعتمد: '+actionName(t.decision.action)+(t.decision.target?' — '+(s.teams.find(x=>x.id===t.decision.target)?.name||'فريق'):'')+(t.decision.region?' — '+(s.regions.find(r=>r.id===t.decision.region)?.name||'منطقة'):'')):(t.confirmed?'معتمد':'لم يعتمد بعد');
    return '<div class="teamrow admin-team"><div><div class="row"><b>'+esc(t.name)+'</b><span class="pill">رمز: '+esc(t.joinCode)+'</span></div><small>'+esc(t.ability)+' · الطاقة '+t.energy+' · النقاط '+t.score+' · الإشارات '+t.signals+' · المناطق '+t.regions+' · اللاعبون '+t.players.length+'</small><div class="member-list">'+(players||'<div class="member">لا يوجد لاعبون بعد</div>')+'</div><small class="admin-decision">'+esc(decision)+'</small></div></div>';
  }).join("")+'<div class="admin-summary"><b>سجل الأحداث الكامل</b></div>'+(s.feed||[]).slice().reverse().map(f=>'<div class="feedline">'+new Date(f.at).toLocaleTimeString("ar-SA")+' — '+esc(f.message)+'</div>').join("");
}
function actionName(a){return ({explore:"استكشاف",intercept:"اعتراض",shield:"حماية",alliance:"تحالف",activate:"تفعيل الإشارة"})[a]||"غير معروف";}
function tick(end){
  const f=()=>{
    if(!lastState||lastState.status!=="round")return;
    const sec=Math.max(0,Math.ceil((end-Date.now())/1000));
    $("timer").textContent="00:"+String(sec).padStart(2,"0");
    if(sec>0)setTimeout(f,250);
  };f();
}
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
