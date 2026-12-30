/** The kit's own trees: real branch scans rendered to cards, assembled on generated trunks. About 9k / 2.5k / 700 triangles plus a baked impostor. */
import * as THREE from 'three';
import { kit, lerp, rng, type Rng } from './core';
import { loadTexture, loadTextureSet } from './loaders';
import { patchSurface, type SurfaceOptions } from './materials';
import type { ScatterPrimitive, ScatterSource } from './scatter';

export const TREE_KEYS = ['fir_a', 'fir_b', 'fir_young', 'pine_a', 'pine_b', 'pine_young', 'oak_a', 'oak_b', 'birch_a', 'poplar_a', 'bush_a', 'dead_a'] as const;
/** fir_* spruce shape, pine_* tall bare trunk with a high crown, oak/birch/poplar broadleaf, bush_a hedge shrub, dead_a bare branches */
export type TreeKey = (typeof TREE_KEYS)[number];

/** Wind sway, leaf flutter, soft crown normals and light shining through leaves. `height` = metres over which the sway builds up. */
export function foliageOptions(height: number, leaves = true, extra: SurfaceOptions = {}): SurfaceOptions {
  return {
    macro: 0, key: `foliage${leaves ? 1 : 0}`, uniforms: { fH: { value: height } }, vertexPars: 'uniform float fH; varying float vFTint;',
    vertexBegin: /* glsl */ `{ vec3 wl=kitWind; vec2 ip=vec2(0.0);
      #ifdef USE_INSTANCING
        mat3 im=mat3(instanceMatrix); wl=transpose(im)*kitWind/max(dot(im[0],im[0]),1e-4); ip=instanceMatrix[3].xz;
      #endif
      vFTint=fract(sin(dot(ip,vec2(12.9898,78.233)))*43758.5453);
      float sp=length(kitWind), ph=ip.x*0.13+ip.y*0.17; float b=pow(clamp(transformed.y/fH,0.0,1.5),1.7);
      float g=0.55+0.45*sin(kitTime*(0.9+vFTint*0.5)-ph*1.7)+0.18*sin(kitTime*2.3+ph*5.0);
      transformed+=wl*b*g*0.0045*fH*min(1.0,6.0/max(sp,0.1)); transformed.y-=b*g*sp*0.0006*fH;
      ${leaves ? 'float fl=sin(kitTime*(5.0+vFTint*2.0)+dot(position,vec3(2.1,3.7,2.9)))*sin(kitTime*3.1+position.y*2.0+position.x*3.0); transformed+=normal*fl*0.006*min(sp,9.0)*clamp(length(position.xz),0.1,1.5);' : ''} }`,
    fragmentPars: 'varying float vFTint;',
    fragment: leaves ? 'diffuseColor.rgb*=mix(vec3(0.80,0.86,0.82),vec3(1.16,1.08,0.92),vFTint)*(0.86+0.28*kFbm(kPos.xy*0.7+kPos.z*0.5));' : '',
    normalCode: leaves ? 'normal=normalize(mix(normalize(vNormal),normal*(gl_FrontFacing?1.0:-1.0),0.3));' : '',
    lightCode: leaves ? /* glsl */ `
      #if NUM_DIR_LIGHTS > 0
      { float bk=max(dot(geometryViewDir,-directLight.direction),0.0); float wrap=clamp(0.45-dot(normal,directLight.direction)*0.6,0.0,1.0);
        reflectedLight.directDiffuse+=directLight.color*diffuseColor.rgb*vec3(1.15,1.12,0.55)*RECIPROCAL_PI*wrap*(0.28+0.9*bk*bk*bk); }
      #endif` : '',
    ...extra,
  };
}

