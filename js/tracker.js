// tracker.js - the camera side of the game.
//
// camera picture -> pose.js (body points) -> kicks.js (did the player kick?) -> the game asks popKick()

import { ANKLES, HIPS, KNEES, KickDetector, NOSE, RULES, SHOULDERS, checkBody } from './kicks.js';

// The two big files, with their size in bytes for the progress bar. The browser keeps them after the first visit.
const FILES = {
  wasm: { url: new URL('../vendor/mediapipe-1.5.0/vision_wasm_module_internal.wasm', import.meta.url), size: 13793942, type: 'application/wasm' },
  model: { url: new URL('../vendor/mediapipe-1.5.0/pose_model.bin', import.meta.url), size: 9397710, type: 'application/octet-stream' },
};

const DARK = 65;                                 // below this brightness (0..255) the pictures are made brighter
const QUICK = 42;                                // ms for one picture. If the processor needs less, it does the body tracking
const CHOICE = 'air-penalty-engine-3';           // where the browser keeps what works best here: GPU or CPU
const TURNS = 'air-penalty-turns';               // which cameras lie on their side
const CAMERA = 'air-penalty-camera';             // and which camera the player chose

const now = () => performance.now() / 1000;
const sleep = ms => new Promise(done => setTimeout(done, ms));
const wait = (promise, seconds, message) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(message)), seconds * 1000))]);
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window: just do not remember */ } },
};

// What went wrong, in plain words: [title, help]
const PROBLEMS = {
  blocked: ['The camera is blocked', 'Press the camera icon in the address bar, choose Allow, then try again.'],
  none: ['No camera found', 'Plug in a webcam and try again, or play with mouse or touch.'],
  busy: ['The camera is busy', 'Close other apps that use it, like Zoom or Teams, then try again.'],
  old: ['This browser can\'t open the camera', 'Open this page in Chrome, Edge or Safari.'],
  gone: ['The camera stopped', 'Check the cable, then turn the camera on again.'],
  load: ['Body tracking did not load', 'Check your internet, then try again.'],
  engine: ['Body tracking can\'t run here', 'Update this browser, or open the page in Chrome or Edge.'],
  crash: ['Body tracking stopped', 'Turn the camera on again.'],
};

