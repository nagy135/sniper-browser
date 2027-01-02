/** M06: the target tower with two real, furnished floors behind breakable glass. Local origin: left end of the façade at floor level, +X right, -Z into the building. */
import * as THREE from 'three';
import { paint, rng } from '../world';
import { Solid } from '../core/solid';
import type { MissionContext } from '../core/types';
import { Batch, glowMaterial, model, mul, ticker, WHITE, type RGB, type V3 } from './city-kit';
import { TOWER, type Kit06 } from './m06-city';

export const PANES = 30;
export const PANE = TOWER.w / PANES;
const H = 3.3, CORE = -11.2;
/** World position of a local point on a floor */
export const spot = (x: number, z: number): [number, number] => [TOWER.x + x, TOWER.z + z];
export const COLUMNS = [12.27, 21.47, 30.67];
export const STAIRS = { x0: 42.4, x1: 45.5, a: -2.2, b: -3.7 };

/** 1 = lights on. Shared by reference with the interior shaders. */
const level = { upper: { value: 1 }, lower: { value: 1 } };
const indoorCode = /* glsl */ `{ float on=kPos.y>${(TOWER.upper - 0.9).toFixed(2)}?uUpper:uLower; float gy=kPos.y-(kPos.y>${(TOWER.upper - 0.9).toFixed(2)}?${TOWER.upper.toFixed(2)}:${TOWER.lower.toFixed(2)});
  // Pools under the ceiling panels, scallops on the walls, darker corners
  vec2 g=vec2(kPos.x-(${(TOWER.x + 1.5).toFixed(2)}),kPos.z-(${(TOWER.z - 1.6).toFixed(2)})); g=(fract(g/vec2(3.07,2.7)+0.5)-0.5)*vec2(3.07,2.7); float level=abs(kN.y);
  float pool=mix(0.42+0.5*exp(-g.x*g.x*0.75)*smoothstep(0.1,2.7,gy),0.5+0.62*exp(-dot(g,g)*0.62),level); float up=0.66+0.34*kN.y, ao=smoothstep(-0.3,0.55,gy)*0.4+0.6;
  bool top=kPos.y>${(TOWER.upper - 0.9).toFixed(2)}; vec3 tone=top?vec3(1.18,0.95,0.68):vec3(0.95,0.97,0.94);
  reflectedLight.indirectDiffuse+=diffuseColor.rgb*tone*(0.05+0.72*on)*up*pool*ao; }`;

function indoor(color: string, o: { roughness?: number; metalness?: number; macro?: number }, surface: string): THREE.MeshStandardMaterial {
  const m = paint(color, { roughness: 0.7, macro: 0.12, ...o, wet: false, snow: false, uniforms: { uUpper: level.upper, uLower: level.lower }, fragmentPars: 'uniform float uUpper,uLower;', lightCode: indoorCode, key: `in${o.macro ?? 0}` });
  m.vertexColors = true; m.userData.surface = surface; return m;
}
/** Thin layers on a wall (panel, frame, canvas) lie closer together than the depth buffer can tell apart at 540 m, so each level is drawn a little nearer. */
function raised<T extends THREE.Material>(m: T, level: number): T { m.polygonOffset = true; m.polygonOffsetFactor = 0; m.polygonOffsetUnits = -2.3 * level; return m; }
/** Each screen shows one picture. Its number comes along in u, two per screen: worked out per pixel from the position it would change within a screen and from frame to frame. */
function screenMaterial(): THREE.MeshStandardMaterial {
  return Object.assign(paint('#050607', { roughness: 0.2, macro: 0, wet: false, snow: false, key: 'scr', vertexPars: 'varying vec2 vS;', vertexEnd: 'vS=uv;', fragmentPars: 'varying vec2 vS;',
    emissiveCode: /* glsl */ `{ float id=floor(vS.x*0.5); vec2 s=vec2(vS.x-2.0*id,vS.y); float k=kHash(vec2(id,2.0)); vec3 bg=mix(vec3(0.75,0.80,0.84),vec3(0.05,0.08,0.13),step(0.4,k)); vec2 q=vec2(s.x*2.0,s.y*16.0); float row=floor(q.y); float ink=step(0.25,fract(q.y))*step(fract(q.y),0.72)*step(s.x,0.25+0.65*kHash(vec2(row,id)))*step(0.06,s.x);
      ink=mix(ink,0.47*step(0.06,s.x)*step(s.x,0.58),smoothstep(0.4,1.0,fwidth(q.y))); // too small to read: an even grey instead of shimmering lines
      vec3 c=mix(bg,mix(vec3(0.18,0.22,0.28),vec3(0.35,0.72,0.62),step(0.4,k)),ink*0.8); float g=0.25+0.4*kFbm(vec2(s.x*5.0+id,1.0))+0.2*s.x; if(k>0.65&&s.y<0.62) c=mix(vec3(0.04,0.06,0.10),vec3(0.20,0.62,0.85),smoothstep(0.0,0.02,g-s.y)*0.35+smoothstep(0.012,0.0,abs(s.y-g))); totalEmissiveRadiance+=c*step(0.02,s.x)*step(s.x,0.98)*step(0.03,s.y)*step(s.y,0.97)*1.15; }` }), { name: 'screen' });
}

const plane = new THREE.PlaneGeometry(1, 1);
const screen = (b: Batch, x: number, y: number, z: number, w: number, h: number, yaw = 0, key = 'screen'): void => {
  const at = new THREE.Vector3(x, y, z).applyMatrix4(b.m).multiplyScalar(0.8).floor(), id = (((at.x * 3 + at.y * 17 + at.z * 29) % 64) + 64) % 64;
  const g = plane.clone(), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) + 2 * id);
  b.add(key, g, new THREE.Matrix4().makeRotationY((yaw * Math.PI) / 180).scale(new THREE.Vector3(w, h, 1)).setPosition(x, y, z));
};
const dark: RGB = [0.035, 0.037, 0.04], steel: RGB = [0.42, 0.43, 0.44], walnut: RGB = [0.2, 0.115, 0.06], /** Cool panels behind the places where Rehn stops, so that her burgundy jacket stands out */ slate: RGB = [0.27, 0.34, 0.35], white: RGB = [0.46, 0.45, 0.42];

