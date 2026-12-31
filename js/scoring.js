// Judging, combo, multiplier, Portal Power, vibe and the boss's lane grabs.
// Pure logic on song time: no DOM, no audio, so it can be tested on its own.
import { WINDOWS } from './config.js';

export const PENDING = 0, HIT = 1, MISSED = 2, STOLEN = 3;
const POINTS = { perfect: 100, great: 75, good: 50 }, WEIGHT = { perfect: 1, great: 0.75, good: 0.5 };
const VIBE = { perfect: 0.015, great: 0.011, good: 0.005 }, MISS_VIBE = { easy: 0.022, medium: 0.027, hard: 0.031, expert: 0.031 };
const SUSTAIN_PER_BEAT = 50, DROP_GRACE = 0.16;
export const POWER_SECS = 8;
// With No Fail a song always reaches the end, so finishing alone proves nothing. It counts when the
// vibe never ran out, or when at least half the notes were hit.
const CLEAR_AT = 0.5;
// A press that hits nothing breaks the combo, drains the vibe and counts against accuracy, so mashing loses to playing.
const STRAY_VIBE = -0.02, STRAY_WEIGHT = 0.5;

export function prepareNotes(list, { bpm, offset }, from, to) {
  const bar8 = (60 / bpm) * 32;
  const notes = list.filter((n) => n.t >= from - 1e-6 && n.t <= to).map((n, i) => ({ id: i, t: n.t, lane: n.lane, len: n.len || 0, state: PENDING, holding: false, held: 0, star: false, dropped: false }));
  // groups = chords; stars = one phrase in every eight bars
  let g = -1, last = -9; for (const n of notes) { if (n.t - last > 0.004) g++; n.group = g; last = n.t; }
  const phrase = new Map();
  for (const n of notes) { const p = (n.t - offset) / bar8, k = Math.floor(p), x = p - k; if (x >= 0.5 && x < 0.76) { if (!phrase.has(k)) phrase.set(k, []); phrase.get(k).push(n); } }
  for (const p of phrase.values()) if (p.length >= 3) { const s = p.slice(0, 12); for (const n of s) { n.star = true; n.charge = 0.36 / s.length; } }
  return notes;
}

// drops: times of the big moments in the song, which he leaves to the player
export function planGrabs(notes, from, to, lanes, drops = []) {
  const out = []; let t = from + 24, k = 0;
  while (t < to - 14) {
    const d = drops.find((x) => t > x - 7.5 && t < x + 5.5); if (d !== undefined) { t = d + 5.5; continue; }
    // take the lane that costs the player least, never the same twice running
    let best = null;
    for (let l = 0; l < lanes; l++) { if (out.length && out[out.length - 1].lane === l) continue; const c = notes.filter((n) => n.lane === l && n.t > t - 0.2 && n.t < t + 2.6).length; if (!best || c < best.c) best = { l, c }; }
    out.push({ t, lane: best.l, state: 'idle', taps: 0, need: 6, max: 5, warn: 2.4 }); t += 19 + ((k++ * 7) % 9);
  }
  return out;
}

export class Session {
  constructor({ notes, bpm, difficulty = 'medium', noFail = false, strum = false, grabs = [], on = () => {} }) {
    Object.assign(this, { notes, bpm, difficulty, noFail, strum, grabs, on });
    this.lanes = [0, 1, 2, 3, 4].map((l) => notes.filter((n) => n.lane === l)); this.head = [0, 0, 0, 0, 0]; this.active = [null, null, null, null, null];
    this.groups = []; for (const n of notes) (this.groups[n.group] ??= []).push(n); this.gHead = 0;
    this.down = [false, false, false, false, false]; this.score = 0; this.combo = 0; this.maxCombo = 0; this.meter = 0; this.powerUntil = -Infinity; this.vibe = 0.7; this.emptied = false; this.failed = false; this.t = -1e9;
    this.count = { perfect: 0, great: 0, good: 0, miss: 0, early: 0, late: 0, stray: 0, stolen: 0 }; this.w = 0; this.judged = 0; this.broke = false; this.lastHit = [-9, -9, -9, -9, -9];
  }
  get power() { return this.t < this.powerUntil; }
  get powerLeft() { return Math.max(0, Math.min(1, (this.powerUntil - this.t) / POWER_SECS)); }
  get comboMult() { return this.combo >= 30 ? 4 : this.combo >= 20 ? 3 : this.combo >= 10 ? 2 : 1; }
  get mult() { return this.comboMult * (this.power ? 2 : 1); }
  get accuracy() { return this.judged ? this.w / (this.judged + this.count.stray * STRAY_WEIGHT) : 0; }
  get cleared() { return this.judged > 0 && (!this.emptied || this.accuracy >= CLEAR_AT); }
  get stars() { const a = this.accuracy; return !this.cleared ? 0 : a >= 0.95 ? 5 : a >= 0.86 ? 4 : a >= 0.74 ? 3 : a >= 0.58 ? 2 : 1; }
  grabOn(lane) { return this.grabs.find((g) => g.state === 'held' && g.lane === lane); }

