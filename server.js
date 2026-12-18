// ============================================================
// ONE SHIP — UN VAISSEAU, UNE ÉQUIPE
// Server: players, nicknames, roles, button counting, laser rule,
// rounds, host commands, QR/join URL. No game physics here.
// ============================================================
'use strict';

const path = require('path');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

// ---------- Config ----------
const PORT = Number(process.env.PORT) || 3000;
const HOST_KEY = process.env.HOST_KEY || 'dev';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
// FAST=1 → short test mode (rounds 15 s, planning 10 s, vote 10 s, faster avatar typing). Never use it live.
const FAST = process.env.FAST === '1';
let LANG = 'en'; // current app language, chosen on the big screen ('fr' | 'en')

const MAX_PLAYERS = 20;
const NICK_MAX = 16;
const DISCONNECT_GRACE_MS = 60_000;
const TICK_HZ = 20;
const LASER_RATIO = 0.6;
const LASER_COOLDOWN_MS = 2500;
const INTERFERENCE_COOLDOWN_MS = 4000;
const GLITCH_DURATION_MS = 3000;
const VOTE_DURATION_MS = FAST ? 10_000 : 30_000;

const ROLES = ['left', 'right', 'engine', 'shield', 'laser'];
const ROLE_LABELS = {
  left: 'Propulseur gauche',
  right: 'Propulseur droit',
  engine: 'Moteur',
  shield: 'Bouclier',
  laser: 'Laser',
};
const PHASES = ['lobby', 'title', 'planning', 'countdown', 'playing', 'roundEnd', 'vote', 'voteResult', 'final'];

// ---------- Helpers ----------
const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const laserRequired = (size) => (size <= 0 ? Infinity : Math.ceil(size * LASER_RATIO - 1e-9));

function getLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (/vethernet|virtualbox|vmware|wsl|docker|hyper-v|loopback|tailscale|zerotier|vpn/i.test(name)) continue;
    for (const a of addrs || []) {
      const v4 = a.family === 'IPv4' || a.family === 4;
      if (!v4 || a.internal) continue;
      let score = 0;
      if (a.address.startsWith('192.168.')) score = 3;
      else if (a.address.startsWith('10.')) score = 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(a.address)) score = 1;
      if (/wi-?fi|wlan|wireless/i.test(name)) score += 1;
      candidates.push({ address: a.address, score });
    }
  }
  candidates.sort((x, y) => y.score - x.score);
  return candidates[0] ? candidates[0].address : null;
}

