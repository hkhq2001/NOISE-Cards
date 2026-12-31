const socket=io({reconnection:true,timeout:10000,reconnectionDelay:500,reconnectionDelayMax:5000});
const $=id=>document.getElementById(id);
let role=null,lastEventId=0,turnDeadline=null,lastBoardRenderKey="",lastScoresKey="",lastPresenceKey="",lastLogKey="",winnerReturnTimer=null,winnerShownFor="",winnerDismissedFor="";
function emit(name,data){if(!socket.connected){$("msg").textContent="جارٍ الاتصال بالسيرفر…";return;}socket.emit(name,data);}
function login(nextRole){
  if(nextRole==="watch"){role="watch";localStorage.setItem("noiseRole","watch");emit("watchLogin");return;}
  if(nextRole==="player"){
    const name=$("playerName").value.trim();if(!name){$("msg").textContent="اكتب اسمك أولاً";return;}
    role="player";localStorage.setItem("noiseRole","player");localStorage.setItem("noisePlayerName",name);localStorage.removeItem("noiseCode");emit("playerLogin",name);return;
  }
  const code=$("code").value.trim().toUpperCase();if(!code){$("msg").textContent="أدخل رمز المشرف";return;}
  role="admin";localStorage.setItem("noiseRole","admin");localStorage.setItem("noiseCode",code);emit("adminLogin",code);
}
socket.on("connect",()=>{
  const isWatch=location.pathname==="/watch"||new URLSearchParams(location.search).get("watch")==="1";
  if(isWatch){role="watch";emit("watchLogin");return;}
  const saved=localStorage.getItem("noiseRole");
  if(saved==="watch"){role="watch";emit("watchLogin");}
  else if(saved==="player"&&localStorage.getItem("noisePlayerName")){role="player";emit("playerLogin",localStorage.getItem("noisePlayerName"));}
  else if(saved==="admin"){localStorage.removeItem("noiseRole");localStorage.removeItem("noiseCode");role=null;}
});
socket.on("disconnect",()=>{$("msg").textContent="انقطع الاتصال — جارٍ إعادة الاتصال تلقائياً";});
function enter(roleName){
  $("login").hidden=true;$("game").hidden=false;$("admin").hidden=roleName!=="admin";
  if(roleName==="watch"){
    $("admin").hidden=true;
    let back=$("watch-return-login");
    if(!back){
      back=document.createElement("button");back.id="watch-return-login";back.type="button";back.className="btn secondary";
      back.textContent="العودة لتسجيل دخول اللاعب";
      back.addEventListener("click",()=>{
        localStorage.removeItem("noiseRole");localStorage.removeItem("noisePlayerName");localStorage.removeItem("noiseCode");
        location.href="/";
      });
      $("game").prepend(back);
    }
    back.hidden=false;
  }else{
    const back=$("watch-return-login");if(back)back.hidden=true;
  }
  emit("requestState");
}
socket.on("auth",d=>{if(!d.ok){$("msg").textContent="رمز المشرف غير صحيح";localStorage.removeItem("noiseRole");localStorage.removeItem("noiseCode");return;}role="admin";enter("admin");$("codes").textContent="رمز المشرف: "+d.admin+" | رابط المشاهدة مفتوح دون رمز: "+location.origin+"/watch";});
socket.on("playerAuth",ok=>{if(ok){role="player";enter("player");}else{$("msg").textContent="الاسم غير مسجل لدى المشرف";localStorage.removeItem("noiseRole");localStorage.removeItem("noisePlayerName");}});
socket.on("watchAuth",ok=>{if(ok){role="watch";enter("watch");}else $("msg").textContent="تعذر فتح المشاهدة";});
function config(){emit("configure",{teams:[{name:$("t1").value.trim(),players:[$("a1").value.trim(),$("a2").value.trim()]},{name:$("t2").value.trim(),players:[$("b1").value.trim(),$("b2").value.trim()]}],rounds:$("rounds").value,cards:$("cards").value,bombs:$("bombs").value,bonuses:$("bonuses").value});}
socket.on("configError",m=>$("msg").textContent=m);
socket.on("state",g=>{
  if($("game").hidden)return;
  const scoresKey=JSON.stringify(g.teams); if(scoresKey!==lastScoresKey){lastScoresKey=scoresKey;$("scores").innerHTML=g.teams.map(t=>'<article class="team-score"><b>'+esc(t.name)+'</b><strong>'+t.score+'</strong><small>'+t.players.map(esc).join(" • ")+'</small></article>').join("");}
  $("turn").textContent=g.status==="playing"?"الدور الآن: "+g.turn:(g.status==="finished"?"انتهت المواجهة":g.status==="roundEnd"?"انتهت الجولة":"بانتظار بدء اللعبة");
  $("round-pill").textContent="ROUND "+String(g.round).padStart(2,"0")+" / "+String(g.rounds).padStart(2,"0");
  turnDeadline=g.turnEndsAt||null;updateCountdown();
  const boardRenderKey=JSON.stringify([role,g.team,g.player,g.round,g.status,g.board.map(c=>[c.id,c.up,c.gone,c.kind,c.image])]);
  if(boardRenderKey!==lastBoardRenderKey){
    lastBoardRenderKey=boardRenderKey;
    $("board").innerHTML=g.board.map(c=>{
    const disabled=c.gone||c.up||g.status!=="playing"||role!=="player";
    let face=c.up&&c.kind==="match"&&c.image?'<img src="'+esc(c.image)+'" alt="صورة البطاقة">':c.up&&c.kind==="bomb"?"💣":c.up&&c.kind==="bonus"?"NOISE":c.up?"✦":"";
    const special=c.up&&c.kind==="bomb"?" bomb":c.up&&c.kind==="bonus"?" bonus":"";
    return '<button class="card'+(c.up?" revealed":"")+(c.gone?" gone":"")+special+'" data-id="'+c.id+'" '+(disabled?"disabled":"")+' aria-label="بطاقة"><span>'+face+'</span></button>';
    }).join("");
  }
  if(role==="admin"){const logKey=g.log.join(" • ");if(logKey!==lastLogKey){lastLogKey=logKey;$("log").textContent=logKey;}}
  if($("presence")){const presenceKey=JSON.stringify(g.presence);if(presenceKey!==lastPresenceKey){lastPresenceKey=presenceKey;$("presence").innerHTML='<div class="presence-person"><span>المشرف</span><b class="'+(g.presence.admin?"online":"offline")+'">'+(g.presence.admin?"متصل":"غير متصل")+'</b></div>'+g.presence.players.map(p=>'<div class="presence-person"><span>'+esc(p.name)+'</span><b class="'+(p.online?"online":"offline")+'">'+(p.online?"متصل":"غير متصل")+'</b></div>').join("")+'<small>المشاهدون: '+g.presence.watchers+'</small>';}}
  if(g.event&&g.event.id>lastEventId){lastEventId=g.event.id;showEvent(g.event,g.teams);}
  if(g.status==="finished"&&g.winner){
    const winnerKey=String(g.round)+":"+String(g.winner);
    $("winner-title").textContent=g.winner;
    if(winnerDismissedFor===winnerKey){$("winner").classList.remove("show");return;}
    $("winner").classList.add("show");$("winner-admin-return").hidden=true;
    if(winnerShownFor!==winnerKey){
      winnerShownFor=winnerKey;clearTimeout(winnerReturnTimer);
      winnerReturnTimer=setTimeout(()=>{
        winnerDismissedFor=winnerKey;
        $("winner").classList.remove("show");
        if(role==="admin"){
          $("admin").hidden=false;
          $("admin").scrollIntoView({behavior:"smooth",block:"start"});
        }else{
          localStorage.removeItem("noiseRole");localStorage.removeItem("noisePlayerName");localStorage.removeItem("noiseCode");
          role=null;$("game").hidden=true;$("login").hidden=false;
          $("msg").textContent="انتهت المواجهة — يمكنك الدخول مجددًا عند بدء لعبة جديدة.";
        }
        winnerReturnTimer=null;
      },10000);
    }
  } else {$("winner").classList.remove("show");$("winner-admin-return").hidden=true;clearTimeout(winnerReturnTimer);winnerReturnTimer=null;winnerShownFor="";}
});
function showEvent(e,teams){
  if(!["bomb","bonus","match"].includes(e.type))return;
  const el=$("effect");el.className="effect-layer show "+e.type;
  $("effect-icon").textContent=e.type==="bomb"?"💣":e.type==="bonus"?"✧":"✨";
  $("effect-title").textContent=e.type==="bomb"?"انفجرت القنبلة!":e.type==="bonus"?"مكافأة NOISE":"وجدت الزوج!";
  $("effect-subtitle").textContent=e.type==="bomb"?"−5 نقاط":e.type==="bonus"?"+"+e.value+" نقطة":"+"+e.value+" نقاط";
  const burst=$("bonus-burst");if(burst){burst.innerHTML="";if(e.type==="bonus"){for(let i=0;i<36;i++){const p=document.createElement("i");p.textContent=i%3===0?"✦":"+"+e.value;p.style.setProperty("--angle",(i*10)+"deg");p.style.setProperty("--delay",(Math.random()*.5)+"s");burst.appendChild(p);}}}
  clearTimeout(window.noiseEffectTimer);
  window.noiseEffectTimer=setTimeout(()=>{el.className="effect-layer";if(burst)burst.innerHTML="";},e.type==="bonus"?1250:950);
}
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
$("board").addEventListener("click",e=>{const b=e.target.closest("button[data-id]");if(b&&!b.disabled&&role==="player")emit("flip",Number(b.dataset.id));});
$("winner-admin-return").addEventListener("click",()=>{if(role!=="admin")return;$("winner").classList.remove("show");$("admin").hidden=false;$("admin").scrollIntoView({behavior:"smooth",block:"start"});});

function updateCountdown(){
  const chip=$("turn-timer"),value=$("timer-value");if(!chip||!value)return;
  if(!turnDeadline){value.textContent="15";chip.classList.remove("urgent");return;}
  const left=Math.max(0,Math.ceil((turnDeadline-Date.now())/1000));
  value.textContent=String(left);chip.classList.toggle("urgent",left<=5);
}
setInterval(updateCountdown,1000);
