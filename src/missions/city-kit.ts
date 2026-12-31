/** Geometry batching, materials and window shading shared by the city missions (m02, m06). */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadMaterial, loadModel, paint, patchSurface, register, rng, type MaterialOptions, type ModelAsset, type ModelKey, type TextureKey } from '../world';
import { MODEL_INFO, TEXTURE_INFO } from '../world/manifest';
import type { MissionContext, SurfaceKind } from '../core/types';

export type V3 = [number, number, number];
export type RGB = [number, number, number];
export const rgb = (css: string, gain = 1): RGB => { const c = new THREE.Color(css); return [c.r * gain, c.g * gain, c.b * gain]; };
export const WHITE: RGB = [1, 1, 1];
export const mul = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

interface Buffer { p: number[]; n: number[]; u: number[]; c: number[]; i: number[] }
interface Instances { m: number[]; c: number[]; w: number[] }

/** Collects geometry in local metres under a transform stack and turns it into one mesh per material. */
export class Batch {
  constructor(readonly buffers = new Map<string, Buffer>()) {}
  readonly instances = new Map<string, Instances>();
  private readonly stack: THREE.Matrix4[] = [];
  m = new THREE.Matrix4();

  with(x: number, y: number, z: number, yawDeg: number, fn: () => void, tiltDeg = 0): void {
    this.stack.push(this.m);
    this.m = this.m.clone().multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((tiltDeg * Math.PI) / 180, (yawDeg * Math.PI) / 180, 0, 'YXZ')).setPosition(x, y, z));
    fn();
    this.m = this.stack.pop()!;
  }

  private buf(key: string): Buffer {
    let b = this.buffers.get(key);
    if (!b) this.buffers.set(key, (b = { p: [], n: [], u: [], c: [], i: [] }));
    return b;
  }

  private vertex(b: Buffer, x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: RGB): void {
    const e = this.m.elements;
    b.p.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
    b.n.push(e[0] * nx + e[4] * ny + e[8] * nz, e[1] * nx + e[5] * ny + e[9] * nz, e[2] * nx + e[6] * ny + e[10] * nz);
    b.u.push(u, v);
    b.c.push(c[0], c[1], c[2]);
  }

  /** Counter-clockwise seen from outside. UVs in metres: u along a→b, v along a→d. */
  quad(key: string, a: V3, b: V3, c: V3, d: V3, col: RGB = WHITE, u0?: number, v0?: number): void {
    const q = this.buf(key);
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ad = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let nx = ab[1] * ad[2] - ab[2] * ad[1], ny = ab[2] * ad[0] - ab[0] * ad[2], nz = ab[0] * ad[1] - ab[1] * ad[0];
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const lab = Math.hypot(ab[0], ab[1], ab[2]) || 1, ux = ab[0] / lab, uy = ab[1] / lab, uz = ab[2] / lab;
    const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
    const e = this.m.elements;
    const ou = u0 ?? a[0] * ux + a[2] * uz + e[12] * 0.37 + e[14] * 0.21, ov = v0 ?? a[1] + (Math.abs(ny) > 0.5 ? a[2] : 0);
    const s = q.p.length / 3;
    for (const p of [a, b, c, d]) {
      const dx = p[0] - a[0], dy = p[1] - a[1], dz = p[2] - a[2];
      this.vertex(q, p[0], p[1], p[2], nx, ny, nz, ou + dx * ux + dy * uy + dz * uz, ov + dx * vx + dy * vy + dz * vz, col);
    }
    q.i.push(s, s + 1, s + 2, s, s + 2, s + 3);
  }

  tri(key: string, a: V3, b: V3, c: V3, col: RGB = WHITE): void {
    this.quad(key, a, b, c, c, col);
    const i = this.buf(key).i;
    i.length -= 3;
  }

  /** Box standing on `y`, centred on x/z. `skip`: faces to leave out, letters of n s e w t b. */
  box(key: string, x: number, y: number, z: number, w: number, h: number, d: number, col: RGB = WHITE, skip = ''): void {
    const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, y1 = y + h;
    if (!skip.includes('s')) this.quad(key, [x0, y, z1], [x1, y, z1], [x1, y1, z1], [x0, y1, z1], col);
    if (!skip.includes('n')) this.quad(key, [x1, y, z0], [x0, y, z0], [x0, y1, z0], [x1, y1, z0], col);
    if (!skip.includes('e')) this.quad(key, [x1, y, z1], [x1, y, z0], [x1, y1, z0], [x1, y1, z1], col);
    if (!skip.includes('w')) this.quad(key, [x0, y, z0], [x0, y, z1], [x0, y1, z1], [x0, y1, z0], col);
    if (!skip.includes('t')) this.quad(key, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], col);
    if (!skip.includes('b')) this.quad(key, [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], col);
  }

  /** Straight bar between two points */
  bar(key: string, a: V3, b: V3, thick: number, col: RGB = WHITE, sides = 4): void {
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = dir.length();
    if (len < 1e-4) return;
    dir.divideScalar(len);
    const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const r = new THREE.Vector3().crossVectors(dir, up).normalize(), t = new THREE.Vector3().crossVectors(r, dir);
    const q = this.buf(key), s = q.p.length / 3, k = thick / 2 / (sides === 4 ? Math.SQRT1_2 : 1);
    for (let i = 0; i <= sides; i++) {
      const g = ((i + 0.5) / sides) * Math.PI * 2, cx = Math.cos(g), sy = Math.sin(g);
      const nx = r.x * cx + t.x * sy, ny = r.y * cx + t.y * sy, nz = r.z * cx + t.z * sy;
      this.vertex(q, a[0] + nx * k, a[1] + ny * k, a[2] + nz * k, nx, ny, nz, (i / sides) * thick * 3, 0, col);
      this.vertex(q, b[0] + nx * k, b[1] + ny * k, b[2] + nz * k, nx, ny, nz, (i / sides) * thick * 3, len, col);
    }
    for (let i = 0; i < sides; i++) { const o = s + i * 2; q.i.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
  }

  /** Surface of revolution from [radius, y] pairs, bottom to top. `arc` in radians. */
  lathe(key: string, x: number, y: number, z: number, profile: [number, number][], seg = 16, col: RGB = WHITE, flat = false): void {
    const q = this.buf(key), radius = Math.max(...profile.map((p) => p[0]));
    let v = 0;
    for (let k = 0; k + 1 < profile.length; k++) {
      const [r0, y0] = profile[k], [r1, y1] = profile[k + 1], l = Math.hypot(r1 - r0, y1 - y0);
      if (l < 1e-5) continue;
      const slope = (i: number): [number, number] => { const a = profile[Math.max(0, i - 1)], b = profile[Math.min(profile.length - 1, i + 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / d, -(b[0] - a[0]) / d]; };
      const own: [number, number] = [(y1 - y0) / l, -(r1 - r0) / l];
      const soft = (i: number): [number, number] => { const g = slope(i); return !flat && g[0] * own[0] + g[1] * own[1] > 0.8 ? g : own; };
      const n0 = soft(k), n1 = soft(k + 1), s = q.p.length / 3;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2, c = Math.sin(a), d = Math.cos(a), u = (i / seg) * Math.PI * 2 * radius;
        this.vertex(q, x + c * r0, y + y0, z + d * r0, c * n0[0], n0[1], d * n0[0], u, v, col);
        this.vertex(q, x + c * r1, y + y1, z + d * r1, c * n1[0], n1[1], d * n1[0], u, v + l, col);
      }
      for (let i = 0; i < seg; i++) { const o = s + i * 2; q.i.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); }
      v += l;
    }
  }

  cylinder(key: string, x: number, y: number, z: number, r: number, h: number, col: RGB = WHITE, seg = 12): void {
    this.lathe(key, x, y, z, [[r, 0], [r, h], [0, h]], seg, col, true);
  }

  /** Merge any geometry */
  add(key: string, g: THREE.BufferGeometry, matrix: THREE.Matrix4, col: RGB = WHITE, uvScale = 1): void {
    const q = this.buf(key), s = q.p.length / 3, m = this.m;
    this.m = m.clone().multiply(matrix);
    const nm = new THREE.Matrix3().getNormalMatrix(this.m), p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, v = new THREE.Vector3(), w = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(this.m); w.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      q.p.push(v.x, v.y, v.z); q.n.push(w.x, w.y, w.z); q.u.push(u ? u.getX(i) * uvScale : 0, u ? u.getY(i) * uvScale : 0); q.c.push(...col);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) q.i.push(s + g.index.getX(i)); else for (let i = 0; i < p.count; i++) q.i.push(s + i);
    this.m = m;
  }

  /** Instance of a unit template scaled to w × h × d */
  put(name: string, x: number, y: number, z: number, w = 1, h = 1, d = 1, col: RGB = WHITE, extra: [number, number, number, number] = [0, 0, 0, 0], yawDeg = 0): void {
    let b = this.instances.get(name);
    if (!b) this.instances.set(name, (b = { m: [], c: [], w: [] }));
    const local = new THREE.Matrix4().makeRotationY((yawDeg * Math.PI) / 180).scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z);
    b.m.push(...local.premultiply(this.m).elements);
    b.c.push(...col);
    b.w.push(...extra);
  }

  build(materials: Record<string, THREE.Material>, templates: Record<string, Template> = {}, options: { shadow?: boolean } = {}): THREE.Group {
    const root = new THREE.Group();
    for (const [key, b] of this.buffers) {
      const material = materials[key];
      if (!material) throw new Error(`[city] no material "${key}"`);
      if (!b.i.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b.p), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(b.n), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(b.u), 2));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(b.c), 3));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(b.i), 1));
      const mesh = new THREE.Mesh(g, material);
      mesh.name = key;
      mesh.castShadow = options.shadow !== false && material.userData.noShadow !== true;
      mesh.receiveShadow = true;
      mesh.userData.surface = (material.userData.surface as SurfaceKind | undefined) ?? 'plaster';
      if (material.userData.bulletproof === false) mesh.userData.bulletproof = false;
      root.add(mesh);
    }
    for (const [name, b] of this.instances) {
      const t = templates[name];
      if (!t) throw new Error(`[city] no template "${name}"`);
      const count = b.m.length / 16;
      const mesh = new THREE.InstancedMesh(t.extra ? t.geometry.clone() : t.geometry, t.material, count);
      mesh.name = name;
      (mesh.instanceMatrix.array as Float32Array).set(b.m);
      if (t.extra) mesh.geometry.setAttribute('aWin', new THREE.InstancedBufferAttribute(new Float32Array(b.w), 4));
      if (t.tinted) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(b.c), 3);
      mesh.castShadow = t.shadow === true;
      mesh.receiveShadow = true;
      mesh.userData.noCollide = t.collide !== true;
      mesh.userData.bulletproof = t.collide === true;
      mesh.userData.surface = t.surface ?? 'plaster';
      mesh.computeBoundingSphere();
      root.add(mesh);
    }
    return root;
  }
}

