// All DOM: title, hub, loading, HUD, pause, results, settings, calibration.
import { GAME_TITLE, HUB_NAME, ART, LANES, BOSS_UNLOCK } from './config.js';
import { CHARACTERS } from './characters.js';
import { DIFFS, DIFF_NAMES } from './chart.js';
import { keyLabel, padLabel, DEFAULT_KEYS, DEFAULT_PAD } from './input.js';
import { loadImage } from './effects.js';

export const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'html') e.innerHTML = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false)); return e;
};
const fmt = (n) => Math.round(n).toLocaleString('en-US'), pct = (a) => `${(a * 100).toFixed(1)}%`;
const img = (f, cls, alt = '') => h('img', { src: ART + f, class: cls, alt, draggable: 'false' });
export const fontOf = (ch) => `font-family:'${ch.font}',Unbounded,sans-serif;${ch.italic ? 'font-style:italic;' : ''}${ch.bold || ch.italic ? 'font-weight:700;' : 'font-weight:400;'}`;
const starRow = (n, cls = '') => h('span', { class: `stars ${cls}`, role: 'img', 'aria-label': `${n} of 5 stars` }, [1, 2, 3, 4, 5].map((i) => h('i', { class: i <= n ? 'on' : '', style: `--i:${i}` })));

// Bodhi and Dr. String Fingers have no portrait file, so theirs is cropped from the performer art.
export function portrait(ch, cls = '') {
  if (ch.art.pfp) return img(`${ch.art.pfp}.webp`, `pfp ${cls}`, ch.name);
  const c = h('canvas', { width: 400, height: 400, class: `pfp ${cls}`, role: 'img', 'aria-label': ch.name }), [f, x, y, s] = ch.art.crop;
  loadImage(`${f}.webp`).then((i) => { const g = c.getContext('2d'), gr = g.createRadialGradient(200, 170, 30, 200, 200, 290); gr.addColorStop(0, ch.colors[1]); gr.addColorStop(1, ch.colors[0]); g.fillStyle = gr; g.fillRect(0, 0, 400, 400); const w = i.width * s, k = 400 / w; g.drawImage(i, -i.width * x * k, 16 - i.height * y * k, i.width * k, i.height * k); }).catch(() => {});
  return c;
}

export class UI {
  constructor(root, store, act) {
    this.root = root; this.store = store; this.act = act; this.screens = {}; document.title = GAME_TITLE; this.stack = [];
    this.live = h('div', { class: 'sr', 'aria-live': 'polite' }); root.append(this.live);
    this.build(); addEventListener('keydown', (e) => this.nav(e));
  }
  theme(ch) { const st = document.documentElement.style; ['--bg', '--main', '--accent', '--text'].forEach((k, i) => st.setProperty(k, ch.colors[i])); const [r, g, b] = [1, 3, 5].map((i) => (parseInt(ch.colors[1].slice(i, i + 2), 16) / 255) ** 2.2); st.setProperty('--on', 0.21 * r + 0.72 * g + 0.07 * b > 0.2 ? '#0b0908' : '#fff'); }
  show(name, on = true) { const s = this.screens[name]; s.hidden = !on; s.inert = !on; if (on) { s.classList.remove('in'); void s.offsetWidth; s.classList.add('in'); } }
  only(...names) { for (const k of Object.keys(this.screens)) { const on = names.includes(k); if (on === this.screens[k].hidden) this.show(k, on); } }
  screen(name, el) { this.screens[name] = el; el.hidden = true; el.inert = true; el.classList.add('screen'); this.root.append(el); return el; }