export class Tracker {
  constructor({ sensitivity = 1, changed = () => {} } = {}) {
    this.detector = new KickDetector(sensitivity);
    this.changed = changed;                       // called when running, ready, loading or problem changes
    this.running = false;                         // the camera is on
    this.ready = false;                           // body tracking has loaded
    this.problem = null;                          // {code, title, help, detail}
    this.got = { wasm: 0, model: 0 };             // bytes loaded so far
    this.cameras = [];
    this.kicks = [];
    this.outlineId = 0;
    this.lightCtx = Object.assign(document.createElement('canvas'), { width: 32, height: 24 }).getContext('2d', { willReadFrequently: true });
    this.lamp = document.createElement('canvas');
    this.turn = 0;                                // quarter turns to the right that make the camera picture upright
    this.quiet = () => true;                      // the game says no while a round is running
    this.expects = () => false;                   // with music the game says yes when a kick should come about now
    this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, autoplay: true });
    this.video.className = 'camera-feed';         // must be in the page, or some phones stop it
    this.video.setAttribute('aria-hidden', 'true');
    document.body.append(this.video);
    this.clear();
  }

  clear() {
    this.bodySeen = this.headSeen = this.feetSeen = this.handUp = false;
    this.feet = [false, false];                   // right, left
    this.outline = null;                          // the player's shape on a small canvas
    this.view?.bitmap?.close?.();
    this.view = null;                             // newest picture with its points, for the debug screens
    this.fps = this.ms = this.delay = 0;
    this.light = 128;                             // average brightness 0..255
    this.lightT = -9;
    this.dark = false;
    this.lastPicture = now();
    this.stamps = [];
    this.lastSeen = 0;
    this.goodT = this.handT = this.leanT = this.placeT = null;
    this.placed = false;                          // true when head and feet have been in the picture for a moment
    this.search = false;                          // look for the body in the whole picture again
    this.searches = 0;
    this.fresh = this.busy = false;
    this.frames = 0;
  }

  // ---------------------------------------------------------------- for the game
  popKick() { return this.kicks.shift() ?? null; }
  clearKicks() { this.kicks.length = 0; }
  silent() { return now() - this.lastPicture; }   // seconds since the camera sent its last picture
  get loading() {
    const all = FILES.wasm.size + FILES.model.size;
    return Math.min(1, (this.got.wasm + this.got.model) / all);
  }

  // ---------------------------------------------------------------- loading
  // Gets the two big files. Called early, so they are often there before the player needs them.
  download() {
    return (this.files ??= Promise.all(Object.keys(FILES).map(name => this.fetchFile(name)))
      .then(([wasm, model]) => ({ wasm, model }))
      .catch(e => { this.files = null; throw e; }));
  }

  async fetchFile(name) {
    const { url, type } = FILES[name], res = await fetch(url), parts = [];
    if (!res.ok) throw new Error(`${name} ${res.status}`);
    this.got[name] = 0;
    for (const reader = res.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      this.got[name] += value.length;
      this.changed();
    }
    return new Blob(parts, { type });
  }

  // Starts MediaPipe on the processor, or on the graphics card if that was better here before. In a worker if the browser can do that.
  async openEngine() {
    const files = await this.download();
    const wish = new URLSearchParams(location.search).get('engine')?.toUpperCase() ?? store.get(CHOICE);
    const order = wish === 'GPU' && !this.badCard ? ['GPU', 'CPU'] : ['CPU', 'GPU'];
    let last;
    for (const Kind of [WorkerEngine, PageEngine]) for (const delegate of order) {
      const engine = new Kind();
      try {
        await engine.open(files, delegate);
        this.setEngine(engine, delegate);
        this.check = wish || this.badCard || delegate === 'GPU' || noGraphicsCard() ? null : { files, ms: [] };       // still to check: is the processor fast enough?
        return;
      } catch (e) {
        last = e;
        engine.close();
        console.warn('Body tracking:', Kind.name, delegate, e.message);
      }
    }
    throw last;
  }

  setEngine(engine, delegate) {
    this.engine = engine;
    this.delegate = delegate;
    engine.onresult = (body, bitmap, ms) => { this.busy = false; this.look(body, bitmap, ms); this.pump(); };
    engine.onerror = message => this.crash(message);
  }

  // MediaPipe stopped. Start it again once, on the processor if the graphics card was used before.
  crash(message) {
    const again = this.running && now() - (this.crashT ?? -99) > 60;
    console.warn('Body tracking stopped:', message);
    this.crashT = now();
    this.badCard = this.delegate === 'GPU';
    this.busy = this.paused = this.ready = false;
    this.check = null;
    this.engine?.close();
    this.engine = null;
    if (!again) return this.stop('crash', message);
    this.changed();
    return this.getReady();
  }

  async getReady() {
    if (!this.engine) {
      try {
        await (this.opening ??= this.openEngine().finally(() => { this.opening = null; }));
      } catch (e) {
        return this.stop(this.files ? 'engine' : 'load', e.message);
      }
    }
    this.ready = true;
    this.pump();
    this.changed();
    return true;
  }

  // The graphics card has to draw the game. When it also looks for the body, the game can stand still for a moment again
  // and again. So the processor does it if it is fast enough. If not, both look at the same picture, and the better one
  // is remembered. A graphics card without a good driver can also find wrong body points.
  async compare() {
    const c = this.check;
    if (!c || c.other) return;
    c.ms.push(this.lastMs);
    if (c.ms.length < 20) return;
    if (median(c.ms.slice(5)) <= QUICK) { store.set(CHOICE, 'CPU'); this.check = null; return; }
    if (!(this.bodySeen && this.feetSeen) && c.ms.length < 90) return;
    if (!this.quiet()) return;
    const other = c.other = new this.engine.constructor(), engine = this.engine;
    let picture = null;
    try {
      await other.open(c.files, 'GPU');                       // meanwhile the game goes on
      this.paused = true;                                     // no other work while the clock runs
      while (this.busy && this.engine === engine) await sleep(5);
      if (this.engine !== engine || !this.running) return this.later(c);
      this.busy = true;
      picture = await this.snapshot();
      // For about a second as many pictures as the camera sends. frame: how long one picture of the game takes meanwhile
      const run = async e => {
        const list = [], frames = [], end = now() + .9;
        let last = 0, on = true;
        const count = t => { if (last) frames.push(t - last); last = t; if (on) requestAnimationFrame(count); };
        requestAnimationFrame(count);
        while (list.length < 5 || (now() < end && list.length < 40)) {
          const t = now();
          list.push(await e.time(picture));
          await sleep(33 - (now() - t) * 1000);
        }
        on = false;
        return { ms: median(list.slice(2).map(r => r.ms)), body: list.at(-1).body, frame: frames.reduce((a, b) => a + b, 0) / Math.max(1, frames.length) };
      };
      const cpu = await run(engine), gpu = await run(other), wrong = cpu.body && !(apart(gpu.body, cpu.body) < .16);
      if (this.engine !== engine) return this.later(c);
      const best = Math.min(cpu.frame, gpu.frame), cost = r => r.ms + 2.5 * (r.frame - best);
      const winner = !wrong && cost(gpu) < cost(cpu) * .9 ? 'GPU' : 'CPU';
      if (wrong) console.warn('Body tracking: the graphics card finds wrong points, so the processor does it');
      this.setEngine(winner === 'GPU' ? other : engine, winner);
      (winner === 'GPU' ? engine : other).close();
      this.ms = (winner === 'GPU' ? gpu : cpu).ms;
      if (cpu.body || gpu.body) store.set(CHOICE, winner);    // nobody in the picture: check again next time
      this.check = null;
    } catch {                                                 // no graphics card for this, so the processor goes on
      other.close();
      this.check = null;
      if (this.engine === engine) this.setEngine(engine, 'CPU');
    } finally {
      picture?.close();
      if (this.paused) { this.busy = this.paused = false; this.pump(); }
    }
  }

  later(check) { check.other.close(); check.other = null; check.ms = []; }

  // ---------------------------------------------------------------- camera
  // Must be called from a click. deviceId chooses a camera, otherwise the one that faces the player.
  async start(deviceId = null) {
    this.stop();
    this.starting = true;
    this.changed();
    this.download().catch(() => {});              // carries on while the player answers the camera question
    try {
      if (!navigator.mediaDevices?.getUserMedia) return this.fail('old');
      this.stream = await this.open(deviceId);
      const track = this.stream.getVideoTracks()[0];
      track.onended = () => this.stop('gone');
      this.video.srcObject = this.stream;
      await this.video.play().catch(() => {});
      this.cameraId = track.getSettings?.().deviceId ?? deviceId;
      this.cameraName = track.label;
      this.turn = this.turns()[this.cameraId] ?? 0;
      this.cameras = await this.list();
      this.running = true;
      this.lastPicture = now();
      this.listen();
    } catch (e) {
      const code = { NotAllowedError: 'blocked', SecurityError: 'blocked', NotFoundError: 'none', DevicesNotFoundError: 'none', OverconstrainedError: 'none' }[e.name] ?? 'busy';
      return this.fail(code, `${e.name}: ${e.message}`);
    } finally {
      this.starting = false;
      this.changed();
    }
    return this.getReady();
  }

  // Opens the wished camera, or the one that the player chose last time, or the one that faces him, or any that works.
  async open(wish) {
    const ask = video => navigator.mediaDevices.getUserMedia({ audio: false, video });
    const size = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } };
    // resizeMode none: otherwise the browser may cut the picture to get this size, and with it the head or the feet
    const one = which => ask({ ...size, ...which, resizeMode: { exact: 'none' } }).catch(e => {
      if (e.name !== 'OverconstrainedError') throw e;
      return ask({ ...size, ...which });
    });
    const id = wish ?? store.get(CAMERA), no = e => e.name === 'NotAllowedError' || e.name === 'SecurityError';
    if (id) try { return await one({ deviceId: { exact: id } }); } catch (e) { if (no(e)) throw e; }      // not plugged in today
    try { return await one({ facingMode: 'user' }); } catch (e) {
      if (no(e) || e.name === 'NotFoundError') throw e;
      // on some big screens the first camera is built in and does not work, and the webcam comes after it
      for (const c of await this.list()) if (c.deviceId) try { return await one({ deviceId: { exact: c.deviceId } }); } catch { /* the next one */ }
      return ask(true);
    }
  }

  async list() { return (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter(d => d.kind === 'videoinput'); }

  fail(code, detail = '') {
    const [title, help] = PROBLEMS[code];
    this.problem = { code, title, help, detail, t: now() };
    this.changed();
    return false;
  }

  stop(code = null, detail = '') {
    this.running = false;
    this.problem = null;
    this.stream?.getTracks().forEach(t => { t.onended = null; t.stop(); });
    this.stream = null;
    this.video.srcObject = null;
    const busy = this.busy;
    this.clear();
    this.busy = busy;                             // the worker may still be looking at the last picture
    this.detector.reset();
    this.clearKicks();
    if (code) return this.fail(code, detail);
    this.changed();
    return false;
  }

  // On some Android screens the picture of a plugged in webcam lies on its side or stands on its head.
  turnPicture(by) {
    this.turn = (this.turn + by) % 4;
    store.set(TURNS, JSON.stringify({ ...this.turns(), [this.cameraId]: this.turn }));
    this.detector.reset();
    this.search = true;
    this.leanT = this.goodT = this.handT = this.placeT = null;
  }

  turns() { try { return JSON.parse(store.get(TURNS)) ?? {}; } catch { return {}; } }

  // The next camera of this computer or phone. The browser remembers it for the next visit.
  async nextCamera() {
    const i = this.cameras.findIndex(c => c.deviceId === this.cameraId);
    const ok = await this.start(this.cameras.length ? this.cameras[(i + 1) % this.cameras.length].deviceId : null);
    if (this.running && this.cameraId) store.set(CAMERA, this.cameraId);
    return ok;
  }

  // ---------------------------------------------------------------- pictures
  // Only the newest picture is used, so the game never reacts to an old one.
  listen() {
    const stream = this.stream, v = this.video;
    const arrived = t => {
      this.fresh = true;
      this.freshT = t;
      this.lastPicture = now();
      if (this.busy && now() - this.sentAt > (this.frames < 5 ? 30 : 8)) this.crash('no answer');       // the first picture can take long
      this.pump();
    };
    if (v.requestVideoFrameCallback) {
      const next = (t, meta) => {
        if (this.stream !== stream) return;
        const shot = meta.captureTime;            // when the camera really took it, if the browser knows
        arrived((shot > t - 1000 && shot <= t + 50 ? shot : t) / 1000);
        v.requestVideoFrameCallback(next);
      };
      v.requestVideoFrameCallback(next);
    } else {
      let last = -1;
      const look = () => {
        if (this.stream !== stream) return;
        if (v.currentTime !== last) { last = v.currentTime; arrived(now()); }
        requestAnimationFrame(look);
      };
      look();
    }
  }

  async pump() {
    if (!this.fresh || this.busy || this.paused || !this.ready || !this.engine || !this.video.videoWidth) return;
    this.fresh = false;
    this.busy = true;
    const engine = this.engine;
    this.sentT = Math.max(this.freshT, (this.sentT ?? 0) + .001);
    this.sentAt = now();
    try {
      const bitmap = await this.snapshot();
      if (this.engine !== engine) { bitmap.close(); this.busy = false; return; }
      engine.look(bitmap, this.sentT * 1000, this.search);
      this.search = false;
    } catch { this.busy = false; }                // the camera was switched off in between
  }

  // One result came back. Everything the game wants to know is worked out here.
  look(body, bitmap, ms) {
    if (!this.running) return bitmap.close();
    const t = this.sentT, w = bitmap.width, h = bitmap.height;
    this.frames++;
    this.lastMs = ms;
    this.ms += (ms - this.ms) * (this.ms ? .1 : 1);
    this.delay += ((now() - t) * 1000 - this.delay) * (this.delay ? .1 : 1);
    this.stamps.push(t);
    if (this.stamps.length > 30) this.stamps.shift();
    if (this.stamps.length > 5) this.fps = (this.stamps.length - 1) / Math.max(.001, t - this.stamps[0]);
    if (this.check) this.compare();
    this.view?.bitmap.close();
    this.view = { id: this.frames, bitmap, w, h, xy: null, vis: null, world: null };

    if (!body || !Number.isFinite(body.xy[NOSE][0])) {
      this.bodySeen = this.headSeen = this.feetSeen = this.handUp = this.placed = false;
      this.feet = [false, false];
      this.outline = this.handT = this.goodT = this.leanT = this.placeT = null;
      this.detector.drop();
      if (t - this.lastSeen > 1) this.detector.reset();       // really gone: the next player may stand differently
      return;
    }
    // Dark pictures are smaller. The kick rules always get the same size, so they can be compared.
    const { xy, world, vis } = body, c = checkBody(xy, vis, h), k = 480 / h;
    this.lastSeen = t;
    this.bodySeen = true;
    this.headSeen = c.head;
    this.feet = c.feet;
    this.feetSeen = c.feet[0] && c.feet[1];
    // The player stands. So when his body lies on its side for a second, the camera picture does.
    const lean = c.whole ? leaning(xy) : 0;
    if (!lean || lean !== this.lean) this.leanT = lean ? t : null;
    this.lean = lean;
    if (lean && t - this.leanT > .9) return this.turnPicture(lean);
    // MediaPipe can start with a wrong body, for example when the player is far away, and then follows that one.
    // So when the feet are missing for a second, it searches the whole picture again. If that does not help, it does so less often.
    if (c.whole && this.feetSeen) { this.goodT = t; this.searches = 0; }
    else if (t - (this.goodT ??= t) > (this.searches < 6 ? 1 : 5) && !this.detector.moving) {
      this.search = true;
      this.searches++;
      this.goodT = t;
    }
    this.handT = c.hand && !lean ? this.handT ?? t : null;                     // in a turned picture any arm can be the highest part
    this.handUp = this.handT !== null && t - this.handT > .45;
    this.placeT = this.headSeen && this.feetSeen ? this.placeT ?? t : null;
    this.placed = this.placeT !== null && t - this.placeT > .4;
    this.detector.expect = this.expects(t);
    const kick = c.whole ? this.detector.update(t, xy.map(p => [p[0] * k, p[1] * k]), world, vis, 480) : null;
    if (kick) { this.kicks.push(kick); if (this.kicks.length > 4) this.kicks.shift(); }
    if (body.outline) this.keepOutline(body.outline);
    Object.assign(this.view, { xy, vis, world: this.detector.world });
  }

  keepOutline({ w, h, data }) {
    const canvas = this.outline ?? document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
    this.outline = canvas;
    this.outlineId++;
  }

  // The newest camera picture, upright. In a dark room it is made smaller, which removes the noise of the camera, and brighter.
  snapshot() {
    const v = this.video, t = now();
    if (t - this.lightT > (this.dark ? .4 : .8)) { this.lightT = t; this.measureLight(); }
    const W = v.videoWidth, H = v.videoHeight, fit = Math.min(1, 800 / Math.max(W, H));         // MediaPipe needs no big pictures
    if (!this.dark && !this.turn) return fit < 1 ? createImageBitmap(v, { resizeWidth: Math.round(W * fit), resizeHeight: Math.round(H * fit) }) : createImageBitmap(v);
    const c = this.lamp, small = fit * (!this.dark ? 1 : this.light < 40 ? .45 : .7), w = Math.round(W * small), h = Math.round(H * small);
    const [cw, ch] = this.turn % 2 ? [h, w] : [w, h];
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const g = c.getContext('2d');
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'copy';
    g.imageSmoothingQuality = 'high';
    g.setTransform(1, 0, 0, 1, cw / 2, ch / 2);
    g.rotate(this.turn * Math.PI / 2);
    g.drawImage(v, -w / 2, -h / 2, w, h);
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (!this.dark) return createImageBitmap(c);
    g.globalCompositeOperation = 'lighter';                    // the picture on top of itself is twice as bright
    let gain = Math.min(12, 100 / Math.max(this.light, 1));
    for (; gain >= 2; gain /= 2) g.drawImage(c, 0, 0);
    if (gain > 1.05) { g.globalAlpha = gain - 1; g.drawImage(c, 0, 0); }
    return createImageBitmap(c);
  }

  measureLight() {
    this.lightCtx.drawImage(this.video, 0, 0, 32, 24);
    const d = this.lightCtx.getImageData(0, 0, 32, 24).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
    this.light = sum / (d.length / 4 * 3);
    this.dark = this.light > 3 && this.light < (this.dark ? DARK + 12 : DARK);
  }

  // How much of the picture height the player fills, nose to feet.
  distance() {
    const v = this.view;
    return v?.xy ? (Math.max(...ANKLES.map(a => v.xy[a][1])) - v.xy[0][1]) / v.h : null;
  }

  // Where the head is in the picture, 0 = at the top.
  headAt() { const v = this.view; return v?.xy ? v.xy[NOSE][1] / v.h : 1; }

  // The last 30 seconds as numbers, to find out why kicks are missed. No pictures.
  report() {
    const d = this.detector, [lift, speed] = d.needs(), events = new Map(d.events.map(e => [e.t, e.text]));
    if (!d.log.length) return null;
    const v = this.view;
    return [
      `# Air Penalty tracking report, ${new Date().toISOString().slice(0, 16)}. Only numbers, no pictures.`,
      `# ${navigator.userAgent}`,
      `# camera ${this.cameraName ?? ''}, ${v ? `${v.w}x${v.h}` : ''}, ${this.fps.toFixed(1)} pictures/s, MediaPipe ${this.delegate} ${this.ms.toFixed(0)} ms, delay ${this.delay.toFixed(0)} ms, light ${this.light.toFixed(0)}${this.dark ? ' (made brighter)' : ''}, turned ${this.turn * 90} degrees`,
      `# sensitivity ${d.sensitivity.toFixed(1)}, a kick needs lift ${lift.toFixed(2)}, speed ${speed.toFixed(2)}, knee ${RULES.KNEE_FRONT}, shin below ${RULES.SHIN_BACK}`,
      'time,state,right_lift,right_knee,right_shin,right_speed,left_lift,left_knee,left_shin,left_speed,right_foot_sure,left_foot_sure,torso_px,tilt,event',
      ...d.log.map(r => [(r[0] - d.log[0][0]).toFixed(3), r[1], ...r.slice(2).map(n => n.toFixed(3)), (events.get(r[0]) ?? '').replaceAll(',', '')].join(',')),
    ].join('\n');
  }
}

