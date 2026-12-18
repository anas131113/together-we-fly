// ============================================================
// ONE SHIP — phone controller
// ============================================================
import { ROLES, ROLE_META, ROLE_ICONS } from './roles.js';
import { t, getLang, setLang, onLang, applyDom } from './i18n.js';

applyDom();

const TOKEN_KEY = 'oneship_token';
const NICK_KEY = 'oneship_nick';


const $ = (id) => document.getElementById(id);
const els = {
  join: $('v-join'), full: $('v-full'), kicked: $('v-kicked'), game: $('v-game'), ejected: $('v-ejected'), vote: $('v-vote'),
  form: $('joinForm'), nick: $('nick'), nickCount: $('nickCount'), joinErr: $('joinErr'), joinBtn: $('joinBtn'),
  hudNick: $('hudNick'), hudPhase: $('hudPhase'), buttons: $('buttons'), foot: $('foot'),
  overlay: $('overlay'), hitflash: $('hitflash'), netbar: $('netbar'),
};

const state = {
  you: null,
  laser: null,
  laserCoolEnd: 0,
  view: null,
  hasJoined: false,
  kicked: false,
};

// ---------- Views ----------
function show(view) {
  if (state.view === view) return;
  state.view = view;
  for (const v of ['join', 'full', 'kicked', 'game', 'ejected', 'vote']) els[v].classList.toggle('on', v === view);
  if (view !== 'game') releaseAll();
}

// ---------- Socket ----------
const socket = io({
  auth: { kind: 'phone', token: localStorage.getItem(TOKEN_KEY) || null },
  transports: ['websocket', 'polling'],
  reconnectionDelay: 500,
  reconnectionDelayMax: 3000,
});

let netTimer = null;
socket.on('connect', () => {
  clearTimeout(netTimer);
  els.netbar.classList.remove('on');
  document.body.classList.remove('offline');
});
socket.on('disconnect', () => {
  releaseAll(false);
  document.body.classList.add('offline');
  // Only show the bar if the drop lasts (avoid flicker).
  netTimer = setTimeout(() => !state.kicked && els.netbar.classList.add('on'), 700);
});

socket.on('need:nickname', () => {
  // Token unknown (new phone or removed after 60 s) → ask for a nickname.
  localStorage.removeItem(TOKEN_KEY);
  socket.auth.token = null;
  state.you = null;
  els.nick.value = els.nick.value || localStorage.getItem(NICK_KEY) || '';
  updateCount();
  show('join');
});

socket.on('joined', () => { state.hasJoined = true; });

socket.on('kicked', () => {
  state.kicked = true;
  socket.io.opts.reconnection = false;
  show('kicked');
});

socket.on('you', (you) => {
  const prev = state.you;
  state.you = you;
  state.hasJoined = true;
  if (you.ejected) {
    $('ejectedLine').textContent = phoneLine('ejected', { nickname: you.nickname });
    show('ejected');
    return;
  }
  const rolesChanged = !prev || prev.roles.join() !== you.roles.join();
  if (!prev && !you.ejected && you.phase === 'lobby') {
    setTimeout(() => anasSays('welcome', { nickname: you.nickname, role: you.roles.map((r) => ROLE_META[r].label).join(' + ') }), 2400);
  }
  els.hudNick.textContent = you.nickname;
  renderPost();
  setPhase(you.phase);
  if (secretOpen) renderSecret();
  if (rolesChanged) {
    renderButtons();
    if (you.roles.length && !['vote', 'voteResult', 'final'].includes(you.phase)) revealRoles(you.roles, t(!prev ? 'ph.post.yours' : 'ph.post.new'));
  }
  if (you.phase === 'vote' && you.vote) {
    renderVote(you.vote);
    show('vote');
  } else if (you.phase === 'voteResult') {
    voteClosed();
    show('vote');
  } else {
    show('game');
  }
});

