/** Parametric buildings: recessed windows with frames and interior mapping, ledges, balconies, doors, roofs, gutters, rooftop plant. */
import * as THREE from 'three';
import type { SurfaceKind } from '../core/types';
import { register, rng, type WorldPart } from './core';
import { Geo, disposeGroup, type PartStyle, type Vec3 } from './geo';
import { loadMaterial, type TextureKey } from './loaders';
import { paint, patchSurface } from './materials';

export type BuildingStyle = 'plaster' | 'brick' | 'concrete' | 'industrial' | 'office' | 'mudbrick' | 'farmhouse' | 'barn';
export type Side = 'front' | 'right' | 'back' | 'left';
export interface RoomCutout {
  side: Side; /** 0 = ground floor */ floor: number; /** window bays, inclusive */ from: number; to: number;
  /** Room depth in metres, default 6 */ depth?: number;
  /** Real breakable glass panes in the openings, default true */ glass?: boolean;
  /** Room light, default 1. 0 = dark */ light?: number;
}
export interface BuildingOptions {
  style?: BuildingStyle;
  /** Along X, metres */ width: number; /** Along Z */ depth: number;
  floors?: number; floorHeight?: number;
  roof?: 'flat' | 'gable' | 'hip' | 'none'; roofPitchDeg?: number;
  /** Wall texture; `tint` is the average wall colour (for brick and wood it multiplies the texture) */ wall?: TextureKey; tint?: THREE.ColorRepresentation; roofTexture?: TextureKey; trimTint?: THREE.ColorRepresentation; frameTint?: THREE.ColorRepresentation;
  /** Window size and distance between window centres */
  window?: { width?: number; height?: number; spacing?: number; sill?: number };
  /** Share of windows with the light on; they glow with setNight(1), or always with lit: 'always' */
  litFraction?: number; lit?: 'auto' | 'always'; litColor?: THREE.ColorRepresentation;
  balconies?: boolean | number; aircon?: number; gutters?: boolean; shutters?: boolean; rooftop?: boolean;
  /** Sides without windows (party walls) */ blind?: Side[];
  door?: Side | false;
  /** Real rooms behind chosen windows, for people inside the building */
  rooms?: RoomCutout[];
  seed?: number;
}
export interface Building extends WorldPart {
  object: THREE.Group;
  /** Roof slab level (flat) or eaves level */
  roofY: number; floorHeight: number;
  /** World position on the floor of a room cutout; `along` 0–1 across the opening, `inward` metres behind the wall. Uses the building's current transform. */
  roomPoint(index: number, along: number, inward: number): THREE.Vector3;
  /** Glass panes of the rooms (each a breakable mesh) */
  panes: THREE.Mesh[];
}

