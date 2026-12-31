// Game flow: title, hub, loading tunnel, play, pause, results. One rAF loop drives everything.
import { BOSS_UNLOCK } from './config.js';
import { CHARACTERS, SHARED_SONG, byId } from './characters.js';
import { AudioEngine, hasSong } from './audio.js';
import { Input, DEFAULT_KEYS, DEFAULT_PAD, keyLabel } from './input.js';
import { Session, prepareNotes, planGrabs } from './scoring.js';
import { DIFFS, DIFF_LANES, forThumbs } from './chart.js';
import { Gfx, Tunnel } from './effects.js';
import { Highway } from './highway.js';
import { Stage, Hub } from './stage.js';
import { UI, h } from './ui.js';
import { Lesson, LESSON_BPM } from './lesson.js';

/* ---------- saved data ---------- */
const KEY = 'gd.save.v1';
const store = {
  data: { settings: {}, best: {}, finished: [], last: { id: 'guac', diff: 'medium' }, taught: false },
  load() { try { const d = JSON.parse(localStorage.getItem(KEY)); if (d) Object.assign(this.data, d); this.tidy(); } catch { /* private mode or damaged data: start fresh */ } },
  // earlier versions saved runs with no points at all and counted them as finished
  tidy() { const D = this.data; for (const id of Object.keys(D.best)) { let cut = false; for (const k of Object.keys(D.best[id])) if (!(D.best[id][k].score > 0)) { delete D.best[id][k]; cut = true; } if (!Object.keys(D.best[id]).length) { delete D.best[id]; if (cut) D.finished = D.finished.filter((x) => x !== id); } } },
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage unavailable */ } },
  best(id, d) { return this.data.best[id]?.[d]; }, get finished() { return this.data.finished; },
  wipe() { this.data.best = {}; this.data.finished = []; this.save(); },
};
store.load();
const settings = store.data.settings = { speed: 1, noFail: false, strum: false, pads: 'auto', haptics: true, unlockAll: false, musicVol: 0.85, sfxVol: 0.6, audioOffset: 0, visualOffset: 0, quality: 'auto', reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, keys: structuredClone(DEFAULT_KEYS), pad: structuredClone(DEFAULT_PAD), ...store.data.settings };

// The lane keys used to be A S D J K. Move players who never changed them to the new ones, once.
if (settings.keysV !== 2) { if (settings.keys.lanes.join() === 'KeyA,KeyS,KeyD,KeyJ,KeyK') settings.keys.lanes = [...DEFAULT_KEYS.lanes]; settings.keysV = 2; }

const params = new URLSearchParams(location.search), AUTO = params.has('autoplay');   // ?autoplay plays itself, scores are not saved
const LEAD_IN = 3, COUNT = 0.7;
const audio = new AudioEngine(settings), input = new Input(settings), gfx = new Gfx(document.getElementById('gl'), settings);
let state = 'boot', hub, tunnel, highway, stage = null, sess = null, song = null, ch = byId(store.data.last.id) || CHARACTERS[0], diff = store.data.last.diff, fly = 0, flyTo = 0, tunnelFade = 0, abort = null, pausedAt = 0, countEnd = -1, kickI = 0, endAt = 0, cal = null, lesson = null, nextSong = null, token = 0, touchSeen = matchMedia('(pointer: coarse)').matches;
// A character with no song to play is locked. The boss also has to be earned, but only once enough others have songs of their own.
const own = new Set(), music = new Set(), bossGate = () => [...own].filter((id) => id !== 'strings').length >= BOSS_UNLOCK;
const lockOf = (c) => (!music.has(c.id) ? 'music' : c.boss && !unlocked() ? 'boss' : null);
const unlocked = () => settings.unlockAll || !bossGate() || store.finished.filter((x) => x !== 'strings').length >= BOSS_UNLOCK;
const usePads = () => (settings.pads === 'auto' ? touchSeen : settings.pads === 'on');
const inPlay = () => state === 'play' || state === 'count';

