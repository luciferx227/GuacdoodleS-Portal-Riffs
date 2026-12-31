// Audio: context, song loading, playback, and the one clock everything follows.
import { compose, Song } from './songs.js';
import { renderSong } from './render.js';
import { chartFromSong, autoChart, validateChart, cacheChart, cachedChart } from './chart.js';
import * as Y from './synth.js';

// Maps performance time (what frames and input events carry) to AudioContext time.
// currentTime only advances in blocks, so we keep the freshest reading of the last
// ~1.5 seconds instead of the raw value. Nothing accumulates: it re-anchors every frame.
class Clock {
  constructor(ctx) { this.ctx = ctx; this.reset(); }
  reset() { this.ring = []; this.off = null; }
  sample() {
    const d = this.ctx.currentTime - performance.now() / 1000;
    if (this.off !== null && Math.abs(d - this.off) > 0.08) this.reset();
    this.ring.push(d); if (this.ring.length > 90) this.ring.shift();
    let m = -Infinity; for (const x of this.ring) if (x > m) m = x;
    this.off = m;
  }
  at(perfMs) { if (this.off === null) this.sample(); return perfMs / 1000 + this.off; }
}

// One finished mix has no separate lead, so the riff's own range is lifted while the player plays it
// and drops out when they miss, leaving drums and sub. Values in dB.
const RIFF = { idle: -4, play: 2, power: 3.5, drop: -9, miss: -16 };

// Rounds off peaks above 0.75 so a lifted riff cannot crackle. Unlike a compressor it adds no delay.
// A shaper only reads -1..1, so the signal arrives at half level and the curve doubles it back.
const softClip = () => Float32Array.from({ length: 4097 }, (_, i) => { const x = (i / 2048 - 1) * 2, a = Math.abs(x); return a <= 0.75 ? x : Math.sign(x) * (0.75 + 0.25 * Math.tanh((a - 0.75) / 0.25)); });

export class AudioEngine {
  constructor(settings) { this.s = settings; this.ctx = null; this.track = null; this.cache = null; this.f = { bass: 0, mid: 0, high: 0, level: 0, hit: 0 }; }

