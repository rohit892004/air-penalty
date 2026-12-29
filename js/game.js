// game.js - the rules: targets, balls, goalkeeper, points and clock.
// There is no drawing and no page code in here, so the rules are easy to read and to test.
// With music the targets come on the beat: those rules are in beat.js.

import { BALL_R, GOAL_H, GOAL_W, clamp, rnd } from './pitch.js';
import { BOARD_Z, Ball, ROLLS, flightTime, partOfWay, speedOf } from './ball.js';
import { HX, KEEPER_Z, Keeper, TOUCH } from './keeper.js';
import { Beat, REACH } from './beat.js';

// ====================================================== CHANGE THESE TO MAKE IT YOURS
export const ROUND_SECONDS = 60;                                      // without music. With music a round is as long as the song, or shorter
export const PRIZES = [[300, 'Small prize'], [500, 'Big prize']];     // points needed, prize name
export const TARGET_LIFE = [3.4, 4.8];                                // seconds a target stays (min, max)
export const BONUS_CHANCE = 0.12;                                     // how often a gold star appears
export const ASSIST = { easy: 2.4, normal: 1.3, hard: 0.7 };          // metres next to a target that still hit it
export const WIDTH = 3.5;                                             // metres to the side for the most sideways kick. The post is at 3.7
// ====================================================================================

