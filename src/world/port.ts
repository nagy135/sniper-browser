/** Container port kit, built in code. Documentation: src/world/VEHICLES.md */
import * as THREE from 'three';
import type { SurfaceKind } from '../core/types';
import { clamp01, kit, register, rng, worldUniforms, type Rng, type WorldPart } from './core';
import { patchSurface, type SurfaceOptions } from './materials';
import { createGlow, createLightCone, projectedSize, setLayer, type Glow } from './vehicles';

/* ------------------------------------------------------------------ */
/* Geometry builder: one merged buffer per material                    */
/* ------------------------------------------------------------------ */
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
class Builder {
  private readonly sets = new Map<string, { p: number[]; n: number[]; u: number[]; i: number[] }>();
  private set(k: string) { let s = this.sets.get(k); if (!s) this.sets.set(k, (s = { p: [], n: [], u: [], i: [] })); return s; }
  geo(k: string, g: THREE.BufferGeometry, m?: THREE.Matrix4): this {
    const s = this.set(k), base = s.p.length / 3, p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, v = new THREE.Vector3(), nm = new THREE.Matrix3();
    if (m) nm.getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); if (m) v.applyMatrix4(m); s.p.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i); if (m) v.applyMatrix3(nm).normalize(); s.n.push(v.x, v.y, v.z);
      s.u.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) s.i.push(base + g.index.getX(i)); else for (let i = 0; i < p.count; i++) s.i.push(base + i);
    g.dispose(); return this;
  }
  /** Box by centre and size with a small chamfer when `r` > 0 */
  box(k: string, x: number, y: number, z: number, w: number, h: number, d: number, r = 0, rot?: THREE.Euler): this {
    const m = new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(rot ?? new THREE.Euler()), V(1, 1, 1));
    return this.geo(k, r > 0 ? chamferBox(w, h, d, Math.min(r, w * 0.45, h * 0.45, d * 0.45)) : new THREE.BoxGeometry(w, h, d), m);
  }
  /** Square or round member between two points */
  beam(k: string, a: THREE.Vector3, b: THREE.Vector3, w: number, h = w, round = 0): this {
    const d = b.clone().sub(a), l = d.length(); if (l < 1e-5) return this; d.divideScalar(l);
    const up = Math.abs(d.y) > 0.99 ? V(0, 0, 1) : V(0, 1, 0), x = up.clone().cross(d).normalize(), y = d.clone().cross(x);
    const m = new THREE.Matrix4().makeBasis(x, y, d).setPosition(a.clone().add(b).multiplyScalar(0.5));
    return this.geo(k, round ? new THREE.CylinderGeometry(w / 2, w / 2, l, round, 1).rotateX(Math.PI / 2) : new THREE.BoxGeometry(w, h, l), m);
  }
  cyl(k: string, x: number, y: number, z: number, r: number, h: number, seg = 20, r2 = r, axis: 'x' | 'y' | 'z' = 'y'): this {
    const g = new THREE.CylinderGeometry(r2, r, h, seg); if (axis === 'x') g.rotateZ(-Math.PI / 2); if (axis === 'z') g.rotateX(Math.PI / 2);
    return this.geo(k, g.translate(x, y, z));
  }
  /** Extruded polygon in the ZY plane, centred on x */
  prism(k: string, pts: [number, number][], x: number, width: number, bevel = 0): this {
    const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, bevelOffset: -bevel });
    g.translate(0, 0, -(width - bevel * 2) / 2).applyMatrix4(new THREE.Matrix4().makeBasis(V(0, 0, 1), V(0, 1, 0), V(-1, 0, 0))).translate(x, 0, 0);
    return this.geo(k, g);
  }
  geometry(k: string): THREE.BufferGeometry {
    const s = this.set(k), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(s.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(s.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(s.u, 2));
    g.setIndex(s.i); g.computeBoundingBox(); g.computeBoundingSphere(); return g;
  }
  keys() { return [...this.sets.keys()]; }
  build(mats: Record<string, THREE.Material>, surface: SurfaceKind = 'metal'): THREE.Group {
    const g = new THREE.Group();
    for (const k of this.sets.keys()) {
      const mat = mats[k]; if (!mat) { console.warn(`[port] no material ${k}`); continue; }
      const m = new THREE.Mesh(this.geometry(k), mat); m.name = k; m.castShadow = !mat.transparent; m.receiveShadow = true;
      m.userData = { surface: k === 'glass' ? 'glass' : k === 'concrete' ? 'concrete' : k === 'wood' ? 'wood' : surface, breakable: k === 'glass' }; g.add(m);
    }
    return g;
  }
}
function chamferBox(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const s = new THREE.Shape(); const a = w / 2 - r, b = h / 2 - r;
  s.moveTo(-a - r, -b); s.lineTo(-a, -b - r); s.lineTo(a, -b - r); s.lineTo(a + r, -b); s.lineTo(a + r, b); s.lineTo(a, b + r); s.lineTo(-a, b + r); s.lineTo(-a - r, b); s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: d - 2 * r, bevelEnabled: true, bevelSize: r, bevelThickness: r, bevelSegments: 1, bevelOffset: -r }).translate(0, 0, -(d - 2 * r) / 2);
}

/* ------------------------------------------------------------------ */
/* Materials                                                           */
/* ------------------------------------------------------------------ */
const RUST_PARS = 'varying vec3 vObj; varying vec3 vObjN; varying float vSeed; uniform float uRust;';
const RUST_VERT = /* glsl */ `vObj=position; vObjN=normal; 
#ifdef USE_INSTANCING
  vSeed=fract(dot(instanceMatrix[3].xyz,vec3(0.173,0.317,0.229)))*40.0;
#else
  vSeed=3.0;
#endif
`;
/** Painted steel with chips, streaks running down from edges, and sun-bleached tops. `h` = local height of the top edge. */
function steelPaint(color: THREE.ColorRepresentation, rust: number, o: { roughness?: number; h?: number; key?: string; fragment?: string; /** Rain and rust runs, 0–1 */ runs?: number } & SurfaceOptions = {}): THREE.MeshStandardMaterial {
  const { roughness = 0.52, h = 2.59, key = '', fragment = '', runs = 1, ...rest } = o;
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.1 });
  return patchSurface(m, {
    macro: 0.12, key: `steel|${key}|${h}|${runs}`, uniforms: { uRust: { value: rust } }, vertexPars: 'varying vec3 vObj; varying vec3 vObjN; varying float vSeed;', vertexEnd: RUST_VERT, fragmentPars: RUST_PARS + 'float kRust=0.0;',
    fragment: /* glsl */ `${fragment}
      { float along=abs(vObjN.x)>abs(vObjN.z)?vObj.z:vObj.x; vec2 q=vec2(along+vSeed*3.0,vObj.y); float amt=uRust*(0.55+0.9*fract(vSeed*7.31));
        float big=kFbm(q*1.1+vSeed), mid=kFbm(q*6.0+vSeed*2.0), fine=kNoise(q*70.0);
        float edge=max(1.0-smoothstep(0.0,0.24,vObj.y),smoothstep(${(h - 0.16).toFixed(3)},${h.toFixed(3)},vObj.y));
        float chip=smoothstep(0.815-amt*0.24,0.85-amt*0.22,mid*0.62+big*0.26+edge*0.20*(0.4+amt)+fine*0.10);
        float src=kNoise(vec2(q.x*4.3+vSeed,3.0)); float run=${runs.toFixed(2)}*kNoise(vec2(q.x*19.0,q.y*0.7+vSeed))*kNoise(vec2(q.x*57.0,q.y*1.3));
        float streak=smoothstep(0.16,0.42,run)*smoothstep(0.62-amt*0.25,0.8,src*0.7+big*0.4)*amt;
        diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*0.86+0.055,smoothstep(0.35,0.75,big)*0.5*(0.4+max(vObjN.y,0.0)));
        diffuseColor.rgb*=1.0-0.55*smoothstep(0.1,0.5,run)*min(amt,0.8);
        vec3 rc=mix(vec3(0.045,0.021,0.013),vec3(0.135,0.058,0.027),clamp(mid*1.1+fine*0.35-0.2,0.0,1.0));
        diffuseColor.rgb=mix(diffuseColor.rgb,rc,clamp(streak*0.75,0.0,0.8)); diffuseColor.rgb=mix(diffuseColor.rgb,rc,chip); kRust=max(chip,streak*0.7); }`,
    roughnessCode: 'roughnessFactor=mix(roughnessFactor,0.9,kRust);', ...rest,
  });
}
const plain = (color: THREE.ColorRepresentation, roughness = 0.6, metalness = 0, o: SurfaceOptions = {}) => patchSurface(new THREE.MeshStandardMaterial({ color, roughness, metalness }), { macro: 0.12, ...o });
const lampMaterial = (color: THREE.ColorRepresentation, off = '#b9bcbd') => patchSurface(new THREE.MeshStandardMaterial({ color: off, emissive: color, emissiveIntensity: 0, roughness: 0.3 }), { macro: 0, snow: false });
const glassMaterial = () => { const m = patchSurface(new THREE.MeshPhysicalMaterial({ color: '#0b1413', roughness: 0.04, transparent: true, opacity: 0.45, clearcoat: 1, depthWrite: false }), { macro: 0 }); return m; };

export interface PortPart extends WorldPart { /** 0–1 for every lamp of the part */ setLights(on: number): void }
function disposeTree(o: THREE.Object3D): void {
  const done = new Set<{ dispose(): void }>();
  o.traverse((c) => { const m = c as THREE.Mesh; if (m.geometry) done.add(m.geometry); for (const x of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) { done.add(x); const map = (x as THREE.MeshStandardMaterial).map; if (map && !(c as THREE.Sprite).isSprite) done.add(map); } });
  done.forEach((d) => d.dispose());
}