class Builder {
  p: number[] = []; n: number[] = []; u: number[] = []; c: number[] = []; i: number[] = [];
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, ao: number): number { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.u.push(u, v); this.c.push(ao, ao, ao); return this.p.length / 3 - 1; }
  geometry(): THREE.BufferGeometry { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setIndex(this.i); g.computeBoundingBox(); g.computeBoundingSphere(); return g; }
}
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
/** Tapered tube along points */
function limb(b: Builder, pts: THREE.Vector3[], radii: number[], sides: number, ao = 1, flare = 0): void {
  const t = new THREE.Vector3(), s = new THREE.Vector3(), w = new THREE.Vector3(); let len = 0; const start = b.p.length / 3;
  pts.forEach((p, k) => {
    t.copy(pts[Math.min(k + 1, pts.length - 1)]).sub(pts[Math.max(0, k - 1)]).normalize(); s.crossVectors(Math.abs(t.y) > 0.9 ? X : Y, t).normalize(); w.crossVectors(t, s); if (k) len += p.distanceTo(pts[k - 1]);
    for (let j = 0; j <= sides; j++) { const a = (j / sides) * Math.PI * 2, r = radii[k] * (1 + (k === 0 ? flare * (0.6 + 0.4 * Math.sin(a * 5 + 1)) : 0)), nx = s.x * Math.cos(a) + w.x * Math.sin(a), ny = s.y * Math.cos(a) + w.y * Math.sin(a), nz = s.z * Math.cos(a) + w.z * Math.sin(a); b.vert(p.x + nx * r, p.y + ny * r, p.z + nz * r, nx, ny, nz, (j / sides) * Math.max(1, Math.round(radii[0] * 6.28 / 0.6)) , len, ao); }
  });
  const W = sides + 1; for (let k = 0; k < pts.length - 1; k++) for (let j = 0; j < sides; j++) { const a = start + k * W + j, c = a + W; b.i.push(a, c, a + 1, a + 1, c, c + 1); }
}
interface CardOptions { cell: number; cells: number; length: number; width: number; roll: number; droop: number; segments: number; centre: THREE.Vector3; ao0: number; ao1: number; up: number }
/** Bent branch card growing from `from` along `dir`. Texture v runs from the base (0) to the tip (1). */
function card(b: Builder, from: THREE.Vector3, dir: THREE.Vector3, o: CardOptions): void {
  const side = new THREE.Vector3().crossVectors(dir, Y); if (side.lengthSq() < 1e-3) side.set(1, 0, 0); side.normalize().applyAxisAngle(dir, o.roll);
  const p = from.clone(), d = dir.clone(), start = b.p.length / 3, n = new THREE.Vector3(), q = new THREE.Vector3(), step = o.length / o.segments, face = new THREE.Vector3();
  for (let k = 0; k <= o.segments; k++) {
    const v = k / o.segments; face.crossVectors(side, d);
    for (const e of [-1, 1]) { q.copy(p).addScaledVector(side, (e * o.width) / 2); n.copy(q).sub(o.centre); n.y *= 0.6; n.normalize().multiplyScalar(0.8).addScaledVector(Y, o.up).addScaledVector(face, Math.sign(face.y || 1) * 0.35).normalize(); b.vert(q.x, q.y, q.z, n.x, n.y, n.z, (o.cell + 0.5 + e * 0.49) / o.cells, 0.012 + v * 0.976, lerp(o.ao0, o.ao1, v)); }
    p.addScaledVector(d, step); d.y -= o.droop / o.segments; d.normalize();
  }
  for (let k = 0; k < o.segments; k++) { const a = start + k * 2; b.i.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
}
const dirOf = (yaw: number, pitch: number) => new THREE.Vector3(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));

