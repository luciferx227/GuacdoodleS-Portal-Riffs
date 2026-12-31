// Note charts. Two sources:
//   chartFromSong()  - exact, from composed notes (demo tracks)
//   autoChart()      - onset detection on any audio (MP3s, editor)
// Shape: { bpm, offset, sections?, difficulties: { easy|medium|hard|expert: [{ t, lane, len }] } }
// sections: [{ t, name, energy 0..1, drop 0..1 }], drop = how hard the lights and camera hit when it starts

export const DIFFS = ['easy', 'medium', 'hard', 'expert'];
export const DIFF_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard', expert: 'Expert' };
export const DIFF_LANES = { easy: 3, medium: 4, hard: 5, expert: 5 };
const RULES = {
  easy: { lanes: 3, gap: 0.46, chord: 0, sus: 0.62 },
  medium: { lanes: 4, gap: 0.27, chord: 0, sus: 0.5 },
  hard: { lanes: 5, gap: 0.165, chord: 0.55, sus: 0.42 },
  expert: { lanes: 5, gap: 0.098, chord: 1, sus: 0.38 },
};
const r3 = (x) => Math.round(x * 1000) / 1000;

// hits: [{ t, pitch, dur, sus, hit, w }]  w = musical weight 0..1
function buildAll(hits, bpm, offset, barDur) {
  const out = {};
  for (const d of DIFFS) out[d] = build(hits.filter((h) => !h.only || h.only.includes(d)), RULES[d], d, barDur, offset);
  return { bpm, offset: r3(offset), difficulties: out };
}

function build(hits, R, diff, barDur, offset) {
  // 1. thin out: strongest notes claim their space first
  const order = hits.map((h, i) => i).sort((a, b) => hits[b].w - hits[a].w || hits[a].t - hits[b].t);
  const taken = [], ok = new Set();
  const free = (t) => { let lo = 0, hi = taken.length; while (lo < hi) { const m = (lo + hi) >> 1; if (taken[m] < t) lo = m + 1; else hi = m; } return (lo === taken.length || taken[lo] - t >= R.gap - 1e-4) && (lo === 0 || t - taken[lo - 1] >= R.gap - 1e-4) ? lo : -1; };
  for (const i of order) { const p = free(hits[i].t); if (p >= 0) { taken.splice(p, 0, hits[i].t); ok.add(i); } }
  const seq = hits.filter((_, i) => ok.has(i));
  // 2. lanes follow the melody: rank pitches inside two-bar phrases
  const lanes = new Array(seq.length), span = barDur * 2;
  let a = 0;
  while (a < seq.length) {
    const ph = Math.floor((seq[a].t - offset + 1e-3) / span); let b = a;
    while (b < seq.length && Math.floor((seq[b].t - offset + 1e-3) / span) === ph) b++;
    const ps = [...new Set(seq.slice(a, b).map((h) => h.pitch))].sort((x, y) => x - y), n = ps.length;
    for (let i = a; i < b; i++) {
      const k = ps.indexOf(seq[i].pitch);
      // many pitches spread edge to edge; few pitches drift by phrase so the hands move
      if (n >= R.lanes) lanes[i] = Math.round(k * (R.lanes - 1) / (n - 1));
      else { const room = R.lanes - n; lanes[i] = k + ((((ph * 2 + 1) % (room + 1)) + room + 1) % (room + 1)); }
    }
    a = b;
  }
  // long machine-gun runs on one lane step to the neighbour instead
  const maxRun = diff === 'expert' || diff === 'hard' ? 4 : 6;
  for (let i = 0, run = 0; i < seq.length; i++) {
    run = i && lanes[i] === lanes[i - 1] && seq[i].t - seq[i - 1].t < 0.5 ? run + 1 : 1;
    if (run > maxRun) { const dir = lanes[i] === R.lanes - 1 ? -1 : lanes[i] === 0 ? 1 : (Math.round(seq[i].t * 4) % 2 ? 1 : -1); lanes[i] += dir; run = 1; }
  }
  // 3. emit with sustains and chords
  const notes = [];
  for (let i = 0; i < seq.length; i++) {
    const h = seq[i], next = seq[i + 1]?.t ?? h.t + 60; let len = 0;
    if (h.sus && h.dur >= R.sus) { len = Math.min(h.dur, next - h.t - Math.max(0.1, R.gap * 0.7)); if (len < 0.24) len = 0; }
    notes.push({ t: r3(h.t), lane: lanes[i], len: r3(len) });
    if (R.chord && h.hit && (R.chord === 1 || h.w >= 0.62)) {
      const l = lanes[i], other = l >= 3 ? l - 2 : l + 2;
      notes.push({ t: r3(h.t), lane: other, len: r3(len) });
      if (R.chord === 1 && h.big) { const third = [0, 1, 2, 3, 4].find((x) => x !== l && x !== other && Math.abs(x - l) !== 1); if (third !== undefined) notes.push({ t: r3(h.t), lane: third, len: r3(len) }); }
    }
  }
  return notes.sort((x, y) => x.t - y.t || x.lane - y.lane);
}