  press(lane, t) {
    if (this.failed) return; this.down[lane] = true;
    const g = this.grabOn(lane);
    if (g && !this.find(lane, t, g.t)) {
      g.taps++;
      if (g.taps >= g.need) { g.state = 'free'; g.end = t; this.addVibe(0.06); this.score += 500 * this.mult; this.on('grabFree', g); } else this.on('grabTap', g);
      return;
    }
    if (this.strum) return;
    const n = this.find(lane, t);
    if (n) this.hit(n, t); else if (!this.harmless(lane, t)) this.stray(lane);
  }
  // Presses that miss without being a guess: a finger bouncing, a note pressed just too late (already a miss),
  // the last taps against the boss's strings, or tapping along where there is nothing to play.
  harmless(lane, t) {
    if (t - this.lastHit[lane] < 0.1 || this.grabs.some((g) => g.lane === lane && g.end !== undefined && t - g.end < 0.4)) return true;
    const q = this.lanes[lane]; for (let i = this.head[lane] - 1; i >= 0 && t - q[i].t < 0.25; i--) if (q[i].state === MISSED) return true;
    for (let i = this.gHead; i < this.groups.length && this.groups[i][0].t < t + 0.7; i++) if (this.groups[i][0].t > t - 0.7) return false;
    for (let i = this.gHead - 1; i >= 0 && this.groups[i][0].t > t - 0.7; i--) return false;
    return true;
  }
  release(lane, t) {
    this.down[lane] = false; const n = this.active[lane]; if (!n) return;
    this.sustainTo(n, t); this.active[lane] = null; n.holding = false;
    if (t < n.t + n.len - DROP_GRACE) { n.dropped = true; this.on('drop', n); } else this.on('sustainEnd', n);
  }
  strumHit(t) {
    if (this.failed || !this.strum) return;
    let best = null;
    for (let i = this.gHead; i < this.groups.length; i++) {
      const g = this.groups[i], d = Math.abs(g[0].t - t); if (g[0].t - t > WINDOWS.good) break; if (d > WINDOWS.good) continue;
      const live = g.filter((n) => n.state === PENDING); if (live.length && (!best || d < best.d)) best = { d, live };
    }
    if (!best) return void this.stray(-1);
    const want = best.live.map((n) => n.lane), top = Math.max(...want), all = want.every((l) => this.down[l]);
    // single notes may be fretted with lower lanes still held, like on a guitar neck
    const extra = this.down.some((d, l) => d && !this.active[l] && !want.includes(l) && (want.length > 1 || l > top));
    if (all && !extra) for (const n of best.live) this.hit(n, t); else this.stray(want[0]);
  }
  find(lane, t, before = Infinity) {
    const q = this.lanes[lane]; let i = this.head[lane]; while (i < q.length && q[i].state !== PENDING) i++; this.head[lane] = i;
    for (; i < q.length && q[i].t - t <= WINDOWS.good; i++) if (q[i].state === PENDING && t - q[i].t <= WINDOWS.good && q[i].t < before) return q[i];
    return null;
  }
  // Every lane of the chord whose note could be hit in this lane now, or null.
  chordAt(lane, t) { const n = this.find(lane, t); return n && this.groups[n.group].filter((x) => x.state === PENDING).map((x) => x.lane); }
  hit(n, t) {
    const d = t - n.t, a = Math.abs(d), j = a <= WINDOWS.perfect ? 'perfect' : a <= WINDOWS.great ? 'great' : 'good';
    n.state = HIT; n.delta = d; this.lastHit[n.lane] = t; this.count[j]++; if (j !== 'perfect') this.count[d < 0 ? 'early' : 'late']++; this.judged++; this.w += WEIGHT[j];
    this.combo++; this.maxCombo = Math.max(this.maxCombo, this.combo); this.score += POINTS[j] * this.mult; this.addVibe(VIBE[j]);
    if (n.star) { const was = this.meter; this.meter = Math.min(1, this.meter + n.charge); if (was < 0.999 && this.meter >= 0.999) { this.meter = 1; this.on('ready'); } }
    if (n.len) { n.holding = true; n.held = Math.max(t, n.t); this.active[n.lane] = n; }
    this.on('hit', n, j, d);
    if ([10, 20, 30, 50].includes(this.combo) || (this.combo >= 100 && this.combo % 100 === 0)) this.on('combo', this.combo);
  }
  stray(lane) { this.count.stray++; this.addVibe(STRAY_VIBE); this.breakCombo(); this.on('stray', lane); }
  breakCombo() { const c = this.combo; this.combo = 0; this.broke = true; if (c >= 10) this.on('break', c); }
  miss(n) { n.state = MISSED; this.count.miss++; this.judged++; this.breakCombo(); this.addVibe(-MISS_VIBE[this.difficulty] * (this.power ? 0.5 : 1)); this.on('miss', n); }
  addVibe(v) { if (this.failed) return; this.vibe = Math.max(0, Math.min(1, this.vibe + v)); if (this.vibe <= 0) { this.emptied = true; if (!this.noFail) { this.failed = true; this.on('fail'); } } }
  sustainTo(n, t) { const e = Math.min(t, n.t + n.len); if (e > n.held) { this.score += ((e - n.held) * this.bpm / 60) * SUSTAIN_PER_BEAT * this.mult; n.held = e; } }
  special() { if (this.meter < 0.999 || this.power || this.failed) return false; this.meter = 0; this.powerUntil = this.t + POWER_SECS; this.on('power'); return true; }