/* ---------- actions the UI can trigger ---------- */
const act = {
  async start() { if (state !== 'title') return; await audio.unlock(); audio.play('ok', 0.5); goHub(); },
  select(id) { if (state !== 'hub') return; if (id === ch.id) return; ch = byId(id); audio.play('move', 0.35, 0, 1 + CHARACTERS.indexOf(ch) * 0.03); showHub(); },
  step(k) { const i = CHARACTERS.indexOf(ch); act.select(CHARACTERS[(i + k + CHARACTERS.length) % CHARACTERS.length].id); },
  stepDiff(k) { act.difficulty(DIFFS[Math.max(0, Math.min(3, DIFFS.indexOf(diff) + k))]); },
  difficulty(d) { if (d === diff) return; diff = d; audio.play('move', 0.3); showHub(); },
  play() { if (state !== 'hub' || lockOf(ch)) return; if (!AUTO && !store.data.taught && !store.finished.length && !Object.keys(store.data.best).length) { audio.play('move', 0.3); ui.intro(true); } else enterWorld(); },
  introYes() { ui.intro(false); enterWorld(true); }, introNo() { taught(); ui.intro(false); enterWorld(); }, introClose() { ui.intro(false); audio.play('back', 0.3); },
  learn() { closeSettings(); if (state !== 'hub') return; if (lockOf(ch)) { ch = firstOpen(); showHub(); } enterWorld(true); },
  toSong() { taught(); song = nextSong; audio.play('ok', 0.4); startSong(); }, relearn() { audio.play('ok', 0.4); startLesson(); },
  cancelLoad() { if (state !== 'loading') return; token++; warm = null; abort?.abort(); dropStage(); goHub(); },
  pause() { if (inPlay()) pause(); }, resume() { if (state === 'paused') resume(); },
  retry() { audio.play('ok', 0.4); if (lesson) startLesson(); else startSong(); }, noFailRetry() { settings.noFail = true; store.save(); startSong(); },
  quit() { audio.play('back', 0.4); audio.stopTrack(); dropStage(); goHub(); },
  special(ms) { if (inPlay()) { void ms; sess.special(); } },
  settings() { openSettings(); }, closeTop() { if (cal) closeCal(); else closeSettings(); }, capturing: () => !!input.capture,
};
const ui = new UI(document.getElementById('ui'), store, act);

/* ---------- screens ---------- */
const firstOpen = () => CHARACTERS.find((c) => !lockOf(c)) ?? CHARACTERS[0];
function goHub() { state = 'hub'; input.enabled = false; flyTo = 0; fly = 0; tunnelFade = 0; ui.only('hub'); showHub(); audio.startAmbience(); }
function showHub() { ui.theme(ch); ui.setHub(ch, diff, lockOf); labelTrack(ch); hub.setCharacter(ch, true); store.data.last = { id: ch.id, diff }; store.save(); warmSoon(); }
let warm = null;   // audio being prepared for the selected world while the player reads its panel
function prepare(c) {
  if (warm?.id === c.id) return warm; warm?.ctl.abort(); const w = warm = { id: c.id, ctl: new AbortController(), on: null, p: 0, m: '' };
  w.job = audio.load(c, { signal: w.ctl.signal, onProgress: (p, m) => { w.p = p; w.m = m ?? w.m; w.on?.(w.p, w.m); } }); w.job.catch(() => { if (warm === w) warm = null; }); return w;
}
let warmTimer = 0; const warmSoon = () => { clearTimeout(warmTimer); if (warm && warm.id !== ch.id) { warm.ctl.abort(); warm = null; } warmTimer = setTimeout(() => { if (state === 'hub' && !lockOf(ch)) prepare(ch); }, 800); };
const labelTrack = (c) => ui.setTrackLabel(!music.has(c.id) ? '' : c.song.title ? `${c.song.title}${c.song.artist ? `, ${c.song.artist}` : ''}` : c.song.file.split('/').pop());
function openSettings() {
  const from = state, inGame = state === 'paused'; if (!['hub', 'paused'].includes(state)) return; audio.play('move', 0.3);
  ui.settings(settings, { inGame, input, bossGate: bossGate(), onClose: () => closeSettings(), onCalibrate: () => openCal(), onChange: (k) => { store.save(); if (/Vol/.test(k)) audio.applyVolumes(); if (k === 'quality') { gfx.scaleDown = 1; resize(); } if (k === 'keys') ui.setKeys(settings); if (k === 'pads') resize(); if (k === 'unlockAll' || k === 'wipe') ui.setHub(ch, diff, lockOf); if (sess) { sess.noFail = settings.noFail || !!lesson; sess.strum = settings.strum; highway.speed = speedFor(); ui.hud.classList.toggle('nofail', settings.noFail); } } });
  settingsFrom = from; ui.show('settings', true);
}
let settingsFrom = 'hub'; function closeSettings() { input.capture = null; ui.show('settings', false); audio.play('back', 0.3); if (settingsFrom === 'hub') showHub(); }

