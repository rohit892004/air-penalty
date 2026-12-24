// pose.js - finds the 33 body points in one camera picture, with MediaPipe Pose Landmarker.
//
// It normally runs in a background worker (pose-worker.js), so the game stays smooth.
// Everything happens on this device: no picture is saved or sent anywhere.

import { PoseLandmarker } from '../vendor/mediapipe-1.5.0/vision_bundle.js';

// The library also wants to send usage numbers to Google. This game does not need that, so they stop here.
const realFetch = globalThis.fetch;
globalThis.fetch = (what, ...rest) => (String(what?.url ?? what).includes('googleapis.com') ? Promise.resolve(new Response('')) : realFetch(what, ...rest));

// The camera picture is not mirrored, but the player sees himself mirrored. So left and right change places.
const SWAP = [0, 4, 5, 6, 1, 2, 3, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17, 20, 19, 22, 21, 24, 23, 26, 25, 28, 27, 30, 29, 32, 31];

export class Pose {
  // files: {wasm, model} as Blobs. delegate: 'GPU' or 'CPU'.
  static async create(files, delegate) {
    const code = await import('../vendor/mediapipe-1.5.0/vision_wasm_module_internal.js');
    globalThis.ModuleFactory = code.default;
    const wasmBinaryPath = URL.createObjectURL(files.wasm), pose = new Pose();
    if (delegate === 'GPU') pose.canvas = globalThis.OffscreenCanvas ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
    try {
      pose.landmarker = await PoseLandmarker.createFromOptions({ wasmLoaderPath: '', wasmBinaryPath }, {
        baseOptions: { modelAssetBuffer: new Uint8Array(await files.model.arrayBuffer()), delegate },
        // Lower than the normal 0.5, so it also finds players who are far away, badly lit or cut off by the picture.
        runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.3, minPosePresenceConfidence: 0.4, minTrackingConfidence: 0.3,
        outputSegmentationMasks: true, ...(pose.canvas && { canvas: pose.canvas }),
      });
    } finally {
      URL.revokeObjectURL(wasmBinaryPath);
    }
    return pose;
  }

  close() { this.landmarker?.close(); this.landmarker = null; }

  // picture: anything that can be drawn. Returns null when nobody is there, otherwise
  // { xy: 33 x 2 pixels, world: 33 x 3 metres, vis: 33, outline: {w, h, data} or null }, all mirrored.
  // search: MediaPipe follows a body from picture to picture. After an empty picture it searches everywhere again.
  detect(picture, w, h, ms, search = false) {
    let out = null;
    this.last = Math.max((this.last ?? -1) + 2, Math.round(ms));       // the time must always go up
    if (search) this.landmarker.detectForVideo(new ImageData(w, h), this.last - 1, () => {});
    this.landmarker.detectForVideo(picture, this.last, res => {
      const lm = res.landmarks?.[0], wl = res.worldLandmarks?.[0], mask = res.segmentationMasks?.[0];
      if (!lm || !wl) return;
      out = {
        xy: SWAP.map(i => [(1 - lm[i].x) * w, lm[i].y * h]),
        world: SWAP.map(i => [-wl[i].x, wl[i].y, wl[i].z]),
        vis: SWAP.map(i => lm[i].visibility ?? 0),
        outline: mask ? this.outline(mask) : null,
      };
    });
    return out;
  }

  // The player's shape as a small amber picture, mirrored and cut to size.
  outline(mask) {
    const step = Math.max(1, Math.round(Math.max(mask.width, mask.height) / 320));
    const w = Math.floor(mask.width / step), h = Math.floor(mask.height / step), px = new Uint32Array(w * h);
    if (mask.hasWebGLTexture()) {
      this.reader ??= new MaskReader(this.canvas.getContext('webgl2'));
      this.reader.read(mask.getAsWebGLTexture(), mask.width, step, w, h, new Uint8Array(px.buffer));
    } else {
      const src = mask.getAsFloat32Array(), W = mask.width;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0, j = y * step * W + W - 1; x < w; x++, i++, j -= step) {
        const a = Math.max(0, Math.min(255, (src[j] - .35) * 850));
        px[i] = a << 24 | 0x1cb8ff;                                    // red 255, green 184, blue 28
      }
    }
    let x0 = w, x1 = -1, y0 = h, y1 = -1, count = 0;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      if (!(px[i] >>> 31)) continue;                                   // less than half visible
      count++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
    if (count < 60) return null;
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1, cut = new Uint32Array(cw * ch);
    for (let r = 0; r < ch; r++) cut.set(px.subarray((y0 + r) * w + x0, (y0 + r) * w + x1 + 1), r * cw);
    return { w: cw, h: ch, data: new Uint8ClampedArray(cut.buffer) };
  }
}

// Reads the shape from the graphics card. The library can do this too, but it asks for a number format
// that some graphics cards refuse. This small shader paints the shape as a normal picture first.
class MaskReader {
  constructor(gl) {
    const part = (type, code) => { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(this.program, s); };
    this.gl = gl;
    this.program = gl.createProgram();
    part(gl.VERTEX_SHADER, `#version 300 es
      void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`);
    part(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      uniform highp sampler2D mask; uniform int width, step_; out vec4 color;
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy) * step_;
        color = vec4(1., .7216, .1098, clamp((texelFetch(mask, ivec2(width - 1 - p.x, p.y), 0).r - .35) / .3, 0., 1.));
      }`);
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw new Error('outline shader: ' + gl.getProgramInfoLog(this.program));
    this.at = ['mask', 'width', 'step_'].map(n => gl.getUniformLocation(this.program, n));
    this.shape = gl.createVertexArray();
    this.frame = gl.createFramebuffer();
    this.paper = gl.createTexture();
  }

  read(texture, width, step, w, h, out) {
    const gl = this.gl;
    const old = { program: gl.getParameter(gl.CURRENT_PROGRAM), frame: gl.getParameter(gl.FRAMEBUFFER_BINDING), shape: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
      unit: gl.getParameter(gl.ACTIVE_TEXTURE), view: gl.getParameter(gl.VIEWPORT) };
    gl.activeTexture(gl.TEXTURE0);
    old.texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    if (this.w !== w || this.h !== h) {
      gl.bindTexture(gl.TEXTURE_2D, this.paper);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      this.w = w; this.h = h;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.paper, 0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const filters = [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].map(f => [f, gl.getTexParameter(gl.TEXTURE_2D, f)]);
    for (const [f] of filters) gl.texParameteri(gl.TEXTURE_2D, f, gl.NEAREST);
    gl.useProgram(this.program);
    gl.uniform1i(this.at[0], 0);
    gl.uniform1i(this.at[1], width);
    gl.uniform1i(this.at[2], step);
    gl.bindVertexArray(this.shape);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    // leave everything as the library had it
    for (const [f, v] of filters) gl.texParameteri(gl.TEXTURE_2D, f, v);
    gl.bindTexture(gl.TEXTURE_2D, old.texture);
    gl.activeTexture(old.unit);
    gl.bindVertexArray(old.shape);
    gl.useProgram(old.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, old.frame);
    gl.viewport(...old.view);
  }
}
