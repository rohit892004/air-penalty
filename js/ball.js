// ball.js - how the ball moves: rolling to the penalty spot, a shot, a weak ball on the grass, and what comes after the goal line.
//
// It is real physics with one exception: a shot is steered a little, so it arrives at the point that the rules in game.js want.

import { BALL_R, GOAL_H, GOAL_W, GOAL_Z, SPOT_Z, clamp } from './pitch.js';

// ====================================================== CHANGE THESE TO MAKE IT YOURS
export const SOFT = 8, HARD = 34;        // speed of the softest and the hardest kick in metres per second (29 and 122 km/h)
export const ROLLS = 12.5;               // a slower ball does not leave the grass
// ====================================================================================

const G = 9.8;                           // gravity
const GRASS = 3.4;                       // how much the grass brakes a rolling ball, m/s every second
const AIR = .93;                         // the air makes a shot this much slower on its way
const FLAT = 1.12;                       // a shot is a little faster at the start than at the end
export const BOARD_Z = GOAL_Z + 2.7;     // the advertising board behind the goal
const FEED = .40;                        // seconds until the next ball lies on the spot

export const speedOf = power => SOFT + (HARD - SOFT) * power ** .7;
export const flightTime = speed => (GOAL_Z - SPOT_Z) / (AIR * speed);
// Which part of the way is a ball at depth z?
export const partOfWay = z => 1 - ((GOAL_Z - z) / (GOAL_Z - SPOT_Z)) ** (1 / FLAT);

// ready -> fly -> loose or held by the goalkeeper -> gone. A weak kick goes from fly to loose at once: it rolls.
export class Ball {
  // side: from which side it rolls to the spot, 0 when it lies there already
  constructor(side = 0) {
    this.state = 'ready';
    this.t = 0;                          // seconds in this state
    this.s = 0;                          // part of the way to the goal, 0..1
    this.side = side;
    this.p = side ? [side * 2.6, BALL_R, SPOT_Z + .35] : [0, BALL_R, SPOT_Z];
    this.v = [0, 0, 0];
    this.curl = 0;                       // it bends to the side like a real one, m/s every second
    this.spin = 0;
    this.trail = [];
    this.inside = this.passed = this.netted = this.rolls = false;
    this.life = 2.4;                     // seconds until it disappears, when it is loose
  }

  // ------------------------------------------------------------------ to the spot
  feed(dt) {
    const f = Math.min(1, this.t / FEED), way = this.side * 2.6 * (1 - f) ** 2, old = this.p[0];
    if (!this.side) return;
    this.p = [way, BALL_R, SPOT_Z + .35 * (1 - f)];
    this.spin += Math.abs(way - old) / BALL_R;
  }

  // ------------------------------------------------------------------ a shot
  kick(curl) {
    this.state = 'fly';
    this.t = this.s = 0;
    this.trail = [];
    this.z0 = this.p[2];
    this.curl = curl;
  }

  // Place and speed after `after` more seconds, when it should be at goal = [x, y] after `left` seconds.
  ahead(goal, left, after) {
    const [x, y] = this.p, vx = (goal[0] - x) / left - this.curl * left / 2, vy = (goal[1] - y) / left + G * left / 2;
    return [x + vx * after + this.curl * after * after / 2, Math.max(BALL_R, y + vy * after - G * after * after / 2), vx + this.curl * after, vy - G * after];
  }

  // time: seconds for the whole way. Every step starts where the ball is now, so goal and time can still change.
  step(dt, goal, time) {
    const left = Math.max(1e-3, (1 - this.s) * time), d = Math.min(dt, left), [x, y, vx, vy] = this.ahead(goal, left, d);
    this.s = Math.min(1, this.s + d / time);
    const z = this.z0 + (GOAL_Z - this.z0) * (1 - (1 - this.s) ** FLAT);
    this.v = [vx, vy, (z - this.p[2]) / Math.max(1e-3, d)];
    this.p = [x, y, z];
    this.spin += dt * (14 + Math.abs(this.v[2]) * .7);
  }

  // Where it will be when it passes the depth z: [x, y, seconds until then].
  passes(z, goal, time) {
    const left = Math.max(1e-3, (1 - this.s) * time), after = clamp((partOfWay(z) - this.s) * time, 0, left), [x, y] = this.ahead(goal, left, after);
    return [x, y, after];
  }

  // ------------------------------------------------------------------ without a plan: only gravity, grass and net
  loose(v, inside, life = 2.4) {
    this.state = 'loose';
    this.t = 0;
    Object.assign(this, { v, inside, life });
  }

  // Seconds until a rolling ball comes to the depth z, or null when it stops before.
  arrives(z) {
    const v = this.v[2], way = z - this.p[2], root = v * v - 2 * GRASS * way;
    return v <= 0 || root < 0 ? null : (v - Math.sqrt(root)) / GRASS;
  }

  // Returns 'net' or 'board' at the moment when it hits one of them.
  roll(dt) {
    const { p, v } = this, hw = GOAL_W / 2;
    let hit = null;
    v[1] -= G * dt;
    for (let i = 0; i < 3; i++) p[i] += v[i] * dt;
    if (this.inside) {
      const back = GOAL_Z + .85 + 1.0 * (1 - Math.min(1, Math.max(0, p[1]) / 2.3));
      if (p[2] > back) {                                       // the net catches it
        p[2] = back;
        if (!this.netted) { this.netted = true; hit = 'net'; }
        v[2] = -.8; v[0] *= .25; v[1] *= .3;
      }
      if (this.netted && p[2] < GOAL_Z + .3) { p[2] = GOAL_Z + .3; v[2] = 0; }
      p[0] = clamp(p[0], -hw + BALL_R, hw - BALL_R);
      if (p[1] > GOAL_H - BALL_R) { p[1] = GOAL_H - BALL_R; v[1] = Math.min(0, v[1]); }
    } else if (p[2] > BOARD_Z && v[2] > 0 && p[1] < 1.2) { p[2] = BOARD_Z; v[2] *= -.35; hit = 'board'; }
    if (p[1] <= BALL_R) {                                      // on the grass
      p[1] = BALL_R;
      v[1] = v[1] < -1 ? -v[1] * .55 : 0;
      const speed = Math.hypot(v[0], v[2]), slower = speed > 0 ? Math.max(0, 1 - GRASS * dt / speed) : 0;
      v[0] *= slower; v[2] *= slower;
    }
    this.spin += dt * Math.hypot(v[0], v[2]) / BALL_R * .6;
    return hit;
  }

  // ------------------------------------------------------------------ for the drawing
  // 0..1, it fades out at the end
  get alpha() { return this.state === 'loose' || this.state === 'held' ? clamp((this.life - this.t) / .3, 0, 1) : 1; }

  remember(clock) {
    this.trail.push([...this.p, clock]);
    this.trail = this.trail.filter(q => clock - q[3] < .16);
  }
}
