/** Road vehicles and boats. Geometry: tools/vehicles/build.py → public/assets/vehicles/<kind>.glb. Documentation: src/world/VEHICLES.md */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clamp01, kit, register, rng, worldUniforms, type WorldPart } from './core';
import { patchSurface } from './materials';
import { crack, findPanes, nearest, outward, prepareCracks, withoutPanes, type Panes } from './panes';

export type VehicleKind = 'pickup' | 'box-truck' | 'tipper-truck' | 'sedan' | 'suv' | 'van';
export type BoatKind = 'launch' | 'rowboat' | 'yacht';

export interface VehicleLights {
  /** 0–1 each. `head` 1 = low beam. */
  head?: number; tail?: number; brake?: number; indicatorLeft?: number; indicatorRight?: number; interior?: number;
}
export interface VehicleOptions {
  kind: VehicleKind;
  /** Body colour. The box/tipper body keeps its own colour, see `cargoColor`. */
  color?: THREE.ColorRepresentation;
  cargoColor?: THREE.ColorRepresentation;
  /** Dust and mud from the sills upwards, 0–1 (default 0.25) */
  dirt?: number;
  headlights?: boolean; taillights?: boolean; interiorLight?: boolean;
  /** Adds one real SpotLight for both headlamps (default false) */
  spot?: boolean;
  /** Visible light shafts in mist, rain and dust, 0–1 (default 0) */
  beams?: number;
  /** Snow lying on this vehicle, 0–1, on top of the global setSnowCover */
  snow?: number;
  /** Rain beads and gloss on this vehicle, 0–1 (default: follows setWetness) */
  wet?: number;
  /** Fictional licence plate text; generated from `seed` by default */
  plate?: string;
  seed?: number;
}
export interface VehiclePart extends WorldPart {
  readonly kind: VehicleKind;
  /** Overall size: x width, y height, z length */
  readonly size: THREE.Vector3;
  /** Roll the wheels by a signed distance in metres (forward = +). Does not move the vehicle. */
  drive(distance: number): void;
  /** Front wheel angle in radians, positive = left */
  steer(angle: number): void;
  setLights(lights: VehicleLights): void;
  /** 0 closed … 1 fully open. Left (driver) is +X. */
  setDoor(amount: number, side?: 'left' | 'right'): void;
  /** Body roll and pitch in radians for braking and cornering; wheels stay on the ground */
  lean(pitch: number, roll: number): void;
  /** Puts all four wheels on the ground: sets height, pitch and roll of `object` for its current x, z and heading. Call after moving it. */
  settle(ground: (x: number, z: number, y?: number) => number): void;
  /** Local position where a person stands to get in on that side */
  doorSpot(side?: 'left' | 'right'): THREE.Vector3;
}

/* ------------------------------------------------------------------ */
/* Shared light effects                                                */
/* ------------------------------------------------------------------ */
let glowTexture: THREE.DataTexture | null = null;
function glowMap(): THREE.DataTexture {
  if (glowTexture) return glowTexture;
  const n = 128, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2), e = clamp01(1 - r);
    const v = Math.min(1, Math.exp(-r * r * 60) + 0.22 * Math.exp(-r * 7) * e + 0.05 * e * e);
    d.set([255, 255, 255, Math.round(v * 255)], (y * n + x) * 4);
  }
  glowTexture = new THREE.DataTexture(d, n, n); glowTexture.magFilter = glowTexture.minFilter = THREE.LinearFilter; glowTexture.needsUpdate = true;
  return glowTexture;
}
export interface Glow { object: THREE.Sprite; set(intensity: number): void; update(camera: THREE.Camera): void }
/** Soft halo around a lamp. `facing` (local direction) dims it when seen from the side or behind. */
export function createGlow(color: THREE.ColorRepresentation, size: number, facing?: THREE.Vector3): Glow {
  const m = new THREE.SpriteMaterial({ map: glowMap(), color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
  const base = m.color.clone(); const s = new THREE.Sprite(m);
  s.scale.setScalar(size); s.userData.noCollide = true; s.userData.bulletproof = false; s.raycast = () => {}; s.visible = false; s.renderOrder = 5;
  let level = 0; const p = new THREE.Vector3(), d = new THREE.Vector3(), c = new THREE.Vector3(), q = new THREE.Quaternion();
  return {
    object: s,
    set(v) { level = v; s.visible = v > 0.001; m.color.copy(base).multiplyScalar(v); },
    update(camera) {
      if (level <= 0.001 || !facing || !s.parent) return;
      s.getWorldPosition(p); camera.getWorldPosition(c).sub(p).normalize();
      d.copy(facing).applyQuaternion(s.parent.getWorldQuaternion(q));
      const seen = Math.pow(clamp01(d.dot(c)), 2.5); s.visible = seen * level > 0.004; m.color.copy(base).multiplyScalar(level * seen);
    },
  };
}
/** Volumetric-looking light shaft along local +Z: length in metres, half angle in radians. */
export function createLightCone(color: THREE.ColorRepresentation, length: number, halfAngle: number, strength = 1, startRadius = 0.08): { object: THREE.Mesh; set(intensity: number): void } {
  const g = new THREE.CylinderGeometry(startRadius, startRadius + Math.tan(halfAngle) * length, length, 40, 1, true);
  g.rotateX(-Math.PI / 2).translate(0, 0, length / 2);
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { tint: { value: new THREE.Color(color) }, level: { value: strength }, len: { value: length } }]);
  const m = new THREE.ShaderMaterial({
    uniforms, fog: false, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec3 vN,vV; varying float vZ; uniform float len; void main(){ vZ=position.z/len; vec4 mv=modelViewMatrix*vec4(position,1.0); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }',
    fragmentShader: 'varying vec3 vN,vV; varying float vZ; uniform vec3 tint; uniform float level; void main(){ float f=pow(abs(dot(normalize(vN),normalize(vV))),2.2); float a=f*pow(1.0-vZ,2.0)/(1.0+vZ*7.0)*smoothstep(0.0,0.01,vZ); gl_FragColor=vec4(tint*a*level,1.0); }',
  });
  const mesh = new THREE.Mesh(g, m); mesh.userData.noCollide = true; mesh.userData.bulletproof = false; mesh.raycast = () => {}; mesh.renderOrder = 4;
  return { object: mesh, set(v) { m.uniforms.level.value = v * strength; mesh.visible = v > 0.001; } };
}

/* ------------------------------------------------------------------ */
/* Loading                                                             */
/* ------------------------------------------------------------------ */
const files = new Map<string, Promise<THREE.Group>>();
let gltf: GLTFLoader | null = null;
/** Raw model group with float attributes; cached. */
export function loadVehicleModel(key: string): Promise<THREE.Group> {
  let p = files.get(key);
  if (!p) {
    gltf ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    p = gltf.loadAsync(`${kit.base}/vehicles/${key}.glb`).then((f) => {
      f.scene.updateMatrixWorld(true);
      f.scene.traverse((o) => {
        const m = o as THREE.Mesh; if (!m.isMesh) return;
        const g = new THREE.BufferGeometry(); g.setIndex(m.geometry.index);
        for (const name of ['position', 'normal', 'uv', 'color']) {
          const a = m.geometry.attributes[name]; if (!a) continue;
          const d = new Float32Array(a.count * a.itemSize); for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) d[i * a.itemSize + c] = a.getComponent(i, c);
          g.setAttribute(name, new THREE.BufferAttribute(d, a.itemSize));
        }
        g.computeBoundingBox(); g.computeBoundingSphere(); m.geometry = g;
      });
      return f.scene;
    });
    p.catch(() => files.delete(key)); files.set(key, p);
  }
  return p;
}