/* ---------- entering a world ---------- */
const speedFor = () => ({ easy: 9, medium: 10, hard: 11, expert: 12 }[lesson ? 'easy' : diff] * settings.speed);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
function dropStage() { sess = null; lesson = null; nextSong = null; if (stage) { stage.dispose(); stage = null; gfx.disposeComposer(); gfx.renderer.renderLists.dispose(); } }
async function enterWorld(teach = false) {
  const my = ++token, me = ch; state = 'loading'; abort = new AbortController(); audio.stopAmbience(); audio.play('portal', 0.5); flyTo = 1; tunnel.colors(me.colors); tunnel.u.uP.value = 0; prog = 0; ui.setLoading(me); ui.only();
  clearTimeout(warmTimer); const w = prepare(me), track = w.job; abort = w.ctl; w.on = (p, m) => { if (my === token) { prog = p; ui.progress(p, m); } }; w.on(w.p, w.m);
  await wait(settings.reduced ? 300 : 1350); if (my !== token) return; ui.show('loading', true); tunnelFade = 1; await wait(60);
  try {
    const s = new Stage(gfx, me); await s.load(); if (my !== token) { s.dispose(); return; } stage = s;
    song = await track; warm = null; if (my !== token) return; stage.update(0.016, idle()); gfx.renderer.compile(stage.scene, stage.camera); gfx.renderer.compile(highway.scene, highway.camera);
    await document.fonts.ready; await wait(120); if (my !== token) return; nextSong = song; if (teach) startLesson(); else startSong(); audio.play('boom', 0.35);
  } catch (e) { if (my !== token || e.name === 'AbortError') return; console.error(e); state = 'error'; audio.stopTrack(); dropStage(); ui.errMsg.textContent = `This world did not load: ${e.message}`; ui.only('error'); ui.focus('error'); }
}
let prog = 0; const idle = () => ({ t: 0, beat: 0, kick: 0, f: audio.f, power: false, energy: 0.2, combo: 0, laneX: 0, reduced: settings.reduced, touch: usePads(), live: 0 });

