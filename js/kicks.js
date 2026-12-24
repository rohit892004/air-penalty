// kicks.js - "did the player just kick, and where?"
//
// There is no real ball. We watch both legs and fire one kick when a foot swings FORWARD and UP.
// All lengths are measured in "torsos" (shoulder-to-hip distance), so it works the same for
// children and adults, near or far.
//
// A kick needs all four at once:
//   1. foot up            the ankle is higher than the standing foot
//   2. knee in front      the knee is in front of its hip
//   3. foot not behind    the foot is not behind the knee (this ignores the backswing)
//   4. foot speed         it got there quickly
//
// One camera can only guess what is in front and what is behind, and for small, quick or dark kicks it often
// guesses wrong. So a quick foot also counts without 2 and 3 when the other foot stands still and the foot
// comes back to its place. After a backswing the real kick follows, and after a step the foot stands somewhere else.

export const NOSE = 0;
export const SHOULDERS = [11, 12], HIPS = [23, 24], KNEES = [25, 26], ANKLES = [27, 28], WRISTS = [15, 16];
// The picture is mirrored like a selfie, so MediaPipe's "left" leg is the player's right one.
export const LEG_NAME = ['right', 'left'];
export const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [27, 31], [24, 26], [26, 28], [28, 32]];

export const RULES = {
  LIFT: 0.28,        // torsos, how high the foot must be
  SPEED: 1.5,        // torsos per second
  KNEE_FRONT: 0.20,  // metres the knee must be in front of the hip
  SHIN_BACK: 0.03,   // metres the foot may still be behind the knee
  TORSO: 0.50,       // metres, only used to compare the 3D points with the picture
  MAX_WAIT: 0.10,    // seconds to wait for the top of the swing
  REST: 0.28,        // minimum seconds between two kicks
};
// For a kick that the depth does not show. Lengths in torsos, times in seconds.
const UNSURE = {
  LIFT: 0.65,        // this part of the normal height is enough, because everything else must fit
  SPEED: 1.3,        // but it must be this many times faster
  BEFORE: 0.5,       // so long the other foot must have been on the floor
  OTHER_UP: 0.15,    // higher than this the other foot is not on the floor
  LONGEST: 0.9,      // a foot that stays up longer is no kick
  LANDED: 0.08,      // so long the foot must rest after it
  LANDED_MOVE: 0.12, // and may still move this far while it rests
  BACK: 0.18,        // so near to its old place it must come down
  PATIENCE: 0.35,    // seconds to wait until it is there
};
// The player stands when both feet moved less than MOVE for TIME seconds.
const CALM = { TIME: 0.4, MOVE: 0.07 };

const FORWARD = 'Kick forward, towards the camera';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const median = list => {
  const s = [...list].sort((a, b) => a - b), n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0;
};
const push = (list, v, max) => { list.push(v); if (list.length > max) list.shift(); };

// The highest speed of a foot in the last moments. list: [time, lift, dx]
function fastest(list, t, lift, dx, oldest) {
  let best = 0;
  for (const [t0, l0, x0] of list) {
    const dt = t - t0;
    if (dt >= 0.03 && dt <= oldest) best = Math.max(best, Math.hypot(lift - l0, 0.6 * (dx - x0)) / dt);
  }
  return best;
}

export class KickDetector {
  constructor(sensitivity = 1) {
    this.sensitivity = sensitivity;
    this.torsos = [];
    this.gaps = [];                                  // seconds between the last pictures
    this.gap = 1 / 30;
    this.reset();
  }

  reset() {
    this.hist = [[], []];
    this.feet = [];                                  // where the feet were: [time, right x, right y, left x, left y]
    this.legs = null;
    this.base = [0, 0];
    this.swing = null;
    this.maybe = null;                               // a quick foot: a kick, a backswing or a step
    this.upT = [-9, -9];                             // when each foot was up last
    this.armed = true;
    this.lastKick = -9;
    this.lift = [0, 0];
    this.front = [false, false];
    this.tilts = [];
    this.firstT = null;
    // only for the debug screens and the report file
    this.world = null;
    this.now = [0, 1].map(() => ({ lift: 0, knee: 0, shin: 0, speed: 0, ok: [false, false, false, false] }));
    this.tries = [null, null];
    this.log = [];
    this.events = [];
  }

