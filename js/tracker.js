// tracker.js - the camera side of the game.
//
// camera picture -> pose.js (body points) -> kicks.js (did the player kick?) -> the game asks popKick()

import { ANKLES, KickDetector, RULES, checkBody } from './kicks.js';

// The two big files, with their size in bytes for the progress bar. The browser keeps them after the first visit.
const FILES = {
  wasm: { url: new URL('../vendor/mediapipe-1.5.0/vision_wasm_module_internal.wasm', import.meta.url), size: 13793942, type: 'application/wasm' },
  model: { url: new URL('../vendor/mediapipe-1.5.0/pose_model.bin', import.meta.url), size: 9397710, type: 'application/octet-stream' },
};

const now = () => performance.now() / 1000;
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
    this.lastPicture = now();
    this.stamps = [];
    this.lastSeen = 0;
    this.handT = null;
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

  // Starts MediaPipe: graphics card first, then the processor. In a worker if the browser can do that.
  async openEngine() {
    const files = await this.download();
    const wish = new URLSearchParams(location.search).get('engine')?.toUpperCase() ?? store.get('air-penalty-engine');
    const order = this.badCard || wish === 'CPU' || (!wish && noGraphicsCard()) ? ['CPU', 'GPU'] : ['GPU', 'CPU'];
    let last;
    for (const Kind of [WorkerEngine, PageEngine]) for (const delegate of order) {
      const engine = new Kind();
      try {
        await engine.open(files, delegate);
        this.setEngine(engine, delegate);
        this.speed = wish ? null : { files, first: [] };          // still to check: is the graphics card really faster?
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
    this.speed = null;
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

  // A graphics card without a good driver can be slower than the processor. Try both once and remember the winner.
  async compareSpeed() {
    const s = this.speed;
    if (!s || this.delegate !== 'GPU') return;
    s.first.push(this.lastMs);
    if (s.first.length < 24 && !(s.first.length > 3 && Math.min(...s.first) > 150)) return;
    this.speed = null;
    this.paused = true;                           // no other work while the clock runs
    const mid = list => [...list].sort((a, b) => a - b)[list.length >> 1];
    const gpu = mid(s.first.slice(s.first.length > 12 ? 8 : 1));
    if (gpu < 40) { this.paused = false; return store.set('air-penalty-engine', 'GPU'); }
    const other = new this.engine.constructor(), picture = await createImageBitmap(this.video).catch(() => null);
    try {
      await other.open(s.files, 'CPU');
      const times = [];
      for (let i = 0; i < 12 && picture; i++) times.push(await other.time(picture));
      const cpu = mid(times.slice(4));
      if (cpu < gpu * .85) {
        const old = this.engine;
        this.setEngine(other, 'CPU');
        this.busy = false;
        this.ms = cpu;
        old.close();
        store.set('air-penalty-engine', 'CPU');
      } else other.close();
    } catch { other.close(); } finally {
      picture?.close();
      this.paused = false;
      this.pump();
    }
  }

  // ---------------------------------------------------------------- camera
  // Must be called from a click. deviceId chooses a camera, otherwise the one that faces the player.
  async start(deviceId = null) {
    this.stop();
    this.starting = true;
    this.changed();
    this.download().catch(() => {});              // carries on while the player answers the camera question
    try {
      if (!navigator.mediaDevices?.getUserMedia) return this.fail('old');
      const size = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } };
      const which = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' };
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...size, ...which } });
      } catch (e) {
        if (e.name !== 'OverconstrainedError') throw e;
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
      const track = this.stream.getVideoTracks()[0];
      track.onended = () => this.stop('gone');
      this.video.srcObject = this.stream;
      await this.video.play().catch(() => {});
      this.cameraId = track.getSettings?.().deviceId ?? deviceId;
      this.cameraName = track.label;
      this.cameras = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter(d => d.kind === 'videoinput');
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

  // The next camera of this computer or phone.
  nextCamera() {
    const i = this.cameras.findIndex(c => c.deviceId === this.cameraId);
    return this.start(this.cameras.length ? this.cameras[(i + 1) % this.cameras.length].deviceId : null);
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
      const bitmap = await createImageBitmap(this.video);
      if (this.engine !== engine) { bitmap.close(); this.busy = false; return; }
      engine.look(bitmap, this.sentT * 1000);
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
    if (this.frames % 10 === 1) this.measureLight(bitmap);
    if (this.speed) this.compareSpeed();
    this.view?.bitmap.close();
    this.view = { id: this.frames, bitmap, w, h, xy: null, vis: null, world: null };

    if (!body) {
      this.bodySeen = this.headSeen = this.feetSeen = this.handUp = false;
      this.feet = [false, false];
      this.outline = this.handT = null;
      this.detector.swing = null;
      if (t - this.lastSeen > 1) this.detector.reset();       // really gone: the next player may stand differently
      return;
    }
    const { xy, world, vis } = body, c = checkBody(xy, vis, h);
    this.lastSeen = t;
    this.bodySeen = true;
    this.headSeen = c.head;
    this.feet = c.feet;
    this.feetSeen = c.feet[0] && c.feet[1];
    this.handT = c.hand ? this.handT ?? t : null;
    this.handUp = c.hand && t - this.handT > .45;
    const kick = c.whole ? this.detector.update(t, xy, world, vis) : null;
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

  measureLight(bitmap) {
    this.lightCtx.drawImage(bitmap, 0, 0, 32, 24);
    const d = this.lightCtx.getImageData(0, 0, 32, 24).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
    this.light = sum / (d.length / 4 * 3);
  }

  // How much of the picture height the player fills, nose to feet.
  distance() {
    const v = this.view;
    return v?.xy ? (Math.max(...ANKLES.map(a => v.xy[a][1])) - v.xy[0][1]) / v.h : null;
  }

  // The last 30 seconds as numbers, to find out why kicks are missed. No pictures.
  report() {
    const d = this.detector, [lift, speed] = d.needs(), events = new Map(d.events.map(e => [e.t, e.text]));
    if (!d.log.length) return null;
    const v = this.view;
    return [
      `# Air Penalty tracking report, ${new Date().toISOString().slice(0, 16)}. Only numbers, no pictures.`,
      `# ${navigator.userAgent}`,
      `# camera ${this.cameraName ?? ''}, ${v ? `${v.w}x${v.h}` : ''}, ${this.fps.toFixed(1)} pictures/s, MediaPipe ${this.delegate} ${this.ms.toFixed(0)} ms, delay ${this.delay.toFixed(0)} ms, light ${this.light.toFixed(0)}`,
      `# sensitivity ${d.sensitivity.toFixed(1)}, a kick needs lift ${lift.toFixed(2)}, speed ${speed.toFixed(2)}, knee ${RULES.KNEE_FRONT}, shin below ${RULES.SHIN_BACK}`,
      'time,state,right_lift,right_knee,right_shin,right_speed,left_lift,left_knee,left_shin,left_speed,right_foot_sure,left_foot_sure,torso_px,tilt,event',
      ...d.log.map(r => [(r[0] - d.log[0][0]).toFixed(3), r[1], ...r.slice(2).map(n => n.toFixed(3)), (events.get(r[0]) ?? '').replaceAll(',', '')].join(',')),
    ].join('\n');
  }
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

  look(bitmap, ms) { this.worker.postMessage({ type: 'look', bitmap, ms }, [bitmap]); }

  time(picture) {                                              // how long one picture takes, for compareSpeed()
    return new Promise(done => {
      this.onresult = (body, bitmap, ms) => { bitmap.close(); done(ms); };
      this.onerror = () => done(1e9);
      createImageBitmap(picture).then(b => this.look(b, this.fake = (this.fake ?? 0) + 33));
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

  look(bitmap, ms) {
    setTimeout(() => {
      if (!this.pose) return bitmap.close();
      try {
        const t0 = performance.now(), body = this.pose.detect(bitmap, bitmap.width, bitmap.height, ms);
        this.onresult?.(body, bitmap, performance.now() - t0);
      } catch (e) { this.onerror?.(String(e?.message ?? e)); }
    });
  }

  time(picture) { return WorkerEngine.prototype.time.call(this, picture); }
  close() { this.pose?.close(); this.pose = null; }
}
