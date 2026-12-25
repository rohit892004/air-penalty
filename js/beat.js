// beat.js - a round with music. The targets come on the beat, like in a rhythm game.
//
// A target appears two seconds before its kick, and a ring closes around it. When the ring touches the target, the player
// kicks. The ball flies for about one beat, so it hits the target on the next one. The better the kick fits to the beat,
// the more points it gives, and a kick right on the beat always beats the goalkeeper.

import { clamp, rnd } from './pitch.js';

// ====================================================== CHANGE THESE TO MAKE IT YOURS
export const ON_BEAT = { easy: [.14, .26], normal: [.10, .20], hard: [.08, .16] };       // seconds off the beat for PERFECT and for GREAT
export const POINTS = { perfect: 10, great: 7, good: 4, early: 2 };    // times the multiplier, and double for a gold star
export const NEED = [3, 4, 5];                                         // hits in a row for the multipliers x2, x3 and x4
export const REACH = { easy: 9, normal: 3.6, hard: 1.9 };              // metres the ball may bend to the target of this beat
// When to kick in each part of a song. One row is one bar with four beats, x is a kick. run and sprint are for slow beats.
export const PATTERNS = {
  easy: { calm: ['x...'], groove: ['x...'], rest: ['x...'], drop: ['x...', 'x...', 'x...', 'x.x.'], final: ['x...', 'x.x.'], run: ['x.x.', 'x...'], sprint: ['x.x.', 'x.x.', 'x...'] },
  normal: { calm: ['x...'], groove: ['x...', 'x...', 'x...', 'x.x.'], rest: ['x...', 'x...', 'x...', '....'], drop: ['x...', 'x.x.'], final: ['x.x.', 'x...', 'x.x.', 'x.x.'], run: ['x.x.'], sprint: ['x.x.', 'x.x.', 'x.x.', 'x...'] },
  hard: { calm: ['x...', 'x.x.'], groove: ['x.x.', 'x...'], rest: ['x...', 'x...', 'x.x.', '....'], drop: ['x.x.', 'x.x.', 'x.x.', 'x...'], final: ['x.x.'], run: ['x.x.'], sprint: ['x.x.', 'x.xx'] },
};
// ====================================================================================

const LEAD = 1.9;                                // seconds a target is there before its kick, rounded to whole beats
const GOOD = .5;                                 // seconds. A kick that is further off the beat does not count for the row
const BEFORE = .35;                              // so many seconds before the beat the body tracker starts to expect the kick
const LAG = .08;                                 // seconds from the kick until the camera has seen it, before we know better
const SCALE = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22];                    // half tones of the bells, they fit to every chord
const RANKS = [[.86, 'S'], [.7, 'A'], [.5, 'B'], [.3, 'C'], [0, 'D']];

// All kicks of a song: when, and where the target is. A little different every time.
export function makeNotes(song, level, keeperOn = true) {
  const beats = [], length = 60 / song.bpm;
  for (let bar = 1; bar < song.bars; bar++) {
    const [from, part] = song.parts.filter(p => p[0] <= bar).at(-1), rows = PATTERNS[level][part];
    const now = bar === song.bars - 1 && level !== 'easy' ? 'x.x.' : rows[(bar - from) % rows.length];         // a strong end
    [...now].forEach((c, i) => { if (c === 'x') beats.push({ beat: 4 * bar + i, first: bar === from && i === 0 && ['drop', 'final', 'sprint'].includes(part) }); });
  }
  let side = rnd.choice([-1, 1]), row = 0, old = [];
  return beats.map(({ beat, first }, i) => {
    const quick = i > 0 && (beat - beats[i - 1].beat) * length < 1.1;   // no time to think: the other side
    if (quick || row > 1 || rnd.next() < .6) { side = -side; row = 0; } else row++;
    const middle = !keeperOn && !quick && rnd.next() < .2;
    let x, y, room = -1;
    for (let n = 0; n < 40 && room < 1.05; n++) {                       // not where the last two were
      const far = rnd.next() < { easy: .15, normal: .35, hard: .55 }[level];
      const px = middle ? 0 : side * (far ? rnd.uniform(2.3, 2.8) : rnd.uniform(1.45, 2.05)), py = rnd.choice([.62, 1.1, 1.62]) + rnd.uniform(-.06, .06);
      const space = Math.min(9, ...old.map(p => Math.hypot(px - p[0], py - p[1])));
      if (space > room) [x, y, room] = [px, py, space];
    }
    old = [...old.slice(-1), [x, y]];
    return { beat, t: beat * length, star: first || rnd.next() < .07, r: quick ? .44 : .5, x, y };
  });
}

