// Sample-level synthesis. Every instrument is a pure function that returns a
// Float32Array (mono) or [left, right]. render.js bakes these into AudioBuffers
// and arranges them in an OfflineAudioContext.

let SR = 44100;
export const setSampleRate = (v) => { SR = v; };
const TAU = Math.PI * 2;
export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const buf = (sec) => new Float32Array(Math.max(32, Math.ceil(sec * SR)));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

// Even loudness between instruments: loudest 40 ms window hits `target` RMS.
function norm(chans, target = 0.25, peak = 0.98) {
  const list = Array.isArray(chans) ? chans : [chans];
  const n = list[0].length, win = Math.max(64, Math.floor(SR * 0.04));
  let best = 1e-9, pk = 1e-9;
  for (let i = 0; i < n; i += win) {
    let s = 0;
    const e = Math.min(n, i + win);
    for (const c of list) for (let j = i; j < e; j++) { const v = c[j]; s += v * v; const a = v < 0 ? -v : v; if (a > pk) pk = a; }
    s /= win * list.length;
    if (s > best) best = s;
  }
  const g = Math.min(target / Math.sqrt(best), peak / pk);
  for (const c of list) for (let i = 0; i < n; i++) c[i] *= g;
  return chans;
}
function fadeEnds(b, inS = 0.0008, outS = 0.004) {
  const a = Math.floor(inS * SR), z = Math.floor(outS * SR), n = b.length;
  for (let i = 0; i < a && i < n; i++) b[i] *= i / a;
  for (let i = 0; i < z && i < n; i++) b[n - 1 - i] *= i / z;
  return b;
}
function polyblep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}
// TPT state variable filter, run in place. fc may be a function of sample time.
function svf(b, fc, q = 0.8, mode = 'lp') {
  let i1 = 0, i2 = 0, a1 = 0, a2 = 0, a3 = 0;
  const k = 1 / q, dyn = typeof fc === 'function';
  const set = (f) => { const g = Math.tan(Math.PI * clamp(f, 20, SR * 0.45) / SR); a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2; };
  if (!dyn) set(fc);
  for (let i = 0, n = b.length; i < n; i++) {
    if (dyn && (i & 15) === 0) set(fc(i / SR));
    const x = b[i], v3 = x - i2, v1 = a1 * i1 + a2 * v3, v2 = i2 + a2 * i1 + a3 * v3;
    i1 = 2 * v1 - i1; i2 = 2 * v2 - i2;
    b[i] = mode === 'lp' ? v2 : mode === 'bp' ? v1 * k : x - k * v1 - v2;
  }
  return b;
}
const drive = (b, g) => { for (let i = 0; i < b.length; i++) b[i] = Math.tanh(b[i] * g); return b; };
const crush = (b, hold, levels) => {
  let v = 0;
  for (let i = 0; i < b.length; i++) { if (i % hold === 0) v = Math.round(b[i] * levels) / levels; b[i] = v; }
  return b;
};
const mixIn = (a, b, g = 1) => { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) a[i] += b[i] * g; return a; };
function noiseBuf(sec, seed = 1) { const b = buf(sec), r = rng(seed); for (let i = 0; i < b.length; i++) b[i] = r() * 2 - 1; return b; }
const expEnv = (b, d, a = 0) => { for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] *= (t < a ? t / a : Math.exp(-(t - a) / d)); } return b; };

function adsr(t, len, a, d, s, r) {
  let v;
  const at = Math.min(t, len);
  if (at < a) v = at / a; else if (at < a + d) v = 1 - (1 - s) * (at - a) / d; else v = s;
  if (t > len) v *= Math.max(0, 1 - (t - len) / r);
  return v;
}

/* ---------- pitched voices ---------- */

