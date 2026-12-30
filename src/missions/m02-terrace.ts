/** M02: everything on the roof terrace. Local origin = terrace centre at floor level, +Z towards the player. */
import * as THREE from 'three';
import { rng } from '../world';
import type { MissionContext } from '../core/types';
import { balustrade, Batch, model, mul, stringLights, WHITE, type RGB, type V3 } from './city-kit';
import { LOWER, partyBuildings, PARTY, TERRACE, type CityMaterials } from './m02-city';

export const DAIS = { x: 0.6, z: 1.2, r: 1.5, h: 0.24 };
/** Opening in the east balustrade and the stair to the lower roof (local z) */
export const STAIR = { z0: -0.9, z1: 0.9, x0: 17, x1: 21.4 };
const cream: RGB = [1.9, 1.78, 1.52], ink: RGB = [0.04, 0.04, 0.045], oak: RGB = [1.5, 1.15, 0.85];

function glassware(b: Batch, x: number, y: number, z: number, kind: number): void {
  const c: RGB = kind === 0 ? [0.75, 0.6, 0.28] : kind === 1 ? [0.35, 0.05, 0.07] : [0.7, 0.72, 0.72];
  b.lathe('crystal', x, y, z, [[0.032, 0], [0.005, 0.008], [0.005, 0.09], [0.028, 0.13], [0.031, 0.2]], 8, c);
}
function bottle(b: Batch, x: number, y: number, z: number, s: number, r: () => number): void {
  const c = [[0.05, 0.12, 0.06], [0.25, 0.1, 0.03], [0.5, 0.5, 0.48], [0.4, 0.22, 0.05], [0.08, 0.1, 0.2]][Math.floor(r() * 5)] as RGB;
  b.lathe('crystal', x, y, z, [[0.038 * s, 0], [0.038 * s, 0.19 * s], [0.014 * s, 0.24 * s], [0.014 * s, 0.31 * s], [0, 0.31 * s]], 8, c);
  if (r() < 0.8) b.lathe('linen', x, y, z, [[0.0385 * s, 0.05 * s], [0.0385 * s, 0.14 * s]], 8, r() < 0.5 ? [0.85, 0.8, 0.68] : [0.5, 0.12, 0.1], true);
}
function candle(b: Batch, x: number, y: number, z: number): void {
  b.lathe('crystal', x, y, z, [[0.035, 0], [0.042, 0.09]], 8, [0.6, 0.4, 0.2]); b.lathe('bulb', x, y + 0.02, z, [[0.001, 0], [0.012, 0.015], [0.001, 0.05]], 6, [0.7, 0.36, 0.1]);
}
function cocktailTable(b: Batch, x: number, z: number, seed: number): void {
  const r = rng(seed);
  b.lathe('linen', x, 0, z, [[0.33, 0.01], [0.2, 0.42], [0.18, 0.62], [0.26, 0.95], [0.36, 1.07], [0.37, 1.1], [0, 1.1]], 22, [0.82, 0.79, 0.73]);
  b.lathe('fabric', x, 0, z, [[0.2, 0.55], [0.185, 0.6], [0.195, 0.65]], 18, [0.35, 0.08, 0.1]);
  candle(b, x, 1.1, z); for (let i = 0; i < 4; i++) { const a = r() * 6.28, d = 0.16 + r() * 0.12; glassware(b, x + Math.cos(a) * d, 1.1, z + Math.sin(a) * d, Math.floor(r() * 3)); }
}
function sofa(b: Batch, x: number, z: number, yaw: number, w: number): void {
  b.with(x, 0, z, yaw, () => {
    b.box('planks', 0, 0.08, 0, w, 0.14, 0.85, [0.8, 0.6, 0.45], '');
    for (const s of [-1, 1]) { b.box('planks', s * (w / 2 - 0.05), 0, 0, 0.09, 0.62, 0.85, [0.8, 0.6, 0.45], 'b'); }
    const n = Math.round(w / 0.8); for (let i = 0; i < n; i++) { const cx = -w / 2 + 0.12 + ((i + 0.5) / n) * (w - 0.24), cw = (w - 0.3) / n; b.box('linen', cx, 0.22, 0.05, cw, 0.2, 0.72, [0.62, 0.58, 0.5], 'b'); b.with(cx, 0.4, -0.3, 0, () => b.box('linen', 0, 0, 0, cw - 0.02, 0.42, 0.16, [0.58, 0.54, 0.47], ''), -12); }
    b.with(-w / 2 + 0.4, 0.44, -0.1, 24, () => b.box('fabric', 0, 0, 0, 0.4, 0.38, 0.13, [0.35, 0.09, 0.08], ''), -20);
  });
}
/** Clipped hedge: many small leaf faces around a volume */
function hedge(b: Batch, x: number, y: number, z: number, w: number, h: number, d: number, seed: number, round = false, density = 620): void {
  const r = rng(seed), area = round ? w * h * 3.2 : (w * h + d * h) * 2 + w * d, n = Math.round(area * density), dark: RGB = [0.012, 0.018, 0.008];
  if (round) b.lathe('leaf', x, y, z, [[0.01, 0], [w * 0.36, h * 0.12], [w * 0.36, h * 0.5], [w * 0.2, h * 0.85], [0, h * 0.95]], 10, dark); else b.box('leaf', x, y, z, w - 0.08, h - 0.05, d - 0.08, dark, 'b');
  for (let i = 0; i < n; i++) {
    let p: V3, o: V3;
    if (round) { const a = r() * 6.283, t = r(), rad = (t < 0.15 ? t / 0.15 : 1 - ((t - 0.15) / 0.85) ** 1.7) * w * 0.44 + 0.02; p = [x + Math.cos(a) * rad, y + t * h, z + Math.sin(a) * rad]; o = [Math.cos(a), 0.35, Math.sin(a)]; }
    else { const f = r() * area, A = w * h, B = d * h; if (f < A * 2) { const s = f < A ? 1 : -1; p = [x + (r() - 0.5) * w, y + r() * h, z + (s * d) / 2]; o = [0, 0.2, s]; } else if (f < (A + B) * 2) { const s = f < A * 2 + B ? 1 : -1; p = [x + (s * w) / 2, y + r() * h, z + (r() - 0.5) * d]; o = [s, 0.2, 0]; } else { p = [x + (r() - 0.5) * w, y + h, z + (r() - 0.5) * d]; o = [0, 1, 0]; } }
    const s = (0.02 + r() * 0.02) * (density < 400 ? 2 : 1), u = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), q = new THREE.Vector3(o[0] + (r() - 0.5) * 1.2, o[1] + (r() - 0.5) * 1.2, o[2] + (r() - 0.5) * 1.2).normalize(), e = new THREE.Vector3().crossVectors(u, q).normalize(), g = new THREE.Vector3().crossVectors(q, e), k = 0.6 + r() * 0.9, c: RGB = [0.075 * k, 0.115 * k, 0.045 * k];
    const at = (a: number, c2: number): V3 => [p[0] + e.x * a * s + g.x * c2 * s, p[1] + e.y * a * s + g.y * c2 * s, p[2] + e.z * a * s + g.z * c2 * s];
    b.quad('leaf', at(-1, 0), at(0, -0.55), at(1, 0), at(0, 0.55), c);
  }
}
function planter(b: Batch, x: number, z: number, w: number, d: number, h: number, seed: number, kind: 'hedge' | 'cypress' = 'hedge'): void {
  b.box('trimstone', x, 0, z, w, 0.5, d, mul(cream, 0.75), 'bt'); b.box('trimstone', x, 0.5, z, w + 0.08, 0.07, d + 0.08, mul(cream, 0.85), ''); b.quad('leaf', [x - w / 2, 0.572, z + d / 2], [x + w / 2, 0.572, z + d / 2], [x + w / 2, 0.572, z - d / 2], [x - w / 2, 0.572, z - d / 2], [0.05, 0.035, 0.025]);
  if (kind === 'hedge') hedge(b, x, 0.57, z, w - 0.1, h, d - 0.08, seed); else hedge(b, x, 0.6, z, Math.min(w, d) * 1.1, h, d, seed, true);
}
function heater(b: Batch, x: number, z: number): void {
  const st: RGB = [0.55, 0.55, 0.56];
  b.lathe('brass', x, 0, z, [[0.24, 0], [0.24, 0.62], [0.2, 0.7], [0.035, 0.74], [0.035, 1.95], [0.09, 1.98], [0.09, 2.2]], 14, st); b.lathe('bulb', x, 2.0, z, [[0.095, 0], [0.095, 0.18]], 14, [0.5, 0.1, 0.02], true); b.lathe('brass', x, 2.22, z, [[0.46, 0], [0.4, 0.06], [0.05, 0.16], [0, 0.16]], 20, st); b.lathe('brass', x, 2.215, z, [[0, 0.01], [0.46, 0]], 20, [0.4, 0.3, 0.22]);
}

