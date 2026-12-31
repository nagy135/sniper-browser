/** The Long One: desert terrain, mud-brick fort, hide under the overhang. Fort coordinates are local to FORT (x east, z towards the player). */
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MissionContext } from '../core/types';
import { createTerrain, fbm, foliageOptions, lerp, loadMaterial, loadModel, noise2, paint, patchSurface, rng, scatter, smooth, type ModelKey, type Terrain, type TextureKey } from '../world';
import { MODEL_INFO, TEXTURE_INFO } from '../world/manifest';
import { Batch, toned, type V3 } from './m03-kit';

export const FORT_Z = -1141;
export const LEVEL = 40;
export const EDGE = 96;
export const BALCONY = 4.3, TERRACE = 4.5, ROOF = 9.3, TOWER = 15.5;
const has = (k: string): boolean => k in TEXTURE_INFO;
const tex = (...keys: string[]): TextureKey => (keys.find(has) ?? 'dry_ground') as TextureKey;
const hasModel = (k: string): boolean => k in MODEL_INFO;
const tone = (k: TextureKey, c: V3, amount = 1): THREE.Color => toned(TEXTURE_INFO[k].average, c, amount);
const SAND: V3 = [0.4, 0.29, 0.185], EARTH: V3 = [0.33, 0.225, 0.14], ROCK: V3 = [0.27, 0.16, 0.098], GRAVEL: V3 = [0.36, 0.27, 0.185], MUD: V3 = [0.4, 0.285, 0.18];

/** Track from the gate down to the wadi: x, z, height */
export const TRACK: V3[] = [[18, -1142, 40], [44, -1143, 40], [84, -1139, 38], [150, -1112, 31], [212, -1060, 23], [236, -990, 17], [205, -915, 11.5], [130, -850, 7.5], [70, -770, 5], [58, -680, 2.5], [90, -600, -3], [170, -520, -3.5], [300, -470, 0], [460, -440, 4]];
function onTrack(x: number, z: number): { d: number; y: number } {
  let d = Infinity, y = 0;
  if (x < -2 || x > 480 || z < -1163 || z > -420) return { d, y };
  for (let i = 0; i + 1 < TRACK.length; i++) {
    const [ax, az, ay] = TRACK[i], [bx, bz, by] = TRACK[i + 1], dx = bx - ax, dz = bz - az;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const q = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (q < d) [d, y] = [q, ay + (by - ay) * t];
  }
  return { d, y };
}
const wadiZ = (x: number): number => -545 + 62 * Math.sin(x / 165 + 0.6) + 22 * Math.sin(x / 61);
const wadi = (x: number, z: number): number => 1 - smooth(20, 44, Math.abs(z - wadiZ(x)) + fbm(x, z, 40, 2) * 12);
const MESAS: [number, number, number, number][] = [[-330, -2350, 250, 175], [330, -2820, 360, 230], [-1080, -2150, 330, 210], [1010, -2080, 300, 190], [-760, -1230, 170, 105], [820, -1290, 200, 130], [-60, -3500, 520, 300], [1800, -2900, 420, 260], [-1900, -3000, 460, 250]];

export function height(x: number, z: number): number {
  const lipLine = -1.5 - smooth(9, 60, Math.abs(x)) * (10 + 46 * noise2(x * 0.021 + 5, 2.5)) + fbm(x, 3, 9, 2) * 0.7 * smooth(3, 8, Math.abs(x));
  const lip = lipLine - z;
  const top = EDGE + 0.045 * Math.min(0, z) + Math.max(0, z - 5) * 0.2 + smooth(8, 40, Math.abs(x)) * (4 + 8 * fbm(x, z, 60, 3)) + fbm(x, z, 2.2, 3) * 0.05;
  // Open country between the escarpment and the fort
  let plain = lerp(9, 3, smooth(-120, -480, z)) + fbm(x, z, 190, 4) * 7 + fbm(x, z, 28, 3) * 1.1;
  plain += 29 * smooth(-690, -1105, z) * (1 - 0.45 * smooth(120, 420, Math.abs(x)));
  const strata = plain / 4.6, s = Math.floor(strata);
  plain = lerp(plain, 4.6 * (s + smooth(0.5, 0.95, strata - s)), 0.62 * smooth(-640, -800, z));
  plain -= 8.5 * wadi(x, z);
  let mesa = 0;
  for (const [cx, cz, r, h] of MESAS) {
    const d0 = Math.hypot(x - cx, (z - cz) * 1.15);
    if (d0 > r * 2.1 + 90) continue;
    const d = d0 + fbm(x, z, 170, 4) * r * 0.42 + fbm(x, z, 32, 2) * 9;
    mesa = Math.max(mesa, h * (0.42 * smooth(r * 1.75, r * 1.02, d) + 0.4 * smooth(r * 1.03, r * 0.95, d) + 0.18 * smooth(r * 0.82, r * 0.76, d)) + fbm(x, z, 60, 3) * 5 * smooth(r * 1.6, r, d));
  }
  plain += mesa;
  let h: number;
  if (lip <= 0) h = top;
  else {
    const face = 63 * (1 - Math.exp(-lip / 5.5)) * (0.94 + 0.12 * noise2(x * 0.06, z * 0.08)) + 23 * smooth(6, 240, lip);
    const ledges = fbm(x, z, 14, 4) * 5 * smooth(2, 12, lip);
    h = lerp(top - face + ledges, plain, smooth(90, 270, lip));
  }
  if (z < -400 && z > -1300) {
    // Fort platform, then the track
    // (steep in front, where the retaining wall stands)
    const lz = z - (FORT_Z - 9);
    const dx = Math.max(Math.abs(x) - 43, 0), dz = Math.max(Math.abs(lz) - 24.5, 0) * (lz > 0 ? 4.5 : 1);
    h = lerp(LEVEL, h, smooth(0, 7, Math.hypot(dx, dz)));
    if (z < -430) {
      const t = onTrack(x, z);
      if (t.d < 16) h = lerp(t.y + (t.d < 1.5 ? 0.06 : 0), h, smooth(3.4, 14, t.d));
    }
  }
  return h;
}

