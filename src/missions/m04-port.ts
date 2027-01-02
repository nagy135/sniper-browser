/** Dead Freight: quay, stacks, cranes, ship, lamps and the player's crane walkway. North is -Z, water lies to the west. */
import * as THREE from 'three';
import type { MissionContext } from '../core/types';
import { createWater, fbm, loadMaterial, paint, patchSurface, rng } from '../world';
import { BOX, createContainers, Kit, type ContainerSpot } from './m04-build';
import { createGlows, LightField, lightCone, noHit, WetGround, type FieldLight, type Glow } from './m04-lights';

export const DECK = 22; // walkway height
const QUAY = -46; // quay edge
const RAIL_WATER = -42, RAIL_LAND = -20;
const SODIUM = '#ff9d45', LED = '#d6e6ff', WARM = '#ffd9a0';
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export interface Port {
  /** Lamps that need a moving or flickering glow: index into glows */
  glows: ReturnType<typeof createGlows>;
  torchGlow: number[];
  field: LightField;
  wet: WetGround;
  clock: { value: number };
  update(dt: number, time: number): void;
  dispose(): void;
}

/* ------------------------------------------------------------------ */
/* Ground paint                                                        */
/* ------------------------------------------------------------------ */
const PAINT = { x0: -46, z0: -400, w: 102.4, d: 409.6 };
function groundPaint(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 8192; const g = c.getContext('2d')!, r = rng(12);
  const X = (x: number) => (x - PAINT.x0) * 20, Z = (z: number) => (z - PAINT.z0) * 20, m = 20;
  g.clearRect(0, 0, c.width, c.height);
  // Repairs and tar seams
  for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(${r() < 0.6 ? '14,14,15' : '92,90,86'},${0.25 + r() * 0.35})`; g.fillRect(X(-40 + r() * 92), Z(-398 + r() * 400), (1 + r() * 5) * m, (1 + r() * 9) * m); }
  g.strokeStyle = 'rgba(8,8,9,.75)';
  for (let i = 0; i < 120; i++) { g.lineWidth = 1 + r() * 2.5; g.beginPath(); let x = X(-40 + r() * 92), z = Z(-398 + r() * 400); g.moveTo(x, z); for (let k = 0; k < 9; k++) { x += (r() - 0.5) * 60; z += (r() - 0.3) * 70; g.lineTo(x, z); } g.stroke(); }
  // Tyre tracks along the lane
  for (let i = 0; i < 46; i++) { g.strokeStyle = `rgba(10,10,11,${0.1 + r() * 0.22})`; g.lineWidth = 9 + r() * 5; const x = X(-14 + r() * 26); for (const o of [0, 44]) { g.beginPath(); g.moveTo(x + o, 0); for (let z = 0; z < c.height; z += 260) g.lineTo(x + o + Math.sin(z * 0.0011 + i) * 34, z); g.stroke(); } }
  const line = (x: number, z: number, w: number, d: number, col: string) => { g.fillStyle = col; g.fillRect(X(x), Z(z), w * m, d * m); };
  const yellow = 'rgba(196,142,28,.92)', white = 'rgba(196,196,188,.9)';
  for (const x of [-16.6, 12.6]) line(x, -334, 0.16, 330, yellow);
  for (let z = -330; z < 0; z += 9) { line(-7, z, 0.14, 4.5, white); line(3, z, 0.14, 4.5, white); }
  line(-44.2, -400, 0.3, 400, yellow); for (let z = -400; z < 0; z += 3) { g.save(); g.translate(X(-45.2), Z(z)); g.rotate(0.7); g.fillStyle = yellow; g.fillRect(0, 0, 26, 9); g.restore(); }
  // Cross lane in front of the inspection row
  line(-18, -337.2, 66, 0.16, yellow); line(-18, -355.6, 66, 0.16, yellow);
  for (let x = -18; x < 48; x += 7) line(x, -346.4, 3.2, 0.13, white);
  for (let i = 0; i < 9; i++) line(-6.2 + i * 1.1, -355.2, 0.55, 3.2, white); // walkway
  g.fillStyle = white; g.font = `800 ${2.6 * m}px Arial`; g.textAlign = 'center';
  for (const [t, x, z] of [['B14', 7.6, -350.6], ['B15', 18.6, -350.6], ['B12', -2, -322], ['B08', -2, -240], ['B05', -2, -160]] as const) { g.save(); g.translate(X(x), Z(z)); g.scale(1, 1.5); g.fillText(t, 0, 0); g.restore(); }
  // Arrows
  for (const z of [-290, -200, -110]) { g.beginPath(); g.moveTo(X(-12), Z(z)); g.lineTo(X(-13), Z(z + 3)); g.lineTo(X(-11), Z(z + 3)); g.fill(); line(-12.2, z + 3, 0.4, 3, white); }
  // Parking bay for the car
  for (let i = 0; i < 4; i++) line(-19 + i * 3.1, -334, 0.12, 5.4, white);
  // Oil
  for (let i = 0; i < 70; i++) { const x = X(-18 + r() * 60), z = Z(-398 + r() * 395), s = (0.2 + r() * 1.1) * m; const gr = g.createRadialGradient(x, z, 0, x, z, s); gr.addColorStop(0, 'rgba(6,6,7,.75)'); gr.addColorStop(1, 'rgba(6,6,7,0)'); g.fillStyle = gr; g.fillRect(x - s, z - s, s * 2, s * 2); }
  // Wear
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 26000; i++) { g.globalAlpha = 0.25 + r() * 0.65; const s = 1 + r() * r() * 9; g.fillRect(r() * 2048, r() * 8192, s, s * (0.5 + r())); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; t.flipY = false; return t;
}

/* ------------------------------------------------------------------ */
/* Containers                                                          */
/* ------------------------------------------------------------------ */
function yard(): ContainerSpot[] {
  const r = rng(2024), list: ContainerSpot[] = [], pitch = 2.62, bay = 12.8;
  const stack = (x: number, z: number, h: number, extra: Partial<ContainerSpot> = {}) => { for (let l = 0; l < h; l++) list.push({ x, z, level: l, ...extra }); };
  // Long rows on the right, broken by cross lanes. Low enough near the inspection lane to keep the line of fire.
  for (let b = 0; b < 22; b++) {
    const z = -34 - b * bay; if (b % 6 === 5 || z < -302) continue;
    for (let c = 0; c < 19; c++) {
      const x = 16 + c * pitch + Math.floor(c / 6) * 4.4; const sight = 23 + (z * 21.4) / 346;
      const cap = Math.max(1, Math.min(4, Math.floor((sight - 0.6) / BOX.height)));
      const h = Math.min(x < 30 ? cap : cap + 1, Math.round(1.4 + 2.6 * (0.5 + 0.5 * fbm(c * 7, b * 31, 40)) + r() * 1.4)); if (r() < 0.05) continue;
      stack(x, z, h);
    }
  }
  // Shelters the target's first steps
  for (let c = 0; c < 12; c++) stack(25.5 + c * pitch, -326, c < 1 ? 1 : 2 + (r() < 0.4 ? 1 : 0));
  // Inspection row: doors face the player
  const doors = [2, 3, 2, 3, 3, 2, 4, 3, 3, 2, 3, 4, 3, 4]; doors.forEach((h, c) => { for (let l = 0; l < h + (c > 9 ? 1 : 0); l++) list.push({ x: 0.6 + c * 2.76, z: -366.3, level: l, ...(l === 0 && (c === 5 || c === 2) ? { color: c === 5 ? '#a4a59f' : '#8f9a9e', brand: 3 } : {}) }); });
  // West block behind the meeting point and stacks behind everything
  for (let c = 0; c < 4; c++) stack(-17.4 + c * pitch, -376, 2 + (c % 2) + (c === 0 ? 1 : 0));
  for (let row = 0; row < 3; row++) for (let c = 0; c < 26; c++) stack(-16 + c * pitch + (c > 12 ? 5 : 0), -396 - row * 14, 3 + Math.floor(r() * 3));
  // Singles along the quay
  stack(-30.5, -214, 1, { yaw: 0.04 }); stack(-27.6, -214.4, 2); stack(-33.4, -318, 1, { yaw: Math.PI }); stack(-30.6, -317.4, 2, { yaw: Math.PI });
  stack(-11, -384.5, 1, { yaw: Math.PI / 2 }); stack(43, -345, 2, { yaw: Math.PI / 2 });
  return list;
}
function deckCargo(): ContainerSpot[] {
  const r = rng(77), list: ContainerSpot[] = [];
  for (let b = 0; b < 15; b++) for (let c = 0; c < 11; c++) {
    const z = 20 - b * 14.2; if (z < -205) continue; const h = Math.max(1, Math.round(2.5 + 2.5 * fbm(c * 5 + 3, b * 17, 30) + r() * 1.6)); if (b % 5 === 4 && c < 4) continue;
    for (let l = c < 5 ? Math.max(0, h - 5) : Math.max(0, h - 2); l < h; l++) list.push({ x: -52 - c * 2.62, z, level: l, y: 13.6 });
  }
  return list;
}

/* ------------------------------------------------------------------ */
/* Cranes, ship                                                        */
/* ------------------------------------------------------------------ */
function crane(k: Kit, z: number, boomUp: boolean, trolley: number): void {
  const w = 8.5, a = RAIL_WATER, b = RAIL_LAND, H = 37;
  for (const s of [-1, 1]) {
    for (const x of [a, b]) {
      k.beam('paint', [x, 1.9, z + s * w], [x, H, z + s * w * 0.96], 1.15, 1.35);
      // Bogies
      for (const o of [-3.2, -1.1, 1.1, 3.2]) k.box('dark', x, 0.12, z + s * w + o * 0.75, 0.55, 0.85, 1.25).add('steel', new THREE.CylinderGeometry(0.36, 0.36, 0.2, 18).rotateZ(Math.PI / 2), new THREE.Matrix4().setPosition(x, 0.4, z + s * w + o * 0.75));
      k.box('paint', x, 0.95, z + s * w, 0.8, 0.95, 5.6);
    }
    k.beam('paint', [a, 17.4, z + s * w], [b, 17.4, z + s * w], 1.1, 1.7).beam('paint', [a, 17, z + s * w], [b, H - 1, z + s * w * 0.96], 0.55);
    k.beam('paint', [a, H, z + s * 3.4], [b, H, z + s * 3.4], 0.8, 1.2);
    // Girder and boom
    k.beam('paint', [a - 3, H + 1.6, z + s * 3.1], [b + 14, H + 1.6, z + s * 3.1], 0.9, 1.9);
    if (boomUp) k.beam('paint', [a - 3, H + 1.6, z + s * 3.1], [a - 14, H + 41, z + s * 3.1], 0.9, 1.9);
    else k.beam('paint', [a - 3, H + 1.6, z + s * 3.1], [a - 46, H + 1.6, z + s * 3.1], 0.9, 1.7);
    // A-frame and stays
    k.beam('paint', [a, H, z + s * w * 0.8], [a + 1.5, H + 23, z + s * 2.2], 0.8, 1).beam('paint', [b, H + 1, z + s * 3.2], [a + 1.5, H + 23, z + s * 2.2], 0.5);
    k.tube('dark', [a + 1.5, H + 23, z + s * 2.2], boomUp ? [a - 9, H + 24, z + s * 3] : [a - 24, H + 2.8, z + s * 3.1], 0.11, 6).tube('dark', [a + 1.5, H + 23, z + s * 2.2], boomUp ? [a - 13, H + 38, z + s * 3] : [a - 42, H + 2.8, z + s * 3.1], 0.11, 6);
    k.tube('dark', [a + 1.5, H + 23, z + s * 2.2], [b + 12, H + 2.8, z + s * 3.1], 0.11, 6);
    k.rail('steel', [a - (boomUp ? 3 : 45), H + 2.6, z + s * 4.4], [b + 14, H + 2.6, z + s * 4.4], 1.1, 4, false);
  }
  for (const x of [a, b]) k.beam('paint', [x, 1.45, z - w], [x, 1.45, z + w], 0.8, 0.9).beam('paint', [x, 17.4, z - w], [x, 17.4, z + w], 1, 1.4).beam('paint', [x, H, z - w], [x, H, z + w], 0.9, 1.3);
  k.beam('paint', [a + 1.5, H + 23, z - 2.6], [a + 1.5, H + 23, z + 2.6], 1);
  // Machinery house, trolley, cab, spreader
  k.box('house', b + 6, H + 2.6, z, 11, 4, 6.4);
  k.box('dark', trolley, H - 0.2, z, 4.5, 0.9, 6.6).box('house', trolley + 3.4, H - 3.1, z + 1.6, 2, 2.5, 2.2).box('glass', trolley + 3.4, H - 2.9, z + 1.6, 2.06, 1.4, 2.26);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.tube('dark', [trolley + sx * 1.4, H, z + sz * 2.6], [trolley + sx * 1.1, 24, z + sz * 2.4], 0.035, 5);
  k.box('yellow', trolley, 23.4, z, 2.3, 0.5, 12.1).box('yellow', trolley, 23.8, z, 1.2, 0.6, 4.5);
  k.ladder('steel', b + 0.95, 2, H, z + w, false).rail('steel', [a, 18.35, z + w + 0.7], [b, 18.35, z + w + 0.7], 1.1, 2.4);
}

function ship(k: Kit): void {
  const side = -49.4, beam = 32, top = 13.2, bow = 60, stern = -338;
  // Hull side as slightly fair plating with a turn at the deck; the player only sees the quay side and the stern
  const N = 60, pts: number[] = [], uv: number[] = [], rows: [number, number][] = [[-6, 0.9], [1.4, 0], [6, 0], [top, 0]];
  const inset = (t: number) => (t > 0.9 ? Math.pow((t - 0.9) / 0.1, 2) * 9 : 0);
  for (let i = 0; i < N; i++) for (let j = 0; j < rows.length - 1; j++) {
    const z0 = bow + (stern - bow) * (i / N), z1 = bow + (stern - bow) * ((i + 1) / N), x0 = side - inset(i / N) * (1 - j / 4), x1 = side - inset((i + 1) / N) * (1 - j / 4);
    const [ya, da] = rows[j], [yb, db] = rows[j + 1];
    const q = [[x0 - da, ya, z0], [x1 - da, ya, z1], [x1 - db, yb, z1], [x0 - db, yb, z0]];
    for (const n of [0, 1, 2, 0, 2, 3]) { pts.push(...q[n]); uv.push(q[n][2], q[n][1]); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals(); k.add('hull', g);
  k.box('hull', side - 9 - beam / 2 + 6, -4, stern + 1, beam - 8, top + 4, 2).box('deck', side - beam / 2, top - 0.3, (bow + stern) / 2, beam, 0.3, bow - stern);
  k.beam('hull', [side + 0.06, 9.2, 40], [side + 0.06, 9.2, -305], 0.16, 0.3).beam('hull', [side + 0.06, 5.2, 40], [side + 0.06, 5.2, -305], 0.2, 0.34);
  k.rail('white', [side - 0.4, top, 40], [side - 0.4, top, -300], 1.1, 2.4, false);
  // Hatch coamings and lashing bridges
  for (let b = 0; b < 15; b++) { const z = 27 - b * 14.2; if (z < -200) break; k.box('deck', side - 14, top, z, 26, 6.5, 0.5); for (const x of [side - 2, side - 8, side - 14]) k.box('steel', x, top, z, 0.4, 9.2, 0.7); }
  // Accommodation block with bridge wings
  const z = -292, x = side - 15;
  k.box('house', x, top, z, 26, 21, 13).box('house', x, top + 21, z + 1, 30, 3.2, 9).box('glass', x, top + 22, z + 1, 30.1, 1.25, 9.1).box('house', x, top + 24.2, z, 16, 2.4, 8);
  k.box('funnel', x - 2, top, z - 13, 9, 25, 8).box('dark', x - 2, top + 25, z - 13, 5, 1.6, 5);
  for (let f = 1; f < 7; f++) { k.box('house', x, top + f * 3 - 0.12, z, 27.6, 0.16, 14.6); k.rail('white', [side - 1.3, top + f * 3, z + 7.2], [side - 28.7, top + f * 3, z + 7.2], 1, 2.6, false).rail('white', [side - 1.3, top + f * 3, z + 7.2], [side - 1.3, top + f * 3, z - 7.2], 1, 2.6, false); }
  k.tube('white', [x, top + 26, z + 1], [x, top + 37, z + 1], 0.28, 8).beam('white', [x - 4, top + 32, z + 1], [x + 4, top + 32, z + 1], 0.2);
  // Accommodation ladder to the quay
  k.beam('steel', [side + 0.8, 1.4, -262], [side + 0.8, top - 0.4, -282], 0.9, 0.14).rail('white', [side + 1.25, 1.45, -262], [side + 1.25, top - 0.35, -282], 1, 1.6, false).box('steel', side + 1, 1.2, -261, 1.5, 0.15, 1.6);
  // Mooring lines
  for (const [zs, zq] of [[-322, -352], [-318, -340], [-300, -262], [-60, -88]]) k.cable('rope', [side - 0.5, top - 1.3, zs], [QUAY + 1.4, 0.6, zq], 1.3, 0.05, 12);
}

function mast(k: Kit, x: number, z: number, h: number, heads: number): void {
  k.box('concrete', x, 0, z, 1.1, 0.55, 1.1).tube('steel', [x, 0.5, z], [x, h, z], 0.13, 10).beam('steel', [x - heads * 0.42, h, z], [x + heads * 0.42, h, z], 0.1);
  for (let i = 0; i < heads; i++) k.box('dark', x + (i - (heads - 1) / 2) * 0.8, h - 0.32, z, 0.6, 0.28, 0.5);
  k.box('yellow', x, 0.1, z, 1.14, 0.3, 1.14);
}

/* ------------------------------------------------------------------ */
/* Everything together                                                 */
/* ------------------------------------------------------------------ */
export async function buildPort(ctx: MissionContext): Promise<Port> {
  const clock = { value: 0 }, r = rng(5);
  const [asphalt, concrete, deckMetal] = await Promise.all([
    loadMaterial('asphalt', { tint: '#8d8f94', macro: 0.55 }), loadMaterial('concrete', { streaks: 0.6 }), loadMaterial('metal_painted', { tint: '#b9a58f', streaks: 0.4 }),
  ]);
  const hull = patchSurface(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 }), {
    macro: 0.35, streaks: 0.85, key: 'm04-hull',
    fragment: /* glsl */ `{ vec3 navy=vec3(0.018,0.035,0.062), red=vec3(0.13,0.022,0.014); float wl=smoothstep(1.55,1.62,kPos.y); diffuseColor.rgb=mix(red,navy,wl); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.45),wl*(1.0-smoothstep(1.86,1.92,kPos.y)));
      float seam=min((0.5-abs(fract(kPos.z/9.5)-0.5))*9.5,(0.5-abs(fract(kPos.y/2.9)-0.5))*2.9); diffuseColor.rgb*=0.7+0.3*smoothstep(0.01,0.06,seam);
      float ru=kFbm(vec2(kPos.z*0.9,kPos.y*0.18))*0.7+kFbm(vec2(kPos.z*4.0,kPos.y*0.6))*0.4; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.12,0.045,0.018),smoothstep(0.66,0.86,ru)*0.75);
      // Draught marks
      float dz=kPos.z+276.0; if(abs(dz)<0.5&&kPos.y>2.0&&kPos.y<9.0){ float row=fract(kPos.y*1.25); if(row<0.55&&fract(dz*3.0+floor(kPos.y*1.25)*0.37)<0.7) diffuseColor.rgb=vec3(0.5); } }`,
  });
  const windows = patchSurface(new THREE.MeshStandardMaterial({ color: '#c9ccc9', roughness: 0.55 }), {
    macro: 0.2, streaks: 0.7, key: 'm04-house', fragmentPars: 'float mWin=0.0; float mLit=0.0; float mTone=0.0;',
    fragment: /* glsl */ `if(abs(kN.y)<0.5){ float u=(kPos.x+kPos.z)/1.9, v=(kPos.y-13.2)/3.0; vec2 c=floor(vec2(u,v)), f=fract(vec2(u,v)); if(kPos.y<34.0){ mWin=step(0.28,f.x)*step(f.x,0.72)*step(0.42,f.y)*step(f.y,0.74); float h1=kHash(c+3.7); mLit=step(0.55,h1); mTone=kHash(c+9.1);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.02),mWin); } }`,
    emissiveCode: 'totalEmissiveRadiance+=mWin*mLit*mix(vec3(1.0,0.72,0.4),vec3(0.8,0.92,1.0),step(0.6,mTone))*(1.2+1.6*mTone);',
  });
  // Same options for every coat of paint: they share one shader
  const coat = (color: string, roughness: number, metalness = 0) => paint(color, { roughness, metalness, macro: 0.3, streaks: 0.5 });
  const mats: Record<string, THREE.Material> = {
    paint: coat('#3c5566', 0.45), dark: coat('#17191b', 0.6), steel: coat('#7e8284', 0.42, 0.55), house: windows, white: coat('#c2c5c4', 0.5),
    glass: new THREE.MeshStandardMaterial({ color: '#0a0d10', roughness: 0.08, emissive: '#ffcf8a', emissiveIntensity: 0.55 }), yellow: coat('#b98316', 0.5), hull, deck: coat('#3a1d16', 0.7), funnel: coat('#7c2a1c', 0.55),
    rope: coat('#4d4a40', 0.95), concrete, deckMetal, rubber: coat('#0f1011', 0.85), orange: coat('#b5420f', 0.55),
    red: coat('#7a1713', 0.5), wood: await loadMaterial('wood_planks'),
  };
  (mats.dark as THREE.MeshStandardMaterial).side = THREE.DoubleSide;

  /* containers */
  const spots = [...yard(), ...deckCargo()];
  const cont = createContainers(spots, { near: (s) => s.y === undefined && s.z < -200 && s.z > -386 });
  ctx.addStatic(cont.object, { collide: false }); ctx.addStatic(cont.hulls, { collide: false }); ctx.addStatic(cont.proxy, { shadow: false });

  /* quay, cranes, ship */
  const k = new Kit(mats, { concrete: 'concrete', wood: 'wood', rope: 'fabric', rubber: 'fabric', glass: 'glass' });
  crane(k, -128, true, -30); crane(k, -232, false, -58); crane(k, -424, false, -66); ship(k);
  k.box('concrete', QUAY + 0.5, 0, -260, 1, 0.32, 640).box('concrete', QUAY + 0.2, -9, -260, 0.6, 9, 640);
  for (const x of [RAIL_WATER, RAIL_LAND]) k.box('steel', x, 0, -260, 0.09, 0.035, 640);
  for (let z = -10; z > -560; z -= 17) { k.tube('dark', [QUAY + 1.6, 0, z], [QUAY + 1.6, 0.55, z], 0.24, 12).box('dark', QUAY + 1.6, 0.5, z, 0.75, 0.16, 0.5); k.box('rubber', QUAY - 0.7, -2.6, z - 8, 1.5, 2.4, 1.9); }
  for (const [x, z, h, n] of MASTS) mast(k, x, z, h, n);
  clutter(k, r);
  const city = k.build('port'); ctx.addStatic(city);
  const boxes = [...cont.boxes, new THREE.Box3(V(-90, -9, -340), V(-49.4, 13.2, 60)), new THREE.Box3(V(-79, 13, -300), V(-50, 36, -284))];
  for (const z of [-128, -232, -424]) for (const x of [RAIL_WATER, RAIL_LAND]) { for (const s of [-8.5, 8.5]) boxes.push(new THREE.Box3(V(x - 0.6, 0, z + s - 0.7), V(x + 0.6, 37, z + s + 0.7))); boxes.push(new THREE.Box3(V(x - 0.4, 1, z - 8.5), V(x + 0.4, 1.9, z + 8.5))); }

  /* light */
  const lamps = lights(), glowList: Glow[] = [], cones: THREE.Object3D[] = [];
  for (const l of lamps.cones) cones.push(lightCone(l.from, l.to, l.spread, l.color, l.power, clock, l.mouth));
  glowList.push(...lamps.glows);
  const torchGlow = [glowList.length, glowList.length + 1, glowList.length + 2];
  for (let i = 0; i < 3; i++) glowList.push({ position: V(0, -50, 0), color: '#e8f0ff', size: 1.1, power: 2.2 });
  const glows = createGlows(glowList), beams = new THREE.Group(); beams.add(...cones, glows); beams.name = 'beams'; ctx.scene.add(beams);
  // Lamp faces: small very bright plates that the wet ground mirrors
  const face = new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false }), fg = new THREE.SphereGeometry(1, 10, 8), faces = new THREE.InstancedMesh(fg, face, lamps.glows.length);
  lamps.glows.forEach((g, i) => { faces.setMatrixAt(i, new THREE.Matrix4().makeScale(g.size * 0.055, g.size * 0.04, g.size * 0.055).setPosition(g.position)); faces.setColorAt(i, new THREE.Color(g.color).multiplyScalar(9 * Math.min(2, g.power))); });
  faces.frustumCulled = false; ctx.scene.add(noHit(faces));

  ctx.progress(0.45, 'Switching on the floodlights');
  const field = new LightField(lamps.field, boxes);
  await field.bake({
    fine: { min: V(-36, 0, -384), max: V(48, 9, -306), cell: 0.7, cellY: 0.7 }, coarse: { min: V(-92, 0, -460), max: V(88, 44, 24), cell: 3, cellY: 2.6 },
    groundFine: { x: 6, z: -345, width: 84, depth: 78, cell: 0.16 }, groundCoarse: { x: 20, z: -215, width: 132, depth: 470, cell: 0.6 },
  });

  /* wet ground */
  const paintMap = groundPaint();
  const gm = asphalt.clone(); gm.onBeforeCompile = () => {}; gm.userData = {};
  patchSurface(gm, {
    macro: 0.6, key: 'm04-ground', uniforms: { gPaint: { value: paintMap } }, fragmentPars: 'uniform sampler2D gPaint;',
    fragment: /* glsl */ `{ vec2 pu=(kPos.xz-vec2(${PAINT.x0.toFixed(1)},${PAINT.z0.toFixed(1)}))/vec2(${PAINT.w.toFixed(1)},${PAINT.d.toFixed(1)}); if(pu.x>0.0&&pu.x<1.0&&pu.y>0.0&&pu.y<1.0){ vec4 p=texture2D(gPaint,pu); diffuseColor.rgb=mix(diffuseColor.rgb,p.rgb*(0.55+diffuseColor.r*3.2),p.a*0.9); }
      vec2 sl=abs(fract(kPos.xz/vec2(6.0,9.0)+0.5)-0.5)*vec2(6.0,9.0); diffuseColor.rgb*=0.55+0.45*smoothstep(0.012,0.035,min(sl.x,sl.y)); }`,
  });
  const gg = new THREE.PlaneGeometry(330, 720).rotateX(-Math.PI / 2), uv = gg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 330, uv.getY(i) * 720);
  const ground = new THREE.Mesh(gg, gm); ground.position.set(QUAY + 165, 0, -290); ground.receiveShadow = true; ground.name = 'ground'; ground.userData.surface = 'concrete';
  ctx.addStatic(ground, { shadow: false });
  const q = ctx.quality, wet = new WetGround(ground, { field, hide: [cont.object], scale: q === 'low' ? 0.35 : q === 'medium' ? 0.45 : 0.55, reach: 16, spread: 2.1, strength: 1 });

  /* harbour basin and far shore */
  const water = createWater({ size: [900, 1500], center: [QUAY - 450, -560], level: -3.2, color: '#05090c', roughness: 0.1, waveHeight: 0.12, reflect: false, foam: 0 });
  (water.object.material as THREE.MeshStandardMaterial).envMapIntensity = 0.35; ctx.addStatic(water.object, { shadow: false });
  ctx.scene.add(noHit(farShore()));

  const hide = walkway(mats); ctx.addStatic(hide);
  return {
    glows, torchGlow, field, wet, clock,
    update(_dt, time) { clock.value = time; },
    dispose() { wet.dispose(); field.dispose(); cont.dispose(); paintMap.dispose(); faces.dispose(); fg.dispose(); face.dispose(); },
  };
}

/** x, z, height, lamp heads */
const MASTS: [number, number, number, number][] = [
  [13.8, -58, 13, 2], [13.8, -112, 13, 2], [13.8, -166, 13, 2], [13.8, -220, 13, 2], [13.8, -276, 13, 2], [-9.6, -359.5, 11, 2], [43.5, -334, 13, 2], [-24, -392, 24, 4], [40, -386, 26, 4], [-25, -190, 13, 1], [-25, -290, 11, 1],
];

interface ConeSpec { from: THREE.Vector3; to: THREE.Vector3; spread: number; color: string; power: number; mouth?: number }
function lights(): { field: FieldLight[]; cones: ConeSpec[]; glows: Glow[] } {
  const field: FieldLight[] = [], cones: ConeSpec[] = [], glows: Glow[] = [];
  const down = (x: number, y: number, z: number, color: string, power: number, spread: number, cone: number, tx = x, tz = z, range = 60, glow = 3.4) => {
    const p = V(x, y, z), t = V(tx, 0, tz);
    field.push({ position: p, target: t, color, power, angle: spread, penumbra: 0.7, range, size: 0.5 });
    if (cone > 0) cones.push({ from: p, to: p.clone().lerp(t, 0.94), spread: spread * 0.6, color, power: cone });
    glows.push({ position: p.clone().add(V(0, -0.12, 0)), color, size: glow, power: 1.6 });
  };
  for (const [x, z, h] of MASTS.slice(0, 5)) down(x - 0.6, h - 0.35, z, SODIUM, 1500, 64, 0.06, x - 6, z - 2);
  // Meeting point: sodium. The real spotlight in m04.ts adds the shadows here
  glows.push({ position: V(-9.6, 10.6, -359.4), color: SODIUM, size: 4, power: 2 }); cones.push({ from: V(-9.6, 10.6, -359.2), to: V(-8.4, 0.4, -352.5), spread: 30, color: SODIUM, power: 0.085 });
  field.push({ position: V(-9.6, 10.6, -359.2), target: V(-9, 0, -350), color: SODIUM, power: 420, angle: 80, penumbra: 0.9, range: 50 });
  down(43, 12.6, -334, SODIUM, 1200, 60, 0.05, 40, -340);
  down(-25, 12.6, -190, LED, 1100, 60, 0.05); down(-25, 10.6, -290, LED, 1100, 62, 0.06, -24, -292);
  // High yard masts, backlight for the whole scene
  for (const [x, z, h, tx, tz] of [[-24, -392, 24, -14, -356], [40, -386, 26, 26, -350]] as const) down(x, h - 0.4, z, LED, 4600, 52, 0.04, tx, tz, 110, 7);
  // Crane floodlights under the portal and boom
  for (const z of [-128, -232, -424]) {
    for (const [x, tx] of [[-40, -38], [-22, -26]] as const) down(x, 16.4, z, LED, 2200, 56, 0.055, tx, z - 2, 70, 4.4);
    down(-31, 35.8, z, LED, 3600, 36, 0.02, -31, z, 80, 5);
    glows.push({ position: V(-40.5, 60.8, z), color: '#ff2a18', size: 5, power: 1.4 });
  }
  down(-58, 35.6, -232, LED, 2600, 40, 0.03, -58, -232, 60, 5);
  // Ship: deck floodlights and gangway
  for (const z of [-275, -210, -140, -70]) down(-49.2, 17.6, z, WARM, 900, 68, 0.03, -44, z, 45, 3);
  glows.push({ position: V(-49, 13.4, -283), color: WARM, size: 2, power: 1.2 }, { position: V(-64, 50.6, -291), color: '#ffffff', size: 4, power: 1.2 }, { position: V(-48.6, 36, -292), color: '#35ff7a', size: 2.4, power: 1.2 });
  for (let f = 1; f < 7; f++) { const p = V(-50.6, 13.2 + f * 3 - 0.35, -284.6); glows.push({ position: p, color: WARM, size: 1.3, power: 0.9 }); field.push({ position: p, color: WARM, power: 26, range: 14 }); }
  // Lamps on container corners and the hut in the lane
  for (const [x, y, z, c, pw] of [[-13.4, 5.6, -369.3, LED, 90], [27.6, 5.4, -319.6, WARM, 80], [-31, 5.5, -311, LED, 70]] as const) { field.push({ position: V(x, y, z), color: c, power: pw, range: 24 }); glows.push({ position: V(x, y, z), color: c, size: 1.7, power: 1.3 }); }
  for (const o of [-0.7, -0.24, 0.24, 0.7]) glows.push({ position: V(TOWER[0] + o, 8.05, TOWER[1] - 0.12), color: LED, size: 2.2, power: 1.5 });
  // Spill from the light tower that the real spotlight owns: bounce off the doors
  field.push({ position: V(13, 2.6, -354), color: LED, power: 60, range: 26, size: 1.5 });
  return { field, cones, glows };
}

/** Pallets, barriers, cones, light tower, hut, cable drums: the things that make a lane look used. */
function clutter(k: Kit, r: () => number): void {
  const cone = (x: number, z: number) => k.box('rubber', x, 0, z, 0.38, 0.04, 0.38).add('orange', new THREE.CylinderGeometry(0.03, 0.14, 0.66, 14, 1), new THREE.Matrix4().setPosition(x, 0.36, z)).add('white', new THREE.CylinderGeometry(0.068, 0.095, 0.16, 14, 1, true), new THREE.Matrix4().setPosition(x, 0.42, z));
  for (const [x, z] of [[-1.8, -357.6], [-1.6, -354.4], [28.4, -354.6], [21, -339.4], [22.4, -339], [-19.8, -334.6], [-19.6, -340.8], [9.6, -339.4]]) cone(x, z);
  const pallet = (x: number, z: number, n: number, yaw: number) => { const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0, z); for (let l = 0; l < n; l++) { for (let i = 0; i < 6; i++) k.add('wood', new THREE.BoxGeometry(1.2, 0.022, 0.1).translate(0, l * 0.145 + 0.13, -0.35 + i * 0.14), m); for (const s of [-0.35, 0, 0.35]) k.add('wood', new THREE.BoxGeometry(1.2, 0.1, 0.09).translate(0, l * 0.145 + 0.06, s), m); } };
  pallet(-14.6, -364.8, 9, 0.2); pallet(-13.1, -365.4, 5, -0.15); pallet(30, -353.2, 7, 0.4); pallet(-22.5, -305, 11, 0.1); pallet(-21, -303.6, 6, 0.6);
  const jersey = (x: number, z: number, yaw: number) => { const s = new THREE.Shape([[-0.3, 0], [0.3, 0], [0.3, 0.1], [0.14, 0.32], [0.09, 0.82], [-0.09, 0.82], [-0.14, 0.32], [-0.3, 0.1]].map(([a, b]) => new THREE.Vector2(a, b))); k.add('concrete', new THREE.ExtrudeGeometry(s, { depth: 2.9, bevelEnabled: false }).translate(0, 0, -1.45), new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0, z)); };
  for (let i = 0; i < 5; i++) jersey(-26 + (r() - 0.5) * 0.1, -330 - i * 3.05, (r() - 0.5) * 0.05);
  for (let i = 0; i < 3; i++) jersey(-13 + i * 3.02, -370.5, Math.PI / 2 + (r() - 0.5) * 0.05);
  // Mobile light tower beside the inspection row (the real key light sits on it)
  const [x, z] = TOWER; k.box('yellow', x, 0.45, z, 1.3, 0.95, 2.2).box('dark', x, 0.3, z, 1.1, 0.2, 2.4).tube('steel', [x, 1.4, z], [x, 7.9, z], 0.07, 8).tube('steel', [x, 1.4, z], [x, 4.6, z], 0.1, 8).beam('steel', [x - 0.9, 7.9, z], [x + 0.9, 7.9, z], 0.07);
  for (const s of [-1, 1]) { k.add('rubber', new THREE.CylinderGeometry(0.32, 0.32, 0.2, 18).rotateZ(Math.PI / 2), new THREE.Matrix4().setPosition(x + s * 0.72, 0.32, z)); for (const e of [-1, 1]) k.beam('steel', [x + s * 0.5, 0.5, z + e * 0.8], [x + s * 1.5, 0.06, z + e * 1.5], 0.07).box('steel', x + s * 1.5, 0, z + e * 1.5, 0.22, 0.05, 0.22); }
  for (const o of [-0.7, -0.24, 0.24, 0.7]) k.add('dark', new THREE.BoxGeometry(0.4, 0.34, 0.16).rotateX(0.5), new THREE.Matrix4().setPosition(x + o, 8.05, z));
  // Checker's hut
  k.box('house', -30.5, 0.15, -346, 2.5, 2.5, 4.4).box('dark', -30.5, 2.65, -346, 2.8, 0.12, 4.8).box('glass', -29.22, 1.15, -346, 0.03, 1, 2.6);
  // Twist-lock bins, drums, cable reel
  for (const [bx, bz, yaw] of [[24.2, -339.6, 0.1], [-16.6, -371, 0.3], [-34, -300, 0]]) { k.box('yellow', bx, 0.12, bz, 1.3, 0.75, 0.95, yaw).box('dark', bx, 0.86, bz, 1.16, 0.03, 0.82, yaw); }
  for (const [bx, bz] of [[32, -340.4], [32.7, -340.9], [31.7, -341.2], [-15.4, -362.6]]) k.tube(bx > 32.2 ? 'red' : 'paint', [bx, 0, bz], [bx, 0.88, bz], 0.29, 18).tube('dark', [bx, 0.28, bz], [bx, 0.31, bz], 0.3, 18).tube('dark', [bx, 0.58, bz], [bx, 0.61, bz], 0.3, 18);
  k.add('wood', new THREE.CylinderGeometry(0.85, 0.85, 0.1, 24).rotateZ(Math.PI / 2), new THREE.Matrix4().setPosition(-22.1, 0.85, -351)).add('wood', new THREE.CylinderGeometry(0.85, 0.85, 0.1, 24).rotateZ(Math.PI / 2), new THREE.Matrix4().setPosition(-21.2, 0.85, -351)).add('rubber', new THREE.CylinderGeometry(0.62, 0.62, 0.8, 20).rotateZ(Math.PI / 2), new THREE.Matrix4().setPosition(-21.65, 0.85, -351));
  // Cable from the tower across the lane edge
  k.tube('rubber', [x - 0.6, 0.03, z + 0.6], [-4, 0.03, -341.4], 0.035, 6);
}
export const TOWER: [number, number] = [21.4, -350.2];

/** Black skyline of the other bank with sparse lamps. */
function farShore(): THREE.Group {
  const g = new THREE.Group(), r = rng(31), k = new Kit({ dark: new THREE.MeshBasicMaterial({ color: '#05070a' }) }), lamps: Glow[] = [];
  for (let i = 0; i < 70; i++) { const x = -640 + i * 24 + r() * 12, h = 6 + r() * r() * 40; k.box('dark', x, -4, -1150 - r() * 80, 14 + r() * 30, h, 10); if (r() < 0.6) lamps.push({ position: V(x, 3 + r() * 12, -1140), color: r() < 0.65 ? SODIUM : LED, size: 7 + r() * 7, power: 0.7 }); }
  for (const x of [-420, -330, -120, 260]) { k.box('dark', x, 0, -1160, 5, 62, 5).box('dark', x + 24, 0, -1160, 4, 46, 5).beam('dark', [x - 50, 48, -1160], [x + 46, 48, -1160], 5); lamps.push({ position: V(x, 64, -1156), color: '#ff2a18', size: 12, power: 1 }, { position: V(x + 10, 44, -1156), color: LED, size: 14, power: 1.2 }); }
  for (let i = 0; i < 26; i++) { const z = -120 - i * 40 + r() * 20, x = -560 - r() * 40; k.box('dark', x, -4, z, 12, 6 + r() * 22, 34); if (r() < 0.7) lamps.push({ position: V(x + 8, 4 + r() * 9, z), color: r() < 0.6 ? SODIUM : LED, size: 6 + r() * 5, power: 0.8 }); }
  g.add(k.build('shore', false), createGlows(lamps)); return g;
}

/** Maintenance walkway on a laid-up gantry crane. Player area x -3…3, z -0.85…1. */
function walkway(mats: Record<string, THREE.Material>): THREE.Group {
  const grate = document.createElement('canvas'); grate.width = grate.height = 128; const c = grate.getContext('2d')!; c.fillStyle = '#000'; c.fillRect(0, 0, 128, 128); c.fillStyle = '#fff'; for (let i = 0; i < 128; i += 16) { c.fillRect(i, 0, 5, 128); } for (let j = 0; j < 128; j += 64) c.fillRect(0, j, 128, 7);
  const at = new THREE.CanvasTexture(grate); at.wrapS = at.wrapT = THREE.RepeatWrapping; at.repeat.set(4, 4); at.anisotropy = 8;
  const grid = paint('#6b7073', { roughness: 0.45, metalness: 0.6 }); grid.alphaMap = at; grid.alphaTest = 0.4; grid.side = THREE.DoubleSide;
  const k = new Kit({ ...mats, grid }, { wood: 'wood', rubber: 'fabric' });
  k.box('grid', 0, DECK - 0.03, 0.15, 8.6, 0.03, 2.7);
  k.beam('paint', [-4.4, DECK - 0.25, -1.36], [4.4, DECK - 0.25, -1.36], 0.16, 0.42).beam('paint', [-4.4, DECK - 0.25, 1.6], [4.4, DECK - 0.25, 1.6], 0.16, 0.42);
  for (let x = -4; x <= 4; x += 1.6) k.beam('steel', [x, DECK - 0.1, -1.3], [x, DECK - 0.1, 1.55], 0.07, 0.12);
  // Cable tray doubles as rifle rest
  k.box('steel', 0, DECK + 0.745, -1.5, 8.4, 0.02, 0.42).box('steel', 0, DECK + 0.765, -1.3, 8.4, 0.055, 0.016).box('steel', 0, DECK + 0.765, -1.7, 8.4, 0.055, 0.016);
  for (const [z, rad] of [[-1.38, 0.022], [-1.44, 0.03], [-1.52, 0.026], [-1.6, 0.034]]) k.tube('rubber', [-4.2, DECK + 0.765 + rad, z], [4.2, DECK + 0.765 + rad, z], rad, 8);
  for (const x of [-4, -2, -0.35, 2, 4]) k.tube('steel', [x, DECK, -1.36], [x, DECK + 0.75, -1.36], 0.028, 8).beam('steel', [x, DECK + 0.6, -1.36], [x, DECK + 0.74, -1.62], 0.03);
  k.beam('yellow', [-4.2, DECK + 0.07, -1.36], [4.2, DECK + 0.07, -1.36], 0.012, 0.14).tube('steel', [-4.2, DECK + 0.45, -1.36], [4.2, DECK + 0.6, -1.36], 0.018, 6);
  // Switch cabinet on the right: standing rest
  k.box('house', 2.55, DECK, -1.62, 0.95, 1.4, 0.5).box('steel', 2.55, DECK + 1.4, -1.62, 1.05, 0.035, 0.62).box('dark', 2.4, DECK + 0.95, -1.36, 0.3, 0.2, 0.02).tube('rubber', [2.8, DECK + 0.2, -1.32], [2.8, DECK + 0.9, -1.32], 0.02, 6);
  k.rail('steel', [-4.2, DECK, 1.6], [4.2, DECK, 1.6], 1.05, 1.4).rail('steel', [-4.2, DECK, -1.3], [-4.2, DECK, 1.6], 1.05).rail('steel', [4.2, DECK, -1.3], [4.2, DECK, 1.6], 1.05);
  // The crane itself: legs, portal beam above, brace, ladder, dead floodlight
  k.beam('paint', [-6.2, 0, 0.4], [-6.2, 40, 0.4], 1.3, 1.5).beam('paint', [7.4, 0, 0.4], [7.4, 40, 0.4], 1.3, 1.5).beam('paint', [-6.2, DECK + 4.4, 0.4], [7.4, DECK + 4.4, 0.4], 1.2, 1.7).beam('paint', [-6.2, DECK - 1.6, 1.2], [7.4, DECK - 1.6, 1.2], 1, 1.3);
  k.beam('paint', [-5.4, DECK + 1.4, 0.4], [-2.4, DECK + 3.9, 0.4], 0.32, 0.36).ladder('steel', 5.2, DECK - 8, DECK + 4, 1.5);
  for (const y of [DECK + 0.6, DECK + 2.4, DECK + 3.4]) for (const s of [-0.5, 0, 0.5]) k.tube('steel', [-5.56, y, 0.4 + s], [-5.5, y, 0.4 + s], 0.035, 6);
  k.box('dark', -3.1, DECK + 3.1, -0.4, 0.5, 0.36, 0.22).tube('rubber', [-3.1, DECK + 3.4, -0.4], [-3.1, DECK + 3.6, 0], 0.02);
  k.cable('rubber', [-5.4, DECK + 3.5, -0.3], [6.6, DECK + 3.6, -0.3], 0.35, 0.018, 16);
  return k.build('walkway');
}
