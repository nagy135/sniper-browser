/** M02: the old city, the avenue and the bell tower with the player's hide. */
import * as THREE from 'three';
import { fbm, paint, rng, smooth } from '../world';
import type { MissionContext } from '../core/types';
import {
  balustrade, Batch, Cells, chimney, floodLight, glowMaterial, house, lightPools, mul, rgb, streetGlow, streetLamp, texture, WHITE, windowMaterial, windowTemplates, type RGB, type Template,
} from './city-kit';

/** Belfry floor, terrace floor (world y) and terrace centre */
export const BELL = 46;
export const TERRACE = 21.4;
export const PARTY = { x: 16, z: -309, w: 34, d: 18 };
export const LOWER = { x: 45.2, z: -309, w: 24, d: 18, y: TERRACE - 3 };
const VIEWER: [number, number] = [0, 0];
const AVENUE = { x: -16, half: 11 };

export interface CityMaterials { materials: Record<string, THREE.Material>; templates: Record<string, Template> }

export async function cityMaterials(): Promise<CityMaterials> {
  const glow = streetGlow(1.15), wall = { streaks: 0.45, macro: 0.4, lightCode: glow, key: 'cw' };
  const [wallA, wallB, wallC, stone, trimstone, brick, tiles, slate, roofing, cobble, paving, wood, planks, terrace] = await Promise.all([
    texture(['plaster_beige'], wall), texture(['plaster_grey', 'plaster_worn'], wall), texture(['plaster_white'], wall),
    texture(['sandstone'], { macro: 0.35, lightCode: glow, key: 'cs', tint: '#ffffff' }), texture(['concrete', 'plaster_white'], { macro: 0.3, streaks: 0.35, lightCode: glow, key: 'ct', normalScale: 0.5 }),
    texture(['brick_red', 'plaster_worn'], { macro: 0.4 }), texture(['roof_tiles'], { macro: 0.6 }), texture(['roof_slate', 'roof_grey', 'roof_tiles'], { macro: 0.5 }), texture(['roof_gravel', 'bitumen', 'concrete_floor'], { macro: 0.5 }),
    texture(['cobble', 'asphalt', 'concrete_floor'], { macro: 0.5, lightCode: streetGlow(0.22), key: 'cg', roughness: 0.72 }), texture(['concrete_pavers', 'concrete_floor'], { macro: 0.4, lightCode: streetGlow(0.8), key: 'cp' }),
    texture(['wood_floor', 'wood_planks'], { macro: 0.3 }), texture(['wood_planks'], { macro: 0.3 }), texture(['tiles', 'concrete_floor'], { macro: 0.3 }),
  ]);
  const vertex = <T extends THREE.MeshStandardMaterial>(m: T, surface: string): T => { m.vertexColors = true; m.userData.surface = surface; return m; };
  const flood = await texture(['plaster_white'], { macro: 0.3, streaks: 0.4, lightCode: floodLight(1.5, 6, 26), key: 'cf' });
  const copper = vertex(paint('#ffffff', { roughness: 0.62, metalness: 0.15, macro: 0.7, streaks: 0.5, lightCode: floodLight(0.55, 40, 22, [1, 0.8, 0.55]), key: 'cc' }), 'metal');
  const materials: Record<string, THREE.Material> = {
    wallA, wallB, wallC, stone, trimstone, brick, tiles, slate, roofing, cobble, paving, wood, planks, terrace, flood, copper,
    iron: vertex(paint('#ffffff', { roughness: 0.5, metalness: 0.4 }), 'metal'), brass: vertex(paint('#ffffff', { roughness: 0.32, metalness: 0.9 }), 'metal'), fabric: vertex(paint('#ffffff', { roughness: 0.95, macro: 0.25 }), 'fabric'),
    linen: vertex(paint('#ffffff', { roughness: 0.9, macro: 0.1 }), 'fabric'), leaf: vertex(paint('#ffffff', { roughness: 0.85, macro: 0.6 }), 'foliage'), crystal: vertex(paint('#ffffff', { roughness: 0.05, metalness: 0.1 }), 'glass'),
    lampglass: glowMaterial(7), bulb: glowMaterial(9), dots: glowMaterial(1),
  };
  materials.leaf.userData.bulletproof = false;
  materials.tiles.side = materials.slate.side = THREE.DoubleSide;
  (materials.fabric as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  const trim = vertex(paint('#ffffff', { roughness: 0.75, macro: 0.2, lightCode: streetGlow(0.9), key: 'cv' }), 'plaster');
  trim.color.setRGB(0.44, 0.415, 0.37);
  return { materials, templates: windowTemplates(trim, windowMaterial(2.1)) };
}

/** Perimeter block of joined houses with courtyards */
function block(cells: Cells, x0: number, x1: number, z0: number, z1: number, seed: number, o: { floors: [number, number]; detail: 0 | 1 | 2; yaw?: number; y?: (x: number, z: number) => number; lit?: number }): void {
  const r = rng(seed), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, W = x1 - x0, D = z1 - z0, turn = ((o.yaw ?? 0) * Math.PI) / 180, depth = 12;
  const at = (lx: number, lz: number): [number, number] => [cx + lx * Math.cos(turn) + lz * Math.sin(turn), cz - lx * Math.sin(turn) + lz * Math.cos(turn)];
  const row = (length: number, place: (t: number) => [number, number], yaw: number, ends: boolean): void => {
    let t = -length / 2;
    while (t < length / 2 - 4) {
      let w = 9.5 + r() * 8.5;
      if (length / 2 - t - w < 8) w = length / 2 - t;
      const [x, z] = at(...place(t + w / 2)), first = t === -length / 2, last = t + w >= length / 2 - 0.01;
      const floors = o.floors[0] + Math.floor(r() * (o.floors[1] - o.floors[0] + 1));
      const b = cells.at(x, z, o.detail === 0 ? 'far' : '');
      house(b, { x, z, y: o.y?.(x, z) ?? 0, yaw: yaw + (o.yaw ?? 0), w: w - 0.02, d: depth + (r() - 0.5) * 1.4, floors, floorHeight: 3.25 + r() * 0.5, seed: seed * 31 + Math.floor(r() * 9999), detail: o.detail, viewer: VIEWER, lit: o.lit,
        sides: `sn${ends && last ? 'e' : ''}${ends && first ? 'w' : ''}${floors > 4 ? '' : ''}` });
      t += w;
    }
  };
  row(W, (t) => [t, D / 2 - depth / 2], 0, true);
  row(W, (t) => [-t, -D / 2 + depth / 2], 180, true);
  const inner = D - depth * 2;
  if (inner > 10) { row(inner, (t) => [-W / 2 + depth / 2, t], -90, false); row(inner, (t) => [W / 2 - depth / 2, -t], 90, false); }
  // Kerb and pavement around the block
  if (o.detail > 0) { const [x, z] = at(0, 0); cells.at(x, z).with(x, 0, z, o.yaw ?? 0, () => cells.at(x, z).box('paving', 0, 0, 0, W + 5, 0.14, D + 5, [1.5, 1.45, 1.4], 'b')); }
}

/** Domed assembly hall at the end of the avenue */
function rotunda(b: Batch, x: number, z: number, s = 1): void {
  const c: RGB = [1.55, 1.45, 1.25], green: RGB = [0.16, 0.34, 0.27];
  b.with(x, 0, z, 0, () => {
    b.box('flood', 0, 0, 0, 62 * s, 25 * s, 34 * s, c, 'b'); b.box('trimstone', 0, 25 * s, 0, 64 * s, 1.4, 36 * s, [1.4, 1.3, 1.1]);
    b.box('flood', 0, 26 * s, 0, 34 * s, 6 * s, 34 * s, c, 'b');
    for (let i = 0; i < 8; i++) b.lathe('flood', (i - 3.5) * 4.6 * s, 2, 19 * s, [[1.5, 0], [1.3, 0.8], [1.15, 1.2], [1, 18 * s], [1.4, 19 * s]], 14, c);
    b.box('flood', 0, 21 * s, 19 * s, 37 * s, 3 * s, 5 * s, c, ''); b.box('flood', 0, 0, 19 * s, 40 * s, 2, 8 * s, c, 'b');
    b.quad('flood', [-19 * s, 24 * s, 21.4 * s], [19 * s, 24 * s, 21.4 * s], [0, 31 * s, 21.4 * s], [0, 31 * s, 21.4 * s], c); b.quad('slate', [19.6 * s, 24 * s, 21.8 * s], [19.6 * s, 24 * s, 0], [0, 31.6 * s, 0], [0, 31.6 * s, 21.8 * s], WHITE); b.quad('slate', [-19.6 * s, 24 * s, 0], [-19.6 * s, 24 * s, 21.8 * s], [0, 31.6 * s, 21.8 * s], [0, 31.6 * s, 0], WHITE);
    const R = 13 * s, y = 32 * s;
    b.lathe('flood', 0, y, 0, [[R + 1.4, 0], [R + 1.4, 1.2], [R - 0.6, 1.3], [R - 0.6, 13 * s], [R + 1.6, 13.4 * s], [R + 1.7, 14.6 * s], [R + 0.2, 14.8 * s], [R + 0.2, 16.6 * s]], 40, c);
    for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2; b.lathe('flood', Math.sin(a) * (R + 0.7), y + 1.2, Math.cos(a) * (R + 0.7), [[0.75, 0], [0.62, 0.5], [0.56, 11.2 * s], [0.8, 12 * s]], 8, c);
      const g = a + Math.PI / 20; b.with(Math.sin(g) * (R - 0.58), y + 3, Math.cos(g) * (R - 0.58), (g * 180) / Math.PI, () => b.put('glass', 0, 0, 0, 1.6 * s, 7 * s, 1, WHITE, [i + 900, 1.4, 1.6, 7])); }
    const dome: [number, number][] = []; for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI * 0.455; dome.push([R * Math.cos(a), y + 16.6 * s + R * 1.12 * Math.sin(a)]); }
    b.lathe('copper', 0, 0, 0, dome, 40, green);
    for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2; for (let k = 0; k + 1 < dome.length; k++) b.bar('copper', [Math.sin(a) * dome[k][0], dome[k][1], Math.cos(a) * dome[k][0]], [Math.sin(a) * dome[k + 1][0], dome[k + 1][1], Math.cos(a) * dome[k + 1][0]], 0.4 * s, mul(green, 1.25)); }
    const top = dome[14][1];
    b.lathe('flood', 0, top - 0.6, 0, [[2.6 * s, 0], [2.6 * s, 1], [1.7 * s, 1.1], [1.6 * s, 5.4 * s], [2.2 * s, 5.8 * s]], 12, c); b.lathe('copper', 0, top + 5 * s, 0, [[2.1 * s, 0], [1.4 * s, 1.8 * s], [0.2, 3.4 * s], [0.12, 7 * s], [0, 7 * s]], 12, green); b.lathe('brass', 0, top + 9.5 * s, 0, [[0.01, 0], [0.6, 0.6], [0.01, 1.2]], 10, [1, 0.75, 0.3]);
  });
}

