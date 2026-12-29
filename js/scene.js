// scene.js - draws the stadium, crowd, goal, goalkeeper, ball, targets and labels on one canvas.
//
// Everything is placed as if the screen were 1280 x 720 (see pitch.js). On a tall phone screen
// the same scene gets more roof above and more grass below.
//
// With music it is night in the stadium: lamps, crowd, goal and the board behind the goal move with the beat. See show().

import { BALL_R, CX, GOAL_H, GOAL_W, GOAL_Z, SPOT_Z, clamp, easeOutBack, goalXY, pt, scale } from './pitch.js';
import { SAD, THUMB } from './game.js';
import { KEEPER_Z } from './keeper.js';
import { BOARD_Z } from './ball.js';
import { NEED } from './beat.js';

const FILES = ['stadium-wide', 'stadium-tall', 'crowd-a', 'crowd-b', 'ball', 'icons'];
const WIDE = { x0: -320, x1: 1600, y0: -70, y1: 830 };           // the part of the scene each picture shows
const TALL = { x0: 110, x1: 1170, y0: -640, y1: 1660 };
const CROWD = { x0: -320, x1: 1600, y0: 176, y1: 412 };
const BALL_CELL = 168, BALL_COLS = 6, BALL_FRAMES = 36, ICON_CELL = 288, ICON_COLS = 8;

const WHITE = '#fff';
const TIMER = ['rgb(16,84,214)', 'rgb(58,26,190)', 'rgb(6,142,92)', 'rgb(224,92,12)', 'rgb(230,140,10)'];
const GLOW = { red: [226, 28, 44], gold: [236, 150, 16], save: [96, 132, 8] };
const SPLASH = ['#3f86ff', '#7d4dff', '#1fd08a', '#ff7a2b', '#ffc21f'];       // the colours of the targets, for the sparks
// ------------------------------------------------------------------ the show
const LIGHTS = { overdrive: ['255,45,75', '56,128,255'], hyperspeed: ['0,240,190', '122,96,255'], neon: ['255,46,136', '34,211,255'], drift: ['140,77,255', '255,43,78'] };     // two colours for every song
const ROW = ['255,255,255', '70,214,255', '255,84,190', '255,196,40'];                  // the goal and the ring glow in the colour of the multiplier
const WORD = { perfect: '#8ff4ff', great: '#9dff9a', good: '#ffd873', early: '#d2c8d8' };
const POWER = { calm: .55, groove: .8, rest: .4, drop: 1, final: 1, run: .8, sprint: 1 };                    // how much light in each part of a song
const LAMPS = [75, 222, 375, 887, 1041, 1187], LAMP_Y = 142, BOARD = { y0: 414, y1: 503 }, COLUMNS = 22;
const NIGHT = 'rgb(108,100,172)', NIGHT_GRASS = 'rgb(168,190,182)', GRASS_Y = 504;                // the stands are dark, the floodlights shine on the grass
const BITS = ['#3f8f35', '#5bb04a', '#2f6f2a', '#7a5a34'];
const PAPER = ['#ffb81c', '#ff4e4e', '#46b8ff', '#3ae28e', '#ff96ec'];
const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

const newCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });

export class Scene {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.pic = {};
    this.confetti = [];
    this.sparks = [];
    this.clock = 0;
    this.sharp = 2.3e6;                           // points of the picture, at most: full HD
    this.rich = 2;                                // for a slow computer: 1 without light beams, 0 also with a crowd that sits still
    this.dark = 0;                                // 0 day .. 1 night
    this.looks = {};                              // the stadium by day and by night, see look()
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
    this.beams = Object.fromEntries(Object.values(LIGHTS).flat().map(c => [c, beam(c)]));
    this.floor = Object.fromEntries(Object.values(LIGHTS).flat().map(c => [c, glowBlob(c.split(',').map(Number))]));
    this.resize();
  }

  // ------------------------------------------------------------------ size
  resize() {
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
    const dense = Math.min(devicePixelRatio || 1, 2, Math.sqrt(this.sharp / (w * h)));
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
  strip(y0, y1, paint, alpha = true) {
    const v = this.view, top = Math.floor((y0 - v.y0) * v.k), c = newCanvas(this.canvas.width, (y1 - y0) * v.k + 2), g = c.getContext('2d', { alpha });
    g.imageSmoothingQuality = 'high';
    g.setTransform(v.k, 0, 0, v.k, -v.x0 * v.k, -v.y0 * v.k - top);
    paint(g);
    return { c, top };
  }

  build() {
    const [, top] = pt(0, GOAL_H + .3, GOAL_Z), [, low] = pt(0, -.15, GOAL_Z);
    this.netSides = this.strip(top, low, g => netLines(g, NET.sides, .33));
    this.netStill = this.strip(top, low, g => { netLines(g, NET.sides, .33); netLines(g, [NET.back], .46); });
    this.frame = this.strip(top, low, goalFrame);
    this.looks = {};
  }

  // The stadium: all: with the crowd that sits, band: the stands without crowd, crowd: two groups of people that can hop
  look(night) {
    return (this.looks[night ? 'night' : 'day'] ??= (() => {
      const v = this.view, inWide = v.x0 >= WIDE.x0 && v.y0 >= WIDE.y0 && v.y0 + v.H <= WIDE.y1;
      const whole = (g, im, r) => g.drawImage(im, r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
      const tint = (g, only) => {
        if (!night) return;
        if (only) {                                                // just the people, not the air between them
          g.globalCompositeOperation = 'source-atop';
          g.fillStyle = 'rgba(20,12,60,.5)';
          g.fillRect(v.x0, v.y0, v.W, v.H);
        } else {
          g.globalCompositeOperation = 'multiply';
          g.fillStyle = NIGHT; g.fillRect(v.x0, v.y0, v.W, GRASS_Y - v.y0);
          g.fillStyle = NIGHT_GRASS; g.fillRect(v.x0, GRASS_Y, v.W, v.y0 + v.H - GRASS_Y);
          const pool = g.createRadialGradient(0, 0, 0, 0, 0, 1);   // brighter between ball and goal
          pool.addColorStop(0, 'rgba(226,255,214,.26)'); pool.addColorStop(.55, 'rgba(210,255,210,.11)'); pool.addColorStop(1, 'rgba(200,255,200,0)');
          g.save();
          g.globalCompositeOperation = 'lighter';
          g.fillStyle = pool;
          g.translate(CX, 600); g.scale(800, 240); g.fillRect(-1, -.4, 2, 1.4);
          g.restore();
        }
        g.globalCompositeOperation = 'source-over';
      };
      const stands = g => { whole(g, this.pic[inWide ? 'stadium-wide' : 'stadium-tall'], inWide ? WIDE : TALL); tint(g); };
      const crowd = ['crowd-a', 'crowd-b'].map(n => this.strip(CROWD.y0, CROWD.y1, g => { whole(g, this.pic[n], CROWD); tint(g, true); }));
      const all = this.strip(v.y0, v.y0 + v.H, g => {
        stands(g);
        g.setTransform(1, 0, 0, 1, 0, 0);
        for (const layer of crowd) g.drawImage(layer.c, 0, layer.top);
      }, false);
      return { all, crowd, band: this.strip(CROWD.y0 - 12, CROWD.y1, stands, false) };
    })());
  }

  paste({ c, top }, dy = 0) {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.drawImage(c, 0, top + dy);
    this.sceneUnits();
  }

  // The goal posts are thin, so only their part of the strip is copied.
  posts() {
    const v = this.view, { c, top } = this.frame, g = this.ctx, hw = GOAL_W / 2 + .19;
    const cut = (x0, y0, x1, y1) => {
      const [ax, ay] = pt(x0, y0, GOAL_Z), [bx, by] = pt(x1, y1, GOAL_Z);
      const x = Math.max(0, Math.floor((ax - v.x0) * v.k)), y = Math.max(0, Math.floor((ay - v.y0) * v.k) - top);
      const w = Math.min(c.width, Math.ceil((bx - v.x0) * v.k)) - x, h = Math.min(c.height, Math.ceil((by - v.y0) * v.k) - top) - y;
      if (w > 0 && h > 0) g.drawImage(c, x, y, w, h, x, y + top, w, h);
    };
    g.setTransform(1, 0, 0, 1, 0, 0);
    cut(-hw, GOAL_H + .18, hw, GOAL_H - .03);
    for (const x of [-hw, hw - .23]) cut(x, GOAL_H - .03, x + .23, -.02);
    this.sceneUnits();
  }

  sceneUnits() { const v = this.view; this.ctx.setTransform(v.k, 0, 0, v.k, -v.x0 * v.k, -v.y0 * v.k); }

  // ------------------------------------------------------------------ one picture of the game
  // outline: the player's shape or null. mirror: the camera picture stands in the goal (start screen). debug: draw the helper lines.
  // bars: how loud the music is, 0..1 from low to high. still: less movement, for people who set that on their computer.
  draw(game, dt, { outline = null, mirror = false, debug = false, bars = null, still = false } = {}) {
    const g = this.ctx, beat = game.beat, show = beat ? this.rhythm(beat, still) : null;
    this.clock += dt;
    g.globalAlpha = 1;
    this.dark = clamp(this.dark + (beat ? 1 : -1) * dt / .7, 0, 1);
    const look = this.look(this.dark > .5), hop = !beat ? 7 * game.excite : this.rich ? show.hop : 0;
    this.paste(look.all);
    if (hop > .25) {                                              // somebody moves: the stands without people, then the people
      this.paste(look.band);
      look.crowd.forEach((layer, i) => this.paste(layer, -(beat ? Math.abs(Math.sin(Math.PI * (show.beat + i / 2))) : Math.abs(Math.sin(this.clock * 9.5 + i * 1.7))) * hop * this.view.k));
    }
    if (this.dark > 0 && this.dark < 1) this.dim(1 - Math.abs(this.dark * 2 - 1));                // the lamps go off for a moment
    if (show) this.show(show, bars);
    if (game.netHit) {
      const [x, y, t, strong] = game.netHit;
      this.paste(this.netSides);
      netLines(g, [bulge(x, y, strong * Math.exp(-4.4 * t) * Math.cos(15 * t))], .46);
    } else this.paste(this.netStill);

    if (game.state === 'start') {
      this.posts();
      if (game.keeperOn && !mirror) game.keeper.draw(g);
      return;
    }
    const balls = game.state === 'end' ? [] : [...game.balls, game.ball], z = b => b.p[2], behind = balls.filter(b => z(b) > GOAL_Z + .02);
    for (const b of behind) if (b.t > .06) this.ball(b);
    const next = beat && game.targets.filter(t => t.state === 'live' && !t.locked).sort((a, b) => a.note.t - b.note.t)[0];
    for (const t of game.targets) if (t !== next) this.target(t, beat, false);
    if (next) this.target(next, beat, true);
    for (const b of behind) if (b.t <= .06) this.ball(b);         // moment of impact: the ball covers the target
    this.posts();
    if (show) this.goalLight(show);
    for (const b of balls) if (z(b) > KEEPER_Z && z(b) <= GOAL_Z + .02) this.ball(b);
    if (game.keeperOn) game.keeper.draw(g);
    for (const b of balls) {
      if (z(b) > KEEPER_Z) continue;
      this.ball(b);
      if (b.state === 'held') game.keeper.draw(g, true);          // his fingers are in front of the ball
    }
    if (game.strike && game.strike !== this.struck) this.bits(this.struck = game.strike);
    for (const t of game.targets) if (t.state === 'missed') this.missed(t);
    for (const s of game.sparks.splice(0)) this.burst(s, !!beat && !still);
    this.flying(dt);
    for (const p of game.pops) if (p.sub) this.cheer(p); else this.pop(p);
    if (debug && game.state !== 'end') this.helpers(game);

    // the player sees himself: small in the corner, or big on the grass of a tall screen
    const v = this.view, low = v.y0 + v.H, big = low > 1060;
    if (outline && game.state !== 'end' && !(debug && big)) this.player(outline, big ? CX : v.x0 + v.W - 130, low - (big ? 60 : 16), big ? Math.min(560, low - 830) : 150, .92);
    if (beat && game.state === 'play') this.gauge(beat);
    if (game.state === 'count' && !game.waiting) { if (beat) this.countBeats(beat); else this.countdown(game.t); }
    else if (game.state === 'play' && game.t < .8) this.words('KICK!', CX, 350, 190, { big: true, alpha: Math.min(1, (.8 - game.t) / .3), shadow: 6 });
    if (game.state === 'end') this.dim(Math.min(.8, game.t * 2.4));
    this.paper(dt);
  }

  // ------------------------------------------------------------------ the show: everything that moves with the music
  // What the lights do now. pulse: 1 on the beat, then quickly less.
  rhythm(beat, still) {
    const at = beat.beat, part = beat.part, first = beat.song.parts.find(p => ['drop', 'final', 'sprint'].includes(p[1]) && at >= p[0] * 4 && at < p[0] * 4 + 1);
    const over = at > beat.song.bars * 4, wait = at < 0 ? .45 : 1, f = at - Math.floor(at), power = over ? Math.max(0, 1 - (at - beat.song.bars * 4) / 8) : POWER[part] * wait;
    return { beat: still ? 0 : at, part, still, power, pulse: still ? .4 : Math.exp(-3.4 * f), colours: LIGHTS[beat.song.id] ?? LIGHTS.neon, mult: beat.mult,
      hop: still ? 0 : (2 + 2.2 * beat.mult) * Math.min(1, power + .2), flash: first && !still ? Math.exp(-4.5 * (at - first[0] * 4)) : 0 };
  }

  show({ beat, pulse, power, colours, flash, still }, bars) {
    const g = this.ctx, v = this.view;
    g.globalCompositeOperation = 'lighter';
    if (bars && !still) this.board(bars, colours, power);
    if (this.rich > 1 && power > .02) {                            // the grass takes the colour of the lamps
      g.globalAlpha = power * (.05 + .20 * pulse);
      g.drawImage(this.floor[colours[Math.floor(beat / 4) & 1]], CX - 760, 480, 1520, 230);
    }
    if (this.rich > 1 && power > .02) {
      const slow = Math.sin(beat * Math.PI / 8), turn = Math.floor(beat / 4);
      LAMPS.forEach((x, i) => {
        const out = Math.sign(x - CX), swing = still ? 0 : Math.sin(beat * Math.PI / 4 + i * 1.05) * .30, on = power > .6 || (i + turn) % 2 === 0;
        if (!on || x < v.x0 - 60 || x > v.x0 + v.W + 60) return;
        const im = this.beams[colours[(i + turn) % 2]], a = -out * (.42 + .1 * slow) + swing, c = Math.cos(a) * v.k, s = Math.sin(a) * v.k;
        g.globalAlpha = power * (.34 + .66 * pulse);
        g.setTransform(c, s, -s, c, (x - v.x0) * v.k, (LAMP_Y - v.y0) * v.k);
        g.drawImage(im, -150, 0, 300, 470);
      });
      this.sceneUnits();
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    if (flash > .03) { g.fillStyle = `rgba(255,255,255,${.38 * flash})`; g.fillRect(v.x0, v.y0, v.W, v.H); }
  }

  // The dark board behind the goal shows the music, low tones in the middle.
  board(bars, colours, power) {
    const g = this.ctx, v = this.view, step = 21, n = bars.length;
    colours.forEach((col, side) => {
      g.beginPath();
      for (let i = side; i * step < v.W / 2 + step; i += 2) {
        const h = Math.max(.06, bars[Math.min(n - 1, i)] * (i < n ? 1 : Math.exp(-(i - n + 1) / 5))) * (BOARD.y1 - BOARD.y0);
        for (const sg of i ? [-1, 1] : [1]) { g.moveTo(CX + sg * i * step, BOARD.y1); g.lineTo(CX + sg * i * step, BOARD.y1 - h); }
      }
      g.strokeStyle = `rgba(${col},${.4 + .5 * power})`;
      g.lineWidth = step - 5;
      g.lineCap = 'butt';
      g.setLineDash([5.5, 2.5]);
      g.stroke();
    });
    g.setLineDash([]);
  }

  // The goal glows in the colour of the multiplier.
  goalLight({ mult, pulse, power }) {
    const g = this.ctx, hw = GOAL_W / 2 + .075, a = (.35 + .65 * pulse) * (.35 + .65 * power) * (mult > 1 ? 1 : .45);
    const [x0, y0] = pt(-hw, 0, GOAL_Z), [x1, y1] = pt(hw, GOAL_H + .075, GOAL_Z);
    g.globalCompositeOperation = 'lighter';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(x0, y0); g.lineTo(x0, y1); g.lineTo(x1, y1); g.lineTo(x1, y0);
    for (const [w, k] of [[50, .10], [32, .15], [19, .34]]) { g.strokeStyle = `rgba(${ROW[mult - 1]},${k * a})`; g.lineWidth = w; g.stroke(); }
    g.globalCompositeOperation = 'source-over';
  }

  // How many times the points count, and how far it is to the next step. It is drawn once and then copied until it changes.
  gauge(beat) {
    const v = this.view, low = v.y0 + v.H, room = v.W >= 1190, x = room ? (v.x0 + 188) / 2 : v.x0 + 92, y = room ? 345 : Math.min(low - 150, 660), m = beat.mult;
    const since = beat.t - (beat.raised ?? -9), grow = since < .35 ? 1 + .45 * (1 - since / .35) : 1, key = [m, beat.fill, beat.combo, v.k].join();
    if (this.gaugeKey !== key) {
      const c = (this.gaugePic ??= newCanvas(1, 1)), g = c.getContext('2d'), main = this.ctx, col = `rgb(${ROW[m - 1]})`, full = m === 4 ? 1 : beat.fill / NEED[m - 1];
      this.gaugeKey = key;
      c.width = Math.ceil(170 * v.k); c.height = Math.ceil(240 * v.k);                  // this also clears it
      g.setTransform(v.k, 0, 0, v.k, 85 * v.k, 85 * v.k);
      const circle = (r, from = 0, to = 7) => { g.beginPath(); g.arc(0, 0, r, from, to); };
      g.fillStyle = 'rgba(18,14,24,.72)'; circle(65); g.fill();
      g.lineWidth = 9;
      g.strokeStyle = 'rgba(255,255,255,.18)'; circle(56); g.stroke();
      if (full > 0) { g.strokeStyle = col; circle(56, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * full); g.stroke(); }
      this.ctx = g;
      this.words(`×${m}`, -2, 3, 64, { big: true, color: col });
      if (beat.combo > 1) { this.words(String(beat.combo), 0, 100, 46, { big: true, shadow: 3 }); this.words('in a row', 0, 132, 25, { shadow: 2 }); }
      this.ctx = main;
    }
    this.ctx.drawImage(this.gaugePic, x - 85 * grow, y - 85 * grow, this.gaugePic.width / v.k * grow, this.gaugePic.height / v.k * grow);
  }

  countBeats(beat) {
    const at = beat.beat, step = beat.song.countIn / 4, n = at >= -3 * step ? -Math.floor(at / step) : 0, f = (at / step + 4) % 1, v = this.view;
    this.dim(.3);
    if (!n) return this.words(beat.song.name, CX, 360, Math.min(170, v.W * 1.9 / beat.song.name.length), { big: true, alpha: clamp((-3 - at / step) * 5, 0, 1), color: `rgb(${LIGHTS[beat.song.id]?.[0] ?? '255,255,255'})`, shadow: 6 });
    this.words(String(n), CX, 372, 250 + 90 * Math.exp(-7 * f), { big: true, alpha: Math.min(1, (1 - f) * 5), shadow: 7 });
  }

  // "PERFECT" and the points
  cheer({ x, y, text, sub, speed, t, kind }) {
    const [px, py] = pt(x, y + .55 * (1 - Math.exp(-3 * t)), GOAL_Z), a = clamp(Math.min(t / .05, (1.05 - t) / .3), 0, 1), grow = easeOutBack(t / .18), size = kind === 'perfect' ? 66 : 54;
    const half = text.length * size * .22, cx = clamp(px, this.view.x0 + half + 14, this.view.x0 + this.view.W - half - 14);
    this.words(text, cx, py, size * grow, { big: true, alpha: a, color: WORD[kind], shadow: 4 });
    this.words(sub, cx, py + size * .78, 44 * grow, { big: true, alpha: a, shadow: 3 });
    if (speed) this.words(speed, cx, py + size * .78 + 38, 27, { alpha: a, shadow: 2 });
  }

  // A target bursts.
  burst({ x, y, colour, strong }, many) {
    const [px, py] = pt(x, y, GOAL_Z), n = many ? (strong ? 26 : 16) : 0, R = (a, b) => a + (b - a) * Math.random();
    for (let i = 0; i < n; i++) {
      const a = R(0, 2 * Math.PI), v = R(120, strong ? 560 : 420);
      this.sparks.push({ x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 90, t: 0, life: R(.35, .75), size: R(4, 11), col: i % 4 ? SPLASH[colour] : WHITE });
    }
    if (many) this.sparks.push({ x: px, y: py, t: 0, life: .38, wave: strong ? 190 : 130, col: strong ? WORD.perfect : WHITE });
  }

  // Somebody kicked: grass flies up where the ball was.
  bits({ power }) {
    const [x, y] = pt(0, .02, SPOT_Z), R = (a, b) => a + (b - a) * Math.random();
    for (let i = 0; i < 6 + 12 * power; i++) this.sparks.push({ x: x + R(-26, 26), y: y + R(-4, 6), vx: R(-150, 150), vy: -R(90, 190 + 170 * power), t: 0, life: R(.3, .6), size: R(3, 7), col: BITS[Math.floor(R(0, 4))] });
  }

  flying(dt) {
    const g = this.ctx;
    for (const s of this.sparks) {
      s.t += dt;
      const f = 1 - s.t / s.life;
      if (f <= 0) continue;
      g.globalAlpha = Math.min(1, f * 1.6);
      if (s.wave) {
        g.strokeStyle = s.col; g.lineWidth = 9 * f;
        g.beginPath(); g.arc(s.x, s.y, 40 + s.wave * (1 - f * f), 0, 7); g.stroke();
        continue;
      }
      s.vy += 700 * dt; s.x += s.vx * dt; s.y += s.vy * dt;
      g.fillStyle = s.col;
      g.fillRect(s.x - s.size * f / 2, s.y - s.size * f / 2, s.size * f, s.size * f);
    }
    g.globalAlpha = 1;
    this.sparks = this.sparks.filter(s => s.t < s.life);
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

  target(t, beat = null, next = true) {
    const g = this.ctx, size = t.r * 2 * scale(GOAL_Z) / .72;      // the splash fills about 72% of its picture
    let [x, y] = pt(t.x, t.y, GOAL_Z);
    if (beat && t.state === 'hit') return this.icon(t.icon, x, y, size * (1 + 1.1 * t.stateT / .16), clamp(1 - t.stateT / .16, 0, 1) * .8);
    if (t.state === 'lost') return this.icon(t.icon, x, y, size * (1 - .4 * t.stateT / .25), clamp(1 - t.stateT / .25, 0, 1));
    if (beat && t.state === 'live') return this.beatTarget(t, beat, next, x, y, size);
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

  // With music: a ring closes around the target. When both touch, the player kicks.
  beatTarget(t, beat, next, x, y, size) {
    const g = this.ctx, near = beat.ring(t), r = t.r * scale(GOAL_Z) * 1.16, pop = easeOutBack(t.age / .25), f = beat.beat - Math.floor(beat.beat);
    const late = near < 0 && !t.locked ? clamp(1 + near * 4 * beat.one / .5, .25, 1) : 1;         // it fades when its beat is over
    this.icon(t.icon, x, y, size * pop * (next ? 1 + .07 * Math.exp(-4 * f) : .82), next ? late : .62);
    if (t.locked) return;
    const line = (radius, wide, col, a) => { g.globalAlpha = a; g.strokeStyle = col; g.lineWidth = wide; g.beginPath(); g.arc(x, y, radius, 0, 7); g.stroke(); };
    if (next) line(r, 3, WHITE, .55 * late);
    if (near > 0) line(r * (1 + 1.75 * Math.min(1, near)), next ? 4 + 5 * (1 - near) ** 2 : 3, WHITE, clamp(1.2 - near, .15, 1) * (next ? 1 : .45));
    else if (near > -.06) line(r * (1 - near * 2), 10, '#ffd45a', 1 + near * 12);
    g.globalAlpha = 1;
  }

  missed(t) {
    const [x, y] = pt(t.x, t.y, GOAL_Z), up = y - t.r * 2 * scale(GOAL_Z) / .72 * .6, a = Math.min(1, (.85 - t.stateT) / .25);
    if (a <= 0) return;
    this.blob('red', x, up, 150, a * .75);
    this.words('MISSED', x, up, 34, { big: true, alpha: a, shadow: 2 });
  }

  pop({ x, y, z = GOAL_Z, text, speed, t, kind }) {
    const [px, py] = pt(x, Math.min(y + (z < GOAL_Z ? .4 : 1) * (1 - Math.exp(-2.4 * t)), 2.75), z), a = clamp(Math.min(t / .1, (1.25 - t) / .35), 0, 1);
    if (kind === 'weak') { this.words(text, px, py, 34, { big: true, alpha: a, shadow: 2 }); this.words('Kick harder', px, py + 34, 28, { alpha: a, shadow: 2 }); return; }
    const word = text.length > 4;                                  // "SAVED!" is bigger than "+13"
    this.blob(kind, px, py, (word ? 250 : 104) * easeOutBack(t / .22), a);
    this.words(text, px, py, word ? 58 : 42, { big: true, alpha: a, shadow: word ? 3 : 0 });
    if (speed) this.words(speed, px, py + (word ? 48 : 58), 27, { alpha: a, shadow: 2 });
  }

  blob(kind, x, y, w, alpha) {
    if (w <= 0) return;
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(this.glow[kind], x - w / 2, y - w / 2, w, w);
    this.ctx.globalAlpha = 1;
  }

  ball(b) {
    const g = this.ctx, [x, y, z] = b.p, [px, py] = pt(x, y, z), r = BALL_R * scale(z), [sx, sy] = pt(x, 0, z), alpha = b.alpha;
    if (b.state === 'fly') this.trail(b);
    const h = Math.max(0, 1 - (y - BALL_R) / 2.2) * alpha;         // shadow on the grass
    if (h > 0 && b.state !== 'held' && z < BOARD_Z) {
      const w = r * 2.1 * (1.25 - .25 * h);
      g.fillStyle = `rgba(10,34,14,${.41 * h})`;
      g.beginPath();
      g.ellipse(sx, sy, w / 2, w * .135, 0, 0, 7);
      g.fill();
    }
    const turn = ((Math.floor(b.spin / (2 * Math.PI) * BALL_FRAMES) % BALL_FRAMES) + BALL_FRAMES) % BALL_FRAMES;
    if (b.state === 'fly' && b.t < .07) {                          // the kick presses it flat for a moment
      const f = 1 - b.t / .07;
      g.save();
      g.translate(px, py + r * .1 * f); g.scale(1 + .13 * f, 1 - .12 * f);
      this.cell(this.pic.ball, turn, BALL_COLS, BALL_CELL, 0, 0, r * 2, alpha);
      g.restore();
    } else this.cell(this.pic.ball, turn, BALL_COLS, BALL_CELL, px, py, r * 2, alpha);
  }

  // A fast ball leaves a short blur behind it.
  trail(b) {
    const P = b.trail.slice(0, -1).map(([x, y, z, t]) => [...pt(x, y, z), BALL_R * scale(z), Math.max(0, 1 - (b.t - t) / .16)]), n = P.length;
    if (n < 3) return;
    const side = [[], []], g = this.ctx, [ax, ay] = P[0], dx = P[n - 1][0] - ax, dy = P[n - 1][1] - ay, long = dx * dx + dy * dy;
    if (long < 4) return;
    const fade = g.createLinearGradient(ax, ay, P[n - 1][0], P[n - 1][1]), fast = clamp((b.speed - 12) / 16, .25, 1);
    let last = 0;
    P.forEach(([x, y, r, f], i) => {
      const p = P[Math.max(0, i - 1)], q = P[Math.min(n - 1, i + 1)], len = Math.hypot(q[0] - p[0], q[1] - p[1]) + 1e-6;
      const w = r * .82 * (.35 + .65 * i / (n - 1)), nx = -(q[1] - p[1]) / len * w, ny = (q[0] - p[0]) / len * w;
      side[0].push([x + nx, y + ny]);
      side[1].unshift([x - nx, y - ny]);
      last = clamp(((x - ax) * dx + (y - ay) * dy) / long, last, 1);
      fade.addColorStop(last, `rgba(255,255,255,${.46 * fast * f})`);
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

// The light of one lamp: narrow at the top, wide and weak at the bottom.
function beam(col, w = 150, h = 235) {
  const c = newCanvas(w, h), g = c.getContext('2d'), down = g.createLinearGradient(0, 0, 0, h);
  down.addColorStop(0, `rgba(${col},.95)`); down.addColorStop(.25, `rgba(${col},.5)`); down.addColorStop(1, `rgba(${col},0)`);
  g.fillStyle = down;
  for (let i = 0; i < 9; i++) {                                    // softer at its sides
    const t = 1 - i / 9;
    g.globalAlpha = .16;
    g.beginPath();
    g.moveTo(w / 2 - 6 * t, 0); g.lineTo(w / 2 + 6 * t, 0); g.lineTo(w / 2 + w * .48 * t, h); g.lineTo(w / 2 - w * .48 * t, h);
    g.fill();
  }
  return c;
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