/** Local +Z points towards the backrest. The seated clips put the pelvis at the actor origin. */
export function chairSolids(frame: THREE.Matrix4): Solid[] {
  return [
    new Solid([0, 0.435, 0], [0.46, 0.09, 0.46]),
    new Solid([0, 0.81, 0.29], [0.44, 0.52, 0.06], 0.14),
    ...[-0.27, 0.27].map(x => new Solid([x, 0.665, 0], [0.06, 0.03, 0.24])),
    new Solid([0, 0.24, 0], [0.06, 0.32, 0.06]),
  ].map(box => box.place(frame));
}

const TABLE_RADIUS = 1.93;
function boardSeat(x: number, z: number, face: number) {
  const frame = new THREE.Matrix4().makeRotationY(face * Math.PI / 180).setPosition(TOWER.x + x, TOWER.upper, TOWER.z + z);
  const solids = chairSolids(frame);
  // Only the strip of the round top within reach of this chair, tangent to the rim.
  const table = new THREE.Matrix4().makeRotationY(Math.atan2(x - 36.4, z + 5)).setPosition(TOWER.x + 36.4, TOWER.upper, TOWER.z - 5);
  solids.push(new Solid([0, 0.725, TABLE_RADIUS - 0.6], [1.2, 0.05, 1.2]).place(table));
  return { at: [x, z, TOWER.upper] as V3, face, solids };
}

export const BOARD = [boardSeat(35.2, -7.05, 180), boardSeat(36.4, -7.4, 180), boardSeat(37.6, -7.05, 180), boardSeat(36.9, -2.8, 0)];

// Leave room for the arms to come up from the lap when taking cover.
const DESK_GAP = 0.74;
function workstation(x: number, z: number, yaw: number, floor: number) {
  const sign = yaw === 0 ? 1 : -1, seatZ = z + sign * 0.5;
  const frame = new THREE.Matrix4().makeRotationY(yaw * Math.PI / 180).setPosition(TOWER.x + x, floor, TOWER.z + seatZ);
  const solids = chairSolids(frame);
  solids.push(new Solid([0, 0.7275, -DESK_GAP], [1.6, 0.035, 0.8]).place(frame));
  return { x, z, yaw, deskZ: seatZ - sign * DESK_GAP, person: { at: [x, seatZ, floor] as V3, face: -yaw, solids } };
}
const desks = [
  workstation(11.6, -5.2, 0, TOWER.upper), workstation(16.4, -5.2, 0, TOWER.upper),
  workstation(14, -8, 180, TOWER.upper), workstation(27.4, -8, 180, TOWER.upper),
  workstation(6.8, -5.4, 180, TOWER.lower), workstation(16, -5.4, 180, TOWER.lower), workstation(33.8, -5.4, 180, TOWER.lower),
];
export const DESK_SEATS = desks.map(d => d.person);