socket.on('phase', ({ phase, round }) => {
  if (!state.you) return;
  const prev = state.you.phase;
  state.you.phase = phase;
  state.you.round = round;
  setPhase(phase);
  renderPost();
  if (secretOpen) renderSecret();
  if (phase === 'lobby') closeSecret();
  if (phase === 'vote' || phase === 'voteResult') closeSecret();
  if (phase !== 'vote' && phase !== 'voteResult' && state.view === 'vote') show('game');
  if (phase === 'playing' && prev !== 'playing') showGo();
  if (phase === 'countdown' && prev !== 'countdown') showBanner(t('ph.banner.ready'), round ? t('ph.banner.round', { r: round }) : '');
  if (phase === 'planning' && prev !== 'planning') showBanner(t('ph.banner.plan'), t('ph.banner.talk'));
});

socket.on('vibrate', ({ pattern, reason }) => {
  buzz(pattern);
  if (reason === 'hit' || reason === 'crash') hitFlash();
  if (reason === 'laser') laserFired();
  if (reason === 'glitch') glitchFx();
});

socket.on('anas', ({ kind }) => anasSays(kind, { nickname: state.you ? state.you.nickname : '' }));

socket.on('laser', (L) => {
  state.laser = L;
  state.laserCoolEnd = performance.now() + (L.cooldownLeft || 0);
  renderLaser();
});

// ---------- Join form ----------
function updateCount() {
  els.nickCount.textContent = `${Array.from(els.nick.value).length}/16`;
}
els.nick.addEventListener('input', () => {
  // Hard limit 16 characters (emoji-safe)
  const chars = Array.from(els.nick.value);
  if (chars.length > 16) els.nick.value = chars.slice(0, 16).join('');
  els.joinErr.textContent = '';
  updateCount();
});

els.form.addEventListener('submit', (e) => {
  e.preventDefault();
  const nickname = els.nick.value.trim();
  if (!nickname) return joinError(t('ph.err.nick'));
  els.joinBtn.disabled = true;
  const timeout = setTimeout(() => {
    els.joinBtn.disabled = false;
    joinError(t('ph.err.noReply'));
  }, 6000);
  socket.emit('join', { nickname }, (res) => {
    clearTimeout(timeout);
    els.joinBtn.disabled = false;
    if (!res || !res.ok) {
      if (res && res.error === 'full') return show('full');
      return joinError(t(res && res.error === 'empty' ? 'ph.err.nick' : 'ph.err.generic'));
    }
    localStorage.setItem(TOKEN_KEY, res.token);
    localStorage.setItem(NICK_KEY, nickname);
    socket.auth.token = res.token;
    els.nick.blur();
    requestWakeLock();
  });
});

function joinError(msg) {
  els.joinErr.textContent = msg;
  els.joinErr.classList.remove('shake');
  void els.joinErr.offsetWidth;
  els.joinErr.classList.add('shake');
}

$('retryBtn').addEventListener('click', () => show('join'));
$('reclaimBtn').addEventListener('click', () => location.reload());

// ---------- Phase ----------
function setPhase(phase) {
  els.hudPhase.dataset.phase = phase;
  els.hudPhase.querySelector('span').textContent = t((window.innerWidth < 380 ? 'ph.short.' : 'ph.phase.') + phase);
  const r = state.you && state.you.round;
  const foot = {
    lobby: t('ph.foot.lobby'),
    title: r === 3 ? t('ph.foot.secret') : r ? t('ph.foot.watchRound', { r }) : t('ph.foot.watch'),
    planning: t('ph.foot.planning'),
    countdown: r === 3 ? t('ph.foot.secret') : t('ph.foot.ready'),
    playing: r === 3 ? t('ph.foot.secretPlay') : r ? t('ph.foot.holdRound', { r }) : t('ph.foot.hold'),
    roundEnd: t('ph.foot.debrief'),
    vote: t('ph.foot.vote'),
    voteResult: t('ph.foot.watch'),
    final: t('ph.foot.final'),
  }[phase];
  els.foot.textContent = foot || '';
}

// ---------- Buttons ----------
const pressed = new Map(); // role -> pointerId

function renderButtons() {
  releaseAll();
  const roles = state.you.roles;
  els.buttons.innerHTML = '';
  els.buttons.className = 'buttons ' + (roles.length === 1 ? 'n1' : roles.length === 2 ? 'n2' : 'many');
  for (const role of roles) els.buttons.appendChild(makeButton(role));
  renderLaser();
}

