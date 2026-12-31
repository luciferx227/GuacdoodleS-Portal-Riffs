// Chart editor: load a song, find the beat, draft four difficulties, edit by hand, export JSON.
import { ART, LANES, GAME_TITLE } from './config.js';
import { CHARACTERS, byId } from './characters.js';
import { DIFFS, DIFF_NAMES, analyse, detectBeat, autoChart, validateChart } from './chart.js';
import { AudioEngine, fetchSong } from './audio.js';

const $ = (id) => document.getElementById(id), roll = $('roll'), map = $('map'), g = roll.getContext('2d'), mg = map.getContext('2d');
document.title = `Chart editor, ${GAME_TITLE}`;
const icons = LANES.map((l) => { const i = new Image(); i.src = ART + l.icon; i.onload = () => draw(); return i; });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), r3 = (v) => Math.round(v * 1000) / 1000;
const RULER = 24, WAVE = 96, HANDLE = 9;

let sections, ctx = null, buffers = [], mix = null, dur = 0, peaks = null, name = '', bpm = 120, offset = 0, charts = null, diff = 'medium', sel = new Set(), view = { t: 0, pps: 130 }, pos = 0, playing = null, rate = 1, undo = [], redo = [], taps = [], drag = null, hover = null, clip = [], range = [0, 0], sound = 0;
const beat = () => 60 / bpm, notes = () => charts[diff], step = () => (+$('snap').value ? beat() / +$('snap').value : 0.001);
const snap = (t) => { const s = step(); return r3(clamp(offset + Math.round((t - offset) / s) * s, 0, dur)); };
const say = (m) => { $('status').textContent = m; };
const busy = (p, m) => { $('busy').hidden = p == null; if (p != null) { $('busy').firstElementChild.textContent = m; $('busy').querySelector('i').style.width = `${p * 100}%`; } };

