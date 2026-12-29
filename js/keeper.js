// keeper.js - the goalkeeper.
//
// He is a jointed figure (spine, arms, legs) drawn by code, so he can dive to any spot.
// He walks along his line, needs a moment to react to each kick, then dives at the ball.
// A save is never just luck: the ball must really touch his gloves or body.

import { GOAL_Z, CX, CY, F, clamp, mix, rnd } from './pitch.js';

// level: reaction time (s), how much it varies, hand speed (m/s), chance to dive the wrong way, and how long before
// a slow ball arrives he dives at the earliest (s). So a soft kick has a fair chance too
export const SKILL = { easy: [.34, .05, 2.5, .28, .32], normal: [.28, .05, 2.8, .18, .38], hard: [.22, .04, 3.6, .09, .48] };
export const PATROL = 0.85;                        // metres he walks to each side
export const FALL = .24, DOWN = .07, UP = .37;     // seconds to hit the grass, lie there, and stand up again
const QUICK = .6;                                  // with music the kicks come faster, so he stands up in this part of the time
const LATE = .3;                                   // the same with music, for all levels
export const TOUCH = 0.13;                         // how close (m) the ball must come to a glove or limb
export const KEEPER_Z = GOAL_Z - 0.35;             // he stands just in front of the goal line

const THIGH = .45, SHIN = .45, SPINE = .54, UPPER_ARM = .30, FOREARM = .33;

// One pose is 16 numbers. "L" and "R" are left and right on the SCREEN.
export const HX = 0, HY = 1, LEAN = 2, LHX = 3, LHY = 4, RHX = 5, RHY = 6, LFX = 7, LFY = 8, RFX = 9, RFY = 10,
  LKN = 11, RKN = 12, LEL = 13, REL = 14, SQ = 15;

const rad = d => d * Math.PI / 180;
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const blend = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// Shoulder a, hand b -> elbow (or hip, foot -> knee). bend -1..1 says which way it folds.
export function twoBones(a, b, l1, l2, bend) {
  let d = Math.hypot(b[0] - a[0], b[1] - a[1]) + 1e-6;
  const ux = (b[0] - a[0]) / d, uy = (b[1] - a[1]) / d, far = (l1 + l2) * .995;
  if (d > far) { d = far; b = [a[0] + ux * far, a[1] + uy * far]; }        // out of reach: stretch as far as possible
  const x = Math.max(0, Math.min(l1, (l1 * l1 - l2 * l2 + d * d) / (2 * d)));
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x)) * bend;
  return [[a[0] + ux * x - uy * h, a[1] + uy * x + ux * h], b];
}

// The same pose to the other side.
export function mirror(p, x0) {
  const q = [...p];
  q[HX] = 2 * x0 - p[HX]; q[LEAN] = -p[LEAN];
  q[LHX] = 2 * x0 - p[RHX]; q[LHY] = p[RHY]; q[RHX] = 2 * x0 - p[LHX]; q[RHY] = p[LHY];
  q[LFX] = 2 * x0 - p[RFX]; q[LFY] = p[RFY]; q[RFX] = 2 * x0 - p[LFX]; q[RFY] = p[LFY];
  q[LKN] = -p[RKN]; q[RKN] = -p[LKN]; q[LEL] = -p[REL]; q[REL] = -p[LEL];
  return q;
}