export interface Template { geometry: THREE.BufferGeometry; distant?: THREE.BufferGeometry; material: THREE.Material; extra?: boolean; tinted?: boolean; shadow?: boolean; collide?: boolean; surface?: SurfaceKind }

/** Texture set with a fallback while an asset is not available. */
export function texture(keys: string[], options: MaterialOptions & { surface?: SurfaceKind } = {}): Promise<THREE.MeshStandardMaterial> {
  const { surface: _s, ...o } = options;
  const key = keys.find((k) => k in TEXTURE_INFO) ?? 'concrete';
  return loadMaterial(key as TextureKey, { vertexColors: true, ...o });
}
export const hasModel = (key: string): key is ModelKey => key in MODEL_INFO;
export async function model(...keys: string[]): Promise<ModelAsset | null> {
  const key = keys.find(hasModel);
  if (!key) return null;
  try { return await loadModel(key); } catch { return null; }
}

/* ------------------------------------------------------------------ */
/* Windows with parallax rooms                                          */
/* ------------------------------------------------------------------ */
const ROOM = /* glsl */ `
varying vec4 vWin; varying vec2 vWinUv;
float wHash(float n){ return fract(sin(n*91.345)*47453.5453); }
vec3 roomLight(vec3 wpos, vec3 wnor, float gain){
  float seed=vWin.x, lit=vWin.y; vec2 size=vWin.zw;
  if(lit<=0.001) return vec3(0.0);
  vec3 n=normalize(wnor), t=normalize(cross(vec3(0.0,1.0,0.0),n)), rd=normalize(wpos-cameraPosition);
  vec3 r=vec3(dot(rd,t),rd.y,max(dot(rd,-n),0.02));
  vec2 p=vWinUv*size; float side=0.5+wHash(seed+1.0)*1.6, depth=3.0+wHash(seed+2.0)*2.5, low=0.85, top=0.45;
  float tx=((r.x>0.0?size.x+side:-side)-p.x)/(abs(r.x)<1e-4?1e-4:r.x), ty=((r.y>0.0?size.y+top:-low)-p.y)/(abs(r.y)<1e-4?1e-4:r.y), tz=depth/r.z;
  float d=min(tx,min(ty,tz)); vec3 h=vec3(p,0.0)+r*d;
  float hue=wHash(seed+3.0);
  vec3 wall=mix(vec3(0.62,0.50,0.36),mix(vec3(0.55,0.36,0.26),vec3(0.52,0.56,0.50),step(0.7,hue)),step(0.45,hue))*(0.7+0.6*wHash(seed+4.0));
  vec3 col;
  if(d==tz){ col=wall; vec2 q=vec2((h.x+side)/(size.x+2.0*side),(h.y+low)/(size.y+low+top));
    float a=wHash(seed+5.0), w=0.12+0.2*wHash(seed+6.0);
    if(a<0.45){ float s=step(abs(q.x-(0.25+0.5*wHash(seed+7.0))),w)*step(abs(q.y-0.62),0.13); col=mix(col,vec3(0.12,0.09,0.07)+0.25*kNoise(q*vec2(17.0,13.0)+seed),s); }
    else if(a<0.75){ float s=step(abs(q.x-(0.2+0.6*wHash(seed+7.0))),0.17)*step(q.y,0.78); vec2 b=vec2(q.x*46.0,floor(q.y*7.0)); col=mix(col,vec3(0.10,0.06,0.04)+vec3(0.45,0.30,0.20)*kNoise(b*vec2(1.0,9.0)+seed)*step(0.18,fract(q.y*7.0)),s); }
    else { float s=step(abs(q.x-(0.3+0.4*wHash(seed+7.0))),0.13)*step(q.y,0.72); col=mix(col,vec3(0.20,0.13,0.08),s); } }
  else if(d==ty) col=r.y>0.0?vec3(0.75,0.70,0.62):vec3(0.20,0.12,0.07);
  else col=wall*0.8;
  vec3 lamp=vec3(size.x*0.5+(wHash(seed+8.0)-0.5)*1.6,size.y+top-0.55,depth*(0.35+0.4*wHash(seed+9.0)));
  float fall=1.0/(0.55+dot(h-lamp,h-lamp)*0.32); float ld=length(cross(r,lamp-vec3(p,0.0)));
  col=col*(0.16+1.5*fall)+vec3(1.0,0.82,0.55)*smoothstep(0.17,0.11,ld)*step(lamp.z/r.z,d+9.0)*2.2;
  float drape=wHash(seed+10.0), edge=0.10+0.16*wHash(seed+11.0), fold=0.72+0.28*sin(vWinUv.x*size.x*42.0+sin(vWinUv.y*3.0)*1.5);
  float cover=max(step(vWinUv.x,edge),step(1.0-edge,vWinUv.x)); if(drape>0.72) cover=1.0; if(drape<0.18) cover=0.0;
  vec3 cloth=mix(vec3(0.60,0.42,0.26),vec3(0.62,0.58,0.50),step(0.5,hue))*fold*(0.45+0.4*vWinUv.y);
  col=mix(col,cloth,cover*0.94);
  float k=wHash(seed+12.0); vec3 tone=k<0.72?vec3(1.0,0.60,0.27):k<0.92?vec3(1.0,0.78,0.52):vec3(0.55,0.70,1.0);
  return col*tone*lit*gain;
}`;
/** Window glass: sky reflection outside, a small lit room behind. Use with the `aWin` instance attribute: seed, light level, width, height. */
export function windowMaterial(gain = 2.4, options: { color?: string; roughness?: number } = {}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: options.color ?? '#0b0f13', roughness: options.roughness ?? 0.06, metalness: 0, envMapIntensity: 1.7 });
  m.userData.surface = 'glass';
  return patchSurface(m, {
    macro: 0, wet: false, snow: false, key: `room${gain}`,
    vertexPars: 'attribute vec4 aWin; varying vec4 vWin; varying vec2 vWinUv;', vertexEnd: 'vWin=aWin; vWinUv=uv;',
    fragmentPars: ROOM,
    // Old panes are never perfectly flat
    normalCode: 'normal=normalize(normal+0.018*vec3(kNoise(kPos.xy*2.1+kPos.z)-0.5,kNoise(kPos.yz*1.7+kPos.x)-0.5,0.0));',
    emissiveCode: `{ float fr=pow(1.0-saturate(dot(normalize(cameraPosition-kPos),normalize(kNor))),4.0); totalEmissiveRadiance+=roomLight(kPos,kNor,${gain.toFixed(2)})*(1.0-0.8*fr); }`,
  });
}