/* ------------------------------------------------------------------ */
/* Materials                                                           */
/* ------------------------------------------------------------------ */
interface Finish { dirt: number; snow: number; wet: number }
const DIRT_PARS = /* glsl */ `varying vec3 vObj; varying vec3 vObjN; uniform vec3 uFinish; float kDirt=0.0; float kBead=0.0;`;
/** Object-space dust, mud, own snow and rain beads. Doors and wheels keep y relative to the ground, so the dirt line runs through. */
export function finish<T extends THREE.MeshStandardMaterial>(m: T, f: Finish, o: { macro?: number; dirtScale?: number; key?: string; fragment?: string; roughnessCode?: string; table?: VehicleTable } = {}): T {
  const t = o.table;
  // Three declares clearcoatNormal only after the normal maps, so the beads reach the clear coat in a later chunk.
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <clearcoat_normal_fragment_maps>', `#include <clearcoat_normal_fragment_maps>
      #ifdef USE_CLEARCOAT
        clearcoatNormal=mix(clearcoatNormal,normal,max(kBead,kSnowAmt));
      #endif`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
      #ifdef USE_CLEARCOAT
        ${t ? 'material.clearcoat=kTb.w; material.clearcoatRoughness=clamp(kTc.w,0.0525,1.0);' : ''}
        material.clearcoat*=1.0-0.95*max(kDirt,kSnowAmt);
      #endif`);
    if (t) shader.fragmentShader = shader.fragmentShader.replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor*=kTb.x;');
  };
  return patchSurface(m, {
    macro: o.macro ?? 0, wet: true, snow: true, key: `veh|${o.key ?? ''}|${o.dirtScale ?? 1}`,
    uniforms: { uFinish: { value: new THREE.Vector3(f.dirt * (o.dirtScale ?? 1), f.snow, f.wet) }, ...(t ? { uA: t.a, uB: t.b, uC: t.c } : {}) },
    vertexPars: `${t ? 'attribute vec4 kit; flat varying float vId;' : ''} varying vec3 vObj; varying vec3 vObjN;`, vertexEnd: t ? 'vId=kit.x; vObj=position-kit.yzw; vObjN=normal;' : 'vObj=position; vObjN=normal;',
    fragmentPars: DIRT_PARS + (t ? `flat varying float vId; uniform vec4 uA[${ID_COUNT}],uB[${ID_COUNT}],uC[${ID_COUNT}];` : ''),
    ...(t ? { emissiveCode: 'totalEmissiveRadiance+=kTc.rgb*(1.0-0.6*kSnowAmt);' } : {}),
    fragment: /* glsl */ `${o.fragment ?? ''}
      float kDirtAmt=${t ? 'kTb.y' : 'uFinish.x'};
      { vec2 dq=vec2(vObj.z*1.0+vObj.x*0.6,vObj.y); float n=kFbm(dq*vec2(2.3,3.1)), n2=kFbm(dq*vec2(17.0,23.0)), n3=kNoise(dq*90.0);
        float low=1.0-smoothstep(0.12,0.75+n*0.55,vObj.y+(n2-0.45)*0.35);
        float film=0.16*smoothstep(0.2,0.7,n)+0.10*max(kN.y,0.0);
        float spl=smoothstep(0.62,0.78,kNoise(dq*38.0)*0.6+n2*0.55)*(1.0-smoothstep(0.3,1.1,vObj.y));
        kDirt=clamp((low*(0.55+0.6*n2)+film+spl*0.5)*kDirtAmt*1.15,0.0,0.96);
        vec3 mud=mix(vec3(0.115,0.085,0.055),vec3(0.27,0.215,0.15),clamp(n*0.8+n3*0.25,0.0,1.0));
        diffuseColor.rgb=mix(diffuseColor.rgb,mud,kDirt);
        if(uFinish.y>0.0){ float sn=kFbm(vObj.xz*2.3+3.0)*0.35+kFbm(vObj.xz*9.0)*0.15; kSnowAmt=smoothstep(0.62,0.80,kN.y+sn-0.25+(uFinish.y-0.5)*0.5); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.80,0.83,0.88),kSnowAmt); } }`,
    roughnessCode: /* glsl */ `${o.roughnessCode ?? ''} roughnessFactor=mix(roughnessFactor,0.88,kDirt); { float w=max(uFinish.z,kitWet); roughnessFactor=mix(roughnessFactor,roughnessFactor*0.55,w); }`,
    normalCode: /* glsl */ `{ float w=max(uFinish.z,kitWet)*(1.0-kSnowAmt); if(w>0.05){ vec3 vp=abs(vObjN); vec2 b=vp.y>0.6?vObj.xz:(vp.x>vp.z?vObj.zy:vObj.xy);
        float fw=length(fwidth(b)); float vis=1.0-smoothstep(0.002,0.007,fw); if(vis>0.0){ vec2 g=b*95.0, c=floor(g); vec2 o2=vec2(0.0);
        float h=kHash(c); vec2 q=fract(g)-0.5-(vec2(kHash(c+2.3),kHash(c+5.1))-0.5)*0.4; float r=0.14+0.24*h; float d=length(q); if(h>0.35&&d<r) o2=q/r*0.55;
        vec3 t1=vp.y>0.6?vec3(1,0,0):(vp.x>vp.z?vec3(0,0,1):vec3(1,0,0)); vec3 t2=vp.y>0.6?vec3(0,0,1):vec3(0,1,0);
        vec3 kw=normalize(kN+(mat3(1.0)*(t1*o2.x+t2*o2.y))*w*vis); normal=normalize(mix(normal,normalize((viewMatrix*vec4(kw,0.0)).xyz),step(0.0001,dot(o2,o2)))); 
        kBead=step(0.0001,dot(o2,o2));
        } } }`,
  });
}

/* One shader draws every opaque part of a vehicle and a second one all of its glass. The vertex attribute `kit` holds the finish index
 * (x) and the origin of the part (yzw); colours, roughness, dirt and lamp levels come from a small table per vehicle. */
