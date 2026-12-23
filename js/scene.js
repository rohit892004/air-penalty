// scene.js - draws the stadium, crowd, goal, goalkeeper, ball, targets and labels on one canvas.
//
// Everything is placed as if the screen were 1280 x 720 (see pitch.js). On a tall phone screen
// the same scene gets more roof above and more grass below.

import { BALL_R, CX, GOAL_H, GOAL_W, GOAL_Z, clamp, easeOutBack, goalXY, pt, scale } from './pitch.js';
import { SAD, THUMB } from './game.js';
import { KEEPER_Z } from './keeper.js';

const FILES = ['stadium-wide', 'stadium-tall', 'crowd-a', 'crowd-b', 'ball', 'icons'];
const WIDE = { x0: -320, x1: 1600, y0: -70, y1: 830 };           // the part of the scene each picture shows
const TALL = { x0: 110, x1: 1170, y0: -640, y1: 1660 };
const CROWD = { x0: -320, x1: 1600, y0: 176, y1: 412 };
const BALL_CELL = 168, BALL_COLS = 6, BALL_FRAMES = 36, ICON_CELL = 288, ICON_COLS = 8;

const WHITE = '#fff';
const TIMER = ['rgb(16,84,214)', 'rgb(58,26,190)', 'rgb(6,142,92)', 'rgb(224,92,12)', 'rgb(230,140,10)'];
const GLOW = { red: [226, 28, 44], gold: [236, 150, 16], save: [96, 132, 8] };
const PAPER = ['#ffb81c', '#ff4e4e', '#46b8ff', '#3ae28e', '#ff96ec'];
const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

const newCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });

export class Scene {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.pic = {};
    this.confetti = [];
    this.clock = 0;
  }

  async load(progress = () => {}) {
    let done = 0;
    const one = async name => {
      const im = new Image();
      im.src = new URL(`../assets/img/${name}.webp`, import.meta.url).href;
      await im.decode();
      this.pic[name] = im;
      progress(++done / FILES.length);
    };
    await Promise.all([...FILES.map(one), document.fonts.load(`800 italic 40px ${FONT}`), document.fonts.load(`700 40px ${FONT}`)]);
    this.glow = Object.fromEntries(Object.entries(GLOW).map(([k, c]) => [k, glowBlob(c)]));
    this.resize();
  }

  // ------------------------------------------------------------------ size
  resize() {
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
    const dense = Math.min(devicePixelRatio || 1, 2, Math.sqrt(2.3e6 / (w * h)));     // sharp, but never more than full HD
    const tall = w / h < 1000 / 720;
    const s = tall ? Math.max(w / 1000, h / 2290) : Math.max(h / 720, w / 1900);      // page points per scene point
    const W = w / s, H = h / s;
    const y0 = tall ? clamp(-(H - 720) * .38, TALL.y0, TALL.y1 - H) : (720 - H) * .7;
    this.view = { s, W, H, x0: CX - W / 2, y0, tall, k: s * dense };
    this.canvas.width = Math.round(w * dense);
    this.canvas.height = Math.round(h * dense);
    if (this.pic.icons) this.build();
  }

  // Page position -> place on the goal, in metres.
  toGoal(px, py) {
    const box = this.canvas.getBoundingClientRect(), v = this.view;
    return goalXY((px - box.left) / v.s + v.x0, (py - box.top) / v.s + v.y0);
  }

  // Scene position -> page position.
  toPage(x, y) { const v = this.view; return [(x - v.x0) * v.s, (y - v.y0) * v.s]; }

  // Things that never change are drawn once, on strips as wide as the screen.
  build() {
    const v = this.view, inWide = v.x0 >= WIDE.x0 && v.y0 >= WIDE.y0 && v.y0 + v.H <= WIDE.y1;
    const strip = (y0, y1, paint) => {
      const top = Math.floor((y0 - v.y0) * v.k), c = newCanvas(this.canvas.width, (y1 - y0) * v.k + 2), g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.setTransform(v.k, 0, 0, v.k, -v.x0 * v.k, -v.y0 * v.k - top);
      paint(g);
      return { c, top };
    };
    const whole = (g, im, r) => g.drawImage(im, r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    this.back = strip(v.y0, v.y0 + v.H, g => whole(g, this.pic[inWide ? 'stadium-wide' : 'stadium-tall'], inWide ? WIDE : TALL));
    this.crowd = ['crowd-a', 'crowd-b'].map(n => strip(CROWD.y0, CROWD.y1, g => whole(g, this.pic[n], CROWD)));
    const [, top] = pt(0, GOAL_H + .3, GOAL_Z), [, low] = pt(0, -.15, GOAL_Z);
    this.netSides = strip(top, low, g => netLines(g, NET.sides, .33));
    this.netStill = strip(top, low, g => { netLines(g, NET.sides, .33); netLines(g, [NET.back], .46); });
    this.frame = strip(top, low, goalFrame);
  }

  paste({ c, top }, dy = 0) {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.drawImage(c, 0, top + dy);
    this.sceneUnits();
  }

  sceneUnits() { const v = this.view; this.ctx.setTransform(v.k, 0, 0, v.k, -v.x0 * v.k, -v.y0 * v.k); }

  // ------------------------------------------------------------------ one picture of the game
  // outline: the player's shape or null. mirror: show it big in the goal (start screen). debug: draw the helper lines.
  draw(game, dt, { outline = null, mirror = false, debug = false, seen = 0 } = {}) {
    const g = this.ctx, b = game.ball;
    this.clock += dt;
    g.globalAlpha = 1;
    this.paste(this.back);
    this.crowd.forEach((layer, i) => {
      const hop = Math.abs(Math.sin(this.clock * 9.5 + i * 1.7)) * 7 * game.excite + Math.sin(this.clock * 1.6 + i * 2) * .7;
      this.paste(layer, -hop * this.view.k);
    });
    if (game.netHit) {
      const [x, y, t] = game.netHit;
      this.paste(this.netSides);
      netLines(g, [bulge(x, y, Math.exp(-5.5 * t) * Math.cos(17 * t))], .46);
    } else this.paste(this.netStill);

    if (game.state === 'start') {
      this.paste(this.frame);
      if (mirror && outline) this.player(outline, CX, pt(0, 0, GOAL_Z)[1] + 6, 285, seen);
      else if (game.keeperOn && !mirror) game.keeper.draw(g);
      return;
    }
    const behind = b.p[2] > GOAL_Z + .02;
    if (behind && b.t > .06) this.ball(game);
    for (const t of game.targets) this.target(t);
    if (behind && b.t <= .06) this.ball(game);                    // moment of impact: the ball covers the target
    this.paste(this.frame);
    let front = !behind && game.state !== 'end';
    if (front && game.keeperOn && b.p[2] > KEEPER_Z) { this.ball(game); front = false; }
    if (game.keeperOn) game.keeper.draw(g);
    if (front) {
      this.ball(game);
      if (b.state === 'held') game.keeper.draw(g, true);          // his fingers are in front of the ball
    }
    for (const t of game.targets) if (t.state === 'missed') this.missed(t);
    for (const p of game.pops) this.pop(p);
    if (debug && game.state !== 'end') this.helpers(game);

    // the player sees himself: small in the corner, or big on the grass of a tall screen
    const v = this.view, low = v.y0 + v.H, big = low > 1060;
    if (outline && game.state !== 'end' && !(debug && big)) this.player(outline, big ? CX : v.x0 + v.W - 130, low - (big ? 60 : 16), big ? Math.min(560, low - 830) : 150, .92);
    if (game.state === 'count') this.countdown(game.t);
    else if (game.state === 'play' && game.t < .8) this.words('KICK!', CX, 350, 190, { big: true, alpha: Math.min(1, (.8 - game.t) / .3), shadow: 6 });
    if (game.state === 'end') this.dim(Math.min(.8, game.t * 2.4));
    this.paper(dt);
  }

  dim(a) {
    const v = this.view;
    this.ctx.fillStyle = `rgba(12,8,18,${a})`;
    this.ctx.fillRect(v.x0, v.y0, v.W, v.H);
  }

  countdown(t) {
    const f = t / .85, n = 3 - Math.floor(f), p = f % 1;
    if (n < 1) return;
    this.dim(.35);
    this.words(String(n), CX, 372, 250 + 70 * (1 - Math.min(1, p * 4)), { big: true, alpha: Math.min(1, (1 - p) * 4), shadow: 7 });
  }

  // ------------------------------------------------------------------ parts
  words(text, x, y, size, { big = false, color = WHITE, alpha = 1, shadow = 0, align = 'center' } = {}) {
    if (alpha <= 0) return;
    const g = this.ctx;
    g.font = big ? `800 italic ${size}px ${FONT}` : `700 ${size}px ${FONT}`;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.globalAlpha = alpha;
    if (shadow) { g.fillStyle = 'rgba(12,8,16,.62)'; g.fillText(text, x + shadow, y + shadow); }
    g.fillStyle = color;
    g.fillText(text, x, y);
    g.globalAlpha = 1;
  }

  cell(im, i, cols, size, x, y, w, alpha = 1) {
    if (alpha <= 0 || w <= 0) return;
    const g = this.ctx;
    g.globalAlpha = alpha;
    g.imageSmoothingQuality = 'medium';
    g.drawImage(im, i % cols * size, Math.floor(i / cols) * size, size, size, x - w / 2, y - w / 2, w, w);
    g.globalAlpha = 1;
  }

  icon(i, x, y, w, alpha) { this.cell(this.pic.icons, i, ICON_COLS, ICON_CELL, x, y, w, alpha); }

  player(outline, x, bottom, height, alpha) {
    if (alpha <= 0) return;
    const g = this.ctx, w = Math.min(outline.width * height / outline.height, height * 1.3);
    g.globalAlpha = alpha;
    g.imageSmoothingQuality = 'medium';
    g.drawImage(outline, x - w / 2, bottom - height, w, height);
    g.globalAlpha = 1;
  }

  target(t) {
    const g = this.ctx, size = t.r * 2 * scale(GOAL_Z) / .72;      // the splash fills about 72% of its picture
    let [x, y] = pt(t.x, t.y, GOAL_Z);
    if (t.state === 'hit') return this.icon(THUMB, x, y, size * (.55 + .53 * easeOutBack(t.stateT / .2)), clamp((1 - t.stateT) / .25, 0, 1));
    if (t.state !== 'live') return this.icon(SAD, x, y, size * (.8 + .2 * easeOutBack(t.stateT / .2)), clamp((.85 - t.stateT) / .25, 0, 1));
    const pop = easeOutBack(t.age / .28);
    y += Math.sin(t.age * 2.6 + t.x) * 2.5;
    this.icon(t.icon, x, y, size * pop);
    if (t.age < .12) return;
    // the curved bar under it shrinks as time runs out
    const r = size * 1.06 * Math.min(1, pop) / 2, a0 = 142 * Math.PI / 180, a1 = 38 * Math.PI / 180;
    const arc = (from, to, wide, col) => {
      g.strokeStyle = col;
      g.lineWidth = wide * r;
      g.beginPath();
      g.arc(x, y, .87 * r, a0 + (a1 - a0) * from, a0 + (a1 - a0) * to, true);
      g.stroke();
    };
    g.lineCap = 'butt';
    arc(0, 1, .14, '#fafafa');
    const f = Math.max(0, t.left / t.life);
    if (f > .01) arc(.015, .015 + .97 * f, .09, TIMER[t.colour]);
  }

  missed(t) {
    const [x, y] = pt(t.x, t.y, GOAL_Z), up = y - t.r * 2 * scale(GOAL_Z) / .72 * .6, a = Math.min(1, (.85 - t.stateT) / .25);
    if (a <= 0) return;
    this.blob('red', x, up, 150, a * .75);
    this.words('MISSED', x, up, 34, { big: true, alpha: a, shadow: 2 });
  }

  pop({ x, y, text, t, kind }) {
    const [px, py] = pt(x, y + 1.35 * (1 - Math.exp(-2.4 * t)), GOAL_Z), a = clamp(Math.min(t / .1, (1.25 - t) / .35), 0, 1);
    const word = text.length > 4;                                  // "SAVED!" is bigger than "+13"
    this.blob(kind, px, py, (word ? 250 : 104) * easeOutBack(t / .22), a);
    this.words(text, px, py, word ? 58 : 42, { big: true, alpha: a, shadow: word ? 3 : 0 });
  }

  blob(kind, x, y, w, alpha) {
    if (w <= 0) return;
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(this.glow[kind], x - w / 2, y - w / 2, w, w);
    this.ctx.globalAlpha = 1;
  }

  ball(game) {
    const g = this.ctx, b = game.ball;
    let [x, y, z] = b.p, grow = 1;
    if (b.trail.length > 2) this.trail(b);
    if (b.state === 'ready') {
      grow = easeOutBack(b.t / .22);
      if (grow < .05) return;
      y = BALL_R * grow;
    }
    const [px, py] = pt(x, y, z), r = BALL_R * scale(z) * grow, [sx, sy] = pt(x, 0, z);
    const h = Math.max(0, 1 - (y - BALL_R) / 2.2);                 // shadow on the grass
    if (h > 0 && b.state !== 'held' && (z < GOAL_Z || b.inside)) {
      const w = r * 2.1 * (1.25 - .25 * h);
      g.fillStyle = `rgba(10,34,14,${.41 * h})`;
      g.beginPath();
      g.ellipse(sx, sy, w / 2, w * .135, 0, 0, 7);
      g.fill();
    }
    const turn = ((Math.floor(b.spin / (2 * Math.PI) * BALL_FRAMES) % BALL_FRAMES) + BALL_FRAMES) % BALL_FRAMES;
    const a = b.state !== 'loose' && b.state !== 'held' || b.t < .5 ? 1 : 1 - (b.t - .5) / .12;
    this.cell(this.pic.ball, turn, BALL_COLS, BALL_CELL, px, py, r * 2, clamp(a, 0, 1));
  }

  trail(b) {
    const now = b.state === 'fly' ? b.t : b.t + b.time;
    let P = b.trail.map(([x, y, z, t]) => [...pt(x, y, z), BALL_R * scale(z), Math.max(0, 1 - (now - t) / .34)]);
    if (b.state === 'fly') P = P.slice(0, -1);
    const n = P.length;
    if (n < 3) return;
    const side = [[], []], g = this.ctx, [ax, ay] = P[0], dx = P[n - 1][0] - ax, dy = P[n - 1][1] - ay, long = dx * dx + dy * dy;
    if (long < 4) return;
    const fade = g.createLinearGradient(ax, ay, P[n - 1][0], P[n - 1][1]);
    let last = 0;
    P.forEach(([x, y, r, f], i) => {
      const p = P[Math.max(0, i - 1)], q = P[Math.min(n - 1, i + 1)], len = Math.hypot(q[0] - p[0], q[1] - p[1]) + 1e-6;
      const w = r * .66 * (.12 + .88 * i / (n - 1)) * f ** .4, nx = -(q[1] - p[1]) / len * w, ny = (q[0] - p[0]) / len * w;
      side[0].push([x + nx, y + ny]);
      side[1].unshift([x - nx, y - ny]);
      last = clamp(((x - ax) * dx + (y - ay) * dy) / long, last, 1);
      fade.addColorStop(last, `rgba(255,255,255,${.95 * Math.min(1, f * 1.7)})`);
    });
    g.fillStyle = fade;
    g.beginPath();
    [...side[0], ...side[1]].forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.fill();
  }

  // ------------------------------------------------------------------ a prize was won
  party() {
    const R = (a, b) => a + (b - a) * Math.random();
    this.confetti = Array.from({ length: 150 }, () => ({ x: Math.random(), y: R(-700, -10), vx: R(-30, 30), vy: R(150, 300), col: PAPER[Math.floor(R(0, 5))], turn: R(0, 6), size: R(7, 13) }));
  }

  paper(dt) {
    const g = this.ctx, v = this.view;
    for (const c of this.confetti) {
      c.x += (c.vx + Math.sin(this.clock * 3 + c.turn) * 40) * dt / v.W;
      c.y += c.vy * dt;
      c.turn += dt * 4;
      const h = Math.abs(Math.cos(c.turn)) * c.size + 2;
      g.fillStyle = c.col;
      g.fillRect(v.x0 + c.x * v.W, v.y0 + c.y - h / 2, c.size, h);
    }
    if (this.confetti.length) this.confetti = this.confetti.filter(c => c.y < v.H + 20);
  }

  // ------------------------------------------------------------------ debug while playing
  ring(x, y, r, col, z = GOAL_Z) {
    const g = this.ctx;
    g.strokeStyle = col;
    g.lineWidth = 1.4;
    g.beginPath();
    for (let a = 0; a <= 72; a++) {
      const p = pt(x + r * Math.cos(a * Math.PI / 36), Math.max(0, y + r * Math.sin(a * Math.PI / 36)), z);
      if (a) g.lineTo(...p); else g.moveTo(...p);
    }
    g.stroke();
  }

  helpers(game) {
    const g = this.ctx, kp = game.keeper, lime = 'rgb(214,246,96)', aim = 'rgb(255,214,120)';
    const line = (a, b, col, w = 1.6) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); };
    const circle = (c, r, col) => { g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); g.arc(c[0], c[1], r, 0, 7); g.stroke(); };
    for (const t of game.targets) {
      if (t.state !== 'live') continue;
      this.ring(t.x, t.y, t.r + .10, WHITE);
      const low = t.y - 1.36 * t.r < .15;                          // no room under it: write above
      this.words(`${t.points()} points, ${t.left.toFixed(1)} s`, ...pt(t.x, low ? t.y + t.r + .24 : t.y - 1.36 * t.r - .13, GOAL_Z), 22, { shadow: 2 });
    }
    if (game.keeperOn && kp.state === 'set') {
      const r = kp.reach(.43);                                     // for a relaxed kick
      this.ring(kp.x, .95, r, lime, KEEPER_Z);
      this.words('his reach', ...pt(kp.x, .95 + r + .11, KEEPER_Z), 21, { color: 'rgb(226,250,112)', shadow: 2 });
    } else if (game.keeperOn && kp.last && (kp.state === 'dive' || kp.state === 'fall')) {
      const hands = pt(...kp.last.hands, KEEPER_Z);
      line(pt(kp.x0, .95, KEEPER_Z), hands, lime);
      circle(hands, 6, lime);
      circle(pt(...kp.last.ball, KEEPER_Z), 6, WHITE);
    }
    const q = game.lastShot;
    if (q && q.age < 1.6) {
      const a = pt(...q.raw, GOAL_Z);
      line([a[0] - 9, a[1] - 9], [a[0] + 9, a[1] + 9], aim, 3);
      line([a[0] - 9, a[1] + 9], [a[0] + 9, a[1] - 9], aim, 3);
      line(a, pt(...q.goal, GOAL_Z), aim);
      this.words('your aim', a[0], a[1] - 22, 22, { color: aim, shadow: 2 });
    }
  }
}

