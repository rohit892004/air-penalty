// main.js - puts everything together: page, buttons, keys, camera, sound and the game loop.
//
//   game.js     the rules            beat.js      the rules with music
//   keeper.js   the goalkeeper       music.js     the songs and their clock
//   ball.js     how the ball moves
//   scene.js    the drawing          tracker.js   the camera and body tracking
//   sound.js    the sounds           debug.js     the body tracking test

import { BALL_R, clamp } from './pitch.js';
import { Game, LEVELS, PRIZES } from './game.js';
import { Scene } from './scene.js';
import { Tracker } from './tracker.js';
import { Sound } from './sound.js';
import { Music, SONGS } from './music.js';
import { Debug } from './debug.js';

const $ = id => document.getElementById(id);
const setText = (el, text) => { if (el.textContent !== String(text)) el.textContent = text; };
const touch = matchMedia('(hover: none)').matches;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// ------------------------------------------------------------------ settings, kept in this browser
const saved = (() => { try { return JSON.parse(localStorage.getItem('air-penalty')) ?? {}; } catch { return {}; } })();
const keep = () => {
  try {
    localStorage.setItem('air-penalty', JSON.stringify({ level: game.level, keeperOn: game.keeperOn, sound: sound.on, music: music.song?.id ?? null, lags: game.lags, sensitivity: tracker.detector.sensitivity, bests: game.bests }));
  } catch { /* a private window does not remember */ }
};
const number = (v, a, b, other) => (Number.isFinite(v) ? clamp(v, a, b) : other);

// ------------------------------------------------------------------ the parts
const sound = new Sound(saved.sound !== false);
const music = new Music(sound, saved.music === null || SONGS.some(s => s.id === saved.music) ? saved.music : SONGS[0].id);
const game = new Game({
  level: LEVELS.includes(saved.level) ? saved.level : 'normal',
  keeperOn: saved.keeperOn !== false,
  seconds: number(parseInt(new URLSearchParams(location.search).get('seconds'), 10), 10, 600, null),
  bests: saved.bests && typeof saved.bests === 'object' ? saved.bests : {},
  lags: Array.isArray(saved.lags) ? saved.lags.filter(n => Number.isFinite(n) && Math.abs(n) < 1).slice(-12) : [],
  music,
  sound: (name, options) => sound.play(name, options),
  changed: stateChanged,
});
const tracker = new Tracker({ sensitivity: number(saved.sensitivity, .5, 2, 1), changed: showCamera });
const scene = new Scene($('scene'));
const debug = new Debug(game, tracker, sound);
let debugMode = 0;                                   // 0 off, 1 body tracking test, 2 small panel while playing
const live = () => tracker.running && tracker.ready;
const SOFTER = { easy: 1.3, normal: 1.1, hard: .9 };   // bigger numbers: softer kicks count. Easy is for children and older players
const fitLevel = () => { tracker.detector.ease = SOFTER[game.level]; };
fitLevel();
tracker.quiet = () => game.state !== 'play' && game.state !== 'count';

// ------------------------------------------------------------------ start screen
function showCamera() {
  const on = tracker.running, p = tracker.problem, say = $('say'), busy = tracker.starting || (on && !tracker.ready);
  document.body.dataset.camera = live() ? 'live' : on ? 'on' : 'off';
  let big = '', small = '';
  if (tracker.starting) [big, small] = ['Allow the camera', 'Your browser asks you now.'];
  else if (on && !tracker.ready) [big, small] = [tracker.loading < 1 ? `Loading body tracking, ${Math.floor(tracker.loading * 100)}%` : 'Starting body tracking', 'Step back 2 to 3 metres while you wait.'];
  else if (live()) big = place();
  else if (p) [big, small] = [p.title, p.help];
  if (say.dataset.text !== big + small) {
    say.dataset.text = big + small;
    say.replaceChildren(big, ...(small ? [Object.assign(document.createElement('span'), { textContent: small })] : []));
  }
  say.classList.toggle('go', live() && big.startsWith('Raise'));
  $('bar').hidden = !(on && !tracker.ready);
  $('bar').firstChild.style.transform = `scaleX(${tracker.loading})`;
  $('camera').hidden = busy || on;
  setText($('camera'), p ? 'Try again' : 'Turn on the camera');
  $('see').hidden = !(live() && tracker.view);
  $('play').hidden = !live();
  $('mouse').hidden = live();
  $('other').hidden = !(live() && tracker.cameras.length > 1);
  $('off').hidden = !live();
  $('camera').parentElement.classList.toggle('wait', busy);
}

