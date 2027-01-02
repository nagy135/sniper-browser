import * as THREE from 'three';

export const DEG = Math.PI / 180;
/** What 1× shows through glass, as the tangent of half the height. A screen on a desk covers about 32° of the view, not the 60° drawn
 * without the scope; measured against those, a target at 20× would look as small as at 10× through a real scope. */
export const GLASS = Math.tan((16 * Math.PI) / 180);
export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent approach */
export const damp = (current: number, goal: number, rate: number, dt: number): number => goal + (current - goal) * Math.exp(-rate * dt);

/** Compass bearing (0 = -Z, 90 = +X) to a unit vector on the ground plane */
export const bearingToVector = (deg: number, out = new THREE.Vector3()): THREE.Vector3 => out.set(Math.sin(deg * DEG), 0, -Math.cos(deg * DEG));
export const vectorToBearing = (v: THREE.Vector3): number => (Math.atan2(v.x, -v.z) / DEG + 360) % 360;
/** three.js yaw (counter-clockwise, 0 = -Z) from a compass bearing */
export const bearingToYaw = (deg: number): number => -deg * DEG;

/** Smooth 1D value noise in -1…1 */
export function noise1(x: number, seed = 0): number {
  const i = Math.floor(x);
  const f = x - i;
  const h = (n: number) => {
    const s = Math.sin((n + seed * 57.31) * 127.1) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  return h(i) + (h(i + 1) - h(i)) * u;
}

/** Deterministic RNG (mulberry32) */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function insidePolygon(x: number, z: number, polygon: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i];
    const [xj, zj] = polygon[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