function makeButton(role) {
  const m = ROLE_META[role];
  const b = document.createElement('div');
  b.className = 'ctl';
  b.dataset.role = role;
  b.setAttribute('role', 'button');
  b.setAttribute('aria-label', m.label);
  b.style.setProperty('--c', m.color);
  b.style.setProperty('--rgb', m.rgb);
  b.innerHTML = `
    <span class="ctl-grid"></span>
    <span class="ctl-core"></span>
    <span class="ctl-pilot">${t('ph.pilot', { name: escapeHtml(state.you.nickname) })}</span>
    <span class="ctl-body">
      <span class="ctl-icon">${ROLE_ICONS[role]}</span>
      <span class="ctl-name">${m.label}</span>
      <span class="ctl-hint">${m.hint}</span>
      ${role === 'laser' ? '<span class="laser-panel"><span class="pips"></span><span class="laser-txt">–</span></span>' : ''}
      <span class="ctl-state">${t('ph.hold')}</span>
    </span>
    ${role === 'laser' ? `<span class="cool"><svg class="cool-ring" viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="42"/><circle class="prog" cx="50" cy="50" r="42"/></svg><span class="cool-txt">2.5</span><span class="cool-lbl">${t('hud.cool')}</span></span>` : ''}
  `;

  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (pressed.has(role)) return;
    try { b.setPointerCapture(e.pointerId); } catch {}
    pressed.set(role, e.pointerId);
    const r = b.getBoundingClientRect();
    ripple(b, e.clientX - r.left, e.clientY - r.top);
    setDown(b, role, true);
    buzz(12);
    requestWakeLock();
  });
  const up = (e) => {
    if (pressed.get(role) !== e.pointerId) return;
    pressed.delete(role);
    setDown(b, role, false);
  };
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('lostpointercapture', up);
  return b;
}

function setDown(b, role, down) {
  b.classList.toggle('down', down);
  const st = b.querySelector('.ctl-state');
  if (st) st.textContent = t(down ? 'ph.active' : 'ph.hold');
  socket.emit('input', { role, down });
}

function releaseAll(emit = true) {
  for (const role of pressed.keys()) {
    const b = els.buttons.querySelector(`.ctl[data-role="${role}"]`);
    if (b) {
      b.classList.remove('down');
      const st = b.querySelector('.ctl-state');
      if (st) st.textContent = t('ph.hold');
    }
    if (emit && socket.connected) socket.emit('input', { role, down: false });
  }
  pressed.clear();
}

function ripple(b, x, y) {
  const r = document.createElement('span');
  r.className = 'ripple';
  r.style.setProperty('--x', x + 'px');
  r.style.setProperty('--y', y + 'px');
  b.appendChild(r);
  setTimeout(() => r.remove(), 850);
}

// ---------- Laser ----------
function renderLaser() {
  const b = els.buttons.querySelector('.ctl[data-role="laser"]');
  if (!b || !state.laser) return;
  const L = state.laser;
  const pips = b.querySelector('.pips');
  const size = Math.max(L.size, 1);
  pips.style.display = L.size >= 2 ? '' : 'none';
  if (pips.childElementCount !== size) {
    pips.innerHTML = '';
    for (let i = 0; i < size; i++) pips.appendChild(document.createElement('i')).className = 'pip';
  }
  [...pips.children].forEach((p, i) => {
    p.classList.toggle('on', i < L.ready);
    p.classList.toggle('need', i === L.required - 1 && L.required < size);
  });
  b.querySelector('.laser-txt').innerHTML = t('ph.laser', { a: L.ready, b: L.size, c: L.required });
  b.querySelector('.laser-panel').classList.toggle('armed', L.ready >= L.required && L.required > 0);
  if (L.cooldownLeft > 0) startCooldownLoop();
}

let coolRaf = 0;
function startCooldownLoop() {
  if (coolRaf) return;
  const tick = () => {
    const b = els.buttons.querySelector('.ctl[data-role="laser"]');
    const left = state.laserCoolEnd - performance.now();
    if (!b) { coolRaf = 0; return; }
    if (left <= 0) {
      b.classList.remove('cooling');
      coolRaf = 0;
      return;
    }
    const total = (state.laser && state.laser.cooldownMs) || 2500;
    b.classList.add('cooling');
    b.querySelector('.cool-txt').textContent = (left / 1000).toFixed(1);
    b.querySelector('.cool-ring .prog').style.strokeDashoffset = String(264 * (left / total));
    coolRaf = requestAnimationFrame(tick);
  };
  coolRaf = requestAnimationFrame(tick);
}

