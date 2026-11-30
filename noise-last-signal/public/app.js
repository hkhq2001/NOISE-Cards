const socket=io();
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search),view=params.get("view")||"player";
let joined=false,myTeamId=null,admin=false,selectedAction=null,lastState=null;
function show(id,on=true){$(id).classList.toggle("hidden",!on)}
if(view==="admin"){show("joinView",false);show("adminView");}
if(view==="map"){show("joinView",false);show("mapView");}
socket.on("connect",()=>{$("connection").textContent="متصل";});
socket.on("disconnect",()=>{$("connection").textContent="انقطع الاتصال";});
socket.on("publicState",renderPublic);
socket.on("teamState",s=>{lastState=s;renderPublic(s);if(s.myTeam){joined=true;myTeamId=s.myTeam.id;show("joinView",false);show("teamView");$("myTeamName").textContent=s.myTeam.name;$("energy").textContent=s.myTeam.energy;$("score").textContent=s.myTeam.score;$("signals").textContent=s.myTeam.signals;$("roundTag").textContent=s.status==="round"?"الجولة "+s.round:"بانتظار الجولة";$("turnText").textContent=s.status==="round"?"ناقشوا قراركم وصوّتوا قبل انتهاء الوقت.":"بانتظار فتح الجولة التالية.";const captain=s.myTeam.captainId===socket.id;show("confirmBtn",captain&&s.status==="round"&&!s.confirmed);$("confirmBtn").disabled=Object.keys(s.votes||{}).length<s.myTeam.players.length||s.confirmed;$("voteBtn").disabled=s.status!=="round"||s.confirmed;$("teamMembers").innerHTML=s.myTeam.players.map(p=>'<div class="member">'+esc(p.name)+(p.isCaptain?' · قائد الفريق':'')+'</div>').join("");const sel=$("targetSelect");sel.innerHTML='<option value="">اختر الهدف عند الحاجة</option>'+s.teams.filter(t=>t.id!==myTeamId).map(t=>'<option value="'+t.id+'">'+esc(t.name)+'</option>').join("")+"<optgroup label='المناطق'>"+s.regions.filter(r=>!r.owner).map(r=>'<option value="region:'+r.id+'">'+esc(r.name)+'</option>').join("")+"</optgroup>";if(s.status==="round"&&s.roundEndsAt)tick(s.roundEndsAt);}});
socket.on("joinResult",r=>{$("joinMsg").textContent=r.ok?"تم الانضمام بنجاح. أنت "+(r.isCaptain?"قائد الفريق":"عضو في الفريق"):r.error;});
socket.on("adminAuth",r=>{if(r.ok){admin=true;show("adminControls");$("adminMsg").textContent="تم تسجيل الدخول."; }else $("adminMsg").textContent=r.error;});
socket.on("adminState",s=>{renderPublic(s);$("adminTeams").innerHTML=(s.teams||[]).map(t=>'<div class="teamrow"><div><b>'+esc(t.name)+'</b> · رمز الدخول <strong>'+t.joinCode+'</strong><br><small>اللاعبون: '+t.players.length+' · '+esc(t.ability)+'</small></div><div>⚡ '+t.energy+' · ✦ '+t.score+'</div></div>').join("");});
socket.on("voteResult",r=>{$("voteMsg").textContent=r.ok?"تم تسجيل صوتك. انتظر اعتماد القائد.":"";});
socket.on("decisionConfirmed",r=>{$("voteMsg").textContent=r.ok?"تم اعتماد قرار الفريق.":(r.error||"تعذر اعتماد القرار");});
document.querySelectorAll("[data-action]").forEach(btn=>btn.addEventListener("click",()=>{selectedAction=btn.dataset.action;document.querySelectorAll("[data-action]").forEach(b=>b.classList.toggle("selected",b===btn));$("voteBtn").disabled=false;}));
$("joinBtn").onclick=()=>socket.emit("joinTeam",{name:$("playerName").value,joinCode:$("joinCode").value});
$("voteBtn").onclick=()=>{if(!selectedAction)return;const raw=$("targetSelect").value;socket.emit("vote",{action:selectedAction,target:raw&&!raw.startsWith("region:")?raw:null,region:raw.startsWith("region:")?raw.split(":")[1]:null});};
$("confirmBtn").onclick=()=>socket.emit("confirmDecision");
$("adminLogin").onclick=()=>socket.emit("adminLogin",$("adminKey").value);
$("createGame").onclick=()=>{const count=Math.max(2,Math.min(100,Number($("teamCount").value)||2));const names=$("teamNames").value.split("\n").map(x=>x.trim()).filter(Boolean);socket.emit("adminCreateGame",{count,names});};
$("startGame").onclick=()=>socket.emit("adminStart");
$("resolveRound").onclick=()=>socket.emit("adminResolve");
$("nextRound").onclick=()=>socket.emit("adminNextRound");
$("endGame").onclick=()=>socket.emit("adminEnd");
function renderPublic(s){if(!s)return;lastState=s;$("mapRound").textContent=s.round?"الجولة "+s.round:"اللوبي";$("map").innerHTML=(s.regions||[]).map(r=>'<div class="region '+(r.owner?'owned':'')+'"><b>'+esc(r.name)+'</b><small>'+(r.owner?(s.teams.find(t=>t.id===r.owner)?.name||"محتلة"):"منطقة مجهولة")+'</small></div>').join("");$("feed").innerHTML=(s.feed||[]).slice().reverse().map(f=>'<div class="feedline">'+esc(f.message)+'</div>').join("")||'<p class="muted">بانتظار أول إشارة...</p>';$("leaderboard").innerHTML=(s.teams||[]).slice().sort((a,b)=>b.score-a.score).map((t,i)=>'<div class="teamrow"><span>'+(i+1)+'. '+esc(t.name)+' · '+t.players+' لاعبين</span><strong>'+t.score+' نقطة</strong></div>').join("");}
function tick(end){const f=()=>{if(!lastState||lastState.status!=="round")return;const sec=Math.max(0,Math.ceil((end-Date.now())/1000));$("timer").textContent="00:"+String(sec).padStart(2,"0");if(sec>0)setTimeout(f,250);};f();}
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}