  // The tutorial deals its notes as it goes. They must come later than every note so far.
  add(list) {
    const out = list.map((n) => ({ id: 0, len: 0, star: false, charge: 0, ...n, state: PENDING, holding: false, held: 0, dropped: false }));
    for (const n of out) { const last = this.notes[this.notes.length - 1]; n.id = this.notes.length; n.group = !last ? 0 : n.t - last.t > 0.004 ? last.group + 1 : last.group; this.notes.push(n); this.lanes[n.lane].push(n); (this.groups[n.group] ??= []).push(n); }
    return out;
  }
  fillMeter() { if (this.power || this.meter >= 0.999) return; this.meter = 1; this.on('ready'); }

  // Advance to song time t. Works at any frame rate because every check is absolute.
  update(t) {
    if (this.failed) return; const was = this.power; this.t = t; if (was && !this.power) this.on('powerEnd');
    for (const g of this.grabs) {
      if (g.state === 'idle' && t >= g.t - g.warn) { g.state = 'warn'; this.on('grabWarn', g); }
      if (g.state === 'warn' && t >= g.t) { g.state = 'held'; if (this.active[g.lane]) this.release(g.lane, t); this.on('grab', g); }
      if (g.state === 'held' && t >= g.t + g.max) { g.state = 'lost'; g.end = t; this.addVibe(-0.12); this.on('grabLost', g); }
    }
    for (let l = 0; l < 5; l++) {
      const q = this.lanes[l];
      for (let i = this.head[l]; i < q.length; i++) {
        const n = q[i]; if (n.t > t) break; if (n.state !== PENDING) { if (i === this.head[l]) this.head[l]++; continue; }
        // notes that pass while the lane is held are stolen, not missed
        const g = this.grabs.find((x) => x.lane === l && (x.state === 'held' || x.end !== undefined) && n.t >= x.t && n.t <= (x.end ?? Infinity) + 0.12);
        if (g) { if (g.state === 'held' || t - n.t > WINDOWS.good) { n.state = STOLEN; this.count.stolen++; this.on('stolen', n); } continue; }
        if (t - n.t > WINDOWS.good) this.miss(n);
        if (this.failed) return;
      }
      const a = this.active[l]; if (a) { this.sustainTo(a, t); if (t >= a.t + a.len) { a.holding = false; this.active[l] = null; this.on('sustainEnd', a); } }
    }
    while (this.gHead < this.groups.length && this.groups[this.gHead].every((n) => n.state !== PENDING)) this.gHead++;
  }
  result() { return { score: Math.round(this.score), accuracy: this.accuracy, maxCombo: this.maxCombo, count: { ...this.count }, stars: this.stars, cleared: this.cleared, total: this.notes.length, fullCombo: !this.broke && this.judged > 0, failed: this.failed }; }
}