function chair(b: Batch, x: number, z: number, yaw: number, col: RGB = [0.06, 0.065, 0.075]): void {
  b.with(x, 0, z, yaw, () => {
    for (let i = 0; i < 5; i++) { const a = (i / 5) * 6.283; b.bar('iMetal', [0, 0.1, 0], [Math.cos(a) * 0.29, 0.05, Math.sin(a) * 0.29], 0.035, steel); b.lathe('iFabric', Math.cos(a) * 0.29, 0, Math.sin(a) * 0.29, [[0.001, 0], [0.028, 0.025], [0.001, 0.05]], 6, dark); }
    b.lathe('iMetal', 0, 0.08, 0, [[0.03, 0], [0.03, 0.32]], 8, steel); b.lathe('iFabric', 0, 0.39, 0, [[0.12, 0], [0.24, 0.02], [0.25, 0.06], [0.2, 0.085], [0, 0.09]], 14, col);
    b.with(0, 0.55, 0.25, 0, () => { b.box('iFabric', 0, 0, 0, 0.44, 0.52, 0.06, col, ''); b.box('iMetal', 0, -0.14, 0.03, 0.06, 0.3, 0.03, dark, ''); }, 8);
    for (const s of [-1, 1]) { b.box('iMetal', s * 0.27, 0.45, 0.04, 0.03, 0.2, 0.03, dark, ''); b.box('iFabric', s * 0.27, 0.65, 0.0, 0.06, 0.03, 0.24, dark, ''); }
  });
}
/** Desk, person sits at local +Z looking to -Z */
function desk(b: Batch, x: number, z: number, yaw: number, seed: number): void {
  const r = rng(seed + 3);
  const occupied = desks.find(d => d.x === x && d.z === z);
  if (occupied) { yaw = occupied.yaw; z = occupied.deskZ; }
  b.with(x, 0, z, yaw, () => {
    b.box('iWood', 0, 0.71, 0, 1.6, 0.035, 0.8, r() < 0.5 ? [0.55, 0.42, 0.28] : white, ''); for (const s of [-1, 1]) { b.box('iMetal', s * 0.74, 0, 0, 0.05, 0.71, 0.7, [0.55, 0.55, 0.55], 'tb'); } b.box('iFabric', 0, 0.45, -0.39, 1.6, 0.72, 0.03, [[0.1, 0.17, 0.19], [0.2, 0.2, 0.19], [0.24, 0.15, 0.1]][seed % 3] as RGB, '');
    const n = r() < 0.6 ? 2 : 1; for (let i = 0; i < n; i++) b.with(n === 2 ? (i - 0.5) * 0.62 : -0.25, 0.745, -0.16, (i - 0.5) * (n === 2 ? -14 : 0), () => { b.box('iMetal', 0, 0, 0, 0.2, 0.012, 0.16, steel, 'b'); b.box('iMetal', 0, 0, -0.02, 0.035, 0.2, 0.025, steel, 'b'); b.box('iFabric', 0, 0.13, 0, 0.57, 0.35, 0.03, dark, ''); screen(b, 0, 0.305, 0.017, 0.55, 0.325); });
    b.box('iFabric', 0, 0.746, occupied ? 0.28 : 0.16, 0.42, 0.018, 0.13, dark, 'b'); if (r() < 0.7) b.box('iWall', 0.55, 0.746, 0.1, 0.21, 0.02 + r() * 0.05, 0.3, [0.8, 0.8, 0.76], 'b'); if (r() < 0.6) b.lathe('iWall', -0.62, 0.746, 0.12, [[0.035, 0], [0.04, 0.09], [0.033, 0.09]], 10, r() < 0.5 ? [0.7, 0.68, 0.62] : [0.4, 0.09, 0.06]);
    if (r() < 0.45) lamp(b, 0.66, 0.746, -0.18); b.box('iMetal', 0.52, 0.06, 0.05, 0.4, 0.55, 0.55, [0.5, 0.5, 0.5], '');
    chair(b, 0, occupied ? DESK_GAP : 0.95, occupied ? 0 : r() * 16 - 8);
  });
}
function lamp(b: Batch, x: number, y: number, z: number): void { b.lathe('iMetal', x, y, z, [[0.08, 0], [0.08, 0.015], [0.01, 0.02], [0.01, 0.38]], 10, dark); b.lathe('warm', x, y + 0.34, z, [[0.1, 0], [0.065, 0.15]], 14, [0.6, 0.36, 0.16], true); }
function plant(b: Batch, x: number, z: number, h: number, seed: number): void {
  const r = rng(seed + 40); b.lathe('iWall', x, 0, z, [[0.16, 0], [0.2, 0.4], [0.17, 0.4], [0.16, 0.34], [0, 0.34]], 16, [0.32, 0.31, 0.29]);
  for (let i = 0; i < 34; i++) { const a = r() * 6.283, t = 0.35 + r() * 0.65, l = 0.28 + r() * 0.3, y0 = 0.34 + t * (h - 0.6), ca = Math.cos(a), sa = Math.sin(a), w = 0.045 + r() * 0.03, g: RGB = mul([0.045, 0.1, 0.035], 0.7 + r()); if (i < 7) b.bar('iWood', [x, 0.3, z], [x + ca * 0.1, y0, z + sa * 0.1], 0.016, [0.1, 0.08, 0.04], 5);
    const P = (q: number, s: number): V3 => [x + ca * (0.08 + q * l) - sa * s * w, y0 + q * l * 0.9 - q * q * l * 0.95, z + sa * (0.08 + q * l) + ca * s * w]; b.quad('iLeaf', P(0, -0.3), P(0.45, -1), P(0.45, 1), P(0, 0.3), g); b.quad('iLeaf', P(0.45, -1), P(1, -0.1), P(1, 0.1), P(0.45, 1), g); }
}
function shelf(b: Batch, x: number, z: number, w: number, h: number, seed: number): void {
  const r = rng(seed + 9); b.box('iWood', x, 0, z, w, h, 0.03, walnut, 'b'); for (const s of [-1, 1]) b.box('iWood', x + s * (w / 2), 0, z + 0.17, 0.03, h, 0.34, walnut, 'b'); for (let y = 0.08; y < h; y += 0.38) { b.box('iWood', x, y, z + 0.17, w, 0.025, 0.34, walnut, ''); if (y > h - 0.3) break; let q = -w / 2 + 0.05; while (q < w / 2 - 0.1) { const bw = 0.025 + r() * 0.05; if (r() < 0.82) b.box('iWall', x + q + bw / 2, y + 0.025, z + 0.16, bw - 0.004, 0.2 + r() * 0.12, 0.22, ([[0.35, 0.1, 0.07], [0.08, 0.12, 0.2], [0.55, 0.52, 0.45], [0.1, 0.17, 0.12], [0.06, 0.06, 0.06]] as RGB[])[Math.floor(r() * 5)], 'b'); q += bw + (r() < 0.08 ? 0.2 : 0); } }
}
/** Glass wall across x at a constant x, with a door gap */
function partition(b: Batch, x: number, z0: number, z1: number, gap: [number, number]): void {
  for (const [a, c] of [[z0, gap[0]], [gap[1], z1]]) { const l = Math.abs(a - c), mid = (a + c) / 2; if (l < 0.05) continue; b.box('iMetal', x, 0, mid, 0.06, 0.08, l, dark, 'b'); b.box('iMetal', x, H - 0.08, mid, 0.06, 0.08, l, dark, ''); const n = Math.max(1, Math.round(l / 1.2)); for (let i = 0; i <= n; i++) b.box('iMetal', x, 0, Math.max(a, c) - (i / n) * l, 0.05, H, 0.04, dark, 'tb'); b.box('iFrost', x, 0.95, mid, 0.02, 0.6, l, [0.8, 0.85, 0.86], ''); }
  for (const g of gap) b.box('iMetal', x, 0, g, 0.08, H, 0.06, dark, 'tb'); b.box('iMetal', x, 2.25, (gap[0] + gap[1]) / 2, 0.07, 0.07, Math.abs(gap[0] - gap[1]), dark, '');
}
function shell(b: Batch, upper: boolean): void {
  const w = TOWER.w, panel = upper ? 'panelU' : 'panelL';
  b.box('iFloor', w / 2, -0.12, CORE / 2, w, 0.12, -CORE, upper ? [0.15, 0.13, 0.12] : [0.17, 0.18, 0.19], 'b'); b.box('iWall', w / 2, H, CORE / 2, w, 0.1, -CORE, [0.7, 0.7, 0.68], 't'); b.box('iWall', w / 2, 0, CORE - 0.1, w, H, 0.2, upper ? [0.34, 0.31, 0.27] : [0.36, 0.4, 0.4], 'tb');
  // Core wall: panelling, doors, pictures upstairs; lockers, noticeboards and a colour band downstairs
  for (let i = 0; i < 10; i++) { const x = 10.9 + i * 2.05; if (x > 30.4) break; if (upper) { if (i % 3 === 1) { b.box('iWood1', x, 0, CORE + 0.05, 1.0, 2.25, 0.08, [0.07, 0.045, 0.03], 'b'); b.box('iMetal', x + 0.38, 1.02, CORE + 0.12, 0.05, 0.22, 0.05, steel, ''); } else { b.box('iWall1', x, 0, CORE + 0.03, 1.96, H, 0.05, mul(slate, 0.75 + (i % 2) * 0.25), 'tb'); if (i % 3 === 0) { b.box('iMetal2', x, 1.15, CORE + 0.08, 1.2, 0.95, 0.04, dark, ''); b.box('iFabric3', x, 1.21, CORE + 0.1, 1.08, 0.83, 0.03, ([[0.45, 0.3, 0.1], [0.1, 0.2, 0.26], [0.4, 0.12, 0.08]] as RGB[])[i % 4 % 3], ''); } } } else if (x < 21 && i % 2) { b.box('iMetal', x, 0, CORE + 0.24, 1.7, 1.95, 0.46, i % 4 === 1 ? [0.1, 0.2, 0.22] : [0.3, 0.31, 0.32], 'b'); for (const k of [-0.42, 0, 0.42]) b.box('iMetal', x + k, 0.05, CORE + 0.475, 0.01, 1.85, 0.01, dark, ''); } }
  if (!upper) b.box('iWall1', 20, 2.3, CORE + 0.01, 40, 0.5, 0.03, [0.07, 0.17, 0.2], '');
  for (let x = 1.5; x < 41; x += 3.07) for (const z of [-1.6, -4.3, -7, -9.7]) { b.box(panel, x, H - 0.02, z, 1.2, 0.02, 0.3, WHITE, 't'); b.box('iMetal', x, H - 0.012, z, 1.3, 0.02, 0.4, white, 't'); }
  for (let x = 3; x < 41; x += 6.1) { b.lathe('iMetal', x, H - 0.05, -3, [[0.1, 0], [0.1, 0.05]], 12, white); b.box('iMetal', x, H - 0.03, -5.6, 0.6, 0.035, 0.6, [0.5, 0.5, 0.5], 't'); }
  for (const x of COLUMNS) { b.box('iWall', x, 0, -0.85, 0.66, H, 0.66, [0.52, 0.51, 0.49], 'tb'); b.box('iMetal', x, 0, -0.85, 0.7, 0.1, 0.7, dark, 'b'); }
  for (const x of COLUMNS) b.box('iWall', x, 0, -8.4, 0.66, H, 0.66, [0.52, 0.51, 0.49], 'tb');
  b.box('iMetal', 20.5, 0.02, -0.16, 41, 0.2, 0.16, [0.3, 0.3, 0.3], 'b'); // convector along the glass
  for (const x of [0.02, w - 0.02]) b.box('iMetal', x, 0, -0.1, 0.1, H, 0.1, dark, 'tb');
}
/** Roller blind behind pane i, `drop` 0–1 */
function blind(b: Batch, i: number, drop: number): void { const x = (i + 0.5) * PANE; b.box('iMetal', x, H - 0.09, -0.22, PANE - 0.06, 0.08, 0.08, white, ''); b.box('iBlind', x, H - 0.05 - (H - 0.3) * drop, -0.22, PANE - 0.1, (H - 0.3) * drop, 0.012, [0.62, 0.6, 0.55], ''); b.box('iMetal', x, H - 0.07 - (H - 0.3) * drop, -0.22, PANE - 0.1, 0.03, 0.025, steel, ''); }

