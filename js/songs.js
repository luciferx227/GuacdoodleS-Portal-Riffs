// The 13 original demo tracks, written as data.
//
// Melody strings: one token per step. "." rest, "-" hold, otherwise
//   [timbre letters][scale degree][# or b][!]     e.g.  0   4!   y0   -3   7
// Degree 7 is the octave (in 7-note scales). "!" marks a big hit (accent, chord in the chart).
// Drum strings: "." rest, "x" hit, "X" accent, "o" soft, "r" two fast hits, "t" three fast hits.
// Everything on the "lead" stem is what the player performs.

import * as Y from './synth.js';

const SCALES = {
  minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11], dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10],
  phrdom: [0, 1, 4, 5, 7, 8, 10], harm: [0, 2, 3, 5, 7, 8, 11], mixo: [0, 2, 4, 5, 7, 9, 10], hung: [0, 2, 3, 6, 7, 8, 11], lydian: [0, 2, 4, 6, 7, 9, 11],
};

export class Song {
  constructor(o) {
    Object.assign(this, { spb: 16, swing: 0, scale: 'minor', duckDepth: 0.55, duckTime: 0.2, leadRv: 0.18, musRv: 0.25, leadDl: 0.12, dlSteps: 3, rvLen: 1.8, leadGain: 1, musGain: 1, drumGain: 1, bassGain: 1 }, o);
    this.barDur = 240 / this.bpm; this.stepDur = this.barDur / this.spb;
    this.events = []; this.kicks = []; this.sections = []; this.autos = []; this.bar = 0; this.inst = {};
  }
  // Absolute step (float) to seconds, with swing on odd steps.
  time(step, swing = this.swing) { const i = Math.floor(step), f = step - i; const s = (k) => (k + ((k & 1) ? swing : 0)) * this.stepDur; return s(i) + (s(i + 1) - s(i)) * f; }
  midi(deg, oct = 0, acc = 0) { const sc = SCALES[this.scale], n = sc.length, o = Math.floor(deg / n); return this.root + sc[deg - o * n] + 12 * (o + oct) + acc; }
  def(name, kind, opt = {}, meta = {}) { this.inst[name] = { kind, opt, ...meta }; }
  push(e) { this.events.push(e); return e; }
  sec(name, bars, fn, o = {}) {
    const s = { name, bars, start: this.bar, swing: o.swing ?? this.swing, energy: o.energy ?? 0.5 };
    this.sections.push(s); this.cur = s; fn(s); this.bar += bars;
  }
  dr(inst, pat, { v = 1, from = 0, bars, pan = 0, m = 0, rv = 0 } = {}) {
    const p = pat.replace(/[| ]/g, ''), s = this.cur, n = (bars ?? s.bars - from) * this.spb, base = (s.start + from) * this.spb;
    for (let i = 0; i < n; i++) {
      const c = p[i % p.length]; if (c === '.') continue;
      const rep = c === 'r' ? 2 : c === 't' ? 3 : 1, amp = v * (c === 'X' ? 1.2 : c === 'o' ? 0.5 : rep > 1 ? 0.75 : 0.9);
      for (let k = 0; k < rep; k++) {
        const t = this.time(base + i + k / rep, s.swing);
        this.push({ t, inst, m, len: 0, v: amp * (rep > 1 ? 0.75 + 0.25 * k / rep : 1), bus: 'drums', pan, rv });
        if (this.inst[inst].kick && k === 0) this.kicks.push(t);
      }
    }
  }
  // Pitched line. inst may be a map of timbre letter -> instrument.
  ln(inst, pat, { o = 0, v = 1, from = 0, bars, step = 1, bus = 'lead', chart = bus === 'lead', gate = 0.92, pan = 0, pr = null, rv = 0, max = 99, layer = null } = {}) {
    const tk = pat.replace(/\|/g, ' ').trim().split(/\s+/), s = this.cur, n = Math.round((bars ?? s.bars - from) * this.spb / step), base = (s.start + from) * this.spb;
    const prog = pr && pr.trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i++) {
      const w = tk[i % tk.length]; if (w === '.' || w === '-') continue;
      const x = /^([a-z]*)(-?\d+)([#b]?)(!?)$/.exec(w); if (!x) throw new Error(`${this.id}: bad token "${w}"`);
      let h = 1; while (i + h < n && tk[(i + h) % tk.length] === '-' && h < max) h++;
      const at = base + i * step, t = this.time(at, s.swing), end = this.time(at + h * step, s.swing);
      const chord = prog ? prog[Math.floor((i * step) / this.spb) % prog.length] : 0;
      const name = typeof inst === 'string' ? inst : inst[x[1]] ?? Object.values(inst)[0];
      if (!this.inst[name]) throw new Error(`${this.id}: no instrument ${name}`);
      const m = this.midi(+x[2] + chord, o, x[3] === '#' ? 1 : x[3] === 'b' ? -1 : 0), hit = !!x[4];
      const ev = { t, inst: name, m, len: (end - t) * gate, dur: end - t, v: v * (hit ? 1.15 : 1), bus, pan, rv, chart, hit, step: at, timbre: x[1] };
      this.push(ev);
      if (layer) this.push({ ...ev, inst: layer.inst, m: m + (layer.semi ?? 12), v: v * (layer.v ?? 0.5), chart: false });
    }
  }
  // Chords from scale degrees, one per "every" bars. rhythm = drum-style string, or null for held pads.
  ch(inst, prog, { o = 0, v = 0.5, every = 1, rhythm = null, voices = [0, 2, 4], from = 0, bars, bus = 'mus', gate = 0.95, center = 0, spread = 0.35, chart = false, hold = 1 } = {}) {
    const p = prog.trim().split(/\s+/).map(Number), s = this.cur, B = bars ?? s.bars - from; const r = rhythm && rhythm.replace(/[| ]/g, '');
    const lo = this.root + 12 * o - 5 + center;
    const put = (at, steps, d, amp) => {
      const t = this.time(at, s.swing), end = this.time(at + steps, s.swing);
      voices.forEach((k, i) => { let m = this.midi(d + k, o); while (m >= lo + 14) m -= 12; while (m < lo) m += 12; this.push({ t, inst, m, len: (end - t) * gate, dur: end - t, v: v * amp, bus, pan: ((i % 2 ? 1 : -1) * spread * (i ? 1 : 0)), chart: chart && i === 0, hit: true, step: at, timbre: '' }); });
    };
    for (let b = 0; b < B; b += every) {
      const d = p[(b / every) % p.length], base = (s.start + from + b) * this.spb;
      if (!r) put(base, Math.min(every, B - b) * this.spb, d, 1);
      else for (let i = 0; i < every * this.spb; i++) { const c = r[i % r.length]; if (c !== '.' && c !== '-') { let h = hold; while (r[(i + h) % r.length] === '-') h++; put(base + i, h, d, c === 'X' ? 1.15 : c === 'o' ? 0.55 : 0.9); } }
    }
  }
  fx(inst, bar, { v = 0.6, bars = 0, rv = 0.2, m = 0 } = {}) { const t = (this.cur.start + bar) * this.barDur; this.push({ t, inst, m, len: bars * this.barDur, v, bus: 'fx', pan: 0, rv }); }
  // Filter sweep on the music bus: points are [bar in section, Hz].
  sweep(type, pts) { this.autos.push({ type, pts: pts.map(([b, f]) => [(this.cur.start + b) * this.barDur, f]) }); }
  get duration() { return this.bar * this.barDur; }
}

function kit(S, k = {}) {
  S.def('k', 'kick', k.k, { kick: true }); S.def('s', 'snare', k.s); S.def('c', 'clap', k.c); S.def('h', 'hat', k.h); S.def('oh', 'hat', { len: 0.32, dec: 0.12, seed: 14, ...k.oh });
  S.def('cr', 'crash', k.cr); S.def('rim', 'rim', k.rim); S.def('sh', 'shaker', k.sh); S.def('imp', 'impact', k.imp); S.def('tom', 'tom', k.tom);
  S.def('rise', 'riser', k.rise); S.def('rev', 'revcrash');
}
const rollTo = (S, inst, from, v = 0.6) => { S.dr(inst, 'x...x...x...x...', { from, bars: 2, v: v * 0.7 }); S.dr(inst, 'x.x.x.x.x.x.x.x.', { from: from + 2, bars: 1, v: v * 0.85 }); S.dr(inst, 'xxxxxxxxxxxx....', { from: from + 3, bars: 1, v }); };

const WRITE = {
  // Hybrid trap / dubstep first drop, electro house second drop. F minor, 130.
  guac() {
    const S = new Song({ id: 'guac', bpm: 130, root: 53, scale: 'minor', leadGain: 1.05 });
    kit(S, { k: { f1: 44, dec: 0.3, len: 0.6, drv: 2 }, s: { f: 185, dec: 0.17, tail: 0.3 } });
    S.def('sub', 'va', { wave: 'sin', drv: 1.6, r: 0.06 }); S.def('808', 'va', { wave: 'sin', drv: 2.6, glide: 5, gt: 0.03, d: 0.5, s: 0.6, r: 0.12 });
    S.def('spin', 'va', { wave: 'pulse', pw: 0.3, voices: 3, det: 9, cut: 1400, fe: 2.4, fd: 0.12, d: 0.18, s: 0.35, q: 1.6, r: 0.12 });
    S.def('horn', 'va', { voices: 5, det: 14, cut: 700, fe: 2.6, fa: 0.05, fd: 0.35, s: 0.8, r: 0.1, drv: 1.5 }, { sus: true });
    S.def('pad', 'va', { voices: 5, det: 16, cut: 1500, a: 0.3, s: 0.9, r: 0.5 });
    S.def('y', 'growl', { A: 'o', B: 'i', rate: 1, drv: 5, hi: 4200 }, { sus: true }); S.def('w', 'growl', { A: 'u', B: 'a', rate: 3, shape: 'sine', drv: 4 }, { sus: true });
    S.def('l', 'growl', { A: 'a', B: 'e', bend: 24, bt: 0.05, shape: 'down', hi: 5200 }); S.def('g', 'growl', { A: 'e', B: 'o', shape: 'gate', rate: 4, fm: 2, idx: 5 }, { sus: true });
    S.def('e', 'va', { voices: 3, det: 18, cut: 900, fe: 2.2, fd: 0.09, q: 2.4, drv: 2.8, s: 0.6, r: 0.03 }); S.def('f', 'va', { wave: 'sq', voices: 2, det: 10, cut: 2600, fe: 1.6, fd: 0.06, q: 3, drv: 3, s: 0.5, r: 0.03 });
    const G = { '': 'spin', y: 'y', w: 'w', l: 'l', g: 'g', e: 'e', f: 'f', h: 'horn' };
    const A = '0 . . 2 . . 4 . 5 . 4 . 2 . 1 . | 0 . . 2 . . 4 . 7 - - . 6 . 4 .', B = '5 . . 4 . . 2 . 5 . 4 . 2 . 4 . | 1 . . 2 . . 1 . -1 - - - . . . .';
    const prog = '0 0 5 6', bass = '0 . . . . . 0 . . . 0 . . . . .';
    S.sec('intro', 8, () => { S.ln('spin', `${A} | ${B}`, { o: 1, v: 0.8 }); S.ch('pad', prog, { v: 0.32 }); S.dr('h', '..x...x...x...x.', { from: 4, v: 0.5 }); S.sweep('lp', [[0, 500], [8, 6000]]); S.fx('rev', 7, { bars: 1 }); }, { energy: 0.2 });
    S.sec('groove', 16, () => {
      S.fx('cr', 0); S.dr('k', 'x.....x...x.....'); S.dr('c', '........x.......'); S.dr('h', 'x.x.x.x.x.xrx.xt', { v: 0.6 }); S.dr('s', '........X.......', { from: 8, v: 0.5, bars: 8 });
      S.ln('808', '0 - - . . . 0 - . . 0 - - - . .', { o: -1, pr: prog, bus: 'bass', v: 0.9 }); S.ch('pad', prog, { v: 0.24 });
      S.ln(G, `${A} | ${B} | ${A} | 5 . 5 . 4 . 2 . 7 . 5 . 4 . 2 . | 4 - - - - - . . h4! - - - h2 - . .`, { o: 1, v: 0.85, bars: 16 });
    }, { energy: 0.5 });
    S.sec('build', 8, () => {
      S.ln('spin', '0 . 2 . 4 . 2 . 0 . 2 . 4 . 2 . | 0 . 2 . 5 . 2 . 0 . 2 . 5 . 2 . | 0 . 2 . 6 . 2 . 0 . 2 . 6 . 2 .', { o: 1, bars: 6 });
      S.ln('spin', '7 . 7 . 7 . 7 . 7 . 7 . 7 . 7 . | 9! . . . 9! . . . 11! - - - . . . .', { o: 1, from: 6, bars: 2 });
      S.ch('pad', '0 5 6 6', { v: 0.36, every: 2 }); S.sweep('hp', [[0, 30], [7.5, 900], [8, 30]]); S.dr('k', 'x...x...x...x...', { bars: 4 }); rollTo(S, 's', 4); S.fx('rise', 0, { bars: 7.75, v: 0.5 });
    }, { energy: 0.6 });
    const drums = () => { S.dr('k', 'X.....x....x....|X..x......x.....'); S.dr('s', '........X.......', { v: 1.05, rv: 0.12 }); S.dr('h', 'x.x.x.xrx.x.xtx.', { v: 0.55 }); };
    S.sec('drop', 16, () => {
      S.fx('imp', 0, { v: 0.9 }); S.fx('cr', 0); S.fx('cr', 8); drums(); S.ln('sub', '0 - - - - - - . . . 0 - - - . .', { o: -2, bus: 'bass', v: 0.8, pr: '0 0 0 5' });
      const d1 = 'y0! - - - . . w0 - - . l0 . y0 - l3 . | w0! - - - - - . . g0 - - - l4 . l3 .', d2 = 'y0! - - - . . w0 - - . l0 . y0 - l5 . | h7! - - . h6! - - . h4! - - . h2 - h0 .';
      S.ln(G, `${d1} | ${d2} | ${d1} | l0 . l0 . l2 . l0 . y3! - - - g0 - - - | h4 - h2 - h0 - . . y0! - - - . . . .`, { o: -1, bars: 16 });
    }, { energy: 1 });
    S.sec('breakdown', 12, () => {
      S.fx('imp', 0, { v: 0.5 }); S.ch('pad', '5 6 0 2', { v: 0.42 }); S.ln('spin', `4 - - - 5 - 4 - 2 - - - . . . . | 6 - - - 5 - 4 - 5 - - - . . . . | 7 - - - 6 - 4 - 2 - 4 - - - . . | 2 - - - 1 - 2 - 4 - - - - - . .`, { o: 1, v: 0.9, gate: 0.98 });
      S.ln('sub', '0 - - - - - - - - - - - - - - .', { o: -1, pr: '5 6 0 2', bus: 'bass', v: 0.5 }); S.dr('h', '....x.......x...', { from: 4, v: 0.5 });
    }, { energy: 0.25 });
    S.sec('build 2', 8, () => {
      S.ln('e', '0 . . 0 . . 0 . 0 . . 0 . 0 0 .', { o: 0, bars: 4, v: 0.8 }); S.ln('e', '0 . 0 . 2 . 0 . 4 . 0 . 2 . 0 . | 5 . 5 . 5 . 5 . 6 . 6 . 6 . 6 .', { from: 4, bars: 3 }); S.ln('e', '7! . . . 7! . . . 7! . 7 . . . . .', { from: 7, bars: 1 });
      S.dr('k', 'x...x...x...x...', { bars: 6 }); rollTo(S, 'c', 4); S.fx('rise', 0, { bars: 7.75, v: 0.5 }); S.ch('pad', '0 5 6 6', { v: 0.3, every: 2 }); S.sweep('hp', [[0, 30], [7.5, 700], [8, 30]]);
    }, { energy: 0.65 });
    S.sec('second drop', 20, () => {
      S.fx('imp', 0, { v: 0.9 }); S.fx('cr', 0); S.fx('cr', 8); S.dr('k', 'X...x...x...x...'); S.dr('c', '....x.......x...'); S.dr('oh', '..x...x...x...x.', { v: 0.9 }); S.dr('h', 'xxxxxxxxxxxxxxxx', { v: 0.35 });
      const e1 = 'e0! . e0 f0 . e0 . f0 e0 . e0 f7 . e2 . e1 | e0 . e0 f0 . e0 . f0 e3 . e3 f2 . e2 . e1', e2 = 'e0! . e0 f0 . e0 . f0 e0 . e0 f7 . e2 . e1 | f5 . f5 . f4 . f2 . h4! - - - h0! - - .';
      S.ln(G, `${e1} | ${e2}`, { o: 0, bars: 16 }); S.ln('sub', '0 . 0 0 . 0 . 0 0 . 0 0 . 0 . 0', { o: -1, bus: 'bass', v: 0.75 }); S.ch('pad', '0 0 5 6', { v: 0.24, from: 8, bars: 12 });
      S.ln('spin', `${A} | ${B}`, { o: 1, from: 16, bars: 4 }); S.ln('e', '0 . 0 0 . 0 . 0 0 . 0 0 . 0 . 0', { from: 16, bus: 'mus', v: 0.5, pr: '0 0 5 6' });
    }, { energy: 1 });
    S.sec('outro', 8, () => { S.fx('cr', 0); S.ln('spin', `${A} | ${B} | ${A} | 5 . . 4 . . 2 . 1 . . . . . . . | h0! - - - - - - - - - - - . . . .`, { o: 1, v: 0.8 }); S.ch('pad', prog, { v: 0.3 }); S.dr('k', 'x.....x...x.....', { bars: 6 }); S.dr('c', '........x.......', { bars: 6 }); S.sweep('lp', [[0, 9000], [8, 400]]); }, { energy: 0.3 });
    return S;
  },

  // Psytrance: rolling K-b-b-b, acid and phrygian-dominant arpeggios. E, 145.
  bodhi() {
    const S = new Song({ id: 'bodhi', bpm: 145, root: 52, scale: 'phrdom', duckDepth: 0.4, duckTime: 0.09, leadDl: 0.2, leadRv: 0.22, rvLen: 2.6 });
    kit(S, { k: { f0: 260, f1: 50, pd: 0.022, dec: 0.13, click: 0.6, len: 0.26 }, h: { hp: 9000 }, c: { f: 1900, dec: 0.08 } });
    S.def('b', 'va', { cut: 420, fe: 2.6, fd: 0.045, q: 1.3, d: 0.08, s: 0.3, r: 0.015, drv: 1.6 });
    S.def('acid', 'va', { cut: 500, fe: 3, fd: 0.1, q: 6, d: 0.12, s: 0.3, r: 0.03, drv: 2.2 }); S.def('zap', 'growl', { A: 'i', B: 'o', bend: 19, bt: 0.04, shape: 'down', hi: 7000, sub: 0, fm: 3, idx: 4 });
    S.def('arp', 'va', { wave: 'sq', voices: 3, det: 8, cut: 1800, fe: 2, fd: 0.08, d: 0.12, s: 0.2, r: 0.12 }); S.def('flu', 'flute', { breath: 0.2, vd: 0.35 }, { sus: true });
    S.def('pad', 'va', { voices: 7, det: 20, cut: 1100, a: 0.8, r: 1, formant: 'o' }); S.def('drop', 'fmv', { ratio: 2.76, idx: 2, id: 0.05, dec: 0.18 }); S.def('sup', 'va', { voices: 7, det: 18, cut: 5200, s: 0.8, r: 0.15 }, { sus: true });
    const K = 'x...x...x...x...', roll = '. 0 0 0 . 0 0 0 . 0 0 0 . 0 0 0', T = { '': 'acid', z: 'zap', a: 'arp', s: 'sup', f: 'flu' };
    const base = (o = {}) => { S.dr('k', K, o); S.ln('b', roll, { o: -1, bus: 'bass', v: 0.9, ...o }); };
    const A = '0 . 0 1 . 0 . 4 3 . 1 . 0 . -1 . | 0 . 0 1 . 0 . 5 4 . 3 . 1 . 0 .', B = '7 . 7 8 . 7 . 5 4 . 5 . 7 . . . | 8 . 7 . 5 . 4 . 3 . 4 . 1 . 0 .';
    S.sec('intro', 12, () => { S.ch('pad', '0 0 1 0', { v: 0.5, every: 2 }); S.ln('flu', '0 - - - - - 1 - 0 - - - - - . . | 4 - - - - - 3 - 1 - - - - - . . | 5 - - - 4 - - - 3 - 1 - 3 - . . | 1 - - - - - - - 0 - - - - - . .', { o: 1 }); S.ln('drop', '. . 7 . . 4 . . . 8 . . 5 . . .', { o: 1, bus: 'mus', v: 0.35 }); S.dr('k', K, { from: 8, bars: 3, v: 0.7 }); S.fx('rev', 11, { bars: 1 }); }, { energy: 0.2 });
    S.sec('groove', 16, () => { S.fx('cr', 0); base(); S.dr('oh', '..x...x...x...x.', { v: 0.7, from: 4 }); S.dr('c', '....x.......x...', { v: 0.6, from: 8 }); S.ln(T, `${A} | ${A} | ${B} | 0 . 1 . 3 . 4 . z7! . . . z4 . . .`, { o: 0 }); S.ch('pad', '0 0 1 0', { v: 0.22, every: 2 }); }, { energy: 0.6 });
    S.sec('build', 8, () => { S.ln('arp', '0 2 4 7 2 4 7 9 4 7 9 11 7 9 11 14 | 1 3 5 8 3 5 8 10 5 8 10 12 8 . . .', { o: 0, bars: 6, v: 0.85 }); S.ln('arp', '7 . 8 . 7 . 8 . 9 . 8 . 9 . 10 . | 11! . . . 11! . . . 11! . . . . . . .', { from: 6, bars: 2 }); S.dr('k', K, { bars: 4 }); rollTo(S, 'c', 4); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); S.ch('pad', '0 1', { v: 0.4 }); }, { energy: 0.6 });
    const drop = (from, bars, line) => { S.ln(T, line, { from, bars }); };
    S.sec('drop', 24, () => {
      S.fx('imp', 0, { v: 0.7 }); [0, 8, 16].forEach((b) => S.fx('cr', b)); base(); S.dr('oh', '..x...x...x...x.', { v: 0.85 }); S.dr('c', '....x.......x...', { v: 0.7 }); S.dr('h', 'x.xxx.xxx.xxx.xx', { v: 0.45 });
      drop(0, 8, `0! 0 . 1 0 . 4 . 3 1 . 0 1 . z7 . | 0 0 . 1 0 . 5 . 4 3 . 1 0 . z4 . | 0! 0 . 1 0 . 4 . 3 1 . 0 1 . z7 . | 7 . 5 4 . 5 4 3 . 4 3 1 . 0 . .`);
      drop(8, 8, `z0! . . 0 1 . 3 . z4 . . 3 1 . 0 . | z7! . . 5 4 . 5 . z4 . 3 . 1 . 0 .`);
      S.ln('sup', '7 - - - 8 - 7 - 5 - - - 4 - 5 - | 7 - - - 8 - 9 - 8 - - - - - . . | 5 - - - 4 - 3 - 4 - - - 1 - 3 - | 1 - - - 0 - 1 - 0! - - - - - . .', { from: 16, bars: 8 }); S.ln('acid', A, { from: 16, bars: 8, bus: 'mus', v: 0.35 }); S.ch('pad', '0 0 1 0', { v: 0.3, every: 2, from: 16 });
    }, { energy: 1 });
    S.sec('breakdown', 12, () => { S.fx('imp', 0, { v: 0.4 }); S.ch('pad', '0 5 1 0', { v: 0.6 }); S.ln('flu', '4 - - - - - 5 - 7 - - - - - . . | 8 - - - 7 - 5 - 4 - - - - - . . | 5 - - - 4 - 3 - 1 - 3 - 4 - . . | 3 - 1 - 0 - - - - - - - . . . .', { o: 1 }); S.ln('drop', '. . 7 . . 11 . . . 8 . . 5 . . 9', { o: 1, bus: 'mus', v: 0.35 }); }, { energy: 0.2 });
    S.sec('build 2', 8, () => { S.ln('acid', '0 . 0 . 1 . 0 . 0 . 0 . 3 . 1 . | 0 . 0 . 4 . 3 . 1 . 0 . 1 . 3 .', { bars: 4 }); S.ln('acid', '0 0 1 0 3 0 1 0 4 0 3 0 1 0 1 . | 7! . . . 7! . . . 8! . . . . . . .', { from: 4, bars: 4, v: 0.95 }); S.dr('k', K, { bars: 5 }); rollTo(S, 'c', 4); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); S.ch('pad', '0 1', { v: 0.35, every: 2 }); }, { energy: 0.65 });
    S.sec('second drop', 20, () => {
      S.fx('imp', 0, { v: 0.7 }); S.fx('cr', 0); S.fx('cr', 8); S.fx('cr', 16); base(); S.dr('oh', '..x...x...x...x.', { v: 0.85 }); S.dr('c', '....x.......x...', { v: 0.7 }); S.dr('h', 'xxxxxxxxxxxxxxxx', { v: 0.4 });
      drop(0, 8, `a7! . a11 a8 . a7 a5 . a4 . a7 a5 . a4 a3 . | a4 . a8 a7 . a5 a4 . a3 . a4 a1 . a0 . . | a7! . a11 a8 . a7 a5 . a4 . a7 a8 . a9 a11 . | z7! . . . z4 . . . z1 . z3 . z4 . . .`);
      drop(8, 8, `s11! - - - 8 7 . 5 s7 - - - 4 3 . 1 | s8! - - - 5 4 . 3 s4 - - - 1 0 . . `); drop(16, 4, `0! 0 . 1 0 . 4 . 3 1 . 0 1 . z7 . | 7 . 5 4 . 5 4 3 . 4 3 1 . 0 . .`); S.ch('pad', '0 0 1 0', { v: 0.28, every: 2 });
    }, { energy: 1 });
    S.sec('outro', 8, () => { S.fx('cr', 0); base({ bars: 4 }); S.ln(T, `${A} | ${A} | f7 - - - - - 5 - f4 - - - - - . . | f3 - - - f1 - - - f0! - - - - - - . | . . . . . . . . . . . . . . . . | f0 - - - - - - - - - - - . . . .`, { o: 1, v: 0.8 }); S.ch('pad', '0 0 1 0', { v: 0.5, every: 2 }); }, { energy: 0.3 });
    return S;
  },

  // Reggaestep: off-beat skank, one-drop, wobble drops. G major-ish (mixolydian), 136.
  gastamon() {
    const S = new Song({ id: 'gastamon', bpm: 136, root: 55, scale: 'mixo', leadDl: 0.22, dlSteps: 6, rvLen: 2.2, swing: 0.12 });
    kit(S, { k: { f1: 50, dec: 0.24 }, s: { f: 210, dec: 0.14, tone: 0.9, tail: 0.15 }, rim: { f: 1500 }, oh: { hp: 6000 } });
    S.def('gtr', 'pluck', { damp: 0.45, dec: 0.997, bright: 0.7, body: 220, r: 0.2 }); S.def('sk', 'pluck', { damp: 0.35, dec: 0.99, bright: 0.9, r: 0.05 }); S.def('org', 'organ', { bars: [0, 1, 0.2, 0.8, 0.4, 0.3], drv: 1.6 }); S.def('orl', 'organ', { bars: [0.5, 1, 0.8, 0.6, 0.2, 0.2], drv: 2 }, { sus: true });
    S.def('b', 'va', { wave: 'tri', cut: 500, d: 0.3, s: 0.7, sub: 0.3, r: 0.05 }); S.def('sub', 'va', { wave: 'sin', drv: 1.6 }); S.def('w', 'growl', { A: 'u', B: 'a', rate: 2, shape: 'sine', drv: 3.4, hi: 2600 }, { sus: true }); S.def('t', 'growl', { A: 'o', B: 'a', rate: 3, shape: 'tri', drv: 4, hi: 3400 }, { sus: true }); S.def('y', 'growl', { A: 'a', B: 'i', rate: 1, drv: 4 }, { sus: true });
    S.def('hn', 'va', { voices: 4, det: 10, cut: 900, fe: 2.2, fa: 0.03, fd: 0.2, s: 0.75, r: 0.08 }, { sus: true });
    const T = { '': 'gtr', w: 'w', t: 't', y: 'y', h: 'hn', o: 'orl' }, P = '0 3 6 3';
    const A = '4 . . 4 5 . 4 . 2 . . 0 . . . . | 5 . . 5 4 . 5 . 7 - - . 5 . . .', B = '8 . . 7 . . 6 . 4 . . 3 . . 1 . | 3 . 4 . 5 . 4 . 2 . . 0 . . . .';
    const skank = () => { S.ch('sk', P, { rhythm: '....x.......x...', v: 0.55, o: 0, gate: 0.6 }); S.ch('org', P, { rhythm: '..x...x...x...x.', v: 0.3, gate: 0.5 }); };
    const roots = (o) => S.ln('b', '0 - - . 0 - 2 . 4 - - . . . 2 .', { o: -2, pr: P, bus: 'bass', ...o });
    S.sec('intro', 8, () => { S.ln('gtr', `${A} | ${B}`, { v: 0.95 }); S.ch('sk', P, { rhythm: '....x.......x...', v: 0.5, gate: 0.6, from: 4 }); S.dr('rim', '........x.......', { from: 4 }); S.dr('sh', 'x.x.x.x.x.x.x.x.', { v: 0.6 }); }, { energy: 0.25 });
    S.sec('verse', 16, () => { S.fx('cr', 0, { v: 0.4 }); skank(); roots(); S.dr('k', '........X.......'); S.dr('rim', '........x..x....|........x.....x.'); S.dr('h', 'x.x.x.x.x.x.x.xr', { v: 0.6 }); S.dr('k', '..........x.....', { from: 8, v: 0.7 }); S.ln(T, `${A} | ${B} | ${A} | h7! - - . h6 - . . h4! - - - - - . .  | 3 . 4 . 5 . 4 . 2 . . 0 . . . .`, { bars: 16 }); }, { energy: 0.5 });
    S.sec('build', 8, () => { S.ln('orl', '4 - 5 - 7 - - - 4 - 5 - 7 - . . | 5 - 6 - 8 - - - 5 - 6 - 8 - . .', { bars: 6 }); S.ln('orl', '7 . 7 . 8 . 8 . 9 . 9 . 10 . 10 . | 11! - - - 11! - - - . . . . . . . .', { from: 6, bars: 2 }); skank(); S.dr('k', 'x...x...x...x...', { bars: 6 }); rollTo(S, 's', 4); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); S.sweep('hp', [[0, 40], [7.5, 700], [8, 30]]); }, { energy: 0.6 });
    const dd = () => { S.fx('imp', 0, { v: 0.8 }); S.fx('cr', 0); S.fx('cr', 8); S.dr('k', 'X.....x...x.....|X..x.......x....'); S.dr('s', '........X.......', { rv: 0.18 }); S.dr('h', 'x.x.x.xrx.x.x.xr', { v: 0.55 }); S.ch('org', P, { rhythm: '....x.......x...', v: 0.42, gate: 0.6 }); S.ln('sub', '0 - - - - - - - . . 0 - - - . .', { o: -2, pr: P, bus: 'bass', v: 0.75 }); };
    S.sec('drop', 16, () => { dd(); S.ln(T, `w0! - - - - - . . t0 - - - 4 . 5 . | w3! - - - - - . . y3 - - - 5 . 4 . | w6! - - - t6 - - - . . 4 . 5 . 7 . | y3! - - - 2 . 4 . h5 - h4 - h2 - . . | w0! - - - - - . . t0 - - - y0 - - - | t3! - - - - - - - 7 . 5 . 4 . 2 . | w6! - - - y6 - - - t6 - - - . . . . | h7! - . h7 - . h5! - . h4 - - - - . .`, { o: -1 }); }, { energy: 1 });
    S.sec('breakdown', 12, () => { S.ch('org', '0 3 4 3', { v: 0.38 }); S.ln('gtr', '0 . 2 . 4 . 7 . 4 . 2 . 4 . . . | 3 . 5 . 7 . 10 . 7 . 5 . 7 . . . | 4 . 6 . 8 . 11 . 8 . 6 . 8 . . . | 3 . 5 . 7 . 5 . 4 - - - - . . .', { o: 0 }); roots({ from: 4, bars: 8 }); S.dr('sh', 'x.xxx.xxx.xxx.xx', { v: 0.6 }); S.dr('rim', '........x.......', { from: 4 }); S.dr('tom', '..............xx', { from: 4, m: 50, v: 0.5 }); }, { energy: 0.3 });
    S.sec('build 2', 8, () => { S.ln(T, 'h4! - - . 4 . 5 . h7! - - . 5 . 4 . | h5! - - . 5 . 7 . h8! - - . 7 . 5 .', { bars: 6 }); S.ln('hn', '7 . 7 . 7 . 7 . 8 . 8 . 8 . 8 . | 9! - - - 11! - - - . . . . . . . .', { from: 6, bars: 2 }); skank(); S.dr('k', 'x...x...x...x...', { bars: 6 }); rollTo(S, 's', 4); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); }, { energy: 0.65 });
    S.sec('second drop', 24, () => { dd(); S.fx('cr', 16); S.ln(T, `t0! - - - y0 - - - t0 - - - . . 4 . | t3! - - - y3 - - - 5 . 4 . 2 . 4 . | w6! - - - . . 6 . t6 - - - 8 . 7 . | y3! - - y3 - - y3 - h5! - - h4 - - . . | h4! - - . h5 - h7 - - . w0 - - - . . | w3! - - - t3 - - - 7 . . 5 . . 4 . | w6! - - - t6 - - - y6 - - - . . . . | 3 . 4 . 5 . 7 . h9! - - - h7! - - .`, { o: -1 }); S.ln('gtr', `${A} | ${B}`, { from: 16, bus: 'mus', v: 0.45 }); }, { energy: 1 });
    S.sec('outro', 8, () => { S.fx('cr', 0, { v: 0.4 }); S.ln('gtr', `${A} | ${B} | ${A} | 8 . . 7 . . 6 . 4 . . . . . . . | 0! - - - - - - - - - - . . . . .`); S.ch('sk', P, { rhythm: '....x.......x...', v: 0.55, gate: 0.6, bars: 7 }); roots({ bars: 7 }); S.dr('k', '........X.......', { bars: 7 }); S.dr('rim', '........x..x....', { bars: 7 }); S.dr('sh', 'x.x.x.x.x.x.x.x.', { v: 0.6, bars: 7 }); }, { energy: 0.3 });
    return S;
  },

  // Electro soul / trip hop: dusty swung breaks, electric piano, scratches. D dorian, 88.
  tobias() {
    const S = new Song({ id: 'tobias', bpm: 88, root: 50, scale: 'dorian', swing: 0.3, duckDepth: 0.35, leadRv: 0.2, leadDl: 0.14, rvLen: 2 });
    kit(S, { k: { f1: 52, f0: 130, dec: 0.16, click: 0.3, drv: 2.2 }, s: { f: 175, dec: 0.15, tone: 0.8, hp: 900, drv: 2.4 }, h: { hp: 5200, metal: 0.2, dec: 0.03 }, oh: { hp: 5000, metal: 0.2 } });
    S.def('ep', 'fmv', { ratio: 1, idx: 1.5, id: 0.35, dec: 1.4, tine: 0.18, trem: 0.25 }); S.def('sax', 'va', { voices: 2, det: 6, cut: 900, fe: 1.4, fa: 0.06, fd: 0.4, s: 0.85, vd: 0.25, r: 0.12, formant: 'a', nz: 0.05 }, { sus: true }); S.def('gt', 'pluck', { damp: 0.5, dec: 0.994, bright: 0.6, r: 0.12, drv: 1.5 });
    S.def('b', 'va', { wave: 'tri', cut: 650, fe: 0.8, fd: 0.08, d: 0.3, s: 0.7, drv: 1.3, r: 0.05 }); S.def('mb', 'va', { cut: 500, fe: 2, fd: 0.18, q: 3, drv: 1.8, s: 0.6, glide: -4, gt: 0.04 }, { sus: true }); S.def('sc', 'scratch'); S.def('scd', 'scratch', { up: false }); S.def('crk', 'crackle'); S.def('brs', 'va', { voices: 5, det: 12, cut: 800, fe: 2.2, fa: 0.03, fd: 0.18, s: 0.7, r: 0.06 }, { sus: true }); S.def('str', 'va', { voices: 6, det: 14, cut: 2200, a: 0.35, r: 0.6, vd: 0.12 });
    const T = { '': 'ep', x: 'sax', g: 'gt', s: 'sc', d: 'scd', m: 'mb', b: 'brs' }, P = '0 3 5 4';
    const A = '4 . . 6 . 7 . 6 4 - - . 2 . 3 . | 4 . 3 . 2 . 0 . 2 - - - . . . .', B = '7 . . 6 . 4 . 6 7 - - . 9 . 8 . | 7 . 6 . 4 . 3 . 4 - - - . . . .';
    const crk = () => { for (let i = 0; i < S.cur.bars; i += 4) S.fx('crk', i, { bars: 4, v: 0.5, rv: 0 }); };
    const brk = (o) => { S.dr('k', 'x..x......x.....|x..x...x..x.....', o); S.dr('s', '....X..o.o..X...|....X..o.o..X..o', o); S.dr('h', 'x.x.x.x.x.x.x.xx', { v: 0.75, ...o }); };
    const bass = (o) => S.ln('b', '0 - . 0 . . 2 . 4 . . 0 . 6 . 4', { o: -1, pr: P, bus: 'bass', ...o });
    S.sec('intro', 4, () => { crk(); S.ch('ep', P, { v: 0.4, voices: [0, 2, 4, 6], o: 0 }); S.ln(T, '. . . . . . . . s0 . d0 . s0 . . . | . . . . 4 . 6 . 7 - - - . . . .', { o: 1 }); }, { energy: 0.2 });
    S.sec('verse', 12, () => { crk(); S.fx('cr', 0, { v: 0.3 }); brk(); bass(); S.ch('ep', P, { v: 0.32, voices: [0, 2, 4, 6], rhythm: 'x-----..x---....' }); S.ln(T, `${A} | ${B} | ${A} | x7! - - - - - 6 . x4 - - - - - . . | x3 - 4 - x6 - 4 - 2 - - - s0 . d0 . | ${A} | ${B}`, { o: 1 }); }, { energy: 0.5 });
    S.sec('build', 4, () => { crk(); S.ln('brs', '0 . . 0 . . 2 . 3 . . 3 . . 4 . | 0 . . 0 . . 2 . 5 . . 5 . . 6 . | 0 . 0 . 2 . 2 . 4 . 4 . 6 . 6 . | 7! . . 7! . . 7! . 7! - - - . . . .', { o: 0 }); S.dr('k', 'x...x...x...x...', { bars: 3 }); S.dr('c', '....x.......x...|....x...x...x...|x.x.x.x.x.x.x.x.|xxxxxxxx........', { v: 0.6 }); S.ch('str', '0 3 5 4', { v: 0.32 }); S.fx('rise', 1, { bars: 2.75, v: 0.3 }); }, { energy: 0.6 });
    S.sec('drop', 12, () => { crk(); S.fx('imp', 0, { v: 0.6 }); S.fx('cr', 0); brk(); S.dr('oh', '..x...x...x...x.', { v: 0.6 }); S.ch('ep', P, { v: 0.3, voices: [0, 2, 4, 6], rhythm: '..x-..x-..x-..x-' }); S.ln('b', '0 - - - . . . . 0 - - . . . . .', { o: -1, pr: P, bus: 'bass', v: 0.8 }); S.ln(T, `m0! - . m0 . m2 . m4 . m3 . m2 m0 - . . | m3 - . m3 . m5 . m7 . m6 . m5 m3 - . . | m5! - . m5 . m4 . m2 . g7 . g6 g4 . g2 . | b4! - . b4 . b4 b6! - - . s0 . d0 . s0 . | g7 . g6 g4 . g3 . g4 g6 . g4 . g3 . g2 . | m3! - . m3 . m5 . m7 . m9 . m7 m5 - . . | b5! - - . b4! - - . b2 - . g2 . g3 . g4 | g6 . g4 . g3 . g2 . b0! - - - . . . .`, { o: 0 }); }, { energy: 0.95 });
    S.sec('breakdown', 8, () => { crk(); S.ch('str', '5 4 0 3', { v: 0.4 }); S.ch('ep', '5 4 0 3', { v: 0.36, voices: [0, 2, 4, 6] }); S.ln('sax', '4 - - - - - 6 - 7 - - - - - . . | 6 - - - 4 - 3 - 4 - - - - - . . | 7 - - - 8 - 9 - 7 - 6 - 4 - . . | 3 - - 4 - - 3 - 2 - - - - - . .', { o: 0 }); S.dr('rim', '....x.......x...', { v: 0.6 }); S.ln('b', '0 - - - - - - - - - - - - - . .', { o: -1, pr: '5 4 0 3', bus: 'bass', v: 0.6 }); }, { energy: 0.25 });
    S.sec('build 2', 4, () => { crk(); S.ln(T, 's0 . d0 . s0 . d0 . 0 . 2 . 4 . 6 . | s0 . d0 . s0 . d0 . 3 . 5 . 7 . 9 . | s0 d0 s0 . s0 d0 s0 . s0 d0 s0 . 7 . 9 . | b7! . . b7! . . b7! . . . . . . . . .', { o: 1 }); S.dr('k', 'x...x...x...x...', { bars: 3 }); S.dr('s', 'x...x...x...x...|x.x.x.x.x.x.x.x.|xxxxxxxxxxxxxxxx|x..x..x.........', { v: 0.5 }); S.ch('str', '0 3 5 4', { v: 0.3 }); S.fx('rise', 0, { bars: 3.75, v: 0.35 }); }, { energy: 0.6 });
    S.sec('second drop', 16, () => { crk(); S.fx('imp', 0, { v: 0.6 }); S.fx('cr', 0); S.fx('cr', 8); brk(); S.dr('oh', '..x...x...x...x.', { v: 0.6 }); bass({ v: 0.85 }); S.ch('str', P, { v: 0.2 }); S.ch('ep', P, { v: 0.3, voices: [0, 2, 4, 6], rhythm: '..x-..x-..x-..x-' }); S.ln(T, `x7! - . x6 . x4 . x6 x7 - - . x9 - x8 - | x7 . x6 . x4 . x3 . x4! - - - s0 . d0 . | g7 g6 g4 . g6 g4 g3 . g4 g3 g2 . g0 . g2 . | b4! - . b4 . b6 b7! - - - . . s0 . d0 . | m0! - . m0 . m2 . m4 . m3 . m2 m0 - . . | m3! - . m3 . m5 . m7 . m9 . m7 m5 . m4 . | b5! - - . b4! - - . b2 - . x4 . x6 . x7 | x9! - - - x7 - x6 - x4 - - - . . . .`, { o: 0 }); }, { energy: 1 });
    S.sec('outro', 6, () => { crk(); S.ch('ep', P, { v: 0.4, voices: [0, 2, 4, 6] }); S.ln(T, `${A} | ${B} | 4 . . 6 . 7 . 6 4 - - - . . . . | s0 . d0 . . . . . 0! - - - - - - .`, { o: 1 }); S.dr('k', 'x..x......x.....', { bars: 4 }); S.dr('s', '....X..o....X...', { bars: 4 }); S.dr('h', 'x.x.x.x.x.x.x.xx', { v: 0.7, bars: 4 }); bass({ bars: 4 }); }, { energy: 0.3 });
    return S;
  },

  // Orchestral bass: staccato strings, brass, timpani, choir, then half-time bass weight. C harmonic minor, 150.
  lionel() {
    const S = new Song({ id: 'lionel', bpm: 150, root: 48, scale: 'harm', leadRv: 0.3, musRv: 0.4, leadDl: 0.05, rvLen: 3.2, duckDepth: 0.4 });
    kit(S, { k: { f1: 40, dec: 0.36, len: 0.7 }, s: { f: 170, dec: 0.2, tail: 0.45 }, imp: { f: 36 } });
    S.def('stc', 'va', { voices: 5, det: 9, cut: 3200, fe: 0.8, fd: 0.06, d: 0.12, s: 0.3, r: 0.09 }); S.def('vln', 'va', { voices: 6, det: 11, cut: 4200, a: 0.05, s: 0.9, vd: 0.22, r: 0.2 }, { sus: true }); S.def('str', 'va', { voices: 7, det: 12, cut: 2400, a: 0.25, s: 0.9, r: 0.6, vd: 0.1 });
    S.def('brs', 'va', { voices: 5, det: 8, cut: 600, fe: 2.6, fa: 0.06, fd: 0.5, s: 0.85, r: 0.15, drv: 1.3 }, { sus: true }); S.def('chr', 'va', { voices: 7, det: 18, cut: 3400, a: 0.12, r: 0.5, formant: 'a', vd: 0.15 }); S.def('cel', 'va', { voices: 3, det: 7, cut: 1200, fe: 0.8, fd: 0.1, d: 0.2, s: 0.5, r: 0.1 }); S.def('hrp', 'pluck', { damp: 0.5, dec: 0.998, bright: 0.45, r: 0.5 });
    S.def('sub', 'va', { wave: 'sin', drv: 1.5 }); S.def('y', 'growl', { A: 'o', B: 'a', rate: 1, drv: 5, hi: 3600 }, { sus: true }); S.def('g', 'growl', { A: 'u', B: 'e', rate: 4, shape: 'gate', drv: 5, fm: 0.5, idx: 4 }, { sus: true });
    const timp = (p, o = {}) => S.dr('tom', p, { m: 36, v: 0.7, rv: 0.25, ...o }), T = { '': 'stc', v: 'vln', b: 'brs', y: 'y', g: 'g', h: 'hrp' }, P = '0 5 3 4';
    const A = '0 . 0 2 4 . 4 2 0 . 0 2 4 . 7 . | 5 . 5 7 9 . 7 5 5 . 4 . 2 . 0 . | 3 . 3 5 7 . 5 3 3 . 5 . 7 . 8 . | 4 . 6 . 8 . 6 . 4 - - - . . . .';
    S.sec('intro', 12, () => { S.ch('str', P, { v: 0.36 }); S.ln('hrp', '0 . 2 . 4 . 7 . 9 . 7 . 4 . 2 . | 5 . 7 . 9 . 12 . 9 . 7 . 5 . . . | 3 . 5 . 7 . 10 . 7 . 5 . 3 . . . | 4 . 6 . 8 . 11 - - - - - . . . .', { bars: 8, o: 0 }); S.ln('vln', '7 - - - - - 8 - 9 - - - 7 - . . | 5 - - - 7 - - - 6! - - - - - . .', { from: 8, bars: 4, o: 1 }); timp('x...........x.x.', { from: 8 }); S.fx('rev', 11, { bars: 1 }); }, { energy: 0.25 });
    S.sec('theme', 16, () => { S.fx('cr', 0); S.fx('imp', 0, { v: 0.5 }); S.ln(T, `${A} | ${A.replace('4 - - - . . . .', 'b4! - - - . . . .')}`, { o: 1 }); S.ln('cel', '0 . 0 . 0 . 0 . 0 . 0 . 0 . 0 .', { o: -1, pr: P, bus: 'bass', v: 0.8 }); S.ch('str', P, { v: 0.26 }); timp('x.....x.x.......'); S.dr('s', '....o.......o.oo', { from: 8, v: 0.5 }); S.ch('chr', P, { v: 0.3, from: 8 }); }, { energy: 0.55 });
    S.sec('build', 8, () => { S.ln('stc', '0 . 4 . 2 . 4 . 0 . 4 . 2 . 4 . | 1 . 4 . 3 . 4 . 1 . 4 . 3 . 4 . | 2 . 4 . 5 . 4 . 2 . 4 . 5 . 4 .', { o: 1, bars: 6 }); S.ln('brs', '4 - 4 - 5 - 5 - 6 - 6 - 7 - 7 - | 8! - - - 8! - - - . . . . . . . .', { o: 0, from: 6, bars: 2 }); S.ch('str', '0 4 3 4', { v: 0.36, every: 2 }); timp('x...x...x...x...', { bars: 4 }); timp('x.x.x.x.x.x.x.x.', { from: 4, bars: 3 }); rollTo(S, 's', 4); S.fx('rise', 0, { bars: 7.75, v: 0.4 }); S.ch('chr', '0 4', { v: 0.36, every: 2, from: 4 }); }, { energy: 0.65 });
    const dd = () => { S.fx('imp', 0, { v: 1 }); S.fx('cr', 0); S.fx('cr', 8); S.dr('k', 'X.........x.....|X..x..x.........'); S.dr('s', '........X.......', { rv: 0.3, v: 1.1 }); S.dr('h', 'x...x...x...x.x.', { v: 0.5 }); S.ch('chr', P, { v: 0.34 }); S.ln('sub', '0 - - - - - - . . . 0 - - - . .', { o: -2 + 1, pr: P, bus: 'bass', v: 0.8 }); timp('............x.xx'); };
    S.sec('drop', 24, () => { dd(); S.fx('cr', 16); S.ln(T, `b0! - - - b4 - - - y0 - - - . . 2 4 | b5! - - - b4 - - - g5 - - - . . 4 5 | b3! - - - b5 - - - y3 - - - . . 5 7 | b4! - - - b6! - - - g4 - - - - - . . | y0! - - - - - . . 7 . 4 . 2 . 0 . | y5! - - - - - . . 9 . 7 . 5 . 4 . | g3! - - - - - . . 7 . 5 . 3 . 2 . | b4! - . b4 - . b4 - b6! - - - b8! - - .`, { o: 0 }); S.ln('stc', A, { from: 16, bars: 8, bus: 'mus', o: 1, v: 0.4 }); }, { energy: 1 });
    S.sec('breakdown', 16, () => { S.ch('str', '5 3 0 4', { v: 0.42 }); S.ln('hrp', '. . 4 . 7 . 4 . . . 4 . 7 . 4 .', { bus: 'mus', o: 0, v: 0.4, pr: '5 3 0 4' }); S.ln(T, 'v9 - - - - - 8 - v7 - - - - - . . | v10 - - - 9 - 8 - v7 - - - - - . . | v11 - - - - - 9 - v8 - 7 - v9 - . . | v8 - - - - - - - v6 - - - - - . . | v7 - - - 8 - 9 - v12 - - - v11 - . . | v10 - - - 9 - 8 - v7 - - - - - . . | 0 . 2 . 4 . 7 . 9 . 7 . 4 . 2 . | v8 - - - v6 - - - v4! - - - - - . .', { o: 0 }); S.ch('chr', '5 3 0 4', { v: 0.28, from: 8 }); timp('x...............', { from: 8 }); }, { energy: 0.25 });
    S.sec('build 2', 8, () => { S.ln('stc', '0 0 0 . 2 2 2 . 4 4 4 . 2 2 2 . | 1 1 1 . 3 3 3 . 4 4 4 . 6 6 6 .', { o: 1, bars: 6 }); S.ln('brs', '4 . 4 . 4 . 4 . 6 . 6 . 6 . 6 . | 7! - - - 8! - - - . . . . . . . .', { from: 6, bars: 2 }); S.ch('str', '0 4 3 4', { v: 0.36, every: 2 }); timp('x..x..x.x..x..x.', { bars: 6 }); rollTo(S, 's', 4); S.fx('rise', 0, { bars: 7.75, v: 0.4 }); }, { energy: 0.7 });
    S.sec('second drop', 20, () => { dd(); S.fx('cr', 16); S.ln(T, `y0! - - - g0 - - - b7! - - . b4 - . . | y5! - - - g5 - - - b9! - - . b7 - . . | y3! - - - g3 - - - b7 - b5 - b3 - . . | b4! - - b4 - - b6 - b8! - - - - - . . | 0 . 0 2 4 . 4 2 0 . 0 2 4 . 7 . | 5 . 5 7 9 . 7 5 5 . 4 . 2 . 0 . | y3! - - - - - . . g3 - - - - - . . | b4 - b5 - b6 - b7 - b8! - - - . . . . | v7! - - - - - 8 - v9 - - - 7 - . . | v5! - - - 7 - - - v6! - - - - - . .`, { o: 0 }); }, { energy: 1 });
    S.sec('outro', 8, () => { S.fx('cr', 0); S.ch('str', P, { v: 0.4 }); S.ln(T, `${A} | v7 - - - - - 8 - v9 - - - 7 - . . | v5 - - - 4 - - - v6 - - - - - . . | b4! - - - b6! - - - b7! - - - - - - - | - - - - - - - - . . . . . . . .`, { o: 1 }); timp('x.....x.x.......', { bars: 6 }); S.fx('imp', 6.5, { v: 0.8 }); }, { energy: 0.4 });
    return S;
  },

  // Disco house, a moombahton breakdown and an electro-swing second drop. A dorian, 118.
  fabio() {
    const S = new Song({ id: 'fabio', bpm: 118, root: 57, scale: 'dorian', duckDepth: 0.6, duckTime: 0.22, leadDl: 0.12, rvLen: 1.5 });
    kit(S, { k: { f1: 50, dec: 0.2, click: 0.5 }, c: { f: 1300, dec: 0.13 }, oh: { dec: 0.1, hp: 7000 }, s: { f: 220, dec: 0.1 } });
    S.def('fg', 'pluck', { damp: 0.3, dec: 0.98, bright: 0.95, r: 0.04, cut: 6000 }); S.def('sb', 'va', { cut: 700, fe: 2, fd: 0.07, q: 2, d: 0.15, s: 0.4, r: 0.03, drv: 1.5, sub: 0.3 }); S.def('str', 'va', { voices: 6, det: 14, cut: 5200, a: 0.06, s: 0.9, r: 0.25, vd: 0.12 }, { sus: true }); S.def('brs', 'va', { voices: 5, det: 10, cut: 1000, fe: 2.4, fa: 0.02, fd: 0.14, s: 0.6, r: 0.06 }, { sus: true });
    S.def('pno', 'fmv', { ratio: 2, idx: 1.2, id: 0.12, dec: 0.9, add: 0.2 }); S.def('clr', 'va', { wave: 'sq', cut: 2400, a: 0.02, s: 0.9, vd: 0.2, r: 0.06, vdel: 0.1 }, { sus: true }); S.def('mo', 'va', { wave: 'pulse', pw: 0.2, voices: 3, det: 12, cut: 3500, glide: 4, gt: 0.03, s: 0.6, r: 0.05 }, { sus: true }); S.def('sup', 'va', { voices: 6, det: 16, cut: 6500, s: 0.7, d: 0.12, r: 0.1 });
    const T = { '': 'fg', s: 'str', b: 'brs', p: 'pno', c: 'clr', m: 'mo', u: 'sup' }, P = '0 3 6 2', four = 'x...x...x...x...';
    const disco = (o) => { S.dr('k', four, o); S.dr('c', '....x.......x...', o); S.dr('oh', '..x...x...x...x.', { v: 0.95, ...o }); S.dr('h', 'x.xxx.xxx.xxx.xx', { v: 0.45, ...o }); };
    const oct = (o) => S.ln('sb', '0 . 7 . 0 . 7 0 . 7 0 . 4 . 6 .', { o: -2, pr: P, bus: 'bass', ...o });
    const A = '4 . 4 6 . 4 . 7 . 6 . 4 . 2 . . | 3 . 3 4 . 3 . 6 . 4 . 3 . 2 . . | 6 . 6 7 . 6 . 9 . 8 . 6 . 4 . . | 7 . 6 . 4 . 2 . 4 . . . . . . .';
    S.sec('intro', 8, () => { S.dr('k', four, { from: 0 }); S.dr('oh', '..x...x...x...x.', { from: 4 }); S.ln('fg', A, { o: 0 }); S.ch('str', P, { v: 0.2, o: 0, from: 4 }); S.sweep('lp', [[0, 600], [8, 9000]]); S.fx('rev', 7, { bars: 1 }); }, { energy: 0.35 });
    S.sec('groove', 12, () => { S.fx('cr', 0); disco(); oct(); S.ch('pno', P, { v: 0.4, rhythm: 'x..x..x...x..x..', voices: [0, 2, 4, 6], gate: 0.7 }); S.ln(T, `${A} | s7! - - - - - 6 - s4 - - - 6 - . . | s6 - - - 4 - 3 - s4 - - - - - . . | s6 - - - - - 7 - s9 - - - 8 - . . | b7! . . b7 . . b6 . b4! - - . . . . .`, { o: 0 }); }, { energy: 0.6 });
    S.sec('build', 8, () => { S.ln('pno', '0 . 2 . 4 . 6 . 4 . 2 . 4 . 6 . | 3 . 5 . 7 . 9 . 7 . 5 . 7 . 9 .', { o: 0, bars: 6 }); S.ln('brs', '4 . 4 . 4 . 4 . 6 . 6 . 6 . 6 . | 7! . . 7! . . 7! . 7! - - . . . . .', { from: 6, bars: 2 }); S.dr('k', four, { bars: 6 }); rollTo(S, 'c', 4); S.fx('rise', 0, { bars: 7.75, v: 0.4 }); S.ch('str', '0 3', { v: 0.3, every: 2 }); S.sweep('hp', [[0, 40], [7.5, 900], [8, 30]]); }, { energy: 0.6 });
    S.sec('drop', 16, () => { S.fx('imp', 0, { v: 0.6 }); S.fx('cr', 0); S.fx('cr', 8); disco(); oct(); S.ch('str', P, { v: 0.2 }); S.ln(T, `u7! . . u7 . u6 . u7 . . u9 . u7 . u6 . | u4! . . u4 . u3 . u4 . . u6 . u4 . . . | b6! - . b6 . b7 . b9! - - . u8 . u6 . u4 | b7! . . b6 . . b4 . b2! - - . . . 4 6`, { o: 0 }); S.ch('fg', P, { rhythm: '..x..xx...x..xx.', v: 0.35, o: 0, gate: 0.5 }); }, { energy: 1 });
    S.sec('breakdown', 12, () => { const D = 'x...x...x...x...'; S.fx('cr', 0, { v: 0.4 }); S.dr('k', D); S.dr('s', '...x..x....x..x.', { v: 0.8 }); S.dr('tom', '..............x.', { m: 52, v: 0.6 }); S.dr('sh', 'x.x.x.x.x.x.x.x.', { v: 0.7 }); S.ln('sb', '0 - - 0 - - 0 . 0 - - 0 - - 4 .', { o: -2, pr: '0 0 3 2', bus: 'bass' }); S.ln('mo', '4 - . 4 . . 6 . 7 - . 6 . . 4 . | 2 - . 2 . . 4 . 3 - . 2 . . 0 . | 3 - . 3 . . 5 . 7 - . 6 . . 5 . | 4 - . 3 . . 2 . 4! - - - . . . .', { o: 0 }); S.ch('pno', '0 0 3 2', { v: 0.32, rhythm: '...x..x....x..x.' }); }, { energy: 0.55 });
    S.sec('build 2', 8, () => { S.ln('clr', '0 . 2 . 4 . 7 - . . 6 . 4 . 2 . | 3 . 5 . 7 . 9 - . . 8 . 7 . 5 .', { o: 0, bars: 6 }); S.ln('clr', '4 . 6 . 4 . 6 . 7 . 9 . 7 . 9 . | 11! - - . 11! - - . 11! . . . . . . .', { from: 6, bars: 2 }); S.dr('k', four, { bars: 6 }); S.dr('h', 'x.xxx.xxx.xxx.xx', { v: 0.5, bars: 6 }); rollTo(S, 's', 4, 0.5); S.fx('rise', 0, { bars: 7.75, v: 0.4 }); S.ch('pno', '0 3', { v: 0.32, every: 2, rhythm: '....x.......x...' }); }, { energy: 0.6, swing: 0.33 });
    S.sec('second drop', 16, () => { S.fx('imp', 0, { v: 0.6 }); S.fx('cr', 0); S.fx('cr', 8); S.dr('k', four); S.dr('s', '....x.......x...', { v: 0.8 }); S.dr('h', 'x..xx..xx..xx..x', { v: 0.7 }); S.dr('oh', '..x...x...x...x.', { v: 0.7 }); S.ln('sb', '0 . . . 4 . . . 7 . . . 4 . . 2', { o: -2, pr: P, bus: 'bass' }); S.ch('pno', P, { v: 0.42, rhythm: '....x..x....x...', voices: [0, 2, 4, 6] }); S.ln(T, `c7! - . c6 . c4 . c6 c7 . c9 . c7 . c6 . | c4 . c3 . c4 . c6 . b7! - . b4 . . . . | c6! - . c7 . c9 . c7 c6 . c4 . c3 . c4 . | b2! . . b2 . . b4 . b6! - - . . . c4 c6 | c7 c6 c4 . c7 c6 c4 . c9 . c7 . c6 . c4 . | b3! . . b3 . . b4 . b6! . . b4 . . . . | c6 c7 c9 . c6 c7 c9 . c11! - - . c9 . c8 . | b7! . . b6 . . b4 . b7! - - - . . . .`, { o: 0 }); }, { energy: 1, swing: 0.33 });
    S.sec('outro', 8, () => { S.fx('cr', 0); disco({ bars: 6 }); oct({ bars: 6 }); S.ln(T, `${A} | s7 - - - - - 6 - s4 - - - 6 - . . | s6 - - - 4 - 3 - s4 - - - - - . . | b7! . . b6 . . b4 . b2 . . b4 . . b7! - | - - - - - - . . . . . . . . . .`, { o: 0 }); S.ch('str', P, { v: 0.22, bars: 6 }); }, { energy: 0.45 });
    return S;
  },

  // Brostep / metalstep / electronicore: down-tuned guitars, double kick, screaming bass. D phrygian, 160.
  drazzy() {
    const S = new Song({ id: 'drazzy', bpm: 160, root: 50, scale: 'phrygian', leadRv: 0.1, leadDl: 0.05, duckDepth: 0.35, rvLen: 1.4 });
    kit(S, { k: { f0: 240, f1: 52, pd: 0.018, dec: 0.13, click: 0.9, len: 0.3, drv: 2 }, s: { f: 200, dec: 0.14, tail: 0.35, drv: 2.4 }, cr: { dec: 0.8 }, oh: { dec: 0.16 } });
    S.def('pm', 'guitar', { mute: true, gain: 12 }); S.def('pc', 'guitar', { gain: 10 }, { sus: true }); S.def('ld', 'guitar', { iv: [0], gain: 8, cut: 5600, vib: 1 }, { sus: true }); S.def('sub', 'va', { wave: 'sin', drv: 2 }); S.def('bg', 'va', { cut: 900, drv: 2.4, d: 0.2, s: 0.7, r: 0.03 });
    S.def('syn', 'va', { voices: 5, det: 14, cut: 5200, d: 0.1, s: 0.5, r: 0.08 }); S.def('pad', 'va', { voices: 7, det: 18, cut: 2600, a: 0.2, r: 0.4 });
    S.def('r', 'growl', { A: 'e', B: 'i', drv: 8, hi: 6500, fm: 1.5, idx: 5, shape: 'tri', rate: 2 }, { sus: true }); S.def('q', 'growl', { A: 'i', B: 'x', drv: 9, hi: 8000, fm: 3, idx: 6, shape: 'down', bend: 12, sub: 0.3 }, { sus: true }); S.def('m', 'growl', { A: 'o', B: 'e', drv: 7, shape: 'gate', rate: 6, ring: 90 }, { sus: true });
    const T = { '': 'pm', c: 'pc', l: 'ld', r: 'r', q: 'q', m: 'm', s: 'syn' };
    const A = '0 0 . 0 0 . 0 . c1! - . 0 0 . 0 . | 0 0 . 0 0 . 0 . c3! - . c1 - . . .', B = '0 . 0 0 . 0 0 . 0 . c5! - . c4 - . | 0 . 0 0 . 0 0 . c1! - - - c0 - - .';
    const metal = (o) => { S.dr('k', 'xx.xx.x.x..xx.x.|xx.xx.x.x..x....', o); S.dr('s', '....X.......X...', o); S.dr('oh', 'x...x...x...x...', { v: 0.9, ...o }); };
    S.sec('intro', 8, () => { S.ln(T, 'c0! - - - - - - - . . . . 0 0 0 . | c1! - - - - - - - . . . . 0 0 0 . | c3! - - - - - - - . . . . 0 0 0 . | c1! - - - c4! - - - c3! - - - . . . .', { o: -1 }); S.dr('k', 'x...........xxx.'); S.dr('cr', 'x...............', { v: 0.7 }); S.dr('s', '................|................|................|x...x...x.x.xxxx', { v: 0.7 }); }, { energy: 0.45 });
    S.sec('riff', 16, () => { S.fx('cr', 0); S.fx('cr', 8); metal(); S.ln(T, `${A} | ${B}`, { o: -1 }); S.ln('bg', '0 0 . 0 0 . 0 . 0 0 . 0 0 . 0 .', { o: -2, bus: 'bass', v: 0.8 }); S.ln('syn', '0 7 4 7 0 7 4 7 1 8 5 8 1 8 5 8', { o: 1, bus: 'mus', v: 0.35, from: 8 }); }, { energy: 0.75 });
    S.sec('build', 8, () => { S.ln(T, 's0 . s4 . s7 . s4 . s0 . s4 . s7 . s4 . | s1 . s5 . s8 . s5 . s1 . s5 . s8 . s5 .', { o: 1, bars: 6 }); S.ln(T, 'c0 . c0 . c1 . c1 . c3 . c3 . c4 . c4 . | c5! - - - c5! - - - . . . . . . . .', { o: 0, from: 6, bars: 2 }); S.ch('pad', '0 5 3 1', { v: 0.36, every: 2 }); S.dr('k', 'x...x...x...x...', { bars: 4 }); rollTo(S, 's', 4, 0.7); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); }, { energy: 0.65 });
    const dd = (o) => { S.dr('k', 'X.....x...x..x..|X..x..x.........', o); S.dr('s', '........X.......', { v: 1.15, rv: 0.12, ...o }); S.dr('h', 'x.x.x.x.x.x.x.xr', { v: 0.5, ...o }); S.ln('sub', '0 - - - - - - . . . 0 - - . . .', { o: -1, bus: 'bass', v: 0.7, ...o }); };
    S.sec('drop', 24, () => { S.fx('imp', 0, { v: 1 }); [0, 8, 16].forEach((b) => S.fx('cr', b)); dd({ bars: 16 }); S.ln(T, `r0! - - - q0 - r0 - . . m0 - - - q3 - | r0! - - - q1 - r0 - m0 - - - - - . . | r0! - - - q0 - r0 - . . m0 - - - q5 - | q7 - q5 - q3 - q1 - r0! - - - - - . . | m0! - - - r0 - r0 - q4 - - - m0 - - - | q0 - r0 - q0 - r0 - m1! - - - - - . . | r0! - - - q0 - r0 - . . m0 - - - q3 - | c0! - - c0 - - c1 - c3! - - - c1! - - .`, { o: -1, bars: 16 }); metal({ from: 16, bars: 8 }); S.ln(T, `${A} | ${B}`, { o: -1, from: 16, bars: 8 }); S.ln('r', '0 - - - - - - - 0 - - - - - - .', { o: -1, from: 16, bus: 'mus', v: 0.35 }); }, { energy: 1 });
    S.sec('breakdown', 16, () => { S.ch('pad', '0 5 3 6', { v: 0.42, every: 2 }); S.ln('ld', '4 - - - - - - - 3 - - - 4 - - - | 7 - - - - - - - - - - - . . . . | 5 - - - - - - - 4 - - - 3 - - - | 4 - - - - - - - - - - - . . . . | 3 - - - 4 - - - 5 - - - 7 - - - | 8 - - - 7 - - - 5 - - - 4 - - - | 6 - - - - - 5 - 6 - - - 8 - - - | 7! - - - - - - - - - - - . . . .', { o: 1 }); S.dr('k', 'x.........x.....', { from: 8 }); S.dr('s', '........X.......', { from: 8, v: 0.8 }); S.dr('oh', 'x...x...x...x...', { from: 8, v: 0.6 }); S.ln('bg', '0 - - - - - - - - - - - - - - -', { o: -2, pr: '0 0 5 5 3 3 6 6', bus: 'bass', v: 0.6, from: 8 }); }, { energy: 0.35 });
    S.sec('build 2', 8, () => { S.ln(T, '0 . 0 . 0 . 0 . 1 . 1 . 1 . 1 . | 0 . 0 . 0 . 0 . 3 . 3 . 3 . 3 .', { o: -1, bars: 4 }); S.ln(T, '0 0 0 . 1 1 1 . 3 3 3 . 4 4 4 . | 0 0 0 . 1 1 1 . 3 3 3 . 5 5 5 . | c7 . c7 . c7 . c7 . c8 . c8 . c8 . c8 . | c10! - - - c8! - - - . . . . . . . .', { o: -1, from: 4, bars: 4 }); S.dr('k', 'x...x...x...x...', { bars: 5 }); rollTo(S, 's', 4, 0.7); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); }, { energy: 0.7 });
    S.sec('second drop', 28, () => { S.fx('imp', 0, { v: 1 }); [0, 8, 16, 24].forEach((b) => S.fx('cr', b)); dd({ bars: 16 }); S.ln(T, `q0! - r0 - - - m0 - - - q0 - r0 - . . | q0! - r0 - - - m0 - - - 0 0 0 . 1 . | q0! - r0 - - - m0 - - - q0 - r0 - . . | c3! - - c1 - - c0 - m0! - - - - - . . | r0! - q7 - r0 - q5 - r0 - q3 - r0 - . . | r1! - q7 - r1 - q5 - r0! - - - - - . . | m0! - - - q0 - r0 - m0 - - - q0 - r0 - | 0 0 0 0 . 0 0 0 0 . c1! - c0! - - .`, { o: -1, bars: 16 }); metal({ from: 16 }); S.ln(T, `l7! - - - l8 - l7 - l5 - - - l4 - l5 - | l7 - - - l10 - l8 - l7 - - - - - . . | l8! - - - l7 - l5 - l4 - - - l3 - l4 - | ${B.split('|')[1]}`, { o: 0, from: 16, bars: 8 }); S.ln(T, `${A} | ${B}`, { o: -1, from: 24, bars: 4 }); S.ln('pc', '0 - - - - - - . 0 - - - - - - .', { o: -1, pr: '0 0 5 3', from: 16, bars: 8, bus: 'mus', v: 0.4 }); S.ln('bg', '0 0 . 0 0 . 0 . 0 0 . 0 0 . 0 .', { o: -2, bus: 'bass', v: 0.8, from: 16 }); }, { energy: 1 });
    S.sec('outro', 10, () => { S.fx('cr', 0); metal({ bars: 4 }); S.ln(T, `${A} | ${B} | c0! - - - - - - - . . . . 0 0 0 . | c1! - - - - - - - . . . . 0 0 0 . | c3! - - - - - - - c1! - - - - - . . | c0! - - - - - - - - - - - - - - - | - - - - - - - - . . . . . . . . | . . . . . . . . . . . . . . . .`, { o: -1 }); S.dr('k', 'x...........xxx.', { from: 4, bars: 2 }); S.dr('cr', 'x...............', { from: 4, bars: 4, v: 0.7 }); S.ln('bg', '0 0 . 0 0 . 0 . 0 0 . 0 0 . 0 .', { o: -2, bus: 'bass', v: 0.8, bars: 4 }); }, { energy: 0.5 });
    return S;
  },

  // Hardstyle with jumpstyle verses: tuned distorted kicks, reverse bass, euphoric saws. F# minor, 150.
  braxton() {
    const S = new Song({ id: 'braxton', bpm: 150, root: 54, scale: 'minor', duckDepth: 0.75, duckTime: 0.26, leadRv: 0.24, leadDl: 0.16, rvLen: 2.4, musGain: 0.95 });
    kit(S, { c: { f: 1700, dec: 0.1 }, oh: { dec: 0.09 } }); S.def('hk', 'hardkick', { len: 0.37 }, { kick: true }); S.def('jk', 'kick', { f0: 220, f1: 54, pd: 0.03, dec: 0.17, drv: 4, len: 0.32 }, { kick: true });
    S.def('rb', 'va', { cut: 500, fe: 1.6, fa: 0.09, fd: 0.1, q: 2, drv: 3, a: 0.05, s: 0.9, r: 0.03, sub: 0.4 }); S.def('sup', 'va', { voices: 7, det: 22, cut: 9000, s: 0.85, r: 0.16, width: 1 }, { sus: true }); S.def('jl', 'va', { wave: 'sq', voices: 3, det: 10, cut: 2600, fe: 1.4, fd: 0.07, d: 0.1, s: 0.4, r: 0.05, drv: 1.5 }); S.def('scr', 'va', { voices: 3, det: 20, cut: 2200, q: 5, fe: 1.8, fa: 0.08, fd: 0.2, drv: 5, glide: 3, gt: 0.05, s: 0.9, r: 0.05, hp: 500 }, { sus: true });
    S.def('pad', 'va', { voices: 7, det: 18, cut: 2400, a: 0.4, r: 0.8 }); S.def('pno', 'fmv', { ratio: 2, idx: 1, id: 0.15, dec: 1.4, add: 0.15 });
    const T = { '': 'jl', s: 'sup', c: 'scr', p: 'pno' }, four = 'x...x...x...x...', P = '0 5 2 6';
    const K = (o = {}) => { S.dr('hk', four, { m: 30, ...o }); S.dr('oh', '..x...x...x...x.', { v: 0.8, ...o }); S.dr('c', '....x.......x...', { v: 0.7, ...o }); }, rev = (o) => S.ln('rb', '. . 0 - . . 0 - . . 0 - . . 0 -', { o: -2, bus: 'bass', ...o });
    const J = '0 . 0 0 . 2 . 0 . 0 . 2 . 3 . 2 | 0 . 0 0 . 2 . 0 . -1 . -2 . -1 . .', E1 = 's4 - - s4 - - s6 - s7 - - - s6 - s4 - | s5 - - s5 - - s4 - s2 - - - - - . . | s4 - - s4 - - s6 - s8 - - - s7 - s6 - | s6 - - s7 - - s8 - s6! - - - - - . .';
    S.sec('intro', 8, () => { S.dr('jk', four); S.dr('oh', '..x...x...x...x.', { from: 4 }); rev({ from: 4 }); S.ln('jl', J, { v: 0.9 }); S.fx('rev', 7, { bars: 1 }); }, { energy: 0.45 });
    S.sec('jumpstyle', 16, () => { S.fx('cr', 0); S.fx('cr', 8); S.dr('jk', four); rev(); S.dr('oh', '..x...x...x...x.', { v: 0.8 }); S.dr('c', '....x.......x...', { from: 4, v: 0.7 }); S.ln(T, `${J} | ${J} | 4 . 4 4 . 6 . 4 . 4 . 6 . 7 . 6 | 4 . 4 4 . 6 . 4 . 3 . 2 . 0 . . | ${J}`, { o: 0 }); }, { energy: 0.7 });
    S.sec('build', 8, () => { S.ch('pad', P, { v: 0.5, every: 2 }); S.ln('sup', '4 . 4 . 6 . 6 . 7 . 7 . 6 . 6 . | 5 . 5 . 4 . 4 . 2 . 2 . 4 . 4 .', { bars: 6, v: 0.85 }); S.ln('scr', '7 . 7 . 7 . 7 . 8 . 8 . 8 . 8 . | 9! - - - 11! - - - . . . . . . . .', { from: 6, bars: 2 }); S.dr('jk', four, { bars: 4 }); rollTo(S, 'c', 4, 0.7); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); }, { energy: 0.65 });
    S.sec('drop', 24, () => { S.fx('imp', 0, { v: 0.7 }); [0, 8, 16].forEach((b) => S.fx('cr', b)); K(); S.ln(T, E1, { bars: 16, o: 0 }); S.ch('sup', P, { v: 0.3, bars: 16 }); S.ln(T, 'c0! - - - . . c0 - c3 - - - . . c2 - | c0! - - - . . c0 - c5 - - - c4 - . . | c0! - - - . . c0 - c3 - - - . . c2 - | c0 . c0 . c2 . c2 . c3! - - - . . . .', { from: 16, bars: 8, o: 0 }); }, { energy: 1 });
    S.sec('breakdown', 16, () => { S.ch('pad', '5 6 0 2', { v: 0.5 }); S.ln(T, 'p4 . p2 . p4 . p7 . p6 . p4 . p2 . . . | p6 . p4 . p6 . p8 . p7 . p6 . p4 . . . | p7 . p4 . p7 . p9 . p8 . p7 . p6 . . . | p4 . p2 . p4 . p6 . p4 - - - . . . .', { bars: 8, o: 0 }); S.ln('sup', '4 - - - - - 6 - 7 - - - 6 - 4 - | 5 - - - - - 4 - 2 - - - - - . . | 4 - - - - - 6 - 8 - - - 7 - 6 - | 6 - - - 7 - 8 - 9! - - - - - . .', { from: 8, bars: 8, o: 0 }); S.fx('imp', 0, { v: 0.5 }); }, { energy: 0.3 });
    S.sec('build 2', 8, () => { S.ch('pad', '5 6', { v: 0.45, every: 2 }); S.ln('jl', '0 . 0 0 0 . 0 0 2 . 2 2 2 . 2 2 | 3 . 3 3 3 . 3 3 4 . 4 4 4 . 4 4', { bars: 6 }); S.ln('scr', '0 . 0 . 2 . 2 . 3 . 3 . 4 . 4 . | 7! . . . 7! . . . 7! . . . . . . .', { from: 6, bars: 2 }); S.dr('jk', four, { bars: 5 }); rollTo(S, 'c', 4, 0.7); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); }, { energy: 0.7 });
    S.sec('second drop', 24, () => { S.fx('imp', 0, { v: 0.7 }); [0, 8, 16].forEach((b) => S.fx('cr', b)); K(); S.ln(T, `c0! . c0 . . . c2 . c3 . c3 . c2 . . . | c0! . c0 . . . c5 . c4 . c3 . c2 . . . | c0! . c0 . . . c2 . c3 . c3 . c2 . . . | c7! - - - c6 - - - c4! - - - . . . .`, { bars: 8, o: 0 }); S.ln(T, `${E1} | s7! - - s7 - - s9 - s11 - - - s9 - s7 - | s8 - - s8 - - s7 - s5 - - - s4 - . . | s7! - - s6 - - s4 - s6 - - - s4 - s2 - | s4 . s4 . s6 . s6 . s7! - - - - - . .`, { from: 8, bars: 16, o: 0 }); S.ch('sup', P, { v: 0.3, from: 8 }); }, { energy: 1 });
    S.sec('outro', 8, () => { S.fx('cr', 0); S.dr('jk', four, { bars: 6 }); rev({ bars: 6 }); S.ln(T, `${J} | ${J} | 4 . 4 4 . 6 . 4 . 3 . 2 . 0 . . | ${J.split('|')[0]} | c0! - - - - - - - - - - - . . . . | . . . . . . . . . . . . . . . .`, { o: 0 }); }, { energy: 0.45 });
    return S;
  },

  // Dubstep / deep dub: space, sub weight, dub sirens and wobbles. C# minor, 140.
  jaylien() {
    const S = new Song({ id: 'jaylien', bpm: 140, root: 49, scale: 'minor', leadDl: 0.3, dlSteps: 6, leadRv: 0.26, rvLen: 3, duckDepth: 0.45, swing: 0.06 });
    kit(S, { k: { f1: 42, dec: 0.32, len: 0.6 }, s: { f: 180, dec: 0.13, tail: 0.5, hp: 1600 }, rim: { f: 2100, dec: 0.015 }, h: { hp: 8500 } });
    S.def('sub', 'va', { wave: 'sin', drv: 1.4, r: 0.1 }); S.def('stb', 'va', { voices: 4, det: 12, cut: 900, fe: 1.8, fd: 0.12, d: 0.14, s: 0.2, r: 0.14, q: 1.5 }); S.def('sir', 'va', { wave: 'sin', vd: 2.2, vr: 3.2, vdel: 0, s: 0.9, r: 0.2, drv: 1.5 }, { sus: true }); S.def('bel', 'fmv', { ratio: 1.41, idx: 2.4, id: 0.3, dec: 0.7 }); S.def('ufo', 'va', { wave: 'tri', glide: -12, gt: 0.09, vd: 0.5, vdel: 0.1, s: 0.9, r: 0.15 }, { sus: true });
    S.def('w', 'growl', { A: 'u', B: 'o', rate: 2, shape: 'sine', drv: 2.6, hi: 1500, sub: 0.9 }, { sus: true }); S.def('v', 'growl', { A: 'u', B: 'a', rate: 3, shape: 'sine', drv: 3, hi: 2400, sub: 0.8 }, { sus: true }); S.def('x', 'growl', { A: 'o', B: 'e', rate: 4, shape: 'tri', drv: 4, hi: 3200, sub: 0.7 }, { sus: true }); S.def('n', 'growl', { A: 'u', B: 'u', rate: 1, shape: 'down', drv: 2, hi: 900, sub: 1 }, { sus: true });
    S.def('pad', 'va', { voices: 6, det: 24, cut: 800, a: 1, r: 1.2 });
    const T = { '': 'stb', s: 'sir', b: 'bel', u: 'ufo', w: 'w', v: 'v', x: 'x', n: 'n' }, half = (o = {}) => { S.dr('k', 'X.........x.....|X.....x.........', o); S.dr('s', '........X.......', { rv: 0.25, ...o }); S.dr('h', 'x..x..x..x..x.x.|x..x..x..x.xx.xr', { v: 0.5, ...o }); S.dr('rim', '...x.......x..x.', { v: 0.5, pan: 0.4, ...o }); };
    S.sec('intro', 12, () => { S.ch('pad', '0 0 5 5', { v: 0.42 }); S.ln(T, 'b7 . . b4 . . b2 . . . b4 . . . . . | b7 . . b4 . . b1 . . . b2 . . . . . | b8 . . b5 . . b4 . . . b5 . . . . . | u7 - - - - - - - u4 - - - . . . .', { o: 1 }); S.dr('rim', '...x.......x..x.', { from: 4, v: 0.5, pan: 0.4 }); S.dr('h', 'x..x..x..x..x.x.', { from: 8, v: 0.5 }); S.fx('rev', 11, { bars: 1 }); }, { energy: 0.2 });
    S.sec('groove', 12, () => { S.fx('cr', 0, { v: 0.4 }); half(); S.ln(T, '. . 4 . . 4 . . . . 4 . . 6 . . | . . 4 . . 4 . . . . 2 . . 1 . . | . . 5 . . 5 . . . . 5 . . 7 . . | . . 4 . . 4 . . n0 - - - - . . . | . . 4 . . 4 . . b7 . 4 . b6 . . . | . . 4 . . 4 . . b4 . 2 . b1 . . .', { o: 0 }); S.ln('sub', '0 - - - - - . . . . 0 - - - . .', { o: -1, pr: '0 0 5 4', bus: 'bass' }); S.ch('pad', '0 0 5 4', { v: 0.24 }); }, { energy: 0.45 });
    S.sec('build', 8, () => { S.ln(T, '4 . . 4 . . 4 . 4 . . 4 . . 4 . | 5 . . 5 . . 5 . 5 . . 5 . . 6 .', { bars: 6 }); S.ln(T, 's7 - - - - - - - s8 - - - - - - - | s9! - - - . . . . b11! . . . . . . .', { o: 0, from: 6, bars: 2 }); S.ch('pad', '0 5', { v: 0.4, every: 2 }); S.dr('k', 'x...x...x...x...', { bars: 4 }); rollTo(S, 's', 4, 0.5); S.fx('rise', 0, { bars: 7.75, v: 0.4 }); S.sweep('hp', [[0, 40], [7.5, 500], [8, 30]]); }, { energy: 0.55 });
    S.sec('drop', 20, () => { S.fx('imp', 0, { v: 1 }); S.fx('cr', 0); S.fx('cr', 8); half(); S.ln(T, 'w0! - - - - - - . v0 - - - . . . . | w0! - - - . . 4 . x0 - - - - - . . | w0! - - - - - - . v3 - - - v2 - - . | n0! - - - - - . . 7 . 4 . 2 . . . | x0! - - - - - . . w0 - - - 6 . 4 . | w5! - - - - - . . v5 - - - . . 4 . | x0! - - - v0 - - - w0 - - - n0 - - . | s7! - - - - - . . b7 . b4 . b2 . . .', { o: -1 }); S.ch('pad', '0 0 0 0 0 5 0 0', { v: 0.2 }); }, { energy: 0.95 });
    S.sec('breakdown', 12, () => { S.ch('pad', '5 4 0 0', { v: 0.45 }); S.ln(T, 'u7 - - - - - u8 - u7 - - - . . . . | u6 - - - - - u4 - u6 - - - . . . . | b7 . b9 . b11 . b9 . b7 . b4 . b2 . . . | u4 - - - - - - - - - - - . . . .', { o: 1 }); S.dr('rim', '...x.......x..x.', { v: 0.5, pan: 0.4 }); S.ln('sub', '0 - - - - - - - - - - - - - . .', { o: -1, pr: '5 4 0 0', bus: 'bass', v: 0.6 }); }, { energy: 0.2 });
    S.sec('build 2', 8, () => { S.ln(T, 'b0 . b2 . b4 . b7 . b9 . b7 . b4 . b2 . | b1 . b3 . b5 . b8 . b10 . b8 . b5 . b3 .', { o: 1, bars: 6 }); S.ln(T, 's7 - - - s8 - - - s9 - - - s10 - - - | s11! - - - - - . . 7! . . . . . . .', { from: 6, bars: 2, o: 0 }); S.ch('pad', '0 5', { v: 0.36, every: 2 }); S.dr('k', 'x...x...x...x...', { bars: 5 }); rollTo(S, 's', 4, 0.5); S.fx('rise', 0, { bars: 7.75, v: 0.4 }); }, { energy: 0.6 });
    S.sec('second drop', 24, () => { S.fx('imp', 0, { v: 1 }); [0, 8, 16].forEach((b) => S.fx('cr', b)); half(); S.dr('sh', 'x.x.x.x.x.x.x.x.', { from: 8, v: 0.5 }); S.ln(T, 'x0! - - - w0 - - - v0 - - - 4 . 6 . | x0! - - - w0 - - - v3 - - - v2 - . . | x0! - - - w0 - - - v0 - - - b7 . b4 . | v5! - - - x5 - - - n4 - - - - - . . | w0! - - v0 - - x0 - - - . . 4 . 4 . | w0! - - v0 - - x3 - - - . . 2 . 1 . | v5! - - - 7 . 5 . v4 - - - 6 . 4 . | s7! - - - - - . . x0! - - - - - . .', { o: -1 }); S.ch('pad', '0 0 0 5 0 0 5 0', { v: 0.24 }); }, { energy: 1 });
    S.sec('outro', 8, () => { S.fx('cr', 0, { v: 0.5 }); S.ch('pad', '0 0 5 5', { v: 0.4 }); S.ln(T, 'b7 . . b4 . . b2 . . . b4 . . . . . | b7 . . b4 . . b1 . . . b2 . . . . . | b8 . . b5 . . b4 . . . b5 . . . . . | u7 - - - - - - - u4 - - - . . . . | b7 . . b4 . . b2 . . . b4 . . . . . | b7 . . b4 . . b1 . . . b2 . . . . . | n0! - - - - - - - - - - . . . . . | . . . . . . . . . . . . . . . .', { o: 0 }); S.dr('rim', '...x.......x..x.', { v: 0.5, bars: 6 }); S.dr('k', 'X.........x.....', { bars: 4 }); S.dr('s', '........X.......', { bars: 4, rv: 0.3 }); }, { energy: 0.25 });
    return S;
  },

  // Jump up / neurofunk drum and bass with a frontier twang. E minor, 174.
  weston() {
    const S = new Song({ id: 'weston', bpm: 174, root: 52, scale: 'minor', duckDepth: 0.35, duckTime: 0.12, leadDl: 0.12, dlSteps: 4, leadRv: 0.2, rvLen: 2 });
    kit(S, { k: { f0: 200, f1: 55, dec: 0.13, pd: 0.022, len: 0.28, click: 0.6 }, s: { f: 205, dec: 0.12, tone: 0.8, drv: 2, tail: 0.1 }, h: { hp: 8000, dec: 0.02 }, oh: { dec: 0.07 } });
    S.def('tw', 'pluck', { damp: 0.28, dec: 0.9985, bright: 0.85, pick: 0.1, r: 0.25, drv: 1.6 }); S.def('wh', 'flute', { breath: 0.08, h2: 0.05, vd: 0.4, a: 0.03 }, { sus: true }); S.def('sub', 'va', { wave: 'sin', drv: 1.8, r: 0.03 });
    S.def('j', 'growl', { A: 'u', B: 'a', rate: 1, shape: 'sine', drv: 3.2, hi: 2400, fm: 1 }, {}); S.def('k2', 'growl', { A: 'a', B: 'e', rate: 1, shape: 'down', drv: 4, hi: 3600, bend: 7 }, {}); S.def('n', 'growl', { A: 'o', B: 'e', rate: 1.5, shape: 'tri', drv: 6, hi: 4600, fm: 1.01, idx: 5, sq: 0.6 }, { sus: true }); S.def('r', 'va', { voices: 4, det: 28, cut: 700, fe: 1.4, fa: 0.2, fd: 0.3, q: 2, drv: 2.4, s: 0.9, r: 0.03 }, { sus: true });
    S.def('pad', 'va', { voices: 7, det: 20, cut: 1500, a: 0.6, r: 1 }); S.def('brs', 'va', { voices: 5, det: 12, cut: 900, fe: 2, fa: 0.03, fd: 0.2, s: 0.7, r: 0.1 }, { sus: true });
    const T = { '': 'tw', w: 'wh', j: 'j', k: 'k2', n: 'n', r: 'r', b: 'brs' };
    const dnb = (o = {}) => { S.dr('k', 'X.........x.....', o); S.dr('s', '....X..o.o..X...|....X..o.o..X..o', o); S.dr('h', 'x.x.x.x.x.x.x.x.', { v: 0.8, ...o }); S.dr('oh', '..........x.....', { v: 0.6, ...o }); }, sub = (p, o) => S.ln('sub', p, { o: -2 + 1, bus: 'bass', v: 0.75, ...o });
    const A = '0 . . 0 2 . 4 . 7 - - . 6 . 4 . | 2 . . 2 4 . 2 . 0 - - - . . . . | 0 . . 0 2 . 4 . 7 - - . 9 . 8 . | 7 . 6 . 4 . 6 . 4 - - - . . . .';
    S.sec('intro', 16, () => { S.ch('pad', '0 5 3 4', { v: 0.42, every: 2 }); S.ln(T, 'w7 - - - - - w4 - w7 - - - - - - - | - - - - . . . . w6 - w7 - w9 - w7 - | w5 - - - - - w4 - w2 - - - - - - - | - - - - . . . . . . . . . . . .', { o: 1, bars: 8 }); S.ln(T, A, { from: 8, bars: 8 }); S.dr('h', 'x.x.x.x.x.x.x.x.', { from: 8, v: 0.6 }); S.dr('rim', '....x.......x...', { from: 8, v: 0.8 }); S.fx('rev', 15, { bars: 1 }); }, { energy: 0.25 });
    S.sec('groove', 12, () => { S.fx('cr', 0); dnb(); S.ln(T, A, { o: 0 }); sub('0 - - . . . 0 - - - . . 0 . . .', { pr: '0 0 5 4' }); S.ch('pad', '0 0 5 4', { v: 0.26 }); }, { energy: 0.6 });
    S.sec('build', 8, () => { S.ln('tw', '0 . 2 . 4 . 2 . 0 . 2 . 4 . 2 . | 0 . 3 . 5 . 3 . 0 . 3 . 5 . 3 .', { bars: 6 }); S.ln('brs', '4 . . . 4 . . . 6 . . . 6 . . . | 7! - - - 9! - - - . . . . . . . .', { from: 6, bars: 2 }); S.dr('k', 'x...x...x...x...', { bars: 4 }); rollTo(S, 's', 4, 0.6); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); S.ch('pad', '0 5', { v: 0.4, every: 2 }); }, { energy: 0.6 });
    S.sec('drop', 32, () => { S.fx('imp', 0, { v: 0.8 }); [0, 8, 16, 24].forEach((b) => S.fx('cr', b)); dnb(); S.ln(T, 'j0! - . j0 - . k7 . j0 - . j0 - . k5 . | j0! - . j0 - . k7 . j3 - . j2 - . . . | j0! - . j0 - . k7 . j0 - . j0 - . k5 . | k4 . k4 . j2 - . . j0! - - - . . . .', { o: -1, bars: 16 }); S.ln(T, 'n0! - - - . . j0 - n0 - - - k3 . k2 . | n0! - - - . . j0 - n5 - - - k4 . . . | r0! - - - - - k0 . r3 - - - k2 . k0 . | b7! - - . b6 - - . b4! - - - . . . .', { o: -1, from: 16, bars: 16 }); sub('0 - - . . . . . 0 - - . . . . .', {}); }, { energy: 1 });
    S.sec('breakdown', 16, () => { S.ch('pad', '5 3 0 4', { v: 0.45, every: 2 }); S.ln(T, 'w7 - - - - - w9 - w7 - - - w5 - - - | w4 - - - - - - - - - . . . . . . | w5 - - - - - w7 - w5 - - - w3 - - - | w2 - - - - - - - - - . . . . . . | 0 . 2 . 4 . 7 . 9 . 7 . 4 . 2 . | 0 . 2 . 4 . 7 . 4 - - - . . . . | 1 . 4 . 6 . 8 . 11 . 8 . 6 . 4 . | 6 . 4 . 3 . 1 . 4! - - - . . . .', { o: 0 }); S.dr('rim', '....x.......x...', { from: 8, v: 0.8 }); }, { energy: 0.25 });
    S.sec('build 2', 8, () => { S.ln(T, '0 . 0 0 . 0 0 . 2 . 2 2 . 2 2 . | 3 . 3 3 . 3 3 . 4 . 4 4 . 4 4 .', { bars: 6 }); S.ln('brs', '7 . . . 7 . . . 7 . . . 7 . . . | 7! - . . 7! - . . 7! . . . . . . .', { from: 6, bars: 2 }); S.dr('k', 'x...x...x...x...', { bars: 5 }); rollTo(S, 's', 4, 0.6); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); S.ch('pad', '0 5', { v: 0.36, every: 2 }); }, { energy: 0.65 });
    S.sec('second drop', 28, () => { S.fx('imp', 0, { v: 0.8 }); [0, 8, 16, 24].forEach((b) => S.fx('cr', b)); dnb(); S.ln(T, 'n0! - - . n0 - - . k7 . j0 - n0 - - . | r0! - - - - - . . n3 - - - n2 - - . | n0! - - . n0 - - . k7 . j0 - n0 - - . | k9 . k7 . k4 . k2 . n0! - - - . . . .', { o: -1, bars: 16 }); S.ln(T, A.replace('0 . . 0', '0! . . 0'), { from: 16, bars: 8 }); S.ln('j', '0 - . 0 - . 0 . 0 - . 0 - . 0 .', { o: -1, from: 16, bars: 8, bus: 'mus', v: 0.4 }); S.ln(T, 'j0! - . j0 - . k7 . j0 - . j0 - . k5 . | j0! - . j0 - . k7 . j3 - . j2 - . . .', { o: -1, from: 24, bars: 4 }); sub('0 - - . . . . . 0 - - . . . . .', {}); }, { energy: 1 });
    S.sec('outro', 10, () => { S.fx('cr', 0); dnb({ bars: 6 }); S.ln(T, `${A} | w7 - - - - - w4 - w7 - - - - - - - | - - - - . . . . w6 - w4 - w2 - - - | w0! - - - - - - - - - - - - - . . | . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . .`, { o: 0 }); S.ch('pad', '0 5 3 0', { v: 0.36, every: 2 }); }, { energy: 0.35 });
    return S;
  },

  // Chiptune, glitch hop and complextro. C lydian, 110.
  regiogie() {
    const S = new Song({ id: 'regiogie', bpm: 110, root: 60, scale: 'lydian', swing: 0.2, duckDepth: 0.5, leadRv: 0.08, leadDl: 0.16, rvLen: 1.2 });
    kit(S, { k: { f1: 50, dec: 0.2, drv: 2.4 }, s: { f: 200, dec: 0.12, tail: 0.15, drv: 2.4 }, h: { metal: 0.9, hp: 7000 }, c: { dec: 0.09 } });
    S.def('p1', 'chip', { pw: 0.25, dec: 0.5 }); S.def('p2', 'chip', { pw: 0.5, vd: 0.3 }, { sus: true }); S.def('p3', 'chip', { pw: 0.125, dec: 0.25 }); S.def('ar', 'chip', { pw: 0.5, arp: [0, 4, 7, 12], arpHz: 45 }, { sus: true }); S.def('tri', 'chip', { wave: 'tri' }); S.def('zp', 'chip', { pw: 0.25, slide: 24, dec: 0.15 }); S.def('bl', 'fmv', { ratio: 4, idx: 1.4, id: 0.1, dec: 0.5 });
    S.def('g', 'growl', { A: 'o', B: 'i', rate: 1, drv: 5, cr: 6, hi: 4200 }, { sus: true }); S.def('w', 'growl', { A: 'a', B: 'e', rate: 2, shape: 'step', drv: 5, cr: 4 }, { sus: true }); S.def('c', 'va', { wave: 'sq', voices: 2, det: 14, cut: 1800, fe: 2.4, fd: 0.07, q: 3, drv: 2.4, s: 0.4, r: 0.03 }); S.def('pad', 'va', { wave: 'pulse', voices: 5, det: 14, cut: 1800, a: 0.3, r: 0.5 });
    const T = { '': 'p1', b: 'p2', q: 'p3', a: 'ar', z: 'zp', g: 'g', w: 'w', c: 'c', l: 'bl' }, P = '0 4 5 3';
    const A = '0 . 2 4 . 7 . 4 6 . 4 . 2 . 1 . | 4 . 5 4 . 1 . 4 6 - - - . . . . | 5 . 7 9 . 7 . 5 4 . 2 . 4 . . . | 3 . 5 . 7 . 5 . 4 - - - . . . .';
    const hop = (o) => { S.dr('k', 'x..x......x..x..|x..x...x..x.....', o); S.dr('s', '....X.......X...|....X.......X.oo', o); S.dr('h', 'x.x.xrx.x.x.xtx.', { v: 0.6, ...o }); };
    S.sec('intro', 8, () => { S.ln('p1', A, { v: 0.9 }); S.ln('tri', '0 . . 0 . . 0 . 0 . . 0 . 0 . .', { o: -2, pr: P, bus: 'bass', from: 4 }); S.dr('h', 'x.x.x.x.x.x.x.x.', { from: 4, v: 0.5 }); }, { energy: 0.25 });
    S.sec('verse', 8, () => { S.fx('cr', 0, { v: 0.4 }); hop(); S.ln('tri', '0 - . 0 . . 0 . 0 - . 0 . 4 . 2', { o: -2, pr: P, bus: 'bass' }); S.ln('p3', '0 2 4 7 0 2 4 7 0 2 4 7 0 2 4 7', { bus: 'mus', pr: P, v: 0.25, pan: 0.4 }); S.ln(T, `b7 - - 6 . 4 . 6 b7 - - . 9 . 8 . | b6 - - 4 . 2 . 4 b6 - - . . . . . | b7 - - 9 . 7 . 5 b4 - - . 2 . 4 . | b5 - 4 - b3 - 5 - b4! - - - z7 . z4 .`, { o: 0 }); }, { energy: 0.5 });
    S.sec('build', 8, () => { S.ln('p1', '0 2 4 . 1 4 6 . 0 2 4 . 1 4 6 . | 2 4 6 . 3 5 7 . 2 4 6 . 3 5 7 .', { bars: 6 }); S.ln('ar', '4 - 4 - 5 - 5 - 6 - 6 - 7 - 7 - | 8! - - - 9! - - - . . . . . . . .', { from: 6, bars: 2 }); S.dr('k', 'x...x...x...x...', { bars: 5 }); rollTo(S, 's', 4, 0.55); S.fx('rise', 0, { bars: 7.75, v: 0.35 }); S.ch('pad', '3 4', { v: 0.36, every: 2 }); }, { energy: 0.6 });
    const cx = `g0! - - . c0 . z7 . w0 - - . c2 . c4 . | g0! - . c0 c0 . z9 . w4 - - - q7 q6 q4 . | g5! - - . c5 . z7 . w5 - - . c4 . c2 . | a3! - - . a3 - . a4 - . q7 q9 q11 q9 q7 . | c0 c0 . c7 c0 . c4 . g0! - - . z7 . z4 . | w4! - - - c4 . c6 . g4 - . q8 q6 q4 q1 . | c5 c5 . c7 c5 . c9 . g5! - - . z7 . z9 . | a3! - . a4 - . a7! - - - . . q4 q2 q1 .`;
    S.sec('drop', 16, () => { S.fx('imp', 0, { v: 0.7 }); S.fx('cr', 0); S.fx('cr', 8); hop(); S.dr('c', '....x.......x...', { v: 0.5 }); S.ln({ ...T }, cx, { o: -1 }); S.ln('tri', '0 - - - . . . . 0 - - . . . . .', { o: -2, pr: P, bus: 'bass', v: 0.9 }); S.ch('pad', P, { v: 0.22 }); }, { energy: 1 });
    S.sec('breakdown', 10, () => { S.ch('pad', '3 4 0 5', { v: 0.42 }); S.ln(T, 'l7 . l4 . l9 . l7 . l11 - - - . . . . | l8 . l6 . l4 . l6 . l8 - - - . . . . | l7 . l9 . l11 . l9 . l7 . l4 . l2 . . . | b5 - - - b4 - b2 - b4 - - - - - . .', { o: 0 }); S.dr('h', 'x...x...x...x...', { v: 0.4, from: 4 }); S.ln('tri', '0 - - - - - - - - - - - - - . .', { o: -2, pr: '3 4 0 5', bus: 'bass', v: 0.6 }); }, { energy: 0.25 });
    S.sec('build 2', 8, () => { S.ln('p3', '0 . 0 . 2 . 2 . 4 . 4 . 2 . 2 . | 1 . 1 . 4 . 4 . 6 . 6 . 4 . 4 .', { bars: 4 }); S.ln('p1', '0 2 4 6 7 6 4 2 0 2 4 6 7 6 4 . | 1 3 5 7 8 7 5 3 1 3 5 7 8 . . .', { from: 4, bars: 2 }); S.ln('zp', '7 . 7 . 7 . 7 . 9 . 9 . 9 . 9 . | 11! . . . 11! . . . 11! . . . . . . .', { from: 6, bars: 2 }); S.dr('k', 'x...x...x...x...', { bars: 5 }); rollTo(S, 's', 4, 0.55); S.fx('rise', 0, { bars: 7.75, v: 0.35 }); S.ch('pad', '3 4', { v: 0.32, every: 2 }); }, { energy: 0.6 });
    S.sec('second drop', 16, () => { S.fx('imp', 0, { v: 0.7 }); S.fx('cr', 0); S.fx('cr', 8); hop(); S.dr('c', '....x.......x...', { v: 0.5 }); S.ln('tri', '0 - - - . . 0 . 0 - - . . . . .', { o: -2, pr: P, bus: 'bass', v: 0.9 }); S.ln(T, `${cx.split('|').slice(4).join('|')} | ${cx.split('|').slice(0, 4).join('|')}`, { o: -1, bars: 8 }); S.ln(T, `b7! - - 6 . 4 . 6 b7 - - . g0 - - . | b6! - - 4 . 2 . 4 b6 - - . w4 - - . | b7! - - 9 . 7 . 5 b4 - - . g5 - - . | a3! - - . a4! - - . a7! - - - . . . .`, { o: 0, from: 8, bars: 8 }); S.ch('pad', P, { v: 0.26 }); S.ln('p3', '0 2 4 7 0 2 4 7 0 2 4 7 0 2 4 7', { bus: 'mus', pr: P, v: 0.22, from: 8 }); }, { energy: 1 });
    S.sec('outro', 8, () => { S.fx('cr', 0); S.ln(T, `${A} | l7 . l4 . l9 . l7 . l11 - - - . . . . | l8 . l6 . l4 . l1 . l4 - - - . . . . | a0! - - - - - - - - - - - . . . . | . . . . . . . . . . . . . . . .`); S.dr('k', 'x..x......x..x..', { bars: 4 }); S.dr('s', '....X.......X...', { bars: 4 }); S.ln('tri', '0 . . 0 . . 0 . 0 . . 0 . 0 . .', { o: -2, pr: P, bus: 'bass', bars: 6 }); S.dr('h', 'x.x.x.x.x.x.x.x.', { v: 0.5, bars: 6 }); }, { energy: 0.3 });
    return S;
  },

  // Ritual / weird bass in 12/8: frame drums, throat drones, bells and strange creatures. B hungarian minor, 93.
  gandolph() {
    const S = new Song({ id: 'gandolph', bpm: 93, spb: 12, root: 47, scale: 'hung', leadRv: 0.34, musRv: 0.45, leadDl: 0.22, dlSteps: 2, rvLen: 3.6, duckDepth: 0.4 });
    kit(S, { k: { f1: 40, dec: 0.4, len: 0.8, click: 0.2 }, s: { f: 150, dec: 0.2, tail: 0.5, tone: 1 }, tom: { dec: 0.3 }, rim: { f: 900, dec: 0.03 } });
    S.def('bel', 'fmv', { ratio: 3.53, idx: 2.6, id: 0.6, dec: 1.5 }); S.def('thr', 'va', { voices: 4, det: 9, cut: 1500, formant: 'o', a: 0.15, s: 0.95, r: 0.5, vd: 0.1, drv: 1.5 }); S.def('flu', 'flute', { breath: 0.35, vd: 0.5, h2: 0.4 }, { sus: true }); S.def('kal', 'fmv', { ratio: 5.4, idx: 0.9, id: 0.03, dec: 0.35 }); S.def('sub', 'va', { wave: 'sin', drv: 1.7, r: 0.1 });
    S.def('a', 'growl', { A: 'u', B: 'i', rate: 1, shape: 'sine', drv: 4, hi: 3000, fm: 1.5, idx: 4 }, { sus: true }); S.def('b', 'growl', { A: 'a', B: 'o', rate: 3, shape: 'step', drv: 5, ring: 133, fm: 0.5 }, { sus: true }); S.def('c', 'growl', { A: 'i', B: 'u', shape: 'down', bend: -14, bt: 0.12, drv: 4, fm: 2.7, idx: 6 }, { sus: true }); S.def('d', 'growl', { A: 'e', B: 'a', rate: 6, shape: 'gate', drv: 6, fm: 1.33 }, { sus: true });
    const T = { '': 'kal', l: 'bel', f: 'flu', a: 'a', b: 'b', c: 'c', d: 'd' };
    const rit = (o = {}) => { S.dr('tom', 'X..x.xx..x.x', { m: 38, v: 0.7, rv: 0.2, ...o }); S.dr('tom', '..x...x.x..x', { m: 50, v: 0.4, pan: 0.4, ...o }); S.dr('sh', 'x.xx.xx.xx.x', { v: 0.7, ...o }); };
    S.sec('intro', 6, () => { S.ch('thr', '0', { v: 0.5, voices: [0, 4], every: 2, o: 0 }); S.ln(T, 'l0 . . . . l2 . . l3 . . . | l4 . . . . l3 . . l2 . . .', { o: 1 }); S.dr('tom', 'X.....x.....', { m: 38, v: 0.6, rv: 0.3 }); }, { energy: 0.2 });
    S.sec('ritual', 10, () => { rit(); S.ch('thr', '0 0 1 0', { v: 0.4, voices: [0, 4] }); S.ln(T, '0 . 2 3 . 4 . 3 2 . 0 . | 0 . 2 3 . 4 . 6 7 . 4 . | 8 . 7 6 . 4 . 3 4 . 2 . | 3 . 2 . 0 . f0 - - - - . | 0 . 2 3 . 4 . 3 2 . 0 .', { o: 1 }); S.ln('sub', '0 - - - - . 0 - - - . .', { o: -1, bus: 'bass', v: 0.7 }); }, { energy: 0.5 });
    S.sec('build', 4, () => { S.ln(T, '0 . 0 2 . 2 3 . 3 4 . 4 | 0 . 0 3 . 3 4 . 4 6 . 6 | 0 2 3 4 3 2 0 2 3 4 6 . | l7! . . l7! . . l8! . . . . .', { o: 1 }); rit({ bars: 3 }); S.dr('s', 'x..x..x..x..|x..x..x..x..|xxxxxxxxxxxx|x..x..x.....', { v: 0.5 }); S.fx('rise', 0, { bars: 3.75, v: 0.45 }); S.ch('thr', '0 1', { v: 0.45, voices: [0, 4], every: 2 }); }, { energy: 0.6 });
    const dd = () => { S.fx('imp', 0, { v: 1 }); S.fx('cr', 0); S.dr('k', 'X....x..x...|X..x....x...'); S.dr('s', '......X.....', { rv: 0.3 }); S.dr('sh', 'x.xx.xx.xx.x', { v: 0.6 }); S.dr('tom', '.........xxx', { m: 43, v: 0.55 }); S.ln('sub', '0 - - - . . . . 0 - - .', { o: -1, bus: 'bass', v: 0.75 }); S.ch('thr', '0 0 1 0', { v: 0.24, voices: [0, 4] }); };
    S.sec('drop', 14, () => { dd(); S.fx('cr', 8); S.ln(T, 'a0! - - - 7 . b0 - - - 4 . | c0! - - a3 - - d0 - - - . . | a0! - - - 8 . b0 - - - 7 . | c4! - - c3 - - a0 - - - . . | d0! - - - - . 0 2 3 4 3 2 | b1! - - - - . 1 3 4 6 4 3 | a0! - a0 - a3 - d0 - - - - . | c7! - . c6 - . b0! - - - . .', { o: -1 }); }, { energy: 1 });
    S.sec('breakdown', 8, () => { S.ch('thr', '0 5 1 0', { v: 0.5, voices: [0, 4] }); S.ln(T, 'f4 - - - 3 . f4 - - - - . | f6 - - f7 - - f4 - - - - . | f8 - - f7 - - f6 - - f4 - - | f3 - - f2 - - f0 - - - - .', { o: 1 }); S.dr('tom', 'X.....x.....', { m: 38, v: 0.5, rv: 0.4 }); S.ln('bel', '. . 7 . . 4 . . 9 . . 6', { bus: 'mus', o: 1, v: 0.25 }); }, { energy: 0.25 });
    S.sec('build 2', 4, () => { S.ln(T, '7 6 4 . 6 4 3 . 4 3 2 . | 7 6 4 . 8 7 6 . 9 8 7 . | 0 2 3 4 6 7 0 2 3 4 6 7 | l8! . . l8! . . l11! . . . . .', { o: 1 }); rit({ bars: 3 }); S.dr('s', 'x..x..x..x..|x..x..x..x..|xxxxxxxxxxxx|x..x..x.....', { v: 0.5 }); S.fx('rise', 0, { bars: 3.75, v: 0.45 }); S.ch('thr', '0 1', { v: 0.4, voices: [0, 4], every: 2 }); }, { energy: 0.65 });
    S.sec('second drop', 16, () => { dd(); S.fx('cr', 8); rit({ from: 8, v: 0.4 }); S.ln(T, 'd0! - - a0 - - c0 - - b0 - - | d0! - - a3 - - c1 - - . . . | b0! - - - - 4 . 3 . 2 . 0 | a7! - a6 - a4 - d0 - - - . . | c0! - - - 0 2 c0 - - - 3 4 | c1! - - - 1 3 c1 - - - 4 6 | a0! - b0 - a3 - b0 - a4 - . . | l7! . l6 . l4 . d0! - - - - .', { o: -1 }); }, { energy: 1 });
    S.sec('outro', 8, () => { S.fx('cr', 0); rit({ bars: 5 }); S.ch('thr', '0 0 1 0', { v: 0.45, voices: [0, 4] }); S.ln(T, '0 . 2 3 . 4 . 3 2 . 0 . | 0 . 2 3 . 4 . 6 7 . 4 . | 8 . 7 6 . 4 . 3 4 . 2 . | f3 - - f2 - - f0 - - - - . | l0 . . . . l2 . . l3 . . . | l4 . . . . l3 . . l0! . . . | . . . . . . . . . . . . | . . . . . . . . . . . .', { o: 1 }); }, { energy: 0.3 });
    return S;
  },

  // Horrorstep / spooky riddim: music box, plucked strings, organ, stalking riddim triplets. Bb harmonic minor, 145.
  strings() {
    const S = new Song({ id: 'strings', bpm: 145, root: 46, scale: 'harm', leadRv: 0.28, musRv: 0.4, leadDl: 0.12, rvLen: 3, duckDepth: 0.45 });
    kit(S, { k: { f1: 41, dec: 0.3, len: 0.6, drv: 2.2 }, s: { f: 175, dec: 0.18, tail: 0.5, drv: 2 }, rim: { f: 1200 } });
    S.def('box', 'fmv', { ratio: 6.8, idx: 0.9, id: 0.05, dec: 0.9, add: 0.25 }); S.def('piz', 'pluck', { damp: 0.55, dec: 0.985, bright: 0.6, body: 400, r: 0.12 }); S.def('org', 'organ', { bars: [0.8, 1, 0.6, 0.8, 0.5, 0.5], drv: 2.2, leslie: 1.2 }, { sus: true }); S.def('trm', 'va', { voices: 6, det: 14, cut: 3000, trem: 0.7, a: 0.08, s: 0.95, r: 0.3 }, { sus: true }); S.def('chr', 'va', { voices: 7, det: 22, cut: 2200, a: 0.5, r: 1, formant: 'u' }); S.def('sub', 'va', { wave: 'sin', drv: 1.8 });
    S.def('r', 'growl', { A: 'o', B: 'e', rate: 1, shape: 'down', drv: 6, hi: 3000, fm: 0.5, idx: 4, sq: 0.7 }, {}); S.def('t', 'growl', { A: 'u', B: 'i', rate: 1, shape: 'up', drv: 6, hi: 4200, sq: 0.6 }, {}); S.def('m', 'growl', { A: 'a', B: 'u', rate: 3, shape: 'step', drv: 7, ring: 58, sq: 0.6 }, { sus: true }); S.def('w', 'growl', { A: 'i', B: 'a', shape: 'down', bend: 17, bt: 0.16, drv: 5, hi: 6000, sub: 0.1 }, { sus: true });
    const T = { '': 'box', p: 'piz', o: 'org', v: 'trm', r: 'r', t: 't', m: 'm', w: 'w' }, P = '0 0 5 4';
    const A = '0 . 4 . 2 . 4 . 0 . 4 . 3 . 2 . | 1 . 4 . 3 . 4 . 6 - - . 4 . . . | 0 . 4 . 2 . 4 . 7 . 6 . 5 . 4 . | 3 . 2 . 1 . 2 . 0 - - - . . . .', pp = 'p0 . p0 . p4 . p0 . p5 . p4 . p2 . p1 . | p0 . p0 . p4 . p0 . p6 . p5 . p4 . . .';
    S.sec('intro', 8, () => { S.ln('box', A, { o: 2 }); S.ch('chr', P, { v: 0.36, from: 2 }); S.fx('rev', 7, { bars: 1 }); }, { energy: 0.2 });
    S.sec('stalk', 16, () => { S.fx('cr', 0, { v: 0.4 }); S.dr('k', 'x.....x...x.....'); S.dr('s', '........X.......', { rv: 0.25, v: 0.8 }); S.dr('h', 'x...x...x...x.xr', { v: 0.5 }); S.dr('rim', '..x..x....x..x..', { v: 0.5, pan: -0.4 }); S.ln(T, `${pp} | ${pp} | p7 . p6 . p4 . p6 . p7 . p8 . p7 . . . | v9! - - - - - - - v8 - - - - - . . | ${pp}`, { o: 1 }); S.ln('sub', '0 - - . . . 0 - . . 0 - - . . .', { o: -1, pr: P, bus: 'bass' }); S.ch('chr', P, { v: 0.26 }); S.ln('box', A, { o: 2, bus: 'mus', v: 0.25, from: 8 }); }, { energy: 0.5 });
    S.sec('build', 8, () => { S.ln(T, 'o0 - - - o2 - - - o4 - - - o2 - - - | o1 - - - o3 - - - o4 - - - o6 - - - | o2 - - - o4 - - - o7 - - - o4 - - - ', { o: 1, bars: 6 }); S.ln(T, 'p4 . p4 . p5 . p5 . p6 . p6 . p7 . p7 . | o8! - - - o9! - - - . . . . . . . .', { o: 1, from: 6, bars: 2 }); S.dr('k', 'x...x...x...x...', { bars: 4 }); rollTo(S, 's', 4, 0.6); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); S.ch('chr', '0 4', { v: 0.45, every: 2 }); }, { energy: 0.6 });
    const dd = () => { S.fx('imp', 0, { v: 1 }); S.dr('k', 'X.....x....x....|X..x......x.....'); S.dr('s', '........X.......', { rv: 0.18, v: 1.1 }); S.dr('h', 'x.x.x.x.x.x.x.xr', { v: 0.5 }); S.ln('sub', '0 - . 0 - . 0 - . . 0 - . 0 . .', { o: -1, bus: 'bass', v: 0.7 }); S.ch('chr', P, { v: 0.2 }); };
    S.sec('drop', 20, () => { dd(); [0, 8, 16].forEach((b) => S.fx('cr', b)); S.ln(T, 'r0! - . r0 - . r0 - . . t0 - . t0 - . | r0! - . r0 - . r0 - . . m0 - - - . . | r0! - . r0 - . r0 - . . t5 - . t4 - . | w7! - - - . . . . 0 . 4 . 3 . 2 . | t0 . t0 . r0! - - . t0 . t0 . r0 - - . | t1 . t1 . r1! - - . m0 - - - - - . . | r0! - . r0 - . r0 - . . t0 - . t0 - . | o4! - - . o3 - - . o2! - - - . . . .', { o: 0 }); }, { energy: 1 });
    S.sec('breakdown', 12, () => { S.ch('chr', '5 4 0 0', { v: 0.45 }); S.ln(T, 'v7 - - - - - - - v8 - - - v7 - - - | v6 - - - - - - - v4 - - - - - . . | 0 . 4 . 2 . 4 . 0 . 4 . 3 . 2 . | 1 . 4 . 3 . 4 . 6 - - - . . . .', { o: 1 }); S.fx('imp', 0, { v: 0.4 }); S.dr('tom', 'x.......x.......', { m: 34, v: 0.5, rv: 0.4, from: 4 }); }, { energy: 0.2 });
    S.sec('build 2', 8, () => { S.ln(T, 'p0 p0 p0 . p2 p2 p2 . p4 p4 p4 . p2 p2 p2 . | p1 p1 p1 . p3 p3 p3 . p4 p4 p4 . p6 p6 p6 .', { o: 1, bars: 6 }); S.ln('org', '7 . 7 . 7 . 7 . 8 . 8 . 8 . 8 . | 9! - - - 8! - - - . . . . . . . .', { from: 6, bars: 2, o: 1 }); S.dr('k', 'x...x...x...x...', { bars: 5 }); rollTo(S, 's', 4, 0.6); S.fx('rise', 0, { bars: 7.75, v: 0.45 }); S.ch('chr', '0 4', { v: 0.4, every: 2 }); }, { energy: 0.7 });
    S.sec('second drop', 28, () => { dd(); [0, 8, 16, 24].forEach((b) => S.fx('cr', b)); S.ln(T, 'm0! - - - r0 - r0 - t0 - t0 - r0 - . . | m0! - - - r0 - r0 - w7 - - - . . . . | m5! - - - r5 - r5 - t4 - t4 - r4 - . . | p7 p6 p4 . p6 p4 p3 . p4 p3 p2 . p1 . p0 . | r0! - . t0 - . r0 - . t0 - . r0 - . . | r1! - . t1 - . r0 - . m0 - - - - . . | r0! - . t0 - . r5 - . t4 - . r0 - . . | o7! - - . o6 - - . o4! - - - . . . . ', { o: 0, bars: 24 }); S.ln(T, 'v7! - - - - - - - v9 - - - v8 - - - | v7 - - - r0 - r0 - t0 - t0 - r0 - . . | o7! - - - o8 - - - o9! - - - o8 - - - | r0! - . r0 - . r0 - . . m0! - - - . .', { o: 0, from: 24, bars: 4 }); }, { energy: 1 });
    S.sec('outro', 8, () => { S.fx('cr', 0); S.ln('box', `${A} | 0 . . . 4 . . . 2 . . . 4 . . . | 0! . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . . | . . . . . . . . . . . . . . . .`, { o: 2 }); S.ch('chr', P, { v: 0.36 }); S.dr('tom', 'x.......x.......', { m: 34, v: 0.5, rv: 0.4, bars: 5 }); }, { energy: 0.25 });
    return S;
  },
};

export const SONG_IDS = Object.keys(WRITE);
export function compose(id) { const S = WRITE[id](); S.events.sort((a, b) => a.t - b.t); S.kicks = [...new Set(S.kicks)].sort((a, b) => a - b); return S; }

// Render one instrument hit. Drums ignore length, risers and pads use it.
export function bake(def, e) {
  const o = def.opt || {};
  switch (def.kind) {
    case 'tom': return Y.tomDrum(e.m || 45, o);
    case 'hardkick': return Y.hardkick(e.m, o.len, o);
    case 'riser': return Y.riser(e.len, o);
    case 'revcrash': return Y.revcrash(e.len);
    case 'crackle': return Y.crackle(e.len);
    default: return Y.PITCHED[def.kind] ? Y.PITCHED[def.kind](e.m, Math.max(0.03, e.len), o) : Y.DRUMS[def.kind](o);
  }
}