function joinUrlFor(req) {
  if (PUBLIC_URL) return `${PUBLIC_URL}/play`;
  const hostHeader = (req && (req.headers['x-forwarded-host'] || req.headers.host)) || `localhost:${PORT}`;
  const hostname = hostHeader.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  const isLocal = ['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(hostname);
  if (isLocal) {
    const ip = getLanIp();
    if (ip) return `http://${ip}:${PORT}/play`;
  }
  const proto = (req && (req.headers['x-forwarded-proto'] || '').split(',')[0]) || (req && req.protocol) || 'http';
  return `${proto}://${hostHeader}/play`;
}

function cleanNickname(raw) {
  let s = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  s = Array.from(s).slice(0, NICK_MAX).join('').trim();
  return s;
}

function uniqueNickname(base) {
  const taken = new Set([...players.values()].map((p) => p.nickname.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; n < 1000; n++) {
    const suffix = ` ${n}`;
    const trimmed = Array.from(base).slice(0, NICK_MAX - suffix.length).join('').trim();
    const name = trimmed + suffix;
    if (!taken.has(name.toLowerCase())) return name;
  }
  return base + '?';
}

// ---------- Game state ----------
/**
 * player = {
 *   id, token, nickname, roles: string[], socketId, connected,
 *   disconnectedAt, ejected, saboteur, holding: Set<role>,
 *   glitchUsed, joinedAt, vote
 * }
 */
const players = new Map(); // id -> player
const byToken = new Map(); // token -> id

const game = {
  phase: 'lobby',
  round: 0,
  laserCooldownUntil: 0,
  glitchUntil: 0,
  lastInterference: Object.fromEntries(ROLES.map((r) => [r, 0])),
  sabHoldTicks: Object.fromEntries(ROLES.map((r) => [r, 0])), // consecutive ticks a saboteur holds
  vote: null, // { voters:Set<id>, candidates:[id], endsAt, timer, result }
};

const isActive = (p) => p.connected && !p.ejected;
const activePlayers = () => [...players.values()].filter(isActive);

function holdersOf(role, list = activePlayers()) {
  return list.filter((p) => p.roles.includes(role));
}

// ---------- Role assignment ----------

/** Random role among groups with the FEWEST active players.
 *  Prefers roles currently held by a multi-role phone (so extras free up). */
function roleForNewcomer() {
  const act = activePlayers();
  const counts = ROLES.map((r) => holdersOf(r, act).length);
  const min = Math.min(...counts);
  const fewest = ROLES.filter((_, i) => counts[i] === min);
  const fromMulti = fewest.filter((r) => holdersOf(r, act).some((p) => p.roles.length > 1));
  return pick(fromMulti.length ? fromMulti : fewest);
}

/** Make sure all 5 roles are covered by active players, with as few changes as possible.
 *  Returns the set of player ids whose roles changed. */
function rebalance() {
  const changed = new Set();
  const act = activePlayers();
  if (act.length === 0) return changed;

  const setRoles = (p, roles) => {
    const next = ROLES.filter((r) => roles.includes(r)); // keep canonical order
    if (next.join() !== p.roles.join()) {
      // drop holds on roles that went away
      for (const r of p.roles) if (!next.includes(r)) p.holding.delete(r);
      p.roles = next;
      changed.add(p.id);
    }
  };

  // Every active player needs at least one role.
  for (const p of act) if (p.roles.length === 0) setRoles(p, [roleForNewcomer()]);

  if (act.length >= 5) {
    // 1) Strip extras: keep one role per phone, preferring a role nobody else covers.
    for (const p of shuffle(act)) {
      if (p.roles.length <= 1) continue;
      const others = act.filter((o) => o !== p);
      const unique = p.roles.filter((r) => !others.some((o) => o.roles.includes(r)));
      const keep = unique.length ? pick(unique) : pick(p.roles);
      setRoles(p, [keep]);
    }
    // 2) Fill uncovered roles from the largest group.
    for (const role of shuffle(ROLES)) {
      if (holdersOf(role, act).length > 0) continue;
      const sizes = ROLES.map((r) => ({ r, list: holdersOf(r, act) }));
      sizes.sort((a, b) => b.list.length - a.list.length);
      const largest = sizes[0];
      if (largest.list.length < 2) continue; // should not happen with ≥5 players
      setRoles(pick(largest.list), [role]);
    }
    // 3) In the lobby only (not mid-round, to avoid surprising players), keep groups even.
    if (game.phase === 'lobby') {
      for (let guard = 0; guard < 20; guard++) {
        const sizes = ROLES.map((r) => ({ r, list: holdersOf(r, act) })).sort((a, b) => b.list.length - a.list.length);
        const big = sizes[0];
        const small = sizes[sizes.length - 1];
        if (big.list.length - small.list.length <= 1) break;
        setRoles(pick(big.list), [small.r]);
      }
    }
  } else {
    // Fewer than 5 players: each role on exactly one phone, spread evenly.
    // 1) Remove duplicates (keep the role on the holder with fewest roles).
    for (const role of ROLES) {
      const hs = holdersOf(role, act);
      if (hs.length <= 1) continue;
      const sorted = shuffle(hs).sort((a, b) => a.roles.length - b.roles.length);
      for (const p of sorted.slice(1)) {
        if (p.roles.length > 1) setRoles(p, p.roles.filter((r) => r !== role));
      }
      // If someone still duplicates because it's their only role, it gets moved in step 3.
    }
    // 2) Give uncovered roles to the phone with fewest roles.
    for (const role of shuffle(ROLES)) {
      if (holdersOf(role, act).length > 0) continue;
      const min = Math.min(...act.map((p) => p.roles.length));
      const p = pick(act.filter((x) => x.roles.length === min));
      setRoles(p, [...p.roles, role]);
    }
    // 3) Resolve remaining duplicates (single-role phones sharing a role): swap them to a role
    //    taken from the phone with most roles.
    for (const role of ROLES) {
      let hs = holdersOf(role, act);
      while (hs.length > 1) {
        const extra = hs.find((p) => p.roles.length === 1 && p.roles[0] === role) || hs[hs.length - 1];
        const donor = act
          .filter((p) => p !== extra && p.roles.length > 1)
          .sort((a, b) => b.roles.length - a.roles.length)[0];
        if (!donor) break;
        const give = pick(donor.roles.filter((r) => r !== role)) || donor.roles[0];
        setRoles(donor, donor.roles.filter((r) => r !== give));
        setRoles(extra, extra.roles.filter((r) => r !== role).concat(give));
        hs = holdersOf(role, act);
      }
    }
    // 4) Even out: max − min ≤ 1.
    for (let guard = 0; guard < 10; guard++) {
      const sorted = act.slice().sort((a, b) => b.roles.length - a.roles.length);
      const max = sorted[0];
      const min = sorted[sorted.length - 1];
      if (max.roles.length - min.roles.length <= 1) break;
      const give = pick(max.roles);
      setRoles(max, max.roles.filter((r) => r !== give));
      setRoles(min, [...min.roles, give]);
    }
  }
  return changed;
}

/** Start of each round: shuffle connected players and deal roles like cards. */
function reshuffleRoles() {
  const act = shuffle(activePlayers());
  for (const p of players.values()) {
    p.roles = [];
    p.holding.clear();
  }
  if (act.length === 0) return;
  if (act.length >= ROLES.length) {
    act.forEach((p, i) => (p.roles = [ROLES[i % ROLES.length]]));
  } else {
    const roles = shuffle(ROLES);
    roles.forEach((r, i) => act[i % act.length].roles.push(r));
    for (const p of act) p.roles = ROLES.filter((r) => p.roles.includes(r));
  }
}

/** Saboteurs (round 3): 0 if <8, 1 for 8–14, 2 for 15–20. Never 2 in the same group. */
function pickSaboteurs() {
  for (const p of players.values()) {
    p.saboteur = false;
    p.glitchUsed = false;
  }
  const act = activePlayers();
  const n = act.length;
  const count = n < 8 ? 0 : n < 15 ? 1 : 2;
  const usedRoles = new Set();
  for (const p of shuffle(act)) {
    if (usedRoles.size >= count) break;
    // Only pick from groups with ≥2 players, so the group can still work.
    const role = p.roles[0];
    if (p.roles.length !== 1 || usedRoles.has(role)) continue;
    if (holdersOf(role, act).length < 2) continue;
    p.saboteur = true;
    usedRoles.add(role);
  }
}

// ---------- Power / laser ----------
function computeRoleStats() {
  const act = activePlayers();
  const stats = {};
  for (const role of ROLES) {
    const group = holdersOf(role, act);
    let honest = 0;
    let sabs = 0;
    for (const p of group) {
      if (!p.holding.has(role)) continue;
      if (p.saboteur) sabs++;
      else honest++;
    }
    const size = group.length;
    stats[role] = {
      size,
      holding: honest + sabs,
      honest,
      sabs,
      power: size ? clamp01((honest - sabs) / size) : 0,
    };
  }
  return stats;
}

function laserState(stats, now = Date.now()) {
  const s = stats.laser;
  const ready = Math.max(0, s.honest - s.sabs);
  return {
    ready,
    size: s.size,
    required: Number.isFinite(laserRequired(s.size)) ? laserRequired(s.size) : 0,
    cooldownLeft: Math.max(0, game.laserCooldownUntil - now),
    cooldownMs: LASER_COOLDOWN_MS,
  };
}

const laserAllowed = () => game.phase === 'playing' || game.phase === 'lobby';

function tryFireLaser(stats) {
  const now = Date.now();
  if (!laserAllowed() || now < game.laserCooldownUntil) return false;
  const s = stats.laser;
  const ready = s.honest - s.sabs;
  if (s.size === 0 || ready < laserRequired(s.size)) return false;
  game.laserCooldownUntil = now + LASER_COOLDOWN_MS;
  io.to('screens').emit('laser:fire', { at: now });
  io.to('role:laser').emit('vibrate', { pattern: [60, 40, 60], reason: 'laser' });
  return true;
}

// ---------- Express ----------
const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
const server = http.createServer(app);
const io = new Server(server, {
  pingInterval: 10_000,
  pingTimeout: 8_000,
  cors: { origin: false },
});

app.get('/', (_req, res) => res.redirect('/play'));
app.get('/screen', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'screen.html')));
app.get('/play', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'play.html')));
app.use(express.static(path.join(__dirname, 'public'), { index: false, extensions: ['html'] }));