function clockTower(b: Batch, x: number, z: number, h: number, w: number, yaw: number): void {
  const c: RGB = [1.4, 1.28, 1.08], g: RGB = [0.15, 0.31, 0.25];
  b.with(x, 0, z, yaw, () => {
    b.box('flood', 0, 0, 0, w, h, w, c, 'b');
    for (const y of [h * 0.45, h * 0.7, h * 0.86, h]) b.box('trimstone', 0, y, 0, w + 0.9, 0.7, w + 0.9, c, '');
    for (const s of [-1, 1]) for (const t of [-1, 1]) b.box('trimstone', s * w * 0.46, 0, t * w * 0.46, w * 0.16, h, w * 0.16, c, 'b');
    for (const a of [0, 90, 270]) b.with(0, 0, 0, a, () => { for (const s of [-1, 1]) b.put('glass', s * w * 0.2, h * 0.88, w / 2 + 0.05, w * 0.2, h * 0.1, 1, WHITE, [77, 0.9, 1, 3]); b.with(0, h * 0.78, w / 2 + 0.1, 0, () => b.lathe('lampglass', 0, 0, 0, [[0.01, 0], [w * 0.2, 0]], 20, [0.16, 0.12, 0.07]), 90); });
    b.lathe('copper', 0, h + 0.7, 0, [[w * 0.62, 0], [w * 0.5, w * 0.35], [w * 0.36, w * 0.5], [w * 0.36, w * 0.95], [w * 0.42, w], [w * 0.2, w * 1.5], [0.12, w * 2.5], [0, w * 2.5]], 8, g, true);
  });
}