// General subtractive voice.
export function va(m, len, o = {}) {
  const { wave = 'saw', voices = 1, det = 12, a = 0.004, d = 0.2, s = 0.7, r = 0.08, cut = 6000, fe = 0, fd = 0.2, fa = 0, q = 0.8,
    drv = 0, vr = 5.4, vd = 0, vdel = 0.15, glide = 0, gt = 0.06, pw = 0.5, sub = 0, nz = 0, hp = 0, width = 0.8, formant = null, trem = 0, seed = 7 } = o;
  const total = len + r, st = voices > 1 && width > 0, f0 = mtof(m), R = rng(seed + Math.round(m) * 13);
  const L = buf(total), Rr = st ? buf(total) : null, n = L.length;
  for (let v = 0; v < voices; v++) {
    const sp = voices > 1 ? (v / (voices - 1)) * 2 - 1 : 0;
    const ratio = Math.pow(2, (sp * det) / 1200), pan = sp * width * (v % 2 ? -1 : 1);
    const gl = Math.SQRT1_2 * Math.sqrt(1 - pan) , gr = Math.SQRT1_2 * Math.sqrt(1 + pan);
    let ph = voices > 1 ? R() : 0, inc = 0;
    for (let i = 0; i < n; i++) {
      if ((i & 31) === 0) {
        const t = i / SR;
        let semi = glide ? glide * Math.exp(-t / gt) : 0;
        if (vd && t > vdel) semi += vd * Math.min(1, (t - vdel) * 5) * Math.sin(TAU * vr * t);
        inc = f0 * ratio * Math.pow(2, semi / 12) / SR;
      }
      ph += inc; if (ph >= 1) ph -= 1;
      let x;
      if (wave === 'saw') x = 2 * ph - 1 - polyblep(ph, inc);
      else if (wave === 'sin') x = Math.sin(TAU * ph);
      else if (wave === 'tri') x = 4 * Math.abs(ph - 0.5) - 1;
      else { x = (ph < pw ? 1 : -1) + polyblep(ph, inc) - polyblep((ph + 1 - pw) % 1, inc); }
      if (st) { L[i] += x * gl; Rr[i] += x * gr; } else L[i] += x;
    }
  }
  const chans = st ? [L, Rr] : [L];
  if (sub) { let ph = 0; const inc = f0 / 2 / SR; for (let i = 0; i < n; i++) { ph += inc; const x = Math.sin(TAU * ph) * sub * Math.sqrt(voices); for (const c of chans) c[i] += x; } }
  if (nz) { const z = noiseBuf(total, 99); for (const c of chans) mixIn(c, z, nz * Math.sqrt(voices)); }
  for (const c of chans) {
    if (formant) formantFilter(c, formant, formant, () => 0);
    svf(c, (t) => cut * Math.pow(2, fe * (fa && t < fa ? t / fa : Math.exp(-(t - fa) / fd))), q);
    if (hp) svf(c, hp, 0.7, 'hp');
    if (drv) drive(c, drv);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      c[i] *= adsr(t, len, a, d, s, r) * (trem ? 1 - trem * (0.5 + 0.5 * Math.sin(TAU * 5.5 * t)) : 1);
    }
  }
  return norm(st ? chans : L);
}

const VOW = { a: [730, 1090, 2440], e: [530, 1840, 2480], i: [290, 2290, 3010], o: [500, 840, 2410], u: [310, 870, 2240], x: [900, 2700, 4800] };
function formantFilter(b, A, B, mod) {
  const dry = b.slice(), out = new Float32Array(b.length);
  for (let k = 0; k < 3; k++) {
    const c = dry.slice();
    svf(c, (t) => lerp(VOW[A][k], VOW[B][k], mod(t)), 5 - k, 'bp');
    mixIn(out, c, [1, 0.85, 0.5][k]);
  }
  for (let i = 0; i < b.length; i++) b[i] = out[i] + dry[i] * 0.12;
}
const LFO = {
  sine: (p) => 0.5 - 0.5 * Math.cos(TAU * p),
  tri: (p) => 1 - Math.abs((p % 1) * 2 - 1),
  down: (p) => 1 - (p % 1),
  up: (p) => p % 1,
  step: (p) => [1, 0.25, 0.7, 0.1, 0.9, 0.4, 0.6, 0][Math.floor((p % 1) * 8)],
  gate: (p) => ((p % 1) < 0.55 ? 1 : 0.05),
};
// Bass-music talking bass. rate = LFO cycles across the note, or hz for fixed speed.
export function growl(m, len, o = {}) {
  const { rate = 1, hz = 0, shape = 'sine', A = 'o', B = 'a', fm = 1, idx = 3, drv = 4, lo = 180, hi = 3800, sub = 0.5, bend = 0, bt = 0.08, ring = 0, cr = 0, amp = 0, sq = 0.3, r = 0.02, q = 1.4 } = o;
  const f0 = mtof(m), b = buf(len + r), S = buf(len + r), n = b.length;
  const lf = LFO[shape], mod = (t) => lf(hz ? t * hz : Math.min(t / len, 0.9999) * rate);
  let ph = 0, pm = 0, ps = 0, pr = 0, md = 0, inc = 0;
  for (let i = 0; i < n; i++) {
    if ((i & 15) === 0) { const t = i / SR; md = mod(t); inc = f0 * Math.pow(2, (bend * Math.exp(-t / bt)) / 12) / SR; }
    pm += inc * fm; ps += inc; pr += ring / SR;
    const mo = Math.sin(TAU * pm) * idx * (0.2 + 0.8 * md) * 0.16;
    ph += inc; if (ph >= 1) ph -= 1;
    let p = ph + mo; p -= Math.floor(p);
    let x = (2 * p - 1) * (1 - sq) + (p < 0.5 ? sq : -sq);
    if (ring) x *= 0.45 + 0.55 * Math.sin(TAU * pr);
    b[i] = x;
    S[i] = Math.sin(TAU * ps);
  }
  svf(b, (t) => lo * Math.pow(hi / lo, mod(t)), q);
  drive(b, drv);
  if (cr) crush(b, cr, 24);
  formantFilter(b, A, B, mod);
  svf(b, 90, 0.7, 'hp');
  drive(b, drv * 0.7);
  svf(b, 9000, 0.7);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    b[i] = (b[i] * (amp ? 1 - amp * (1 - mod(t)) : 1) + S[i] * sub) * adsr(t, len, 0.003, 0.05, 0.92, r);
  }
  return norm(b, 0.3);
}