const median = list => [...list].sort((a, b) => a - b)[list.length >> 1];

// Quarter turns to the right that would make this body upright. xy is mirrored, so left and right change places.
// The upper body and the legs must agree, because a player who bends down to his shoes is no turned picture.
function leaning(xy) {
  const mid = (p, i) => (xy[p[0]][i] + xy[p[1]][i]) / 2;
  const turns = (top, end) => {
    const right = mid(top, 0) - mid(end, 0), down = mid(end, 1) - mid(top, 1);
    return Math.abs(right) > 1.4 * Math.abs(down) ? (right > 0 ? 1 : 3) : down < -1.4 * Math.abs(right) ? 2 : 0;
  };
  const upper = turns(SHOULDERS, HIPS);
  return upper === turns(HIPS, ANKLES) ? upper : 0;
}

// How different two bodies are, 0 = the same. Place and size do not count: they may be two people who stand side by side.
function apart(a, b) {
  if (!a || !b) return 1;
  const main = [NOSE, ...SHOULDERS, ...HIPS, ...KNEES, ...ANKLES], mean = f => main.reduce((sum, i) => sum + f(i), 0) / main.length;
  const [p, q] = [a.xy, b.xy].map(xy => {
    const x = mean(i => xy[i][0]), y = mean(i => xy[i][1]), size = mean(i => Math.hypot(xy[i][0] - x, xy[i][1] - y));
    return i => [(xy[i][0] - x) / size, (xy[i][1] - y) / size];
  });
  return mean(i => Math.hypot(p(i)[0] - q(i)[0], p(i)[1] - q(i)[1])) / 3;
}