interface Entry { color: string; rough: number; metal?: number; dirt?: number; macro?: number; clear?: number; clearRough?: number; opacity?: number; lamp?: string; power?: number }
const FINISHES = {
  paint: { color: '#ffffff', rough: 0.42, metal: 0.35, clear: 1, clearRough: 0.035 }, cargo: { color: '#ffffff', rough: 0.5, macro: 0.12, clear: 0.35, clearRough: 0.3 },
  tipper: { color: '#ffffff', rough: 0.58, metal: 0.15, macro: 0.35, dirt: 1.3 }, black: { color: '#101112', rough: 0.62, dirt: 0.8 }, gloss: { color: '#08090a', rough: 0.12, dirt: 0.6 },
  rubber: { color: '#0d0d0e', rough: 0.86, dirt: 0.7 }, tyre: { color: '#141414', rough: 0.92, macro: 0.2 }, alloy: { color: '#a9adb1', rough: 0.3, metal: 0.9, dirt: 0.55 },
  steel: { color: '#84888c', rough: 0.45, metal: 0.85, dirt: 0.8 }, chrome: { color: '#d4d7da', rough: 0.09, metal: 1, dirt: 0.5 }, steelrim: { color: '#5d6164', rough: 0.42, metal: 0.6, dirt: 1.1 },
  disc: { color: '#6f7072', rough: 0.38, metal: 0.95, dirt: 0.3 }, frame: { color: '#17181a', rough: 0.7, metal: 0.2, dirt: 1.2 },
  interior: { color: '#1a1a1c', rough: 0.82, dirt: 0 }, seat: { color: '#232326', rough: 0.74, dirt: 0 }, headliner: { color: '#8f8c84', rough: 0.95, dirt: 0 },
  gelcoat: { color: '#ffffff', rough: 0.3, macro: 0.08, dirt: 0.4, clear: 0.8, clearRough: 0.08 }, hull2: { color: '#ffffff', rough: 0.4, macro: 0.15, dirt: 0.6, clear: 0.5, clearRough: 0.15 }, antifoul: { color: '#4a1c18', rough: 0.8, macro: 0.4, dirt: 0 },
  teak: { color: '#8a6238', rough: 0.6, macro: 0.3, dirt: 0 }, wood: { color: '#7d5a38', rough: 0.7, macro: 0.35, dirt: 0.5 }, gravel: { color: '#5f5a52', rough: 0.95, macro: 0.4, dirt: 0.4 }, sail: { color: '#d8d5cb', rough: 0.9, macro: 0.2, dirt: 0 },
  /** Opaque stand-in for all glass in the far version */
  farGlass: { color: '#0a0d0e', rough: 0.05, clear: 1, clearRough: 0.03, dirt: 0.35 }, farPlate: { color: '#c9c8c0', rough: 0.45, dirt: 0.6 },
  lampHead: { color: '#d9dde0', rough: 0.25, metal: 0.1, dirt: 0.2, lamp: '#fff1dc', power: 26 }, lampDrl: { color: '#cfd3d6', rough: 0.25, metal: 0.1, dirt: 0.2, lamp: '#f4f7ff', power: 10 },
  lampTail: { color: '#5a0906', rough: 0.25, metal: 0.1, dirt: 0.2, lamp: '#ff1208', power: 6 }, lampBrake: { color: '#5a0906', rough: 0.25, metal: 0.1, dirt: 0.2, lamp: '#ff1608', power: 14 },
  lampTurnL: { color: '#8a4a14', rough: 0.25, metal: 0.1, dirt: 0.2, lamp: '#ff8a10', power: 12 }, lampTurnR: { color: '#8a4a14', rough: 0.25, metal: 0.1, dirt: 0.2, lamp: '#ff8a10', power: 12 },
  lampReverse: { color: '#c9cccf', rough: 0.25, metal: 0.1, dirt: 0.2, lamp: '#ffffff', power: 5 }, lampCabin: { color: '#cfcabc', rough: 0.25, metal: 0.1, dirt: 0.2, lamp: '#ffe2b0', power: 5 },
  navRed: { color: '#6a1410', rough: 0.25, metal: 0.1, dirt: 0.2, lamp: '#ff2015', power: 12 }, navGreen: { color: '#0f5a34', rough: 0.25, metal: 0.1, dirt: 0.2, lamp: '#15ff70', power: 10 }, navWhite: { color: '#d5d5d0', rough: 0.25, metal: 0.1, dirt: 0.2, lamp: '#fff4e0', power: 14 },
  glass: { color: '#0c1412', rough: 0.02, opacity: 0.42, clear: 1, clearRough: 0.02, dirt: 0.35 }, glassDark: { color: '#050607', rough: 0.03, opacity: 0.86, clear: 1, clearRough: 0.02, dirt: 0.35 },
  lens: { color: '#dfe6ea', rough: 0.04, opacity: 0.16, clear: 1, clearRough: 0.02, dirt: 0.3 }, lensRed: { color: '#5e0705', rough: 0.08, opacity: 0.72, clear: 1, clearRough: 0.03, dirt: 0.4 },
} satisfies Record<string, Entry>;
type FinishName = keyof typeof FINISHES;
const NAMES = Object.keys(FINISHES) as FinishName[], ENTRIES = Object.values(FINISHES) as Entry[], ID_COUNT = NAMES.length;
const idOf = (name: string): number => { const i = NAMES.indexOf(name as FinishName); return i < 0 ? NAMES.indexOf('black') : i; };
export interface VehicleTable { a: { value: THREE.Vector4[] }; b: { value: THREE.Vector4[] }; c: { value: THREE.Vector4[] } }
export type LampLevels = Partial<Record<FinishName, number>>;
interface Look { finish: Finish; color: string; cargo: string }

const INTERIOR = ['interior', 'seat', 'headliner'] as const, WARM = new THREE.Color('#ffdca8');
function writeLamps(t: VehicleTable, levels: LampLevels): void {
  const c = new THREE.Color();
  ENTRIES.forEach((e, i) => { if (!e.lamp) return; c.set(e.lamp).multiplyScalar((levels[NAMES[i]] ?? 0) * (e.power ?? 1)); t.c.value[i].set(c.r, c.g, c.b, 1); });
  for (const n of INTERIOR) { c.set(FINISHES[n].color).multiply(WARM).multiplyScalar((levels.interior ?? 0) * 1.6); t.c.value[idOf(n)].set(c.r, c.g, c.b, 1); }
}
function createTable(look: Look, levels: LampLevels): VehicleTable {
  const t: VehicleTable = { a: { value: [] }, b: { value: [] }, c: { value: [] } }, c = new THREE.Color();
  ENTRIES.forEach((e, i) => {
    const n = NAMES[i]; c.set(n === 'paint' || n === 'gelcoat' ? look.color : n === 'cargo' || n === 'tipper' || n === 'hull2' ? look.cargo : e.color);
    t.a.value.push(new THREE.Vector4(c.r, c.g, c.b, e.rough)); t.b.value.push(new THREE.Vector4(e.metal ?? 0, (n === 'tyre' ? Math.min(1, look.finish.dirt + 0.1) * 0.45 : look.finish.dirt * (e.dirt ?? 1)), e.opacity ?? e.macro ?? 0, e.clear ?? 0)); t.c.value.push(new THREE.Vector4(0, 0, 0, e.clearRough ?? 1));
  });
  writeLamps(t, levels); return t;
}
const is = (n: FinishName) => `kId==${idOf(n)}`;
const TABLE_GLSL = 'int kId=int(vId+0.5); vec4 kTa=uA[kId],kTb=uB[kId],kTc=uC[kId]; diffuseColor.rgb=kTa.rgb;';
const OPAQUE_GLSL = /* glsl */ `${TABLE_GLSL}
  if(kTb.z>0.0){ vec2 mq=abs(kN.y)>0.6?kPos.xz:vec2(kPos.x+kPos.z,kPos.y); float m1=kFbm(mq*0.23), m2=kFbm(mq*1.7+9.0); diffuseColor.rgb*=1.0+kTb.z*((m1-0.47)*1.1+(m2-0.47)*0.55); }
  if(${is('tipper')}){ float tw=kFbm(vObj.zy*vec2(3.0,5.0)+vObj.x); float ts=smoothstep(0.60,0.68,tw+0.25*kNoise(vObj.zy*40.0)-0.12); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.17,0.075,0.035),ts*0.85); }
  else if(${is('teak')}){ float pl=abs(fract(vObj.x*13.0)-0.5); diffuseColor.rgb*=0.75+0.35*kNoise(vec2(floor(vObj.x*13.0)*7.0,vObj.z*0.8))+0.2*kNoise(vec2(vObj.x*160.0,vObj.z*5.0)); diffuseColor.rgb=mix(vec3(0.015),diffuseColor.rgb,smoothstep(0.03,0.055,0.5-pl)); }
  else if(${is('wood')}){ diffuseColor.rgb*=0.7+0.5*kNoise(vec2((vObj.x+vObj.y)*70.0,vObj.z*2.5)); }
  else if(${is('gravel')}){ float gv=kNoise(vObj.xz*42.0), g2=kNoise(vObj.xz*19.0+7.0); diffuseColor.rgb*=0.35+0.75*smoothstep(0.2,0.8,gv)+0.35*g2; }`;