/** Walkable floors above the ground: [x0, x1, z0, z1, level] in fort coordinates */
const FLOORS: [number, number, number, number, number][] = [[-6.2, 6.2, -24, -7.0, BALCONY], [17, 33, -22.4, -8.6, TERRACE], [-14, 14, -24, -9.6, ROOF], [-24, -16, -23, -15, TOWER]];
export function floorAt(x: number, z: number, y?: number): number {
  let best = height(x, z);
  if (y === undefined) return best;
  const lz = z - FORT_Z;
  for (const [x0, x1, z0, z1, l] of FLOORS) if (x > x0 && x < x1 && lz > z0 && lz < z1 && LEVEL + l <= y + 0.6) best = Math.max(best, LEVEL + l);
  return best;
}

export async function buildTerrain(ctx: MissionContext): Promise<Terrain> {
  const sand = tex('sand'), earth = tex('dry_ground'), gravel = tex('sand_gravel', 'gravel'), rock = tex('cliff', 'rock');
  const terrain = await createTerrain({
    size: 6000, center: [0, -2100], height, segments: 704, macro: 0.55,
    focus: [
      { x: 0, z: 0, radius: 9, resolution: 0.25 }, { x: 0, z: FORT_Z, radius: 52, resolution: 0.6 }, { x: 120, z: -1090, radius: 60, resolution: 1.6 },
      { x: 0, z: -960, radius: 130, resolution: 2.4 }, { x: 0, z: -70, radius: 70, resolution: 1.6 },
    ],
    layers: [
      { texture: earth, tint: tone(earth, EARTH), normalScale: 1.2 },
      { texture: sand, tint: tone(sand, SAND), noise: { scale: 46, amount: 0.45, softness: 0.2 }, slope: [16, 5] },
      { texture: gravel, tint: tone(gravel, GRAVEL), mask: (x, z) => (z > -440 && z < -8 ? 0.55 * noise2(x * 0.05, z * 0.05) : Math.max(wadi(x, z) * 0.8, z < -430 && z > -1160 ? 1 - smooth(1.8, 3.6, onTrack(x, z).d) : 0, Math.abs(z) < 8 ? 0.45 : 0)) },
      { texture: rock, tint: tone(rock, ROCK), slope: [29, 41], metres: 9, normalScale: 1.3 },
    ],
  });
  // Sedimentary banding on every cliff, visible from far away
  const material = terrain.material, previous = material.onBeforeCompile;
  material.userData.kitExtraKey = '|strata';
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', /* glsl */ `
      { float y=kPos.y+(kFbm(kPos.xz*0.012)-0.5)*26.0; float steep=1.0-smoothstep(0.72,0.93,normalize(kNor).y);
        float bands=kNoise(vec2(y*0.13,1.5))*0.6+kNoise(vec2(y*0.42,7.5))*0.4; float gully=kFbm(vec2((kPos.x+kPos.z*0.6)*0.05,y*0.012));
        diffuseColor.rgb*=mix(vec3(1.0),mix(vec3(0.62,0.52,0.46),vec3(1.32,1.22,1.08),smoothstep(0.25,0.75,bands))*(0.72+0.56*gully),steep*0.85); }
      #include <roughnessmap_fragment>`);
  };
  ctx.setGround(floorAt);
  ctx.addStatic(terrain.object);
  return terrain;
}

/* ------------------------------------------------------------------ */
/* Geometry helpers                                                    */
/* ------------------------------------------------------------------ */
/** Hand-built earth wall: tapered, uneven, with worn edges. Origin at the bottom centre. */
export function earthBlock(w: number, h: number, d: number, o: { taper?: number; seed?: number; rough?: number; step?: number } = {}): THREE.BufferGeometry {
  const step = o.step ?? 0.7, n = (l: number) => Math.max(1, Math.min(40, Math.round(l / step)));
  const source = new THREE.BoxGeometry(w, h, d, n(w), n(h), n(d)).translate(0, h / 2, 0);
  source.deleteAttribute('uv');
  source.deleteAttribute('normal');
  const g = mergeVertices(source, 1e-3);
  const p = g.attributes.position, seed = (o.seed ?? 1) * 7.31, rough = o.rough ?? 0.07, taper = o.taper ?? 0.03;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 - y * taper;
    const ex = x > 0 ? w / 2 - (1 - k) * h * 0.5 : w / 2 - (1 - k) * h * 0.5;
    const ez = d / 2 - (1 - k) * h * 0.5;
    x *= Math.max(0.3, ex / (w / 2));
    z *= Math.max(0.3, ez / (d / 2));
    const a = fbm(x + seed + z * 0.6, y + z * 0.8, 1.6, 3), b = fbm(z + seed * 2 + x * 0.5, y - x * 0.4, 1.6, 3);
    x += a * rough;
    z += b * rough;
    if (y > h - 0.01) y += (fbm(x + seed, z, 1.1, 2) - 0.35) * rough * 1.6;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  // Soft normals everywhere would round the corners: split them again where faces meet at a sharp angle.
  const flat = g.toNonIndexed(), q = flat.attributes.position, nn = flat.attributes.normal, A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), F = new THREE.Vector3(), N = new THREE.Vector3();
  for (let i = 0; i < q.count; i += 3) {
    A.fromBufferAttribute(q, i); B.fromBufferAttribute(q, i + 1); C.fromBufferAttribute(q, i + 2);
    F.copy(B).sub(A).cross(C.sub(A)).normalize();
    for (let k = 0; k < 3; k++) { N.fromBufferAttribute(nn, i + k); if (N.dot(F) < 0.93) N.lerp(F, 0.8).normalize(); nn.setXYZ(i + k, N.x, N.y, N.z); }
  }
  return flat;
}
function roundTower(r: number, h: number, seed: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r * 0.86, r, h, 36, Math.round(h / 0.7), false).translate(0, h / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + fbm(Math.atan2(z, x) * 2.2 + seed * 5, y, 1.8, 3) * 0.025;
    p.setXYZ(i, x * k, y, z * k);
  }
  g.computeVertexNormals();
  return g;
}
const jar = (s: number): THREE.BufferGeometry => new THREE.LatheGeometry([[0.001, 0], [0.09, 0.01], [0.13, 0.08], [0.24, 0.32], [0.27, 0.5], [0.22, 0.68], [0.1, 0.8], [0.085, 0.9], [0.13, 0.96], [0.12, 0.98], [0.07, 0.95]].map(([x, y]) => new THREE.Vector2(x * s, y * s)), 22);