/* ---------- playing ---------- */
function startSong() {
  lesson = null;
  const c = song.chart, list = c.difficulties[diff], notes = prepareNotes(usePads() ? forThumbs(list, c) : list, c, song.start, song.end), lanes = Math.max(DIFF_LANES[diff], ...notes.map((n) => n.lane + 1));
  sess = new Session({ notes, bpm: c.bpm, difficulty: diff, noFail: settings.noFail, strum: settings.strum, grabs: ch.boss ? planGrabs(notes, song.start, song.end, lanes, song.sections.filter((s) => s.drop).map((s) => s.t)) : [], on: onEvent });
  begin(notes, lanes);
}
function begin(notes, lanes) {
  const c = song.chart; highway.setup(ch.colors, notes, { bpm: c.bpm, offset: c.offset, lanes, speed: speedFor() }); kickI = 0; endAt = 0; dropAt = null; stage.lanes = lanes; stage.perf.pose = 0; stage.perf.slump = 0; stage.perf.lastBar = -1; if (stage.perf.cur) stage.perf.show(0);
  ui.setHud(ch, song, diff, settings); ui.only('hud'); resize(); input.releaseAll(); input.enabled = true; state = 'play'; countEnd = -1; tunnelFade = 0; ui.count(0); audio.start(song, lesson ? 0 : song.start - LEAD_IN, 0.12); if (AUTO) bot.reset(); document.activeElement?.blur();
}
/* ---------- tutorial ---------- */
function taught() { store.data.taught = true; store.save(); }
function startLesson() {
  const lanes = DIFF_LANES[diff], notes = []; song = audio.lessonSong(LESSON_BPM);
  sess = new Session({ notes, bpm: LESSON_BPM, difficulty: 'easy', noFail: true, strum: settings.strum, on: onEvent });
  lesson = new Lesson({ sess, lanes, lead: 24 / (9 * settings.speed), on: onLesson }); ui.coach(null); begin(notes, lanes);
}
function onLesson(type, step, i) {
  const tip = () => ui.coach(step, { i, n: lesson.steps.length, lanes: highway.lanes, settings, touch: usePads(), again: type === 'again' });
  if (type === 'step' || type === 'again') { tip(); if (type === 'again') audio.play('back', 0.3); }
  else if (type === 'pass') { ui.callout(['Nice', 'Great', 'You got it'][i % 3], 'gold'); if (step.notes) audio.play('ok', 0.35); }
  else if (type === 'done') { state = 'results'; taught(); lesson = null; input.enabled = false; input.releaseAll(); audio.stopTrack(); stage.perf.finale(true); audio.play('ready', 0.5); ui.only('ready'); ui.focus('ready'); }
}
const judgeTime = (ms) => audio.songTime(ms) - settings.audioOffset / 1000;
function pause() { if (!inPlay()) return; const t = judgeTime(performance.now()) + settings.audioOffset / 1000; pausedAt = state === 'count' ? pausedAt : t; state = 'paused'; input.enabled = false; input.releaseAll(); audio.stopTrack(); ui.count(0); ui.show('pause', true); ui.focus('pause'); }
// The road rolls back three counts and glides into the exact spot where the music stops being paused.
async function resume() { if (state !== 'paused') return; state = 'count'; ui.show('pause', false); await audio.unlock(); if (state !== 'count') return; input.enabled = true; countEnd = pausedAt; audio.start(song, pausedAt, COUNT * 3); audio.track.back && muteBefore(); document.activeElement?.blur(); }
function muteBefore() { for (let i = 0; i < 3; i++) audio.play('tick', 0.45, audio.ctx.currentTime + i * COUNT + 0.02); }

