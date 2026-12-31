/** Whiteout: terrain, checkpoint architecture and dressing. x = east along the road, z = -478 is the road centre line. */
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MissionContext } from '../core/types';
import { createTerrain, fbm, lerp, loadMaterial, loadModel, noise2, paint, ridged, rng, scatter, smooth, type ModelKey, type Terrain, type TextureKey } from '../world';
import { TEXTURE_INFO, MODEL_INFO } from '../world/manifest';
import { createGlow, createLightCone, createVehicle } from '../world/vehicles';
import { Batch, fixedSnow, lightShadows, setCanopySnow, toned, type V3 } from './m03-kit';

export const ROAD_Z = -478;
export const EYE_Y = 45.3;
/** Road centre line as z(x) */
export const roadZ = (x: number): number => ROAD_Z + (x < -40 ? 0.00045 * (x + 40) ** 2 : x > 95 ? -0.0011 * (x - 95) ** 2 : 0);
export const roadY = (x: number): number => (x < -50 ? (x + 50) * 0.045 : x > 95 ? (x - 95) * 0.05 : 0);
const has = (k: string): boolean => k in TEXTURE_INFO;
const SNOW: V3 = [0.72, 0.75, 0.8], DIRTY: V3 = [0.46, 0.46, 0.47], ROCK: V3 = [0.115, 0.112, 0.118];
const tone = (k: TextureKey, c: V3, amount = 1): THREE.Color => toned(TEXTURE_INFO[k].average, c, amount);
const tex = (...keys: string[]): TextureKey => (keys.find(has) ?? 'rocky_terrain') as TextureKey;
export const hasModel = (k: string): k is ModelKey => k in MODEL_INFO;

export function height(x: number, z: number): number {
  const road = roadZ(x);
  const d = z - road; // > 0 is the player's side
  const level = roadY(x);
  let h: number;
  if (d <= 0) {
    const yard = smooth(-44, -34, x) * (1 - smooth(50, 58, x)) * 13;
    const up = Math.max(0, -d - 6.2 - yard * (1 - smooth(24, 90, -d)));
    const cliff = (17 + 15 * fbm(x, 40, 70, 3)) * smooth(1, 9 + 5 * noise2(x * 0.07, 3), up);
    const slope = Math.min(up, 260) * (0.5 + 0.22 * fbm(x + 90, z, 150, 3)) + Math.max(0, up - 260) * 0.18;
    const crags = ridged(x * 0.9, z, 130, 5) * smooth(4, 70, up) * 34;
    const peaks = ridged(x + 300, z * 0.8, 820, 6) * smooth(40, 620, up) * 430;
    h = level + cliff + slope + crags + peaks + fbm(x, z, 9, 3) * 0.9 * smooth(1, 8, up);
  } else {
    const yard = 2.6 * smooth(-44, -30, x) * (1 - smooth(54, 64, x));
    const down = Math.max(0, d - 6 - yard);
    const ravine = -30 + 12 * fbm(x, 0, 220, 3);
    const fall = lerp(level, ravine, smooth(0, 135, down)) - 2.6 * smooth(0, 7, down);
    // Player's hill: a ledge with a steep drop in front of it, then an even slope down to the ravine
    const lip = -1.25 - z;
    const ledge = 45 - 0.075 * (1.2 - z) + Math.max(0, z - 4.5) * 0.42 + fbm(x, z, 5, 2) * 0.05 + fbm(x + 9, z, 0.9, 3) * 0.035;
    const hill = lip < 0 ? ledge : 44.8 - Math.min(lip, 13) * 1.05 - Math.max(0, lip - 13) * 0.2;
    const west = Math.abs(x) * 0.05 * smooth(20, 200, Math.abs(x));
    h = lerp(fall, Math.max(fall, hill - west), smooth(150, 230, down));
    const calm = smooth(3, 26, down) * smooth(3, 40, Math.hypot(x, z));
    h += (fbm(x, z, 70, 4) * 6 + fbm(x, z, 14, 3) * 1.1) * calm;
    h += ridged(x, z, 420, 5) * (x < 0 ? 45 : 120) * smooth(130, 520, Math.abs(x)) * smooth(20, 200, down);
  }
  // Ploughed banks, open in front of the checkpoint
  const gap = smooth(-30, -22, x) * (1 - smooth(27, 34, x));
  const lumps = 0.55 + 0.6 * noise2(x * 0.35, z * 0.4);
  const bank = (at: number, w: number) => Math.exp(-(((Math.abs(d) - at) / w) ** 2));
  if (d > 0) h += bank(5.6, 0.85) * 0.75 * lumps * (1 - gap);
  else h += bank(5.4, 0.9) * 0.95 * lumps * (1 - smooth(-42, -36, x) * (1 - smooth(52, 58, x)));
  return h;
}