/** Date palm: curved ringed trunk and arching fronds with separate leaflets */
function palmGeometry(seed: number, h: number): { wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry } {
  const r = rng(seed), bend = (r() - 0.5) * 1.6, turn = r() * 6.28;
  const at = (t: number) => new THREE.Vector3(Math.cos(turn) * bend * t * t, h * t, Math.sin(turn) * bend * t * t);
  const wood = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([-0.05, 0.2, 0.45, 0.7, 0.9, 1].map(at)), 46, 0.19, 9);
  const w = wood.attributes.position;
  for (let i = 0; i < w.count; i++) {
    const ring = Math.floor(i / 10), c = at(ring / 46 * 1.05 - 0.05), f = 1 + (ring % 2 ? 0.16 : -0.05) + (ring > 42 ? 0.35 : 0) + (ring < 4 ? 0.3 : 0);
    w.setXYZ(i, c.x + (w.getX(i) - c.x) * f, w.getY(i), c.z + (w.getZ(i) - c.z) * f);
  }
  wood.computeVertexNormals();
  const pos: number[] = [], nor: number[] = [], top = at(1);
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, n: THREE.Vector3) => { for (const v of [a, b, c]) { pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z); } };
  const fronds = 30;
  for (let i = 0; i < fronds; i++) {
    const yaw = i * 2.4 + r() * 0.4, layer = i / fronds, len = 3.1 + r() * 0.7, d = new THREE.Vector3(Math.cos(yaw), 1.5 - layer * 2.5, Math.sin(yaw)).normalize();
    const side = new THREE.Vector3(-Math.sin(yaw), 0, Math.cos(yaw)), p = top.clone(), steps = 24;
    for (let k = 0; k < steps; k++) {
      const t = k / steps, q = p.clone().addScaledVector(d, len / steps), up = side.clone().cross(d).normalize();
      if (up.y < 0) up.negate();
      tri(p.clone().addScaledVector(side, 0.02), p.clone().addScaledVector(side, -0.02), q, up);
      if (k > 2) for (const s of [-1, 1]) {
        const l = 0.62 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.13)), 0.6) * (0.85 + r() * 0.3);
        const tip = p.clone().addScaledVector(side, s * l * 0.82).addScaledVector(d, l * 0.55).addScaledVector(up, l * 0.16 - 0.1);
        const n = up.clone().addScaledVector(side, s * 0.35).normalize();
        tri(p.clone().addScaledVector(d, -0.026), p.clone().addScaledVector(d, 0.03), tip, n);
      }
      p.copy(q);
      d.y -= 0.068 + 0.03 * layer;
      d.normalize();
    }
  }
  const leaf = new THREE.BufferGeometry();
  leaf.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  leaf.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  leaf.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  return { wood, leaf };
}
async function plantPalms(ctx: MissionContext, places: [number, number, number][]): Promise<void> {
  const bark = await loadMaterial(tex('bark_pine', 'wood_barn') as TextureKey, { tint: '#b59a78' }).catch(() => loadMaterial('wood_barn', { tint: '#b59a78' }));
  const leaf = patchSurface(new THREE.MeshStandardMaterial({ color: '#66713a', roughness: 0.62, side: THREE.DoubleSide }), { ...foliageOptions(7), key: 'palm' });
  const kinds = [palmGeometry(3, 7.2), palmGeometry(8, 9.4), palmGeometry(15, 5.6)];
  kinds.forEach((k, i) => {
    const mine = places.filter((_, n) => n % 3 === i);
    const m = new THREE.Matrix4();
    for (const [g, mat, solid] of [[k.wood, bark, true], [k.leaf, leaf, false]] as const) {
      const mesh = new THREE.InstancedMesh(g, mat, mine.length);
      mine.forEach(([x, z, s], n) => mesh.setMatrixAt(n, m.makeRotationY(n * 2.1 + i).scale(new THREE.Vector3(s, s, s)).setPosition(x, height(x, z) - 0.1, z)));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.surface = solid ? 'wood' : 'foliage';
      if (!solid) Object.assign(mesh.userData, { bulletproof: false, noCollide: true });
      mesh.computeBoundingSphere();
      ctx.addStatic(mesh);
    }
  });
}

/** Cloth stretched between four corners, sagging in the middle, with a short valance */
function cloth(w: number, d: number, sag: number, lift: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, d, 26, 16).rotateX(-Math.PI / 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / w + 0.5, v = p.getZ(i) / d + 0.5;
    p.setY(i, -sag * 4 * Math.sqrt(u * (1 - u) * v * (1 - v)) - lift * v + Math.sin(u * 19) * 0.025 * v + fbm(u * 6, v * 5, 1, 2) * 0.05);
  }
  g.computeVertexNormals();
  return g;
}

export interface Fort { flag: V3; fire: V3; door: THREE.Group }