let qrCache = { url: null, dataUrl: null };
app.get('/api/join', async (req, res) => {
  try {
    const url = joinUrlFor(req);
    if (qrCache.url !== url) {
      const dataUrl = await QRCode.toDataURL(url, {
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 720,
        color: { dark: '#04060fff', light: '#ffffffff' },
      });
      qrCache = { url, dataUrl };
    }
    res.json({ url: qrCache.url, qr: qrCache.dataUrl, maxPlayers: MAX_PLAYERS });
  } catch (e) {
    res.status(500).json({ error: 'qr_failed' });
  }
});
app.get('/healthz', (_req, res) => res.json({ ok: true, players: players.size }));

// ---------- Emit helpers ----------
function publicPlayer(p) {
  return { id: p.id, nickname: p.nickname, roles: p.roles, connected: p.connected, ejected: p.ejected };
}

function youPayload(p) {
  return {
    id: p.id,
    nickname: p.nickname,
    roles: p.roles,
    phase: game.phase,
    round: game.round,
    ejected: p.ejected,
    saboteur: game.round === 3 ? p.saboteur : false,
    glitchUsed: p.glitchUsed,
    vote: votePayloadFor(p),
  };
}

// ---------- Eject vote ----------
function votePayloadFor(p) {
  const v = game.vote;
  if (!v || game.phase !== 'vote') return null;
  return {
    canVote: v.voters.has(p.id) && !p.ejected,
    candidates: v.candidates
      .filter((id) => id !== p.id && players.has(id))
      .map((id) => ({ id, nickname: players.get(id).nickname })),
    leftMs: Math.max(0, v.endsAt - Date.now()),
    durationMs: VOTE_DURATION_MS,
    myVote: p.vote,
  };
}

