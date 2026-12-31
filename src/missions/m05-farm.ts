/** Long Grass: rolling farmland and the farmstead (house with porch, barn, silo, fences, bales, power line). */
import * as THREE from 'three';
import { createBuilding, fbm, lerp, noise2, pad, paint, pathDistance, ridged, rng, smooth } from '../world';
import { Batch, surfaceMaterial } from './m01-build';

/** Farm drive: from the yard to the county road in the east */
export const DRIVE: [number, number][] = [[-22, -424], [0, -422], [26, -418], [70, -408], [140, -392], [240, -372], [420, -350]];
/** Footpath of the patrol across the slope below the hide */
export const PATH: [number, number][] = [[-120, -62], [-86, -50], [-52, -34], [-25, -20], [2, -16.5], [28, -21], [58, -38], [92, -56], [124, -70]];
export const YARD = { x: 2, z: -424, w: 84, d: 46 };

export function farmHeight(x: number, z: number): number {
  const far = Math.hypot(x, z + 200);
  // the rise the shooter lies on: a rounded crest that falls away towards the farm
  const ahead = Math.max(0, -z - 1); // almost level as far as the footpath, then the slope proper
  const crest = (ahead < 20 ? 15.5 - ahead * 0.055 : 14.4 * Math.exp((20 - ahead) / 78)) * Math.exp(-((x * x) / (2 * 150 * 150))) + smooth(0, 240, z) * 7;
  let h = crest + fbm(x, z, 170, 4) * 4.2 * smooth(25, 120, Math.hypot(x, z)) + fbm(x, z, 24, 3) * 0.35;
  if (Math.abs(x) < 9 && Math.abs(z) < 9) h += fbm(x, z, 4, 3) * 0.05;
  // gentle swale between the hill and the farm
  h -= 2.4 * Math.exp(-((z + 250 + x * 0.12) ** 2) / (2 * 42 * 42));
  if (far > 260) {
    h += fbm(x, z, 420, 4) * 26 * smooth(300, 900, far);
    if (far > 650) h += ridged(x - 500, z + 260, 1500) * 300 * smooth(700, 2300, far);
  }
  h = pad(h, x, z, { ...YARD, level: 0, feather: 42 });
  const drive = pathDistance(DRIVE, x, z);
  if (drive < 12) h -= 0.1 * (1 - smooth(0.15, 0.5, Math.abs(drive - 0.95))) * (0.5 + noise2(x * 0.3, z * 0.3));
  const path = z > -90 ? pathDistance(PATH, x, z) : 99;
  if (path < 1.4) h -= 0.07 * (1 - smooth(0.4, 1.2, path));
  return h;
}

export const onDrive = (x: number, z: number): number => 1 - smooth(1.7, 3.2, pathDistance(DRIVE, x, z) + fbm(x, z, 4, 2) * 0.9);
export const onPath = (x: number, z: number): number => (z > -90 && z < 0 ? 1 - smooth(0.45, 1.1, pathDistance(PATH, x, z) + fbm(x, z, 3, 2) * 0.35) : 0);
/** Bare, trodden ground of the farmyard */
export const inYard = (x: number, z: number): number => 1 - smooth(0.72, 1.05, Math.hypot((x - 4) / 40, (z + 424) / 17) + fbm(x, z, 11, 3) * 0.32);
/** Ploughed strip east of the drive and the stubble field west of the house */
export const ploughed = (x: number, z: number): number => smooth(38, 42, x + z * 0.06 + 26) * (1 - smooth(196, 202, x)) * smooth(-372, -368, z - x * 0.05) * (1 - smooth(-262, -258, z + x * 0.08));
export const stubble = (x: number, z: number): number => (1 - smooth(-34, -30, x + z * 0.05 + 18)) * smooth(-196, -190, x) * smooth(-398, -392, z) * (1 - smooth(-238, -230, z - x * 0.1));