export class Beat {
  constructor(game, music) {
    this.game = game;
    this.music = music;
    this.song = music.song;
    this.one = 60 / this.song.bpm;               // seconds of one beat
    this.lead = Math.round(LEAD / this.one);     // beats a target is there before its kick
    this.length = Math.min(this.song.bars * 4 * this.one, game.most);
    this.notes = makeNotes(this.song, game.level, game.keeperOn).filter(n => n.t < this.length - 1.4 * this.one);
    this.next = 0;                               // the next note that needs a target
    this.t = -9;                                 // seconds since the first beat
    this.mult = 1;
    this.fill = 0;                               // hits towards the next multiplier
    this.combo = this.best = 0;                  // hits in a row
    this.count = { perfect: 0, great: 0, good: 0, early: 0, missed: 0 };
    this.offs = [];                              // the last kicks: how far off the beat they were
    this.worth = 0;                              // points without multiplier, for the rank
  }

  get beat() { return this.t / this.one; }
  get left() { return this.length - this.t; }
  get part() { return this.song.parts.filter(p => p[0] * 4 <= Math.max(0, this.beat) + .01).at(-1)[1]; }
  // How much later than the real kick the camera sees it. It is different for every camera, so the game learns it.
  get lag() { const l = [...this.game.lags, LAG, LAG, LAG].sort((a, b) => a - b); return clamp(l[l.length >> 1], -.05, .35); }

  // now: seconds on the clock of the page
  update(now) {
    this.t = this.music.at(now);
    const g = this.game;
    if (g.state !== 'play') return;
    while (this.next < this.notes.length && this.notes[this.next].t - this.t < this.lead * this.one) {
      const note = this.notes[this.next++];
      g.addTarget(note.x, note.y, note.r, note.star).note = note;
    }
    for (const t of g.targets) if (t.state === 'live' && t.note) t.left = t.note.t + GOOD - this.t;
  }

  // 1 when the target appears, 0 when the player should kick
  ring(target) { return (target.note.t - this.t) / (this.lead * this.one); }

  // ---------------------------------------------------------------- a kick
  // When the player kicked, in seconds since the first beat.
  when(kick) { return this.music.at(kick.at) - (kick.spot ? .02 : this.lag); }

  // Will the player kick about now? Then the body tracker needs less proof, so the ball flies without delay. t: page clock
  expects(t) {
    const at = this.music.at(t) - this.lag;
    return this.game.state === 'play' && this.game.targets.some(x => x.state === 'live' && x.note && !x.locked && at > x.note.t - BEFORE && at < x.note.t + GOOD);
  }

  // Which target does he mean? The one whose beat is nearest.
  meant(kick) {
    const at = this.when(kick);
    let best = null;
    for (const t of this.game.targets) if (t.state === 'live' && !t.locked && (!best || Math.abs(t.note.t - at) < Math.abs(best.note.t - at))) best = t;
    return best;
  }

  // The ball should arrive on a beat: one beat after the kick, or half a beat earlier or later when that is too near or too far.
  arrive(target) {
    const half = this.one / 2, most = Math.max(.85, this.one + .3);
    let at = target ? target.note.t + this.one : Math.ceil((this.t + .4) / half) * half;
    while (at - this.t < .3) at += half;
    while (at - this.t > most) at -= half;
    return at;
  }

