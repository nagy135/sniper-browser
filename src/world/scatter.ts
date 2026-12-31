/** Instanced placement with LOD by projected size, culling, shadow/collision proxies and far impostors. */
import * as THREE from 'three';
import type { SurfaceKind } from '../core/types';
import { kit, register, rng, type WorldPart } from './core';
import { loadModel, type ModelAsset, type ModelKey } from './loaders';
import { MODEL_INFO } from './manifest';
import { buildTree, TREE_KEYS, type TreeKey } from './trees';
import { bakeImpostor, type Impostor } from './impostor';

export type ScatterModel = ModelKey | TreeKey;
export interface ScatterPrimitive { geometry: THREE.BufferGeometry; material: THREE.Material }
/** What scatter draws: LOD chain plus optional far impostor and simple trunk for collision */
export interface ScatterSource {
  key: string; surface: SurfaceKind; size: THREE.Vector3;
  lods: ScatterPrimitive[][];
  /** Projected height in screen heights below which the next LOD is used */
  switchAt: number[];
  impostor?: Impostor;
  trunk?: { radius: number; height: number };
}
export interface ScatterPoint { x: number; z: number; y?: number; yaw?: number; scale?: number }
export interface ScatterOptions {
  model: ScatterModel | ScatterModel[];
  /** Restrict multi-part models (rock sets, plant sets) to these part names */
  parts?: string[];
  ground: (x: number, z: number) => number;
  /** Explicit placement … */
  points?: ScatterPoint[];
  /** … or random placement in a circle, rectangle or polygon */
  area?: { x: number; z: number; radius: number; inner?: number } | { x: number; z: number; width: number; depth: number } | { polygon: [number, number][] };
  count?: number;
  /** Minimum distance between instances, metres */
  spacing?: number;
  scale?: [number, number] | number;
  /** Allowed ground slope in degrees */
  slope?: [number, number];
  height?: [number, number];
  /** 0–1 probability at a point: clearings, paths, clusters */
  mask?: (x: number, z: number) => number;
  /** 0 upright … 1 aligned to the ground normal */
  align?: number;
  /** Push into the ground, as a fraction of the height */
  sink?: number;
  seed?: number;
  castShadow?: boolean; collide?: boolean;
  /** Multiply the LOD switch sizes: 2 = keep detail longer */
  detail?: number;
}
export interface Scatter extends WorldPart { object: THREE.Group; points: { x: number; y: number; z: number; scale: number; yaw: number }[]; count: number }

const sources = new Map<string, Promise<ScatterSource[]>>();
function modelSources(asset: ModelAsset): ScatterSource[] {
  const split = asset.parts.length > 1 && (asset.surface === 'rock' || asset.surface === 'foliage');
  const list = split ? asset.parts : [null];
  const foliage = MODEL_INFO[asset.key].surface === 'foliage';
  return list.map((part) => {
    const lods = asset.lods.map((l) => l.filter((p) => !part || p.part === part).map((p) => ({ geometry: p.geometry, material: p.material as THREE.Material }))).filter((l) => l.length > 0);
    const box = new THREE.Box3(); for (const p of lods[0]) box.union(p.geometry.boundingBox!);
    const size = box.getSize(new THREE.Vector3()), tall = foliage && size.y > 1.6;
    return { key: `${asset.key}/${part ?? ''}`, surface: asset.surface, size, lods, switchAt: foliage ? [0.5, 0.17, 0.05] : [0.3, 0.02], trunk: tall ? { radius: Math.min(0.25, size.y * 0.022), height: size.y * 0.5 } : undefined };
  });
}
export function scatterSources(model: ScatterModel): Promise<ScatterSource[]> {
  let p = sources.get(model);
  if (!p) { p = (TREE_KEYS as readonly string[]).includes(model) ? buildTree(model as TreeKey).then((s) => [s]) : loadModel(model as ModelKey).then(modelSources); sources.set(model, p); p.catch(() => sources.delete(model)); }
  return p;
}
const inPolygon = (poly: [number, number][], x: number, z: number) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i], [xj, zj] = poly[j]; if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; } return c; };