function laserFired() {
  const b = els.buttons.querySelector('.ctl[data-role="laser"]');
  if (!b) return;
  b.classList.remove('fired');
  void b.offsetWidth;
  b.classList.add('fired');
  state.laserCoolEnd = performance.now() + ((state.laser && state.laser.cooldownMs) || 2500);
  startCooldownLoop();
}

// ---------- Overlays ----------
function overlay(html, cls, ms) {
  const d = document.createElement('div');
  d.className = 'ov ' + cls;
  d.innerHTML = html;
  els.overlay.appendChild(d);
  setTimeout(() => d.remove(), ms);
  return d;
}

function showGo() {
  overlay('', 'ov-flash', 1000);
  overlay(t('cd.go'), 'ov-go', 1000);
}

function showBanner(big, small) {
  els.overlay.querySelectorAll('.ov-banner').forEach((n) => n.remove());
  overlay(`<div class="big">${big}</div>${small ? `<div class="small">${small}</div>` : ''}`, 'ov-banner', 3600);
}

function revealRoles(roles, kicker) {
  els.overlay.querySelectorAll('.ov-reveal').forEach((n) => n.remove());
  const icons = roles.slice(0, 2).map((r) => `<div style="color:${ROLE_META[r].color}">${ROLE_ICONS[r]}</div>`).join('');
  const names = roles.map((r) => `<span style="color:${ROLE_META[r].color}">${ROLE_META[r].label}</span>`).join('');
  overlay(`<div class="kicker">${kicker}</div><div class="icons">${icons}</div><div class="names">${names}</div>`, 'ov-reveal', 2200);
}

function hitFlash() {
  els.hitflash.classList.remove('on');
  void els.hitflash.offsetWidth;
  els.hitflash.classList.add('on');
  document.body.classList.remove('shake');
  void document.body.offsetWidth;
  document.body.classList.add('shake');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buzz(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch {}
}




// ---------- Team avatar (Anas) ----------
let avatarCfg = null;
fetch('/avatars/avatars.json', { cache: 'no-cache' }).then((r) => r.json()).then((j) => {
  avatarCfg = j;
  new Image().src = anasBust();
}).catch(() => {});
const lastPhoneLine = {};
function anasBust() {
  return (avatarCfg && avatarCfg.characters && avatarCfg.characters.anas && avatarCfg.characters.anas.bust) || '/avatars/anas/bust.png';
}
function phoneLine(kind, vars = {}) {
  let list = avatarCfg && avatarCfg.phone && avatarCfg.phone[kind];
  let text;
  if (list && list.length) {
    let idx = Math.floor(Math.random() * list.length);
    if (list.length > 1 && idx === lastPhoneLine[kind]) idx = (idx + 1) % list.length;
    lastPhoneLine[kind] = idx;
    text = (getLang() === 'en' && list[idx].en) || list[idx].text;
  } else text = t('ph.fb.' + kind);
  return text.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''));
}
let anasTimer = null;
function anasSays(kind, vars, ms = 4800) {
  if (state.view !== 'game') return;
  const box = $('anasMsg');
  const img = box.querySelector('img');
  if (!img.getAttribute('src')) img.src = anasBust();
  box.querySelector('span').textContent = phoneLine(kind, vars);
  box.classList.remove('on');
  void box.offsetWidth;
  box.classList.add('on');
  clearTimeout(anasTimer);
  anasTimer = setTimeout(() => box.classList.remove('on'), ms);
}

// ---------- Eject vote ----------
let voteEnd = 0;
let voteDur = 30000;
let voteRaf = 0;
let myVote = null;