// Karplus-Strong string.
function ks(m, total, o = {}) {
  const { damp = 0.5, dec = 0.996, bright = 0.6, pick = 0.2, seed = 3 } = o;
  const f = mtof(m), P = SR / f - damp, N = Math.floor(P), frac = P - N, b = buf(total), R = rng(seed);
  const line = new Float32Array(N + 2);
  let lp = 0;
  for (let i = 0; i < N; i++) { lp += ((R() * 2 - 1) - lp) * bright; line[i] = lp; }
  const pk = Math.floor(N * pick), src = line.slice();
  for (let i = 0; i < N; i++) line[i] -= src[(i - pk + N) % N] * 0.7;
  const L = N + 2; let w = N, last = 0; const g = Math.pow(dec, 220 / f);
  for (let i = 0; i < b.length; i++) {
    const a = line[(w - N + L) % L], c = line[(w - N - 1 + L * 2) % L], y = a * (1 - frac) + c * frac;
    const z = (y * (1 - damp) + last * damp) * g; last = y;
    line[w % L] = z; w = (w + 1) % L; b[i] = y;
  }
  return b;
}
export function pluck(m, len, o = {}) {
  const { r = 0.25, body = 0, cut = 0, drv = 0 } = o;
  const total = len + r, b = ks(m, total, o);
  if (body) mixIn(b, svf(b.slice(), body, 3, 'bp'), 0.8);
  if (cut) svf(b, cut, 0.8);
  if (drv) drive(norm(b), drv);
  for (let i = 0; i < b.length; i++) { const t = i / SR; if (t > len) b[i] *= Math.max(0, 1 - (t - len) / r); }
  return norm(fadeEnds(b), 0.24);
}
// Distorted guitar. Power chord by default.
export function guitar(m, len, o = {}) {
  const { iv = [0, 7, 12], mute = false, gain = 9, cut = 4600, vib = 0 } = o;
  const total = len + 0.05;
  const make = (seed) => {
    const b = buf(total);
    for (let k = 0; k < iv.length; k++) mixIn(b, ks(m + iv[k], total, { damp: mute ? 0.62 : 0.4, dec: mute ? 0.955 : 0.9994, bright: 0.75, pick: 0.13, seed: seed + k * 7 }), 1 / iv.length);
    norm(b, 0.3); svf(b, 120, 0.7, 'hp'); drive(b, gain);
    svf(b, cut, 1.1); svf(b, cut * 1.3, 0.7); svf(b, 85, 0.7, 'hp');
    for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] *= (mute ? Math.exp(-t / 0.1) : 1) * (t > len ? Math.max(0, 1 - (t - len) / 0.05) : 1) * (vib ? 1 + 0.05 * Math.sin(TAU * 5 * t) : 1); }
    return fadeEnds(b);
  };
  return norm([make(3), make(41)], 0.25);
}
// Two-operator FM: bells, electric pianos, mallets.
export function fmv(m, len, o = {}) {
  const { ratio = 3.5, idx = 3, id = 0.4, dec = 0.8, a = 0.002, r = 0.3, tine = 0, trem = 0, add = 0, hold = false } = o;
  const f = mtof(m), b = buf(len + r); let p1 = 0, p2 = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR; p1 += f / SR; p2 += f * ratio / SR;
    let x = Math.sin(TAU * p1 + idx * Math.exp(-t / id) * Math.sin(TAU * p2));
    if (tine) x += tine * Math.exp(-t / 0.06) * Math.sin(TAU * p1 * 14);
    if (add) x += add * Math.exp(-t / (dec * 0.4)) * Math.sin(TAU * p1 * 4.02);
    const e = (t < a ? t / a : hold ? 0.55 + 0.45 * Math.exp(-(t - a) / dec) : Math.exp(-(t - a) / dec)) * (t > len ? Math.max(0, 1 - (t - len) / r) : 1);
    b[i] = x * e * (trem ? 1 - trem * (0.5 + 0.5 * Math.sin(TAU * 4.6 * t)) : 1);
  }
  return norm(fadeEnds(b), 0.24);
}
export function organ(m, len, o = {}) {
  const { bars = [0.6, 1, 0.5, 0.7, 0.2, 0.35], mult = [0.5, 1, 1.5, 2, 3, 4], drv = 1.2, r = 0.08, leslie = 6, a = 0.006 } = o;
  const f = mtof(m), L = buf(len + r), R = buf(len + r);
  for (let i = 0; i < L.length; i++) {
    const t = i / SR; let x = 0;
    for (let k = 0; k < bars.length; k++) x += bars[k] * Math.sin(TAU * f * mult[k] * t + k);
    const e = adsr(t, len, a, 0.05, 0.9, r), w = 0.18 * Math.sin(TAU * leslie * t);
    x = Math.tanh(x * drv * 0.4); L[i] = x * e * (1 + w); R[i] = x * e * (1 - w);
  }
  return norm([L, R]);
}
// Console-style pulse. arp = semitone cycle at 50 Hz-ish.
export function chip(m, len, o = {}) {
  const { pw = 0.25, arp = null, arpHz = 40, vd = 0, slide = 0, dec = 0, r = 0.01, wave = 'pulse' } = o;
  const b = buf(len + r), f0 = mtof(m); let ph = 0, inc = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR;
    if ((i & 31) === 0) {
      let s = arp ? arp[Math.floor(t * arpHz) % arp.length] : 0;
      s += slide * Math.exp(-t / 0.04) + (vd && t > 0.18 ? vd * Math.sin(TAU * 6 * t) : 0);
      inc = f0 * Math.pow(2, s / 12) / SR;
    }
    ph += inc; if (ph >= 1) ph -= 1;
    let x = wave === 'tri' ? Math.round((4 * Math.abs(ph - 0.5) - 1) * 7.5) / 7.5 : (ph < pw ? 1 : -1) + polyblep(ph, inc) - polyblep((ph + 1 - pw) % 1, inc);
    const e = Math.ceil(15 * (dec ? Math.exp(-t / dec) : 1)) / 15;
    b[i] = x * e * (t > len ? Math.max(0, 1 - (t - len) / r) : 1);
  }
  return norm(fadeEnds(b, 0.0005, 0.002), 0.22);
}
export function flute(m, len, o = {}) {
  const { breath = 0.12, r = 0.12, a = 0.05, vd = 0.25, h2 = 0.25 } = o;
  const f = mtof(m), b = buf(len + r), z = svf(noiseBuf(len + r, 5), f * 2, 3, 'bp'); let ph = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR; ph += f * Math.pow(2, (vd * Math.min(1, t * 2.5) * Math.sin(TAU * 5.2 * t) - 0.8 * Math.exp(-t / 0.02)) / 12) / SR;
    b[i] = (Math.sin(TAU * ph) + h2 * Math.sin(2 * TAU * ph) + 0.08 * Math.sin(3 * TAU * ph) + z[i] * breath * (1 + 5 * Math.exp(-t / 0.03))) * adsr(t, len, a, 0.1, 0.85, r);
  }
  return norm(b, 0.22);
}