/** Warm glow of street lamps rising from the ground along the façades, plus an optional floodlit band. */
export const streetGlow = (strength: number, ground = 0, reach = 6, color: V3 = [1, 0.55, 0.22]): string => /* glsl */ `
  { float gh=max(kPos.y-${ground.toFixed(2)},0.0); float spots=0.35+1.3*smoothstep(0.35,0.75,kNoise(kPos.xz*0.055+3.0));
    float up=abs(kN.y)<0.6?1.0:(kN.y>0.0?exp(-gh*0.6):0.7);
    reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(${color.map((c) => c.toFixed(3)).join(',')})*${strength.toFixed(3)}*spots*up*exp(-gh/${reach.toFixed(2)}); }`;
export const floodLight = (strength: number, base: number, reach: number, color: V3 = [1, 0.7, 0.4]): string => /* glsl */ `
  { float gh=max(kPos.y-${base.toFixed(2)},0.0); reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(${color.map((c) => c.toFixed(3)).join(',')})*${strength.toFixed(3)}*exp(-gh/${reach.toFixed(2)})*(0.65+0.35*kN.y*-1.0+0.35); }`;

/** Self-lit surfaces: vertex colour × gain */
export function glowMaterial(gain: number): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(gain, gain, gain), vertexColors: true });
  m.userData.noShadow = true; m.userData.surface = 'glass';
  return m;
}

/** Soft additive light pools on the ground and halos around lamps */
export function lightPools(points: { x: number; y: number; z: number; r: number; rz?: number; color: RGB }[]): THREE.InstancedMesh {
  const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    vertexShader: 'varying vec2 vP; varying vec3 vC; void main(){ vP=position.xz; vC=instanceColor; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0); }',
    fragmentShader: 'varying vec2 vP; varying vec3 vC; void main(){ float d=length(vP); float a=max(0.0,1.0-d); gl_FragColor=vec4(vC*a*a/(0.12+d*d*2.2)*0.4,1.0); }',
  });
  const mesh = new THREE.InstancedMesh(g, m, points.length);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(points.length * 3), 3);
  const o = new THREE.Object3D();
  points.forEach((p, i) => { o.position.set(p.x, p.y, p.z); o.scale.set(p.r, 1, p.rz ?? p.r); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix); mesh.setColorAt(i, new THREE.Color(...p.color)); });
  mesh.userData.noCollide = true; mesh.userData.bulletproof = false; mesh.castShadow = false; mesh.computeBoundingSphere(); mesh.renderOrder = 5;
  return mesh;
}

