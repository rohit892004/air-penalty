// sound.js - short sounds and the crowd. Browsers only allow sound after a click or a key press.

const NAMES = ['kick', 'net', 'hit', 'star', 'miss', 'post', 'beep', 'go', 'tick', 'whistle', 'end', 'cheer', 'crowd', 'save', 'ooh'];

export class Sound {
  constructor(on = true) {
    this.on = on;
    this.bank = {};
  }

  // Call this from a click or a key press.
  wake() {
    if (this.ctx) { if (!document.hidden) this.ctx.resume().catch(() => {}); return; }
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return;
    this.ctx = new Context({ latencyHint: 'interactive' });
    this.out = this.ctx.createGain();
    this.out.gain.value = this.on ? 1 : 0;
    this.out.connect(this.ctx.destination);
    for (const name of NAMES) this.load(name);
    document.addEventListener('visibilitychange', () => (document.hidden ? this.ctx.suspend() : this.ctx.resume()).catch(() => {}));
  }

  async load(name) {
    try {
      const res = await fetch(new URL(`../assets/sound/${name}.wav`, import.meta.url));
      this.bank[name] = await this.ctx.decodeAudioData(await res.arrayBuffer());
      if (name === 'crowd') this.play('crowd', true);
    } catch { /* a missing sound must never stop the game */ }
  }

  play(name, loop = false) {
    if (!this.bank[name]) return;
    const s = this.ctx.createBufferSource();
    s.buffer = this.bank[name];
    s.loop = loop;
    s.connect(this.out);
    s.start();
  }

  toggle() {
    this.on = !this.on;
    this.wake();
    this.out?.gain.setTargetAtTime(this.on ? 1 : 0, this.ctx.currentTime, .02);
    return this.on;
  }

  get works() { return this.ctx?.state === 'running'; }
}