function onEvent(type, a, b, c) {
  const red = settings.reduced;
  switch (type) {
    case 'hit': highway.hit(a.lane, b, a.star, red); ui.judge(b, c); audio.hitMusic(a.holding || sess.active.some(Boolean), sess.power); stage.play(a.lane, highway.lanes, a.star || sess.groups[a.group].length > 1); if (lesson) audio.play('note', 0.5, 0, 2 ** ([0, 3, 5, 7, 10][a.lane] / 12)); stage.perf.react(sess.groups[a.group].length > 1 ? 'big' : 'hit', (a.lane - (highway.lanes - 1) / 2) / 2); laneX = a.lane - 2; break;
    case 'miss': ui.judge('miss'); if (performance.now() - lastMiss > 90) { audio.play('miss', song.lead ? 0.42 : 0.18); lastMiss = performance.now(); } audio.missMusic(); stage.perf.react('miss'); stage.out(); break;
    case 'stray': audio.play('miss', 0.16); break;
    case 'sustainEnd': case 'drop': if (!sess.active.some((n) => n && n !== a)) audio.holdEnd(type === 'drop'); break;
    case 'combo': ui.callout(a >= 50 ? `${a} combo` : `${a} combo, x${sess.comboMult}`); break;
    case 'break': ui.callout('Combo lost', 'bad'); break;
    case 'ready': audio.play('ready', 0.45); ui.callout('Portal Power ready', 'gold'); break;
    case 'power': audio.play('power', 0.5); stage.perf.react('power'); ui.callout('Portal Power', 'gold'); break;
    case 'grabWarn': audio.play('grab', 0.4); ui.grab(a, keyLabel(settings.keys.lanes[a.lane])); break;
    case 'grab': audio.play('snap', 0.45); ui.grab(a, keyLabel(settings.keys.lanes[a.lane])); break;
    case 'grabTap': audio.play('tap', 0.5, 0, 1 + a.taps * 0.09); highway.flash[a.lane] = 0.7; ui.grab(a, keyLabel(settings.keys.lanes[a.lane])); break;
    case 'grabFree': audio.play('snap', 0.6, 0, 1.4); highway.snap(a.lane); ui.grab(null); ui.callout('Broke free', 'gold'); break;
    case 'grabLost': ui.grab(null); ui.callout('He kept those notes', 'bad'); stage.perf.react('big'); break;
    case 'fail': fail(); break;
    default:
  }
}
let laneX = 0, lastMiss = 0, dropAt = null;
function fail() { state = 'failed'; input.enabled = false; audio.collapse(); stage.perf.finale(false); const my = token, s = sess; const p = Math.round(100 * Math.max(0, (s.t - song.start) / (song.end - song.start))); setTimeout(() => { if (my !== token || state !== 'failed' || sess !== s) return; audio.stopTrack(); ui.failMsg.textContent = `You made it ${p}% of the way through ${ch.world}.`; ui.show('fail', true); ui.focus('fail'); }, 1500); }
function finish() {
  state = 'results'; input.enabled = false; input.releaseAll(); audio.stopTrack(); const r = sess.result(), prev = store.best(ch.id, diff); let boss = false; stage.perf.finale(true); audio.play('ok', 0.5);
  if (!AUTO) { const was = unlocked(); if (r.cleared && !store.finished.includes(ch.id)) store.finished.push(ch.id); boss = !was && unlocked(); if (r.score > (prev?.score ?? 0)) (store.data.best[ch.id] ??= {})[diff] = { score: r.score, stars: r.stars, acc: r.accuracy, combo: r.maxCombo, fc: r.fullCombo }; store.save(); }
  ui.results(ch, song, diff, r, prev, boss, !unlocked()); ui.only('results'); ui.focus('results');
}

input.bind({
  press(l, ms) { if (!sess || !inPlay() || l >= highway.lanes) return; const t = judgeTime(ms); ui.setPad(l, true); if (state === 'count' && t < pausedAt - 0.13) { sess.down[l] = true; return; } sess.press(l, t); },
  release(l, ms) { if (!sess || !audio.track) { if (sess) { sess.down[l] = false; } ui.setPad(l, false); return; } sess.release(l, judgeTime(ms)); ui.setPad(l, false); },
  strum(ms) { if (inPlay()) sess.strumHit(judgeTime(ms)); }, special() { act.special(); }, pause() { act.pause(); },
  chord: (l, ms) => (sess && inPlay() && l < highway.lanes ? sess.chordAt(l, judgeTime(ms)) : null), aim(l) { ui.aim(l); },
});
input.attachTouch(ui.zone, (x, y) => ui.laneAt(x, y));

