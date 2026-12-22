// The guided intro: short steps on the real highway. A step repeats until it is
// played well enough, and after three tries it moves on so nobody gets stuck.
import { PENDING, HIT } from './scoring.js';

export const LESSON_BPM = 100;
const BEAT = 60 / LESSON_BPM, TRIES = 3;

// notes: [beat, lane, beats held, star]
function steps(lanes) {
  const all = Array.from({ length: lanes }, (_, l) => l);
  return [
    { id: 'tap', notes: all.map((l) => [l * 2, l]) },
    { id: 'hold', notes: [[0, 0, 3], [5, 2, 3]] },
    ...(lanes === 5 ? [{ id: 'chord', notes: [[0, 0], [0, 2], [2, 1], [2, 3], [4, 2], [4, 4]] }] : []),
    { id: 'star', notes: [0, 1, 2, 1].map((l, i) => [i * 1.5, l, 0, true]) },
    { id: 'power', notes: null },
    { id: 'double', notes: [0, 1, 2, 2, 1, 0].map((l, i) => [i, l]) },
  ];
}

export class Lesson {
  // on(type, step, index): 'step', 'again', 'pass', 'skip', 'done'
  constructor({ sess, lanes, lead, on }) { Object.assign(this, { sess, lead, on }); this.steps = steps(lanes); this.i = -1; this.tries = 0; this.cur = null; this.doneAt = 0; this.over = false; }
  get step() { return this.steps[this.i]; }

  update(t) {
    if (this.over) return;
    if (this.doneAt) { if (t > this.doneAt) { this.over = true; this.on('done'); } return; }
    if (this.i < 0) return this.next(t);
    if (!this.step.notes) { if (this.sess.power) { this.on('pass', this.step, this.i); this.next(t); } return; }
    if (this.cur.some((n) => n.state === PENDING || n.holding)) return;
    const good = this.cur.filter((n) => n.state === HIT && !n.dropped).length;
    if (good >= Math.ceil(this.cur.length * 0.6)) { this.on('pass', this.step, this.i); this.next(t); }
    else if (++this.tries >= TRIES) { this.on('skip', this.step, this.i); this.next(t); }
    else { this.on('again', this.step, this.i); this.deal(t); }
  }
  next(t) {
    // a player who missed some star notes still gets to try Portal Power
    if (this.step?.id === 'star') this.sess.fillMeter();
    this.i++; this.tries = 0; if (this.i >= this.steps.length) { this.doneAt = t + 1.3; return; }
    this.on('step', this.step, this.i); if (this.step.notes) this.deal(t);
  }
  deal(t) {   // the first note lands on a beat, far enough ahead to travel the whole road
    const at = Math.ceil((t + this.lead) / BEAT) * BEAT, n = this.step.notes;
    this.cur = this.sess.add(n.map(([b, lane, len = 0, star = false]) => ({ t: at + b * BEAT, lane, len: len * BEAT, star, charge: star ? 1 / n.length : 0 })));
  }
}