// Where the player should stand, or that he is ready.
let far = false, high = false;
function place() {
  if (tracker.silent() > 3) return 'The camera sends no picture. Close other apps that use it';
  if (!tracker.view) return 'Starting body tracking';
  if (!tracker.bodySeen) return tracker.light < 4 ? 'The picture is black. Is the camera covered?' : tracker.light < 12 ? 'It is too dark here. Turn on a light' : 'Step in front of the camera';
  if (!tracker.headSeen) return 'Tilt the camera up. I can\'t see your head';
  if (!tracker.feetSeen) return 'I can\'t see your feet. Step back or tilt the camera down';
  far = tracker.distance() < (far ? .42 : .36);
  high = tracker.headAt() < (high ? .22 : .18);      // no room over the head: a hand up there would be out of the picture
  return far ? 'Come a little closer' : `Raise one hand${high ? ' next to your head' : ''} to start`;
}

function showSettings() {
  setText($('keeper').lastChild, game.keeperOn ? 'on' : 'off');
  setText($('level').lastChild, game.level);
  setText($('sound').lastChild, sound.on ? 'on' : 'off');
  setText($('music').lastChild, music.song?.name ?? 'off');
  setText($('best'), game.best ? `Best score: ${game.best}` : '');
}

// ------------------------------------------------------------------ what happens when
function stateChanged(state) {
  document.body.dataset.screen = state;
  $('end').hidden = state !== 'end';
  hint.text = '';
  $('hint').hidden = true;
  if (state === 'count') { $('again').hidden = true; tracker.clearKicks(); stayAwake(); }
  if (state === 'play') tracker.clearKicks();
  if (state === 'end') showResult();
  if (state === 'start') { showSettings(); showCamera(); if (debugMode !== 1) music.menu(); }
}

function showResult() {
  const prize = game.prize(), next = PRIZES[0];
  keep();
  setText($('prize'), prize ? `You won: ${prize}!` : `${next[0] - game.score} more points to win: ${next[1]}`);
  const best = [game.best, game.newBest ? 'new best!' : 'best score'], beat = game.beat;
  const fastest = [game.fastest ? `${Math.round(game.fastest * 3.6)} km/h` : '-', 'fastest kick'];
  const list = beat ? [[beat.rank, 'rank'], [`${game.hits}/${beat.notes.length}`, 'targets hit'], [beat.count.perfect, 'perfect kicks'], fastest, best]
    : [[`${game.hits}/${game.kicks}`, 'targets hit'], fastest, [game.bestStreak, 'best streak'], best];
  if (game.keeperOn && !beat) list.splice(2, 0, [game.saved, 'keeper saves']);
  $('stats').replaceChildren(...list.map(([value, label]) => {
    const row = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = value;
    row.classList.toggle('new', label === 'new best!');
    row.classList.toggle('rank', label === 'rank');
    row.append(dt, dd);
    return row;
  }));
  if (prize && !calm.matches) scene.party();
}

function start() {
  sound.wake();
  music.load();
  setDebug(debugMode === 1 ? 0 : debugMode);
  game.start();
}

async function turnOnCamera() {
  sound.wake();
  if (!playing() && debugMode !== 1) music.menu();
  if (await tracker.start()) stayAwake();
}

function setDebug(mode) {
  debugMode = mode;
  $('test').hidden = mode !== 1;
  $('mini').hidden = true;
  $('keeperline').hidden = true;
  tracker.clearKicks();                              // a kick from the test must not count in the game
  if (mode === 1) music.stop(); else if (!playing()) music.menu();
}

let toastTimer;
function say(text) {
  setText($('toast'), text);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2200);
}

