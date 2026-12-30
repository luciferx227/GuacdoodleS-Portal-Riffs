// Keyboard, mouse, multi-touch and gamepads. Every press carries the time it physically happened.
export const DEFAULT_KEYS = { lanes: ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG'], special: 'Space', strum: 'Enter', pause: 'Escape' };
export const DEFAULT_PAD = { lanes: [14, 15, 2, 0, 1], special: 3, strum: 5, pause: 9 };
// Guitar controllers in the usual XInput layout: green, red, yellow, blue, orange.
const GUITAR = { lanes: [0, 1, 3, 2, 4], special: 8, strum: 13, strum2: 12, pause: 9 };
const isGuitar = (g) => /guitar|xplorer|les ?paul|stratocaster|riffmaster|santroller|harmonix|hyperkin/i.test(g.id);

const NAMES = { Space: 'Space', Escape: 'Esc', Enter: 'Enter', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', ShiftLeft: 'L Shift', ShiftRight: 'R Shift', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', BracketLeft: '[', BracketRight: ']' };
export const keyLabel = (c) => NAMES[c] || c.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');
const PADN = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →'];
export const padLabel = (b) => PADN[b] ?? `Button ${b}`;

export class Input {
  constructor(settings) {
    this.s = settings; this.h = {}; this.enabled = false; this.pointers = new Map(); this.mice = new Map(); this.pads = new Map(); this.capture = null; this.holds = [0, 0, 0, 0, 0]; this.keysDown = new Set();
    addEventListener('keydown', (e) => this.key(e, true), true); addEventListener('keyup', (e) => this.key(e, false), true);
    addEventListener('blur', () => this.releaseAll());
  }
  // handlers: press(lane, ms), release(lane, ms), strum(ms), special(ms), pause(),
  //   chord(lane, ms) -> lanes to press together, or null when no note there can be hit; aim(lane) for hover
  bind(h) { this.h = h; }
  // a key and a finger may share a lane: every press counts, only the last release ends a hold
  dn(l, ms) { this.holds[l]++; this.h.press?.(l, ms); }
  up(l, ms) { this.holds[l] = Math.max(0, this.holds[l] - 1); if (!this.holds[l]) this.h.release?.(l, ms); }
  releaseAll() { const t = performance.now(); this.pointers.clear(); this.mice.clear(); this.keysDown.clear(); for (let l = 0; l < 5; l++) if (this.holds[l]) { this.holds[l] = 0; this.h.release?.(l, t); } }

  key(e, down) {
    if (this.capture?.kind === 'key') { if (down) { e.preventDefault(); e.stopPropagation(); const c = this.capture; this.capture = null; c.done(e.code); } return; }
    if (!this.enabled) return; const k = this.s.keys, lane = k.lanes.indexOf(e.code);
    if (lane < 0 && ![k.special, k.strum, k.pause].includes(e.code)) return;
    e.preventDefault(); if (e.repeat) return; const ms = stamp(e);
    if (lane >= 0) {
      if (down) { if (this.keysDown.has(e.code)) return; this.keysDown.add(e.code); this.dn(lane, ms); } else if (this.keysDown.delete(e.code)) this.up(lane, ms);
    } else if (down) { if (e.code === k.special) this.h.special?.(ms); else if (e.code === k.strum) this.h.strum?.(ms); else this.h.pause?.(); }
  }

  // zone: element covering the touch area; laneAt(x, y) maps a point to a lane or -1
  attachTouch(zone, laneAt) {
    const end = (e) => { const l = this.pointers.get(e.pointerId); if (l === undefined) return; this.pointers.delete(e.pointerId); this.up(l, stamp(e)); };
    zone.addEventListener('pointerdown', (e) => {
      if (!this.enabled || e.pointerType === 'mouse' || e.button > 0) return; const l = laneAt(e.clientX, e.clientY); if (l < 0) return;
      e.preventDefault(); this.pointers.set(e.pointerId, l); this.dn(l, stamp(e)); if (this.s.haptics && e.pointerType === 'touch') navigator.vibrate?.(8);
    }, { passive: false });
    this.attachMouse(zone, laneAt);
    // on window, not the zone: a finger may slide off before lifting
    addEventListener('pointerup', end); addEventListener('pointercancel', end);
    for (const t of ['touchstart', 'touchmove', 'contextmenu']) zone.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  }

  // Left and right buttons both play, so fast runs can alternate. One click takes a whole chord, because a mouse
  // cannot be in two places. Dragging onto a note plays it; dragging over an empty lane changes nothing.
  // Uses mouse events: pointer events stay silent when a second button goes down.
  attachMouse(zone, laneAt) {
    const take = (b, l, ms) => { const lanes = this.h.chord?.(l, ms) ?? [l]; this.mice.set(b, lanes); for (const x of lanes) this.dn(x, ms); };
    const drop = (b, ms) => { const lanes = this.mice.get(b); if (!lanes) return; this.mice.delete(b); for (const x of lanes) this.up(x, ms); };
    let at = -1;
    zone.addEventListener('mousedown', (e) => {
      if (!this.enabled) return; e.preventDefault(); const ms = stamp(e); if (e.button === 1) { this.h.special?.(ms); return; } if (e.button > 2) return;
      at = laneAt(e.clientX, e.clientY); if (at < 0) return; drop(e.button, ms); take(e.button, at, ms);
    });
    addEventListener('mousemove', (e) => {
      if (!this.enabled) return; const l = laneAt(e.clientX, e.clientY); if (l === at) return; at = l; this.h.aim?.(l); if (l < 0) return; const ms = stamp(e);
      for (const [b, lanes] of [...this.mice]) if (!lanes.includes(l) && this.h.chord?.(l, ms)) { drop(b, ms); take(b, l, ms); }
    });
    addEventListener('mouseup', (e) => drop(e.button, stamp(e)));
  }

  poll() {
    const now = performance.now();
    for (const g of navigator.getGamepads?.() ?? []) {
      if (!g || !g.connected) continue; const prev = this.pads.get(g.index) ?? [], cur = g.buttons.map((b) => b.pressed || b.value > 0.4); this.pads.set(g.index, cur);
      const map = isGuitar(g) ? GUITAR : this.s.pad, ms = g.timestamp && now - g.timestamp >= 0 && now - g.timestamp < 60 ? g.timestamp : now;
      for (let i = 0; i < cur.length; i++) {
        if (cur[i] === !!prev[i]) continue;
        if (this.capture?.kind === 'pad') { if (cur[i]) { const c = this.capture; this.capture = null; c.done(i); } continue; }
        if (!this.enabled) continue; const l = map.lanes.indexOf(i);
        if (l >= 0) { if (cur[i]) this.dn(l, ms); else this.up(l, ms); } else if (cur[i]) { if (i === map.special) this.h.special?.(ms); else if (i === map.strum || i === map.strum2) this.h.strum?.(ms); else if (i === map.pause) this.h.pause?.(); }
      }
    }
  }
}
// Event timestamps share performance.now()'s origin. Guard against browsers that disagree.
function stamp(e) { const now = performance.now(), t = e.timeStamp; return t > 0 && now - t >= -2 && now - t < 250 ? t : now; }