export async function buildFarm(ground: (x: number, z: number) => number) {
  const [stone, planks, deck, barnWood, rust, tin, hay, concrete] = await Promise.all([
    surfaceMaterial(['stone_wall', 'sandstone', 'concrete'], { tint: '#b7ab98' }),
    surfaceMaterial(['wood_planks'], { tint: '#cdb99c' }),
    surfaceMaterial(['wood_deck'], { tint: '#cbbfae' }),
    surfaceMaterial(['wood_barn'], { tint: '#b98d6c' }),
    surfaceMaterial(['metal_rust'], { tint: '#8c7461', metalness: 0.3 }),
    surfaceMaterial(['corrugated'], { tint: '#b4b8b6', metalness: 0.55, roughness: 0.75, streaks: 0.6 }),
    surfaceMaterial(['hay', 'grass_dry'], { tint: '#e0c078', macro: 0.5 }),
    surfaceMaterial(['concrete'], { tint: '#b9b2a5', streaks: 0.4 }),
  ]);
  hay.userData.surface = 'fabric';
  const pole = paint('#5b4a3a', { roughness: 0.9, macro: 0.5 }), wire = paint('#23211f', { roughness: 0.7 }), white = paint('#cfc8ba', { roughness: 0.7, macro: 0.4 }), green = paint('#43553c', { roughness: 0.55, macro: 0.5 });
  pole.userData.surface = 'wood';
  wire.userData.surface = 'metal';
  white.userData.surface = 'wood';
  green.userData.surface = 'metal';
  const b = new Batch();
  const roots: THREE.Object3D[] = [];

  /* house with porch facing the shooter */
  const house = await createBuilding({ style: 'farmhouse', tint: '#ded2b6', width: 13.5, depth: 9, floors: 2, roof: 'gable', door: 'front', shutters: true, gutters: true, litFraction: 0.35, lit: 'always', seed: 12 });
  house.object.position.set(-26, 0, -441);
  house.object.rotation.y = THREE.MathUtils.degToRad(8);
  roots.push(house.object);
  b.at(-26, 0, -441, 8);
  b.box(stone, [14.2, 0.32, 3.6], [0, -0.12, 6.1]);
  b.box(deck, [13.9, 0.06, 3.4], [0, 0.2, 6.1]);
  b.box(stone, [2, 0.16, 0.7], [0, -0.04, 8.15]);
  b.box(tin, [14.6, 0.07, 4.1], [0, 2.95, 6.25], [9, 0, 0]);
  b.beam(white, [-6.8, 2.62, 7.7], [6.8, 2.62, 7.7], 0.16, 0.2);
  for (const x of [-6.7, -3.4, 3.4, 6.7]) b.box(white, [0.16, 2.45, 0.16], [x, 0.24, 7.7]);
  for (const [x0, x1] of [[-6.7, -3.4], [3.4, 6.7]]) { b.beam(white, [x0, 1.1, 7.7], [x1, 1.1, 7.7], 0.08, 0.06); for (let x = x0 + 0.3; x < x1; x += 0.3) b.box(white, [0.035, 0.84, 0.035], [x, 0.26, 7.7]); }

  /* barn, lean-to, silo */
  const barn = await createBuilding({ style: 'barn', wall: 'wood_planks', tint: '#a8785a', width: 13, depth: 19, floors: 1, roof: 'gable', door: 'front', seed: 5 });
  barn.object.position.set(27, 0, -447);
  barn.object.rotation.y = THREE.MathUtils.degToRad(-6);
  roots.push(barn.object);
  b.at(27, 0, -447, -6);
  for (const z of [-7, 0, 7]) b.box(pole, [0.2, 2.9, 0.2], [-10.6, 0, z]);
  b.box(tin, [4.5, 0.08, 16.5], [-8.6, 3.2, 0], [0, 0, 7]);
  b.box(barnWood, [4, 2.8, 0.1], [-8.6, 0, -7.4]);
  b.at(41, 0, -449);
  b.tube(concrete, 3.1, 3.1, 0.5, [0, -0.2, 0], 36);
  b.tube(tin, 2.8, 2.8, 11.5, [0, 0.3, 0], 48);
  for (let y = 1.4; y < 11.6; y += 1.15) b.tube(rust, 2.835, 2.835, 0.05, [0, y, 0], 48);
  b.add(tin, new THREE.SphereGeometry(2.8, 40, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.62, 1), [0, 11.8, 0]);
  for (const s of [-0.22, 0.22]) b.beam(rust, [s, 0.4, 2.95], [s, 12, 2.95], 0.045);
  for (let y = 0.6; y < 12; y += 0.32) b.beam(rust, [-0.22, y, 2.95], [0.22, y, 2.95], 0.028);

  /* small tractor shed west of the house, chicken wire run, trough, well */
  b.at(-52, ground(-52, -433), -433, 14);
  b.box(barnWood, [7, 2.7, 0.12], [0, 0, -2.4]).box(barnWood, [0.12, 2.7, 4.8], [-3.5, 0, 0]).box(barnWood, [0.12, 2.7, 4.8], [3.5, 0, 0]);
  b.box(tin, [7.8, 0.08, 5.8], [0, 2.85, 0.1], [7, 0, 0]);
  b.at(-6, 0, -413.5, 5);
  b.box(stone, [2.6, 0.62, 0.16], [0, 0, 0.45]).box(stone, [2.6, 0.62, 0.16], [0, 0, -0.45]).box(stone, [0.16, 0.62, 1], [-1.3, 0, 0]).box(stone, [0.16, 0.62, 1], [1.3, 0, 0]);
  b.box(wire, [2.4, 0.02, 0.8], [0, 0.5, 0]);
  b.box(pole, [0.14, 1.3, 0.14], [1.65, 0, 0]).beam(rust, [1.65, 1.15, 0], [1.05, 1.02, 0], 0.05);

  /* seed drill: an old towed implement by the barn */
  b.at(13.5, 0, -433.5, 24);
  b.box(green, [3.2, 0.5, 0.7], [0, 0.75, 0]).box(green, [3.3, 0.08, 0.8], [0, 1.25, 0]);
  for (const x of [-1.8, 1.8]) { b.add(rust, new THREE.TorusGeometry(0.52, 0.05, 8, 28).rotateY(Math.PI / 2), [x, 0.55, 0]); for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI; b.beam(rust, [x, 0.55 + Math.cos(a) * 0.5, Math.sin(a) * 0.5], [x, 0.55 - Math.cos(a) * 0.5, -Math.sin(a) * 0.5], 0.03); } }
  for (let i = 0; i < 10; i++) b.beam(rust, [-1.4 + i * 0.31, 0.75, 0.1], [-1.4 + i * 0.31, 0.12, 0.45], 0.035);
  b.beam(green, [0, 0.7, 0.3], [0, 0.45, 2.6], 0.1);

  /* fences: posts and two rails, following the ground */
  const r = rng(9);
  const fence = (points: [number, number][], rails = 2, step = 2.6, material: THREE.Material = pole, gaps: [number, number][] = []) => {
    b.at(0, 0, 0);
    for (let i = 0; i + 1 < points.length; i++) {
      const [ax, az] = points[i], [bx, bz] = points[i + 1], n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / step));
      let last: [number, number, number] | null = null;
      for (let k = 0; k <= n; k++) {
        const x = lerp(ax, bx, k / n), z = lerp(az, bz, k / n), y = ground(x, z);
        if (gaps.some(([gx, gz]) => Math.hypot(x - gx, z - gz) < 3.4)) { last = null; continue; }
        b.box(material, [0.11, 1.18 + r() * 0.12, 0.11], [x, y - 0.1, z], [(r() - 0.5) * 5, r() * 40, (r() - 0.5) * 5]);
        if (last) for (let j = 0; j < rails; j++) { const h = 0.45 + j * 0.5; b.beam(material, [last[0], last[1] + h + (r() - 0.5) * 0.05, last[2]], [x, y + h + (r() - 0.5) * 0.05, z], 0.035, 0.11); }
        last = [x, y, z];
      }
    }
  };
  fence([[-46, -404], [-14, -400.5], [12, -399], [44, -400], [48, -404]], 2, 2.6, planks, [[26, -399.4]]);
  fence([[-46, -404], [-58, -420]], 2, 2.6, planks);
  fence([[48, -404], [54, -436], [52, -468]], 2);
  fence([[-160, -236], [-90, -231], [-30, -226], [36, -228], [110, -240]], 1, 4);
  fence([[36, -228], [40, -300], [42, -372]], 1, 4);

  /* round bales: stubble field and stack by the barn */
  const bales: [number, number, number, number][] = [[-62, -352, 0, 30], [-88, -372, 0, 80], [-74, -318, 0, 160], [-118, -340, 0, 40], [-52, -290, 0, 110], [-104, -296, 0, 10], [-140, -372, 0, 70], [-150, -300, 0, 130], [-47, -384, 0, 20]];
  for (let i = 0; i < 4; i++) bales.push([42.5 + i * 0.25, -428 - i * 1.42, 0, 88]);
  for (let i = 0; i < 3; i++) bales.push([42.9 + i * 0.2, -428.7 - i * 1.42, 1.18, 92]);
  for (const [x, z, lift, yaw] of bales) {
    const g = new THREE.CylinderGeometry(0.74, 0.74, 1.25, 30, 1).rotateZ(Math.PI / 2), uv = g.attributes.uv as THREE.BufferAttribute, side = 62;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (i < side ? 4.6 : 1.5), uv.getY(i) * (i < side ? 1.25 : 1.5));
    b.at(x, ground(x, z) + 0.68 + lift, z, yaw).add(hay, g);
  }

  /* power line along the drive with a drop to the house */
  const poles: [number, number][] = [[-36, -428], [4, -410.5], [52, -402], [104, -391], [158, -379], [214, -368], [272, -360]];
  const tops: [number, number, number][] = [];
  for (const [x, z] of poles) {
    const y = ground(x, z);
    b.at(x, y, z, 78);
    b.tube(pole, 0.15, 0.1, 8.6, [0, -0.3, 0], 10);
    b.box(pole, [1.9, 0.12, 0.12], [0, 7.6, 0]);
    for (const s of [-0.8, 0, 0.8]) b.tube(white, 0.045, 0.03, 0.16, [s, 7.72, 0], 8);
    tops.push([x, y + 7.86, z]);
  }
  b.at(0, 0, 0);
  for (let i = 0; i + 1 < tops.length; i++) for (const s of [-0.8, 0, 0.8]) b.cable(wire, [tops[i][0], tops[i][1], tops[i][2] + s], [tops[i + 1][0], tops[i + 1][1], tops[i + 1][2] + s], 0.9, 0.011, 14);
  b.cable(wire, tops[0], [-31, 5.2, -437], 0.25, 0.011, 6);

  /* washing line between the house and the trough */
  b.at(-5.5, 0, -437.5, -12);
  for (const x of [-2.6, 2.6]) { b.box(pole, [0.09, 2, 0.09], [x, 0, 0]); b.box(pole, [0.07, 0.07, 1], [x, 1.9, 0]); }
  b.cable(wire, [-2.6, 1.95, 0], [2.6, 1.95, 0], 0.1, 0.006, 8);
  const linen = new THREE.MeshStandardMaterial({ color: '#d6cfc0', roughness: 0.95, side: THREE.DoubleSide });
  linen.userData.surface = 'fabric';
  for (const [x, w, h] of [[-1.7, 1.1, 1.25], [-0.3, 1.2, 1.3], [1.2, 0.8, 0.9]]) {
    // Folds hang from the pegs, the breeze lifts the hem
    const sheet = new THREE.PlaneGeometry(w, h, 24, 8), p = sheet.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i) / w + 0.5, drop = 0.5 - p.getY(i) / h;
      p.setZ(i, Math.sin(u * 19 + x * 5) * (0.015 + 0.035 * drop) + 0.13 * drop * drop * (0.7 + 0.5 * Math.sin(u * 4 + x)));
      p.setY(i, p.getY(i) - 0.035 * Math.abs(Math.sin(u * Math.PI * 2)) * (1 - drop) + 0.03 * drop * Math.sin(u * 6 + x));
    }
    sheet.computeVertexNormals();
    b.add(linen, sheet, [x, 1.88 - h / 2, 0]);
  }

  roots.push(b.build('farm'));
  return { roots, house, barn };
}