function upperFloor(b: Batch): void {
  shell(b, true);
  // Corner office
  desk(b, 4.2, -4.7, 180, 7); lamp(b, 3.5, 0.746, -4.75); shelf(b, 2.6, CORE + 0.05, 3.6, 2.5, 1); b.box('iWall1', 6.9, 0, CORE + 0.03, 4.2, H, 0.05, slate, 'b'); b.box('iMetal2', 7, 1.2, CORE + 0.09, 1.7, 1.15, 0.05, [0.5, 0.4, 0.2], ''); b.box('iFabric3', 7, 1.27, CORE + 0.12, 1.56, 1.01, 0.03, [0.16, 0.2, 0.24], ''); b.box('iFabric4', 7.3, 1.45, CORE + 0.14, 0.7, 0.5, 0.02, [0.5, 0.22, 0.1], '');
  b.box('iFabric', 4.3, 0.002, -4.9, 5, 0.014, 4.6, [0.22, 0.09, 0.07], 'b'); b.box('iFabric', 6.9, 0.12, -9.4, 2.3, 0.3, 0.85, [0.1, 0.075, 0.055], ''); b.box('iFabric', 6.9, 0.4, -9.75, 2.3, 0.45, 0.2, [0.1, 0.075, 0.055], ''); for (const s of [-1, 1]) b.box('iFabric', 6.9 + s * 1.1, 0.12, -9.4, 0.2, 0.5, 0.85, [0.1, 0.075, 0.055], '');
  b.lathe('iMetal', 8.5, 0, -6.4, [[0.15, 0], [0.15, 0.02], [0.012, 0.03], [0.012, 1.55]], 12, [0.4, 0.3, 0.12]); b.lathe('warm', 8.5, 1.45, -6.4, [[0.22, 0], [0.15, 0.3]], 18, [0.75, 0.42, 0.17], true); plant(b, 0.8, -1.2, 1.7, 1); plant(b, 8.6, -9.9, 1.9, 2);
  partition(b, 9.3, -0.3, CORE, [-1.4, -2.8]); for (const [i, d] of [[0, 0.75], [1, 0.5], [2, 0.34], [5, 0.62]]) blind(b, i, d);
  // Open plan
  let s = 11; for (const z of [-5.2, -8]) for (const x of [11.6, 14, 16.4, 25, 27.4]) desk(b, x, z, z === -5.2 ? 0 : 180, s++); plant(b, 10.1, -4.2, 1.5, 3); plant(b, 28.9, -4.2, 1.6, 4);
  // Coffee point
  b.box('iWood', 20.5, 0, -4.4, 2.8, 1.02, 0.6, walnut, 'b'); b.box('iWall', 20.5, 1.02, -4.4, 2.9, 0.05, 0.7, [0.7, 0.69, 0.66], ''); b.box('iMetal', 19.7, 1.07, -4.45, 0.42, 0.46, 0.4, [0.08, 0.08, 0.085], 'b'); b.box('warm', 19.7, 1.36, -4.24, 0.12, 0.05, 0.02, [0.1, 0.3, 0.5], ''); for (let i = 0; i < 6; i++) b.lathe('iWall', 20.5 + i * 0.13, 1.07, -4.5 + (i % 2) * 0.12, [[0.03, 0], [0.04, 0.08]], 10, [0.72, 0.7, 0.66]); for (const x of [19.7, 20.5, 21.3]) { b.bar('iMetal', [x, H, -4.4], [x, 2.35, -4.4], 0.012, dark, 3); b.lathe('iMetal', x, 2.13, -4.4, [[0.16, 0], [0.13, 0.1], [0.03, 0.22]], 14, dark); b.lathe('warm', x, 2.14, -4.4, [[0, 0.02], [0.13, 0]], 14, [0.9, 0.6, 0.3]); }
  b.box('iWall', 18.2, 0, -9.9, 0.8, 1.15, 0.7, [0.6, 0.6, 0.6], 'b'); b.box('iFabric', 18.2, 1.15, -9.9, 0.7, 0.12, 0.6, [0.1, 0.1, 0.11], 'b');
  // Meeting room
  partition(b, 31.4, -0.3, -8.4, [-1.4, -2.8]); b.box('iWood', 36.2, 0, -8.4, 9.6, H, 0.12, walnut, 'tb'); for (let i = 0; i < 24; i++) b.box('iWood', 31.6 + i * 0.4, 0, -8.32, 0.04, H, 0.04, mul(walnut, 0.6), 'tb');
  b.box('iMetal1', 36.4, 1.05, -8.28, 3, 1.72, 0.06, dark, ''); screen(b, 36.4, 1.91, -8.24, 2.9, 1.62, 0, 'screen3'); b.lathe('iWood', 36.4, 0.7, -5, [[TABLE_RADIUS - 0.05, 0], [TABLE_RADIUS, 0.02], [TABLE_RADIUS, 0.05], [0, 0.05]], 40, [0.4, 0.26, 0.15]); for (const x of [35.1, 37.7]) b.box('iMetal', x, 0, -5, 0.5, 0.7, 0.5, dark, 'tb');
  for (const { at: [x, z], face } of BOARD) chair(b, x, z, face, [0.14, 0.13, 0.12]);
  for (const [x, z, yaw] of [[39.3, -5.2, 90], [38.2, -2.9, 30]]) chair(b, x, z, yaw, [0.14, 0.13, 0.12]);
  for (const [x, z] of [[35.4, -6.1], [36.4, -6.6], [37.5, -6.1], [36.9, -3.4]]) { b.box('iFabric', x, 0.755, z, 0.32, 0.015, 0.22, dark, ''); b.lathe('iGlass', x + 0.3, 0.755, z, [[0.03, 0], [0.034, 0.12]], 10, [0.5, 0.52, 0.52]); b.box('iWall', x - 0.32, 0.755, z, 0.21, 0.01, 0.29, [0.8, 0.8, 0.77], ''); }
  for (const x of [35, 36.4, 37.8]) { b.bar('iMetal', [x, H, -5], [x, 2.3, -5], 0.012, dark, 3); b.lathe('warm', x, 2.1, -5, [[0.17, 0], [0.13, 0.16], [0.02, 0.2]], 18, [0.75, 0.5, 0.26]); } plant(b, 40.2, -7.6, 1.8, 5); blind(b, 25, 0.3); blind(b, 26, 0.42);
  stairs(b, true);
}
function lowerFloor(b: Batch): void {
  shell(b, false); let s = 40; for (const z of [-5.4, -8.2]) for (const x of [2, 4.4, 6.8, 13.6, 16, 18.4, 31.4, 33.8, 36.2, 38.6]) desk(b, x, z, (s + Math.round(x)) % 3 ? 180 : 0, s++);
  // Lift lobby
  b.box('iWall', 25.2, 0, -8.4, 7.6, H, 5.6, [0.4, 0.38, 0.36], 'tb'); for (const x of [23.4, 25.2, 27]) { b.box('iMetal1', x, 0, -5.56, 1.24, 2.3, 0.05, [0.3, 0.3, 0.31], 'b'); for (const k of [-1, 1]) b.box('iMetal2', x + k * 0.27, 0.02, -5.52, 0.53, 2.18, 0.03, [0.62, 0.62, 0.63], ''); b.box('warm', x, 2.42, -5.56, 0.3, 0.1, 0.03, x === 25.2 ? [0.9, 0.5, 0.1] : [0.35, 0.1, 0.05], ''); }
  plant(b, 21, -4.8, 1.9, 8); plant(b, 29.4, -4.8, 1.9, 9); plant(b, 0.8, -1.2, 1.6, 10); plant(b, 40, -1.3, 1.5, 11);
  for (const x of [8.2, 10.6]) { b.box('iFabric', x, 0.14, -2.6, 0.8, 0.3, 0.8, [0.34, 0.17, 0.07], ''); b.box('iFabric', x, 0.4, -2.95, 0.8, 0.4, 0.14, [0.34, 0.17, 0.07], ''); } b.lathe('iWood', 9.4, 0, -2.5, [[0.18, 0], [0.03, 0.02], [0.03, 0.42], [0.38, 0.43], [0.38, 0.46], [0, 0.46]], 24, [0.5, 0.36, 0.22]);
  for (const [i, d] of [[3, 0.4], [8, 0.55], [9, 0.55], [17, 0.3], [23, 0.45]]) blind(b, i, d); b.box('iWall', 10, 0, -9.8, 3, 1.3, 0.5, [0.55, 0.55, 0.53], 'b');
  stairs(b, false);
}
/** Stairwell at the right end. The flights join both floors. */
function stairs(b: Batch, upper: boolean): void {
  const gap = upper ? STAIRS.a : STAIRS.b, c: RGB = [0.5, 0.52, 0.5];
  for (const [z0, z1] of [[-0.3, gap + 0.65], [gap - 0.65, CORE]]) b.box('iWall', 41.3, 0, (z0 + z1) / 2, 0.16, H, Math.abs(z0 - z1), c, 'tb'); b.box('iWall', 41.3, 2.2, gap, 0.16, H - 2.2, 1.3, c, ''); b.box('iMetal', 41.3, 2.2, gap, 0.2, 0.06, 1.36, [0.1, 0.1, 0.1], ''); b.box('green', 41.2, 2.42, gap, 0.04, 0.16, 0.42, [0.05, 0.9, 0.35], ''); b.box('iWall', 44, 0, -5.2, 4, H + 0.9, 0.1, [0.6, 0.62, 0.6], 'tb');
  if (!upper) return;
  const n = 12, rise = 2.1 / n, run = (STAIRS.x1 - STAIRS.x0 - 0.7) / n;
  for (let i = 0; i < n; i++) { b.box('iWall', STAIRS.x0 + (i + 0.5) * run, -(i + 1) * rise - 0.16, STAIRS.a, run, 0.16, 1.25, c, ''); b.box('iWall', STAIRS.x1 - 0.7 - (i + 0.5) * run, -2.1 - (i + 1) * rise - 0.16, STAIRS.b, run, 0.16, 1.25, c, ''); }
  b.box('iWall', STAIRS.x1 - 0.2, -2.26, (STAIRS.a + STAIRS.b) / 2, 1, 0.16, 2.8, c, ''); b.box('iWall', 41.9, -0.12, -2.95, 1, 0.12, 2.8, c, '');
  for (const z of [STAIRS.a + 0.62, STAIRS.a - 0.62]) { b.bar('iMetal', [STAIRS.x0, 0.95, z], [STAIRS.x1 - 0.7, -1.15, z], 0.045, dark, 6); for (let i = 0; i <= 5; i++) b.box('iMetal', STAIRS.x0 + (i / 5) * (STAIRS.x1 - STAIRS.x0 - 0.7), -(i / 5) * 2.1, z, 0.02, 0.95, 0.02, dark, 'b'); }
  for (const y of [3.1, -1.1]) b.box('panelL', 43.8, y, -4.9, 1.6, 0.08, 0.1, WHITE, '');
}

