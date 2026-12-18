// Game rules + physics on a flat plane (XZ). Visuals are driven from here.
import * as THREE from 'three';
import { mulberry32, clamp, lerp, damp } from './util.js';
import { asteroidMesh, starPickupMesh } from './props.js';
import { ROLE_HEX } from './ship.js';

export const RULES = {
  ROUND_TIME: 90,
  HULL: 5,
  SEED: 20261218, // same seed every round → comparable rounds
  TURN_RATE: 2.3, // rad/s at 100 % power
  ACCEL: 24,
  DRAG: 0.55,
  MAX_SPEED: 28,
  LASER_RANGE: 70,
  SHIELD_DRAIN: 0.14, // per second while ON
  SHIELD_RECHARGE: 0.1,
  SHIELD_BLOCK_COST: 0.3,
  SHIELD_THRESHOLD: 0.5,
  SPAWN_RADIUS: 54,
  DESPAWN_RADIUS: 80,
  SCORE: { star: 10, asteroid: 5, hit: -15, survive: 50 },
};

export function createGame({ scene, ship, particles, debris, beam }) {
  const listeners = {};
  const emit = (name, data) => (listeners[name] || []).forEach((f) => f(data));

  const st = {
    mode: 'sandbox', // 'sandbox' | 'round' | 'frozen'
    time: 0,
    hull: RULES.HULL,
    stats: { stars: 0, destroyed: 0, hits: 0, blocked: 0 },
    survived: false,
    crashed: false,
    ended: false,
    invuln: 0,
    ship: { x: 0, z: 0, vx: 0, vz: 0, heading: 0, omega: 0, alive: true },
    shield: { energy: 1, on: false, depleted: false },
    respawnIn: 0,
  };
  const asteroids = [];
  const pickups = [];
  let rngA, rngS, nextA, nextS;

  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const back = new THREE.Vector3();
  const inherit = new THREE.Vector3();

  function clearWorld() {
    for (const a of asteroids) scene.remove(a.mesh);
    for (const p of pickups) scene.remove(p.mesh);
    asteroids.length = 0;
    pickups.length = 0;
    particles.clear();
    debris.clear();
  }

  function reset(mode = 'sandbox') {
    clearWorld();
    st.mode = mode;
    st.time = 0;
    st.hull = RULES.HULL;
    st.stats = { stars: 0, destroyed: 0, hits: 0, blocked: 0 };
    st.survived = false;
    st.crashed = false;
    st.ended = false;
    st.invuln = 0;
    Object.assign(st.ship, { x: 0, z: 0, vx: 0, vz: 0, heading: 0, omega: 0, alive: true });
    Object.assign(st.shield, { energy: 1, on: false, depleted: false });
    st.respawnIn = 0;
    rngA = mulberry32(RULES.SEED);
    rngS = mulberry32(RULES.SEED ^ 0x9e3779b9);
    nextA = 1.2;
    nextS = 1.5;
    ship.root.visible = true;
  }

  const difficulty = () => (st.mode === 'round' ? clamp(st.time / RULES.ROUND_TIME, 0, 1) : 0.15 + 0.35 * ((st.time / RULES.ROUND_TIME) % 1));

  function spawnAsteroid() {
    const d = difficulty();
    const s = st.ship;
    const a = rngA() * Math.PI * 2;
    const R = RULES.SPAWN_RADIUS;
    const x = s.x + Math.cos(a) * R;
    const z = s.z + Math.sin(a) * R;
    const speed = lerp(5, 12, d) * (0.75 + rngA() * 0.5);
    // aim roughly where the ship will be when the rock arrives
    const eta = R / speed;
    const tx = s.x + s.vx * eta * 0.6 + (rngA() - 0.5) * 18;
    const tz = s.z + s.vz * eta * 0.6 + (rngA() - 0.5) * 18;
    const len = Math.hypot(tx - x, tz - z) || 1;
    const r = 0.9 + rngA() * 1.5 + d * 0.3;
    const variant = Math.floor(rngA() * 10);
    const ax = new THREE.Vector3(rngA() - 0.5, rngA() - 0.5, rngA() - 0.5).normalize();
    const spin = 0.3 + rngA() * 1.2;
    const mesh = asteroidMesh(variant);
    mesh.scale.setScalar(r);
    mesh.position.set(x, 0, z);
    scene.add(mesh);
    asteroids.push({ mesh, x, z, vx: ((tx - x) / len) * speed, vz: ((tz - z) / len) * speed, r, ax, spin, born: st.time });
    return lerp(1.15, 0.32, d) * (0.6 + rngA() * 0.8);
  }

  function spawnStar() {
    const s = st.ship;
    const a = rngS() * Math.PI * 2;
    const dist = 12 + rngS() * 20;
    const next = 2.8 + rngS() * 2.2;
    if (pickups.length >= 5) return next;
    const mesh = starPickupMesh();
    const x = s.x + Math.cos(a) * dist, z = s.z + Math.sin(a) * dist;
    mesh.position.set(x, 0.4, z);
    mesh.scale.setScalar(0.01);
    scene.add(mesh);
    pickups.push({ mesh, x, z, born: st.time, life: 15, phase: rngS() * 6 });
    return next;
  }

  function explodeAsteroid(i, big = false) {
    const a = asteroids[i];
    tmp.set(a.x, 0, a.z);
    particles.burst(tmp, { count: 50 + a.r * 20, speed: 9 + a.r * 3, color: 0xff7a2a, intensity: 4, size: 0.9, life: 0.9, spreadY: 0.5 });
    particles.burst(tmp, { count: 20, speed: 4, color: 0xfff1d0, intensity: 6, size: 1.6, sizeEnd: 0.2, life: 0.35 });
    particles.burst(tmp, { count: 26, speed: 3, color: 0x7a6a80, intensity: 0.6, size: 1.8, sizeEnd: 2.6, life: 1.4, drag: 1.4 });
    debris.explode(tmp, a.r, big ? 18 : 12, 7 + a.r * 2);
    scene.remove(a.mesh);
    asteroids.splice(i, 1);
  }

  function crash() {
    st.crashed = true;
    st.ship.alive = false;
    tmp.set(st.ship.x, 0, st.ship.z);
    particles.burst(tmp, { count: 220, speed: 20, color: 0xff8a3a, intensity: 5, size: 1.1, life: 1.4, spreadY: 0.6 });
    particles.burst(tmp, { count: 80, speed: 9, color: 0x9fe8ff, intensity: 5, size: 0.8, life: 1.1 });
    particles.burst(tmp, { count: 40, speed: 5, color: 0xffffff, intensity: 8, size: 3, sizeEnd: 0.3, life: 0.5 });
    debris.explode(tmp, 2.2, 40, 16);
    ship.root.visible = false;
    emit('crash', {});
    if (st.mode === 'round') endRound();
    else st.respawnIn = 3;
  }

  function endRound() {
    if (st.ended) return;
    st.ended = true;
    st.survived = !st.crashed;
    emit('end', summary());
  }

  function score() {
    const S = RULES.SCORE;
    return st.stats.stars * S.star + st.stats.destroyed * S.asteroid + st.stats.hits * S.hit + (st.survived ? S.survive : 0);
  }

  function summary() {
    return {
      ...st.stats,
      time: Math.min(st.time, RULES.ROUND_TIME),
      survived: st.survived,
      crashed: st.crashed,
      score: score(),
    };
  }

  /** Called when the server says the laser fired. */
  function fireLaser() {
    if (!st.ship.alive || st.mode === 'frozen') return;
    const s = st.ship;
    const nose = ship.nose(tmp2);
    const dx = -Math.sin(s.heading), dz = -Math.cos(s.heading);
    let best = -1, bestT = RULES.LASER_RANGE;
    asteroids.forEach((a, i) => {
      const rx = a.x - nose.x, rz = a.z - nose.z;
      const t = rx * dx + rz * dz;
      if (t < 0 || t > bestT) return;
      const px = rx - dx * t, pz = rz - dz * t;
      if (Math.hypot(px, pz) < a.r * 0.95 + 0.35) { best = i; bestT = t; }
    });
    beam.fire(nose, s.heading, bestT);
    particles.burst(nose, { count: 18, speed: 5, color: ROLE_HEX.laser, intensity: 5, size: 0.5, life: 0.3 });
    emit('laser', { hit: best >= 0 });
    if (best >= 0) {
      tmp.set(nose.x + dx * bestT, 0, nose.z + dz * bestT);
      particles.burst(tmp, { count: 30, speed: 12, color: 0xff4060, intensity: 5, size: 0.6, life: 0.5 });
      explodeAsteroid(best, true);
      st.stats.destroyed++;
      emit('destroy', { score: score(), x: tmp.x, z: tmp.z });
    }
  }

  function update(dt, p, { reverse = false } = {}) {
    if (st.mode === 'frozen') { visuals(dt, p); return; }
    st.time += dt;
    const s = st.ship;

    // Lobby showcase: the ship stays in place, players can try their buttons.
    if (st.mode === 'showcase') {
      let left = p.left, right = p.right;
      if (reverse) [left, right] = [right, left];
      // same direction as in flight: "Gauche" turns the ship to its left
      s.omega = damp(s.omega, (left - right) * RULES.TURN_RATE * 0.7, 4, dt);
      s.heading += s.omega * dt;
      s.vx = s.vz = 0;
      const sh = st.shield;
      sh.on = p.shield >= RULES.SHIELD_THRESHOLD;
      sh.energy = 1;
      visuals(dt, p, reverse);
      return;
    }

    // ----- Ship physics
    if (s.alive) {
      let left = p.left, right = p.right;
      if (reverse) [left, right] = [right, left];
      // "Gauche" button turns the ship LEFT (heading increases), "Droite" turns it RIGHT.
      // (Glitch swaps left/right just above, so it reverses this for 3 s.)
      const target = (left - right) * RULES.TURN_RATE;
      s.omega = damp(s.omega, target, 5, dt);
      s.heading += s.omega * dt;
      const fx = -Math.sin(s.heading), fz = -Math.cos(s.heading);
      s.vx += fx * p.engine * RULES.ACCEL * dt;
      s.vz += fz * p.engine * RULES.ACCEL * dt;
      const f = Math.exp(-RULES.DRAG * dt);
      s.vx *= f; s.vz *= f;
      const sp = Math.hypot(s.vx, s.vz);
      if (sp > RULES.MAX_SPEED) { s.vx *= RULES.MAX_SPEED / sp; s.vz *= RULES.MAX_SPEED / sp; }
      s.x += s.vx * dt;
      s.z += s.vz * dt;
    } else if (st.respawnIn > 0) {
      st.respawnIn -= dt;
      if (st.respawnIn <= 0) {
        s.alive = true; st.crashed = false; st.hull = RULES.HULL; st.invuln = 2;
        s.vx = s.vz = s.omega = 0;
        ship.root.visible = true;
        emit('respawn', {});
      }
    }

    // ----- Shield energy
    const sh = st.shield;
    if (sh.depleted && sh.energy >= 0.3) sh.depleted = false;
    sh.on = s.alive && p.shield >= RULES.SHIELD_THRESHOLD && !sh.depleted && sh.energy > 0;
    if (sh.on) {
      sh.energy -= RULES.SHIELD_DRAIN * dt;
      if (sh.energy <= 0) { sh.energy = 0; sh.depleted = true; sh.on = false; }
    } else sh.energy = Math.min(1, sh.energy + RULES.SHIELD_RECHARGE * dt);
    st.invuln = Math.max(0, st.invuln - dt);

    // ----- Spawning (seeded)
    if (!st.ended) {
      nextA -= dt;
      while (nextA <= 0) nextA += spawnAsteroid();
      nextS -= dt;
      while (nextS <= 0) nextS += spawnStar();
    }

    // ----- Asteroids
    for (let i = asteroids.length - 1; i >= 0; i--) {
      const a = asteroids[i];
      a.x += a.vx * dt;
      a.z += a.vz * dt;
      const dist = Math.hypot(a.x - s.x, a.z - s.z);
      if (dist > RULES.DESPAWN_RADIUS) { scene.remove(a.mesh); asteroids.splice(i, 1); continue; }
      if (s.alive && !st.ended && dist < ship.radius + a.r * 0.82) {
        if (st.invuln > 0) { explodeAsteroid(i); continue; }
        if (sh.on) {
          sh.energy = Math.max(0, sh.energy - RULES.SHIELD_BLOCK_COST);
          st.stats.blocked++;
          ship.shieldHit();
          tmp.set((a.x + s.x) / 2, 0.3, (a.z + s.z) / 2);
          particles.burst(tmp, { count: 60, speed: 12, color: ROLE_HEX.shield, intensity: 5, size: 0.7, life: 0.6 });
          explodeAsteroid(i);
          emit('block', { x: s.x, z: s.z });
        } else {
          st.hull--;
          st.stats.hits++;
          st.invuln = 1.1;
          tmp.set(s.x, 0.3, s.z);
          particles.burst(tmp, { count: 70, speed: 14, color: 0xffb04a, intensity: 6, size: 0.5, sizeEnd: 0.02, life: 0.7, drag: 1.2 });
          // knockback
          const nx = (s.x - a.x) / (dist || 1), nz = (s.z - a.z) / (dist || 1);
          s.vx += nx * 9; s.vz += nz * 9;
          explodeAsteroid(i);
          emit('hit', { hull: st.hull, x: s.x, z: s.z });
          if (st.hull <= 0) crash();
        }
      }
    }

    // ----- Star pickups
    for (let i = pickups.length - 1; i >= 0; i--) {
      const pk = pickups[i];
      const age = st.time - pk.born;
      if (age > pk.life) { scene.remove(pk.mesh); pickups.splice(i, 1); continue; }
      if (s.alive && !st.ended && Math.hypot(pk.x - s.x, pk.z - s.z) < 2.4) {
        tmp.set(pk.x, 0.4, pk.z);
        particles.burst(tmp, { count: 70, speed: 10, color: 0xffd060, intensity: 6, size: 0.6, life: 0.7, spreadY: 0.8 });
        particles.burst(tmp, { count: 14, speed: 2, color: 0xffffff, intensity: 8, size: 2.4, sizeEnd: 0.1, life: 0.4 });
        scene.remove(pk.mesh);
        pickups.splice(i, 1);
        st.stats.stars++;
        emit('star', { score: score(), x: pk.x, z: pk.z });
      }
    }

    // ----- Round timer
    if (st.mode === 'round' && !st.ended && st.time >= RULES.ROUND_TIME) endRound();

    visuals(dt, p, reverse);
  }

  function visuals(dt, p, reverse = false) {
    const s = st.ship;
    const t = st.time;
    ship.root.position.set(s.x, 0, s.z);
    ship.root.rotation.y = s.heading;
    // blink while invulnerable
    if (s.alive) ship.body.visible = st.invuln <= 0 || Math.floor(st.invuln * 12) % 2 === 0;
    let left = p.left, right = p.right;
    if (reverse) [left, right] = [right, left];
    const alive = s.alive ? 1 : 0;
    // Realistic flames: to turn LEFT, the thruster on the RIGHT side fires (and vice versa).
    ship.update(dt, t, {
      engine: p.engine * alive,
      left: right * alive,
      right: left * alive,
      shieldOn: st.shield.on,
      shieldLow: st.shield.energy < 0.25,
      omega: s.omega,
    });
    ship.root.updateMatrixWorld(true);

    // engine trail + thruster particles
    if (s.alive) {
      const fx = -Math.sin(s.heading), fz = -Math.cos(s.heading);
      back.set(-fx, 0, -fz);
      inherit.set(s.vx * 0.6, 0, s.vz * 0.6);
      if (p.engine > 0.02) {
        for (let i = 0; i < 2; i++) {
          particles.stream('eng' + i, ship.nozzleWorld(i, tmp), back, inherit, {
            dt, rate: 40 + 160 * p.engine, speed: 4 + 10 * p.engine, spread: 0.18,
            color: ROLE_HEX.engine, intensity: 2.5 + 3 * p.engine, size: 0.55, sizeEnd: 0.05, life: 0.55 + 0.4 * p.engine, drag: 1.4,
          });
        }
      }
      // [nozzle side, power, colour of the group pressing]: the opposite nozzle fires
      for (const [side, pw, role] of [['right', left, 'left'], ['left', right, 'right']]) {
        if (pw > 0.02) {
          particles.stream('side' + side, ship.sideWorld(side, tmp), back, inherit, {
            dt, rate: 30 + 90 * pw, speed: 3 + 7 * pw, spread: 0.4,
            color: ROLE_HEX[role], intensity: 3, size: 0.35, sizeEnd: 0.02, life: 0.35, drag: 2,
          });
        }
      }
    }

    for (const a of asteroids) {
      a.mesh.position.set(a.x, 0, a.z);
      a.mesh.rotateOnAxis(a.ax, a.spin * dt);
      const age = t - a.born;
      a.mesh.scale.setScalar(a.r * Math.min(1, age * 2));
    }
    for (const pk of pickups) {
      const age = t - pk.born;
      const life = pk.life;
      const k = Math.min(1, age * 2.5) * Math.min(1, (life - age) * 1.2);
      const u = pk.mesh.userData;
      pk.mesh.scale.setScalar(Math.max(0.01, k));
      pk.mesh.position.y = 0.6 + Math.sin(t * 2 + pk.phase) * 0.25;
      u.spin.rotation.y = t * 1.8 + pk.phase;
      u.ring.rotation.z = t * 0.9;
      u.ring2.rotation.z = -t * 0.6;
      u.halo.material.opacity = 0.75 + 0.25 * Math.sin(t * 5 + pk.phase);
      // blink in the last 3 seconds
      pk.mesh.visible = life - age > 3 || Math.floor(age * 8) % 2 === 0;
    }

    particles.update(dt);
    debris.update(dt);
    beam.update(dt);
  }

  return {
    st,
    reset,
    update,
    fireLaser,
    summary,
    score,
    freeze() { st.mode = 'frozen'; },
    start() { st.mode = 'round'; },
    on(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
    get asteroids() { return asteroids; },
  };
}