function voteState() {
  const v = game.vote;
  const voters = [...v.voters].filter((id) => players.has(id));
  return {
    voters: voters.map((id) => ({ id, nickname: players.get(id).nickname, voted: players.get(id).vote != null, connected: players.get(id).connected })),
    voted: voters.filter((id) => players.get(id).vote != null).length,
    total: voters.length,
    leftMs: Math.max(0, v.endsAt - Date.now()),
    durationMs: VOTE_DURATION_MS,
  };
}

function startVote() {
  if (game.vote && game.vote.timer) clearTimeout(game.vote.timer);
  const act = activePlayers();
  for (const p of players.values()) {
    p.vote = null;
    p.holding.clear();
  }
  game.vote = {
    voters: new Set(act.map((p) => p.id)),
    candidates: act.map((p) => p.id),
    endsAt: Date.now() + VOTE_DURATION_MS,
    timer: setTimeout(endVote, VOTE_DURATION_MS),
    result: null,
  };
  setPhase('vote');
  sendYouAll();
  io.to('screens').emit('vote:state', voteState());
}

function maybeEndVoteEarly() {
  const v = game.vote;
  if (!v || game.phase !== 'vote') return;
  // Everyone still connected has voted → close now.
  const pending = [...v.voters].map((id) => players.get(id)).filter((p) => p && p.connected && p.vote == null);
  if (pending.length === 0 && [...v.voters].some((id) => players.get(id) && players.get(id).vote != null)) {
    clearTimeout(v.timer);
    v.timer = setTimeout(endVote, 800);
  }
}