/** Materials are shared by every vehicle with the same look and lamp state. */
const sharedMaterials = new Map<string, { material: THREE.MeshPhysicalMaterial; users: number }>();
function acquire(key: string, make: () => THREE.MeshPhysicalMaterial): { material: THREE.MeshPhysicalMaterial; release(): void } {
  let e = sharedMaterials.get(key); if (!e) sharedMaterials.set(key, (e = { material: make(), users: 0 }));
  const entry = e; entry.users++; let live = true;
  return { material: entry.material, release() { if (live && !--entry.users) { sharedMaterials.delete(key); entry.material.dispose(); } live = false; } };
}
interface Skin { opaque: THREE.MeshPhysicalMaterial; glass: THREE.MeshPhysicalMaterial; setLamps(levels: LampLevels): THREE.MeshPhysicalMaterial; dispose(): void }
function createSkin(look: Look, first: LampLevels): Skin {
  const opaque = (levels: LampLevels) => {
    const table = createTable(look, levels), m = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 1, metalness: 1, clearcoat: 1 });
    m.name = 'vehicle'; m.userData.table = table;
    return finish(m, look.finish, { key: 'batch', table, fragment: OPAQUE_GLSL, roughnessCode: `roughnessFactor=kTa.a; if(${is('paint')}) roughnessFactor*=0.9+0.2*kNoise(vObj.xy*900.0+vObj.z*700.0);` });
  };
  const base = JSON.stringify(look), state = (l: LampLevels) => JSON.stringify(Object.entries(l).filter(([, v]) => v).sort());
  const shared = acquire(`o|${base}|${state(first)}`, () => opaque(first)), pane = acquire(`g|${JSON.stringify(look.finish)}`, () => {
    const table = createTable(look, {}), m = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 1, metalness: 1, clearcoat: 1, transparent: true, depthWrite: false }); m.name = 'vehicle-glass';
    return finish(m, look.finish, { key: 'batch-glass', table, fragment: `${TABLE_GLSL} diffuseColor.a=kTb.z;`, roughnessCode: 'roughnessFactor=kTa.a;' });
  });
  let own: THREE.MeshPhysicalMaterial | null = null, now = state(first);
  const skin: Skin = {
    opaque: shared.material, glass: pane.material,
    /** The first change gives this vehicle its own material; later ones only update numbers. */
    setLamps(levels) { const next = state(levels); if (next !== now) { now = next; if (!own) { own = opaque(levels); shared.release(); skin.opaque = own; } else writeLamps(own.userData.table as VehicleTable, levels); } return skin.opaque; },
    dispose() { shared.release(); pane.release(); own?.dispose(); },
  };
  return skin;
}

/* ---------- geometry batching ---------- */
interface Piece { mesh: THREE.Mesh; matrix: THREE.Matrix4; id: number; origin: THREE.Vector3 }
type Batch = Record<'opaque' | 'glass' | 'plate', Piece[]>;
const GLASS = new Set(['glass', 'glassDark', 'lens', 'lensRed']);
const finishName = (m: THREE.Mesh) => (m.material as THREE.Material).name.replace(/\.\d+$/, '');
/** All meshes below `node`, relative to `frame`. `origin` = where the part's own coordinates start, for dirt that does not jump when parts separate. */
function collect(node: THREE.Object3D, frame: THREE.Object3D, origin: THREE.Vector3): Batch {
  const out: Batch = { opaque: [], glass: [], plate: [] }, inverse = frame.matrixWorld.clone().invert();
  node.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; const n = finishName(m); out[n === 'plate' ? 'plate' : GLASS.has(n) ? 'glass' : 'opaque'].push({ mesh: m, matrix: inverse.clone().multiply(m.matrixWorld), id: idOf(n), origin }); });
  return out;
}
/** Merges groups of pieces into one vertex buffer and returns geometries that show the first 1, 2 … n groups. */
function merge(groups: Piece[][], uv = false): THREE.BufferGeometry[] {
  const all = groups.flat(); let verts = 0, count = 0; for (const p of all) { const g = p.mesh.geometry; verts += g.attributes.position.count; count += g.index?.count ?? g.attributes.position.count; }
  const pos = new Float32Array(verts * 3), nor = new Float32Array(verts * 3), kitA = new Float32Array(verts * 4), uvs = uv ? new Float32Array(verts * 2) : null, index = new Uint32Array(count), ends: number[] = [];
  let v = 0, i = 0; const a = new THREE.Vector3(), nm = new THREE.Matrix3();
  for (const group of groups) {
    for (const { mesh, matrix, id, origin } of group) {
      const g = mesh.geometry, p = g.attributes.position, n = g.attributes.normal, t = g.attributes.uv, first = v, flip = matrix.determinant() < 0; nm.getNormalMatrix(matrix);
      for (let j = 0; j < p.count; j++, v++) {
        a.fromBufferAttribute(p, j).applyMatrix4(matrix).toArray(pos, v * 3); a.fromBufferAttribute(n, j).applyMatrix3(nm).normalize().toArray(nor, v * 3);
        kitA[v * 4] = id; kitA[v * 4 + 1] = origin.x; kitA[v * 4 + 2] = origin.y; kitA[v * 4 + 3] = origin.z; if (uvs && t) { uvs[v * 2] = t.getX(j); uvs[v * 2 + 1] = t.getY(j); }
      }
      const c = g.index?.count ?? p.count; for (let j = 0; j < c; j++) { const k = flip ? j - (j % 3) + [0, 2, 1][j % 3] : j; index[i++] = first + (g.index ? g.index.getX(k) : k); }
    }
    ends.push(i);
  }
  const attributes = { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 3), kit: new THREE.BufferAttribute(kitA, 4), ...(uvs ? { uv: new THREE.BufferAttribute(uvs, 2) } : {}) };
  return ends.map((end) => { const g = new THREE.BufferGeometry(); for (const [k, x] of Object.entries(attributes)) g.setAttribute(k, x); g.setIndex(new THREE.BufferAttribute(index.subarray(0, end), 1)); g.computeBoundingBox(); g.computeBoundingSphere(); return g; });
}
/** Slightly shrunk, position-welded copy that is drawn into shadow maps only. */
function casterGeometry(source: THREE.BufferGeometry, skip: Set<number>, shrink = 0.018): THREE.BufferGeometry {
  const p = source.attributes.position, n = source.attributes.normal, k = source.attributes.kit, map = new Map<string, number>(), pos: THREE.Vector3[] = [], nor: THREE.Vector3[] = [], to = new Uint32Array(p.count), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const key = `${Math.round(v.x * 2000)},${Math.round(v.y * 2000)},${Math.round(v.z * 2000)}`; let j = map.get(key); if (j === undefined) { map.set(key, (j = pos.length)); pos.push(v.clone()); nor.push(new THREE.Vector3()); } nor[j].add(v.fromBufferAttribute(n, i)); to[i] = j; }
  const index: number[] = []; for (let i = 0; i < source.index!.count; i += 3) { const [a, b, c] = [0, 1, 2].map((d) => source.index!.getX(i + d)); if (!skip.has(k.getX(a))) index.push(to[a], to[b], to[c]); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos.flatMap((q, i) => q.addScaledVector(nor[i].normalize(), -shrink).toArray()), 3)); g.setIndex(index); g.computeBoundingSphere(); g.computeBoundingBox();
  g.setDrawRange(NEVER, 0); return g;
}
/** A draw range past the end makes three skip the draw call; the caster opens it only while a shadow map renders. */
const NEVER = 1e9;
const casterMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, shadowSide: THREE.DoubleSide }); casterMaterial.name = 'vehicle-shadow';
function createCaster(geometry: THREE.BufferGeometry): THREE.Mesh {
  const m = new THREE.Mesh(geometry, casterMaterial); m.name = 'shadow'; m.castShadow = true; m.userData = { noCollide: true }; m.raycast = () => {};
  m.onBeforeShadow = () => geometry.setDrawRange(0, Infinity); m.onAfterShadow = () => geometry.setDrawRange(NEVER, 0); return m;
}
interface Model {
  /** [body, body + doors, body + doors + wheels] */
  opaque: THREE.BufferGeometry[]; glass: THREE.BufferGeometry[]; panes: Panes; plate: THREE.BufferGeometry | null; far: THREE.BufferGeometry | null; caster: THREE.BufferGeometry;
  doors: Partial<Record<'left' | 'right', { opaque: THREE.BufferGeometry; glass: THREE.BufferGeometry | null; at: THREE.Vector3 }>>;
  wheels: { name: string; geometry: THREE.BufferGeometry; at: THREE.Vector3; turn: THREE.Quaternion }[]; points: Map<string, THREE.Vector3>;
}
const models = new Map<string, Model>();
/** Batched geometry of a model, built once per kind and shared by all instances. */
function modelOf(key: string, source: THREE.Group): Model {
  const known = models.get(key); if (known) return known;
  source.updateMatrixWorld(true);
  const near = source.getObjectByName('near') ?? source, farNode = source.getObjectByName('far') ?? null, zero = new THREE.Vector3(), at = (o: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
  const parts = near.children.filter((c) => c !== farNode), wheelNodes = parts.filter((c) => /^wheel_/.test(c.name)), doorNodes = parts.filter((c) => /^door_F[LR]$/.test(c.name)), rest = parts.filter((c) => !wheelNodes.includes(c) && !doorNodes.includes(c));
  const join = (nodes: THREE.Object3D[], own: boolean, kindOf: keyof Batch) => nodes.flatMap((n) => collect(n, source, own ? at(n) : zero)[kindOf]);
  const body = merge([join(rest, false, 'opaque'), join(doorNodes, true, 'opaque'), join(wheelNodes, true, 'opaque')]), panes = merge([join(rest, false, 'glass'), join(doorNodes, true, 'glass')]), plates = join(parts, false, 'plate');
  const model: Model = { opaque: body, glass: panes, panes: findPanes(panes[1], panes.map((g) => g.index!.count)), plate: plates.length ? merge([plates], true)[0] : null, far: null, caster: body[2], doors: {}, wheels: [], points: new Map() };
  for (const d of doorNodes) { const b = collect(d, d, zero); model.doors[d.name === 'door_FL' ? 'left' : 'right'] = { opaque: merge([b.opaque])[0], glass: b.glass.length ? merge([b.glass])[0] : null, at: at(d) }; }
  const seen = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  for (const w of wheelNodes) { const b = collect(w, w, zero).opaque, id = b[0].mesh.geometry; let g = seen.get(id); if (!g) seen.set(id, (g = merge([b])[0])); model.wheels.push({ name: w.name, geometry: g, at: at(w), turn: w.getWorldQuaternion(new THREE.Quaternion()) }); }
  if (farNode) { const f = collect(farNode, source, zero); for (const g of f.glass) g.id = idOf(finishName(g.mesh) === 'lensRed' ? 'lampTail' : 'farGlass'); for (const g of f.plate) g.id = idOf('farPlate'); model.far = merge([[...f.opaque, ...f.plate, ...f.glass]])[0]; }
  model.caster = casterGeometry(model.far ?? body[2], new Set([idOf('farGlass')]));
  source.traverse((o) => { if (o.name.startsWith('at_')) model.points.set(o.name, at(o)); });
  prepareCracks(); models.set(key, model); return model;
}
function draw(geometry: THREE.BufferGeometry, material: THREE.Material, name: string, collide: boolean): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material), glass = material.transparent; m.name = name; m.receiveShadow = true; m.renderOrder = glass ? 2 : 0;
  m.userData = { surface: glass ? 'glass' : 'metal', breakable: glass, noCollide: !collide }; return m;
}
function plateTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 112; const g = c.getContext('2d')!;
  g.fillStyle = '#e9e8e0'; g.fillRect(0, 0, 512, 112); g.strokeStyle = '#1a1a1a'; g.lineWidth = 6; g.beginPath(); g.roundRect(7, 7, 498, 98, 14); g.stroke();
  g.fillStyle = '#3c5a50'; g.beginPath(); g.roundRect(12, 12, 44, 88, 8); g.fill(); g.fillStyle = '#e9e8e0'; g.font = '700 24px Arial'; g.textAlign = 'center'; g.fillText('KV', 34, 84);
  g.fillStyle = '#15161a'; g.font = '700 82px "DIN Alternate","Arial Narrow",Arial'; g.textBaseline = 'middle'; g.fillText(text, 284, 59, 420);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = kit.anisotropy; return t;
}
const PAINTS = ['#1b1d20', '#6d7276', '#c9cbca', '#28374a', '#5b1f1d', '#3b4238', '#8d8472', '#e2e2de'];

