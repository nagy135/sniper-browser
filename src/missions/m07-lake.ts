/** Slack Water: the lake basin, villa, boathouse balcony, moorings and shore vegetation. */
import * as THREE from 'three';
import type { MissionContext } from '../core/types';
import { createBoat, createBuilding, createFence, createGrass, createMist, createProp, createTerrain, createWater, fbm, loadMaterial, noise2, paint, placeModels, ridged, scatter, smooth } from '../world';
import { Kit } from './m04-build';

type XZ = [number, number];
/** Floor of the boathouse balcony */
export const BALCONY = 5.2;
export const PIER = { x: -112, z0: -410, z1: -380, half: 1.2, deck: 0.85 };
export const FLOAT = { x: 46, z: -375.1, w: 9, d: 3.6, deck: 0.62 };
const VILLA = { x: -165, z: -432, rx: 72, rz: 50 }, ISLE = { x: 208, z: -350, rx: 66, rz: 30 };

const villaEdge = (x: number, z: number) => (1 - Math.hypot((x - VILLA.x) / VILLA.rx, (z - VILLA.z) / VILLA.rz)) * 50 + fbm(x, z, 26, 3) * 2.2;
/** Wooded neck of land that carries the villa's drive to the north shore */
const neckEdge = (x: number, z: number) => Math.min(30 - Math.abs(x + 196 + 12 * Math.sin(z * 0.035)), -446 - z) + fbm(x, z, 24, 3) * 5;
const isleEdge = (x: number, z: number) => (1 - Math.hypot((x - ISLE.x) / ISLE.rx, (z - ISLE.z) / ISLE.rz)) * 30 + fbm(x, z, 30, 3) * 4;

/** Lake bed and land; the water surface is y = 0 */
export function lakeHeight(x: number, z: number): number {
  const n = fbm(x, z, 90, 4);
  const near = z + 1.5 - 9 * Math.sin(x * 0.021 + 0.4) * smooth(14, 60, Math.abs(x)) + n * 5 * smooth(8, 50, Math.abs(x));
  const north = -560 + 34 * Math.sin(x * 0.009 + 1) + n * 22 - z;
  const west = -420 + 26 * Math.sin(z * 0.012) + n * 18 - x, east = x - 455 - 30 * Math.sin(z * 0.011) + n * 18;
  const main = Math.max(near, north, west, east);
  let h: number;
  if (main < 0) h = Math.max(-7, main * 0.17);
  else {
    h = Math.min(main, 40) * 0.13;
    if (main > 14) {
      const tall = north > near ? 430 : 170;
      h += smooth(14, 820, main) * tall * (0.3 + 0.95 * ridged(x + 340, z, 760, 7)) + smooth(120, 520, main) * (ridged(x, z + 90, 170, 5) - 0.45) * 62 + smooth(14, 160, main) * (noise2(x / 120, z / 120) * 26 + n * 9);
    }
  }
  const v = villaEdge(x, z); h = Math.max(h, v < 0 ? Math.max(-7, v * 0.2) : Math.min(1.75 + fbm(x, z, 50, 2) * 0.12, v * 0.42));
  const k = neckEdge(x, z); h = Math.max(h, k < 0 ? Math.max(-7, k * 0.2) : Math.min(k * 0.3, 3.4) + n);
  const i = isleEdge(x, z); return Math.max(h, i < 0 ? Math.max(-7, i * 0.24) : i * 0.5 + Math.max(0, n) * 2);
}

const noHit = <T extends THREE.Object3D>(o: T): T => { o.traverse((c) => Object.assign(c.userData, { noCollide: true, bulletproof: false })); return o; };