// ---------------------------------------------------------------------- the net
// Made of real 3D points, so it can bulge when the ball hits it.
const grid = (rows, cols, at) => Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => at(c / (cols - 1), r / (rows - 1))));
const NET = {
  back: grid(17, 46, (u, v) => [(u - .5) * GOAL_W * .97, 2.30 * (1 - v), GOAL_Z + .9 + 1.15 * v]),
  sides: [
    ...[-1, 1].map(s => grid(17, 9, (d, v) => [s * GOAL_W / 2 * (1 - .03 * d), (GOAL_H - .14 * d) * (1 - v), GOAL_Z + d * (.9 + 1.15 * v)])),
    grid(5, 46, (u, d) => [(u - .5) * GOAL_W * (1 - .03 * d), GOAL_H - .14 * d, GOAL_Z + .9 * d]),
  ],
};

function bulge(x, y, power) {
  return NET.back.map(row => row.map(([px, py, pz]) => {
    const dx = px - x, dy = py - y, w = Math.exp(-(dx * dx + dy * dy) / .9) * power;
    return [px - dx * w * .55, py - dy * w * .55 + .10 * w, pz + w * .9];
  }));
}

function netLines(g, grids, alpha) {
  g.strokeStyle = `rgba(246,240,246,${alpha})`;
  g.lineWidth = 1;
  g.lineJoin = 'round';
  g.beginPath();
  for (const rows of grids) {
    const P = rows.map(r => r.map(p => pt(...p)));
    for (const r of P) r.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
    for (let c = 0; c < P[0].length; c++) P.forEach((r, i) => (i ? g.lineTo(r[c][0], r[c][1]) : g.moveTo(r[c][0], r[c][1])));
  }
  g.stroke();
}