// Plays exactly on time; used for ?autoplay and for testing sync and rendering.
const bot = { i: 0, rel: [], reset() { this.i = 0; this.rel = []; }, step(t) { const N = sess.notes; for (; this.i < N.length && N[this.i].t <= t; this.i++) { const n = N[this.i]; if (n.state) continue; sess.press(n.lane, n.t); this.rel.push([n.t + Math.max(0.05, n.len), n.lane]); } this.rel = this.rel.filter(([e, l]) => { if (t < e) return true; sess.release(l, e); return false; }); for (const g of sess.grabs) if (g.state === 'held' && t > g.t + 0.2 * (g.taps + 1)) sess.press(g.lane, t); if (sess.meter >= 1) sess.special(); } };

/* ---------- calibration ---------- */
function openCal() {
  audio.stopAmbience(); ui.show('settings', false); cal = { mode: 'audio', taps: [], next: 0, k: 0, beat: 60 / 100 }; const B = ui.calBox;
  const dot = h('div', { class: 'cdot' }), track = h('div', { class: 'ctrack' }, dot, h('i')), msg = h('p', { class: 'hint' }), out = h('output'), tap = h('button', { class: 'btn big tapper' }, 'Tap here'), tabs = ['audio', 'visual'].map((m) => h('button', { class: 'diff', onclick: () => mode(m) }, m === 'audio' ? 'Audio' : 'Visual')), keep = h('button', { class: 'btn', onclick: () => save() }, 'Use this value');
  const mode = (m) => { cal.mode = m; cal.taps = []; cal.res = null; tabs.forEach((t, i) => t.classList.toggle('on', (i === 0) === (m === 'audio'))); track.hidden = m === 'audio'; msg.textContent = m === 'audio' ? 'Listen to the clicks and tap along with each one. Eight taps or more give a good reading.' : 'The sound is off. Tap each time the dot crosses the line.'; show(); };
  const show = () => { const n = cal.taps.length, cur = m2(cal.mode); if (n >= 6) { const s = [...cal.taps].sort((a, b) => a - b), q = s.slice(Math.floor(n / 4), Math.ceil(n * 3 / 4)); cal.res = Math.round(q.reduce((a, b) => a + b, 0) / q.length * 1000); } out.textContent = cal.res == null ? `${n} of 6 taps. Saved value: ${cur} ms.` : `Measured ${cal.res} ms from ${n} taps. Saved value: ${cur} ms.`; keep.disabled = cal.res == null; };
  const m2 = (m) => settings[m === 'audio' ? 'audioOffset' : 'visualOffset'], save = () => { settings[cal.mode === 'audio' ? 'audioOffset' : 'visualOffset'] = cal.res; store.save(); audio.play('ok', 0.4); cal.taps = []; cal.res = null; show(); };
  const hit = (ms) => { const p = audio.clock.at(ms) - cal.t0 - audio.latency, d = p - Math.round(p / cal.beat) * cal.beat; if (p < 0) return; cal.taps.push(d); if (cal.taps.length > 24) cal.taps.shift(); show(); tap.animate([{ transform: 'scale(.95)' }, { transform: 'scale(1)' }], { duration: 120 }); };
  tap.addEventListener('pointerdown', (e) => { e.preventDefault(); hit(e.timeStamp); }); cal.key = (e) => { if (e.repeat || e.code === 'Escape' || e.code === 'Tab') return; if (['Space', 'Enter', ...settings.keys.lanes].includes(e.code)) { if (e.code === 'Enter' && document.activeElement !== tap && document.activeElement?.tagName === 'BUTTON') return; e.preventDefault(); hit(e.timeStamp); } }; addEventListener('keydown', cal.key);
  B.replaceChildren(h('div', { class: 'shead' }, h('h2', {}, 'Calibration'), h('button', { class: 'btn', onclick: () => closeCal() }, 'Done')), h('div', { class: 'diffs' }, tabs), msg, track, tap, out, keep, h('p', { class: 'hint' }, 'Do the audio test first, with the headphones or speakers you will play on.'));
  cal.dot = dot; cal.t0 = audio.ctx.currentTime + 0.5; cal.k = 0; mode('audio'); ui.show('calibrate', true); tap.focus();
}
function closeCal() { removeEventListener('keydown', cal.key); cal = null; ui.show('calibrate', false); audio.startAmbience(); openSettings(); }
function stepCal(ts) {   // clicks are queued on the audio clock a little ahead
  while (cal.t0 + cal.k * cal.beat < audio.ctx.currentTime + 0.25) { if (cal.mode === 'audio') audio.play(cal.k % 4 ? 'tick' : 'go', 0.6, cal.t0 + cal.k * cal.beat); cal.k++; }
  const p = (audio.clock.at(ts) - cal.t0 - audio.latency) / cal.beat, x = p - Math.floor(p); cal.dot.style.left = `${((x + 0.5) % 1) * 100}%`;
}