/* ------------------------------------------------------------------ */
/* Window trim templates (unit size, front = +Z)                        */
/* ------------------------------------------------------------------ */
function template(fn: (b: Batch) => void): THREE.BufferGeometry {
  const b = new Batch();
  fn(b);
  const g = b.build({ t: new THREE.MeshBasicMaterial() }).children[0] as THREE.Mesh;
  return g.geometry;
}
const sash = (b: Batch, bars: number, c: RGB): void => {
  b.box('t', -0.46, 0, 0.045, 0.08, 1, 0.05, c, 'nb'); b.box('t', 0.46, 0, 0.045, 0.08, 1, 0.05, c, 'nb'); b.box('t', 0, 0.955, 0.045, 0.9, 0.045, 0.05, c, 'n'); b.box('t', 0, 0, 0.045, 0.9, 0.05, 0.05, c, 'n');
  b.box('t', 0, 0, 0.045, 0.07, 1, 0.06, c, 'nb');
  for (let i = 1; i <= bars; i++) b.box('t', 0, (i / (bars + 1)) * 0.98, 0.045, 0.9, i === bars ? 0.04 : 0.018, 0.045, c, 'newb');
};
export function windowTemplates(trim: THREE.Material, glass: THREE.Material): Record<string, Template> {
  const S: RGB = [1, 1, 1], F: RGB = [0.92, 0.9, 0.86], pane = new THREE.PlaneGeometry(0.94, 1).translate(0, 0.5, 0.022);
  const surround = (b: Batch, w: number, d: number): void => { b.box('t', -0.5 - w / 2, -0.02, d / 2, w, 1.06, d, S, 'nb'); b.box('t', 0.5 + w / 2, -0.02, d / 2, w, 1.06, d, S, 'nb'); b.box('t', 0, 1, d / 2, 1 + w * 2, 0.075, d, S, 'n'); };
  const sill = (b: Batch, w: number): void => { b.box('t', 0, -0.06, 0.1, w, 0.055, 0.2, S, 'n'); };
  const t = (fn: (b: Batch) => void): Template => {
    const geometry = template(fn), distant = geometry.clone(), indices = geometry.index!;
    // Keep the front profile of every moulding and the tops of deep sills.
    // The shallow reveals become subpixel before the window itself does.
    const faces: number[] = [];
    for (let i = 0; i < indices.count; i += 3) {
      const a = indices.getX(i), b = indices.getX(i + 1), c = indices.getX(i + 2);
      const { normal, position } = geometry.attributes;
      if (normal.getZ(a) > 0 || (normal.getY(a) > 0 && Math.max(position.getZ(a), position.getZ(b), position.getZ(c)) > 0.1)) faces.push(a, b, c);
    }
    distant.setIndex(faces);
    return { geometry, distant, material: trim, tinted: true };
  };
  return {
    glass: { geometry: pane, material: glass, extra: true, surface: 'glass' },
    classic: t((b) => { sash(b, 2, F); surround(b, 0.14, 0.09); sill(b, 1.36); b.box('t', 0, 1.07, 0.09, 1.34, 0.05, 0.18, S, 'n'); b.box('t', 0, 1.12, 0.14, 1.46, 0.035, 0.28, S, 'n'); }),
    pediment: t((b) => { sash(b, 2, F); surround(b, 0.15, 0.1); sill(b, 1.4); b.box('t', 0, 1.075, 0.12, 1.5, 0.04, 0.24, S, 'n');
      b.quad('t', [-0.75, 1.115, 0.22], [0.75, 1.115, 0.22], [0, 1.27, 0.22], [0, 1.27, 0.22], S); b.quad('t', [0.76, 1.115, 0.26], [0.76, 1.115, 0], [0, 1.29, 0], [0, 1.29, 0.26], S); b.quad('t', [-0.76, 1.115, 0], [-0.76, 1.115, 0.26], [0, 1.29, 0.26], [0, 1.29, 0], S); }),
    simple: t((b) => { sash(b, 2, F); surround(b, 0.08, 0.05); sill(b, 1.24); }),
    shutter: t((b) => { sash(b, 2, F); sill(b, 1.2); const g: RGB = [0.16, 0.24, 0.19]; for (const s of [-1, 1]) { b.box('t', s * 0.79, 0, 0.04, 0.5, 1, 0.05, g, 'n'); for (let i = 0; i < 12; i++) b.box('t', s * 0.79, 0.04 + i * 0.078, 0.07, 0.42, 0.045, 0.03, [0.21, 0.31, 0.24], 'newb'); } }),
    // Medium distance: only the faces that point outwards
    plain: t((b) => { sash(b, 1, F); for (const x of [-0.56, 0.56]) b.box('t', x, 0, 0.045, 0.12, 1, 0.09, S, 'newb'); b.box('t', 0, 1, 0.07, 1.34, 0.1, 0.14, S, 'new'); b.box('t', 0, -0.06, 0.1, 1.3, 0.055, 0.2, S, 'newb'); }),
    plainShutter: t((b) => { sash(b, 1, F); b.box('t', 0, -0.06, 0.1, 1.2, 0.055, 0.2, S, 'newb'); for (const s of [-1, 1]) b.box('t', s * 0.79, 0, 0.04, 0.5, 1, 0.05, [0.17, 0.26, 0.2], 'newb'); }),
    baluster: { geometry: template((b) => b.lathe('t', 0, 0, 0, [[0.085, 0], [0.085, 0.07], [0.05, 0.1], [0.09, 0.28], [0.085, 0.4], [0.04, 0.68], [0.045, 0.8], [0.08, 0.88], [0.08, 1]], 9, S)), material: trim, tinted: true, shadow: true },
    pot: { distant: template((b) => b.lathe('t', 0, 0, 0, [[0.12, 0], [0.14, 0.62], [0.08, 0.62]], 5, [0.75, 0.4, 0.26])),
      geometry: template((b) => b.lathe('t', 0, 0, 0, [[0.14, 0], [0.12, 0.1], [0.11, 0.5], [0.15, 0.55], [0.15, 0.62], [0.08, 0.62]], 8, [0.75, 0.4, 0.26])), material: trim, tinted: true, shadow: false },
  };
}

/* ------------------------------------------------------------------ */
/* Townhouses                                                           */
/* ------------------------------------------------------------------ */
export interface HouseOptions {
  x: number; z: number; yaw?: number; y?: number; w: number; d: number; floors: number; seed: number;
  roof?: 'gable' | 'hip' | 'mansard' | 'flat' | 'none';
  /** Leave out windows and trim on faces that point away from this position */
  viewer?: [number, number];
  /** Sides with windows: s = front (+Z), n, e, w. Default all */
  sides?: string;
  lit?: number;
  /** 2 full trim, dormers and antennas · 1 windows and chimneys · 0 plain volumes with lit panes */
  detail?: 0 | 1 | 2;
  wall?: string; color?: RGB; shops?: boolean; floorHeight?: number; roofKey?: string;
}
const PALETTE = ['#e9dcc0', '#e2cfa4', '#dcc3a0', '#d9b48a', '#cfae92', '#e6e0d2', '#c9c2b0', '#d8c7b6', '#cdb58c', '#e3d3b5', '#c7a583', '#bfc0b2'];
export const eaves = (o: Pick<HouseOptions, 'floors' | 'floorHeight'>): number => 4.3 + (o.floors - 1) * (o.floorHeight ?? 3.5) + 0.7;