/** Window glass that shows a furnished room behind it (interior mapping): works with sun, sky reflections and night lighting. */
export function interiorGlass(o: { lit?: 'auto' | 'always'; litColor?: THREE.ColorRepresentation; tint?: THREE.ColorRepresentation; ior?: number; office?: boolean } = {}): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.04, metalness: 0, ior: o.ior ?? 1.8 }); m.name = 'interior-glass';
  return patchSurface(m, {
    macro: 0, wet: false, snow: false, key: `room${o.office ? 'O' : 'H'}${o.lit === 'always' ? 1 : 0}`, uniforms: { rLit: { value: new THREE.Color(o.litColor ?? (o.office ? '#f3f0e4' : '#ffc98a')) }, rTint: { value: new THREE.Color(o.tint ?? '#ffffff') } },
    vertexPars: 'attribute vec4 room; varying vec4 vRoom; varying vec2 vRuv;', vertexBegin: 'vRoom=room; vRuv=uv;',
    fragmentPars: /* glsl */ `varying vec4 vRoom; varying vec2 vRuv; uniform vec3 rLit,rTint; uniform float kitNight; vec3 kRoomLight=vec3(0.0);
      vec3 kRoom(vec3 pos,vec3 N,out float glow){ // vRoom: room width, room height, seed (0-1), lit
        vec3 V=normalize(pos-cameraPosition); vec3 T=normalize(cross(vec3(0.0,1.0,0.0),N)); vec3 d=vec3(dot(V,T),V.y,-dot(V,N)); d.z=max(d.z,0.02);
        vec3 R=vec3(vRoom.xy,${o.office ? '9.0' : '3.2+fract(vRoom.z*7.3)*2.5'}); vec3 p=vec3(vRuv,0.0); vec3 k=vec3(d.x>0.0?R.x-p.x:-p.x,d.y>0.0?R.y-p.y:-p.y,R.z)/(abs(d)+1e-4)*sign(d); k=vec3(d.x>0.0?(R.x-p.x)/max(d.x,1e-4):-p.x/min(d.x,-1e-4),d.y>0.0?(R.y-p.y)/max(d.y,1e-4):-p.y/min(d.y,-1e-4),R.z/d.z);
        float t=min(k.x,min(k.y,k.z)); vec3 h=p+d*t; float s=vRoom.z; vec3 wall=mix(vec3(0.55,0.50,0.43),vec3(0.42,0.47,0.50),fract(s*3.1)); wall=mix(wall,vec3(0.60,0.57,0.52),step(0.6,fract(s*11.0))); vec3 c;
        glow=1.0/(1.0+0.10*dot(h-vec3(R.x*0.5,R.y*0.92,R.z*0.5),h-vec3(R.x*0.5,R.y*0.92,R.z*0.5)));
        if(t==k.y){ if(d.y>0.0){ c=vec3(0.66); ${o.office ? 'vec2 g=abs(fract(h.xz/vec2(1.8,2.4))-0.5); float lamp=step(g.x,0.33)*step(g.y,0.13); c=mix(c,vec3(1.0),lamp); glow+=lamp*3.2; vec2 gl=abs(fract(h.xz/0.6)-0.5); c*=1.0-0.25*step(0.47,max(gl.x,gl.y));' : 'float lamp=smoothstep(0.28,0.22,length(h.xz-R.xz*0.5)); glow+=lamp*3.0;'} } else { c=${o.office ? 'vec3(0.20,0.21,0.23)' : 'mix(vec3(0.26,0.17,0.10),vec3(0.30,0.28,0.26),step(0.5,fract(s*5.0)))*(0.85+0.15*step(0.1,fract(h.x*6.0)))'}; } }
        else if(t==k.z){ c=wall; float dx=fract(s*17.0)*(R.x-1.0); if(h.x>dx&&h.x<dx+0.9&&h.y<2.05) c=${o.office ? 'vec3(0.32,0.27,0.22)' : 'vec3(0.30,0.20,0.13)'}; vec2 pc=vec2(fract(s*29.0)*(R.x-0.9)+0.45,1.55); if(all(lessThan(abs(h.xy-pc),vec2(0.38,0.27)))) c=vec3(0.16,0.2,0.24)+0.35*kNoise(h.xy*7.0+s*50.0); }
        else c=wall*0.86;
        // furniture: a layer of box shapes standing in the room
        for(int i=0;i<3;i++){ float fz=R.z*(0.28+0.24*float(i)); float ft=fz/d.z; if(ft<t){ vec2 q=(p+d*ft).xy; float id=floor(q.x/${o.office ? '1.7' : '1.3'}+s*9.0+float(i)*3.7); float r1=kHash(vec2(id,s*91.0+float(i))); float fh=r1>0.42?${o.office ? '0.74+0.5*step(0.72,r1)*step(abs(fract(q.x/1.7+s*9.0+float(i)*3.7)-0.5),0.17)' : '0.45+1.25*r1*r1'}:0.0; if(q.y<fh){ t=ft; h=p+d*t; c=mix(vec3(0.30,0.22,0.15),vec3(0.22,0.24,0.27),step(0.65,r1))*(0.6+0.4*r1); glow=0.55; } } }
        c*=mix(0.55,1.0,smoothstep(0.0,0.5,min(h.y,R.y-h.y)));
        float cur=fract(s*41.0); ${o.office ? 'float bl=step(0.55,cur)*(0.15+0.5*fract(s*13.0)); if(vRuv.y>R.y*(1.0-bl)-0.45){ c=vec3(0.52,0.53,0.52)*(0.72+0.28*smoothstep(0.0,0.5,fract(vRuv.y*18.0))); glow=0.35; }' : 'float cw=cur<0.62?0.12+0.32*cur:0.0; float ex=min(fract(vRoom.w)>0.0?1.0:1.0,1.0); float xw=abs(vRuv.x/vRoom.x-0.5)*2.0; float open=0.62-cw*0.9; if(cur<0.62&&xw>open){ float f=0.72+0.28*sin(vRuv.x*46.0+sin(vRuv.y*2.0)*0.6); c=mix(vec3(0.62,0.58,0.50),vec3(0.46,0.30,0.24),step(0.75,fract(s*23.0)))*f; glow=0.5; } else if(cur>0.86){ c=vec3(0.66,0.64,0.58)*(0.86+0.14*sin(vRuv.x*60.0)); glow=0.62; }'}
        return c; }`,
    fragment: /* glsl */ `{ float glow; vec3 rm=kRoom(kPos,kN,glow)*rTint; float on=step(0.5,vRoom.w)*${o.lit === 'always' ? '1.0' : 'kitNight'}; float bright=0.45+0.75*fract(vRoom.z*57.0); kRoomLight=rm*rLit*glow*on*bright*${o.office ? '3.2' : '3.0'}; diffuseColor.rgb=rm*(0.16+0.10*glow); }`,
    emissiveCode: 'totalEmissiveRadiance+=kRoomLight;',
  });
}
interface Look { wall: TextureKey; tint: string; trim: string; frame: string; fh: number; win: [number, number, number, number]; roof: 'flat' | 'gable' | 'hip'; roofTex: TextureKey; surface: SurfaceKind; streaks: number; reveal: number; metal?: number }
const LOOK: Record<BuildingStyle, Look> = {
  plaster: { wall: 'plaster_grey', tint: '#cdbb9b', trim: '#cfc6b4', frame: '#d9d5cb', fh: 3.2, win: [1.15, 1.6, 2.7, 0.85], roof: 'hip', roofTex: 'roof_tiles', surface: 'plaster', streaks: 0.5, reveal: 0.22 },
  brick: { wall: 'brick_red', tint: '#d8c8bd', trim: '#b9b0a2', frame: '#e2ded4', fh: 3.3, win: [1.2, 1.75, 2.6, 0.8], roof: 'flat', roofTex: 'roof_gravel', surface: 'brick', streaks: 0.45, reveal: 0.2 },
  concrete: { wall: 'concrete', tint: '#a5a29a', trim: '#a9a69f', frame: '#4b4f52', fh: 3, win: [1.7, 1.45, 2.9, 0.9], roof: 'flat', roofTex: 'roof_gravel', surface: 'concrete', streaks: 0.75, reveal: 0.2 },
  industrial: { wall: 'corrugated', tint: '#8d9493', trim: '#6d7274', frame: '#3c4144', fh: 5.2, win: [2.6, 1.1, 4.4, 3.1], roof: 'gable', roofTex: 'corrugated', surface: 'metal', streaks: 0.6, reveal: 0.08, metal: 0.35 },
  office: { wall: 'concrete_panels', tint: '#6d757b', trim: '#2b3035', frame: '#1d2226', fh: 3.8, win: [1.42, 3.0, 1.5, 0.28], roof: 'flat', roofTex: 'roof_gravel', surface: 'concrete', streaks: 0.1, reveal: 0.06 },
  mudbrick: { wall: 'mud_brick', tint: '#e2c193', trim: '#a88760', frame: '#5a4028', fh: 3.4, win: [0.7, 0.95, 3.6, 1.3], roof: 'flat', roofTex: 'dry_ground', surface: 'plaster', streaks: 0.55, reveal: 0.38 },
  farmhouse: { wall: 'plaster_white', tint: '#d3cbb8', trim: '#8b7a62', frame: '#5d4a36', fh: 2.9, win: [1.0, 1.2, 2.8, 0.95], roof: 'gable', roofTex: 'roof_tiles', surface: 'plaster', streaks: 0.4, reveal: 0.2 },
  barn: { wall: 'wood_barn', tint: '#c9a88d', trim: '#5c4636', frame: '#4a3a2e', fh: 5, win: [0.9, 0.9, 5.5, 2.8], roof: 'gable', roofTex: 'corrugated', surface: 'wood', streaks: 0.4, reveal: 0.08 },
};
const LIGHT_MAT = new Map<string, THREE.MeshStandardMaterial>();

