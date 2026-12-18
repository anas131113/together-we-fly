// DOM side of the big screen: HUD, lobby, title cards, countdown, results, final chart.
import { ROLES, ROLE_META, ROLE_ICONS } from '../roles.js';
import { RULES } from './game.js';
import { t } from '../i18n.js';

// Round names/rules/questions live in i18n.js (FR + EN). ROUNDS[r] always reads the current language.
export const ROUNDS = new Proxy({}, { get: (_, r) => t('rounds')[r] });
export const finalQuestions = () => t('finalQ');

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ROLE_RGB = { left: '46, 242, 255', right: '255, 79, 216', engine: '255, 171, 46', shield: '111, 134, 255', laser: '255, 59, 78' };
export const fmtTime = (s) => {
  s = Math.max(0, Math.ceil(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function createUI({ sound }) {
  // ---------------- step switching ----------------
  function setStep(step) {
    document.body.dataset.step = step;
  }

  // ---------------- HUD ----------------
  const hudRoles = $('hudRoles');
  hudRoles.innerHTML = ROLES.map((r) => `
    <div class="role" id="hr-${r}" style="--c:${ROLE_META[r].color};--rgb:${ROLE_RGB[r]}">
      <div class="role-top"><span class="role-icon">${ROLE_ICONS[r]}</span><span class="role-name">${ROLE_META[r].short}</span><span class="role-count" id="hrc-${r}">0/0</span></div>
      <div class="role-bar"><i id="hrb-${r}"></i>${r === 'shield' ? '<span class="mark" style="left:50%"></span>' : ''}${r === 'laser' ? '<span class="mark" id="hrm-laser"></span>' : ''}</div>
      <div class="role-foot" id="hrf-${r}"></div>
    </div>`).join('');
  $('hudHull').innerHTML = Array.from({ length: RULES.HULL }, () => '<i class="on"></i>').join('');

  let shownScore = 0;
  let lastHull = RULES.HULL;
  function updateHud({ game, power, tick, roundNo, connected }) {
    const st = game.st;
    // score (eased count)
    const score = game.score();
    if (shownScore !== score) {
      shownScore += Math.sign(score - shownScore) * Math.max(1, Math.round(Math.abs(score - shownScore) * 0.25));
      const el = $('hudScore');
      el.textContent = shownScore;
      el.classList.toggle('neg', shownScore < 0);
    }
    $('hudStars').textContent = st.stats.stars;
    $('hudRocks').textContent = st.stats.destroyed;
    $('hudHits').textContent = st.stats.hits;

    // timer
    const left = st.mode === 'round' || st.mode === 'frozen' ? Math.max(0, RULES.ROUND_TIME - st.time) : RULES.ROUND_TIME;
    $('timerDigits').textContent = fmtTime(left);
    $('timerProg').style.strokeDashoffset = String(553 * (1 - left / RULES.ROUND_TIME));
    $('timer').classList.toggle('low', left <= 10 && st.mode === 'round' && !st.ended);
    $('hudRound').textContent = roundNo ? t('hud.round', { r: roundNo, name: ROUNDS[roundNo].name }) : t('hud.training');

    // hull
    const hullEl = $('hudHull');
    [...hullEl.children].forEach((el, i) => {
      const on = i < st.hull;
      if (el.classList.contains('on') && !on) {
        el.classList.add('lost');
        setTimeout(() => el.classList.remove('lost'), 700);
      }
      el.classList.toggle('on', on);
    });
    hullEl.classList.toggle('critical', st.hull <= 1 && st.hull > 0);
    lastHull = st.hull;

    // shield
    const sh = st.shield;
    $('hudShield').style.width = `${sh.energy * 100}%`;
    $('hudShield').parentElement.classList.toggle('on', sh.on);
    const ss = $('shieldState');
    ss.textContent = sh.on ? t('sh.on') : sh.energy < 0.99 || sh.depleted ? t('sh.recharge') : t('sh.ready');
    ss.className = 'state' + (sh.on ? ' on' : sh.depleted ? ' low' : '');
    $('hudCrew').textContent = connected;

    // roles
    for (const r of ROLES) {
      const s = tick && tick.roles[r];
      const p = power[r];
      $('hrb-' + r).style.width = `${p * 100}%`;
      $('hrc-' + r).textContent = s ? `${s.holding}/${s.size}` : '0/0';
      const card = $('hr-' + r);
      card.classList.toggle('active', p > 0.05);
      card.classList.toggle('empty', !!s && s.size === 0 && connected > 0);
      let foot = `<span>${Math.round(p * 100)} %</span>`;
      if (r === 'shield') foot = `<span>${Math.round(p * 100)} %</span><span>${p >= 0.5 ? `<b>${t('hud.active')}</b>` : 'min. 50 %'}</span>`;
      if (r === 'laser' && tick) {
        const L = tick.laser;
        const cool = L.cooldownLeft > 0;
        card.classList.toggle('cool', cool);
        foot = cool ? `<span>${t('hud.cool')}</span><b>${(L.cooldownLeft / 1000).toFixed(1)} s</b>` : `<span>${t('hud.laserReady', { a: `<b>${L.ready}</b>`, b: L.required })}</span><span>${L.ready >= L.required && L.required ? `<b>${t('hud.fire')}</b>` : ''}</span>`;
        const mark = $('hrm-laser');
        if (mark && L.size) mark.style.left = `${(L.required / L.size) * 100}%`;
      }
      const f = $('hrf-' + r);
      if (f.innerHTML !== foot) f.innerHTML = foot;
    }
  }
  function resetHud() {
    shownScore = 0;
    $('hudScore').textContent = '0';
    $('hudScore').classList.remove('neg');
  }
  function bumpScore() {
    const el = $('hudScore');
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
    setTimeout(() => el.classList.remove('bump'), 200);
  }
  function interference(role) {
    const el = $('hr-' + role);
    if (!el) return;
    el.classList.remove('jam');
    void el.offsetWidth;
    el.classList.add('jam');
    setTimeout(() => el.classList.remove('jam'), 1600);
  }
  function laserFiredHud() {
    const el = $('hr-laser');
    el.classList.remove('fired');
    void el.offsetWidth;
    el.classList.add('fired');
  }

  // popups in screen space
  function popup(x, y, text, cls) {
    const el = document.createElement('div');
    el.className = 'pop ' + cls;
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    $('popups').appendChild(el);
    setTimeout(() => el.remove(), 1400);
  }

  function alert(text, cls = '') {
    const el = document.createElement('div');
    el.className = 'alert ' + cls;
    el.textContent = text;
    const box = $('alerts');
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => el.remove(), 3200);
  }

  // ---------------- Lobby ----------------
  $('crewSlots').innerHTML = Array.from({ length: 20 }, () => '<i></i>').join('');
  $('roleCards').innerHTML = ROLES.map((r) => `
    <div class="rcard" id="rc-${r}" style="--c:${ROLE_META[r].color};--rgb:${ROLE_RGB[r]}">
      <div class="rcard-icon">${ROLE_ICONS[r]}</div>
      <div><div class="rcard-name">${ROLE_META[r].label}</div><div class="rcard-names" id="rcn-${r}"></div></div>
      <div class="rcard-count" id="rcc-${r}">0</div>
    </div>`).join('');

  let lastCount = -1;
  const lastNames = {};
  let lastRoster = null;
  const last = {}; // last arguments of each screen, to re-render on language change
  function renderRoster(roster) {
    lastRoster = roster;
    const act = roster.players.filter((p) => p.connected && !p.ejected);
    const n = act.length;
    if (n !== lastCount) {
      const b = $('lobbyCount');
      b.textContent = n;
      b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
      [...$('crewSlots').children].forEach((el, i) => el.classList.toggle('on', i < n));
      lastCount = n;
    }
    renderCrew(act);
    const uncovered = [];
    for (const r of ROLES) {
      const names = act.filter((p) => p.roles.includes(r)).map((p) => p.nickname);
      $('rcc-' + r).textContent = names.length;
      const key = names.join('|');
      if (lastNames[r] !== key) {
        $('rcn-' + r).classList.toggle('many', names.length > 6);
        $('rcn-' + r).innerHTML = names.map((nm) => `<span class="nm">${esc(nm)}</span>`).join('') || `<span class="nm wait">${t('lobby.waitPilot')}</span>`;
        if (lastNames[r] !== undefined) {
          const c = $('rc-' + r);
          c.classList.remove('rc-bump'); void c.offsetWidth; c.classList.add('rc-bump');
        }
        lastNames[r] = key;
      }
      if (names.length === 0 && n > 0) uncovered.push(ROLE_META[r].label);
    }
    $('uncovered').innerHTML = uncovered.length ? `<i class="ico alert"></i> ${t('lobby.uncovered', { roles: uncovered.join(', ') })}` : '';
    $('lobbyTicker').textContent = t(n === 0 ? 'lobby.wait' : n < 3 ? 'lobby.few' : n >= 20 ? 'lobby.full' : 'lobby.ready');
  }

  // CREW list: one entry per connected player, with an icon per role.
  const crewEls = new Map();
  function renderCrew(act) {
    const box = $('crewList');
    const ids = new Set(act.map((p) => p.id));
    for (const [id, el] of crewEls) {
      if (ids.has(id)) continue;
      crewEls.delete(id);
      el.classList.add('out');
      setTimeout(() => el.remove(), 450);
    }
    for (const p of act) {
      let el = crewEls.get(p.id);
      const html = `<span class="cn">${esc(p.nickname)}</span><span class="cr">${p.roles.map((r) => `<i style="--c:${ROLE_META[r].color}">${ROLE_ICONS[r]}</i>`).join('')}</span>`;
      if (!el) {
        el = document.createElement('div');
        el.className = 'crew-p in';
        crewEls.set(p.id, el);
        box.appendChild(el);
      }
      if (el._h !== html) { el.innerHTML = html; el._h = html; }
    }
    box.dataset.empty = t('lobby.noCrew');
    box.classList.toggle('empty', act.length === 0);
    box.classList.toggle('dense', act.length > 12);
  }

  function flyIn(nickname, role) {
    const el = document.createElement('div');
    el.className = 'flyin';
    const rgb = ROLE_RGB[role] || '124, 247, 255';
    el.style.setProperty('--rgb', rgb);
    el.innerHTML = `${esc(nickname)}<small>${role ? ROLE_META[role].label : t('aboard')}</small>`;
    // fly toward the matching role card
    const target = role && $('rc-' + role);
    if (target) {
      const r = target.getBoundingClientRect();
      el.style.setProperty('--dx', `${r.left + r.width / 2 - window.innerWidth / 2}px`);
      el.style.setProperty('--dy', `${r.top + r.height / 2 - window.innerHeight * 0.58}px`);
    } else {
      el.style.setProperty('--dx', '0px');
      el.style.setProperty('--dy', '-200px');
    }
    $('flyins').appendChild(el);
    setTimeout(() => el.remove(), 2500);
  }

  function setJoin(url, qr) {
    $('lobbyQr').src = qr;
    $('qrImg').src = qr;
    const short = url.replace(/^https?:\/\//, '');
    $('lobbyUrl').textContent = short;
    $('qrUrl').textContent = short;
  }

  // ---------------- Title card ----------------
  function showTitle(r) {
    last.title = r;
    const info = ROUNDS[r];
    const sec = $('s-title');
    sec.className = 'scr r' + r;
    $('titleKicker').textContent = t('title.kicker', { r });
    $('titleMain').innerHTML = [...info.name].map((ch, i) => `<span class="ch" style="animation-delay:${0.15 + i * 0.05}s">${ch === ' ' ? '&nbsp;' : esc(ch)}</span>`).join('');
    // restart the rule badge animation
    const rule = $('titleRule');
    rule.textContent = info.rule;
    rule.style.animation = 'none'; void rule.offsetWidth; rule.style.animation = '';
    const meta = sec.querySelector('.title-meta');
    meta.style.animation = 'none'; void meta.offsetWidth; meta.style.animation = '';
    setStep('title');
  }

  // ---------------- Planning ----------------
  function showPlanning() {
    const tips = $('s-planning').querySelectorAll('.tip');
    tips.forEach((t) => { t.style.animation = 'none'; void t.offsetWidth; t.style.animation = ''; });
    setStep('planning');
  }
  function updatePlanning(left, total) {
    $('planDigits').textContent = Math.ceil(left);
    $('planProg').style.strokeDashoffset = String(565.5 * (1 - left / total));
    $('planProg').parentElement.parentElement.classList.toggle('low', left <= 10);
  }

  // ---------------- Countdown ----------------
  function countdownNumber(label, isGo, sub) {
    const cd = $('cd');
    if (!label) { cd.innerHTML = ''; return; }
    cd.innerHTML = `${sub ? `<div class="cd-label">${esc(sub)}</div>` : ''}<div class="cd-ring ${isGo ? 'go' : ''}"></div><div class="cd-num ${isGo ? 'go' : ''}">${esc(label)}</div>`;
  }

  // ---------------- Banner ----------------
  function showBanner(success) {
    last.banner = success;
    $('banner').className = 'banner' + (success ? '' : ' fail');
    $('banner').innerHTML = success
      ? `<h3>${t('banner.winH')}</h3><p>${t('banner.winP')}</p>`
      : `<h3>${t('banner.loseH')}</h3><p>${t('banner.loseP')}</p>`;
    setStep('banner');
  }

  // ---------------- Results ----------------
  let countTimers = [];
  function countUp(el, to, dur, fmt = (v) => v, tickSound = false) {
    const start = performance.now();
    let lastTick = 0;
    const step = (now) => {
      const t = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - t, 3);
      el.textContent = fmt(Math.round(to * e));
      if (tickSound && now - lastTick > 55 && t < 1) { sound.play('tick'); lastTick = now; }
      if (t < 1) countTimers.push(requestAnimationFrame(step));
    };
    countTimers.push(requestAnimationFrame(step));
  }
  function showResults(r, s) {
    last.results = [r, s];
    countTimers.forEach(cancelAnimationFrame);
    countTimers = [];
    const info = ROUNDS[r];
    $('resKicker').textContent = t('res.kicker', { r });
    $('resTitle').textContent = info.name;
    const out = $('resOutcome');
    out.className = 'res-outcome ' + (s.survived ? 'ok' : 'ko');
    out.textContent = s.survived ? t('res.survived') : t('res.crash', { t: fmtTime(s.time) });
    const sec = $('s-results');
    sec.classList.remove('show');
    void sec.offsetWidth;
    const S = RULES.SCORE;
    const pts = {
      stars: `+${s.stars * S.star}`,
      destroyed: `+${s.destroyed * S.asteroid}`,
      hits: s.hits ? `${s.hits * S.hit}` : '0',
      time: s.survived ? `+${S.survive}` : '',
    };
    sec.querySelectorAll('.stat-val').forEach((el) => (el.textContent = el.dataset.k === 'time' ? '0:00' : '0'));
    sec.querySelectorAll('.stat-pts').forEach((el) => (el.textContent = pts[el.dataset.p]));
    $('resTotal').textContent = '0';
    $('resTotal').classList.toggle('neg', s.score < 0);
    $('resQuestions').innerHTML = info.questions.map((q) => `<li>${esc(q)}</li>`).join('');
    setStep('results');
    requestAnimationFrame(() => sec.classList.add('show'));
    const vals = sec.querySelectorAll('.stat-val');
    const delays = [300, 450, 600, 750];
    const keys = ['stars', 'destroyed', 'hits', 'time'];
    keys.forEach((k, i) => setTimeout(() => {
      const el = [...vals].find((v) => v.dataset.k === k);
      if (k === 'time') countUp(el, Math.round(s.time), 900, (v) => fmtTime(v));
      else countUp(el, s[k], 800, (v) => v, true);
    }, delays[i]));
    setTimeout(() => {
      countUp($('resTotal'), s.score, 1400, (v) => v, true);
      setTimeout(() => sound.play('sting'), 1400);
    }, 1100);
  }


  // ---------------- Vote ----------------
  let lastVoted = -1;
  function showVote() {
    lastVoted = -1;
    $('voteChips').innerHTML = '';
    $('voteCount').textContent = '0';
    setStep('vote');
  }
  function updateVoteState(v) {
    $('voteTotal').textContent = v.total;
    const b = $('voteCount');
    b.textContent = v.voted;
    if (v.voted !== lastVoted && lastVoted >= 0) {
      b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
      setTimeout(() => b.classList.remove('bump'), 250);
      sound.play('tick');
    }
    lastVoted = v.voted;
    const box = $('voteChips');
    const want = v.voters.map((p) => p.id).join(',');
    if (box.dataset.ids !== want) {
      box.dataset.ids = want;
      box.innerHTML = v.voters.map((p) => `<span class="vchip" data-id="${p.id}"><i></i>${esc(p.nickname)}</span>`).join('');
    }
    for (const p of v.voters) {
      const el = box.querySelector(`[data-id="${p.id}"]`);
      if (!el) continue;
      el.classList.toggle('voted', p.voted);
      el.classList.toggle('off', !p.connected && !p.voted);
    }
  }
  function updateVoteTimer(left, total) {
    $('voteDigits').textContent = Math.ceil(left);
    $('voteProg').style.strokeDashoffset = String(565.5 * (1 - left / total));
    $('voteRing').classList.toggle('low', left <= 8);
  }

  // ---------------- Vote reveal ----------------
  let revTimers = [];
  function clearReveal() {
    revTimers.forEach(clearTimeout);
    revTimers = [];
  }
  function showReveal(res, onDone) {
    clearReveal();
    const at = (ms, fn) => revTimers.push(setTimeout(fn, ms));
    const tally = $('revTally');
    const ej = $('revEject');
    const vd = $('revVerdict');
    const sabs = $('revSabs');
    ej.innerHTML = ''; vd.innerHTML = ''; sabs.innerHTML = '';
    tally.classList.remove('hide');
    $('revKicker').textContent = t('rev.counting');
    const rows = res.tally.filter((t) => t.votes > 0).slice(0, 6);
    const max = Math.max(1, ...rows.map((r) => r.votes), res.skip);
    const topId = res.ejected ? res.ejected.id : null;
    let html = rows.map((r, i) => `<div class="trow ${r.id === topId ? 'top' : ''}" style="animation-delay:${i * 0.12}s"><span class="tn">${esc(r.nickname)}</span><span class="tb"><i data-w="${(r.votes / max) * 100}"></i></span><span class="tv">${r.votes}</span></div>`).join('');
    if (res.skip) html += `<div class="trow skip" style="animation-delay:${rows.length * 0.12}s"><span class="tn">${t('rev.nobody')}</span><span class="tb"><i data-w="${(res.skip / max) * 100}"></i></span><span class="tv">${res.skip}</span></div>`;
    if (!html) html = '<div class="trow skip"><span class="tn"></span><span class="tv" style="grid-column: 2 / 4; text-align:center">' + t('rev.novotes') + '</span></div>';
    tally.innerHTML = html;
    setStep('reveal');
    sound.play('suspense', 3.6);
    at(200, () => tally.querySelectorAll('.tb i').forEach((i) => (i.style.width = i.dataset.w + '%')));

    at(3300, () => { tally.style.opacity = '0'; });
    at(3800, () => {
      tally.classList.add('hide');
      tally.style.opacity = '';
      if (res.ejected) {
        $('revKicker').textContent = t('rev.ejected');
        ej.innerHTML = `<div class="ej-name">${esc(res.ejected.nickname)}</div><div class="ej-sub">${t('rev.leaves')}</div>`;
        sound.play('whoosh', false);
        sound.play('bigExplosion');
      } else {
        const why = ['tie', 'skip', 'novotes', 'gone'].includes(res.reason) ? t('rev.why.' + res.reason) : '';
        $('revKicker').textContent = why;
        ej.innerHTML = `<div class="ej-none">${t('rev.noneEjected')}</div>`;
        sound.play('whoosh', true);
      }
    });

    const verdictAt = res.ejected ? 6800 : 5600;
    if (res.ejected) {
      at(verdictAt, () => {
        if (res.ejected.wasSaboteur) {
          vd.innerHTML = `<div class="vd sab"><small>${t('rev.role')}</small><b>${t('rev.saboteur')}</b><span>${t('rev.sabOk')}</span></div>`;
          sound.play('success');
        } else {
          vd.innerHTML = `<div class="vd loyal"><small>${t('rev.role')}</small><b>${t('rev.loyal')}</b><span>${t('rev.loyalKo')}</span></div>`;
          sound.play('fail');
        }
      });
    }
    at(verdictAt + 2400, () => {
      const others = res.saboteurs.filter((p) => !res.ejected || p.id !== res.ejected.id);
      if (!res.saboteurs.length) {
        sabs.innerHTML = '<div class="vd none" style="display:inline-flex;flex-direction:column;gap:.6rem;padding:1.6rem 3rem;border-radius:1.4rem"><b>' + t('rev.noSab') + '</b></div><span class="lesson">' + t('rev.lesson') + '</span>';
      } else if (others.length) {
        const label = t(res.ejected && res.ejected.wasSaboteur ? 'rev.another' : others.length > 1 ? 'rev.sabsWere' : 'rev.sabWas');
        sabs.innerHTML = `${label}<br>${others.map((p) => `<span class="sname">${esc(p.nickname)}</span>`).join('')}`;
      }
      sound.play('sting');
      if (onDone) onDone();
    });
  }

  function voteSummary(res) {
    if (!res) return { cls: '', html: '' };
    const n = res.saboteurs.length;
    if (res.ejected && res.ejected.wasSaboteur) {
      const left = n - 1;
      return { cls: 'ok', html: `<span class="fv-ico"><i class="ico check"></i></span><span>${t('sum.caught', { name: esc(res.ejected.nickname) })}${left ? t('sum.stillHidden', { n: left }) : ''}</span>` };
    }
    if (res.ejected) {
      return { cls: 'ko', html: `<span class="fv-ico"><i class="ico cross"></i></span><span>${t('sum.wrong', { name: esc(res.ejected.nickname), n })}</span>` };
    }
    if (!n) return { cls: 'ok', html: `<span class="fv-ico"><i class="ico check"></i></span><span>${t('sum.noneNoSab')}</span>` };
    return { cls: 'ko', html: `<span class="fv-ico"><i class="ico cross"></i></span><span>${t('sum.noneEscaped', { n })}</span>` };
  }

  // ---------------- Final ----------------
  function showFinal(results, voteResult) {
    last.final = [results, voteResult];
    const fv = voteSummary(voteResult);
    $('finVote').className = 'fin-vote glass ' + fv.cls;
    $('finVote').innerHTML = fv.html;
    const played = [1, 2, 3].map((r) => results[r]);
    const scores = played.map((s) => (s ? s.score : 0));
    const maxP = Math.max(60, ...scores);
    const minN = Math.min(0, ...scores);
    const range = (maxP - minN) * 1.18; // headroom for labels
    const zero = ((-minN * 1.04) / range) * 100 + (minN < 0 ? 3 : 0); // % from bottom
    const COLORS = [['#ffd24a', '#ff8a2a'], ['#7cf7ff', '#3d7bff'], ['#ff6fb0', '#a12cff']];
    $('chart').innerHTML = played.map((s, i) => {
      const r = i + 1;
      const sc = s ? s.score : 0;
      const h = (Math.abs(sc) / range) * 100;
      const bar = sc >= 0
        ? `<div class="col-bar" style="bottom:${zero}%;height:${h}%;transition-delay:${0.2 + i * 0.25}s"></div><div class="col-score" style="bottom:calc(${zero + h}% + .6rem)">${s ? sc : '—'}</div>`
        : `<div class="col-bar neg" style="top:${100 - zero}%;height:${h}%;transition-delay:${0.2 + i * 0.25}s"></div><div class="col-score neg" style="bottom:calc(${zero}% + .6rem)">${sc}</div>`;
      return `
        <div class="col ${s ? '' : 'empty'}" style="--c1:${COLORS[i][0]};--c2:${COLORS[i][1]}">
          <div class="col-plot" style="--z:${zero}%">${bar}<div style="position:absolute;left:0;right:0;bottom:${zero}%;height:1px;background:var(--line-strong)"></div></div>
          <div class="col-name">${t('fin.round', { r })}<b>${ROUNDS[r].name}</b></div>
          <div class="col-stats">${s ? `<span><i class="ico star"></i>${s.stars}</span><span><i class="ico rock"></i>${s.destroyed}</span><span><i class="ico hit"></i>${s.hits}</span><span><i class="ico clock"></i>${fmtTime(s.time)}</span>` : `<span>${t('fin.notPlayed')}</span>`}</div>
        </div>`;
    }).join('');
    $('finQuestions').innerHTML = finalQuestions().map((q) => `<li>${esc(q)}</li>`).join('');
    $('skills').innerHTML = t('skills').map((s, i) => `<span class="skill" style="animation-delay:${1.6 + i * 0.12}s">${esc(s)}</span>`).join('');
    const sec = $('s-final');
    sec.classList.remove('show');
    void sec.offsetWidth;
    setStep('final');
    setTimeout(() => sec.classList.add('show'), 100);
    sound.play('sting');
  }

  function readingQuestion(listId, i) {
    const list = $(listId);
    if (!list) return;
    [...list.children].forEach((li, k) => li.classList.toggle('reading', k === i));
  }

  /** Language changed: refresh every text that JS wrote (static ones are done by applyDom). */
  function relabel() {
    for (const r of ROLES) {
      const hn = document.querySelector(`#hr-${r} .role-name`);
      if (hn) hn.textContent = ROLE_META[r].short;
      const cn = document.querySelector(`#rc-${r} .rcard-name`);
      if (cn) cn.textContent = ROLE_META[r].label;
    }
    for (const k in lastNames) delete lastNames[k];
    if (lastRoster) renderRoster(lastRoster);
    const step = document.body.dataset.step;
    if (step === 'title' && last.title) showTitle(last.title);
    if (step === 'banner' && last.banner !== undefined) showBanner(last.banner);
    if (step === 'results' && last.results) {
      const [r, s] = last.results;
      $('resKicker').textContent = t('res.kicker', { r });
      $('resTitle').textContent = ROUNDS[r].name;
      $('resOutcome').textContent = s.survived ? t('res.survived') : t('res.crash', { t: fmtTime(s.time) });
      $('resQuestions').innerHTML = ROUNDS[r].questions.map((q) => `<li>${esc(q)}</li>`).join('');
    }
    if (step === 'final' && last.final) showFinal(...last.final);
  }

  function flash() {
    const f = $('flash');
    f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  }

  return {
    setStep, updateHud, resetHud, bumpScore, laserFiredHud, interference, popup, alert,
    renderRoster, flyIn, setJoin, showTitle, showPlanning, updatePlanning,
    countdownNumber, showBanner, showResults, showFinal, flash,
    showVote, updateVoteState, updateVoteTimer, showReveal, clearReveal, readingQuestion, relabel,
  };
}