// Full stretch from standing at x0 to a ball at (hx, hy).
export function reachPose(x0, hx, hy) {
  if (hx < x0) return mirror(reachPose(x0, 2 * x0 - hx, hy), x0);
  const dx = hx - x0, y = Math.max(.17, hy), p = new Array(16).fill(0);
  const set = (i, ...v) => v.forEach((n, j) => { p[i + j] = n; });
  p[SQ] = 1;
  if (dx < .46 && y > .95) {                                // above him: stretch up, jump if needed
    const jump = Math.max(0, y - 2), up = clamp((y - 1.2) / .6, 0, 1), hip = Math.min(.90, y - .34);
    set(HX, x0 + dx * .55, hip + jump, .16 * dx / .46);
    set(LHX, hx - .12, y, hx + .12, y);
    set(LFX, x0 - .20 + dx * .3, .05 + jump * .9, x0 + .20 + dx * .3, .05 + jump * .7);
    set(LKN, -.5, .5, -.55 + 1.05 * up, .55 - 1.05 * up);
  } else if (dx < .46) {                                    // at his feet: drop down behind the ball
    set(HX, x0 + dx * .45, .50, .22 * dx / .46);
    p[SQ] = .80;
    set(LHX, hx - .12, y, hx + .12, y);
    set(LFX, x0 - .36, .05, x0 + .38, .05);
    set(LKN, -.95, .95, .5, -.5);
  } else {                                                  // a real dive
    const high = clamp((y - .25) / 1.6, 0, 1);
    const near = (1 - high) * (1 - Math.min(1, (dx - .46) / .75));          // low and close: he folds down instead
    const th = rad(5 + 45 * high), L = SPINE - .055 + (UPPER_ARM + FOREARM) * .985;
    const fx = Math.max(dx - L * Math.cos(th), .06 + .10 * (1 - high));
    let fy = Math.max(y - L * Math.sin(th), .24);
    let a = Math.atan2(dx - fx, y - fy);                    // lean, 0 = upright
    a += (rad(48) - a) * near; fy += .24 * near;
    const ux = Math.sin(a), uy = Math.cos(a);               // along the body
    const nx = -uy, ny = ux;                                // to the upper side of the body
    set(HX, x0 + fx, fy, a);
    set(LHX, hx + nx * .10, y + ny * .10, hx - nx * .10, Math.max(.10, y - ny * .10));
    let lf = [fx - ux * .56 + nx * .20, fy - uy * .56 + ny * .20];          // upper leg pulled up
    let rf = [fx - ux * .84 - nx * .02, fy - uy * .84 - ny * .02];          // lower leg pushes off
    lf = [mix(lf[0], fx - .52, near), mix(lf[1], .06, near)];
    rf = [mix(rf[0], fx - .10, near), mix(rf[1], .06, near)];
    set(LFX, x0 + lf[0], Math.max(.07, lf[1]), x0 + rf[0], Math.max(.06, rf[1]));
    set(LKN, -.85, .18 + .6 * near, .55, -.55);
  }
  return p;
}

// Where a dive ends: on his side in the grass.
export function landPose(p, x0) {
  if (p[HX] < x0) return mirror(landPose(mirror(p, x0), x0), x0);
  const q = [...p];
  q[HX] = p[HX] + .20; q[HY] = .19; q[LEAN] = rad(87); q[SQ] = 1;
  const hand = Math.max((p[LHX] + p[RHX]) / 2 + .14, q[HX] + .88);
  q[LHX] = hand; q[LHY] = .30; q[RHX] = hand + .03; q[RHY] = .11;
  q[LFX] = q[HX] - .60; q[LFY] = .20; q[RFX] = q[HX] - .86; q[RFY] = .08;
  q[LKN] = -.8; q[RKN] = .1; q[LEL] = .5; q[REL] = -.4;
  return q;
}

export class Keeper {
  constructor(level = 'normal') { this.level = level; this.reset(); }

  reset() {
    this.x = this.v = this.want = 0;
    this.clock = this.step = this.t = 0;
    this.state = 'set';                      // set -> dive -> fall -> down -> up -> set
    this.wait = .5;
    this.look = [0, .2];
    this.pose = this.readyPose();
    this.start = this.end = this.push = this.pose;
    this.react = this.contact = this.done = 0;
    this.x0 = 0; this.side = 1; this.target = [0, 1];
    this.last = null;                        // facts about the last dive, for the debug screens
    this.pace = 1;
    this.beat = null;                        // with music: beats since the start, he moves to them
  }