/** Road, wheel tracks and trodden yard, 0–1 */
const roadMask = (x: number, z: number): number => 1 - smooth(3.6, 4.7, Math.abs(z - roadZ(x)) + (noise2(x * 0.5, z * 0.5) - 0.5) * 1.1);
const yardMask = (x: number, z: number): number => {
  const d = z - roadZ(x);
  const yard = smooth(-40, -34, x) * (1 - smooth(50, 56, x)) * smooth(-19.5, -16, d) * (1 - smooth(6.4, 8.4, d));
  return Math.min(1, yard * (0.55 + 0.9 * noise2(x * 0.24, z * 0.24)));
};

export async function buildTerrain(ctx: MissionContext): Promise<Terrain> {
  const rockKey = tex('rock_dark', 'rock', 'cliff');
  const terrain = await createTerrain({
    size: 2600, center: [0, -700], height, segments: 512, macro: 0.16,
    focus: [
      { x: 0, z: 0, radius: 14, resolution: 0.25 }, { x: 8, z: -482, radius: 30, resolution: 0.4 },
      { x: -60, z: -474, radius: 26, resolution: 0.7 }, { x: 72, z: -480, radius: 24, resolution: 0.7 }, { x: -130, z: -470, radius: 34, resolution: 1.2 },
    ],
    layers: [
      { texture: tex('snow'), metres: 3.2, roughness: 1, normalScale: 1.5, tint: tone(tex('snow'), SNOW) },
      { texture: tex('snow_dirty', 'snow'), mask: yardMask, tint: tone(tex('snow_dirty', 'snow'), DIRTY) },
      { texture: tex('asphalt_snow', 'asphalt'), mask: roadMask, tint: tone(tex('asphalt_snow', 'asphalt'), [0.2, 0.205, 0.22], 0.9) },
      { texture: rockKey, slope: [38, 50], tint: tone(rockKey, ROCK), metres: 7 },
    ],
  });
  fixedSnow(terrain.material, 0);
  ctx.setGround(terrain.heightAt);
  ctx.addStatic(terrain.object);
  return terrain;
}

/** Conifers, denser on the flanks. Keeps the sight line to the road open. */
export async function plantTrees(ctx: MissionContext, terrain: Terrain): Promise<THREE.Object3D[]> {
  const ground = terrain.heightAt;
  const open = (x: number, z: number): number => {
    const d = z - roadZ(x);
    if (Math.abs(d) < 10) return 0;
    if (d < 0 && d > -24 && x > -46 && x < 100) return 0;
    if (z > -16) return 0;
    if (d > 0) {
      const sight = EYE_Y + ((EYE_Y - 0.4) * z) / 478;
      const wide = 10 + 46 * (-z / 478);
      if (ground(x, z) + 23 > sight && Math.abs(x) < wide + 14 * noise2(z * 0.05, 7)) return 0;
    }
    return fbm(x, z, 90, 3) > -0.12 ? 1 : 0.12;
  };
  const add = async (o: Parameters<typeof scatter>[0]) => {
    const { object } = await scatter({ detail: 0.75, ...o });
    setCanopySnow(object, 0.56, 0.36);
    ctx.addStatic(object);
    return object;
  };
  const [valley, slope] = await Promise.all([
    add({ model: ['fir_a', 'fir_b'], area: { x: 0, z: -255, width: 620, depth: 430 }, count: 1700, spacing: 3.8, ground, scale: [0.7, 1.15], slope: [0, 44], mask: open, seed: 4 }),
    add({ model: ['fir_a', 'fir_b'], area: { x: 0, z: -640, width: 900, depth: 300 }, count: 760, spacing: 4.6, ground, scale: [0.55, 1.0], slope: [0, 40], mask: open, seed: 9 }),
    add({ model: ['fir_young'], area: { x: 0, z: -470, width: 260, depth: 90 }, count: 90, spacing: 3, ground, scale: [0.4, 1.05], slope: [0, 40], mask: (x, z) => (Math.abs(z - roadZ(x)) > 9 && (z > roadZ(x) || Math.abs(x) > 60 || z < roadZ(x) - 24) ? (ground(x, z) < -3 || Math.abs(x) > 34 ? 1 : 0) : 0), seed: 5 }),
    // The hide: boughs left and right of the ledge
    add({ model: ['fir_young'], points: [{ x: -4.1, z: -3.7, yaw: 1.1, scale: 1.0 }, { x: -5.6, z: -0.6, yaw: 2, scale: 1.15 }, { x: 5.4, z: -5.2, yaw: 0.4, scale: 0.92 }, { x: 7.2, z: -0.4, yaw: 3.4, scale: 1.2 }], ground, seed: 2, collide: false }),
    add({ model: ['fir_b', 'fir_a'], points: [{ x: -11, z: 3, scale: 0.9 }, { x: 12, z: 4.5, scale: 1 }, { x: -4, z: 13, scale: 1 }, { x: 6, z: 15, scale: 0.85 }, { x: -19, z: -12, scale: 0.85 }, { x: 22, z: -14, scale: 0.8 }], ground, seed: 12 }),
  ]);
  return [valley, slope];
}

