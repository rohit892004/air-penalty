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

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const median = list => {
  const s = [...list].sort((a, b) => a - b), n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0;
};
const push = (list, v, max) => { list.push(v); if (list.length > max) list.shift(); };

export class KickDetector {
  constructor(sensitivity = 1) {
    this.sensitivity = sensitivity;
    this.torsos = [];
    this.reset();
  }

  reset() {
    this.hist = [[], []];
    this.base = [0, 0];
    this.swing = null;
    this.armed = true;
    this.lastKick = -9;
    this.lift = [0, 0];
    this.front = [false, false];
    this.tilts = [];
    // only for the debug screens and the report file
    this.world = null;
    this.now = [0, 1].map(() => ({ lift: 0, knee: 0, shin: 0, speed: 0, ok: [false, false, false, false] }));
    this.tries = [null, null];
    this.log = [];
    this.events = [];
  }

  get state() {
    if (this.tilts.length < 10) return 'learning';
    if (this.swing) return 'swing';
    return this.armed ? 'ready' : 'wait';
  }

  // Smallest foot height and foot speed for a kick at this sensitivity.
  needs() { return [RULES.LIFT / this.sensitivity, RULES.SPEED / this.sensitivity]; }

  // A camera on top of a screen looks down, a laptop camera looks up. While the player stands still,
  // the line from hips to feet shows us that tilt, so we can turn the points level.
  level(world) {
    const mid = i => (world[ANKLES[0]][i] + world[ANKLES[1]][i] - world[HIPS[0]][i] - world[HIPS[1]][i]) / 2;
    const still = Math.max(Math.abs(this.lift[0]), Math.abs(this.lift[1])) < 0.12 && !this.swing;
    if ((still || !this.tilts.length) && mid(1) > 0.4) push(this.tilts, clamp(Math.atan2(mid(2), mid(1)), -0.6, 0.6), 60);
    const a = median(this.tilts), c = Math.cos(a), s = Math.sin(a);
    return world.map(p => [p[0], p[1] * c + p[2] * s, p[2] * c - p[1] * s]);
  }