  // ------------------------------------------------------------------ poses
  readyPose(crouch = 0) {
    const x = this.x, s = Math.sin(this.step);
    let b = Math.sin(this.clock * 5.4);
    if (this.beat !== null) {                // on every beat he bends his knees
      const f = this.beat - Math.floor(this.beat);
      b = -Math.cos(2 * Math.PI * f);
      crouch = Math.max(crouch, .22 * Math.exp(-5 * f));
    }
    return [x, .80 + .013 * b - .10 * crouch, .07 * this.v,
      x - .52 + .05 * crouch, .99 + .02 * b - .12 * crouch, x + .52 - .05 * crouch, .99 - .02 * b - .12 * crouch,
      x - .31, .05 + .06 * Math.max(0, s), x + .31, .05 + .06 * Math.max(0, -s),
      -.62, .62, .85, -.85, .95];
  }

  kneelPose(x, side) {
    const p = [x, .50, .30, x - .10, .62, x + .46, .13, x - .30, .06, x + .26, .06, -.85, .9, .8, -.3, .92];
    return side > 0 ? p : mirror(p, x);
  }

  // ------------------------------------------------------------------ playing
  busy() {                                   // seconds until he is back on his feet
    const k = this.pace, left = { fall: (FALL + DOWN + UP) * k - this.t, down: (DOWN + UP) * k - this.t, up: UP * k - this.t }[this.state] ?? 0;
    return Math.max(0, left);
  }

  // A ball was kicked. It reaches his line at (x, y) after `contact` seconds.
  // seen: how long it flies already. beaten: he must not get it (a kick on the beat). quick: he stands up faster.
  shot(x, y, contact, { seen = 0, beaten = false, quick = false } = {}) {
    const [mean, spread, speed, wrong, late] = SKILL[this.level];
    this.react = Math.max(.04, Math.max(.08, rnd.gauss(mean, spread)) - seen) + .5 * this.busy();
    this.react = Math.max(this.react, contact - (quick ? LATE : late));
    this.pace = quick ? QUICK : 1;
    this.contact = contact;
    const fooled = rnd.next() < (beaten ? .6 : wrong) && Math.abs(x - this.x) > .5;
    const tx = fooled ? 2 * this.x - x : x + rnd.gauss(0, .05);
    const ty = Math.max(.17, y + rnd.gauss(0, .05));
    // his hands start in front of him and can only cover so much ground in the time left
    const sx = this.x, sy = .95, far = Math.hypot(tx - sx, ty - sy) + 1e-6;
    this.done = Math.max(contact, this.react + .17);
    const can = .22 + speed * (this.done - this.react);
    let f = Math.min(1, can / far);
    if (beaten && !fooled) f = Math.min(f, Math.max(.15, 1 - .6 / far));          // the right side, but too late
    this.target = [sx + (tx - sx) * f, sy + (ty - sy) * f];
    this.side = tx >= this.x ? 1 : -1;
    this.x0 = this.x;
    this.start = this.push = [...this.pose];
    this.end = reachPose(this.x, ...this.target);
    this.state = 'dive'; this.t = 0; this.v = 0;
    this.last = { react: this.react, reach: can, need: far, fooled, ball: [x, y], hands: this.target, result: '' };
  }

  // How far he usually gets for a ball that needs `contact` seconds.
  reach(contact) {
    const [mean, , speed, , late] = SKILL[this.level];
    return .22 + speed * clamp(contact - mean, 0, late) + TOUCH + .10;
  }