/** Rounded boulder when no scan is available */
export function lump(seed: number, size: V3, detail = 12): THREE.BufferGeometry {
  const sphere = new THREE.IcosahedronGeometry(0.5, detail);
  sphere.deleteAttribute('normal');
  sphere.deleteAttribute('uv');
  const g = mergeVertices(sphere, 1e-4);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = 1 + fbm(v.x * 10 + seed * 13 + v.y * 6, v.z * 10 - v.y * 7, 9, 5) * 0.5 - 0.16 * noise2(v.x * 5 + seed * 1.7, v.z * 5 + v.y * 4);
    v.multiplyScalar(n);
    v.y = Math.max(v.y, -0.36);
    p.setXYZ(i, v.x * size[0], v.y * size[1], v.z * size[2]);
  }
  g.computeVertexNormals();
  return g;
}

export async function placeRocks(ctx: MissionContext, terrain: Terrain): Promise<void> {
  const ground = terrain.heightAt;
  const key = tex('rock_dark', 'rock', 'cliff');
  const rock = await loadMaterial(key, { tint: tone(key, ROCK) });
  const b = new Batch();
  const put = (seed: number, x: number, z: number, size: V3, sink = 0.3, yaw = 0) => b.add(rock, 'rock', lump(seed, size), { at: [x, ground(x, z) + size[1] * (0.5 - sink), z], yaw });
  put(1, -2.15, -1.95, [2.0, 1.25, 1.3], 0.3, 20);
  put(5, -4.6, 0.4, [2.4, 2.1, 2.2], 0.3);
  put(7, 5.0, 0.2, [2.2, 1.9, 2.4], 0.3, 60);
  put(9, -3.3, -3.0, [1.7, 2.0, 1.4], 0.3, 60);
  put(21, 2.2, -2.3, [1.7, 1.35, 1.1], 0.3, 10);
  const r = rng(31);
  for (let i = 0; i < 26; i++) {
    const x = -36 + r() * 88, z = roadZ(x) - 18.6 - r() * 1.6, s = 0.5 + r() * r() * 2.2;
    put(40 + i, x, z, [s * 1.3, s, s * 1.1], 0.25, r() * 360);
  }
  ctx.addStatic(b.build('rocks'));
  // Fallen trunk, snow on top: rest for a crouched shot
  const bark = await loadMaterial('wood_barn', { tint: '#8d8176' });
  const log = new Batch();
  const y = ground(2.4, -1.0);
  log.add(bark, 'wood', new THREE.CylinderGeometry(0.2, 0.24, 3.0, 18, 3).rotateZ(Math.PI / 2), { at: [3.75, y + 0.66, -1.02], roll: 3 });
  for (const [x, dy] of [[2.7, 0], [4.6, 0.05]] as const) log.add(rock, 'rock', lump(80 + x * 10, [0.95, 0.9, 0.8]), { at: [x, y + 0.2 + dy, -1.05] });
  ctx.addStatic(log.build('log'));
}