const metric = (step, spb) => { const s = ((step % spb) + spb) % spb; if (Math.abs(s - Math.round(s)) > 1e-6) return 0.1; if (s === 0) return 0.5; if (s % (spb / 2) === 0) return 0.42; if (s % (spb / 4) === 0) return 0.34; if (s % 2 === 0) return 0.2; return 0.05; };

export function chartFromSong(S) {
  const hits = [], leadT = [], order = Object.keys(S.inst);
  for (const e of S.events) {
    if (!e.chart) continue;
    const def = S.inst[e.inst], o = def.opt || {}, rate = def.kind === 'growl' && !o.hz ? o.rate ?? 1 : 1;
    // different timbres on the same pitch read as different lanes
    const pitch = e.m + (e.timbre ? ((order.indexOf(e.inst) * 5) % 13) * 0.5 : 0), sus = !!def.sus, w = metric(e.step, S.spb) + (e.hit ? 0.3 : 0) + Math.min(0.2, e.dur * 0.25);
    const base = { t: e.t, pitch, dur: e.dur, sus, hit: e.hit, w, big: e.hit && e.step % (S.spb * 8) === 0 };
    leadT.push([e.t, e.t + (sus ? e.dur : 0.05)]);
    if (rate >= 2 && e.dur / rate >= 0.098 && !e.hit) {   // expert plays each wobble; others hold it
      hits.push({ ...base, only: ['easy', 'medium', 'hard'] });
      for (let k = 0; k < Math.floor(rate); k++) hits.push({ ...base, t: e.t + k * e.dur / rate, dur: 0.1, sus: false, w: k ? 0.1 : w, pitch: pitch + (k % 2 ? 0.25 : 0), only: ['expert'] });
    } else hits.push(base);
  }
  // Fill holes with drum accents the player can hear, on the two hardest levels only.
  const drumPitch = { k: 20, hk: 20, jk: 20, tom: 34, s: 90, c: 92, rim: 80 };
  leadT.sort((x, y) => x[0] - y[0]); let j = 0;
  for (const e of S.events) {
    if (e.bus !== 'drums' || drumPitch[e.inst] === undefined || e.v < 0.4) continue;
    while (j < leadT.length - 1 && leadT[j + 1][0] < e.t - 1e-4) j++;
    const near = leadT.slice(Math.max(0, j - 2), j + 3);
    if (!near.every(([x, y]) => e.t > y + 0.09 || e.t < x - 0.09)) continue;
    const back = e.inst === 's' || e.inst === 'c';
    hits.push({ t: e.t, pitch: drumPitch[e.inst], dur: 0.1, sus: false, hit: false, w: back ? 0.16 : 0.08, only: back || e.inst === 'tom' ? ['hard', 'expert'] : ['expert'] });
  }
  hits.sort((x, y) => x.t - y.t);
  return buildAll(hits, S.bpm, 0, S.barDur);
}