export async function buildFort(ctx: MissionContext): Promise<Fort> {
  const wallKey = tex('mud_brick'), oldKey = tex('plaster_worn');
  const [mud, old, stone, timber, plank, clothMat, rust, straw] = await Promise.all([
    loadMaterial(wallKey, { tint: tone(wallKey, MUD), streaks: 0.45, macro: 0.55, grime: { base: LEVEL, height: 1.5, strength: 0.42 }, normalScale: 1.5 }),
    loadMaterial(oldKey, { tint: tone(oldKey, [0.46, 0.345, 0.235]), streaks: 0.6, macro: 0.6, grime: { base: LEVEL, height: 1.1, strength: 0.4 } }),
    loadMaterial(tex('fort_wall', 'sandstone'), { tint: tone(tex('fort_wall', 'sandstone'), [0.36, 0.26, 0.17]), streaks: 0.4, macro: 0.5 }),
    loadMaterial('wood_barn', { tint: '#c2a184' }),
    loadMaterial('wood_planks', { tint: '#dcc3a2' }),
    loadMaterial(tex('burlap', 'fabric', 'sand'), { tint: '#fff2dc', side: THREE.DoubleSide, macro: 0.4 }),
    loadMaterial('metal_rust', { tint: '#b7977c' }),
    loadMaterial(tex('hay', 'sand'), { tint: '#e0c07c' }),
  ]);
  const dark = paint('#1c140d', { roughness: 1, macro: 0 });
  const iron = paint('#33302c', { roughness: 0.6, metalness: 0.5 });
  const clay = paint('#a5613a', { roughness: 0.85, macro: 0.5 });
  const marble = await loadMaterial('plaster_white', { tint: tone('plaster_white', [0.5, 0.44, 0.34]), macro: 0.6, streaks: 0.5, grime: { base: LEVEL, height: 0.5, strength: 0.5 } });
  const rug = paint('#7d2f24', { roughness: 0.95, macro: 0.5 });
  const teal = paint('#2f6a6a', { roughness: 0.7, macro: 0.4 });
  const b = new Batch();
  const F = (fn: () => void) => b.within([0, LEVEL, FORT_Z], 0, fn);
  const wall = (m: THREE.Material, w: number, h: number, d: number, at: V3, o: Parameters<typeof earthBlock>[3] & { yaw?: number } = {}) => b.add(m, 'plaster', earthBlock(w, h, d, { seed: at[0] + at[2] * 0.37, ...o }), { at, yaw: o.yaw });
  /** Merlons along x or z */
  const merlons = (from: V3, along: 'x' | 'z', length: number, m = mud, size = 0.95) => {
    const n = Math.floor(length / (size * 1.75));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * (length / n), x = from[0] + (along === 'x' ? t : 0), z = from[2] + (along === 'z' ? t : 0), h = 0.72 + 0.2 * noise2(i * 3.1 + from[0], from[2]);
      if (noise2(i * 1.9 + from[2], from[0] * 0.7) > 0.9) continue;
      wall(m, along === 'x' ? size : 0.55, h, along === 'x' ? 0.55 : size, [x, from[1] - 0.05, z], { taper: 0.12, step: 0.3, rough: 0.05 });
    }
  };
  const recess = (x: number, y: number, z: number, w: number, h: number) => {
    b.box(dark, 'plaster', [w, h, 0.1], { at: [x, y + h / 2, z - 0.02], bevel: 0 });
    b.box(timber, 'wood', [w + 0.4, 0.16, 0.22], { at: [x, y + h + 0.06, z + 0.02] });
    b.box(old, 'plaster', [w + 0.24, 0.12, 0.3], { at: [x, y - 0.05, z + 0.04] });
    for (let k = 1; k < 4; k++) b.rod(iron, 'metal', [x - w / 2 + (k * w) / 4, y, z + 0.06], [x - w / 2 + (k * w) / 4, y + h, z + 0.06], 0.018, 5);
  };
  const beams = (x0: number, x1: number, y: number, z: number, gap = 1.35) => { for (let x = x0; x <= x1; x += gap) b.rod(timber, 'wood', [x, y, z - 0.5], [x, y - 0.03, z + 0.55 + 0.2 * noise2(x, y)], 0.085, 8); };

  F(() => {
    /* Retaining wall over the wadi with buttresses and a broken parapet */
    wall(stone, 82, 13, 3.2, [0, -12.4, 15.2], { taper: 0.012, step: 1.3, rough: 0.16 });
    for (let x = -35; x <= 35; x += 10) wall(mud, 2.4, 11.4, 2.2, [x, -12.4, 16.8], { taper: 0.05, step: 0.8, rough: 0.12 });
    for (const [x, w] of [[-32, 9], [-19.5, 11], [-4.4, 7], [22.6, 8.5], [33, 7]] as const) wall(mud, w, 0.62, 0.7, [x, 0.4, 15.6], { step: 0.4, rough: 0.09 });

    /* Keep: front wall in pieces around two real openings */
    const z = -10.4, t = 1.1;
    wall(mud, 13, ROOF, t, [-7.6, 0, z], { taper: 0.008 });
    wall(mud, 13, ROOF, t, [7.6, 0, z], { taper: 0.008 });
    wall(mud, 3.3, BALCONY - 2.65, t - 0.12, [0, 2.65, z], { taper: 0 });
    wall(mud, 3.3, ROOF - BALCONY - 2.4, t - 0.12, [0, BALCONY + 2.4, z], { taper: 0 });
    for (const y of [2.6, BALCONY + 2.36]) b.box(timber, 'wood', [3.0, 0.2, 1.2], { at: [0, y, z] });
    wall(mud, t, ROOF, 14, [-13.6, 0, -17.2], { taper: 0.008 });
    wall(mud, t, ROOF, 14, [13.6, 0, -17.2], { taper: 0.008 });
    wall(mud, 28, ROOF, t, [0, 0, -24], { taper: 0.008 });
    b.box(old, 'plaster', [26.6, 0.3, 13.2], { at: [0, ROOF - 0.15, -17.2] });
    b.box(old, 'plaster', [26.6, 0.24, 12.8], { at: [0, BALCONY - 0.13, -17.2] });
    b.box(dark, 'plaster', [26, ROOF - 0.5, 0.1], { at: [0, ROOF / 2, -14.6], bevel: 0 });
    for (const x of [-2.6, 2.6]) b.box(dark, 'plaster', [0.1, ROOF - 0.5, 4.2], { at: [x, ROOF / 2, -12.7], bevel: 0 });
    merlons([-14, ROOF, -10.35], 'x', 28);
    merlons([-13.7, ROOF, -24], 'z', 14);
    merlons([13.7, ROOF, -24], 'z', 14);
    beams(-12.8, 12.9, ROOF - 0.55, -9.9);
    for (const x of [-10.6, -6.9, 6.9, 10.6]) recess(x, 5.3, -9.79, 0.85, 1.15);
    for (const x of [-10.2, -5.2, 5.2, 10.2]) recess(x, 1.5, -9.77, 0.75, 0.95);
    /* Balcony */
    b.box(plank, 'wood', [12.4, 0.14, 3.1], { at: [0, BALCONY - 0.07, -8.5] });
    for (let x = -5.8; x <= 5.9; x += 1.45) b.box(timber, 'wood', [0.2, 0.24, 3.7], { at: [x, BALCONY - 0.26, -8.6] });
    for (const x of [-5.6, -1.9, 1.9, 5.6]) { b.box(timber, 'wood', [0.22, BALCONY - 0.36, 0.22], { at: [x, (BALCONY - 0.36) / 2, -7.35] }); b.rod(timber, 'wood', [x, BALCONY - 1.3, -7.35], [x, BALCONY - 0.36, -8.4], 0.07); }
    for (let x = -6.1; x <= 6.15; x += 0.61) b.box(timber, 'wood', [0.07, 0.86, 0.07], { at: [x, BALCONY + 0.43, -7.06], bevel: 0 });
    b.box(timber, 'wood', [12.5, 0.1, 0.14], { at: [0, BALCONY + 0.9, -7.06] });
    b.box(timber, 'wood', [12.5, 0.07, 0.08], { at: [0, BALCONY + 0.16, -7.06] });
    for (const x of [-6.15, 6.15]) { b.box(timber, 'wood', [0.12, 0.1, 2.7], { at: [x, BALCONY + 0.9, -8.45] }); for (let k = 0; k < 4; k++) b.box(timber, 'wood', [0.07, 0.86, 0.07], { at: [x, BALCONY + 0.43, -9.4 + k * 0.65], bevel: 0 }); }
    b.box(rug, 'fabric', [1.7, 1.15, 0.05], { at: [-3.9, BALCONY + 0.38, -6.98], bevel: 0.01 });
    b.box(teal, 'fabric', [0.5, 1.15, 0.055], { at: [-3.9, BALCONY + 0.38, -6.98], bevel: 0.01 });
    b.add(clay, 'rock', jar(0.9), { at: [-5.6, BALCONY, -9.4] });
    b.add(clay, 'rock', jar(0.7), { at: [-5.0, BALCONY, -9.5] });

    /* Square tower behind the keep's left shoulder */
    wall(mud, 8.4, TOWER, 8.4, [-20, 0, -19], { taper: 0.003, step: 0.9 });
    for (const [ax, x, zz] of [['x', -23.7, -15.4], ['x', -23.7, -22.6], ['z', -23.6, -22.6], ['z', -16.4, -22.6]] as const) merlons([x, TOWER, zz], ax, 7.2);
    beams(-22.6, -17.2, TOWER - 0.7, -15.0, 1.1);
    for (const y of [5.4, 10.6]) recess(-20, y, -14.74 - y * 0.0233, 0.7, 1.2);
    b.rod(timber, 'wood', [-20, TOWER, -19], [-20, TOWER + 6.4, -19], 0.07);

    /* Right wing with roof terrace and reed shade */
    wall(old, 16.4, TERRACE - 0.05, 13.6, [25, 0, -15.6], { taper: 0.012 });
    wall(old, 16.2, 0.72, 0.5, [25, TERRACE - 0.08, -9.1], { step: 0.4 });
    wall(old, 0.5, 0.8, 13, [17.2, TERRACE - 0.08, -15.6], { step: 0.4 });
    wall(old, 0.5, 0.8, 13, [32.8, TERRACE - 0.08, -15.6], { step: 0.4 });
    wall(mud, 5, 2.9, 4.4, [25, TERRACE - 0.05, -20.6], { taper: 0.02 });
    b.box(dark, 'plaster', [1.15, 2.1, 0.12], { at: [25, TERRACE + 1.05, -18.32], bevel: 0 });
    b.box(timber, 'wood', [1.6, 0.18, 0.25], { at: [25, TERRACE + 2.2, -18.3] });
    beams(17.8, 32.6, TERRACE - 0.6, -8.7);
    for (const x of [19.4, 22.2, 28, 30.8]) recess(x, 1.4, -8.76, 0.8, 1.1);
    b.box(dark, 'plaster', [1.3, 2.2, 0.12], { at: [25, 1.1, -8.8], bevel: 0 });
    b.box(teal, 'wood', [0.62, 2.15, 0.06], { at: [24.66, 1.08, -8.7] });
    b.box(timber, 'wood', [1.8, 0.2, 0.3], { at: [25, 2.3, -8.75] });
    for (const [x, zz] of [[28.4, -10.2], [32.2, -10.2], [28.4, -16.6], [32.2, -16.6]] as const) b.rod(timber, 'wood', [x, TERRACE, zz], [x, TERRACE + 2.5, zz], 0.06);
    for (let i = 0; i < 34; i++) b.rod(straw, 'wood', [28.1 + i * 0.13, TERRACE + 2.52, -10.0], [28.1 + i * 0.13, TERRACE + 2.56, -16.8], 0.035, 5);

    /* Curtain walls, corner bastions, gate */
    b.add(mud, 'plaster', roundTower(5.4, 17.5, 2), { at: [-38.5, -12, 9.5] });
    b.add(mud, 'plaster', roundTower(4.8, 16.2, 5), { at: [38.8, -12, 10.5] });
    for (const [cx, cz, r, y] of [[-38.5, 9.5, 4.35, 5.5], [38.8, 10.5, 3.85, 4.2]] as const) for (let i = 0; i < 15; i++) { const a = (i / 15) * Math.PI * 2; wall(mud, 0.95, 0.85, 0.55, [cx + Math.cos(a) * r, y - 0.1, cz + Math.sin(a) * r], { step: 0.3, taper: 0.1, yaw: 90 - (a * 180) / Math.PI }); }
    wall(mud, 1.2, 5.2, 37, [-40, 0, -13.5], { step: 1 });
    merlons([-40, 5.1, -31], 'z', 35);
    wall(mud, 80, 5.6, 1.3, [0, 0, -31.6], { step: 1.1 });
    merlons([-39, 5.5, -31.6], 'x', 78);
    wall(mud, 1.2, 4.8, 21, [40.6, 0, -19.5], { step: 1 });
    merlons([40.6, 4.7, -29.5], 'z', 20);
    wall(mud, 1.9, 5.9, 2, [40.6, 0, -8.2], { taper: 0.03 });
    wall(mud, 1.9, 5.9, 2, [40.6, 0, 3.4], { taper: 0.03 });
    b.box(timber, 'wood', [0.4, 0.45, 13.4], { at: [40.6, 5.5, -2.4] });

    /* Awning with table and chairs */
    for (const [x, zz, h] of [[-27.4, -2.4, 3.05], [-16.6, -2.4, 3.05], [-27.4, 5.2, 2.6], [-16.6, 5.2, 2.6]] as const) { b.rod(timber, 'wood', [x, -0.1, zz], [x, h, zz], 0.06); b.rod(iron, 'metal', [x, h - 0.02, zz], [x + (x < -20 ? -1.6 : 1.6), 0, zz + (zz > 0 ? 1.4 : -1.2)], 0.012, 5); }
    b.add(clothMat, 'fabric', cloth(10.9, 7.7, 0.5, 0.45), { at: [-22, 3.05, 1.4] });
    b.box(rug, 'fabric', [5.4, 0.03, 3.6], { at: [-22, 0.02, 1.9], bevel: 0 });
    b.box(teal, 'fabric', [4.4, 0.035, 0.35], { at: [-22, 0.022, 2.9], bevel: 0 });
    b.cyl(timber, 'wood', 0.42, 0.42, 0.05, { at: [-20.75, 0.6, 2.2], sides: 28 });
    b.cyl(timber, 'wood', 0.05, 0.05, 0.58, { at: [-20.75, 0.3, 2.2] });
    b.add(clay, 'rock', jar(0.3), { at: [-20.85, 0.62, 2.1] });
    for (const [x, zz, yaw] of [[-22, 1.95, 0], [-19.4, 1.9, -20]] as const) b.within([x, 0, zz], yaw, () => {
      b.box(timber, 'wood', [0.56, 0.06, 0.52], { at: [0, 0.42, 0] });
      b.box(timber, 'wood', [0.56, 0.66, 0.06], { at: [0, 0.76, -0.27], pitch: -10 });
      for (const sx of [-0.25, 0.25]) { for (const sz of [-0.22, 0.22]) b.box(timber, 'wood', [0.06, 0.42, 0.06], { at: [sx, 0.21, sz] }); b.box(timber, 'wood', [0.07, 0.05, 0.5], { at: [sx * 1.15, 0.64, 0] }); }
    });

    /* Antiquities waiting to be packed */
    const crate = (x: number, zz: number, s: V3, yaw: number, open = false) => b.within([x, 0, zz], yaw, () => {
      const [w, h, d] = s;
      for (const e of [-1, 1]) { b.box(plank, 'wood', [w, h, 0.05], { at: [0, h / 2 + 0.05, (e * d) / 2] }); b.box(plank, 'wood', [0.05, h, d], { at: [(e * w) / 2, h / 2 + 0.05, 0] }); for (const f of [-1, 1]) b.box(timber, 'wood', [0.1, h + 0.04, 0.09], { at: [(f * (w - 0.1)) / 2, h / 2 + 0.05, (e * (d + 0.06)) / 2] }); }
      b.box(open ? straw : plank, 'wood', [w - 0.06, open ? h * 0.75 : 0.06, d - 0.06], { at: [0, open ? h * 0.4 : h + 0.05, 0] });
    });
    crate(6.4, 2.4, [1.5, 0.95, 1.0], 8, true);
    crate(10.4, 1.7, [1.9, 1.15, 1.2], -6);
    crate(10.5, 1.65, [1.2, 0.8, 0.9], 10);
    crate(13.9, 2.6, [1.4, 0.9, 1.1], 14, true);
    crate(16.4, 1.6, [1.2, 1.2, 1.2], -12);
    b.box(plank, 'wood', [1.5, 0.06, 1.0], { at: [5.3, 0.5, 2.6], pitch: 62, yaw: 20 });
    for (const [x, zz, s] of [[4.0, 3.6, 1.15], [4.75, 3.1, 0.9], [14.9, 4.1, 1.0], [12.4, 3.0, 0.8]] as const) b.add(clay, 'rock', jar(s), { at: [x, 0, zz] });
    // Standing figure without head, column drums, relief slab
    b.within([8.4, 0, 2.2], -10, () => {
      b.box(marble, 'rock', [0.62, 0.28, 0.62], { at: [0, 0.14, 0] });
      b.add(marble, 'rock', new THREE.LatheGeometry([[0.2, 0.28], [0.25, 0.4], [0.21, 0.8], [0.19, 1.05], [0.22, 1.25], [0.25, 1.5], [0.2, 1.62], [0.08, 1.68], [0.07, 1.74], [0.001, 1.76]].map(([x, y]) => new THREE.Vector2(x, y)), 26).scale(1, 1, 0.72));
    });
    b.cyl(marble, 'rock', 0.36, 0.36, 0.75, { at: [2.6, 0.38, 2.2], sides: 26 });
    b.add(marble, 'rock', new THREE.CylinderGeometry(0.34, 0.34, 1.6, 26).rotateZ(Math.PI / 2), { at: [1.6, 0.34, 3.9], yaw: 24 });
    b.box(marble, 'rock', [1.5, 1.1, 0.16], { at: [12.3, 0.62, 1.0], pitch: -12 });

    /* Water tank on a steel frame, mast, fuel, fire */
    const tx = 35.6, tz = -25;
    for (const [x, zz] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]] as const) b.rod(iron, 'metal', [tx + x * 1.2, 0, tz + zz * 1.2], [tx + x, 8.4, tz + zz], 0.08);
    for (const y of [2.8, 5.6, 8.2]) for (const e of [-1, 1]) { b.rod(iron, 'metal', [tx - 1.5, y, tz + e * 1.45], [tx + 1.5, y, tz + e * 1.45], 0.05); b.rod(iron, 'metal', [tx + e * 1.45, y, tz - 1.5], [tx + e * 1.45, y, tz + 1.5], 0.05); if (y < 8) b.rod(iron, 'metal', [tx - 1.5, y, tz + e * 1.45], [tx + 1.45, y + 2.7, tz + e * 1.4], 0.03); }
    b.cyl(rust, 'metal', 1.75, 1.75, 2.6, { at: [tx, 9.75, tz], sides: 30 });
    b.cyl(rust, 'metal', 1.8, 0.2, 0.5, { at: [tx, 11.3, tz], sides: 30 });
    for (const y of [8.6, 9.75, 10.9]) b.add(rust, 'metal', new THREE.TorusGeometry(1.77, 0.04, 6, 30).rotateX(Math.PI / 2), { at: [tx, y, tz] });
    for (const [x, zz, c] of [[-8.4, -8.6, 0], [-9.1, -8.8, 1], [15.6, -6.6, 0], [16.2, -7.2, 1], [34.8, 6.2, 0]] as const) b.cyl(c ? teal : rust, 'metal', 0.29, 0.29, 0.88, { at: [x, 0.44, zz], sides: 22 });
    for (let i = 0; i < 9; i++) b.add(stone, 'rock', new THREE.IcosahedronGeometry(0.16, 1), { at: [-11 + Math.cos(i * 0.7) * 0.62, 0.05, 3 + Math.sin(i * 0.7) * 0.62] });
    b.rod(iron, 'metal', [-11.6, 0, 3], [-10.95, 1.1, 3], 0.02);
    b.rod(iron, 'metal', [-10.4, 0, 3], [-11.05, 1.1, 3], 0.02);
    b.add(iron, 'metal', new THREE.SphereGeometry(0.2, 16, 10), { at: [-11, 0.6, 3] });
    // Ladder to the keep roof
    for (const x of [-13.3, -12.8]) b.rod(timber, 'wood', [x, 0, -8.2], [x, ROOF + 0.5, -9.7], 0.045);
    for (let i = 1; i < 22; i++) b.rod(timber, 'wood', [-13.3, i * 0.43, -8.2 - i * 0.066], [-12.8, i * 0.43, -8.2 - i * 0.066], 0.025, 5);
  });
  ctx.addStatic(b.build('fort'));

  /* Keep door leaf, moves when someone passes */
  const door = new THREE.Group();
  door.position.set(-1.15, LEVEL + BALCONY, FORT_Z - 9.95);
  const leaf = new Batch();
  leaf.box(timber, 'wood', [1.1, 2.3, 0.07], { at: [0.55, 1.15, 0] });
  for (const y of [0.4, 1.9]) leaf.box(iron, 'metal', [1.0, 0.08, 0.09], { at: [0.55, y, 0] });
  door.add(leaf.build('door'));
  door.rotation.y = 1.9;
  ctx.addDynamic(door);
  // Sunlit walls throw some light back into the doorway, so that a face reads against it
  const glow = new THREE.PointLight('#f0cfa0', 40, 3.1, 1.6);
  glow.position.set(-0.7, LEVEL + BALCONY + 1.6, FORT_Z - 6.7);
  ctx.scene.add(glow);

  const palms: [number, number, number][] = [[-33, FORT_Z - 3, 1], [-31.5, FORT_Z + 7.5, 0.85], [-8.8, FORT_Z + 10.5, 0.7]];
  const r = rng(12);
  for (let i = 0; i < 20; i++) { const x = -52 - r() * 95, z = -1072 - r() * 62; palms.push([x, z, 0.75 + r() * 0.5]); }
  for (let i = 0; i < 9; i++) palms.push([52 + r() * 40, -1108 + r() * 20 - 22, 0.7 + r() * 0.5]);
  await plantPalms(ctx, palms);
  return { flag: [-20, LEVEL + TOWER + 6.2, FORT_Z - 19], fire: [-11, LEVEL + 0.2, FORT_Z + 3], door };
}