  // t: seconds. xy: 33 points in pixels of the mirrored picture. world: 33 points in metres. vis: 33 values 0..1.
  // Returns a kick {aimX -1..1, aimY 0..1, power 0..1, t, leg, speed} or null.
  update(t, xy, world, vis) {
    const hip = [0, 1].map(i => (xy[HIPS[0]][i] + xy[HIPS[1]][i]) / 2);
    const sho = [0, 1].map(i => (xy[SHOULDERS[0]][i] + xy[SHOULDERS[1]][i]) / 2);
    const torso = Math.hypot(sho[0] - hip[0], sho[1] - hip[1]);
    if (torso < 8) return null;
    if (!this.swing) push(this.torsos, torso, 45);      // leaning into a kick shortens the torso, so freeze it then
    const size = median(this.torsos);
    world = this.world = this.level(world);
    const [needLift, needSpeed] = this.needs();

    const speeds = [0, 0];
    for (const leg of [0, 1]) {
      const a = ANKLES[leg], s = ANKLES[1 - leg], hist = this.hist[leg];
      const raw = (xy[s][1] - xy[a][1]) / size;
      if (Math.abs(raw) < 0.16 && !this.swing) this.base[leg] += 0.05 * (raw - this.base[leg]);   // learn how this player stands
      // The picture alone is fooled by a high camera (a foot that comes closer looks lower),
      // so also measure the height with the 3D points and use the bigger one.
      const lift = Math.max(raw - this.base[leg], (world[s][1] - world[a][1]) / RULES.TORSO);
      const dx = (xy[a][0] - hip[0]) / size;
      push(hist, [t, lift, dx], 12);
      this.lift[leg] = lift;
      const knee = world[KNEES[leg]][2] - world[HIPS[leg]][2];     // z gets smaller towards the camera
      const shin = world[a][2] - world[KNEES[leg]][2];
      this.front[leg] = knee < -RULES.KNEE_FRONT && shin < RULES.SHIN_BACK;
      let best = 0;
      for (const [t0, l0, x0] of hist) {
        const dt = t - t0;
        if (dt >= 0.03 && dt <= 0.16) best = Math.max(best, Math.hypot(lift - l0, 0.6 * (dx - x0)) / dt);
      }
      speeds[leg] = best;
      this.now[leg] = { lift, knee: -knee, shin, speed: best,
        ok: [lift > needLift, knee < -RULES.KNEE_FRONT, shin < RULES.SHIN_BACK, best > needSpeed] };
      this.explain(t, leg, needLift, needSpeed);
    }
    push(this.log, [t, this.state, ...[0, 1].flatMap(l => [this.now[l].lift, this.now[l].knee, this.now[l].shin, this.now[l].speed]),
      vis[ANKLES[0]], vis[ANKLES[1]], size, median(this.tilts)], 900);

    // a swing is under way: wait for its highest point, then fire
    if (this.swing) {
      const sw = this.swing, leg = sw.leg, lift = this.lift[leg], dx = this.hist[leg].at(-1)[2];
      sw.speed = Math.max(sw.speed, speeds[leg]);
      sw.flat = lift > sw.lift + 0.02 ? 0 : sw.flat + 1;
      const falling = lift < sw.lift - 0.05;
      if (lift > sw.lift) { sw.lift = lift; sw.dx = dx; }
      if (falling || sw.flat >= 2 || t - sw.t0 >= RULES.MAX_WAIT) {
        this.swing = null; this.armed = false; this.lastKick = t;
        if (this.tries[leg]) this.tries[leg].kick = true;
        push(this.events, { t, kind: 'kick', text: `Kick with the ${LEG_NAME[leg]} leg` }, 12);
        // a straight kick lands a little to its own side, so take that off first
        return { aimX: clamp((sw.dx - 0.25 * sw.side) / 0.85, -1, 1), aimY: clamp((sw.lift - 0.25) / 0.85, 0, 1),
          power: clamp((sw.speed - 3.5) / 9.5, 0, 1), t, leg, speed: sw.speed };
      }
      return null;
    }

    // both feet must come back down before the next kick
    if (!this.armed) {
      if (Math.max(...this.lift) < needLift * 0.75 && t - this.lastKick > RULES.REST) this.armed = true;
      return null;
    }
    if (this.tilts.length < 10) return null;            // still learning how this player stands
    for (const leg of [0, 1]) {
      if (this.lift[leg] > needLift && this.front[leg] && speeds[leg] > needSpeed && vis[ANKLES[leg]] > 0.25) {
        this.swing = { leg, t0: t, flat: 0, lift: this.lift[leg], dx: this.hist[leg].at(-1)[2], speed: speeds[leg],
          side: xy[HIPS[leg]][0] > hip[0] ? 1 : -1 };
        break;
      }
    }
    return null;
  }

  // When a foot goes up and down without a kick, note the reason in plain words.
  explain(t, leg, needLift, needSpeed) {
    const m = this.now[leg];
    let tr = this.tries[leg];
    if (m.lift > 0.55 * needLift) {
      tr ??= this.tries[leg] = { lift: 0, knee: -9, shin: 9, speed: 0, front: false, kick: false, early: this.tilts.length < 10, late: !this.armed };
      tr.lift = Math.max(tr.lift, m.lift); tr.speed = Math.max(tr.speed, m.speed);
      tr.knee = Math.max(tr.knee, m.knee); tr.shin = Math.min(tr.shin, m.shin);
      tr.front ||= this.front[leg];
    } else if (tr && m.lift < 0.35 * needLift) {
      this.tries[leg] = null;
      if (tr.kick || tr.lift < 0.7 * needLift) return;
      const back = !tr.front && tr.shin > 0.08;
      const text = tr.early ? 'Not ready yet: stand still for a moment first'
        : tr.late ? 'Too soon after the last kick'
        : back ? 'Backswing ignored: foot was behind the knee'
        : tr.lift < needLift ? `No kick: foot only ${(tr.lift * 50).toFixed(0)} cm up, needs ${(needLift * 50).toFixed(0)}`
        : !tr.front ? `No kick: knee only ${(Math.max(0, tr.knee) * 100).toFixed(0)} cm in front, needs ${RULES.KNEE_FRONT * 100}`
        : tr.speed < needSpeed ? `No kick: too slow, ${(tr.speed / 2).toFixed(1)} m/s, needs ${(needSpeed / 2).toFixed(1)}`
        : 'No kick: the four rules were not true together';
      push(this.events, { t, kind: back && !tr.early && !tr.late ? 'back' : 'no', text }, 12);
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
