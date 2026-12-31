// The note highway. Every position is computed from song time each frame.
import * as THREE from 'three';
import { LANES } from './config.js';
import { loadImage, canvasTex, col, mixc, shader, NOISE } from './effects.js';
import { PENDING, HIT, MISSED, STOLEN } from './scoring.js';

const LEN = 24, MAX = 220;
let HALF = 2; const laneX = (l) => l - HALF;   // HALF follows the number of lanes in play
const OUT = '\n#include <colorspace_fragment>\n';

// Atlas: one cream gem per lane, with a star version underneath.
async function gemAtlas(aniso) {
  const imgs = await Promise.all(LANES.map((l) => loadImage(l.icon).catch(() => null))), S = 256;
  const rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  return canvasTex(S * 5, S * 2, (g) => {
    for (let row = 0; row < 2; row++) LANES.forEach((L, i) => {
      const x = i * S, y = row * S, star = row === 1; g.save(); g.translate(x, y);
      rr(g, 6, 6, 244, 244, 74); g.fillStyle = '#0b0908'; g.fill();
      rr(g, 15, 15, 226, 226, 66); g.fillStyle = star ? '#FFD84A' : L.color; g.fill();
      if (star) { g.save(); rr(g, 15, 15, 226, 226, 66); g.clip(); g.fillStyle = '#fff'; for (let k = 0; k < 16; k += 2) { g.beginPath(); g.moveTo(128, 128); g.arc(128, 128, 190, (k / 16) * Math.PI * 2, ((k + 1) / 16) * Math.PI * 2); g.fill(); } g.restore(); }
      rr(g, 35, 35, 186, 186, 50); g.fillStyle = '#0b0908'; g.fill();
      rr(g, 40, 40, 176, 176, 46); const gr = g.createLinearGradient(0, 40, 0, 216); gr.addColorStop(0, '#FFFFFF'); gr.addColorStop(1, '#FFF3D2'); g.fillStyle = gr; g.fill();
      const im = imgs[i]; if (im) { const k = Math.min(156 / im.width, 150 / im.height); g.drawImage(im, 128 - im.width * k / 2, 128 - im.height * k / 2, im.width * k, im.height * k); }
      else { g.fillStyle = L.color; g.beginPath(); g.arc(128, 128, 60, 0, 7); g.fill(); }
      g.restore();
    });
  }, { aniso });
}

export class Highway {
  constructor(gfx) {
    this.gfx = gfx; this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    this.press = [0, 0, 0, 0, 0]; this.flash = [0, 0, 0, 0, 0]; this.hold = [0, 0, 0, 0, 0]; this.grab = [0, 0, 0, 0, 0]; this.m4 = new THREE.Matrix4(); this.group = new THREE.Group(); this.scene.add(this.group);
    this.u = { uT: { value: 0 }, uKick: { value: 0 }, uPower: { value: 0 }, uVib: { value: 0 } }; this.wave = 0;
  }
  async init() { this.atlas = await gemAtlas(this.gfx.maxAniso); this.build(); }

