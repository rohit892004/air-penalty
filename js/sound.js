// sound.js - the loudspeaker, short sounds and the crowd. Browsers only allow sound after a click or a key press.

const NAMES = ['kick', 'net', 'hit', 'star', 'miss', 'post', 'beep', 'go', 'tick', 'whistle', 'end', 'cheer', 'crowd', 'save', 'ooh',
  'whoosh', 'chime', 'boom', 'up', 'down'];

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
      const res = await fetch(new URL(`../assets/sound/${name}.wav`, import.meta.url));
      this.bank[name] = await this.ctx.decodeAudioData(await res.arrayBuffer());
      if (name === 'crowd') this.crowdGain = this.play('crowd', { loop: true, gain: this.crowdLevel });
    } catch { /* a missing sound must never stop the game */ }
  }

  // gain: loudness. rate: 2 is one octave higher. when: a moment on the clock of the loudspeaker, 0 for now.
  play(name, { loop = false, gain = 1, rate = 1, when = 0 } = {}) {
    if (!this.bank[name]) return null;
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain();
    s.buffer = this.bank[name];
    s.loop = loop;
    s.playbackRate.value = rate;
    g.gain.value = gain;
    s.connect(g).connect(this.out);
    s.start(when);
    return g;
  }

  // The crowd is quieter while music plays.
  crowd(level) {
    this.crowdLevel = level;
    this.crowdGain?.gain.setTargetAtTime(level, this.ctx.currentTime, .4);
  }

  toggle() {
    this.on = !this.on;
    this.wake();
    this.mute?.gain.setTargetAtTime(this.on ? 1 : 0, this.ctx.currentTime, .02);
    return this.on;
  }

  get works() { return this.ctx?.state === 'running'; }
}