function renderVote(v) {
  myVote = v.myVote;
  voteEnd = performance.now() + v.leftMs;
  voteDur = v.durationMs;
  els.vote.classList.remove('closed');
  $('voteTitle').textContent = t('ph.vote.q');
  const list = $('voteList');
  if (!v.canVote) {
    list.innerHTML = `<div class="vote-empty">${t('ph.vote.none')}</div>`;
    $('voteSkip').hidden = true;
    $('voteSub').textContent = '';
  } else {
    $('voteSkip').hidden = false;
    $('voteSkip').disabled = false;
    list.innerHTML = v.candidates.map((c) => `<button type="button" class="vote-opt" data-id="${c.id}"><span class="vo-dot"></span><span class="vo-name">${escapeHtml(c.nickname)}</span></button>`).join('');
    list.className = 'vote-list' + (v.candidates.length > 8 ? ' dense' : '');
    list.querySelectorAll('.vote-opt').forEach((b) => b.addEventListener('click', () => castVote(b.dataset.id)));
  }
  markVote();
  cancelAnimationFrame(voteRaf);
  const loop = () => {
    const left = Math.max(0, voteEnd - performance.now());
    $('voteBar').style.transform = `scaleX(${left / voteDur})`;
    els.vote.classList.toggle('low', left < 8000);
    if (v.canVote) $('voteSub').textContent = t(myVote ? 'ph.vote.saved' : 'ph.vote.tap', { s: Math.ceil(left / 1000) });
    if (left > 0 && state.view === 'vote') voteRaf = requestAnimationFrame(loop);
  };
  voteRaf = requestAnimationFrame(loop);
}

function markVote() {
  $('voteList').querySelectorAll('.vote-opt').forEach((b) => b.classList.toggle('sel', b.dataset.id === myVote));
  $('voteSkip').classList.toggle('sel', myVote === 'skip');
}

function castVote(target) {
  const prev = myVote;
  myVote = target;
  markVote();
  buzz(20);
  socket.emit('vote', { target }, (res) => {
    if (!res || !res.ok) {
      myVote = prev;
      markVote();
    }
  });
}
$('voteSkip').addEventListener('click', () => castVote('skip'));

function voteClosed() {
  cancelAnimationFrame(voteRaf);
  els.vote.classList.add('closed');
  $('voteTitle').textContent = t('ph.vote.closed');
  $('voteSub').textContent = t('ph.vote.watch');
  $('voteBar').style.transform = 'scaleX(0)';
  $('voteList').querySelectorAll('button').forEach((b) => (b.disabled = true));
  $('voteSkip').disabled = true;
}

// ---------- Secret role (round 3) ----------
// Every player can open it (holding the role name 2 s), so doing it never gives anyone away.
const HOLD_MS = 2000;
const secretEl = $('secret');
const pilotEl = $('pilot');
let holdTimer = null;
let secretOpen = false;
let secretAutoClose = null;

const secretAvailable = () => !!state.you && state.you.round === 3 && !state.you.ejected && state.you.phase !== 'lobby';

function renderPost() {
  if (!state.you) return;
  const roles = state.you.roles;
  $('hudPostTxt').textContent = roles.length === 1 ? ROLE_META[roles[0]].label : roles.length ? roles.map((r) => ROLE_META[r].short).join(' · ') : '—';
  pilotEl.classList.toggle('secret-ready', secretAvailable());
}

function cancelHold() {
  clearTimeout(holdTimer);
  holdTimer = null;
  pilotEl.classList.remove('holding');
}

pilotEl.addEventListener('pointerdown', (e) => {
  if (!secretAvailable() || secretOpen) return;
  e.preventDefault();
  try { pilotEl.setPointerCapture(e.pointerId); } catch {}
  pilotEl.classList.add('holding');
  holdTimer = setTimeout(() => {
    cancelHold();
    openSecret();
  }, HOLD_MS);
});
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) pilotEl.addEventListener(ev, cancelHold);

function openSecret() {
  releaseAll();
  secretOpen = true;
  buzz([30, 40, 30]);
  renderSecret();
  secretEl.classList.add('on');
  clearTimeout(secretAutoClose);
  secretAutoClose = setTimeout(closeSecret, 9000); // hide again quickly (neighbours!)
}

function closeSecret() {
  secretOpen = false;
  clearTimeout(secretAutoClose);
  secretEl.classList.remove('on');
}