function setSensitivity(step) {
  const d = tracker.detector;
  d.sensitivity = Math.round(clamp(d.sensitivity + step, .5, 2) * 10) / 10;
  say(`Kick sensitivity ${d.sensitivity.toFixed(1)}`);
  keep();
}

const playing = () => game.state === 'count' || game.state === 'play';
const settings = {
  keeper() { if (playing()) return say('You can change this after the round'); game.keeperOn = !game.keeperOn; game.keeper.reset(); say(`Goalkeeper ${game.keeperOn ? 'on' : 'off'}`); },
  level() {
    if (playing()) return say('You can change this after the round');
    game.setLevel(LEVELS[(LEVELS.indexOf(game.level) + 1) % LEVELS.length]);
    fitLevel();
    say(`Level: ${game.level}${game.level === 'easy' ? '. Very soft kicks count too' : ''}`);
  },
  sound() { say(`Sound ${sound.toggle() ? 'on' : 'off'}`); },
  music() {
    if (playing()) return say('You can change this after the round');
    const next = SONGS[SONGS.indexOf(music.song) + 1] ?? null;                  // after the last song: no music
    music.pick(next?.id ?? null);
    sound.wake();
    if (next) music.menu(true); else music.stop();
    say(next ? `Music: ${next.name}` : 'No music. Kick when you like');
  },
};
const set = name => { settings[name](); showSettings(); keep(); };

function fullScreen() {
  const d = document, el = d.documentElement;
  if (d.fullscreenElement ?? d.webkitFullscreenElement) (d.exitFullscreen ?? d.webkitExitFullscreen).call(d);
  else (el.requestFullscreen ?? el.webkitRequestFullscreen)?.call(el, { navigationUI: 'hide' })?.catch?.(() => {});
}
$('full').hidden = !(document.fullscreenEnabled ?? document.webkitFullscreenEnabled);

// The player stands far away and touches nothing, so tell the screen to stay on.
let lock = null;
async function stayAwake() {
  if (lock || document.hidden) return;
  try { lock = await navigator.wakeLock?.request('screen'); lock?.addEventListener('release', () => { lock = null; }); } catch { lock = null; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && (live() || playing())) stayAwake(); });

// ------------------------------------------------------------------ buttons
const click = (id, f) => $(id).addEventListener('click', e => { if (e.detail) e.currentTarget.blur(); f(); });      // so SPACE does not press it again
click('camera', turnOnCamera);
click('t-on', turnOnCamera);
click('play', start);
click('mouse', start);
click('replay', start);
click('menu', () => game.go('start'));
click('stop', () => game.stop());
click('other', () => tracker.nextCamera());
click('t-other', () => tracker.nextCamera());
click('t-turn', () => tracker.turnPicture(1));
click('off', () => tracker.stop());
click('keeper', () => set('keeper'));
click('level', () => set('level'));
click('sound', () => set('sound'));
click('music', () => set('music'));
click('full', fullScreen);
click('debug', () => setDebug(1));
click('t-play', start);
click('t-over', () => { setDebug(2); sound.wake(); game.start(); });
click('t-less', () => setSensitivity(-.1));
click('t-more', () => setSensitivity(.1));
click('t-save', () => say(debug.save()));
click('t-back', () => setDebug(0));
if (touch) setText($('mouse'), 'Play with touch');

$('scene').addEventListener('pointerdown', e => {
  if (e.button || game.state !== 'play') return;
  const [x, y] = scene.toGoal(e.clientX, e.clientY), now = performance.now(), t = Math.abs(now - e.timeStamp) < 500 ? e.timeStamp : now;
  game.shoot({ t: t / 1000, at: t / 1000, spot: [clamp(x, -6, 6), clamp(y, BALL_R, 4)], power: .6, sure: true }, .15);
});
$('scene').addEventListener('contextmenu', e => e.preventDefault());

addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  const onButton = document.activeElement?.tagName === 'BUTTON', key = e.key.toLowerCase();
  if ((key === ' ' || key === 'enter') && !onButton) { e.preventDefault(); start(); }
  else if (key === 'escape') { if (debugMode === 1) setDebug(0); else game.stop(); }
  else if (key === 'd') { setDebug((debugMode + 1) % 3); if (debugMode === 2 && !playing()) say('Debug is on. It shows while you play'); }
  else if (key === 'k') set('keeper');
  else if (key === 'l') set('level');
  else if (key === 'm') set('sound');
  else if (key === 'b') set('music');
  else if (key === 'f') fullScreen();
  else if (key === 'c') (tracker.running ? tracker.nextCamera() : turnOnCamera());
  else if (key === 'r' && debugMode) say(debug.save());
  else if (key === '+' || key === '=') setSensitivity(.1);
  else if (key === '-') setSensitivity(-.1);
});

// ------------------------------------------------------------------ while playing: points, clock, hints
$('meter').append(...PRIZES.slice(0, -1).map(([points]) => { const u = document.createElement('u'); u.style.left = `${points / PRIZES.at(-1)[0] * 100}%`; return u; }));

const hint = { text: '', next: '', since: 0 };
function showHud(now) {
  const left = Math.max(0, Math.ceil(game.left));
  setText($('score'), Math.floor(game.shown));
  setText($('clock'), `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
  $('clock').parentElement.classList.toggle('hot', left <= 10 && game.state === 'play');
  $('meter').firstChild.style.transform = `scaleX(${Math.min(1, game.shown / PRIZES.at(-1)[0])})`;

  let text = '', row = false, tip;
  if (game.waiting) text = live() && !tracker.placed ? place() : music.ready ? 'Good. Stay there!' : 'Loading the song';
  if (game.state === 'play' && game.t > .8) {
    if (live()) {
      if (!tracker.bodySeen) text = tracker.light < 12 ? 'It is too dark. Turn on a light.' : 'I can\'t see you. Step into the camera view.';
      else if (!tracker.headSeen) text = 'Your head is cut off. Tilt the camera up a little.';
      else if (!tracker.feetSeen) text = 'Step back so the camera can see your feet.';
      else if ((tip = tracker.detector.tip(now / 1000))) text = `${tip}!`;
      else if (!game.beat && !game.kicks && game.t > 2.5) text = 'Kick the air towards a target!';
    } else if (tracker.running) text = 'Starting body tracking again';
    else if (tracker.problem && (!game.kicks || now / 1000 - tracker.problem.t < 6)) text = `${tracker.problem.title}. ${touch ? 'Tap' : 'Click'} a target to kick`;
    else if (!game.kicks) text = `${touch ? 'Tap' : 'Click'} a target ${game.beat ? 'when its ring closes' : 'to kick'}`;
    if (!text && game.savesRow >= 2 && game.lastShot.age > 1.5 && game.lastShot.age < 4) text = 'Kick to the side where the goalkeeper is not!';
    if (!text && game.beat && live()) text = game.beat.tip() ?? '';
    if (!text && !game.beat && game.streak >= 3) { text = `${game.streak} in a row!`; row = true; }
  }
  if (text !== hint.next) { hint.next = text; hint.since = now; }
  if (hint.next !== hint.text && now - hint.since > 180) {                 // no flicker when the body is lost for one picture
    hint.text = hint.next;
    $('hint').hidden = !hint.text;
    $('hint').classList.toggle('row3', row);
    if (hint.text) setText($('hint'), hint.text);
  }
}

// A slow computer, like the one inside many big touch screens, draws a smaller picture of the stadium.
// So more of its time is left for body tracking. Never during a round, because the change takes a moment.
const pace = { t: 0, n: 0, fps: 0 };
function lighter(seconds) {
  if (seconds > .5 || !live() || game.state !== 'start') { pace.t = pace.n = 0; return; }
  pace.t += seconds;
  if (++pace.n < 40 || pace.t < 3) return;
  const fps = pace.n / pace.t, helped = !pace.fps || fps > pace.fps * 1.1;
  pace.t = pace.n = 0;
  if (fps > 42 || scene.sharp <= 1e6 || !helped) return;
  pace.fps = fps;
  scene.sharp = Math.max(1e6, scene.sharp * .6);
  scene.resize();
}

// With music there is more to draw. The countdown is long enough to find out if this computer can do it.
// First the light beams go, then the crowd sits down.
const show = { t: 0, n: 0, fps: 0, enough: false };
function effects(seconds) {
  if (!game.beat || game.waiting || seconds > .5 || show.enough) { show.t = show.n = 0; return; }
  show.t += seconds;
  if (++show.n < 20 || show.t < 1.2) return;
  const fps = show.n / show.t;
  show.t = show.n = 0;
  if (show.fps && fps < show.fps * 1.12) { scene.rich++; show.enough = true; }        // that did not help, so the screen itself shows only so many pictures
  else if (fps < 44 && scene.rich) { scene.rich--; show.fps = fps; }
  else show.fps = 0;
}

// ------------------------------------------------------------------ the loop
const CROWD = { start: .45, count: .8, play: 1, end: .8 };
let last = performance.now(), lastPlace = '', lastView = 0, shaking = false;

// A hard kick shakes the picture for a moment.
function shake() {
  const k = game.strike, on = !!k && k.t < .17 && k.power > .3 && game.state === 'play' && !calm.matches;
  if (!on && !shaking) return;
  const a = on ? 6 * k.power * (1 - k.t / .17) : 0;
  $('scene').style.transform = on ? `translate(${(a * Math.sin(k.t * 90)).toFixed(1)}px, ${(a * Math.cos(k.t * 70)).toFixed(1)}px) scale(1.006)` : '';
  shaking = on;
}

function frame(now) {
  requestAnimationFrame(frame);
  const real = (now - last) / 1000, dt = clamp(real, 0, .1);
  last = now;
  if (real > 0 && real < 1) debug.gameFps += (1 / real - debug.gameFps) * .05;
  music.tick();
  if (debugMode === 1) {                             // the test pauses the game
    debug.update(dt);
    debug.drawTest();
    return;
  }
  lighter(real);
  effects(real);
  const on = live();
  game.update(dt, on ? tracker.popKick() : null, on && tracker.handUp, !on || tracker.placed, now / 1000);
  if (calm.matches) game.excite = 0;
  scene.draw(game, dt, { outline: on && game.state !== 'start' ? tracker.outline : null, mirror: on, debug: debugMode === 2, bars: game.beat ? music.look(20) : null, still: calm.matches });
  shake();
  sound.crowd(CROWD[game.state] * (game.beat ? .75 : 1) * (1 + 1.1 * game.excite));              // the stands get louder when the ball is in
  if (game.state === 'end' && game.t > 4) music.menu();
  if (game.state === 'start' && music.song && !scene.looks.night && game.t > 1) scene.look(true);        // paint the stadium at night now, not in the countdown
  if (game.state === 'start') {
    if (on && place() !== lastPlace) { lastPlace = place(); showCamera(); }
    if (on && tracker.view && tracker.view.id !== lastView) {            // the player sees what the camera sees
      const v = tracker.view, see = $('see');
      lastView = v.id;
      see.style.setProperty('--shape', v.w / v.h);
      see.classList.toggle('ok', tracker.headSeen && tracker.feetSeen);
      debug.picture(see);
    }
  } else if (game.state === 'end') {
    setText($('final'), Math.floor(game.score * Math.min(1, game.t)));
    $('again').hidden = !(on && game.t > 3);
  } else showHud(now);
  $('mini').hidden = !(debugMode === 2 && playing());
  if (debugMode === 2 && playing()) debug.drawMini();
  else $('keeperline').hidden = true;
}

const fit = () => scene.resize();
new ResizeObserver(fit).observe($('scene'));
if (location.hash === '#test') setDebug(1);
showSettings();
showCamera();
scene.load().then(() => {
  document.body.classList.add('ready');
  requestAnimationFrame(t => { last = t; frame(t); });
  const net = navigator.connection;
  if (!net?.saveData && net?.type !== 'cellular') (window.requestIdleCallback ?? setTimeout)(() => {                     // ready before the player needs it, but not on mobile data
    tracker.download().catch(() => {});
    music.fetch()?.catch(() => {});
  });
}).catch(() => { setText($('say'), 'The game did not load. Check your internet and open the page again.'); });

globalThis.airPenalty = { game, tracker, scene, debug, music, sound };                    // to look around in the browser console