/* ------------------------------------------------------------------ analysis */

const tick = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
const HOP = 512, WIN = 1024;
// band edges in Hz: kick, bass, low-mid, mid, high-mid, air
const BANDS = [[30, 110], [110, 300], [300, 800], [800, 2200], [2200, 5500], [5500, 14000]];

function fftPlan(n) {
  const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2), rev = new Uint32Array(n), bits = Math.log2(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
  return (re, im) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let s = 2; s <= n; s <<= 1) {
      const h = s >> 1, st = n / s;
      for (let i = 0; i < n; i += s) for (let k = 0; k < h; k++) { const c = cos[k * st], d = sin[k * st], a = i + k, b = a + h, x = re[b] * c + im[b] * d, y = im[b] * c - re[b] * d; re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y; }
    }
  };
}

// Spectral features for a buffer between t0 and t1 seconds. Frame f is centred on t0 + f * dt.
export async function analyse(buffer, { t0 = 0, t1 = buffer.duration, onProgress = () => {} } = {}) {
  const sr = buffer.sampleRate, L = buffer.getChannelData(0), R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  const i0 = Math.floor(t0 * sr), i1 = Math.min(L.length, Math.floor(t1 * sr)), F = Math.max(1, Math.floor((i1 - i0) / HOP));
  const fft = fftPlan(WIN), win = new Float32Array(WIN), re = new Float32Array(WIN), im = new Float32Array(WIN), H = WIN / 2;
  for (let i = 0; i < WIN; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WIN);
  const prev = new Float32Array(H), flux = BANDS.map(() => new Float32Array(F)), energy = BANDS.map(() => new Float32Array(F)), cent = new Float32Array(F);
  const bandOf = new Int8Array(H).fill(-1); for (let k = 1; k < H; k++) { const f = k * sr / WIN; BANDS.forEach(([a, b], i) => { if (f >= a && f < b) bandOf[k] = i; }); }
  let last = performance.now();
  for (let f = 0; f < F; f++) {
    const at = i0 + f * HOP - H;
    for (let i = 0; i < WIN; i++) { const j = at + i; re[i] = j >= 0 && j < L.length ? (L[j] + R[j]) * 0.5 * win[i] : 0; im[i] = 0; }
    fft(re, im); let cs = 0, cw = 0;
    for (let k = 1; k < H; k++) {
      const m = Math.log1p(1.5 * Math.sqrt(re[k] * re[k] + im[k] * im[k])), d = m - prev[k], b = bandOf[k]; prev[k] = m;
      if (b < 0) continue; energy[b][f] += m; if (d > 0) { flux[b][f] += d; if (b > 0 && b < 5) { cs += d * Math.log2(k); cw += d; } }
    }
    cent[f] = cw > 0 ? cs / cw : 0;
    if ((f & 63) === 0 && performance.now() - last > 14) { onProgress(f / F); await tick(); last = performance.now(); }
  }
  for (const set of [flux, energy]) set.forEach((x, b) => { const n = Math.max(1, (BANDS[b][1] - BANDS[b][0]) / (sr / WIN)); for (let i = 0; i < F; i++) x[i] /= n; });
  return { flux, energy, cent, F, dt: HOP / sr, t0 };
}

function novelty(A) {
  const w = [1.6, 1, 0.8, 0.9, 0.8, 0.6], n = new Float32Array(A.F);
  A.flux.forEach((x, b) => { let mx = 1e-6; for (const v of x) if (v > mx) mx = v; for (let i = 0; i < A.F; i++) n[i] += w[b] * x[i] / mx; });
  const out = new Float32Array(A.F), R = Math.round(0.35 / A.dt); let s = 0;
  for (let i = 0; i < A.F + R; i++) { if (i < A.F) s += n[i]; if (i - 2 * R - 1 >= 0) s -= n[i - 2 * R - 1]; const c = i - R; if (c >= 0) out[c] = Math.max(0, n[c] - s / (2 * R + 1)); }
  return out;
}