/** Gentle hills behind the city */
const hill = (x: number, z: number): number => {
  const far = smooth(-700, -1500, z), side = smooth(420, 1100, Math.abs(x + 60));
  return (far * (95 + 60 * fbm(x, z, 900, 4)) + side * 70 * (0.8 + 0.6 * fbm(x + 500, z, 700, 4))) * (0.75 + 0.35 * fbm(x + 90, z - 40, 320, 5));
};

export function buildCity(ctx: MissionContext, m: CityMaterials): { lamps: [number, number][] } {
  const cells = new Cells(180), pools: Parameters<typeof lightPools>[0] = [];
  /* streets */
  const ground = cells.at(5, -5, 'ground');
  ground.quad('cobble', [-420, 0, 260], [420, 0, 260], [420, 0, -760], [-420, 0, -760], [0.5, 0.48, 0.46]);
  /* blocks: [x0, x1] × [z0, z1] */
  const columns: [number, number][] = [[-5, 55], [67, 128], [140, 206], [219, 290], [-88, -27], [-160, -100], [-236, -172], [-316, -250]];
  const rows: [number, number][] = [[-98, -50], [-160, -110], [-222, -172], [-290, -234], [-352, -300], [-415, -364], [-480, -427], [-546, -492]];
  let seed = 20;
  for (const [x0, x1] of columns) for (const [z0, z1] of rows) {
    seed++;
    const middle = x0 === -5, near = (middle || x0 === -88) && z1 > -360;
    if ((middle || x0 === -88) && z0 === -290) continue; // the square
    if (middle && z0 === -352) continue; // party building and neighbour
    const line = z0 < -160 && z1 > -300; // must stay under the line of fire
    const r = rng(seed * 3), detail = z1 < -480 || Math.abs(x0 + x1) > 440 ? 0 : near || (z1 > -300 && Math.abs(x0 + x1) < 270) ? 2 : 1;
    block(cells, x0, x1, z0, z1, seed, { floors: line ? [4, 5] : [4, 6], detail, yaw: middle || x0 === -88 ? 0 : (r() - 0.5) * 7 });
  }
  // Beside and behind the tower
  for (const [x0, x1] of columns) if (x0 !== -5 && x0 !== -88) { block(cells, x0, x1, -38, 16, seed++, { floors: [4, 5], detail: 1 }); block(cells, x0, x1, 30, 84, seed++, { floors: [4, 5], detail: 0 }); }
  for (const [x0, x1] of [[-88, -27], [-14, 50]] as [number, number][]) for (const z of [40, 108]) block(cells, x0, x1, z, z + 54, seed++, { floors: [4, 5], detail: z === 40 ? 1 : 0 });
  /* far quarters climbing the hills */
  const r = rng(99);
  for (let i = 0; i < 900; i++) {
    const a = (r() - 0.5) * 2.1, d = 600 + r() * r() * 1000, x = Math.sin(a) * d, z = -Math.cos(a) * d;
    if (z > -565 || (Math.abs(x + 18) < 55 && z > -720)) continue;
    const b = cells.at(Math.round(x / 700) * 700, -900, 'hill');
    house(b, { x, z, y: hill(x, z) - 1.5, yaw: (r() - 0.5) * 60, w: d > 900 ? 9 + r() * 9 : 13 + r() * 14, d: 10 + r() * 4, floors: d > 900 ? 1 + Math.floor(r() * 2) : 3 + Math.floor(r() * 2), seed: i + 700, detail: 0, viewer: VIEWER, lit: 0.4 });
  }
  const far = cells.at(0, -900, 'land');
  const terrain = new THREE.PlaneGeometry(6400, 3600, 150, 90).rotateX(-Math.PI / 2).translate(0, 0, -2100), p = terrain.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, hill(p.getX(i), p.getZ(i)) - 0.6);
  terrain.computeVertexNormals();
  far.add('leaf', terrain, new THREE.Matrix4(), [0.055, 0.065, 0.045]);
  for (let i = 0; i < 700; i++) { const x = (r() - 0.5) * 3600, z = -720 - r() * 1500, s = 0.35 + r() * 0.5, y = hill(x, z) + 4 + r() * 6; far.quad('dots', [x - s, y, z], [x + s, y, z], [x + s, y + s * 1.6, z], [x - s, y + s * 1.6, z], r() < 0.8 ? [3.2, 1.7, 0.7] : [2.6, 2.5, 2.2]); }
  /* landmarks */
  rotunda(cells.at(-20, -610, 'mark'), -20, -610, 1.12);
  clockTower(cells.at(-20, -610, 'mark'), -118, -456, 46, 9, 8); clockTower(cells.at(-20, -610, 'mark'), 150, -430, 40, 8, -12); clockTower(cells.at(-20, -610, 'mark'), 214, -560, 52, 10, 4); clockTower(cells.at(-20, -610, 'mark'), -245, -590, 50, 10, 0);
  /* lamps along the avenue, the square and the cross streets */
  const lamps: [number, number][] = [];
  for (let z = -44; z > -560; z -= 21) for (const s of [-1, 1]) if (z > -236 || z < -296 || s < 0) lamps.push([AVENUE.x + s * (AVENUE.half - 1.6), z]);
  for (let x = 4; x <= 56; x += 17) { lamps.push([x, -241]); lamps.push([x, -286]); }
  for (let x = -80; x <= -36; x += 17) { lamps.push([x, -241]); lamps.push([x, -286]); }
  for (let z = -60; z > -540; z -= 26) { lamps.push([61, z]); lamps.push([-94, z]); }
  for (const [x, z] of lamps) { streetLamp(cells.at(x, z), x, 0.05, z, 4.6); pools.push({ x, y: 0.2, z, r: 7.5, color: z < -300 ? [0.3, 0.14, 0.045] : [0.52, 0.25, 0.08] }); }
  ctx.addStatic(lightPools(pools), { collide: false, shadow: false });
  square(cells);
  tower(cells.at(5, 5, 'tower'));
  cells.finish(ctx, m.materials, m.templates);
  return { lamps };
}

