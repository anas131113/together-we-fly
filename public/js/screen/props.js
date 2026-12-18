// Visual factories: rocky low-poly asteroids and glowing star collectibles.
import * as THREE from 'three';
import { mulberry32, noise3 } from './util.js';

// ---------- Asteroids ----------
const ROCK_TINTS = [0x5b5762, 0x5f5048, 0x4b5160, 0x655a58, 0x4f4a55];
const variants = [];

function makeRockGeometry(seed) {
  const rnd = mulberry32(seed * 977 + 13);
  const g = new THREE.IcosahedronGeometry(1, 2); // non-indexed → faceted
  const pos = g.attributes.position;
  const ox = rnd() * 100, oy = rnd() * 100, oz = rnd() * 100;
  const stretch = new THREE.Vector3(0.8 + rnd() * 0.5, 0.65 + rnd() * 0.35, 0.8 + rnd() * 0.5);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    let d = 1 + 0.3 * noise3(v.x * 1.4 + ox, v.y * 1.4 + oy, v.z * 1.4 + oz);
    d += 0.12 * noise3(v.x * 3.6 + oy, v.y * 3.6 + oz, v.z * 3.6 + ox);
    // a crater or two
    d -= 0.18 * Math.max(0, noise3(v.x * 2.2 + 50, v.y * 2.2, v.z * 2.2) - 0.35);
    v.multiplyScalar(d).multiply(stretch);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  // Per-face colour variation
  const tint = new THREE.Color(ROCK_TINTS[Math.floor(rnd() * ROCK_TINTS.length)]);
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let f = 0; f < pos.count; f += 3) {
    const k = 0.7 + rnd() * 0.5;
    c.copy(tint).multiplyScalar(k);
    if (rnd() < 0.06) c.lerp(new THREE.Color(0x9a6a4a), 0.6); // mineral veins
    for (let j = 0; j < 3; j++) colors.set([c.r, c.g, c.b], (f + j) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

const rockMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.92,
  metalness: 0.06,
  flatShading: true,
  envMapIntensity: 0.6,
});

export function asteroidMesh(variant) {
  if (!variants.length) for (let i = 0; i < 10; i++) variants.push(makeRockGeometry(i + 1));
  const m = new THREE.Mesh(variants[variant % variants.length], rockMat);
  return m;
}

// ---------- Star collectible ----------
let haloTex = null;
function getHaloTexture() {
  if (haloTex) return haloTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,230,150,0.85)');
  g.addColorStop(0.45, 'rgba(255,180,60,0.25)');
  g.addColorStop(1, 'rgba(255,150,40,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  // cross flare
  ctx.globalCompositeOperation = 'lighter';
  const lg = ctx.createLinearGradient(0, 64, 128, 64);
  lg.addColorStop(0, 'rgba(255,220,140,0)');
  lg.addColorStop(0.5, 'rgba(255,240,200,0.9)');
  lg.addColorStop(1, 'rgba(255,220,140,0)');
  ctx.fillStyle = lg;
  ctx.fillRect(0, 62, 128, 4);
  ctx.save();
  ctx.translate(64, 64); ctx.rotate(Math.PI / 2); ctx.translate(-64, -64);
  ctx.fillRect(0, 62, 128, 4);
  ctx.restore();
  haloTex = new THREE.CanvasTexture(c);
  haloTex.colorSpace = THREE.SRGBColorSpace;
  return haloTex;
}

function starShape(points = 5, outer = 1, inner = 0.45) {
  const s = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    i ? s.lineTo(x, y) : s.moveTo(x, y);
  }
  s.closePath();
  return s;
}

let starGeo = null;
const goldMat = new THREE.MeshPhysicalMaterial({
  color: 0xffc24a, metalness: 1, roughness: 0.18, emissive: 0xff9a1a, emissiveIntensity: 1.6, clearcoat: 1,
});
const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd27a).multiplyScalar(3), transparent: true, opacity: 0.9 });

export function starPickupMesh() {
  if (!starGeo) {
    starGeo = new THREE.ExtrudeGeometry(starShape(5, 0.85, 0.38), { depth: 0.22, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.08, bevelSegments: 3 });
    starGeo.center();
  }
  const g = new THREE.Group();
  const spin = new THREE.Group();
  g.add(spin);
  const star = new THREE.Mesh(starGeo, goldMat);
  spin.add(star);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.035, 8, 64), ringMat);
  ring.rotation.x = Math.PI / 2;
  g.add(ring);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.02, 6, 64), ringMat);
  ring2.rotation.x = Math.PI / 2 + 0.5;
  g.add(ring2);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: getHaloTexture(), color: new THREE.Color(1.6, 1.3, 0.9), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  halo.scale.set(5.5, 5.5, 1);
  g.add(halo);
  g.userData = { spin, ring, ring2, halo };
  return g;
}
