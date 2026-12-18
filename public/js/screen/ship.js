// The neon fighter, built from geometry. Faces −Z. Includes flames, shield and lights.
import * as THREE from 'three';
import { damp } from './util.js';

export const ROLE_HEX = { left: 0x2ef2ff, right: 0xff4fd8, engine: 0xffab2e, shield: 0x6f86ff, laser: 0xff3b4e };

const neon = (hex, k = 4) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k) });

function shapeFrom(points) {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
}
/** Extrude a top-view outline (x = right, y = forward) into a flat part lying in XZ, facing −Z. */
function plate(points, depth, bevel = 0.1, segs = 3) {
  const g = new THREE.ExtrudeGeometry(shapeFrom(points), {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.85, bevelSegments: segs, curveSegments: 16,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, -depth / 2, 0);
  g.computeVertexNormals();
  return g;
}
const mirror = (pts) => pts.map(([x, y]) => [-x, y]).reverse();

function strip(a, b, thick, mat) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const len = Math.hypot(dx, dz);
  const m = new THREE.Mesh(new THREE.BoxGeometry(len, thick, thick), mat);
  m.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  m.rotation.y = Math.atan2(-dz, dx);
  return m;
}

const FLAME_VS = /* glsl */ `
  varying float vT;
  varying vec3 vN;
  varying vec3 vView;
  void main(){
    vT = position.z;
    vN = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const FLAME_FS = /* glsl */ `
  uniform vec3 uColor;
  uniform float uPower, uTime, uSeed;
  varying float vT;
  varying vec3 vN;
  varying vec3 vView;
  void main(){
    float flick = 0.82 + 0.18 * sin(uTime * 55.0 + uSeed * 10.0 + vT * 18.0);
    float body = pow(1.0 - vT, 1.6);
    float edge = 0.35 + 0.65 * pow(abs(dot(normalize(vN), vView)), 0.6);
    vec3 hot = mix(vec3(1.0), uColor, smoothstep(0.0, 0.45, vT));
    float a = body * edge * flick * uPower;
    gl_FragColor = vec4(hot * 2.3, a);
  }