const WAIT = 8;                          // the countdown waits so many seconds for a player who still walks back
const REST = .3;                         // seconds between two balls, for fast fingers on a mouse
const LATE = .08;                        // the camera sees a kick a little late. So many seconds of that the ball can catch up on its way
const SONG_WAIT = 15;                    // and so many for the song. After that the round starts without music
export const LEVELS = Object.keys(ASSIST);
export const AT_KEEPER = partOfWay(KEEPER_Z);     // part of the flight when the ball passes him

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
    this.kicks = this.hits = this.saved = this.streak = this.bestStreak = this.fastest = 0;
    this.savesRow = 0; this.lastShot = null;
    this.keeper.reset();
    this.targets = []; this.pops = []; this.sparks = []; this.nextSpawn = .2;
    this.ball = new Ball();              // the one on the penalty spot
    this.balls = [];                     // all others
    this.strike = null;                  // the last kick, for the grass and the shaking picture: {power, t}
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
  // The ball leaves at once. For a moment more the body tracker finds out better how hard and where to the player kicked:
  // then the numbers in kick change, and so does the shot. See kicks.js.
  // kick: from the body tracker, or {at, spot: [x, y] in metres on the goal line, power, sure: true} for a click.
  // now: seconds on the clock of the page. The boot hit the ball at kick.at, a moment ago.
  shoot(kick, reach = this.assist, now = kick.at) {
    if (this.state !== 'play' || this.sinceKick < REST) return null;
    this.sinceKick = 0;
    this.kicks++;
    const leg = kick.leg ?? (rnd.next() < .5 ? 0 : 1), b = this.ball, meant = this.beat?.meant(kick) ?? null;
    this.ball = new Ball(leg ? 1 : -1);                        // the next one comes at once, from the other side
    b.kick((leg ? 1 : -1) * rnd.uniform(1, 6));                // with the inside of the foot the ball bends to the other side
    const late = clamp(now - kick.at, 0, LATE);
    Object.assign(b, { by: kick, reach, meant, aim: null, told: false, pull: rnd.uniform(.12, .3), late: this.beat ? 0 : late });
    if (this.beat) b.from = this.beat.t - late;
    this.aim(b);
    this.balls.push(b);
    this.strike = { power: kick.power, t: 0 };
    this.sound('kick', { gain: .5 + .5 * kick.power, rate: rnd.uniform(.94, 1.04) * (1.08 - .14 * kick.power) });
    this.lastShot = { raw: b.raw, goal: b.goal, age: 0 };
    return b;
  }

  // Where on the goal a tracked kick points to, in metres. The height is null when the camera hangs too high to see it.
  static aimMetres(kick) {
    return kick.spot ?? [kick.aimX * WIDTH, kick.aimY === null ? null : .35 + 1.7 * kick.aimY];
  }

  // With music a ball that goes to the wrong side does not hit the target there, when that one waits for a later beat.
  due(b, t) { return !this.beat || !!b.by.spot || b.meant === t || this.beat.grade(b.by, t).name !== 'early'; }

  // Where does a flying ball go, and how fast? If there is a target near that point, the ball hits it.
  aim(b) {
    const kick = b.by, [x, y] = Game.aimMetres(kick), old = b.aim;
    let aim = null, best = b.reach;
    if (old) old.locked = false;
    b.speed = speedOf(kick.power);
    b.time = flightTime(b.speed);
    if (this.beat) b.time = Math.max(.1, b.from + this.beat.fit(b.from, b.time) - this.beat.t) / Math.max(.05, 1 - b.s);
    b.raw = [x, y ?? .5 + 1.0 * kick.power];
    if (b.meant?.state === 'live' && !kick.spot && Math.abs(x - b.meant.x) < REACH[this.level]) aim = b.meant;
    else for (const t of this.targets) {
      if (t.state !== 'live' || t.left <= 0 || t.locked || !this.due(b, t)) continue;
      const d = y === null ? Math.abs(x - t.x) : Math.hypot(x - t.x, .55 * (y - t.y));
      if (d < best) { aim = t; best = d; }
    }
    if (b.speed < ROLLS) aim = null;                           // too weak, it stays on the grass
    b.aim = aim;
    if (!aim) { b.goal = b.raw; return; }
    aim.locked = true;
    const far = Math.hypot(b.raw[0] - aim.x, b.raw[1] - aim.y), k = Math.min(b.pull, .7 * aim.r / Math.max(far, .01));      // it hits the side of the target he aimed at
    b.goal = [aim.x + (b.raw[0] - aim.x) * k, aim.y + (b.raw[1] - aim.y) * k];
  }

  // Now the kick is clear. The goalkeeper sees it, and a weak ball falls on the grass and rolls.
  settle(b) {
    b.fixed = true;
    this.fastest = Math.max(this.fastest, b.speed);
    if (this.strike && this.strike.t < .2) this.strike.power = b.by.power;
    if (b.speed >= ROLLS) return;
    const v = b.speed;
    b.rolls = true;
    b.loose([(b.raw[0] - b.p[0]) * v / 14, Math.min(1, b.v[1]), v], false, 6);
    const after = b.arrives(KEEPER_Z);
    if (this.keeperOn && after !== null) this.keeper.shot(b.p[0] + b.v[0] * after * .8, BALL_R, after, { quick: !!this.beat });
  }

  kmh(b) { return `${Math.round(b.speed * 3.6)} km/h`; }

  // The goalkeeper touched the ball: he holds it or knocks it away.
  save(b, part, gap) {
    const kp = this.keeper;
    this.saved++; this.savesRow++; this.streak = 0;
    if (b.aim) {
      b.aim.locked = false;
      if (this.beat && b.aim.state === 'live') { b.aim.state = 'lost'; b.aim.stateT = 0; this.beat.miss(); }       // its beat is over
    }
    const [x, y] = b.p, hard = b.speed > 25;
    if (part === 'gloves' && gap < .05 && rnd.next() < (hard ? .45 : .85)) {
      b.state = 'held'; b.t = 0; b.life = .9;
    } else {
      const out = x > kp.pose[HX] ? 1 : -1, back = b.speed * rnd.uniform(.14, .24);
      b.loose([out * rnd.uniform(1.4, 3.6), y < 1.2 ? rnd.uniform(1.2, 2.6) : rnd.uniform(.4, 2.6), -back], false, 1.5);
    }
    const top = Math.max(y, kp.joints().head[1]);            // the label starts above his head
    this.pops.push({ x: clamp(x, -3, 3), y: Math.min(2.35, top + .42), text: 'SAVED!', speed: this.kmh(b), t: 0, kind: 'save' });
    this.sound('save'); this.sound('ooh');
    this.excite = Math.max(this.excite, .25);
  }

  // The ball reached the goal line.
  land(b) {
    const [x, y] = b.p, [vx, vy] = b.v, hw = GOAL_W / 2, on = Math.min(1, b.speed / 30);
    let hit = b.aim?.state === 'live' ? b.aim : null;
    if (!hit) for (const t of this.targets) if (t.state === 'live' && !t.locked && this.due(b, t) && Math.hypot(x - t.x, y - t.y) < t.r + .10) hit = t;
    const onPost = (Math.abs(Math.abs(x) - hw) < .16 && y < GOAL_H + .2) || (Math.abs(y - GOAL_H - .05) < .14 && Math.abs(x) < hw);
    if (onPost && !hit) {                                      // it comes back from the post or the bar
      const side = Math.abs(Math.abs(x) - hw) < .16;
      b.loose([side ? -Math.sign(x) * b.speed * .16 : vx * .4, side ? vy * .5 : 1.5, -b.speed * .3], false, 1.6);
      this.sound('post'); this.sound('ooh', { gain: .8 });
    } else {
      b.loose([vx * .45, vy * .45, 6 + b.speed * .4], Math.abs(x) < hw && y < GOAL_H);
      if (!b.inside && !hit && Math.abs(x) < hw + 1.2 && y < GOAL_H + 1) this.sound('ooh', { gain: .6 });      // just wide
    }
    if (hit) this.score += this.score1(hit, b);
    else {
      this.streak = 0;
      if (b.meant && this.beat.grade(b.by, b.meant).name !== 'early') this.beat.wide++;
    }
    if (b.inside) this.sound('cheer', { gain: hit ? .5 + .1 * Math.min(4, this.streak) + .25 * on : .3 });
  }

  // The ball hit a target. Returns the points.
  score1(hit, b) {
    if (this.beat && !b.sung) { b.aim = hit; b.land = this.beat.t; this.beat.sing(b); }
    const pts = this.beat ? this.beat.hit(hit, b) : hit.points();
    this.hits++; this.savesRow = 0; this.streak++;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    hit.state = 'hit'; hit.stateT = 0;
    this.sparks.push({ x: hit.x, y: hit.y, colour: hit.colour, strong: this.pops.at(-1)?.kind === 'perfect' });
    if (this.beat) this.pops.at(-1).speed = this.kmh(b);
    else {
      this.pops.push({ x: hit.x, y: hit.y + .62, text: `+${pts}`, speed: this.kmh(b), t: 0, kind: hit.bonus ? 'gold' : 'red' });
      this.sound(hit.bonus ? 'star' : 'hit', { gain: hit.bonus ? 1 : .6 });
    }
    this.excite = Math.max(this.excite, .55 + .1 * Math.min(this.streak, 4));
    return pts;
  }

  // ------------------------------------------------------------------ the clock
  // The countdown has not begun: the player pressed Start and still walks back from the screen, or the song still loads.
  get waiting() { return this.state === 'count' && this.t === 0; }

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
      if (kick) this.shoot(kick, this.assist, now);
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
    if (this.strike) this.strike.t += dt;
    for (const p of this.pops) p.t += dt;
    this.pops = this.pops.filter(p => p.t < 1.25);
    if (this.lastShot) this.lastShot.age += dt;
    // he moves first, so his gloves are in place when the ball comes
    if (this.keeperOn) this.keeper.update(dt, (this.balls.at(-1) ?? this.ball).p.slice(0, 2), this.state === 'play', this.beat && this.state !== 'end' ? this.beat.beat : null);
    this.ball.t += dt;
    this.ball.feed(dt);
    for (const b of this.balls) this.moveBall(b, dt);
    this.balls = this.balls.filter(b => b.state !== 'gone');
    if (this.netHit && (this.netHit[2] += dt) > .9) this.netHit = null;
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
    if (b.state === 'fly') return this.fly(b, dt);
    if (b.state === 'held') {
      const [x, y] = this.keeper.palms(), f = Math.min(1, b.t / .12);
      b.p = [b.p[0] + (x - b.p[0]) * f, b.p[1] + (Math.max(BALL_R * .8, y) - b.p[1]) * f, KEEPER_Z - .04];
    } else {
      const z = b.p[2], hit = b.roll(dt);
      if (hit === 'net') { this.netHit = [b.p[0], b.p[1], 0, clamp(b.speed / 24, .35, 1.3)]; if (!this.beat || !b.sung) this.sound('net', { gain: .7 + .6 * Math.min(1, b.speed / 28) }); }
      else if (hit === 'board') this.sound('post', { gain: .35, rate: .6 });
      if (b.rolls && !b.passed) this.weak(b, z);
      if (b.p[2] > BOARD_Z + .5) b.life = Math.min(b.life, b.t + .35);         // it is gone, over the board
    }
    b.trail = [];
    if (b.t > b.life) b.state = 'gone';
  }

  // A weak ball rolls over the grass.
  weak(b, z) {
    if (this.keeperOn && z < KEEPER_Z && b.p[2] >= KEEPER_Z) {
      const [part, gap] = this.keeper.touches(b.p[0], b.p[1]);
      if (gap < TOUCH + .12) { b.passed = true; b.p[2] = KEEPER_Z; return this.save(b, part || 'gloves', 0); }
    }
    if (b.p[2] > KEEPER_Z + .4) {                              // slowly over the line
      b.passed = true;
      b.inside = Math.abs(b.p[0]) < GOAL_W / 2;
      b.life = b.t + 1.6;
    } else if (Math.hypot(b.v[0], b.v[2]) < .15) {             // it lies on the grass
      b.passed = true;
      b.life = b.t + .7;
      this.pops.push({ x: b.p[0], y: b.p[1] + .7, z: b.p[2], text: this.kmh(b), t: 0, kind: 'weak' });
    }
    if (b.passed) this.streak = 0;
  }

  fly(b, dt) {
    const kick = b.by, beat = this.beat, more = Math.min(b.late, dt * .6);       // it is a little faster until it has caught up
    b.late -= more; b.t += more; dt += more;
    if (!b.fixed) {                                            // strength and direction can still get better
      this.aim(b);
      this.lastShot = { raw: b.raw, goal: b.goal, age: 0 };
      if (kick.sure || b.t > .14) this.settle(b);
      if (b.state !== 'fly') return;
    }
    // He sees the kick when its direction is clear. That costs no time: he reacts to the moment when the ball left.
    const [x, y, way] = b.passes(KEEPER_Z, b.goal, b.time), after = Math.max(0, way - b.late);
    if (this.keeperOn && !b.told && (b.fixed || after < .26)) {
      b.told = true;
      b.beats = !!beat?.beats(b);
      this.keeper.shot(x, y, Math.max(.05, after), { seen: b.t, beaten: b.beats, quick: !!beat });
    }
    const left = (1 - b.s) * b.time;
    if (beat && !b.sung && b.aim && left < .09 && (!this.keeperOn || b.beats)) { b.land = beat.t + left; beat.sing(b); }
    if (this.keeperOn && !b.passed && way <= dt) {
      b.passed = true;
      const [part, gap] = this.keeper.touches(x, y), touched = gap < TOUCH && !b.beats;
      if (this.keeper.last) this.keeper.last.result = touched ? part : '';
      if (touched) { b.p = [x, y, KEEPER_Z]; this.save(b, part, gap); return; }
    }
    b.step(dt, b.goal, b.time);
    b.remember(b.t);
    if (b.s >= 1) this.land(b);
  }
}
