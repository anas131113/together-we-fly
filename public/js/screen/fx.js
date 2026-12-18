// Particles (sparks, trails, bursts), rock debris and the laser beam.
import * as THREE from 'three';

const P_VS = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  uniform float uScale;
  varying vec3 vColor;
  varying float vAlpha;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vColor = aColor;
    vAlpha = aAlpha;
    gl_PointSize = max(aSize * uScale / -mv.z, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;
const P_FS = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main(){
    vec2 c = gl_PointCoord - 0.5;
    float d2 = dot(c, c);
    float a = exp(-d2 * 18.0) * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

export function createParticles(scene, capacity = 6000) {
  const pos = new Float32Array(capacity * 3);
  const col = new Float32Array(capacity * 3);
  const size = new Float32Array(capacity);
  const alpha = new Float32Array(capacity);
  const vel = new Float32Array(capacity * 3);
  const base = new Float32Array(capacity * 3);
  const life = new Float32Array(capacity);
  const maxLife = new Float32Array(capacity);
  const s0 = new Float32Array(capacity);
  const s1 = new Float32Array(capacity);
  const a0 = new Float32Array(capacity);
  const drag = new Float32Array(capacity);
  let n = 0;

  const g = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
  const aSize = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage);
  const aAlpha = new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', aPos);
  g.setAttribute('aColor', aCol);
  g.setAttribute('aSize', aSize);
  g.setAttribute('aAlpha', aAlpha);
  g.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 500 } },
    vertexShader: P_VS,
    fragmentShader: P_FS,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  points.renderOrder = 5;
  scene.add(points);

  let scale = 1; // quality scale for emission counts
  const c = new THREE.Color();

  function spawn(x, y, z, vx, vy, vz, color, sz0, sz1, lt, al = 1, dr = 1.5) {
    if (n >= capacity) return;
    const i = n++;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
    base[i * 3] = color.r; base[i * 3 + 1] = color.g; base[i * 3 + 2] = color.b;
    life[i] = 0; maxLife[i] = lt; s0[i] = sz0; s1[i] = sz1; a0[i] = al; drag[i] = dr;
  }

  /** Spherical burst. */
  function burst(p, { count = 40, speed = 10, color = 0xffffff, intensity = 3, size = 0.6, sizeEnd = 0.05, life = 0.8, spreadY = 0.35, drag: dr = 2.2, jitter = 0.4 } = {}) {
    c.set(color).multiplyScalar(intensity);
    const k = Math.max(1, Math.round(count * scale));
    for (let i = 0; i < k; i++) {
      const a = Math.random() * Math.PI * 2;
      const u = (Math.random() * 2 - 1) * spreadY;
      const s = speed * (0.35 + Math.random() * 0.65);
      const r = Math.sqrt(1 - u * u);
      spawn(
        p.x + (Math.random() - 0.5) * jitter, p.y + (Math.random() - 0.5) * jitter, p.z + (Math.random() - 0.5) * jitter,
        Math.cos(a) * r * s, u * s, Math.sin(a) * r * s,
        c, size * (0.6 + Math.random() * 0.8), sizeEnd, life * (0.6 + Math.random() * 0.6), 1, dr
      );
    }
  }

  /** Continuous stream (engine trail, thrusters). dir = unit vector, rate = particles/s. */
  const acc = new Map();
  function stream(key, p, dir, inherit, { rate = 60, dt, speed = 6, spread = 0.25, color = 0xffffff, intensity = 3, size = 0.5, sizeEnd = 0.05, life = 0.6, drag: dr = 1 }) {
    let a = (acc.get(key) || 0) + rate * scale * dt;
    c.set(color).multiplyScalar(intensity);
    while (a >= 1) {
      a -= 1;
      const s = speed * (0.7 + Math.random() * 0.6);
      spawn(
        p.x + (Math.random() - 0.5) * 0.12, p.y + (Math.random() - 0.5) * 0.12, p.z + (Math.random() - 0.5) * 0.12,
        dir.x * s + (Math.random() - 0.5) * spread * s + inherit.x,
        dir.y * s + (Math.random() - 0.5) * spread * s * 0.4,
        dir.z * s + (Math.random() - 0.5) * spread * s + inherit.z,
        c, size * (0.7 + Math.random() * 0.6), sizeEnd, life * (0.7 + Math.random() * 0.6), 1, dr
      );
    }
    acc.set(key, a);
  }

  function update(dt) {
    let i = 0;
    while (i < n) {
      life[i] += dt;
      if (life[i] >= maxLife[i]) {
        // swap-remove
        n--;
        if (i !== n) {
          for (let k = 0; k < 3; k++) {
            pos[i * 3 + k] = pos[n * 3 + k]; vel[i * 3 + k] = vel[n * 3 + k]; base[i * 3 + k] = base[n * 3 + k];
          }
          life[i] = life[n]; maxLife[i] = maxLife[n]; s0[i] = s0[n]; s1[i] = s1[n]; a0[i] = a0[n]; drag[i] = drag[n];
        }
        continue;
      }
      const t = life[i] / maxLife[i];
      const f = Math.exp(-drag[i] * dt);
      vel[i * 3] *= f; vel[i * 3 + 1] *= f; vel[i * 3 + 2] *= f;
      pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      size[i] = s0[i] + (s1[i] - s0[i]) * t;
      const fade = (1 - t) * (1 - t);
      alpha[i] = a0[i] * fade;
      // colour cools down a little over life
      col[i * 3] = base[i * 3] * (1 - t * 0.2);
      col[i * 3 + 1] = base[i * 3 + 1] * (1 - t * 0.45);
      col[i * 3 + 2] = base[i * 3 + 2] * (1 - t * 0.35);
      i++;
    }
    g.setDrawRange(0, n);
    aPos.needsUpdate = aCol.needsUpdate = aSize.needsUpdate = aAlpha.needsUpdate = true;
  }

  return {
    burst,
    stream,
    update,
    clear() { n = 0; g.setDrawRange(0, 0); },
    setScale(v) { scale = v; },
    setViewScale(v) { mat.uniforms.uScale.value = v; },
    get count() { return n; },
  };
}

