// ============================================================
// ONE SHIP — big screen entry point
// ============================================================
import * as THREE from 'three';
import { createStage } from './stage.js';
import { createBackground } from './background.js';
import { createShip } from './ship.js';
import { createParticles, createDebris, createLaserBeam } from './fx.js';
import { createGame, RULES } from './game.js';
import { createCameraRig } from './camera.js';
import { createSound } from './sound.js';
import { createUI } from './ui.js';
import { createFlow } from './flow.js';
import { createCast } from './cast.js';
import { createDirector } from './director.js';
import { t, getLang, setLang, onLang, applyDom } from '../i18n.js';
import { damp } from './util.js';
import { ROLES, ROLE_META } from '../roles.js';

const params = new URLSearchParams(location.search);
const HOST_KEY = params.get('key') || '';
const DEV = params.has('dev');
const $ = (id) => document.getElementById(id);

// ---------- 3D ----------
const stage = createStage($('gl'));
// Phone used as the big screen: lighter 3D, fullscreen + landscape on first tap.
const IS_PHONE = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
document.body.classList.toggle('phone', IS_PHONE);
if (IS_PHONE) stage.setQuality(1);
if (matchMedia('(pointer: coarse)').matches) {
  document.addEventListener('pointerdown', () => {
    const p = document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
    Promise.resolve(p).then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  }, { once: true });
}
const background = createBackground(stage.scene);
const ship = createShip(stage.scene);
const particles = createParticles(stage.scene);
const debris = createDebris(stage.scene);
const beam = createLaserBeam(stage.scene);
const game = createGame({ scene: stage.scene, ship, particles, debris, beam });
const rig = createCameraRig(stage.camera);
const sound = createSound();
const ui = createUI({ sound });

function applyViewScale() {
  const pr = stage.renderer.getPixelRatio();
  particles.setViewScale((window.innerHeight * pr) / (2 * Math.tan(THREE.MathUtils.degToRad(stage.camera.fov) / 2)));
  background.setPixelRatio(pr);
}
window.addEventListener('resize', applyViewScale);
stage.quality.onChange = (level) => {
  particles.setScale(stage.quality.particleScale);
  background.setQuality(level);
  applyViewScale();
};
applyViewScale();

// ---------- Server ----------
const socket = io({ auth: { kind: 'screen', key: HOST_KEY } });
let isHost = false;
let helloCount = 0;
let lastTick = null;
let roster = { players: [], connected: 0 };
const server = {
  reset: () => isHost && socket.emit('host:reset'),
  startRound: (round) => isHost && socket.emit('host:startRound', { round }),
  phase: (phase) => isHost && socket.emit('host:phase', { phase }),
  voteStart: () => isHost && socket.emit('host:voteStart'),
  voteEnd: () => isHost && socket.emit('host:voteEnd'),
};
const flow = createFlow({ ui, game, rig, sound, server });
const cast = createCast({ sound });
const director = createDirector({ cast, flow, game, ui });
cast.setLayout('trio');

// ---------- Language (FR / EN) ----------
applyDom();
function langPill() {
  document.querySelectorAll('.lang-pill b').forEach((b) => b.classList.toggle('on', b.dataset.l === getLang()));
}
langPill();
onLang(() => { cast.cut(); ui.relabel(); cast.relabel(); updateDock(); langPill(); });
/** Host picks a language: apply here and tell the server (it broadcasts to every phone). */
function chooseLang(l) {
  setLang(l);
  langPill();
  if (isHost) socket.emit('host:lang', getLang());
  $('langPick').classList.remove('on');
}
document.querySelectorAll('#langPick button').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); chooseLang(b.dataset.l); }));
socket.on('lang', (l) => { if (!isHost) setLang(l); });

game.reset('showcase');
rig.setMode('orbit');
rig.snap(0, 0);
ui.setStep('lobby');

socket.on('hello', (h) => {
  isHost = h.isHost;
  if (h.fast) {
    // FAST=1 test mode (server env): short rounds for bot tests
    RULES.ROUND_TIME = 15;
    flow.setPlanningTime(10);
    cast.setSpeed(2.5);
    director.setFast();
    document.body.classList.add('fast');
  }
  document.body.classList.toggle('host', isHost);
  document.body.classList.toggle('not-host', !isHost);
  // First connection of the host screen: start from a clean lobby.
  // (A later reconnect after a network blip must NOT reset the game.)
  if (isHost) socket.emit('host:lang', getLang()); // the host screen's remembered choice wins
  if (helloCount++ === 0 && isHost) flow.toLobby();
  updateDock();
});

const target = { left: 0, right: 0, engine: 0, shield: 0, laser: 0 };
const power = { left: 0, right: 0, engine: 0, shield: 0, laser: 0 };
let glitchUntil = 0;
let simNow = 0;

