// All sounds synthesized with the Web Audio API (no files).
const MUTE_KEY = 'oneship_muted';

export function createSound() {
  let ctx = null;
  let master, musicBus, sfxBus, comp, duckGain, voiceBus, analyser;
  let muted = localStorage.getItem(MUTE_KEY) === '1';
  let noiseBuf = null;
  let engine = null;
  let musicTimer = null;
  let musicLevel = 0.55;

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.9;
    musicBus = ctx.createGain();
    musicBus.gain.value = musicLevel;
    sfxBus = ctx.createGain();
    sfxBus.gain.value = 0.9;
    duckGain = ctx.createGain(); // music ducking while an avatar speaks
    duckGain.gain.value = 1;
    musicBus.connect(duckGain).connect(comp);
    voiceBus = ctx.createGain(); // avatar voices (mp3) → analyser → master
    voiceBus.gain.value = 1.1;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    voiceBus.connect(analyser);
    voiceBus.connect(master);
    sfxBus.connect(comp);
    comp.connect(master);
    master.connect(ctx.destination);

    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    startEngine();
    startMusic();
  }

  /** Must be called from a user gesture (browser autoplay rule). */
  function unlock() {
    init();
    if (ctx && ctx.state === 'suspended') ctx.resume();
    return !!ctx && ctx.state !== 'closed';
  }
  const ready = () => ctx && ctx.state === 'running';

  // ---------- helpers ----------
  function env(g, t, a, peak, d, sustain = 0) {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + a);
    g.gain.exponentialRampToValueAtTime(Math.max(sustain, 0.0001), t + a + d);
  }
  function osc(type, freq, t, dur, { gain = 0.2, attack = 0.005, to = null, dest = sfxBus, detune = 0 } = {}) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    o.detune.value = detune;
    env(g, t, attack, gain, dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + attack + dur + 0.05);
    return o;
  }
  function noise(t, dur, { gain = 0.3, type = 'lowpass', from = 4000, to = 200, q = 1, attack = 0.005, dest = sfxBus } = {}) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(to, 20), t + dur);
    const g = ctx.createGain();
    env(g, t, attack, gain, dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random());
    s.stop(t + dur + 0.1);
  }
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // ---------- engine hum ----------
  function startEngine() {
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    o1.type = 'sawtooth'; o1.frequency.value = 48;
    o2.type = 'square'; o2.frequency.value = 96.5;
    lfo.frequency.value = 7; lfoGain.gain.value = 3;
    lfo.connect(lfoGain).connect(o1.frequency);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 200; f.Q.value = 4;
    const g = ctx.createGain();
    g.gain.value = 0;
    o1.connect(f); o2.connect(f);
    f.connect(g).connect(sfxBus);
    o1.start(); o2.start(); lfo.start();
    engine = { o1, o2, f, g };
  }
  function setEngine(power) {
    if (!ready() || !engine) return;
    const t = ctx.currentTime;
    engine.g.gain.setTargetAtTime(0.02 + power * 0.16, t, 0.08);
    engine.f.frequency.setTargetAtTime(160 + power * 900, t, 0.1);
    engine.o1.frequency.setTargetAtTime(46 + power * 22, t, 0.15);
    engine.o2.frequency.setTargetAtTime(92 + power * 44, t, 0.15);
  }

  // ---------- ambient music (slow pads + soft arpeggio) ----------
  const CHORDS = [
    [57, 60, 64, 67], // Am7
    [53, 57, 60, 64], // Fmaj7
    [48, 55, 60, 64], // C
    [55, 59, 62, 67], // G
  ];
  function pad(notes, t, dur) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(500, t);
    f.frequency.linearRampToValueAtTime(1400, t + dur * 0.5);
    f.frequency.linearRampToValueAtTime(500, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.06, t + dur * 0.35);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.5);
    f.connect(g).connect(musicBus);
    for (const n of notes) {
      for (const det of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = mtof(n);
        o.detune.value = det;
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 0.6);
      }
    }
    // sub
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = mtof(notes[0] - 24);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.0001, t);
    sg.gain.linearRampToValueAtTime(0.12, t + 1);
    sg.gain.linearRampToValueAtTime(0.0001, t + dur + 0.4);
    sub.connect(sg).connect(musicBus);
    sub.start(t);
    sub.stop(t + dur + 0.5);
  }
  function pluck(m, t, gain = 0.05) {
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = mtof(m);
    const g = ctx.createGain();
    env(g, t, 0.004, gain, 0.9);
    const dl = ctx.createDelay();
    dl.delayTime.value = 0.375;
    const fb = ctx.createGain();
    fb.gain.value = 0.35;
    o.connect(g);
    g.connect(musicBus);
    g.connect(dl);
    dl.connect(fb).connect(dl);
    dl.connect(musicBus);
    o.start(t);
    o.stop(t + 1);
    setTimeout(() => { try { dl.disconnect(); fb.disconnect(); } catch {} }, 5000);
  }
  function startMusic() {
    const BAR = 8; // seconds per chord
    let next = ctx.currentTime + 0.2;
    let i = 0;
    const schedule = () => {
      while (next < ctx.currentTime + 1.5) {
        const chord = CHORDS[i % CHORDS.length];
        pad(chord, next, BAR);
        // sparse arpeggio
        for (let k = 0; k < 8; k++) {
          if (Math.random() < 0.55) pluck(chord[k % chord.length] + 12 + (k > 4 ? 12 : 0), next + k * (BAR / 8), 0.035);
        }
        next += BAR;
        i++;
      }
    };
    schedule();
    musicTimer = setInterval(schedule, 500);
  }
  function setMusicLevel(v) {
    musicLevel = v;
    if (ctx) musicBus.gain.setTargetAtTime(v, ctx.currentTime, 0.6);
  }

  // ---------- sound effects ----------
  const fx = {
    laser() {
      const t = ctx.currentTime;
      osc('sawtooth', 1800, t, 0.28, { gain: 0.16, to: 140 });
      osc('square', 900, t, 0.18, { gain: 0.08, to: 90, detune: 12 });
      noise(t, 0.12, { gain: 0.12, type: 'highpass', from: 6000, to: 2000 });
    },
    explosion(size = 1) {
      const t = ctx.currentTime;
      noise(t, 0.9 * size, { gain: 0.5 * Math.min(size, 1.4), from: 2400, to: 80, q: 0.7 });
      osc('sine', 120, t, 0.6 * size, { gain: 0.5, to: 32 });
    },
    bigExplosion() {
      const t = ctx.currentTime;
      noise(t, 2.4, { gain: 0.7, from: 3000, to: 40, q: 0.5 });
      noise(t + 0.05, 1.2, { gain: 0.3, type: 'bandpass', from: 1200, to: 100, q: 2 });
      osc('sine', 90, t, 1.8, { gain: 0.7, to: 22 });
    },
    star() {
      const t = ctx.currentTime;
      [84, 88, 91, 96].forEach((m, i) => osc('triangle', mtof(m), t + i * 0.055, 0.35, { gain: 0.12 }));
      osc('sine', mtof(103), t + 0.22, 0.6, { gain: 0.05 });
    },
    hit() {
      const t = ctx.currentTime;
      for (let i = 0; i < 4; i++) osc('square', i % 2 ? 660 : 880, t + i * 0.11, 0.09, { gain: 0.08 });
      noise(t, 0.4, { gain: 0.35, from: 1800, to: 120 });
      osc('sine', 70, t, 0.35, { gain: 0.5, to: 35 });
    },
    block() {
      const t = ctx.currentTime;
      osc('sine', 300, t, 0.4, { gain: 0.18, to: 1200 });
      osc('triangle', 600, t, 0.3, { gain: 0.1, to: 2400 });
      noise(t, 0.25, { gain: 0.15, type: 'bandpass', from: 3000, to: 6000, q: 3 });
    },
    beep(high = false) {
      const t = ctx.currentTime;
      osc('sine', high ? 1320 : 660, t, high ? 0.7 : 0.22, { gain: 0.22 });
      osc('triangle', high ? 1980 : 990, t, high ? 0.5 : 0.15, { gain: 0.06 });
    },
    tick() {
      const t = ctx.currentTime;
      osc('square', 1800, t, 0.025, { gain: 0.035 });
    },
    whoosh(up = true) {
      const t = ctx.currentTime;
      noise(t, 0.9, { gain: 0.22, type: 'bandpass', from: up ? 300 : 3000, to: up ? 3500 : 250, q: 1.5, attack: 0.25 });
    },
    glitch() {
      const t = ctx.currentTime;
      for (let i = 0; i < 14; i++) {
        osc('square', 80 + Math.random() * 1600, t + i * 0.05 + Math.random() * 0.02, 0.04, { gain: 0.07 });
      }
      noise(t, 0.7, { gain: 0.15, type: 'bandpass', from: 800, to: 4000, q: 8 });
    },
    sting() {
      const t = ctx.currentTime;
      [57, 64, 69, 72, 76].forEach((m) => {
        osc('sawtooth', mtof(m), t, 1.8, { gain: 0.05, attack: 0.01 });
        osc('sawtooth', mtof(m), t, 1.8, { gain: 0.04, attack: 0.01, detune: 9 });
      });
      osc('sine', mtof(33), t, 2, { gain: 0.3 });
      noise(t, 1.2, { gain: 0.12, type: 'highpass', from: 8000, to: 3000 });
    },
    suspense(dur = 6) {
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(55, t);
      o.frequency.exponentialRampToValueAtTime(220, t + dur);
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(200, t);
      f.frequency.exponentialRampToValueAtTime(3000, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + dur * 0.9);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.1);
      o.connect(f).connect(g).connect(sfxBus);
      o.start(t);
      o.stop(t + dur + 0.2);
      for (let i = 0; i < dur * 1.4; i++) {
        const bt = t + i / 1.4;
        osc('sine', 60, bt, 0.12, { gain: 0.3, to: 40 });
        osc('sine', 60, bt + 0.22, 0.1, { gain: 0.2, to: 40 });
      }
    },
    success() {
      const t = ctx.currentTime;
      [60, 64, 67, 72, 76, 79].forEach((m, i) => osc('triangle', mtof(m), t + i * 0.09, 0.6, { gain: 0.1 }));
    },
    fail() {
      const t = ctx.currentTime;
      [64, 60, 57, 52].forEach((m, i) => osc('sawtooth', mtof(m), t + i * 0.16, 0.4, { gain: 0.06 }));
    },
  };

  const play = (name, ...args) => {
    if (!ready() || muted) return;
    try { fx[name](...args); } catch (e) { /* ignore */ }
  };

  // ---------- avatar voices ----------
  let ducked = false;
  function duck(on) {
    if (!ctx || ducked === on) return;
    ducked = on;
    duckGain.gain.setTargetAtTime(on ? 0.28 : 1, ctx.currentTime, on ? 0.12 : 0.5);
  }
  const voiceLevelBuf = new Uint8Array(128);
  /** 0..1 loudness of the voice currently playing (for the audio-wave bar). */
  function voiceLevel() {
    if (!analyser) return 0;
    analyser.getByteTimeDomainData(voiceLevelBuf);
    let sum = 0;
    for (let i = 0; i < voiceLevelBuf.length; i++) {
      const v = (voiceLevelBuf[i] - 128) / 128;
      sum += v * v;
    }
    return Math.min(1, Math.sqrt(sum / voiceLevelBuf.length) * 4);
  }
  /** Play an mp3 through the voice bus. Resolves {ok, el}. Fails quietly if the file is missing. */
  function playVoice(url) {
    return new Promise((resolve) => {
      if (!ready()) return resolve({ ok: false });
      const el = new Audio();
      el.preload = 'auto';
      let done = false;
      const fail = () => { if (!done) { done = true; resolve({ ok: false }); } };
      el.addEventListener('error', fail, { once: true });
      el.addEventListener('canplay', () => {
        if (done) return;
        done = true;
        try {
          ctx.createMediaElementSource(el).connect(voiceBus);
        } catch (e) { /* already connected */ }
        el.play().then(() => resolve({ ok: true, el }), () => resolve({ ok: false }));
      }, { once: true });
      setTimeout(fail, 2500);
      el.src = url;
    });
  }

  return {
    unlock,
    get unlocked() { return ready(); },
    get muted() { return muted; },
    toggleMute() {
      muted = !muted;
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
      if (ctx) master.gain.setTargetAtTime(muted ? 0 : 0.9, ctx.currentTime, 0.05);
      return muted;
    },
    play,
    setEngine,
    setMusicLevel,
    duck,
    voiceLevel,
    playVoice,
  };
}