/** Instanced rock chunks thrown out by explosions. */
export function createDebris(scene, capacity = 300) {
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0x6b6470, roughness: 0.9, metalness: 0.1, flatShading: true, emissive: 0xff5a1a, emissiveIntensity: 0 });
  // Hot glow at birth: emissive driven via onBeforeCompile would be per-instance; we keep it simple with instance colour.
  const mesh = new THREE.InstancedMesh(geo, mat, capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  scene.add(mesh);
  const items = [];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();

  return {
    explode(at, radius, count = 14, speed = 9) {
      for (let i = 0; i < count && items.length < capacity; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = speed * (0.3 + Math.random());
        items.push({
          x: at.x, y: at.y + (Math.random() - 0.5) * radius, z: at.z,
          vx: Math.cos(a) * v, vy: (Math.random() - 0.5) * v * 0.5, vz: Math.sin(a) * v,
          rx: Math.random() * 6, ry: Math.random() * 6, rz: Math.random() * 6,
          sx: (Math.random() - 0.5) * 8, sy: (Math.random() - 0.5) * 8,
          size: radius * (0.12 + Math.random() * 0.22),
          life: 0, max: 1.2 + Math.random() * 1.2,
        });
      }
    },
    update(dt) {
      let k = 0;
      for (let i = items.length - 1; i >= 0; i--) {
        const d = items[i];
        d.life += dt;
        if (d.life > d.max) { items.splice(i, 1); continue; }
        const f = Math.exp(-0.9 * dt);
        d.vx *= f; d.vy *= f; d.vz *= f;
        d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
        d.rx += d.sx * dt; d.ry += d.sy * dt;
      }
      for (const d of items) {
        const t = d.life / d.max;
        const sc = d.size * (t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1);
        p.set(d.x, d.y, d.z);
        q.setFromEuler(e.set(d.rx, d.ry, d.rz));
        s.set(sc, sc, sc);
        m4.compose(p, q, s);
        mesh.setMatrixAt(k++, m4);
      }
      mesh.count = k;
      mesh.instanceMatrix.needsUpdate = true;
    },
    clear() { items.length = 0; mesh.count = 0; },
  };
}

/** Red laser beam: bright core + wide glow, fades out quickly. */
export function createLaserBeam(scene) {
  const group = new THREE.Group();
  const geo = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
  geo.translate(0, 0.5, 0);
  geo.rotateX(-Math.PI / 2); // extends along −Z from the origin
  const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd6da).multiplyScalar(8), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2340).multiplyScalar(3), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
  const outerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff1030).multiplyScalar(1.5), transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false });
  const core = new THREE.Mesh(geo, coreMat);
  const glow = new THREE.Mesh(geo, glowMat);
  const outer = new THREE.Mesh(geo, outerMat);
  group.add(core, glow, outer);
  group.visible = false;
  scene.add(group);
  let t = 1;
  const DUR = 0.38;
  let length = 10;

  return {
    fire(from, heading, len) {
      group.position.copy(from);
      group.rotation.set(0, heading, 0);
      length = len;
      t = 0;
      group.visible = true;
    },
    update(dt) {
      if (t >= 1) { group.visible = false; return; }
      t = Math.min(1, t + dt / DUR);
      const w = 1 - t;
      const grow = Math.min(1, t * 8);
      core.scale.set(0.06 * (0.4 + w), 0.06 * (0.4 + w), length * grow);
      glow.scale.set(0.15 * (0.5 + w), 0.15 * (0.5 + w), length * grow);
      outer.scale.set(0.34 * (0.6 + w * 0.6), 0.34 * (0.6 + w * 0.6), length * grow);
      coreMat.opacity = w;
      glowMat.opacity = 0.55 * w;
      outerMat.opacity = 0.22 * w;
    },
  };
}
