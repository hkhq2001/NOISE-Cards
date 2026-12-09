const express = require("express");
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: ["https://noise-cards.pages.dev", "https://noise-cards-pages.pages.dev", "https://noise-cards-expanded.pages.dev", "https://31d56f7c.noise-cards-pages.pages.dev", "https://noise-cards.onrender.com", "https://noise-cards-expanded.onrender.com"], methods: ["GET", "POST"] }, connectionStateRecovery: { maxDisconnectionDuration: 7200000, skipMiddlewares: true } });
app.use(express.static(path.join(__dirname, "noise-cards-pages")));

const makeCode = () => crypto.randomBytes(4).toString("hex").toUpperCase();
let game;
let turnTimer = null;
const presenceTimers = new Map();
const PRESENCE_GRACE_MS = 30000;

function resetGame() {
  game = {
    admin: "NOISE2026", watch: makeCode(), playerCode: makeCode(), codes: {},
    teams: [
      { name: "الفريق الأول", players: [], score: 0 },
      { name: "الفريق الثاني", players: [], score: 0 }
    ],
    rounds: 1, round: 1, cardCount: 19, pairs: 8, bombs: 1, bonuses: 2,
    board: [], team: 0, player: 0, turnIndex: 0,
    status: "lobby", log: [], revealed: [], busy: false,
    online: { admin: new Set(), players: new Map(), watchers: new Set() }
  };
}

function stopTurnTimer() {
  if (turnTimer) clearTimeout(turnTimer);
  turnTimer = null;
  if (game) game.turnEndsAt = null;
}

function allPlayers() { return game.teams.flatMap((team, teamIndex) => team.players.map((player, playerIndex) => ({ team: teamIndex, player: playerIndex, name: player.name }))); }

function startTurnTimer() {
  stopTurnTimer();
  if (game.status !== "playing") return;
  game.turnEndsAt = Date.now() + 30000;
  turnTimer = setTimeout(() => {
    turnTimer = null;
    if (game.status === "playing" && !game.busy) {
      for (const id of game.revealed) {
        const card = game.board.find(item => item.id === id);
        if (card && !card.gone) card.up = false;
      }
      game.log.push("انتهى الوقت — انتقل الدور");
      advanceTurn();
    }
  }, 30000);
}

function getState() {
  return {
    status: game.status,
    teams: game.teams.map(team => ({
      name: team.name, players: team.players.map(p => p.name), score: team.score
    })),
    round: game.round, rounds: game.rounds,
    board: game.board.map(card => ({
      id: card.id, up: card.up, gone: card.gone,
      value: card.up ? card.value : null,
      kind: card.up ? card.kind : null
    })),
    team: game.team, player: game.player,
    turn: game.teams[game.team]?.players[game.player]?.name || "",
    turnEndsAt: game.turnEndsAt || null,
    log: game.log.slice(-25),
    presence: {
      admin: game.online.admin.size > 0,
      players: game.teams.flatMap((team, ti) => team.players.map((p, pi) => ({ name: p.name, team: ti, player: pi, online: (game.online.players.get(`${ti}:${pi}`)?.size || 0) > 0 }))),
      watchers: game.online.watchers.size
    }
  };
}