  update(dt, ball = null, active = true, beat = null) {
    this.clock += dt;
    this.t += dt;
    this.beat = beat;
    const k = this.pace;
    if (ball) this.look = ball;
    if (this.state === 'set') {
      this.walk(dt, active);
      this.pose = this.readyPose();
    } else if (this.state === 'dive') {
      if (this.t < this.react) {                             // still reading the kick: small knee bend
        const want = this.readyPose(smooth(this.t / Math.max(.01, this.react)) * .8);
        this.pose = blend(this.start, want, Math.min(1, this.t / .10));
        this.push = [...this.pose];
      } else {                                               // the dive itself
        const f = Math.min(1, (this.t - this.react) / (this.done - this.react));
        this.pose = blend(this.push, this.end, 1 - (1 - f) ** 1.6);
        if (f < .46) this.pose[HY] -= .07 * Math.sin(Math.PI * Math.min(1, f * 2.2));
      }
      if (this.t >= this.done) this.next('fall');
    } else if (this.state === 'fall') {
      if (Math.abs(this.end[LEAN]) > .6) {                   // he left the ground, so he lands
        const f = Math.min(1, this.t / (FALL * k));
        this.pose = blend(this.end, landPose(this.end, this.x0), f * f * .7 + f * .3);
      }
      if (this.t > FALL * k) this.next('down');
    } else if (this.state === 'down') {
      if (this.t > DOWN * k) { this.x = this.pose[HX] * .72; this.next('up'); }
    } else if (this.state === 'up') {
      const f = Math.min(1, this.t / (UP * k));
      const mid = this.kneelPose(Math.abs(this.end[LEAN]) > .6 ? this.start[HX] * .85 : this.x, this.side);
      this.pose = f < .5 ? blend(this.start, mid, smooth(f * 2)) : blend(mid, this.readyPose(), smooth(f * 2 - 1));
      if (f >= 1) { this.next('set'); this.wait = 0; }
    }
  }

  next(state) {
    this.start = [...this.pose];
    if (state === 'fall') this.end = [...this.pose];
    this.state = state; this.t = 0;
  }

  walk(dt, active) {
    this.wait -= dt;
    if (this.wait <= 0) {
      this.want = active ? rnd.uniform(-PATROL, PATROL) * (this.beat === null ? 1 : .35) : 0;
      this.wait = rnd.uniform(.5, 1.3);
    }
    const top = Math.abs(this.x) > PATROL + .15 ? 2.0 : 1.15;
    const speed = clamp((this.want - this.x) * 5, -top, top);
    this.v += (speed - this.v) * Math.min(1, dt * 12);
    this.x += this.v * dt;
    this.step += this.v * dt * 13;
  }

  // ------------------------------------------------------------------ the body
  joints(p = this.pose) {
    const ux = Math.sin(p[LEAN]), uy = Math.cos(p[LEAN]);     // along the spine
    const sx = uy, sy = -ux;                                  // towards the right shoulder
    const hip = [p[HX], p[HY]], sp = SPINE * p[SQ], neck = [hip[0] + ux * sp, hip[1] + uy * sp];
    const j = { hip, neck, u: [ux, uy], s: [sx, sy], head: [neck[0] + ux * .172, neck[1] + uy * .172] };
    for (const [n, g, hx, fx, el, kn] of [['l', -1, LHX, LFX, LEL, LKN], ['r', 1, RHX, RFX, REL, RKN]]) {
      const sh = [neck[0] - ux * .055 + sx * g * .19, neck[1] - uy * .055 + sy * g * .19];
      const hj = [hip[0] + sx * g * .10, hip[1] + sy * g * .10];
      j[n + 'sh'] = sh; j[n + 'hj'] = hj;
      [j[n + 'el'], j[n + 'ha']] = twoBones(sh, [p[hx], p[hx + 1]], UPPER_ARM, FOREARM, p[el]);
      [j[n + 'kn'], j[n + 'fo']] = twoBones(hj, [p[fx], p[fx + 1]], THIGH, SHIN, p[kn]);
    }
    return j;
  }

  palms() {
    const j = this.joints();
    return [(j.lha[0] + j.rha[0]) / 2, (j.lha[1] + j.rha[1]) / 2];
  }