/* ---------- drums ---------- */

export function kick(o = {}) {
  const { f0 = 180, f1 = 48, pd = 0.035, dec = 0.22, click = 0.4, drv = 1.6, len = 0.5 } = o;
  const b = buf(len); let ph = 0; const z = noiseBuf(0.012, 4);
  for (let i = 0; i < b.length; i++) {
    const t = i / SR; ph += (f1 + (f0 - f1) * Math.exp(-t / pd)) / SR;
    b[i] = Math.sin(TAU * ph) * Math.exp(-t / dec) + (i < z.length ? z[i] * click * (1 - i / z.length) : 0);
  }
  return norm(fadeEnds(drive(b, drv)), 0.5);
}
// Hardstyle kick: tuned, heavily distorted tail.
export function hardkick(m, len = 0.38, o = {}) {
  const { drv = 9, rev = false } = o; const f1 = mtof(m), b = buf(len); let ph = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR; ph += (f1 + 420 * Math.exp(-t / 0.016) + 60 * Math.exp(-t / 0.05)) / SR;
    b[i] = Math.sin(TAU * ph) * (0.35 + Math.exp(-t / 0.2));
  }
  drive(b, drv); const mid = svf(b.slice(), (t) => 900 + 1600 * Math.exp(-t / 0.05), 1.6, 'bp');
  svf(b, 260, 0.9); mixIn(b, mid, 0.8); drive(b, 1.8);
  for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] *= t < 0.03 ? 1 : Math.exp(-(t - 0.03) / (len * 0.7)); }
  if (rev) b.reverse();
  return norm(fadeEnds(b, 0.0005, 0.012), 0.5);
}
export function snare(o = {}) {
  const { f = 190, tone = 0.7, dec = 0.13, nz = 0.9, hp = 1200, drv = 1.5, len = 0.45, tail = 0, pd = 0.02 } = o;
  const b = buf(len), z = svf(noiseBuf(len, 21), hp, 0.8, 'hp'); let ph = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR; ph += f * (1 + 0.9 * Math.exp(-t / pd)) / SR;
    b[i] = tone * Math.sin(TAU * ph) * Math.exp(-t / (dec * 0.7)) + nz * z[i] * (Math.exp(-t / dec) + tail * Math.exp(-t / 0.22)) * 0.6;
  }
  return norm(fadeEnds(drive(b, drv)), 0.38);
}
export function clap(o = {}) {
  const { len = 0.4, dec = 0.11, f = 1500 } = o; const b = svf(noiseBuf(len, 33), f, 1.1, 'bp');
  for (let i = 0; i < b.length; i++) { const t = i / SR; const h = t < 0.03 ? 0.7 * Math.exp(-((t % 0.0105)) / 0.003) : Math.exp(-(t - 0.03) / dec); b[i] *= h; }
  return norm(fadeEnds(drive(b, 3)), 0.32);
}
export function hat(o = {}) {
  const { len = 0.09, dec = 0.025, hp = 7500, metal = 0.5, seed = 8 } = o; const b = noiseBuf(len, seed);
  for (let i = 0; i < b.length; i++) { const t = i / SR; let x = 0; for (const f of [2030, 3170, 4110, 5390, 6460, 8280]) x += Math.sign(Math.sin(TAU * f * 1.31 * t)); b[i] = b[i] * (1 - metal) + x / 6 * metal; }
  svf(b, hp, 0.9, 'hp'); expEnv(b, dec);
  return norm(fadeEnds(b, 0.0003), 0.16);
}
export function crash(o = {}) {
  const { len = 2, dec = 0.6, hp = 3800 } = o; const mk = (s) => { const b = noiseBuf(len, s); for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] = b[i] * 0.6 + 0.4 * Math.sin(TAU * 5170 * t + 4 * Math.sin(TAU * 3391 * t)); } svf(b, hp, 0.7, 'hp'); return fadeEnds(expEnv(b, dec, 0.002), 0.0003, 0.05); };
  return norm([mk(12), mk(77)], 0.2);
}
export function tom(m = 45, o = {}) {
  const { dec = 0.2, bend = 7, nz = 0.1, len = 0.6, drv = 1.4 } = o; const f = mtof(m), b = buf(len), z = noiseBuf(len, 6); let ph = 0;
  for (let i = 0; i < b.length; i++) { const t = i / SR; ph += f * Math.pow(2, bend * Math.exp(-t / 0.03) / 12) / SR; b[i] = Math.sin(TAU * ph) * Math.exp(-t / dec) + z[i] * nz * Math.exp(-t / 0.03); }
  return norm(fadeEnds(drive(b, drv)), 0.4);
}
export function rim(o = {}) {
  const { f = 1700, dec = 0.02, len = 0.12, f2 = 0.62 } = o; const b = buf(len);
  for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] = (Math.sin(TAU * f * t) + Math.sin(TAU * f * f2 * t)) * Math.exp(-t / dec); }
  return norm(fadeEnds(drive(b, 2)), 0.22);
}
export function shaker(o = {}) { const { len = 0.1, dec = 0.03, hp = 5000 } = o; return norm(fadeEnds(expEnv(svf(noiseBuf(len, 15), hp, 1, 'hp'), dec, 0.012)), 0.13); }
export function scratch(o = {}) {
  const { len = 0.22, up = true } = o; const b = noiseBuf(len, 45); const s = va(57, len, { wave: 'saw', cut: 3000 });
  mixIn(b, s, 3);
  svf(b, (t) => { const p = t / len; return 500 + 3200 * Math.sin(Math.PI * (up ? p : 1 - p)) ** 2; }, 4, 'bp');
  for (let i = 0; i < b.length; i++) { const p = i / b.length; b[i] *= Math.sin(Math.PI * p) * (Math.abs(p - 0.5) < 0.05 ? 0.1 : 1); }
  return norm(b, 0.24);
}

