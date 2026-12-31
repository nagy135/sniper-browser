/** M06: river city of glass and stone in wet blue hour, and the unfinished floor the player shoots from. */
import * as THREE from 'three';
import { createWater, paint, patchSurface, rng } from '../world';
import type { MissionContext } from '../core/types';
import { antenna, Batch, Cells, glowMaterial, house, lightPools, model, mul, streetGlow, streetLamp, texture, ticker, WHITE, windowMaterial, windowTemplates, type RGB, type Template, type V3 } from './city-kit';

/** Slab the player lies on */
export const SLAB = 62;
/** Target tower: façade plane z, left edge x, size */
export const TOWER = { x: -9, z: -536, w: 46, d: 27, storey: 4.2, upper: 48.2, lower: 44 };
const RIVER = { z0: -148, z1: -318, y: -4.5 };

/* ------------------------------------------------------------------ */
/* Curtain walls: whole façades as single quads, uv in metres           */
/* ------------------------------------------------------------------ */
interface FacadeOptions { storey: number; bay: number; pier: number; frame: V3; glass: V3; lit: number; gain: number; seed: number }
const facadeGlsl = (o: FacadeOptions): string => /* glsl */ `
varying vec2 vF;
float fH(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7))+${o.seed.toFixed(1)})*43758.5453); }
float fMask=0.0;
vec3 officeRoom(vec3 wpos, vec3 n){
  const float S=${o.storey.toFixed(2)}, B=${o.bay.toFixed(2)};
  vec3 t=normalize(cross(vec3(0.0,1.0,0.0),n)), rd=normalize(wpos-cameraPosition); vec3 r=vec3(dot(rd,t),rd.y,max(dot(rd,-n),0.05));
  float fl=floor(vF.y/S), y=vF.y-fl*S, bx=mod(vF.x,B); float fw=fwidth(vF.x)*0.7+0.001;
  float pier=smoothstep(${(o.pier / 2).toFixed(3)}+fw,${(o.pier / 2).toFixed(3)}-fw,min(bx,B-bx)); float band=smoothstep(0.62+fw,0.62-fw,min(y+0.12,S-y+0.05)); fMask=max(pier,band);
  float rw=B*(2.0+floor(fH(vec2(fl,3.0))*5.0)), id=floor(vF.x/rw); vec2 cell=vec2(fl,id);
  float dark=step(${o.lit.toFixed(2)}+0.25*(fH(vec2(fl,9.0))-0.5),fH(cell+0.5)); float level=mix(0.5+0.7*fH(cell+2.5),0.035,dark);
  vec2 p=vec2(vF.x-id*rw,y-0.08); float H=S-0.5, D=5.0+4.0*fH(cell+4.0);
  float tx=((r.x>0.0?rw:0.0)-p.x)/(abs(r.x)<1e-4?1e-4:r.x), ty=((r.y>0.0?H:0.0)-p.y)/(abs(r.y)<1e-4?1e-4:r.y), tz=D/r.z; float d=min(tx,min(ty,tz)); vec3 h=vec3(p,0.0)+r*d; float hue=fH(cell+6.0);
  vec3 wall=mix(vec3(0.62,0.60,0.56),vec3(0.42,0.30,0.20),step(0.75,hue)); vec3 c;
  if(d==ty){ if(r.y>0.0){ vec2 g=abs(fract(h.xz/vec2(1.5,2.1))-0.5); c=vec3(0.62)+vec3(2.6)*step(g.x,0.36)*step(g.y,0.10); } else c=vec3(0.16,0.17,0.19); }
  else if(d==tz){ c=wall; vec2 q=vec2(h.x,h.y); float doorX=fH(cell+7.0)*(rw-1.0); c=mix(c,vec3(0.20,0.16,0.13),step(doorX,q.x)*step(q.x,doorX+0.95)*step(q.y,2.15)); vec2 a=abs(q-vec2(fract(fH(cell+8.0)+0.4)*rw,1.6)); c=mix(c,vec3(0.18,0.24,0.32)+0.4*kNoise(q*5.0+id),step(a.x,0.6)*step(a.y,0.42)*step(0.5,fH(cell+8.5))); }
  else c=wall*0.82;
  for(int i=0;i<3;i++){ float z=0.9+float(i)*1.7, dz=z/r.z; if(dz<d){ vec2 q=p+r.xy*dz; float k=floor(q.x/1.6+float(i)*0.37), e=fH(vec2(k,fl*7.0+float(i)+id)); float top=e>0.35?0.74:0.0; float mx=abs(fract(q.x/1.6+float(i)*0.37)-0.5); if(e>0.5) top=max(top,1.18*step(mx,0.17)); if(e>0.86) top=max(top,1.28*step(mx,0.13)+0.22*step(mx,0.05)); if(q.y<top){ c=mix(vec3(0.24,0.20,0.16),vec3(0.07,0.075,0.085),step(0.78,q.y))*(0.8+0.4*e); if(e>0.5&&e<0.68&&q.y>0.82&&q.y<1.14&&mx<0.15) c=vec3(0.35,0.55,0.85)*1.4; d=dz; } } }
  float by=fH(vec2(floor(vF.x/B),fl+40.0)); float drop=by>0.66?(by-0.66)*2.4*H:0.0; if(p.y>H-drop) c=vec3(0.44,0.43,0.40)*(0.75+0.25*step(0.35,fract(p.y*14.0)));
  vec3 tone=mix(vec3(1.0,0.86,0.66),vec3(0.86,0.95,1.0),step(0.62,fH(vec2(fl,12.0)))); return c*tone*level*(1.0-fMask);
}`;
function facadeMaterial(o: FacadeOptions): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.08, metalness: 0, vertexColors: true, envMapIntensity: 1.5 });
  m.userData.surface = 'glass'; m.name = 'facade';
  const v = (c: V3): string => `vec3(${c.map((x) => x.toFixed(3)).join(',')})`;
  return patchSurface(m, {
    macro: 0, wet: false, snow: false, key: `facade${JSON.stringify(o)}`, vertexPars: 'varying vec2 vF;', vertexEnd: 'vF=uv;', fragmentPars: facadeGlsl(o),
    fragment: `vec3 kOffice=officeRoom(kPos,kN); { float panel=0.92+0.16*fH(floor(vec2(vF.x/${o.bay.toFixed(2)},vF.y/${o.storey.toFixed(2)}))); diffuseColor.rgb*=mix(${v(o.glass)}*panel,${v(o.frame)}*(0.85+0.3*kFbm(vF*0.35)),fMask); }`,
    roughnessCode: 'roughnessFactor=mix(0.07,0.55,fMask);',
    normalCode: `normal=normalize(normal+(1.0-fMask)*0.012*(vec3(fH(floor(vF/${o.bay.toFixed(2)})),fH(floor(vF/${o.bay.toFixed(2)})+7.0),0.5)-0.5));`,
    emissiveCode: `{ float fr=pow(1.0-saturate(dot(normalize(cameraPosition-kPos),kN)),4.0); totalEmissiveRadiance+=kOffice*${o.gain.toFixed(2)}*(1.0-0.7*fr); }`,
  });
}

