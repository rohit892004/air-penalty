// game.js - the rules: targets, balls, goalkeeper, points and clock.
// There is no drawing and no page code in here, so the rules are easy to read and to test.
// With music the targets come on the beat: those rules are in beat.js.

import { BALL_R, GOAL_H, GOAL_W, GOAL_Z, SPOT_Z, clamp, rnd } from './pitch.js';
import { HX, KEEPER_Z, Keeper, TOUCH } from './keeper.js';
import { Beat, REACH } from './beat.js';

// ====================================================== CHANGE THESE TO MAKE IT YOURS
export const ROUND_SECONDS = 60;                                      // without music. With music a round is as long as the song, or shorter
export const PRIZES = [[300, 'Small prize'], [500, 'Big prize']];     // points needed, prize name
export const TARGET_LIFE = [3.4, 4.8];                                // seconds a target stays (min, max)
export const BONUS_CHANCE = 0.12;                                     // how often a gold star appears
export const ASSIST = { easy: 2.4, normal: 1.3, hard: 0.7 };          // metres the ball may bend to a target
// ====================================================================================

const WAIT = 8;                          // the countdown waits so many seconds for a player who still walks back
const REST = .3;                         // seconds between two balls, for fast fingers on a mouse
const SONG_WAIT = 15;                    // and so many for the song. After that the round starts without music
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
    this.state = 'live';                 // live -> hit, missed or lost (the goalkeeper got the ball) -> gone
    this.stateT = 0;
    this.locked = false;                 // the ball is already on its way
    this.note = null;                    // with music: when to kick, see beat.js
  }

  points() {
    if (this.bonus) return 25;
    const size = this.r > .47 ? 8 : this.r > .40 ? 11 : 15;
    return size + Math.round(5 * this.left / this.life);      // fast kicks earn up to 5 more
  }
}

// ready -> fly (a planned curve to the goal) -> loose (real physics) or held by the keeper -> gone
class Ball {
  constructor(t = 1) {
    this.state = 'ready';
    this.t = t;
    this.s = 0;                          // how far on its way to the goal, 0..1
    this.trail = [];
    this.spin = 0;
    this.p = [0, BALL_R, SPOT_Z];
    this.inside = true;                  // inside the goal (only matters past the line)
    this.passed = false;                 // already past the goalkeeper
    this.time = 0;
  }
}

export class Game {
  // sound(name, options) plays a sound, changed(state) tells the page about a new state. music: see music.js, or null.
  // seconds: length of a round, if it is not the usual one. lags: how much later than the kick the camera saw it, for the last kicks with music.
  constructor({ level = 'normal', keeperOn = true, seconds = null, bests = {}, lags = [], music = null, sound = () => {}, changed = () => {} } = {}) {
    Object.assign(this, { keeperOn, bests, lags, music, sound, changed, seconds: seconds ?? ROUND_SECONDS, most: seconds ?? Infinity });
    this.keeper = new Keeper(level);
    this.setLevel(level);
    this.state = 'start';                // start -> count -> play -> end
    this.t = 0;
    this.resetRound();
  }

  setLevel(level) { this.level = this.keeper.level = level; this.assist = ASSIST[level]; }

  // best scores are kept apart for every level and song, with and without the goalkeeper
  get mode() { return `${this.level}, ${this.keeperOn ? 'goalkeeper' : 'no goalkeeper'}, ${this.music?.song ? this.music.song.name + (this.most < 60 ? `, ${this.most} s` : '') : `${this.seconds} s`}`; }
  get best() { return this.bests[this.mode] || 0; }

  resetRound() {
    this.score = 0; this.shown = 0; this.left = this.seconds;
    this.kicks = this.hits = this.saved = this.streak = this.bestStreak = 0;
    this.savesRow = 0; this.lastShot = null;
    this.keeper.reset();
    this.targets = []; this.pops = []; this.sparks = []; this.nextSpawn = .2;
    this.ball = new Ball();              // the one on the penalty spot
    this.balls = [];                     // all others
    this.beat = null;                    // the rules of a round with music
    this.netHit = null; this.excite = 0; this.newBest = false;
    this.lastTick = 99; this.sinceKick = 9;
  }