export function house(b: Batch, o: HouseOptions): void {
  const r = rng(o.seed * 7 + 13), detail = o.detail ?? 2, fh = o.floorHeight ?? 3.5, H = eaves(o), wall = o.wall ?? ['wallA', 'wallB', 'wallC'][Math.floor(r() * 3)];
  const base = o.color ?? rgb(PALETTE[Math.floor(r() * PALETTE.length)], 1.5 + r() * 0.5), trim: RGB = r() < 0.6 ? [1.5, 1.42, 1.26] : mul(base, 1.25), stone: RGB = mul([1.9, 1.75, 1.5], 0.8 + r() * 0.5);
  const sides = o.sides ?? 'snew', roof = o.roof ?? (r() < 0.55 ? 'gable' : r() < 0.6 ? 'mansard' : 'hip'), lit = o.lit ?? 0.34;
  const kind = ['classic', 'pediment', 'simple', 'shutter', 'classic'][Math.floor(r() * 5)], spacing = 2.5 + r() * 0.7, winW = 1.08 + r() * 0.2, winH = fh * (0.55 + r() * 0.05), shops = o.shops ?? r() < 0.6;
  b.with(o.x, o.y ?? 0, o.z, o.yaw ?? 0, () => {
    const faces: [string, number, number, number][] = [['s', 0, o.w, o.d], ['e', 90, o.d, o.w], ['n', 180, o.w, o.d], ['w', 270, o.d, o.w]];
    for (const [side, yaw, W, D] of faces) b.with(0, 0, 0, yaw, () => {
      const z = D / 2, e = b.m.elements, away = o.viewer ? e[8] * (o.viewer[0] - e[12] - e[8] * z) + e[10] * (o.viewer[1] - e[14] - e[10] * z) < 0 : false, open = sides.includes(side) && !away, front = side === 's';
      b.quad(wall, [-W / 2, 0, z], [W / 2, 0, z], [W / 2, H, z], [-W / 2, H, z], base);
      if (!open) return;
      if (detail > 0) {
        b.box('stone', 0, 0, z + 0.05, W + 0.1, 0.7, 0.1, mul(stone, 0.75), 'nb');
        b.box('trimstone', 0, 4.15, z + 0.12, W + 0.24, 0.28, 0.24, trim, 'n');
        b.box('trimstone', 0, H - 0.55, z + 0.08, W + 0.16, 0.2, 0.16, trim, 'n'); b.box('trimstone', 0, H - 0.35, z + 0.17, W + 0.34, 0.16, 0.34, trim, 'n'); b.box('trimstone', 0, H - 0.19, z + 0.27, W + 0.54, 0.19, 0.54, trim, 'n');
        if (detail > 1 && front) {
          for (let k = 0; k < 8; k++) b.box('stone', 0, 0.74 + k * 0.42, z + 0.03, W, 0.375, 0.06, stone, 'n');
          const dent = Math.floor(W / 0.42); for (let k = 0; k <= dent; k++) b.box('trimstone', -W / 2 + (k / dent) * W, H - 0.5, z + 0.21, 0.17, 0.15, 0.2, trim, 'nt');
          for (const s of [-1, 1]) for (let k = 0; k < (H - 5) / 0.6; k++) b.box('trimstone', s * (W / 2 - (k % 2 ? 0.2 : 0.3)), 4.5 + k * 0.6, z + 0.03, k % 2 ? 0.4 : 0.6, 0.55, 0.06, trim, 'n');
        }
      }
      const n = Math.max(1, Math.floor((W - 1.1) / spacing)), step = W / (n + 0.25);
      for (let f = 0; f < o.floors; f++) for (let i = 0; i < n; i++) {
        const x = (i - (n - 1) / 2) * step, seed = Math.floor(r() * 9000), on = r() < lit ? 0.55 + r() * 0.75 : r() < 0.18 ? 0.05 : 0;
        if (f === 0) {
          if (shops && front) {
            const sw = step * 0.8, on2 = r() < 0.75 ? 1.1 + r() : 0;
            b.put('glass', x, 0.55, z + 0.06, sw, 2.7, 1, WHITE, [seed, on2, sw, 2.7]);
            if (detail > 0) { b.box('wood', x, 3.25, z + 0.13, sw + 0.3, 0.55, 0.16, [[0.35, 0.12, 0.1], [0.12, 0.2, 0.16], [0.14, 0.16, 0.24], [0.4, 0.3, 0.16]][seed % 4] as RGB, 'n'); for (const s of [-1, 1]) b.box('wood', x + s * (sw / 2 + 0.06), 0.1, z + 0.1, 0.14, 3.2, 0.12, [0.5, 0.42, 0.35], 'n'); }
            if (detail > 1 && seed % 3 === 0) b.quad('fabric', [x - sw / 2 - 0.1, 2.75, z + 1.5], [x + sw / 2 + 0.1, 2.75, z + 1.5], [x + sw / 2 + 0.1, 3.3, z + 0.2], [x - sw / 2 - 0.1, 3.3, z + 0.2], [[0.6, 0.16, 0.12], [0.75, 0.7, 0.6], [0.16, 0.28, 0.22]][seed % 9 % 3] as RGB);
          } else { b.put('glass', x, 1.3, z + 0.05, winW, 2, 1, WHITE, [seed, on, winW, 2]); if (detail > 0) b.put(detail === 1 ? 'plain' : 'simple', x, 1.3, z + 0.05, winW, 2, 1, trim); }
          continue;
        }
        const top = f === o.floors - 1, h = top ? winH * 0.86 : f === 1 ? winH * 1.08 : winH, y = 4.3 + (f - 1) * fh + 0.85;
        b.put('glass', x, y, z, winW, h, 1, WHITE, [seed, on, winW, h]);
        if (detail > 0) b.put(detail === 1 ? (kind === 'shutter' ? 'plainShutter' : 'plain') : top && kind === 'pediment' ? 'classic' : kind, x, y, z, winW, h, 1, trim);
        if (detail > 1 && front && f === 1 && (i + Math.floor(o.seed)) % 3 === 0) balcony(b, x, y - 0.12, z, winW + 1.1, trim);
      }
    });
    roofs(b, o, roof, H, r, detail, base, wall, lit);
  });
}

