// Rendering core: renderer, bloom pipeline, quality levels, GPU particles, light beams,
// the swirling vortex shader and helpers shared by the hub and every world.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ART } from './config.js';

export const QUALITY = {
  low: { pr: 1, bloom: false, parts: 0.35, samples: 0 },
  medium: { pr: 1.5, bloom: true, parts: 0.7, samples: 2, bloomScale: 0.4 },
  high: { pr: 2, bloom: true, parts: 1, samples: 4, bloomScale: 0.5 },
};
export const autoQuality = () => (matchMedia('(pointer: coarse)').matches ? ((navigator.hardwareConcurrency || 4) >= 8 ? 'medium' : 'low') : 'high');

export class Gfx {
  constructor(canvas, settings) {
    this.s = settings; this.canvas = canvas;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.NoToneMapping; r.autoClear = false; r.setClearColor(0x000000, 1);
    this.maxAniso = r.capabilities.getMaxAnisotropy(); this.scaleDown = 1; this.slow = 0;
    this.resize();
  }
  get qName() { return this.s.quality === 'auto' ? autoQuality() : this.s.quality; }
  get q() { return QUALITY[this.qName]; }
  resize() {
    this.w = Math.max(1, innerWidth); this.h = Math.max(1, innerHeight); this.aspect = this.w / this.h;
    this.pr = Math.min(devicePixelRatio || 1, this.q.pr) * this.scaleDown;
    this.renderer.setPixelRatio(this.pr); this.renderer.setSize(this.w, this.h, false); this.disposeComposer();
  }
  disposeComposer() { if (!this.composer) return; this.composer.passes.forEach((p) => p.dispose?.()); this.composer.dispose(); this.composer = null; }
  buildComposer(scene, camera) {
    const q = this.q, rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: q.samples });
    const c = this.composer = new EffectComposer(this.renderer, rt); c.setPixelRatio(this.pr); c.setSize(this.w, this.h);
    this.rp = new RenderPass(scene, camera); this.rp.clear = true; c.addPass(this.rp);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.6, 0.55, 0.72); c.addPass(this.bloom); c.addPass(new OutputPass());
    const bs = q.bloomScale; this.bloom.setSize(this.w * this.pr * bs, this.h * this.pr * bs);
  }
  // world is drawn with bloom; overlay (the highway) goes on top untouched, so effects can never hide notes
  render(scene, camera, overlay, overlayCam, bloom = 0.6) {
    const r = this.renderer;
    if (this.q.bloom) {
      if (!this.composer) this.buildComposer(scene, camera);
      this.rp.scene = scene; this.rp.camera = camera; this.bloom.strength = bloom * (this.s.reduced ? 0.6 : 1); this.composer.render();
      r.setRenderTarget(null);
    } else { r.setRenderTarget(null); r.clear(); r.render(scene, camera); }
    if (overlay) { r.clearDepth(); r.render(overlay, overlayCam); }
  }
  // Auto resolution guard: if frames stay slow, render fewer pixels instead of dropping notes.
  watch(dt) {
    if (dt > 0.2 || document.hidden) return; this.slow += dt > 1 / 45 ? dt : -dt * 0.7; this.slow = Math.max(0, Math.min(3, this.slow));
    if (this.slow > 2.4 && this.scaleDown > 0.56) { this.scaleDown *= 0.8; this.slow = 0; this.resize(); }
  }
}

/* ---------- textures ---------- */
const loader = new THREE.TextureLoader(), images = new Map();
export function loadTexture(name, { aniso = 4 } = {}) {
  return new Promise((ok, no) => loader.load(`${ART}${name}`, (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; ok(t); }, undefined, () => no(new Error(`Missing image: ${name}`))));
}
export function loadImage(name) {
  if (!images.has(name)) images.set(name, new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => { images.delete(name); no(new Error(`Missing image: ${name}`)); }; i.src = `${ART}${name}`; }));
  return images.get(name);
}
export function canvasTex(w, h, draw, opt = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = opt.aniso ?? 4; if (opt.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...opt.repeat); } return t;
}
export function disposeTree(root) {
  root.traverse((o) => {
    o.geometry?.dispose(); if (o.isInstancedMesh) o.dispose();
    for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
      for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
      if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u.value?.isTexture) u.value.dispose();
      m.dispose();
    }
  });
  root.clear();
}