  // Must be called from a user gesture the first time.
  async unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      const c = this.ctx, g = (v = 1) => { const n = c.createGain(); n.gain.value = v; return n; };
      this.master = g(0.95 / 2); const lim = c.createWaveShaper(); lim.curve = softClip(); this.master.connect(lim).connect(c.destination);
      this.music = g(this.s.musicVol); this.sfx = g(this.s.sfxVol); this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000; this.muffle.Q.value = 0.5;
      this.riff = c.createBiquadFilter(); this.riff.type = 'peaking'; this.riff.frequency.value = 900; this.riff.Q.value = 0.35; this.riff.gain.value = RIFF.idle;
      this.duck = g(); this.fade = g(); this.amb = g(0);
      this.fade.connect(this.riff).connect(this.muffle).connect(this.duck).connect(this.music).connect(this.master);
      this.sfx.connect(this.master); this.amb.connect(this.music);
      this.an = c.createAnalyser(); this.an.fftSize = 2048; this.an.smoothingTimeConstant = 0.55; this.music.connect(this.an);
      this.bins = new Uint8Array(this.an.frequencyBinCount); this.clock = new Clock(c); this.buildSfx();
    }
    if (this.ctx.state !== 'running') await Promise.race([this.ctx.resume(), new Promise((r) => { setTimeout(r, 400); })]).catch(() => {});
    return this.ctx.state === 'running';
  }
  get latency() { return Math.min(this.ctx.outputLatency || this.ctx.baseLatency || 0, 0.5); }
  applyVolumes() { if (!this.ctx) return; const t = this.ctx.currentTime; this.music.gain.setTargetAtTime(this.s.musicVol, t, 0.02); this.sfx.gain.setTargetAtTime(this.s.sfxVol, t, 0.02); }

  /* ---------- effects ---------- */
  buf(d) { const ch = Array.isArray(d) ? d : [d], b = this.ctx.createBuffer(ch.length, ch[0].length, this.ctx.sampleRate); ch.forEach((x, i) => b.copyToChannel(x, i)); return b; }
  buildSfx() {
    Y.setSampleRate(this.ctx.sampleRate); const B = (d) => this.buf(d);
    this.fxb = {
      miss: [43, 45, 48].map((m) => B(Y.mutedString(m))),
      tick: B(Y.fmv(84, 0.05, { ratio: 2, idx: 1, id: 0.03, dec: 0.07 })), go: B(Y.fmv(91, 0.2, { ratio: 2, idx: 1.4, id: 0.08, dec: 0.25 })),
      move: B(Y.pluck(76, 0.08, { damp: 0.4, dec: 0.98, r: 0.1 })), ok: B(Y.fmv(79, 0.25, { ratio: 3.5, idx: 1.6, id: 0.1, dec: 0.4 })), back: B(Y.pluck(64, 0.08, { damp: 0.5, dec: 0.97, r: 0.1 })),
      power: B(Y.va(60, 0.9, { voices: 5, det: 18, cut: 500, fe: 4, fa: 0.5, fd: 0.4, glide: -24, gt: 0.25, r: 0.4 })), ready: B(Y.fmv(88, 0.5, { ratio: 2, idx: 1.2, id: 0.2, dec: 0.5, add: 0.3 })),
      portal: B(Y.riser(1.8, { m: 40, up: 30, tone: 0.3 })), boom: B(Y.impact({ len: 1.8 })), snap: B(Y.pluck(57, 0.4, { damp: 0.2, dec: 0.995, bright: 1, r: 0.3, drv: 2 })),
      note: B(Y.pluck(69, 0.35, { damp: 0.3, dec: 0.994, r: 0.2 })),
      grab: B(Y.growl(38, 0.7, { A: 'u', B: 'i', shape: 'up', drv: 5 })), tap: B(Y.pluck(50, 0.08, { damp: 0.3, dec: 0.97, bright: 1, r: 0.08 })),
    };
    this.missN = 0;
  }
  play(name, vol = 0.5, when = 0, rate = 1) {
    if (!this.ctx) return; let b = this.fxb[name]; if (Array.isArray(b)) b = b[this.missN++ % b.length];
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain(); s.buffer = b; s.playbackRate.value = rate; g.gain.value = vol; s.connect(g).connect(this.sfx); s.start(when);
  }

  /* ---------- hub ambience ---------- */
  async startAmbience() {
    if (!this.ctx) return; this.ambOn = true;
    if (!this.ambBuf) {
      if (this.ambBusy) return; this.ambBusy = true;
      const S = new Song({ id: 'hub', bpm: 72, root: 50, scale: 'lydian', rvLen: 3, musRv: 0.5, leadRv: 0.5, leadDl: 0.25, dlSteps: 6, duckDepth: 0 });
      S.def('pad', 'va', { voices: 6, det: 16, cut: 1100, a: 1.2, r: 1.6 }); S.def('b', 'fmv', { ratio: 3.5, idx: 1.4, id: 0.4, dec: 1.4 });
      S.sec('loop', 8, () => { S.ch('pad', '0 4 5 1', { v: 0.6, every: 2, voices: [0, 2, 4, 6] }); S.ln('b', '4 . . . 7 . . . 9 . . 8 . . . . | . . 6 . . . 4 . . . . . . . . . | 5 . . . 9 . . . 11 . . 9 . . . . | . . 8 . . . 7 . . . . . 4 . . .', { o: 1, v: 0.45 }); });
      const r = await renderSong(S, { sampleRate: 32000 }).catch(() => null); this.ambBusy = false; if (!r) return;
      // fold the tail back so the loop is seamless
      const n = Math.floor(S.duration * 32000), b = this.ctx.createBuffer(2, n, 32000);
      for (let c = 0; c < 2; c++) { const o = b.getChannelData(c); for (const x of [r.backing, r.lead]) { const d = x.getChannelData(c); for (let i = 0; i < d.length; i++) o[i % n] += d[i]; } }
      this.ambBuf = b;
    }
    if (!this.ambOn || this.ambSrc) return;
    const s = this.ctx.createBufferSource(); s.buffer = this.ambBuf; s.loop = true; s.connect(this.amb); s.start(); this.ambSrc = s;
    this.amb.gain.setTargetAtTime(0.32, this.ctx.currentTime, 0.8);
  }
  stopAmbience() { this.ambOn = false; if (!this.ambSrc) return; const t = this.ctx.currentTime; this.amb.gain.setTargetAtTime(0, t, 0.25); this.ambSrc.stop(t + 1.5); this.ambSrc = null; }

  /* ---------- loading ---------- */
  // MP3 if one is there, otherwise the generated demo.
  async load(ch, { onProgress = () => {}, signal } = {}) {
    if (this.cache?.id === ch.id) { onProgress(1, 'Ready'); return this.cache; }
    this.cache = null;
    const mp3 = await fetchSong(ch.song.file, signal);
    let r = null;
    if (mp3) r = await this.loadMp3(ch, mp3, onProgress).catch((e) => { console.warn(`Could not use ${ch.song.file}, playing the demo track instead.`, e); return null; });
    r ??= await this.loadDemo(ch.id, onProgress, signal);
    if (signal?.aborted) throw new DOMException('cancelled', 'AbortError'); this.cache = r; return r;
  }
  async loadDemo(id, onProgress, signal) {
    const S = compose(id), chart = chartFromSong(S);
    const b = await renderSong(S, { sampleRate: lowMemory() ? 32000 : 44100, signal, onProgress: (p) => onProgress(p, p < 0.4 ? 'Building the instruments' : p < 0.9 ? 'Mixing the track' : 'Mastering') });
    return { id, demo: true, title: 'Demo track', artist: null, backing: b.backing, lead: b.lead, chart, start: 0, end: S.duration + 0.6, fadeIn: 0, fadeOut: 0, kicks: S.kicks, sections: S.sections.map((s) => ({ t: s.start * S.barDur, name: s.name, energy: s.energy })), barDur: S.barDur, triplet: S.spb === 12 };
  }
  async loadMp3(ch, bytes, onProgress) {
    const o = ch.song; onProgress(0.05, 'Decoding the song');
    const buf = await this.ctx.decodeAudioData(bytes), start = Math.max(0, o.startTime || 0), end = Math.min(buf.duration, o.endTime ?? start + 180);
    let chart = validateChart(await fetch(o.chart, { cache: 'no-cache' }).then((x) => (x.ok ? x.json() : null)).catch(() => null));
    const key = `${ch.id}.${Math.round(buf.duration * 1000)}.${start}.${end}.${o.bpm ?? ''}.${o.offset ?? ''}`;
    chart ??= cachedChart(key);
    if (!chart) { chart = await autoChart(buf, { bpm: o.bpm || undefined, offset: o.offset ?? undefined, t0: start, t1: end, onProgress: (p) => onProgress(0.15 + p * 0.85, 'Listening and writing a chart') }); cacheChart(key, chart); }
    return { id: ch.id, demo: false, title: o.title || o.file.split('/').pop(), artist: o.artist, backing: buf, lead: null, chart, start, end, fadeIn: o.fadeIn, fadeOut: o.fadeOut, kicks: null, sections: chart.sections ?? [], barDur: 240 / chart.bpm };
  }

  /* ---------- playback ---------- */
  // Song second `from` plays `delay` seconds from now. Read the position with songTime().
  start(song, from, delay = 0.1) {
    this.stopTrack(); const c = this.ctx, at = c.currentTime + delay;
    const mk = (b) => { if (!b) return null; const s = c.createBufferSource(), g = c.createGain(); s.buffer = b; s.connect(g).connect(this.fade); s.loop = !!song.loop; const off = song.loop ? Math.max(0, from) % b.duration : Math.max(0, from); if (off < b.duration) s.start(at + Math.max(0, -from), off); return { s, g }; };
    this.track = { song, zero: at - from, back: mk(song.backing), lead: mk(song.lead) }; this.leadMuted = false;
    const f = this.fade.gain; f.cancelScheduledValues(0); f.setValueAtTime(1, c.currentTime);
    if (from > song.start + 0.05) { f.setValueAtTime(0.0001, at); f.linearRampToValueAtTime(1, at + 0.08); }
    else if (song.fadeIn) { f.setValueAtTime(0, at); f.linearRampToValueAtTime(1, at + song.fadeIn); }
    if (song.fadeOut) { const z = this.track.zero + song.end; if (z - song.fadeOut > at) { f.setValueAtTime(1, z - song.fadeOut); f.linearRampToValueAtTime(0, z); } }
    for (const [p, v] of [[this.duck.gain, 1], [this.muffle.frequency, 20000], [this.riff.gain, song.lead ? 0 : RIFF.idle]]) { p.cancelScheduledValues(0); p.setValueAtTime(v, c.currentTime); }
  }
  stopTrack() { const t = this.track; if (!t) return; for (const x of [t.back, t.lead]) if (x) { try { x.s.stop(); } catch { /* never started */ } x.s.disconnect(); x.g.disconnect(); } this.track = null; }
  // Song position being HEARD at a performance timestamp (ms).
  // Backing for the tutorial: a two-bar groove that loops without a seam.
  lessonSong(bpm) {
    if (!this.lessonBuf) {
      Y.setSampleRate(this.ctx.sampleRate); const sr = this.ctx.sampleRate, beat = 60 / bpm, n = Math.round(beat * 8 * sr), out = new Float32Array(n);
      const put = (d, b, v) => { const x = Array.isArray(d) ? d[0] : d, o = Math.round(b * beat * sr); for (let i = 0; i < x.length; i++) out[(o + i) % n] += x[i] * v; };
      const K = Y.kick(), C = Y.clap(), H = Y.hat(), bass = [45, 45, 48, 45, 41, 41, 43, 43];
      for (let b = 0; b < 8; b++) { put(b % 2 ? C : K, b, b % 2 ? 0.4 : 0.85); put(H, b + 0.5, 0.22); put(Y.pluck(bass[b], beat * 0.8, { damp: 0.5, dec: 0.995, r: 0.05 }), b, 0.4); }
      put(K, 5.5, 0.6); let p = 0; for (const x of out) p = Math.max(p, Math.abs(x)); for (let i = 0; i < n; i++) out[i] *= 0.5 / p; this.lessonBuf = this.buf(out);
    }
    return { title: 'How to play', artist: null, lesson: true, loop: true, backing: this.lessonBuf, lead: null, chart: { bpm, offset: 0 }, start: 0, end: 1e9, fadeIn: 0, fadeOut: 0, kicks: null, sections: [] };
  }
  songTime(perfMs = performance.now()) { return this.track ? this.clock.at(perfMs) - this.track.zero - this.latency : 0; }

  // Hits and misses change the song itself. Demo tracks have a lead to mute; MP3s use the riff filter.
  riffTo(db, tau, back) { const now = this.ctx.currentTime, g = this.riff.gain; g.cancelScheduledValues(now); g.setTargetAtTime(db, now, tau); if (back) g.setTargetAtTime(RIFF.idle, now + back, 0.12); }
  missMusic() {
    const t = this.track; if (!t) return; const now = this.ctx.currentTime;
    if (t.lead) { const g = t.lead.g.gain; g.cancelScheduledValues(now); g.setTargetAtTime(0, now, 0.012); g.setTargetAtTime(1, now + 0.45, 0.06); this.leadMuted = true; }
    else this.riffTo(RIFF.miss, 0.012, 1.6);   // out until the next hit
  }
  hitMusic(held, power) { const t = this.track; if (t && !t.lead) this.riffTo(power ? RIFF.power : RIFF.play, 0.008, held ? 0 : 0.26); if (t?.lead && this.leadMuted) { const now = this.ctx.currentTime, g = t.lead.g.gain; g.cancelScheduledValues(now); g.setTargetAtTime(1, now, 0.008); this.leadMuted = false; } }
  holdEnd(early) { const t = this.track; if (t && !t.lead) this.riffTo(early ? RIFF.drop : RIFF.idle, 0.03, early ? 0.35 : 0); }
  collapse() { const t = this.track; if (!t) return; const now = this.ctx.currentTime; for (const x of [t.back, t.lead]) if (x) { x.s.playbackRate.setValueAtTime(1, now); x.s.playbackRate.linearRampToValueAtTime(0.25, now + 1.3); } const f = this.fade.gain; f.cancelScheduledValues(now); f.setValueAtTime(1, now); f.linearRampToValueAtTime(0, now + 1.4); }

  // Per-frame analyser features, 0..1.
  features() {
    const f = this.f; if (!this.ctx) return f;
    this.clock.sample(); this.an.getByteFrequencyData(this.bins);
    const hz = this.ctx.sampleRate / this.an.fftSize, avg = (a, b) => { const i = Math.max(1, Math.floor(a / hz)), j = Math.max(i + 1, Math.floor(b / hz)); let s = 0; for (let k = i; k < j; k++) s += this.bins[k]; return s / ((j - i) * 255); };
    const go = (k, v) => { f[k] += (v - f[k]) * (v > f[k] ? 0.55 : 0.12); }, low = avg(35, 130);
    f.hit = Math.max(0, f.hit * 0.86, (low - f.bass) * 2.2); go('bass', low); go('mid', avg(300, 2200)); go('high', avg(3500, 11000)); go('level', (f.bass + f.mid + f.high) / 2.4);
    return f;
  }
}

const lowMemory = () => (navigator.deviceMemory && navigator.deviceMemory <= 4) || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820);

// Empty placeholder files count as "no song", so a fresh copy makes no failed requests.
// Whether a real song is there, without downloading it. The placeholder files are empty.
export const hasSong = (url) => fetch(url, { method: 'HEAD', cache: 'no-cache' }).then((r) => r.ok && +(r.headers.get('content-length') ?? 1e9) >= 2000).catch(() => false);
export async function fetchSong(url, signal) {
  try {
    const h = await fetch(url, { method: 'HEAD', cache: 'no-cache', signal }); if (!h.ok) return null;
    const len = h.headers.get('content-length'); if (len !== null && +len < 2000) return null;
    const r = await fetch(url, { signal, cache: 'no-cache' }); if (!r.ok) return null; const b = await r.arrayBuffer(); return b.byteLength < 2000 ? null : b;
  } catch (e) { if (e.name === 'AbortError') throw e; return null; }
}
