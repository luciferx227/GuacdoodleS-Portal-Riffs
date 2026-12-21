// Turns a composed Song into two sample-aligned AudioBuffers (backing + lead).
// The song is cut into short windows, each rendered by its own OfflineAudioContext
// with a tail, then overlap-added, so progress is real and rendering runs in parallel.
import { bake } from './songs.js';
import { setSampleRate } from './synth.js';

const tick = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
const TAIL = 0.6;

// Reverb: diffusers into an eight-line feedback delay network. A convolution reverb sounded the same
// here and took four times longer to render than the rest of the song put together.
function network(sr, rt) {
  const k = sr / 44100, line = (n) => ({ b: new Float32Array(Math.round(n * k)), i: 0 }), ap = [225, 341, 441, 556].map(line), size = 0.75 + 0.14 * rt;
  const ls = [1433, 1601, 1867, 2053, 2251, 2399, 2617, 2797].map((n) => line(n * size)), g = ls.map((l) => Math.pow(10, -3 * l.b.length / (sr * rt * 0.8))), z = new Float64Array(8), y = new Float64Array(8), pre = line(530);
  return (x, L, R, from, to, gain) => {
    for (let n = from; n < to; n++) {
      let v = pre.b[pre.i]; pre.b[pre.i] = x[n]; if (++pre.i === pre.b.length) pre.i = 0;
      for (let j = 0; j < 4; j++) { const a = ap[j], d = a.b[a.i], w = v - 0.6 * d; a.b[a.i] = w; if (++a.i === a.b.length) a.i = 0; v = d + 0.6 * w; }
      let s = 0; for (let j = 0; j < 8; j++) { const l = ls[j]; z[j] += (l.b[l.i] * g[j] - z[j]) * 0.62; y[j] = z[j]; s += y[j]; }
      s *= 0.25; for (let j = 0; j < 8; j++) { const l = ls[j]; l.b[l.i] = y[j] - s + v; if (++l.i === l.b.length) l.i = 0; }
      L[n] += (y[0] - y[2] + y[4] - y[6]) * gain; R[n] += (y[1] - y[3] + y[5] - y[7]) * gain;
    }
  };
}
async function reverbInto(x, L, R, sr, len, yieldIf) {
  // measure the network's own energy, then scale it to the level the mixes were balanced for
  const n = Math.ceil(sr * len), one = new Float32Array(n), a = new Float32Array(n), b = new Float32Array(n); one[0] = 1; network(sr, len)(one, a, b, 0, n, 1); let e = 1e-12; for (let i = 0; i < n; i++) e += (a[i] * a[i] + b[i] * b[i]) / 2;
  const gain = 1.6 * Math.sqrt(1.5625e-6 * len * 44100 / e), run = network(sr, len); for (let i = 0; i < x.length; i += 65536) { run(x, L, R, i, Math.min(x.length, i + 65536), gain); await yieldIf(); }
}
const autoAt = (pts, t, idle) => {
  if (t < pts[0][0] || t >= pts[pts.length - 1][0]) return idle;
  for (let i = 1; i < pts.length; i++) if (t < pts[i][0]) { const [a, x] = pts[i - 1], [b, y] = pts[i]; return x * Math.pow(y / x, (t - a) / (b - a)); }
  return idle;
};