export async function buildLake(ctx: MissionContext, sunDirection: THREE.Vector3) {
  const { scene } = ctx, high = ctx.quality === 'high' || ctx.quality === 'ultra', full = high ? 1 : ctx.quality === 'medium' ? 0.7 : 0.45;
  const garden = (x: number, z: number) => smooth(1, 5, villaEdge(x, z));

  const [terrain] = await Promise.all([createTerrain({
    size: 3600, height: lakeHeight, segments: 300,
    focus: [{ x: 0, z: 2, radius: 26, resolution: 0.6 }, { x: -135, z: -404, radius: 42, resolution: 1.2 }, { x: 205, z: -345, radius: 50, resolution: 2.5 }],
    layers: [
      { texture: 'forest_floor', tint: '#48583c' },
      { texture: 'grass', tint: '#b9c08e', mask: (x, z, h) => Math.max(garden(x, z), smooth(0.5, 1.6, h) * (1 - smooth(3, 9, h)) * 0.7) },
      { texture: 'gravel', height: [0.75, 0.25] },
      { texture: 'rock', slope: [29, 41], tint: '#8b959d' },
    ],
  })]);
  ctx.addStatic(terrain.object);
  const ground = terrain.heightAt;
  ctx.progress(0.25, 'Filling the lake');

  /* planting */
  const wood = (x: number, z: number) => (ground(x, z) > 1.1 && villaEdge(x, z) < 0 ? 1 : 0);
  const clearView = (x: number, z: number) => (z > -30 && z < 16 && Math.abs(x) < 9 ? 0 : z < 0 && z > -60 && Math.abs(x) < 34 ? 0 : 1);
  const firs = ['fir_a', 'fir_b', 'fir_a', 'fir_b', 'fir_b', 'pine_a'] as const;
  const plant = async (o: Parameters<typeof scatter>[0]) => ctx.addStatic((await scatter(o)).object, { collide: false });
  await Promise.all([
    plant({ model: [...firs], area: { x: 0, z: -700, width: 1300, depth: 300 }, detail: 0.65, castShadow: false, count: Math.round(2300 * full), spacing: 4.4, ground, mask: (x, z) => wood(x, z), slope: [0, 40], scale: [0.75, 1.25], seed: 3 }),
    plant({ model: [...firs], area: { x: 0, z: -1040, width: 1900, depth: 400 }, detail: 0.5, castShadow: false, count: Math.round(2600 * full), spacing: 6.4, ground, mask: (x, z) => wood(x, z) * (1 - smooth(170, 300, ground(x, z) + fbm(x, z, 120, 3) * 60)), slope: [0, 42], scale: [1, 1.6], seed: 4 }),
    plant({ model: [...firs], area: { x: -560, z: -260, width: 300, depth: 620 }, detail: 0.6, castShadow: false, count: Math.round(620 * full), spacing: 5, ground, mask: wood, slope: [0, 40], scale: [0.8, 1.3], seed: 5 }),
    plant({ model: [...firs], area: { x: 600, z: -260, width: 320, depth: 620 }, detail: 0.6, castShadow: false, count: Math.round(620 * full), spacing: 5, ground, mask: wood, slope: [0, 40], scale: [0.8, 1.3], seed: 6 }),
    plant({ model: ['pine_a', 'pine_b', 'fir_a', 'birch_a'], area: { x: ISLE.x, z: ISLE.z, radius: 72 }, count: Math.round(130 * full), spacing: 4, ground, mask: wood, scale: [0.7, 1.05], seed: 7 }),
    plant({ model: ['fir_a', 'pine_b', 'birch_a', 'fir_young'], area: { x: 0, z: 10, width: 260, depth: 90 }, count: Math.round(150 * full), spacing: 4.5, ground, mask: (x, z) => wood(x, z) * clearView(x, z), scale: [0.7, 1.15], seed: 8 }),
    plant({ model: [...firs, 'birch_a'], area: { x: -196, z: -525, width: 90, depth: 130 }, count: Math.round(130 * full), spacing: 3.6, ground, mask: (x, z) => (z < -470 && ground(x, z) > 0.8 ? 1 : 0), scale: [0.7, 1.15], seed: 15 }),
    plant({ model: ['pine_b', 'oak_a', 'birch_a', 'poplar_a'], points: [[-186, -441], [-196, -430], [-203, -418], [-178, -458], [-160, -463], [-142, -456], [-206, -446], [-190, -405], [-126, -447], [-176, -396]].map(([x, z], i) => ({ x, z, yaw: i * 1.7, scale: 0.75 + (i % 3) * 0.12 })), ground }),
    plant({ model: 'bush_a', points: ([[-160, -391], [-153, -389], [-131, -396], [-126, -399], [-168, -394], [-122, -420], [-120, -427], [-178, -412]] as XZ[]).map(([x, z], i) => ({ x, z, yaw: i, scale: 0.7 + (i % 3) * 0.15 })), ground }),
    plant({ model: ['boulder_01'], area: { x: 0, z: -4, width: 150, depth: 16 }, count: 46, ground, scale: [0.25, 0.9], mask: (x, z) => (Math.abs(ground(x, z)) < 0.7 && Math.abs(x) > 6 ? 1 : 0), sink: 0.2, seed: 11 }),
    plant({ model: ['boulder_01'], area: { x: ISLE.x, z: ISLE.z, width: 150, depth: 76 }, count: 60, ground, scale: [0.5, 1.8], mask: (x, z) => (Math.abs(ground(x, z)) < 0.9 ? 1 : 0), sink: 0.25, seed: 12 }),
    plant({ model: ['boulder_01'], area: { x: -140, z: -410, width: 130, depth: 90 }, count: 50, ground, scale: [0.35, 1.1], mask: (x, z) => (Math.abs(ground(x, z)) < 0.5 && Math.abs(x - PIER.x) > 3 ? 1 : 0), sink: 0.2, seed: 13 }),
  ]);
  ctx.progress(0.45, 'Planting reeds');

  const reeds: THREE.Object3D[] = [];
  const reed = async (x: number, z: number, radius: number, density: number, tall: [number, number]) => {
    const g = await createGrass({ area: { x, z, radius }, ground, density: density * full, height: tall, width: 0.013, color: '#66693a', tip: '#b3a06a', mask: (px, pz) => { const h = ground(px, pz); return h > -1 && h < 0.35 && !(Math.abs(px) < 5.5 && pz < 3) ? smooth(0.28, 0.5, noise2(px / 4, pz / 4)) : 0; } });
    reeds.push(noHit(g.object)); scene.add(g.object);
  };
  await Promise.all([reed(-15, -3, 11, 7, [1.2, 2.1]), reed(17, -3, 11, 7, [1.1, 2]), reed(-150, -388, 16, 2.4, [1, 1.8]), reed(170, -346, 18, 2, [1, 1.8])]);

  /* water */
  const mist = createMist({ area: { x: 10, z: -330, width: 760, depth: 420 }, ground: () => 0, count: Math.round(20 * full) + 6, height: 5.5, color: '#cfd3d6', opacity: 0.26, sunDirection, sunColor: new THREE.Color('#ffd3a0'), size: 90, seed: 5, drift: 0.4 });
  scene.add(noHit(mist.object));
  const water = createWater({ size: [1040, 720], center: [10, -290], level: 0, color: '#12292e', shallow: '#4d5f4c', roughness: 0.06, waveHeight: 0.03, foam: 0.12, depthAt: (x, z) => -ground(x, z), reflect: high, hide: [...reeds, mist.object] });
  ctx.addStatic(water.object, { shadow: false });
  ctx.progress(0.55, 'Opening the boathouse');

  /* boathouse and balcony */
  const [planks, deck, slate, plasterWall] = await Promise.all([loadMaterial('wood_planks', { tint: '#8d7763' }), loadMaterial('wood_deck', { tint: '#a69684' }), loadMaterial('roof_slate'), loadMaterial('concrete', { tint: '#a39a8b' })]);
  const mats = { planks, deck, slate, plaster: plasterWall, beam: paint('#4d3b2c', { roughness: 0.82 }), white: paint('#c9c6bb', { roughness: 0.6 }), dark: paint('#2a2e30', { roughness: 0.5, metalness: 0.5 }), orange: paint('#b8451c', { roughness: 0.55 }) };
  const k = new Kit(mats, { planks: 'wood', deck: 'wood', slate: 'rock', plaster: 'plaster', beam: 'wood', white: 'wood', orange: 'fabric', dark: 'metal' });
  const B = BALCONY, F = -1.95;
  for (let i = 0; i < 27; i++) k.box('deck', 0, B - 0.05, F + 0.07 + i * 0.145, 9.2, 0.05, 0.136);
  k.box('beam', 0, B - 0.3, F + 0.06, 9.3, 0.25, 0.12).box('beam', 0, B - 0.3, 0, 9.2, 0.25, 0.16).box('planks', 0, B - 0.36, 0.6, 9, 0.05, 4.6);
  for (const x of [-4.5, -1.95, 1.95, 4.5]) {
    if (Math.abs(x) > 4) k.box('beam', x, -2.2, -1.62, 0.2, B + 5, 0.2); else k.box('beam', x, -2.2, -1.62, 0.18, B + 2, 0.18);
    k.beam('beam', [x, B - 1.15, -0.45], [x, B - 0.32, -1.55], 0.12);
  }
  // Railing: broad cap that carries the rifle, sawn boards below
  k.box('deck', 0, B + 0.885, -1.715, 9.1, 0.05, 0.185).box('deck', 0, B + 0.883, -1.523, 9.1, 0.05, 0.185).box('beam', 0, B + 0.1, -1.62, 9, 0.09, 0.07).box('beam', 0, B + 0.79, -1.62, 9, 0.09, 0.07);
  for (let x = -4.35; x < 4.4; x += 0.2) k.box('planks', x, B + 0.14, -1.655, 0.11, 0.7, 0.025);
  for (const s of [-1, 1]) { k.box('beam', s * 4.5, B + 0.885, 0, 0.16, 0.05, 3.1); for (let z = -1.4; z < 1.6; z += 0.2) k.box('planks', s * 4.5, B + 0.1, z, 0.025, 0.78, 0.11); }
  // House behind, eaves above
  k.box('plaster', 0, -1.4, 5.4, 9, 4.2, 7.4).box('planks', 0, 2.8, 5.6, 9, 5.4, 7.6).box('beam', 0, B + 2.55, -1.62, 9.6, 0.2, 0.2);
  for (const s of [-1, 1]) k.beam('slate', [s * 5.3, B + 2.55, 3.6], [0, B + 5.1, 3.6], 11.4, 0.12);
  for (let i = -4; i <= 4; i++) k.beam('beam', [i * 1.12, B + 2.76, -2.0], [i * 1.12, B + 2.76, 1.8], 0.09, 0.14);
  k.box('planks', 0, B + 2.84, -0.1, 9.2, 0.04, 4);
  k.box('white', 1.9, B, 1.79, 1.1, 2.15, 0.06).box('dark', 1.9, B + 0.95, 1.75, 0.8, 0.95, 0.04).box('white', -2.1, B + 0.9, 1.79, 1.5, 1.2, 0.06).box('dark', -2.1, B + 0.98, 1.75, 1.3, 1.04, 0.04);
  k.box('beam', -3.2, B + 0.42, 1.2, 1.9, 0.06, 0.42).box('beam', -3.95, B, 1.2, 0.08, 0.42, 0.38).box('beam', -2.45, B, 1.2, 0.08, 0.42, 0.38);
  for (let i = 0; i < 5; i++) k.add('beam', new THREE.TorusGeometry(0.2 - i * 0.012, 0.022, 6, 22).rotateX(Math.PI / 2), new THREE.Matrix4().setPosition(3.7, B + 0.03 + i * 0.038, 0.9));
  k.add('orange', new THREE.TorusGeometry(0.3, 0.07, 10, 28), new THREE.Matrix4().setPosition(0.35, B + 1.55, 1.74));
  ctx.addStatic(k.build('boathouse'));

  /* villa, terrace, pier */
  const villa = await createBuilding({ style: 'plaster', tint: '#d9c6a2', width: 25, depth: 13, floors: 3, roof: 'hip', door: 'front', shutters: true, balconies: true, gutters: true, litFraction: 0.25, lit: 'always', seed: 21 });
  villa.object.position.set(-154, 1.55, -424); villa.object.rotation.y = 0.12; ctx.addStatic(villa.object);
  const t = new Kit({ ...mats, stone: await loadMaterial('concrete', { tint: '#b7ab97' }) }, { stone: 'rock', white: 'plaster', planks: 'wood', deck: 'wood', beam: 'wood' });
  t.box('stone', -146, 0.2, -409.5, 34, 1.72, 11); t.box('stone', -119, 0.2, -409, 22, 1.66, 2.6);
  for (let x = -162; x <= -130; x += 0.62) if (x < -147 || x > -143) t.tube('white', [x, 1.92, -404.3], [x, 2.62, -404.3], 0.07, 8);
  t.box('white', -154.8, 2.62, -404.3, 15.4, 0.12, 0.3).box('white', -136.4, 2.62, -404.3, 13.2, 0.12, 0.3);
  for (const x of [-162.6, -147, -143, -129.7]) t.box('white', x, 1.9, -404.3, 0.42, 1, 0.42);
  // Fuel float: pontoon, pump, cabin, fenders
  const { x: fx, z: fz, w: fw, d: fd, deck: fy } = FLOAT;
  t.box('beam', fx, -0.25, fz, fw, 0.8, fd).box('deck', fx, fy - 0.07, fz, fw + 0.1, 0.07, fd + 0.1);
  t.box('white', fx + 2.4, fy, fz - 0.6, 2, 2.3, 1.8).box('dark', fx + 2.4, fy + 1, fz + 0.31, 1.2, 0.8, 0.03).box('slate', fx + 2.4, fy + 2.3, fz - 0.6, 2.5, 0.1, 2.3);
  t.box('orange', fx - 1.4, fy, fz - 1, 0.55, 1.45, 0.42).box('white', fx - 1.4, fy + 0.95, fz - 0.78, 0.4, 0.3, 0.03).tube('dark', [fx - 1.1, fy + 1.1, fz - 0.9], [fx - 0.9, fy + 0.2, fz - 0.7], 0.02);
  for (const o of [-3.6, -1.2, 1.2, 3.6]) t.tube('dark', [fx + o, 0.1, fz + fd / 2 + 0.12], [fx + o, 0.55, fz + fd / 2 + 0.12], 0.13, 10);
  for (const o of [-4.2, 4.2]) t.tube('beam', [fx + o, -5, fz - 1.5], [fx + o, 2.1, fz - 1.5], 0.13, 10);
  ctx.addStatic(t.build('villa-works'));

  const pier = await createProp('jetty', { length: PIER.z1 - PIER.z0, height: PIER.deck, seed: 4 }); pier.object.position.set(PIER.x, 0, PIER.z0); pier.object.rotation.y = Math.PI; ctx.addStatic(pier.object);
  const ownJetty = await createProp('jetty', { length: 15, height: 0.7, seed: 9 }); ownJetty.object.position.set(7.6, 0, 0); ctx.addStatic(ownJetty.object);
  for (const [x, z, c] of [[-152, -408.5, '#d8cdb4'], [-138, -409.5, '#7d3a2c']] as [number, number, string][]) { const p = await createProp('parasol', { color: c, length: 3.2 }); p.object.position.set(x, 1.92, z); ctx.addStatic(p.object); }
  const flag = await createProp('flagpole', { color: '#27465c', height: 8 }); flag.object.position.set(-128, 1.7, -402); ctx.addStatic(flag.object);
  const props = await Promise.all([
    placeModels('outdoor_table_chair_set_01', [{ x: -152, y: 1.92, z: -408.5, yaw: 0.3 }, { x: -138, y: 1.92, z: -409.5, yaw: 1.4 }]),
    placeModels('planter_box_01', [{ x: -161, y: 1.92, z: -406.4, yaw: 0 }, { x: -131.5, y: 1.92, z: -406.4, yaw: 0 }]),
    placeModels('potted_plant_01', [{ x: -147.6, y: 1.92, z: -413.8, yaw: 1 }, { x: -142.2, y: 1.92, z: -413.8, yaw: 2 }]),
    placeModels('wooden_barrels_01', [{ x: -3.7, y: B, z: 0.2, yaw: 0.6 }]),
    placeModels('ocean_buoy', [{ x: -78, y: -0.35, z: -352, yaw: 0, scale: 0.6 }, { x: 74, y: -0.35, z: -352, yaw: 1, scale: 0.6 }]),
  ]);
  props.forEach((p) => ctx.addStatic(p.object));
  const hedge = createFence({ path: [[-192, -398], [-168, -392], [-128, -394]], ground, type: 'wood', height: 0.9 }); ctx.addStatic(hedge.object);

  /* hamlet on the far shore */
  const homes: [number, number, number, number, string, number][] = [[-34, -588, 11, 9, '#cbb89a', 2], [-12, -596, 9, 8, '#b98f73', 2], [12, -590, 13, 9, '#d6cfbd', 3], [38, -600, 10, 8, '#a9a08c', 2], [66, -592, 12, 9, '#c9a789', 2], [96, -604, 9, 8, '#d3c7ac', 2]];
  await Promise.all(homes.map(async ([x, z, width, depth, tint, floors], i) => {
    const h = await createBuilding({ style: 'plaster', tint, width, depth, floors, roof: 'gable', shutters: true, door: 'front', litFraction: 0.35, lit: 'always', seed: 40 + i });
    h.object.position.set(x, Math.max(0.4, Math.min(ground(x - width / 2, z + depth / 2), ground(x + width / 2, z + depth / 2)) - 0.35), z); h.object.rotation.y = (i % 3 - 1) * 0.25; ctx.addStatic(h.object, { collide: false });
  }));

  /* boats at their moorings */
  const moored: { boat: Awaited<ReturnType<typeof createBoat>>; x: number; z: number; yaw: number }[] = [];
  const moor = async (kind: 'rowboat' | 'yacht', x: number, z: number, yaw: number, color: string, seed: number) => { const boat = await createBoat(kind, { color, seed }); boat.object.position.set(x, 0, z); boat.object.rotation.y = yaw; ctx.addDynamic(boat.object); moored.push({ boat, x, z, yaw }); return boat; };
  const [angler] = await Promise.all([
    moor('rowboat', -62, -236, 1.9, '#50685f', 2), moor('rowboat', 9.9, -9.5, 0.06, '#6d3b2a', 3), moor('rowboat', -115, -398, 0.05, '#8c8a78', 4),
    moor('yacht', -62, -428, 1.2, '#e6e6e0', 5), moor('yacht', 104, -446, 1.7, '#dfe2e0', 6),
  ]);

  return {
    ground, water, angler,
    floor(x: number, z: number): number {
      if (Math.abs(x) < 4.6 && z > -2 && z < 2) return BALCONY;
      if (Math.abs(x - PIER.x) < PIER.half + 0.05 && z > PIER.z0 - 0.5 && z < PIER.z1) return Math.max(PIER.deck, ground(x, z)); // the landward end runs into the lawn
      if (x > -130.2 && x < -108 && Math.abs(z + 409) < 1.3) return x > -114.5 ? Math.max(THREE.MathUtils.lerp(1.86, PIER.deck, smooth(-114.5, -112.6, x)), ground(x, z)) : 1.86;
      if (x > -163 && x < -129 && Math.abs(z + 409.5) < 5.5) return 1.92;
      if (Math.abs(x - FLOAT.x) < FLOAT.w / 2 && Math.abs(z - FLOAT.z) < FLOAT.d / 2) return FLOAT.deck;
      return ground(x, z);
    },
    update(_dt: number, time: number) { for (const m of moored) m.boat.object.rotation.y = m.yaw + Math.sin(time * 0.13 + m.x) * 0.05; },
  };
}