export interface Office { setLights(upper: number, lower: number): void; broken(): number }
export async function buildOffice(ctx: MissionContext, kit: Kit06): Promise<Office> {
  level.upper.value = level.lower.value = 1;
  const panelU = glowMaterial(2.6), panelL = glowMaterial(2.3), frost = new THREE.MeshStandardMaterial({ color: '#cfd6d6', transparent: true, opacity: 0.35, roughness: 0.6, depthWrite: false, vertexColors: true }); frost.userData.bulletproof = false; frost.userData.noShadow = true;
  const cloth = indoor('#ffffff', { roughness: 0.95 }, 'fabric'); cloth.userData.bulletproof = false; cloth.side = THREE.DoubleSide; const leaf = indoor('#ffffff', { roughness: 0.6 }, 'foliage'); leaf.userData.bulletproof = false; leaf.side = THREE.DoubleSide;
  const materials: Record<string, THREE.Material> = { ...kit.materials, iWall: indoor('#ffffff', { roughness: 0.85 }, 'plaster'), iFloor: indoor('#ffffff', { roughness: 0.5, macro: 0.25 }, 'fabric'), iWood: indoor('#ffffff', { roughness: 0.45, macro: 0.3 }, 'wood'), iMetal: indoor('#ffffff', { roughness: 0.35, metalness: 0.35 }, 'metal'), iFabric: indoor('#ffffff', { roughness: 0.9 }, 'fabric'), iGlass: indoor('#ffffff', { roughness: 0.05 }, 'glass'), iLeaf: leaf, iBlind: cloth, iFrost: frost, warm: glowMaterial(3.2), crown: raised(glowMaterial(1.5), 2), green: glowMaterial(2), panelU, panelL,
    iWall1: raised(indoor('#ffffff', { roughness: 0.85 }, 'plaster'), 1), iWood1: raised(indoor('#ffffff', { roughness: 0.45, macro: 0.3 }, 'wood'), 1), iMetal1: raised(indoor('#ffffff', { roughness: 0.35, metalness: 0.35 }, 'metal'), 1), iMetal2: raised(indoor('#ffffff', { roughness: 0.35, metalness: 0.35 }, 'metal'), 2),
    iFabric3: raised(indoor('#ffffff', { roughness: 0.9 }, 'fabric'), 3), iFabric4: raised(indoor('#ffffff', { roughness: 0.9 }, 'fabric'), 4), screen: raised(screenMaterial(), 1), screen3: raised(screenMaterial(), 1.7) };
  /* exterior */
  const o = new Batch(), T = TOWER, top = T.upper + T.storey * 13, frame: RGB = [0.24, 0.25, 0.27];
  o.with(T.x, 0, T.z, 0, () => {
    const face = (y0: number, y1: number): void => o.quad('glassT', [0, y0, 0], [T.w, y0, 0], [T.w, y1, 0], [0, y1, 0], WHITE, 0, y0 - T.lower + T.storey * 20);
    face(6.2, T.lower - 0.9); face(T.upper + T.storey - 0.9, top);
    o.quad('glassT', [T.w, 6.2, 0], [T.w, 6.2, -T.d], [T.w, top, -T.d], [T.w, top, 0], WHITE, 90, 6.2 - T.lower + T.storey * 20); o.quad('glassT', [0, 6.2, -T.d], [0, 6.2, 0], [0, top, 0], [0, top, -T.d], WHITE, 160, 6.2 - T.lower + T.storey * 20); o.quad('panels', [T.w, 6.2, -T.d], [0, 6.2, -T.d], [0, top, -T.d], [T.w, top, -T.d], [0.6, 0.6, 0.6]);
    o.box('panels', T.w / 2, 0, -T.d / 2, T.w + 2, 6.2, T.d + 2, [0.8, 0.8, 0.8], 'b'); o.box('panels', T.w / 2, top, -T.d / 2, T.w + 0.6, 1.2, T.d + 0.6, [0.5, 0.5, 0.52], ''); o.box('panels', T.w * 0.45, top + 1.2, -T.d / 2, 22, 4.5, 12, [0.5, 0.5, 0.52], 'b');
    for (let i = 0; i <= PANES; i += 1) { const x = i * PANE, major = i % 6 === 0; o.box('iron', x, 6.2, major ? 0.17 : 0.06, major ? 0.16 : 0.055, top - 6.2, major ? 0.34 : 0.12, frame, 'tb'); }
    for (let y = T.lower - T.storey * 9; y < top; y += T.storey) { o.box('panels', T.w / 2, y - 0.9, 0.04, T.w, 0.95, 0.1, [0.42, 0.43, 0.45], ''); o.box('iron', T.w / 2, y - 0.92, 0.16, T.w, 0.06, 0.32, frame, ''); }
    // Lit crown: the landmark that tells the player which tower to look at
    for (let i = 0; i < PANES; i++) o.box('crown', (i + 0.5) * PANE, top - 3.1, 0.03, PANE - 0.12, 2.1, 0.03, [1, 0.8, 0.52], '');
    for (const x of [0, T.w]) o.box('crown', x, T.upper + 8, 0.36, 0.14, top - T.upper - 8, 0.1, [0.5, 0.72, 1], '');
    // Lobby glass and canopy
    for (let i = 0; i < 9; i++) o.box('dots', 3.6 + i * 4.85, 0.6, 1.02, 4.2, 4.4, 0.02, [0.62, 0.5, 0.34], ''); o.box('iron', T.w / 2, 5.1, 2.6, 26, 0.24, 4, frame, '');
  });
  const outer = o.build(materials, kit.templates);
  // The slim mullions never stop a bullet in front of the furnished floors: only columns, blinds and furniture matter
  outer.children.filter((c) => c.name === 'iron').forEach((c) => { c.userData.bulletproof = false; }); ctx.addStatic(outer);
  /* interiors */
  const up = new Batch(), low = new Batch(); up.with(T.x, T.upper, T.z, 0, () => upperFloor(up)); low.with(T.x, T.lower, T.z, 0, () => lowerFloor(low)); ctx.addStatic(up.build(materials, kit.templates), { shadow: false }); ctx.addStatic(low.build(materials, kit.templates), { shadow: false });
  const p = await model('potted_plant_04', 'potted_plant_01'); if (p) for (const [x, y, z] of [[29.9, T.upper, -1.2], [40.6, T.upper, -1], [22.6, T.lower, -1]]) { const g = p.instantiate({ castShadow: false }); g.position.set(T.x + x, y, T.z + z); g.scale.setScalar(1.5); ctx.addStatic(g); }
  /* breakable panes */
  const glass = new THREE.MeshPhysicalMaterial({ color: '#0d171a', roughness: 0.03, metalness: 0, transparent: true, opacity: 0.2, envMapIntensity: 1.6, ior: 1.9, depthWrite: false }); let count = 0;
  for (const y of [T.upper, T.lower]) {
    const h = H + 0.02, geo = new THREE.BoxGeometry(PANE - 0.05, h, 0.024), panes = new THREE.InstancedMesh(geo, glass, PANES), mt = new THREE.Matrix4(); panes.name = 'pane'; for (let i = 0; i < PANES; i++) panes.setMatrixAt(i, mt.makeTranslation(T.x + (i + 0.5) * PANE, y + h / 2, T.z - 0.03));
    panes.userData.surface = 'glass'; panes.userData.breakable = true; panes.castShadow = false; panes.renderOrder = 8; panes.computeBoundingSphere();
    const shards = new Map<number, THREE.Object3D>();
    panes.userData.onBreak = (point: THREE.Vector3) => { const i = Math.floor((point.x - T.x) / PANE); if (i < 0 || i >= PANES) return; count++; panes.setMatrixAt(i, mt.makeTranslation(T.x, -500, T.z)); panes.instanceMatrix.needsUpdate = true; shards.set(i, shatter(ctx, T.x + (i + 0.5) * PANE, y + 0.02, T.z - 0.03, PANE - 0.05, h, point)); };
    // The replay shows the shot again from the start
    panes.userData.onMend = (point: THREE.Vector3) => { const i = Math.floor((point.x - T.x) / PANE), old = shards.get(i); if (!old) return; shards.delete(i); count--; old.visible = false; panes.setMatrixAt(i, mt.makeTranslation(T.x + (i + 0.5) * PANE, y + h / 2, T.z - 0.03)); panes.instanceMatrix.needsUpdate = true; };
    ctx.addStatic(panes, { shadow: false });
  }
  /* Light that reaches the people. Every lamp costs time on every pixel of the city, so there are only four:
     when the upper floor goes dark, two of its lamps move down to light the way to the lifts. */
  const lamps: { l: THREE.PointLight; upper: boolean; power: number; below?: number }[] = [];
  const add = (x: number, y: number, z: number, power: number, upper: boolean, range: number, below?: number): void => { const l = new THREE.PointLight('#ffe9cc', power, range, 1.6); l.position.set(T.x + x, y, T.z + z); ctx.scene.add(l); lamps.push({ l, upper, power, below }); };
  add(5.6, T.upper + 2.9, -1.3, 17, true, 14, 10); add(19.8, T.upper + 2.9, -1.4, 21, true, 17); add(34.4, T.upper + 2.9, -1.6, 18, true, 15, 39.5); add(25.6, T.lower + 2.9, -2, 17, false, 16);
  const home = lamps.map((q) => q.l.position.clone());
  return {
    broken: () => count,
    setLights(u, l) {
      level.upper.value = u; level.lower.value = l; panelU.color.setScalar(0.05 + 2.55 * u); panelL.color.setScalar(0.05 + 2.25 * l);
      lamps.forEach((q, i) => {
        const moved = q.below !== undefined && u <= 0.1;
        q.l.position.copy(home[i]); if (moved) q.l.position.set(T.x + q.below!, T.lower + 2.9, T.z - 2);
        q.l.intensity = q.power * (0.05 + 0.95 * (q.upper && !moved ? u : l));
      });
    },
  };
}

