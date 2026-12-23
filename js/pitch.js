// pitch.js - the size of the goal and the camera that turns metres into picture points.
//
// The scene is drawn as if the screen were 1280 x 720. scene.js scales it to the real screen.
// x: left/right from the middle of the goal, y: up from the grass, z: away from the player.

export const GOAL_W = 7.32, GOAL_H = 2.44;       // real size of a football goal, in metres
export const SPOT_Z = 9.17, GOAL_Z = 20.17;      // the penalty spot and the goal line, 11 m apart
export const CAM_H = 1.0, BALL_R = 0.20;

export const F = 2420, CX = 640, CY = 409;

export const pt = (x, y, z) => [CX + F * x / z, CY + F * (CAM_H - y) / z];
export const scale = z => F / z;                 // picture points per metre at distance z
export const goalXY = (px, py) => [(px - CX) / scale(GOAL_Z), CAM_H + (CY - py) / scale(GOAL_Z)];

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const mix = (a, b, t) => a + (b - a) * t;

export const easeOutBack = t => {
  t = clamp(t, 0, 1) - 1;
  return 1 + 2.7 * t ** 3 + 1.7 * t ** 2;
};

// All chance goes through here, so a test can replace it with fixed numbers.
export const rnd = {
  next: Math.random,
  uniform: (a, b) => a + (b - a) * rnd.next(),
  choice: list => list[Math.min(list.length - 1, Math.floor(rnd.next() * list.length))],
  gauss: (mean, spread) => mean + spread * Math.sqrt(-2 * Math.log(1 - rnd.next())) * Math.cos(2 * Math.PI * rnd.next()),
};