`;

function flame(color, radius, seed) {
  const g = new THREE.ConeGeometry(radius, 1, 24, 1, true);
  g.translate(0, 0.5, 0); // base at y=0, tip at y=1
  g.rotateX(Math.PI / 2); // → base at z=0 (nozzle), tip toward +z (behind the ship)
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uPower: { value: 0 }, uTime: { value: 0 }, uSeed: { value: seed } },
    vertexShader: FLAME_VS,
    fragmentShader: FLAME_FS,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  return m;
}

const SHIELD_VS = /* glsl */ `
  varying vec3 vN;
  varying vec3 vView;
  varying vec3 vPos;
  void main(){
    vPos = position;
    vN = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const SHIELD_FS = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOn, uHit, uTime, uLow;
  varying vec3 vN;
  varying vec3 vView;
  varying vec3 vPos;
  float hexDist(vec2 p){
    p = abs(p);
    return max(dot(p, normalize(vec2(1.0, 1.7320508))), p.x);
  }
  float hexGrid(vec2 uv){
    vec2 r = vec2(1.0, 1.7320508);
    vec2 h = r * 0.5;
    vec2 a = mod(uv, r) - h;
    vec2 b = mod(uv - h, r) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    return smoothstep(0.42, 0.5, hexDist(gv));
  }
  void main(){
    vec3 n = normalize(vN);
    float fres = pow(1.0 - abs(dot(n, vView)), 2.2);
    vec3 d = normalize(vPos);
    vec2 uv = vec2(atan(d.z, d.x) * 3.0, d.y * 6.0);
    float grid = hexGrid(uv * 2.2);
    float scan = smoothstep(0.08, 0.0, abs(fract(d.y * 0.5 + 0.5 - uTime * 0.35) - 0.5) - 0.42);
    float flicker = uLow > 0.0 ? (0.6 + 0.4 * step(0.5, fract(uTime * 9.0))) : 1.0;
    float a = (fres * 1.1 + grid * 0.22 * (0.4 + fres) + scan * 0.15) * uOn * flicker;
    a += uHit * (0.6 * fres + 0.5 * grid + 0.25);
    vec3 col = mix(uColor, vec3(1.0), uHit * 0.6 + fres * 0.25);
    gl_FragColor = vec4(col * 2.2, clamp(a, 0.0, 1.0));
  }
`;

export function createShip(scene) {
  const root = new THREE.Group(); // position + heading
  const body = new THREE.Group(); // banking / pitch
  root.add(body);
  scene.add(root);

  const hullMat = new THREE.MeshPhysicalMaterial({ color: 0x2a3550, metalness: 0.75, roughness: 0.38, clearcoat: 0.8, clearcoatRoughness: 0.2 });
  const wingMat = new THREE.MeshPhysicalMaterial({ color: 0x151b2c, metalness: 0.7, roughness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.35 });
  const paintMat = new THREE.MeshPhysicalMaterial({ color: 0xd8deec, metalness: 0.4, roughness: 0.35, clearcoat: 1 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x07090f, metalness: 0.7, roughness: 0.5 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x061826, metalness: 0.1, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02,
    emissive: 0x0b5c8a, emissiveIntensity: 0.55, iridescence: 0.7, iridescenceIOR: 1.6,
  });

  // --- Hull
  const hullPts = [[0, 2.5], [0.2, 2.05], [0.44, 1.05], [0.64, -0.15], [0.72, -1.3], [0.56, -1.95]];
  const hull = new THREE.Mesh(plate([...hullPts, ...mirror(hullPts)], 0.36, 0.17, 4), hullMat);
  body.add(hull);

  // dorsal spine
  const spinePts = [[0, 1.1], [0.24, 0.1], [0.32, -1.6]];
  const spine = new THREE.Mesh(plate([...spinePts, ...mirror(spinePts)], 0.26, 0.1, 3), hullMat);
  spine.position.y = 0.32;
  body.add(spine);

  // white racing stripes
  const stripeL = strip(new THREE.Vector3(-0.2, 0.36, -1.9), new THREE.Vector3(-0.42, 0.33, 0.6), 0.06, paintMat);
  const stripeR = strip(new THREE.Vector3(0.2, 0.36, -1.9), new THREE.Vector3(0.42, 0.33, 0.6), 0.06, paintMat);
  stripeL.scale.z = 2.2; stripeR.scale.z = 2.2;
  body.add(stripeL, stripeR);

  // cockpit
  const cockpit = new THREE.Mesh(new THREE.SphereGeometry(0.4, 32, 20), glassMat);
  cockpit.scale.set(0.95, 0.62, 2.2);
  cockpit.position.set(0, 0.4, -0.55);
  body.add(cockpit);
  const frame = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.035, 8, 40, Math.PI), paintMat);
  frame.rotation.set(0, Math.PI / 2, 0);
  frame.scale.set(2.2, 0.62, 0.95);
  frame.position.set(0, 0.4, -0.55);
  body.add(frame);

  // --- Wings
  const wingPts = [[0.5, 0.5], [1.4, -0.4], [2.5, -1.22], [2.56, -1.66], [1.6, -1.56], [0.6, -1.42]];
  const wingR = new THREE.Mesh(plate(wingPts, 0.1, 0.05, 2), wingMat);
  const wingL = new THREE.Mesh(plate(mirror(wingPts), 0.1, 0.05, 2), wingMat);
  wingR.position.y = wingL.position.y = -0.02;
  wingR.rotation.z = -0.05;
  wingL.rotation.z = 0.05;
  body.add(wingR, wingL);

  // wingtip fins
  const finGeo = new THREE.BoxGeometry(0.08, 0.6, 0.85);
  const finR = new THREE.Mesh(finGeo, hullMat);
  finR.position.set(2.5, 0.2, 1.45);
  const finL = finR.clone();
  finL.position.x = -2.5;
  body.add(finR, finL);

  // --- Neon (role colours: left side cyan, right side magenta)
  const neonL = neon(ROLE_HEX.left, 2.4);
  const neonR = neon(ROLE_HEX.right, 2.4);
  const neonW = neon(0xbfefff, 1.8);
  body.add(strip(new THREE.Vector3(-0.55, 0.06, -0.45), new THREE.Vector3(-2.5, 0.06, 1.22), 0.05, neonL));
  body.add(strip(new THREE.Vector3(0.55, 0.06, -0.45), new THREE.Vector3(2.5, 0.06, 1.22), 0.05, neonR));
  const finNeonL = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.8), neonL);
  finNeonL.position.set(-2.5, 0.51, 1.45);
  const finNeonR = finNeonL.clone();
  finNeonR.material = neonR;
  finNeonR.position.x = 2.5;
  body.add(finNeonL, finNeonR);
  body.add(strip(new THREE.Vector3(-0.66, 0.0, 0.2), new THREE.Vector3(-0.7, 0.0, 1.5), 0.04, neonW));
  body.add(strip(new THREE.Vector3(0.66, 0.0, 0.2), new THREE.Vector3(0.7, 0.0, 1.5), 0.04, neonW));
  const noseLight = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), neon(ROLE_HEX.laser, 6));
  noseLight.position.set(0, 0.08, -2.48);
  body.add(noseLight);

  // --- Engines
  const nozzleGeo = new THREE.CylinderGeometry(0.21, 0.27, 0.5, 28, 1, true).rotateX(Math.PI / 2);
  const nozzleMat = new THREE.MeshStandardMaterial({ color: 0x3a4255, metalness: 1, roughness: 0.25, side: THREE.DoubleSide });
  const engineDiscMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(ROLE_HEX.engine).multiplyScalar(1.2) });
  const nozzles = [];
  for (const x of [-0.34, 0.34]) {
    const n = new THREE.Mesh(nozzleGeo, nozzleMat);
    n.position.set(x, 0.02, 1.95);
    body.add(n);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.025, 8, 32), neon(ROLE_HEX.engine, 3));
    ring.position.set(x, 0.02, 2.2);
    body.add(ring);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.2, 24), engineDiscMat);
    disc.position.set(x, 0.02, 2.05);
    body.add(disc);
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 20).rotateX(Math.PI / 2), darkMat);
    housing.position.set(x, 0.02, 1.35);
    body.add(housing);
    nozzles.push(new THREE.Vector3(x, 0.02, 2.2));
  }

  // --- Flames
  const engineFlames = nozzles.map((p, i) => {
    const outer = flame(ROLE_HEX.engine, 0.24, i);
    const inner = flame(0xfff0c0, 0.12, i + 3);
    outer.position.copy(p);
    inner.position.copy(p);
    body.add(outer, inner);
    return { outer, inner };
  });
  const sideFlames = {
    // a side flame fires for the OPPOSITE button (right nozzle turns the ship left),
    // so it takes the colour of the group that presses it
    left: flame(ROLE_HEX.right, 0.13, 7),
    right: flame(ROLE_HEX.left, 0.13, 9),
  };
  sideFlames.left.position.set(-2.5, 0.05, 1.9);
  sideFlames.right.position.set(2.5, 0.05, 1.9);
  body.add(sideFlames.left, sideFlames.right);

  // engine light (lights nearby asteroids)
  const engineLight = new THREE.PointLight(ROLE_HEX.engine, 0, 18, 1.6);
  engineLight.position.set(0, 0.3, 3.2);
  body.add(engineLight);

  // --- Shield bubble
  const shieldMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(ROLE_HEX.shield) }, uOn: { value: 0 }, uHit: { value: 0 }, uTime: { value: 0 }, uLow: { value: 0 } },
    vertexShader: SHIELD_VS,
    fragmentShader: SHIELD_FS,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const shield = new THREE.Mesh(new THREE.SphereGeometry(3.3, 64, 40), shieldMat);
  shield.scale.set(1, 0.48, 1.05);
  shield.position.y = 0.1;
  root.add(shield);

  const vis = { engine: 0, left: 0, right: 0, shield: 0, bank: 0, pitch: 0, hit: 0 };
  const tmp = new THREE.Vector3();

  return {
    root,
    body,
    shield,
    radius: 1.7,
    /** World position of the nose (laser origin). */
    nose(out = new THREE.Vector3()) {
      return out.set(0, 0.1, -2.6).applyMatrix4(root.matrixWorld);
    },
    nozzleWorld(i, out = new THREE.Vector3()) {
      return out.copy(nozzles[i]).applyMatrix4(body.matrixWorld);
    },
    sideWorld(side, out = new THREE.Vector3()) {
      return out.copy(sideFlames[side].position).applyMatrix4(body.matrixWorld);
    },
    shieldHit() {
      vis.hit = 1;
    },
    update(dt, time, s) {
      // s = { engine, left, right, shieldOn, shieldLow, omega }
      vis.engine = damp(vis.engine, s.engine, 10, dt);
      vis.left = damp(vis.left, s.left, 14, dt);
      vis.right = damp(vis.right, s.right, 14, dt);
      vis.shield = damp(vis.shield, s.shieldOn ? 1 : 0, 8, dt);
      vis.hit = damp(vis.hit, 0, 5, dt);

      for (const f of engineFlames) {
        const len = 0.25 + vis.engine * 3.6;
        f.outer.scale.set(0.6 + vis.engine * 0.6, 0.6 + vis.engine * 0.6, len);
        f.inner.scale.set(1, 1, len * 0.6);
        f.outer.material.uniforms.uPower.value = 0.25 + vis.engine * 0.9;
        f.inner.material.uniforms.uPower.value = 0.2 + vis.engine;
        f.outer.material.uniforms.uTime.value = time;
        f.inner.material.uniforms.uTime.value = time;
      }
      engineDiscMat.color.setHex(ROLE_HEX.engine).multiplyScalar(1 + vis.engine * 5);
      engineLight.intensity = vis.engine * 30;

      for (const side of ['left', 'right']) {
        const f = sideFlames[side];
        const p = vis[side];
        f.scale.set(0.5 + p * 0.7, 0.5 + p * 0.7, 0.05 + p * 2.2);
        f.material.uniforms.uPower.value = p * 1.2;
        f.material.uniforms.uTime.value = time;
        f.visible = p > 0.01;
      }

      shieldMat.uniforms.uOn.value = vis.shield;
      shieldMat.uniforms.uHit.value = vis.hit;
      shieldMat.uniforms.uTime.value = time;
      shieldMat.uniforms.uLow.value = s.shieldLow ? 1 : 0;
      shield.visible = vis.shield > 0.01 || vis.hit > 0.01;
      shield.scale.set(1 + vis.hit * 0.08, 0.48 + vis.hit * 0.05, 1.05 + vis.hit * 0.08);

      // bank into turns, lift the nose a little on thrust
      vis.bank = damp(vis.bank, -s.omega * 0.32, 6, dt);
      vis.pitch = damp(vis.pitch, vis.engine * 0.06, 4, dt);
      body.rotation.z = vis.bank;
      body.rotation.x = vis.pitch;
      body.position.y = Math.sin(time * 1.6) * 0.08;
      tmp.set(0, 0, 0);
    },
    vis,
  };
}