/* ---------- history ---------- */
const snapshot = () => JSON.stringify({ bpm, offset, difficulties: charts });
function mark() { undo.push(snapshot()); if (undo.length > 80) undo.shift(); redo = []; }
function restore(s) { const c = JSON.parse(s); bpm = c.bpm; offset = c.offset; charts = c.difficulties; sel.clear(); changed(); }
function changed() { for (const d of DIFFS) charts[d].sort((a, b) => a.t - b.t || a.lane - b.lane); fields(); drawMap(); draw(); clearTimeout(changed.t); changed.t = setTimeout(() => { try { localStorage.setItem(`gd.draft.${name}`, snapshot()); } catch { /* storage full */ } }, 400); }
function fields() {
  if (document.activeElement !== $('bpm')) $('bpm').value = +bpm.toFixed(2); if (document.activeElement !== $('offset')) $('offset').value = Math.round(offset * 1000);
  $('undo').disabled = !undo.length; $('redo').disabled = !redo.length; for (const k of ['del', 'shorter', 'longer']) $(k).disabled = !sel.size;
  $('diff').replaceChildren(...DIFFS.map((d) => { const b = document.createElement('button'), n = document.createElement('small'); b.textContent = DIFF_NAMES[d]; n.textContent = charts?.[d].length ?? 0; b.append(n); b.className = d === diff ? 'on' : ''; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', d === diff); b.onclick = () => { diff = d; sel.clear(); fields(); drawMap(); draw(); }; return b; }));
}

/* ---------- loading ---------- */
async function audioCtx() { ctx ??= new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state !== 'running') await ctx.resume(); return ctx; }
async function open(kind, value) {
  const my = ++sound; stop(); await audioCtx(); $('empty').hidden = true;
  try {
    let chart = null, from = 0, to = null;
    if (kind === 'char') {
      const ch = byId(value); name = ch.id; busy(0.02, 'Loading the song'); const bytes = await fetchSong(ch.song.file); from = ch.song.startTime || 0; to = ch.song.endTime ?? from + 180;
      if (bytes) { buffers = [await ctx.decodeAudioData(bytes)]; chart = validateChart(await fetch(ch.song.chart).then((r) => r.json()).catch(() => null)); }
      else { const s = await new AudioEngine({ musicVol: 1, sfxVol: 1 }).loadDemo(ch.id, (p, m) => my === sound && busy(p, m)); buffers = [s.backing, s.lead]; chart = structuredClone(s.chart); to = s.end; }
    } else { $('song').value = ''; name = value.name.replace(/\.[^.]+$/, ''); busy(0.05, 'Reading the file'); buffers = [await ctx.decodeAudioData(await value.arrayBuffer())]; to = 180; const id = CHARACTERS.find((c) => c.id === name.toLowerCase()); if (id) { from = id.song.startTime || 0; to = id.song.endTime ?? from + 180; } }
    if (my !== sound) return; dur = buffers[0].duration; range = [from, Math.min(dur, to)]; mix = null; computePeaks(); undo = []; redo = []; sel.clear(); pos = 0; view.t = -0.4;
    let msg = `${name}: ${Math.floor(dur / 60)}:${String(Math.floor(dur % 60)).padStart(2, '0')}.`; const draft = localStorage.getItem(`gd.draft.${name}`);
    sections = chart?.sections; if (chart) { ({ bpm, offset } = chart); charts = chart.difficulties; } else { charts = Object.fromEntries(DIFFS.map((d) => [d, []])); await detect(false); await generate(false); msg += ` Found ${+bpm.toFixed(2)} BPM and wrote a first draft. Play it and check the beat lines against the music.`; }
    if (my !== sound) return; if (draft && draft !== snapshot()) { mark(); restore(draft); msg += ' Your unsaved edits from last time are back. Undo returns to the original.'; }
    $('bars').inert = false; $('export').disabled = false; busy(null); fields(); size(); say(msg); roll.focus({ preventScroll: true });
  } catch (e) { console.warn(e); busy(null); say(`That song could not be opened: ${e.message || 'the browser cannot read this file type'}.`); if (!charts) $('empty').hidden = false; }
}
function mixed() {
  if (buffers.length === 1) return buffers[0]; if (mix) return mix; const [a, b] = buffers; mix = new AudioBuffer({ length: a.length, numberOfChannels: 2, sampleRate: a.sampleRate });
  for (let c = 0; c < 2; c++) { const o = mix.getChannelData(c), x = a.getChannelData(c), y = b.getChannelData(c); for (let i = 0; i < o.length; i++) o[i] = x[i] + y[i]; } return mix;
}
function computePeaks() { const b = mixed(), d = b.getChannelData(0), n = Math.ceil(dur * 200), k = b.sampleRate / 200; peaks = new Float32Array(n); for (let i = 0; i < n; i++) { let p = 0; for (let j = Math.floor(i * k), e = Math.min(d.length, j + k); j < e; j += 2) { const v = Math.abs(d[j]); if (v > p) p = v; } peaks[i] = p; } }
async function detect(hist = true) { if (hist) mark(); busy(0.1, 'Finding the beat'); const A = await analyse(mixed(), { t0: range[0], t1: range[1], onProgress: (p) => busy(p * 0.95, 'Finding the beat') }), r = detectBeat(A); ({ bpm, offset } = r); busy(null); if (hist) { changed(); say(`Detected ${+bpm.toFixed(2)} BPM, offset ${Math.round(offset * 1000)} ms. If the lines sit between beats, tap along or change the numbers.`); } }
async function generate(hist = true) { if (hist) mark(); busy(0.05, 'Listening for notes'); const c = await autoChart(mixed(), { bpm, offset, t0: range[0], t1: range[1], onProgress: (p) => busy(p, 'Listening for notes') }); charts = c.difficulties; sel.clear(); busy(null); if (hist) { changed(); say('Wrote all four difficulties from the audio. Undo brings your old notes back.'); } }

/* ---------- playback ---------- */
const now = () => (playing ? playing.from + (ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0) - playing.at) * playing.rate : pos);
async function play() {
  await audioCtx(); if (pos >= dur - 0.05) pos = 0; const at = ctx.currentTime + 0.06;
  playing = { from: pos, at, rate, idx: 0, beat: Math.ceil((pos - offset) / beat() - 1e-6), src: buffers.map((b) => { const s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate; s.connect(ctx.destination); s.start(at, pos); return s; }) };
  $('play').textContent = 'Pause'; loop();
}
function stop() { if (!playing) return; pos = clamp(now(), 0, dur); playing.src.forEach((s) => { try { s.stop(); } catch { /* not started */ } }); playing = null; $('play').textContent = 'Play'; draw(); }
function blip(t, f, v, len) { const o = ctx.createOscillator(), a = ctx.createGain(); o.type = 'triangle'; o.frequency.value = f; a.gain.setValueAtTime(v, t); a.gain.exponentialRampToValueAtTime(0.001, t + len); o.connect(a).connect(ctx.destination); o.start(t); o.stop(t + len); }
function loop() {
  if (!playing) return; const P = playing, ahead = P.from + (ctx.currentTime + 0.15 - P.at) * P.rate, when = (t) => P.at + (t - P.from) / P.rate; P.sent ??= P.from - 0.001;
  if (ahead > P.sent) { if ($('hits').checked) { const seen = new Set(); for (const n of notes()) if (n.t > P.sent && n.t <= ahead && !seen.has(n.t)) { seen.add(n.t); blip(when(n.t), 1500 + n.lane * 180, 0.4, 0.05); } } if ($('click').checked) for (; offset + P.beat * beat() <= ahead; P.beat++) blip(when(offset + P.beat * beat()), P.beat % 4 ? 700 : 1000, 0.35, 0.04); P.sent = ahead; }
  const t = now(); if (t >= dur) { stop(); return; } const w = roll.clientWidth / view.pps; if (!drag) view.t = t - w * 0.3; draw(); requestAnimationFrame(loop);
}
function seek(t) { const was = !!playing; stop(); pos = clamp(t, 0, dur); draw(); if (was) play(); }

/* ---------- drawing ---------- */
const X = (t) => (t - view.t) * view.pps, T = (x) => view.t + x / view.pps, laneH = () => (roll.clientHeight - RULER - WAVE) / 5, Y = (l) => RULER + WAVE + l * laneH();
function size() { for (const c of [roll, map]) { const p = Math.min(2, devicePixelRatio || 1); c.width = c.clientWidth * p; c.height = c.clientHeight * p; c.getContext('2d').setTransform(p, 0, 0, p, 0, 0); } drawMap(); draw(); }
function draw() {
  if (!charts || !peaks) return; const W = roll.clientWidth, H = roll.clientHeight, lh = laneH(), t = now(); g.fillStyle = '#101326'; g.fillRect(0, 0, W, H);
  LANES.forEach((L, i) => { g.fillStyle = L.color; g.globalAlpha = i % 2 ? 0.1 : 0.16; g.fillRect(0, Y(i), W, lh); }); g.globalAlpha = 1;
  g.fillStyle = 'rgba(0,0,0,.45)'; if (X(range[0]) > 0) g.fillRect(0, RULER, X(range[0]), H); if (X(range[1]) < W) g.fillRect(X(range[1]), RULER, W, H);
  // waveform
  const mid = RULER + WAVE / 2; g.fillStyle = '#7f8ad6'; for (let x = 0; x < W; x++) { const a = Math.floor(T(x) * 200), b = Math.max(a + 1, Math.floor(T(x + 1) * 200)); if (b < 0 || a >= peaks.length) continue; let p = 0; for (let i = Math.max(0, a); i < b && i < peaks.length; i++) if (peaks[i] > p) p = peaks[i]; const h = Math.max(1, p * (WAVE - 8)); g.fillRect(x, mid - h / 2, 1, h); }
  // grid
  const s = +$('snap').value || 4, b = beat(); g.font = '700 12px "Space Grotesk", sans-serif'; g.textBaseline = 'middle';
  for (let k = Math.floor((T(0) - offset) / b * s), e = (T(W) - offset) / b * s; k <= e; k++) { const x = X(offset + k * b / s), on = k % s === 0, bar = on && (k / s) % 4 === 0; if (!on && b / s * view.pps < 7) continue; g.fillStyle = bar ? 'rgba(255,246,224,.75)' : on ? 'rgba(255,246,224,.36)' : 'rgba(255,246,224,.12)'; g.fillRect(x - (bar ? 1 : 0.5), bar ? 0 : RULER, bar ? 2 : 1, H); if (bar && k >= 0) { g.fillStyle = '#f6efd9'; g.fillText(k / s / 4 + 1, x + 6, RULER / 2 + 1); } }
  // notes
  const q = Math.min(lh * 0.78, 54), lo = T(-q), hi = T(W + q);
  for (const n of notes()) { if (n.t > hi) break; if (n.t + n.len < lo) continue; const x = X(n.t), y = Y(n.lane) + lh / 2, c = LANES[n.lane].color, on = sel.has(n);
    if (n.len) { const w = n.len * view.pps; g.fillStyle = '#0b0908'; g.beginPath(); g.roundRect(x, y - q * 0.2, w + 3, q * 0.4, 6); g.fill(); g.fillStyle = c; g.beginPath(); g.roundRect(x, y - q * 0.2 + 3, w, q * 0.4 - 6, 4); g.fill(); g.fillStyle = '#fff6e0'; g.fillRect(x + w - 5, y - q * 0.2 + 3, 4, q * 0.4 - 6); }
    g.fillStyle = on ? '#fff' : '#0b0908'; g.beginPath(); g.roundRect(x - q / 2 - (on ? 3 : 0), y - q / 2 - (on ? 3 : 0), q + (on ? 6 : 0), q + (on ? 6 : 0), q * 0.3); g.fill(); g.fillStyle = c; g.beginPath(); g.roundRect(x - q / 2 + 3, y - q / 2 + 3, q - 6, q - 6, q * 0.24); g.fill(); g.fillStyle = '#fff6e0'; g.beginPath(); g.roundRect(x - q / 2 + 7, y - q / 2 + 7, q - 14, q - 14, q * 0.16); g.fill();
    const im = icons[n.lane]; if (im.complete && im.width) { const m = (q - 18) / Math.max(im.width, im.height); g.drawImage(im, x - im.width * m / 2, y - im.height * m / 2, im.width * m, im.height * m); } }
  if (hover && !drag && !playing) { g.globalAlpha = 0.35; g.fillStyle = LANES[hover.lane].color; g.beginPath(); g.roundRect(X(hover.t) - q / 2, Y(hover.lane) + (lh - q) / 2, q, q, q * 0.3); g.fill(); g.globalAlpha = 1; }
  g.fillStyle = '#ff5a3c'; g.fillRect(X(t) - 1, 0, 3, H); $('time').textContent = `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
  drawMapHead(t);
}
let mapImg = null;
function drawMap() { if (!charts || !peaks) return; const W = map.clientWidth, H = map.clientHeight; mg.fillStyle = '#0b0d1c'; mg.fillRect(0, 0, W, H); mg.fillStyle = '#434c93'; for (let x = 0; x < W; x++) { let p = 0; for (let i = Math.floor(x / W * peaks.length), e = Math.floor((x + 1) / W * peaks.length); i < e; i += 2) if (peaks[i] > p) p = peaks[i]; mg.fillRect(x, H / 2 - p * H / 2, 1, p * H); } for (const n of notes()) { mg.fillStyle = LANES[n.lane].color; mg.fillRect(n.t / dur * W, 5 + n.lane * 7, 1.5, 5); } mapImg = mg.getImageData(0, 0, map.width, map.height); drawMapHead(now()); }
function drawMapHead(t) { if (!mapImg) return; mg.putImageData(mapImg, 0, 0); const W = map.clientWidth, H = map.clientHeight; mg.strokeStyle = '#fff6e0'; mg.lineWidth = 2; mg.strokeRect(view.t / dur * W, 1, roll.clientWidth / view.pps / dur * W, H - 2); mg.fillStyle = '#ff5a3c'; mg.fillRect(t / dur * W - 1, 0, 3, H); }

/* ---------- pointer ---------- */
function at(e) {
  const r = roll.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, lane = Math.floor((y - RULER - WAVE) / laneH()), q = Math.min(laneH() * 0.78, 54) / 2 + 2; let n = null, end = false;
  if (lane >= 0 && lane < 5) for (const m of notes()) { if (m.lane !== lane) continue; const a = X(m.t), z = X(m.t + m.len); if (m.len && Math.abs(x - z) <= HANDLE && x > a + q * 0.6) { n = m; end = true; break; } if (x >= a - q && x <= Math.max(a + q, z)) n = m; }
  return { x, y, lane, n, end };
}
roll.addEventListener('pointerdown', (e) => {
  if (!charts || !$('busy').hidden) return; roll.setPointerCapture(e.pointerId); const p = at(e); hover = null;
  if (p.lane < 0) { drag = { kind: 'pan', x: p.x, t: view.t, moved: false }; return; }
  if (e.button === 2) { if (p.n) { mark(); charts[diff] = notes().filter((m) => m !== p.n && !sel.has(m) || (sel.has(m) && !sel.has(p.n))); sel.clear(); changed(); } return; }
  mark(); let fresh = false; if (!p.n) { const t = snap(T(p.x)); p.n = notes().find((m) => m.lane === p.lane && Math.abs(m.t - t) < 0.02); if (!p.n) { p.n = { t, lane: p.lane, len: 0 }; notes().push(p.n); fresh = true; } }
  if (e.shiftKey && !fresh) { sel.has(p.n) ? sel.delete(p.n) : sel.add(p.n); undo.pop(); fields(); draw(); return; }
  if (!sel.has(p.n)) { sel.clear(); sel.add(p.n); } drag = { kind: p.end || fresh ? 'len' : 'move', n: p.n, x: p.x, lane: p.lane, fresh, moved: fresh, orig: [...sel].map((m) => ({ m, t: m.t, lane: m.lane })) }; changed();
});
roll.addEventListener('pointermove', (e) => {
  if (!charts) return; const p = at(e);
  if (!drag) { roll.style.cursor = p.lane < 0 ? 'grab' : p.end ? 'ew-resize' : p.n ? 'move' : 'copy'; hover = p.lane >= 0 && p.lane < 5 && !p.n && e.pointerType === 'mouse' ? { t: snap(T(p.x)), lane: p.lane } : null; draw(); return; }
  if (drag.kind === 'pan') { if (Math.abs(p.x - drag.x) > 4) { drag.moved = true; if (playing) stop(); view.t = clamp(drag.t - (p.x - drag.x) / view.pps, -1, dur); draw(); } return; }
  if (Math.abs(p.x - drag.x) > 5 || p.lane !== drag.lane) drag.moved = true; if (!drag.moved) return;
  if (drag.kind === 'len') { const e2 = snap(T(p.x)); drag.n.len = e2 - drag.n.t > Math.max(0.09, step() * 0.6) ? r3(e2 - drag.n.t) : 0; } else { const o = drag.orig.find((q) => q.m === drag.n), dt = snap(o.t + (p.x - drag.x) / view.pps) - o.t, dl = clamp(p.lane, 0, 4) - drag.lane; for (const q of drag.orig) { q.m.t = r3(clamp(q.t + dt, 0, dur)); q.m.lane = clamp(q.lane + dl, 0, 4); } } draw();
});
const up = () => { if (!drag) return; const d = drag; drag = null; if (d.kind === 'pan') { if (!d.moved) seek(snap(T(d.x))); return; } if (!d.moved) undo.pop(); dedupe(); changed(); };
roll.addEventListener('pointerup', up); roll.addEventListener('pointercancel', up); roll.addEventListener('pointerleave', () => { hover = null; draw(); }); roll.addEventListener('contextmenu', (e) => e.preventDefault());
// two notes cannot share a lane and a moment
function dedupe() { const seen = new Map(); charts[diff] = notes().filter((n) => { const k = `${n.lane}:${Math.round(n.t * 50)}`, o = seen.get(k); if (o) { if (sel.has(n)) { sel.delete(n); sel.add(o); } return false; } seen.set(k, n); return true; }); }
roll.addEventListener('wheel', (e) => { if (!charts) return; e.preventDefault(); if (e.ctrlKey || e.metaKey) zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - roll.getBoundingClientRect().left); else { if (playing) stop(); view.t = clamp(view.t + (e.deltaY + e.deltaX) / view.pps, -1, dur); draw(); } }, { passive: false });
function zoom(k, x = roll.clientWidth * 0.3) { const t = T(x); view.pps = clamp(view.pps * k, 20, 900); view.t = t - x / view.pps; draw(); }
const mapSeek = (e) => { if (!charts || !(e.buttons & 1)) return; const t = clamp((e.clientX - map.getBoundingClientRect().left) / map.clientWidth, 0, 1) * dur; view.t = t - roll.clientWidth / view.pps * 0.3; seek(t); }; map.addEventListener('pointerdown', (e) => { map.setPointerCapture(e.pointerId); mapSeek(e); }); map.addEventListener('pointermove', mapSeek);

/* ---------- commands ---------- */
const cmd = {
  play: () => (playing ? stop() : play()), undo: () => { if (undo.length) { redo.push(snapshot()); restore(undo.pop()); } }, redo: () => { if (redo.length) { undo.push(snapshot()); restore(redo.pop()); } },
  del: () => { if (!sel.size) return; mark(); charts[diff] = notes().filter((n) => !sel.has(n)); sel.clear(); changed(); }, longer: () => size1(1), shorter: () => size1(-1), zin: () => zoom(1.3), zout: () => zoom(1 / 1.3),
  half: () => { mark(); bpm /= 2; changed(); }, dbl: () => { mark(); bpm *= 2; changed(); }, detect: () => detect(), gen: () => generate(), resnap: () => { mark(); for (const n of notes()) { const e = n.len ? snap(n.t + n.len) : 0; n.t = snap(n.t); n.len = n.len ? r3(Math.max(0, e - n.t)) : 0; } dedupe(); changed(); say('Every note in this difficulty now sits on the grid.'); }, tap: () => tap(performance.now()),
  export: () => { const out = { bpm: r3(bpm), offset: r3(offset), ...(sections?.length ? { sections } : {}), difficulties: Object.fromEntries(DIFFS.map((d) => [d, charts[d].map((n) => ({ t: r3(n.t), lane: n.lane, len: r3(n.len) }))])) }, a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' })); a.download = `${name}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); say(`Saved ${name}.json. Put it in assets/charts to use it in the game.`); },
};
function size1(k) { if (!sel.size) return; mark(); const s = Math.max(step(), beat() / 8); for (const n of sel) n.len = r3(Math.max(0, n.len + k * s)); changed(); }
// Fits a straight line through the taps, which gives tempo and offset together.
function tap(ms) {
  if (!playing) { say('Press Play first, then tap along with the beat.'); return; } const t = now() - (performance.now() - ms) / 1000 * rate; if (taps.length && t - taps[taps.length - 1] > 2.5) taps = []; if (taps.length && t < taps[taps.length - 1]) taps = []; taps.push(t); const n = taps.length; if (n < 6) { say(`Keep tapping: ${n} of 6.`); return; }
  const gaps = taps.slice(1).map((v, i) => v - taps[i]).sort((a, b) => a - b), m = gaps[gaps.length >> 1], k = taps.map((v) => Math.round((v - taps[0]) / m)), ak = k.reduce((a, b) => a + b) / n, at_ = taps.reduce((a, b) => a + b) / n; let u = 0, d = 0; k.forEach((v, i) => { u += (v - ak) * (taps[i] - at_); d += (v - ak) ** 2; }); const p = u / d; if (n === 6) mark(); bpm = 60 / p; if (n >= 8 && Math.abs(bpm - Math.round(bpm)) < 0.35) bpm = Math.round(bpm); const b = beat(); offset = r3((((at_ - ak * p) % b) + b) % b); changed(); say(`${n} taps: ${+bpm.toFixed(2)} BPM. Keep going for a steadier reading, or press Detect.`);
}
for (const [k, f] of Object.entries(cmd)) if (k !== 'tap') $(k).addEventListener('click', (e) => { f(); e.currentTarget.blur(); }); $('tap').addEventListener('pointerdown', (e) => { e.preventDefault(); tap(e.timeStamp); });
$('speed').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const was = !!playing; stop(); rate = +b.dataset.v; for (const x of $('speed').children) x.classList.toggle('on', x === b); b.blur(); if (was) play(); });
$('bpm').addEventListener('change', (e) => { const v = +e.target.value; if (v >= 40 && v <= 300) { mark(); bpm = v; } e.target.blur(); changed(); }); $('offset').addEventListener('change', (e) => { mark(); offset = +e.target.value / 1000; e.target.blur(); changed(); }); $('snap').addEventListener('change', (e) => { e.target.blur(); draw(); });
$('song').append(new Option('Choose a track', ''), ...CHARACTERS.map((c) => new Option(`${c.name}, ${c.world}`, c.id))); $('song').addEventListener('change', (e) => { const v = e.target.value; e.target.blur(); if (v) open('char', v); });
$('file').addEventListener('change', (e) => { if (e.target.files[0]) open('file', e.target.files[0]); e.target.value = ''; }); $('chartfile').addEventListener('change', async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) readChart(f); });
async function readChart(f) { try { const c = validateChart(JSON.parse(await f.text())); if (!c) throw 0; if (!charts) { say('Open the song first, then its chart.'); return; } mark(); ({ bpm, offset } = c); sections = c.sections ?? sections; charts = c.difficulties; sel.clear(); changed(); say(`Opened ${f.name}.`); } catch { say(`${f.name} is not a chart file.`); } }
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drop'); }); addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); }); addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); const f = e.dataTransfer.files[0]; if (f) (/\.json$/i.test(f.name) ? readChart(f) : open('file', f)); });
addEventListener('keydown', (e) => {
  if (!charts || ['INPUT', 'SELECT'].includes(document.activeElement?.tagName) && document.activeElement.type !== 'checkbox') return; const mod = e.ctrlKey || e.metaKey, c = e.code, live = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG'].indexOf(c);
  if (mod && c === 'KeyZ') (e.shiftKey ? cmd.redo : cmd.undo)(); else if (mod && c === 'KeyY') cmd.redo(); else if (mod && c === 'KeyA') { sel = new Set(notes()); fields(); draw(); } else if (mod && c === 'KeyC') { const s = [...sel].sort((a, b) => a.t - b.t); clip = s.map((n) => ({ ...n, t: n.t - s[0].t })); say(`Copied ${clip.length} notes.`); } else if (mod && c === 'KeyV') { if (!clip.length) return; mark(); const t = snap(now()); sel = new Set(clip.map((n) => ({ ...n, t: r3(t + n.t) }))); notes().push(...sel); dedupe(); changed(); }
  else if (mod) return; else if (c === 'Space') { if (!e.repeat) cmd.play(); } else if (c === 'Delete' || c === 'Backspace') cmd.del(); else if (c === 'KeyT') { if (!e.repeat) tap(e.timeStamp); } else if (c === 'Home') seek(0);
  else if (live >= 0 && !e.repeat) { mark(); const n = { t: snap(playing ? now() - (performance.now() - e.timeStamp) / 1000 * rate : pos), lane: live, len: 0 }; sel = new Set([n]); notes().push(n); dedupe(); changed(); }
  else if (c.startsWith('Arrow')) { if (sel.size && !(e.altKey)) { mark(); const dt = c === 'ArrowLeft' ? -step() : c === 'ArrowRight' ? step() : 0, dl = c === 'ArrowUp' ? -1 : c === 'ArrowDown' ? 1 : 0; for (const n of sel) { if (e.shiftKey && dt) n.len = r3(Math.max(0, n.len + dt)); else { n.t = r3(clamp(n.t + dt, 0, dur)); n.lane = clamp(n.lane + dl, 0, 4); } } dedupe(); changed(); } else if (c === 'ArrowLeft' || c === 'ArrowRight') { view.t += c === 'ArrowLeft' ? -beat() : beat(); draw(); } } else if (c === 'Escape') { sel.clear(); fields(); draw(); } else return;
  e.preventDefault();
});
addEventListener('resize', size); addEventListener('visibilitychange', () => { if (document.hidden) stop(); }); fields();
window.__editor = { get state() { return { name, bpm, offset, charts, diff, pos: now(), playing: !!playing, rate, sel: sel.size, dur, view }; }, X, Y, laneH };
