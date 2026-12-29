const express = require("express");
const http = require("http");
const crypto = require("crypto");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true, methods: ["GET", "POST"] }, connectionStateRecovery: { maxDisconnectionDuration: 7200000, skipMiddlewares: true } });
app.use(express.static(__dirname));
app.get("/watch", (_req, res) => res.sendFile(__dirname + "/index.html"));

const makeCode = () => crypto.randomBytes(4).toString("hex").toUpperCase();
const IMAGE_SET = [
  "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1518837695005-2083093ee35b?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1470252649378-9c29740c9fa8?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1511497584788-876760111969?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1500534623283-312aade485b7?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1519681393784-d120267933ba?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1501785888041-af3ef285b470?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1518837695005-2083093ee35b?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1497250681960-ef046c08a56e?w=480&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1500534314209-a25ddb2bd429?w=480&auto=format&fit=crop"
];
let game;
let turnTimer = null;
const presenceTimers = new Map();
const PRESENCE_GRACE_MS = 30000;
const TURN_ORDER = [{team:0,player:0},{team:1,player:0},{team:0,player:1},{team:1,player:1}];

function resetGame() {
  game = {
    admin: process.env.ADMIN_CODE || "NOISE2026", teams: [
      { name: "الفريق A", players: [], score: 0 },
      { name: "الفريق B", players: [], score: 0 }
    ],
    rounds: 1, round: 1, cardCount: 20, bombs: 2, bonuses: 2,
    board: [], turnIndex: 0, team: 0, player: 0, status: "lobby",
    log: [], revealed: [], busy: false, eventId: 0, lastEvent: null,
    online: { admin: new Set(), players: [new Set(),new Set(),new Set(),new Set()], watchers: new Set() }
  };
}
function stopTurnTimer() { if (turnTimer) clearTimeout(turnTimer); turnTimer = null; if (game) game.turnEndsAt = null; }
function currentSeat() { return TURN_ORDER[game.turnIndex] || TURN_ORDER[0]; }
function startTurnTimer() {
  stopTurnTimer();
  if (game.status !== "playing") return;
  game.turnEndsAt = Date.now() + 15000;
  turnTimer = setTimeout(() => {
    turnTimer = null;
    if (game.status === "playing" && !game.busy) {
      for (const id of game.revealed) { const c = game.board.find(x => x.id === id); if (c && !c.gone) c.up = false; }
      game.log.push("انتهى الوقت — انتقل الدور");
      advanceTurn();
    }
  }, 15000);
}
function getState() {
  const seat = currentSeat();
  return {
    status: game.status,
    teams: game.teams.map(t => ({name:t.name, players:t.players.map(p=>p.name), score:t.score})),
    round:game.round, rounds:game.rounds,
    board:game.board.map(c=>({id:c.id,up:c.up,gone:c.gone,image:c.up && c.kind==="match" ? c.image : null,kind:c.up ? c.kind : null,value:c.up ? c.value : null})),
    team:seat.team, player:seat.player, turn:game.teams[seat.team]?.players[seat.player]?.name || "",
    turnEndsAt:game.turnEndsAt || null, log:game.log.slice(-25),
    winner:game.status==="finished" ? (game.teams[0].score===game.teams[1].score ? "تعادل" : game.teams[0].score>game.teams[1].score ? game.teams[0].name : game.teams[1].name) : null,
    event:game.lastEvent,
    presence:{admin:game.online.admin.size>0,players:game.teams.flatMap((t,ti)=>t.players.map((p,pi)=>({name:p.name,team:ti,player:pi,online:game.online.players[ti*2+pi].size>0}))),watchers:game.online.watchers.size}
  };
}
function sendState() { const state=getState(); for (const socket of io.sockets.sockets.values()) if (["admin","player","watch"].includes(socket.data.role)) socket.emit("state",state); }
function shuffle(items) { const a=[...items]; for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; }
function createBoard() {
  const specials=game.bombs+game.bonuses;
  const normal=Math.max(2,game.cardCount-specials);
  const pairs=Math.floor(normal/2);
  const cards=[];
  const CARD_ART=["https://images.unsplash.com/photo-1573865526739-10659fec78a5?w=480&auto=format&fit=crop","https://images.unsplash.com/photo-1490750967868-88aa4486c946?w=480&auto=format&fit=crop","https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=480&auto=format&fit=crop","https://images.unsplash.com/photo-1516979187457-637abb4f9353?w=480&auto=format&fit=crop","https://images.unsplash.com/photo-1552728089-57bdde30beb3?w=480&auto=format&fit=crop","https://images.unsplash.com/photo-1518837695005-2083093ee35b?w=480&auto=format&fit=crop","https://images.unsplash.com/photo-1501139083538-0139583c060f?w=480&auto=format&fit=crop","https://images.unsplash.com/photo-1500534623283-312aade485b7?w=480&auto=format&fit=crop"];
  const images=Array.from({length:pairs},(_,i)=>(CARD_ART[i] || "https://picsum.photos/seed/noise-deck-"+i+"/480/600"));
  for(let i=0;i<pairs;i++){cards.push({kind:"match",value:i,image:images[i]},{kind:"match",value:i,image:images[i]});}
  if(normal%2) cards.push({kind:"single",value:"single"});
  for(let i=0;i<game.bombs;i++) cards.push({kind:"bomb",value:-5});
  const bonusValues=[5,10,15,20,25];
  for(let i=0;i<game.bonuses;i++) cards.push({kind:"bonus",value:bonusValues[Math.floor(Math.random()*bonusValues.length)]});
  game.board=shuffle(cards).map((c,id)=>({...c,id,up:false,gone:false}));
  game.revealed=[]; game.busy=false;
}
function advanceTurn() {
  game.turnIndex=(game.turnIndex+1)%4;
  const seat=currentSeat(); game.team=seat.team; game.player=seat.player;
  game.revealed=[]; game.busy=false; startTurnTimer(); sendState();
}
function checkRoundEnd() {
  if(game.board.every(c=>c.gone)){
    stopTurnTimer(); game.status=game.round>=game.rounds?"finished":"roundEnd";
    game.lastEvent={id:++game.eventId,type:"round",team:null,value:null};
    game.log.push(game.status==="finished"?"انتهت المواجهة":"انتهت الجولة");
  }
}
function isAdmin(s){return s.data.role==="admin";}
function presenceSet(key){return key==="admin"?game.online.admin:key==="watch"?game.online.watchers:game.online.players[Number(key)];}
function leavePresence(socket){
  const key=socket.data.presenceKey;if(!key)return;
  const set=presenceSet(key);socket.data.presenceKey=null;if(!set)return;
  const old=presenceTimers.get(key);if(old)clearTimeout(old.timer);
  const timer=setTimeout(()=>{set.delete(socket.id);presenceTimers.delete(key);sendState();},PRESENCE_GRACE_MS);
  presenceTimers.set(key,{timer,socketId:socket.id});
}
function joinPresence(socket,key){
  if(socket.data.presenceKey)leavePresence(socket);
  const pending=presenceTimers.get(key);const set=presenceSet(key);
  if(pending){clearTimeout(pending.timer);set?.delete(pending.socketId);presenceTimers.delete(key);}
  set?.add(socket.id);socket.data.presenceKey=key;sendState();
}
io.on("connection",socket=>{
  socket.on("adminLogin",code=>{
    if(String(code||"").trim().toUpperCase()!==game.admin)return socket.emit("auth",{ok:false});
    socket.data.role="admin";joinPresence(socket,"admin");socket.emit("auth",{ok:true,admin:game.admin});socket.emit("state",getState());
  });
  socket.on("watchLogin",()=>{
    socket.data.role="watch";joinPresence(socket,"watch");socket.emit("watchAuth",true);socket.emit("state",getState());
  });
  socket.on("playerLogin",payload=>{
    const name=String(payload||"").trim().toLocaleLowerCase();let found=null;
    for(let t=0;t<game.teams.length;t++){const p=game.teams[t].players.findIndex(x=>x.name.toLocaleLowerCase()===name);if(p!==-1){found={team:t,player:p};break;}}
    if(!found)return socket.emit("playerAuth",false);
    socket.data.role="player";socket.data.player=found;joinPresence(socket,String(found.team*2+found.player));socket.emit("playerAuth",true);socket.emit("state",getState());
  });
  socket.on("requestState",()=>{if(["admin","player","watch"].includes(socket.data.role))socket.emit("state",getState());});
  socket.on("configure",data=>{
    if(!isAdmin(socket))return;
    const teams=Array.isArray(data?.teams)?data.teams:[];
    if(teams.length!==2||teams.some(t=>!Array.isArray(t.players)||t.players.length!==2||t.players.some(n=>!String(n).trim())))return socket.emit("configError","أدخل أسماء اللاعبين الأربعة قبل حفظ الإعدادات");
    stopTurnTimer();
    game.teams=teams.map(t=>({name:String(t.name||"فريق").trim(),players:t.players.map(name=>({name:String(name).trim()})),score:0}));
    game.rounds=Math.max(1,Math.min(50,Number(data.rounds)||1));
    game.cardCount=Math.max(10,Math.min(60,Number(data.cards)||20));
    game.bombs=Math.max(0,Math.min(20,Number(data.bombs)||0));
    game.bonuses=Math.max(0,Math.min(20,Number(data.bonuses)||0));
    if(game.bombs+game.bonuses>game.cardCount-2)game.bonuses=Math.max(0,game.cardCount-2-game.bombs);
    game.status="lobby";game.round=1;game.board=[];game.log=[];game.lastEvent=null;
    game.teams.forEach(t=>t.score=0);sendState();
  });
  socket.on("start",()=>{
    if(!isAdmin(socket)||game.teams.some(t=>t.players.length!==2))return;
    game.status="playing";game.round=1;game.teams.forEach(t=>t.score=0);
    game.turnIndex=0;game.team=0;game.player=0;game.log=[];game.lastEvent=null;
    createBoard();startTurnTimer();sendState();
  });
  socket.on("flip",id=>{
    const player=socket.data.player;const seat=currentSeat();
    if(socket.data.role!=="player"||!player||game.status!=="playing"||game.busy||player.team!==seat.team||player.player!==seat.player)return;
    const card=game.board.find(c=>c.id===Number(id));
    if(!card||card.up||card.gone||game.revealed.length>=2)return;
    card.up=true;game.revealed.push(card.id);
    if(card.kind==="single"){stopTurnTimer();card.gone=true;card.up=false;game.revealed=[];game.log.push("بطاقة منفردة — انتقل الدور");checkRoundEnd();if(game.status==="playing")advanceTurn();else sendState();return;}
    if(card.kind==="bomb"||card.kind==="bonus"){
      stopTurnTimer();game.busy=true;game.lastEvent={id:++game.eventId,type:card.kind,team:seat.team,value:card.value};sendState();
      setTimeout(()=>{
        const team=game.teams[seat.team];
        if(card.kind==="bomb"){team.score-=5;game.log.push("قنبلة! -5 نقاط من "+team.name);}
        else{team.score+=card.value;game.log.push("بونس +"+card.value+" نقطة لـ "+team.name);}
        card.gone=true;card.up=false;
        for(const rid of game.revealed){const c=game.board.find(x=>x.id===rid);if(c&&!c.gone)c.up=false;}
        game.revealed=[];game.busy=false;checkRoundEnd();
        if(game.status==="playing"){
          if(card.kind==="bonus"){
            // Bonus behaves like a successful match: the same player keeps the turn.
            startTurnTimer();sendState();
          }else advanceTurn();
        }else sendState();
      },1100);return;
    }
    if(game.revealed.length===2){
      const [a,b]=game.revealed.map(cid=>game.board.find(c=>c.id===cid));
      if(a.value===b.value){
        a.gone=b.gone=true;a.up=b.up=false;
        game.teams[seat.team].score+=2;
        game.lastEvent={id:++game.eventId,type:"match",team:seat.team,value:2};
        game.log.push("تطابق صحيح! +2 نقطتين");
        game.revealed=[];checkRoundEnd();if(game.status==="playing")startTurnTimer();sendState();
      }else{
        stopTurnTimer();game.busy=true;sendState();
        setTimeout(()=>{a.up=false;b.up=false;game.log.push("لم يحدث تطابق");advanceTurn();},1100);
      }
    }else sendState();
  });
  socket.on("next",()=>{
    if(!isAdmin(socket)||game.status!=="roundEnd")return;
    game.round++;game.status="playing";game.turnIndex=0;game.team=0;game.player=0;game.lastEvent=null;
    createBoard();startTurnTimer();sendState();
  });
  socket.on("reset",()=>{if(!isAdmin(socket))return;stopTurnTimer();resetGame();socket.emit("auth",{ok:true,admin:game.admin});sendState();});
  socket.on("disconnect",()=>leavePresence(socket));
});
resetGame();
const port=process.env.PORT||3000;
server.listen(port,()=>console.log("NOISE Colorful Edition running on "+port));