function endVote() {
  const v = game.vote;
  if (!v || game.phase !== 'vote') return;
  clearTimeout(v.timer);
  v.timer = null;
  const counts = new Map(); // id | 'skip' -> votes
  let totalVotes = 0;
  for (const id of v.voters) {
    const p = players.get(id);
    if (!p || p.vote == null) continue;
    counts.set(p.vote, (counts.get(p.vote) || 0) + 1);
    totalVotes++;
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  let ejected = null;
  let reason = 'none';
  if (!ranked.length) reason = 'novotes';
  else if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) reason = 'tie';
  else if (ranked[0][0] === 'skip') reason = 'skip';
  else if (!players.has(ranked[0][0])) reason = 'gone';
  else {
    ejected = players.get(ranked[0][0]);
    reason = 'ejected';
  }
  const saboteurs = [...players.values()].filter((p) => p.saboteur).map((p) => ({ id: p.id, nickname: p.nickname }));
  v.result = {
    reason,
    ejected: ejected ? { id: ejected.id, nickname: ejected.nickname, wasSaboteur: !!ejected.saboteur } : null,
    tally: v.candidates
      .filter((id) => players.has(id))
      .map((id) => ({ id, nickname: players.get(id).nickname, votes: counts.get(id) || 0 }))
      .sort((a, b) => b.votes - a.votes),
    skip: counts.get('skip') || 0,
    totalVotes,
    voters: v.voters.size,
    saboteurs,
    caught: ejected ? !!ejected.saboteur : false,
  };
  if (ejected) {
    ejected.ejected = true;
    ejected.holding.clear();
  }
  setPhase('voteResult');
  io.to('screens').emit('vote:result', v.result);
  sendYouAll();
  scheduleRoster();
}

function syncRoleRooms(p) {
  const sock = p.socketId && io.sockets.sockets.get(p.socketId);
  if (!sock) return;
  for (const r of ROLES) {
    if (p.roles.includes(r) && !p.ejected) sock.join(`role:${r}`);
    else sock.leave(`role:${r}`);
  }
}

function sendYou(p) {
  syncRoleRooms(p);
  if (!p.socketId) return;
  io.to(p.socketId).emit('you', youPayload(p));
  // Laser players get the current readiness right away (otherwise only sent on change).
  if (p.roles.includes('laser')) io.to(p.socketId).emit('laser', laserState(computeRoleStats()));
}

function sendYouAll() {
  for (const p of players.values()) if (p.connected) sendYou(p);
}

// Lobby/roster updates to the screen, throttled (many joins at once).
let rosterTimer = null;
function scheduleRoster() {
  if (rosterTimer) return;
  rosterTimer = setTimeout(() => {
    rosterTimer = null;
    io.to('screens').emit('roster', {
      players: [...players.values()].map(publicPlayer),
      connected: activePlayers().length,
      maxPlayers: MAX_PLAYERS,
    });
  }, 80);
}

function afterRosterChange() {
  const changed = rebalance();
  for (const id of changed) {
    const p = players.get(id);
    if (p && p.connected) sendYou(p);
  }
  scheduleRoster();
}