// Tempo by comb-scoring candidate periods, then phase by the best-aligned grid.
export function detectBeat(A) {
  const n = novelty(A), at = (x) => { const i = Math.floor(x); return i < 0 || i + 1 >= A.F ? 0 : n[i] + (n[i + 1] - n[i]) * (x - i); };
  const ac = (lag) => { let s = 0; for (let i = 0; i + lag + 1 < A.F; i++) s += n[i] * at(i + lag); return s / Math.max(1, A.F - lag); };
  let best = { s: -1, bpm: 120 }; const e0 = ac(0.0001) || 1;
  const comb = (bpm) => { const p = 60 / bpm / A.dt; return (ac(p) + 0.8 * ac(p * 2) + 0.7 * ac(p * 4) + 0.35 * ac(p / 2)) / e0 * Math.exp(-0.5 * (Math.log2(bpm / 132) / 0.75) ** 2); };
  for (let bpm = 70; bpm <= 182; bpm += 0.5) { const s = comb(bpm); if (s > best.s) best = { s, bpm }; }
  // refine: fold the whole song onto half a beat; the sharpest pile-up pins the tempo
  const score = (bpm) => {
    const p = 60 / bpm / A.dt / 2, K = 24, bins = new Float32Array(K); for (let i = 0; i < A.F; i++) if (n[i] > 0) bins[Math.floor(((i / p) % 1) * K) % K] += n[i];
    let m = 0; bins.forEach((v, i) => { const q = v + 0.5 * (bins[(i + 1) % K] + bins[(i + K - 1) % K]); if (q > m) m = q; }); return m;
  };
  const refine = (bpm) => { for (const [r, st] of [[0.8, 0.04], [0.05, 0.005]]) { const c = bpm; let top = -1; for (let b = c - r; b <= c + r; b += st) { const s = score(b); if (s > top) { top = s; bpm = b; } } } return bpm; };
  // A comb also fires at 2/3, 3/2, half and double tempo. Keep the one whose sixteenth grid the attacks really sit on.
  const on = []; for (let i = 2; i < A.F - 2; i++) if (n[i] > 0.12 && n[i] >= n[i - 1] && n[i] > n[i + 1] && n[i] >= n[i - 2] && n[i] > n[i + 2]) on.push(i + 0.5 * (n[i - 1] - n[i + 1]) / (n[i - 1] - 2 * n[i] + n[i + 1] || 1));
  const fit = (b) => { const w = 2 * Math.PI / (60 / b / A.dt / 4); let c = 0, s = 0, t = 0; for (const x of on) { const v = n[Math.round(x)] || 0.1; c += v * Math.cos(w * x); s += v * Math.sin(w * x); t += v; } return Math.hypot(c, s) / (t || 1); };
  let bpm = refine(best.bpm), top = 0; const first = bpm;
  for (const k of [1, 1.5, 2 / 3, 4 / 3, 0.75, 2, 0.5]) { const g = first * k; if (g < 70 || g > 182) continue; const b = k === 1 ? first : refine(g), v = Math.max(comb(b), comb(b + 0.3), comb(b - 0.3)) / best.s * (0.12 + fit(b)) * (k === 1 ? 1.08 : 1); if (v > top) { top = v; bpm = b; } }
  const whole = Math.round(bpm); if (Math.abs(bpm - whole) < 0.08 && score(whole) > score(bpm) * 0.95) bpm = whole; else bpm = Math.round(bpm * 100) / 100;
  // phase: which offset within one beat catches the most low end
  const p = 60 / bpm / A.dt, low = A.flux[0]; let off = 0, bs = -1, mx = 1e-6, mn = 1e-6; for (const v of low) if (v > mx) mx = v; for (const v of n) if (v > mn) mn = v;
  for (let o = 0; o < p; o += 0.25) { let s = 0; for (let x = o; x < A.F - 1; x += p) { const i = Math.floor(x), f = x - i; s += (low[i] * (1 - f) + low[i + 1] * f) / mx * 1.5 + (n[i] * (1 - f) + n[i + 1] * f) / mn; } if (s > bs) { bs = s; off = o; } }
  const beat = 60 / bpm; let o = A.t0 + (off + LAG) * A.dt; o = ((o % beat) + beat) % beat; if (beat - o < 0.03) o -= beat;
  return { bpm, offset: r3(o) };
}
// How far the flux peak sits from the true attack, in hops (measured against the demo tracks).
const LAG = 0;