/** Screen height in pixels (1080p equivalent) of a sphere, scope zoom included */
const probe = new THREE.Vector3(), probe2 = new THREE.Vector3();
export function projectedSize(object: THREE.Object3D, radius: number, camera: THREE.Camera): number {
  const c = camera as THREE.PerspectiveCamera;
  const d = object.getWorldPosition(probe).distanceTo(c.getWorldPosition(probe2));
  return (radius / Math.max(d, 0.1) / Math.tan(THREE.MathUtils.degToRad((c.fov ?? 50) / (c.zoom ?? 1)) / 2)) * 1080;
}
/** Shows or hides through layers, so that hidden levels still stop bullets and static shadow maps stay correct. */
export function setLayer(root: THREE.Object3D, on: boolean): void { root.traverse((o) => { o.layers.mask = on ? 1 : 0; }); }

/* ------------------------------------------------------------------ */
/* Simple stand-in, used only while a GLB is missing                   */
/* ------------------------------------------------------------------ */
const SPEC: Record<VehicleKind, { size: [number, number, number]; wheel: number; axle: [number, number]; track: number }> = {
  sedan: { size: [1.84, 1.45, 4.75], wheel: 0.335, axle: [1.42, -1.41], track: 0.79 }, suv: { size: [1.92, 1.72, 4.72], wheel: 0.37, axle: [1.4, -1.38], track: 0.82 },
  pickup: { size: [1.92, 1.82, 5.35], wheel: 0.39, axle: [1.72, -1.5], track: 0.81 }, van: { size: [2.04, 2.5, 5.9], wheel: 0.35, axle: [1.95, -1.7], track: 0.86 },
  'box-truck': { size: [2.4, 3.35, 7.6], wheel: 0.42, axle: [2.75, -1.65], track: 0.98 }, 'tipper-truck': { size: [2.5, 3.1, 7.4], wheel: 0.51, axle: [2.6, -1.75], track: 1.02 },
};
function standIn(kind: VehicleKind): THREE.Group {
  const s = SPEC[kind], g = new THREE.Group(); const add = (p: THREE.Object3D, geo: THREE.BufferGeometry, mat: string, x: number, y: number, z: number, name = '') => { const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: mat })); m.name = name; m.position.set(x, y, z); p.add(m); return m; };
  const [w, h, l] = s.size, truck = kind.endsWith('truck');
  if (truck) { add(g, new THREE.BoxGeometry(w * 0.92, h * 0.6, 1.9), 'paint', 0, 0.55 + h * 0.3, l / 2 - 1); add(g, new THREE.BoxGeometry(w, h * 0.62, l - 2.3), 'cargo', 0, h * 0.69, -1.15); add(g, new THREE.BoxGeometry(0.9, 0.25, l - 0.6), 'frame', 0, 0.75, 0); }
  else { add(g, new THREE.BoxGeometry(w, h * 0.42, l), 'paint', 0, 0.25 + h * 0.21, 0); add(g, new THREE.BoxGeometry(w * 0.8, h * 0.4, l * (kind === 'van' ? 0.85 : 0.5)), 'glass', 0, h * 0.8, -l * 0.05); }
  for (const [n, x, z] of [['wheel_FL', 1, 0], ['wheel_FR', -1, 0], ['wheel_RL', 1, 1], ['wheel_RR', -1, 1]] as const) add(g, new THREE.CylinderGeometry(s.wheel, s.wheel, 0.24, 24).rotateZ(Math.PI / 2), 'tyre', x * s.track, s.wheel, s.axle[z], n);
  return g;
}

