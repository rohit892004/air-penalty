// debug.js - see everything the game sees.
//
// The body tracking test: camera picture with your skeleton, the four kick rules, a live graph, a side view,
// a check of every part, and a tip if something is wrong. The small panel shows the most important parts while you play.

import { speedOf } from './ball.js';
import { Game } from './game.js';
import { ANKLES, BONES, HIPS, KNEES, LEG_NAME, NOSE, RULES, SHOULDERS } from './kicks.js';
import { GOAL_H, GOAL_W, clamp } from './pitch.js';

const $ = id => document.getElementById(id);
const LEG = ['#ffb81c', '#54ccff'], GOOD = '#68e898', WARN = '#ffc454', BAD = '#ff8484', SOFT = '#d2c8d8', DIM = '#a498ae', INK = '#0e0a14';
const STATE = { learning: ['Stand still for a moment', WARN], ready: ['Ready to kick', GOOD], swing: ['Swing!', LEG[0]], wait: ['Put your foot down', SOFT] };
const SECONDS = 6;                                   // width of the graph
const FONT = '700 {}px "Barlow Condensed", "Arial Narrow", sans-serif';

// name, number to show, factor to a normal unit, limit, must it be bigger?, text, value of a full bar
const rows = (lift, speed) => [
  ['Foot up', 'lift', 50, lift * 50, true, v => `${v.toFixed(0)} cm`, 60],
  ['Knee in front', 'knee', 100, RULES.KNEE_FRONT * 100, true, v => `${v.toFixed(0)} cm`, 50],
  ['Foot behind knee', 'shin', 100, RULES.SHIN_BACK * 100, false, v => `${v.toFixed(0)} cm`, 40],
  ['Foot speed', 'speed', .5, speed * .5, true, v => `${v.toFixed(1)} m/s`, 7],
];

// This browser and system, for example "Chrome 126, Android".
const BROWSERS = { Edg: 'Edge', EdgA: 'Edge', OPR: 'Opera', SamsungBrowser: 'Samsung Internet', Firefox: 'Firefox', CriOS: 'Chrome', Chrome: 'Chrome', Version: 'Safari' };
const THIS = (() => {
  const ua = navigator.userAgent, key = Object.keys(BROWSERS).find(k => ua.includes(`${k}/`));
  const system = ua.match(/Android|Windows|iPhone|iPad|CrOS|Mac OS|Linux/);
  return [key && `${BROWSERS[key]} ${parseInt(ua.split(`${key}/`)[1], 10)}`, system?.[0]].filter(Boolean).join(', ');
})();

const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const setColor = (el, col) => { if (el.dataset.c !== col) { el.dataset.c = col; el.style.color = col; } };