  // Does the ball at (x, y) touch him? Returns [body part, free space in metres].
  touches(x, y) {
    const j = this.joints();
    const parts = [['gloves', j.lha, j.rha, .10], ['arm', j.lsh, j.lel, .055], ['arm', j.lel, j.lha, .05],
      ['arm', j.rsh, j.rel, .055], ['arm', j.rel, j.rha, .05], ['body', j.neck, j.hip, .17],
      ['head', j.head, j.head, .12], ['leg', j.lhj, j.lkn, .08], ['leg', j.lkn, j.lfo, .055],
      ['leg', j.rhj, j.rkn, .08], ['leg', j.rkn, j.rfo, .055]];
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let best = ['', 9];
    for (const [name, a, b, r] of parts) {
      let d;
      if (name === 'gloves' && dist(a, b) > .34) d = Math.min(dist([x, y], a), dist([x, y], b));    // gloves apart: two separate things
      else {
        const vx = b[0] - a[0], vy = b[1] - a[1], n = vx * vx + vy * vy;
        const t = n < 1e-9 ? 0 : clamp(((x - a[0]) * vx + (y - a[1]) * vy) / n, 0, 1);
        d = Math.hypot(x - a[0] - vx * t, y - a[1] - vy * t);
      }
      if (d - r < best[1] - (best[0] === 'gloves' ? .03 : 0)) best = [name, d - r];
    }
    return best;
  }

  // ------------------------------------------------------------------ drawing
  // ctx uses the 1280 x 720 scene units.
  draw(ctx, onlyGloves = false) {
    const j = this.joints(), k = F / KEEPER_Z, ground = CY + k;
    const P = {};
    for (const [n, v] of Object.entries(j)) if (n !== 'u' && n !== 's') P[n] = [CX + v[0] * k, ground - v[1] * k];
    const u = [j.u[0], -j.u[1]], side = [j.s[0], -j.s[1]];
    if (!onlyGloves) {
      this.shadow(ctx, Object.entries(j).filter(([n]) => n !== 'u' && n !== 's').map(e => e[1]), k, ground);
      this.body(ctx, P, u, side, k);
    }
    glove(ctx, P.lel, P.lha, -1, k);
    glove(ctx, P.rel, P.rha, 1, k);
  }