socket.on('tick', (t) => {
  lastTick = t;
  for (const r of ROLES) target[r] = t.roles[r].power;
  if (t.glitch > 0) {
    if (simNow > glitchUntil) sound.play('glitch');
    glitchUntil = Math.max(glitchUntil, simNow + t.glitch);
  }
});
socket.on('laser:fire', () => game.fireLaser());
socket.on('vote:state', (v) => flow.onVoteState(v));
socket.on('vote:result', (res) => { flow.onVoteResult(res); director.onVoteResult(res); updateDock(); });
socket.on('roster', (r) => {
  roster = r;
  ui.renderRoster(r);
});
socket.on('player:joined', ({ id, nickname }) => {
  // wait for the roster that carries the new player's role
  setTimeout(() => {
    const p = roster.players.find((x) => x.id === id);
    director.onJoin(nickname, p && p.roles[0]);
    if (flow.step !== 'lobby') return;
    ui.flyIn(nickname, p && p.roles[0]);
    sound.play('star');
  }, 200);
});
socket.on('alert', (a) => {
  if (flow.step !== 'playing') return;
  ui.alert(a.type === 'interference' ? t('alert.interf', { role: ROLE_META[a.role] ? ROLE_META[a.role].label : a.role }) : a.text || '', a.kind || '');
  if (a.role) { ui.interference(a.role); director.onInterference(a.role); }
  sound.play('glitch');
});
// A saboteur used GLITCH: start the effect right away (the tick also carries it).
socket.on('glitch', ({ ms }) => {
  if (simNow > glitchUntil) sound.play('glitch');
  glitchUntil = Math.max(glitchUntil, simNow + ms);
  rig.shake(0.5);
  ui.alert(t('alert.glitch'), '');
  director.onGlitch();
});
fetch('/api/join').then((r) => r.json()).then((j) => ui.setJoin(j.url, j.qr));

// ---------- Game events → sound, popups, camera ----------
let timeScale = 1;
let slowmoUntil = 0;
let hitPulse = 0;
const proj = new THREE.Vector3();
function popupAt(x, z, text, cls) {
  proj.set(x, 1.2, z).project(stage.camera);
  if (proj.z > 1) return;
  ui.popup((proj.x * 0.5 + 0.5) * window.innerWidth, (-proj.y * 0.5 + 0.5) * window.innerHeight, text, cls);
}
const inRound = () => game.st.mode === 'round';

game.on('laser', () => { sound.play('laser'); ui.laserFiredHud(); });
game.on('end', (summary) => { if (game.st.mode === 'round') socket.emit('game:event', { type: 'end', survived: !!summary.survived }); });
game.on('destroy', (e) => {
  sound.play('explosion', 1);
  rig.shake(0.12);
  if (inRound()) { popupAt(e.x, e.z, '+5', 'laser'); ui.bumpScore(); }
});
game.on('star', (e) => { sound.play('star'); popupAt(e.x, e.z, '+10', 'plus'); ui.bumpScore(); });
game.on('hit', (e) => {
  sound.play('hit');
  sound.play('explosion', 0.7);
  rig.shake(0.65);
  hitPulse = 1;
  popupAt(e.x, e.z, '−15', 'minus');
  socket.emit('game:event', { type: 'hit' });
});
game.on('block', (e) => { sound.play('block'); rig.shake(0.25); popupAt(e.x, e.z, t('pop.blocked'), 'block'); });
game.on('crash', () => {
  sound.play('bigExplosion');
  rig.shake(1);
  hitPulse = 1.4;
  slowmoUntil = simNow + 1600;
  socket.emit('game:event', { type: 'crash' });
});

// ---------- Host controls ----------
let resetArmedUntil = 0;
function act(name) {
  sound.unlock();
  $('audioHint').classList.toggle('off', sound.unlocked);
  if (!isHost && name !== 'full' && name !== 'mute') return;
  switch (name) {
    case 'next': flow.next(); break;
    case 'lang': chooseLang(getLang() === 'fr' ? 'en' : 'fr'); break;
    case 'mute': {
      const m = sound.toggleMute();
      toast(t(m ? 'toast.soundOff' : 'toast.soundOn'));
      break;
    }
    case 'full':
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
      break;
    case 'reset':
      if (performance.now() < resetArmedUntil) {
        resetArmedUntil = 0;
        flow.toLobby();
        toast(t('toast.reset'));
      } else {
        resetArmedUntil = performance.now() + 2500;
        toast(t('toast.resetConfirm'));
      }
      break;
    case 'vote':
      if (flow.step === 'results' && flow.round === 3) flow.startVote();
      else if (flow.step === 'vote') server.voteEnd();
      else toast(t('toast.voteAfter'));
      break;
  }
  updateDock();
}

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const map = { Space: 'next', KeyM: 'mute', KeyF: 'full', KeyR: 'reset', KeyV: 'vote', KeyL: 'lang' };
  if (map[e.code]) {
    e.preventDefault();
    act(map[e.code]);
    return;
  }
  sound.unlock();
  $('audioHint').classList.toggle('off', sound.unlocked);
  if (e.code === 'KeyD') document.body.classList.toggle('show-debug');
  if (e.code === 'KeyI') rig.intro(3.4);
  if (DEV && e.code === 'KeyG') { glitchUntil = simNow + 3000; sound.play('glitch'); }
  if (DEV && e.code === 'KeyK') game.fireLaser();
  keys.add(e.code);
});
const keys = new Set();
window.addEventListener('keyup', (e) => keys.delete(e.code));
document.addEventListener('click', () => {
  sound.unlock();
  $('audioHint').classList.toggle('off', sound.unlocked);
});
document.querySelectorAll('.dock button').forEach((b) => b.addEventListener('click', (e) => {
  e.stopPropagation();
  act(b.dataset.act);
  b.blur();
}));