/* ------------------------------------------------------------------ */
/* createVehicle                                                       */
/* ------------------------------------------------------------------ */
const letters = 'ABCDEFHJKLMNPRSTUVXYZ';
export function plateCode(seed: number): string {
  const r = rng(seed * 31 + 7), L = () => letters[Math.floor(r() * letters.length)], D = () => Math.floor(r() * 10);
  return `${L()}${L()} ${D()}${D()}${D()} ${L()}${L()}`;
}
export async function createVehicle(options: VehicleOptions): Promise<VehiclePart> {
  const { kind, seed = 1 } = options;
  const source = await loadVehicleModel(kind).catch((e) => { console.warn(`[vehicles] ${kind}.glb missing, using a stand-in`, e); return standIn(kind); });
  const spec = SPEC[kind], css = (c: THREE.ColorRepresentation) => `#${new THREE.Color(c).getHexString()}`;
  const model = modelOf(kind, source), root = new THREE.Group(); root.name = `vehicle:${kind}`;
  const look: Look = { finish: { dirt: options.dirt ?? 0.25, snow: options.snow ?? 0, wet: options.wet ?? 0 }, color: css(options.color ?? PAINTS[seed % PAINTS.length]), cargo: css(options.cargoColor ?? (kind === 'tipper-truck' ? '#a8581f' : '#d6d6d1')) };
  const state: Required<VehicleLights> = { head: options.headlights ? 1 : 0, tail: options.taillights ?? options.headlights ? 1 : 0, brake: 0, indicatorLeft: 0, indicatorRight: 0, interior: options.interiorLight ? 1 : 0 };
  const lamps = (): LampLevels => ({ lampHead: state.head, lampDrl: state.head * 0.6, lampTail: state.tail, lampBrake: Math.max(state.brake, state.tail * 0.12), lampTurnL: state.indicatorLeft, lampTurnR: state.indicatorRight, lampCabin: state.interior, interior: state.interior });
  const skin = createSkin(look, lamps());
  const plateMaterial = finish(new THREE.MeshStandardMaterial({ color: '#ffffff', map: plateTexture(options.plate ?? plateCode(seed)), roughness: 0.45 }), look.finish, { dirtScale: 0.6, key: 'plate' });

  // `shell` is what you see: one mesh for everything until the wheels roll (then body + 4 wheels) or a door opens (then body + doors + wheels).
  // The separate parts always exist for bullets, invisible while the shell covers them.
  const sprung = new THREE.Group(); sprung.name = 'sprung'; root.add(sprung);
  const last = model.opaque.length - 1, shell = draw(model.opaque[last], skin.opaque, 'shell', false), panes = draw(model.glass[1], skin.glass, 'panes', false); sprung.add(shell, panes);
  const plates = model.plate ? draw(model.plate, plateMaterial, 'plates', false) : null; if (plates) sprung.add(plates);
  // Every window of its own, so that a round breaks one of them. The glass of the doors follows below.
  const gone = new Set<number>(), glazed = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  const glazing = (g: THREE.BufferGeometry) => { if (!gone.size) return g; const left = withoutPanes(g, model.panes.of, gone, glazed.get(g)); glazed.set(g, left); return left; };
  const windows = model.panes.list.map((p) => (p.group ? null : draw(p.geometry, skin.glass, 'glass', true)));
  const hits = [draw(model.opaque[0], skin.opaque, 'body', true), ...windows.filter((m) => m !== null)]; sprung.add(...hits); hits.forEach((m) => setLayer(m, false));
  const far = model.far ? draw(model.far, skin.opaque, 'far', false) : null; if (far) { sprung.add(far); setLayer(far, false); }
  const caster = createCaster(model.caster); sprung.add(caster);
  const wheels = model.wheels.map((x) => {
    const pivot = new THREE.Group(), spin = new THREE.Group(), mesh = draw(x.geometry, skin.opaque, x.name, true); pivot.position.copy(x.at); mesh.quaternion.copy(x.turn); spin.add(mesh); pivot.add(spin); root.add(pivot); setLayer(mesh, false);
    return { spin, pivot, mesh, front: x.name[6] === 'F', radius: x.at.y };
  });
  const doors: Partial<Record<'left' | 'right', { group: THREE.Group; opaque: THREE.Mesh; meshes: THREE.Mesh[]; amount: number }>> = {};
  for (const side of ['left', 'right'] as const) {
    const d = model.doors[side]; if (!d) continue; const group = new THREE.Group(); group.name = `door-${side}`; group.position.copy(d.at);
    const opaque = draw(d.opaque, skin.opaque, `door-${side}`, true), meshes = [opaque, ...(d.glass ? [draw(d.glass, skin.glass, `door-glass-${side}`, true)] : [])]; group.add(...meshes); meshes.forEach((m) => setLayer(m, false)); sprung.add(group); doors[side] = { group, opaque, meshes, amount: 0 };
  }
  let near = true, rolling = false;
  const arrange = () => {
    const open = Object.values(doors).some((d) => d.amount > 0.001), split = open || rolling;
    shell.geometry = model.opaque[open ? 0 : split ? 1 : last]; panes.geometry = glazing(model.glass[open ? 0 : 1]);
    for (const m of [shell, panes, plates]) if (m) setLayer(m, near);
    for (const x of wheels) setLayer(x.mesh, near && split);
    for (const d of Object.values(doors)) { d.meshes.forEach((m) => setLayer(m, near && open)); d.opaque.castShadow = caster.castShadow && d.amount > 0.001; }
    if (far) setLayer(far, !near);
  };
  const roll = () => { if (!rolling) { rolling = true; arrange(); } };

  // The first round covers a side window with cracks, the next one knocks it out. A windscreen only collects cracks.
  // The replay mends what broke during the last shot and breaks it again at the same points.
  interface Hurt { pane: number; cracks: THREE.Mesh | null; before: number }
  const hurt = new Map<string, Hurt>(), worn = model.panes.list.map(() => 0), webs = new Map<number, THREE.Mesh>(), name = (p: THREE.Vector3) => p.toArray().join();
  const wear = (i: number, level: number) => {
    worn[i] = level; const out = level > 1, web = webs.get(i); if (web) { if (level === 1) (Object.values(doors).find((d) => d.meshes.some((m) => m.userData.pane === i))?.group ?? sprung).add(web); else web.removeFromParent(); }
    if (out === gone.has(i)) return; if (out) gone.add(i); else gone.delete(i);
    for (const m of [windows[i], ...Object.values(doors).flatMap((d) => d.meshes)]) if (m && (m === windows[i] || m.userData.pane === i)) m.visible = !out; arrange();
  };
  const breaks = (m: THREE.Mesh, shift: THREE.Vector3) => {
    m.userData.onBreak = (point: THREE.Vector3) => {
      const key = name(point); let h = hurt.get(key);
      if (!h) {
        const at = m.worldToLocal(point.clone()).add(shift), pane = nearest(model.panes.list, at), p = model.panes.list[pane]; h = { pane, before: worn[pane], cracks: null };
        if (p.laminated || !worn[pane]) { h.cracks = crack(p, at, outward(p, at)); h.cracks.position.copy(shift).negate(); if (!p.laminated) webs.set(pane, h.cracks); } hurt.set(key, h);
      }
      if (model.panes.list[h.pane].laminated) sprung.add(h.cracks!); else wear(h.pane, h.before + 1);
    };
    m.userData.onMend = (point: THREE.Vector3) => { const h = hurt.get(name(point)); if (!h) return; if (model.panes.list[h.pane].laminated) h.cracks!.removeFromParent(); else wear(h.pane, Math.min(worn[h.pane], h.before)); };
  };
  windows.forEach((m) => m && breaks(m, new THREE.Vector3()));
  for (const d of Object.values(doors)) for (const m of d.meshes) if (m !== d.opaque) { m.userData.pane = nearest(model.panes.list, m.geometry.boundingBox!.getCenter(new THREE.Vector3()).add(d.group.position)); breaks(m, d.group.position.clone()); }

  // Lamp positions come from empties in the model, with sensible defaults.
  const at = (name: string, d: THREE.Vector3) => model.points.get(name)?.clone() ?? d;
  const [w, , l] = spec.size, front = new THREE.Vector3(0, 0, 1), back = new THREE.Vector3(0, 0, -1);
  const hl = at('at_head', new THREE.Vector3(w * 0.36, 0.72, l / 2)), tl = at('at_tail', new THREE.Vector3(w * 0.4, 0.85, -l / 2));
  const glows = { head: [] as Glow[], tail: [] as Glow[], left: [] as Glow[], right: [] as Glow[] };
  for (const s of [1, -1]) {
    const h = createGlow('#ffeed6', 1.5, front); h.object.position.set(hl.x * s, hl.y, hl.z + 0.06); sprung.add(h.object); glows.head.push(h);
    const t = createGlow('#ff2010', 0.75, back); t.object.position.set(tl.x * s, tl.y, tl.z - 0.06); sprung.add(t.object); glows.tail.push(t);
    for (const [p, z, dir] of [[hl, 0.05, front], [tl, -0.05, back]] as const) { const i = createGlow('#ff8a18', 0.6, dir); i.object.position.set(p.x * s * 1.04, p.y, p.z + z); sprung.add(i.object); (s > 0 ? glows.left : glows.right).push(i); }
  }
  const cones: ReturnType<typeof createLightCone>[] = [];
  if (options.beams) for (const s of [1, -1]) { const c = createLightCone('#ffeed6', 26, 0.16, options.beams * 0.16, 0.05); c.object.position.set(hl.x * s, hl.y, hl.z + 0.02); c.object.rotation.set(0.03, 0, 0); sprung.add(c.object); cones.push(c); }
  let spot: THREE.SpotLight | null = null;
  if (options.spot) { spot = new THREE.SpotLight('#fff0da', 0, 70, 0.55, 0.75, 1.6); spot.position.set(0, hl.y + 0.05, hl.z + 0.1); spot.target.position.set(0, 0, hl.z + 16); sprung.add(spot, spot.target); }

  const radius = Math.hypot(...spec.size) / 2, every = [...glows.head, ...glows.tail, ...glows.left, ...glows.right];
  const part: VehiclePart = register({
    object: root, kind, size: new THREE.Vector3(...spec.size),
    drive(distance) { if (distance) roll(); for (const x of wheels) x.spin.rotation.x = (x.spin.rotation.x + distance / x.radius) % (Math.PI * 2); },
    steer(angle) { if (Math.abs(angle) > 1e-4) roll(); for (const x of wheels) if (x.front) x.pivot.rotation.y = angle; },
    setLights(next) {
      Object.assign(state, next);
      const m = skin.setLamps(lamps()); for (const x of [shell, hits[0], far, ...wheels.map((y) => y.mesh), ...Object.values(doors).map((d) => d.opaque)]) if (x) x.material = m;
      const night = 0.35 + 0.65 * worldUniforms.kitNight.value;
      glows.head.forEach((g) => g.set(state.head * 2.6 * night)); glows.tail.forEach((g) => g.set((state.tail * 0.5 + state.brake * 1.1) * night));
      glows.left.forEach((g) => g.set(state.indicatorLeft * night)); glows.right.forEach((g) => g.set(state.indicatorRight * night));
      cones.forEach((c) => c.set(state.head)); if (spot) spot.intensity = state.head * 900;
    },
    setDoor(amount, side = 'left') { const d = doors[side]; if (!d) return; const was = d.amount > 0.001; d.amount = clamp01(amount); d.group.rotation.y = (side === 'left' ? -1 : 1) * d.amount * 1.12; if (was !== d.amount > 0.001) arrange(); },
    lean(pitch, sway) { if (pitch || sway) roll(); sprung.rotation.set(pitch, 0, sway); },
    settle(ground) {
      const [f, r] = spec.axle, t = spec.track, h = new THREE.Vector3(0, 0, 1).applyQuaternion(root.quaternion).setY(0).normalize(), p = root.position;
      const at = (side: number, along: number) => new THREE.Vector3(p.x + h.z * side + h.x * along, 0, p.z - h.x * side + h.z * along);
      const [fl, fr, rl, rr] = [at(t, f), at(-t, f), at(t, r), at(-t, r)].map((v) => v.setY(ground(v.x, v.z, p.y)));
      const fwd = fl.clone().add(fr).sub(rl).sub(rr).normalize(), left = fl.clone().add(rl).sub(fr).sub(rr).normalize(), up = fwd.clone().cross(left).normalize();
      left.crossVectors(up, fwd); root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(left, up, fwd));
      p.y = ((fl.y + fr.y) * -r + (rl.y + rr.y) * f) / (2 * (f - r));
    },
    doorSpot(side = 'left') { const d = doors[side]; const s = side === 'left' ? 1 : -1; return new THREE.Vector3(s * (w / 2 + 0.45), 0, d ? d.group.position.z - 0.75 : 0.2); },
    update(_dt, _time, camera) {
      // Through the scope the player studies the car, so the detailed model stays longer than for the naked eye.
      if (far) { const c = camera as THREE.PerspectiveCamera, limit = (c.fov ?? 50) / (c.zoom ?? 1) < 15 ? 130 : 220, next = hurt.size > 0 || projectedSize(root, radius, camera) > (near ? limit : limit * 1.14); if (next !== near) { near = next; arrange(); } }
      for (const g of every) g.update(camera);
    },
    dispose() { for (const h of hurt.values()) h.cracks?.geometry.dispose(); for (const g of glazed.values()) g.dispose(); skin.dispose(); plateMaterial.map?.dispose(); plateMaterial.dispose(); cones.forEach((c) => { c.object.geometry.dispose(); (c.object.material as THREE.Material).dispose(); }); },
  });
  part.setLights({});
  return part;
}