  shadow(ctx, pts, k, ground) {
    const xs = pts.map(p => p[0]), a = Math.min(...xs), b = Math.max(...xs);
    const h = Math.max(0, 1 - (Math.min(...pts.map(p => p[1])) - .05) / 1.2);
    ctx.save();
    ctx.translate(CX + (a + b) / 2 * k, ground);
    ctx.scale((b - a + .40) * k / 2, .11 * k);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1), top = .67 * (.35 + .65 * h);
    g.addColorStop(0, `rgba(8,30,12,${top})`); g.addColorStop(.45, `rgba(8,30,12,${top * .74})`);
    g.addColorStop(.8, `rgba(8,30,12,${top * .32})`); g.addColorStop(1, 'rgba(8,30,12,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  body(ctx, P, u, side, k) {
    const o = Math.max(1, k * .011);                          // thin darker edge around every part
    const cap = (a, b, ra, rb, col, edge) => {
      if (edge) capsule(ctx, a, b, ra * k + o, rb * k + o, edge);
      capsule(ctx, a, b, ra * k, rb * k, col);
    };
    const lit = (a, b, ra, rb, col) => {                      // light from the upper left
      const d = -.32 * Math.min(ra, rb) * k;
      capsule(ctx, [a[0] + d, a[1] + d], [b[0] + d, b[1] + d], ra * k * .52, rb * k * .52, col);
    };
    const at = (p, a, b = 0) => [p[0] + (u[0] * a + side[0] * b) * k, p[1] + (u[1] * a + side[1] * b) * k];

    const arm = n => {
      const sh = P[n + 'sh'], el = P[n + 'el'], wrist = between(el, P[n + 'ha'], .80);
      cap(sh, el, .066, .052, SHIRT, SHIRT_DK);
      cap(el, wrist, .052, .042, SHIRT, SHIRT_DK);
      capsule(ctx, sh, el, .066 * k, .052 * k, SHIRT);
      lit(sh, el, .066, .052, SHIRT_LT);
      lit(el, wrist, .052, .042, SHIRT_LT);
    };
    const leg = (n, sg) => {
      const hj = P[n + 'hj'], kn = P[n + 'kn'], fo = P[n + 'fo'];
      cap(hj, kn, .080, .060, SKIN, SKIN_DK);
      cap(kn, fo, .058, .042, SKIN, SKIN_DK);
      cap(between(kn, fo, .26), fo, .058, .044, SHIRT, SHIRT_DK);                    // sock
      lit(between(kn, fo, .40), fo, .054, .042, SHIRT_LT);
      const d = Math.hypot(fo[0] - kn[0], fo[1] - kn[1]) + 1e-6, dx = (fo[0] - kn[0]) / d, dy = (fo[1] - kn[1]) / d;
      const band = between(kn, fo, .27);
      capsule(ctx, [band[0] - dy * .040 * k, band[1] + dx * .040 * k], [band[0] + dy * .040 * k, band[1] - dx * .040 * k], .021 * k, .021 * k, SHORT);
      const flat = Math.max(0, dy);                           // 1 = standing on it, 0 = in the air
      const toe = [fo[0] + (dx * .10 * (1 - flat) + sg * .085 * flat) * k, fo[1] + (dy * .10 * (1 - flat) + .022 * flat) * k];
      cap(fo, toe, .054, .040, BOOT, 'rgb(10,8,16)');
      lit(fo, toe, .050, .036, BOOT_LT);
      cap(hj, between(hj, kn, .62), .098, .092, SHORT, SHORT_DK);
      lit(hj, between(hj, kn, .60), .098, .090, SHORT_LT);
    };

    const raised = {};
    for (const n of 'lr') {
      const a = P[n + 'sh'], b = P[n + 'ha'];
      raised[n] = (b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1] > .16 * k;
      if (raised[n]) arm(n);
    }
    leg('l', -1);
    leg('r', 1);
    const { hip, neck, head } = P;
    cap(at(hip, .02, -.075), at(hip, .02, .075), .098, .098, SHORT, SHORT_DK);

    // shirt
    const L = at(neck, -.075, -.165), R = at(neck, -.075, .165), wl = at(hip, .10, -.10), wr = at(hip, .10, .10);
    for (const [grow, col] of [[o, SHIRT_DK], [0, SHIRT]]) {
      const r1 = .072 * k + grow, r2 = .062 * k + grow;
      capsule(ctx, L, R, r1, r1, col); capsule(ctx, L, wl, r1, r2, col); capsule(ctx, R, wr, r1, r2, col); capsule(ctx, wl, wr, r2, r2, col);
      quad(ctx, [L, R, wr, wl], col);
    }
    quad(ctx, [at(neck, -.03, -.205), at(neck, -.09, -.10), at(hip, .14, -.09), at(hip, .08, -.155)], SHIRT_LT);          // light side
    quad(ctx, [at(neck, -.03, .15), at(neck, -.05, .222), at(hip, .08, .158), at(hip, .08, .10)], 'rgb(160,194,34)');      // shaded side
    capsule(ctx, at(neck, -.035, -.062), at(neck, -.035, .062), .040 * k, .040 * k, SHIRT_DK);                             // collar
    quad(ctx, [at(hip, .22, -.016), at(hip, .22, .024), at(hip, .40, .024), at(hip, .40, -.016)], SHORT);                  // number 1
    quad(ctx, [at(hip, .40, .010), at(hip, .345, -.052), at(hip, .375, -.060), at(hip, .425, 0)], SHORT);

    // head
    cap(at(neck, -.02), at(head, -.05), .050, .050, SKIN, SKIN_DK);
    disc(ctx, at(head, .012), .124 * k + o * .8, 'rgb(16,10,14)');
    disc(ctx, at(head, .012), .124 * k, HAIR);
    for (const sg of [-1, 1]) disc(ctx, at(head, -.012, sg * .112), .026 * k, SKIN_DK);
    disc(ctx, at(head, -.022), .104 * k, SKIN);
    disc(ctx, at(head, -.012, -.030), .058 * k, SKIN_LT);
    const lx = clamp((this.look[0] - this.pose[HX]) / 2.5, -1, 1);
    const dive = this.state === 'dive' ? this.t > this.react : this.state === 'fall' && this.t > .05;
    for (const sg of [-1, 1]) {
      disc(ctx, at(head, -.012, sg * .042 + lx * .014), .021 * k, 'rgb(250,248,246)');
      disc(ctx, at(head, -.016, sg * .042 + lx * .023), .0125 * k, 'rgb(24,18,26)');
      capsule(ctx, at(head, .024, sg * .024 + lx * .012), at(head, dive ? .036 : .030, sg * .064 + lx * .012), .0085 * k, .0085 * k, HAIR);
    }
    if (dive) capsule(ctx, at(head, -.074, -.014 + lx * .01), at(head, -.074, .014 + lx * .01), .020 * k, .020 * k, 'rgb(96,30,34)');
    else capsule(ctx, at(head, -.072, -.022 + lx * .01), at(head, -.072, .022 + lx * .01), .0075 * k, .0075 * k, SKIN_DK);
    for (const n of 'lr') if (!raised[n]) arm(n);
  }
}