// Fits a canvas to its place on the page. Returns its pen, or null when it is not visible.
function pen(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight, d = Math.min(devicePixelRatio || 1, 2);
  if (!w || !h) return null;
  const W = Math.round(w * d), H = Math.round(h * d);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const g = canvas.getContext('2d');
  g.setTransform(d, 0, 0, d, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

function write(g, text, x, y, size, col, align = 'left', edge = false) {
  g.font = FONT.replace('{}', size);
  g.textAlign = align;
  g.textBaseline = 'middle';
  if (edge) { g.strokeStyle = INK; g.lineWidth = 4; g.lineJoin = 'round'; g.strokeText(text, x, y); }
  g.fillStyle = col;
  g.fillText(text, x, y);
}

export class Debug {
  constructor(game, tracker, sound) {
    Object.assign(this, { game, tracker, sound });
    this.kicks = [];                                 // the last kicks seen in the tracking test
    this.count = 0;
    this.flash = 0;
    this.gameFps = 60;
    $('t-rules').innerHTML = rows(0, 0).map(([name]) => `<tr><td>${name}</td><td></td>${'<td class="bar"><div><i></i><u></u></div></td><td class="val"></td>'.repeat(2)}</tr>`).join('');
    $('m-rules').innerHTML = rows(0, 0).map(([name]) => `<tr><td>${name}</td><td></td></tr>`).join('');
    $('t-checks').innerHTML = ['Camera', 'Body tracking', 'Body', 'Feet', 'Distance', 'Light', 'Sound', 'Game speed'].map(n => `<div><dt>${n}</dt><dd>-</dd></div>`).join('');
  }

  get live() { return this.tracker.running && this.tracker.ready; }

  // ------------------------------------------------------------------ body tracking test
  update(dt) {
    this.flash = Math.max(0, this.flash - dt);
    const k = this.tracker.popKick();
    if (!k) return;
    this.kicks.push(k);
    if (this.kicks.length > 8) this.kicks.shift();
    this.count++;
    this.flash = .9;
    this.sound.play('kick');
  }

  drawTest() {
    const tr = this.tracker, d = tr.detector;
    const [msg, col] = !tr.running ? ['', SOFT] : !tr.ready ? ['Loading', WARN] : !tr.bodySeen ? ['Nobody in the picture', WARN] : this.flash > 0 ? ['Kick!', GOOD] : STATE[d.state];
    setText($('t-about'), this.about());
    setText($('t-state'), msg);
    setColor($('t-state'), col);
    const [tip, tipCol] = this.tip();
    setText($('t-tip'), tip);
    setColor($('t-tip'), tipCol);
    $('t-off').hidden = tr.running;
    if (!tr.running) {
      const p = tr.problem;
      setText($('t-off').querySelector('b'), tr.starting ? 'Allow the camera' : p ? p.title : 'The camera is off');
      setText($('t-off').querySelector('span'), tr.starting ? 'Your browser asks you now.' : p ? p.help : 'Turn it on to see your body points.');
      setText($('t-on'), p ? 'Try again' : 'Turn on the camera');
    }
    this.picture($('t-cam'), true);
    this.checks();
    this.rules();
    this.graph();
    this.side();
    this.goal();
    setText($('t-sens'), d.sensitivity.toFixed(1));
    $('t-other').hidden = tr.cameras.length < 2;
    $('t-turn').hidden = !tr.running;
  }

  // This camera and this browser in one line. When something does not work, a photo of this screen tells everything.
  about() {
    const tr = this.tracker, v = tr.video;
    if (!tr.running || !v.videoWidth) return THIS;
    return `${tr.cameraName || 'Camera'}, ${v.videoWidth} x ${v.videoHeight}${tr.turn ? `, turned ${tr.turn * 90}°` : ''}. ${THIS}`;
  }

  // One line of help for the most important problem.
  tip() {
    const tr = this.tracker;
    if (!tr.running) return ['', SOFT];
    if (tr.silent() > 1.2) return ['The camera sends no pictures. Check the cable, or try another camera', BAD];
    if (!tr.ready) return [`Loading body tracking, ${Math.round(tr.loading * 100)}%`, WARN];
    if (!tr.view) return ['Starting body tracking', WARN];
    if (tr.light < 4) return ['The picture is black. Is the lens covered?', BAD];
    if (!tr.bodySeen) return ['No body found. Stand in front of the camera, from head to feet in the picture', BAD];
    if (!tr.headSeen) return ['Your head is cut off. Tilt the camera up a little, or step back', BAD];
    if (!tr.feetSeen) return ['Your feet are cut off. Tilt the camera down, or step back', BAD];
    if (tr.light < 40) return ['It is dark. More light makes tracking better', WARN];
    if (tr.fps && tr.fps < 9) return ['Body tracking is slow here. Close other apps and browser tabs', WARN];
    if (tr.distance() < .38) return ['You are far away. Come a little closer', WARN];
    if (tr.detector.events.slice(-5).filter(e => e.kind === 'no').length >= 3) return ['Kicks not counted? Press + a few times to make it easier', WARN];
    return ['All good. Kick the air!', GOOD];
  }

  checks() {
    const tr = this.tracker, off = ['-', DIM], far = tr.distance(), fps = this.gameFps;
    let cam = off, mp = off, body = off, feet = off, dist = off, light = off;
    if (tr.running) {
      cam = tr.silent() > 1.2 ? ['no picture', BAD] : !tr.fps ? ['starting', WARN] : [`${tr.fps.toFixed(0)} pictures/s`, tr.fps >= 18 ? GOOD : tr.fps >= 11 ? WARN : BAD];
      mp = !tr.ready ? ['loading', WARN] : !tr.ms ? ['starting', WARN] : [`${tr.ms.toFixed(0)} ms, ${tr.delegate === 'GPU' ? 'graphics card' : 'processor'}`, tr.ms < 55 ? GOOD : tr.ms < 90 ? WARN : BAD];
      if (tr.view) {
        body = tr.bodySeen && !tr.headSeen ? ['head cut off', BAD] : tr.bodySeen ? ['found', GOOD] : ['not found', BAD];
        const [r, l] = tr.feet;
        feet = r && l ? ['both seen', GOOD] : r ? ['only right', BAD] : l ? ['only left', BAD] : ['not seen', BAD];
        dist = far === null ? off : far >= .38 && far <= .92 ? ['good', GOOD] : far < .38 ? ['too far', WARN] : ['too near', WARN];
        light = tr.light < 4 ? ['black picture', BAD] : tr.light < 40 ? ['dark', WARN] : ['good', GOOD];
      }
    } else if (tr.problem) (tr.problem.code === 'load' || tr.problem.code === 'engine') ? mp = ['not working', BAD] : cam = ['not working', BAD];
    const snd = this.sound.on ? ['on', GOOD] : ['off', WARN];
    const list = [cam, mp, body, feet, dist, light, snd, [`${fps.toFixed(0)} fps`, fps > 45 ? GOOD : fps > 28 ? WARN : BAD]];
    [...$('t-checks').children].forEach((el, i) => {
      const [text, col] = list[i];
      setText(el.lastChild, text);
      setColor(el.lastChild, col === GOOD ? '#fff' : col);
      if (el.dataset.c !== col) { el.dataset.c = col; el.style.setProperty('--c', col); }
    });
  }

  rules() {
    const tr = this.tracker, d = tr.detector, list = rows(d.needs()[0], d.least);
    [...$('t-rules').rows].forEach((row, i) => {
      const [, key, unit, need, bigger, fmt, full] = list[i];
      setText(row.cells[1], (bigger ? 'over ' : 'under ') + fmt(need));
      for (const leg of [0, 1]) {
        const v = d.now[leg][key] * unit, ok = d.now[leg].ok[i] && this.live && tr.bodySeen, [bar, val] = [row.cells[2 + leg * 2], row.cells[3 + leg * 2]];
        const [fill, mark] = bar.firstChild.children;
        fill.style.transform = `scaleX(${clamp(v / full, 0, 1)})`;
        fill.style.background = ok ? GOOD : bigger ? LEG[leg] : BAD;
        mark.style.left = `${need / full * 100}%`;
        setText(val, fmt(Math.max(0, v)));
        val.className = `val ${ok ? 'yes' : 'no'}`;
      }
    });
    const e = d.events.at(-1);
    setText($('t-why'), e ? e.text : 'The last movement is explained here');
    setColor($('t-why'), !e ? DIM : e.kind === 'kick' ? GOOD : e.kind === 'no' ? WARN : SOFT);
  }

  // Newest camera picture with the skeleton.
  picture(canvas, names = false) {
    const p = pen(canvas), v = this.tracker.view;
    if (!p || !v || !this.tracker.running) return;
    const { g, w, h } = p, f = Math.min(w / v.w, h / v.h), ox = (w - v.w * f) / 2, oy = (h - v.h * f) / 2;
    g.save();
    g.translate(ox + v.w * f, oy);
    g.scale(-f, f);                                  // mirrored, like the player sees himself
    g.drawImage(v.bitmap, 0, 0);
    g.restore();
    if (!v.xy) return;
    const at = i => [ox + v.xy[i][0] * f, oy + v.xy[i][1] * f], t = clamp(w / 170, 2, 5), now = this.tracker.detector.now;
    g.lineCap = 'round';
    const legOf = (a, b) => ([23, 25, 27].includes(a) && [25, 27, 31].includes(b) ? 0 : [24, 26, 28].includes(a) && [26, 28, 32].includes(b) ? 1 : -1);
    for (const edge of [true, false]) for (const [a, b] of BONES) {
      const leg = legOf(a, b);
      g.strokeStyle = edge ? INK : leg < 0 ? '#ece8f0' : LEG[leg];
      g.globalAlpha = !edge && Math.min(v.vis[a], v.vis[b]) < .35 ? .4 : 1;               // MediaPipe is not sure here
      g.lineWidth = edge ? t + 2.5 : t;
      g.beginPath(); g.moveTo(...at(a)); g.lineTo(...at(b)); g.stroke();
    }
    g.globalAlpha = 1;
    const dot = (i, r, col) => { for (const [k, c] of [[r + 1.3, INK], [r, col]]) { g.fillStyle = c; g.beginPath(); g.arc(...at(i), k, 0, 7); g.fill(); } };
    for (const i of [...SHOULDERS, ...HIPS, 13, 14, 15, 16, NOSE]) dot(i, t, '#fff');
    for (const leg of [0, 1]) {
      dot(KNEES[leg], t * 1.7, now[leg].ok[1] ? GOOD : LEG[leg]);
      dot(ANKLES[leg], t * 1.7, now[leg].ok.every(Boolean) ? GOOD : LEG[leg]);
      if (!names || !this.tracker.feet[leg]) continue;
      const [x, y] = at(ANKLES[leg]), side = x >= at(ANKLES[1 - leg])[0] ? 1 : -1;
      write(g, LEG_NAME[leg], x + side * 14, y, 18, LEG[leg], side > 0 ? 'left' : 'right', true);
    }
  }

  graph() {
    const p = pen($('t-graph')), d = this.tracker.detector, need = d.needs()[0], top = 1.3;         // torsos, about 65 cm
    setText($('t-graph').previousElementSibling.querySelector('.limit'), `kick line, ${(need * 50).toFixed(0)} cm`);
    if (!p) return;
    const { g, w, h } = p, y = v => h - 3 - clamp(v, 0, top) / top * (h - 8);
    g.fillStyle = '#15111c';
    g.fillRect(0, 0, w, h);
    const end = d.log.at(-1)?.[0] ?? 0, x = t => (1 - (end - t) / SECONDS) * w, log = d.log.filter(r => end - r[0] < SECONDS);
    for (const e of d.events) if (end - e.t < SECONDS && e.kind !== 'back') { g.fillStyle = e.kind === 'kick' ? '#348452' : '#825c28'; g.fillRect(x(e.t) - 1, 0, 2, h); }
    g.fillStyle = '#7a7086';
    g.fillRect(0, y(need), w, 1.5);
    if (log.length > 2) for (const [leg, col] of [[1, 6], [0, 2]]) {
      g.strokeStyle = LEG[leg];
      g.lineWidth = 2;
      g.lineJoin = 'round';
      g.beginPath();
      log.forEach((r, i) => (i ? g.lineTo(x(r[0]), y(r[col])) : g.moveTo(x(r[0]), y(r[col]))));
      g.stroke();
    }
    for (const e of d.events) if (e.kind === 'kick' && end - e.t < SECONDS - .3) write(g, 'Kick', Math.min(w - 16, x(e.t)), 11, 16, GOOD, 'center', true);
  }

  // The player from the side. The camera only sees the front, MediaPipe works out the depth.
  side() {
    const p = pen($('t-side')), v = this.tracker.view, tr = this.tracker;
    if (!p) return;
    const { g, w, h } = p;
    if (!v?.world || !tr.running) return write(g, 'Waiting for a body', w / 2, h / 2, 18, DIM, 'center');
    const P = v.world, u = Math.min(h / 1.95, w / 1.5), mid = (a, b) => P[a].map((n, i) => (n + P[b][i]) / 2);
    const hip = mid(...HIPS), sho = mid(...SHOULDERS), head = mid(7, 8), foot = Math.max(...ANKLES.map(a => P[a][1])) + .07, cx = w * .42;
    const at = (q, z) => [cx - (q[2] - z) * u, h - 8 + (q[1] - foot) * u];
    g.lineCap = 'round';
    const bone = (a, b, z, col, t) => { g.strokeStyle = col; g.lineWidth = t; g.beginPath(); g.moveTo(...at(a, z)); g.lineTo(...at(b, z)); g.stroke(); };
    g.fillStyle = '#406c3e';
    g.fillRect(0, h - 9, w, 3);
    const kx = cx + RULES.KNEE_FRONT * u;
    g.setLineDash([4, 5]);
    g.strokeStyle = '#968aa0';
    g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(kx, h * .3); g.lineTo(kx, h - 12); g.stroke();
    g.setLineDash([]);
    const size = w < 200 ? 12.5 : 15;
    write(g, 'knee must', kx + 6, h * .34, size, DIM);
    write(g, 'pass this line', kx + 6, h * .34 + size + 1, size, DIM);
    const s = u / 104;
    bone(hip, sho, hip[2], '#e2dce8', 7 * s);
    for (const [a, b] of [[11, 13], [13, 15], [12, 14], [14, 16]]) bone(P[a], P[b], hip[2], '#786e84', 3 * s);
    bone(sho, head, hip[2], '#e2dce8', 4 * s);
    g.fillStyle = '#e2dce8';
    g.beginPath(); g.arc(...at(head, hip[2]), .105 * u, 0, 7); g.fill();
    for (const leg of [1, 0]) {
      const H = P[HIPS[leg]], K = P[KNEES[leg]], A = P[ANKLES[leg]], z = H[2];               // each knee is measured from its own hip
      bone(H, K, z, LEG[leg], 5 * s);
      bone(K, A, z, LEG[leg], 5 * s);
      bone(A, P[ANKLES[leg] + 4], z, LEG[leg], 4 * s);
      g.fillStyle = tr.detector.now[leg].ok[1] ? GOOD : '#fff';
      g.beginPath(); g.arc(...at(K, z), 5.5 * s, 0, 7); g.fill();
    }
  }

  goal() {
    const p = pen($('t-goal'));
    if (p) {
      const { g, w, h } = p, gw = Math.min(w - 26, (h - 12) * GOAL_W / GOAL_H), gh = gw * GOAL_H / GOAL_W, x0 = (w - gw) / 2, y0 = (h - gh) / 2;
      g.strokeStyle = '#3a3044';
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 1; i < 16; i++) { g.moveTo(x0 + gw * i / 16, y0); g.lineTo(x0 + gw * i / 16, y0 + gh); }
      for (let i = 1; i < 6; i++) { g.moveTo(x0, y0 + gh * i / 6); g.lineTo(x0 + gw, y0 + gh * i / 6); }
      g.stroke();
      g.fillStyle = '#406c3e';
      g.fillRect(x0 - 10, y0 + gh, gw + 20, 3);
      g.strokeStyle = '#fff';
      g.lineWidth = 3.5;
      g.lineJoin = 'round';
      g.beginPath(); g.moveTo(x0, y0 + gh); g.lineTo(x0, y0); g.lineTo(x0 + gw, y0); g.lineTo(x0 + gw, y0 + gh); g.stroke();
      this.kicks.forEach((k, i) => {
        const [mx, height] = Game.aimMetres(k), my = height ?? GOAL_H * .3, last = i === this.kicks.length - 1;
        g.globalAlpha = last ? 1 : .3 + .4 * i / this.kicks.length;
        g.fillStyle = LEG[k.leg];
        g.beginPath(); g.arc(x0 + gw * (mx / GOAL_W + .5), y0 + gh * (1 - my / GOAL_H), last ? 7 + 8 * this.flash : 5, 0, 7); g.fill();
        if (last) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
      });
      g.globalAlpha = 1;
    }
    const q = this.kicks.at(-1), el = $('t-kick');
    if (!q || el.dataset.n === String(this.count)) return;
    el.dataset.n = this.count;
    const side = Math.abs(q.aimX) < .2 ? 'middle' : `${q.aimX > 0 ? 'right' : 'left'} ${(Math.abs(q.aimX) * 100).toFixed(0)}%`;
    const high = q.aimY === null ? 'height by the game' : q.aimY < .33 ? 'low' : q.aimY < .67 ? 'middle height' : 'high';
    const b = document.createElement('b');
    b.textContent = `Kick ${this.count}: ${LEG_NAME[q.leg]} leg`;
    b.style.color = LEG[q.leg];
    el.replaceChildren(b, `Aim: ${side}, ${high}\nFoot ${(q.speed / 2).toFixed(1)} m/s, ball ${(speedOf(q.power) * 3.6).toFixed(0)} km/h`);
  }

  // The last 30 seconds as a file with numbers.
  save() {
    const text = this.tracker.report();
    if (!text) return 'Nothing to save yet. Stand in front of the camera first';
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: 'air-penalty-tracking-report.csv' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return 'Report saved. It has only numbers, no pictures';
  }

  // ------------------------------------------------------------------ small panel while playing
  drawMini() {
    const tr = this.tracker, d = tr.detector, kp = this.game.keeper.last;
    const leg = d.now[0].lift >= d.now[1].lift ? 0 : 1, m = d.now[leg], live = this.live;
    $('m-cam').hidden = !live;
    const [msg, col] = !live ? ['Camera off', SOFT] : tr.bodySeen ? STATE[d.state] : ['Nobody in the picture', BAD];
    setText($('m-state'), msg);
    setColor($('m-state'), col);
    setText($('m-leg'), live ? LEG_NAME[leg] : '');
    setColor($('m-leg'), LEG[leg]);
    $('m-rules').parentElement.hidden = !live;
    if (live) {
      this.picture($('m-cam'));
      const list = rows(d.needs()[0], d.least);
      [...$('m-rules').rows].forEach((row, i) => {
        const [, key, unit, need, bigger, fmt] = list[i], v = Math.max(0, m[key] * unit);
        setText(row.cells[1], `${fmt(v).split(' ')[0]}${bigger ? ' / ' : ', max '}${fmt(need)}`);
        row.cells[1].className = m.ok[i] && tr.bodySeen ? 'yes' : 'no';
      });
    }
    setText($('m-speed'), (live ? `camera ${tr.fps.toFixed(0)}/s, tracking ${tr.ms.toFixed(0)} ms, ` : '') + `game ${this.gameFps.toFixed(0)} fps`);
    const line = $('keeperline'), show = this.game.keeperOn && kp && this.game.state === 'play';
    line.hidden = !show;
    if (show) setText(line, `Keeper: reacted in ${kp.react.toFixed(2)} s, could reach ${kp.reach.toFixed(1)} m, needed ${kp.need.toFixed(1)} m${kp.fooled ? ', went the wrong way' : ''}`);
  }
}