export async function renderSong(S, { sampleRate = 44100, onProgress = () => {}, signal } = {}) {
  setSampleRate(sampleRate);
  const total = S.duration + 1.5, N = Math.ceil(total * sampleRate);
  const out = [0, 1, 2, 3, 4, 5].map(() => new Float32Array(N));   // backing L R, lead L R, reverb sends
  const check = () => { if (signal?.aborted) throw new DOMException('cancelled', 'AbortError'); };

  // 1. bake every distinct hit
  const cache = new Map(); let last = performance.now();
  for (let i = 0; i < S.events.length; i++) {
    const e = S.events[i], k = `${e.inst}|${e.m}|${e.len.toFixed(3)}`;
    if (!cache.has(k)) {
      const r = bake(S.inst[e.inst], e), ch = Array.isArray(r) ? r : [r];
      const b = new AudioBuffer({ length: ch[0].length, numberOfChannels: ch.length, sampleRate });
      ch.forEach((d, c) => b.copyToChannel(d, c)); cache.set(k, b);
      if (performance.now() - last > 14) { onProgress(0.4 * i / S.events.length); await tick(); check(); setSampleRate(sampleRate); last = performance.now(); }
    }
    e.key = k;
  }

  // 2. mix windows
  const bars = Math.max(4, Math.round(12 / S.barDur)), W = bars * S.barDur, count = Math.ceil(S.duration / W - 1e-6);
  let done = 0, next = 0;
  const mixWindow = async (w) => {
    const a = w * W, evs = S.events.filter((e) => e.t >= a - 1e-6 && e.t < a + W - 1e-6);
    if (!evs.length) return;
    let end = a + W; for (const e of evs) end = Math.max(end, e.t + cache.get(e.key).duration);
    // Start on a whole sample so windows line up exactly.
    const startF = Math.round(a * sampleRate), a0 = startF / sampleRate, len = end - a0 + TAIL + (S.leadDl ? 6 * S.dlSteps * S.stepDur : 0);
    const ctx = new OfflineAudioContext({ numberOfChannels: 6, length: Math.ceil(len * sampleRate), sampleRate });
    const merge = ctx.createChannelMerger(6); merge.connect(ctx.destination);
    const stem = (off) => { const g = ctx.createGain(), sp = ctx.createChannelSplitter(2); g.channelCount = 2; g.channelCountMode = 'explicit'; g.connect(sp); sp.connect(merge, 0, off); sp.connect(merge, 1, off + 1); return g; };
    const back = stem(0), lead = stem(2);
    const reverb = (off) => { const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 220; hp.channelCount = 1; hp.channelCountMode = 'explicit'; hp.connect(merge, 0, off); return hp; };
    const rvB = reverb(4), rvL = reverb(5);
    const bus = (g, dst) => { const b = ctx.createGain(); b.gain.value = g; b.connect(dst); return b; };
    const send = (src, dst, g) => { const s = ctx.createGain(); s.gain.value = g; src.connect(s).connect(dst); };
    // side-chain: everything but drums dips on each kick
    const duck = (depth, dst) => {
      const g = ctx.createGain(); g.connect(dst);
      const ks = S.kicks.filter((k) => k > a0 - 0.6 && k < a0 + len);
      g.gain.setValueAtTime(1, 0);
      ks.forEach((k, i) => {
        const t = k - a0, stop = Math.min(t + S.duckTime, (ks[i + 1] ?? 1e9) - a0 - 0.004), from = Math.max(0, t); if (stop <= from) return;
        const lvl = (x) => 1 - depth + depth * Math.min(1, (x - t) / S.duckTime);
        g.gain.setValueAtTime(lvl(from), from); g.gain.linearRampToValueAtTime(lvl(stop), stop);
      });
      return g;
    };
    const dMus = duck(S.duckDepth, back), dBass = duck(Math.min(0.9, S.duckDepth + 0.2), back), dLead = duck(S.duckDepth * 0.35, lead);
    const drums = bus(S.drumGain, back), fx = bus(0.8, back), bass = bus(0.95 * S.bassGain, dBass), leadB = bus(1.12 * S.leadGain, dLead);
    let musIn = bus(0.85 * S.musGain, dMus);
    for (const au of S.autos) {
      if (au.pts[au.pts.length - 1][0] < a0 || au.pts[0][0] > a0 + len) continue;
      const f = ctx.createBiquadFilter(); f.type = au.type === 'lp' ? 'lowpass' : 'highpass'; const idle = au.type === 'lp' ? Math.min(20000, ctx.sampleRate * 0.49) : 20;
      for (let t = 0; t < len; t += 0.05) f.frequency.setValueAtTime(autoAt(au.pts, a0 + t, idle), t);
      f.connect(musIn); musIn = f;
    }
    send(musIn, rvB, S.musRv); send(leadB, rvL, S.leadRv);
    if (S.leadDl) {
      const dt = S.dlSteps * S.stepDur, d1 = ctx.createDelay(2), d2 = ctx.createDelay(2), fb = ctx.createGain(), lp = ctx.createBiquadFilter(), p1 = ctx.createStereoPanner(), p2 = ctx.createStereoPanner();
      d1.delayTime.value = dt; d2.delayTime.value = dt; fb.gain.value = 0.3; lp.frequency.value = 3200; p1.pan.value = -0.6; p2.pan.value = 0.6;
      send(leadB, lp, S.leadDl * 1.4); lp.connect(d1); d1.connect(p1).connect(lead); d1.connect(d2); d2.connect(p2).connect(lead); d2.connect(fb).connect(d1);
    }
    // Dry hits are summed here, per bus. Only the buses run through the audio graph, which keeps it small and fast.
    const F = ctx.length, dst = { drums, fx, bass, mus: musIn, lead: leadB, sendB: rvB, sendL: rvL }, sum = {};
    const add = (name, e, k) => {
      const [L, R] = (sum[name] ??= [new Float32Array(F), new Float32Array(F)]), src = cache.get(e.key), at = Math.max(0, Math.round((e.t - a0) * sampleRate)), n = Math.min(src.length, F - at), l = src.getChannelData(0), v = e.v * k, p = e.pan || 0;
      if (src.numberOfChannels === 1) { const x = (p + 1) * Math.PI / 4, gl = p ? v * Math.cos(x) : v, gr = p ? v * Math.sin(x) : v; for (let i = 0; i < n; i++) { L[at + i] += l[i] * gl; R[at + i] += l[i] * gr; } return; }
      const r = src.getChannelData(1), x = (p <= 0 ? p + 1 : p) * Math.PI / 2, c = p ? v * Math.cos(x) : 0, d = p ? v * Math.sin(x) : v;
      if (p <= 0) for (let i = 0; i < n; i++) { L[at + i] += l[i] * v + r[i] * c; R[at + i] += r[i] * d; } else for (let i = 0; i < n; i++) { L[at + i] += l[i] * c; R[at + i] += r[i] * v + l[i] * d; }
    };
    for (const e of evs) { add(e.bus, e, 1); if (e.rv) add(e.bus === 'lead' ? 'sendL' : 'sendB', e, e.rv); if (performance.now() - last > 14) { await tick(); check(); last = performance.now(); } }
    for (const [name, [l, r]] of Object.entries(sum)) { const b = new AudioBuffer({ length: F, numberOfChannels: 2, sampleRate }); b.copyToChannel(l, 0); b.copyToChannel(r, 1); const s = ctx.createBufferSource(); s.buffer = b; s.connect(dst[name]); s.start(0); }
    const r = await ctx.startRendering(); check();
    for (let c = 0; c < 6; c++) {
      const d = r.getChannelData(c), o = out[c], n = Math.min(d.length, N - startF), fade = Math.floor(0.3 * sampleRate), fs = d.length - fade;
      for (let i = 0; i < n; i++) o[startF + i] += i > fs ? d[i] * (1 - (i - fs) / fade) : d[i];
      if (c & 1) await tick();
    }
    onProgress(0.4 + 0.4 * (++done / count));
  };
  await Promise.all(Array.from({ length: Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 2)) }, async () => { while (next < count) { check(); await mixWindow(next++); } }));

  const breathe = async () => { if (performance.now() - last > 14) { await tick(); check(); last = performance.now(); } };
  await reverbInto(out[4], out[0], out[1], sampleRate, S.rvLen, breathe); onProgress(0.86); await reverbInto(out[5], out[2], out[3], sampleRate, S.rvLen, breathe); out.length = 4;

  // 3. master both stems with one shared gain curve so the sum never clips
  onProgress(0.92); await tick();
  await master(out, sampleRate); check(); onProgress(0.98);
  const mk = (l, r) => { const b = new AudioBuffer({ length: N, numberOfChannels: 2, sampleRate }); b.copyToChannel(l, 0); b.copyToChannel(r, 1); return b; };
  const res = { backing: mk(out[0], out[1]), lead: mk(out[2], out[3]) };
  onProgress(1);
  return res;
}