/* ------------------------------------------------------------------ */
/* Hide                                                                */
/* ------------------------------------------------------------------ */
function crag(seed: number, size: V3, flat = 0): THREE.BufferGeometry {
  const source = new THREE.IcosahedronGeometry(0.5, 16);
  source.deleteAttribute('normal');
  source.deleteAttribute('uv');
  const g = mergeVertices(source, 1e-4), p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // Boxier than a sphere, with horizontal strata
    v.set(Math.sign(v.x) * Math.pow(Math.abs(v.x) * 2, 0.7) / 2, Math.sign(v.y) * Math.pow(Math.abs(v.y) * 2, 0.62) / 2, Math.sign(v.z) * Math.pow(Math.abs(v.z) * 2, 0.7) / 2);
    const layer = noise2(Math.floor((v.y + 0.5) * 9 + noise2(v.x * 3 + seed, v.z * 3) * 1.5) * 3.3, seed) - 0.5;
    const n = 1 + layer * 0.13 + fbm(v.x * 9 + seed * 9, v.z * 9 + v.y * 8, 8, 5) * 0.34;
    p.setXYZ(i, v.x * n * size[0], (v.y > 0 || !flat ? v.y * n : v.y * lerp(n, 1, flat)) * size[1], v.z * n * size[2]);
  }
  g.computeVertexNormals();
  return g;
}