interface Spec { height: number; lods: { wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry | null }[]; radius: number }
function conifer(r0: number, height: number, kind: 'fir' | 'pine'): Spec {
  const lods = [0, 1, 2].map((lod) => {
    const r: Rng = rng(r0), w = new Builder(), l = new Builder(), pine = kind === 'pine', R = height * (pine ? 0.0125 : 0.0145), sides = [9, 6, 4][lod], rings = [9, 5, 3][lod];
    const lean = [(r() - 0.5) * 0.03, (r() - 0.5) * 0.03], bow = (r() - 0.5) * height * (pine ? 0.035 : 0.008), at = (t: number) => new THREE.Vector3(lean[0] * height * t + bow * Math.sin(t * 3), height * t, lean[1] * height * t + bow * 0.6 * Math.sin(t * 4 + 1));
    limb(w, Array.from({ length: rings + 1 }, (_, i) => at(i / rings).add(new THREE.Vector3(0, i ? 0 : -0.3, 0))), Array.from({ length: rings + 1 }, (_, i) => Math.max(0.012, R * Math.pow(1 - i / rings, pine ? 0.7 : 0.85))), sides, 0.85, 0.35);
    const t0 = pine ? 0.5 + r() * 0.08 : 0.07, whorls = Math.round(height * (pine ? 1.15 : 2.3)), rmax = pine ? height * 0.17 : height * 0.175;
    for (let k = 0; k < whorls; k++) {
      const f = (k + r() * 0.6) / whorls, t = t0 + (0.985 - t0) * f, count = pine ? 3 + Math.floor(r() * 2) : 5 + Math.floor(r() * 2), a0 = r() * 7, base = at(t);
      const env = pine ? Math.pow(Math.sin(Math.PI * Math.min(1, 0.18 + f * 0.86)), 0.7) : Math.pow(1 - f, 0.82) * (f < 0.06 ? 0.75 : 1) + 0.035;
      for (let j = 0; j < count; j++) {
        const keep = lod === 0 ? 1 : lod === 1 ? 0.62 : 0.34; const roll = r(), L = rmax * env * (0.72 + r() * 0.45), yaw = a0 + (j / count) * Math.PI * 2 + (r() - 0.5) * 0.6, pitch = pine ? lerp(-0.05, 0.9, f) + (r() - 0.5) * 0.35 : lerp(-0.22, 0.75, Math.pow(f, 1.6)) + (r() - 0.5) * 0.16, rc = Math.floor(r() * 3), r5 = r(), r6 = r();
        if (roll > keep) continue; const grow = lod === 0 ? 1 : lod === 1 ? 1.16 : 1.42, d = dirOf(yaw, pitch), centre = base.clone().add(new THREE.Vector3(0, -L * 0.25, 0));
        if (pine) {
          const bl = L * 0.75; if (lod < 2 && bl > 0.5) { const e = base.clone().addScaledVector(d, bl); limb(w, [base, base.clone().addScaledVector(d, bl * 0.5).add(new THREE.Vector3(0, -bl * 0.04, 0)), e], [R * 0.24 * (1 - f * 0.6), R * 0.13, 0.008], lod ? 3 : 5, 0.7); }
          const tufts = lod === 0 ? 4 : lod === 1 ? 2 : 1; for (let q = 0; q < tufts; q++) { const s = lod === 2 ? 0.55 : 0.4 + (q / tufts) * 0.6, o = base.clone().addScaledVector(d, bl * s), tl = Math.max(0.9, L * 0.62) * (0.8 + r5 * 0.4) * grow, dd = dirOf(yaw + (q % 2 ? 1 : -1) * (0.35 + r6 * 0.5) * (q ? 1 : 0), pitch + 0.25);
            for (let c = 0; c < (lod === 2 ? 1 : 2); c++) card(l, o, dd, { cell: (rc + q + c) % 3, cells: 3, length: tl, width: tl * 0.62, roll: c * 1.45 + r6 * 0.6, droop: 0.12, segments: lod ? 1 : 2, centre, ao0: 0.45, ao1: 1.05, up: 0.55 }); }
        } else {
          const cl = Math.max(0.5, L) * grow, wd = cl * (0.5 + 0.12 * r5);
          card(l, base, d, { cell: rc, cells: 3, length: cl, width: wd, roll: (r6 - 0.5) * 0.4, droop: 0.42 - pitch * 0.35, segments: lod === 0 ? 4 : lod === 1 ? 2 : 1, centre, ao0: 0.22, ao1: 1.05, up: 0.55 });
          if (lod < 2) card(l, base, d, { cell: (rc + 1) % 3, cells: 3, length: cl * 0.94, width: wd * 0.8, roll: 1.15 + r6 * 0.7, droop: 0.42 - pitch * 0.35, segments: lod === 0 ? 3 : 1, centre, ao0: 0.2, ao1: 0.95, up: 0.45 });
          if (lod === 0 && L > 1.4) for (const e of [-1, 1]) card(l, base.clone().addScaledVector(d, L * 0.4).add(new THREE.Vector3(0, -L * 0.03, 0)), dirOf(yaw + e * (0.62 + r5 * 0.25), pitch - 0.12), { cell: (rc + 2) % 3, cells: 3, length: L * 0.52, width: L * 0.32, roll: e * 0.35, droop: 0.5, segments: 2, centre, ao0: 0.35, ao1: 1, up: 0.5 });
        }
      }
    }
    if (!pine) card(l, at(0.95), Y.clone(), { cell: 0, cells: 3, length: height * 0.06, width: height * 0.03, roll: 0, droop: 0, segments: 1, centre: at(0.9), ao0: 0.8, ao1: 1, up: 0.5 });
    return { wood: w.geometry(), leaf: l.geometry() };
  });
  return { height, lods, radius: height * 0.014 };
}
interface Broad { height: number; trunk: number; spread: number; crownFrom: number; radius: number; card: number; leaves: number; upright: number; bare?: boolean }
function broadleaf(seed: number, o: Broad): Spec {
  const lods = [0, 1, 2].map((lod) => {
    const r = rng(seed), w = new Builder(), l = new Builder(), H = o.height, cc = new THREE.Vector3(0, H * (o.crownFrom + 1) * 0.5, 0), tips: { p: THREE.Vector3; d: THREE.Vector3 }[] = [];
    const grow = (from: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, depth: number) => {
      const seg = depth === 0 ? 5 : 3, pts = [from.clone()], d = dir.clone(); for (let i = 0; i < seg; i++) { d.x += (r() - 0.5) * 0.28; d.z += (r() - 0.5) * 0.28; d.y += depth ? 0.07 * o.upright : 0; d.normalize(); pts.push(pts[i].clone().addScaledVector(d, len / seg)); }
      const end = depth >= 3 ? 0.006 : rad * 0.55; if (depth <= [4, 2, 1][lod]) limb(w, pts, pts.map((_, i) => lerp(rad, end, i / seg)), Math.max(3, [9, 6, 4][lod] - depth * 2), depth ? 0.75 : 0.9, depth ? 0 : 0.4);
      if (depth >= 2) tips.push({ p: pts[seg], d: d.clone() }, { p: pts[Math.ceil(seg / 2)], d: d.clone() });
      if (depth >= (o.bare ? 4 : 3)) return;
      const kids = depth === 0 ? 7 : 3 + Math.floor(r() * 2);
      for (let k = 0; k < kids; k++) { const f = depth === 0 ? lerp(o.crownFrom * 0.9, 1, k / (kids - 1)) : lerp(0.35, 1, (k + 0.5) / kids), i = Math.min(seg - 1, Math.floor(f * seg)), p = pts[i].clone().lerp(pts[i + 1], f * seg - i); const yaw = k * 2.4 + r() * 1.2, open = (depth === 0 ? lerp(1.15, 0.35, k / kids) : 0.75) * (1.25 - o.upright * 0.6); const axis = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw)); const nd = d.clone().applyAxisAngle(axis, open).normalize(); grow(p, nd, depth === 0 ? o.spread * (0.75 + r() * 0.4) : len * (0.52 + r() * 0.2), rad * (depth === 0 ? 0.42 : 0.5), depth + 1); }
    };
    grow(new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0, 1, 0), H * 0.72, o.radius, 0);
    if (!o.bare) { const per = [o.leaves, Math.ceil(o.leaves * 0.5), 1][lod], keep = [1, 0.62, 0.42][lod], g = [1, 1.35, 1.9][lod];
      for (const t of tips) for (let k = 0; k < per; k++) { const roll = r(), yaw = r() * 6.28, pitch = (r() - 0.35) * 1.3, s = (0.75 + r() * 0.5) * o.card, c = Math.floor(r() * 3), rr = r(); if (roll > keep) continue; const out = t.p.clone().sub(cc); const depth = Math.min(1, out.length() / (o.spread * 1.15)); const d = dirOf(yaw, pitch).addScaledVector(t.d, 0.5).normalize();
        card(l, t.p.clone().addScaledVector(d, -s * 0.25), d, { cell: c, cells: 3, length: s * g, width: s * g, roll: rr * 3.14, droop: 0.35, segments: lod ? 1 : 2, centre: cc, ao0: lerp(0.35, 0.8, depth), ao1: lerp(0.5, 1.08, depth), up: 0.35 }); } }
    return { wood: w.geometry(), leaf: o.bare ? null : l.geometry() };
  });
  return { height: o.height, lods, radius: o.radius };
}
const SPECS: Record<TreeKey, () => { spec: Spec; card: string | null; bark: string; leafTint: string }> = {
  fir_a: () => ({ spec: conifer(11, 21, 'fir'), card: 'fir', bark: 'fir', leafTint: '#c9d2c4' }), fir_b: () => ({ spec: conifer(29, 15.5, 'fir'), card: 'fir', bark: 'fir', leafTint: '#d2d6c0' }), fir_young: () => ({ spec: conifer(41, 5.2, 'fir'), card: 'fir', bark: 'fir', leafTint: '#dfe6cf' }),
  pine_a: () => ({ spec: conifer(7, 22, 'pine'), card: 'pine', bark: 'pine', leafTint: '#cfd3bd' }), pine_b: () => ({ spec: conifer(19, 16, 'pine'), card: 'pine', bark: 'pine', leafTint: '#d6d6bd' }), pine_young: () => ({ spec: conifer(23, 4.4, 'fir'), card: 'pine', bark: 'pine', leafTint: '#dfe0c6' }),
  oak_a: () => ({ spec: broadleaf(5, { height: 13, trunk: 0.35, spread: 5.4, crownFrom: 0.38, radius: 0.36, card: 1.5, leaves: 5, upright: 0.25 }), card: 'leaf', bark: 'fir', leafTint: '#c3cba0' }), oak_b: () => ({ spec: broadleaf(17, { height: 10, trunk: 0.35, spread: 4.4, crownFrom: 0.34, radius: 0.27, card: 1.4, leaves: 5, upright: 0.3 }), card: 'leaf', bark: 'fir', leafTint: '#d0d09a' }),
  birch_a: () => ({ spec: broadleaf(31, { height: 14, trunk: 0.4, spread: 3, crownFrom: 0.36, radius: 0.14, card: 1.05, leaves: 4, upright: 0.75 }), card: 'leaf', bark: 'birch', leafTint: '#dfe2a0' }), poplar_a: () => ({ spec: broadleaf(37, { height: 19, trunk: 0.2, spread: 3.2, crownFrom: 0.14, radius: 0.26, card: 1.25, leaves: 5, upright: 1.35 }), card: 'leaf', bark: 'fir', leafTint: '#b9c692' }),
  bush_a: () => ({ spec: broadleaf(43, { height: 2.4, trunk: 0.1, spread: 1.25, crownFrom: 0.05, radius: 0.04, card: 0.62, leaves: 4, upright: 0.4 }), card: 'leaf', bark: 'fir', leafTint: '#c0c795' }), dead_a: () => ({ spec: broadleaf(47, { height: 9, trunk: 0.3, spread: 3.6, crownFrom: 0.35, radius: 0.2, card: 1, leaves: 0, upright: 0.6, bare: true }), card: null, bark: 'fir', leafTint: '#ffffff' }),
};
const barks = new Map<string, Promise<THREE.MeshStandardMaterial>>(), leaves = new Map<string, Promise<THREE.MeshStandardMaterial>>();
const memo = <T,>(m: Map<string, Promise<T>>, k: string, f: () => Promise<T>) => { let p = m.get(k); if (!p) m.set(k, (p = f())); return p; };
export async function buildTree(key: TreeKey): Promise<ScatterSource> {
  const s = SPECS[key](), H = s.spec.height;
  const bark = await memo(barks, `${s.bark}|${H}`, async () => { const u = `${kit.base}/textures/bark_${s.bark === 'birch' ? 'fir' : s.bark}`; const [map, normalMap] = await Promise.all([loadTexture(`${u}_d.webp`, true), loadTexture(`${u}_n.webp`, false)]); const m = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.95, vertexColors: true, color: s.bark === 'birch' ? '#ffffff' : '#c8c0b8' }); return patchSurface(m, foliageOptions(H, false, s.bark === 'birch' ? { key: 'birch', fragment: 'diffuseColor.rgb=mix(vec3(0.62,0.6,0.55),vec3(0.05,0.045,0.04),smoothstep(0.52,0.62,kNoise(vec2(kPos.x*3.0+kPos.z*3.0,kPos.y*11.0))*0.6+kNoise(kPos.xy*vec2(6.0,2.0))*0.45));' } : {})); });
  const leaf = s.card ? await memo(leaves, `${s.card}|${H}|${s.leafTint}`, async () => { const u = `${kit.base}/textures/card_${s.card}`; const [map, normalMap] = await Promise.all([loadTexture(`${u}_d.webp`, true), loadTexture(`${u}_n.webp`, false)]); map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping; const m = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.72, alphaTest: 0.38, side: THREE.DoubleSide, vertexColors: true, color: s.leafTint }); m.name = `leaf:${s.card}`; return patchSurface(m, foliageOptions(H, true)); }) : null;
  const lods = s.spec.lods.map((l) => [{ geometry: l.wood, material: bark }, ...(l.leaf && leaf ? [{ geometry: l.leaf, material: leaf }] : [])] as ScatterPrimitive[]);
  const box = new THREE.Box3(); for (const p of lods[0]) box.union(p.geometry.boundingBox!);
  return { key, surface: 'foliage', size: box.getSize(new THREE.Vector3()), lods, switchAt: [0.55, 0.2, 0.075], trunk: { radius: s.spec.radius, height: H * 0.7 } };
}
void loadTextureSet;