export interface Kit06 { materials: Record<string, THREE.Material>; templates: Record<string, Template> }
export async function materials06(): Promise<Kit06> {
  const glow = streetGlow(0.3, 0, 5, [1, 0.66, 0.38]), wet = { lightCode: glow, key: 'gw' };
  // The work lamp behind the player, without a real light
  const lamp = { lightCode: `{ vec3 lv=vec3(4.9,${(SLAB + 2).toFixed(1)},4.8)-kPos; float ld=dot(lv,lv); reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(1.0,0.66,0.34)*5.2*(0.25+0.75*saturate(dot(normalize(lv),kN)))/(1.5+ld); }`, key: 'lamp' };
  const [concrete, panels, floor, asphalt, paving, roofing, wall, stone, block, brick, planks] = await Promise.all([
    texture(['concrete'], { macro: 0.4, streaks: 0.35, tint: '#c6d2f0', ...lamp }), texture(['concrete_panels'], { macro: 0.35, tint: '#9dbbe4', streaks: 0.4, ...wet }), texture(['concrete_floor'], { macro: 0.5, ...lamp }), texture(['asphalt', 'concrete_floor'], { macro: 0.4, lightCode: streetGlow(0.4, 0, 3, [1, 0.62, 0.32]), key: 'ga' }),
    texture(['concrete_pavers', 'concrete_floor'], { macro: 0.4, ...wet }), texture(['roof_gravel', 'bitumen'], { macro: 0.5 }), texture(['plaster_grey'], { macro: 0.4, streaks: 0.5, ...wet }), texture(['sandstone'], { macro: 0.3, ...wet }), texture(['plaster_white'], { macro: 0.25, ...lamp }), texture(['brick_factory', 'brick_red'], { macro: 0.4, ...wet }), texture(['wood_planks'], { macro: 0.4, ...lamp }),
  ]);
  const vertex = (m: THREE.MeshStandardMaterial, surface: string): THREE.MeshStandardMaterial => { m.vertexColors = true; m.userData.surface = surface; return m; };
  const plastic = vertex(new THREE.MeshPhysicalMaterial({ color: '#cfd8dc', roughness: 0.32, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }), 'fabric'); plastic.userData.bulletproof = false; plastic.userData.noShadow = true;
  const f = (seed: number, o: Partial<FacadeOptions> = {}): THREE.MeshStandardMaterial => facadeMaterial({ storey: 4, bay: 1.5, pier: 0.09, frame: [0.05, 0.055, 0.06], glass: [0.012, 0.018, 0.022], lit: 0.42, gain: 0.62, seed, ...o });
  const trim = vertex(paint('#ffffff', { roughness: 0.75, macro: 0.2, lightCode: glow, key: 'gt' }), 'plaster'); trim.color.setRGB(0.36, 0.36, 0.35);
  const materials: Record<string, THREE.Material> = {
    concrete, panels, floor, asphalt, paving, roofing, wallA: wall, wallB: brick, wallC: wall, stone, trimstone: panels, brick, tiles: roofing, slate: roofing, block, wood: planks, planks, plastic,
    iron: vertex(paint('#ffffff', { roughness: 0.45, metalness: 0.5 }), 'metal'), steel: vertex(paint('#ffffff', { roughness: 0.35, metalness: 0.75 }), 'metal'), rust: vertex(paint('#ffffff', { roughness: 0.8, metalness: 0.3, macro: 0.8 }), 'metal'), fabric: vertex(paint('#ffffff', { roughness: 0.95, macro: 0.3 }), 'fabric'),
    lampglass: glowMaterial(6), red: glowMaterial(6), dots: glowMaterial(1.6),
    glassA: f(1), glassB: f(2, { storey: 3.8, bay: 3, pier: 0.7, frame: [0.26, 0.25, 0.235], lit: 0.36 }), glassC: f(3, { storey: 3.7, bay: 1.4, pier: 0.06, glass: [0.01, 0.022, 0.028], frame: [0.11, 0.12, 0.125], lit: 0.5 }), glassD: f(4, { storey: 3.4, bay: 2.4, pier: 1.05, frame: [0.17, 0.145, 0.125], lit: 0.3, gain: 0.55 }),
    glassL: f(6, { storey: 5.4, bay: 3, pier: 0.4, frame: [0.12, 0.12, 0.125], lit: 0.8, gain: 0.8 }),
    glassT: f(5, { storey: TOWER.storey, bay: 1.533, pier: 0.1, frame: [0.045, 0.05, 0.055], lit: 0.5, gain: 0.6 }),
  };
  (materials.fabric as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  return { materials, templates: windowTemplates(trim, windowMaterial(1.3)) };
}

interface TowerOptions { x: number; z: number; w: number; d: number; h: number; mat: 'glassA' | 'glassB' | 'glassC' | 'glassD'; yaw?: number; seed: number; ribs?: boolean; crown?: 'plant' | 'mast' | 'step' }
const STOREY = { glassA: 4, glassB: 3.8, glassC: 3.7, glassD: 3.4 };
export function officeTower(b: Batch, o: TowerOptions): void {
  const r = rng(o.seed + 5), st = STOREY[o.mat], H = Math.round(o.h / st) * st, frame: RGB = o.mat === 'glassB' ? [1.05, 1, 0.94] : o.mat === 'glassD' ? [0.72, 0.62, 0.54] : [0.3, 0.32, 0.34];
  const shell = (w: number, d: number, y0: number, y1: number): void => {
    for (const [yaw, W, D, k] of [[0, w, d, 0], [90, d, w, 1], [180, w, d, 2], [270, d, w, 3]] as [number, number, number, number][]) b.with(0, 0, 0, yaw, () => {
      b.quad(o.mat, [-W / 2, y0, D / 2], [W / 2, y0, D / 2], [W / 2, y1, D / 2], [-W / 2, y1, D / 2], WHITE, k * 60 + o.seed * 90, y0);
      if (!o.ribs || k === 2) return;
      const step = o.mat === 'glassB' ? 3 : o.mat === 'glassD' ? 4.8 : 3; for (let x = -W / 2; x <= W / 2 + 0.01; x += W / Math.round(W / step)) b.box(o.mat === 'glassB' ? 'panels' : 'iron', x, y0, D / 2 + 0.14, o.mat === 'glassB' ? 0.65 : 0.1, y1 - y0, 0.28, frame, 'nb');
      for (let y = y0; y <= y1; y += st) b.box(o.mat === 'glassB' ? 'panels' : 'iron', 0, y - 0.3, D / 2 + 0.07, W, 0.5, 0.14, mul(frame, 0.9), 'n');
    });
    b.box('panels', 0, y1, 0, w + 0.4, 1.1, d + 0.4, frame, 'b'); b.quad('roofing', [-w / 2, y1 + 1.12, d / 2], [w / 2, y1 + 1.12, d / 2], [w / 2, y1 + 1.12, -d / 2], [-w / 2, y1 + 1.12, -d / 2], [0.8, 0.8, 0.8]);
  };
  b.with(o.x, 0, o.z, o.yaw ?? 0, () => {
    for (const [yaw, W, D] of [[0, o.w, o.d], [90, o.d, o.w], [180, o.w, o.d], [270, o.d, o.w]] as [number, number, number][]) b.with(0, 0, 0, yaw, () => b.quad('glassL', [-W / 2 + 0.6, 0, D / 2 - 0.6], [W / 2 - 0.6, 0, D / 2 - 0.6], [W / 2 - 0.6, 5.2, D / 2 - 0.6], [-W / 2 + 0.6, 5.2, D / 2 - 0.6], WHITE, yaw + o.seed * 33, 0));
    b.box('panels', 0, 5, 0, o.w + 0.8, 0.5, o.d + 0.8, frame, '');
    const top = o.crown === 'step' ? Math.round((H * 0.72) / st) * st : H; shell(o.w, o.d, 5.4, top + 5.4); if (o.crown === 'step') shell(o.w * 0.66, o.d * 0.7, top + 5.4, H + 5.4);
    const y = H + 6.5, k = o.crown === 'step' ? 0.6 : 1; b.box('panels', (r() - 0.5) * o.w * 0.2, y, 0, o.w * 0.5 * k, 3.6, o.d * 0.5 * k, mul(frame, 0.8), 'b'); for (let i = 0; i < 4; i++) b.box('steel', (r() - 0.5) * o.w * 0.75 * k, y, (r() - 0.5) * o.d * 0.7 * k, 2 + r() * 2.5, 1.4 + r(), 2, [0.32, 0.33, 0.34], 'b');
    if (o.crown === 'mast') { b.lathe('iron', 0, y + 3.6, 0, [[0.45, 0], [0.3, 9], [0.1, 20], [0, 20]], 8, [0.35, 0.36, 0.38]); b.lathe('red', 0, y + 23.4, 0, [[0.01, 0], [0.34, 0.3], [0.01, 0.6]], 8, [1, 0.05, 0.02]); }
    for (const s of [-1, 1]) if (H > 60) b.lathe('red', s * (o.w / 2) * k, H + 6.7, (o.d / 2) * k, [[0.01, 0], [0.22, 0.2], [0.01, 0.4]], 6, [0.8, 0.04, 0.015]);
  });
}

export async function buildCity06(ctx: MissionContext, m: Kit06): Promise<void> {
  const cells = new Cells(100), pools: Parameters<typeof lightPools>[0] = [], r = rng(17), amber: RGB = [0.62, 0.32, 0.12];
  const g = cells.at(5, 5, 'ground');
  g.quad('asphalt', [-900, 0, 220], [900, 0, 220], [900, 0, RIVER.z0], [-900, 0, RIVER.z0], [0.75, 0.75, 0.78]); g.quad('asphalt', [-900, 0, RIVER.z1], [900, 0, RIVER.z1], [900, 0, -1900], [-900, 0, -1900], [0.75, 0.75, 0.78]);
  // Quays: wall, promenade, parapet, trees, lamps
  for (const [z, s] of [[RIVER.z0, 1], [RIVER.z1, -1]] as [number, number][]) {
    g.with(0, 0, z, s > 0 ? 180 : 0, () => { g.quad('stone', [-900, RIVER.y - 2, 0], [900, RIVER.y - 2, 0], [900, 0.2, 0], [-900, 0.2, 0], [1.1, 1.08, 1.05]); g.box('trimstone', 0, 0.1, -0.35, 1800, 0.95, 0.5, [0.9, 0.88, 0.84], 'b'); g.box('paving', 0, 0, -6, 1800, 0.16, 11, [0.95, 0.95, 0.96], 'b'); });
    for (let x = -480; x <= 480; x += 24) { streetLamp(cells.at(x, z), x, 0.16, z + s * 2.2, 5.4); pools.push({ x, y: 0.2, z: z + s * 2.6, r: 9, color: amber }); if (s < 0) pools.push({ x: x * 0.985, y: RIVER.y + 0.2, z: z + 34, r: 1.6, rz: 30, color: [0.5, 0.27, 0.1] }); }
  }
  // Boulevard on the far bank, streets running north
  for (let x = -470; x <= 470; x += 28) for (const z of [-338, -362]) { const b = cells.at(x, z); b.box('iron', x, 0, z, 0.14, 8, 0.14, [0.12, 0.13, 0.14], 'b'); b.box('iron', x, 7.9, z + (z < -350 ? 0.9 : -0.9), 0.1, 0.1, 2, [0.12, 0.13, 0.14]); b.box('lampglass', x, 7.82, z + (z < -350 ? 1.7 : -1.7), 0.3, 0.06, 0.7, [1, 0.78, 0.5], ''); pools.push({ x, y: 0.06, z: z + (z < -350 ? 2 : -2), r: 11, color: [0.6, 0.42, 0.24] }); }
  for (let x = -460; x < 460; x += 7.5) for (const z of [-346, -350, -354]) g.box('dots', x, 0.012, z, 2.6, 0.004, 0.12, [0.14, 0.14, 0.14], 'b');
  for (const x of [-34, 62, -118, 150]) for (let z = -372; z > -700; z -= 26) { pools.push({ x: x + 3, y: 0.06, z, r: 10, color: [0.6, 0.42, 0.24] }); const b = cells.at(x, z); b.box('iron', x + 5.4, 0, z, 0.14, 7.6, 0.14, [0.12, 0.13, 0.14], 'b'); b.box('lampglass', x + 4.6, 7.6, z, 0.7, 0.06, 0.3, [1, 0.78, 0.5], ''); }
  bridge(cells.at(180, -230, 'bridge'), 176, pools);
  /* Neighbours of the target tower */
  const near = (o: TowerOptions): void => officeTower(cells.at(o.x, o.z), { ribs: true, ...o });
  near({ x: -62, z: -545, w: 34, d: 30, h: 78, mat: 'glassB', seed: 2, crown: 'plant' }); near({ x: 92, z: -556, w: 40, d: 30, h: 118, mat: 'glassA', seed: 3, crown: 'mast' }); near({ x: -106, z: -590, w: 36, d: 34, h: 136, mat: 'glassC', seed: 4, crown: 'step' }); near({ x: 150, z: -600, w: 32, d: 32, h: 92, mat: 'glassD', seed: 5 });
  near({ x: 16, z: -640, w: 40, d: 30, h: 150, mat: 'glassC', seed: 6, crown: 'mast' }); near({ x: -30, z: -700, w: 36, d: 30, h: 108, mat: 'glassD', seed: 7 }); near({ x: 206, z: -548, w: 38, d: 28, h: 64, mat: 'glassB', seed: 8 }); near({ x: -170, z: -548, w: 44, d: 28, h: 58, mat: 'glassD', seed: 9 });
  // First row along the boulevard, low enough to leave the target floors open
  for (const [x, w, h, mat] of [[-14, 38, 22, 'glassD'], [38, 36, 25, 'glassB'], [-62, 42, 29, 'glassB'], [98, 48, 30, 'glassD'], [-142, 38, 36, 'glassC'], [178, 44, 40, 'glassB'], [-196, 46, 30, 'glassD'], [240, 50, 28, 'glassB'], [-258, 50, 44, 'glassA'], [306, 50, 48, 'glassC']] as [number, number, number, TowerOptions['mat']][]) near({ x, z: -396, w, d: 26, h, mat, seed: Math.round(x + 400) });
  for (const [x, w, h] of [[-12, 34, 24], [36, 32, 28], [-66, 40, 34], [100, 44, 38], [-146, 40, 48], [184, 40, 52]]) near({ x, z: -462, w, d: 28, h, mat: r() < 0.5 ? 'glassD' : 'glassB', seed: Math.round(x + 900) });
  /* Skyline */
  for (let i = 0; i < 150; i++) {
    const a = (r() - 0.5) * 2.3, d = 640 + r() * 900, x = Math.sin(a) * d, z = -Math.cos(a) * d; if (z > -430 || (Math.abs(x) < 120 && z > -720)) continue;
    const mat = (['glassA', 'glassB', 'glassC', 'glassD'] as const)[Math.floor(r() * 4)], tall = r() < 0.24;
    officeTower(cells.at(Math.sign(x) * 400, -900, 'sky'), { x, z, w: 22 + r() * 26, d: 20 + r() * 18, h: tall ? 95 + r() * 90 : 24 + r() * 46, mat, yaw: (r() - 0.5) * 50, seed: i + 40, crown: tall ? (['mast', 'step', 'plant'] as const)[Math.floor(r() * 3)] : 'plant' });
  }
  /* Near bank below the building site */
  for (const [x, z, w, d, h, mat] of [[-70, -96, 44, 26, 26, 'glassD'], [-20, -104, 34, 22, 19, 'glassB'], [58, -98, 46, 26, 30, 'glassD'], [-128, -86, 40, 40, 40, 'glassB'], [122, -84, 44, 36, 46, 'glassC'], [-190, -96, 50, 30, 30, 'glassD'], [196, -92, 50, 30, 34, 'glassD']] as [number, number, number, number, number, TowerOptions['mat']][]) near({ x, z, w, d, h, mat, seed: Math.round(x + z + 700) });
  for (const [i, x] of [-60, -44, 46, 62, 78].entries()) house(cells.at(x, -42), { x, z: -46, yaw: 180, w: 15.6, d: 13, floors: 5, seed: i + 3, roof: 'flat', detail: 1, wall: i % 2 ? 'wallB' : 'wallA', color: i % 2 ? [1.1, 1, 0.9] : [1.5, 1.45, 1.35], lit: 0.4 });
  crane(cells.at(-40, -60, 'crane'), -34, -34); crane(cells.at(250, -640, 'crane'), 262, -640);
  ctx.addStatic(lightPools(pools), { collide: false, shadow: false });
  site(cells.at(5, 5, 'site'));
  cells.finish(ctx, m.materials, m.templates);
  const water = createWater({ size: [1500, RIVER.z0 - RIVER.z1], center: [0, (RIVER.z0 + RIVER.z1) / 2], level: RIVER.y, color: '#0d1a20', roughness: 0.1, waveHeight: 0.07, reflect: false });
  ctx.addStatic(water.object, { shadow: false });
  await clutter(ctx, m);
}

function bridge(b: Batch, x: number, pools: Parameters<typeof lightPools>[0]): void {
  const c: RGB = [0.95, 0.93, 0.88], z0 = RIVER.z0 + 14, z1 = RIVER.z1 - 14, n = 5, span = (z0 - z1) / n;
  b.box('asphalt', x, 3.2, (z0 + z1) / 2, 15, 0.5, z0 - z1, [0.7, 0.7, 0.72], ''); for (const s of [-1, 1]) { b.box('trimstone', x + s * 7.4, 3.5, (z0 + z1) / 2, 0.4, 1.1, z0 - z1, c, ''); b.box('trimstone', x + s * 7.4, 2.6, (z0 + z1) / 2, 0.7, 0.95, z0 - z1, mul(c, 0.8), ''); }
  for (let i = 0; i <= n; i++) b.box('stone', x, RIVER.y - 1, z0 - i * span, 16, 7.6, 4.4, [1.2, 1.15, 1.1], 'b');
  for (let i = 0; i < n; i++) for (const s of [-1, 1]) { const N = 14, mid = z0 - (i + 0.5) * span, w = span / 2 - 2.2; for (let k = 0; k < N; k++) { const a = Math.PI * (k / N), e = Math.PI * ((k + 1) / N), A: V3 = [x + s * 7.7, -2.6 + Math.sin(a) * 5, mid + Math.cos(a) * w], B: V3 = [x + s * 7.7, -2.6 + Math.sin(e) * 5, mid + Math.cos(e) * w]; if (s > 0) b.quad('stone', A, B, [B[0], 3.3, B[2]], [A[0], 3.3, A[2]], c); else b.quad('stone', B, A, [A[0], 3.3, A[2]], [B[0], 3.3, B[2]], c); } }
  for (let z = z0 - 8; z > z1; z -= 20) for (const s of [-1, 1]) { streetLamp(b, x + s * 7.4, 4.6, z, 4.4); pools.push({ x: x + s * 5.4, y: 3.74, z, r: 8, color: [0.62, 0.36, 0.15] }); }
}

function crane(b: Batch, x: number, z: number): void {
  const y: RGB = [0.62, 0.36, 0.05], h = 104, lattice = (x0: number, y0: number, z0: number, axis: 'y' | 'x', len: number, w: number): void => {
    const n = Math.round(len / 2.4), at = (t: number, i: number, k: number): V3 => (axis === 'y' ? [x0 + i * w, y0 + t, z0 + k * w] : [x0 + t, y0 + i * w, z0 + k * w]);
    for (const i of [-0.5, 0.5]) for (const k of [-0.5, 0.5]) b.bar('rust', at(0, i, k), at(len, i, k), 0.16, y);
    for (let q = 0; q < n; q++) { const a = (q / n) * len, e = ((q + 1) / n) * len, s = q % 2 ? 0.5 : -0.5; for (const k of [-0.5, 0.5]) { b.bar('rust', at(a, s, k), at(e, -s, k), 0.08, y); b.bar('rust', at(a, k, s), at(e, k, -s), 0.08, y); } }
  };
  lattice(x, 0, z, 'y', h, 1.7); b.with(x, h, z, 158, () => { lattice(-15, 1.2, 0, 'x', 62, 1.4); b.bar('rust', [0, 1, 0], [0, 9, 0], 0.5, y); b.bar('iron', [0, 9, 0], [40, 2, 0], 0.08, [0.1, 0.1, 0.1]); b.bar('iron', [0, 9, 0], [-14, 2, 0], 0.08, [0.1, 0.1, 0.1]); b.box('concrete', -13, -0.6, 0, 3.4, 2.6, 1.6, [1, 1, 1], ''); b.box('iron', 1.6, -1.6, 1.4, 1.5, 2, 1.5, [0.5, 0.52, 0.54], ''); b.bar('iron', [9, 1, 0], [9, -18, 0], 0.05, [0.06, 0.06, 0.06]); b.box('iron', 9, -19, 0, 0.6, 1, 0.4, y, ''); for (const p of [46.5, -15]) b.lathe('red', p, 2.4, 0, [[0.01, 0], [0.22, 0.2], [0.01, 0.4]], 6, [1, 0.05, 0.02]); });
}

/** The unfinished floor. Player side: open edge at z = -2.6 */
function site(b: Batch): void {
  const y = SLAB, c: RGB = [1.35, 1.35, 1.32], edge = -2.7;
  // Tower stump below and the two slabs above
  for (let f = 0; f < 18; f++) { const fy = y - 0.32 - f * 3.6; if (fy < 0) break; b.box('concrete', 0, fy, 9.3, 30, 0.32, 24, c, ''); for (const x of [-13.5, -4.5, 4.5, 13.5]) b.box('concrete', x, fy - 3.28, edge + 1.5, 0.6, 3.28, 0.6, mul(c, 0.9), 'tb'); b.box('concrete', 0, fy - 3.28, 14, 12, 3.28, 9, mul(c, 0.8), 'tb'); }
  b.box('floor', 0, y - 0.02, 9.3, 30, 0.02, 24, [1.7, 1.7, 1.65], 'bnsew'); b.box('concrete', 0, y + 3.3, 9.3, 30, 0.3, 24, mul(c, 0.8), ''); b.box('concrete', 0, y + 6.9, 9.3, 30, 0.3, 24, c, '');
  for (const x of [-13.5, -4.5, 4.5, 13.5]) for (const z of [edge + 1.5, 6.8]) { b.box('concrete', x, y, z, 0.6, 3.3, 0.6, mul(c, 1.05), 'tb'); b.box('concrete', x, y + 3.6, z, 0.6, 3.3, 0.6, c, 'tb'); }
  for (const x of [-4.5, 4.5]) b.box('concrete', x, y + 2.85, 9, 0.5, 0.46, 23, mul(c, 0.85), 't'); b.box('concrete', 0, y, 15, 12, 3.3, 8, mul(c, 0.8), 'tb'); b.box('iron', -2.5, y, 10.96, 1.2, 2.2, 0.06, [0.02, 0.02, 0.022], 'b');
  // Formwork seams and starter bars
  for (const x of [-13.5, -4.5, 4.5, 13.5]) for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.28; b.bar('rust', [x + Math.cos(a) * 0.2, y + 7.2, edge + 1.5 + Math.sin(a) * 0.2], [x + Math.cos(a) * 0.2, y + 8.3, edge + 1.5 + Math.sin(a) * 0.2], 0.03, [0.3, 0.15, 0.08], 5); }
  for (let x = -12; x <= 12; x += 1.5) b.bar('steel', [x + 0.4, y + 0.02, 5 + ((x * 7) % 3)], [x + 0.4, y + 3.3, 5 + ((x * 7) % 3)], 0.07, [0.45, 0.42, 0.38], 7);
  // Guard rail, open to the right of the block stack for lying down
  for (const x of [-9, -6.6, -4.1, -2.3, 3.6, 6, 8.6]) { b.bar('steel', [x, y, edge + 0.15], [x, y + 1.12, edge + 0.15], 0.05, [0.6, 0.45, 0.1], 7); b.box('steel', x, y, edge + 0.2, 0.14, 0.02, 0.2, [0.4, 0.3, 0.1], 'b'); }
  for (const [x0, x1] of [[-14.5, -2.3], [3.6, 14.5]]) for (const h of [0.55, 1.1]) b.bar('steel', [x0, y + h, edge + 0.15], [x1, y + h, edge + 0.15], 0.05, [0.62, 0.5, 0.42], 7); for (const [x0, x1] of [[-14.5, -2.3], [3.6, 14.5]]) b.box('planks', (x0 + x1) / 2, y, edge + 0.12, x1 - x0, 0.16, 0.03, [0.9, 0.8, 0.65], 'b');
  // Aerated blocks: rest for crouching (0.75 m) and standing (1.3 m)
  const r = rng(3); const stack = (x: number, z: number, n: number, rows: number, w = 0.6): void => { for (let k = 0; k < rows; k++) for (let i = 0; i < n; i++) b.with(x + (i - (n - 1) / 2) * w + (r() - 0.5) * 0.03, y + 0.12 + k * 0.21, z + (r() - 0.5) * 0.03, (r() - 0.5) * 2.4, () => b.box('block', 0, 0, 0, w - 0.012, 0.205, 0.26, mul([1.9, 1.9, 1.86], 0.85 + r() * 0.25), '')); b.box('planks', x, y, z, n * w + 0.1, 0.12, 0.34, [1, 0.85, 0.7], 'b'); };
  stack(-0.5, edge + 0.62, 3, 3); stack(-1.85, edge + 0.62, 1, 6, 0.62); stack(3.1, 0.6, 3, 4); stack(3.1, 0.9, 3, 3);
  // Rebar bundle, mesh, timber, buckets
  for (let i = 0; i < 16; i++) b.bar('rust', [-4 + (i % 6) * 0.035, y + 0.05 + Math.floor(i / 6) * 0.03, -0.5], [-4.2 + (i % 6) * 0.045, y + 0.05 + Math.floor(i / 6) * 0.03, 5.4], 0.022, [0.32, 0.16, 0.08], 5); for (const z of [0, 4.5]) b.box('planks', -4, y, z, 0.8, 0.05, 0.1, [0.9, 0.75, 0.6], 'b');
  for (let i = 0; i < 9; i++) b.box('planks', 6.6 + (i % 3) * 0.22, y + Math.floor(i / 3) * 0.055, 2.4, 0.2, 0.05, 3.8, mul([1, 0.85, 0.68], 0.8 + r() * 0.4), '');
  b.lathe('iron', 2.3, y, -0.6, [[0.13, 0], [0.16, 0.3], [0.165, 0.31], [0.15, 0.3], [0.12, 0.02], [0, 0.02]], 16, [0.08, 0.08, 0.085]); b.box('fabric', 0.7, y, -1.35, 1.6, 0.012, 1.9, [0.1, 0.11, 0.09], 'b');
  // Site lamp behind the player
  b.bar('steel', [5.4, y, 5], [5.4, y + 2, 5], 0.05, [0.5, 0.4, 0.1], 6); b.box('iron', 5.4, y + 2, 5, 0.34, 0.24, 0.12, [0.6, 0.42, 0.05], ''); b.box('lampglass', 5.4, y + 2.03, 4.93, 0.28, 0.17, 0.02, [1.1, 0.8, 0.45], '');
}