export async function buildTerrace(ctx: MissionContext, m: CityMaterials): Promise<void> {
  const shell = new Batch(), b = new Batch();
  partyBuildings(shell);
  ctx.addStatic(shell.build(m.materials, m.templates));
  const T = TERRACE, X = PARTY.w / 2, Z = PARTY.d / 2;
  b.with(PARTY.x, T, PARTY.z, 0, () => {
    b.quad('terrace', [-X, 0, Z], [X, 0, Z], [X, 0, -Z], [-X, 0, -Z], [0.72, 0.62, 0.5]);
    balustrade(b, [-X + 0.05, Z + 0.1], [X - 0.05, Z + 0.1], 0, cream);
    balustrade(b, [-X - 0.1, -Z], [-X - 0.1, Z], 0, cream); balustrade(b, [X + 0.1, Z], [X + 0.1, STAIR.z1], 0, cream); balustrade(b, [X + 0.1, STAIR.z0], [X + 0.1, -Z], 0, cream);
    b.box('wallC', 0, 0, -Z - 0.1, X * 2, 1.1, 0.3, cream, 'b');
    pavilion(b); bar(b);
    // Dais with a microphone
    b.lathe('planks', DAIS.x, 0, DAIS.z, [[DAIS.r, 0], [DAIS.r, DAIS.h], [0, DAIS.h]], 40, [0.75, 0.55, 0.4], true); b.lathe('brass', DAIS.x, 0, DAIS.z, [[DAIS.r + 0.02, DAIS.h - 0.05], [DAIS.r + 0.02, DAIS.h + 0.005]], 40, [0.8, 0.6, 0.28], true);
    b.lathe('iron', DAIS.x + 0.62, DAIS.h, DAIS.z + 0.35, [[0.16, 0], [0.15, 0.03], [0.012, 0.04], [0.012, 1.3]], 10, ink); b.bar('iron', [DAIS.x + 0.62, DAIS.h + 1.3, DAIS.z + 0.35], [DAIS.x + 0.42, DAIS.h + 1.42, DAIS.z + 0.28], 0.02, ink); b.lathe('iron', DAIS.x + 0.41, DAIS.h + 1.4, DAIS.z + 0.28, [[0.02, 0], [0.032, 0.05], [0.02, 0.09], [0, 0.09]], 8, [0.3, 0.3, 0.3]);
    for (const [i, [x, z]] of ([[-6.4, 5.4], [6.6, 5.9], [-3.6, -1.7], [11.6, 3.2], [5.2, -1.6]] as [number, number][]).entries()) cocktailTable(b, x, z, i + 3);
    // Lounge
    sofa(b, 13.6, -6.9, 0, 3.2); sofa(b, 15.9, -4.4, -90, 2.4); sofa(b, 11.2, -4.4, 90, 2.4);
    b.box('planks', 13.5, 0.34, -4.5, 1.5, 0.06, 0.8, oak, ''); for (const sx of [-0.65, 0.65]) for (const sz of [-0.32, 0.32]) b.box('iron', 13.5 + sx, 0, -4.5 + sz, 0.04, 0.34, 0.04, ink, 'b');
    candle(b, 13.3, 0.4, -4.5); candle(b, 13.8, 0.4, -4.35); glassware(b, 13.1, 0.4, -4.3, 0); glassware(b, 13.9, 0.4, -4.7, 1); b.box('fabric', 13.5, 0.004, -4.6, 5, 0.012, 3.6, [0.32, 0.12, 0.1], 'b'); b.box('fabric', 13.5, 0.008, -4.6, 4.6, 0.012, 3.2, [0.5, 0.36, 0.22], 'b');
    // Greenery
    for (const [i, [x, z, w, d, h]] of ([[-15.9, 4, 0.8, 3.4, 0.7], [-15.9, 7.9, 0.9, 0.9, 1.9], [16.1, 7.9, 0.9, 0.9, 1.9], [16.1, 4.4, 0.8, 3.4, 0.7], [16.1, -8, 0.9, 0.9, 1.9], [9.6, -8, 0.9, 0.9, 1.7], [-3, 8.2, 2.4, 0.6, 0.42], [9.6, 8.2, 2.4, 0.6, 0.42], [-10.6, 8.2, 2.4, 0.6, 0.42]] as number[][]).entries()) planter(b, x, z, w, d, h, i + 11, w === d ? 'cypress' : 'hedge');
    heater(b, -9.6, 5.9); heater(b, 9.2, 1.1); heater(b, 9.3, -5.4);
    // Poles, cables and bulbs
    const south: V3[] = [-14.4, -5.2, 6, 14.4].map((x) => [x, 3.75, 7.9]), north: V3[] = [-10.5, -4, 3.2, 8.8].map((x) => [x, 3.95, -3.3]);
    for (const [x, y, z] of south) { b.lathe('iron', x, 0, z, [[0.13, 0], [0.12, 0.05], [0.032, 0.07], [0.028, y + 0.08], [0, y + 0.1]], 10, ink); }
    for (let i = 0; i < 4; i++) stringLights(b, south[i], north[i], 0.62); for (let i = 0; i < 3; i++) { stringLights(b, south[i], north[i + 1], 0.7); stringLights(b, south[i], south[i + 1], 0.45); }
    stringLights(b, [14.4, 3.75, 7.9], [16.8, 3.6, -8.6], 0.8); b.lathe('iron', 16.8, 0, -8.6, [[0.1, 0], [0.03, 0.05], [0.028, 3.7]], 8, ink); stringLights(b, [8.8, 3.95, -3.3], [16.8, 3.6, -8.6], 0.4);
    // Musicians' corner: speakers and a turntable desk
    b.box('planks', -9.2, 0, -2.4, 1.7, 0.95, 0.65, [0.35, 0.28, 0.24], 'b'); for (const s of [-0.45, 0.45]) { b.box('iron', -9.2 + s, 0.95, -2.4, 0.42, 0.09, 0.36, ink, 'b'); b.lathe('brass', -9.2 + s, 1.04, -2.4, [[0.15, 0], [0.15, 0.015], [0, 0.015]], 16, [0.12, 0.12, 0.13], true); }
    for (const x of [-10.9, -7.5]) { b.box('iron', x, 1.15, -2.7, 0.42, 0.66, 0.36, ink, ''); b.lathe('iron', x, 0, -2.7, [[0.3, 0], [0.02, 0.04], [0.02, 1.15]], 8, ink); b.with(x, 1.4, -2.515, 0, () => b.lathe('iron', 0, 0, 0, [[0.16, 0], [0.13, -0.02], [0.02, -0.03]], 14, [0.12, 0.12, 0.12]), 90); }
    // Iron stair down to the lower roof
    const n = 15; for (let i = 0; i < n; i++) b.box('iron', STAIR.x0 + ((i + 0.5) / n) * (STAIR.x1 - STAIR.x0), -((i + 1) / n) * 3 - 0.02, 0, 0.33, 0.04, 1.5, [0.12, 0.12, 0.13], '');
    for (const s of [-0.78, 0.78]) { b.bar('iron', [STAIR.x0, -0.1, s], [STAIR.x1, -3, s], 0.14, [0.09, 0.09, 0.1]); b.bar('iron', [STAIR.x0, 0.95, s], [STAIR.x1, -2.05, s], 0.05, [0.09, 0.09, 0.1], 6); for (let i = 0; i <= 5; i++) { const x = STAIR.x0 + (i / 5) * (STAIR.x1 - STAIR.x0), y = -(i / 5) * 3; b.box('iron', x, y, s, 0.035, 0.97, 0.035, [0.09, 0.09, 0.1], ''); } }
  });
  ctx.addStatic(b.build(m.materials, m.templates));
  ctx.addStatic(sign('HOTEL MERIDIAN', PARTY.x + 1.6, T + 4.26, PARTY.z - 2.86, 6.4, 0.62), { collide: false, shadow: false });
  await furniture(ctx);
  const light = (x: number, y: number, z: number, power: number, range: number, color = '#ffad5e'): void => { const l = new THREE.PointLight(color, power, range, 1.7); l.position.set(PARTY.x + x, T + y, PARTY.z + z); ctx.scene.add(l); };
  light(-9.6, 3.5, 7.6, 60, 20); light(-0.4, 3.7, 8, 80, 19); light(9.8, 3.5, 7.6, 60, 20); light(0.6, 3.4, -1.6, 34, 13); light(-1, 2.7, -5.6, 42, 13, '#ffc07a'); light(13, 2.9, -3.4, 26, 13); light(LOWER.x + 8.6 - PARTY.x, -0.7, LOWER.z - PARTY.z - 0.4, 26, 15, '#ffd09a');
}