export async function scatter(o: ScatterOptions): Promise<Scatter> {
  const all = (await Promise.all((Array.isArray(o.model) ? o.model : [o.model]).map(scatterSources))).flat().filter((s) => !o.parts || o.parts.includes(s.key.split('/')[1]));
  if (!all.length) throw new Error('scatter: no matching parts');
  for (const s of all) if (!s.impostor && s.size.y > 1.6 && s.surface === 'foliage' && kit.renderer) s.impostor = bakeImpostor(kit.renderer, s);
  const r = rng(o.seed ?? 1), [s0, s1] = typeof o.scale === 'number' ? [o.scale, o.scale] : o.scale ?? [0.85, 1.2];
  const points: Scatter['points'] = [], buckets: THREE.Matrix4[][] = all.map(() => []);
  const n = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), qa = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3();
  const normal = (x: number, z: number) => n.set(o.ground(x - 0.5, z) - o.ground(x + 0.5, z), 1, o.ground(x, z - 0.5) - o.ground(x, z + 0.5)).normalize();
  const place = (x: number, z: number, y: number | undefined, yaw: number, scale: number) => {
    const i = Math.floor(r() * all.length) % all.length, src = all[i]; normal(x, z);
    q.setFromAxisAngle(up, yaw); if (o.align) { qa.setFromUnitVectors(up, n); q.premultiply(new THREE.Quaternion().slerp(qa, o.align)); }
    const gy = (y ?? o.ground(x, z)) - (o.sink ?? 0.02) * src.size.y * scale;
    buckets[i].push(new THREE.Matrix4().compose(pos.set(x, gy, z), q, sc.setScalar(scale))); points.push({ x, y: gy, z, scale, yaw });
  };
  if (o.points) for (const p of o.points) place(p.x, p.z, p.y, p.yaw ?? r() * Math.PI * 2, p.scale ?? s0 + (s1 - s0) * r());
  if (o.area && o.count) {
    const a = o.area, grid = new Map<string, [number, number][]>(), gap = o.spacing ?? 0; let bx = 0, bz = 0, bw = 0, bd = 0;
    if ('polygon' in a) { const xs = a.polygon.map((p) => p[0]), zs = a.polygon.map((p) => p[1]); bx = Math.min(...xs); bz = Math.min(...zs); bw = Math.max(...xs) - bx; bd = Math.max(...zs) - bz; }
    for (let tries = 0, made = 0; made < o.count && tries < o.count * 30; tries++) {
      let x: number, z: number;
      if ('radius' in a) { const i2 = (a.inner ?? 0) ** 2, rad = Math.sqrt(i2 + r() * (a.radius ** 2 - i2)), t = r() * Math.PI * 2; x = a.x + Math.cos(t) * rad; z = a.z + Math.sin(t) * rad; }
      else if ('polygon' in a) { x = bx + r() * bw; z = bz + r() * bd; if (!inPolygon(a.polygon, x, z)) continue; }
      else { x = a.x + (r() - 0.5) * a.width; z = a.z + (r() - 0.5) * a.depth; }
      if (o.mask && r() > o.mask(x, z)) continue;
      if (o.slope) { const d = THREE.MathUtils.radToDeg(Math.acos(normal(x, z).y)); if (d < o.slope[0] || d > o.slope[1]) continue; }
      if (o.height) { const h = o.ground(x, z); if (h < o.height[0] || h > o.height[1]) continue; }
      if (gap > 0) { const gx = Math.floor(x / gap), gz = Math.floor(z / gap); let ok = true; for (let i = -1; i <= 1 && ok; i++) for (let j = -1; j <= 1 && ok; j++) for (const p of grid.get(`${gx + i},${gz + j}`) ?? []) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < gap * gap) { ok = false; break; } if (!ok) continue; const k = `${gx},${gz}`; const l = grid.get(k); if (l) l.push([x, z]); else grid.set(k, [[x, z]]); }
      place(x, z, undefined, r() * Math.PI * 2, s0 + (s1 - s0) * r()); made++;
    }
  }

  const group = new THREE.Group(); group.name = 'scatter'; const owned: { dispose(): void }[] = [];
  interface Batch { matrices: Float32Array; count: number; height: number; radius: number; levels: { meshes: THREE.InstancedMesh[]; n: number }[]; switchAt: number[] }
  const batches: Batch[] = [];
  all.forEach((src, si) => {
    const list = buckets[si]; if (!list.length) return;
    const matrices = new Float32Array(list.length * 16); list.forEach((m, i) => m.toArray(matrices, i * 16));
    const box = new THREE.Box3(), tmp = new THREE.Box3(), base = new THREE.Box3(new THREE.Vector3(-src.size.x / 2, 0, -src.size.z / 2), new THREE.Vector3(src.size.x / 2, src.size.y, src.size.z / 2)).expandByScalar(0.2);
    for (const m of list) box.union(tmp.copy(base).applyMatrix4(m));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const make = (p: ScatterPrimitive, full: boolean) => {
      const mesh = new THREE.InstancedMesh(p.geometry, p.material, list.length); if (full) mesh.instanceMatrix.array.set(matrices); else mesh.count = 0;
      mesh.instanceMatrix.setUsage(full ? THREE.StaticDrawUsage : THREE.DynamicDrawUsage); mesh.boundingSphere = sphere.clone(); mesh.boundingBox = box.clone(); mesh.userData.surface = src.surface; mesh.name = src.key; group.add(mesh); owned.push(mesh); return mesh;
    };
    const levels = src.lods.map((l) => ({ n: 0, meshes: l.map((p) => { const m = make(p, false); m.receiveShadow = true; m.frustumCulled = false; Object.assign(m.userData, { noCollide: true, bulletproof: false }); return m; }) }));
    if (src.impostor) { const m = make(src.impostor, false); m.receiveShadow = true; m.frustumCulled = false; Object.assign(m.userData, { noCollide: true, bulletproof: false }); levels.push({ n: 0, meshes: [m] }); }
    // proxy: every instance at a middle LOD, only visible to shadow maps and to bullet raycasts
    const leafy = src.surface === 'foliage', trisOf = (l: ScatterPrimitive[]) => l.reduce((t, p) => t + (p.geometry.index?.count ?? p.geometry.attributes.position.count) / 3, 0);
    // large groups get a lighter proxy: it is drawn in full into every shadow map
    let level = Math.min(src.lods.length - 1, 1); while (level < src.lods.length - 1 && trisOf(src.lods[level]) * list.length > 60000) level++;
    const pl = src.lods[level];
    if (o.castShadow !== false || (o.collide !== false && !leafy)) for (const p of pl) {
      const m = make(p, true); m.castShadow = o.castShadow !== false; m.receiveShadow = false; const total = list.length;
      m.onBeforeRender = () => { m.count = 0; }; m.onAfterRender = () => { m.count = total; }; m.renderOrder = -900;
      if (leafy || o.collide === false) Object.assign(m.userData, { noCollide: true, bulletproof: false });
    }
    if (src.trunk && o.collide !== false) {
      const g = new THREE.CylinderGeometry(src.trunk.radius * 0.7, src.trunk.radius * 1.15, src.trunk.height, 7, 1, true); g.translate(0, src.trunk.height / 2, 0);
      const mat = new THREE.MeshBasicMaterial({ visible: false }); const m = make({ geometry: g, material: mat }, true); m.userData.surface = 'wood'; m.castShadow = false; owned.push(g, mat);
    }
    batches.push({ matrices, count: list.length, height: Math.max(src.size.y, src.size.x * 0.6), radius: Math.hypot(src.size.x, src.size.y, src.size.z) / 2, levels, switchAt: src.switchAt });
  });

  const last = { p: new THREE.Vector3(1e9, 0, 0), d: new THREE.Vector3(), fov: 0 }, cp = new THREE.Vector3(), cd = new THREE.Vector3();
  const detail = (o.detail ?? 1) * (kit.quality === 'low' ? 0.5 : kit.quality === 'medium' ? 0.75 : kit.quality === 'ultra' ? 1.5 : 1);
  return register({
    object: group, points, count: points.length,
    update(_dt: number, _t: number, camera: THREE.Camera) {
      const cam = camera as THREE.PerspectiveCamera; cam.getWorldPosition(cp); cam.getWorldDirection(cd);
      if (cp.distanceToSquared(last.p) < 0.04 && cd.dot(last.d) > 0.9999985 - 1e-5 * Math.min(1, cam.fov / 20) && Math.abs(cam.fov - last.fov) < last.fov * 0.02) return;
      last.p.copy(cp); last.d.copy(cd); last.fov = cam.fov;
      const tan = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2), half = Math.atan(tan * Math.hypot(1, cam.aspect || 1.78)) + 0.01, tanWide = Math.max(tan, 0.5), wide = Math.max(half + 0.1, 1.0);
      for (const b of batches) {
        for (const l of b.levels) l.n = 0;
        for (let i = 0; i < b.count; i++) {
          const k = i * 16, m = b.matrices, s = Math.hypot(m[k], m[k + 1], m[k + 2]), h = b.height * s, rad = b.radius * s;
          const dx = m[k + 12] - cp.x, dy = m[k + 13] + h * 0.5 - cp.y, dz = m[k + 14] - cp.z, d = Math.max(0.01, Math.hypot(dx, dy, dz));
          const ang = Math.acos(Math.min(1, Math.max(-1, (dx * cd.x + dy * cd.y + dz * cd.z) / d))) - (d > rad ? Math.asin(rad / d) : Math.PI);
          if (ang > wide) continue;
          const size = (h / (2 * d * (ang < half ? tan : tanWide))) * detail; let lod = 0; while (lod < b.levels.length - 1 && size < (b.switchAt[lod] ?? 0)) lod++;
          if (size < 0.0015) continue;
          const L = b.levels[lod]; for (const mesh of L.meshes) { const arr = mesh.instanceMatrix.array as Float32Array; for (let c = 0; c < 16; c++) arr[L.n * 16 + c] = m[k + c]; } L.n++;
        }
        for (const l of b.levels) for (const mesh of l.meshes) { mesh.count = l.n; mesh.visible = l.n > 0; if (l.n) { mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, l.n * 16); mesh.instanceMatrix.needsUpdate = true; } }
      }
    },
    dispose() { for (const x of owned) x.dispose(); },
  });
}