export async function createBuilding(o: BuildingOptions): Promise<Building> {
  const style = o.style ?? 'plaster', L = LOOK[style], r = rng((o.seed ?? 1) * 7919 + 13), W = o.width, D = o.depth, floors = o.floors ?? (style === 'barn' || style === 'industrial' || style === 'mudbrick' ? 1 : 3), fh = o.floorHeight ?? L.fh, H = floors * fh, roof = o.roof ?? L.roof, office = style === 'office', metalWall = L.surface === 'metal' || style === 'barn';
  const ww = o.window?.width ?? L.win[0], wh = Math.min(o.window?.height ?? L.win[1], fh - 0.35), sp = Math.max(ww + 0.06, o.window?.spacing ?? L.win[2]), sill = Math.min(o.window?.sill ?? L.win[3], fh - wh - 0.1), rv = L.reveal, frameK = 'frame', g = new Geo(), lit = o.litFraction ?? 0.35;
  const [wall, roofMat, floorMat] = await Promise.all([
    loadMaterial(o.wall ?? L.wall, { ...(o.wall && !o.tint ? {} : L.surface === 'brick' || style === 'barn' ? { tint: o.tint ?? '#ffffff' } : { albedo: o.tint ?? L.tint }), streaks: L.streaks, macro: 0.4, vertexColors: true, metalness: L.metal ?? 0, grime: { base: 0, height: 1.6, strength: metalWall ? 0.5 : 0.7 } }),
    loadMaterial(o.roofTexture ?? L.roofTex, { macro: 0.5, vertexColors: true, ...(L.roofTex === 'corrugated' ? { metalness: 0.4 } : {}) }), loadMaterial(office ? 'concrete_floor' : 'wood_planks', { wet: false, snow: false }),
  ]);
  const styles: Record<string, PartStyle> = {
    wall: { material: wall, surface: L.surface }, roof: { material: roofMat, surface: L.roofTex === 'corrugated' ? 'metal' : 'concrete' }, trim: { material: paint(o.trimTint ?? L.trim, { roughness: 0.85, macro: 0.4, streaks: 0.5 }), surface: 'concrete' },
    frame: { material: paint(o.frameTint ?? L.frame, { roughness: office ? 0.35 : 0.6, metalness: office ? 0.7 : 0 }), surface: office ? 'metal' : 'wood' }, glass: { material: interiorGlass({ lit: o.lit, litColor: o.litColor, office, ior: office ? 2.1 : 1.75, tint: office ? '#dfe9ea' : '#ffffff' }), surface: 'glass', room: true, breakable: true, castShadow: false },
    metal: { material: paint('#6e7376', { roughness: 0.5, metalness: 0.75, streaks: 0.3 }), surface: 'metal' }, dark: { material: paint('#1b1d1f', { roughness: 0.7 }), surface: 'metal' }, door: { material: paint(style === 'plaster' ? '#41524a' : style === 'office' ? '#262b2f' : '#5a4634', { roughness: 0.55 }), surface: 'wood' }, unit: { material: paint('#c9cac5', { roughness: 0.55, streaks: 0.4 }), surface: 'metal' },
    floor: { material: floorMat, surface: office ? 'concrete' : 'wood' }, inner: { material: paint('#c9c3b6', { roughness: 0.9, wet: false, snow: false }), surface: 'plaster' }, shutter: { material: paint('#56685c', { roughness: 0.7 }), surface: 'wood' },
  };
  const sides: { side: Side; len: number; x: number; z: number; rot: number }[] = [{ side: 'front', len: W, x: 0, z: D / 2, rot: 0 }, { side: 'right', len: D, x: W / 2, z: 0, rot: Math.PI / 2 }, { side: 'back', len: W, x: 0, z: -D / 2, rot: Math.PI }, { side: 'left', len: D, x: -W / 2, z: 0, rot: -Math.PI / 2 }];
  const doorSide = o.door === undefined ? 'front' : o.door, roomFrames: { m: THREE.Matrix4; x0: number; x1: number; y: number }[] = [], paneSpecs: { m: THREE.Matrix4; w: number; h: number }[] = [], lights: { m: THREE.Matrix4; w: number; d: number; k: number }[] = [];
  const cutouts = o.rooms ?? [];
  for (const s of sides) {
    g.push(s.x, 0, s.z, s.rot); const base = new THREE.Matrix4().makeRotationY(s.rot).setPosition(s.x, 0, s.z);
    const n = o.blind?.includes(s.side) ? 0 : Math.max(0, Math.floor((s.len - 0.5) / sp)), x0 = (-(n - 1) * sp) / 2, half = s.len / 2, doorBay = doorSide === s.side ? Math.floor(n / 2) : -1;
    for (let f = 0; f < floors; f++) {
      const y = f * fh, wy = y + sill, wt = wy + wh; g.tone = 1;
      if (!n) { g.quad('wall', [-half, y, 0], [half, y, 0], [half, y + fh, 0], [-half, y + fh, 0], -half, y); continue; }
      const big = f === 0 && doorBay >= 0, dw = style === 'barn' || style === 'industrial' ? 3.6 : office ? 2.6 : 1.15, dh = style === 'barn' || style === 'industrial' ? Math.min(3.8, fh - 0.4) : 2.25; const dx = n ? x0 + doorBay * sp : 0;
      // openings of this floor, left to right
      const op: { a: number; b: number; lo: number; hi: number; door?: boolean; i: number }[] = [];
      for (let i = 0; i < n; i++) { const c = x0 + i * sp; if (big && Math.abs(c - dx) < dw / 2 + ww / 2 + 0.15) { if (i === doorBay) op.push({ a: c - dw / 2, b: c + dw / 2, lo: y, hi: y + dh, door: true, i }); continue; } op.push({ a: c - ww / 2, b: c + ww / 2, lo: wy, hi: wt, i }); }
      let cur = -half; for (const p of op) {
        g.quad('wall', [cur, y, 0], [p.a, y, 0], [p.a, y + fh, 0], [cur, y + fh, 0], cur, y); cur = p.b; if (p.lo > y + 0.01) g.quad('wall', [p.a, y, 0], [p.b, y, 0], [p.b, p.lo, 0], [p.a, p.lo, 0], p.a, y); g.quad('wall', [p.a, p.hi, 0], [p.b, p.hi, 0], [p.b, y + fh, 0], [p.a, y + fh, 0], p.a, p.hi);
        const cut = p.door ? undefined : cutouts.find((q) => q.side === s.side && q.floor === f && p.i >= q.from && p.i <= q.to), rk = office ? 'frame' : 'wall', z = -rv; g.tone = 0.82;
        g.quad(rk, [p.a, p.lo, 0], [p.a, p.lo, z], [p.a, p.hi, z], [p.a, p.hi, 0]); g.quad(rk, [p.b, p.lo, z], [p.b, p.lo, 0], [p.b, p.hi, 0], [p.b, p.hi, z]); g.quad(rk, [p.a, p.hi, z], [p.b, p.hi, z], [p.b, p.hi, 0], [p.a, p.hi, 0]); g.quad(rk, [p.a, p.lo, 0], [p.b, p.lo, 0], [p.b, p.lo, z], [p.a, p.lo, z]); g.tone = 1;
        const w = p.b - p.a, h = p.hi - p.lo, cx = (p.a + p.b) / 2;
        if (p.door) {
          if (office) { g.quad('glass', [p.a, p.lo, z], [p.b, p.lo, z], [p.b, p.hi, z], [p.a, p.hi, z], 0, 0, [[0.5, 0], [0.5 + w, 0], [0.5 + w, h], [0.5, h]], Array.from({ length: 4 }, () => [w + 1, fh, r(), 1] as [number, number, number, number])); g.box('frame', cx, p.lo, z + 0.03, 0.09, h, 0.08); }
          else { const leaves = w > 2 ? 2 : 1; for (let q = 0; q < leaves; q++) { const lw = w / leaves, lx = p.a + lw * (q + 0.5); g.box('door', lx, p.lo + 0.02, z + 0.03, lw - 0.03, h - 0.05, 0.06, { bevel: 0.008 }); if (w > 2) for (let b = 0; b < 3; b++) g.box('trim', lx, p.lo + 0.25 + b * ((h - 0.7) / 2), z + 0.075, lw - 0.1, 0.16, 0.03); else for (const [py, ph] of [[0.2, 0.75], [1.12, 0.9]]) g.box('door', lx, p.lo + py, z + 0.07, lw - 0.32, ph, 0.03, { bevel: 0.014 }); g.box('metal', lx + (q ? -1 : 1) * (lw / 2 - 0.12), p.lo + 1, z + 0.09, 0.03, 0.14, 0.06, { bevel: 0.01 }); } g.box('trim', cx, p.lo - 0.02, 0.18, w + 0.5, 0.14, 0.55, { bevel: 0.015 }); if (!metalWall) g.box('trim', cx, p.hi + 0.12, 0.3, w + 0.7, 0.09, 0.8, { bevel: 0.015 }); }
          continue;
        }
        const fw = office ? 0.05 : 0.065, zz = z + 0.03;
        if (!cut) { const sd = r(), on = r() < lit ? 1 : 0, rw = Math.max(ww + 0.5, sp - 0.15), off = (rw - w) / 2, rm: [number, number, number, number] = [office ? sp * 4 : rw, fh - 0.3, office ? Math.abs(Math.sin((Math.floor(p.i / 4) + 1) * 91.7 + f * 13.1 + (o.seed ?? 1))) % 1 : sd, office ? (Math.abs(Math.sin((Math.floor(p.i / 4) + 1) * 37.7 + f * 71.1 + (o.seed ?? 1) * 3)) < lit ? 1 : 0) : on], ox = office ? (p.i % 4) * sp + (sp - w) / 2 : off, oy = Math.max(0, p.lo - y - 0.1);
          g.quad('glass', [p.a, p.lo, z], [p.b, p.lo, z], [p.b, p.hi, z], [p.a, p.hi, z], 0, 0, [[ox, oy], [ox + w, oy], [ox + w, oy + h], [ox, oy + h]], [rm, rm, rm, rm]); }
        else if (cut.glass !== false) paneSpecs.push({ m: base.clone().multiply(new THREE.Matrix4().makeTranslation(cx, p.lo, z)), w, h });
        g.box(frameK, cx, p.lo, zz, w, fw, 0.07); g.box(frameK, cx, p.hi - fw, zz, w, fw, 0.07); g.box(frameK, p.a + fw / 2, p.lo, zz, fw, h, 0.07); g.box(frameK, p.b - fw / 2, p.lo, zz, fw, h, 0.07);
        if (!office && !cut) { if (w > 0.8) g.box(frameK, cx, p.lo, zz, 0.05, h, 0.055); if (h > 1.3) g.box(frameK, cx, p.lo + h * 0.68, zz, w, 0.045, 0.05); if (style === 'industrial') for (let q = 1; q < 5; q++) g.box(frameK, p.a + (w * q) / 5, p.lo, zz, 0.03, h, 0.05); }
        if (office && !cut) g.box(frameK, cx, p.lo + h * 0.3, zz, w, 0.04, 0.06);
        if (!office) { g.box('trim', cx, p.lo - 0.07, 0.02, w + 0.2, 0.07, 0.24, { bevel: 0.012 }); if (style === 'brick' || style === 'plaster') g.box('trim', cx, p.hi, 0.015, w + 0.26, 0.16, 0.05, { bevel: 0.012 }); if (style === 'mudbrick') g.box('door', cx, p.hi - 0.02, -0.05, w + 0.4, 0.12, 0.16); }
        if (o.shutters && !cut && !office) for (const e of [-1, 1]) { const ow = w / 2; g.box('shutter', cx + e * (w / 2 + ow / 2 + 0.03), p.lo, 0.03, ow, h, 0.035, { bevel: 0.006 }); for (let q = 0; q < Math.floor(h / 0.09); q++) g.box('shutter', cx + e * (w / 2 + ow / 2 + 0.03), p.lo + 0.05 + q * 0.09, 0.052, ow - 0.12, 0.055, 0.012, { rotX: 0.5 }); }
        const balc = typeof o.balconies === 'number' ? o.balconies : o.balconies ? 0.45 : 0;
        if (f > 0 && !cut && balc > 0 && r() < balc) { const bw = Math.min(sp - 0.25, w + 1.1), bd = 1.05; g.box('trim', cx, y - 0.02, bd / 2, bw, 0.15, bd, { bevel: 0.02 }); for (const yy of [0.18, 1.02]) { g.tube('metal', [cx - bw / 2 + 0.04, y + yy, bd - 0.05], [cx + bw / 2 - 0.04, y + yy, bd - 0.05], 0.02, 6); for (const e of [-1, 1]) g.tube('metal', [cx + e * (bw / 2 - 0.04), y + yy, 0], [cx + e * (bw / 2 - 0.04), y + yy, bd - 0.05], 0.02, 6); } const bars = Math.round(bw / 0.12); for (let q = 0; q <= bars; q++) g.box('metal', cx - bw / 2 + 0.04 + ((bw - 0.08) * q) / bars, y + 0.13, bd - 0.05, 0.014, 0.9, 0.014); for (const e of [-1, 1]) for (let q = 0; q < 8; q++) g.box('metal', cx + e * (bw / 2 - 0.04), y + 0.13, 0.08 + q * 0.12, 0.014, 0.9, 0.014); }
        else if ((o.aircon ?? 0) > r() && !cut && !office) { const ax = cx + (w / 2 + 0.5 < sp / 2 ? w / 2 + 0.48 : 0), ay = p.lo - 0.75; g.box('unit', ax, ay, 0.24, 0.8, 0.55, 0.3, { bevel: 0.02 }); g.tube('dark', [ax - 0.12, ay + 0.28, 0.385], [ax - 0.12, ay + 0.28, 0.397], 0.21, 18, 0.21, true); for (const e of [-0.3, 0.3]) g.box('metal', ax + e, ay - 0.04, 0.2, 0.04, 0.04, 0.4); g.pipe('unit', [[ax + 0.3, ay + 0.1, 0.1], [ax + 0.3, ay + 0.1, 0.03], [ax + 0.3, ay - 1.1, 0.03]], 0.02, 5); }
      }
      g.quad('wall', [cur, y, 0], [half, y, 0], [half, y + fh, 0], [cur, y + fh, 0], cur, y);
      if (office) { g.box('trim', 0, y + fh - 0.16, 0.05, s.len + 0.2, 0.32, 0.12); for (let i = 0; i <= n; i++) g.box('frame', x0 + (i - 0.5) * sp, y, 0.09, 0.06, fh, 0.2); } else if (f > 0 && (style === 'plaster' || style === 'brick')) g.box('trim', 0, y - 0.1, 0.03, s.len + 0.12, 0.18, 0.1, { bevel: 0.02 }); else if (f > 0 && style === 'concrete') g.box('trim', 0, y - 0.13, 0.005, s.len, 0.26, 0.03);
    }
    if (!metalWall && style !== 'mudbrick' && !office) { const sx = doorBay >= 0 ? [[-half - 0.04, x0 + doorBay * sp - 0.62], [x0 + doorBay * sp + 0.62, half + 0.04]] : [[-half - 0.04, half + 0.04]]; for (const [a, b] of sx) g.box('trim', (a + b) / 2, 0, 0.02, b - a, 0.55, 0.09, { bevel: 0.02 }); }
    if (style === 'mudbrick') { const c = Math.floor(s.len / 0.9); for (let i = 0; i < c; i++) { const bx = -half + (s.len * (i + 0.5)) / c; g.tube('door', [bx, H - 0.42 + r() * 0.03, -0.3], [bx + (r() - 0.5) * 0.06, H - 0.42 + r() * 0.05, 0.3 + r() * 0.25], 0.055 + r() * 0.02, 7, 0.05, true); } }
    if ((o.gutters ?? !office) && roof !== 'flat') { for (const e of [-1]) g.pipe('metal', [[e * (half - 0.25), H + 0.02, 0.35], [e * (half - 0.25), H - 0.3, 0.09], [e * (half - 0.25), 0.25, 0.09], [e * (half - 0.25), 0.1, 0.25]], 0.05, 7); } else if (o.gutters ?? (style === 'concrete' || style === 'brick')) g.pipe('metal', [[half - 0.3, H, 0.07], [half - 0.3, 0.15, 0.07]], 0.055, 7);
    g.pop();
  }
  /* rooms */
  for (const q of cutouts) {
    const s = sides.find((x) => x.side === q.side)!, n = Math.max(1, Math.floor((s.len - 0.5) / sp)), x0 = (-(n - 1) * sp) / 2, a = Math.max(-s.len / 2 + 0.1, x0 + (q.from - 0.5) * sp), b = Math.min(s.len / 2 - 0.1, x0 + (q.to + 0.5) * sp), dep = Math.min(q.depth ?? 6, (q.side === 'front' || q.side === 'back' ? D : W) - 0.4), y = q.floor * fh, z0 = -0.02, z1 = -dep, top = y + fh - 0.25;
    g.push(s.x, 0, s.z, s.rot); g.quad('floor', [a, y + 0.02, z0], [b, y + 0.02, z0], [b, y + 0.02, z1], [a, y + 0.02, z1], a, 0); g.quad('inner', [a, top, z1], [b, top, z1], [b, top, z0], [a, top, z0]); g.quad('inner', [a, y, z1], [b, y, z1], [b, top, z1], [a, top, z1]); g.quad('inner', [a, y, z0], [a, y, z1], [a, top, z1], [a, top, z0]); g.quad('inner', [b, y, z1], [b, y, z0], [b, top, z0], [b, top, z1]);
    g.box('door', a + (b - a) * 0.22, y, z1 + 0.03, 0.95, 2.1, 0.06, { bevel: 0.01 }); g.box('trim', (a + b) / 2, y + 0.02, z1 + 0.02, b - a, 0.1, 0.03); g.pop();
    const base = new THREE.Matrix4().makeRotationY(s.rot).setPosition(s.x, 0, s.z); roomFrames.push({ m: base, x0: a, x1: b, y: y + 0.02 }); if ((q.light ?? 1) > 0) { const cnt = Math.max(1, Math.round((b - a) / 3)); for (let i = 0; i < cnt; i++) lights.push({ m: base.clone().multiply(new THREE.Matrix4().makeTranslation(a + ((b - a) * (i + 0.5)) / cnt, top - 0.03, -dep * 0.5)), w: 1.2, d: 0.3, k: q.light ?? 1 }); }
  }
  /* roof */
  const X = W / 2, Z = D / 2, ov = metalWall ? 0.3 : 0.45, pitch = Math.tan(THREE.MathUtils.degToRad(o.roofPitchDeg ?? (metalWall ? 20 : 36)));
  if (roof === 'flat') {
    const ph = office ? 1.1 : style === 'mudbrick' ? 0.75 : 0.85; g.quad('roof', [-X, H, Z], [X, H, Z], [X, H, -Z], [-X, H, -Z], -X, -Z); const th = style === 'mudbrick' ? 0.4 : 0.25;
    for (const [x, z, w, d] of [[0, Z - th / 2, W, th], [0, -Z + th / 2, W, th], [X - th / 2, 0, th, D - th * 2], [-X + th / 2, 0, th, D - th * 2]]) { if (style === 'mudbrick') { g.box('wall', x, H, z, w, ph, d, { bevel: 0.1 }); const c = Math.floor(Math.max(w, d) / 1.6); for (let i = 0; i <= c; i++) g.box('wall', x + (w > d ? -w / 2 + 0.3 + ((w - 0.6) * i) / c : 0), H + ph - 0.08, z + (d > w ? -d / 2 + 0.3 + ((d - 0.6) * i) / c : 0), 0.5, 0.42, 0.42, { bevel: 0.09 }); } else { g.box('wall', x, H, z, w, ph, d); g.box('trim', x, H + ph, z, w + (w > d ? 0.12 : 0.1), 0.07, d + 0.1, { bevel: 0.015 }); } }
    if (o.rooftop ?? style !== 'mudbrick') { const c = Math.max(2, Math.round((W * D) / 70)); for (let i = 0; i < c; i++) { const x = (r() - 0.5) * (W - 3), z = (r() - 0.5) * (D - 3), k = r(); if (k < 0.4) { const w = 1 + r() * 1.4, h = 0.8 + r() * 0.8; g.box('metal', x, H, z, w + 0.1, 0.12, 1.1); g.box('unit', x, H + 0.12, z, w, h, 1, { bevel: 0.03 }); g.tube('dark', [x, H + 0.12 + h, z], [x, H + 0.17 + h, z], 0.36, 18, 0.36, true); for (let q = 0; q < 6; q++) g.box('dark', x, H + 0.3 + q * 0.1, z + 0.505, w - 0.2, 0.04, 0.01); } else if (k < 0.7) { g.tube('metal', [x, H, z], [x, H + 0.7, z], 0.12, 10); g.tube('metal', [x, H + 0.7, z], [x, H + 0.86, z], 0.2, 10, 0.05, true); } else { g.tube('metal', [x, H, z], [x, H + 3.2, z], 0.025, 6); for (let q = 0; q < 5; q++) g.tube('metal', [x - 0.4 + q * 0.04, H + 2.2 + q * 0.2, z], [x + 0.4 - q * 0.04, H + 2.2 + q * 0.2, z], 0.008, 4); } } if (!office && W > 9 && D > 7) { const hx = -W * 0.22; g.box('wall', hx, H, -D * 0.12, 2.8, 2.5, 3.2); g.box('trim', hx, H + 2.5, -D * 0.12, 3.1, 0.12, 3.5, { bevel: 0.02 }); g.box('door', hx, H + 0.02, -D * 0.12 + 1.62, 0.95, 2.05, 0.05, { bevel: 0.01 }); } }
  } else if (roof === 'gable' || roof === 'hip') {
    const alongX = W >= D, A = alongX ? X : Z, B = alongX ? Z : X, rise = B * pitch, ins = roof === 'hip' ? Math.min(A - 0.1, B) : 0, t = 0.12; g.push(0, 0, 0, alongX ? 0 : Math.PI / 2); const e = ov, ey = H - e * pitch, len = Math.hypot(B + e, rise + e * pitch), ae = A + (roof === 'hip' ? e : ov * 0.8), rd = roof === 'hip' ? A - ins : ae, hr = H + rise;
    for (const s of [1, -1]) { const uv: [number, number][] = [[-ae, 0], [ae, 0], [rd, len], [-rd, len]]; if (s > 0) g.quad('roof', [-ae, ey + t, B + e], [ae, ey + t, B + e], [rd, hr + t, 0], [-rd, hr + t, 0], 0, 0, uv); else g.quad('roof', [ae, ey + t, -B - e], [-ae, ey + t, -B - e], [-rd, hr + t, 0], [rd, hr + t, 0], 0, 0, uv);
      if (s > 0) g.quad('trim', [rd, hr, 0], [ae, ey, B + e], [-ae, ey, B + e], [-rd, hr, 0]); else g.quad('trim', [-rd, hr, 0], [-ae, ey, -B - e], [ae, ey, -B - e], [rd, hr, 0]);
      g.box('trim', 0, ey - 0.06, s * (B + e), ae * 2, t + 0.08, 0.04); g.tube('metal', [-ae, ey - 0.02, s * (B + e + 0.07)], [ae, ey - 0.02, s * (B + e + 0.07)], 0.065, 8, 0.065, true);
      if (roof === 'hip') { const l2 = Math.hypot(ins + e, rise + e * pitch); if (s > 0) g.tri('roof', [ae, ey + t, B + e], [ae, ey + t, -B - e], [rd, hr + t, 0], [[-B - e, 0], [B + e, 0], [0, l2]]); else g.tri('roof', [-ae, ey + t, -B - e], [-ae, ey + t, B + e], [-rd, hr + t, 0], [[-B - e, 0], [B + e, 0], [0, l2]]); g.box('trim', s * ae, ey - 0.06, 0, 0.04, t + 0.08, (B + e) * 2); }
      else { if (s > 0) g.tri('wall', [A, H, B], [A, H, -B], [A, H + rise, 0]); else g.tri('wall', [-A, H, -B], [-A, H, B], [-A, H + rise, 0]); for (const q of [1, -1]) g.quad('trim', ...((s * q > 0 ? [[s * ae, ey - 0.08, q * (B + e)], [s * ae, ey - 0.08 + 0.0, q * (B + e)], [s * ae, hr + t, 0], [s * ae, hr - 0.12, 0]] : [[s * ae, hr - 0.12, 0], [s * ae, hr + t, 0], [s * ae, ey + t, q * (B + e)], [s * ae, ey - 0.08, q * (B + e)]]) as [Vec3, Vec3, Vec3, Vec3])); } }
    g.tube('roof', [-rd, hr + t + 0.02, 0], [rd, hr + t + 0.02, 0], 0.11, 8, 0.11, true); if (!metalWall) { const cx = A * 0.45; g.box('wall', cx, H + rise * 0.4, B * 0.25, 0.75, rise * 0.6 + 1, 0.6); g.box('trim', cx, H + rise + 1, B * 0.25, 0.9, 0.1, 0.75, { bevel: 0.015 }); for (const q of [-0.18, 0.18]) g.tube('roof', [cx + q, H + rise + 1.1, B * 0.25], [cx + q, H + rise + 1.42, B * 0.25], 0.1, 10, 0.085); } g.pop();
  }
  const object = g.build(styles, `building:${style}`), panes: THREE.Mesh[] = [];
  const paneMat = new THREE.MeshPhysicalMaterial({ color: office ? '#c9d8d8' : '#e6eeee', roughness: 0.03, metalness: 0, transparent: true, opacity: 0.16, ior: 1.7, depthWrite: false, side: THREE.DoubleSide });
  for (const p of paneSpecs) { const q = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, 0.012).translate(0, p.h / 2, 0), paneMat); q.applyMatrix4(p.m); q.userData.surface = 'glass'; q.userData.breakable = true; q.name = 'pane'; q.receiveShadow = false; object.add(q); panes.push(q); }
  for (const l of lights) { const k = l.k.toFixed(2); let m = LIGHT_MAT.get(k); if (!m) LIGHT_MAT.set(k, (m = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff3dc', emissiveIntensity: 3.5 * l.k }))); const q = new THREE.Mesh(new THREE.BoxGeometry(l.w, 0.05, l.d), m); q.applyMatrix4(l.m); q.userData.surface = 'glass'; object.add(q); }
  // Rooms are lit by one light each: cheap and enough to read a silhouette
  roomFrames.forEach((f, i) => { const k = cutouts[i].light ?? 1; if (k <= 0) return; const p = new THREE.PointLight('#fff0d8', 14 * k, 9, 1.8); p.position.set((f.x0 + f.x1) / 2, f.y + fh * 0.72, -Math.min(cutouts[i].depth ?? 6, D) * 0.45).applyMatrix4(f.m); object.add(p); });
  return register({ object, roofY: H, floorHeight: fh, panes,
    roomPoint(i: number, along: number, inward: number) { const f = roomFrames[i]; object.updateWorldMatrix(true, false); return new THREE.Vector3(f.x0 + (f.x1 - f.x0) * along, f.y, -inward).applyMatrix4(f.m).applyMatrix4(object.matrixWorld); },
    dispose() { disposeGroup(object); paneMat.dispose(); } });
}