function renderSecret() {
  const y = state.you;
  if (!y) return;
  if (!secretAvailable()) return closeSecret();
  const sab = !!y.saboteur;
  const playing = y.phase === 'playing';
  let gl = '';
  if (sab) {
    const label = t(y.glitchUsed ? 'ph.glitch.used' : playing ? 'ph.glitch.go' : 'ph.glitch.later');
    gl = `<button class="glitch-btn" id="glitchBtn" type="button" ${y.glitchUsed || !playing ? 'disabled' : ''}>
        <span class="g-main">${label}</span><span class="g-sub">${t('ph.glitch.sub')}</span></button>`;
  }
  secretEl.className = 'secret on ' + (sab ? 'sab' : 'loyal');
  secretEl.innerHTML = `
    <div class="secret-card">
      <div class="secret-anas ${sab ? 'villain' : ''}"><img src="${anasBust()}" alt="" draggable="false"><div class="am-bubble"><b>${t(sab ? 'ph.anasVillain' : 'ph.anas')}</b><span>${escapeHtml(phoneLine(sab ? 'saboteur' : 'loyal', { nickname: y.nickname }))}</span></div></div>
      <div class="secret-kicker">${t('ph.secret.kicker')}</div>
      <div class="secret-title" data-t="${t(sab ? 'ph.secret.sab' : 'ph.secret.loyal')}">${t(sab ? 'ph.secret.sab' : 'ph.secret.loyal')}</div>
      <p class="secret-text">${t(sab ? 'ph.secret.sabText' : 'ph.secret.loyalText')}</p>
      <ul class="secret-tips">${t(sab ? 'ph.secret.sabTips' : 'ph.secret.loyalTips')}</ul>
      ${gl}
      <button class="secret-close" id="secretClose" type="button">${t('ph.secret.hide')}</button>
    </div>`;
  $('secretClose').addEventListener('click', closeSecret);
  const gb = $('glitchBtn');
  if (gb) gb.addEventListener('click', () => {
    gb.disabled = true;
    socket.emit('glitch', {}, (res) => {
      if (res && res.ok) {
        closeSecret();
      } else {
        gb.disabled = false;
        if (res && res.error === 'used') gb.querySelector('.g-main').textContent = t('ph.glitch.used');
      }
    });
  });
}

function glitchFx() {
  const g = $('glitchfx');
  g.classList.remove('on');
  void g.offsetWidth;
  g.classList.add('on');
  document.body.classList.remove('glitching');
  void document.body.offsetWidth;
  document.body.classList.add('glitching');
  setTimeout(() => document.body.classList.remove('glitching'), 900);
}

// ---------- Wake lock ----------
let wakeLock = null;
async function requestWakeLock() {
  if (!('wakeLock' in navigator) || wakeLock || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => (wakeLock = null));
  } catch {
    wakeLock = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    requestWakeLock();
    if (!socket.connected && !state.kicked) socket.connect();
  } else {
    releaseAll();
  }
});
window.addEventListener('blur', () => releaseAll());
window.addEventListener('pagehide', () => releaseAll());

// ---------- Block zoom / scroll / long-press ----------
const block = (e) => e.preventDefault();
document.addEventListener('contextmenu', block);
document.addEventListener('gesturestart', block);
document.addEventListener('gesturechange', block);
document.addEventListener('dblclick', block);
document.addEventListener('selectstart', (e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || (e.target.tagName !== 'INPUT' && !e.target.closest('.vote-list'))) e.preventDefault(); }, { passive: false });
let lastTouch = 0;
document.addEventListener('touchend', (e) => {
  const now = Date.now();
  if (now - lastTouch < 300 && e.target.tagName !== 'INPUT' && !e.target.closest('button')) e.preventDefault();
  lastTouch = now;
}, { passive: false });
window.addEventListener('resize', () => state.you && setPhase(state.you.phase));

// First screen: if we have no token, show join right away (server will confirm).
if (!localStorage.getItem(TOKEN_KEY)) {
  els.nick.value = localStorage.getItem(NICK_KEY) || '';
  updateCount();
  show('join');
}

// ---------- Language: follows the big screen (server broadcasts it) ----------
socket.on('lang', (l) => setLang(l));
onLang(() => {
  const y = state.you;
  if (!y) return;
  setPhase(y.phase);
  renderPost();
  if (y.roles && y.roles.length && $('buttons').children.length) renderButtons();
  if (secretOpen) renderSecret();
  if (state.view === 'vote' && y.phase === 'vote' && y.vote) renderVote(y.vote);
  if (y.ejected) $('ejectedLine').textContent = phoneLine('ejected', { nickname: y.nickname });
});