/* ---------- GLSL ---------- */
export const NOISE = /* glsl */`
float pw(float a,float b){return pow(max(a,1e-5),b);}
vec3 pw(vec3 a,vec3 b){return pow(max(a,vec3(1e-5)),b);}
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}
vec3 hsv(float h,float s,float v){vec3 k=clamp(abs(mod(h*6.+vec3(0,4,2),6.)-3.)-1.,0.,1.);return v*mix(vec3(1),k,s);}
`;
const OUT = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';
export const col = (c) => new THREE.Color(c);
export const mixc = (a, b, t) => col(a).lerp(col(b), t);

// ShaderMaterial with shared time/pulse uniforms and correct colour output.
export function shader(shared, uniforms, fragment, { vertex, ...opt } = {}) {
  const u = { ...shared }; for (const [k, v] of Object.entries(uniforms)) u[k] = v && typeof v === 'object' && 'value' in v ? v : { value: v };
  const decl = Object.entries(u).map(([k, { value: v }]) => `uniform ${v?.isColor || v?.isVector3 ? 'vec3' : v?.isVector2 ? 'vec2' : v?.isTexture || k.startsWith('tex') ? 'sampler2D' : Array.isArray(v) ? null : 'float'} ${k};`).filter((s) => !s.includes('null')).join('\n');
  return new THREE.ShaderMaterial({
    uniforms: u, ...opt,
    vertexShader: `${decl}\nvarying vec2 vUv;varying vec3 vP;varying vec3 vN;varying vec3 vW;\n${NOISE}\n${vertex ?? 'void main(){vUv=uv;vP=position;vN=normalize(normalMatrix*normal);vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}'}`,
    fragmentShader: `${decl}\nvarying vec2 vUv;varying vec3 vP;varying vec3 vN;varying vec3 vW;\n${NOISE}\n${fragment.replace(/\bpow\(/g, 'pw(').replace(/\}\s*$/, `gl_FragColor=min(max(gl_FragColor,vec4(0.)),vec4(40.,40.,40.,1.));${OUT}}`)}`,
  });
}