export function balcony(b: Batch, x: number, y: number, z: number, w: number, trim: RGB): void {
  b.box('trimstone', x, y - 0.18, z + 0.45, w, 0.18, 0.9, trim, 'n');
  const iron: RGB = [0.05, 0.05, 0.055], n = Math.round(w / 0.13);
  for (let i = 0; i <= n; i++) b.box('iron', x - w / 2 + 0.03 + (i / n) * (w - 0.06), y, z + 0.86, 0.018, 0.95, 0.018, iron, 'tb');
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) b.box('iron', x + s * (w / 2 - 0.03), y, z + 0.1 + i * 0.13, 0.018, 0.95, 0.018, iron, 'tb');
  b.box('iron', x, y + 0.95, z + 0.86, w, 0.04, 0.05, iron); for (const s of [-1, 1]) b.box('iron', x + s * (w / 2 - 0.03), y + 0.95, z + 0.45, 0.05, 0.04, 0.85, iron);
}

export function chimney(b: Batch, x: number, y: number, z: number, w: number, h: number, r: () => number): void {
  const c: RGB = mul([1.2, 1.05, 0.95], 0.7 + r() * 0.5);
  b.box('brick', x, y - 1.2, z, w, h + 1.2, 0.62, c, 'b'); b.box('trimstone', x, y + h, z, w + 0.18, 0.14, 0.8, [1, 0.95, 0.85]);
  const n = Math.max(1, Math.round(w / 0.42)); for (let i = 0; i < n; i++) b.put('pot', x + (i - (n - 1) / 2) * 0.4, y + h + 0.14, z, 1, 0.8 + r() * 0.7, 1);
}

export function antenna(b: Batch, x: number, y: number, z: number, h: number, r: () => number): void {
  const c: RGB = [0.3, 0.31, 0.33]; b.box('iron', x, y - 1, z, 0.045, h + 1, 0.045, c, 'b');
  b.with(x, y + h - 0.12, z, r() * 180, () => { b.box('iron', 0, 0, 0, 1.5, 0.025, 0.025, c); for (let i = 0; i < 8; i++) b.box('iron', -0.7 + i * 0.2, 0.01, 0, 0.014, 0.014, 0.7 - i * 0.05, c); });
}

function dormer(b: Batch, x: number, y: number, z: number, w: number, h: number, depth: number, wall: string, col: RGB, roofKey: string, tile: RGB, lit: number, seed: number): void {
  b.box(wall, x, y, z - depth / 2, w, h, depth, col, 'nbt');
  b.quad(wall, [x - w / 2, y + h, z], [x + w / 2, y + h, z], [x, y + h + w * 0.42, z], [x, y + h + w * 0.42, z], col);
  const p = w * 0.42 + 0.06, e = w / 2 + 0.16, back = z - depth - 0.8;
  b.quad(roofKey, [x + e, y + h - 0.08, z + 0.16], [x + e, y + h - 0.08, back], [x, y + h + p, back], [x, y + h + p, z + 0.16], tile);
  b.quad(roofKey, [x - e, y + h - 0.08, back], [x - e, y + h - 0.08, z + 0.16], [x, y + h + p, z + 0.16], [x, y + h + p, back], tile);
  b.put('glass', x, y + 0.2, z + 0.01, w * 0.62, h * 0.82, 1, WHITE, [seed, lit, w * 0.62, h * 0.82]); b.put('simple', x, y + 0.2, z + 0.01, w * 0.62, h * 0.82, 1, [1.4, 1.35, 1.2]);
}