/** Backlit lettering */
function sign(text: string, x: number, y: number, z: number, w: number, h: number): THREE.Mesh {
  const c = document.createElement('canvas'); c.width = 1024; c.height = Math.round((1024 * h) / w); const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#fff'; g.font = `600 ${Math.round(c.height * 0.72)}px Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.letterSpacing = '12px'; g.fillText(text, c.width / 2, c.height * 0.54);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(2.6, 1.75, 0.95), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false })); m.position.set(x, y + h / 2, z); return m;
}

/** Glazed garden room at the back of the terrace */
function pavilion(b: Batch): void {
  const x0 = -5.6, x1 = 8.8, z0 = -8.6, z1 = -3.4, h = 3.7, w = x1 - x0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, frame: RGB = [0.09, 0.1, 0.09];
  b.box('wallC', cx, 0, z0 - 0.1, w, h, 0.25, [1.9, 1.7, 1.35], 'b'); for (const x of [x0, x1]) b.box('wallC', x, 0, cz, 0.3, h, z1 - z0, cream, 'b');
  b.box('trimstone', cx, h, cz + 0.1, w + 0.8, 0.22, z1 - z0 + 0.9, cream, ''); b.box('trimstone', cx, h + 0.22, cz + 0.1, w + 1.2, 0.16, z1 - z0 + 1.3, cream, ''); b.box('wallC', cx, h + 0.38, cz, w, 0.86, z1 - z0, mul(cream, 0.6), 'b');
  b.quad('planks', [x0, 0.02, z1], [x1, 0.02, z1], [x1, 0.02, z0], [x0, 0.02, z0], [1.3, 0.95, 0.7]); b.quad('wallC', [x0, h - 0.01, z0], [x1, h - 0.01, z0], [x1, h - 0.01, z1], [x0, h - 0.01, z1], [1.9, 1.8, 1.6]);
  const n = 7; for (let i = 0; i <= n; i++) { const x = x0 + (i / n) * w; b.box('trimstone', x, 0, z1, 0.34, h, 0.34, cream, 'b'); b.box('trimstone', x, h - 0.3, z1, 0.5, 0.3, 0.46, cream, ''); }
  for (let i = 0; i < n; i++) { const c = x0 + ((i + 0.5) / n) * w, W = w / n - 0.34; b.box('iron', c, 2.45, z1, W, 0.07, 0.07, frame, ''); b.box('iron', c, h - 0.36, z1, W, 0.07, 0.07, frame, ''); for (const k of [-1, 0, 1]) b.box('iron', c + k * W * 0.25, 2.5, z1, 0.03, h - 2.85, 0.04, frame, 'tb');
    if (i !== 2 && i !== 4) { for (const k of [-1, 0, 1]) b.box('iron', c + k * (W / 2 - 0.03), 0, z1, 0.06, 2.45, 0.06, frame, 'b'); for (const y of [0.12, 0.95, 1.7]) b.box('iron', c, y, z1, W, 0.035, 0.04, frame, ''); b.box('iron', c, 0, z1, W, 0.28, 0.05, frame, 'b'); }
    else for (const k of [-1, 1]) b.with(c + k * (W / 2), 0, z1 + 0.42, k * 68, () => { b.box('iron', 0, 0, 0, 0.8, 0.26, 0.05, frame, 'b'); for (const y of [0.95, 1.7, 2.38]) b.box('iron', 0, y, 0, 0.8, 0.045, 0.045, frame, ''); for (const e of [-0.38, 0.38]) b.box('iron', e, 0, 0, 0.05, 2.42, 0.05, frame, 'b'); }); }
  // Inside: panelling, pictures, buffet, chandelier
  for (let i = 0; i < 6; i++) { const x = x0 + 1.3 + i * 2.36; b.box('trimstone', x, 0.9, z0 + 0.05, 1.7, 0.05, 0.05, [1.5, 1.35, 1.05], ''); b.box('trimstone', x, 3.1, z0 + 0.05, 1.7, 0.05, 0.05, [1.5, 1.35, 1.05], ''); if (i % 2) { b.box('brass', x, 1.35, z0 + 0.06, 1.3, 1.45, 0.05, [0.7, 0.5, 0.22], 'b'); b.box('fabric', x, 1.43, z0 + 0.09, 1.14, 1.29, 0.03, [[0.12, 0.16, 0.14], [0.28, 0.16, 0.08], [0.1, 0.12, 0.2]][i >> 1] as RGB, 'b'); } else { b.box('bulb', x, 2.1, z0 + 0.2, 0.12, 0.24, 0.1, [0.4, 0.24, 0.1], ''); b.box('brass', x, 1.95, z0 + 0.14, 0.05, 0.4, 0.05, [0.8, 0.6, 0.3], ''); } }
  b.box('linen', cx, 0, z0 + 1.1, 6.4, 0.9, 0.85, [0.8, 0.77, 0.7], 'b'); const r = rng(8); for (let i = 0; i < 15; i++) { const x = cx - 3 + i * 0.42; if (r() < 0.45) bottle(b, x, 0.9, z0 + 0.95 + r() * 0.3, 1.1, r); else glassware(b, x, 0.9, z0 + 1 + r() * 0.3, Math.floor(r() * 3)); }
  b.lathe('brass', cx, 2.75, cz, [[0.02, 0.95], [0.02, 0.2], [0.09, 0.1], [0.02, 0]].reverse() as [number, number][], 8, [0.8, 0.6, 0.3]); for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.283; b.bar('brass', [cx, 2.85, cz], [cx + Math.cos(a) * 0.55, 2.8, cz + Math.sin(a) * 0.55], 0.02, [0.8, 0.6, 0.3]); b.lathe('bulb', cx + Math.cos(a) * 0.55, 2.82, cz + Math.sin(a) * 0.55, [[0.012, 0], [0.018, 0.04], [0.002, 0.11]], 6, [0.8, 0.5, 0.22]); }
  for (let i = 0; i < 5; i++) hedge(b, x0 + 1 + i * 3.1, h + 1.24, z1 - 0.5, 2.6, 0.35, 0.5, i + 60, false, 260);
}