function board(lines: string[], w: number, h: number, back: string, ink: string): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = Math.round((512 * h) / w);
  const g = c.getContext('2d')!;
  g.fillStyle = back;
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = ink;
  g.lineWidth = 8;
  g.strokeRect(12, 12, c.width - 24, c.height - 24);
  g.fillStyle = ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const size = Math.min(72, (c.height - 50) / lines.length * 0.72);
  g.font = `700 ${size}px "Helvetica Neue", Arial, sans-serif`;
  lines.forEach((l, i) => g.fillText(l, c.width / 2, (c.height * (i + 0.5 + 0.1)) / (lines.length + 0.2), c.width - 50));
  const r = rng(5);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(40,42,46,${r() * 0.14})`;
    g.fillRect(r() * c.width, r() * c.height, 1 + r() * 5, 1 + r() * 26);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 });
}

export interface Checkpoint {
  door: THREE.Group;
  fire: V3;
  chimney: V3;
  sock: V3;
  lights: { fire: THREE.PointLight; hut: THREE.PointLight; flood: THREE.SpotLight };
  generator: V3;
  updateGlow(camera: THREE.Camera): void;
}

export async function buildCheckpoint(ctx: MissionContext, terrain: Terrain): Promise<Checkpoint> {
  const ground = terrain.heightAt;
  const [planks, barn, concrete, panels, corrugated, rust, snowMat, rusty] = await Promise.all([
    loadMaterial('wood_planks', { streaks: 0.4, grime: { base: 0, height: 0.7, strength: 0.7 } }),
    loadMaterial('wood_barn', { tint: '#a9b7a4', streaks: 0.5 }),
    loadMaterial(tex('concrete_dirty', 'concrete'), { tint: tone(tex('concrete_dirty', 'concrete'), [0.24, 0.24, 0.24]), streaks: 0.7, grime: { base: 0, height: 1.4, strength: 0.5 } }),
    loadMaterial('concrete_panels', { streaks: 0.7, tint: tone('concrete_panels', [0.2, 0.2, 0.2]) }),
    loadMaterial('corrugated', { tint: '#c7ccd2' }),
    loadMaterial('metal_rust', { tint: '#8f7d70' }),
    loadMaterial('snow' as TextureKey, { tint: tone('snow' as TextureKey, SNOW), repeat: 0.35 }),
    loadMaterial('metal_painted', {}),
  ]);
  const steel = paint('#3a3f43', { roughness: 0.55, metalness: 0.6 });
  const galv = paint('#8d9498', { roughness: 0.5, metalness: 0.7 });
  const red = paint('#a3201c', { roughness: 0.5, snow: false });
  const white = paint('#d8dad6', { roughness: 0.55, snow: false });
  const green = paint('#33443a', { roughness: 0.6 });
  const black = paint('#17181a', { roughness: 0.8 });
  const yellow = paint('#b98a18', { roughness: 0.55 });
  const canvas = paint('#4d5140', { roughness: 0.95 });
  const warm = new THREE.MeshStandardMaterial({ color: '#4a3a28', emissive: '#ff9c46', emissiveIntensity: 1.5, roughness: 1 });
  const pane = new THREE.MeshPhysicalMaterial({ color: '#1a1c1e', roughness: 0.08, transparent: true, opacity: 0.35 });
  const b = new Batch();

  /* Guard hut, front (door) towards the player */
  const hut: V3 = [9, 0, -489];
  b.within(hut, 0, () => {
    const w = 6, d = 4, t = 0.18, H = 2.55;
    b.box(concrete, 'concrete', [w + 0.3, 0.5, d + 0.3], { at: [0, 0.02, 0] });
    const wall = (size: V3, at: V3) => b.box(planks, 'wood', size, { at });
    wall([w, H, t], [0, 0.25 + H / 2, -d / 2]);
    wall([t, H, d], [-w / 2, 0.25 + H / 2, 0]);
    wall([t, H, d], [w / 2, 0.25 + H / 2, 0]);
    // Front wall with window (x -2.1…-0.3) and door (x 1.05…1.95)
    wall([0.9, H, t], [-2.55, 0.25 + H / 2, d / 2]);
    wall([1.8, 0.95, t], [-1.2, 0.25 + 0.475, d / 2]);
    wall([1.8, 0.55, t], [-1.2, 0.25 + H - 0.275, d / 2]);
    wall([1.35, H, t], [0.375, 0.25 + H / 2, d / 2]);
    wall([1.05, H, t], [2.475, 0.25 + H / 2, d / 2]);
    wall([0.9, 0.5, t], [1.5, 0.25 + H - 0.25, d / 2]);
    for (const [x, y, sx, sy] of [[-2.1, 1.65, 0.09, 1.15], [-0.3, 1.65, 0.09, 1.15], [-1.2, 1.18, 1.95, 0.1], [-1.2, 2.24, 1.95, 0.09], [-1.2, 1.7, 0.05, 1.0]] as const) b.box(white, 'wood', [sx, sy, 0.26], { at: [x, y, d / 2] });
    for (const [x, y, sx, sy] of [[1.02, 1.3, 0.1, 2.15], [1.98, 1.3, 0.1, 2.15], [1.5, 2.34, 1.06, 0.1]] as const) b.box(barn, 'wood', [sx, sy, 0.28], { at: [x, y, d / 2] });
    // Lit interior behind window and door
    b.box(warm, 'wood', [w - 0.5, H - 0.1, 0.04], { at: [0, 0.3 + H / 2, -d / 2 + 0.45] });
    b.box(barn, 'wood', [1.4, 0.06, 0.7], { at: [-1.3, 1.02, 0.9] });
    b.cyl(steel, 'metal', 0.28, 0.28, 0.9, { at: [0.4, 0.7, -1.1] });
    // Mono-pitch roof with thick snow and a hanging lip
    b.box(corrugated, 'metal', [w + 1.1, 0.09, d + 1.5], { at: [0, 0.25 + H + 0.26, 0.15], pitch: 5 });
    b.box(barn, 'wood', [w + 1.1, 0.2, 0.06], { at: [0, 0.25 + H + 0.12, d / 2 + 0.9] });
    b.box(snowMat, 'snow', [w + 1.05, 0.42, d + 1.42], { at: [0, 0.25 + H + 0.5, 0.17], pitch: 5, bevel: 0.16 });
    for (let i = 0; i < 26; i++) b.cyl(pane, 'glass', 0.002, 0.022, 0.12 + 0.35 * noise2(i * 1.7, 4), { at: [-3.4 + i * 0.27, 0.25 + H - 0.05 - 0.1 * noise2(i * 1.7, 4), d / 2 + 0.95], sides: 5 });
    b.cyl(rust, 'metal', 0.09, 0.09, 1.5, { at: [2.1, 3.75, -1.0] });
    b.cyl(rust, 'metal', 0.17, 0.05, 0.16, { at: [2.1, 4.6, -1.0] });
    // Door lamp, junction box, bench, shovels, crates
    b.cyl(steel, 'metal', 0.14, 0.05, 0.14, { at: [1.5, 2.72, d / 2 + 0.28] });
    b.rod(steel, 'metal', [1.5, 2.8, d / 2], [1.5, 2.8, d / 2 + 0.28], 0.015);
    b.box(galv, 'metal', [0.34, 0.46, 0.16], { at: [2.6, 1.5, d / 2 + 0.16] });
    b.rod(black, 'metal', [2.6, 1.7, d / 2 + 0.12], [2.6, 2.7, d / 2 + 0.12], 0.02);
    b.box(barn, 'wood', [1.5, 0.05, 0.36], { at: [-1.2, 0.68, d / 2 + 0.42] });
    for (const x of [-1.8, -0.6]) b.box(barn, 'wood', [0.06, 0.45, 0.34], { at: [x, 0.42, d / 2 + 0.42] });
    b.rod(barn, 'wood', [0.45, 0.25, d / 2 + 0.42], [0.3, 1.55, d / 2 + 0.12], 0.02);
    b.box(steel, 'metal', [0.28, 0.4, 0.03], { at: [0.47, 0.32, d / 2 + 0.44], pitch: -18 });
    // Path stones / step
    b.box(concrete, 'concrete', [1.3, 0.16, 0.7], { at: [1.5, 0.06, d / 2 + 0.5] });
    // Aerial
    b.rod(galv, 'metal', [-2.6, 2.9, -1.6], [-2.6, 7.4, -1.6], 0.025);
    for (const [y, l] of [[6.9, 0.7], [6.5, 0.9], [6.1, 1.1]] as const) b.rod(galv, 'metal', [-2.6 - l / 2, y, -1.6], [-2.6 + l / 2, y, -1.6], 0.012);
  });

  /* Boom barrier across the road */
  b.within([4, 0, -478], 0, () => {
    b.box(yellow, 'metal', [0.42, 1.15, 0.42], { at: [0, 0.57, -5.2] });
    b.box(black, 'metal', [0.46, 0.1, 0.46], { at: [0, 1.17, -5.2] });
    b.box(steel, 'metal', [0.3, 0.42, 0.7], { at: [0, 1.0, -6.0] });
    for (let i = 0; i < 12; i++) b.box(i % 2 ? white : red, 'metal', [0.075, 0.13, 0.82], { at: [0.27, 1.02, -4.9 + i * 0.8], bevel: 0.01 });
    for (let i = 0; i < 9; i++) b.rod(i % 2 ? white : red, 'metal', [0.27, 0.95, -4.3 + i * 0.95], [0.27, 0.42, -4.3 + i * 0.95], 0.011);
    b.rod(steel, 'metal', [0.27, 0.42, -4.4], [0.27, 0.42, 3.4], 0.012);
    b.box(steel, 'metal', [0.12, 1.0, 0.12], { at: [0.27, 0.45, 4.55] });
    b.box(steel, 'metal', [0.3, 0.06, 0.2], { at: [0.27, 0.93, 4.55] });
  });
  // Round stop disc and boards
  const discs = new Batch();
  discs.add(red, 'metal', new THREE.CylinderGeometry(0.36, 0.36, 0.02, 40).rotateX(Math.PI / 2).rotateY(-Math.PI / 2), { at: [4.2, 1.35, -478] });
  discs.add(white, 'metal', new THREE.CylinderGeometry(0.27, 0.27, 0.03, 40).rotateX(Math.PI / 2).rotateY(-Math.PI / 2), { at: [4.19, 1.35, -478] });
  ctx.addStatic(discs.build('disc'));
  const sign = (lines: string[], w: number, h: number, at: V3, yaw: number, back: string, ink: string) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), board(lines, w, h, back, ink));
    m.position.set(...at);
    m.rotation.y = (yaw * Math.PI) / 180;
    m.castShadow = true;
    m.userData.surface = 'metal';
    ctx.addStatic(m);
    b.within([at[0], 0, at[2]], yaw, () => {
      b.box(galv, 'metal', [w + 0.05, h + 0.05, 0.03], { at: [0, at[1], -0.025] });
      for (const x of [-w * 0.35, w * 0.35]) b.rod(galv, 'metal', [x, -0.3, -0.06], [x, at[1] + h / 2, -0.06], 0.03);
      b.box(snowMat, 'snow', [w + 0.06, 0.09, 0.12], { at: [0, at[1] + h / 2 + 0.05, -0.02], bevel: 0.03 });
    });
  };
  sign(['CONTROL POINT 4', 'ENGINE OFF', 'PAPERS READY'], 1.9, 1.15, [-15, 1.75, -472.4], -8, '#c9ccc6', '#23272b');
  sign(['KARVEN PASS', '1 940 m', 'CHAINS REQUIRED'], 2.3, 1.3, [24.2, 1.95, -486.4], 6, '#24425e', '#dfe4e6');

  /* Generator, fuel, crates, flood mast */
  b.within([15.8, 0, -488.6], -6, () => {
    b.box(green, 'metal', [2.0, 1.05, 0.95], { at: [0, 0.78, 0], bevel: 0.05 });
    b.box(black, 'metal', [0.75, 0.55, 0.02], { at: [-0.45, 0.82, 0.485] });
    for (let i = 0; i < 7; i++) b.box(steel, 'metal', [0.72, 0.025, 0.05], { at: [-0.45, 0.6 + i * 0.075, 0.5], pitch: 30, bevel: 0 });
    b.box(galv, 'metal', [0.5, 0.36, 0.02], { at: [0.5, 0.95, 0.487] });
    b.rod(black, 'metal', [0.75, 1.3, -0.2], [0.75, 1.75, -0.2], 0.035);
    for (const z of [-0.4, 0.4]) b.box(steel, 'metal', [2.2, 0.12, 0.08], { at: [0, 0.18, z] });
  });
  const olive = hasModel('metal_jerrycan_green') ? null : green;
  if (olive) for (const [x, z, yaw] of [[17.4, -487.6, 10], [17.75, -487.7, -8], [18.0, -488.1, 40]] as const) b.box(olive, 'metal', [0.34, 0.47, 0.17], { at: [x, 0.24, z], yaw, bevel: 0.03 });
  const mast: V3 = [20.5, 0, -487.2];
  b.within(mast, 0, () => {
    b.box(yellow, 'metal', [1.1, 0.5, 0.8], { at: [0, 0.4, 0], bevel: 0.04 });
    for (const [x, z] of [[1.1, 0.7], [-1.1, 0.7], [1.1, -0.7], [-1.1, -0.7]] as const) b.rod(steel, 'metal', [x * 0.4, 0.4, z * 0.4], [x, 0.02, z], 0.03);
    b.rod(galv, 'metal', [0, 0.5, 0], [0, 5.6, 0], 0.05);
    b.rod(galv, 'metal', [-0.75, 5.5, 0], [0.75, 5.5, 0], 0.03);
    for (const x of [-0.55, 0.55]) b.box(steel, 'metal', [0.5, 0.36, 0.2], { at: [x, 5.55, 0.12], yaw: -38, pitch: 24 });
  });
  b.tube(black, 'metal', [[16.7, 0.06, -488.1], [18, 0.04, -487.2], [19.2, 0.05, -487.7], [20.2, 0.1, -487.2]], 0.022);
  b.tube(black, 'metal', [[14.9, 0.06, -488.0], [13.6, 0.05, -486.6], [12.3, 0.05, -486.7], [11.6, 1.2, -486.85]], 0.018);

  /* Fire barrel */
  const fire: V3 = [14.4, 0, -477.9];
  b.within(fire, 0, () => {
    b.add(rusty, 'metal', new THREE.CylinderGeometry(0.29, 0.29, 0.86, 28, 1, true), { at: [0, 0.43, 0] });
    for (const y of [0.02, 0.3, 0.58, 0.86]) b.add(rust, 'metal', new THREE.TorusGeometry(0.292, 0.012, 6, 28).rotateX(Math.PI / 2), { at: [0, y, 0] });
    for (let i = 0; i < 6; i++) b.rod(barn, 'wood', [Math.cos(i) * 0.2, 0.5, Math.sin(i) * 0.2], [Math.cos(i + 2.4) * 0.26, 1.02 + 0.1 * noise2(i, 2), Math.sin(i + 2.4) * 0.26], 0.03, 6);
    for (let i = 0; i < 9; i++) b.box(barn, 'wood', [0.09, 0.09, 0.7], { at: [1.7 + (i % 3) * 0.12, 0.06 + Math.floor(i / 3) * 0.09, -1.9], yaw: 8 });
  });

  /* Crates, pallets, sandbags at the hut corner and chicane */
  for (const [x, y, z, s, yaw] of [[5.0, 0.36, -486.3, 0.7, 12], [4.95, 0.98, -486.35, 0.55, -8], [4.15, 0.31, -486.6, 0.6, 32]] as const) {
    b.box(barn, 'wood', [s * 1.25, s, s], { at: [x, y, z], yaw });
    for (const e of [-1, 1]) b.box(planks, 'wood', [s * 1.3, 0.07, s * 1.04], { at: [x, y + e * s * 0.42, z], yaw });
  }
  const bags = rng(8);
  const sandbags = (x0: number, z0: number, yaw: number, n: number, rows: number) => b.within([x0, 0, z0], yaw, () => {
    for (let r = 0; r < rows; r++) for (let i = 0; i < n - (r % 2); i++) b.add(canvas, 'fabric', new THREE.SphereGeometry(0.5, 14, 10).scale(0.62, 0.24, 0.36), { at: [(i - n / 2 + (r % 2) / 2) * 0.55, 0.1 + r * 0.18, (bags() - 0.5) * 0.05], yaw: (bags() - 0.5) * 10 });
  });
  sandbags(-23.5, -471.6, 4, 7, 5);
  sandbags(-26, -472.4, 80, 4, 5);

  /* Concrete barriers forming a chicane */
  const profile = new THREE.Shape([[-0.3, 0], [0.3, 0], [0.3, 0.1], [0.13, 0.34], [0.09, 0.9], [-0.09, 0.9], [-0.13, 0.34], [-0.3, 0.1]].map(([x, y]) => new THREE.Vector2(x, y)));
  for (const [x, z, yaw] of [[-19.5, -481.6, 88], [-17.4, -481.7, 91], [-30, -474.3, 90], [-32.1, -474.3, 88], [1.4, -485.2, 4], [27.6, -474.0, 90], [29.8, -473.9, 87], [32, -474.1, 90]] as const)
    b.add(concrete, 'concrete', new THREE.ExtrudeGeometry(profile, { depth: 2, bevelEnabled: false }).translate(0, 0, -1), { at: [x, ground(x, z) - 0.02, z], yaw });

  /* Snow poles, guard rail, avalanche gallery */
  for (let x = -330; x < 200; x += 14) for (const s of [-1, 1]) {
    if ((x > -44 && x < 56) || (x > 56 && x < 104)) continue;
    const z = roadZ(x) + s * 6.4, y = ground(x, z);
    for (let k = 0; k < 5; k++) b.rod(k % 2 ? white : red, 'wood', [x, y - 0.2 + k * 0.5, z], [x, y + 0.3 + k * 0.5, z], 0.035, 7);
  }
  const rail = (from: number, to: number) => {
    for (let x = from; x < to; x += 2) {
      const z0 = roadZ(x) + 7.3, z1 = roadZ(x + 2) + 7.3, y0 = ground(x, z0), y1 = ground(x + 2, z1);
      for (const dy of [0.5, 0.66]) b.rod(galv, 'metal', [x, y0 + dy, z0], [x + 2.02, y1 + dy, z1], 0.065, 6);
      if (Math.round((x - from) / 2) % 2 === 0) b.box(galv, 'metal', [0.1, 1.2, 0.06], { at: [x, y0 + 0.2, z0 + 0.1] });
    }
  };
  rail(-200, -46);
  rail(34, 56);
  const g0 = 58, g1 = 92;
  b.box(panels, 'concrete', [g1 - g0, 6.4, 0.6], { at: [(g0 + g1) / 2, 2.6, -484.9] });
  b.box(panels, 'concrete', [g1 - g0 + 1.2, 0.75, 14.2], { at: [(g0 + g1) / 2, 5.55, -478.6] });
  b.box(snowMat, 'snow', [g1 - g0 + 1.1, 0.9, 13.9], { at: [(g0 + g1) / 2, 6.2, -478.7], bevel: 0.35 });
  for (let x = g0 + 0.4; x < g1 - 9; x += 4.2) b.box(panels, 'concrete', [0.65, 5.4, 0.8], { at: [x, 2.55, -472.6] });
  b.box(panels, 'concrete', [12, 5.6, 0.6], { at: [g1 - 5.5, 2.55, -472.5] });
  b.box(panels, 'concrete', [21, 0.8, 0.4], { at: [g0 + 10.4, 0.15, -472.4] });
  for (let i = 0; i < 60; i++) b.cyl(pane, 'glass', 0.004, 0.035, 0.2 + 0.9 * noise2(i * 1.3, 9), { at: [g0 + i * 0.57, 5.1 - 0.4 * noise2(i * 1.3, 9), -471.55], sides: 5 });

  /* Power line up the valley */
  const poles: V3[] = [-150, -105, -62, -20, 23].map((x) => { const z = roadZ(x) - 13.5 - (x > -50 ? 6 : 0); return [x, ground(x, z), z]; });
  poles.forEach(([x, y, z], i) => {
    b.rod(barn, 'wood', [x, y - 0.5, z], [x, y + 8.6, z], 0.13, 10);
    b.box(barn, 'wood', [0.14, 0.14, 2.1], { at: [x, y + 8.1, z] });
    if (!i) return;
    const [px, py, pz] = poles[i - 1];
    for (const o of [-0.9, 0, 0.9]) b.tube(black, 'metal', Array.from({ length: 7 }, (_, k): V3 => { const t = k / 6; return [px + (x - px) * t, lerp(py, y, t) + 8.3 - 1.5 * Math.sin(Math.PI * t), pz + (z - pz) * t + o]; }), 0.018, 5);
  });
  // Windsock mast on the open shoulder
  const sock: V3 = [-9.5, 5.6, -471.6];
  b.rod(galv, 'metal', [sock[0], ground(sock[0], sock[2]) - 0.2, sock[2]], [sock[0], 5.95, sock[2]], 0.045);
  for (let k = 0; k < 4; k++) b.rod(k % 2 ? white : red, 'metal', [sock[0], 1 + k * 0.5, sock[2]], [sock[0], 1.5 + k * 0.5, sock[2]], 0.052);
  ctx.addStatic(b.build('checkpoint'));

  /* Hut door, hinged */
  const door = new THREE.Group();
  door.position.set(hut[0] + 1.06, 0.25, hut[2] + 2.0);
  const leaf = new Batch();
  leaf.box(green, 'wood', [0.87, 2.03, 0.05], { at: [0.44, 1.02, 0] });
  leaf.box(barn, 'wood', [0.74, 0.1, 0.07], { at: [0.44, 0.5, 0] });
  leaf.box(barn, 'wood', [0.74, 0.1, 0.07], { at: [0.44, 1.55, 0] });
  leaf.rod(galv, 'metal', [0.78, 1.0, 0.06], [0.78, 1.14, 0.06], 0.014);
  door.add(leaf.build('door'));
  ctx.addDynamic(door);

  /* Parked trucks */
  const trucks = await Promise.all([
    createVehicle({ kind: 'box-truck', color: '#5c3327', cargoColor: '#8a8f8c', dirt: 0.7, snow: 0.9, seed: 4 }),
    createVehicle({ kind: 'box-truck', color: '#2f4a5c', cargoColor: '#6f6a5c', dirt: 0.6, snow: 1, seed: 11 }),
    createVehicle({ kind: 'tipper-truck', color: '#b8791e', dirt: 0.7, snow: 0.8, seed: 21 }),
    createVehicle({ kind: 'pickup', color: '#48524a', dirt: 0.6, snow: 1, seed: 8 }),
  ]);
  const park: [number, number, number][] = [[34.5, -485.6, -90], [45.5, -486.2, -92], [-26, -487.4, 90], [-13.5, -488.8, 78]];
  trucks.forEach((t, i) => {
    const [x, z, yaw] = park[i];
    t.object.position.set(x, ground(x, z), z);
    t.object.rotation.y = (yaw * Math.PI) / 180;
    t.setLights({ tail: i === 0 ? 0.6 : 0 });
    lightShadows(t.object);
    ctx.addStatic(t.object);
  });

  /* Real light sources */
  const fireLight = new THREE.PointLight('#ff8a3a', 60, 22, 2);
  fireLight.position.set(fire[0], 1.45, fire[2]);
  const hutLight = new THREE.PointLight('#ffc98a', 26, 16, 2);
  hutLight.position.set(hut[0] + 1.5, 2.55, hut[2] + 2.75);
  const flood = new THREE.SpotLight('#ffe6c2', 1150, 60, 0.62, 0.65, 2);
  flood.position.set(mast[0] - 0.3, 5.5, mast[2] + 0.3);
  flood.target.position.set(3, 0, -476.5);
  ctx.scene.add(fireLight, hutLight, flood, flood.target);
  const glows = [
    { at: [mast[0] - 0.62, 5.5, mast[2] + 0.28] as V3, g: createGlow('#ffe9cc', 2.2, new THREE.Vector3(-0.62, -0.25, 0.74).normalize()), v: 3 },
    { at: [mast[0] + 0.48, 5.5, mast[2] + 0.28] as V3, g: createGlow('#ffe9cc', 2.2, new THREE.Vector3(-0.62, -0.25, 0.74).normalize()), v: 3 },
    { at: [hut[0] + 1.5, 2.62, hut[2] + 2.3] as V3, g: createGlow('#ffc070', 1.1), v: 2 },
  ];
  for (const { at, g, v } of glows) {
    g.object.position.set(...at);
    g.set(v);
    ctx.scene.add(g.object);
  }
  const cone = createLightCone('#ffe2ba', 24, 0.42, 0.3);
  cone.object.position.copy(flood.position);
  cone.object.lookAt(flood.target.position);
  cone.set(1);
  ctx.scene.add(cone.object);

  return {
    door, fire: [fire[0], 0.88, fire[2]], chimney: [hut[0] + 2.1, 4.7, hut[2] - 1], sock, generator: [16.5, 1.8, -488.8],
    lights: { fire: fireLight, hut: hutLight, flood },
    updateGlow: (camera) => glows.forEach(({ g }) => g.update(camera)),
  };
}

/** Scanned props when the kit has them */
export async function placeModels(ctx: MissionContext, terrain: Terrain): Promise<void> {
  const list: [string, number, number, number, number, number?][] = [
    ['metal_jerrycan_green', 17.4, 0, -487.5, 10], ['metal_jerrycan_green', 17.72, 0, -487.6, -12], ['Barrel_02', 18.9, 0, -489.0, 20], ['Barrel_01', 19.6, 0, -489.3, 70],
    ['Barrel_02', -11.2, 0, -485.0, 0], ['wooden_military_crate', 6.2, 0, -486.35, 8], ['old_military_crate', -21.6, 0, -472.6, 14], ['old_tyre', -20.2, 0, -484.8, 0],
    ['cement_bag', 26.6, 0, -487.6, 30], ['wooden_crate_02', 27.4, 0, -488.6, 12], ['wooden_crate_01', 28.6, 0, -488.8, -20], ['propane_tank', 12.55, 0.05, -487.2, 0],
  ];
  await Promise.all(list.filter(([k]) => hasModel(k)).map(async ([k, x, y, z, yaw, s]) => {
    const o = (await loadModel(k as ModelKey)).instantiate();
    o.position.set(x, terrain.heightAt(x, z) + y, z);
    o.rotation.y = (yaw * Math.PI) / 180;
    o.scale.setScalar(s ?? 1);
    ctx.addStatic(o);
  }));
}