/** The square in front of the hotel: fountain, kiosk, benches */
function square(cells: Cells): void {
  const b = cells.at(5, -260);
  b.box('paving', 10, 0, -262, 82, 0.12, 40, [1.3, 1.25, 1.2], 'b');
  b.with(14, 0.12, -262, 0, () => {
    b.lathe('stone', 0, 0, 0, [[6.2, 0], [6.2, 0.7], [5.6, 0.7], [5.6, 0.45], [0, 0.45]], 36, [2, 1.9, 1.7], true); b.lathe('stone', 0, 0.4, 0, [[1, 0], [0.5, 0.6], [0.4, 2], [2.1, 2.7], [2.2, 2.9], [0.3, 2.8], [0.25, 4.2], [0.9, 4.6], [0.1, 4.8]], 20, [2, 1.9, 1.7]);
  });
  for (const x of [-20, -8, 30, 44]) b.with(x, 0.12, -252, 0, () => { for (let i = 0; i < 4; i++) b.box('wood', 0, 0.42, -0.18 + i * 0.12, 1.9, 0.04, 0.1, [1.2, 0.9, 0.7]); for (const s of [-0.8, 0.8]) b.box('iron', s, 0, 0, 0.06, 0.42, 0.45, [0.05, 0.05, 0.05]); });
}