export async function autoChart(buffer, { bpm, offset, t0 = 0, t1 = buffer.duration, onProgress = () => {} } = {}) {
  const A = await analyse(buffer, { t0, t1, onProgress: (p) => onProgress(p * 0.85) });
  if (!bpm) { const d = detectBeat(A); bpm = d.bpm; offset ??= d.offset; }
  offset ??= 0;
  const beat = 60 / bpm, n = novelty(A), W = Math.round(1.5 / A.dt);
  const avg = new Float32Array(A.F); let run = 0; for (let i = 0; i < A.F + W; i++) { if (i < A.F) run += n[i]; if (i - 2 * W - 1 >= 0) run -= n[i - 2 * W - 1]; if (i - W >= 0) avg[i - W] = run / (2 * W + 1); }
  const peaks = [];
  for (let i = 3; i < A.F - 3; i++) {
    if (n[i] < avg[i] * 1.35 + 0.02) continue; let mx = true; for (let k = 1; k <= 3; k++) if (n[i - k] > n[i] || n[i + k] >= n[i]) mx = false;
    if (mx) peaks.push({ i, s: n[i] / (avg[i] + 0.03) });
  }
  // snap to 16ths, or to 12ths when the music has a triplet feel
  const err = (g) => peaks.reduce((s, p) => { const x = (A.t0 + (p.i + LAG) * A.dt - offset) / g; return s + Math.abs(x - Math.round(x)); }, 0) / Math.max(1, peaks.length);
  const trip = err(beat / 3) < err(beat / 4) * 0.7, grid = trip ? beat / 3 : beat / 4, spb = trip ? 12 : 16;
  const slots = new Map();
  for (const p of peaks) { const t = A.t0 + (p.i + LAG) * A.dt, k = Math.round((t - offset) / grid), q = slots.get(k); if (!q || q.s < p.s) slots.set(k, p); }
  const S = [...slots.values()].map((p) => p.s).sort((a, b) => a - b), pct = (f) => S[Math.floor(S.length * f)] ?? 1, hiS = pct(0.93), mdS = pct(0.5), bigS = pct(0.985);
  const hits = [];
  for (const [k, p] of [...slots].sort((a, b) => a[0] - b[0])) {
    const t = offset + k * grid; if (t < Math.max(0, t0 + (t0 > 0 ? 0.8 : 0)) || t > t1 - 1.2) continue;
    // held sound: tonal energy stays up after the attack
    const E = (i) => A.energy[1][i] + A.energy[2][i] + A.energy[3][i]; let peak = 0; for (let j = p.i; j < Math.min(A.F, p.i + 5); j++) peak = Math.max(peak, E(j));
    let j = p.i + 4; while (j < A.F && E(j) > peak * 0.78 && (j - p.i) * A.dt < 3) j++; const dur = Math.round((j - p.i) * A.dt / grid) * grid;
    let c = 0, w = 0; for (let q = Math.max(0, p.i - 1); q <= Math.min(A.F - 1, p.i + 2); q++) { c += A.cent[q]; w++; }
    hits.push({ t, pitch: Math.round(c / w * 5) / 5, dur, sus: dur > 0.3, hit: p.s >= hiS, big: p.s >= bigS, w: metric(k, spb) + Math.min(0.4, 0.2 * p.s / mdS) });
  }
  // breathing room: thin the last beat of every four-bar phrase
  const bar = beat * 4, kept = hits.filter((h) => { const ph = (((h.t - offset) / (bar * 4)) % 1 + 1) % 1; return !(ph > 0.945 && h.w < 0.55); });
  // each level gets its own share of the strongest notes, a little more in busy bars and less in calm ones
  const span = bar * 2, wins = new Map(); for (const h of kept) { const k = Math.floor((h.t - offset + 1e-3) / span); (wins.get(k) ?? wins.set(k, []).get(k)).push(h); }
  const mean = kept.length / Math.max(1, wins.size);
  for (const list of wins.values()) { const busy = Math.max(0.6, Math.min(1.3, list.length / mean)), lim = [1.3, 2, 2.7, 3.9].map((x) => x * span * busy); list.sort((a, b) => b.w - a.w).forEach((h, r) => { h.only = DIFFS.filter((_, i) => r < lim[i]); }); }
  onProgress(1);
  return { ...buildAll(kept, bpm, offset, bar), auto: true };
}