  build() {
    const [first, ...rest] = GAME_TITLE.split(':'), sub = (rest.join(':') || first).trim(), A = this.act;
    /* title */
    this.screen('title', h('div', { id: 'title' }, img('group.webp', 'wash'), h('div', { class: 'glow' }), h('div', { class: 'keyart' }, img('group.webp', 'group', 'The thirteen characters gathered in front of a stone portal')),
      h('div', { class: 'title-top' }, img('logo-clean.webp', 'logo', first), h('h1', {}, sub)),
      this.startBtn = h('button', { class: 'btn big', onclick: () => A.start() }, 'Start')));
    /* hub */
    this.cards = CHARACTERS.map((ch) => h('button', { class: 'card', 'data-id': ch.id, style: `--c:${ch.colors[1]};--d:${ch.colors[0]}`, 'aria-label': `${ch.name}, ${ch.world}`, onclick: () => A.select(ch.id) }, portrait(ch), h('span', { class: 'lock', 'aria-hidden': 'true' })));
    this.hub = { name: h('h2'), world: h('p', { class: 'world' }), genre: h('p', { class: 'genre' }), quote: h('blockquote'), track: h('p', { class: 'track' }), best: h('div', { class: 'best' }), pic: h('div', { class: 'medal' }), play: h('button', { class: 'btn big play', onclick: () => A.play() }, 'Play'), diffs: DIFFS.map((d) => h('button', { class: 'diff', role: 'radio', 'data-d': d, onclick: () => A.difficulty(d) }, DIFF_NAMES[d])) };
    const H = this.hub;
    this.screen('hub', h('div', { id: 'hub' },
      h('header', { class: 'hubtop' }, h('div', { class: 'brand' }, img('mark-g-clean.webp', 'mark', ''), h('span', {}, HUB_NAME)), h('button', { class: 'btn small', onclick: () => A.settings() }, 'Settings')),
      h('section', { class: 'info', 'aria-live': 'polite' }, h('div', { class: 'who' }, H.pic, h('div', {}, H.name, H.world)), H.genre, H.quote, h('div', { class: 'diffs', role: 'radiogroup', 'aria-label': 'Difficulty' }, H.diffs), H.best, h('div', { class: 'go' }, H.play, H.track)),
      this.rail = h('nav', { class: 'rail', 'aria-label': 'Characters' }, this.cards)));
    /* loading */
    this.load = { name: h('h2'), world: h('p', { class: 'world' }), quote: h('blockquote'), msg: h('p', { class: 'msg' }), pic: h('div', { class: 'medal' }), pc: h('b') };
    this.screen('loading', h('div', { id: 'loading' }, h('div', { class: 'ring' }, this.load.pic), this.load.pc, this.load.name, this.load.quote, this.load.msg, h('div', { class: 'paper' }, img('logo-clean.webp', '', '')), h('button', { class: 'btn small ghost', onclick: () => A.cancelLoad() }, 'Cancel')));
    /* HUD */
    const d = this.d = { score: h('b', { class: 'score' }, '0'), acc: h('span', { class: 'acc' }), pic: h('div', { class: 'medal' }), name: h('strong'), track: h('span'), prog: h('i'), mult: h('b', { class: 'mult' }, 'x1'), combo: h('span', { class: 'combo' }), pips: h('div', { class: 'pips' }, Array.from({ length: 10 }, () => h('i'))), vibe: h('i'), power: h('button', { class: 'power', 'aria-label': 'Portal Power', onpointerdown: (e) => { e.preventDefault(); e.stopPropagation(); A.special(e.timeStamp); } }, h('i'), h('span', {}, 'Portal Power'), h('kbd')), judge: h('div', { class: 'judge' }, h('b'), h('span')), call: h('div', { class: 'call' }), alert: h('div', { class: 'alert' }), coach: h('div', { class: 'coach', hidden: true }), count: h('div', { class: 'count' }) };
    this.pads = h('div', { class: 'pads', 'aria-hidden': 'true' }, LANES.map((l, i) => h('div', { class: 'pad', style: `--c:${l.color}` }, img(l.icon, '', ''), h('kbd', { 'data-l': i }))));
    this.zone = h('div', { class: 'zone' });
    this.edge_ = h('div', { class: 'edge', 'aria-hidden': 'true' });
    this.hud = this.screen('hud', h('div', { id: 'hud' }, this.edge_, h('div', { class: 'top' }, h('div', { class: 'song' }, d.pic, h('div', {}, d.name, d.track)), h('div', { class: 'pts' }, d.score, d.acc), h('button', { class: 'btn small pausebtn', 'aria-label': 'Pause', onclick: () => A.pause() }, h('i'), h('i'))), h('div', { class: 'progress' }, d.prog),
      h('div', { class: 'left' }, d.mult, d.pips, d.combo), h('div', { class: 'right' }, h('div', { class: 'vibe', role: 'img', 'aria-label': 'Vibe meter' }, d.vibe, h('span', {}, 'Vibe')), d.power), this.zone, this.pads, d.judge, d.call, d.alert, d.coach, d.count));
    this.pipEls = [...d.pips.children]; this.padEls = [...this.pads.children]; this.last = {};
    /* pause, fail, results */
    const dlg = (id, title, ...k) => this.screen(id, h('div', { id, class: 'dialog', role: 'dialog', 'aria-label': title }, h('div', { class: 'box' }, h('h2', {}, title), ...k)));
    dlg('pause', 'Paused', h('button', { class: 'btn big', onclick: () => A.resume() }, 'Resume'), h('button', { class: 'btn', onclick: () => A.retry() }, 'Restart'), h('button', { class: 'btn', onclick: () => A.settings() }, 'Settings'), h('button', { class: 'btn ghost', onclick: () => A.quit() }, `Back to ${HUB_NAME}`));
    this.failMsg = h('p'); dlg('fail', 'The vibe ran out', this.failMsg, h('button', { class: 'btn big', onclick: () => A.retry() }, 'Retry'), h('button', { class: 'btn', onclick: () => A.noFailRetry() }, 'Retry with No Fail'), h('button', { class: 'btn ghost', onclick: () => A.quit() }, `Back to ${HUB_NAME}`));
    dlg('intro', 'First time here?', h('p', {}, 'Learn taps, holds, star notes and Portal Power in under a minute.'), h('button', { class: 'btn big', onclick: () => A.introYes() }, 'Show me how'), h('button', { class: 'btn', onclick: () => A.introNo() }, 'Skip, just play'), h('p', { class: 'hint' }, 'You can find this again in Settings.'));
    dlg('ready', 'You’re ready', h('p', {}, 'Longer combos raise your multiplier, up to x4. Too many misses and the vibe runs out. To play without failing, turn on No Fail in Settings.'), h('button', { class: 'btn big', onclick: () => A.toSong() }, 'Play the song'), h('button', { class: 'btn', onclick: () => A.relearn() }, 'Go again'), h('button', { class: 'btn ghost', onclick: () => A.quit() }, `Back to ${HUB_NAME}`));
    this.res = h('div', { class: 'box' }); this.screen('results', h('div', { id: 'results', class: 'dialog', role: 'dialog', 'aria-label': 'Results' }, this.res));
    this.setBox = h('div', { class: 'box' }); this.screen('settings', h('div', { id: 'settings', class: 'dialog', role: 'dialog', 'aria-label': 'Settings' }, this.setBox));
    this.calBox = h('div', { class: 'box' }); this.screen('calibrate', h('div', { id: 'calibrate', class: 'dialog', role: 'dialog', 'aria-label': 'Calibration' }, this.calBox));
    this.errMsg = h('p'); dlg('error', 'Something went wrong', this.errMsg, h('button', { class: 'btn big', onclick: () => A.quit() }, `Back to ${HUB_NAME}`));
  }