  build() {
    const G = this.group;
    // --- surface
    this.surf = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ...this.u, uBg: { value: col('#111') }, uMain: { value: col('#fff') }, uAcc: { value: col('#fff') }, uScroll: { value: 0 }, uPress: { value: this.press }, uFlash: { value: this.flash }, uGrab: { value: this.grab }, uLanes: { value: 5 }, uLane: { value: LANES.map((l) => col(l.color)) }, uLevel: { value: 0 }, uWave: { value: 0 } },
      vertexShader: 'uniform float uLanes;varying vec2 vP;void main(){vP=vec2(position.x*uLanes,-position.y);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `uniform float uT,uKick,uPower,uScroll,uPress[5],uFlash[5],uGrab[5],uLanes,uLevel,uWave;uniform vec3 uBg,uMain,uAcc,uLane[5];varying vec2 vP;${NOISE}
      void main(){float x=vP.x+uLanes*.5,z=vP.y;int l=int(clamp(floor(x),0.,uLanes-1.));float fx=fract(x),far=clamp(-z/${LEN.toFixed(1)},0.,1.);
      vec3 c=mix(uBg*.42,uBg*.8+uMain*.02,mod(float(l),2.));
      float s=uScroll-z;vec2 q=vec2(vP.x,mod(s,10.)-5.);float r=length(q),a=atan(q.y,q.x);float sp=abs(fract(r*.62-a/6.2832)-.5);c+=uMain*smoothstep(.1,.02,sp)*smoothstep(2.9,1.8,r)*(.05+.05*uKick+.16*uPower);
      vec3 lc;float pr,fl,gb;for(int i=0;i<5;i++)if(i==l){lc=uLane[i];pr=uPress[i];fl=uFlash[i];gb=uGrab[i];}
      c+=lc*(pr*.22+fl*.34)*pow(1.-far,2.2);
      // every hit sends a pulse of its colour up the lane; a drop sends one across the whole road
      c+=lc*fl*.85*exp(-abs(-z-(1.-fl)*17.)*.75)*step(z,0.);c+=mix(uAcc,vec3(1.),.4)*uWave*.8*exp(-abs(-z-(1.-uWave)*26.)*.5);
      float hz=smoothstep(.2,.8,abs(fract(s*.6+fx*.5)-.5)*2.);c=mix(c,vec3(.55,.01,.01)*(.35+.4*hz),gb*.8);
      float ed=min(fx,1.-fx);float fw=fwidth(x)*1.2;float line=smoothstep(fw+.018,.012,ed)*step(.5,x)*step(x,uLanes-.5);c=mix(c,mix(uMain,vec3(1),.35)*.75,line*.65);
      c+=uAcc*uPower*.10*(.5+.5*sin(s*2.-uT*10.));
      float al=smoothstep(1.,.72,far)*.94;gl_FragColor=vec4(c,al);${OUT}}`,
    });
    const plane = new THREE.PlaneGeometry(1, LEN + 5); plane.translate(0, (LEN + 5) / 2 - 5, 0); const road = this.road = new THREE.Mesh(plane, this.surf); road.rotation.x = -Math.PI / 2; road.renderOrder = 0; G.add(road);
    // --- rails
    this.rail = shader(this.u, { uC: col('#fff'), uD: col('#fff'), uLv: 0 }, `void main(){float z=clamp(-vW.z/${LEN.toFixed(1)},0.,1.);vec3 c=mix(uC,uD,uPower*(.5+.5*sin(vW.z*1.5+uT*12.)));c*=.55+.5*uKick+.5*uLv*step(z,uLv)+.7*uPower;gl_FragColor=vec4(c,smoothstep(1.,.7,z));}`, { transparent: true });
    this.rails = [-1, 1].map((x) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.22, LEN + 5), this.rail); m.position.set(x * 2.6, 0.06, -(LEN + 5) / 2 + 5); m.renderOrder = 1; G.add(m); return m; });
    // --- instanced pieces
    const inst = (geo, mat, n, order) => { const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.count = 0; m.renderOrder = order; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); G.add(m); return m; };
    const flat = new THREE.PlaneGeometry(1, 1); flat.rotateX(-Math.PI / 2);
    this.lines = inst(flat.clone(), this.simple(false), 80, 1);
    // sustain tails: unit plane growing away from the strike line
    const tail = new THREE.PlaneGeometry(1, 1, 1, 40); tail.rotateX(-Math.PI / 2); tail.translate(0, 0, -0.5);
    this.tails = inst(tail, this.simple(true), MAX, 2);
    this.links = inst(new THREE.BoxGeometry(1, 0.1, 0.13), new THREE.MeshBasicMaterial({ color: '#ffffff' }), 60, 3);
    // gem: slab leaning toward the player so the icon stays readable at speed
    const TILT = -Math.PI / 2 + 0.62, sh = new THREE.Shape(), w = 0.46, h = 0.44, r = 0.17;
    sh.moveTo(-w + r, -h); sh.lineTo(w - r, -h); sh.quadraticCurveTo(w, -h, w, -h + r); sh.lineTo(w, h - r); sh.quadraticCurveTo(w, h, w - r, h); sh.lineTo(-w + r, h); sh.quadraticCurveTo(-w, h, -w, h - r); sh.lineTo(-w, -h + r); sh.quadraticCurveTo(-w, -h, -w + r, -h);
    const slab = new THREE.ExtrudeGeometry(sh, { depth: 0.15, bevelEnabled: false, curveSegments: 6 }); slab.translate(0, h, -0.15); slab.rotateX(TILT); slab.translate(0, 0.17, 0.36);
    const face = new THREE.PlaneGeometry(0.97, 0.93); face.translate(0, h, 0.006); face.rotateX(TILT); face.translate(0, 0.17, 0.36);
    this.slabs = inst(slab, new THREE.MeshBasicMaterial({ transparent: true }), MAX, 4);
    this.cell = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage); face.setAttribute('cell', this.cell);
    this.faces = inst(face, new THREE.ShaderMaterial({
      transparent: true, uniforms: { ...this.u, map: { value: this.atlas } },
      vertexShader: 'attribute vec4 cell;varying vec2 vU;varying float vA,vS,vD;void main(){vU=vec2((cell.x+uv.x)/5.,(1.-cell.y+uv.y)/2.);vA=cell.z;vS=cell.y;vD=cell.w;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}',
      fragmentShader: `uniform sampler2D map;uniform float uT,uPower;varying vec2 vU;varying float vA,vS,vD;void main(){vec4 t=texture2D(map,vU,-.6);if(t.a<.08)discard;vec3 c=t.rgb;c+=vS*.12*(.5+.5*sin(uT*9.));c=mix(c,c*.25,vD);gl_FragColor=vec4(c,t.a*vA);${OUT}}`,
    }), MAX, 5);
    // --- strike targets
    this.targets = LANES.map((L, i) => {
      const g = new THREE.Group(); g.position.set(laneX(i), 0.02, 0);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.5, 40), new THREE.MeshBasicMaterial({ color: L.color, transparent: true })); ring.rotation.x = -Math.PI / 2 + 0.25; ring.position.y = 0.09; ring.renderOrder = 2;
      const pf = new THREE.PlaneGeometry(0.86, 0.84), uv = pf.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, (i + uv.getX(k)) / 5, 0.5 + uv.getY(k) / 2);
      const pad = new THREE.Mesh(pf, new THREE.MeshBasicMaterial({ map: this.atlas, transparent: true, opacity: 0.5 })); pad.rotation.x = -Math.PI / 2 + 0.25; pad.position.y = 0.1; pad.renderOrder = 3;
      g.add(ring, pad); G.add(g); return { g, ring, pad };
    });
    // --- hit bursts: short, low and additive, so notes behind stay visible
    const bg = new THREE.PlaneGeometry(1, 1); this.bd = new THREE.InstancedBufferAttribute(new Float32Array(24 * 4), 4).setUsage(THREE.DynamicDrawUsage); bg.setAttribute('dat', this.bd);
    this.bursts = inst(bg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, uniforms: this.u,
      vertexShader: 'attribute vec4 dat;varying vec2 vU;varying vec4 vD;void main(){vU=uv*2.-1.;vD=dat;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec2 vU;varying vec4 vD;void main(){float r=length(vU),a=atan(vU.y,vU.x),k=vD.w;float ring=smoothstep(.16,.0,abs(r-(.25+.7*k)));float ray=pow(abs(cos(a*4.+r*3.)),10.)*smoothstep(1.,.2,r)*smoothstep(.0,.3,r);float core=smoothstep(.45,.0,r)*(1.-k);gl_FragColor=vec4(vD.rgb,(ring*.8+ray*.7+core)*(1.-k)*(1.-k));${OUT}}`,
    }), 24, 8); this.blist = [];
    // sparks
    const SP = this.SP = 320, sg = new THREE.BufferGeometry(); this.sp = { p: new Float32Array(SP * 3), v: new Float32Array(SP * 3), c: new Float32Array(SP * 4), life: new Float32Array(SP), i: 0 };
    sg.setAttribute('position', new THREE.BufferAttribute(this.sp.p, 3).setUsage(THREE.DynamicDrawUsage)); sg.setAttribute('color', new THREE.BufferAttribute(this.sp.c, 4).setUsage(THREE.DynamicDrawUsage));
    this.sparks = new THREE.Points(sg, new THREE.PointsMaterial({ size: 0.16, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); this.sparks.frustumCulled = false; this.sparks.renderOrder = 9; G.add(this.sparks);
    // --- the boss's puppet strings
    this.strings = new THREE.Group(); this.strings.visible = false; const sm = new THREE.MeshBasicMaterial({ color: '#ff2a1c', transparent: true, opacity: 0.85 });
    for (const x of [-0.3, 0, 0.3]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 14, 5), sm); c.position.set(x, 7, 0); this.strings.add(c); }
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.035, 8, 32), sm); loop.rotation.x = Math.PI / 2; loop.position.y = 0.12; this.strings.add(loop); this.strings.children.forEach((c) => { c.renderOrder = 7; }); G.add(this.strings);
  }
  simple(tail) {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.u,
      // a held note swings like a plucked string, fixed at both ends
      vertexShader: `uniform float uT,uVib;varying vec4 vC;varying vec2 vU;attribute vec4 tint;void main(){vC=tint;vU=uv;vec3 p=position;${tail ? 'float L=instanceMatrix[2][2];p.x+=step(1.,tint.a)*uVib*min(1.,L*.25)*sin(uv.y*3.1416)*(sin(uv.y*L*1.9-uT*44.)+.5*sin(uv.y*L*3.1+uT*61.));' : ''}gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(p,1.);}`,
      fragmentShader: `uniform float uT;varying vec4 vC;varying vec2 vU;void main(){${tail ? 'float x=abs(vU.x-.5)*2.;float on=step(1.,vC.a);float a=smoothstep(1.,.86,x);vec3 c=mix(vC.rgb,vec3(1),smoothstep(.34,.2,x)*.75);c=mix(c,vec3(.03),smoothstep(.72,.8,x)*.8);c+=on*vC.rgb*(.35+.35*sin(vU.y*40.-uT*26.));gl_FragColor=vec4(c,a*(on>.5?1.:vC.a));' : 'gl_FragColor=vC;'}${OUT}}`,
    });
    return m;
  }

  // Fit the road to any screen: full width on phones, a fixed share of height on wide screens.
  layout(touch) {
    const { w, h, aspect } = this.gfx, tall = aspect < 0.8, c = this.camera, L = this.lanes || 5; this.tall = tall; this.touch = touch;
    // in squarer windows the multiplier and Portal Power need room beside the road
    const side = tall || h <= 560 ? 0 : w >= 1200 && h >= 960 ? 275 : 215, px = Math.min(w * 0.97, h * (touch ? 0.86 : 0.72) * (L + 1) / 6, Math.max(w * 0.5, w - 2 * side)), xw = px / w, ys = touch ? (tall ? -0.5 : -0.42) : -0.72, yf = tall ? 0.2 : touch ? 0.22 : 0.1;
    c.fov = 42; c.aspect = aspect; const f = Math.tan(c.fov * Math.PI / 360), P5 = 1 / f, P0 = P5 / aspect, ds = P0 * (L / 2 + 0.1) / xw, phi = tall ? 0.5 : 0.46, cs = Math.cos(phi), sn = Math.sin(phi);
    // pick camera height so the far end lands at yf once the strike line sits at ys
    let lo = 0.02, hi = ds / sn; const span = (H) => { const b = (ds - H * sn) / cs, y0 = (-H * cs + b * sn) / ds, d1 = (b + LEN) * cs + H * sn, y1 = (-H * cs + (b + LEN) * sn) / d1; return { b, y0: y0 * P5, y1: y1 * P5 }; };
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2, s = span(m); if (s.y1 - s.y0 < yf - ys) lo = m; else hi = m; }
    const H = (lo + hi) / 2, s = span(H); c.position.set(0, H, s.b); c.rotation.set(-phi, 0, 0); c.updateMatrixWorld(); c.updateProjectionMatrix();
    c.projectionMatrix.elements[9] = -(ys - s.y0); c.projectionMatrixInverse.copy(c.projectionMatrix).invert(); this.strikeY = ys; this.farY = yf;
    this.halfPx = px / 2;
  }
  // screen position (css px) of a lane at the strike line
  project(lane, z = 0, y = 0) { const v = new THREE.Vector3(laneX(lane), y, z).project(this.camera); return { x: (v.x * 0.5 + 0.5) * this.gfx.w, y: (0.5 - v.y * 0.5) * this.gfx.h }; }

  setup(colors, notes, { bpm, offset, lanes, speed }) {
    const [bg, main, acc] = colors; const u = this.surf.uniforms; u.uBg.value.copy(mixc(bg, '#0c0c10', 0.35)); u.uMain.value.set(main); u.uAcc.value.set(acc); u.uLanes.value = lanes; this.rail.uniforms.uC.value.set(main); this.rail.uniforms.uD.value.set(acc);
    this.notes = notes; this.from = 0; this.bpm = bpm; this.offset = offset; this.speed = speed; this.lanes = lanes; this.blist.length = 0; this.sp.life.fill(0); this.sp.c.fill(0); this.wave = 0;
    for (const a of [this.press, this.flash, this.hold, this.grab]) a.fill(0); this.strings.visible = false;
    HALF = (lanes - 1) / 2; this.road.scale.x = lanes; this.rails.forEach((m, i) => { m.position.x = (i ? 1 : -1) * (lanes / 2 + 0.1); });
    this.targets.forEach((t, i) => { t.g.visible = i < lanes; t.g.position.x = laneX(i); }); this.layout(this.touch);
    if (!this.lines.geometry.attributes.tint) for (const m of [this.lines, this.tails]) m.geometry.setAttribute('tint', new THREE.InstancedBufferAttribute(new Float32Array(m.instanceMatrix.count * 4), 4).setUsage(THREE.DynamicDrawUsage));
    const c = new THREE.Color(); if (!this.slabs.instanceColor) for (let i = 0; i < MAX; i++) this.slabs.setColorAt(i, c); this.colors = LANES.map((l) => mixc(l.color, '#000', 0.35)); this.lc = LANES.map((l) => col(l.color)); this.gray = col('#444');
  }

  // t = song time at the player's eyes
  update(t, dt, { sess, f, kick, power, reduced }) {
    const u = this.u; u.uT.value = t; u.uKick.value = reduced ? kick * 0.3 : kick; u.uPower.value = power; const v = this.speed, S = this.surf.uniforms; S.uScroll.value = ((t * v) % 1000 + 1000) % 1000; this.rail.uniforms.uLv.value = f.level; u.uVib.value = reduced ? 0 : 0.1 + 0.16 * f.mid; this.wave = Math.max(0, this.wave - dt * 1.7); S.uWave.value = this.wave * (reduced ? 0.4 : 1);
    const put = (m, i, x, y, z, sx = 1, sy = 1, sz = 1) => { this.m4.makeScale(sx, sy, sz); this.m4.setPosition(x, y, z); m.setMatrixAt(i, this.m4); };
    // beat and bar lines straight from tempo
    const beat = 60 / this.bpm, tl = this.lines.geometry.attributes.tint; let n = 0;
    for (let k = Math.ceil((t - 0.2 - this.offset) / beat); n < 78; k++) { const z = -(this.offset + k * beat - t) * v; if (z < -LEN) break; const bar = k % 4 === 0; put(this.lines, n, 0, 0.012, z, this.lanes, 1, bar ? 0.09 : 0.035); tl.setXYZW(n, 1, 1, 1, (bar ? 0.42 : 0.17) * Math.min(1, (LEN + z) / 5)); n++; }
    this.lines.count = n; this.lines.instanceMatrix.needsUpdate = true; tl.needsUpdate = true;
    // notes
    const N = this.notes, past = 0.35; while (this.from < N.length && N[this.from].t + N[this.from].len < t - past - 0.3) this.from++;
    let g = 0, q = 0, lk = 0, ga = -1, gx0 = 0, gx1 = 0, gz = 0, gl = 0; const tt = this.tails.geometry.attributes.tint, link = () => { if (gl > 1 && lk < 60) put(this.links, lk++, (gx0 + gx1) / 2, 0.1, gz + 0.1, gx1 - gx0); };
    for (let i = this.from; i < N.length && g < MAX && q < MAX; i++) {
      const o = N[i], z = -(o.t - t) * v; if (z < -LEN) break; const x = laneX(o.lane), a = Math.min(1, (LEN + z) / 4), gone = o.state === MISSED || o.state === STOLEN || o.dropped;
      if (o.len) {
        const zs = o.state === HIT ? Math.min(0, z) : z, ze = Math.max(-LEN, -(o.t + o.len - t) * v), s0 = o.state === HIT && !o.dropped ? 0 : zs;
        if (s0 > ze && !(o.state === HIT && !o.holding && !o.dropped)) { /* tiles lean toward the camera and would hide a short tail lying on the road, so it starts at their top edge */ const up = o.state === PENDING; put(this.tails, q, x, up ? 0.62 : 0.05, Math.min(s0, 3) - (up ? 0.25 : 0), o.holding ? 0.62 : 0.5, 1, Math.max(0.05, Math.min(s0, 3) - ze - (up ? 0.25 : 0))); const c = gone ? this.gray : this.lc[o.lane]; tt.setXYZW(q, c.r, c.g, c.b, o.holding ? 1.5 : gone ? 0.35 : 0.8 * a); q++; }
      }
      if (o.state === HIT || z > 3.2) continue;
      const fade = gone ? Math.max(0, 0.45 - (t - o.t)) : a, pop = 1; if (fade <= 0) continue;
      put(this.slabs, g, x, 0, z, pop, pop, pop); this.slabs.setColorAt(g, gone ? this.gray : this.colors[o.lane]); put(this.faces, g, x, 0, z, pop, pop, pop); this.cell.setXYZW(g, o.lane, o.star ? 1 : 0, fade, gone ? 0.8 : 0); g++;
      if (o.state === PENDING) { if (o.group === ga) { gx0 = Math.min(gx0, x); gx1 = Math.max(gx1, x); gl++; } else { link(); ga = o.group; gx0 = gx1 = x; gz = z; gl = 1; } }
    }
    link();
    for (const [m, k] of [[this.slabs, g], [this.faces, g], [this.tails, q], [this.links, lk]]) { m.count = k; m.instanceMatrix.needsUpdate = true; } this.cell.needsUpdate = true; tt.needsUpdate = true; if (this.slabs.instanceColor) this.slabs.instanceColor.needsUpdate = true;
    // targets
    for (let l = 0; l < 5; l++) {
      const down = sess.down[l] ? 1 : 0; this.press[l] += (down - this.press[l]) * Math.min(1, dt * 30); this.flash[l] = Math.max(0, this.flash[l] - dt * 4.5); const T = this.targets[l], held = sess.active[l] ? 1 : 0;
      T.g.position.y = 0.02 - this.press[l] * 0.05; T.pad.material.opacity = 0.5 + 0.35 * this.press[l] + 0.4 * this.flash[l]; const s = 1 + 0.08 * u.uKick.value + 0.24 * this.flash[l] + (held && !reduced ? 0.1 + 0.14 * f.mid : 0); T.ring.scale.setScalar(s); T.ring.material.color.copy(this.lc[l]).lerp(WHITE, Math.min(1, 0.7 * this.flash[l] + 0.3 * this.press[l] + 0.4 * held));
      if (held && !reduced && Math.random() < dt * 60) this.spark(l, 1);
    }
    // bursts
    let b = 0; const cam = this.camera; for (let i = this.blist.length - 1; i >= 0; i--) { const e = this.blist[i]; e.k += dt / e.life; if (e.k >= 1) { this.blist.splice(i, 1); continue; } if (b >= 24) continue; this.m4.compose(P.set(laneX(e.l), 0.25, 0.1), cam.quaternion, V.setScalar(e.size * (0.7 + 0.5 * e.k))); this.bursts.setMatrixAt(b, this.m4); this.bd.setXYZW(b, e.c.r, e.c.g, e.c.b, e.k); b++; }
    this.bursts.count = b; this.bursts.instanceMatrix.needsUpdate = true; this.bd.needsUpdate = true;
    const sp = this.sp; for (let i = 0; i < this.SP; i++) { if (sp.life[i] <= 0) continue; sp.life[i] -= dt * 2.4; const j = i * 3; sp.v[j + 1] -= dt * 13; sp.p[j] += sp.v[j] * dt; sp.p[j + 1] += sp.v[j + 1] * dt; sp.p[j + 2] += sp.v[j + 2] * dt; sp.c[i * 4 + 3] = Math.max(0, sp.life[i]); }
    this.sparks.geometry.attributes.position.needsUpdate = true; this.sparks.geometry.attributes.color.needsUpdate = true;
    // boss strings
    const held = sess.grabs.find((x) => x.state === 'held'), warn = sess.grabs.find((x) => x.state === 'warn'), cur = held || warn; this.strings.visible = !!cur;
    for (let l = 0; l < 5; l++) { const want = held?.lane === l ? 1 : warn?.lane === l ? 0.35 + 0.35 * Math.sin(t * 9) : 0; this.grab[l] += (want - this.grab[l]) * Math.min(1, dt * 12); }
    if (cur) { const drop = held ? 0 : Math.max(0, (cur.t - t) / cur.warn), jig = held ? Math.sin(t * 60) * 0.05 * (held.taps / held.need) : Math.sin(t * 5) * 0.06; this.strings.position.set(laneX(cur.lane) + jig, drop * drop * 5, 0); }
  }
  spark(l, n) { const sp = this.sp, c = this.lc[l]; for (let k = 0; k < n; k++) { const i = sp.i = (sp.i + 1) % this.SP, j = i * 3, a = Math.random() * 6.28, s = 1 + Math.random() * 2.4; sp.p[j] = laneX(l); sp.p[j + 1] = 0.2; sp.p[j + 2] = 0; sp.v[j] = Math.cos(a) * s * 0.7; sp.v[j + 1] = 2 + Math.random() * 2.6; sp.v[j + 2] = Math.sin(a) * s * 0.5 + 0.6; sp.c.set([c.r, c.g, c.b, 1], i * 4); sp.life[i] = 1; } }
  hit(l, judge, star, reduced) { this.flash[l] = 1; const big = judge === 'perfect'; this.blist.push({ l, k: 0, life: 0.3, size: star ? 2.5 : big ? 2.1 : 1.5, c: star ? GOLD : big ? this.lc[l].clone().lerp(WHITE, 0.35) : this.lc[l] }); if (!reduced) this.spark(l, star ? 18 : big ? 12 : 5); }
  drop(k) { this.wave = k; }
  snap(l) { this.flash[l] = 1; this.spark(l, 24); this.blist.push({ l, k: 0, life: 0.4, size: 3, c: col('#ff3020') }); }
}
const WHITE = col('#fff'), GOLD = col('#ffd84a'), P = new THREE.Vector3(), V = new THREE.Vector3();
