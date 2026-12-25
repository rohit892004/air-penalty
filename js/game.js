// game.js - the rules: targets, ball, goalkeeper, points and clock.
// There is no drawing and no page code in here, so the rules are easy to read and to test.

import { BALL_R, GOAL_H, GOAL_W, GOAL_Z, SPOT_Z, clamp, rnd } from './pitch.js';
import { HX, KEEPER_Z, Keeper, TOUCH } from './keeper.js';

// ====================================================== CHANGE THESE TO MAKE IT YOURS
export const ROUND_SECONDS = 60;
export const PRIZES = [[300, 'Small prize'], [500, 'Big prize']];     // points needed, prize name
export const TARGET_LIFE = [3.4, 4.8];                                // seconds a target stays (min, max)
export const BONUS_CHANCE = 0.12;                                     // how often a gold star appears
export const ASSIST = { easy: 2.4, normal: 1.3, hard: 0.7 };          // metres the ball may bend to a target
// ====================================================================================

const WAIT = 8;                          // the countdown waits so many seconds for a player who still walks back
export const LEVELS = Object.keys(ASSIST);
const G = 9.8;
const FLAT = 1.12;                       // how the ball slows down on its way
const SLOW = .54, FASTER = .20;          // flight time in seconds: softest kick, and how much power takes off
export const AT_KEEPER = 1 - ((GOAL_Z - KEEPER_Z) / (GOAL_Z - SPOT_Z)) ** (1 / FLAT);     // part of the flight when it passes him

// Pictures in icons.webp: 5 poses in 4 colours, then star, thumb up and sad face.
export const POSES = 5, COLOURS = 4, STAR = 20, THUMB = 21, SAD = 22;
export const GOLD = 4;                   // colour number of the star

class Target {
  constructor(x, y, r, icon, colour, bonus = false) {
    Object.assign(this, { x, y, r, icon, colour, bonus });
    this.life = rnd.uniform(...TARGET_LIFE) * (bonus ? .75 : 1);
    this.left = this.life;
    this.age = 0;
    this.state = 'live';                 // live -> hit or missed -> gone
    this.stateT = 0;
    this.locked = false;                 // the ball is already on its way
  }

  points() {
    if (this.bonus) return 25;
    const size = this.r > .47 ? 8 : this.r > .40 ? 11 : 15;
    return size + Math.round(5 * this.left / this.life);      // fast kicks earn up to 5 more
  }
}

// ready -> fly (a planned curve to the goal) -> loose (real physics) or held by the keeper -> ready
class Ball {
  constructor(t = 1) {
    this.state = 'ready';
    this.t = t;
    this.trail = [];
    this.spin = 0;
    this.p = [0, BALL_R, SPOT_Z];
    this.inside = true;                  // inside the goal (only matters past the line)
    this.passed = false;                 // already past the goalkeeper
    this.time = 0;
  }
}

export class Game {
  // sound(name) plays a sound, changed(state) tells the page about a new state.
  constructor({ level = 'normal', keeperOn = true, seconds = ROUND_SECONDS, bests = {}, sound = () => {}, changed = () => {} } = {}) {
    Object.assign(this, { keeperOn, seconds, bests, sound, changed });
    this.keeper = new Keeper(level);
    this.setLevel(level);
    this.state = 'start';                // start -> count -> play -> end
    this.t = 0;
    this.resetRound();
  }

  setLevel(level) { this.level = this.keeper.level = level; this.assist = ASSIST[level]; }

  // best scores are kept apart for every level, with and without the goalkeeper
  get mode() { return `${this.level}, ${this.keeperOn ? 'goalkeeper' : 'no goalkeeper'}, ${this.seconds} s`; }
  get best() { return this.bests[this.mode] || 0; }

  resetRound() {
    this.score = 0; this.shown = 0; this.left = this.seconds;
    this.kicks = this.hits = this.saved = this.streak = this.bestStreak = 0;
    this.savesRow = 0; this.lastShot = null;
    this.keeper.reset();
    this.targets = []; this.pops = []; this.nextSpawn = .2;
    this.ball = new Ball();
    this.netHit = null; this.excite = 0; this.newBest = false;
    this.lastTick = 99;
  }

