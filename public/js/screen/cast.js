import { getLang } from '../i18n.js';
// ============================================================
// Team avatars ("the cast"): who says what, one at a time.
// Texts and voices come from /avatars/avatars.json (editable without code).
// ============================================================
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IDS = ['dhia', 'anas', 'nesrine'];

// Which characters stand on stage in each layout (others speak from the corner).
const LAYOUT_CAST = {
  none: [],
  trio: ['dhia', 'anas', 'nesrine'],
  planning: ['anas', 'nesrine'],
  right: ['anas'],
  left: ['anas'],
  credits: ['dhia', 'anas', 'nesrine'],
};
// Characters standing on the right are mirrored so they point toward the centre.
const LAYOUT_FLIP = { trio: ['nesrine'], credits: ['nesrine'], planning: ['nesrine'], right: ['anas'] };

const titleOf = (c) => (getLang() === 'en' && c.title_en) || c.title;

export function createCast({ sound }) {
  let speed = 1; // FAST test mode: > 1 = shorter lines, faster typing
  let cfg = null;
  let layout = 'none';
  let current = null; // item being spoken
  const queue = [];
  let lastReactionEnd = -1e9;
  const lastLine = {}; // event -> index (no repeat twice in a row)
  const stats = { anas: 0, dhia: 0, nesrine: 0, dropped: 0, log: [] };
  let clock = 0;
  let hideTimer = null;
  let nextTimer = null;

  // ---------- DOM ----------
  const root = document.createElement('div');
  root.className = 'cast';
  root.id = 'cast';
  root.innerHTML = IDS.map((id) => `
    <div class="fig" data-id="${id}">
      <div class="fig-glow"></div>
      <div class="fig-inner">
        <img class="fig-img" alt="" draggable="false">
        <div class="fig-scan"></div>
      </div>
      <div class="fig-tag"><b></b><span></span></div>
    </div>`).join('');
  const sub = document.createElement('div');
  sub.className = 'subtitle glass';
  sub.id = 'subtitle';
  sub.innerHTML = `<div class="sub-head"><span class="sub-name"></span><span class="sub-title"></span><span class="wave">${'<i></i>'.repeat(7)}</span></div><div class="sub-text"></div>`;
  const corner = document.createElement('div');
  corner.className = 'corner';
  corner.id = 'corner';
  corner.innerHTML = `
    <div class="corner-bubble glass"><div class="sub-head"><span class="sub-name"></span><span class="sub-title"></span><span class="wave">${'<i></i>'.repeat(7)}</span></div><div class="sub-text"></div></div>
    <div class="corner-bust"><img alt="" draggable="false"><div class="fig-scan"></div><i class="cb tl"></i><i class="cb br"></i></div>`;
  document.body.append(root, sub, corner);
  const figs = Object.fromEntries(IDS.map((id) => [id, root.querySelector(`.fig[data-id="${id}"]`)]));

  // ---------- Config ----------
  const ready = fetch('/avatars/avatars.json', { cache: 'no-cache' })
    .then((r) => r.json())
    .then((j) => {
      cfg = j;
      for (const id of IDS) {
        const c = cfg.characters[id];
        const f = figs[id];
        f.style.setProperty('--c', c.color);
        f.style.setProperty('--rgb', c.rgb);
        f.style.setProperty('--img', `url("${c.full}")`);
        f.querySelector('.fig-img').src = c.full;
        f.querySelector('.fig-tag b').textContent = c.name;
        f.querySelector('.fig-tag span').textContent = titleOf(c);
        // preload busts too
        new Image().src = c.bust;
      }
      return cfg;
    })
    .catch((e) => console.warn('avatars.json', e));

  // ---------- Layout ----------
  function setLayout(name) {
    if (!LAYOUT_CAST[name]) name = 'none';
    if (name === layout) return;
    layout = name;
    document.body.dataset.cast = name;
    const on = LAYOUT_CAST[name];
    IDS.forEach((id, i) => {
      const f = figs[id];
      const show = on.includes(id);
      f.classList.toggle('flip', (LAYOUT_FLIP[name] || []).includes(id));
      if (show && !f.classList.contains('on')) {
        f.classList.remove('enter');
        void f.offsetWidth;
        f.style.setProperty('--delay', `${(id === 'anas' ? 0 : 0.18 + i * 0.08).toFixed(2)}s`);
        f.classList.add('on', 'enter');
      } else if (!show) {
        f.classList.remove('on', 'enter', 'talking');
      }
    });
    // A speaker who is no longer on stage moves to the corner.
    if (current) present(current, true);
  }

  // ---------- Lines ----------
  function fill(text, vars) {
    return text.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''));
  }

  function pickLine(event, forceWho) {
    const ev = cfg && cfg.events[event];
    if (!ev || !ev.lines || !ev.lines.length) return null;
    let lines = ev.lines.map((l, i) => ({ ...l, i }));
    if (forceWho) lines = lines.filter((l) => l.who === forceWho || l.who === 'random-weighted');
    const speakers = [...new Set(lines.map((l) => l.who).filter((w) => w !== 'random-weighted'))];
    let who = forceWho;
    const priority = ev.priority || 1;
    if (!who && priority === 1 && lines.length > 1) {
      // Reactions: pick the speaker by weight (Anas ~50 %), then one of their lines.
      // per-event "weights" (optional in avatars.json) beat the global reactionWeights
      const w = ev.weights || cfg.reactionWeights || { anas: 0.5, dhia: 0.25, nesrine: 0.25 };
      const pool = lines.some((l) => l.who === 'random-weighted') ? IDS : speakers;
      const total = pool.reduce((a, id) => a + (w[id] || 0), 0);
      let r = Math.random() * total;
      for (const id of pool) { r -= w[id] || 0; if (r <= 0) { who = id; break; } }
      who = who || pool[0];
      lines = lines.filter((l) => l.who === who || l.who === 'random-weighted');
    }
    if (lines.length > 1) lines = lines.filter((l) => l.i !== lastLine[event]);
    else if (!forceWho && lines.length === 1 && lines[0].i === lastLine[event] && ev.lines.length > 1) {
      // this speaker has a single line and just said it: let someone else say theirs
      lines = ev.lines.map((l, i) => ({ ...l, i })).filter((l) => l.i !== lastLine[event]);
    }
    const line = lines[Math.floor(Math.random() * lines.length)];
    if (!line) return null;
    lastLine[event] = line.i;
    let speaker = line.who === 'random-weighted' ? who || 'anas' : line.who;
    if (!cfg.characters[speaker]) speaker = 'anas';
    return { who: speaker, text: (getLang() === 'en' && line.en) || line.text, voice: (getLang() === 'en' ? line.voice_en : line.voice) || null, priority: line.priority || priority };
  }

  /**
   * Queue a line. Returns false if it was dropped.
   * opts: { who, pause (s before speaking), onStart, onEnd }
   */
  function say(event, vars = {}, opts = {}) {
    if (!cfg) {
      ready.then(() => say(event, vars, opts));
      return true;
    }
    const line = pickLine(event, opts.who);
    if (!line) return false;
    const item = { event, ...line, text: fill(line.text, vars), pause: opts.pause || 0, onStart: opts.onStart, onEnd: opts.onEnd };
    if (item.priority <= 1) {
      const gap = (cfg.reactionGapSeconds || 4);
      if (current || queue.length || clock - lastReactionEnd < gap) {
        stats.dropped++;
        return false;
      }
    }
    if (current && item.priority >= 3 && current.priority <= 1) stop(false);
    queue.push(item);
    queue.sort((a, b) => b.priority - a.priority);
    while (queue.length > 5) queue.pop();
    if (!current && !nextTimer) next();
    return true;
  }

  function next() {
    nextTimer = null;
    const item = queue.shift();
    if (!item) return;
    if (item.pause > 0) {
      const p = item.pause;
      item.pause = 0;
      queue.unshift(item);
      nextTimer = setTimeout(next, p * 1000);
      return;
    }
    start(item);
  }

  // ---------- Speaking ----------
  function charOf(id) { return cfg.characters[id]; }

  function present(item, moving = false) {
    const onStage = LAYOUT_CAST[layout].includes(item.who);
    const c = charOf(item.who);
    IDS.forEach((id) => figs[id].classList.toggle('talking', onStage && id === item.who));
    root.classList.toggle('speaking', onStage);
    const box = onStage ? sub : corner;
    const other = onStage ? corner : sub;
    other.classList.remove('on');
    box.style.setProperty('--c', c.color);
    box.style.setProperty('--rgb', c.rgb);
    box.querySelector('.sub-name').textContent = c.name;
    box.querySelector('.sub-title').textContent = titleOf(c);
    if (!onStage) {
      const img = corner.querySelector('.corner-bust img');
      if (img.dataset.who !== item.who) {
        img.src = c.bust;
        img.dataset.who = item.who;
      }
      corner.querySelector('.fig-scan').style.setProperty('--img', `url("${c.bust}")`);
    }
    // The subtitle sits under the speaker on stage.
    if (onStage) sub.dataset.who = item.who;
    if (!box.classList.contains('on') || moving) {
      box.classList.remove('on', 'enter');
      void box.offsetWidth;
      box.classList.add('on', 'enter');
    }
    item.box = box;
    if (moving) item.box.querySelector('.sub-text').textContent = item.text.slice(0, Math.floor(item.typed));
  }

  function start(item) {
    clearTimeout(hideTimer);
    current = item;
    item.t = 0;
    item.typed = 0;
    item.voiceEl = null;
    item.hasVoice = false;
    item.ending = false;
    // Reading time without voice: ~ 14 characters / s + margin.
    item.dur = Math.max(2.8, Math.min(10, 1.3 + item.text.length / 14)) / speed;
    stats[item.who] = (stats[item.who] || 0) + 1;
    stats.log.push({ t: Math.round(clock * 10) / 10, event: item.event, who: item.who, text: item.text });
    if (stats.log.length > 300) stats.log.shift();
    present(item);
    item.box.querySelector('.sub-text').textContent = '';
    sound.duck(true);
    if (item.voice) {
      const url = item.voice.startsWith('/') ? item.voice : `/avatars/${item.who}/voice/${item.voice}`;
      sound.playVoice(url).then((res) => {
        if (current !== item || !res.ok) return;
        item.voiceEl = res.el;
        item.hasVoice = true;
        res.el.addEventListener('ended', () => { if (current === item) item.dur = Math.min(item.dur, item.t + 0.5); }, { once: true });
        item.dur = Math.max(item.dur, (res.el.duration || 0) + 0.6);
      });
    }
    if (item.onStart) try { item.onStart(); } catch {}
  }

  function stop(runNext = true) {
    const item = current;
    if (!item) return;
    current = null;
    if (item.voiceEl) try { item.voiceEl.pause(); } catch {}
    if (item.priority <= 1) lastReactionEnd = clock;
    IDS.forEach((id) => figs[id].classList.remove('talking'));
    root.classList.remove('speaking');
    sound.duck(false);
    const box = item.box;
    hideTimer = setTimeout(() => box && box.classList.remove('on'), queue.length ? 0 : 450);
    if (item.onEnd) try { item.onEnd(); } catch {}
    if (runNext) nextTimer = setTimeout(next, 350);
  }

  /** Silence everything (step change). Keeps nothing queued. */
  function cut() {
    queue.length = 0;
    clearTimeout(nextTimer);
    nextTimer = null;
    if (current) {
      const item = current;
      item.onEnd = null;
      stop(false);
    }
    sub.classList.remove('on');
    corner.classList.remove('on');
  }

  // ---------- Per-frame ----------
  const waveShape = [0.45, 0.75, 1, 0.8, 0.6, 0.9, 0.5];
  let level = 0;
  function update(dt) {
    clock += dt;
    const item = current;
    let target = 0;
    if (item) {
      item.t += dt;
      // letter-by-letter typing (~38 chars / s)
      const before = Math.floor(item.typed);
      item.typed = Math.min(item.text.length, item.typed + dt * 38 * speed);
      const n = Math.floor(item.typed);
      if (n !== before) item.box.querySelector('.sub-text').textContent = item.text.slice(0, n);
      if (item.hasVoice) target = sound.voiceLevel();
      else if (item.typed < item.text.length || item.t < item.dur - 0.6) {
        // fake speech rhythm
        const s = clock * 11;
        target = 0.35 + 0.3 * Math.abs(Math.sin(s)) * (0.6 + 0.4 * Math.sin(s * 0.37 + 1.3)) + 0.15 * Math.abs(Math.sin(s * 2.7));
        if (/[.,!?…]/.test(item.text[n - 1] || '')) target *= 0.25;
      }
      if (item.t >= item.dur && item.typed >= item.text.length) stop();
    }
    level += (target - level) * Math.min(1, dt * 18);
    const lv = level.toFixed(3);
    root.style.setProperty('--lvl', lv);
    sub.style.setProperty('--lvl', lv);
    corner.style.setProperty('--lvl', lv);
    if (item && item.box) {
      const bars = item.box.querySelectorAll('.wave i');
      bars.forEach((b, i) => {
        const h = 0.15 + level * waveShape[(i + Math.floor(clock * 9)) % waveShape.length];
        b.style.transform = `scaleY(${Math.min(1, h).toFixed(3)})`;
      });
    }
  }

  function relabel() {
    if (!cfg) return;
    document.querySelectorAll('.fig[data-id]').forEach((f) => {
      const c = cfg.characters[f.dataset.id];
      if (c) f.querySelector('.fig-tag span').textContent = titleOf(c);
    });
  }

  return {
    relabel,
    setSpeed: (k) => (speed = k),
    ready,
    say,
    cut,
    setLayout,
    update,
    get layout() { return layout; },
    get busy() { return !!current || queue.length > 0; },
    get current() { return current && { who: current.who, event: current.event, text: current.text }; },
    get config() { return cfg; },
    stats,
  };
}