function goalFrame(g) {
  const r = .075, hw = GOAL_W / 2 + r;
  for (const x of [-hw, hw]) {
    const [xa, ya] = pt(x - r, GOAL_H + 2 * r, GOAL_Z), [xb, yb] = pt(x + r, 0, GOAL_Z), c = g.createLinearGradient(xa, 0, xb, 0);
    c.addColorStop(0, 'rgb(250,250,253)'); c.addColorStop(.55, 'rgb(250,250,253)'); c.addColorStop(1, 'rgb(180,178,206)');
    g.fillStyle = c;
    g.fillRect(xa, ya, xb - xa, yb - ya);
  }
  const [xa, ya] = pt(-hw - r, GOAL_H + 2 * r, GOAL_Z), [xb, yb] = pt(hw + r, GOAL_H, GOAL_Z), c = g.createLinearGradient(0, ya, 0, yb);
  c.addColorStop(0, 'rgb(252,252,255)'); c.addColorStop(.5, 'rgb(252,252,255)'); c.addColorStop(1, 'rgb(178,174,207)');
  g.fillStyle = c;
  g.fillRect(xa, ya, xb - xa, yb - ya);
}

function glowBlob([r, gr, b], n = 128) {
  const c = newCanvas(n, n), g = c.getContext('2d'), im = g.createImageData(n, n);
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i += 4) {
    const d = Math.hypot(x - n / 2 + .5, y - n / 2 + .5) / (n / 2);
    im.data.set([r, gr, b, clamp(1 - d, 0, 1) ** 1.7 * 235], i);
  }
  g.putImageData(im, 0, 0);
  return c;
}