/** Triangular shards fall out of the frame, a ragged rim stays */
function shatter(ctx: MissionContext, x: number, y: number, z: number, w: number, h: number, hit: THREE.Vector3): THREE.Object3D {
  const r = rng(Math.round(hit.x * 100 + hit.y * 37)), cx = hit.x - x, cy = hit.y - y, rays = 15, rings = [0.0, 0.16, 0.42, 0.85, 1.7, 9], pos: number[] = [], seeds: number[] = [], centre: number[] = [], clampP = (px: number, py: number): [number, number] => [Math.max(-w / 2, Math.min(w / 2, px)), Math.max(0, Math.min(h, py))];
  const jitter = Array.from({ length: rays + 1 }, () => r() * 0.3); jitter[rays] = jitter[0];
  const at = (i: number, k: number): [number, number] => { const a = ((i + jitter[i]) / rays) * 6.283, d = rings[k] * (0.8 + 0.4 * jitter[(i * 3 + k) % rays]); return clampP(cx + Math.cos(a) * d, cy + Math.sin(a) * d); };
  const tri = (a: [number, number], b: [number, number], c: [number, number]): void => { const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])); if (area < 1e-4) return; const mx = (a[0] + b[0] + c[0]) / 3, my = (a[1] + b[1] + c[1]) / 3, edge = Math.min(w / 2 - Math.abs(mx), my, h - my), s = edge < 0.09 && r() < 0.75 ? -1 : r(); for (const q of [a, b, c]) { pos.push(q[0], q[1], 0); seeds.push(s); centre.push(mx, my, 0); } };
  for (let i = 0; i < rays; i++) for (let k = 0; k + 1 < rings.length; k++) { const a = at(i, k), b = at(i, k + 1), c = at(i + 1 > rays ? 0 : i + 1, k + 1), d = at(i + 1, k); tri(a, b, c); if (k > 0) tri(a, c, d); }
  const g = new THREE.BufferGeometry(), P = new THREE.BufferAttribute(new Float32Array(pos), 3), base = Float32Array.from(pos), tone = new Float32Array(seeds.length * 4);
  // Every splinter catches the room light at its own angle: most are faint, some flash white. The edges of the cracks stay bright.
  for (let i = 0; i < seeds.length; i += 3) { const k = Math.abs(Math.sin(i * 12.9898 + 4.1) * 43758.5453) % 1, near = Math.hypot(centre[i * 3] - cx, centre[i * 3 + 1] - cy), l = 0.35 + 0.65 * k * k, al = near < 0.5 ? 0.62 + 0.3 * k : 0.16 + 0.5 * k * k; for (let v = 0; v < 3; v++) { const f = v === 0 ? 1 : 0.62; tone.set([0.86 * l * f, 0.95 * l * f, l * f, al * (v === 0 ? 1 : 0.55)], (i + v) * 4); } }
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }); g.setAttribute('position', P); g.setAttribute('color', new THREE.BufferAttribute(tone, 4));
  const mesh = new THREE.Mesh(g, mat); mesh.position.set(x, y, z); mesh.frustumCulled = false; mesh.renderOrder = 9; mesh.userData.noCollide = true; ctx.scene.add(mesh); let t = 0;
  ticker(mesh, (dt) => { if (t > 6) return; t += dt; for (let i = 0; i < seeds.length; i++) { const s = seeds[i]; if (s < 0) continue; const j = i * 3, mx = centre[j], my = centre[j + 1], near = Math.hypot(mx - cx, my - cy), q = Math.max(0, t - near * 0.12 - s * 0.35), a = q * (3 + s * 6) * (s > 0.5 ? 1 : -1), dx = base[j] - mx, dy = base[j + 1] - my, out = near < 0.5 ? -1.4 : 0.35 * (s - 0.3); P.setXYZ(i, mx + dx * Math.cos(a) + q * (s - 0.5) * 0.5, my + dy - 4.9 * q * q, dx * Math.sin(a) + out * q); } P.needsUpdate = true; }, () => { g.dispose(); mat.dispose(); });
  return mesh;
}