/* ------------------------------------------------------------------ */
/* Containers                                                          */
/* ------------------------------------------------------------------ */
export const CONTAINER = { width: 2.438, height: 2.591, length20: 6.058, length40: 12.192 };
const CW = CONTAINER.width, CH = CONTAINER.height;
export const CONTAINER_COLORS = ['#7a2f22', '#2d4c63', '#3d5a48', '#8a8d8c', '#a5662a', '#26384c', '#6b2530', '#b9b7ad', '#4a4f52', '#2f6460'];
/** Trapezoid corrugation: list of [offset along the wall, depth] */
function corrugation(length: number, pitch: number, depth: number): [number, number][] {
  const n = Math.round(length / pitch), p = length / n, out: [number, number][] = [];
  for (let i = 0; i < n; i++) { const a = -length / 2 + i * p; out.push([a, 0], [a + p * 0.24, 0], [a + p * 0.5, depth], [a + p * 0.74, depth]); }
  out.push([length / 2, 0]); return out;
}
/** Corrugated sheet as a strip of flat-shaded quads. Outer face points along `out`. */
function sheet(profile: [number, number][], height: number, place: (along: number, depth: number, h: number) => THREE.Vector3, flip: boolean): THREE.BufferGeometry {
  const p: number[] = [], u: number[] = [];
  for (let i = 0; i + 1 < profile.length; i++) {
    const [a, da] = profile[i], [b, db] = profile[i + 1]; const q = [place(a, da, 0), place(b, db, 0), place(b, db, height), place(a, da, height)]; const uv = [[a, 0], [b, 0], [b, height], [a, height]];
    for (const k of flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) { p.push(q[k].x, q[k].y, q[k].z); u.push(uv[k][0], uv[k][1]); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.computeVertexNormals(); return g;
}
function containerShell(b: Builder, L: number, detail: 0 | 1 | 2, closed = true): void {
  const y0 = 0.155, y1 = CH - 0.07, W = CW, post = 0.16, x = W / 2;
  const side = detail ? corrugation(L - post * 2, 0.278, 0.036) : ([[-(L - post * 2) / 2, 0.018], [(L - post * 2) / 2, 0.018]] as [number, number][]);
  for (const s of [1, -1]) b.geo('paint', sheet(side, y1 - y0, (a, d, h) => V(s * (x - 0.012 - d), y0 + h, a), s > 0));
  const end = detail ? corrugation(W - 0.3, 0.25, 0.045) : ([[-(W - 0.3) / 2, 0.02], [(W - 0.3) / 2, 0.02]] as [number, number][]);
  b.geo('paint', sheet(end, y1 - y0, (a, d, h) => V(a, y0 + h, -L / 2 + 0.03 + d), true));
  if (detail) b.geo('paint', sheet(corrugation(L - 0.5, 0.209, 0.02), W - 0.12, (a, d, h) => V(h - (W - 0.12) / 2, CH - 0.012 - d, a), true));
  else b.box('paint', 0, CH - 0.03, 0, W - 0.1, 0.03, L - 0.2);
  // Frame: posts, top and bottom rails
  for (const sx of [1, -1]) {
    for (const sz of [1, -1]) b.box('paint', sx * (x - post / 2 + 0.002), CH / 2, sz * (L / 2 - post / 2 - 0.004), post, CH - 0.24, post - 0.02);
    b.box('paint', sx * (x - 0.035), CH - 0.045, 0, 0.066, 0.075, L - 0.34); b.box('paint', sx * (x - 0.03), 0.09, 0, 0.056, 0.155, L - 0.34);
    if (detail > 1) { for (const z of L > 8 ? [] : [-1.03, 1.03]) b.box('dark', sx * (x - 0.004), 0.085, z, 0.012, 0.115, 0.35); }
  }
  for (const sz of [1, -1]) { b.box('paint', 0, CH - 0.06, sz * (L / 2 - 0.055), W - 0.34, 0.115, 0.1); b.box('paint', 0, 0.085, sz * (L / 2 - 0.055), W - 0.34, 0.15, 0.1); }
  b.box('dark', 0, 0.16, 0, W - 0.1, 0.04, L - 0.2);
  if (detail > 1) for (let z = -L / 2 + 0.5; z < L / 2 - 0.3; z += 0.42) b.box('dark', 0, 0.09, z, W - 0.12, 0.11, 0.05);
  // Corner castings with their oval holes
  for (const sx of [1, -1]) for (const sy of [0, 1]) for (const sz of [1, -1]) {
    const cx = sx * (x - 0.081), cy = sy ? CH - 0.059 : 0.059, cz = sz * (L / 2 - 0.089);
    b.box('casting', cx, cy, cz, 0.162, 0.118, 0.178, detail > 1 ? 0.006 : 0);
    if (detail) { b.box('hole', sx * (x + 0.0015), cy, cz + sz * 0.005, 0.003, 0.05, 0.085); b.box('hole', cx + sx * 0.0, cy, sz * (L / 2 + 0.0015), 0.075, 0.05, 0.003); }
  }
  if (closed) doorLeafs(b, L, detail);
}
const DOOR_W = CW / 2 - 0.17;
function doorPanel(b: Builder, side: 1 | -1, detail: number, ox: number, oz: number): void {
  // Local origin at the hinge line; the leaf extends towards -side in x.
  const y0 = 0.17, y1 = CH - 0.125, h = y1 - y0, cx = ox - side * DOOR_W / 2, cy = (y0 + y1) / 2;
  b.box('paint', cx, cy, oz - 0.028, DOOR_W - 0.006, h, 0.03);
  if (!detail) return;
  for (const [yy, hh] of [[y0 + 0.05, 0.1], [y1 - 0.05, 0.1]]) b.box('paint', cx, yy, oz - 0.008, DOOR_W - 0.006, hh, 0.03);
  for (const e of [0.04, DOOR_W - 0.04]) b.box('paint', ox - side * e, cy, oz - 0.008, 0.075, h, 0.03);
  for (let i = 1; i < 5; i++) b.box('paint', cx, y0 + (h * i) / 5, oz - 0.01, DOOR_W - 0.16, 0.085, 0.02, detail > 1 ? 0.008 : 0);
  for (const e of [0.3, 0.8]) {
    const bx = ox - side * e; b.cyl('zinc', bx, cy, oz + 0.032, 0.0165, h + 0.06, detail > 1 ? 12 : 6);
    for (const yy of [0.32, 0.75, 1.55, 2.2]) b.box('zinc', bx, y0 + yy * (h / 2.4), oz + 0.018, 0.1, 0.06, 0.03, detail > 1 ? 0.006 : 0);
    for (const yy of [y0 - 0.03, y1 + 0.03]) b.box('zinc', bx, yy, oz + 0.022, 0.075, 0.05, 0.055);
    const hy = 1.18 + (e > 0.5 ? 0.06 : -0.05); b.box('zinc', bx - side * 0.2, hy, oz + 0.052, 0.42, 0.034, 0.012, 0.003); b.box('zinc', bx - side * 0.36, hy, oz + 0.026, 0.07, 0.1, 0.04, 0.004);
  }
  for (let i = 0; i < 4; i++) { const yy = y0 + 0.25 + i * ((h - 0.5) / 3); b.box('paint', ox - side * 0.06, yy, oz + 0.012, 0.16, 0.075, 0.018); b.cyl('zinc', ox + side * 0.005, yy, oz + 0.012, 0.017, 0.13, 8); }
  b.box('rubber', ox - side * (DOOR_W - 0.004), cy, oz - 0.006, 0.02, h, 0.036);
}
function doorLeafs(b: Builder, L: number, detail: number): void { for (const s of [1, -1] as const) doorPanel(b, s, detail, s * (CW / 2 - 0.165), L / 2 - 0.02); }

function markings(code: string, L: number, light: boolean, seed: number): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const g = c.getContext('2d')!; g.clearRect(0, 0, 1024, 512);
  g.fillStyle = light ? '#1d2124' : '#e4e2da'; g.textBaseline = 'top'; const parts = code.split(' ');
  // Left half: door block. Right half: side logo and number.
  g.font = '700 50px Arial'; g.fillText(parts.slice(0, 3).join(' '), 16, 14); if (parts[3]) { g.strokeStyle = g.fillStyle; g.lineWidth = 4; g.strokeRect(436, 12, 46, 54); g.fillText(parts[3], 445, 14); }
  g.font = '700 40px Arial'; g.fillText(L > 8 ? '42G1' : '22G1', 330, 74);
  g.font = '600 27px Arial'; const rows = L > 8 ? [['MAX. GROSS', '30.480 KG'], ['TARE', '3.740 KG'], ['PAYLOAD', '26.740 KG'], ['CU. CAP.', '67,7 CU.M']] : [['MAX. GROSS', '30.480 KG'], ['TARE', '2.230 KG'], ['PAYLOAD', '28.250 KG'], ['CU. CAP.', '33,2 CU.M']];
  rows.forEach(([a, v], i) => { g.fillText(a, 16, 170 + i * 46); g.fillText(v, 260, 170 + i * 46); });
  g.strokeStyle = g.fillStyle; g.lineWidth = 3; g.strokeRect(16, 380, 150, 100); g.font = '500 15px Arial'; for (let i = 0; i < 5; i++) g.fillText('CONVENTION PLATE'.slice(0, 12 + (i % 3) * 2), 24, 388 + i * 18);
  g.font = '700 50px Arial'; g.fillText(parts.slice(0, 3).join(' '), 560, 14);
  const names = ['NORVANE', 'HALDEN LINE', 'OSTMARE', 'TERRAQUAY', 'KESTREL', 'BLUE MERIDIAN']; g.font = '800 104px "Arial Narrow",Arial'; g.fillText(names[seed % names.length], 530, 250, 480);
  // Wear: scratch away bits of the paint
  g.globalCompositeOperation = 'destination-out'; const r = rng(seed + 11); for (let i = 0; i < 900; i++) { g.globalAlpha = r() * 0.8; g.fillRect(r() * 1024, r() * 512, r() * 9 + 1, r() * 3 + 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = kit.anisotropy; return t;
}
function decal(texture: THREE.Texture, w: number, h: number, uv: [number, number, number, number]): THREE.Mesh {
  const g = new THREE.PlaneGeometry(w, h); const a = g.attributes.uv; for (let i = 0; i < 4; i++) a.setXY(i, uv[0] + a.getX(i) * (uv[2] - uv[0]), uv[1] + a.getY(i) * (uv[3] - uv[1]));
  const m = new THREE.Mesh(g, patchSurface(new THREE.MeshStandardMaterial({ map: texture, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), { macro: 0.1, snow: false }));
  m.userData.noCollide = true; m.receiveShadow = true; m.renderOrder = 1; return m;
}
export const containerCode = (seed: number): string => { const r = rng(seed * 17 + 3), l = 'ABCDEFGHKLMNPRSTVWXZ', L = () => l[Math.floor(r() * l.length)], n = (k: number) => String(Math.floor(r() * 10 ** k)).padStart(k, '0'); return `${L()}${L()}${L()}U ${n(3)} ${n(3)} ${n(1)}`; };

export interface ContainerOptions { length?: 20 | 40; color?: THREE.ColorRepresentation; rust?: number; /** 0 closed … 1 doors folded back */ open?: number; code?: string; markings?: boolean; seed?: number }
export interface ContainerPart extends WorldPart { setOpen(amount: number, side?: 'left' | 'right'): void; readonly size: THREE.Vector3 }
export async function createContainer(o: ContainerOptions = {}): Promise<ContainerPart> {
  const seed = o.seed ?? 1, L = o.length === 20 ? CONTAINER.length20 : CONTAINER.length40, color = o.color ?? CONTAINER_COLORS[seed % CONTAINER_COLORS.length], rust = o.rust ?? 0.35;
  const paintM = steelPaint(color, rust); paintM.side = THREE.DoubleSide; paintM.shadowSide = THREE.DoubleSide;
  const mats: Record<string, THREE.Material> = { paint: paintM, dark: plain('#1b1a19', 0.85), casting: steelPaint(color, Math.min(1, rust + 0.25), { key: 'cast' }), hole: plain('#050505', 1), zinc: steelPaint('#7d8182', rust * 0.7, { key: 'zinc', roughness: 0.42 }), rubber: plain('#0b0b0b', 0.9), wood: plain('#5b4632', 0.8, 0, { macro: 0.5, wet: false, snow: false }) };
  const b = new Builder(); containerShell(b, L, 2, false); b.box('wood', 0, 0.185, 0, CW - 0.12, 0.02, L - 0.12);
  const root = new THREE.Group(); root.name = 'container'; root.add(b.build(mats));
  const leaves: Record<'left' | 'right', THREE.Group> = { left: new THREE.Group(), right: new THREE.Group() };
  for (const [n, s] of [['left', 1], ['right', -1]] as const) { const d = new Builder(); doorPanel(d, s, 2, 0, 0); leaves[n].add(d.build(mats)); leaves[n].position.set(s * (CW / 2 - 0.165), 0, L / 2 - 0.02); root.add(leaves[n]); }
  if (o.markings !== false) {
    const lum = new THREE.Color(color).getHSL({ h: 0, s: 0, l: 0 }).l; const t = markings(o.code ?? containerCode(seed), L, lum > 0.5, seed);
    const right = decal(t, 0.72, 0.72, [0, 0, 0.5, 1]); right.position.set(DOOR_W * 0.52, 1.72, 0.012); leaves.right.add(right);
    for (const s of [1, -1]) { const m = decal(t, 2.6, 1.3, [0.5, 0, 1, 1]); m.position.set(s * (CW / 2 - 0.008), 1.62, s * (-L / 2 + 1.9)); m.rotation.y = (s * Math.PI) / 2; root.add(m); }
  }
  const part: ContainerPart = register({
    object: root, size: V(CW, CH, L),
    setOpen(amount, side) { for (const [n, s] of [['left', 1], ['right', -1]] as const) if (!side || side === n) leaves[n].rotation.y = s * clamp01(amount) * 4.45; },
    dispose() { disposeTree(root); },
  });
  part.setOpen(o.open ?? 0); return part;
}

export interface StackItem { x: number; y?: number; z: number; yaw?: number; length?: 20 | 40; color?: THREE.ColorRepresentation }
export interface StackOptions {
  /** Explicit places; or a block: rows along X, bays along Z, tiers = [min, max] */
  items?: StackItem[]; rows?: number; bays?: number; tiers?: number | [number, number]; length?: 20 | 40; gap?: number; bayGap?: number; rust?: number; /** chance that a place is used */ fill?: number; colors?: THREE.ColorRepresentation[]; seed?: number;
}
export interface StackPart extends WorldPart { heightAt(x: number, z: number): number; readonly items: StackItem[]; readonly count: number }
export async function createContainerStack(o: StackOptions): Promise<StackPart> {
  const seed = o.seed ?? 1, r = rng(seed * 131 + 5), colors = o.colors ?? CONTAINER_COLORS, items: StackItem[] = o.items ? [...o.items] : [];
  if (!o.items) {
    const rows = o.rows ?? 5, bays = o.bays ?? 3, len = o.length ?? 40, L = len === 20 ? CONTAINER.length20 : CONTAINER.length40, [lo, hi] = typeof o.tiers === 'number' ? [o.tiers, o.tiers] : o.tiers ?? [1, 4], px = CW + (o.gap ?? 0.45), pz = L + (o.bayGap ?? 1.0);
    for (let i = 0; i < rows; i++) for (let j = 0; j < bays; j++) { if (r() > (o.fill ?? 0.95)) continue; const n = lo + Math.floor(r() * (hi - lo + 1)); for (let t = 0; t < n; t++) items.push({ x: (i - (rows - 1) / 2) * px + (r() - 0.5) * 0.05, y: t * CH, z: (j - (bays - 1) / 2) * pz + (r() - 0.5) * 0.08, yaw: r() > 0.5 ? Math.PI : 0, length: len }); }
  }
  const root = new THREE.Group(); root.name = 'containers'; const rust = o.rust ?? 0.35;
  const mats: Record<string, THREE.Material> = { paint: steelPaint('#ffffff', rust), casting: steelPaint('#ffffff', Math.min(1, rust + 0.25), { key: 'cast' }), dark: plain('#1b1a19', 0.85), hole: plain('#050505', 1), zinc: steelPaint('#7d8182', rust * 0.7, { key: 'zinc' }), rubber: plain('#0b0b0b', 0.9) };
  const levels: { detail: THREE.Group; simple: THREE.Group; centre: THREE.Object3D; radius: number; near: boolean }[] = [];
  // Cells of about 30 m, so that culling and detail work per block.
  const cells = new Map<string, StackItem[]>(); for (const it of items) { const k = `${Math.floor(it.x / 30)}|${Math.floor(it.z / 40)}|${it.length ?? 40}`; (cells.get(k) ?? cells.set(k, []).get(k)!).push(it); }
  const geos = new Map<string, Builder>(); const geoOf = (len: number, d: 0 | 1) => { const k = `${len}|${d}`; let g = geos.get(k); if (!g) { g = new Builder(); containerShell(g, len === 20 ? CONTAINER.length20 : CONTAINER.length40, d); geos.set(k, g); } return g; };
  const meshes = new Map<string, THREE.BufferGeometry>(); const q = new THREE.Quaternion(), up = V(0, 1, 0), mx = new THREE.Matrix4(), col = new THREE.Color();
  for (const cell of cells.values()) {
    const len = cell[0].length ?? 40, box = new THREE.Box3(); for (const it of cell) box.expandByPoint(V(it.x, (it.y ?? 0) + 1.3, it.z));
    const centre = new THREE.Object3D(); box.getCenter(centre.position); root.add(centre);
    const tint = cell.map((it) => it.color ?? colors[Math.floor(r() * colors.length)]), tone = cell.map(() => 0.8 + r() * 0.35);
    const make = (d: 0 | 1) => {
      const g = new THREE.Group(), src = geoOf(len, d);
      for (const k of src.keys()) {
        const id = `${len}|${d}|${k}`; let geo = meshes.get(id); if (!geo) meshes.set(id, (geo = src.geometry(k)));
        const im = new THREE.InstancedMesh(geo, mats[k], cell.length); im.castShadow = k === 'paint'; im.receiveShadow = true; im.userData = { surface: 'metal', noCollide: d === 1 || k !== 'paint' };
        cell.forEach((it, i) => { im.setMatrixAt(i, mx.compose(V(it.x, it.y ?? 0, it.z), q.setFromAxisAngle(up, it.yaw ?? 0), V(1, 1, 1))); if (k === 'paint' || k === 'casting') im.setColorAt(i, col.set(tint[i]).multiplyScalar(tone[i])); });
        im.computeBoundingBox(); im.computeBoundingSphere(); g.add(im);
      }
      root.add(g); return g;
    };
    const lv = { detail: make(1), simple: make(0), centre, radius: 1.4, near: true }; setLayer(lv.simple, false); levels.push(lv);
  }
  return register({
    object: root, items, count: items.length,
    heightAt(x, z) { let h = 0; for (const it of items) { const L = (it.length ?? 40) === 20 ? CONTAINER.length20 : CONTAINER.length40, c = Math.cos(it.yaw ?? 0), s = Math.sin(it.yaw ?? 0), dx = x - it.x, dz = z - it.z; if (Math.abs(dx * c - dz * s) <= CW / 2 && Math.abs(dx * s + dz * c) <= L / 2) h = Math.max(h, (it.y ?? 0) + CH); } return h; },
    update(_dt, _t, camera) { for (const l of levels) { const px = projectedSize(l.centre, l.radius, camera), near = l.near ? px > 26 : px > 32; if (near !== l.near) { l.near = near; setLayer(l.detail, near); setLayer(l.simple, !near); } } },
    dispose() { disposeTree(root); },
  });
}

/* ------------------------------------------------------------------ */
/* Structures                                                          */
/* ------------------------------------------------------------------ */
/** Square lattice between two points: four chords plus zig-zag bracing. */
function lattice(b: Builder, k: string, a: THREE.Vector3, c: THREE.Vector3, w: number, h: number, bay: number, chord: number, web: number): void {
  const d = c.clone().sub(a), l = d.length(); d.normalize(); const up = Math.abs(d.y) > 0.9 ? V(0, 0, 1) : V(0, 1, 0), x = up.clone().cross(d).normalize(), y = d.clone().cross(x), n = Math.max(1, Math.round(l / bay));
  const at = (i: number, sx: number, sy: number) => a.clone().addScaledVector(d, (l * i) / n).addScaledVector(x, (sx * w) / 2).addScaledVector(y, (sy * h) / 2);
  for (const sx of [1, -1]) for (const sy of [1, -1]) b.beam(k, at(0, sx, sy), at(n, sx, sy), chord);
  for (let i = 0; i < n; i++) { const s = i % 2 ? 1 : -1; for (const sx of [1, -1]) b.beam(k, at(i, sx, -s), at(i + 1, sx, s), web); for (const sy of [1, -1]) b.beam(k, at(i, -s, sy), at(i + 1, s, sy), web); }
  for (let i = 0; i <= n; i++) { for (const sx of [1, -1]) b.beam(k, at(i, sx, -1), at(i, sx, 1), web); for (const sy of [1, -1]) b.beam(k, at(i, -1, sy), at(i, 1, sy), web); }
}
function railing(b: Builder, k: string, a: THREE.Vector3, c: THREE.Vector3, step = 1.5): void {
  const l = a.distanceTo(c), n = Math.max(1, Math.round(l / step)); for (const h of [0.55, 1.1]) b.beam(k, a.clone().add(V(0, h, 0)), c.clone().add(V(0, h, 0)), 0.045, 0.045, 6);
  b.beam(k, a.clone().add(V(0, 0.07, 0)), c.clone().add(V(0, 0.07, 0)), 0.012, 0.12); for (let i = 0; i <= n; i++) { const p = a.clone().lerp(c, i / n); b.beam(k, p, p.clone().add(V(0, 1.1, 0)), 0.045, 0.045, 6); }
}
function ladder(b: Builder, k: string, x: number, y0: number, y1: number, z: number, cage = true): void {
  for (const s of [1, -1]) b.beam(k, V(x + s * 0.23, y0, z), V(x + s * 0.23, y1, z), 0.05, 0.02); for (let y = y0 + 0.3; y < y1; y += 0.3) b.beam(k, V(x - 0.23, y, z), V(x + 0.23, y, z), 0.022, 0.022, 5);
  if (cage) for (let y = y0 + 2.4; y < y1; y += 1) b.geo(k, new THREE.TorusGeometry(0.36, 0.018, 4, 10, Math.PI).rotateX(Math.PI / 2).translate(x, y, z));
}

export interface CraneOptions { height?: number; outreach?: number; backreach?: number; color?: THREE.ColorRepresentation; rust?: number; lights?: boolean; /** Boom raised: 0 working … 1 stowed */ boomUp?: number; /** Real SpotLight under the portal beam */ spot?: boolean; cone?: number; seed?: number }
export interface CranePart extends PortPart { setTrolley(z: number): void; setHoist(heightAboveGround: number): void; setGantry(x: number): void; setLoad(color: THREE.ColorRepresentation | null): void }
/** Ship-to-shore crane. Rails run along X, the boom reaches over the water along +Z. */
export async function createGantryCrane(o: CraneOptions = {}): Promise<CranePart> {
  const H = o.height ?? 52, out = o.outreach ?? 46, back = o.backreach ?? 14, span = 24, W = 17, girder = H * 0.66, color = o.color ?? '#2f5673', rust = o.rust ?? 0.25;
  const steel = steelPaint(color, rust, { key: 'crane', h: 999, roughness: 0.48 });
  const mats: Record<string, THREE.Material> = { steel, white: steelPaint('#c9ccca', rust, { key: 'crane', h: 999 }), dark: plain('#17181a', 0.75, 0.2), rail: plain('#5f6364', 0.5, 0.6), yellow: steelPaint('#c99a1e', rust, { key: 'crane', h: 999 }), glass: glassMaterial(), cable: plain('#1c1c1d', 0.6, 0.6), lamp: lampMaterial('#fff0d2'), red: lampMaterial('#ff2010', '#5a0a08'), tyre: plain('#111', 0.9), hazard: patchSurface(new THREE.MeshStandardMaterial({ color: '#d8a81c', roughness: 0.6 }), { macro: 0.2, key: 'hazard', vertexPars: 'varying vec3 vObj;', vertexEnd: 'vObj=position;', fragmentPars: 'varying vec3 vObj;', fragment: 'diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.015),step(0.5,fract((vObj.x+vObj.y+vObj.z)*1.6)));' }) };
  const root = new THREE.Group(); root.name = 'gantry-crane'; const moving = new THREE.Group(); root.add(moving);
  const b = new Builder(), z1 = 0, z0 = -span, hw = W / 2; // waterside legs at z = 0
  const lampSpots: { p: THREE.Vector3; d: THREE.Vector3 }[] = [];
  for (const z of [z1, z0]) {
    for (const s of [1, -1]) {
      b.box('steel', s * hw, (girder + 3) / 2 + 1.6, z, 1.25, girder - 0.2, 1.6, 0.04); // leg
      for (let y = 6; y < girder; y += 6) b.box('steel', s * hw, y, z, 1.32, 0.1, 1.67);
      // Bogies with wheels
      b.box('steel', s * hw, 2.5, z, 5.6, 1.0, 1.0, 0.05);
      for (const e of [-2, 2]) { b.box('steel', s * hw + e, 1.55, z, 2.9, 0.8, 0.75, 0.04); for (const f of [-0.95, -0.32, 0.32, 0.95]) { b.cyl('dark', s * hw + e + f, 0.42, z, 0.29, 0.16, 16, 0.29, 'z'); } b.box('hazard', s * hw + e, 0.85, z, 2.7, 0.62, 0.55, 0.02); }
      b.box('dark', s * (hw + 4.0), 1.0, z, 0.5, 0.5, 0.5, 0.05); b.cyl('hazard', s * (hw + 4.3), 1.0, z, 0.17, 0.25, 12, 0.17, 'x');
    }
    b.box('steel', 0, 4.1, z, W - 1, 1.5, 1.1, 0.04); b.box('steel', 0, girder + 1.4, z, W + 1.2, 1.9, 1.5, 0.04); // sill and upper cross beams
  }
  for (const s of [1, -1]) {
    b.box('steel', s * hw, 15, -span / 2, 1.0, 1.5, span - 1.4, 0.04); // portal beam
    b.beam('steel', V(s * hw, 15.7, z0 + 0.5), V(s * hw, girder - 0.4, z1 - 0.5), 0.85, 0.85, 12); // diagonal
    railing(b, 'yellow', V(s * (hw + 0.45), 15.75, z0 + 1), V(s * (hw + 0.45), 15.75, z1 - 1)); lampSpots.push({ p: V(s * hw, 14.1, -span * 0.3), d: V(-s * 0.35, -1, 0.1) }, { p: V(s * hw, 14.1, -span * 0.75), d: V(-s * 0.35, -1, -0.1) });
  }
  // Main girders with back reach
  const gy = girder + 3.1, gx = 2.9; for (const s of [1, -1]) { b.box('steel', s * gx, gy, (z0 - back) / 2 + 1, 0.85, 1.9, span + back + 2, 0.03); for (let z = z0 - back + 1; z < 2; z += 3) b.box('steel', s * gx, gy, z, 0.92, 1.96, 0.08); b.box('rail', s * (gx - 0.25), gy - 1.0, (z0 - back) / 2 + 1, 0.14, 0.14, span + back + 2); railing(b, 'yellow', V(s * (gx + 1.2), gy + 0.95, z0 - back), V(s * (gx + 1.2), gy + 0.95, 1.6)); b.box('rail', s * (gx + 0.8), gy + 0.93, (z0 - back) / 2 + 1, 0.85, 0.05, span + back + 2); }
  for (let z = z0 - back; z <= 1; z += 6) b.box('steel', 0, gy + 0.6, z, gx * 2, 0.5, 0.4);
  // A-frame, back stays, machinery house
  const apex = V(0, H, 1.5); for (const s of [1, -1]) { const top = V(s * 1.6, H, 1.5); b.beam('steel', V(s * (hw - 0.4), girder + 2.2, 0), top, 0.95, 0.95); b.beam('steel', top, V(s * gx, gy + 0.8, z0), 0.6, 0.6, 10); b.beam('steel', V(s * gx, gy + 0.8, z0), V(s * hw * 0.98, girder + 1, z0), 0.5); b.beam('steel', V(s * 4.6, (girder + H) / 2 + 1, 0.8), V(0, (girder + H) / 2 + 1, 0.8), 0.45); }
  b.box('steel', 0, H, 1.5, 4.4, 0.9, 1.1, 0.03); for (const s of [1, -1]) b.cyl('dark', s * 1.1, H + 0.9, 1.5, 0.62, 0.22, 24, 0.62, 'x'); railing(b, 'yellow', V(-2.2, H + 0.45, 2.1), V(2.2, H + 0.45, 2.1));
  const mz = z0 - back * 0.42; b.box('white', 0, gy + 3.5, mz, 7.6, 4.2, 9.5, 0.06); b.box('dark', 0, gy + 5.7, mz, 7.9, 0.16, 9.8); for (let i = 0; i < 6; i++) b.box('dark', 3.82, gy + 4.3, mz - 3.6 + i * 1.45, 0.05, 0.9, 0.9); for (let i = 0; i < 10; i++) b.box('white', -3.83, gy + 3.5, mz - 4.3 + i * 0.95, 0.06, 4.1, 0.08); b.box('rail', 0, gy + 1.3, mz, 8.4, 0.12, 10.4); railing(b, 'yellow', V(4.2, gy + 1.35, mz - 5.2), V(4.2, gy + 1.35, mz + 5.2)); railing(b, 'yellow', V(-4.2, gy + 1.35, mz - 5.2), V(-4.2, gy + 1.35, mz + 5.2));
  // Stairs tower on the landside leg, cable reel
  let sy = 1; for (let i = 0; sy < girder - 1; i++) { const y2 = Math.min(sy + 3.2, girder), a = i % 2 ? 1 : -1; for (const e of [0, 0.75]) b.beam('yellow', V(hw + 1.0 + e, sy, z0 + a * 1.9), V(hw + 1.0 + e, y2, z0 - a * 1.9), 0.06, 0.2); for (let k = 1; k < 13; k++) b.box('rail', hw + 1.375, sy + ((y2 - sy) * k) / 13, z0 + a * 1.9 * (1 - (2 * k) / 13), 0.72, 0.03, 0.24); for (const e of [-0.02, 0.78]) b.beam('yellow', V(hw + 1.0 + e, sy + 1.05, z0 + a * 1.9), V(hw + 1.0 + e, y2 + 1.05, z0 - a * 1.9), 0.045, 0.045, 6); b.box('rail', hw + 1.38, y2, z0 - a * 2.3, 0.85, 0.05, 0.9); sy = y2; }
  for (const zz of [z0 - 2.7, z0 + 2.7]) for (const e of [0.95, 1.8]) b.beam('steel', V(hw + e, 1, zz), V(hw + e, girder, zz), 0.12);
  b.cyl('yellow', -hw - 1.2, 5.6, z0, 2.0, 0.12, 32, 2.0, 'x'); b.cyl('dark', -hw - 1.35, 5.6, z0, 1.7, 0.3, 32, 1.7, 'x'); b.cyl('yellow', -hw - 1.5, 5.6, z0, 2.0, 0.08, 32, 2.0, 'x');
  moving.add(b.build(mats));
  // Boom (hinged at the waterside)
  const boom = new THREE.Group(); boom.position.set(0, gy, 2.6); const bb = new Builder();
  for (const s of [1, -1]) { bb.box('steel', s * gx, 0, out / 2, 0.8, 1.75, out, 0.03); for (let z = 1; z < out; z += 3) bb.box('steel', s * gx, 0, z, 0.87, 1.81, 0.08); bb.box('rail', s * (gx - 0.25), -0.95, out / 2, 0.14, 0.14, out); railing(bb, 'yellow', V(s * (gx + 1.1), 0.9, 0.4), V(s * (gx + 1.1), 0.9, out)); bb.box('rail', s * (gx + 0.75), 0.88, out / 2, 0.75, 0.05, out); for (let z = 6; z < out; z += 10) lampSpots.push({ p: V(s * (gx + 0.2), gy - 1.2, 2.6 + z), d: V(0, -1, 0) }); }
  for (let z = 0.5; z <= out; z += 5) { bb.box('steel', 0, 0.55, z, gx * 2, 0.45, 0.35); bb.beam('steel', V(-gx, 0.55, z), V(gx, 0.55, Math.min(out, z + 5)), 0.16); } bb.box('steel', 0, 0, out, gx * 2 + 0.8, 1.6, 0.5, 0.03); bb.cyl('red', 0, 1.6, out, 0.16, 0.35, 12);
  boom.add(bb.build(mats)); boom.rotation.x = -(o.boomUp ?? 0) * 1.36; moving.add(boom); const stays = new Builder();
  const tip = (z: number, s: number) => V(s * gx, 0.9, z).applyAxisAngle(V(1, 0, 0), boom.rotation.x).add(boom.position); for (const s of [1, -1]) for (const z of [out * 0.5, out * 0.92]) stays.beam('steel', V(s * 1.6, H + 0.2, 1.8), tip(z, s), 0.26, 0.26, 8); stays.cyl('red', 0, H + 1.5, 0.6, 0.16, 0.35, 12); moving.add(stays.build(mats));
  // Trolley, cabin, spreader
  const trolley = new THREE.Group(); trolley.position.y = gy - 1.15; const t = new Builder(); t.box('yellow', 0, 0.1, 0, 5.2, 0.45, 5.6, 0.03); for (const s of [1, -1]) for (const z of [-2, 2]) { t.cyl('dark', s * 2.55, 0.05, z, 0.32, 0.16, 16, 0.32, 'x'); t.cyl('dark', s * 1.1, 0.5, z * 0.6, 0.42, 0.16, 20, 0.42, 'x'); } railing(t, 'yellow', V(-2.6, 0.3, -2.8), V(2.6, 0.3, -2.8));
  const cz = -4.4; t.box('white', 0, -0.35, cz, 2.3, 0.12, 2.8, 0.02); t.box('white', 0, -2.75, cz - 0.6, 2.2, 0.1, 1.5, 0.02); for (const s of [1, -1]) { for (const z of [cz - 1.33, cz + 0.2]) t.box('white', s * 1.07, -1.55, z, 0.1, 2.4, 0.1); t.beam('white', V(s * 1.07, -2.7, cz + 0.2), V(s * 1.07, -0.4, cz + 1.35), 0.09); t.beam('steel', V(s * 0.9, -0.3, cz), V(s * 0.9, 0.2, -2.6), 0.18); }
  t.box('white', 0, -1.55, cz - 1.36, 2.2, 2.4, 0.06); for (const s of [1, -1]) t.prism('glass', [[cz - 1.3, -2.7], [cz + 0.2, -2.7], [cz + 1.35, -0.4], [cz - 1.3, -0.4]], s * 1.08, 0.02); t.beam('glass', V(0, -2.7, cz + 0.22), V(0, -0.4, cz + 1.37), 2.05, 0.02); t.box('glass', 0, -2.72, cz + 0.1, 2.0, 0.02, 0.35); t.box('dark', 0, -2.15, cz - 0.55, 0.55, 0.5, 0.55, 0.05); t.box('dark', 0, -1.55, cz - 0.82, 0.5, 0.75, 0.14, 0.05); for (const s of [1, -1]) t.box('dark', s * 0.48, -1.95, cz - 0.4, 0.22, 0.6, 0.6, 0.03); t.box('lamp', 0, -0.45, cz - 0.4, 0.6, 0.04, 0.2);
  trolley.add(t.build(mats)); moving.add(trolley); const spreader = new THREE.Group(), sp = new Builder(); // spreader aligned with X (containers lie along the quay)
  sp.box('yellow', 0, 0.55, 0, 4.2, 0.55, 1.5, 0.03); sp.box('yellow', 0, 0.3, 0, 11.6, 0.35, 0.55, 0.02); for (const s of [1, -1]) { sp.box('yellow', s * 5.9, 0.3, 0, 0.32, 0.4, 2.42, 0.02); for (const z of [-1.13, 1.13]) { sp.box('hazard', s * 5.95, 0.12, z, 0.34, 0.3, 0.2, 0.01); sp.box('dark', s * 5.95, 0.0, z * 1.1, 0.3, 0.5, 0.05); sp.cyl('dark', s * 1.5, 1.35, z * 0.55, 0.42, 0.16, 20, 0.42, 'z'); sp.box('yellow', s * 1.5, 1.05, z * 0.55, 0.5, 0.6, 0.35, 0.02); } } spreader.add(sp.build(mats)); moving.add(spreader);
  const cableGeo = new THREE.CylinderGeometry(0.022, 0.022, 1, 6).translate(0, 0.5, 0); const cables: THREE.Mesh[] = []; for (const s of [1, -1]) for (const z of [-0.62, 0.62]) for (const e of [-0.4, 0.4]) { const c = new THREE.Mesh(cableGeo, mats.cable); c.position.set(s * 1.5 + e, 0, z); c.castShadow = true; c.userData = { surface: 'metal', noCollide: true }; moving.add(c); cables.push(c); }
  let load: THREE.Group | null = null; const glows: Glow[] = [], cones: { set(v: number): void }[] = []; const lampsGroup = new THREE.Group(); moving.add(lampsGroup); const lb = new Builder();
  if (!o.boomUp) for (const l of lampSpots) { const d = l.d.clone().normalize(), rot = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, -1, 0), d)); lb.box('dark', l.p.x, l.p.y + 0.12, l.p.z, 0.6, 0.22, 0.45, 0.02, rot); const f = l.p.clone().addScaledVector(d, 0.03); lb.box('lamp', f.x, f.y, f.z, 0.52, 0.03, 0.37, 0, rot); const g = createGlow('#ffedcf', 2.6, d); g.object.position.copy(l.p).addScaledVector(d, 0.2); lampsGroup.add(g.object); glows.push(g); if (o.cone && l.p.z < 0) { const c = createLightCone('#ffe9c4', 13, 0.5, o.cone * 0.5, 0.25); c.object.position.copy(l.p); c.object.quaternion.setFromUnitVectors(V(0, 0, 1), d); lampsGroup.add(c.object); cones.push(c); } }
  lampsGroup.add(lb.build(mats)); const beacon = createGlow('#ff2a18', 2.2); beacon.object.position.set(0, H + 1.6, 0.6); lampsGroup.add(beacon.object);
  let spot: THREE.SpotLight | null = null; if (o.spot) { spot = new THREE.SpotLight('#ffedd0', 0, 60, 0.85, 0.7, 1.4); spot.position.set(0, 14.5, -span / 2); spot.target.position.set(0, 0, -span / 2); moving.add(spot, spot.target); }
  let tz = 10, hy = 20, level = 0; const place = () => { trolley.position.z = tz; spreader.position.set(0, hy, tz); const l = Math.max(0.1, gy - 0.7 - hy - 1.35); for (const c of cables) { c.position.y = hy + 1.35; c.position.z = Math.sign(c.position.z - tz || 1) * 0 + tz + (c.userData.oz as number); c.scale.y = l; } };
  for (const c of cables) c.userData.oz = c.position.z; place();
  const part: CranePart = register({
    object: root,
    setTrolley(z) { tz = THREE.MathUtils.clamp(z, z0 - back + 7, o.boomUp ? 0 : out); place(); }, setHoist(y) { hy = THREE.MathUtils.clamp(y, 0.6, gy - 5); place(); }, setGantry(x) { moving.position.x = x; },
    setLoad(c) { if (load) { load.removeFromParent(); disposeTree(load); load = null; } if (c !== null) { const s = new Builder(); containerShell(s, CONTAINER.length40, 1); load = s.build({ paint: steelPaint(c, 0.35), casting: steelPaint(c, 0.6, { key: 'cast' }), dark: mats.dark, hole: mats.dark, zinc: mats.rail, rubber: mats.dark }); load.rotation.y = Math.PI / 2; load.position.y = -CH; spreader.add(load); } },
    setLights(on) { level = on; (mats.lamp as THREE.MeshStandardMaterial).emissiveIntensity = on * 30; (mats.red as THREE.MeshStandardMaterial).emissiveIntensity = on * 14; glows.forEach((g) => g.set(on * 1.5)); beacon.set(on); cones.forEach((c) => c.set(on)); if (spot) spot.intensity = on * 2600; },
    update(_dt, time, camera) { glows.forEach((g) => g.update(camera)); const blink = 0.35 + 0.65 * (Math.sin(time * 2.1) > 0 ? 1 : 0); beacon.set(level * blink); },
    dispose() { disposeTree(root); },
  });
  void apex; part.setLights(o.lights ? 1 : 0); return part;
}

/* ------------------------------------------------------------------ */
/* Yard machines                                                       */
/* ------------------------------------------------------------------ */
function industrialWheel(b: Builder, x: number, y: number, z: number, r: number, w: number, rim: string): void {
  const p = [[0.56, 0.42], [0.6, 0.5], [0.86, 0.5], [0.965, 0.42], [1, 0.3], [1, -0.3], [0.965, -0.42], [0.86, -0.5], [0.6, -0.5], [0.56, -0.42]].map(([a, c]) => new THREE.Vector2(a * r, c * w));
  b.geo('tyre', new THREE.LatheGeometry(p.reverse(), 40).rotateZ(-Math.PI / 2).translate(x, y, z)); b.cyl(rim, x, y, z, r * 0.57, w * 0.5, 28, r * 0.57, 'x'); b.cyl('dark', x, y, z, r * 0.42, w * 0.56, 24, r * 0.42, 'x'); b.cyl(rim, x, y, z, r * 0.2, w * 0.72, 16, r * 0.2, 'x');
  for (let i = 0; i < 26; i++) { const a = (i / 26) * Math.PI * 2; for (const s of [1, -1]) b.box('tyre', x + s * w * 0.22, y + Math.cos(a) * r * 0.995, z + Math.sin(a) * r * 0.995, w * 0.42, 0.03, r * 0.09, 0, new THREE.Euler(a, s * 0.35, 0, 'YXZ')); }
}
function machineMaterials(color: THREE.ColorRepresentation): Record<string, THREE.Material> { return { body: steelPaint(color, 0.18, { key: 'mach', h: 99, roughness: 0.4, runs: 0.25 }), dark: plain('#17181a', 0.65, 0.2), tyre: plain('#121212', 0.92), rim: steelPaint('#c4c4bd', 0.3, { key: 'mach', h: 99 }), glass: glassMaterial(), steel: plain('#8b8f91', 0.3, 0.85), seat: plain('#202023', 0.8), lamp: lampMaterial('#fff3dc'), red: lampMaterial('#ff1a0a', '#5a0a08'), beacon: lampMaterial('#ff9a18', '#9a5a14') }; }
export interface MachinePart extends PortPart { drive(distance: number): void; steer(angle: number): void }
export interface ReachStackerPart extends MachinePart { /** raise 0–1, extend 0–1 */ setBoom(raise: number, extend: number): void; setLoad(color: THREE.ColorRepresentation | null): void }
function wheelGroup(mats: Record<string, THREE.Material>, x: number, z: number, r: number, w: number): { pivot: THREE.Group; spin: THREE.Group; r: number } { const b = new Builder(); industrialWheel(b, 0, 0, 0, r, w, 'rim'); const spin = b.build(mats), pivot = new THREE.Group(); pivot.position.set(x, r, z); pivot.add(spin); return { pivot, spin, r }; }
function cabin(b: Builder, x: number, y: number, z: number, w: number, h: number, d: number): void {
  b.box('dark', x, y + 0.05, z, w, 0.1, d, 0.02); b.box('body', x, y + h, z, w + 0.06, 0.12, d + 0.1, 0.03); for (const s of [1, -1]) { b.box('dark', x + s * (w / 2 - 0.04), y + h / 2, z - d / 2 + 0.05, 0.08, h, 0.1); b.beam('dark', V(x + s * (w / 2 - 0.04), y, z + d / 2 - 0.05), V(x + s * (w / 2 - 0.04), y + h, z + d / 2 - 0.22), 0.08); b.box('dark', x + s * (w / 2 - 0.04), y + h / 2, z - d * 0.05, 0.06, h, 0.06); b.box('glass', x + s * (w / 2 - 0.01), y + h / 2 + 0.05, z, 0.015, h - 0.15, d - 0.25); }
  b.beam('glass', V(x, y + 0.1, z + d / 2 - 0.04), V(x, y + h - 0.08, z + d / 2 - 0.21), w - 0.16, 0.015); b.box('glass', x, y + h * 0.62, z - d / 2 + 0.03, w - 0.18, h * 0.6, 0.015); b.box('body', x, y + h * 0.17, z - d / 2 + 0.03, w - 0.1, h * 0.32, 0.04);
  b.box('seat', x, y + 0.5, z - 0.15, 0.5, 0.14, 0.5, 0.04); b.box('seat', x, y + 0.88, z - 0.42, 0.48, 0.7, 0.12, 0.04); b.box('dark', x, y + 0.25, z - 0.15, 0.4, 0.4, 0.4); b.beam('dark', V(x, y + 0.2, z + 0.55), V(x, y + 0.82, z + 0.32), 0.07, 0.07, 8); b.geo('dark', new THREE.TorusGeometry(0.19, 0.016, 8, 28).rotateX(Math.PI / 2 - 0.5).translate(x, y + 0.86, z + 0.3)); b.box('dark', x + 0.38, y + 0.7, z, 0.12, 0.08, 0.45, 0.02);
}
function lampSet(mats: Record<string, THREE.Material>, parent: THREE.Object3D, list: [number, number, number, number][]): { set(v: number): void; update(c: THREE.Camera): void } {
  const gs = list.map(([x, y, z, dir]) => { const g = createGlow(dir ? '#ffeed2' : '#ffa020', dir ? 1.3 : 0.9, dir ? V(0, -0.25, dir).normalize() : undefined); g.object.position.set(x, y, z); parent.add(g.object); return g; });
  return { set(v) { for (const [k, p] of [['lamp', 24], ['red', 6], ['beacon', 12]] as const) (mats[k] as THREE.MeshStandardMaterial).emissiveIntensity = v * p; gs.forEach((g) => g.set(v)); }, update(c) { gs.forEach((g) => g.update(c)); } };
}
export async function createReachStacker(o: { color?: THREE.ColorRepresentation; load?: THREE.ColorRepresentation | null; lights?: boolean } = {}): Promise<ReachStackerPart> {
  const mats = machineMaterials(o.color ?? '#c8871d'), root = new THREE.Group(); root.name = 'reach-stacker'; const b = new Builder();
  b.prism('body', [[-4.1, 0.9], [-4.1, 2.0], [-3.7, 2.45], [-1.7, 2.45], [-1.2, 1.75], [2.6, 1.65], [3.3, 1.2], [3.3, 0.75], [-3.7, 0.75]], 0, 1.9, 0.05);
  for (const s of [1, -1]) { b.box('body', s * 1.3, 1.95, -2.6, 0.75, 0.9, 2.5, 0.06); b.box('body', s * 1.25, 1.25, 0.3, 0.7, 0.8, 1.9, 0.05); for (let i = 0; i < 7; i++) b.box('dark', s * 1.685, 1.68 + i * 0.09, -2.6, 0.02, 0.045, 1.7); b.box('body', s * 1.55, 1.93, 2.35, 1.1, 0.09, 1.9, 0.03); b.box('body', s * 1.12, 1.84, 2.35, 0.7, 0.12, 0.3, 0.02); b.box('body', s * 1.5, 1.3, 1.1, 1.0, 0.09, 0.6, 0.02, new THREE.Euler(0.9, 0, 0)); b.box('lamp', s * 1.2, 2.25, -4.0, 0.18, 0.12, 0.05); b.box('red', s * 1.45, 1.35, -4.13, 0.16, 0.24, 0.04); b.box('body', s * 0.55, 2.9, -3.1, 0.22, 1.4, 0.9, 0.03); railing(b, 'dark', V(s * 1.65, 2.42, -3.7), V(s * 1.65, 2.42, -1.5), 1.1); for (let i = 0; i < 3; i++) b.box('dark', s * 1.7, 0.55 + i * 0.38, -0.7, 0.25, 0.04, 0.55); }
  b.box('body', 0, 1.6, -4.1, 2.9, 1.3, 0.5, 0.12); b.cyl('dark', 1.05, 3.0, -2.1, 0.09, 1.3, 14); b.cyl('steel', 0, 3.4, -3.1, 0.13, 1.5, 16, 0.13, 'x'); cabin(b, 0, 1.95, -0.55, 1.5, 1.75, 1.75); b.cyl('beacon', 0.5, 3.86, -1.0, 0.08, 0.16, 12); for (const s of [1, -1]) b.box('lamp', s * 0.55, 3.82, 0.35, 0.22, 0.13, 0.08, 0.01);
  root.add(b.build(mats)); const wheels = [wheelGroup(mats, 1.62, 2.35, 0.88, 0.62), wheelGroup(mats, -1.62, 2.35, 0.88, 0.62), wheelGroup(mats, 1.45, -3.0, 0.88, 0.6), wheelGroup(mats, -1.45, -3.0, 0.88, 0.6)]; for (const w of wheels) root.add(w.pivot);
  const pivot = V(0, 3.4, -3.1), boom = new THREE.Group(); boom.position.copy(pivot); const bb = new Builder(); bb.box('body', 0, 0, 3.6, 0.86, 1.0, 7.4, 0.04); for (const z of [0.6, 3.6, 7.2]) bb.box('body', 0, 0, z, 0.94, 1.08, 0.12); bb.cyl('steel', 0, -0.5, 4.6, 0.09, 1.86, 16, 0.09, 'x'); for (const s of [1, -1]) bb.box('body', s * 0.5, -0.42, 4.6, 0.14, 0.42, 0.5, 0.03); boom.add(bb.build(mats)); const inner = new THREE.Group(), ib = new Builder(); ib.box('body', 0, 0, 3.2, 0.68, 0.8, 7.0, 0.03); ib.box('body', 0, -0.35, 6.8, 0.6, 1.3, 0.5, 0.05); inner.add(ib.build(mats)); boom.add(inner); root.add(boom);
  const cyls = [1, -1].map((s) => { const c = new Builder(); c.cyl('dark', 0, 0, 0.9, 0.17, 1.8, 18, 0.17, 'z'); const r = new Builder(); r.cyl('steel', 0, 0, 0, 0.1, 1.9, 14, 0.1, 'z'); const g = new THREE.Group(); g.add(c.build(mats)); const rod = r.build(mats); g.add(rod); g.position.set(s * 0.75, 1.9, 1.3); root.add(g); return { g, rod }; });
  const spreader = new THREE.Group(), sb = new Builder(); sb.cyl('body', 0, 0.75, 0, 0.45, 0.4, 28); sb.box('body', 0, 0.42, 0, 2.6, 0.45, 1.3, 0.04); sb.box('body', 0, 0.28, 0, 11.6, 0.34, 0.6, 0.03); for (const s of [1, -1]) { sb.box('body', s * 5.9, 0.28, 0, 0.32, 0.38, 2.42, 0.03); for (const z of [1.1, -1.1]) sb.box('dark', s * 5.95, 0.08, z, 0.25, 0.2, 0.16); sb.box('lamp', s * 1.2, 0.3, -0.72, 0.2, 0.13, 0.08); } spreader.add(sb.build(mats)); root.add(spreader);
  let load: THREE.Group | null = null; const lamps = lampSet(mats, root, [[0.55, 3.82, 0.45, 1], [-0.55, 3.82, 0.45, 1], [0.5, 4.0, -1.0, 0]]);
  const part: ReachStackerPart = register({
    object: root, drive(d) { for (const w of wheels) w.spin.rotation.x = (w.spin.rotation.x + d / w.r) % (Math.PI * 2); }, steer(a) { wheels[2].pivot.rotation.y = wheels[3].pivot.rotation.y = -a; },
    setBoom(raise, extend) { const a = 0.06 + clamp01(raise) * 0.95; boom.rotation.x = -a; inner.position.z = 1.4 + clamp01(extend) * 4.8; const reach = inner.position.z + 6.8; const end = V(0, -1.0, reach).applyAxisAngle(V(1, 0, 0), -a).add(pivot); spreader.position.set(0, end.y - 0.95, end.z); const anchor = V(0, -0.5, 4.6).applyAxisAngle(V(1, 0, 0), -a).add(pivot); for (const c of cyls) { const d = anchor.clone().sub(V(0, 1.9, 1.3)); c.g.rotation.x = -Math.atan2(d.y, d.z); c.rod.position.z = Math.max(0.9, d.length() - 0.95); } },
    setLoad(c) { if (load) { load.removeFromParent(); disposeTree(load); load = null; } if (c !== null) { const s = new Builder(); containerShell(s, CONTAINER.length40, 1); load = s.build({ paint: steelPaint(c, 0.35), casting: steelPaint(c, 0.6, { key: 'cast' }), dark: mats.dark, hole: mats.dark, zinc: mats.steel, rubber: mats.tyre }); load.rotation.y = Math.PI / 2; load.position.y = -CH; spreader.add(load); } },
    setLights(v) { lamps.set(v); }, update(_dt, _t, c) { lamps.update(c); }, dispose() { disposeTree(root); },
  });
  part.setBoom(0.35, 0.2); if (o.load) part.setLoad(o.load); part.setLights(o.lights ? 1 : 0); return part;
}
export interface ForkliftPart extends MachinePart { setForks(height: number): void }
export async function createForklift(o: { color?: THREE.ColorRepresentation; lights?: boolean } = {}): Promise<ForkliftPart> {
  const mats = machineMaterials(o.color ?? '#c8871d'), root = new THREE.Group(); root.name = 'forklift'; const b = new Builder();
  b.prism('body', [[-1.25, 0.35], [-1.32, 0.9], [-1.2, 1.12], [-0.55, 1.14], [-0.45, 0.98], [0.15, 0.95], [0.2, 0.5], [0.85, 0.5], [0.95, 0.85], [1.0, 0.85], [1.0, 0.28], [-1.1, 0.24]], 0, 1.08, 0.04); b.box('dark', 0, 0.62, -1.24, 1.0, 0.5, 0.22, 0.08); b.box('seat', 0, 1.13, -0.25, 0.48, 0.13, 0.48, 0.04); b.box('seat', 0, 1.46, -0.5, 0.46, 0.55, 0.12, 0.04);
  b.beam('dark', V(0, 0.55, 0.75), V(0, 1.22, 0.45), 0.06, 0.06, 8); b.geo('dark', new THREE.TorusGeometry(0.16, 0.014, 8, 26).rotateX(Math.PI / 2 - 0.55).translate(0, 1.25, 0.44)); b.box('dark', 0, 0.95, 0.88, 0.95, 0.2, 0.12, 0.03);
  for (const s of [1, -1]) { b.beam('dark', V(s * 0.48, 0.85, 0.95), V(s * 0.46, 2.12, 0.5), 0.065); b.beam('dark', V(s * 0.48, 1.05, -1.1), V(s * 0.46, 2.12, -0.75), 0.065); b.box('dark', s * 0.46, 2.12, -0.12, 0.06, 0.06, 1.3); b.box('lamp', s * 0.5, 1.95, 0.64, 0.14, 0.12, 0.08, 0.02); b.box('red', s * 0.46, 1.0, -1.3, 0.1, 0.16, 0.04); b.box('body', s * 0.54, 0.72, 0.68, 0.24, 0.05, 0.75, 0.02); b.box('dark', s * 0.36, 1.25, 1.12, 0.09, 2.15, 0.13, 0.01); b.cyl('steel', s * 0.24, 1.2, 1.1, 0.03, 1.9, 10); }
  for (let i = 0; i < 6; i++) b.box('dark', 0, 2.13, -0.65 + i * 0.22, 0.9, 0.03, 0.04); b.box('dark', 0, 2.3, 1.12, 0.8, 0.08, 0.1); b.box('dark', 0, 0.35, 1.12, 0.8, 0.12, 0.1); b.cyl('beacon', 0, 2.22, -0.7, 0.05, 0.13, 12); b.cyl('steel', 0, 1.27, -0.95, 0.15, 0.75, 20, 0.15, 'x'); b.cyl('dark', 0, 0.27, -0.85, 0.315, 1.096, 28, 0.315, 'x'); root.add(b.build(mats));
  const wheels = [wheelGroup(mats, 0.47, 0.72, 0.33, 0.24), wheelGroup(mats, -0.47, 0.72, 0.33, 0.24), wheelGroup(mats, 0.5, -0.85, 0.26, 0.18), wheelGroup(mats, -0.5, -0.85, 0.26, 0.18)]; wheels.forEach((w) => root.add(w.pivot));
  const forks = new THREE.Group(), f = new Builder(); f.box('dark', 0, 0.42, 1.24, 0.95, 0.07, 0.05); f.box('dark', 0, 0.1, 1.24, 0.95, 0.07, 0.05); for (const s of [1, -1]) { f.box('steel', s * 0.27, 0.27, 1.3, 0.11, 0.54, 0.045); f.box('steel', s * 0.27, 0.03, 1.85, 0.11, 0.04, 1.1); } for (let i = 0; i < 6; i++) f.box('dark', -0.42 + i * 0.168, 0.85, 1.22, 0.03, 0.8, 0.03); f.box('dark', 0, 1.25, 1.22, 0.9, 0.04, 0.04); forks.add(f.build(mats)); root.add(forks);
  const lamps = lampSet(mats, root, [[0.5, 1.95, 0.72, 1], [-0.5, 1.95, 0.72, 1], [0, 2.3, -0.7, 0]]);
  const part: ForkliftPart = register({ object: root, drive(d) { for (const w of wheels) w.spin.rotation.x = (w.spin.rotation.x + d / w.r) % (Math.PI * 2); }, steer(a) { wheels[2].pivot.rotation.y = wheels[3].pivot.rotation.y = -a; }, setForks(h) { forks.position.y = clamp01(h / 3) * 3; }, setLights(v) { lamps.set(v); }, update(_dt, _t, c) { lamps.update(c); }, dispose() { disposeTree(root); } });
  part.setForks(0.12); part.setLights(o.lights ? 1 : 0); return part;
}

/* ------------------------------------------------------------------ */
/* Light, quay, ship                                                   */
/* ------------------------------------------------------------------ */
export interface FloodMastOptions { height?: number; heads?: number; on?: number; color?: THREE.ColorRepresentation; spot?: boolean; shadow?: boolean; cone?: number; /** Local x, z of the light pool */ aim?: [number, number] }
export async function createFloodMast(o: FloodMastOptions = {}): Promise<PortPart> {
  const H = o.height ?? 28, n = o.heads ?? 6, color = o.color ?? '#ffe6bd', aim = V(o.aim?.[0] ?? 0, 0, o.aim?.[1] ?? 14), root = new THREE.Group(); root.name = 'flood-mast';
  const mats: Record<string, THREE.Material> = { concrete: plain('#7d7a74', 0.92, 0, { macro: 0.5 }), steel: steelPaint('#8b9092', 0.3, { key: 'mast', h: 999, roughness: 0.5 }), dark: plain('#1d1f21', 0.6, 0.3), lamp: lampMaterial(color) }, b = new Builder();
  b.box('concrete', 0, 0.35, 0, 1.6, 0.7, 1.6, 0.06); b.cyl('steel', 0, 0.74, 0, 0.42, 0.08, 20); b.cyl('steel', 0, H / 2 + 0.7, 0, 0.3, H, 16, 0.13); for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283; b.cyl('dark', Math.cos(a) * 0.36, 0.82, Math.sin(a) * 0.36, 0.025, 0.14, 8); } b.box('steel', 0, 1.6, 0.31, 0.24, 0.7, 0.05, 0.01); ladder(b, 'steel', 0, 3, H - 0.4, -0.42);
  b.cyl('steel', 0, H + 0.4, 0, 1.15, 0.06, 28); b.geo('steel', new THREE.TorusGeometry(1.15, 0.03, 6, 32).rotateX(Math.PI / 2).translate(0, H + 1.5, 0)); b.geo('steel', new THREE.TorusGeometry(1.15, 0.025, 6, 32).rotateX(Math.PI / 2).translate(0, H + 0.95, 0)); for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.283; b.beam('steel', V(Math.cos(a) * 1.15, H + 0.4, Math.sin(a) * 1.15), V(Math.cos(a) * 1.15, H + 1.5, Math.sin(a) * 1.15), 0.04, 0.04, 6); }
  const glows: Glow[] = [], cones: ReturnType<typeof createLightCone>[] = [], yaw = Math.atan2(aim.x, aim.z), dir = aim.clone().sub(V(0, H, 0)).normalize();
  for (let i = 0; i < n; i++) { const e = (i - (n - 1) / 2) * 0.62, p = V(Math.cos(yaw) * e, H + 0.05, -Math.sin(yaw) * e), spread = e * 0.13, d = dir.clone().applyAxisAngle(V(0, 1, 0), spread), rot = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), d)); p.addScaledVector(V(Math.sin(yaw), 0, Math.cos(yaw)), 1.05); b.box('dark', p.x, p.y, p.z, 0.52, 0.42, 0.2, 0.03, rot); const f = p.clone().addScaledVector(d, 0.105); b.box('lamp', f.x, f.y, f.z, 0.45, 0.35, 0.012, 0, rot); const g = createGlow(color, 2.8, d); g.object.position.copy(p).addScaledVector(d, 0.25); root.add(g.object); glows.push(g); }
  root.add(b.build(mats)); if (o.cone) for (const s of n > 2 ? [-1, 0, 1] : [0]) { const c = createLightCone(color, H * 1.05, 0.3, o.cone * 0.6, 0.35); c.object.position.set(Math.sin(yaw) * 1.05 + Math.cos(yaw) * s, H, Math.cos(yaw) * 1.05 - Math.sin(yaw) * s); c.object.quaternion.setFromUnitVectors(V(0, 0, 1), dir.clone().applyAxisAngle(V(0, 1, 0), s * 0.3)); root.add(c.object); cones.push(c); }
  let spot: THREE.SpotLight | null = null; if (o.spot) { spot = new THREE.SpotLight(color, 0, H * 4, 0.8, 0.65, 1.3); spot.position.set(Math.sin(yaw), H, Math.cos(yaw)); spot.target.position.copy(aim); if (o.shadow) { spot.castShadow = true; spot.shadow.mapSize.set(2048, 2048); spot.shadow.camera.near = 2; spot.shadow.bias = -0.0004; spot.shadow.normalBias = 0.04; } root.add(spot, spot.target); }
  const part: PortPart = register({ object: root, setLights(v) { (mats.lamp as THREE.MeshStandardMaterial).emissiveIntensity = v * 40; glows.forEach((g) => g.set(v * 1.6)); cones.forEach((c) => c.set(v)); if (spot) spot.intensity = v * 45 * Math.pow(H, 1.3); }, update(_dt, _t, c) { glows.forEach((g) => g.update(c)); }, dispose() { disposeTree(root); } });
  part.setLights(o.on ?? worldUniforms.kitNight.value); return part;
}
export async function createBollards(o: { points: [number, number][]; type?: 'mooring' | 'post'; y?: number }): Promise<WorldPart> {
  const mooring = o.type !== 'post', root = new THREE.Group(); root.name = 'bollards'; const profile = mooring ? [[0, 0.62], [0.2, 0.61], [0.27, 0.56], [0.29, 0.48], [0.25, 0.4], [0.17, 0.33], [0.155, 0.22], [0.18, 0.1], [0.3, 0.05], [0.34, 0.04], [0.34, 0]] : [[0, 1.0], [0.06, 0.99], [0.09, 0.95], [0.095, 0.9], [0.095, 0]];
  const parts: [THREE.BufferGeometry, THREE.Material][] = [[new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)).reverse(), 28), mooring ? steelPaint('#23272a', 0.6, { key: 'boll', h: 9 }) : steelPaint('#c99a1e', 0.35, { key: 'boll', h: 9 })]];
  if (mooring) { const b = new Builder(); for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.283; b.cyl('m', Math.cos(a) * 0.29, 0.06, Math.sin(a) * 0.29, 0.028, 0.05, 6); } parts.push([b.geometry('m'), plain('#4a3a30', 0.8, 0.4)]); } else parts.push([new THREE.CylinderGeometry(0.097, 0.097, 0.14, 24).translate(0, 0.78, 0), plain('#e8e6dc', 0.4)]);
  for (const [g, m] of parts) { const im = new THREE.InstancedMesh(g, m, o.points.length); o.points.forEach(([x, z], i) => im.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, o.y ?? 0, z))); im.castShadow = im.receiveShadow = true; im.userData = { surface: 'metal' }; im.computeBoundingSphere(); root.add(im); }
  return register({ object: root, dispose() { disposeTree(root); } });
}
export async function createQuayEdge(o: { length: number; drop?: number; rail?: boolean }): Promise<WorldPart> {
  const L = o.length, D = o.drop ?? 3, b = new Builder(), root = new THREE.Group(); root.name = 'quay-edge';
  b.box('concrete', 0, -D / 2 - 0.5, -0.4, L, D + 1, 0.8); b.box('concrete', 0, 0.11, -0.3, L, 0.24, 0.55, 0.04); b.box('steel', 0, 0.1, -0.005, L, 0.2, 0.02); if (o.rail !== false) { b.box('rail', 0, 0.035, -3.2, L, 0.07, 0.075); b.box('dark', 0, 0.006, -3.2, L, 0.012, 0.32); }
  for (let x = -L / 2 + 3; x < L / 2; x += 9) { b.cyl('rubber', x, -D * 0.42, 0.42, 0.42, 1.9, 24); b.cyl('rubber', x, -D * 0.42, 0.42, 0.2, 1.92, 16); for (const s of [1, -1]) { b.beam('rail', V(x + s * 0.3, 0.05, 0.0), V(x + s * 0.12, -D * 0.42 + 0.95, 0.42), 0.035, 0.035, 5); } }
  for (let x = -L / 2 + 7.5; x < L / 2; x += 36) ladder(b, 'yellow', x, -D - 0.4, 0.25, 0.09, false);
  root.add(b.build({ concrete: plain('#6f6c66', 0.92, 0, { macro: 0.6, streaks: 0.7 }), steel: steelPaint('#c99a1e', 0.7, { key: 'quay', h: 9 }), rail: plain('#5b4a40', 0.55, 0.6), dark: plain('#17181a', 0.9), rubber: plain('#0c0c0d', 0.85, 0, { macro: 0.4 }), yellow: steelPaint('#c99a1e', 0.5, { key: 'quay', h: 9 }) }));
  return register({ object: root, dispose() { disposeTree(root); } });
}
export interface ShipOptions { length?: number; beam?: number; freeboard?: number; color?: THREE.ColorRepresentation; name?: string; /** Container tiers on deck, 0 = none */ deckLoad?: number; bridge?: boolean; lights?: boolean; rust?: number; seed?: number }
/** Cargo ship. Long axis X (bow +X), quay side at z = -beam/2, waterline y = 0. */
export async function createShipHull(o: ShipOptions = {}): Promise<PortPart> {
  const L = o.length ?? 180, B = o.beam ?? 30, F = o.freeboard ?? 11, seed = o.seed ?? 2, rust = o.rust ?? 0.35, root = new THREE.Group(); root.name = 'ship';
  const half = (u: number, v: number) => { const s = u * 2 - 1, bow = clamp01((s - 0.52 - v * 0.1) / (0.48 - v * 0.1)), st = clamp01((-s - 0.72) / 0.28); return (B / 2) * Math.sqrt(Math.max(0, 1 - bow * bow * (0.97 + 0.03 * (1 - v)))) * (1 - 0.35 * st * st * (1.3 - v)); };
  const nu = 160, nv = 14, pos: number[] = [], uv: number[] = [], idx: number[] = [], y0 = -2.5; const deckY = (u: number) => F + 2.4 * Math.pow(clamp01((u - 0.86) / 0.06), 1) * (u > 0.86 ? 1 : 0);
  for (const s of [-1, 1]) { const base = pos.length / 3; for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { const u = i / nu, v = j / nv, y = y0 + (deckY(u) + 1.1 - y0) * v, rake = Math.max(0, (u - 0.8) / 0.2) * v * v * 7; pos.push((u - 0.5) * L + rake, y, s * Math.max(0.02, half(u, v))); uv.push(u * L, y); } for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = base + i * (nv + 1) + j, c = a + nv + 1; if (s > 0) idx.push(a, c, a + 1, c, c + 1, a + 1); else idx.push(a, a + 1, c, c, a + 1, c + 1); } }
  const hull = new THREE.BufferGeometry(); hull.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); hull.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); hull.setIndex(idx); hull.computeVertexNormals();
  const hullM = steelPaint(o.color ?? '#1f2c38', rust, { key: 'hull', h: 99, roughness: 0.5, fragment: /* glsl */ `{ float bt=smoothstep(1.55,1.6,vObj.y+0.0); diffuseColor.rgb=mix(vec3(0.19,0.035,0.022),diffuseColor.rgb,bt); float wl=smoothstep(0.02,0.0,abs(vObj.y-1.72)-0.09); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.62),wl); float slime=1.0-smoothstep(0.0,0.7+kFbm(vObj.xy*0.8)*0.8,vObj.y); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.03,0.04,0.022),slime*0.85);
      vec2 pl=vec2(vObj.x/8.0,vObj.y/2.4); vec2 pf=abs(fract(pl)-0.5); float seam=max(smoothstep(0.4965,0.4985,pf.x),smoothstep(0.488,0.495,pf.y)); diffuseColor.rgb*=1.0-0.28*seam; diffuseColor.rgb*=0.92+0.16*kHash(floor(pl)); }`,
    normalCode: '{ float dn=sin(vObj.x*2.0944)*0.012+(kFbm(vObj.xy*0.7)-0.5)*0.05; normal=normalize(normal+vec3(dn,dn*0.6,0.0)); }' }); hullM.side = THREE.DoubleSide;
  const hm = new THREE.Mesh(hull, hullM); hm.castShadow = hm.receiveShadow = true; hm.userData = { surface: 'metal' }; root.add(hm);
  const mats: Record<string, THREE.Material> = { deck: steelPaint('#5e2b22', rust, { key: 'deck', h: 999, roughness: 0.8 }), white: steelPaint('#c9cac4', rust * 0.8, { key: 'deck', h: 999 }), dark: plain('#121416', 0.6, 0.2), yellow: steelPaint('#c99a1e', rust, { key: 'deck', h: 999 }), glass: glassMaterial(), window: lampMaterial('#ffd9a0', '#0c1114'), lamp: lampMaterial('#ffedcf'), rail: steelPaint('#c9cac4', rust, { key: 'deck', h: 999 }) }, b = new Builder();
  const shape = new THREE.Shape(); for (let i = 0; i <= 80; i++) shape[i ? 'lineTo' : 'moveTo']((i / 80 - 0.5) * L, half(i / 80, 0.9)); for (let i = 80; i >= 0; i--) shape.lineTo((i / 80 - 0.5) * L, -half(i / 80, 0.9)); b.geo('deck', new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2).translate(0, F, 0));
  b.geo('deck', (() => { const s = new THREE.Shape(); for (let i = 0; i <= 20; i++) { const u = 0.86 + (0.14 * i) / 20; s[i ? 'lineTo' : 'moveTo']((u - 0.5) * L, half(u, 1)); } for (let i = 20; i >= 0; i--) { const u = 0.86 + (0.14 * i) / 20; s.lineTo((u - 0.5) * L, -half(u, 1)); } return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2).translate(0, F + 2.4, 0); })()); b.box('deck', 0.36 * L, F + 1.2, 0, 0.1, 2.4, B * 0.96);
  // Hatch coamings, rails, lashing bridges
  const bx = -L * 0.36, x0 = bx + 12, x1 = L * 0.33, bay = 13.4, bays = Math.max(1, Math.floor((x1 - x0) / bay)); for (let i = 0; i < bays; i++) { const x = x0 + (i + 0.5) * bay; b.box('deck', x, F + 0.9, 0, 12.5, 1.8, B - 5.5, 0.05); for (const s of [1, -1]) for (let k = 0; k < 8; k++) b.box('deck', x - 5.6 + k * 1.6, F + 0.8, s * (B / 2 - 2.65), 0.06, 1.6, 0.35); const lx = x + bay / 2; for (const y of [F + 1.8, F + 4.6, F + 7.2]) b.box('yellow', lx, y, 0, 0.6, 0.12, B - 1.5); for (let z = -B / 2 + 1; z <= B / 2 - 0.9; z += (B - 2) / 6) b.box('yellow', lx, F + 3.7, z, 0.35, 7.4, 0.22); }
  for (const s of [1, -1]) railing(b, 'rail', V(-L * 0.45, F + 1.1, s * (B / 2 - 0.35)), V(x1, F + 1.1, s * (B / 2 - 0.35)), 2.2);
  const glows: Glow[] = []; if (o.bridge !== false) {
    const lv = 7, fh = 2.8; for (let i = 0; i < lv; i++) { const w = i === lv - 1 ? B - 0.5 : B - 7, d = i === lv - 1 ? 7 : 10.5; b.box('white', bx, F + (i + 0.5) * fh, 0, d, fh, w, 0.05); b.box('white', bx, F + (i + 1) * fh, 0, d + 2.2, 0.12, Math.min(B, w + 3)); for (const sx of [1, -1]) railing(b, 'rail', V(bx + sx * (d / 2 + 1), F + (i + 1) * fh, -Math.min(B, w + 3) / 2), V(bx + sx * (d / 2 + 1), F + (i + 1) * fh, Math.min(B, w + 3) / 2), 2); if (i < lv - 1) { const r = rng(seed + i); for (const sx of [1, -1]) for (let z = -w / 2 + 1.5; z < w / 2 - 1; z += 2.4) b.box(r() > 0.5 ? 'window' : 'dark', bx + sx * (d / 2 + 0.01), F + (i + 0.55) * fh, z, 0.04, 0.75, 0.6); for (const sz of [1, -1]) for (let x = -d / 2 + 1.3; x < d / 2; x += 2.3) b.box(r() > 0.5 ? 'window' : 'dark', bx + x, F + (i + 0.55) * fh, sz * (w / 2 + 0.01), 0.6, 0.75, 0.04); } else for (const sx of [1, -1]) for (let z = -w / 2 + 0.9; z < w / 2; z += 1.35) b.box('dark', bx + sx * (d / 2 + 0.01), F + (i + 0.58) * fh, z, 0.04, 1.15, 1.15); }
    const top = F + lv * fh; b.beam('white', V(bx, top, 0), V(bx, top + 9, 0), 0.6, 0.6, 10); b.box('white', bx, top + 5, 0, 0.4, 0.3, 5); b.box('white', bx + 0.7, top + 7, 0, 0.25, 0.25, 3.2, 0.05); b.box('deck', bx - 12, F + 8, 0, 7, 16, 8, 0.3); b.box('dark', bx - 12, F + 16.3, 0, 6, 0.8, 7, 0.1); for (const s of [1, -1]) b.cyl('dark', bx - 12, F + 17.5, s * 1.5, 0.5, 2.2, 16);
    for (const s of [1, -1]) for (const x of [bx + 5.6, bx - 5.6]) { b.box('lamp', x, F + 4 * fh + 1.6, s * (B / 2 - 4), 0.3, 0.25, 0.4); const g = createGlow('#ffedcf', 3.2); g.object.position.set(x + Math.sign(x - bx) * 0.3, F + 4 * fh + 1.6, s * (B / 2 - 4)); root.add(g.object); glows.push(g); }
  }
  for (let i = 0; i < 4; i++) for (const s of [1, -1]) { b.cyl('dark', L * 0.39 + (i % 2) * 1.2, F + 2.9, s * (3 + (i >> 1) * 2), 0.28, 1.0, 14); b.cyl('dark', -L * 0.47 + (i % 2) * 1.2, F + 0.5, s * (6 + (i >> 1) * 3), 0.28, 1.0, 14); } b.beam('white', V(L * 0.44, F + 2.4, 0), V(L * 0.44, F + 13, 0), 0.4, 0.4, 10); b.box('dark', L * 0.4, F + 3.3, 0, 2.2, 1.6, 4.4, 0.2);
  root.add(b.build(mats));
  const nameT = (() => { const c = document.createElement('canvas'); c.width = 1024; c.height = 128; const g = c.getContext('2d')!; g.fillStyle = '#dcdcd6'; g.font = '700 104px "Arial Narrow",Arial'; g.textBaseline = 'middle'; g.fillText(o.name ?? 'HALDEN TRADER', 8, 68, 1000); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const nm = decal(nameT, 16, 2, [0, 0, 1, 1]); nm.position.set(L * 0.2, F - 1.2, -B / 2 - 0.02); nm.rotation.y = Math.PI; root.add(nm);
  let cargo: StackPart | null = null; const tiers = o.deckLoad ?? 3; if (tiers > 0) { const r = rng(seed * 77), items: StackItem[] = []; const across = Math.floor((B - 1.2) / (CW + 0.06)); for (let i = 0; i < bays; i++) { const top = Math.max(1, tiers - Math.floor(r() * 2)); for (let j = 0; j < across; j++) { const n = Math.max(0, top - (r() > 0.75 ? 1 : 0)); for (let t = 0; t < n; t++) items.push({ x: x0 + (i + 0.5) * bay, y: F + 1.85 + t * CH, z: (j - (across - 1) / 2) * (CW + 0.06), yaw: Math.PI / 2 }); } } cargo = await createContainerStack({ items, rust, seed }); root.add(cargo.object); }
  const part: PortPart = register({ object: root, setLights(v) { (mats.window as THREE.MeshStandardMaterial).emissiveIntensity = v * 2.2; (mats.lamp as THREE.MeshStandardMaterial).emissiveIntensity = v * 30; glows.forEach((g) => g.set(v * 1.3)); }, update(_dt, _t, c) { glows.forEach((g) => g.update(c)); }, dispose() { cargo?.dispose(); disposeTree(root); } });
  part.setLights(o.lights ? 1 : 0); return part;
}
export type { Rng };