  /* ---------- hub ---------- */
  setHub(ch, diff, lockOf) {   // lockOf(character) is null, 'music' (no song yet) or 'boss'
    const H = this.hub, S = this.store, locked = lockOf(ch), b = S.best(ch.id, diff);
    this.cards.forEach((c) => { const on = c.dataset.id === ch.id, who = CHARACTERS.find((x) => x.id === c.dataset.id), lock = lockOf(who); c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); c.classList.toggle('locked', !!lock); c.setAttribute('aria-label', `${who.name}, ${who.world}${lock === 'music' ? ', coming soon' : lock ? ', locked' : ''}`); c.classList.toggle('done', S.finished.includes(c.dataset.id)); if (on) { const r = this.rail, x = c.offsetLeft - (r.clientWidth - c.offsetWidth) / 2; r.scrollTo({ left: x, behavior: 'smooth' }); } });
    if (this.hubId !== ch.id) { this.hubId = ch.id; H.pic.replaceChildren(portrait(ch)); H.name.textContent = ch.name; H.name.style.cssText = fontOf(ch); H.world.textContent = ch.world; H.genre.textContent = ch.genre; H.quote.textContent = `“${ch.quote}”`; const i = this.screens.hub.querySelector('.info'); i.classList.remove('swap'); void i.offsetWidth; i.classList.add('swap'); }
    H.diffs.forEach((x) => { const on = x.dataset.d === diff; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
    H.best.replaceChildren(...(locked === 'music' ? [h('span', {}, 'This song is still being made.')] : locked ? [h('span', {}, `Finish any ${BOSS_UNLOCK} songs to unlock. ${Math.min(BOSS_UNLOCK, S.finished.length)} of ${BOSS_UNLOCK} done.`)] : b ? [starRow(b.stars), h('b', {}, fmt(b.score)), h('span', {}, `${pct(b.acc)}${b.fc ? ', full combo' : ''}`)] : [h('span', {}, `No score on ${DIFF_NAMES[diff]} yet`)]));
    H.play.disabled = !!locked; H.play.textContent = locked === 'music' ? 'Coming soon' : locked ? 'Locked' : 'Play';
  }
  setTrackLabel(t) { this.hub.track.textContent = t; }

  /* ---------- loading ---------- */
  setLoading(ch) { const L = this.load; L.pic.replaceChildren(portrait(ch)); L.name.textContent = ch.world; L.name.style.cssText = fontOf(ch); L.quote.textContent = `“${ch.quote}”`; this.progress(0, 'Entering the portal'); }
  progress(p, msg) { this.load.pc.textContent = `${Math.round(p * 100)}%`; if (msg) this.load.msg.textContent = msg; }

  /* ---------- HUD ---------- */
  setHud(ch, song, diff, s) {
    const d = this.d; d.pic.replaceChildren(portrait(ch)); d.name.textContent = ch.name; d.track.textContent = `${song.artist ? `${song.artist}, ` : ''}${song.title}${song.lesson ? '' : ` · ${DIFF_NAMES[diff]}`}`; this.last = {}; d.coach.hidden = true; this.hud.classList.toggle('lesson', !!song.lesson); d.alert.className = 'alert'; d.alert.textContent = ''; d.call.className = 'call'; d.count.textContent = ''; d.judge.className = 'judge';
    this.setKeys(s); this.hud.classList.toggle('nofail', s.noFail);
  }
  setKeys(s) { this.d.power.querySelector('kbd').textContent = keyLabel(s.keys.special); this.pads.querySelectorAll('kbd').forEach((k) => { k.textContent = keyLabel(s.keys.lanes[k.dataset.l]); }); }
  layoutHud(hw, touch, lanes) {
    const a = hw.project(0), b = hw.project(lanes - 1), w = (b.x - a.x) / Math.max(1, lanes - 1), st = this.hud.style, H = innerHeight; this.touch = touch; this.hud.classList.toggle('touch', touch);
    st.setProperty('--sx0', `${a.x - w / 2}px`); st.setProperty('--sx1', `${b.x + w / 2}px`); st.setProperty('--sy', `${a.y}px`); st.setProperty('--lane', `${w}px`); st.setProperty('--fy', `${(0.5 - hw.farY / 2) * H}px`); st.setProperty('--n', lanes); this.lanes = lanes;
    const a2 = hw.project(0, -10), b2 = hw.project(lanes - 1, -10), w2 = (b2.x - a2.x) / Math.max(1, lanes - 1); this.edge = { y: a.y, x0: a.x - w / 2, x1: b.x + w / 2, y2: a2.y, x02: a2.x - w2 / 2, x12: b2.x + w2 / 2 };
    this.padEls.forEach((p, i) => { p.hidden = i >= lanes; });
  }
  // Above the strike line the road narrows, so a click on an approaching note still finds its own lane.
  laneAt(x, y) {
    let { left, width } = this.pads.getBoundingClientRect(); const e = this.edge;
    if (!this.touch && y < e.y) { const f = Math.min(1, (e.y - y) / (e.y - e.y2)); left = e.x0 + (e.x02 - e.x0) * f; width = e.x1 + (e.x12 - e.x1) * f - left; }
    const k = (x - left) / width, slack = this.touch ? 0.12 : 0.3; if (k < -slack || k > 1 + slack) return -1; return Math.max(0, Math.min(this.lanes - 1, Math.floor(k * this.lanes)));
  }
  aim(l) { this.padEls.forEach((p, i) => p.classList.toggle('aim', i === l)); }
  setPad(l, on) { this.padEls[l]?.classList.toggle('on', on); }
  update(s, p, kick = 0, soft = false) {
    const L = this.last, d = this.d, set = (k, v, f) => { if (L[k] !== v) { L[k] = v; f(v); } };
    set('score', Math.round(s.score), (v) => { d.score.textContent = fmt(v); }); set('acc', s.judged ? pct(s.accuracy) : '', (v) => { d.acc.textContent = v; });
    set('mult', s.mult, (v) => { d.mult.textContent = `x${v}`; d.mult.dataset.m = v; if (v > 1) d.mult.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' }); });
    set('pips', s.combo >= 30 ? 10 : s.combo % 10, (v) => this.pipEls.forEach((e, i) => e.classList.toggle('on', i < v))); set('combo', s.combo, (v) => { d.combo.replaceChildren(...(v > 1 ? [h('b', {}, v), h('span', {}, ' combo')] : [])); if (v > 1 && !soft) d.combo.firstChild.animate([{ transform: 'scale(1.3)' }, { transform: 'scale(1)' }], { duration: 150, easing: 'ease-out' }); });
    set('edge', Math.round((s.power ? 0.6 + 0.4 * kick : s.comboMult >= 4 ? 0.22 + 0.3 * kick : 0) * (soft ? 12 : 25)), (v) => { this.edge_.style.opacity = v / 25; }); set('edgeP', s.power, (v) => this.edge_.classList.toggle('power', v));
    set('vibe', Math.round(s.vibe * 200), (v) => { d.vibe.style.setProperty('--v', v / 200); d.vibe.parentElement.dataset.z = v < 50 ? 'low' : v < 110 ? 'mid' : 'hi'; });
    set('pw', Math.round((s.power ? s.powerLeft : s.meter) * 100), (v) => d.power.style.setProperty('--v', v / 100)); set('ps', s.power ? 'live' : s.meter >= 0.999 ? 'ready' : '', (v) => { d.power.dataset.s = v; }); set('prog', Math.round(p * 500), (v) => { d.prog.style.transform = `scaleX(${v / 500})`; });
  }
  judge(name, delta) {
    const e = this.d.judge, [b, s] = e.children; b.textContent = { perfect: 'Perfect', great: 'Great', good: 'Good', miss: 'Miss', stray: '' }[name]; if (!b.textContent) return; e.className = `judge ${name}`;
    s.textContent = delta == null || name === 'perfect' ? '' : delta < 0 ? 'early' : 'late'; e.getAnimations().forEach((a) => a.cancel()); e.animate([{ opacity: 1, transform: 'translate(-50%,0) scale(1.18)' }, { opacity: 1, transform: 'translate(-50%,0) scale(1)', offset: 0.25 }, { opacity: 1, offset: 0.7 }, { opacity: 0, transform: 'translate(-50%,0) scale(1)' }], { duration: 520 });
  }
  callout(text, cls = '') { const e = this.d.call; e.textContent = text; e.className = `call ${cls}`; e.getAnimations().forEach((a) => a.cancel()); e.animate([{ opacity: 0, transform: 'translate(-50%,-50%) scale(.6) rotate(-4deg)' }, { opacity: 1, transform: 'translate(-50%,-50%) scale(1.08) rotate(-2deg)', offset: 0.14 }, { opacity: 1, transform: 'translate(-50%,-50%) scale(1) rotate(-2deg)', offset: 0.75 }, { opacity: 0, transform: 'translate(-50%,-70%) scale(1) rotate(-2deg)' }], { duration: 1100, easing: 'ease-out' }); this.live.textContent = text; }
  intro(on) { this.show('intro', on); this.screens.hub.inert = on; if (on) this.focus('intro'); }
  // One instruction card for the tutorial. Keys and wording follow the player's own controls.
  coach(step, o) {
    const e = this.d.coach; if (!step) { e.hidden = true; return; }
    const { settings: s, touch, lanes } = o, key = (l) => h('kbd', { style: `--c:${LANES[l].color}` }, keyLabel(s.keys.lanes[l])), keys = Array.from({ length: lanes }, (_, l) => key(l)), strum = h('kbd', {}, keyLabel(s.keys.strum)), power = h('kbd', {}, keyLabel(s.keys.special));
    const T = {
      tap: ['Tap the notes', s.strum ? ['Hold the matching key and press ', strum, ' when a note reaches its ring.'] : touch ? ['Tap the matching pad when a note reaches its ring.'] : ['Press ', ...keys, ' when a note reaches its ring. Or click its lane.']],
      hold: ['Hold the long ones', [touch ? 'Keep your finger down until the tail runs out.' : 'Keep the key down until the tail runs out.']],
      chord: ['Two at once', [touch ? 'When two notes are linked, tap both pads together.' : 'When two notes are linked, press both keys together, or click either one.']],
      star: ['Catch the star notes', ['Notes with gold stripes fill the Portal Power ring.']],
      power: ['Use Portal Power', touch ? ['The ring is full. Tap it.'] : ['The ring is full. Press ', power, '.']],
      double: ['Everything counts double', ['Hit all you can before the ring runs out.']],
    }[step.id], again = { tap: 'Not yet. Wait until the note is right on the ring.', hold: 'Nearly. Don’t let go before the tail ends.', chord: 'Nearly. Both at the same moment.', star: 'Let’s try those again.', double: 'Once more.' }[step.id];
    e.hidden = false; e.replaceChildren(...[h('div', { class: 'dots', 'aria-hidden': 'true' }, Array.from({ length: o.n }, (_, i) => h('i', { class: i <= o.i ? 'on' : '' }))), h('h3', {}, T[0]), h('p', {}, T[1]), o.again ? h('p', { class: 'again' }, again) : null, h('button', { class: 'btn small ghost', onclick: () => this.act.toSong() }, 'Skip to the song')].filter(Boolean));
    this.live.textContent = `${T[0]}. ${e.querySelector('p').textContent}`; e.animate([{ opacity: 0, transform: 'translateY(-12px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' });
  }
  grab(g, key) { const e = this.d.alert; if (!g) { e.className = 'alert'; e.textContent = ''; return; } const L = LANES[g.lane], held = g.state === 'held'; e.className = `alert on ${held ? 'held' : ''}`; e.style.setProperty('--c', L.color); e.replaceChildren(img(L.icon, '', L.name), h('span', {}, held ? `Tap ${this.touch ? 'it' : key} to break free` : `Strings are coming for ${this.touch ? 'this lane' : key}`), h('span', { class: 'taps' }, Array.from({ length: g.need }, (_, i) => h('i', { class: i < g.taps ? 'on' : '' })))); }
  count(n) { const e = this.d.count; if (L0 === n) return; L0 = n; e.textContent = n || ''; if (n) e.animate([{ opacity: 0, transform: 'translate(-50%,-50%) scale(1.7)' }, { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: 0.3 }, { opacity: 0.9 }], { duration: 640, easing: 'ease-out', fill: 'forwards' }); }

  /* ---------- results ---------- */
  results(ch, song, diff, r, prev, unlockedBoss, bossLocked) {
    const best = r.score > (prev?.score ?? 0), c = r.count, row = (k, v, cls) => h('div', { class: cls }, h('dt', {}, k), h('dd', {}, v)), sc = h('b', { class: 'final' }, '0');
    this.res.replaceChildren(...[h('div', { class: 'rhead' }, h('div', { class: 'medal' }, portrait(ch)), h('div', {}, h('h2', { style: fontOf(ch) }, ch.world), h('p', {}, `${song.title} · ${DIFF_NAMES[diff]}`))), starRow(r.stars, 'big'), sc, best ? h('p', { class: 'newbest' }, prev ? `New best, up ${fmt(r.score - prev.score)}` : 'New best') : prev ? h('p', { class: 'oldbest' }, `Best: ${fmt(prev.score)}`) : null,
      r.cleared ? null : h('p', { class: 'notclear' }, `Hit at least half the notes to earn stars${bossLocked && !ch.boss ? ' and count toward the boss' : ''}.`),
      h('dl', { class: 'main' }, row('Accuracy', pct(r.accuracy)), row('Max combo', `${r.maxCombo}${r.fullCombo ? ' (full)' : ''}`)), h('dl', { class: 'hits' }, row('Perfect', c.perfect, 'perfect'), row('Great', c.great, 'great'), row('Good', c.good, 'good'), row('Miss', c.miss, 'miss')), h('p', { class: 'timing' }, [c.early + c.late ? `${c.early} early, ${c.late} late` : '', c.stray ? `${c.stray} extra ${c.stray === 1 ? 'press' : 'presses'}` : ''].filter(Boolean).join(', ')),
      ...(unlockedBoss ? [h('p', { class: 'unlock' }, 'You finished five songs. Dr. String Fingers is unlocked.')] : []), h('div', { class: 'row' }, h('button', { class: 'btn big', onclick: () => this.act.retry() }, 'Retry'), h('button', { class: 'btn', onclick: () => this.act.quit() }, `Back to ${HUB_NAME}`))].filter(Boolean));
    const t0 = performance.now(), roll = () => { const k = Math.min(1, (performance.now() - t0) / 1100); sc.textContent = fmt(r.score * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(roll); }; roll();
  }

  /* ---------- settings ---------- */
  settings(s, { inGame, onChange, onClose, onCalibrate, input, bossGate }) {
    const upd = (k, v) => { s[k] = v; onChange(k); }, sec = (t, ...k) => h('section', {}, h('h3', {}, t), ...k), row = (label, ctl, note) => h('label', { class: 'set' }, h('span', {}, label, note ? h('small', {}, note) : null), ctl);
    const toggle = (k, label, note) => row(label, h('input', { type: 'checkbox', role: 'switch', checked: s[k], onchange: (e) => upd(k, e.target.checked) }), note);
    const range = (k, label, min, max, step, f, note) => { const o = h('output', {}, f(s[k])); return row(label, h('span', { class: 'rng' }, h('input', { type: 'range', min, max, step, value: s[k], oninput: (e) => { upd(k, +e.target.value); o.textContent = f(+e.target.value); } }), o), note); };
    const pick = (k, label, opts, note) => row(label, h('select', { onchange: (e) => upd(k, e.target.value) }, opts.map(([v, t]) => h('option', { value: v, selected: s[k] === v }, t))), note);
    const ms = (v) => `${v > 0 ? '+' : ''}${Math.round(v)} ms`, keys = h('div', { class: 'keys' });
    const drawKeys = () => { const mk = (kind, set, name, label, idx) => { const get = () => (idx == null ? set[name] : set.lanes[idx]), show = () => (kind === 'key' ? keyLabel(get()) : padLabel(get())); const b = h('button', { class: 'keycap', style: idx != null ? `--c:${LANES[idx].color}` : '', 'aria-label': `${label}: ${show()}. Press to change.`, onclick: () => { b.textContent = '…'; b.classList.add('wait'); input.capture = { kind, done: (code) => { if (idx == null) set[name] = code; else { const o = set.lanes.indexOf(code); if (o >= 0) set.lanes[o] = set.lanes[idx]; set.lanes[idx] = code; } onChange('keys'); drawKeys(); } }; } }, idx != null ? img(LANES[idx].icon, '', '') : null, h('span', {}, show())); return h('div', { class: 'kc' }, b, h('small', {}, label)); };
      const line = (kind, set) => h('div', { class: 'kline' }, LANES.map((_, i) => mk(kind, set, 'lanes', `Lane ${i + 1}`, i)), mk(kind, set, 'special', 'Portal Power'), mk(kind, set, 'strum', 'Strum'), mk(kind, set, 'pause', 'Pause')); keys.replaceChildren(h('p', { class: 'hint' }, 'Select a key, then press the new one.'), line('key', s.keys), h('p', { class: 'hint' }, 'Gamepad. Guitar controllers are detected and mapped to their frets.'), line('pad', s.pad), h('button', { class: 'btn small ghost', onclick: () => { s.keys = structuredClone(DEFAULT_KEYS); s.pad = structuredClone(DEFAULT_PAD); onChange('keys'); drawKeys(); } }, 'Reset controls')); }; drawKeys();
    let armed = false; const wipe = h('button', { class: 'btn small ghost', onclick: () => { if (!armed) { armed = true; wipe.textContent = 'Press again to erase all scores'; } else { this.store.wipe(); wipe.textContent = 'Scores erased'; wipe.disabled = true; onChange('wipe'); } } }, 'Erase scores'), learn = inGame ? null : h('button', { class: 'btn small', onclick: () => this.act.learn() }, 'How to play');
    this.setBox.replaceChildren(h('div', { class: 'shead' }, h('h2', {}, 'Settings'), h('button', { class: 'btn', onclick: () => { input.capture = null; onClose(); } }, 'Done')), h('div', { class: 'scroll' },
      sec('Play', learn, range('speed', 'Note speed', 0.5, 2, 0.05, (v) => `${v.toFixed(2)}x`), toggle('noFail', 'No Fail', 'The song keeps going when the vibe runs out.'), toggle('strum', 'Strum mode', `Hold lanes and strum with ${keyLabel(s.keys.strum)}.`), pick('pads', 'Touch pads', [['auto', 'Automatic'], ['on', 'Always'], ['off', 'Never']]), toggle('haptics', 'Vibrate on touch'), bossGate ? toggle('unlockAll', 'Unlock the boss', 'Opens the boss without finishing five songs.') : null),
      sec('Sound and timing', range('musicVol', 'Music', 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`), range('sfxVol', 'Effects', 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`), range('audioOffset', 'Audio offset', -200, 500, 1, ms, 'Raise this if you hear the music late, as with Bluetooth.'), range('visualOffset', 'Visual offset', -200, 200, 1, ms, 'Raise this if notes reach the line late.'), inGame ? null : h('button', { class: 'btn small', onclick: onCalibrate }, 'Calibrate by tapping')),
      sec('Picture', pick('quality', 'Quality', [['auto', 'Automatic'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]), toggle('reduced', 'Reduced motion and flashing')), sec('Controls', keys), sec('More', h('div', { class: 'row' }, inGame ? null : h('a', { class: 'btn small', href: 'editor.html' }, 'Open the chart editor'), inGame ? null : wipe))));
  }

  /* ---------- keyboard focus for menus ---------- */
  nav(e) {
    const vis = (n) => !this.screens[n].hidden; if (vis('settings') || vis('calibrate')) { if (e.code === 'Escape' && !this.act.capturing()) this.act.closeTop(); return; }
    if (vis('intro') && e.code === 'Escape') { this.act.introClose(); return; }
    if (vis('hub') && !vis('intro')) { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.code], v = { ArrowUp: 1, ArrowDown: -1 }[e.code]; if (k) { e.preventDefault(); this.act.step(k); } else if (v) { e.preventDefault(); this.act.stepDiff(v); } else if (e.code === 'Enter' && (document.activeElement === document.body || document.activeElement?.classList.contains('card'))) { e.preventDefault(); this.act.play(); } return; }
    if (e.defaultPrevented) return; if (vis('pause') && e.code === 'Escape') { this.act.resume(); return; }
    const d = ['intro', 'pause', 'fail', 'ready', 'results', 'error'].find(vis); if (d && ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.code)) { const b = [...this.screens[d].querySelectorAll('button:not(:disabled)')], i = b.indexOf(document.activeElement); e.preventDefault(); b[(i + (e.code === 'ArrowDown' || e.code === 'ArrowRight' ? 1 : -1) + b.length) % b.length]?.focus(); }
    if (vis('title') && ['Enter', 'Space'].includes(e.code) && document.activeElement !== this.startBtn) { e.preventDefault(); this.act.start(); }
  }
  focus(name) { this.screens[name].querySelector('.btn.big')?.focus({ preventScroll: true }); }
}
let L0 = 0;
