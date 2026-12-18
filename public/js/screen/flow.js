// Round flow controlled by the host (Space = next step). Keeps the server phase in sync.
//
// lobby → title(r) → [planning (r=2)] → countdown → playing → banner → results
//       → title(r+1) … → results(3) → final
import { ROUNDS } from './ui.js';
import { t } from '../i18n.js';

let PLANNING_TIME = 60;
const COUNTDOWN_TIME = 3.2; // 3, 2, 1, GO
const BANNER_TIME = 3.2;

export function createFlow({ ui, game, rig, sound, server }) {
  const f = {
    step: 'lobby',
    round: 0,
    results: { 1: null, 2: null, 3: null },
    vote: null, // server vote result
    voteLeft: 0,
    voteDur: 30,
    revealDone: false,
    t: 0,
    cdShown: -1,
  };

  const stepListeners = [];
  function go(step) {
    f.step = step;
    f.t = 0;
    for (const fn of stepListeners) try { fn(step, f); } catch (e) { console.error(e); }
  }

  function toLobby() {
    go('lobby');
    f.round = 0;
    f.results = { 1: null, 2: null, 3: null };
    f.vote = null;
    ui.clearReveal();
    game.reset('showcase');
    rig.setMode('orbit');
    ui.setStep('lobby');
    sound.setMusicLevel(0.55);
    server.reset();
  }

  function startRound(r) {
    f.round = r;
    go('title');
    game.reset('showcase');
    rig.setMode('orbit');
    ui.resetHud();
    ui.showTitle(r);
    ui.flash();
    sound.play('whoosh', true);
    if (r === 3) setTimeout(() => sound.play('glitch'), 400);
    sound.setMusicLevel(0.45);
    server.startRound(r); // reshuffles roles (+ saboteurs in round 3), phase "title"
  }

  function startPlanning() {
    go('planning');
    ui.showPlanning();
    ui.updatePlanning(PLANNING_TIME, PLANNING_TIME);
    sound.play('whoosh', false);
    server.phase('planning');
  }

  function startCountdown() {
    go('countdown');
    f.cdShown = -1;
    game.reset('round');
    game.freeze();
    rig.setMode('follow');
    rig.snap(0, 0);
    rig.intro(COUNTDOWN_TIME + 0.2);
    ui.resetHud();
    ui.setStep('countdown');
    sound.setMusicLevel(0.3);
    server.phase('countdown');
  }

  function startPlaying() {
    go('playing');
    game.start();
    ui.setStep('playing');
    setTimeout(() => ui.countdownNumber('', false), 1400); // clear the faded "GO !"
    server.phase('playing');
  }

  function onRoundEnd(summary) {
    if (f.step !== 'playing') return;
    f.results[f.round] = summary;
    go('banner');
    // let the crash slow-mo play before the banner
    setTimeout(() => {
      if (f.step !== 'banner') return;
      ui.showBanner(summary.survived);
      sound.play(summary.survived ? 'success' : 'fail');
    }, summary.survived ? 200 : 1300);
  }

  function showResults() {
    go('results');
    game.freeze();
    ui.showResults(f.round, f.results[f.round]);
    sound.play('whoosh', true);
    sound.setMusicLevel(0.5);
    server.phase('roundEnd');
  }

  function startVote() {
    if (f.step === 'vote') return;
    go('vote');
    f.vote = null;
    f.voteLeft = f.voteDur;
    game.reset('showcase');
    rig.setMode('orbit');
    ui.showVote();
    ui.updateVoteTimer(f.voteDur, f.voteDur);
    sound.play('whoosh', true);
    sound.setMusicLevel(0.35);
    server.voteStart();
  }

  /** From the server (live count). */
  function onVoteState(v) {
    if (f.step !== 'vote') return;
    f.voteLeft = v.leftMs / 1000;
    f.voteDur = v.durationMs / 1000;
    ui.updateVoteState(v);
  }

  /** From the server when the vote closes. */
  function onVoteResult(res) {
    f.vote = res;
    go('reveal');
    f.revealDone = false;
    ui.showReveal(res, () => (f.revealDone = true));
    sound.setMusicLevel(0.25);
  }

  function showFinal() {
    go('final');
    ui.clearReveal();
    game.reset('showcase');
    rig.setMode('orbit');
    ui.showFinal(f.results, f.vote);
    sound.setMusicLevel(0.6);
    server.phase('final');
  }

  function showCredits() {
    go('credits');
    ui.setStep('credits');
    sound.play('whoosh', true);
    sound.setMusicLevel(0.6);
  }

  /** Space / "Suivant" button. */
  function next() {
    switch (f.step) {
      case 'lobby': return startRound(1);
      case 'title': return f.round === 2 ? startPlanning() : startCountdown();
      case 'planning': return startCountdown();
      case 'banner': return showResults();
      case 'results': return f.round < 3 ? startRound(f.round + 1) : startVote();
      case 'vote': return server.voteEnd(); // close the vote now
      case 'reveal': return showFinal();
      case 'final': return showCredits();
      default: return null; // countdown / playing / final: nothing
    }
  }

  function nextLabel() {
    switch (f.step) {
      case 'lobby': return t('next.lobby');
      case 'title': return t(f.round === 2 ? 'next.plan' : 'next.takeoff');
      case 'planning': return t('next.skipPlan');
      case 'countdown': return t('next.cd');
      case 'playing': return t('next.flying');
      case 'banner': return t('next.results');
      case 'results': return f.round < 3 ? t('next.round', { r: f.round + 1, name: ROUNDS[f.round + 1].name }) : t('next.vote');
      case 'vote': return t('next.closeVote');
      case 'reveal': return t('next.final');
      case 'final': return t('next.credits');
      case 'credits': return t('next.end');
      default: return '';
    }
  }

  function update(dt) {
    f.t += dt;
    if (f.step === 'planning') {
      const left = Math.max(0, PLANNING_TIME - f.t);
      ui.updatePlanning(left, PLANNING_TIME);
      if (left <= 0) startCountdown();
    } else if (f.step === 'countdown') {
      const n = Math.floor(f.t / (COUNTDOWN_TIME / 4)); // 0,1,2 → 3,2,1 ; 3 → GO
      if (n !== f.cdShown && n <= 3) {
        f.cdShown = n;
        if (n < 3) {
          ui.countdownNumber(String(3 - n), false, t('hud.round', { r: f.round, name: ROUNDS[f.round].name }));
          sound.play('beep', false);
        } else {
          ui.countdownNumber(t('cd.go'), true);
          sound.play('beep', true);
          sound.play('whoosh', true);
          startPlaying();
        }
      }
    } else if (f.step === 'vote') {
      f.voteLeft = Math.max(0, f.voteLeft - dt);
      ui.updateVoteTimer(f.voteLeft, f.voteDur);
    } else if (f.step === 'banner') {
      if (f.t > BANNER_TIME + (f.results[f.round] && !f.results[f.round].survived ? 1.3 : 0.2)) showResults();
    }
  }

  game.on('end', onRoundEnd);

  return {
    get step() { return f.step; },
    get round() { return f.round; },
    get results() { return f.results; },
    get vote() { return f.vote; },
    onStep: (fn) => stepListeners.push(fn),
    startVote,
    setPlanningTime: (s) => (PLANNING_TIME = s),
    showFinal,
    onVoteState,
    onVoteResult,
    next,
    nextLabel,
    update,
    toLobby,
    startRound,
  };
}