// Two thumbs cannot play sixteenth runs. On touch screens the notes between the main ones step aside.
export function forThumbs(list, { bpm, offset }, gap = 0.19) {
  const at = new Map(); for (const n of list) (at.get(n.t) ?? at.set(n.t, []).get(n.t)).push(n);
  const six = 15 / bpm, rank = (t) => { const s = Math.round((t - offset) / six); return s % 4 === 0 ? 0 : s % 2 === 0 ? 1 : 2; }, kept = [];
  for (const t of [...at.keys()].sort((a, b) => at.get(b).length - at.get(a).length || rank(a) - rank(b) || a - b)) if (!kept.some((k) => Math.abs(k - t) < gap)) kept.push(t);
  return kept.sort((a, b) => a - b).flatMap((t) => at.get(t));
}
export function validateChart(c) {
  if (!c || typeof c.bpm !== 'number' || !c.difficulties) return null;
  const out = { bpm: c.bpm, offset: +c.offset || 0, difficulties: {} };
  for (const d of DIFFS) out.difficulties[d] = (c.difficulties[d] || []).filter((n) => Number.isFinite(n.t) && n.lane >= 0 && n.lane <= 4).map((n) => ({ t: +n.t, lane: n.lane | 0, len: Math.max(0, +n.len || 0) })).sort((a, b) => a.t - b.t || a.lane - b.lane);
  if (Array.isArray(c.sections)) out.sections = c.sections.filter((s) => Number.isFinite(s.t)).map((s) => ({ t: s.t, name: String(s.name ?? ''), energy: Math.max(0, Math.min(1, +s.energy || 0)), drop: Math.max(0, Math.min(1, +s.drop || 0)) })).sort((a, b) => a.t - b.t);
  return DIFFS.some((d) => out.difficulties[d].length) ? out : null;
}

/* ---------- cache for generated MP3 charts ---------- */
const CK = 'gd.chart.';
export const cacheChart = (key, c) => { try { localStorage.setItem(CK + key, JSON.stringify({ b: c.bpm, o: c.offset, d: DIFFS.map((d) => c.difficulties[d].map((n) => [n.t, n.lane, n.len])) })); } catch { /* storage full: it is regenerated next time */ } };
export const cachedChart = (key) => { try { const c = JSON.parse(localStorage.getItem(CK + key)); return c && { bpm: c.b, offset: c.o, difficulties: Object.fromEntries(DIFFS.map((d, i) => [d, c.d[i].map(([t, lane, len]) => ({ t, lane, len }))])) }; } catch { return null; } };
