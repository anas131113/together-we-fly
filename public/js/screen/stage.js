// Renderer, camera, lights, environment and post-processing.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// Chromatic aberration + vignette + film grain + saboteur glitch, in one pass.
const FinalShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uCA: { value: 0.0035 },
    uVignette: { value: 1.0 },
    uGrain: { value: 0.045 },
    uGlitch: { value: 0 },
    uHit: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uCA, uVignette, uGrain, uGlitch, uHit;
    uniform vec2 uRes;
    varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      float g = uGlitch;
      if (g > 0.0) {
        float t = floor(uTime * 24.0);
        float band = floor(uv.y * 18.0 + h(vec2(t, 1.0)) * 6.0);
        float r = h(vec2(band, t));
        if (r < 0.32 * g) uv.x += (h(vec2(band, t + 3.0)) - 0.5) * 0.16 * g;
        uv.y += (h(vec2(t, 9.0)) - 0.5) * 0.01 * g;
      }
      vec2 dir = uv - 0.5;
      float d = length(dir);
      float ca = uCA * (0.4 + d * 2.2) + g * 0.018 + uHit * 0.01;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + dir * ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - dir * ca).b;
      if (g > 0.0) {
        float s = step(0.9, h(vec2(floor(uv.y * 40.0), floor(uTime * 18.0))));
        col = mix(col, col.brg * vec3(1.5, 0.7, 1.7), s * g * 0.8);
        col *= 1.0 - 0.1 * g * step(0.5, fract(uv.y * uRes.y * 0.25));
      }
      // red pulse on hits
      col += vec3(0.9, 0.05, 0.12) * uHit * smoothstep(0.35, 0.95, d) * 0.6;
      // vignette
      col *= mix(1.0, smoothstep(0.95, 0.18, d), uVignette * 0.85);
      // film grain
      col += (h(uv * uRes + fract(uTime * 7.13) * 91.0) - 0.5) * uGrain * (0.35 + dot(col, vec3(0.333)));
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x010208);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.22;

  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 5000);
  camera.position.set(0, 40, 36);
  camera.lookAt(0, 0, 0);

  // Lights: warm key, cool + magenta rims, faint fill.
  const hemi = new THREE.HemisphereLight(0x6c7cff, 0x0a0410, 0.35);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff1dc, 2.0);
  key.position.set(-30, 50, 20);
  scene.add(key);
  const rimA = new THREE.DirectionalLight(0x46e6ff, 2.2);
  rimA.position.set(40, 10, -50);
  scene.add(rimA);
  const rimB = new THREE.DirectionalLight(0xff4fd8, 1.4);
  rimB.position.set(-50, 6, -30);
  scene.add(rimB);
  // Lights follow the ship so the angles stay cinematic.
  const lightRig = { key, rimA, rimB };

  // Post-processing
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  const bloom = new UnrealBloomPass(new THREE.Vector2(960, 540), 0.7, 0.45, 0.9);
  composer.addPass(bloom);
  const finalPass = new ShaderPass(FinalShader);
  composer.addPass(finalPass);
  composer.addPass(new OutputPass());

  // Quality levels: 0 = full, 1 = medium, 2 = low.
  const quality = { level: 0, particleScale: 1, onChange: null };
  let basePR = Math.min(window.devicePixelRatio || 1, 2);

  function pixelRatioFor(level) {
    if (level === 0) return Math.min(basePR, 1.5);
    if (level === 1) return 1;
    return 0.75;
  }

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const pr = pixelRatioFor(quality.level);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    const bloomScale = quality.level === 0 ? 0.5 : 0.35;
    bloom.resolution.set(w * bloomScale, h * bloomScale);
    finalPass.uniforms.uRes.value.set(w * pr, h * pr);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  function setQuality(level) {
    level = Math.max(0, Math.min(2, level));
    if (level === quality.level) return;
    quality.level = level;
    quality.particleScale = [1, 0.7, 0.45][level];
    finalPass.uniforms.uCA.value = level === 2 ? 0 : 0.0035;
    resize();
    if (quality.onChange) quality.onChange(level);
  }

  // Automatic fallback: if the average FPS stays low, step quality down.
  const perf = { frames: 0, time: 0, fps: 60, lowStreak: 0 };
  function trackPerf(rawDt) {
    perf.frames++;
    perf.time += rawDt;
    if (perf.time >= 1.5) {
      perf.fps = perf.frames / perf.time;
      perf.frames = 0;
      perf.time = 0;
      if (document.visibilityState === 'visible' && perf.fps < 48) {
        perf.lowStreak++;
        if (perf.lowStreak >= 2) {
          setQuality(quality.level + 1);
          perf.lowStreak = 0;
        }
      } else perf.lowStreak = 0;
    }
  }

  function render(time) {
    finalPass.uniforms.uTime.value = time;
    composer.render();
  }

  return { renderer, scene, camera, composer, bloom, finalPass, lightRig, quality, setQuality, perf, trackPerf, render, resize };
}
