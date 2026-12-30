/** First Light: quarry terrain and the works (crusher, conveyors, silos, weighbridge office, lamp). */
import * as THREE from 'three';
import { clamp01, fbm, lerp, noise2, pad, paint, pathDistance, ridged, smooth } from '../world';
import { Batch, surfaceMaterial } from './m01-build';

/** Haul road: in from the east, across the yard, past the crusher */
export const ROAD: [number, number][] = [[420, -330], [260, -262], [150, -226], [80, -213], [24, -211], [-20, -216], [-60, -232]];
const HEAPS: [number, number, number, number][] = [[41, -268, 8.5, 13], [58, -258, 6, 10], [-62, -205, 5.5, 10], [-74, -218, 7, 12], [68, -232, 3.2, 6.5], [-52, -180, 2.6, 6]];

/** Hollows that hold water: x, z, radius */
const POOLS: [number, number, number][] = [[-17, -206, 5.5], [8, -204.5, 4.6], [30, -221, 5], [-31, -224, 6], [13, -236, 4], [-5, -238.5, 3.2], [-13, -198, 4], [40, -205, 6], [22, -199, 3.4]];
const SHELF = 26;
/** Signed distance outside the pit floor, positive in the rock */
function outside(x: number, z: number): number {
  const north = -z - 274 - 0.4 * (x + 40) - 9 * Math.sin(x * 0.03);
  const west = -x - 88 - 8 * Math.sin(z * 0.035);
  // The north wall fades out towards the open eastern side
  const n = north - Math.max(0, x - 62) * 1.25;
  return Math.max(n, west);
}

export function quarryHeight(x: number, z: number): number {
  const rough = fbm(x, z, 46, 4);
  const far = Math.hypot(x, z + 200);
  let hills = 0;
  if (far > 240) {
    const bearing = Math.atan2(x, -(z + 200)); // 0 north, + east
    const open = smooth(0.35, 0.8, bearing) * (1 - smooth(2.1, 2.7, bearing)); // low towards the sunrise
    hills = fbm(x, z, 260) * lerp(13, 6, open) * smooth(240, 480, far);
    if (far > 420) hills += ridged(x + 310, z - 120, 900) * lerp(330, 85, open) * smooth(420, 1500, far);
  }

  // terraces
  let wall = 0;
  const edge = outside(x, z);
  if (edge > -22) {
    const d = edge + rough * 9 + fbm(x, z, 95, 2) * 9 + fbm(x, z, 11, 3) * 2.2;
    const k = d / 13, level = Math.min(Math.floor(k), 3), f = k - level;
    if (d > 0) wall = (level + smooth(0, 0.24, f)) * 11 + clamp01(f) * 0.7;
  }

  // shooter's hill to the south: talus foot, scrub slope, cliff, shelf
  const s = z + rough * 9 - Math.max(0, Math.abs(x) - 30) * 0.1;
  const slope = smooth(-168, -140, s);
  let hill = 0;
  if (slope > 0) {
    hill = smooth(-150, -14, s) * 13 + smooth(-90, -20, s) * fbm(x, z, 18, 4) * 2.2;
    if (z > -14) {
      const lip = -2.7 + Math.sin(x * 0.7) * 0.5 + fbm(x, z, 5, 3) * 0.9 + Math.max(0, Math.abs(x) - 5) * 0.12;
      hill = lerp(hill, SHELF, smooth(lip - 5.2, lip, z)) + smooth(6, 60, z) * (6 + fbm(x, z, 60) * 6);
      hill -= smooth(1.2, -2.8, z) * 0.5 * (1 - smooth(4, 14, Math.abs(x))); // the shelf tips towards the edge
      hill += fbm(x, z, 3.2, 3) * 0.07 * smooth(-3, 0, z);
    }
    hill *= (1 - smooth(110, 240, x) * 0.75) * slope;
    if (slope >= 1) return Math.max(wall, hill) + hills;
  }

  // pit floor: ruts, hollows that hold water, spoil heaps
  let h = fbm(x, z, 38, 3) * 0.35 + fbm(x, z, 7, 2) * 0.07;
  if (Math.abs(x + 4) < 160 && z < -120 && z > -330) {
    h = pad(h, x, z, { x: -4, z: -224, w: 96, d: 62, level: 0, feather: 26 }) + fbm(x, z, 5, 2) * 0.06;
    const road = pathDistance(ROAD, x, z);
    if (road < 2.2) h -= 0.075 * (1 - smooth(0.1, 0.42, Math.abs(road - 1.05))) * (1 - smooth(1.4, 2.2, road)) * (0.15 + noise2(x * 0.13, z * 0.13));
    for (const [px, pz, radius] of POOLS) {
      const r = Math.hypot(x - px, (z - pz) * 1.5) / radius;
      if (r < 1.6) h -= 0.17 * (1 - smooth(0.25, 1, r + fbm(x, z, 5, 3) * 0.75));
    }
    for (const [hx, hz, height, radius] of HEAPS) {
      const reach = Math.hypot(x - hx, z - hz);
      if (reach > radius + 2) continue;
      const r = reach + fbm(x, z, 4, 3) * 0.8;
      h = Math.max(h, height * (1 - r / radius) - 0.25 * smooth(0, 1, 1 - r / 2) + fbm(x, z, 2.2, 2) * 0.12);
    }
  }
  h += wall;
  return (slope > 0 ? Math.max(h, hill) : h) + hills;
}