  go(state) {
    this.state = state;
    this.t = 0;
    if (state === 'count') {
      this.resetRound();
      if (this.music?.song) { this.beat = new Beat(this, this.music); this.left = this.beat.length; }
      this.lastTick = 4;
      this.waited = 0;
    } else if (state === 'play') {
      if (!this.beat) this.sound('whistle');
    } else if (state === 'end') {
      if (!this.beat) this.sound('end');
      this.shown = this.score;
      this.targets = []; this.pops = []; this.balls = [];
      if (this.beat) { this.bestStreak = this.beat.best; this.beat.end(); }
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

  // ------------------------------------------------------------------ targets
  addTarget(x, y, r, bonus) {
    let icon = STAR, colour = GOLD;
    if (!bonus) {
      const free = [], others = this.targets.filter(t => t.state !== 'gone');      // never two of the same colour at once
      for (let i = 0; i < POSES * COLOURS; i++) if (!others.some(o => o.colour === i % COLOURS)) free.push(i);
      icon = free.length ? rnd.choice(free) : 0;
      colour = icon % COLOURS;
    }
    const t = new Target(x, y, r, icon, colour, bonus);
    this.targets.push(t);
    return t;
  }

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
    const bonus = rnd.next() < BONUS_CHANCE;
    this.addTarget(x, y, bonus ? .42 : r, bonus);
  }

  // ------------------------------------------------------------------ a kick
  // The ball flies at once. For a moment more the body tracker finds out better where the player kicked to: then the
  // numbers in kick change, and the ball bends there. See kicks.js.
  // kick: from the body tracker, or {at, spot: [x, y] in metres on the goal line, power, sure: true} for a click.
  shoot(kick, reach = this.assist) {
    if (this.state !== 'play' || this.sinceKick < REST) return null;
    this.sinceKick = 0;
    this.kicks++;
    const b = this.ball, meant = this.beat?.meant(kick) ?? null;
    this.ball = new Ball(-.1);                                 // the next one is there at once
    Object.assign(b, { state: 'fly', t: 0, s: 0, kick, reach, meant, aim: null, told: false, trail: [],
      time: SLOW - FASTER * kick.power, bend: rnd.choice([-1, 1]) * rnd.uniform(.15, .75), arc: rnd.uniform(.15, .55),
      wobble: [rnd.uniform(-.05, .05), rnd.uniform(-.05, .05)] });
    if (this.beat) { b.from = this.beat.t; b.land = this.beat.arrive(meant); b.time = b.land - b.from; }
    this.aim(b);
    b.goal = [...b.want];
    this.balls.push(b);
    if (this.beat) this.sound('whoosh', { gain: .55 }); else this.sound('kick');
    this.lastShot = { raw: b.raw, goal: b.want, age: 0 };
    return b;
  }

  // Where on the goal a tracked kick points to, in metres.
  // The height is null when the camera hangs too high to see it, and both are null when nobody can tell yet.
  static aimMetres(kick) {
    if (kick.spot) return kick.spot;
    return kick.aimX === null ? [null, null] : [kick.aimX * 3.2, kick.aimY === null ? null : .35 + 1.7 * kick.aimY];
  }

  // Finds the target of a flying ball. The ball bends to a target if one is close enough.
  aim(b) {
    const [x, y] = Game.aimMetres(b.kick), old = b.aim;
    let aim = null, best = b.reach;
    if (old) old.locked = false;
    if (x === null) aim = b.meant;
    else if (b.meant?.state === 'live' && !b.kick.spot && Math.abs(x - b.meant.x) < REACH[this.level]) aim = b.meant;
    else for (const t of this.targets) {
      if (t.state !== 'live' || t.left <= 0 || t.locked) continue;
      const d = y === null ? Math.abs(x - t.x) : Math.hypot(x - t.x, .55 * (y - t.y));
      if (d < best) { aim = t; best = d; }
    }
    if (aim?.state !== 'live') aim = null;
    b.aim = aim;
    b.raw = [x ?? aim?.x ?? 0, y ?? aim?.y ?? .6 + .9 * b.kick.power];
    if (aim) aim.locked = true;
    b.want = aim ? [aim.x + b.wobble[0], aim.y + b.wobble[1]] : b.raw;
  }

  // Place of a flying ball. s = 0 at the spot, 1 on the goal line.
  ballPath(b, s) {
    const [x, y] = b.goal;
    return [x * s + b.bend * Math.sin(Math.PI * s) * .6,
      BALL_R + (y - BALL_R) * s + b.arc * 4 * s * (1 - s),
      SPOT_Z + (GOAL_Z - SPOT_Z) * (1 - (1 - s) ** FLAT)];
  }

  // The goalkeeper touched the ball: he holds it or knocks it away.
  save(b, part, gap) {
    const kp = this.keeper;
    this.saved++; this.savesRow++; this.streak = 0;
    if (b.aim) {
      b.aim.locked = false;
      if (this.beat && b.aim.state === 'live') { b.aim.state = 'lost'; b.aim.stateT = 0; this.beat.miss(); }       // its beat is over
    }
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
    this.sound('save'); this.sound('ooh', { gain: this.beat ? .6 : 1 });
    this.excite = Math.max(this.excite, .25);
  }

  // The ball reached the goal line.
  land(b) {
    const [x, y] = b.goal, hw = GOAL_W / 2;
    b.state = 'loose'; b.t = 0;
    const vx = b.trail.length > 3 ? (x - b.trail.at(-3)[0]) * 8 : 0;
    b.v = [clamp(vx * .25, -3, 3), .5, 9];
    let hit = b.aim?.state === 'live' ? b.aim : null;
    if (!hit) for (const t of this.targets) if (t.state === 'live' && !t.locked && Math.hypot(x - t.x, y - t.y) < t.r + .10) hit = t;
    if (hit) {
      if (this.beat && !b.sung) { b.aim = hit; b.land = this.beat.t; this.beat.sing(b); }
      const pts = this.beat ? this.beat.hit(hit, b) : hit.points();
      this.hits++; this.savesRow = 0; this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
      this.score += pts;
      hit.state = 'hit'; hit.stateT = 0;
      this.sparks.push({ x: hit.x, y: hit.y, colour: hit.colour, strong: this.pops.at(-1)?.kind === 'perfect' });
      if (!this.beat) {
        this.pops.push({ x: hit.x, y: hit.y + .15, text: `+${pts}`, t: 0, kind: hit.bonus ? 'gold' : 'red' });
        this.sound(hit.bonus ? 'star' : 'hit');
        if (this.streak % 5 === 0) this.sound('cheer');
      }
      this.excite = Math.max(this.excite, .55 + .1 * Math.min(this.streak, 4));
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
      if (b.inside) { if (!this.beat || !hit) this.sound('net'); this.netHit = [x, y, 0]; }
    }
  }

  // ------------------------------------------------------------------ the clock
  // The countdown has not begun: the player pressed Start and still walks back from the screen, or the song still loads.
  get waiting() { return this.state === 'count' && this.t === 0; }

  // Should a kick come about now? The body tracker asks this for every picture.
  expects(t) { return !!this.beat?.expects(t); }

  // dt: seconds since the last call. kick: a kick from the body tracker or null. hand: true while a hand is up.
  // placed: false while the camera does not see the player from head to feet. now: seconds on the clock of the page.
  update(dt, kick = null, hand = false, placed = true, now = performance.now() / 1000) {
    if (this.waiting && ((!placed && this.waited < WAIT) || (this.beat && !this.music.ready && this.waited < SONG_WAIT))) this.waited += dt;
    else {
      if (this.waiting && this.beat) {                         // the first two bars of the song are the countdown
        if (this.music.parts) this.music.start();
        else { this.beat = null; this.left = this.seconds; }
      }
      this.t += dt;
    }
    if (this.state === 'start' && hand && this.t > .8) this.go('count');
    else if (this.state === 'end' && hand && this.t > 3) this.go('count');
    else if (this.state === 'end' && this.t > 30) this.go('start');
    else if (this.state === 'count' && !this.waiting) {
      if (this.beat) {
        this.beat.update(now);
        if (this.beat.t >= 0) this.go('play');
      } else {
        const n = 3 - Math.floor(this.t / .85);
        if (n !== this.lastTick && n > 0) { this.lastTick = n; this.sound('beep'); }
        if (this.t >= 2.55) { this.sound('go'); this.go('play'); }
      }
    } else if (this.state === 'play') {
      if (this.beat) {
        this.beat.update(now);
        this.left = this.beat.left;
      } else this.left -= dt;
      this.sinceKick += dt;
      if (kick) this.shoot(kick);
      if (!this.beat) this.free(dt);
      if (this.left <= (this.beat ? -.3 : 0) && !this.balls.some(b => b.state === 'fly')) { this.left = 0; this.go('end'); }
    } else if (this.beat && this.state === 'end') this.beat.update(now);         // the lights go on until the song ends

    for (const t of this.targets) {
      t.age += dt; t.stateT += dt;
      if (t.state === 'live') {
        if (!t.locked && !t.note) t.left -= dt;
        if (t.left <= 0 && !t.locked) {
          t.state = 'missed'; t.stateT = 0;
          if (this.beat) this.beat.miss(); else this.sound('miss');
        }
      } else if (t.stateT > (t.state === 'hit' ? 1.0 : .85)) t.state = 'gone';
    }
    this.targets = this.targets.filter(t => t.state !== 'gone');
    for (const p of this.pops) p.t += dt;
    this.pops = this.pops.filter(p => p.t < 1.25);
    if (this.lastShot) this.lastShot.age += dt;
    // he moves first, so his gloves are in place when the ball comes
    if (this.keeperOn) this.keeper.update(dt, (this.balls.at(-1) ?? this.ball).p.slice(0, 2), this.state === 'play', this.beat && this.state !== 'end' ? this.beat.beat : null);
    this.ball.t = Math.min(9, this.ball.t + dt);
    for (const b of this.balls) this.moveBall(b, dt);
    this.balls = this.balls.filter(b => b.state !== 'gone');
    if (this.netHit && (this.netHit[2] += dt) > .7) this.netHit = null;
    this.excite = Math.max(0, this.excite - dt * .75);
    this.shown = Math.min(this.score, this.shown + dt * Math.max(36, (this.score - this.shown) * 5));
  }

  // A round without music: always two targets, at any time.
  free(dt) {
    const live = this.targets.filter(t => t.state === 'live').length;
    this.nextSpawn -= dt;
    if (live < 2 && this.nextSpawn <= 0 && this.left > 1.2) {
      this.spawnTarget();
      this.nextSpawn = rnd.uniform(.35, .8);
    }
    const s = Math.ceil(this.left);
    if (s <= 5 && s !== this.lastTick && s > 0) { this.lastTick = s; this.sound('tick'); }
  }

  // ------------------------------------------------------------------ the balls
  moveBall(b, dt) {
    b.t += dt;
    if (b.state === 'fly') this.fly(b, dt);
    else if (b.state === 'loose') {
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
    } else if (b.state === 'held') {
      const [x, y] = this.keeper.palms(), f = Math.min(1, b.t / .12);
      b.p = [b.p[0] + (x - b.p[0]) * f, b.p[1] + (Math.max(BALL_R * .8, y) - b.p[1]) * f, KEEPER_Z - .04];
    }
    if (b.state !== 'fly' && b.t > .62) { b.state = 'gone'; return; }
    const clock = b.state === 'fly' ? b.t : b.t + b.time;
    b.trail = b.trail.filter(q => clock - q[3] < .34);
  }

  fly(b, dt) {
    const kick = b.kick, beat = this.beat;
    if (!b.fixed) {                                            // its direction can still get better
      this.aim(b);
      b.fixed = kick.sure || b.s > .8;
      b.time = beat ? b.time : SLOW - FASTER * kick.power;
      this.lastShot = { raw: b.raw, goal: b.want, age: 0 };
    }
    b.goal = b.goal.map((v, i) => v + (b.want[i] - v) * (1 - Math.exp(-20 * dt)));
    b.s = Math.min(1, beat ? (beat.t - b.from) / b.time : b.s + dt / b.time);
    b.spin += dt * 26;
    // He sees the kick when its direction is clear. That costs no time: he reacts to the moment when the ball left.
    const toHim = (AT_KEEPER - b.s) * b.time;
    if (this.keeperOn && !b.told && (kick.sure || (kick.aimX !== null && b.t > .1) || toHim < .26)) {
      b.told = true;
      b.beats = !!beat?.beats(b);
      const [x, y] = this.ballPath({ ...b, goal: b.want }, AT_KEEPER);
      this.keeper.shot(x, y, Math.max(.05, toHim), { seen: b.t, beaten: b.beats, quick: !!beat });
    }
    if (beat && !b.sung && b.aim && b.land - beat.t < .09 && (!this.keeperOn || b.beats)) beat.sing(b);
    if (this.keeperOn && !b.passed && b.s >= AT_KEEPER) {
      b.passed = true;
      b.p = this.ballPath(b, AT_KEEPER);
      const [part, gap] = this.keeper.touches(b.p[0], b.p[1]), touched = gap < TOUCH && !b.beats;
      if (this.keeper.last) this.keeper.last.result = touched ? part : '';
      if (touched) {
        b.trail.push([...b.p, b.t]);
        this.save(b, part, gap);
        return;
      }
    }
    b.p = this.ballPath(b, b.s);
    b.trail.push([...b.p, b.t]);
    if (b.s >= 1) this.land(b);
  }
}