async function clutter(ctx: MissionContext, m: Kit06): Promise<void> {
  const put = async (keys: string[], points: [number, number, number, number?][]): Promise<void> => { const a = await model(...keys); if (!a) return; for (const [x, z, yaw, s = 1] of points) { const g = a.instantiate(); g.position.set(x, SLAB, z); g.rotation.y = (yaw * Math.PI) / 180; g.scale.setScalar(s); ctx.addStatic(g); } };
  await Promise.all([put(['cement_bag'], [[-2.6, 0.4, 10], [-2.5, 0.95, -8], [-2.0, 0.6, 80]]), put(['wooden_ladder'], [[-5.4, 3, 20]]), put(['hand_truck'], [[4.6, 3.4, 200]]), put(['cardboard_box_01'], [[2.5, 2.6, 30]]), put(['trashbag'], [[-3.4, 3.6, 0], [-3.9, 4.1, 120]]), put(['portable_generator'], [[6.6, 5.6, -30]])]);
  // Plastic sheeting: tied at the top, billowing with the wind
  const sheet = (x0: number, x1: number, z0: number, z1: number, h: number, seed: number): void => {
    const nx = 26, ny = 16, geo = new THREE.PlaneGeometry(1, 1, nx, ny), p = geo.attributes.position as THREE.BufferAttribute, base = Float32Array.from(p.array), mesh = new THREE.Mesh(geo, m.materials.plastic); geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3).fill(1), 3)); mesh.userData.bulletproof = false; mesh.userData.noCollide = true; mesh.receiveShadow = true; mesh.frustumCulled = false; ctx.scene.add(mesh);
    const len = Math.hypot(x1 - x0, z1 - z0), nxv = -(z1 - z0) / len, nzv = (x1 - x0) / len;
    ticker(mesh, (_dt, t) => { for (let i = 0; i < p.count; i++) { const u = base[i * 3] + 0.5, v = base[i * 3 + 1] + 0.5, loose = (1 - v) * (0.35 + 0.65 * (1 - v)), w = (Math.sin(t * 1.3 + u * 4 + seed) * 0.16 + Math.sin(t * 2.7 + u * 11 + v * 5) * 0.05 + 0.14) * loose + Math.sin(u * 46 + seed) * 0.022 + Math.sin(u * 19 + v * 3) * 0.03; p.setXYZ(i, x0 + (x1 - x0) * u + nxv * w, SLAB + 3.28 - h + v * h, z0 + (z1 - z0) * u + nzv * w); } p.needsUpdate = true; geo.computeVertexNormals(); }, () => geo.dispose());
  };
  sheet(-14, -4.8, -1.2, -1.25, 3.2, 1); sheet(4.8, 13.4, -1.25, -1.2, 3.1, 4); sheet(-4.7, -4.9, -1, 6.5, 3.1, 7);
}
void antenna;