/** Bell tower. The hide is the belfry, floor at BELL, open arches on all sides. */
function tower(b: Batch): void {
  const s: RGB = [2.1, 1.95, 1.7], pale: RGB = [0.95, 0.86, 0.7], dark = mul(s, 0.72), y = BELL, R = 2.75, wood: RGB = [0.75, 0.62, 0.5];
  b.with(0, 0, 0.6, 0, () => {
    b.box('stone', 0, 0, 0, 6.8, y - 1.1, 6.8, dark, 'b'); b.box('trimstone', 0, y - 1.1, 0, 7.5, 0.35, 7.5, s, ''); b.box('trimstone', 0, y - 0.75, 0, 7.1, 0.35, 7.1, s, ''); b.box('stone', 0, y - 0.4, 0, 6.7, 0.34, 6.7, s, '');
    b.quad('planks', [-3, y, 3], [3, y, 3], [3, y, -3], [-3, y, -3], wood);
    // Corner piers and columns, arches above
    for (const i of [-1, 1]) for (const k of [-1, 1]) b.box('stone', i * 2.95, y - 0.1, k * 2.95, 0.85, 5.6, 0.85, s, 'b');
    for (const yaw of [0, 90, 180, 270]) b.with(0, y, 0, yaw, () => {
      const north = yaw === 180, z = R + 0.2;
      for (const x of [-1.22, 1.22]) { b.box('trimstone', x, 0, z, 0.44, 0.22, 0.44, pale, 'b'); b.lathe('trimstone', x, 0.22, z, [[0.2, 0], [0.21, 0.05], [0.165, 0.12], [0.15, 1.9], [0.19, 1.98], [0.17, 2.04], [0.25, 2.26]], 20, pale); b.box('trimstone', x, 2.46, z, 0.56, 0.16, 0.56, pale, ''); }
      const bays: [number, number][] = [[-2.53, -1.0], [-1.0, 1.0], [1.0, 2.53]];
      for (const [x0, x1] of bays) {
        const c = (x0 + x1) / 2, w = (x1 - x0) / 2 - 0.12, spring = 2.62, top = 4.7, N = 12;
        for (const f of [-1, 1]) for (let i = 0; i < N; i++) { const a = Math.PI * (i / N), e = Math.PI * ((i + 1) / N), zf = z + f * 0.24, A: [number, number, number] = [c - Math.cos(a) * w, spring + Math.sin(a) * w, zf], B: [number, number, number] = [c - Math.cos(e) * w, spring + Math.sin(e) * w, zf];
          if (f > 0) b.quad('stone', [B[0], top, zf], [A[0], top, zf], A, B, s, -B[0], -top); else b.quad('stone', [A[0], top, zf], [B[0], top, zf], B, A, s, A[0], -top);
          if (f > 0) b.quad('trimstone', [A[0], A[1], z - 0.24], [B[0], B[1], z - 0.24], B, A, s); }
        for (const e of [x0, x1]) b.box('stone', e, spring, z, 0.26, top - spring, 0.48, s, '');
      }
      // Parapet. North side, seen from inside: left bay with a timber rail, middle solid, right bay open at floor level
      if (!north) b.box('stone', 0, 0, z, 5.1, 0.86, 0.42, s, 'b');
      else { b.box('stone', 0.85, 0, z - 0.04, 3.4, 0.66, 0.3, s, 'b'); b.box('stone', 0.85, 0.66, z - 0.04, 3.4, 0.09, 0.36, mul(s, 0.9), '');
        b.box('stone', -1.02, 0, z - 0.04, 0.36, 0.66, 0.3, s, 'b'); b.box('planks', 1.9, 1.24, z, 1.5, 0.17, 0.2, wood, ''); b.box('iron', -1.86, 0.92, z, 1.4, 0.05, 0.05, [0.06, 0.055, 0.05], ''); b.box('iron', -1.86, 0.62, z + 0.12, 1.4, 0.035, 0.035, [0.12, 0.07, 0.05], ''); }
      b.box('trimstone', 0, 4.7, z + 0.05, 6.6, 0.3, 0.7, s, '');
    });
    // Bell frame, ceiling and bell
    for (const x of [-1.5, -0.5, 0.5, 1.5]) b.box('planks', x, y + 4.25, 0, 0.24, 0.3, 5.6, wood, ''); for (const z of [-1.2, 1.2]) b.box('planks', 0, y + 3.95, z, 5.6, 0.3, 0.26, wood, ''); b.box('planks', 0, y + 4.55, 0, 5.8, 0.1, 5.8, mul(wood, 0.7), '');
    b.lathe('brass', 0, y + 2.55, 1.1, [[0.62, 0], [0.64, 0.06], [0.5, 0.3], [0.38, 0.75], [0.32, 1.05], [0.2, 1.2], [0, 1.22]], 28, [0.42, 0.28, 0.12]); b.lathe('brass', 0, y + 2.55, 1.1, [[0.56, 0.02], [0.34, 0.7], [0.0, 1.1]].reverse() as [number, number][], 28, [0.2, 0.13, 0.07]); b.box('planks', 0, y + 3.74, 1.1, 1.5, 0.26, 0.24, wood, '');
    // Clutter of a rarely visited loft
    b.box('planks', -2.05, y, 1.9, 0.7, 0.55, 0.55, [0.6, 0.5, 0.42], 'b'); b.box('planks', -2.05, y + 0.55, 1.9, 0.76, 0.05, 0.6, [0.7, 0.58, 0.48], ''); b.box('fabric', 1.9, y, 1.7, 0.75, 0.12, 0.5, [0.1, 0.11, 0.09], 'b'); b.lathe('fabric', 1.75, y + 0.12, 1.75, [[0.0, 0], [0.24, 0.02], [0.27, 0.12], [0.2, 0.22], [0, 0.24]], 12, [0.12, 0.12, 0.09]);
    b.bar('fabric', [0.12, y + 2.6, 1.1], [0.5, y + 0.02, 1.6], 0.035, [0.4, 0.32, 0.2], 6);
    for (let i = 0; i < 5; i++) b.box('planks', 2.3 - i * 0.035, y + i * 0.03, -0.3, 0.2, 0.03, 2.4 - i * 0.2, mul(wood, 0.7 + i * 0.1), '');
    b.lathe('slate', 0, y + 5, 0, [[5, 0], [3.6, 1.4], [1.2, 9], [0.1, 15]], 8, WHITE, true);
    /* nave below, running north */
    b.with(0, 0, -21.6, 90, () => { const w = 36, d = 15; b.box('wallB', 0, 0, 0, w, 17, d, [1.7, 1.55, 1.3], 'bt'); for (const q of [-1, 1]) { b.with(0, 0, 0, q > 0 ? 0 : 180, () => { b.quad('slate', [-w / 2 - 0.4, 16.6, d / 2 + 0.5], [w / 2 + 0.4, 16.6, d / 2 + 0.5], [w / 2 + 0.4, 26.5, 0], [-w / 2 - 0.4, 26.5, 0], [1.1, 1.1, 1.15]); for (let i = 0; i < 6; i++) { b.box('stone', -15 + i * 6, 0, d / 2 + 0.6, 1.1, 14, 1.3, dark, 'b'); b.put('glass', -12 + i * 6, 5, d / 2 + 0.03, 1.8, 8.5, 1, WHITE, [i + 40, 0.5, 1.8, 8.5]); } b.box('iron', 0, 16.4, d / 2 + 0.6, w + 0.8, 0.14, 0.16, [0.2, 0.2, 0.2]); }); }
      b.quad('wallB', [w / 2, 16.9, d / 2], [w / 2, 16.9, -d / 2], [w / 2, 26.4, 0], [w / 2, 26.4, 0], [1.7, 1.55, 1.3]); b.bar('slate', [-w / 2, 26.5, 0], [w / 2 + 0.4, 26.5, 0], 0.34, mul(WHITE, 0.8), 6); b.lathe('copper', 8, 24.5, 0, [[1.2, 0], [1.2, 2.6], [1.5, 2.8], [0.9, 4], [0.08, 9], [0, 9]], 8, [0.15, 0.31, 0.25], true); });
  });
}

