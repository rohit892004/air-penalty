// kicks.js - "did the player just kick, and where?"
//
// There is no real ball. We watch both legs and call one kick when a foot swings FORWARD and UP.
// The call comes at once, so the ball flies without delay. In the next pictures the direction gets clearer,
// so the same kick object changes a little until kick.sure is true. See follow().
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
//
// A webcam on top of a big screen looks down on the player. Then the kicking foot does not go up in the picture,
// it goes down. fromAbove() finds these kicks.
//
// A light movement of a leg is no kick. The foot must be faster than LEAST, and the faster it is, the harder the shot.
// A foot that was only seen behind its knee must be much faster, because a leg that only bends back is no kick either.
// And it must go past its place, at least PAST metres. A leg that only swings a little stops there.

export const NOSE = 0;
export const SHOULDERS = [11, 12], HIPS = [23, 24], KNEES = [25, 26], ANKLES = [27, 28], WRISTS = [15, 16];
// The picture is mirrored like a selfie, so MediaPipe's "left" leg is the player's right one.
export const LEG_NAME = ['right', 'left'];
export const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [27, 31], [24, 26], [26, 28], [28, 32]];

export const RULES = {
  LIFT: 0.28,        // torsos, how high the foot must be
  SPEED: 1.5,        // torsos per second, from here on the game looks at a foot
  LEAST: 5,          // torsos per second, a slower foot is no kick (2.5 metres per second)
  BACK: 8.7,         // the same for a foot that was only seen behind its knee
  PAST: 0.11,        // metres. So far the foot goes past its place, to the front or to the side
  SURE: 9.5,         // but a foot as fast as this is a kick at once, nobody waits for that
  SOFT: 4.2,         // a foot as fast as this gives the softest shot,
  HARD: 15,          // and this the hardest one
  KNEE_FRONT: 0.20,  // metres the knee must be in front of the hip
  SHIN_BACK: 0.03,   // metres the foot may still be behind the knee
  TORSO: 0.50,       // metres, only used to compare the 3D points with the picture
  MAX_WAIT: 0.10,    // so many seconds after the call the direction can still change
  REST: 0.5,         // minimum seconds between two kicks
};
// The backswing of a hard kick brings the foot up to the hips, and then the camera can take it for a foot in front.
const BEHIND = {
  SHIN: 0.12,        // metres. So far behind the knee a foot is behind for sure,
  NEAR: 0.4,         // torsos. As long as it is still near that place, it is still behind,
  TIME: 0.3,         // but not longer than so many seconds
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
  SWUNG: 0.3,        // when a foot was so far back
  THROUGH: 0.1,      // and then goes so far past its place, nobody has to wait for that
};
// For a kick seen from above.
const ABOVE = {
  AWAY: 0.16,        // so far from its place a foot is moving
  STAND: 0.14,       // the other foot may move so far and still stands,
  STOOD: 0.5,        // when it did not move at all in the last so many seconds
  STARTED: 0.6,      // the kicking foot was at its place so many seconds ago
  BODY: 0.16,        // so far the hips may move away from the standing foot, otherwise it is a step
  STEADY: 0.2,       // and so far at any time during a slow kick
  SPEED: 5,          // a quick foot comes down so fast, torsos per second. It counts at once
  DOWN: 0.1,         // when it is so far below its place,
  UP: 0.3,           // or when it was so far back before and now is at its place.
  SLOW: 2.2,         // A slower foot counts too,
  FRONT: 0.14,       // when it is so far below its place
  BACKSWING: 0.2,    // and was so far back before. Without a backswing it can also be a step,
  BACK: 0.75,        // so then it must go back: only this part of the way is left
  LONGEST: 1.2,      // a movement that takes longer is no kick,
  LONGER: 1.6,       // or this long when the foot is in front
};
// The player stands when both feet moved less than MOVE for TIME seconds.
const CALM = { TIME: 0.4, MOVE: 0.07 };

// MediaPipe sometimes puts both feet to wrong places for one picture. Then they jump to different sides at the same moment,
// farther than SIDE torsos. Nobody can do that while he kicks, so this picture says nothing about the speed of a foot.
// After TIME seconds we believe it.
const JUMP = { SIDE: 0.25, TIME: 0.25 };