const SHIRT = 'rgb(198,232,52)', SHIRT_LT = 'rgb(226,250,112)', SHIRT_DK = 'rgb(122,152,18)';
const SHORT = 'rgb(40,38,58)', SHORT_LT = 'rgb(66,64,90)', SHORT_DK = 'rgb(16,14,26)';
const SKIN = 'rgb(186,128,96)', SKIN_LT = 'rgb(212,156,122)', SKIN_DK = 'rgb(118,74,54)';
const GLOVE = 'rgb(255,122,44)', GLOVE_LT = 'rgb(255,168,96)', GLOVE_DK = 'rgb(166,62,12)';
const HAIR = 'rgb(36,26,30)', BOOT = 'rgb(30,28,40)', BOOT_LT = 'rgb(92,88,112)';

const between = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function quad(ctx, p, col) {
  ctx.fillStyle = col;
  ctx.beginPath();
  p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.fill();
}

function disc(ctx, c, r, col) {
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(c[0], c[1], r, 0, 7);
  ctx.fill();
}

// A limb: thick line with round ends, and a different thickness at each end.
function capsule(ctx, a, b, ra, rb, col) {
  const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
  ctx.fillStyle = col;
  ctx.beginPath();
  if (d > .3) {
    const nx = -dy / d, ny = dx / d;
    ctx.moveTo(a[0] - nx * ra, a[1] - ny * ra); ctx.lineTo(b[0] - nx * rb, b[1] - ny * rb);
    ctx.lineTo(b[0] + nx * rb, b[1] + ny * rb); ctx.lineTo(a[0] + nx * ra, a[1] + ny * ra);
    ctx.closePath();
  }
  ctx.moveTo(a[0] + ra, a[1]); ctx.arc(a[0], a[1], ra, 0, 2 * Math.PI);
  ctx.moveTo(b[0] + rb, b[1]); ctx.arc(b[0], b[1], rb, 0, 2 * Math.PI);
  ctx.fill();
}

function glove(ctx, el, ha, sg, k) {
  const d = Math.hypot(ha[0] - el[0], ha[1] - el[1]) + 1e-6, dx = (ha[0] - el[0]) / d, dy = (ha[1] - el[1]) / d;
  const at = (a, b) => [ha[0] + (dx * a - dy * b) * k, ha[1] + (dy * a + dx * b) * k];
  const o = Math.max(1, k * .011), thumb = -sg * (dy > -.2 ? 1 : -1);
  const parts = [[at(-.02, 0), at(.035, 0), .062, .064],
    ...[[-.046, .108], [-.016, .128], [.016, .128], [.046, .108]].map(([b, tip]) => [at(.05, b), at(tip, b * 1.42), .0235, .0205]),
    [at(0, thumb * .045), at(.052, thumb * .098), .024, .021]];
  for (const [grow, col] of [[o, GLOVE_DK], [0, GLOVE]]) for (const [a, b, ra, rb] of parts) capsule(ctx, a, b, ra * k + grow, rb * k + grow, col);
  disc(ctx, at(.012, 0), .040 * k, GLOVE_LT);
  capsule(ctx, at(-.074, -.030), at(-.074, .030), .022 * k, .022 * k, SHORT);                  // wrist band
}
