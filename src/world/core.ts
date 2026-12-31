/** Shared state of the world kit: renderer limits, global uniforms, part registry, noise helpers. */
import * as THREE from 'three';
import type { Quality, SurfaceKind } from '../core/types';

/** Anything the kit creates: add `object` to the scene, `update` runs through `updateWorld`. */
export interface WorldPart {
  object: THREE.Object3D;
  update?(dt: number, time: number, camera: THREE.Camera, wind: THREE.Vector3): void;
  dispose(): void;
}

export const kit = {
  renderer: null as THREE.WebGLRenderer | null,
  quality: 'high' as Quality,
  base: `${import.meta.env.BASE_URL}assets`,
  anisotropy: 8,
};

/** Uniforms shared by reference with every kit material. */
export const worldUniforms = {
  kitTime: { value: 0 },
  /** World-space wind velocity in m/s */
  kitWind: { value: new THREE.Vector3(1.5, 0, 0) },
  /** 0 dry … 1 soaked, puddles on flat ground from about 0.6 */
  kitWet: { value: 0 },
  /** 0 none … 1 thick snow on every upward face */
  kitSnow: { value: 0 },
  /** Windows, lamps: 0 day … 1 night */
  kitNight: { value: 0 },
  kitRipple: { value: 0 },
};

const parts = new Set<WorldPart>();
export function register<T extends WorldPart>(part: T): T {
  parts.add(part);
  const dispose = part.dispose.bind(part);
  part.dispose = () => { if (parts.delete(part)) { part.object.removeFromParent(); dispose(); } };
  return part;
}

/** Call once before creating anything. Call again when the quality setting changes (affects parts created afterwards). */
export function configureWorld(options: { renderer: THREE.WebGLRenderer; quality?: Quality; assetBase?: string }): void {
  kit.renderer = options.renderer;
  if (options.quality) kit.quality = options.quality;
  if (options.assetBase) kit.base = options.assetBase;
  kit.anisotropy = Math.min(options.renderer.capabilities.getMaxAnisotropy(), kit.quality === 'low' ? 4 : 16);
}

/** Drives every animated part (wind, LOD, weather, water). `camera` must be the camera that renders the main or scoped view. */
export function updateWorld(dt: number, time: number, camera: THREE.Camera, wind: THREE.Vector3): void {
  worldUniforms.kitTime.value = time;
  worldUniforms.kitWind.value.lerp(wind, Math.min(1, dt * 1.5));
  for (const p of parts) p.update?.(dt, time, camera, wind);
}

/** Disposes everything created since the last call and resets wetness, snow and night. Cached textures and models stay loaded. */
export function disposeWorld(): void {
  for (const p of [...parts]) p.dispose();
  worldUniforms.kitWet.value = worldUniforms.kitSnow.value = worldUniforms.kitNight.value = worldUniforms.kitRipple.value = 0;
}

/** Wet look for every kit material: darker albedo, low roughness, puddles. `ripples` animates rain rings in puddles. */
export function setWetness(amount: number, ripples = 0): void { worldUniforms.kitWet.value = amount; worldUniforms.kitRipple.value = ripples; }
/** Snow on upward faces of every kit material (roofs, ledges, trees, rocks, vehicles). Terrain has its own snow layer. */
export function setSnowCover(amount: number): void { worldUniforms.kitSnow.value = amount; }
/** 0 day … 1 night. Drives lit windows and lamps created with `lit: 'auto'`. */
export function setNight(amount: number): void { worldUniforms.kitNight.value = amount; }

export function tag<T extends THREE.Object3D>(object: T, surface: SurfaceKind, extra: { bulletproof?: boolean; breakable?: boolean; noCollide?: boolean } = {}): T {
  object.traverse((o) => { if ((o as THREE.Mesh).isMesh) Object.assign(o.userData, { surface }, extra); });
  return object;
}

/* ---------- deterministic random + noise ---------- */
export type Rng = () => number;
export function rng(seed: number): Rng {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (x: number, y: number) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Smooth value noise, 0–1, one feature per unit. */
export function noise2(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Fractal noise, about -1 … 1. `scale` = metres per largest feature. */
export function fbm(x: number, z: number, scale = 100, octaves = 5, gain = 0.5): number {
  let f = 1 / scale, a = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) { sum += (noise2(x * f + i * 17.3, z * f - i * 9.1) * 2 - 1) * a; norm += a; a *= gain; const nx = x * 0.8 - z * 0.6; z = x * 0.6 + z * 0.8; x = nx; f *= 2.03; }
  return sum / norm;
}
/** Ridged fractal noise for mountains, 0 … 1. */
export function ridged(x: number, z: number, scale = 400, octaves = 6): number {
  let f = 1 / scale, a = 0.5, sum = 0, w = 1;
  for (let i = 0; i < octaves; i++) { let n = 1 - Math.abs(noise2(x * f + i * 31.7, z * f + i * 11.9) * 2 - 1); n *= n * w; w = Math.min(1, Math.max(0, n * 2)); sum += n * a; a *= 0.5; const nx = x * 0.8 - z * 0.6; z = x * 0.6 + z * 0.8; x = nx; f *= 2.07; }
  return sum;
}
export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Distance from a point to a polyline in the XZ plane, e.g. for roads and rivers in height and mask functions. */
export function pathDistance(points: readonly (readonly [number, number])[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, az] = points[i], [bx, bz] = points[i + 1], dx = bx - ax, dz = bz - az;
    const t = clamp01(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}
/** Blend a height towards `level` inside a rectangle (building pads, yards). `feather` in metres. */
export function pad(h: number, x: number, z: number, rect: { x: number; z: number; w: number; d: number; level: number; feather?: number }): number {
  const dx = Math.max(Math.abs(x - rect.x) - rect.w / 2, 0), dz = Math.max(Math.abs(z - rect.z) - rect.d / 2, 0);
  return lerp(rect.level, h, smooth(0, rect.feather ?? 8, Math.hypot(dx, dz)));
}