function setPhase(phase) {
  if (!PHASES.includes(phase)) return;
  const prev = game.phase;
  game.phase = phase;
  io.emit('phase', { phase, round: game.round });
  if (phase === 'playing' && prev !== 'playing') {
    io.to('phones').emit('vibrate', { pattern: [200], reason: 'go' });
  }
  if (phase !== 'playing') game.glitchUntil = 0;
}

// ---------- Sockets ----------
io.on('connection', (socket) => {
  socket.emit('lang', LANG);
  const auth = socket.handshake.auth || {};
  const kind = auth.kind;

  // ----- Big screen -----
  if (kind === 'screen') {
    const isHost = typeof auth.key === 'string' && auth.key === HOST_KEY;
    socket.data.isHost = isHost;
    socket.join('screens');
    socket.emit('hello', {
      isHost,
      phase: game.phase,
      round: game.round,
      roles: ROLES,
      roleLabels: ROLE_LABELS,
      maxPlayers: MAX_PLAYERS,
      fast: FAST,
    });
    scheduleRoster();
    if (game.phase === 'vote' && game.vote) socket.emit('vote:state', voteState());

    const hostOnly = (fn) => (...args) => {
      if (!socket.data.isHost) return;
      try {
        fn(...args);
      } catch (e) {
        console.error('host cmd error', e);
      }
    };
    socket.on('host:lang', hostOnly((l) => {
      LANG = l === 'en' ? 'en' : 'fr';
      io.emit('lang', LANG);
    }));


    socket.on('host:startRound', hostOnly((msg = {}) => {
      const round = Math.max(1, Math.min(3, Number(msg.round) || game.round + 1));
      game.round = round;
      game.laserCooldownUntil = 0;
      game.glitchUntil = 0;
      for (const r of ROLES) { game.lastInterference[r] = 0; game.sabHoldTicks[r] = 0; }
      for (const p of players.values()) p.glitchUsed = false;
      reshuffleRoles();
      if (round === 3) pickSaboteurs();
      else for (const p of players.values()) p.saboteur = false;
      rebalance(); // safety: all roles covered
      setPhase(msg.phase && PHASES.includes(msg.phase) ? msg.phase : 'title');
      sendYouAll();
      scheduleRoster();
    }));

    socket.on('host:phase', hostOnly((msg = {}) => {
      if (msg.phase === 'vote' || msg.phase === 'voteResult') return; // use host:voteStart / host:voteEnd
      if (game.vote && game.vote.timer) { clearTimeout(game.vote.timer); game.vote.timer = null; }
      setPhase(msg.phase);
    }));
    socket.on('host:voteStart', hostOnly(() => startVote()));
    socket.on('host:voteEnd', hostOnly(() => endVote()));

    socket.on('host:reset', hostOnly(() => {
      if (game.vote && game.vote.timer) clearTimeout(game.vote.timer);
      game.vote = null;
      game.round = 0;
      game.laserCooldownUntil = 0;
      game.glitchUntil = 0;
      for (const p of players.values()) {
        p.saboteur = false;
        p.ejected = false;
        p.glitchUsed = false;
        p.vote = null;
        p.holding.clear();
      }
      setPhase('lobby');
      rebalance();
      sendYouAll();
      scheduleRoster();
    }));

    // Game events from the screen → phones (vibration on hit, etc.)
    socket.on('game:event', hostOnly((msg = {}) => {
      if (msg.type === 'hit') io.to('phones').emit('vibrate', { pattern: [120, 60, 120], reason: 'hit' });
      if (msg.type === 'crash') io.to('phones').emit('vibrate', { pattern: [400], reason: 'crash' });
      if (msg.type === 'end') io.to('phones').emit('anas', { kind: msg.survived ? 'win' : 'crash' });
    }));
    return;
  }

  // ----- Phone -----
  socket.data.playerId = null;
  socket.join('phones');

  const attach = (p) => {
    if (p.socketId && p.socketId !== socket.id) {
      const old = io.sockets.sockets.get(p.socketId);
      if (old) {
        old.data.playerId = null;
        old.emit('kicked', { reason: 'other_device' });
        old.disconnect(true);
      }
    }
    p.socketId = socket.id;
    p.connected = true;
    p.disconnectedAt = 0;
    p.holding.clear();
    socket.data.playerId = p.id;
  };

  // Reconnect with a stored token
  const token = typeof auth.token === 'string' ? auth.token : null;
  if (token && byToken.has(token)) {
    const p = players.get(byToken.get(token));
    if (p) {
      attach(p);
      if (p.roles.length === 0 && !p.ejected) p.roles = [roleForNewcomer()];
      afterRosterChange();
      sendYou(p);
      socket.emit('joined', { token: p.token, restored: true });
    }
  } else {
    socket.emit('need:nickname', { maxPlayers: MAX_PLAYERS, count: players.size });
  }

  socket.on('join', (msg = {}, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (socket.data.playerId) {
      const p = players.get(socket.data.playerId);
      return reply({ ok: true, token: p.token });
    }
    const nick = cleanNickname(msg.nickname);
    if (!nick) return reply({ ok: false, error: 'empty' });
    if (players.size >= MAX_PLAYERS) {
      // free the slot of the player who left first (still waiting to reconnect)
      const gone = [...players.values()].filter((q) => !q.connected).sort((x, y) => x.disconnectedAt - y.disconnectedAt)[0];
      if (gone) removePlayer(gone);
    }
    if (players.size >= MAX_PLAYERS) {
      return reply({ ok: false, error: 'full' });
    }
    const p = {
      id: crypto.randomUUID().slice(0, 8),
      token: crypto.randomUUID(),
      nickname: uniqueNickname(nick),
      roles: [],
      socketId: null,
      connected: false,
      disconnectedAt: 0,
      ejected: false,
      saboteur: false,
      holding: new Set(),
      glitchUsed: false,
      joinedAt: Date.now(),
      vote: null,
    };
    players.set(p.id, p);
    byToken.set(p.token, p.id);
    attach(p);
    p.roles = [roleForNewcomer()];
    afterRosterChange();
    sendYou(p);
    io.to('screens').emit('player:joined', { id: p.id, nickname: p.nickname });
    reply({ ok: true, token: p.token });
  });

  socket.on('input', (msg = {}) => {
    const p = players.get(socket.data.playerId);
    if (!p || !isActive(p)) return;
    const role = msg.role;
    if (!p.roles.includes(role)) return;
    const down = !!msg.down;
    if (down === p.holding.has(role)) return;
    if (down) p.holding.add(role);
    else p.holding.delete(role);
    if (role === 'laser' && down) tryFireLaser(computeRoleStats());
  });

  // Eject vote: target = player id or 'skip'. Can change until the end.
  socket.on('vote', (msg = {}, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const p = players.get(socket.data.playerId);
    const v = game.vote;
    if (!p || !v || game.phase !== 'vote') return reply({ ok: false, error: 'closed' });
    if (!v.voters.has(p.id) || p.ejected) return reply({ ok: false, error: 'not_voter' });
    const target = msg.target;
    if (target === p.id) return reply({ ok: false, error: 'self' });
    if (target !== 'skip' && !v.candidates.includes(target)) return reply({ ok: false, error: 'bad_target' });
    p.vote = target;
    reply({ ok: true });
    io.to('screens').emit('vote:state', voteState());
    maybeEndVoteEarly();
  });

  // Saboteur power: reverse left/right for 3 s, once per round.
  socket.on('glitch', (_msg, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const p = players.get(socket.data.playerId);
    if (!p || !isActive(p) || !p.saboteur || game.round !== 3) return reply({ ok: false, error: 'not_saboteur' });
    if (game.phase !== 'playing') return reply({ ok: false, error: 'not_playing' });
    if (p.glitchUsed) return reply({ ok: false, error: 'used' });
    const now = Date.now();
    p.glitchUsed = true;
    game.glitchUntil = Math.max(game.glitchUntil, now) + GLITCH_DURATION_MS;
    io.to('screens').emit('glitch', { ms: game.glitchUntil - now });
    // Everyone's phone buzzes the same way: nobody can tell who did it.
    io.to('phones').emit('vibrate', { pattern: [40, 30, 40, 30, 40], reason: 'glitch' });
    sendYou(p);
    reply({ ok: true });
  });

  socket.on('leave', () => {
    const p = players.get(socket.data.playerId);
    if (!p) return;
    removePlayer(p);
    socket.data.playerId = null;
  });

  socket.on('disconnect', () => {
    const p = players.get(socket.data.playerId);
    if (!p || p.socketId !== socket.id) return;
    p.connected = false;
    p.disconnectedAt = Date.now();
    p.holding.clear();
    p.socketId = null;
    afterRosterChange();
    if (game.phase === 'vote' && game.vote) {
      io.to('screens').emit('vote:state', voteState());
      maybeEndVoteEarly();
    }
  });
});