/* ---------- transitions ---------- */

export function riser(len, o = {}) {
  const { m = 48, up = 24, nz = 1, tone = 0.5, q = 2 } = o; const mk = (seed) => {
    const b = noiseBuf(len, seed); for (let i = 0; i < b.length; i++) b[i] *= nz; let ph = 0;
    for (let i = 0; i < b.length; i++) { const p = i / b.length; ph += mtof(m + up * p * p) / SR; b[i] += tone * (2 * (ph % 1) - 1); }
    svf(b, (t) => 300 * Math.pow(30, t / len), q, 'bp');
    for (let i = 0; i < b.length; i++) { const p = i / b.length; b[i] *= p * p; } return fadeEnds(b, 0.01, 0.01);
  };
  return norm([mk(3), mk(9)], 0.22);
}
export function impact(o = {}) {
  const { len = 2.2, f = 42 } = o; const mk = (s) => { const b = svf(noiseBuf(len, s), (t) => 200 + 5000 * Math.exp(-t / 0.18), 0.8); let ph = 0; for (let i = 0; i < b.length; i++) { const t = i / SR; ph += (f + 90 * Math.exp(-t / 0.06)) / SR; b[i] = b[i] * 0.5 * Math.exp(-t / 0.5) + Math.sin(TAU * ph) * Math.exp(-t / 0.55); } return fadeEnds(drive(b, 1.6), 0.0005, 0.1); };
  return norm([mk(5), mk(6)], 0.4);
}
export function revcrash(len) { const [a, b] = crash({ len, dec: len * 0.3 }); a.reverse(); b.reverse(); return [fadeEnds(a, 0.01, 0.01), fadeEnds(b, 0.01, 0.01)]; }
export function crackle(len) { const b = buf(len), R = rng(5); for (let i = 0; i < b.length; i++) { b[i] = (R() - 0.5) * 0.02; if (R() < 0.00035) b[i] += (R() - 0.5) * 1.6; } svf(b, 5200, 0.7); svf(b, 500, 0.7, 'hp'); return norm(fadeEnds(b, 0.05, 0.05), 0.03, 0.3); }

// Muted-string thunk for misses.
export function mutedString(m = 45) { const b = ks(m, 0.16, { damp: 0.7, dec: 0.9, bright: 0.5 }); expEnv(b, 0.035); return norm(fadeEnds(b, 0.001, 0.02), 0.2); }

export const PITCHED = { va, growl, pluck, guitar, fmv, organ, chip, flute };
export const DRUMS = { kick, snare, clap, hat, crash, rim, shaker, scratch, impact };
export { tom as tomDrum };