/* ---------- frame ---------- */
let prev = 0;
function frame(ts) {
  requestAnimationFrame(frame); const dt = Math.min(0.05, Math.max(0.001, (ts - prev) / 1000)); if (prev && state === 'play' && settings.quality === 'auto') gfx.watch((ts - prev) / 1000); prev = ts;   // loading work must not count as a slow GPU
  input.poll(); const f = audio.features(); if (cal) stepCal(ts);
  if (state === 'hub' || state === 'loading' || state === 'error') {
    fly = flyTo ? Math.min(1, fly + dt / 1.35) : 0;
    if (tunnelFade > 0) { const u = tunnel.u; u.uFade.value += (1 - u.uFade.value) * Math.min(1, dt * 6); hub.shared.uT.value += dt; u.uP.value += (prog - u.uP.value) * Math.min(1, dt * 6); u.uAsp.value = gfx.aspect; u.uCY.value = 0.24; const r = gfx.renderer; r.setRenderTarget(null); r.clear(); r.render(tunnel.scene, tunnel.camera); }
    else { tunnel.u.uFade.value = 0; hub.update(dt, { fly, reduced: settings.reduced, f }); gfx.render(hub.scene, hub.camera, null, null, 0.42); }
    return;
  }
  if (!stage || !sess) return;
  const run = audio.track && inPlay(), t = run ? judgeTime(ts) : sess.t > -1e8 ? sess.t : song.start, tv = t + settings.visualOffset / 1000, bpm = song.chart.bpm, beat = (tv - song.chart.offset) * bpm / 60;
  if (run) {
    if (state === 'count') { const left = countEnd - t; ui.count(left > 0 ? Math.min(3, Math.ceil(left / COUNT)) : 0); if (left <= 0) { state = 'play'; ui.count(0); } }
    if (state === 'play') { if (AUTO) bot.step(t); sess.update(t); lesson?.update(t); }
    if (state !== 'play' && state !== 'count') return;   // the tutorial just ended
    if (state === 'play' && t > song.end + 0.3 && !endAt) endAt = ts; if (state === 'play' && endAt && ts - endAt > 500) { finish(); return; }
  }
  // kick pulse: the composed kicks for demo tracks, the beat plus detected bass hits for MP3s
  let kick = 0; if (run && t > song.start) { if (song.kicks) { const K = song.kicks; while (kickI < K.length - 1 && K[kickI + 1] <= tv) kickI++; while (kickI > 0 && K[kickI] > tv) kickI--; if (K[kickI] <= tv) kick = Math.exp(-(tv - K[kickI]) * 9); } else { const ph = beat - Math.floor(beat); kick = Math.max(f.hit * 0.8, Math.exp(-ph * 5) * f.bass * 0.9); } }
  let energy = 0.25; if (run) { if (song.sections.length) { for (const s of song.sections) if (s.t <= t) energy = s.energy; } else energy = Math.min(1, 0.15 + f.level * 1.25); } else if (state === 'results') energy = 0.45;
  // the last two bars before a big drop pull the camera in and dim the lights; the drop lets it all go
  let build = 0; if (run && state === 'play') for (const s of song.sections) if (s.drop) { const left = s.t - tv, span = 480 / bpm; if (s.drop >= 1 && left > 0 && left < span) build = 1 - left / span; if (left <= 0 && left > -0.25 && dropAt !== s) { dropAt = s; stage.drop(s.drop); highway.drop(s.drop); } }
  stage.update(dt, { t: tv, beat: run ? beat : ts / 600, kick, f, power: sess.power && run, energy, combo: sess.combo, mult: sess.comboMult, held: run ? sess.active : null, build, laneX: nextLane(tv), reduced: settings.reduced, touch: usePads(), live: run && t > song.start - 0.2 ? 1 : state === 'results' ? 0.8 : 0 });
  const showHw = inPlay() || state === 'paused' || state === 'failed';
  if (showHw) { highway.update(tv, dt, { sess, f, kick, power: stage.pw, reduced: settings.reduced }); ui.update(sess, Math.max(0, Math.min(1, (t - song.start) / (song.end - song.start))), kick, settings.reduced); }
  gfx.render(stage.scene, stage.camera, showHw ? highway.scene : null, highway.camera, 0.42 + 0.25 * stage.pw + 1.6 * stage.punch);
}
// the boss's eye watches the next note to arrive
function nextLane(t) { for (let i = highway.from; i < sess.notes.length; i++) { const n = sess.notes[i]; if (n.t > t) { laneX = (n.lane - 2) / 2; break; } } return laneX; }