/* ---------- particles: one draw call, all motion on the GPU ---------- */
export function particles(shared, { n = 300, box = [20, 10, 20], center = [0, 5, -5], vel = [0, 0.5, 0], sway = 0.5, size = 0.2, a = '#fff', b = a, shape = 0, add = true, spin = 0, pulse = 0.5, twinkle = 0, seed = 1, alpha = 1, stretch = 0 }) {
  const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), s = new Float32Array(n * 3); let x = seed * 9301 + 49297; const R = () => { x = (x * 9301 + 49297) % 233280; return x / 233280; };
  for (let i = 0; i < n; i++) { p.set([R() * box[0], R() * box[1], R() * box[2]], i * 3); s.set([R(), R(), R()], i * 3); }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('sd', new THREE.BufferAttribute(s, 3));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { ...shared, uBox: { value: new THREE.Vector3(...box) }, uC: { value: new THREE.Vector3(...center) }, uV: { value: new THREE.Vector3(...vel) }, uA: { value: col(a) }, uB: { value: col(b) }, uSway: { value: sway }, uSize: { value: size }, uSpin: { value: spin }, uPul: { value: pulse }, uTw: { value: twinkle }, uAl: { value: alpha }, uGo: { value: 1 } },
    vertexShader: `uniform float uT,uKick,uPower,uSway,uSize,uPul,uPx,uTw;uniform vec3 uBox,uC,uV;attribute vec3 sd;varying vec3 vS;varying float vR;varying float vF;
    void main(){float t=uT*(.6+.8*sd.x);vec3 q=position+uV*t;q.x+=sin(uT*(.5+sd.y)+sd.z*6.28)*uSway;q.z+=cos(uT*(.4+sd.z)+sd.x*6.28)*uSway;q=mod(q,uBox);
    vec3 e=q/uBox;vF=smoothstep(0.,.12,e.y)*smoothstep(1.,.85,e.y)*smoothstep(0.,.1,e.x)*smoothstep(1.,.9,e.x);vec3 w=q-uBox*.5+uC;vS=sd;vR=uT*(sd.y-.5)*4.+sd.x*6.28;
    vF*=mix(1.,.25+.75*pow(.5+.5*sin(uT*(1.+3.*sd.z)+sd.x*40.),2.),uTw);
    vec4 mv=viewMatrix*vec4(w,1.);gl_Position=projectionMatrix*mv;gl_PointSize=min(160.,uSize*(.5+sd.y)*(1.+uPul*uKick+.5*uPower)*uPx/-mv.z);}`,
    fragmentShader: `uniform vec3 uA,uB;uniform float uSpin,uAl,uGo,uPower;varying vec3 vS;varying float vR;varying float vF;
    void main(){vec2 p=gl_PointCoord*2.-1.;float r=vR*uSpin;p=mat2(cos(r),-sin(r),sin(r),cos(r))*p;float d=length(p),a;
    ${shape === 0 ? 'a=pow(max(0.,1.-d),1.6);' : shape === 1 ? 'float k=smoothstep(1.,.92,d)*(.12+.88*smoothstep(.72,.95,d));a=k+smoothstep(.28,.0,length(p-vec2(-.35,-.4)));' : shape === 2 ? 'p.y*=1.9+.6*sin(vR*2.);float l=length(p-vec2(clamp(p.x,-.6,.6)*.0,0.));a=smoothstep(.75,.68,l-.25*p.x)*step(0.03,abs(p.y)+.02);' : shape === 3 ? 'float s=max(abs(p.x)*3.,abs(p.y));float q=max(abs(p.y)*3.,abs(p.x));a=pow(max(0.,1.-min(s,q)),1.5)+pow(max(0.,1.-d*2.),2.);' : 'float an=atan(p.y,p.x);float sp=abs(fract(d*2.2-an/6.2832)-.5);a=smoothstep(.3,.2,.5-sp)*smoothstep(1.,.9,d)*smoothstep(.02,.1,d);'}
    if(a<.01)discard;vec3 c=mix(uA,uB,vS.z);gl_FragColor=vec4(c*${add ? '(1.+.6*uPower)' : '1.'},clamp(a,0.,1.)*vF*uAl*uGo);${OUT}}`,
  });
  const o = new THREE.Points(g, m); o.frustumCulled = false; o.userData.u = m.uniforms; return o;
}