/** Bar under a pergola on the west side */
function bar(b: Batch): void {
  const cx = -12.6, cz = 0.4;
  for (const x of [-15.6, -9.7]) for (const z of [-2.6, 2.6]) b.box('planks', x, 0, z, 0.16, 2.75, 0.16, oak, 'b');
  for (const z of [-2.6, 2.6]) b.box('planks', cx - 0.05, 2.75, z, 6.7, 0.2, 0.12, oak, ''); for (let i = 0; i < 12; i++) b.box('planks', -15.7 + i * 0.555, 2.95, 0, 0.07, 0.15, 6.1, oak, '');
  hedge(b, cx, 3.05, 0, 6.2, 0.22, 5.4, 77, false, 120);
  b.box('planks', cx, 0, cz + 0.9, 4.8, 1.06, 0.55, [0.55, 0.38, 0.27], 'b'); b.box('terrace', cx, 1.06, cz + 0.95, 5.1, 0.06, 0.75, [2.2, 2.1, 1.9], ''); b.box('brass', cx, 0.2, cz + 1.3, 4.8, 0.04, 0.04, [0.8, 0.6, 0.3], ''); for (let i = 0; i < 9; i++) b.box('planks', cx - 2.1 + i * 0.525, 0.12, cz + 1.185, 0.42, 0.82, 0.03, [0.7, 0.5, 0.35], 'n');
  b.box('planks', cx, 0, -2.45, 4.9, 2.55, 0.32, [0.5, 0.35, 0.25], 'b'); const r = rng(5);
  for (const y of [1.02, 1.45, 1.88]) { b.box('planks', cx, y - 0.04, -2.2, 4.6, 0.04, 0.3, oak, ''); b.box('bulb', cx, y + 0.36, -2.27, 4.5, 0.015, 0.02, [0.28, 0.16, 0.07], ''); for (let i = 0; i < 34; i++) if (r() < 0.86) bottle(b, cx - 2.15 + i * 0.13, y, -2.18 + (r() - 0.5) * 0.08, 0.9 + r() * 0.25, r); }
  for (let i = 0; i < 9; i++) glassware(b, cx - 2 + r() * 4, 1.12, cz + 0.85 + r() * 0.25, Math.floor(r() * 3)); b.lathe('brass', cx + 1.6, 1.12, cz + 0.95, [[0.1, 0], [0.13, 0.2], [0.14, 0.22]], 14, [0.7, 0.7, 0.72]); candle(b, cx - 0.6, 1.12, cz + 1.05); candle(b, cx + 0.8, 1.12, cz + 1.02);
  for (let i = 0; i < 4; i++) { const x = cx - 1.8 + i * 1.2; b.lathe('iron', x, 0, cz + 2, [[0.2, 0], [0.19, 0.03], [0.025, 0.05], [0.025, 0.74]], 10, ink); b.lathe('fabric', x, 0.74, cz + 2, [[0.17, 0], [0.185, 0.04], [0.17, 0.08], [0, 0.08]], 14, [0.3, 0.1, 0.07]); }
  for (const x of [-14.2, -12.6, -11]) { b.bar('iron', [x, 2.75, cz + 0.9], [x, 2.25, cz + 0.9], 0.012, ink, 3); b.lathe('brass', x, 2.05, cz + 0.9, [[0.15, 0], [0.13, 0.08], [0.03, 0.2]], 14, [0.6, 0.42, 0.18]); b.lathe('bulb', x, 2.03, cz + 0.9, [[0.001, 0], [0.045, 0.03], [0.03, 0.08]], 8, [1, 0.6, 0.26]); }
  void WHITE;
}