export async function buildHide(ctx: MissionContext): Promise<void> {
  const key = tex('rock', 'cliff');
  const [rock, net, wood] = await Promise.all([
    loadMaterial(key, { tint: tone(key, [0.25, 0.165, 0.108]), macro: 0.5, normalScale: 1.3 }),
    loadMaterial(tex('burlap', 'fabric', 'sand'), { tint: '#b9a27a', side: THREE.DoubleSide, macro: 0.7 }),
    loadMaterial('wood_barn', { tint: '#a98d70' }),
  ]);
  const b = new Batch(), y = EDGE;
  const put = (seed: number, at: V3, size: V3, yaw = 0, o: { roll?: number; pitch?: number; flat?: number } = {}) => b.add(rock, 'rock', crag(seed, size, o.flat), { at: [at[0], y + at[1], at[2]], yaw, ...o });
  // Roof slab and its lower front lip
  put(3, [0.4, 3.0, 2.3], [11, 2.0, 6.6], 4, { flat: 0.8, roll: 2 });
  put(11, [-1.6, 2.6, -1.3], [6.6, 1.25, 1.8], -5, { roll: -3 });
  put(17, [4.0, 2.55, -1.1], [6.0, 1.3, 1.9], 8, { roll: 5 });
  // Side walls and back
  put(23, [-4.6, 0.9, 0.7], [2.9, 3.6, 5.6], 6);
  put(29, [5.7, 1.0, 1.0], [2.8, 3.8, 6], -5);
  put(31, [0.6, 1.2, 6.2], [12, 4, 2.6], 3);
  // Low stones along the edge: rest for a crouched shot on the right, frame for the prone one
  put(41, [-2.45, 0.1, -1.55], [1.7, 0.8, 0.9], 12);
  put(43, [2.75, 0.42, -1.2], [1.9, 1.0, 0.75], -6);
  put(47, [-1.35, -0.02, -1.75], [0.7, 0.34, 0.5], 40);
  put(53, [1.35, -0.02, -1.75], [0.8, 0.36, 0.5], 70);
  ctx.addStatic(b.build('hide'));

  // Camouflage tarp hung from the lip on the left, held by a pole
  const w = 2.7, h = 1.6, g = new THREE.PlaneGeometry(w, h, 40, 26), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / w + 0.5, v = p.getY(i) / h + 0.5;
    const edge = v < 0.02 ? fbm(u * 9, 1, 0.5, 2) * 0.14 : 0;
    p.setXYZ(i, p.getX(i), p.getY(i) + edge - Math.sin(u * Math.PI) * 0.16 * v, Math.sin(u * 17) * 0.07 * (1.15 - v) + fbm(u * 7, v * 5, 1, 3) * 0.12 + (1 - v) * 0.25);
  }
  g.computeVertexNormals();
  const tarp = new Batch();
  tarp.add(net, 'fabric', g, { at: [-3.0, y + 1.15, -1.8], yaw: 24 });
  tarp.rod(wood, 'wood', [-1.85, y - 0.05, -1.85], [-1.9, y + 1.75, -2.2], 0.022);
  const cover = tarp.build('tarp');
  cover.traverse((o) => (o.userData.bulletproof = false));
  ctx.addStatic(cover);
  // Sunlit sand in front of the overhang throws light back under it
  const bounce = new THREE.PointLight('#e8c79a', 9, 9, 1.6);
  bounce.position.set(0.2, y + 0.75, -2.6);
  ctx.scene.add(bounce);

  const props: [string, V3, number, number][] = [['old_military_crate', [-2.1, 0, 2.0], 28, 0.8], ['metal_jerrycan_green', [-1.5, 0, 2.8], -20, 1]];
  await Promise.all(props.filter(([k]) => hasModel(k)).map(async ([k, at, yaw, s]) => {
    const o = (await loadModel(k as ModelKey)).instantiate();
    o.position.set(at[0], height(at[0], at[2]) + at[1], at[2]);
    o.rotation.y = (yaw * Math.PI) / 180;
    o.scale.setScalar(s);
    ctx.addStatic(o);
  }));
}