function roofs(b: Batch, o: HouseOptions, kind: string, H: number, r: () => number, detail: number, base: RGB, wall: string, lit: number): void {
  const w = o.w, d = o.d, e = 0.45, X = w / 2, Z = d / 2, key = o.roofKey ?? (r() < 0.72 ? 'tiles' : 'slate');
  const age = r(), tile: RGB = key === 'tiles' ? mul([1.15 - age * 0.25, 1.35 + age * 0.55, 1.5 + age * 1.6], 0.75 + r() * 0.6) : mul([1, 1, 1.05], 0.8 + r() * 0.5);
  const lamp = (): number => (r() < lit * 0.8 ? 0.5 + r() * 0.6 : 0);
  if (kind === 'none') return;
  if (kind === 'flat') {
    b.quad('roofing', [-X, H - 0.4, Z], [X, H - 0.4, Z], [X, H - 0.4, -Z], [-X, H - 0.4, -Z], [1.2, 1.15, 1.1]);
    for (const [x, z, a, c] of [[0, Z, w, 0.3], [0, -Z, w, 0.3], [X, 0, 0.3, d], [-X, 0, 0.3, d]] as [number, number, number, number][]) b.box(wall, x, H - 0.4, z, a + 0.3, 1, c + (c === d ? 0.3 : 0), base, 'b');
    return;
  }
  const mansard = kind === 'mansard', inset = mansard ? 1.35 : 0, h1 = mansard ? 3 : 0, rise = (Z - inset) * (mansard ? 0.42 : 0.72 + r() * 0.2), hip = kind === 'hip' ? Math.min(X * 0.8, Z * 0.95) : mansard ? Math.min(X - inset - 0.5, Z * 0.7) : 0;
  const y0 = H + h1, x1 = X - inset, z1 = Z - inset, ridge = y0 + rise, ov = mansard ? 0 : e, drop = mansard ? 0 : (e * rise) / z1, gx = hip ? x1 + ov : x1 + 0.25;
  if (mansard) { const Q = X + 0.1, P = Z + 0.1;
    b.quad(key, [-Q, H, P], [Q, H, P], [x1, y0, z1], [-x1, y0, z1], tile); b.quad(key, [Q, H, -P], [-Q, H, -P], [-x1, y0, -z1], [x1, y0, -z1], tile);
    b.quad(key, [Q, H, P], [Q, H, -P], [x1, y0, -z1], [x1, y0, z1], tile); b.quad(key, [-Q, H, -P], [-Q, H, P], [-x1, y0, z1], [-x1, y0, -z1], tile);
    if (detail > 0) { b.box('iron', 0, y0 - 0.06, z1, x1 * 2 + 0.3, 0.16, 0.3, [0.28, 0.27, 0.26]); b.box('iron', 0, y0 - 0.06, -z1, x1 * 2 + 0.3, 0.16, 0.3, [0.28, 0.27, 0.26]); } }
  const hx = x1 - hip;
  b.quad(key, [-gx, y0 - drop, z1 + ov], [gx, y0 - drop, z1 + ov], [hip ? hx : gx, ridge, 0], [hip ? -hx : -gx, ridge, 0], tile);
  b.quad(key, [gx, y0 - drop, -z1 - ov], [-gx, y0 - drop, -z1 - ov], [hip ? -hx : -gx, ridge, 0], [hip ? hx : gx, ridge, 0], tile);
  if (hip) { b.quad(key, [gx, y0 - drop, z1 + ov], [gx, y0 - drop, -z1 - ov], [hx, ridge, 0], [hx, ridge, 0], tile); b.quad(key, [-gx, y0 - drop, -z1 - ov], [-gx, y0 - drop, z1 + ov], [-hx, ridge, 0], [-hx, ridge, 0], tile); }
  else for (const s of [-1, 1]) { b.quad(wall, [s * x1, y0, s * z1], [s * x1, y0, -s * z1], [s * x1, ridge - 0.05, 0], [s * x1, ridge - 0.05, 0], base); }
  if (detail === 0) return;
  // Ridge tiles, gutters, party walls
  b.bar(key, [-hx - (hip ? 0 : 0.25), ridge + 0.02, 0], [hx + (hip ? 0 : 0.25), ridge + 0.02, 0], 0.26, mul(tile, 0.85), 6);
  if (!mansard) for (const s of [-1, 1]) b.box('iron', 0, y0 - drop - 0.1, s * (z1 + ov + 0.05), gx * 2, 0.13, 0.15, [0.3, 0.27, 0.24]);
  const slopeY = (z: number): number => ridge - (Math.abs(z) / z1) * rise;
  const count = 1 + Math.floor(r() * (w > 13 ? 3 : 2));
  for (let i = 0; i < count; i++) { const cx = (r() - 0.5) * (hx * 1.7), cz = (r() - 0.5) * z1; chimney(b, cx, Math.max(slopeY(cz), ridge - 0.6), cz, 0.7 + r() * 1.3, 0.9 + r() * 0.9, r); }
  if (r() < 0.7) antenna(b, (r() - 0.5) * hx * 1.5, ridge, 0.1, 1.6 + r() * 1.6, r);
  if (detail < 2) return;
  if (mansard) { const n = Math.floor((w - 1.5) / 3); for (const s of [0, 180]) b.with(0, 0, 0, s, () => { for (let i = 0; i < n; i++) dormer(b, (i - (n - 1) / 2) * (w / (n + 0.2)), H + 0.35, Z - 0.05, 1.35, 1.6, 1.3, 'wallC', [1.5, 1.42, 1.3], key, tile, lamp(), Math.floor(r() * 9000)); }); }
  else for (const s of [0, 180]) b.with(0, 0, 0, s, () => {
    const n = Math.floor(r() * (w / 4.4)); for (let i = 0; i < n; i++) dormer(b, (i - (n - 1) / 2) * (w / (n + 0.4)), slopeY(z1 * 0.72) - 0.15, z1 * 0.72, 1.3, 1.35, z1 * 0.5, wall, base, key, tile, lamp(), Math.floor(r() * 9000));
    for (let i = 0; i < 2; i++) if (r() < 0.5) { const sx = (r() - 0.5) * hx * 1.6, a = (Math.atan2(rise, z1) * 180) / Math.PI; b.with(sx, slopeY(z1 * 0.42) + 0.08, z1 * 0.42, 0, () => { b.box('iron', 0, 0, -0.04, 0.86, 1.16, 0.1, [0.12, 0.12, 0.13], 'n'); b.put('glass', 0, 0.06, 0.015, 0.76, 1.04, 1, WHITE, [Math.floor(r() * 9000), lamp(), 0.76, 1.04]); }, -(90 - a)); }
  });
}

/* ------------------------------------------------------------------ */
/* Street furniture                                                     */
/* ------------------------------------------------------------------ */
export function streetLamp(b: Batch, x: number, y: number, z: number, h = 4.2): void {
  const iron: RGB = [0.05, 0.055, 0.055];
  b.lathe('iron', x, y, z, [[0.2, 0], [0.2, 0.25], [0.12, 0.4], [0.09, 0.9], [0.055, 1.1], [0.045, h - 0.75], [0.09, h - 0.68], [0.05, h - 0.6]], 8, iron);
  b.lathe('lampglass', x, y + h - 0.6, z, [[0.12, 0], [0.21, 0.42]], 6, [1, 0.62, 0.28], true);
  b.lathe('iron', x, y + h - 0.2, z, [[0.26, 0], [0.12, 0.16], [0.03, 0.2], [0.03, 0.32], [0, 0.34]], 6, iron, true);
}

/** Balustrade between two points: plinth, balusters, coping, piers. */
export function balustrade(b: Batch, a: [number, number], c: [number, number], y: number, col: RGB, h = 0.98, pier = 2.8, ends = true): void {
  const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz), yaw = (Math.atan2(-dz, dx) * 180) / Math.PI;
  b.with((a[0] + c[0]) / 2, y, (a[1] + c[1]) / 2, yaw, () => {
    b.box('trimstone', 0, 0, 0, len, 0.14, 0.3, col, 'b'); b.box('trimstone', 0, h - 0.14, 0, len, 0.14, 0.34, col);
    const n = Math.max(1, Math.round(len / pier)), s = len / n;
    for (let i = 0; i <= n; i++) if (ends || (i > 0 && i < n)) { b.box('trimstone', -len / 2 + i * s, 0, 0, 0.4, h + 0.06, 0.4, col, 'b'); b.box('trimstone', -len / 2 + i * s, h + 0.06, 0, 0.48, 0.07, 0.48, col); }
    for (let i = 0; i < n; i++) { const k = Math.floor((s - 0.4) / 0.24); for (let j = 0; j < k; j++) b.put('baluster', -len / 2 + i * s + 0.2 + ((j + 0.5) / k) * (s - 0.4), 0.14, 0, 1, h - 0.28, 1, col); }
  });
}

/** Hanging cable with bulbs */
export function stringLights(b: Batch, a: V3, c: V3, sag: number, spacing = 0.62, color: RGB = [1, 0.62, 0.28]): V3[] {
  const len = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]), n = Math.max(4, Math.round(len / spacing)), at = (t: number): V3 => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (c[2] - a[2]) * t], bulbs: V3[] = [];
  for (let i = 0; i < n; i++) {
    const p = at(i / n), q = at((i + 1) / n), m = at((i + 0.5) / n);
    b.bar('iron', p, q, 0.014, [0.03, 0.03, 0.03], 3); b.box('iron', m[0], m[1] - 0.06, m[2], 0.025, 0.06, 0.025, [0.03, 0.03, 0.03]);
    b.lathe('bulb', m[0], m[1] - 0.14, m[2], [[0.001, 0], [0.032, 0.02], [0.038, 0.045], [0.018, 0.085]], 7, color); bulbs.push([m[0], m[1] - 0.1, m[2]]);
  }
  return bulbs;
}

/* ------------------------------------------------------------------ */
/* Finishing                                                            */
/* ------------------------------------------------------------------ */
/** Window glass, trim and pots never collide or cast shadows. Pack visible
 * cells into one draw per template, reusing the GPU buffers until the set
 * changes. Cells and instance matrices are already in world space. */