function updateDock() {
  $('dockNext').textContent = flow.nextLabel();
  $('dockMute').textContent = t(sound.muted ? 'dock.soundOff' : 'dock.sound');
  document.querySelector('[data-act="mute"]').classList.toggle('muted', sound.muted);
  document.querySelector('[data-act="next"]').disabled = ['countdown', 'playing', 'credits'].includes(flow.step);
  document.querySelector('[data-act="reset"]').classList.toggle('armed', performance.now() < resetArmedUntil);
}

// hide cursor + dock when the mouse is idle
let idleTimer = null;
window.addEventListener('mousemove', () => {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.add('idle'), 3000);
});

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2400);
}

function devPowers() {
  if (!DEV) return null;
  return {
    left: keys.has('ArrowRight') ? 1 : 0,
    right: keys.has('ArrowLeft') ? 1 : 0,
    engine: keys.has('ArrowUp') ? 1 : 0,
    shield: keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1 : 0,
    laser: 0,
  };
}

// ---------- Main loop ----------
const clock = new THREE.Clock();
let elapsed = 0;
let uiAcc = 0;
let lastStep = '';

function frame() {
  requestAnimationFrame(frame);
  const raw = Math.min(clock.getDelta(), 0.05);
  stage.trackPerf(raw);
  tick(raw);
}

function tick(raw, render = true) {
  simNow += raw * 1000;
  const slow = simNow < slowmoUntil;
  timeScale = damp(timeScale, slow ? 0.2 : 1, slow ? 12 : 2.5, raw);
  const dt = raw * timeScale;
  elapsed += dt;

  const dev = devPowers();
  for (const r of ROLES) power[r] = damp(power[r], dev ? Math.max(target[r], dev[r]) : target[r], 16, raw);

  const glitching = simNow < glitchUntil;
  flow.update(raw);
  cast.update(raw);
  director.update(raw, lastTick);
  game.update(dt, power, { reverse: glitching });
  rig.update(raw, game.st.ship);
  if (glitching) rig.shake(raw * 1.2);
  background.update(elapsed, rig.target);

  const L = stage.lightRig;
  L.key.position.set(rig.target.x - 30, 50, rig.target.z + 20);
  L.rimA.position.set(rig.target.x + 40, 10, rig.target.z - 50);
  L.rimB.position.set(rig.target.x - 50, 6, rig.target.z - 30);
  for (const l of [L.key, L.rimA, L.rimB]) { l.target.position.copy(rig.target); l.target.updateMatrixWorld(); }

  const fp = stage.finalPass.uniforms;
  fp.uGlitch.value = damp(fp.uGlitch.value, glitching ? 1 : 0, glitching ? 20 : 6, raw);
  hitPulse = damp(hitPulse, 0, 4, raw);
  fp.uHit.value = Math.min(1, hitPulse);

  const alive = game.st.ship.alive && game.st.mode !== 'frozen';
  sound.setEngine(alive ? power.engine : 0);

  if (render) stage.render(elapsed);

  uiAcc += raw;
  if (uiAcc > 1 / 20 || !render) {
    uiAcc = 0;
    const step = document.body.dataset.step;
    if (step === 'playing' || step === 'countdown' || step === 'banner') {
      ui.updateHud({ game, power, tick: lastTick, roundNo: flow.round, connected: roster.connected || 0 });
    }
    if (flow.step !== lastStep) { lastStep = flow.step; updateDock(); }
    if (document.body.classList.contains('show-debug')) {
      $('debug').textContent = `${stage.perf.fps.toFixed(0)} FPS · qualité ${['haute', 'moyenne', 'basse'][stage.quality.level]}\n${particles.count} particules · ${game.asteroids.length} astéroïdes\nétape ${flow.step} · manche ${flow.round}`;
    }
  }
}
requestAnimationFrame(frame);

/** Debug: advance the simulation by `sec` seconds (works even when the tab is throttled). */
function step(sec, powers) {
  if (powers) Object.assign(target, powers);
  const n = Math.round(sec * 60);
  for (let i = 0; i < n; i++) tick(1 / 60, i === n - 1);
}
window.__oneship = { game, stage, rig, step, target, flow, ui, sound, cast, director };
