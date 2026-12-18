// ============================================================
// Bot simulator — fake players that press and release buttons.
//   npm run bots -- 10                 (10 bots on http://localhost:3000)
//   npm run bots -- 20 --url http://192.168.1.20:3000
//   npm run bots -- 8 --churn          (bots randomly leave and come back)
// ============================================================
'use strict';

const { io } = require('socket.io-client');

const args = process.argv.slice(2);
const count = Math.max(1, Number(args.find((a) => /^\d+$/.test(a))) || 10);
const urlIdx = args.indexOf('--url');
const FAST = process.env.FAST === '1'; // match the server's short test rounds
const URL = urlIdx >= 0 ? args[urlIdx + 1] : `http://localhost:${process.env.PORT || 3000}`;
const CHURN = args.includes('--churn');

const FIRST = ['Anas', 'Lina', 'Yanis', 'Sarah', 'Mehdi', 'Inès', 'Hugo', 'Léa', 'Adam', 'Nour',
  'Lucas', 'Emma', 'Rayan', 'Jade', 'Karim', 'Chloé', 'Sami', 'Manon', 'Ilyes', 'Zoé', 'Omar', 'Camille'];
const SUFFIX = ['', '', '', '_X', '42', 'Pro', '🚀', '07', 'Max', 'Star'];
const nick = () => FIRST[Math.floor(Math.random() * FIRST.length)] + SUFFIX[Math.floor(Math.random() * SUFFIX.length)];
const rand = (a, b) => a + Math.random() * (b - a);

const bots = [];
let laserPulse = false; // a shared "everyone fire now" moment so the laser sometimes fires

function makeBot(i) {
  const bot = { i, nickname: nick(), roles: [], token: null, socket: null, timers: [], held: new Set(), refused: false };

  function connect() {
    const socket = io(URL, { auth: { kind: 'phone', token: bot.token }, transports: ['websocket'], reconnection: false });
    bot.socket = socket;

    socket.on('need:nickname', () => {
      socket.emit('join', { nickname: bot.nickname }, (res) => {
        if (!res || !res.ok) {
          bot.refused = true;
          console.log(`  ✖ bot ${i} (${bot.nickname}) refusé : ${res && (res.error || res.message)}`);
          socket.disconnect();
          return;
        }
        bot.token = res.token;
      });
    });

    socket.on('you', (you) => {
      const before = bot.roles.join('+');
      bot.roles = you.roles;
      bot.nickname = you.nickname;
      for (const r of [...bot.held]) if (!bot.roles.includes(r)) bot.held.delete(r);
      if (before !== bot.roles.join('+')) {
        console.log(`  • ${bot.nickname.padEnd(16)} → ${bot.roles.join(' + ') || '—'}`);
      }
      if (you.saboteur && !bot.saboteur) console.log(`  🕵 ${bot.nickname} est SABOTEUR (${bot.roles.join(' + ')})`);
      bot.saboteur = !!you.saboteur;
      bot.glitchUsed = !!you.glitchUsed;
      if (you.ejected && !bot.ejected) console.log(`  🚀 ${bot.nickname} a été éjecté`);
      bot.ejected = !!you.ejected;

      // Eject vote: vote after 3–20 s (15 % skip), sometimes change our mind.
      if (you.phase === 'vote' && you.vote && you.vote.canVote && !bot.voteTimer) {
        const cands = you.vote.candidates;
        const pickOne = () => (Math.random() < 0.15 || !cands.length ? 'skip' : cands[Math.floor(Math.random() * cands.length)].id);
        const delay = 3000 + Math.random() * Math.min(17000, you.vote.leftMs - 4000);
        bot.voteTimer = setTimeout(() => {
          socket.emit('vote', { target: pickOne() });
          if (Math.random() < 0.2) setTimeout(() => socket.emit('vote', { target: pickOne() }), 2500);
        }, Math.max(500, delay));
      }
      if (you.phase !== 'vote' && bot.voteTimer) {
        clearTimeout(bot.voteTimer);
        bot.voteTimer = null;
      }
    });

    // Saboteur bots use GLITCH once, 10–40 s after take-off.
    socket.on('phase', ({ phase }) => {
      clearTimeout(bot.glitchTimer);
      if (phase !== 'playing' || !bot.saboteur || bot.glitchUsed) return;
      bot.glitchTimer = setTimeout(() => {
        socket.emit('glitch', {}, (res) => console.log(`  ⚡ ${bot.nickname} GLITCH → ${res && res.ok ? 'ok' : res && res.error}`));
      }, FAST ? 3000 + Math.random() * 8000 : 10000 + Math.random() * 30000);
    });

    socket.on('kicked', () => socket.disconnect());
  }

  function act() {
    if (!bot.socket || !bot.socket.connected) return;
    for (const role of bot.roles) {
      let wantDown;
      if (role === 'laser') wantDown = laserPulse ? Math.random() < 0.85 : Math.random() < 0.25;
      else wantDown = Math.random() < 0.55;
      if (wantDown !== bot.held.has(role)) {
        if (wantDown) bot.held.add(role);
        else bot.held.delete(role);
        bot.socket.emit('input', { role, down: wantDown });
      }
    }
  }

  bot.start = () => {
    connect();
    const loop = () => {
      act();
      bot.timers.push(setTimeout(loop, rand(300, 1600)));
    };
    bot.timers.push(setTimeout(loop, rand(500, 1500)));
  };

  bot.drop = () => {
    if (bot.socket) bot.socket.disconnect();
    bot.held.clear();
  };

  bot.reconnect = () => {
    bot.drop();
    connect();
  };

  bot.stop = () => {
    bot.timers.forEach(clearTimeout);
    if (bot.socket) bot.socket.emit('leave');
    setTimeout(() => bot.socket && bot.socket.disconnect(), 50);
  };

  return bot;
}

console.log(`\n  🤖 ${count} bots → ${URL}${CHURN ? '  (churn ON)' : ''}\n`);

for (let i = 0; i < count; i++) {
  const b = makeBot(i + 1);
  bots.push(b);
  setTimeout(b.start, i * 120);
}

// Laser pulse every ~4 s
setInterval(() => {
  laserPulse = true;
  setTimeout(() => (laserPulse = false), 1200);
}, 4000);

// Churn: a random bot drops, then reconnects with the same token 3–8 s later.
if (CHURN) {
  setInterval(() => {
    const live = bots.filter((b) => b.socket && b.socket.connected && !b.refused);
    if (!live.length) return;
    const b = live[Math.floor(Math.random() * live.length)];
    console.log(`  ↯ ${b.nickname} se déconnecte…`);
    b.drop();
    setTimeout(() => {
      console.log(`  ↺ ${b.nickname} revient`);
      b.reconnect();
    }, rand(3000, 8000));
  }, 6000);
}

process.on('SIGINT', () => {
  console.log('\n  Bots partent…');
  bots.forEach((b) => b.stop());
  setTimeout(() => process.exit(0), 400);
});