/** 1 on the spoil heaps, for the gravel layer */
export const onHeap = (x: number, z: number): number => Math.max(...HEAPS.map(([hx, hz, , r]) => 1 - smooth(r * 0.92, r * 1.12, Math.hypot(x - hx, z - hz))));
export const WATER_LEVEL = -0.055;
export const onRoad = (x: number, z: number): number => 1 - smooth(2.6, 5.5, pathDistance(ROAD, x, z) + fbm(x, z, 6, 2) * 1.4);
/** The levelled, driven-on part of the pit */
export const inYard = (x: number, z: number): number => (1 - smooth(-14, 2, outside(x, z) + fbm(x, z, 14, 3) * 8)) * smooth(-150, -168, z + fbm(x, z, 24, 3) * 14) * (1 - smooth(80, 130, x));

/** Everything built: static group, lamp position, spots used by the script. */
export async function buildWorks(ground: (x: number, z: number) => number) {
  const [cladding, rust, concrete, floor, planks, steelRust] = await Promise.all([
    surfaceMaterial(['corrugated'], { tint: '#c4c6b8', streaks: 0.75, grime: { base: 0, height: 3, strength: 0.5 }, metalness: 0.25 }),
    surfaceMaterial(['metal_rust'], { tint: '#8d7564', metalness: 0.35 }),
    surfaceMaterial(['concrete_dirty', 'concrete'], { tint: '#b7b2a8', streaks: 0.6, grime: { base: 0, height: 1.6, strength: 0.7 } }),
    surfaceMaterial(['concrete_floor'], { tint: '#c9c2b6' }),
    surfaceMaterial(['wood_planks'], { tint: '#c7b8a2' }),
    surfaceMaterial(['metal_painted'], { tint: '#c9b28a', streaks: 0.5, metalness: 0.2 }),
  ]);
  const steel = paint('#6b665d', { roughness: 0.62, metalness: 0.55, macro: 0.4 });
  const yellow = paint('#a8791f', { roughness: 0.6, macro: 0.5 });
  const belt = paint('#1d1c1b', { roughness: 0.85 });
  const dark = paint('#15161a', { roughness: 0.25, metalness: 0.1, macro: 0 });
  const roof = paint('#4c4d4e', { roughness: 0.75, macro: 0.5 });
  for (const m of [steel, yellow, roof]) m.userData.surface = 'metal';
  belt.userData.surface = 'fabric';
  dark.userData.surface = 'glass';
  const lit = new THREE.MeshStandardMaterial({ color: '#1a120a', emissive: '#ff9c45', emissiveIntensity: 3.2 });
  lit.userData.surface = 'glass';
  const b = new Batch();

  /* crusher tower: concrete legs, clad upper floors, monitor roof */
  const tx = -36, tz = -262;
  b.at(tx, 0, tz, 0);
  b.box(floor, [18, 0.5, 14], [0, -0.3, 0]);
  for (const x of [-6.4, 0, 6.4]) for (const z of [-4.6, 4.6]) b.box(concrete, [0.9, 6.4, 0.9], [x, 0, z]);
  b.box(concrete, [14.6, 0.7, 11], [0, 6.2, 0]);
  b.box(concrete, [13, 6.2, 0.35], [0, 0, -4.7]);
  b.box(cladding, [14, 9.4, 10.4], [0, 6.9, 0]);
  b.box(cladding, [6.4, 4.6, 6.2], [-2.6, 16.2, 0]);
  b.box(roof, [14.8, 0.22, 5.9], [0, 17, 2.62], [14, 0, 0]);
  b.box(roof, [14.8, 0.22, 5.9], [0, 17, -2.62], [-14, 0, 0]);
  b.box(roof, [7.1, 0.2, 6.9], [-2.6, 20.8, 0], [4, 0, 0]);
  for (let i = 0; i < 6; i++) b.box(i === 1 || i === 4 ? lit : dark, [1.35, 1.5, 0.08], [-5.4 + i * 2.15, 9.6, 5.22]);
  for (let i = 0; i < 6; i++) { b.box(steel, [1.55, 0.09, 0.16], [-5.4 + i * 2.15, 9.5, 5.26]); b.box(steel, [0.06, 1.5, 0.12], [-5.4 + i * 2.15, 9.6, 5.27]); b.box(steel, [1.35, 0.06, 0.12], [-5.4 + i * 2.15, 10.3, 5.27]); }
  b.box(dark, [2.2, 2.6, 0.1], [3.2, 13, 5.22]);
  // hoppers under the floor
  for (const x of [-3.2, 3.2]) { b.add(rust, new THREE.CylinderGeometry(2.4, 0.55, 3.4, 4, 1).rotateY(Math.PI / 4), [x, 4.5, 0]); b.box(rust, [1.1, 0.7, 1.1], [x, 2.2, 0]); }
  // outside stair with landings
  for (let f = 0; f < 2; f++) {
    const y0 = f * 3.45, dir = f % 2 ? -1 : 1, z = 6.1 + f * 1.05;
    for (let i = 0; i < 15; i++) b.box(steel, [0.3, 0.05, 0.95], [7.4 * -dir + dir * (3 + i * 0.32), y0 + 0.2 + i * 0.23, z]);
    for (const s of [-0.5, 0.5]) { b.beam(steel, [7.4 * -dir + dir * 2.9, y0 + 0.1, z + s], [7.4 * -dir + dir * 7.7, y0 + 3.45, z + s], 0.06, 0.24); b.beam(steel, [7.4 * -dir + dir * 2.9, y0 + 1.15, z + s], [7.4 * -dir + dir * 7.7, y0 + 4.5, z + s], 0.045); }
    b.box(steel, [1.8, 0.08, 2.2], [dir * 1.1, y0 + 3.4, z + 0.4 * (f ? -1 : 1)]);
  }
  // walkway with railing on the front
  b.box(steel, [14.4, 0.08, 1.2], [0, 6.86, 5.8]);
  for (let i = 0; i <= 9; i++) b.box(steel, [0.05, 1.05, 0.05], [-7.1 + i * 1.58, 6.9, 6.36]);
  for (const y of [7.4, 7.95]) b.beam(steel, [-7.1, y, 6.36], [7.1, y, 6.36], 0.045);

  /* conveyors: truss gantries on trestles */
  const conveyor = (a: [number, number, number], c: [number, number, number], width: number, housed: boolean) => {
    b.at(0, 0, 0);
    const A = new THREE.Vector3(...a), C = new THREE.Vector3(...c), n = Math.max(4, Math.round(A.distanceTo(C) / 2.6));
    const side = new THREE.Vector3(-(C.z - A.z), 0, C.x - A.x).normalize().multiplyScalar(width / 2);
    const p = (t: number, s: number, y: number): [number, number, number] => [lerp(A.x, C.x, t) + side.x * s, lerp(A.y, C.y, t) + y, lerp(A.z, C.z, t) + side.z * s];
    b.beam(belt, p(0, 0, 1.0), p(1, 0, 1.0), width * 0.66, 0.05);
    for (const s of [-1, 1]) {
      b.beam(yellow, p(0, s, 0), p(1, s, 0), 0.14, 0.2); b.beam(yellow, p(0, s, 1.15), p(1, s, 1.15), 0.12, 0.16);
      for (let i = 0; i < n; i++) { b.beam(yellow, p(i / n, s, 0), p(i / n, s, 1.15), 0.08); b.beam(yellow, p(i / n, s, i % 2 ? 1.15 : 0), p((i + 1) / n, s, i % 2 ? 0 : 1.15), 0.06); }
      if (!housed && s === 1) { for (let i = 0; i <= n; i++) b.beam(steel, p(i / n, 1.5, 0.95), p(i / n, 1.5, 2), 0.04); b.beam(steel, p(0, 1.5, 2), p(1, 1.5, 2), 0.045); b.beam(steel, p(0, 1.28, 0.95), p(1, 1.28, 0.95), 0.55, 0.05); }
    }
    for (let i = 0; i <= n; i++) b.beam(steel, p(i / n, -1, 0.86), p(i / n, 1, 0.86), 0.1);
    if (housed) for (let i = 0; i < n; i++) if (i % 5 !== 3) b.beam(cladding, p(i / n, 0, 2.0), p((i + 0.97) / n, 0, 2.0), width * 1.1, 1.5);
    for (let t = 0.24; t < 0.95; t += 0.3) {
      const top = p(t, 0, 0), g = ground(top[0], top[2]);
      if (top[1] - g < 1.6) continue;
      const spread = 0.55 + (top[1] - g) * 0.07;
      for (const s of [-1, 1]) b.beam(yellow, p(t, s, 0), [top[0] + side.x * s * (1 + spread), g - 0.1, top[2] + side.z * s * (1 + spread)], 0.2);
      for (const y of [0.35, 0.7]) { const w = 1 + spread * (1 - y); b.beam(yellow, [top[0] - side.x * w, lerp(g, top[1], y), top[2] - side.z * w], [top[0] + side.x * w, lerp(g, top[1], y), top[2] + side.z * w], 0.1); }
    }
  };
  conveyor([-72, 2.2, -236], [-42, 13.6, -258], 1.5, true);
  conveyor([-28.6, 7.4, -262], [36, 11.6, -268], 1.3, false);
  conveyor([-34, 2, -255], [-15, 6.4, -240], 1.1, false);
  // feed hopper at the foot of the first conveyor
  b.at(-74, ground(-74, -234), -234, 36);
  b.add(rust, new THREE.CylinderGeometry(3.6, 1.0, 2.6, 4, 1).rotateY(Math.PI / 4), [0, 4.1, 0]);
  for (const x of [-2, 2]) for (const z of [-2, 2]) b.box(steel, [0.22, 3.6, 0.22], [x, 0, z]);
  b.box(concrete, [7, 2.6, 0.5], [0, 0, 3.4]);

  /* cement silos */
  for (const [i, x] of [-13, -7.6].entries()) {
    const z = -256 - i * 0.6, h = i ? 9.6 : 11.4;
    b.at(x, ground(x, z), z, i * 24);
    for (let a = 0; a < 4; a++) { const s = [[1, 1], [1, -1], [-1, 1], [-1, -1]][a]; b.box(steel, [0.24, 4.6, 0.24], [s[0] * 1.45, 0, s[1] * 1.45]); }
    b.beam(steel, [-1.45, 0.4, 1.45], [1.45, 4.2, 1.45], 0.09); b.beam(steel, [1.45, 0.4, 1.45], [-1.45, 4.2, 1.45], 0.09);
    b.beam(steel, [1.45, 0.4, -1.45], [1.45, 4.2, 1.45], 0.09); b.beam(steel, [-1.45, 4.2, -1.45], [-1.45, 0.4, 1.45], 0.09);
    b.tube(steelRust, 0.35, 2.15, 2.6, [0, 2.4, 0], 28, true);
    b.tube(steelRust, 2.15, 2.15, h, [0, 5, 0], 32);
    b.tube(steelRust, 2.2, 0.5, 0.9, [0, 5 + h, 0], 32);
    for (let y = 0; y <= h; y += 1.9) b.tube(steel, 2.2, 2.2, 0.09, [0, 5 + y, 0], 32);
    for (const s of [-0.22, 0.22]) b.beam(steel, [s, 0.4, 2.32], [s, 5.9 + h, 2.32], 0.05);
    for (let y = 0.6; y < 5.6 + h; y += 0.33) b.beam(steel, [-0.22, y, 2.32], [0.22, y, 2.32], 0.03);
    for (let a = 0; a < 12; a++) { const t = (a / 12) * Math.PI * 2; b.box(steel, [0.04, 1, 0.04], [Math.cos(t) * 2.1, 5.1 + h, Math.sin(t) * 2.1]); }
    b.add(steel, new THREE.TorusGeometry(2.1, 0.025, 6, 32).rotateX(Math.PI / 2), [0, 6.1 + h, 0]);
  }

  /* weighbridge office, light on inside */
  const ox = 29, oz = -243;
  b.at(ox, ground(ox, oz), oz, -7);
  b.box(concrete, [8.6, 0.35, 5.2], [0, -0.1, 0]);
  b.box(cladding, [8, 2.9, 4.6], [0, 0.25, 0]);
  b.box(roof, [8.9, 0.16, 5.8], [0, 3.2, 0.1], [4, 0, 0]);
  b.box(lit, [1.7, 1.05, 0.06], [-1.9, 1.35, 2.31]);
  b.box(dark, [1.2, 1.05, 0.06], [2.6, 1.35, 2.31]);
  for (const x of [-1.9, 2.6]) { const w = x < 0 ? 1.7 : 1.2; b.box(steel, [w + 0.18, 0.08, 0.16], [x, 1.28, 2.34]); b.box(steel, [w + 0.18, 0.08, 0.12], [x, 2.4, 2.34]); b.box(steel, [0.05, 1.05, 0.1], [x, 1.35, 2.34]); }
  b.box(rust, [0.95, 2.05, 0.07], [0.5, 0.3, 2.32]);
  b.box(planks, [1.6, 0.16, 1.1], [0.5, 0.02, 2.9]);
  b.box(steel, [0.7, 0.5, 0.35], [3.3, 2.0, 2.5]);

  /* open repair shed */
  const sx = 52, sz = -246;
  b.at(sx, ground(sx, sz), sz, -14);
  for (const x of [-7, -2.3, 2.3, 7]) for (const z of [-3.6, 3.6]) b.box(steel, [0.22, z > 0 ? 5.2 : 4.5, 0.22], [x, 0, z]);
  b.box(cladding, [14.4, 4.5, 0.12], [0, 0, -3.7]);
  b.box(cladding, [0.12, 4.6, 7.4], [7.1, 0, 0]);
  b.box(cladding, [15.4, 0.14, 8.8], [0, 4.85, 0], [-5.5, 0, 0]);
  b.box(floor, [14.6, 0.16, 7.6], [0, -0.1, 0]);
  b.box(planks, [3.2, 0.09, 0.8], [3.6, 0.85, -2.9]);
  for (const x of [2.2, 5]) b.box(steel, [0.08, 0.85, 0.7], [x, 0, -2.9]);

  /* lamp mast over the loading spot, second mast by the office */
  const lamps: THREE.Vector3[] = [];
  for (const [x, z, y] of [[-3.5, -227, 8.2], [21, -238.5, 7.2]] as [number, number, number][]) {
    b.at(x, ground(x, z), z);
    b.tube(steel, 0.11, 0.07, y, [0, 0, 0], 10);
    b.box(concrete, [0.6, 0.35, 0.6], [0, -0.1, 0]);
    b.beam(steel, [0, y - 0.1, 0], [0.9, y + 0.15, 1.3], 0.06);
    b.box(steel, [0.34, 0.16, 0.62], [0.9, y + 0.12, 1.4], [0, -34, 0]);
    b.box(lit, [0.26, 0.05, 0.5], [0.9, y + 0.06, 1.4], [0, -34, 0]);
    lamps.push(new THREE.Vector3(x + 0.9, ground(x, z) + y, z + 1.4));
  }
  b.at(0, 0, 0);
  b.cable(belt, [-3.5, 8, -227], [21, 7, -238.5], 1.1, 0.012, 18);
  b.cable(belt, [21, 7, -238.5], [27, 3.6 + ground(27, -243), -243], 0.3, 0.012, 8);
  b.cable(belt, [-3.5, 8, -227], [-29, 14, -256.7], 1.5, 0.012, 18);

  /* loading point: concrete slab, retaining blocks */
  for (let i = 0; i < 7; i++) b.at(-26 + i * 1.72, ground(-26 + i * 1.72, -234), -234 - Math.sin(i * 2.1) * 0.12, Math.sin(i * 5) * 4).box(concrete, [1.6, 0.8, 0.8], [0, -0.05, 0]);
  for (let i = 0; i < 4; i++) b.at(-24.4 + i * 1.75, ground(-24, -234) + 0.77, -234.05, Math.sin(i * 7) * 5).box(concrete, [1.6, 0.8, 0.8], [0, 0, 0]);

  return { group: b.build('works'), lamps };
}