function removePlayer(p) {
  players.delete(p.id);
  byToken.delete(p.token);
  io.to('screens').emit('player:left', { id: p.id, nickname: p.nickname });
  afterRosterChange();
  if (game.phase === 'vote' && game.vote) {
    io.to('screens').emit('vote:state', voteState());
    maybeEndVoteEarly();
  }
}

// Remove players who stayed disconnected too long.
setInterval(() => {
  const now = Date.now();
  for (const p of [...players.values()]) {
    if (!p.connected && p.disconnectedAt && now - p.disconnectedAt > DISCONNECT_GRACE_MS) removePlayer(p);
  }
}, 5000);

// ---------- Tick (20 Hz) ----------
let lastLaserSig = '';
setInterval(() => {
  const now = Date.now();
  const stats = computeRoleStats();
  tryFireLaser(stats);
  const laser = laserState(stats, now);

  io.to('screens').volatile.emit('tick', {
    t: now,
    phase: game.phase,
    round: game.round,
    roles: stats,
    laser,
    glitch: Math.max(0, game.glitchUntil - now),
    connected: activePlayers().length,
  });

  // Interference alerts: a saboteur holding for ≥0.5 s → anonymous alert, max 1 per group / 4 s.
  if (game.phase === 'playing' && game.round === 3) {
    for (const role of ROLES) {
      game.sabHoldTicks[role] = stats[role].sabs > 0 ? game.sabHoldTicks[role] + 1 : 0;
      if (game.sabHoldTicks[role] >= TICK_HZ / 2 && now - game.lastInterference[role] >= INTERFERENCE_COOLDOWN_MS) {
        game.lastInterference[role] = now;
        io.to('screens').emit('alert', { type: 'interference', kind: 'warn', role });
      }
    }
  }

  // Laser bar for laser phones, only when it changes.
  const sig = `${laser.ready}/${laser.size}/${laser.required}/${Math.ceil(laser.cooldownLeft / 100)}`;
  if (sig !== lastLaserSig) {
    lastLaserSig = sig;
    io.to('role:laser').emit('laser', laser);
  }
}, 1000 / TICK_HZ);

// ---------- Start ----------
server.listen(PORT, () => {
  const ip = getLanIp();
  console.log('');
  console.log('  🚀 ONE SHIP — serveur prêt');
  console.log(`  Écran (hôte) : http://localhost:${PORT}/screen?key=${HOST_KEY === 'dev' ? 'dev' : '<HOST_KEY>'}`);
  console.log(`  Manette      : ${PUBLIC_URL ? PUBLIC_URL + '/play' : ip ? `http://${ip}:${PORT}/play` : `http://localhost:${PORT}/play`}`);
  console.log('');
});

// Exported for tests
module.exports = { rebalance, reshuffleRoles, pickSaboteurs, computeRoleStats, laserRequired, players, game, ROLES };
