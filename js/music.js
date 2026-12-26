// music.js - the songs, and a clock that tells which beat the player hears right now.
//
// Every song is made only for this game, so there is no copyright of others on it. It has two layers that run together:
// a: drums and bass, always there. b: chords and melody, louder when the player hits many targets in a row.
// To add a song: put name-a.mp3 and name-b.mp3 into assets/music and write a line into SONGS.

export const SONGS = [
  // bpm, bars: speed and length. parts: from which bar on, and how much happens there (see PATTERNS in beat.js).
  // hook: the bars to listen to on the start screen. key: half tones from A, so the bells of the hits fit to the song.
  // lift: from this bar on it is so many half tones higher. countIn: beats before the first bar, the countdown is part of the song.
  { id: 'overdrive', name: 'Overdrive', bpm: 132, bars: 32, countIn: 8, hook: [16, 24], key: 7, lift: null, parts: [[0, 'calm'], [4, 'groove'], [12, 'rest'], [16, 'drop'], [24, 'calm'], [26, 'final']] },
  { id: 'hyperspeed', name: 'Hyperspeed', bpm: 86, bars: 22, countIn: 4, hook: [8, 14], key: 8, lift: null, parts: [[0, 'run'], [6, 'rest'], [8, 'sprint'], [14, 'rest'], [16, 'sprint']] },       // drums at 172, but legs count half as fast
  { id: 'neon', name: 'Neon Rush', bpm: 128, bars: 32, countIn: 8, hook: [12, 20], key: 0, lift: [24, 2], parts: [[0, 'calm'], [4, 'groove'], [8, 'rest'], [12, 'drop'], [20, 'calm'], [24, 'final']] },
  { id: 'drift', name: 'Night Drift', bpm: 130, bars: 32, countIn: 8, hook: [16, 24], key: 9, lift: null, parts: [[0, 'calm'], [4, 'groove'], [12, 'rest'], [16, 'drop'], [24, 'calm'], [26, 'final']] },
];
const GAP = .10;                                 // the files have a click at the start, and the song begins so many seconds after it
const LOUD = { a: [.85, .9, .95, .95], b: [.42, .75, .95, 1] };          // loudness of the layers for the multipliers 1 to 4
const ROUND = .7;                                // loudness of the song in a round, so the ball, the net and the crowd are heard over it

const now = () => performance.now() / 1000;

export class Music {
  constructor(sound, song = SONGS[0].id) {
    this.sound = sound;                          // sound.js opens the loudspeaker
    this.files = {};                             // song id -> promise of the two files
    this.playing = null;                         // 'round', 'menu' or nothing
    this.shift = 0;                              // clock of the loudspeaker minus clock of the page
    this.zero = 0;                               // when the first beat of the round is, on the clock of the loudspeaker
    this.level = 1;
    this.pick(song);
  }

  // ---------------------------------------------------------------- the song
  // id: one of SONGS, or null for no music.
  pick(id) {
    this.song = SONGS.find(s => s.id === id) ?? null;
    this.parts = null;
    this.failed = false;
    if (this.song && this.sound.ctx) this.load();
  }

  // Gets the files, so they are there before the player needs them.
  fetch(id = this.song?.id) {
    if (!id) return null;
    return (this.files[id] ??= Promise.all(['a', 'b'].map(async layer => {
      const res = await fetch(new URL(`../assets/music/${id}-${layer}.mp3`, import.meta.url));
      if (!res.ok) throw new Error(`${id}-${layer} ${res.status}`);
      return res.arrayBuffer();
    })).catch(e => { delete this.files[id]; throw e; }));
  }

  // Unpacks the song. That needs the loudspeaker, so only after the first click.
  async load() {
    const song = this.song, ctx = this.sound.ctx;
    if (!song || !ctx || this.loading === song.id) return;
    this.loading = song.id;
    try {
      const files = await this.fetch(song.id), buffers = await Promise.all(files.map(f => ctx.decodeAudioData(f.slice(0))));
      if (this.song !== song) return;                         // the player chose another one meanwhile
      this.parts = buffers.map(buffer => ({ buffer, from: findClick(buffer) + GAP }));
      if (this.wish) this.menu(this.wish === 'loud');
    } catch (e) {
      console.warn('Music:', e.message);
      if (this.song === song) this.failed = true;             // then the round is one without music
    } finally {
      if (this.loading === song.id) this.loading = null;
    }
  }

  // True when there is nothing more to wait for.
  get ready() { return !this.song || this.failed || !this.sound.ctx || (!!this.parts && this.sound.ctx.state === 'running'); }

  // ---------------------------------------------------------------- the clock
  // Call this for every picture. The loudspeaker has its own clock, and what it plays is heard a little later.
  tick() {
    const c = this.silent ? null : this.sound.ctx, page = now();
    if (!c) { this.shift = 0; return; }
    let heard = c.currentTime - (c.outputLatency || c.baseLatency || 0);
    const o = c.state === 'running' && c.getOutputTimestamp?.();
    if (o && o.performanceTime > 0) {
      const h = o.contextTime + page - o.performanceTime / 1000;
      if (h < c.currentTime + .03 && h > c.currentTime - .6) heard = h;                  // some browsers tell nonsense
    }
    const shift = heard - page, off = Math.abs(shift - this.shift);
    this.odd = off > .08 ? (this.odd ?? 0) + 1 : 0;
    if (c.state !== 'running' || this.stood || this.odd > 6) { this.shift = shift; this.odd = 0; }      // it stood still, for example in another tab
    else if (!this.odd) this.shift += (shift - this.shift) * .05;
    this.stood = c.state !== 'running';
  }

