// ============================================================
// Director: decides which avatar line plays for each game moment.
// ============================================================
import { ROUNDS, finalQuestions } from './ui.js';
import { t } from '../i18n.js';
import { ROLE_META, ROLES } from '../roles.js';

const IDLE_SECONDS = 5;
const IDLE_COOLDOWN = 15;
const JOIN_GAP = 4;
const LOBBY_REPEAT = 38;
let PLANNING_TIP_EVERY = 13;
let FIRST_TIP = 10;

export function createDirector({ cast, flow, game, ui }) {
  const timers = [];
  const later = (sec, fn) => timers.push(setTimeout(fn, sec * 1000));
  const clearTimers = () => { while (timers.length) clearTimeout(timers.pop()); };

  let t = 0; // seconds since the current step started (sim clock)
  let lastJoin = -1e9;
  let clock = 0;
  let lobbyNext = 0;
  let lobbyTurn = 0;
  let tipNext = 0;
  let starStreak = 0;
  let hullLowSaid = false;
  const idleFor = Object.fromEntries(ROLES.map((r) => [r, 0]));
  const idleCooldown = Object.fromEntries(ROLES.map((r) => [r, 0]));

  const roleName = (r) => (ROLE_META[r] ? ROLE_META[r].label : r);

  // Debrief: Anas reads the questions one by one, highlighting each.
  function readQuestions(listId, questions, firstEvent, vars) {
    questions.forEach((q, i) => {
      cast.say(i === 0 ? firstEvent : 'debrief', { ...vars, question: q }, {
        pause: i === 0 ? 0 : 1.6,
        onStart: () => ui.readingQuestion(listId, i),
        onEnd: i === questions.length - 1 ? () => later(1.5, () => ui.readingQuestion(listId, -1)) : null,
      });
    });
  }

  flow.onStep((step, f) => {
    clearTimers();
    t = 0;
    switch (step) {
      case 'lobby':
        cast.cut();
        cast.setLayout('trio');
        lobbyNext = 1.4;
        lobbyTurn = 0;
        break;
      case 'title':
        cast.cut();
        cast.setLayout('trio');
        cast.say(`round${f.round}_intro`, { round: f.round, roundName: ROUNDS[f.round].name }, { pause: 1.1 });
        break;
      case 'planning':
        cast.cut();
        cast.setLayout('planning');
        cast.say('planning_start', {}, { pause: 0.6 });
        tipNext = FIRST_TIP;
        break;
      case 'countdown':
        cast.cut();
        cast.setLayout('none');
        cast.say('countdown', { round: f.round });
        starStreak = 0;
        hullLowSaid = false;
        for (const r of ROLES) { idleFor[r] = 0; idleCooldown[r] = 0; }
        break;
      case 'playing':
        break;
      case 'banner': {
        cast.cut();
        const s = f.results[f.round];
        cast.say(s && s.survived ? 'win' : 'crash', { score: s ? s.score : 0, round: f.round }, { pause: s && s.survived ? 0.3 : 1.2 });
        break;
      }
      case 'results': {
        cast.cut();
        cast.setLayout('right');
        const s = f.results[f.round];
        const prev = f.round > 1 ? f.results[f.round - 1] : null;
        const vars = { round: f.round, roundName: ROUNDS[f.round].name, score: s ? s.score : 0 };
        if (s && prev) {
          const diff = s.score - prev.score;
          if (diff > 0) cast.say('better_than_last', { ...vars, diff }, { pause: 2.6 });
          else if (diff < 0) cast.say('worse_than_last', { ...vars, diff: -diff }, { pause: 2.6 });
        }
        readQuestions('resQuestions', ROUNDS[f.round].questions, 'results', vars);
        break;
      }
      case 'vote':
        cast.cut();
        cast.setLayout('left');
        cast.say('vote_start', {}, { pause: 0.5 });
        break;
      case 'reveal':
        cast.cut();
        cast.setLayout('left');
        break;
      case 'final':
        cast.cut();
        cast.setLayout('right');
        readQuestions('finQuestions', finalQuestions(), 'final', {});
        break;
      case 'credits':
        cast.cut();
        cast.setLayout('credits');
        cast.say('credits', {}, { pause: 1.4 });
        cast.say('credits_dhia', {}, { who: 'dhia', pause: 0.4 });
        cast.say('credits_nesrine', {}, { who: 'nesrine', pause: 0.4 });
        break;
    }
  });

  /** Vote closed: Anas reveals at the same moment as the screen animation. */
  function onVoteResult(res) {
    const ejectAt = 6.8;
    if (res.ejected) {
      later(ejectAt, () => cast.say(res.ejected.wasSaboteur ? 'vote_reveal_saboteur' : 'vote_reveal_innocent', { nickname: res.ejected.nickname }));
    } else {
      later(5.6, () => cast.say('vote_none', {}));
    }
    if (!res.saboteurs.length) later((res.ejected ? ejectAt : 5.6) + 2.4, () => cast.say('no_saboteur', {}));
  }

  function onJoin(nickname, role) {
    if (!['lobby', 'title', 'planning'].includes(flow.step)) return;
    if (clock - lastJoin < JOIN_GAP) return;
    if (cast.say('join', { nickname, role: role ? roleName(role) : t('aboard') })) lastJoin = clock;
  }

  // ---------- game events (in flight) ----------
  const inFlight = () => flow.step === 'playing' && game.st.mode === 'round' && !game.st.ended;
  game.on('hit', (e) => {
    starStreak = 0;
    if (!inFlight()) return;
    if (e.hull === 1 && !hullLowSaid) {
      hullLowSaid = true;
      cast.say('hull_low', {});
    } else cast.say('hit', {});
  });
  game.on('destroy', () => { if (inFlight() && Math.random() < 0.6) cast.say('laser_kill', {}); });
  game.on('block', () => { if (inFlight() && Math.random() < 0.35) cast.say('block', {}); });
  game.on('star', () => {
    if (!inFlight()) return;
    starStreak++;
    if (starStreak >= 3) {
      starStreak = 0;
      cast.say('star_streak', {});
    } else if (Math.random() < 0.3) cast.say('star', {});
  });
  function onGlitch() { if (flow.step === 'playing') cast.say('glitch', {}); }
  function onInterference(role) { if (flow.step === 'playing') cast.say('interference', { role: roleName(role) }); }

  /** Called every frame. */
  function update(dt, tick) {
    clock += dt;
    t += dt;
    if (flow.step === 'lobby' && t >= lobbyNext && !cast.busy) {
      cast.say(lobbyTurn % 3 === 2 ? 'lobby_extra' : 'welcome', {});
      lobbyTurn++;
      lobbyNext = t + LOBBY_REPEAT;
    }
    if (flow.step === 'planning' && t >= tipNext) {
      cast.say('planning_tip', {});
      tipNext = t + PLANNING_TIP_EVERY;
    }
    // A group doing nothing for 5 s in flight → somebody calls them out.
    if (inFlight() && tick && game.st.time > 4) {
      for (const r of ROLES) {
        const s = tick.roles[r];
        idleCooldown[r] = Math.max(0, idleCooldown[r] - dt);
        if (s && s.size > 0 && s.holding === 0) idleFor[r] += dt;
        else idleFor[r] = 0;
        // the shield and laser are allowed to rest; only movement groups are "idle"
        const watch = r === 'left' || r === 'right' || r === 'engine';
        if (watch && idleFor[r] >= IDLE_SECONDS && idleCooldown[r] <= 0 && !cast.busy) {
          if (cast.say('idle_group', { role: roleName(r) })) {
            idleCooldown[r] = IDLE_COOLDOWN;
            idleFor[r] = 0;
          }
        }
      }
    }
  }

  function setFast() { PLANNING_TIP_EVERY = 4; FIRST_TIP = 3.5; }

  return { setFast, update, onJoin, onGlitch, onInterference, onVoteResult };
}