/** Rocks and thorn scrub. Returns the far groups: their shadows only need baking once. */
export async function dress(ctx: MissionContext, terrain: Terrain): Promise<THREE.Object3D[]> {
  const ground = terrain.heightAt;
  const clearTrack = (x: number, z: number) => (onTrack(x, z).d < 5 ? 0 : 1);
  const offFort = (x: number, z: number) => (Math.abs(x) < 46 && Math.abs(z - FORT_Z + 9) < 27 ? 0 : clearTrack(x, z));
  const jobs: Parameters<typeof scatter>[0][] = [];
  const rocks = ['boulder_01', 'namaqualand_boulder_02', 'namaqualand_boulder_03'].filter(hasModel) as ModelKey[];
  const shrubs = ['shrub_02', 'searsia_lucida'].filter(hasModel) as ModelKey[];
  if (rocks.length) {
    jobs.push({ model: rocks, area: { x: 0, z: -1010, width: 420, depth: 230 }, count: 900, ground, scale: [0.25, 1.7], mask: (x, z) => offFort(x, z) * (fbm(x, z, 40, 3) > 0.02 ? 1 : 0.2), align: 0.5, sink: 0.22, seed: 3, detail: 0.5 });
    jobs.push({ model: rocks, area: { x: 0, z: -560, width: 620, depth: 420 }, count: 520, ground, scale: [0.4, 2.6], mask: clearTrack, align: 0.4, sink: 0.25, seed: 6, detail: 0.5 });
    jobs.push({ model: rocks, area: { x: 0, z: -1160, width: 190, depth: 90 }, count: 90, ground, scale: [0.2, 0.7], mask: offFort, align: 0.4, sink: 0.2, seed: 16 });
  }
  if (shrubs.length) {
    jobs.push({ model: shrubs, area: { x: 0, z: -1000, width: 460, depth: 300 }, count: 420, spacing: 2.4, ground, scale: [0.7, 1.7], slope: [0, 30], mask: (x, z) => offFort(x, z) * (fbm(x + 40, z, 55, 3) > 0 ? 1 : 0.12), seed: 5, detail: 0.6 });
    jobs.push({ model: shrubs, area: { x: 0, z: -545, width: 600, depth: 260 }, count: 260, spacing: 3, ground, scale: [0.8, 2.1], slope: [0, 28], mask: (x, z) => clearTrack(x, z) * (0.12 + wadi(x, z)), seed: 8, detail: 0.6 });
  }
  if (hasModel('sand_rocks_small_01')) jobs.push({ model: 'sand_rocks_small_01' as ModelKey, points: [{ x: 0.9, z: 1.4, yaw: 1, scale: 0.4 }, { x: -1.4, z: 0.9, yaw: 2, scale: 0.35 }], ground, seed: 2, collide: false });
  return Promise.all(jobs.map(async (o) => {
    const { object } = await scatter(o);
    ctx.addStatic(object);
    return object;
  }));
}