const TARGET_LUFS = -12.5, CEIL = 0.89;
async function master(ch, sr) {
  const N = ch[0].length, [bl, br, ll, lr] = ch;
  // gated, K-weighted loudness (BS.1770)
  const block = Math.floor(sr * 0.4), E = [], hs = shelf(sr), hp = highpass(sr);
  for (const [x, y] of [[bl, ll], [br, lr]]) {
    let a1 = 0, a2 = 0, b1 = 0, b2 = 0, acc = 0, bi = 0;
    for (let i = 0; i < N; i++) {
      const s = x[i] + y[i];
      const u = hs[0] * s + a1; a1 = hs[1] * s - hs[3] * u + a2; a2 = hs[2] * s - hs[4] * u;
      const v = hp[0] * u + b1; b1 = hp[1] * u - hp[3] * v + b2; b2 = hp[2] * u - hp[4] * v;
      acc += v * v;
      if ((i + 1) % block === 0) { E[bi] = (E[bi] || 0) + acc / block; acc = 0; bi++; }
    }
    await tick();
  }
  const L = (p) => -0.691 + 10 * Math.log10(p + 1e-12), mean = (a) => a.reduce((p, c) => p + c, 0) / Math.max(1, a.length);
  let g = E.filter((e) => L(e) > -70); const rel0 = L(mean(g)) - 10; g = g.filter((e) => L(e) > rel0);
  // limiting costs a little loudness, so aim slightly above target
  const gain = Math.pow(10, (TARGET_LUFS + 0.6 - L(mean(g))) / 20);
  // look-ahead limiter on 32-sample blocks
  const B = 32, nb = Math.ceil(N / B), want = new Float32Array(nb + 1).fill(1), look = Math.ceil(0.004 * sr / B), rel = Math.exp(-B / (0.09 * sr));
  for (let b = 0; b < nb; b++) { let p = 0; const e = Math.min(N, (b + 1) * B); for (let i = b * B; i < e; i++) { const l = Math.abs(bl[i] + ll[i]), r = Math.abs(br[i] + lr[i]); if (l > p) p = l; if (r > p) p = r; } p *= gain; want[b] = p > CEIL ? CEIL / p : 1; }
  await tick();
  const env = new Float32Array(nb + 1).fill(1); let cur = 1;
  for (let b = 0; b < nb; b++) {
    let m = 1; for (let k = 0; k <= look && b + k < nb; k++) if (want[b + k] < m) m = want[b + k];
    cur = m < cur ? cur - (cur - m) * 0.45 : Math.min(m, 1 - (1 - cur) * rel);
    env[b] = Math.min(cur, want[b]);
  }
  const fadeN = Math.floor(sr * 0.8);
  for (const c of ch) {
    for (let b = 0; b < nb; b++) {
      // ramp between block gains without ever exceeding this block's limit
      const g0 = env[b], g1 = Math.min(env[b], env[b + 1]), e = Math.min(N, (b + 1) * B);
      for (let i = b * B, k = 0; i < e; i++, k++) c[i] *= gain * (g0 + (g1 - g0) * (k / B));
    }
    for (let i = 0; i < fadeN; i++) c[N - 1 - i] *= i / fadeN;
    await tick();
  }
}
function shelf(sr) { const f = 1681.97, G = 3.99984, Q = 0.70717, K = Math.tan(Math.PI * f / sr), Vh = 10 ** (G / 20), Vb = Vh ** 0.49966, a0 = 1 + K / Q + K * K; return [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]; }
function highpass(sr) { const f = 38.135, Q = 0.50033, K = Math.tan(Math.PI * f / sr), a0 = 1 + K / Q + K * K; return [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]; }