  go(state) {
    this.state = state;
    this.t = 0;
    if (state === 'count') {
      this.resetRound();
      this.lastTick = 4;
      this.waited = 0;
    } else if (state === 'play') {
      this.sound('whistle');
    } else if (state === 'end') {
      this.sound('end');
      this.shown = this.score;
      this.targets = []; this.pops = [];
      this.newBest = this.score > this.best;
      if (this.newBest) this.bests[this.mode] = this.score;
      if (this.prize()) { this.sound('cheer'); this.excite = 1; }
    } else {
      this.resetRound();
    }
    this.changed(state);
  }

  prize() { return PRIZES.filter(([points]) => this.score >= points).at(-1)?.[1] ?? null; }

  start() { if (this.state === 'start' || this.state === 'end') this.go('count'); }
  stop() { if (this.state !== 'start') this.go('start'); }

  spawnTarget() {
    const others = this.targets.filter(t => t.state !== 'gone');
    let r, x, y, found = false;
    for (let i = 0; i < 40 && !found; i++) {
      r = rnd.choice([.38, .44, .50]);
      x = rnd.uniform(-2.9, 2.9); y = rnd.uniform(.55, 1.80);
      const behind = this.keeperOn && Math.abs(x - this.keeper.x) < .75;            // not straight behind the keeper
      found = !behind && others.every(o => Math.hypot(x - o.x, (y - o.y) * .6) > 1.9);
    }
    if (!found) return;
    if (rnd.next() < BONUS_CHANCE) {
      this.targets.push(new Target(x, y, .42, STAR, GOLD, true));
    } else {
      const free = [];                                       // never two of the same colour at once
      for (let i = 0; i < POSES * COLOURS; i++) if (!others.some(o => o.colour === i % COLOURS)) free.push(i);
      const icon = rnd.choice(free);
      this.targets.push(new Target(x, y, r, icon, icon % COLOURS));
    }
  }

  // Where on the goal a tracked kick points to, in metres.
  // The height is null when the camera hangs too high to see it.
  static aimMetres(kick) { return [kick.aimX * 3.2, kick.aimY === null ? null : .35 + 1.7 * kick.aimY]; }

  // Place of the flying ball. s = 0 at the spot, 1 on the goal line.
  ballPath(s) {
    const b = this.ball, [x, y] = b.goal;
    return [x * s + b.bend * Math.sin(Math.PI * s) * .6,
      BALL_R + (y - BALL_R) * s + b.arc * 4 * s * (1 - s),
      SPOT_Z + (GOAL_Z - SPOT_Z) * (1 - (1 - s) ** FLAT)];
  }

  // x, y in metres on the goal line. The ball bends to a target if one is close enough.
  shoot(x, y, power, assist) {
    if (this.state !== 'play' || this.ball.state !== 'ready') return false;
    this.kicks++;
    let aim = null, best = assist;
    for (const t of this.targets) {
      if (t.state !== 'live' || t.left <= 0) continue;
      const d = y === null ? Math.abs(x - t.x) : Math.hypot(x - t.x, .55 * (y - t.y));
      if (d < best) { aim = t; best = d; }
    }
    const b = this.ball, raw = [x, y ?? aim?.y ?? .6 + .9 * power];
    [, y] = raw;
    if (aim) {
      aim.locked = true;
      x = aim.x + rnd.uniform(-.05, .05); y = aim.y + rnd.uniform(-.05, .05);
    }
    b.state = 'fly'; b.t = 0; b.aim = aim;
    b.goal = [x, y]; b.time = SLOW - FASTER * power;
    b.bend = rnd.choice([-1, 1]) * rnd.uniform(.15, .75);
    b.arc = rnd.uniform(.15, .55);
    b.trail = [];
    this.sound('kick');
    this.lastShot = { raw, goal: [x, y], age: 0 };
    if (this.keeperOn) {
      const [kx, ky] = this.ballPath(AT_KEEPER);
      this.keeper.shot(kx, ky, AT_KEEPER * b.time);
    }
    return true;
  }