  grade(kick, target) {
    const off = this.when(kick) - target.note.t, far = Math.abs(off), [perfect, great] = ON_BEAT[this.game.level];
    return { off, name: far <= perfect ? 'perfect' : far <= great ? 'great' : far <= GOOD ? 'good' : 'early' };
  }

  // On the beat the goalkeeper has no chance.
  beats(b) { return !!b.aim?.note && ['perfect', 'great'].includes(this.grade(b.kick, b.aim).name); }

  // The sound of a hit, a moment before the ball arrives, so it is exactly on the beat.
  sing(b) {
    const { name } = this.grade(b.kick, b.aim), { key, lift } = this.song;
    const tone = key - 12 + SCALE[Math.min(this.combo, SCALE.length - 1)] + (lift && b.land >= lift[0] * 4 * this.one ? lift[1] : 0);
    b.sung = true;
    this.music.hit(b.aim.bonus ? 'star' : 'chime', b.land, { rate: b.aim.bonus ? 1 : 2 ** (tone / 12), gain: name === 'good' || name === 'early' ? .3 : .5 });
    if (name === 'perfect') this.music.hit('boom', b.land, { gain: .8 });
    this.music.hit('net', b.land, { gain: .6 });
  }

  // The ball hit a target. Returns the points.
  hit(target, b) {
    const { off, name } = this.grade(b.kick, target), raw = POINTS[name];
    this.count[name]++;
    if (name === 'early') return this.pop(target, 'EARLY', name, raw * this.mult);
    this.combo++;
    this.best = Math.max(this.best, this.combo);
    this.worth += raw;
    if (this.mult < 4 && ++this.fill >= NEED[this.mult - 1]) {
      this.mult++;
      this.fill = 0;
      this.raised = this.t;
      this.game.sound('up', { gain: .45 });
      if (this.mult === 4) this.game.sound('cheer', { gain: .7 });
    }
    this.music.setLevel(this.mult);
    this.offs = [...this.offs.slice(-3), off];
    if (!b.kick.spot && Math.abs(off) < .35) this.game.lags = [...this.game.lags, Math.round((off + this.lag) * 1000) / 1000].slice(-12);
    return this.pop(target, name === 'good' ? (off < 0 ? 'EARLY' : 'LATE') : name.toUpperCase(), name, raw * this.mult * (target.bonus ? 2 : 1));
  }

  pop(target, text, kind, points) {
    this.game.pops.push({ x: target.x, y: target.y + .1, text, sub: `+${points}`, t: 0, kind });
    return points;
  }

  // The player missed a target, or the goalkeeper got the ball.
  miss() {
    this.count.missed++;
    this.combo = this.fill = 0;
    this.music.dip();
    if (this.mult > 1) { this.mult--; this.game.sound('down', { gain: .5 }); }
    this.music.setLevel(this.mult);
  }

  // ---------------------------------------------------------------- the end
  end() { if (this.length < this.song.bars * 4 * this.one - .1) this.music.stop(1.5); }                       // a short round: the song fades out

  get rank() {
    const part = this.worth / (POINTS.perfect * this.notes.length);
    return RANKS.find(([least]) => part >= least)[1];
  }

  // Help for a player who is off the beat, or null.
  tip() {
    const { missed, perfect, great, good } = this.count, hits = perfect + great + good;
    if (!hits && this.t < 4.5) return 'Kick when the ring closes!';
    if (missed >= 3 && missed > hits) return 'Kick when the ring touches the target';
    if (this.offs.length > 3 && this.combo > 0) {
      const early = this.offs.filter(o => o < -ON_BEAT[this.game.level][1]).length, late = this.offs.filter(o => o > ON_BEAT[this.game.level][1]).length;
      if (early > 2) return 'Wait for the ring to close';
      if (late > 2) return 'Kick a little earlier';
    }
    return null;
  }
}