// True when the browser only pretends to have a graphics card. The processor is faster then.
function noGraphicsCard() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch { return true; }
}

// MediaPipe in a background worker.
class WorkerEngine {
  async open(files, delegate) {
    this.worker = new Worker(new URL('./pose-worker.js', import.meta.url), { type: 'module' });
    await wait(new Promise((yes, no) => {
      this.worker.onmessage = yes;                            // says hello when its files have loaded
      this.worker.onerror = e => { e.preventDefault(); no(new Error(e.message || 'the worker did not start')); };
    }), 20, 'the worker did not answer');
    await wait(new Promise((yes, no) => {
      this.worker.onmessage = ({ data }) => (data.type === 'open' ? yes() : no(new Error(data.message)));
      this.worker.postMessage({ type: 'open', files, delegate });
    }), 60, 'MediaPipe took too long to start');
    this.worker.onmessage = ({ data }) => (data.type === 'look' ? this.onresult?.(data.body, data.bitmap, data.ms) : this.onerror?.(data.message));
    this.worker.onerror = e => this.onerror?.(e.message || 'the worker stopped');
  }

  look(bitmap, ms, search) { this.worker.postMessage({ type: 'look', bitmap, ms, search }, [bitmap]); }

  time(picture) {                                              // looks at one picture, for compare()
    return new Promise((done, no) => {
      this.onresult = (body, bitmap, ms) => { bitmap.close(); done({ body, ms }); };
      this.onerror = message => no(new Error(message));
      createImageBitmap(picture).then(b => this.look(b, this.fake = Math.max(performance.now(), (this.fake ?? 0) + 33)), no);
    });
  }

  close() { this.worker?.terminate(); this.worker = null; }
}

// MediaPipe in the page itself, for browsers where the worker does not start.
class PageEngine {
  async open(files, delegate) {
    const { Pose } = await import('./pose.js');
    this.pose = await Pose.create(files, delegate);
  }

  look(bitmap, ms, search) {
    setTimeout(() => {
      if (!this.pose) return bitmap.close();
      try {
        const t0 = performance.now(), body = this.pose.detect(bitmap, bitmap.width, bitmap.height, ms, search);
        this.onresult?.(body, bitmap, performance.now() - t0);
      } catch (e) { this.onerror?.(String(e?.message ?? e)); }
    });
  }

  time(picture) { return WorkerEngine.prototype.time.call(this, picture); }
  close() { this.pose?.close(); this.pose = null; }
}
