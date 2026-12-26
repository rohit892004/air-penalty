// sound.js - the loudspeaker, short sounds and the crowd. Browsers only allow sound after a click or a key press.

const NAMES = ['kick', 'net', 'cheer', 'ooh', 'save', 'post', 'crowd', 'whistle', 'hit', 'star', 'miss', 'beep', 'go', 'tick', 'end', 'chime', 'boom', 'up', 'down'];
const CROWD = { from: .2, to: 18.2, gain: .18 };             // the stands run in a circle: these seconds of the file fit together without a seam

export class Sound {
  constructor(on = true) {
    this.on = on;
    this.bank = {};
    this.crowdLevel = 1;
  }

  // Call this from a click or a key press.
  wake() {
    if (this.ctx) { if (!document.hidden) this.ctx.resume().catch(() => {}); return; }
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return;
    try { this.ctx = new Context({ latencyHint: 'balanced' }); } catch { return; }         // no loudspeaker at all
    this.mute = this.ctx.createGain();
    this.mute.gain.value = this.on ? 1 : 0;
    // music and sounds together can be too loud, so the last part of the way holds the peaks down
    this.out = this.ctx.createDynamicsCompressor();
    for (const [k, v] of Object.entries({ threshold: -5, knee: 4, ratio: 14, attack: .002, release: .12 })) this.out[k].value = v;
    this.out.connect(this.mute).connect(this.ctx.destination);
    for (const name of NAMES) this.load(name);
    document.addEventListener('visibilitychange', () => (document.hidden ? this.ctx.suspend() : this.ctx.resume()).catch(() => {}));
  }

  async load(name) {
    try {
      const res = await fetch(new URL(`../assets/sound/${name}.${name === 'crowd' ? 'mp3' : 'wav'}`, import.meta.url));
      this.bank[name] = await this.ctx.decodeAudioData(await res.arrayBuffer());
      if (name === 'crowd') this.crowdGain = this.play('crowd', { loop: CROWD, gain: this.crowdLevel * CROWD.gain });
    } catch { /* a missing sound must never stop the game */ }
  }

  // gain: loudness. rate: 2 is one octave higher. when: a moment on the clock of the loudspeaker, 0 for now. loop: {from, to} seconds, or null.
  play(name, { loop = null, gain = 1, rate = 1, when = 0 } = {}) {
    if (!this.bank[name]) return null;
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain();
    s.buffer = this.bank[name];
    if (loop) Object.assign(s, { loop: true, loopStart: loop.from, loopEnd: loop.to });
    s.playbackRate.value = rate;
    g.gain.value = gain;
    s.connect(g).connect(this.out);
    s.start(when, loop?.from ?? 0);
    return g;
  }

  // How loud the stands are. It may be called for every picture.
  crowd(level) {
    if (Math.abs(level - this.crowdLevel) < .04) return;
    this.crowdGain?.gain.setTargetAtTime(level * CROWD.gain, this.ctx.currentTime, level > this.crowdLevel ? .08 : .5);
    this.crowdLevel = level;
  }

  toggle() {
    this.on = !this.on;
    this.wake();
    this.mute?.gain.setTargetAtTime(this.on ? 1 : 0, this.ctx.currentTime, .02);
    return this.on;
  }

  get works() { return this.ctx?.state === 'running'; }
}