/* ------------------------------------------------------------------ */
/* Boats                                                               */
/* ------------------------------------------------------------------ */
export interface BoatOptions {
  color?: THREE.ColorRepresentation;
  /** Stripe / superstructure colour */
  trim?: THREE.ColorRepresentation;
  /** Navigation and cabin lights */
  lights?: boolean;
  /** Bobbing amount, 1 = light chop */
  bob?: number;
  seed?: number;
}
export interface BoatPart extends WorldPart {
  readonly kind: BoatKind;
  /** Child group that bobs. Attach passengers here (actors need world positions: use `deckPoint`). */
  readonly deck: THREE.Object3D;
  /** Speed through the water in m/s: wake, bow wave and trim angle. */
  setSpeed(metresPerSecond: number): void;
  setLights(on: number): void;
  /** World position of a standing place: 'helm' or 'stern' */
  deckPoint(name: 'helm' | 'stern', out: THREE.Vector3): THREE.Vector3;
}
const BOATS: Record<BoatKind, { size: [number, number, number]; helm: [number, number, number]; stern: [number, number, number] }> = {
  launch: { size: [2.7, 2.6, 8.6], helm: [0.45, 0.42, -0.55], stern: [0, 0.42, -2.9] },
  rowboat: { size: [1.45, 0.62, 3.9], helm: [0, 0.12, -0.2], stern: [0, 0.12, -1.2] },
  yacht: { size: [3.1, 14, 10.2], helm: [0, 0.75, -3.2], stern: [0, 0.75, -4.1] },
};
function boatStandIn(kind: BoatKind): THREE.Group {
  const g = new THREE.Group(), [w, , l] = BOATS[kind].size; const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.9, l), new THREE.MeshStandardMaterial({ name: 'gelcoat' })); m.position.y = 0.2; g.add(m);
  if (kind === 'yacht') { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 12.5), new THREE.MeshStandardMaterial({ name: 'alloy' })); p.position.set(0, 7, 0.6); g.add(p); }
  return g;
}
const WAKE_PARS = /* glsl */ `varying vec3 vObj; uniform float uSpeed,uLen,uHalf;`;
function createWake(length: number, width: number): { object: THREE.Mesh; set(speed: number): void; dispose(): void } {
  const L = 46, W = 26, g = new THREE.PlaneGeometry(W, L, 60, 150).rotateX(-Math.PI / 2).translate(0, 0, -L / 2 + length / 2 + 0.6);
  const u = { uSpeed: { value: 0 }, uLen: { value: length }, uHalf: { value: width / 2 } };
  const m = new THREE.MeshStandardMaterial({ color: '#dfe7e8', roughness: 0.55, transparent: true, depthWrite: false });
  patchSurface(m, {
    macro: 0, wet: false, snow: false, key: 'wake', uniforms: u, vertexPars: WAKE_PARS, fragmentPars: WAKE_PARS,
    vertexBegin: `vObj=position; { float b=uLen*0.5-position.z, s=clamp(uSpeed/8.0,0.0,1.0); float arm=uHalf*0.35+max(b,0.0)*0.30; float d=(abs(position.x)-arm)/(0.32+max(b,0.0)*0.035);
      transformed.y+=0.03+s*0.34*exp(-d*d)*exp(-max(b,0.0)*0.05)*smoothstep(-0.6,1.0,b)+s*0.05*sin(b*1.3-kitTime*3.0)*exp(-abs(position.x)*0.6)*smoothstep(uLen,uLen+3.0,b); }`,
    fragment: /* glsl */ `{ float b=uLen*0.5-vObj.z, s=clamp(uSpeed/8.0,0.0,1.0), ax=abs(vObj.x); float arm=uHalf*0.35+max(b,0.0)*0.30; float d=(ax-arm)/(0.30+max(b,0.0)*0.03);
      vec2 fp=vec2(vObj.x*1.6,(vObj.z+0.0)*0.9+kitTime*uSpeed*0.9); float n=kFbm(fp*1.7), n2=kFbm(fp*vec2(6.0,5.0)+n*2.0), n3=kNoise(fp*vec2(23.0,17.0));
      float crest=exp(-d*d)*exp(-max(b,0.0)*0.075)*1.25; float along=exp(-pow((ax-uHalf*0.96)*3.2,2.0))*step(b,uLen)*smoothstep(0.0,1.5,b)*0.8;
      float churn=exp(-pow(ax/(uHalf*0.75+max(b-uLen,0.0)*0.045),4.0))*smoothstep(uLen-0.4,uLen+0.3,b)*exp(-max(b-uLen,0.0)*0.075)*1.25;
      float f=max(max(crest,along),churn)*s*1.35; float lace=smoothstep(0.66-f*0.34,0.90-f*0.30,n*0.45+n2*0.50+n3*0.16)*(0.45+0.55*smoothstep(0.25,0.6,kNoise(fp*vec2(9.0,2.2)+n*3.0))); float edge=smoothstep(0.0,3.0,uLen*0.5+46.0-0.0-b)*smoothstep(13.0,10.0,ax);
      diffuseColor.a=clamp(lace*smoothstep(0.02,0.45,f)*0.95+f*0.09,0.0,0.88)*edge*step(-0.5,b); diffuseColor.rgb*=0.55+0.4*n2; if(diffuseColor.a<0.004) discard; }`,
  });
  const o = new THREE.Mesh(g, m); o.receiveShadow = true; o.renderOrder = 3; o.userData.noCollide = true; o.userData.bulletproof = false; o.raycast = () => {}; o.visible = false; o.frustumCulled = false;
  return { object: o, set(v) { u.uSpeed.value = v; o.visible = Math.abs(v) > 0.15; }, dispose() { g.dispose(); m.dispose(); } };
}
const boatModels = new Map<string, { opaque: THREE.BufferGeometry; glass: THREE.BufferGeometry | null; points: Map<string, THREE.Vector3> }>();
function boatGeometry(kind: string, source: THREE.Group) {
  let b = boatModels.get(kind);
  if (!b) {
    const c = collect(source, source, new THREE.Vector3()), points = new Map<string, THREE.Vector3>(); source.traverse((o) => { if (o.name.startsWith('at_')) points.set(o.name, new THREE.Vector3().setFromMatrixPosition(o.matrixWorld)); });
    boatModels.set(kind, (b = { opaque: merge([c.opaque])[0], glass: c.glass.length ? merge([c.glass])[0] : null, points }));
  }
  return b;
}
/** Boat with its waterline at y = 0, bow towards +Z. */
export async function createBoat(kind: BoatKind, options: BoatOptions = {}): Promise<BoatPart> {
  const spec = BOATS[kind], seed = options.seed ?? 1;
  const source = await loadVehicleModel(kind).catch((e) => { console.warn(`[vehicles] ${kind}.glb missing, using a stand-in`, e); return boatStandIn(kind); });
  const css = (c: THREE.ColorRepresentation) => `#${new THREE.Color(c).getHexString()}`, on = options.lights ? 1 : 0, nav4 = (v: number): LampLevels => ({ navRed: v, navGreen: v, navWhite: v, lampCabin: v });
  const skin = createSkin({ finish: { dirt: 0.12, snow: 0, wet: 0 }, color: css(options.color ?? (kind === 'rowboat' ? '#50685f' : '#e6e6e0')), cargo: css(options.trim ?? '#1f3347') }, nav4(on));
  source.updateMatrixWorld(true); const boat = boatGeometry(kind, source);
  const root = new THREE.Group(); root.name = `boat:${kind}`; const deck = new THREE.Group(); deck.name = 'deck'; root.add(deck);
  const hull = draw(boat.opaque, skin.opaque, 'hull', true); hull.castShadow = true; deck.add(hull); if (boat.glass) deck.add(draw(boat.glass, skin.glass, 'glass', true));
  const wake = createWake(spec.size[2], spec.size[0]); root.add(wake.object);
  const nav: Glow[] = [];
  const lampAt = (name: string, color: string, size: number, dir?: THREE.Vector3) => { const o = boat.points.get(name); if (!o) return; const g = createGlow(color, size, dir); g.object.position.copy(o); deck.add(g.object); nav.push(g); };
  lampAt('at_navRed', '#ff2015', 0.7, new THREE.Vector3(0.7, 0, 0.7)); lampAt('at_navGreen', '#20ff80', 0.7, new THREE.Vector3(-0.7, 0, 0.7)); lampAt('at_navWhite', '#fff1d8', 0.9);
  let speed = 0; const phase = rng(seed)() * 50, bob = options.bob ?? 1, k = kind === 'rowboat' ? 1.5 : kind === 'yacht' ? 0.55 : 1;
  const part: BoatPart = register({
    object: root, kind, deck,
    setSpeed(v) { speed = v; wake.set(v); },
    setLights(v) { hull.material = skin.setLamps(nav4(v)); nav.forEach((g) => g.set(v)); },
    deckPoint(name, out) { const p = spec[name]; return deck.localToWorld(out.set(p[0], p[1], p[2])); },
    update(_dt, time, camera) {
      const t = time + phase, plane = clamp01(speed / 9);
      deck.position.y = (Math.sin(t * 1.13) * 0.035 + Math.sin(t * 1.9 + 1) * 0.018) * bob * k + plane * 0.12;
      deck.rotation.set(-plane * 0.075 + (Math.sin(t * 0.97 + 2) * 0.012 + Math.sin(t * 5.1) * 0.006 * plane) * bob * k, 0, (Math.sin(t * 0.83) * 0.022 + Math.sin(t * 1.61 + 0.6) * 0.012) * bob * k);
      nav.forEach((g) => g.update(camera));
    },
    dispose() { wake.dispose(); skin.dispose(); },
  });
  part.setLights(on);
  return part;
}
/** 8.6 m motor launch with an open cockpit behind the wheelhouse. */
export const createLaunch = (options?: BoatOptions): Promise<BoatPart> => createBoat('launch', options);