function cityInstances(name: string, cells: Instances[], template: Template, camera: THREE.Camera, distant = false): THREE.InstancedMesh {
  const count = cells.reduce((n, c) => n + c.m.length / 16, 0);
  const geometry = template.extra ? template.geometry.clone() : template.geometry;
  const mesh = new THREE.InstancedMesh(distant ? template.distant! : geometry, template.material, count);
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.userData.noCollide = true;
  const color = template.tinted ? new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3) : null;
  const win = template.extra ? new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4) : null;
  mesh.instanceColor = color;
  if (win) geometry.setAttribute('aWin', win);
  geometry.computeBoundingBox();
  const matrix = new THREE.Matrix4(), box = new THREE.Box3();
  const ranges = cells.map(({ m, c, w }) => {
    const bounds = new THREE.Box3();
    for (let i = 0; i < m.length; i += 16) bounds.union(box.copy(geometry.boundingBox!).applyMatrix4(matrix.fromArray(m, i)));
    return { bounds, visible: false, matrices: new Float32Array(m), colors: color && new Float32Array(c), windows: win && new Float32Array(w) };
  });
  mesh.boundingBox = new THREE.Box3();
  for (const range of ranges) mesh.boundingBox.union(range.bounds);
  mesh.boundingSphere = mesh.boundingBox.getBoundingSphere(new THREE.Sphere());
  const attributes = [mesh.instanceMatrix, color, win].filter((a) => a !== null);
  for (const attr of attributes) attr.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.intersectsFrustum = (frustum) => {
    let n = 0, changedAt = -1;
    // At 1440p a 10 cm reveal is one pixel wide at this distance.
    const threshold = 72 * camera.projectionMatrix.elements[5];
    for (const r of ranges) {
      const visible = frustum.intersectsBox(r.bounds) &&
        (!template.distant || (r.bounds.distanceToPoint(camera.position) > threshold) === distant);
      if (r.visible !== visible && changedAt < 0) changedAt = n;
      r.visible = visible;
      if (!visible) continue;
      if (changedAt >= 0) {
        mesh.instanceMatrix.array.set(r.matrices, n * 16);
        if (color && r.colors) color.array.set(r.colors, n * 3);
        if (win && r.windows) win.array.set(r.windows, n * 4);
      }
      n += r.matrices.length / 16;
    }
    mesh.count = n;
    if (changedAt >= 0 && n > changedAt) for (const attr of attributes) {
      attr.addUpdateRange(changedAt * attr.itemSize, (n - changedAt) * attr.itemSize);
      attr.needsUpdate = true;
    }
    return n > 0;
  };
  return mesh;
}

const shadowMaterial = new THREE.MeshBasicMaterial();

/** Opaque city surfaces without cutouts all use the same depth shader.
 * Keep two-sided roofs separate so their shadow winding stays intact. */
function batchShadows(group: THREE.Group): void {
  const sources = (group.children as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]).filter(({ castShadow, material: m }) =>
    castShadow && m.side === THREE.FrontSide && m.shadowSide === null && !m.transparent && !m.alphaTest);
  if (sources.length < 3) return;
  const geometry = mergeGeometries(sources.map((mesh) => {
    mesh.castShadow = false;
    return new THREE.BufferGeometry().setAttribute('position', mesh.geometry.attributes.position).setIndex(mesh.geometry.index);
  }));
  const caster = new THREE.Mesh(geometry, shadowMaterial);
  caster.name = 'city-shadow';
  caster.castShadow = true;
  caster.userData.noCollide = true;
  // Same shadow-only draw convention as the vehicle kit.
  const hide = () => geometry.setDrawRange(1e9, 0);
  hide();
  caster.onBeforeShadow = () => geometry.setDrawRange(0, Infinity);
  caster.onAfterShadow = hide;
  group.add(caster);
}

/** Both hides look down -Z from the origin. Merge masonry in broad strips
 * around the sight line, but cull the much denser windows in small cells.
 * Every vertex is already in world space, so no draw-time transforms are needed. */
export class Cells {
  private readonly strips = new Map<string, Batch>();
  private readonly cells = new Map<string, Batch>();
  constructor(readonly size: number) {}
  at(x: number, z: number, layer = ''): Batch {
    const column = THREE.MathUtils.clamp(Math.round(x / (3 * this.size)), -1, 1);
    const strip = layer || (z > -35 ? 'rear' : String(column));
    let masonry = this.strips.get(strip);
    if (!masonry) this.strips.set(strip, (masonry = new Batch()));
    const key = `${Math.floor(x / this.size)},${Math.floor(z / this.size)},${strip}`;
    let b = this.cells.get(key);
    if (!b) this.cells.set(key, (b = new Batch(masonry.buffers)));
    return b;
  }
  finish(ctx: MissionContext, materials: Record<string, THREE.Material>, templates: Record<string, Template>): void {
    const root = new THREE.Group(), instances = new Map<string, Instances[]>();
    for (const b of this.cells.values()) {
      for (const [name, data] of b.instances) {
        if (!instances.has(name)) instances.set(name, []);
        instances.get(name)!.push(data);
      }
    }
    for (const [strip, b] of this.strips) {
      const group = b.build(materials, templates);
      batchShadows(group);
      for (const child of group.children) {
        const mesh = child as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
        // A sphere around a long street reaches behind the camera and into
        // neighbouring streets. The static world-space box is much tighter.
        mesh.geometry.computeBoundingBox();
        const bounds = mesh.geometry.boundingBox!;
        mesh.intersectsFrustum = (frustum) => frustum.intersectsBox(bounds);
        if (!mesh.material.transparent) {
          if (strip === 'tower' || strip === 'site') mesh.renderOrder = -2;
          else if (mesh.name === 'tiles' || mesh.name === 'slate') mesh.renderOrder = -1;
          else if (strip === 'ground' || strip === 'land') mesh.renderOrder = 2;
        }
      }
      root.add(group);
    }
    for (const [name, cells] of instances) {
      const t = templates[name];
      if (t.shadow || t.collide) {
        for (const data of cells) {
          const b = new Batch();
          b.instances.set(name, data);
          root.add(b.build(materials, templates));
        }
        continue;
      }
      root.add(cityInstances(name, cells, t, ctx.camera));
      if (t.distant) root.add(cityInstances(name, cells, t, ctx.camera, true));
    }
    ctx.addStatic(root);
  }
}

/** Registers per-frame work and cleanup with the world kit */
export function ticker(object: THREE.Object3D, update: (dt: number, time: number, camera: THREE.Camera) => void, dispose: () => void = () => {}): void {
  register({ object, update, dispose });
}
export { paint };