  get learning() { return this.tilts.length < (this.gap > 0.08 ? 5 : 10); }

  get state() {
    if (this.learning) return 'learning';
    if (this.swing) return 'swing';
    return this.armed ? 'ready' : 'wait';
  }

  // Smallest foot height and foot speed for a kick at this sensitivity.
  needs() { return [RULES.LIFT / this.sensitivity, RULES.SPEED / this.sensitivity]; }

  // A camera on top of a screen looks down, a laptop camera looks up. While the player stands still,
  // the line from hips to feet shows us that tilt, so we can turn the points level.
  level(world, calm) {
    const mid = i => (world[ANKLES[0]][i] + world[ANKLES[1]][i] - world[HIPS[0]][i] - world[HIPS[1]][i]) / 2;
    if ((calm || !this.tilts.length) && mid(1) > 0.4) push(this.tilts, clamp(Math.atan2(mid(2), mid(1)), -0.6, 0.6), 60);
    const a = median(this.tilts), c = Math.cos(a), s = Math.sin(a);
    return world.map(p => [p[0], p[1] * c + p[2] * s, p[2] * c - p[1] * s]);
  }

  // When the legs cross, MediaPipe often calls the left leg right for a few pictures. A leg can not jump,
  // so if both legs seem to jump to the place of the other one, the names are mixed up.
  names(t, xy, hip, size) {
    const at = [0, 1].map(leg => [KNEES[leg], ANKLES[leg]].flatMap(i => [(xy[i][0] - hip[0]) / size, (xy[i][1] - hip[1]) / size]));
    const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) + Math.hypot(a[2] - b[2], a[3] - b[3]);
    const old = this.legs;
    let mixed = false;
    if (old && t - old.t < Math.max(0.25, 1.6 * this.gap)) {
      const same = far(at[0], old.at[0]) + far(at[1], old.at[1]), other = far(at[0], old.at[1]) + far(at[1], old.at[0]);
      mixed = old.mixed ? other < same * 1.3 : other < same * 0.5 && same > 0.2;
      // both legs on their own side: the names are right again
      if (at[0][0] - at[1][0] > 0.2 && at[0][2] - at[1][2] > 0.12 && Math.abs(at[0][3] - at[1][3]) < 0.12) mixed = false;
    }
    this.legs = { t, mixed, at: mixed ? [at[1], at[0]] : at };
    return mixed;
  }

  // t: seconds. xy: 33 points in pixels of the mirrored picture. world: 33 points in metres. vis: 33 values 0..1.
  // h: height of the picture in pixels.
  // Returns a kick {aimX -1..1, aimY 0..1, power 0..1, t, leg, speed} or null.
  update(t, xy, world, vis, h = Infinity) {
    const hip = [0, 1].map(i => (xy[HIPS[0]][i] + xy[HIPS[1]][i]) / 2);
    const sho = [0, 1].map(i => (xy[SHOULDERS[0]][i] + xy[SHOULDERS[1]][i]) / 2);
    const torso = Math.hypot(sho[0] - hip[0], sho[1] - hip[1]);
    if (torso < 8) return null;
    // A slow phone checks only a few pictures per second. Then compare with older pictures, and correct
    // the foot speed: the fastest moment of the swing falls between two pictures.
    if (t - this.lastT < 1) push(this.gaps, t - this.lastT, 9);
    this.lastT = t;
    this.firstT ??= t;
    if (this.gaps.length > 2) this.gap = median(this.gaps);
    const oldest = clamp(1.3 * this.gap, 0.16, 0.36), missed = clamp(1 + 8 * (this.gap - 0.036), 1, 2.4);
    // the size of the player in the last seconds. Leaning into a kick shortens the torso, so not during a swing
    if (!this.swing) push(this.torsos, torso, clamp(3 / this.gap, 9, 45));
    const size = median(this.torsos), mixed = this.names(t, xy, hip, size);
    const ANKLE = mixed ? [ANKLES[1], ANKLES[0]] : ANKLES, KNEE = mixed ? [KNEES[1], KNEES[0]] : KNEES;

    // calm: both feet have been at the same place for a moment, so the player stands
    const spot = ANKLE.flatMap(i => [xy[i][0] / size, xy[i][1] / size]);
    push(this.feet, [t, ...spot], 40);
    const past = this.feet.filter(f => t - f[0] <= Math.max(CALM.TIME, 2.2 * this.gap));
    const calm = t - this.feet[0][0] >= CALM.TIME && past.length > 2
      && past.every(f => Math.hypot(f[1] - spot[0], f[2] - spot[1]) < CALM.MOVE && Math.hypot(f[3] - spot[2], f[4] - spot[3]) < CALM.MOVE);
    world = this.world = this.level(world, calm || (this.learning && t - this.firstT > 1.5));
    const [needLift, needSpeed] = this.needs();

    const speeds = [0, 0], dxs = [0, 0], knees = [0, 0], shins = [0, 0];
    for (const leg of [0, 1]) {
      const a = ANKLE[leg], s = ANKLE[1 - leg], hist = this.hist[leg];
      const raw = (xy[s][1] - xy[a][1]) / size, real = (world[s][1] - world[a][1]) / RULES.TORSO;
      // Learn how this player stands. A foot further back is higher in the picture, but it is not up.
      if (!this.swing && calm && Math.abs(real) < 0.24) this.base[leg] += (1 - Math.exp(-6 * this.gap)) * (raw - this.base[leg]);
      else if (!this.swing && Math.abs(raw) < 0.16) this.base[leg] += (1 - Math.exp(-1.54 * this.gap)) * (raw - this.base[leg]);
      // The picture alone is fooled by a high camera (a foot that comes closer looks lower),
      // so also measure the height with the 3D points and use the bigger one.
      const lift = Math.max(raw - this.base[leg], real);
      const dx = (xy[a][0] - hip[0]) / size;
      this.lift[leg] = lift;
      dxs[leg] = dx;
      knees[leg] = world[KNEE[leg]][2] - world[HIPS[leg]][2];     // z gets smaller towards the camera
      shins[leg] = world[a][2] - world[KNEE[leg]][2];
      this.front[leg] = knees[leg] < -RULES.KNEE_FRONT && shins[leg] < RULES.SHIN_BACK;
      speeds[leg] = fastest(hist, t, lift, dx, oldest) * missed;
      push(hist, [t, lift, dx], 12);
      this.now[leg] = { lift, knee: -knees[leg], shin: shins[leg], speed: speeds[leg],
        ok: [lift > needLift, knees[leg] < -RULES.KNEE_FRONT, shins[leg] < RULES.SHIN_BACK, speeds[leg] > needSpeed] };
      this.explain(t, leg, needLift, needSpeed);
    }
    push(this.log, [t, this.state, ...[0, 1].flatMap(l => [this.now[l].lift, this.now[l].knee, this.now[l].shin, this.now[l].speed]),
      vis[ANKLE[0]], vis[ANKLE[1]], size, median(this.tilts)], 900);
    const up = this.lift[1] > this.lift[0] ? 1 : 0, high = this.lift[up];
    const otherUp = this.upT[1 - up];                   // when the other foot was up last
    if (high > UNSURE.OTHER_UP) this.upT[up] = t;

    // a swing is under way: wait for its highest point, then fire
    if (this.swing) {
      const sw = this.swing, lift = this.lift[sw.leg];
      sw.speed = Math.max(sw.speed, speeds[sw.leg]);
      sw.flat = lift > sw.lift + 0.02 ? 0 : sw.flat + 1;
      const falling = lift < sw.lift - 0.05;
      if (lift > sw.lift) { sw.lift = lift; sw.dx = dxs[sw.leg]; }
      return falling || sw.flat >= 2 || t - sw.t0 >= RULES.MAX_WAIT ? this.fire(t, sw) : null;
    }

    // both feet must come back down before the next kick
    if (!this.armed) {
      if (high < needLift * 0.75 && t - this.lastKick > RULES.REST) this.armed = true;
      return null;
    }
    if (this.learning) return null;                     // how this player stands
    const seen = vis[ANKLE[up]] > 0.25, isUp = seen && high > needLift;
    const now = { leg: up, t0: t, flat: 0, lift: high, dx: dxs[up], speed: speeds[up], side: xy[HIPS[up]][0] > hip[0] ? 1 : -1 };
    const m = this.maybe;
    if (isUp && this.front[up] && speeds[up] > needSpeed) {
      if (m?.down) push(this.events, { t, kind: 'back', text: 'Backswing ignored: foot was behind the knee' }, 12);
      else if (m) now.speed = Math.max(now.speed, m.speed);
      this.maybe = null;
      this.swing = now;
      return null;
    }

    // No clear kick. Maybe the depth is wrong: see the rule for quick feet at the top of this file.
    if (!m) {
      const inside = Math.max(xy[ANKLE[0]][1], xy[ANKLE[1]][1]) < 0.94 * h;      // at the edge the feet are only guessed
      if (high < needLift * UNSURE.LIFT || !seen || !inside || speeds[up] < needSpeed * UNSURE.SPEED || t - otherUp < UNSURE.BEFORE) return null;
      const f = this.feet.findLast(f => t - f[0] >= 0.3) ?? this.feet[0];
      this.maybe = Object.assign(now, { apart: [f[1] - f[3], f[2] - f[4]] });      // how the feet stood before
      return null;
    }
    if (up !== m.leg && high > UNSURE.OTHER_UP) {
      if (m.down) return this.noKick(t, 'Step ignored: both feet moved');
      m.leg = up;                                       // the foot in the air has got the other name
    }
    if (high < needLift * 0.5) m.down ??= t;
    else if (m.down && high > needLift * 0.75) {                                 // up again: that was the backswing
      this.maybe = isUp ? Object.assign(now, { apart: m.apart }) : null;
      return null;
    }
    if (high > m.lift) Object.assign(m, { lift: high, dx: dxs[up] });
    if (!m.down) {
      m.speed = Math.max(m.speed, speeds[up]);
      if (t - m.t0 > UNSURE.LONGEST) this.maybe = null;
      return null;
    }
    const x = spot[2 * m.leg], y = spot[2 * m.leg + 1];
    if (!m.rest || Math.hypot(x - m.rest[1], y - m.rest[2]) > UNSURE.LANDED_MOVE) m.rest = [t, x, y];
    if (t - m.rest[0] < Math.max(UNSURE.LANDED, 0.9 * this.gap)) return null;
    if (Math.hypot(spot[0] - spot[2] - m.apart[0], spot[1] - spot[3] - m.apart[1]) < UNSURE.BACK) return this.fire(t, m);
    return t - m.down < Math.max(UNSURE.PATIENCE, 1.5 * this.gap) ? null : this.noKick(t, 'Step ignored: the foot did not come back');
  }

  noKick(t, text) {
    this.maybe = null;
    push(this.events, { t, kind: 'back', text, tip: FORWARD }, 12);
    return null;
  }

  // Help for a player whose last tries did not count, or null.
  tip(t) {
    const last = this.events.filter(e => t - e.t < 5), tips = last.filter(e => e.tip);
    return tips.length > 1 && !last.some(e => e.kind === 'kick') ? tips.at(-1).tip : null;
  }

  fire(t, sw) {
    this.swing = this.maybe = null;
    this.armed = false;
    this.lastKick = t;
    if (this.tries[sw.leg]) this.tries[sw.leg].kick = true;
    push(this.events, { t, kind: 'kick', text: `Kick with the ${LEG_NAME[sw.leg]} leg` }, 12);
    // a straight kick lands a little to its own side, so take that off first
    return { aimX: clamp((sw.dx - 0.25 * sw.side) / 0.85, -1, 1), aimY: clamp((sw.lift - 0.25) / 0.85, 0, 1),
      power: clamp((sw.speed - 3.5) / 9.5, 0, 1), t, leg: sw.leg, speed: sw.speed };
  }

  // When a foot goes up and down without a kick, note the reason in plain words.
  explain(t, leg, needLift, needSpeed) {
    const m = this.now[leg];
    let tr = this.tries[leg];
    if (m.lift > 0.55 * needLift) {
      tr ??= this.tries[leg] = { t, lift: 0, knee: -9, shin: 9, speed: 0, front: false, kick: false, early: this.learning, late: !this.armed };
      tr.lift = Math.max(tr.lift, m.lift); tr.speed = Math.max(tr.speed, m.speed);
      tr.knee = Math.max(tr.knee, m.knee); tr.shin = Math.min(tr.shin, m.shin);
      tr.front ||= this.front[leg];
    } else if (tr && m.lift < 0.35 * needLift) {
      this.tries[leg] = null;
      if (tr.kick || this.maybe || tr.lift < 0.7 * needLift || this.events.at(-1)?.t > tr.t) return;
      const back = !tr.front && tr.shin > 0.08;
      const [text, tip] = tr.early ? ['Not ready yet: stand still for a moment first', 'Stand still for a moment, then kick']
        : tr.late ? ['Too soon after the last kick']
        : back ? ['Backswing ignored: foot was behind the knee', FORWARD]
        : tr.lift < needLift ? [`No kick: foot only ${(tr.lift * 50).toFixed(0)} cm up, needs ${(needLift * 50).toFixed(0)}`, 'Kick a little higher']
        : !tr.front ? [`No kick: knee only ${(Math.max(0, tr.knee) * 100).toFixed(0)} cm in front, needs ${RULES.KNEE_FRONT * 100}`, FORWARD]
        : tr.speed < needSpeed ? [`No kick: too slow, ${(tr.speed / 2).toFixed(1)} m/s, needs ${(needSpeed / 2).toFixed(1)}`, 'Kick a little faster']
        : ['No kick: the four rules were not true together', 'Kick a little faster'];
      push(this.events, { t, kind: back && !tr.early && !tr.late ? 'back' : 'no', text, tip }, 12);
    }
  }
}