/* ---------- boot ---------- */
function resize() { gfx.resize(); highway.layout(usePads()); if (sess) ui.layoutHud(highway, usePads(), highway.lanes); }
addEventListener('resize', () => { if (highway) resize(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (inPlay()) pause(); audio.ctx?.suspend(); } else if (audio.ctx) audio.ctx.resume().catch(() => {}); });
addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !touchSeen) { touchSeen = true; if (highway) resize(); } if (audio.ctx && audio.ctx.state !== 'running' && !document.hidden) audio.ctx.resume().catch(() => {}); }, true);
gfx.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (inPlay()) pause(); ui.errMsg.textContent = 'The graphics driver reset. Reload the page to continue.'; ui.only('error'); });

(async () => {
  ui.theme(ch); ui.only('title'); ui.startBtn.disabled = true; ui.startBtn.textContent = 'Loading';
  hub = new Hub(gfx); tunnel = new Tunnel(hub.shared); highway = new Highway(gfx);
  await Promise.all([hub.load(), highway.init(), ...CHARACTERS.map(async (c) => { if (await hasSong(c.song.file)) own.add(c.id); })]); for (const c of CHARACTERS) { if (!own.has(c.id) && own.has(SHARED_SONG)) c.song = byId(SHARED_SONG).song; if (own.has(c.id) || own.has(SHARED_SONG)) music.add(c.id); } if (lockOf(ch)) { ch = firstOpen(); ui.theme(ch); } resize(); hub.setCharacter(ch, true); hub.update(0.016, {}); gfx.renderer.compile(hub.scene, hub.camera);
  state = 'title'; ui.startBtn.disabled = false; ui.startBtn.textContent = 'Start'; ui.startBtn.focus({ preventScroll: true }); requestAnimationFrame(frame);
})().catch((e) => { console.error(e); ui.startBtn.textContent = 'This browser cannot run WebGL 2'; });

// Read-only handle for testing from the console.
window.__game = { get state() { return state; }, get sess() { return sess; }, get song() { return song; }, get stage() { return stage; }, audio, gfx, input, settings, store, act, _cal: () => cal, get highway() { return highway; }, get hub() { return hub; }, get lesson() { return lesson; } };