/** Scanned plants and seats, skipped when an asset is missing */
async function furniture(ctx: MissionContext): Promise<void> {
  const place = async (keys: string[], points: [number, number, number, number?, number?][]): Promise<void> => {
    const a = await model(...keys); if (!a) return;
    for (const [x, z, yaw, scale = 1, y = 0] of points) { const g = a.instantiate(); g.position.set(PARTY.x + x, TERRACE + y, PARTY.z + z); g.rotation.y = (yaw * Math.PI) / 180; g.scale.setScalar(scale); ctx.addStatic(g); }
  };
  await Promise.all([
    place(['potted_plant_04', 'potted_plant_02'], [[-6.6, -3.1, 30, 1.2], [9.7, -3.1, 100, 1.2], [-15.8, -7.6, 10, 1.4]]), place(['potted_plant_02', 'potted_plant_01'], [[7.9, -2.6, 70, 1.1], [-7.4, 7.9, 200, 1.2]]),
    place(['outdoor_table_chair_set_01'], [[-13.2, 5.2, 20], [2.4, -7.2 + 14.2, 80]].slice(0, 1) as [number, number, number][]), place(['exterior_aircon_unit'], [[27, -7.8, 0, 1, -3], [31, 3.8, 90, 1, -3]]),
  ]);
}