// Is the whole body in the picture? xy in pixels, h = picture height.
// When the head is cut off, MediaPipe squeezes the upper body into a few pixels. When the feet are cut
// off, it squeezes the legs. A whole body gives a shape between 0.5 and 0.9.
export function checkBody(xy, vis, h) {
  const mid = (p, i) => (xy[p[0]][i] + xy[p[1]][i]) / 2;
  const torso = Math.hypot(mid(SHOULDERS, 0) - mid(HIPS, 0), mid(SHOULDERS, 1) - mid(HIPS, 1));
  const leg = Math.max(...[0, 1].map(i => Math.hypot(xy[ANKLES[i]][0] - xy[HIPS[i]][0], xy[ANKLES[i]][1] - xy[HIPS[i]][1])));
  const shape = torso / Math.max(leg, 1);
  let feet = ANKLES.map(a => vis[a] > 0.4 && xy[a][1] > 0 && xy[a][1] < h * 0.995);
  if (shape >= 1.25) feet = [false, false];
  return {
    whole: shape > 0.33 && shape < 1.25,               // numbers from half a body are wrong, so do not use them
    head: xy[NOSE][1] > 0.005 * h && shape >= 0.33,
    feet,
    hand: WRISTS.some(k => xy[k][1] < xy[NOSE][1] - 0.02 * h && vis[k] > 0.5),
  };
}