  // The goalkeeper touched the ball: he holds it or knocks it away.
  save(part, gap) {
    const b = this.ball, kp = this.keeper;
    this.saved++; this.savesRow++; this.streak = 0;
    if (b.aim) b.aim.locked = false;
    b.t = 0;
    const [x, y] = b.p;
    if (part === 'gloves' && gap < .05 && rnd.next() < .7) {
      b.state = 'held';
    } else {
      b.state = 'loose'; b.inside = false;
      const out = x > kp.pose[HX] ? 1 : -1;
      b.v = [out * rnd.uniform(1.4, 3.2), y < 1.2 ? rnd.uniform(1.4, 2.8) : rnd.uniform(.2, 1.2), -rnd.uniform(3.5, 5.5)];
    }
    const top = Math.max(y, kp.joints().head[1]);            // the label starts above his head
    this.pops.push({ x: clamp(x, -3, 3), y: Math.min(2.35, top + .42), text: 'SAVED!', t: 0, kind: 'save' });
    this.sound('save'); this.sound('ooh');
    this.excite = Math.max(this.excite, .25);
  }

  // The ball reached the goal line.
  land() {
    const b = this.ball, [x, y] = b.goal, hw = GOAL_W / 2;
    b.state = 'loose'; b.t = 0;
    const vx = b.trail.length > 3 ? (x - b.trail.at(-3)[0]) * 8 : 0;
    b.v = [clamp(vx * .25, -3, 3), .5, 9];
    let hit = b.aim?.state === 'live' ? b.aim : null;
    if (!hit) for (const t of this.targets) if (t.state === 'live' && Math.hypot(x - t.x, y - t.y) < t.r + .10) hit = t;
    if (hit) {
      const pts = hit.points();
      this.hits++; this.savesRow = 0; this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
      this.score += pts;
      hit.state = 'hit'; hit.stateT = 0;
      this.pops.push({ x: hit.x, y: hit.y + .15, text: `+${pts}`, t: 0, kind: hit.bonus ? 'gold' : 'red' });
      this.sound(hit.bonus ? 'star' : 'hit');
      this.excite = Math.max(this.excite, .55 + .1 * Math.min(this.streak, 4));
      if (this.streak % 5 === 0) this.sound('cheer');
    } else {
      this.streak = 0;
    }
    const onPost = (Math.abs(Math.abs(x) - hw) < .16 && y < GOAL_H + .2) || (Math.abs(y - GOAL_H - .05) < .14 && Math.abs(x) < hw);
    if (onPost && !hit) {
      this.sound('post');
      b.v = [x < 0 ? 2.4 : -2.4, 1.5, -6.5];
      b.inside = false;
    } else {
      b.inside = Math.abs(x) < hw && y < GOAL_H;
      if (b.inside) { this.sound('net'); this.netHit = [x, y, 0]; }
    }
  }

  // The countdown has not begun: the player pressed Start and still walks back from the screen.
  get waiting() { return this.state === 'count' && this.t === 0; }