/* ---------- light beam: soft additive cone ---------- */
export function beam(shared, { color = '#fff', len = 12, r0 = 0.15, r1 = 1.6, alpha = 0.35 } = {}) {
  const g = new THREE.CylinderGeometry(r0, r1, len, 24, 1, true); g.translate(0, -len / 2, 0);
  const m = shader(shared, { uC: col(color), uAl: alpha }, `void main(){float e=pow(abs(vN.z),1.7);float f=pow(vUv.y,1.4);gl_FragColor=vec4(uC*(1.+.5*uKick),e*f*uAl);}`, { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const o = new THREE.Mesh(g, m); o.userData.u = m.uniforms; return o;
}

/* ---------- gradient sky dome ---------- */
export function sky(shared, { top, mid, low, stars = 0, extra = '', uniforms = {} }) {
  const m = shader(shared, { uTop: col(top), uMid: col(mid), uLow: col(low), uStars: stars, ...uniforms }, `void main(){vec3 d=normalize(vP);float y=d.y;vec3 c=mix(uMid,uTop,smoothstep(.0,.62,y));c=mix(uLow,c,smoothstep(-.12,.16,y));
  if(uStars>0.){vec2 g=vec2(atan(d.x,-d.z)*24.,y*34.);vec2 i=floor(g),f=fract(g)-.5;float r=h21(i);vec2 o=vec2(h21(i+7.)-.5,h21(i+3.)-.5)*.7;float s=smoothstep(.09*r,.0,length(f-o))*step(.55,r)*(.5+.5*sin(uT*(1.+3.*r)+r*50.));c+=s*uStars*smoothstep(.02,.2,y);}
  ${extra} gl_FragColor=vec4(c,1.);}`, { side: THREE.BackSide, depthWrite: false });
  const o = new THREE.Mesh(new THREE.SphereGeometry(80, 32, 20), m); o.frustumCulled = false; o.renderOrder = -10; o.userData.u = m.uniforms; return o;
}

/* ---------- the portal vortex, used for the hub, Portal Power and the tunnel ---------- */
export const VORTEX = /* glsl */`
vec3 vortex(vec2 p,float t,vec3 dark,vec3 main,vec3 acc){float r=length(p)+1e-4,a=atan(p.y,p.x);float sw=a+2.6*log(r+.06)-t*.55;
float n=0.;float w=.5;vec2 q=vec2(cos(sw),sin(sw));for(int i=0;i<4;i++){float fi=float(i);n+=w*vn(q*(2.2+fi*2.4)+vec2(log(r+.05)*(3.+fi*2.)+t*.35,fi*9.));w*=.55;}
float str=pow(abs(sin(sw*3.+n*7.)),7.);vec3 c=mix(dark,main,smoothstep(.25,.85,n));c+=acc*str*.7*smoothstep(.03,.35,r)+main*pow(n,4.)*1.4;c*=smoothstep(.0,.42,r);return c;}`;
export function vortexDisc(shared, radius, [bg, main, acc]) {
  const m = shader(shared, { uA: col(bg), uB: col(main), uC: col(acc), uOpen: 0 }, `${VORTEX}void main(){vec2 p=(vUv-.5)*2.;float r=length(p);float o=uOpen*(1.+.03*sin(atan(p.y,p.x)*9.+uT*3.));if(r>o)discard;vec3 c=vortex(p,uT*1.6,uA,uB,uC);float rim=smoothstep(o-.16,o-.01,r);c=c*.72+mix(uB,uC,.5)*rim*.8;gl_FragColor=vec4(c,smoothstep(0.,.02,o-r));}`, { transparent: true, depthWrite: false });
  const o = new THREE.Mesh(new THREE.CircleGeometry(radius, 64), m); o.userData.u = m.uniforms; o.visible = false; return o;
}

/* ---------- full-screen travel tunnel shown while a track renders ---------- */
export class Tunnel {
  constructor(shared) {
    this.scene = new THREE.Scene(); this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.mat = shader(shared, { uA: col('#000'), uB: col('#fff'), uC: col('#fff'), uAsp: 1, uP: 0, uFade: 0, uCY: 0 }, `${VORTEX}void main(){vec2 p=(vUv-.5)*2.;p.y-=uCY;p.x*=uAsp;p/=max(1.,uAsp*.8);float r=length(p);vec3 c=vortex(p*.62,uT*2.2,uA*.5,uB,uC);
    float ring=abs(r-.25);float an=atan(p.x,p.y)/6.2832;an=an<0.?an+1.:an;float on=smoothstep(uP+.004,uP-.004,an);float tr=smoothstep(.018,.012,ring);c=mix(c,mix(uA*.6,mix(uC,vec3(1.),.08),on),tr);c*=mix(.0,1.,smoothstep(1.6,.2,r))*mix(1.,.25,smoothstep(.25,.2,r));gl_FragColor=vec4(c*uFade,1.);}`, { depthTest: false, depthWrite: false });
    this.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat)); this.u = this.mat.uniforms;
  }
  colors([a, b, c]) { this.u.uA.value.set(a); this.u.uB.value.set(b); this.u.uC.value.set(c); }
}
