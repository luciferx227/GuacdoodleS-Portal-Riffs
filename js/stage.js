// Performers, the camera that films them, and the SanctuSonuS hub.
import * as THREE from 'three';
import { loadTexture, shader, particles, beam, sky, vortexDisc, col, mixc, disposeTree, VORTEX, NOISE } from './effects.js';
import { CHARACTERS } from './characters.js';
import { LANES } from './config.js';
import { WORLDS } from './worlds.js';

export const HEIGHT = 4;   // performer height in world units
const OUT = '\n#include <colorspace_fragment>\n';
const ease = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

// A cut-out character on a lit plane. The shader bends, squashes and lights the artwork; it never repaints it.
export class Performer {
  constructor(ch, colors) {
    this.ch = ch; this.art = ch.art; this.group = new THREE.Group(); this.tex = []; this.soft = []; this.cur = 0; this.turn = null; this.lean = 0; this.sq = 0; this.slump = 0; this.hop = 0; this.pose = 0; this.scale = (this.art.scale || 1) * HEIGHT; this.lastBar = -1; this.time = 0;
    const [, main, acc] = colors;
    const u = this.u = { map: { value: null }, uHalo: { value: null }, uBend: { value: 0 }, uSq: { value: 0 }, uKey: { value: col('#fff') }, uRim: { value: col(main) }, uRim2: { value: col(acc) }, uLit: { value: 1 }, uGlow: { value: 0.5 }, uTexel: { value: new THREE.Vector2(0.002, 0.001) }, uDim: { value: 0 } };
    const vtx = (grow) => `uniform float uBend,uSq;varying vec2 vU;void main(){vec3 p=position;vU=uv;${grow ? 'p.xy=(p.xy-vec2(0.,.5))*1.5+vec2(0.,.5);' : ''}float y=max(p.y,0.);p.x*=1.+uSq*.55*(1.-y*.4);p.y*=1.-uSq;p.x+=uBend*y*y;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`;
    const geo = new THREE.PlaneGeometry(1, 1, 1, 14); geo.translate(0, 0.5, 0);
    this.body = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: u, transparent: true, side: THREE.DoubleSide, vertexShader: vtx(false),
      fragmentShader: `uniform sampler2D map;uniform vec3 uKey,uRim,uRim2;uniform float uLit,uDim;uniform vec2 uTexel;varying vec2 vU;
      void main(){vec4 t=texture2D(map,vU,-.5);if(t.a<.03)discard;vec3 c=t.rgb;
      float l=texture2D(map,vU+vec2(-7.,3.)*uTexel).a,r=texture2D(map,vU+vec2(7.,3.)*uTexel).a;float rl=clamp(t.a-l,0.,1.),rr=clamp(t.a-r,0.,1.);
      c*=mix(vec3(1.),uKey,.35)*uLit*(.86+.2*vU.y);c+=(uRim*rl+uRim2*rr)*.75;c*=1.-uDim*.55;gl_FragColor=vec4(c,t.a);${OUT}}`,
    }));
    // soft halo from a blurred copy of the silhouette: separates dark art from dark stages
    this.halo = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, vertexShader: vtx(true),
      fragmentShader: `uniform sampler2D uHalo;uniform vec3 uRim;uniform float uGlow;varying vec2 vU;void main(){float a=texture2D(uHalo,vU).a;gl_FragColor=vec4(uRim,a*uGlow);${OUT}}`,
    }));
    this.halo.position.z = -0.04; this.halo.renderOrder = 4; this.body.renderOrder = 5; this.flip = new THREE.Group(); this.flip.add(this.halo, this.body); this.group.add(this.flip);
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 32), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uA: { value: 0.6 } }, vertexShader: 'varying vec2 vU;void main(){vU=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'uniform float uA;varying vec2 vU;void main(){gl_FragColor=vec4(0.,0.,0.,uA*smoothstep(1.,.1,length(vU)));}' }));
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.position.y = 0.03; this.shadow.scale.set(1.9, 0.8, 1); this.shadow.renderOrder = 3; this.group.add(this.shadow);
  }
  async load() {
    const set = (i, t) => { if (this.dead) { t.dispose(); return; } this.tex[i] = t; this.soft[i] = softShape(t.image); };
    const first = await loadTexture(`${this.art.files[0]}.webp`).catch((e) => { console.warn(e.message, '- using a placeholder'); return placeholder(this.ch); });
    set(0, first); this.show(0);
    this.rest = Promise.all(this.art.files.slice(1).map((f, i) => loadTexture(`${f}.webp`).then((t) => set(i + 1, t)).catch((e) => console.warn(e.message))));
    return this;
  }
  show(i) { const t = this.tex[i]; if (!t) return false; this.cur = i; this.u.map.value = t; this.u.uHalo.value = this.soft[i]; const { width: w, height: h } = t.image; this.u.uTexel.value.set(1 / w, 1 / h); const H = this.scale * (this.art.h?.[i] ?? 1); this.wide = H * w / h; this.flip.scale.set(this.wide, H, 1); return true; }
  // Card-turn: rotate edge-on, swap the picture, rotate back. Several frames make a full spin.
  spinTo(frames, per = 0.16) { if (this.turn || !frames.every((i) => this.tex[i])) return; this.turn = { frames, per, k: 0, i: 0, half: false }; }
  react(kind, side = 0) { if (side && kind !== 'miss') this.lean += side * 0.07; if (kind === 'big') { this.lean = (this.lean > 0 ? -1 : 1) * 0.2; this.sq = Math.max(this.sq, 0.09); this.hop = Math.max(this.hop, 0.35); } else if (kind === 'miss') { this.slump = Math.min(1, this.slump + 0.55); } else if (kind === 'hit') { this.slump *= 0.6; this.sq = Math.max(this.sq, 0.05); } else if (kind === 'power') { this.hop = 0.9; this.sq = 0.14; } }

  update(dt, c) {
    this.time += dt; const u = this.u, a = this.art, live = c.live ?? 1, swing = (c.reduced ? 0.4 : 1) * live, ph = c.beat - Math.floor(c.beat), bob = Math.pow(1 - ph, 2.2) * swing * (0.5 + 0.5 * c.energy);
    this.lean = ease(this.lean, 0, 5, dt); this.sq = ease(this.sq, 0, 9, dt); this.slump = ease(this.slump, 0, 1.5, dt); this.hop = ease(this.hop, 0, 7, dt);
    const sway = Math.sin(c.beat * Math.PI / 2) * 0.035 * swing * (1 + c.power);
    u.uBend.value = sway + this.lean * swing * 0.6 - this.slump * 0.06; u.uSq.value = 0.035 * bob + this.sq + this.slump * 0.09;
    const float = a.float ? 0.35 + 0.16 * Math.sin(this.time * 1.3) : 0;
    this.flip.position.y = float + this.hop * Math.sin(Math.min(1, this.hop) * Math.PI) * 0.5 * swing; this.flip.rotation.z = -sway * 0.35 - this.slump * 0.05; this.shadow.material.uniforms.uA.value = a.float ? 0.35 : 0.6;
    u.uDim.value = ease(u.uDim.value, this.slump * 0.6, 6, dt); u.uLit.value = 0.9 + 0.16 * c.f.level + 0.1 * c.kick * swing; u.uGlow.value = 0.42 + 0.35 * c.f.bass + 0.5 * c.power; if (c.key) u.uKey.value.lerp(c.key, 1 - Math.exp(-3 * dt));
    // choreography on bar lines
    const bar = Math.floor(c.beat / 4);
    if (bar !== this.lastBar && c.beat > 0 && live && !this.pose) {
      this.lastBar = bar; const turns = a.turn?.length, phrase = bar % 16;
      if (c.power > 0.5 && a.big != null) { if (this.cur !== a.big) this.spinTo([a.big]); }
      else if (this.cur !== 0 && !this.turn && !(c.energy < 0.4 && a.alt?.includes(this.cur) && phrase % 4)) this.spinTo([0]);
      else if (turns && phrase === 8 && c.energy > 0.45) this.spinTo([...a.turn, 0], 0.15);
      else if (a.alt?.length && c.energy < 0.62 && phrase % 4 === 2) this.spinTo([a.alt[(bar >> 2) % a.alt.length]], 0.2);
      else if (this.ch.id === 'lionel' && phrase === 12 && c.energy > 0.45) this.spinTo([2], 0.2);
    }
    const T = this.turn; let sx = 1;
    if (T) { T.k += dt / T.per; const h = T.k % 1, idx = Math.floor(T.k); if (idx >= T.frames.length) { this.turn = null; } else { if (h >= 0.5 && T.i <= idx) { this.show(T.frames[idx]); T.i = idx + 1; } sx = Math.max(0.04, Math.abs(Math.cos(h * Math.PI))); } }
    this.flip.scale.x = this.wide * sx;
  }
  finale(win) { this.pose = 1; if (win) { this.hop = 1; const f = this.art.big ?? 0; if (this.cur !== f) this.spinTo(this.art.turn?.length && f === 0 ? [0] : [f]); } else this.slump = 1; }
  dispose() { this.dead = true; [...this.tex, ...this.soft].forEach((t) => t?.dispose()); this.body.geometry.dispose(); this.body.material.dispose(); this.halo.material.dispose(); this.shadow.geometry.dispose(); this.shadow.material.dispose(); }
}
// Small blurred copy of a picture's outline, with room around it so the glow never ends in a hard edge.
function softShape(img) {
  const W = 48, H = Math.min(128, Math.round(W * img.height / img.width)), c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, W / 6, H / 6, W / 1.5, H / 1.5);
  const d = g.getImageData(0, 0, W, H); let a = new Float32Array(W * H); for (let i = 0; i < a.length; i++) a[i] = d.data[i * 4 + 3];
  const pass = (R, sx, sy) => { const o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let k = -R; k <= R; k++) { const X = x + k * sx, Y = y + k * sy; if (X >= 0 && Y >= 0 && X < W && Y < H) s += a[Y * W + X]; } o[y * W + x] = s / (2 * R + 1); } a = o; };
  for (let i = 0; i < 2; i++) { pass(3, 1, 0); pass(3, 0, 1); }
  for (let i = 0; i < a.length; i++) { const x = i % W, y = (i / W) | 0, e = Math.min(1, Math.min(x, W - 1 - x, y, H - 1 - y) / 4); d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = 255; d.data[i * 4 + 3] = a[i] * e; }
  g.putImageData(d, 0, 0); const t = new THREE.CanvasTexture(c); t.premultiplyAlpha = false; return t;
}
function placeholder(ch) { const c = document.createElement('canvas'); c.width = 400; c.height = 800; const g = c.getContext('2d'); g.fillStyle = ch.colors[1]; g.beginPath(); g.roundRect(40, 40, 320, 720, 150); g.fill(); g.fillStyle = ch.colors[0]; g.font = '700 200px sans-serif'; g.textAlign = 'center'; g.fillText(ch.name[0], 200, 470); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }

// Places the performer on screen: `size` = share of screen height, `mid` = NDC height of its middle.
export function frameCamera(cam, aspect, { size, mid, fov = 38, eye = 0.7, dx = 0, dz = 0, shake = 0, roll = 0 }) {
  cam.fov = fov; cam.aspect = aspect; const d = HEIGHT / (size * 2 * Math.tan(fov * Math.PI / 360)); cam.position.set(dx, eye + shake, d + dz); cam.lookAt(dx * 0.25, 2, 0); cam.rotation.z += roll; cam.updateProjectionMatrix(); cam.projectionMatrix.elements[9] = -mid; cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert(); return d;
}

export class Stage {
  constructor(gfx, ch) {
    this.gfx = gfx; this.ch = ch; this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
    this.shared = { uT: { value: 0 }, uKick: { value: 0 }, uBass: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 }, uPower: { value: 0 }, uEnergy: { value: 0.3 }, uPx: { value: 500 } };
    this.perf = new Performer(ch, ch.colors); this.scene.add(this.perf.group);
    this.world = WORLDS[ch.id](this.scene, { shared: this.shared, colors: ch.colors, q: gfx.q, N: (n) => Math.max(8, Math.round(n * gfx.q.parts)) });
    this.halo = vortexDisc(this.shared, 4.6, ch.colors); this.halo.position.set(0, 2.6, this.world.haloZ ?? -2.2); this.halo.renderOrder = 2; this.scene.add(this.halo);
    this.lightRig(); this.key = col('#fff'); this.pw = 0; this.cam = { zoom: 0, x: 0 }; this.t0 = 0; this.intro = 1;
  }
  async load() { await this.perf.load(); }
  // The player's light show: one spotlight per lane behind the performer. It fires on a hit, burns while a note
  // is held and goes out on a miss, so the stage plays along with the song only as well as the player does.
  lightRig() {
    this.lv = [0, 0, 0, 0, 0]; this.dark = 0; this.punch = 0; this.ring = 0; this.build = 0; this.washV = 0;
    this.lights = LANES.map((l, i) => { const x = i - 2, b = beam(this.shared, { color: l.color, len: 15, r0: 0.12, r1: 1.5, alpha: 0 }); b.position.set(x * 1.15, -0.1, -1.6); b.rotation.z = Math.PI - x * 0.2; b.renderOrder = 1; b.visible = false; this.scene.add(b); return b; });
    this.wash = new THREE.Mesh(new THREE.PlaneGeometry(15, 11), shader(this.shared, { uC: col('#fff'), uAl: 0 }, 'void main(){float r=length((vUv-.5)*2.);gl_FragColor=vec4(uC,pow(max(0.,1.-r),2.)*uAl);}', { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); this.wash.position.set(0, 2.6, -1.7); this.wash.renderOrder = 1; this.scene.add(this.wash);
    this.blast = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), shader(this.shared, { uC: col(this.ch.colors[1]), uD: col(this.ch.colors[2]), uK: 0 }, 'void main(){float r=length((vUv-.5)*2.),e=1.-uK;float w=exp(-pow(abs(r-e)*13.,2.))+.35*exp(-pow(abs(r-e*.72)*16.,2.));gl_FragColor=vec4(mix(uC,uD,r)*1.4,w*uK*uK*step(r,1.));}', { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); this.blast.position.set(0, 2.2, -1.5); this.blast.renderOrder = 1; this.blast.visible = false; this.scene.add(this.blast);
  }
  play(lane, lanes, big) { this.lv[lane] = 1.15; this.dark = 0; this.washV = big ? 1 : 0.7; this.wash.material.uniforms.uC.value.set(LANES[lane].color); if (big) this.punch = Math.max(this.punch, 0.014); this.lanes = lanes; }
  out() { this.dark = 1; this.lv.fill(0); this.washV = 0; }
  drop(k) { this.punch = 0.13 * k; this.ring = k; this.lv.fill(1.3); this.dark = 0; this.washV = 1; this.perf.react('big'); }
  rig(dt, c) {
    const n = this.lanes ?? 5, soft = c.reduced ? 0.45 : 1, base = c.live ? [0, 0, 0.1, 0.18, 0.28][c.mult ?? 1] + 0.3 * this.pw : 0; this.dark = Math.max(0, this.dark - dt * 0.7);
    this.lights.forEach((b, i) => { const on = c.held?.[i], goal = on ? 0.85 + 0.25 * c.f.mid : base * (0.55 + 0.45 * c.kick) * (1 - this.dark) * (1 - this.build * 0.8); this.lv[i] = this.lv[i] > goal ? ease(this.lv[i], goal, on ? 9 : 5, dt) : ease(this.lv[i], goal, 7, dt); const x = i - (n - 1) / 2; b.visible = i < n && this.lv[i] > 0.01; b.position.x = x * 1.15; b.rotation.z = Math.PI - x * 0.2 - (c.reduced ? 0 : Math.sin(c.beat * Math.PI / 8 + i) * 0.05); b.userData.u.uAl.value = this.lv[i] * 0.62 * soft; });
    this.washV = ease(this.washV, c.held?.some(Boolean) ? 0.45 : 0, 4.5, dt); this.wash.material.uniforms.uAl.value = this.washV * 0.4 * soft;
    this.ring = Math.max(0, this.ring - dt * 1.1); this.blast.visible = this.ring > 0.01; this.blast.material.uniforms.uK.value = this.ring * soft; this.punch = ease(this.punch, 0, 4.2, dt); this.build = ease(this.build, c.build ?? 0, 6, dt);
  }
  // c: { t, beat, kick, f, power, energy, combo, mult, held, build, laneX, reduced, touch, live }
  update(dt, c) {
    const s = this.shared, soft = c.reduced ? 0.35 : 1; this.t0 += dt; s.uT.value = this.t0; s.uKick.value = c.kick * soft; s.uBass.value = c.f.bass; s.uMid.value = c.f.mid; s.uHigh.value = c.f.high; s.uEnergy.value = ease(s.uEnergy.value, c.energy, 2, dt);
    this.pw = ease(this.pw, c.power ? 1 : 0, 5, dt); s.uPower.value = this.pw * (c.reduced ? 0.6 : 1); s.uPx.value = this.gfx.h * this.gfx.pr / (2 * Math.tan(19 * Math.PI / 180));
    const o = this.halo.userData.u.uOpen; o.value = ease(o.value, c.power ? 1 : 0, 6, dt); this.halo.visible = o.value > 0.01;
    const cc = { ...c, power: this.pw, kick: c.kick * soft, key: this.key, dt, time: this.t0 }; this.key.set('#fff'); this.world.update(cc); this.perf.update(dt, cc); this.rig(dt, cc);
    const A = this.gfx.aspect, tall = A < 0.8; this.intro = ease(this.intro, 0, 2.2, dt); const mv = c.reduced ? 0 : 1;
    this.cam.x = ease(this.cam.x, Math.sin(this.t0 * 0.17) * 0.9 * mv, 1, dt); this.cam.zoom = ease(this.cam.zoom, c.kick * 0.012 * c.energy * mv + this.pw * 0.03, 12, dt);
    const base = tall ? { size: 0.27, mid: A > 0.52 ? 0.47 : 0.5 } : c.touch ? { size: 0.4, mid: 0.52 } : { size: 0.5, mid: 0.4 };
    frameCamera(this.camera, A, { ...base, size: base.size * (1 + this.cam.zoom + mv * (this.punch + 0.09 * this.build)) / (1 + this.intro * 0.9), dx: this.cam.x, roll: mv * Math.sin(this.t0 * 0.23) * 0.006 });
  }
  dispose() { this.perf.dispose(); this.world.dispose?.(); disposeTree(this.scene); }
}

/* ------------------------------------------------------------------ SanctuSonuS */
// The stone portal keeps its original art. Its own vortex is spun in place and re-tinted per character.
const PCX = 327 / 645, PCY = 1 - 364 / 575, PR = 196 / 645, PA = 645 / 575;
export class Hub {
  constructor(gfx) {
    this.gfx = gfx; this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200); this.fly = 0; this.time = 0; this.select = null;
    const S = this.shared = { uT: { value: 0 }, uKick: { value: 0 }, uPower: { value: 0 }, uPx: { value: 500 } }; this.c = ['#0a1a3a', '#2a6cf0', '#58d6ff'].map(col); this.goal = this.c.map((x) => x.clone());
    const N = (n) => Math.round(n * gfx.q.parts), sc = this.scene;
    sc.fog = new THREE.FogExp2('#0d1430', 0.018);
    sc.add(this.sky = sky(S, { top: '#070b22', mid: '#2b3a78', low: '#e2b98a', stars: 1.1, uniforms: { uV1: this.c[1], uV2: this.c[2] }, extra: 'float w=fbm(vec2(d.x*3.+uT*.03,y*5.-uT*.02));float au=smoothstep(.35,.75,w)*smoothstep(.08,.3,y)*smoothstep(.95,.4,y);c+=mix(uV1,uV2,w)*au*.42*pow(.5+.5*sin(d.x*20.+w*8.+uT*.2),2.);' }));
    // mirror pool with ripples in the portal's colour
    const pool = new THREE.Mesh(new THREE.CircleGeometry(60, 64), shader(S, { uA: this.c[0], uB: this.c[1], uC: this.c[2] }, `void main(){vec2 p=vW.xz;float r=length(p-vec2(0.,-1.));float rip=sin(r*3.2-uT*1.6+vn(p*.8+uT*.2)*2.4);vec3 c=mix(vec3(.02,.035,.09),vec3(.10,.10,.2),smoothstep(4.,40.,r));c+=uB*pow(max(0.,rip),9.)*.42*smoothstep(26.,4.,r);float refl=exp(-abs(p.x)*.42)*smoothstep(-1.5,1.5,p.y)*smoothstep(15.,3.,p.y);c+=mix(uB,uC,.4)*refl*(.35+.3*vn(vec2(p.x*2.,p.y*7.-uT*2.)));c+=vec3(.9,.62,.4)*.3*smoothstep(16.,60.,r);gl_FragColor=vec4(c,1.);}`));
    pool.rotation.x = -Math.PI / 2; sc.add(pool);
    sc.add(new THREE.HemisphereLight('#a9b8ff', '#3a2a20', 1.3)); this.lamp = new THREE.PointLight('#58d6ff', 60, 26, 1.6); this.lamp.position.set(0, 4, 2.4); sc.add(this.lamp); const sun = new THREE.DirectionalLight('#ffd9a8', 1.6); sun.position.set(-6, 9, 7); sc.add(sun);
    // dais: three carved steps
    const stone = new THREE.MeshStandardMaterial({ color: '#b8ab86', roughness: 0.95, flatShading: true }), dark = new THREE.MeshStandardMaterial({ color: '#7d7660', roughness: 1, flatShading: true });
    [[6.4, 0.22], [5.3, 0.5], [4.3, 0.78]].forEach(([r, y], i) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.18, 0.3, 40), i % 2 ? dark : stone); m.position.set(0, y - 0.1, -1.6); sc.add(m); });
    // thirteen standing stones, one per world, each lit in its owner's colour
    this.stones = CHARACTERS.map((ch, i) => { const a = Math.PI * (0.02 + 0.96 * i / 12), R = 11.5, g = new THREE.Group(), h = 2.2 + (i % 3) * 0.7 + (i === 12 ? 1.2 : 0); const b = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.62, h, 5), dark); b.position.y = h / 2; const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.28, 1), new THREE.MeshBasicMaterial({ color: ch.colors[1] })); orb.position.y = h + 0.55; const gl = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.9), shader(S, { uC: col(ch.colors[1]) }, 'void main(){vec2 p=(vUv-.5)*vec2(1.,1.6)*2.;float r=length(p),a=atan(p.y,p.x);float s=smoothstep(.17,.06,abs(fract(r*2.4-a/6.2832)-.5))*smoothstep(1.,.85,r);gl_FragColor=vec4(uC*1.3,s);}', { transparent: true, depthWrite: false })); gl.position.set(0, h * 0.6, 0.62); g.add(b, orb, gl); g.position.set(-Math.cos(a) * R, 0, -Math.sin(a) * R * 0.75 - 1.5); g.rotation.y = -(Math.PI / 2 - a) * 0.6; sc.add(g); return { ch, g, orb, y: h + 0.55 }; });
    // floating isles
    this.isles = [[-15, 8, -22, 2.6], [14, 10.5, -26, 3.4], [-7, 14, -34, 2.2], [22, 6, -20, 1.8], [-24, 12, -30, 3]].map(([x, y, z, s], i) => { const g = new THREE.Group(), rock = new THREE.Mesh(new THREE.ConeGeometry(s, s * 1.8, 7, 2), dark), top = new THREE.Mesh(new THREE.CylinderGeometry(s * 1.02, s, 0.35, 7), new THREE.MeshStandardMaterial({ color: '#5d9a55', flatShading: true })); rock.rotation.x = Math.PI; rock.position.y = -s * 0.95; g.add(rock, top); g.position.set(x, y, z); sc.add(g); return { g, y, i }; });
    this.beams = [-1, 1].map((s) => { const b = beam(S, { color: '#ffe6b8', len: 20, r0: 0.4, r1: 3.4, alpha: 0.12 }); b.position.set(s * 9, 17, -8); b.rotation.z = -s * 0.42; sc.add(b); return b; });
    this.dust = particles(S, { n: N(260), box: [26, 10, 20], center: [0, 5, -2], vel: [0, 0.25, 0], size: 0.13, a: '#fff2cf', b: '#8fd8ff', twinkle: 1 }); sc.add(this.dust);
    this.motes = particles(S, { n: N(90), box: [9, 9, 5], center: [0, 4.5, 0], vel: [0, 0.6, 0.8], size: 0.42, shape: 4, spin: 1, a: '#ffffff', b: '#58d6ff', alpha: 0.65 }); this.motes.material.uniforms.uB.value = this.c[2]; sc.add(this.motes);
  }
  async load() {
    const t = await loadTexture('portal.webp', { aniso: this.gfx.maxAniso }).catch((e) => { console.warn(e.message); return null; }), H = 7.6, W = H * PA;
    const m = new THREE.ShaderMaterial({
      transparent: true, uniforms: { ...this.shared, map: { value: t }, uA: { value: this.c[0] }, uB: { value: this.c[1] }, uC: { value: this.c[2] }, uFly: { value: 0 } },
      vertexShader: 'varying vec2 vU;void main(){vU=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `uniform sampler2D map;uniform float uT,uKick,uFly;uniform vec3 uA,uB,uC;varying vec2 vU;${NOISE}${VORTEX}
      void main(){vec4 s=texture2D(map,vU,-.5);vec2 q=vec2(vU.x-${PCX.toFixed(4)},(vU.y-${PCY.toFixed(4)})/${PA.toFixed(4)})/${PR.toFixed(4)};float r=length(q);float blue=smoothstep(.02,.16,s.b-max(s.r*1.05,s.g*.72));float bottom=smoothstep(-.8,-1.02,q.y)*smoothstep(1.3,1.,r);
      float in_=smoothstep(1.015,.985,r)*step(.02,vU.y);vec3 c=s.rgb;
      if(r<1.03){float a=uT*(.35+.5*uFly)*(1.25-r*.6);vec2 k=mat2(cos(a),-sin(a),sin(a),cos(a))*q;if(k.y<-.78)k.y=-1.56-k.y;vec2 uv2=vec2(${PCX.toFixed(4)}+k.x*${PR.toFixed(4)},${PCY.toFixed(4)}+k.y*${PR.toFixed(4)}*${PA.toFixed(4)});vec3 art=texture2D(map,uv2,-.3).rgb;float l=dot(art,vec3(.25,.45,.6));
      vec3 v=mix(uA*.55,uB,smoothstep(.01,.24,l));v=mix(v,uC,smoothstep(.2,.55,l));v+=vortex(q*.9,uT*.9,vec3(0),uB,uC)*.45;v*=.35+.65*smoothstep(0.,.35,r);v=mix(v,mix(uC,vec3(1),.6),pow(smoothstep(.55,1.,-q.y),2.)*.55);c=mix(c,v,in_);}
      c=mix(c,mix(uB,uC,smoothstep(.1,.5,s.g))*(.6+.6*s.g),blue*(1.-in_));float g=smoothstep(1.55,1.,r)*step(1.,r)*(1.-blue);c+=mix(uB,uC,.4)*g*.22*(1.+.3*sin(uT*1.4));gl_FragColor=vec4(c,s.a);${OUT}}`,
    });
    this.portal = new THREE.Mesh(new THREE.PlaneGeometry(W, H), m); this.portal.position.set(0, H / 2 + 0.72, -1.6); this.portal.renderOrder = 3; this.scene.add(this.portal); this.portalY = 0.72 + H * PCY; this.pr = W * PR;
    const back = new THREE.Mesh(new THREE.CircleGeometry(this.pr * 1.9, 48), shader(this.shared, { uB: this.c[1], uC: this.c[2] }, 'void main(){float r=length(vUv-.5)*2.;gl_FragColor=vec4(mix(uC,uB,r),pow(max(0.,1.-r),1.5)*.75);}', { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); back.position.set(0, this.portalY, -2.2); back.renderOrder = 2; this.scene.add(back);
  }
  setCharacter(ch, showBody) {
    if (this.select === ch.id && this.bodyOn === showBody) return; this.select = ch.id; this.bodyOn = showBody; const [bg, main, acc] = ch.colors; this.goal = [mixc(bg, main, 0.12), col(main), col(acc)];
    if (this.perf) { const p = this.perf; this.perf = null; this.scene.remove(p.group); p.dispose(); }
    if (!showBody) return; const p = new Performer(ch, ch.colors); this.perf = p; p.enter = 0; p.group.visible = false; p.load().then(() => { if (this.perf !== p) return; p.group.visible = true; this.scene.add(p.group); });
  }
  // fly: 0 = resting view, 1 = inside the vortex. panel = share of the width covered by UI on the right.
  update(dt, { fly = 0, reduced = false, f }) {
    this.time += dt; const S = this.shared, T = this.time; S.uT.value = T; S.uKick.value = (f?.bass ?? 0) * 0.5; S.uPx.value = this.gfx.h * this.gfx.pr / (2 * Math.tan(21 * Math.PI / 180));
    this.c.forEach((x, i) => x.lerp(this.goal[i], 1 - Math.exp(-3.5 * dt))); this.lamp.color.copy(this.c[2]); this.scene.fog.color.lerpColors(col('#0d1430'), this.c[0], 0.4); if (this.portal) this.portal.material.uniforms.uFly.value = fly * 4;
    this.stones.forEach((s, i) => { const on = s.ch.id === this.select; s.orb.position.y = s.y + Math.sin(T * 1.2 + i) * 0.12 + (on ? 0.35 : 0); const k = on ? 1.9 : 1; s.orb.scale.setScalar(ease(s.orb.scale.x, k, 6, dt)); s.orb.rotation.y = T; }); this.isles.forEach((o) => { o.g.position.y = o.y + Math.sin(T * 0.35 + o.i * 2) * 0.6; });
    const A = this.gfx.aspect, tall = A < 0.8, cam = this.camera;
    if (this.perf?.tex[0]) { const p = this.perf; p.enter = ease(p.enter, 1, 5, dt); p.group.position.set(tall ? 0 : -4.9 - (1 - p.enter) * 2.5, 0.05, tall ? 2.8 : 1.6); p.group.scale.setScalar(tall ? 0.7 : 1.02); p.u.uDim.value = 0; p.update(dt, { beat: T * 1.2, energy: 0.35, power: 0, kick: 0, f: f ?? ZERO, reduced }); }
    const d = tall ? 21 : 15.5, x = tall ? 0 : this.gfx.h < 560 ? 3.1 : 1.6, sway = reduced ? 0 : 1, e = fly * fly * (3 - 2 * fly), py = this.portalY ?? 4;
    cam.fov = 42 + (reduced ? 0 : 26 * e); cam.aspect = A; cam.position.set(THREE.MathUtils.lerp(x + Math.sin(T * 0.2) * 0.5 * sway, 0, e), THREE.MathUtils.lerp(3.6 + Math.sin(T * 0.27) * 0.2 * sway, py, e), THREE.MathUtils.lerp(d, -1.15, e)); cam.lookAt(THREE.MathUtils.lerp(x, 0, e), THREE.MathUtils.lerp(tall ? 4.2 : 3.9, py, e), -1.7); if (!reduced) cam.rotation.z = e * e * 1.1; cam.updateProjectionMatrix(); const sh = (tall ? 0.42 : 0.12) * (1 - e); cam.projectionMatrix.elements[9] = -sh; cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }
  dispose() { this.perf?.dispose(); disposeTree(this.scene); }
}
const ZERO = { bass: 0, mid: 0, high: 0, level: 0, hit: 0 };