function sendState() {
  const state = getState();
  for (const socket of io.sockets.sockets.values()) {
    if (["admin", "player", "watch"].includes(socket.data.role)) socket.emit("state", state);
  }
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function createBoard() {
  const cards = [];
  const specialCount = game.bombs + game.bonuses;
  const normalCount = Math.max(2, game.cardCount - specialCount);
  const pairCount = Math.floor(normalCount / 2);
  for (let i = 0; i < pairCount; i++) {
    cards.push({ kind: "match", value: i }, { kind: "match", value: i });
  }
  if (normalCount % 2 === 1) cards.push({ kind: "match", value: `single-${game.round}` });
  for (let i = 0; i < game.bombs; i++) cards.push({ kind: "bomb", value: "💣" });
  for (let i = 0; i < game.bonuses; i++) {
    cards.push({ kind: "bonus", value: [5, 10, 15][Math.floor(Math.random() * 3)] });
  }
  game.pairs = pairCount;
  game.board = shuffle(cards).map((card, id) => ({ ...card, id, up: false, gone: false }));
  game.revealed = [];
  game.busy = false;
}

function advanceTurn() {
  const players = allPlayers();
  game.turnIndex = (game.turnIndex + 1) % Math.max(1, players.length);
  game.team = players[game.turnIndex]?.team ?? 0;
  game.player = players[game.turnIndex]?.player ?? 0;
  game.revealed = [];
  game.busy = false;
  startTurnTimer();
  sendState();
}

function checkRoundEnd() {
  if (game.board.every(card => card.gone)) {
    stopTurnTimer();
    game.status = game.round >= game.rounds ? "finished" : "roundEnd";
    game.log.push(game.status === "finished" ? "انتهت المواجهة" : "انتهت الجولة");
  }
}

function isAdmin(socket) { return socket.data.role === "admin"; }

function presenceSet(key) {
  if (key === "admin") return game.online.admin;
  if (key === "watch") return game.online.watchers;
  if (!game.online.players.has(key)) game.online.players.set(key, new Set());
  return game.online.players.get(key);
}

function leavePresence(socket) {
  const key = socket.data.presenceKey;
  if (!key) return;
  const set = presenceSet(key);
  socket.data.presenceKey = null;
  if (!set) return;
  const timerKey = key;
  const pending = presenceTimers.get(timerKey);
  if (pending) clearTimeout(pending.timer);
  const timer = setTimeout(() => {
    set.delete(socket.id);
    presenceTimers.delete(timerKey);
    sendState();
  }, PRESENCE_GRACE_MS);
  presenceTimers.set(timerKey, { timer, socketId: socket.id });
}

function joinPresence(socket, key) {
  if (socket.data.presenceKey) leavePresence(socket);
  const pending = presenceTimers.get(key);
  const set = presenceSet(key);
  if (pending) {
    clearTimeout(pending.timer);
    set?.delete(pending.socketId);
    presenceTimers.delete(key);
  }
  if (set) set.add(socket.id);
  socket.data.presenceKey = key;
  sendState();
}

io.on("connection", socket => {
  socket.on("adminLogin", code => {
    if (code !== game.admin) return socket.emit("auth", { ok: false });
    socket.data.role = "admin";
    joinPresence(socket, "admin");
    socket.emit("auth", { ok: true, admin: game.admin, watch: game.watch });
  });

  socket.on("watchLogin", code => {
    const ok = code === game.watch;
    if (ok) { socket.data.role = "watch"; joinPresence(socket, "watch"); }
    socket.emit("watchAuth", ok);
    if (ok) socket.emit("state", getState());
  });

  socket.on("playerLogin", payload => {
    const playerName = String(payload || "").trim().toLocaleLowerCase();
    let player = null;
    if (playerName) {
      for (let team = 0; team < game.teams.length; team++) {
        const playerIndex = game.teams[team].players.findIndex(p => p.name.toLocaleLowerCase() === playerName);
        if (playerIndex !== -1) { player = { team, player: playerIndex }; break; }
      }
    }
    if (!player) return socket.emit("playerAuth", false);
    socket.data.role = "player";
    socket.data.player = player;
    joinPresence(socket, `${player.team}:${player.player}`);
    socket.emit("playerAuth", true);
    socket.emit("state", getState());
  });

  socket.on("requestState", () => {
    if (["admin", "player", "watch"].includes(socket.data.role)) socket.emit("state", getState());
  });

  socket.on("configure", data => {
    if (!isAdmin(socket)) return;
    const teams = Array.isArray(data?.teams) ? data.teams : [];
    if (teams.length < 2 || teams.some(t => !Array.isArray(t.players) || t.players.length < 1 || t.players.some(n => !String(n).trim()))) {
      return socket.emit("configError", "أضف فريقين على الأقل، ولاعبًا واحدًا على الأقل لكل فريق، وأكمل أسماء اللاعبين");
    }

    stopTurnTimer();
    game.teams = teams.map(team => ({
      name: String(team.name || "").trim() || "فريق",
      players: team.players.map(name => ({ name: String(name).trim() })),
      score: 0
    }));
    game.rounds = Math.max(1, Math.min(50, Number(data.rounds) || 1));
    game.cardCount = Math.max(2, Math.min(100, Number(data.cards) || 19));
    game.bombs = Math.max(0, Math.min(20, Number(data.bombs) || 0));
    game.bonuses = Math.max(0, Math.min(20, Number(data.bonuses) || 0));
    if (game.bombs + game.bonuses > game.cardCount - 2) {
      game.bonuses = Math.min(game.bonuses, Math.max(0, game.cardCount - 2 - game.bombs));
    }
    game.pairs = Math.floor((game.cardCount - game.bombs - game.bonuses) / 2);
    game.codes = {};
    game.playerCode = makeCode();
    game.teams.forEach((team, teamIndex) => team.players.forEach((player, playerIndex) => {
      let code;
      do { code = makeCode(); } while (game.codes[code]);
      game.codes[code] = { team: teamIndex, player: playerIndex };
    }));
    game.status = "lobby";
    game.round = 1;
    game.board = [];
    game.log = [];
    game.teams.forEach(team => team.score = 0);
    socket.emit("auth", { ok: true, admin: game.admin, watch: game.watch, codes: game.codes });
    sendState();
  });

  socket.on("start", () => {
    if (!isAdmin(socket) || game.teams.length < 2 || game.teams.some(t => !t.players.length)) return;
    game.status = "playing";
    game.round = 1;
    game.teams.forEach(team => team.score = 0);
    game.turnIndex = 0;
    game.team = 0;
    game.player = 0;
    game.log = [];
    createBoard();
    startTurnTimer();
    sendState();
  });

  socket.on("flip", id => {
    const player = socket.data.player;
    if (socket.data.role !== "player" || !player || game.status !== "playing" ||
        game.busy || player.team !== game.team || player.player !== game.player) return;

    const card = game.board.find(item => item.id === Number(id));
    if (!card || card.up || card.gone || game.revealed.length >= 2) return;

    card.up = true;
    game.revealed.push(card.id);

    if (card.kind === "single") {
      stopTurnTimer();
      card.gone = true;
      card.up = false;
      game.revealed = [];
      game.log.push("بطاقة منفردة — انتقل الدور");
      checkRoundEnd();
      if (game.status === "playing") advanceTurn();
      else sendState();
      return;
    }

    if (card.kind === "bomb" || card.kind === "bonus") {
      stopTurnTimer();
      game.busy = true;
      sendState();
      setTimeout(() => {
        if (card.kind === "bomb") {
          game.teams[game.team].score = 0;
          game.log.push("قنبلة! تم تصفير نقاط " + game.teams[game.team].name);
        } else {
          game.teams[game.team].score += card.value;
          game.log.push("بطاقة مكافأة: +" + card.value);
        }
        card.gone = true;
        card.up = false;
        for (const revealedId of game.revealed) {
          const revealedCard = game.board.find(item => item.id === revealedId);
          if (revealedCard && !revealedCard.gone) revealedCard.up = false;
        }
        game.revealed = [];
        game.busy = false;
        checkRoundEnd();
        if (card.kind === "bomb" && game.status === "playing") advanceTurn();
        else if (game.status === "playing") { startTurnTimer(); sendState(); }
        else sendState();
      }, 900);
      return;
    }

    if (game.revealed.length === 2) {
      const [first, second] = game.revealed.map(cardId => game.board.find(item => item.id === cardId));
      if (first.value === second.value) {
        first.gone = second.gone = true;
        first.up = second.up = false;
        game.teams[game.team].score += 1;
        game.log.push("تطابق صحيح! +1 نقطة");
        game.revealed = [];
        checkRoundEnd();
        if (game.status === "playing") startTurnTimer();
        sendState();
      } else {
        stopTurnTimer();
        game.busy = true;
        sendState();
        setTimeout(() => {
          first.up = false;
          second.up = false;
          game.log.push("لم يحدث تطابق");
          advanceTurn();
        }, 1000);
      }
    } else {
      sendState();
    }
  });

  socket.on("next", () => {
    if (!isAdmin(socket)) return;
    if (game.status !== "roundEnd") {
      if (game.status === "finished") sendState();
      return;
    }
    game.round += 1;
    game.status = "playing";
    game.turnIndex = 0;
    game.team = 0;
    game.player = 0;
    createBoard();
    startTurnTimer();
    sendState();
  });

  socket.on("disconnect", () => leavePresence(socket));

  socket.on("reset", () => {
    if (!isAdmin(socket)) return;
    stopTurnTimer();
    resetGame();
    socket.emit("auth", { ok: true, admin: game.admin, watch: game.watch, codes: game.codes });
    sendState();
  });
});

resetGame();
const port = process.env.PORT || 3000;
server.listen(port, () => console.log("NOISE Cards running on port " + port));