const FORWARD = 'Kick forward, towards the camera', HARDER = 'Kick harder!';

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
    this.jump = false;                               // both feet jump in this picture, see JUMP
    this.legs = null;
    this.base = [0, 0];
    this.open = null;                                // the last kick, while its direction can still change
    this.maybe = null;                               // a quick foot: a kick, a backswing or a step
    this.upT = [-9, -9];                             // when each foot was up last
    this.back = [null, null];                        // where each foot was behind its knee last: [time, x, y]
    this.home = [null, null];                        // where each foot stands: [x, y, time]
    this.nearT = [-9, -9];                           // when each foot was at its place last
    this.hips = [];                                  // where the hips were while both feet stood: [time, x]
    this.hipHome = this.hipAt = null;
    this.move = null;                                // a foot on its way, for kicks seen from above
    this.path = [[], []];                            // where each foot was in space: [time, x, y, z] in metres
    this.deep = [0, 0];                              // how fast each foot is in space, torsos per second. A foot that comes straight at the camera hardly moves in the picture
    this.tops = [[], []];                            // and how fast it was in the last second: [time, speed]
    this.stood = [null, null];                       // how far in front of the hips each foot stands, metres
    this.past = [[], []];                            // how far each foot is away from its place: [time, to the side, down, to the front], metres
    this.armed = true;
    this.kicked = null;                              // the last kick: its leg, and how high the foot is while it is still up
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
    if (this.open) return 'swing';
    return this.armed ? 'ready' : 'wait';
  }

  // A movement has begun that can become a kick.
  get moving() { return !!(this.open || this.maybe || this.move); }

  // The player left the picture in the middle of a movement.
  drop() { this.close(); this.maybe = this.move = null; }

  // Smallest foot height for a kick at this sensitivity, and the speed from which on we look at a foot.
  needs() { return [RULES.LIFT / this.sensitivity, RULES.SPEED / this.sensitivity]; }
  // A slower foot is no kick.
  get least() { return RULES.LEAST / this.sensitivity; }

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
    // The player looks at the screen, so his right hip is on the right. If not, MediaPipe thinks that it sees his back.
    const wide = (xy[HIPS[0]][0] - xy[HIPS[1]][0]) / size, turned = wide < 0;
    if (Math.abs(wide) < 0.1) { if (t - this.wideT < 0.25) return null; }      // it changes its mind just now, so these points are wrong
    else {
      this.wideT = t;
      if (turned) mixed = true;
      else if (old?.turned) mixed = false;
    }
    this.legs = { t, mixed, turned, at: mixed ? [at[1], at[0]] : at };
    return mixed;
  }

  // t: seconds. xy: 33 points in pixels of the mirrored picture. world: 33 points in metres. vis: 33 values 0..1.
  // h: height of the picture in pixels.
  // Returns a kick or null: {t, at: when the foot would hit a ball, leg, speed, power 0..1, sure,
  // aimX -1..1, aimY 0..1, null when nobody can tell}.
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
    if (!this.open) push(this.torsos, torso, clamp(3 / this.gap, 9, 45));
    const size = median(this.torsos), legs = this.legs, mixed = this.names(t, xy, hip, size);
    if (mixed === null) return null;
    const ANKLE = mixed ? [ANKLES[1], ANKLES[0]] : ANKLES, KNEE = mixed ? [KNEES[1], KNEES[0]] : KNEES;

    // calm: both feet have been at the same place for a moment, so the player stands
    const spot = ANKLE.flatMap(i => [xy[i][0] / size, xy[i][1] / size]), was = this.feet.at(-1);
    this.jump = false;
    if (was && t - was[0] < Math.max(JUMP.TIME, 2.5 * this.gap)) {
      const right = spot[0] - was[1], left = spot[2] - was[3];
      this.jump = right * left < 0 && Math.min(Math.abs(right), Math.abs(left)) > JUMP.SIDE;
    }
    if (this.jump) this.legs = legs; else push(this.feet, [t, ...spot], 40);
    const past = this.feet.filter(f => t - f[0] <= Math.max(CALM.TIME, 2.2 * this.gap));
    const calm = t - this.feet[0][0] >= CALM.TIME && past.length > 2
      && past.every(f => Math.hypot(f[1] - spot[0], f[2] - spot[1]) < CALM.MOVE && Math.hypot(f[3] - spot[2], f[4] - spot[3]) < CALM.MOVE);
    this.stand(t, spot, [hip[0] / size, hip[1] / size]);
    world = this.world = this.level(world, calm || (this.learning && t - this.firstT > 1.5));
    const [needLift, needSpeed] = this.needs();

    const speeds = [0, 0], dxs = [0, 0], knees = [0, 0], shins = [0, 0], at = leg => [spot[2 * leg], spot[2 * leg + 1]];
    for (const leg of [0, 1]) {
      const a = ANKLE[leg], s = ANKLE[1 - leg], hist = this.hist[leg];
      const raw = (xy[s][1] - xy[a][1]) / size, real = (world[s][1] - world[a][1]) / RULES.TORSO;
      // Learn how this player stands. A foot further back is higher in the picture, but it is not up.
      if (!this.open && calm && Math.abs(real) < 0.24) this.base[leg] += (1 - Math.exp(-6 * this.gap)) * (raw - this.base[leg]);
      else if (!this.open && Math.abs(raw) < 0.16) this.base[leg] += (1 - Math.exp(-1.54 * this.gap)) * (raw - this.base[leg]);
      // The picture alone is fooled by a high camera (a foot that comes closer looks lower),
      // so also measure the height with the 3D points and use the bigger one.
      const lift = Math.max(raw - this.base[leg], real);
      const dx = (xy[a][0] - hip[0]) / size;
      this.lift[leg] = lift;
      dxs[leg] = dx;
      knees[leg] = world[KNEE[leg]][2] - world[HIPS[leg]][2];     // z gets smaller towards the camera
      shins[leg] = world[a][2] - world[KNEE[leg]][2];
      if (lift > needLift && shins[leg] > BEHIND.SHIN) this.back[leg] = [t, ...at(leg)];
      const b = this.back[leg], behind = !!b && t - b[0] < BEHIND.TIME && Math.hypot(at(leg)[0] - b[1], at(leg)[1] - b[2]) < BEHIND.NEAR;
      this.front[leg] = knees[leg] < -RULES.KNEE_FRONT && shins[leg] < RULES.SHIN_BACK && !behind;
      speeds[leg] = this.jump ? 0 : fastest(hist, t, lift, dx, oldest) * missed;
      if (!this.jump) push(hist, [t, lift, dx], 12);
    }
    this.space(t, xy, hip, size, ANKLE, oldest, missed, spot);
    const flat = [...speeds];                           // the speed in the picture alone
    for (const leg of [0, 1]) {
      const speed = (flat[leg] + this.deep[leg]) / 2;
      speeds[leg] = Math.max(flat[leg], this.deep[leg]);
      this.now[leg] = { lift: this.lift[leg], knee: -knees[leg], shin: shins[leg], speed,
        ok: [this.lift[leg] > needLift, knees[leg] < -RULES.KNEE_FRONT, shins[leg] < RULES.SHIN_BACK, speed >= this.least] };
      this.explain(t, leg, needLift);
    }
    push(this.log, [t, this.state, ...[0, 1].flatMap(l => [this.now[l].lift, this.now[l].knee, this.now[l].shin, this.now[l].speed]),
      vis[ANKLE[0]], vis[ANKLE[1]], size, median(this.tilts)], 900);
    const up = this.lift[1] > this.lift[0] ? 1 : 0, high = this.lift[up];
    const otherUp = this.upT[1 - up];                   // when the other foot was up last
    if (high > UNSURE.OTHER_UP) this.upT[up] = t;

    // the ball is already on its way: only its direction can still get better
    if (this.open) this.follow(t, spot, hip[0] / size, dxs, flat);
    return this.rules(t, xy, vis, h, { spot, hip, size, up, high, otherUp, dxs, speeds, flat, needLift, needSpeed, oldest, ANKLE });
  }

  // How fast is each foot in space, not only in the picture? And how far is it away from its place?
  space(t, xy, hip, size, ANKLE, oldest, missed, spot) {
    if (this.jump) { this.deep = [0, 0]; return; }
    const w = this.world, mid = (w[HIPS[0]][2] + w[HIPS[1]][2]) / 2, stands = this.home[0] && this.home[1] && this.away(spot).every(a => a < 0.06);
    for (const leg of [0, 1]) {
      const a = ANKLE[leg], x = (xy[a][0] - hip[0]) / size * RULES.TORSO, z = mid - w[a][2], up = w[ANKLE[1 - leg]][1] - w[a][1];
      let best = 0;
      for (const [t0, x0, up0, z0] of this.path[leg]) if (t - t0 >= 0.05 && t - t0 <= oldest) best = Math.max(best, Math.hypot(x - x0, up - up0, z - z0) / (t - t0));
      this.deep[leg] = best / RULES.TORSO * missed;
      push(this.path[leg], [t, x, up, z], 12);
      push(this.tops[leg], [t, this.deep[leg]], 40);
      if (stands) this.stood[leg] = (this.stood[leg] ?? z) + 0.25 * (z - (this.stood[leg] ?? z));
      const place = this.home[leg], side = place ? spot[2 * leg] - place[0] : 0, down = place ? spot[2 * leg + 1] - place[1] : 0;
      push(this.past[leg], [t, side * RULES.TORSO, down * RULES.TORSO, z - (this.stood[leg] ?? z)], 40);
    }
  }

  // The rules at the top of this file.
  rules(t, xy, vis, h, { spot, hip, size, up, high, otherUp, dxs, speeds, flat, needLift, needSpeed, oldest, ANKLE }) {
    // both feet must come back down before the next kick
    if (!this.armed) {
      if ((high < needLift * 0.75 || (this.home[0] && this.home[1] && this.away(spot).every(a => a < 0.18))) && t - this.lastKick > RULES.REST) this.armed = true;
      this.move = null;
      return null;
    }
    if (this.learning) return null;                     // how this player stands
    const seen = vis[ANKLE[up]] > 0.25, isUp = seen && high > needLift;
    const now = { leg: up, name: up, t0: t, at: this.since(up, t), flat: 0, lift: high, dx: dxs[up], speed: flat[up], side: xy[HIPS[up]][0] > hip[0] ? 1 : -1 };
    const m = this.maybe;
    if (isUp && this.front[up] && speeds[up] > needSpeed) {
      if (m?.down) push(this.events, { t, kind: 'back', text: 'Backswing ignored: foot was behind the knee' }, 12);
      else if (m) now.speed = Math.max(now.speed, m.speed);
      return this.fire(t, now);
    }
    const above = this.fromAbove(t, spot, [hip[0] / size, hip[1] / size], h / size, vis[ANKLE[0]] > 0.25 && vis[ANKLE[1]] > 0.25, oldest);
    if (above) return above;

    // No clear kick. Maybe the depth is wrong: see the rule for quick feet at the top of this file.
    if (!m) {
      const inside = Math.max(xy[ANKLE[0]][1], xy[ANKLE[1]][1]) < 0.94 * h;      // at the edge the feet are only guessed
      if (high < needLift * UNSURE.LIFT || !seen || !inside || speeds[up] < needSpeed * UNSURE.SPEED || t - otherUp < UNSURE.BEFORE) return null;
      const f = this.feet.filter(f => t - f[0] >= 0.3).pop() ?? this.feet[0];
      this.maybe = Object.assign(now, { apart: [f[1] - f[3], f[2] - f[4]], homes: [...this.home], went: [0, 0], x: [0, 0], way: [] });      // how the feet stood before
      this.whoMoves(spot);
      return null;
    }
    this.whoMoves(spot);
    // A kicking foot in front is lower in the picture, so the other one only seems to be up. Then it is still at its place.
    if (up !== m.leg && high > UNSURE.OTHER_UP && !(m.homes[up] && Math.hypot(spot[2 * up] - m.homes[up][0], spot[2 * up + 1] - m.homes[up][1]) < ABOVE.STAND)) {
      if (m.down) return this.noKick(t, 'Step ignored: both feet moved');
      m.leg = up;                                       // the foot in the air has got the other name
    }
    if (high < needLift * 0.5) m.down ??= t;
    else if (m.down && high > needLift * 0.75) {                                 // up again: that was the backswing
      this.maybe = isUp ? Object.assign(now, { apart: m.apart, homes: m.homes, went: m.went, x: m.x, way: [] }) : null;
      return null;
    }
    if (high > m.lift) Object.assign(m, { lift: high, dx: dxs[up], topT: t });
    if (!m.down) {
      m.speed = Math.max(m.speed, flat[up]);
      if (t - m.t0 > UNSURE.LONGEST) this.maybe = null;
      return null;
    }
    const w = m.way[m.name], back = w ? Math.hypot(w.x, w.y) : 0;               // w: its highest point and the way from there, see whoMoves()
    if (back > UNSURE.SWUNG && w.gone > back + UNSURE.THROUGH) {                 // a backswing, and then the foot went through its place
      const kick = this.fire(t, Object.assign(m, { behind: true, above: w.side, at: t, topAt: w.at }));
      if (kick || !this.maybe) return kick;
    }
    const x = spot[2 * m.leg], y = spot[2 * m.leg + 1];
    if (!m.rest || Math.hypot(x - m.rest[1], y - m.rest[2]) > UNSURE.LANDED_MOVE) m.rest = [t, x, y];
    if (t - m.rest[0] < Math.max(UNSURE.LANDED, 0.9 * this.gap)) return null;
    if (Math.hypot(spot[0] - spot[2] - m.apart[0], spot[1] - spot[3] - m.apart[1]) < UNSURE.BACK) {
      const other = 1 - m.name;
      m.at = ((m.topT ?? m.t0) + m.down) / 2;           // somewhere between its highest point and the floor
      m.behind = this.back[m.leg]?.[0] >= m.t0 - 0.05;
      if (m.went[other] > 0.2 && m.went[other] > 1.5 * m.went[m.name]) return this.fire(t, { leg: other, speed: m.speed, t0: m.t0, topAt: m.way[other]?.at, back: true, behind: m.behind, above: m.x[other], at: m.at });
      if (w?.gone > 0.3 && (m.behind || w.gone > 1.25 * back)) m.above = w.side;                 // its highest point was only the backswing
      return this.fire(t, Object.assign(m, { topAt: w?.at, back: true }));
    }
    return t - m.down < Math.max(UNSURE.PATIENCE, 1.5 * this.gap) ? null : this.noKick(t, 'Step ignored: the foot did not come back');
  }

  // Which foot really leaves its place? Seen from above the kicking foot is the lower one.
  // way: its highest point, and how far to the side it goes from there.
  whoMoves(spot) {
    const m = this.maybe;
    m.homes.forEach((place, leg) => {
      if (!place) return;
      const x = spot[2 * leg] - place[0], y = spot[2 * leg + 1] - place[1], far = Math.hypot(x, y), w = (m.way[leg] ??= { x, y, gone: 0, side: x, at: this.lastT });
      if (far > m.went[leg]) { m.went[leg] = far; m.x[leg] = x; }
      const gone = Math.hypot(x - w.x, y - w.y);
      if (y <= w.y) Object.assign(w, { x, y, gone: 0, side: x, at: this.lastT }); else if (gone > w.gone) { w.gone = gone; w.side = x; }
    });
  }

  // Where does each foot stand? A foot stands when it stayed at one place for a moment.
  stand(t, spot, hip) {
    // Nobody can jump that far. The camera or MediaPipe made a jump, so the old places are worth nothing.
    const old = this.hipAt;
    this.hipAt = [t, ...hip];
    if (old && Math.hypot(hip[0] - old[1], hip[1] - old[2]) > Math.max(0.2, 6 * (t - old[0]))) {
      this.home = [null, null];
      this.hips = [];
      this.hipHome = this.move = null;
    }
    const list = this.feet.filter(f => t - f[0] <= Math.max(0.2, 1.9 * this.gap));
    if (list.length < 3 && !(this.gap > 0.1 && list.length > 1)) return;
    for (const leg of [0, 1]) {
      const x = spot[2 * leg], y = spot[2 * leg + 1], home = this.home[leg];
      if (this.move?.leg === leg || (!this.armed && this.kicked.leg === leg && this.lift[leg] > this.kicked.up)) continue;      // up in the air
      if (!list.every(f => Math.hypot(f[1 + 2 * leg] - x, f[2 + 2 * leg] - y) < CALM.MOVE)) continue;
      if (home && Math.hypot(home[0] - x, home[1] - y) > 0.1) this.hips = [];
      this.home[leg] = [x, y, t];
    }
    const away = this.away(spot);
    away.forEach((a, leg) => { if (a < 0.12) this.nearT[leg] = t; });
    if (this.move || away.some(a => a > 0.1)) return;
    this.hipHome = hip;
    push(this.hips, [t, hip[0]], 60);
  }

  away(spot) { return [0, 1].map(leg => (this.home[leg] ? Math.hypot(spot[2 * leg] - this.home[leg][0], spot[2 * leg + 1] - this.home[leg][1]) : 0)); }

  // A camera on top of a big screen looks down on the player. Then a foot that kicks forward does not go up in the
  // picture. It goes down, past its place, while the other foot and the hips stay where they are.
  fromAbove(t, spot, hip, h, seen, oldest) {
    const at = leg => [spot[2 * leg], spot[2 * leg + 1]], dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let m = this.move;
    if (!m) {
      const away = this.away(spot), leg = away[1] > away[0] ? 1 : 0, other = 1 - leg, [a, b] = [this.home[leg], this.home[other]];
      if (!a || !b || !seen || away[leg] < ABOVE.AWAY || away[other] > ABOVE.STAND || t - b[2] > Math.max(ABOVE.STOOD, 1.6 * this.gap)) return null;
      if (this.nearT[leg] <= this.lastKick || t - this.nearT[leg] > Math.max(ABOVE.STARTED, 2.2 * this.gap) || Math.max(a[1], b[1]) > 0.995 * h) return null;      // it did not start at its place
      // The hips go over the standing foot before the other foot leaves the floor. So take their place from a longer time.
      const hips = this.hips.filter(p => t - p[0] < 1.5).map(p => p[1]), mid = hips.length ? median(hips) : hip[0];
      m = this.move = { leg, name: leg, t0: t, from: a, other: b, hip: this.hipHome ?? hip, mid, drop: 0, up: 0, body: 0, low: null, bad: 0,
        track: this.feet.slice(-8, -1).map(f => [f[0], f[1 + 2 * leg], f[2 + 2 * leg]]) };
    }
    // the names of the feet can change in the air: the one at the place of the standing foot is the standing one
    let p = at(m.leg), q = at(1 - m.leg);
    if (dist(p, m.other) < dist(q, m.other) && dist(q, m.other) > ABOVE.STAND) { m.leg = 1 - m.leg; [p, q] = [q, p]; }
    // here: the foot is just at the ball. Where it goes from there shows the direction
    const kick = (x, here = false) => this.fire(t, { leg: m.name, foot: m.leg, speed: m.drop, t0: m.t0, topAt: m.topAt, behind: here, above: x, at: m.passT ?? (here ? t : t - 0.05), move: m, down: m.low?.down ?? 0, here, gone: m.gone, flat: 0 });
    m.bad = dist(q, m.other) > ABOVE.STAND ? m.bad + 1 : 0;
    if (m.bad > (this.gap > 0.1 ? 0 : 1) || t - m.t0 > (m.low ? ABOVE.LONGER : ABOVE.LONGEST)) {
      // MediaPipe can put both points on the kicking foot when the legs cross. Then the kick is already clear.
      if (m.sure) return kick(m.low.x);
      this.move = null;
      return null;
    }

    const down = p[1] - m.from[1], x = p[0] - m.from[0] - (hip[0] - m.mid);      // how far in front and how far to the side
    if (!this.jump) for (const [t0, x0, y0] of m.track) {
      const dt = t - t0;
      if (dt < 0.03 || dt > oldest) continue;
      if (p[1] - y0 > 0.5 * dist(p, [x0, y0])) m.drop = Math.max(m.drop, dist(p, [x0, y0]) / dt);
    }
    // the moment when the foot comes past its place from behind: there it would hit a ball
    const before = m.track.at(-1);
    if (before && before[2] - m.from[1] < 0 && down >= 0) m.passT = before[0] + (t - before[0]) * clamp((m.from[1] - before[2]) / Math.max(1e-6, p[1] - before[2]), 0, 1);
    if (!this.jump) push(m.track, [t, ...p], 12);
    // the highest point of the backswing, and how far to the side the foot goes from there
    if (!m.top || -down >= m.up) { m.up = Math.max(m.up, -down); m.top = p; m.topAt = t; m.gone = 0; m.side = x; } else if (dist(p, m.top) > m.gone) { m.gone = dist(p, m.top); m.side = x; }
    if (down > (m.low?.down ?? ABOVE.DOWN)) m.low = { down, x };

    // In a kick the hips go over the standing foot. In a step they go away from it.
    const over = (hip[0] - m.hip[0]) * Math.sign(m.other[0] - m.hip[0]), room = Math.abs(m.other[0] - m.hip[0]) + 0.1;
    const body = Math.hypot(over > 0 ? Math.max(0, over - room) : over, hip[1] - m.hip[1]);
    m.body = Math.max(m.body, body);

    const speed = m.drop * this.sensitivity;
    m.sure = speed > ABOVE.SPEED && body < ABOVE.BODY && down > ABOVE.DOWN && m.up > ABOVE.UP;
    if (speed > ABOVE.SPEED && body < ABOVE.BODY) {
      if (down > ABOVE.DOWN) return kick(m.low.x);
      // seen from the middle height the foot comes straight at the camera, so it only drops back to its place
      else if (m.up > ABOVE.UP && down > -Math.max(0.12, 0.4 * (p[1] - (before?.[2] ?? p[1])))) return kick(m.side, true);
    }
    if (speed > ABOVE.SLOW && m.body < ABOVE.STEADY && m.low?.down > ABOVE.FRONT && (m.up > ABOVE.BACKSWING || down < ABOVE.BACK * m.low.down)) return kick(m.low.x);
    if (dist(p, m.from) < 0.1 && t - m.t0 > 0.5) this.move = null;                 // it came back very slowly
    return null;
  }

  // How far did a foot go past its place? In metres. topAt: when it was at the highest point of its backswing, if there was one.
  pastPlace(leg, t, topAt) {
    const list = this.past[leg].filter(p => p[0] >= (topAt ?? t - 0.2)), [, x, y] = (topAt !== undefined && list[0]) || [0, 0, 0], back = Math.hypot(x, y);
    let picture = 0, front = 0;
    for (const [, side, down, z] of list) {
      if (Math.hypot(side - x, down - y) > 0.9 * back) picture = Math.max(picture, Math.hypot(side, down));      // it is not on its way back from there any more
      front = Math.max(front, z);
    }
    return Math.hypot(picture, front);
  }

  soft(speed) { return `No kick: the leg moved only a little, ${(speed / 2).toFixed(1)} m/s. A kick needs ${(this.least / 2).toFixed(1)}`; }

  noKick(t, text, tip = FORWARD) {
    this.maybe = null;
    push(this.events, { t, kind: 'back', text, tip }, 12);
    return null;
  }

  // Help for a player whose last tries did not count, or null.
  tip(t) {
    const last = this.events.filter(e => t - e.t < 5), tips = last.filter(e => e.tip);
    return tips.length > 1 && !last.some(e => e.kind === 'kick') ? tips.at(-1).tip : null;
  }

  // When did this foot leave the level of the other one? That is the moment when it would hit a ball.
  since(leg, t) {
    const list = this.hist[leg];
    for (let i = list.length - 1; i > 0; i--) {
      const [t1, b] = list[i], [t0, a] = list[i - 1];
      if (t - t0 > 0.4) break;
      if (a < 0.12 && b >= 0.12) return t0 + (t1 - t0) * clamp((0.12 - a) / (b - a), 0, 1);
    }
    return t - 0.06;
  }

  // The ball flies at once. Where to gets better in the next pictures, see follow().
  fire(t, sw) {
    sw.deep = Math.max(this.deep[sw.leg], ...this.tops[sw.leg].filter(v => v[0] >= Math.min(sw.t0, t - 0.2) - 0.05).map(v => v[1]));
    const speed = (sw.speed + sw.deep) / 2;            // the picture and the depth: the middle is nearest to the truth
    if (sw.behind ? Math.max(sw.speed, sw.deep) < RULES.BACK / this.sensitivity : speed < this.least) {      // only a light movement
      if (sw.move) return null;                        // it can still get faster
      return this.maybe ? this.noKick(t, this.soft(speed), HARDER) : null;
    }
    // back: the foot is at its place again, so now we know how far it went
    if ((speed < RULES.SURE / this.sensitivity || sw.back) && this.pastPlace(sw.foot ?? sw.leg, t, sw.topAt) < RULES.PAST / this.sensitivity) return sw.back ? this.noKick(t, 'No kick: the foot did not go forward') : null;
    this.drop();
    this.armed = false;
    this.lastKick = t;
    this.kicked = { leg: sw.leg, up: sw.above === undefined ? sw.lift / 2 : 0.6 };
    if (this.tries[sw.leg]) this.tries[sw.leg].kick = true;
    push(this.events, { t, kind: 'kick', text: `Kick with the ${LEG_NAME[sw.leg]} leg` }, 12);
    const kick = { t, at: sw.at ?? t, leg: sw.leg, power: 0, sure: false };
    this.open = { kick, sw, t0: t };
    this.aim(kick, sw);
    return kick;
  }

  aim(kick, sw) {
    kick.speed = (sw.speed + sw.deep) / 2;
    kick.power = clamp((kick.speed - RULES.SOFT) / (RULES.HARD - RULES.SOFT), 0, 1);
    // from above nobody can see how high the foot is, so the game decides about the height
    if (sw.above !== undefined) { kick.aimX = clamp(sw.above / 0.6, -1, 1); kick.aimY = null; }
    // a straight kick lands a little to its own side, so take that off first
    else { kick.aimX = clamp((sw.dx - 0.25 * sw.side) / 0.85, -1, 1); kick.aimY = clamp((sw.lift - 0.25) / 0.85, 0, 1); }
  }

  // Until the foot is at its highest point (or lowest, seen from above) its direction gets clearer with every picture.
  follow(t, spot, hip, dxs, flat) {
    const { kick, sw, t0 } = this.open, m = sw.move;
    let done = t - t0 >= RULES.MAX_WAIT;
    sw.deep = Math.max(sw.deep, this.deep[sw.leg]);
    if (sw.above === undefined) {
      const lift = this.lift[sw.leg];
      sw.speed = Math.max(sw.speed, flat[sw.leg]);
      sw.flat = lift > sw.lift + 0.02 ? 0 : sw.flat + 1;
      if (lift < sw.lift - 0.05 || sw.flat >= 2) done = true;
      if (lift > sw.lift) { sw.lift = lift; sw.dx = dxs[sw.leg]; this.kicked.up = lift / 2; }
    } else if (m) {
      const at = leg => [spot[2 * leg], spot[2 * leg + 1]], far = p => Math.hypot(p[0] - m.other[0], p[1] - m.other[1]);
      let p = at(m.leg); const q = at(1 - m.leg);
      if (far(p) < far(q) && far(q) > ABOVE.STAND) p = q;
      const down = p[1] - m.from[1], gone = sw.here ? Math.hypot(p[0] - m.top[0], p[1] - m.top[1]) : 0;
      if (sw.here ? gone > sw.gone : down > sw.down) { sw.down = down; sw.gone = gone; sw.above = p[0] - m.from[0] - (hip - m.mid); sw.flat = 0; } else if (++sw.flat >= 2) done = true;
      const [, x, y, when] = sw.last ?? [0, ...p, t], dt = t - when;
      if (dt > 0.03) sw.speed = Math.max(sw.speed, Math.hypot(p[0] - x, p[1] - y) / dt);
      sw.last = [0, ...p, t];
    } else done = true;
    this.aim(kick, sw);
    if (done) this.close();
  }

  close() { if (this.open) { this.open.kick.sure = true; this.open = null; } }

  // When a foot goes up and down without a kick, note the reason in plain words.
  explain(t, leg, needLift) {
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
        : tr.speed < this.least ? [this.soft(tr.speed), HARDER]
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
    // A hand over the head, or next to it with the forearm up. A camera on top of a screen often does not see
    // what is over the head, so the second one is the better sign there.
    hand: WRISTS.some(k => {
      const [x, y] = xy[k], elbow = k - 2, side = Math.abs(x - mid(SHOULDERS, 0)), wide = Math.abs(xy[SHOULDERS[0]][0] - xy[SHOULDERS[1]][0]);
      if (vis[k] < 0.5) return false;
      return y < xy[NOSE][1] - 0.02 * h
        || (vis[elbow] > 0.5 && y < (xy[NOSE][1] + mid(SHOULDERS, 1)) / 2 && xy[elbow][1] - y > 0.3 * torso && side > 0.75 * wide && side < 2.5 * wide);
    }),
  };
}
