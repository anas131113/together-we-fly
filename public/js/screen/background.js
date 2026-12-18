// Deep space: layered parallax starfield, nebula, distant ringed planet, passing dust.
import * as THREE from 'three';
import { GLSL_NOISE, mulberry32 } from './util.js';

const STAR_VS = /* glsl */ `
  uniform vec3 uCenter;
  uniform float uTile, uPR, uTime, uScale, uAtten;
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  varying vec3 vColor;
  varying float vAlpha;
  void main(){
    vec3 p = position;
    // wrap the layer around the camera target so it never ends
    p.xz = uCenter.xz + mod(p.xz - uCenter.xz + 0.5 * uTile, uTile) - 0.5 * uTile;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float tw = 0.65 + 0.35 * sin(uTime * (0.6 + aPhase * 2.2) + aPhase * 40.0);
    vColor = aColor;
    vAlpha = tw;
    float size = aSize * uPR * uScale;
    if (uAtten > 0.0) size *= uAtten / -mv.z;
    gl_PointSize = max(size, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;
const STAR_FS = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vAlpha;
  void main(){
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    float core = smoothstep(0.5, 0.0, d);
    float glow = exp(-d * d * 18.0);
    float a = (core * 0.6 + glow) * vAlpha * uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

function starLayer({ count, y, spread, tile, size, seed, atten = 0, opacity = 1, warm = 0.2 }) {
  const rnd = mulberry32(seed);
  const pos = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phase = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const palette = [
    new THREE.Color(0xffffff), new THREE.Color(0xcfe0ff), new THREE.Color(0x9fc4ff),
    new THREE.Color(0xffe6c4), new THREE.Color(0xffc6f0),
  ];
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rnd() - 0.5) * tile;
    pos[i * 3 + 1] = y + (rnd() - 0.5) * spread;
    pos[i * 3 + 2] = (rnd() - 0.5) * tile;
    const big = rnd() < 0.04;
    sizes[i] = size * (big ? 2.2 + rnd() : 0.5 + rnd() * 0.9);
    phase[i] = rnd();
    const c = palette[rnd() < warm ? 3 + Math.floor(rnd() * 2) : Math.floor(rnd() * 3)];
    const b = big ? 2.4 : 0.6 + rnd() * 0.9;
    colors[i * 3] = c.r * b; colors[i * 3 + 1] = c.g * b; colors[i * 3 + 2] = c.b * b;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  g.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uCenter: { value: new THREE.Vector3() },
      uTile: { value: tile },
      uPR: { value: 1 },
      uTime: { value: 0 },
      uScale: { value: 1 },
      uAtten: { value: atten },
      uOpacity: { value: opacity },
    },
    vertexShader: STAR_VS,
    fragmentShader: STAR_FS,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  return pts;
}

const NEBULA_VS = /* glsl */ `
  varying vec3 vWorld;
  void main(){
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
const NEBULA_FS = /* glsl */ `
  uniform float uTime;
  uniform vec3 uCenter;
  varying vec3 vWorld;
  ${GLSL_NOISE}
  void main(){
    vec2 p = vWorld.xz * 0.0016;
    vec2 q = vec2(fbm(p + uTime * 0.004), fbm(p + vec2(5.2, 1.3) - uTime * 0.003));
    float n = fbm(p + 1.8 * q);
    float n2 = fbm(p * 2.3 + q * 2.0 + 9.1);
    vec3 deep = vec3(0.012, 0.02, 0.07);
    vec3 blue = vec3(0.10, 0.22, 0.85);
    vec3 violet = vec3(0.42, 0.10, 0.70);
    vec3 pink = vec3(0.95, 0.20, 0.62);
    vec3 cyan = vec3(0.10, 0.75, 0.95);
    vec3 col = deep;
    col = mix(col, blue * 0.55, smoothstep(0.35, 0.75, n));
    col = mix(col, violet * 0.7, smoothstep(0.5, 0.85, q.x * n));
    col += pink * pow(smoothstep(0.55, 0.95, n2 * n * 1.6), 2.0) * 0.55;
    col += cyan * pow(smoothstep(0.62, 0.95, q.y), 3.0) * 0.25;
    // dark dust lanes
    col *= 0.55 + 0.45 * smoothstep(0.2, 0.6, fbm(p * 3.1 - q));
    // fade at the far edges of the plane
    float edge = 1.0 - smoothstep(1200.0, 2200.0, length(vWorld.xz - uCenter.xz));
    gl_FragColor = vec4(col * 0.75 * edge, 1.0);
  }
`;

const PLANET_VS = /* glsl */ `
  varying vec3 vN;
  varying vec3 vPos;
  varying vec3 vView;
  void main(){
    vPos = position;
    vN = normalize(mat3(modelMatrix) * normal); // world space (light dir is in world space)
    vec4 w = modelMatrix * vec4(position, 1.0);
    vView = normalize(cameraPosition - w.xyz);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
const PLANET_FS = /* glsl */ `
  uniform vec3 uLightDir;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vPos;
  varying vec3 vView;
  ${GLSL_NOISE}
  void main(){
    vec3 n = normalize(vN);
    float lat = normalize(vPos).y;
    float lon = atan(vPos.z, vPos.x);
    float bands = fbm(vec2(lat * 9.0, lon * 0.6 + uTime * 0.01)) ;
    float swirl = fbm(vec2(lat * 22.0 + bands * 3.0, lon * 2.0));
    vec3 a = vec3(0.10, 0.12, 0.38);
    vec3 b = vec3(0.45, 0.22, 0.62);
    vec3 c = vec3(0.95, 0.55, 0.75);
    vec3 col = mix(a, b, smoothstep(0.3, 0.7, bands));
    col = mix(col, c, smoothstep(0.62, 0.9, swirl) * 0.45);
    float diff = clamp(dot(n, normalize(uLightDir)), 0.0, 1.0);
    float term = smoothstep(-0.05, 0.35, dot(n, normalize(uLightDir)));
    float fres = pow(1.0 - max(dot(n, vView), 0.0), 3.0);
    vec3 lit = col * (0.04 + diff * 1.15) * term;
    lit += vec3(0.35, 0.55, 1.0) * fres * (0.25 + term * 1.2);
    gl_FragColor = vec4(lit, 1.0);
  }
`;
const ATMO_FS = /* glsl */ `
  uniform vec3 uLightDir;
  varying vec3 vN;
  varying vec3 vView;
  void main(){
    vec3 n = normalize(vN);
    float rim = pow(1.0 - abs(dot(n, vView)), 2.4);
    float light = smoothstep(-0.3, 0.6, dot(n, normalize(uLightDir)));
    vec3 col = vec3(0.35, 0.6, 1.0) * rim * (0.2 + light * 1.6);
    gl_FragColor = vec4(col, 1.0);
  }
`;
const RING_FS = /* glsl */ `
  uniform vec3 uLightDir;
  varying vec2 vUv;
  varying float vR;
  float h(float x){ return fract(sin(x * 91.7) * 43758.5453); }
  void main(){
    float r = vR;
    float bands = 0.5 + 0.5 * sin(r * 90.0) * 0.5 + 0.5 * sin(r * 37.0 + 1.3) * 0.5;
    float gap = smoothstep(0.02, 0.0, abs(r - 0.62)) ;
    float a = smoothstep(0.0, 0.08, r) * smoothstep(1.0, 0.85, r) * (0.35 + 0.65 * bands) * (1.0 - gap);
    vec3 col = mix(vec3(0.55, 0.42, 0.8), vec3(0.95, 0.75, 0.88), bands) * 0.55;
    gl_FragColor = vec4(col, a * 0.38);
  }
`;
const RING_VS = /* glsl */ `
  uniform float uInner, uOuter;
  varying vec2 vUv;
  varying float vR;
  void main(){
    vUv = uv;
    vR = (length(position.xy) - uInner) / (uOuter - uInner);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export function createBackground(scene) {
  const group = new THREE.Group();
  scene.add(group);

  // Star layers (deep → near)
  const layers = [
    starLayer({ count: 3200, y: -900, spread: 200, tile: 3600, size: 1.6, seed: 11, opacity: 0.9, warm: 0.15 }),
    starLayer({ count: 2200, y: -320, spread: 120, tile: 1400, size: 1.9, seed: 22, opacity: 0.95, warm: 0.25 }),
    starLayer({ count: 1100, y: -90, spread: 50, tile: 520, size: 2.2, seed: 33, opacity: 1.0, warm: 0.3 }),
  ];
  layers.forEach((l) => group.add(l));

  // Dust passing between camera and the play plane
  const dust = starLayer({ count: 700, y: 10, spread: 22, tile: 150, size: 26, seed: 44, atten: 1.0, opacity: 0.28, warm: 0.1 });
  group.add(dust);

  // Nebula plane far below
  const nebula = new THREE.Mesh(
    new THREE.PlaneGeometry(4800, 4800, 1, 1).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() } },
      vertexShader: NEBULA_VS,
      fragmentShader: NEBULA_FS,
      depthWrite: false,
    })
  );
  nebula.position.y = -1300;
  nebula.renderOrder = -10;
  group.add(nebula);

  // Distant ringed planet
  const lightDir = new THREE.Vector3(-0.6, 0.55, 0.45).normalize();
  const planet = new THREE.Group();
  const planetMat = new THREE.ShaderMaterial({
    uniforms: { uLightDir: { value: lightDir }, uTime: { value: 0 } },
    vertexShader: PLANET_VS,
    fragmentShader: PLANET_FS,
  });
  const body = new THREE.Mesh(new THREE.SphereGeometry(150, 96, 64), planetMat);
  planet.add(body);
  const atmo = new THREE.Mesh(
    new THREE.SphereGeometry(162, 64, 48),
    new THREE.ShaderMaterial({
      uniforms: { uLightDir: { value: lightDir } },
      vertexShader: PLANET_VS,
      fragmentShader: ATMO_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
    })
  );
  planet.add(atmo);
  const inner = 190, outer = 330;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(inner, outer, 160, 1),
    new THREE.ShaderMaterial({
      uniforms: { uLightDir: { value: lightDir }, uInner: { value: inner }, uOuter: { value: outer } },
      vertexShader: RING_VS,
      fragmentShader: RING_FS,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    })
  );
  ring.rotation.x = -Math.PI / 2 + 0.42;
  ring.rotation.y = 0.25;
  planet.add(ring);
  planet.rotation.z = 0.25;
  planet.scale.setScalar(0.48);
  const PLANET_OFFSET = new THREE.Vector3(900, -1050, -1350);
  planet.position.copy(PLANET_OFFSET);
  group.add(planet);

  const center = new THREE.Vector3();
  return {
    group,
    setPixelRatio(pr) {
      [...layers, dust].forEach((l) => (l.material.uniforms.uPR.value = pr));
    },
    setQuality(level) {
      dust.visible = level < 2;
    },
    update(time, target) {
      center.copy(target);
      for (const l of [...layers, dust]) {
        l.material.uniforms.uCenter.value.copy(center);
        l.material.uniforms.uTime.value = time;
      }
      nebula.position.x = target.x;
      nebula.position.z = target.z;
      nebula.material.uniforms.uTime.value = time;
      nebula.material.uniforms.uCenter.value.copy(center);
      // the planet drifts very slowly relative to the ship (huge distance feel)
      planet.position.x = PLANET_OFFSET.x + target.x * 0.93;
      planet.position.z = PLANET_OFFSET.z + target.z * 0.93;
      body.rotation.y = time * 0.01;
      planetMat.uniforms.uTime.value = time;
    },
  };
}