  // Seconds since the first beat of the round, as the player hears it. t: a moment on the clock of the page, in seconds.
  at(t = now()) { return t + this.shift - this.zero; }

  // ---------------------------------------------------------------- playing
  // A round begins: first the countdown, then at(...) is 0.
  start() {
    const c = this.sound.ctx, { bpm, countIn } = this.song, wait = countIn * 60 / bpm;
    this.stop(.05);
    this.level = 1;
    this.silent = !c || c.state !== 'running' || !this.parts;                // then only the page clock counts the beats
    this.stood = true;
    this.tick();
    if (this.silent) { this.zero = now() + wait + .1; this.playing = 'round'; return; }
    const from = c.currentTime + .12;
    this.zero = from + wait;
    this.open(from, 0, ROUND);
    this.playing = 'round';
  }

  // Quiet music on the start screen. loud: for a moment to listen to, when the player chooses a song.
  menu(loud = false) {
    const c = this.sound.ctx;
    if (!this.song || !c || (this.playing === 'menu' && !loud)) return;
    this.wish = loud ? 'loud' : 'menu';
    if (!this.parts) { this.load(); return; }
    this.stop(.2);
    const bar = 240 / this.song.bpm, [a, b] = this.song.hook;
    this.open(c.currentTime + .1, (this.song.countIn / 4 + a) * bar, .0001, (b - a) * bar);
    this.playing = 'menu';
    const t = c.currentTime + .1, g = this.gain.gain, f = this.filter.frequency;
    g.setTargetAtTime(loud ? .6 : .2, t, loud ? .1 : 1.2);
    f.setValueAtTime(loud ? 18000 : 700, t);
    if (loud) { g.setTargetAtTime(.2, t + 7, 1.2); f.setTargetAtTime(700, t + 7, .8); }
  }

  // from: when it starts, at: which second of the song, loop: seconds, 0 for once
  open(from, at, gain, loop = 0) {
    const c = this.sound.ctx;
    this.gain = c.createGain();
    this.gain.gain.value = gain;
    this.filter = c.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 20000;
    this.filter.Q.value = .4;
    this.eyes ??= Object.assign(c.createAnalyser(), { fftSize: 1024, smoothingTimeConstant: .72, minDecibels: -103, maxDecibels: -33 });       // for the lights
    this.filter.connect(this.gain).connect(this.eyes).connect(this.sound.out);
    this.layers = {};
    this.nodes = this.parts.map(({ buffer, from: first }, i) => {
      const s = c.createBufferSource(), g = c.createGain(), name = 'ab'[i];
      s.buffer = buffer;
      g.gain.value = loop ? .9 : LOUD[name][0];
      if (loop) Object.assign(s, { loop: true, loopStart: first + at, loopEnd: first + at + loop });
      s.connect(g).connect(this.filter);
      s.start(from, first + at);
      this.layers[name] = g;
      return s;
    });
  }

  stop(fade = .3) {
    const c = this.sound.ctx;
    if (this.nodes && c) {
      this.gain.gain.cancelScheduledValues(0);
      this.gain.gain.setTargetAtTime(0, c.currentTime, fade / 3);
      for (const s of this.nodes) try { s.stop(c.currentTime + fade * 1.7); } catch { /* it has ended by itself */ }
    }
    this.nodes = this.playing = this.wish = null;
  }

  // ---------------------------------------------------------------- it answers to the player
  // mult 1..4: the melody gets louder
  setLevel(mult) {
    if (mult === this.level || this.playing !== 'round' || this.silent) return;
    this.level = mult;
    const t = this.sound.ctx.currentTime;
    for (const name of 'ab') this.layers[name].gain.setTargetAtTime(LOUD[name][mult - 1], t, .08);
  }

  // A missed target: the music sounds like under water for a moment.
  dip() {
    if (this.playing !== 'round' || this.silent) return;
    const t = this.sound.ctx.currentTime, f = this.filter.frequency;
    f.cancelScheduledValues(t);
    f.setTargetAtTime(420, t, .03);
    f.setTargetAtTime(20000, t + .28, .16);
  }

  // Plays a short sound exactly at a moment of the round, for example on a beat.
  hit(name, at, options = {}) { this.sound.play(name, { ...options, when: this.silent ? 0 : this.zero + at }); }

  // How loud each pitch is now: n values 0..1 from low to high, for the lights. The same object every time.
  look(n) {
    this.bars ??= new Float32Array(n);
    if (!this.eyes || !this.playing || this.silent) return this.bars.fill(0);
    const d = (this.pitches ??= new Uint8Array(this.eyes.frequencyBinCount));
    this.eyes.getByteFrequencyData(d);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(1.6 * 190 ** (i / n)), b = Math.max(a + 1, Math.floor(1.6 * 190 ** ((i + 1) / n)));
      let top = 0;
      for (let k = a; k < b && k < d.length; k++) top = Math.max(top, d[k]);
      this.bars[i] = Math.max(0, top / 255 - .22) / .78 * (.8 + .5 * i / n);
    }
    return this.bars;
  }
}

// Browsers add a different piece of silence to the start of an MP3. So look for the click, then the beat is exact.
function findClick(buffer) {
  const x = buffer.getChannelData(0), n = Math.min(x.length, Math.round(buffer.sampleRate * .25));
  let best = 0;
  for (let i = 1; i < n; i++) if (Math.abs(x[i]) > Math.abs(x[best])) best = i;
  return best / buffer.sampleRate;
}