/** Facade of the party building and the lower neighbour, without the terrace itself */
export function partyBuildings(b: Batch): void {
  house(b, { x: PARTY.x, z: PARTY.z, w: PARTY.w, d: PARTY.d, floors: 5, floorHeight: 4.1, seed: 5, roof: 'none', lit: 0.55, detail: 2, wall: 'flood', color: [1.5, 1.28, 1.04], shops: true });
  house(b, { x: LOWER.x, z: LOWER.z, w: LOWER.w, d: LOWER.d, floors: 4, floorHeight: 4.46, seed: 9, roof: 'none', lit: 0.4, detail: 2, wall: 'wallA', color: [1.7, 1.45, 1.15], shops: true });
  const y = LOWER.y, col: RGB = [1.7, 1.45, 1.15];
  b.quad('roofing', [LOWER.x - 12, y, LOWER.z + 9], [LOWER.x + 12, y, LOWER.z + 9], [LOWER.x + 12, y, LOWER.z - 9], [LOWER.x - 12, y, LOWER.z - 9], [1.5, 1.42, 1.35]);
  b.box('wallA', LOWER.x, y - 0.2, LOWER.z + 8.9, 24.1, 0.55, 0.3, col, 'b'); b.box('wallA', LOWER.x, y - 0.2, LOWER.z - 8.9, 24.1, 1, 0.3, col, 'b'); b.box('wallA', LOWER.x + 11.9, y - 0.2, LOWER.z, 0.3, 1, 18, col, 'b');
  for (const [w, z] of [[24.2, 8.9]] as [number, number][]) b.box('trimstone', LOWER.x, y + 0.35, LOWER.z + z, w, 0.09, 0.42, rgb('#d8cdb8', 1.8), '');
  const r = rng(4); chimney(b, LOWER.x + 3, y, LOWER.z - 7.4, 2.2, 2.1, r); chimney(b, LOWER.x - 6, y, LOWER.z - 7.4, 1.3, 1.7, r);
  // Stair house where the escape ends
  b.with(LOWER.x + 8.6, y, LOWER.z - 3.6, 0, () => {
    b.box('wallB', 0, 0, 0, 4.4, 2.9, 4, col, 'b'); b.box('roofing', 0, 2.9, 0, 4.9, 0.18, 4.5, [1.2, 1.15, 1.1], ''); b.box('iron', 0, 0.02, 2.03, 1.1, 2.15, 0.08, [0.13, 0.17, 0.16], 'n'); b.box('trimstone', 0, 2.17, 2.03, 1.3, 0.12, 0.14, [1.4, 1.35, 1.2], 'n'); b.box('iron', 0.42, 1.02, 2.1, 0.05, 0.16, 0.06, [0.5, 0.48, 0.44]);
    b.box('iron', 0, 2.45, 2.12, 0.34, 0.16, 0.2, [0.08, 0.08, 0.08]); b.box('lampglass', 0, 2.41, 2.14, 0.26, 0.05, 0.14, [0.9, 0.62, 0.34], '');
  });
  // Skylight, vents, washing line
  b.with(LOWER.x - 2, y, LOWER.z + 1.5, 0, () => { b.box('trimstone', 0, 0, 0, 3.4, 0.45, 2.2, [1.3, 1.25, 1.15], 'b'); b.quad('lampglass', [-1.6, 0.47, 1], [1.6, 0.47, 1], [1.6, 0.95, 0], [-1.6, 0.95, 0], [0.16, 0.1, 0.05]); b.quad('lampglass', [1.6, 0.47, -1], [-1.6, 0.47, -1], [-1.6, 0.95, 0], [1.6, 0.95, 0], [0.16, 0.1, 0.05]); for (let i = 0; i < 6; i++) b.bar('iron', [-1.6 + i * 0.64, 0.48, 1], [-1.6 + i * 0.64, 0.97, 0], 0.05, [0.07, 0.07, 0.07]); });
  for (const [x, z] of [[-9, 5], [4.5, 5.6], [7.4, 4.4]]) b.lathe('iron', LOWER.x + x, y, LOWER.z + z, [[0.16, 0], [0.16, 0.9], [0.3, 0.95], [0.02, 1.2]], 10, [0.42, 0.43, 0.42]);
  void balustrade;
}