  // dt: seconds since the last call. kick: a kick from the body tracker or null. hand: true while a hand is up.
  // placed: false while the camera does not see the player from head to feet.
  update(dt, kick = null, hand = false, placed = true) {
    if (this.waiting && !placed && this.waited < WAIT) this.waited += dt;
    else this.t += dt;
    if (this.state === 'start' && hand && this.t > .8) this.go('count');
    else if (this.state === 'end' && hand && this.t > 3) this.go('count');
    else if (this.state === 'end' && this.t > 30) this.go('start');
    else if (this.state === 'count' && !this.waiting) {
      const n = 3 - Math.floor(this.t / .85);
      if (n !== this.lastTick && n > 0) { this.lastTick = n; this.sound('beep'); }
      if (this.t >= 2.55) { this.sound('go'); this.go('play'); }
    } else if (this.state === 'play') {
      this.left -= dt;
      if (kick) this.shoot(...Game.aimMetres(kick), kick.power, this.assist);
      const live = this.targets.filter(t => t.state === 'live').length;
      this.nextSpawn -= dt;
      if (live < 2 && this.nextSpawn <= 0 && this.left > 1.2) {
        this.spawnTarget();
        this.nextSpawn = rnd.uniform(.35, .8);
      }
      const s = Math.ceil(this.left);
      if (s <= 5 && s !== this.lastTick && s > 0) { this.lastTick = s; this.sound('tick'); }
      if (this.left <= 0 && this.ball.state !== 'fly') { this.left = 0; this.go('end'); }
    }

    for (const t of this.targets) {
      t.age += dt; t.stateT += dt;
      if (t.state === 'live') {
        if (!t.locked) t.left -= dt;
        if (t.left <= 0) { t.state = 'missed'; t.stateT = 0; this.sound('miss'); }
      } else if (t.stateT > (t.state === 'hit' ? 1.0 : .85)) t.state = 'gone';
    }
    this.targets = this.targets.filter(t => t.state !== 'gone');
    for (const p of this.pops) p.t += dt;
    this.pops = this.pops.filter(p => p.t < 1.25);
    if (this.lastShot) this.lastShot.age += dt;
    // he moves first, so his gloves are in place when the ball comes
    if (this.keeperOn) this.keeper.update(dt, this.ball.p.slice(0, 2), this.state === 'play');
    this.moveBall(dt);
    if (this.netHit && (this.netHit[2] += dt) > .7) this.netHit = null;
    this.excite = Math.max(0, this.excite - dt * .75);
    this.shown = Math.min(this.score, this.shown + dt * 36);
  }

  moveBall(dt) {
    const b = this.ball;
    b.t += dt;
    if (b.state === 'fly') {
      const s = Math.min(1, b.t / b.time);
      b.spin += dt * 26;
      if (this.keeperOn && !b.passed && s >= AT_KEEPER) {
        b.passed = true;
        b.p = this.ballPath(AT_KEEPER);
        const [part, gap] = this.keeper.touches(b.p[0], b.p[1]);
        this.keeper.last.result = gap < TOUCH ? part : '';
        if (gap < TOUCH) {
          b.trail.push([...b.p, b.t]);
          this.save(part, gap);
          return;
        }
      }
      b.p = this.ballPath(s);
      b.trail.push([...b.p, b.t]);
      if (s >= 1) this.land();
    } else if (b.state === 'loose') {
      const v = b.v;
      v[1] -= G * dt;
      for (let i = 0; i < 3; i++) b.p[i] += v[i] * dt;
      if (b.inside) {
        const back = GOAL_Z + .85 + 1.0 * (1 - Math.min(1, Math.max(0, b.p[1]) / 2.3));
        if (b.p[2] > back) { b.p[2] = back; v[2] = -.5; v[0] *= .3; }              // the net catches it
        b.p[0] = clamp(b.p[0], -3.4, 3.4);
      }
      if (b.p[1] < BALL_R) {
        b.p[1] = BALL_R;
        v[1] = v[1] < -.8 ? -v[1] * .52 : 0;
        v[0] *= .8; v[2] *= .8;
      }
      b.spin += dt * (3 + 2 * Math.abs(v[2]));
      if (b.t > .62) { this.ball = new Ball(0); return; }
    } else if (b.state === 'held') {
      const [x, y] = this.keeper.palms(), f = Math.min(1, b.t / .12);
      b.p = [b.p[0] + (x - b.p[0]) * f, b.p[1] + (Math.max(BALL_R * .8, y) - b.p[1]) * f, KEEPER_Z - .04];
      if (b.t > .62) { this.ball = new Ball(0); return; }
    } else if (b.t > 9) b.t = 9;
    const now = b.state === 'fly' ? b.t : b.t + b.time;
    b.trail = b.trail.filter(q => now - q[3] < .34);
  }
}
