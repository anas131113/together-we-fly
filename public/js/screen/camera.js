// Eased follow camera (~45° top-down), shake, cinematic fly-in.
import * as THREE from 'three';
import { damp, easeInOutCubic, lerp } from './util.js';

const OFFSET = new THREE.Vector3(0, 25, 23); // ≈ 47° looking down

export function createCameraRig(camera) {
  const target = new THREE.Vector3();
  const look = new THREE.Vector3();
  const desired = new THREE.Vector3();
  const pos = camera.position.clone();
  let trauma = 0;
  let intro = null; // { t, dur }
  let t = 0;
  let mode = 'follow'; // 'follow' | 'orbit'
  let orbitAngle = 0.6;

  return {
    target,
    setMode(m) { mode = m; },
    get mode() { return mode; },
    shake(amount) { trauma = Math.min(1, trauma + amount); },
    intro(dur = 3.4) { intro = { t: 0, dur }; },
    get introActive() { return !!intro; },
    snap(x, z) {
      target.set(x, 0, z);
      pos.copy(target).add(OFFSET);
      look.copy(target);
    },
    update(dt, s) {
      t += dt;
      // lead the camera a little in the direction of travel
      const lx = s.x + s.vx * 0.45 - Math.sin(s.heading) * 2.5;
      const lz = s.z + s.vz * 0.45 - Math.cos(s.heading) * 2.5;
      target.x = damp(target.x, lx, 3.2, dt);
      target.z = damp(target.z, lz, 3.2, dt);

      if (mode === 'orbit' && !intro) {
        // slow cinematic orbit around the ship (lobby / title cards)
        orbitAngle += dt * 0.11;
        target.set(s.x, 0, s.z);
        desired.set(s.x + Math.sin(orbitAngle) * 12.5, 5.2 + Math.sin(t * 0.21) * 1.2, s.z + Math.cos(orbitAngle) * 12.5);
        pos.x = damp(pos.x, desired.x, 1.6, dt);
        pos.y = damp(pos.y, desired.y, 1.6, dt);
        pos.z = damp(pos.z, desired.z, 1.6, dt);
        look.x = damp(look.x, s.x, 3, dt);
        look.z = damp(look.z, s.z, 3, dt);
      } else if (intro) {
        intro.t += dt;
        const u = Math.min(1, intro.t / intro.dur);
        const e = easeInOutCubic(u);
        // start low beside/in front of the ship, sweep around and rise to the top-down view
        const theta = lerp(Math.PI * 1.15, 0, e);
        const r = lerp(9, OFFSET.z, e);
        const h = lerp(2.2, OFFSET.y, Math.pow(e, 1.4));
        desired.set(s.x + Math.sin(theta) * r, h, s.z + Math.cos(theta) * r);
        pos.copy(desired);
        look.set(lerp(s.x, target.x, e), 0, lerp(s.z, target.z, e));
        if (u >= 1) intro = null;
      } else {
        desired.copy(target).add(OFFSET);
        pos.x = damp(pos.x, desired.x, 4, dt);
        pos.y = damp(pos.y, desired.y, 4, dt);
        pos.z = damp(pos.z, desired.z, 4, dt);
        look.x = damp(look.x, target.x, 6, dt);
        look.z = damp(look.z, target.z, 6, dt);
      }

      trauma = Math.max(0, trauma - dt * 1.4);
      const k = trauma * trauma;
      camera.position.set(
        pos.x + k * 1.6 * (Math.sin(t * 47.3) + Math.sin(t * 23.1) * 0.5),
        pos.y + k * 1.2 * Math.sin(t * 39.7),
        pos.z + k * 1.6 * (Math.cos(t * 41.9) + Math.sin(t * 17.3) * 0.5)
      );
      camera.lookAt(look);
      camera.rotateZ(k * 0.03 * Math.sin(t * 31.0));
    },
  };
}
