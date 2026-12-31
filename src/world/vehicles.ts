/** Road vehicles and boats. Geometry: tools/vehicles/build.py → public/assets/vehicles/<kind>.glb. Documentation: src/world/VEHICLES.md */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { SurfaceKind } from '../core/types';
import { clamp01, kit, register, rng, worldUniforms, type WorldPart } from './core';
import { patchSurface } from './materials';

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
      if (!s.visible || !facing || !s.parent) return;
      s.getWorldPosition(p); camera.getWorldPosition(c).sub(p).normalize();
      d.copy(facing).applyQuaternion(s.parent.getWorldQuaternion(q));
      m.color.copy(base).multiplyScalar(level * (0.04 + 0.96 * Math.pow(clamp01(d.dot(c)), 2.5)));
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
export function finish<T extends THREE.MeshStandardMaterial>(m: T, f: Finish, o: { macro?: number; dirtScale?: number; key?: string; fragment?: string; roughnessCode?: string } = {}): T {
  // Three declares clearcoatNormal only after the normal maps, so the beads reach the clear coat in a later chunk.
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <clearcoat_normal_fragment_maps>', `#include <clearcoat_normal_fragment_maps>
      #ifdef USE_CLEARCOAT
        clearcoatNormal=mix(clearcoatNormal,normal,max(kBead,kSnowAmt));
      #endif`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
      #ifdef USE_CLEARCOAT
        material.clearcoat*=1.0-0.95*max(kDirt,kSnowAmt);
      #endif`);
  };
  return patchSurface(m, {
    macro: o.macro ?? 0, wet: true, snow: true, key: `veh|${o.key ?? ''}|${o.dirtScale ?? 1}`,
    uniforms: { uFinish: { value: new THREE.Vector3(f.dirt * (o.dirtScale ?? 1), f.snow, f.wet) } },
    vertexPars: 'varying vec3 vObj; varying vec3 vObjN;', vertexEnd: 'vObj=position; vObjN=normal;',
    fragmentPars: DIRT_PARS,
    fragment: /* glsl */ `${o.fragment ?? ''}
      { vec2 dq=vec2(vObj.z*1.0+vObj.x*0.6,vObj.y); float n=kFbm(dq*vec2(2.3,3.1)), n2=kFbm(dq*vec2(17.0,23.0)), n3=kNoise(dq*90.0);
        float low=1.0-smoothstep(0.12,0.75+n*0.55,vObj.y+(n2-0.45)*0.35);
        float film=0.16*smoothstep(0.2,0.7,n)+0.10*max(kN.y,0.0);
        float spl=smoothstep(0.62,0.78,kNoise(dq*38.0)*0.6+n2*0.55)*(1.0-smoothstep(0.3,1.1,vObj.y));
        kDirt=clamp((low*(0.55+0.6*n2)+film+spl*0.5)*uFinish.x*1.15,0.0,0.96);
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

export type VehicleMaterials = Record<string, THREE.MeshStandardMaterial>;
/** Surface kind per material name, 'metal' when missing */
const SURFACES: Record<string, SurfaceKind> = { glass: 'glass', glassDark: 'glass', lens: 'glass', rubber: 'metal', seat: 'fabric', interior: 'fabric', wood: 'wood', teak: 'wood', sail: 'fabric', gelcoat: 'metal' };
/** Lamp materials are created per vehicle so each can be switched on its own. */
const LAMPS: Record<string, { color: string; off: string; power: number }> = {
  lampHead: { color: '#fff1dc', off: '#d9dde0', power: 26 }, lampDrl: { color: '#f4f7ff', off: '#cfd3d6', power: 10 },
  lampTail: { color: '#ff1208', off: '#5a0906', power: 6 }, lampBrake: { color: '#ff1608', off: '#5a0906', power: 14 },
  lampTurnL: { color: '#ff8a10', off: '#8a4a14', power: 12 }, lampTurnR: { color: '#ff8a10', off: '#8a4a14', power: 12 },
  lampReverse: { color: '#ffffff', off: '#c9cccf', power: 5 }, lampCabin: { color: '#ffe2b0', off: '#cfcabc', power: 5 },
  navRed: { color: '#ff2015', off: '#6a1410', power: 12 }, navGreen: { color: '#15ff70', off: '#0f5a34', power: 10 }, navWhite: { color: '#fff4e0', off: '#d5d5d0', power: 14 },
};
function plateTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 112; const g = c.getContext('2d')!;
  g.fillStyle = '#e9e8e0'; g.fillRect(0, 0, 512, 112); g.strokeStyle = '#1a1a1a'; g.lineWidth = 6; g.beginPath(); g.roundRect(7, 7, 498, 98, 14); g.stroke();
  g.fillStyle = '#3c5a50'; g.beginPath(); g.roundRect(12, 12, 44, 88, 8); g.fill(); g.fillStyle = '#e9e8e0'; g.font = '700 24px Arial'; g.textAlign = 'center'; g.fillText('KV', 34, 84);
  g.fillStyle = '#15161a'; g.font = '700 82px "DIN Alternate","Arial Narrow",Arial'; g.textBaseline = 'middle'; g.fillText(text, 284, 59, 420);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = kit.anisotropy; return t;
}
const PAINTS = ['#1b1d20', '#6d7276', '#c9cbca', '#28374a', '#5b1f1d', '#3b4238', '#8d8472', '#e2e2de'];

export function vehicleMaterials(f: Finish, color: THREE.ColorRepresentation, cargo: THREE.ColorRepresentation, plate: string): VehicleMaterials {
  const phys = (p: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial(p), std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const flakes = 'roughnessFactor*=0.9+0.2*kNoise(vObj.xy*900.0+vObj.z*700.0);';
  const plain = (c: string, roughness: number, metalness = 0, dirtScale = 1, macro = 0) => finish(std({ color: c, roughness, metalness }), f, { dirtScale, macro });
  const m: VehicleMaterials = {
    paint: finish(phys({ color, roughness: 0.42, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.035 }), f, { key: 'paint', roughnessCode: flakes }),
    cargo: finish(phys({ color: cargo, roughness: 0.5, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.3 }), f, { macro: 0.12 }),
    tipper: finish(std({ color: cargo, roughness: 0.58, metalness: 0.15 }), f, { key: 'tip', macro: 0.35, dirtScale: 1.3, fragment: 'float tw=kFbm(vObj.zy*vec2(3.0,5.0)+vObj.x); float ts=smoothstep(0.60,0.68,tw+0.25*kNoise(vObj.zy*40.0)-0.12); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.17,0.075,0.035),ts*0.85);' }),
    black: plain('#101112', 0.62, 0, 0.8), gloss: plain('#08090a', 0.12, 0, 0.6), rubber: plain('#0d0d0e', 0.86, 0, 0.7),
    tyre: finish(std({ color: '#141414', roughness: 0.92 }), { ...f, dirt: Math.min(1, f.dirt * 1.0 + 0.1) }, { dirtScale: 0.45, macro: 0.2, key: 'tyre' }),
    alloy: plain('#a9adb1', 0.3, 0.9, 0.55), steel: plain('#84888c', 0.45, 0.85, 0.8), chrome: plain('#d4d7da', 0.09, 1, 0.5), steelrim: plain('#5d6164', 0.42, 0.6, 1.1), disc: plain('#6f7072', 0.38, 0.95, 0.3), frame: plain('#17181a', 0.7, 0.2, 1.2),
    interior: plain('#1a1a1c', 0.82, 0, 0), seat: plain('#232326', 0.74, 0, 0), headliner: plain('#8f8c84', 0.95, 0, 0),
    glass: finish(phys({ color: '#0c1412', roughness: 0.02, metalness: 0, transparent: true, opacity: 0.42, clearcoat: 1, clearcoatRoughness: 0.02, specularIntensity: 1, depthWrite: false }), f, { dirtScale: 0.35 }),
    glassDark: finish(phys({ color: '#050607', roughness: 0.03, transparent: true, opacity: 0.86, clearcoat: 1, clearcoatRoughness: 0.02, depthWrite: false }), f, { dirtScale: 0.35 }),
    lens: finish(phys({ color: '#dfe6ea', roughness: 0.04, transparent: true, opacity: 0.16, clearcoat: 1, clearcoatRoughness: 0.02, depthWrite: false }), f, { dirtScale: 0.3 }),
    lensRed: finish(phys({ color: '#5e0705', roughness: 0.08, transparent: true, opacity: 0.72, clearcoat: 1, clearcoatRoughness: 0.03, depthWrite: false }), f, { dirtScale: 0.4 }),
    plate: finish(std({ color: '#ffffff', map: plateTexture(plate), roughness: 0.45 }), f, { dirtScale: 0.6, key: 'plate' }),
    gelcoat: finish(phys({ color, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.08 }), { ...f, dirt: f.dirt * 0.4 }, { macro: 0.08 }),
    hull2: finish(phys({ color: cargo, roughness: 0.4, clearcoat: 0.5, clearcoatRoughness: 0.15 }), { ...f, dirt: f.dirt * 0.6 }, { macro: 0.15 }),
    antifoul: plain('#4a1c18', 0.8, 0, 0, 0.4),
    teak: finish(std({ color: '#8a6238', roughness: 0.6 }), { ...f, dirt: 0 }, { key: 'teak', macro: 0.3, fragment: 'float pl=abs(fract(vObj.x*13.0)-0.5); diffuseColor.rgb*=0.75+0.35*kNoise(vec2(floor(vObj.x*13.0)*7.0,vObj.z*0.8))+0.2*kNoise(vec2(vObj.x*160.0,vObj.z*5.0)); diffuseColor.rgb=mix(vec3(0.015),diffuseColor.rgb,smoothstep(0.03,0.055,0.5-pl));' }),
    wood: finish(std({ color: '#7d5a38', roughness: 0.7 }), { ...f, dirt: f.dirt * 0.5 }, { key: 'wood', macro: 0.35, fragment: 'diffuseColor.rgb*=0.7+0.5*kNoise(vec2((vObj.x+vObj.y)*70.0,vObj.z*2.5));' }),
    gravel: finish(std({ color: '#5f5a52', roughness: 0.95 }), { ...f, dirt: f.dirt * 0.4 }, { key: 'gravel', macro: 0.4, fragment: '{ float gv=kNoise(vObj.xz*42.0), g2=kNoise(vObj.xz*19.0+7.0); diffuseColor.rgb*=0.35+0.75*smoothstep(0.2,0.8,gv)+0.35*g2; }' }),
    sail: plain('#d8d5cb', 0.9, 0, 0, 0.2),
  };
  for (const [name, l] of Object.entries(LAMPS)) {
    m[name] = finish(std({ color: l.off, roughness: 0.25, metalness: 0.1, emissive: l.color, emissiveIntensity: 0 }), f, { dirtScale: 0.2 });
    m[name].userData.lamp = l.power;
  }
  for (const [k, v] of Object.entries(m)) v.name = k;
  return m;
}
const fallbackMaterial = (m: VehicleMaterials, name: string) => m[name.replace(/\.\d+$/, '')] ?? m.black;

/** Clones a loaded model with instance materials, collision flags and shadows. */
export function dress(source: THREE.Group, materials: VehicleMaterials): THREE.Group {
  const g = source.clone(true);
  g.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const name = (m.material as THREE.Material).name.replace(/\.\d+$/, '');
    const mat = fallbackMaterial(materials, name); m.material = mat;
    m.castShadow = !mat.transparent; m.receiveShadow = true;
    m.userData = { surface: SURFACES[name] ?? 'metal', breakable: name === 'glass' || name === 'glassDark' };
    if (mat.transparent) m.renderOrder = 2;
  });
  return g;
}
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
  const spec = SPEC[kind];
  const mats = vehicleMaterials({ dirt: options.dirt ?? 0.25, snow: options.snow ?? 0, wet: options.wet ?? 0 }, options.color ?? PAINTS[seed % PAINTS.length], options.cargoColor ?? (kind === 'tipper-truck' ? '#a8581f' : '#d6d6d1'), options.plate ?? plateCode(seed));
  const model = dress(source, mats), root = new THREE.Group(); root.name = `vehicle:${kind}`; root.add(model);
  const near = model.getObjectByName('near') ?? model, far = model.getObjectByName('far') ?? null;
  // Everything except the wheels hangs on `sprung` so that the body can lean.
  const sprung = new THREE.Group(); sprung.name = 'sprung';
  const wheels: { spin: THREE.Object3D; front: boolean; pivot: THREE.Group; radius: number }[] = [];
  const doors: Partial<Record<'left' | 'right', THREE.Object3D>> = {};
  for (const c of [...near.children]) {
    if (c === far) continue;
    if (/^wheel_/.test(c.name)) {
      const pivot = new THREE.Group(); pivot.position.copy(c.position); c.position.set(0, 0, 0); pivot.add(c); near.add(pivot);
      wheels.push({ spin: c, front: c.name[6] === 'F', pivot, radius: c.userData.radius ?? pivot.position.y });
    } else { sprung.add(c); if (c.name === 'door_FL') doors.left = c; if (c.name === 'door_FR') doors.right = c; }
  }
  near.add(sprung);
  if (far) { model.add(far); far.traverse((o) => { o.userData.noCollide = true; }); setLayer(far, false); }

  // Lamp positions come from empties in the model, with sensible defaults.
  const at = (name: string, d: THREE.Vector3) => { const o = model.getObjectByName(name); if (!o) return d; o.updateWorldMatrix(true, false); return new THREE.Vector3().setFromMatrixPosition(o.matrixWorld); };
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

  let dispose = () => {};
  const state: Required<VehicleLights> = { head: 0, tail: 0, brake: 0, indicatorLeft: 0, indicatorRight: 0, interior: 0 };
  const radius = Math.hypot(...spec.size) / 2; let showNear = true;
  const lamp = (name: string, v: number) => { const m = mats[name]; m.emissiveIntensity = v * (m.userData.lamp as number); };
  const part: VehiclePart = register({
    object: root, kind, size: new THREE.Vector3(...spec.size),
    drive(distance) { for (const x of wheels) x.spin.rotation.x = (x.spin.rotation.x + distance / x.radius) % (Math.PI * 2); },
    steer(angle) { for (const x of wheels) if (x.front) x.pivot.rotation.y = angle; },
    setLights(next) {
      Object.assign(state, next);
      lamp('lampHead', state.head); lamp('lampDrl', Math.max(state.head * 0.6, 0)); lamp('lampTail', Math.max(state.tail, 0)); lamp('lampBrake', Math.max(state.brake, state.tail * 0.12));
      lamp('lampTurnL', state.indicatorLeft); lamp('lampTurnR', state.indicatorRight); lamp('lampCabin', state.interior);
      for (const n of ['interior', 'seat', 'headliner']) { mats[n].emissive.set('#ffdca8').multiply(mats[n].color); mats[n].emissiveIntensity = state.interior * 1.6; }
      const night = 0.35 + 0.65 * worldUniforms.kitNight.value;
      glows.head.forEach((g) => g.set(state.head * 2.6 * night)); glows.tail.forEach((g) => g.set((state.tail * 0.5 + state.brake * 1.1) * night));
      glows.left.forEach((g) => g.set(state.indicatorLeft * night)); glows.right.forEach((g) => g.set(state.indicatorRight * night));
      cones.forEach((c) => c.set(state.head)); if (spot) spot.intensity = state.head * 900;
    },
    setDoor(amount, side = 'left') { const d = doors[side]; if (d) d.rotation.y = (side === 'left' ? -1 : 1) * clamp01(amount) * 1.12; },
    lean(pitch, roll) { sprung.rotation.set(pitch, 0, roll); },
    settle(ground) {
      const [f, r] = spec.axle, t = spec.track, h = new THREE.Vector3(0, 0, 1).applyQuaternion(root.quaternion).setY(0).normalize(), p = root.position;
      const at = (side: number, along: number) => new THREE.Vector3(p.x + h.z * side + h.x * along, 0, p.z - h.x * side + h.z * along);
      const [fl, fr, rl, rr] = [at(t, f), at(-t, f), at(t, r), at(-t, r)].map((v) => v.setY(ground(v.x, v.z, p.y)));
      const fwd = fl.clone().add(fr).sub(rl).sub(rr).normalize(), left = fl.clone().add(rl).sub(fr).sub(rr).normalize(), up = fwd.clone().cross(left).normalize();
      left.crossVectors(up, fwd); root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(left, up, fwd));
      p.y = ((fl.y + fr.y) * -r + (rl.y + rr.y) * f) / (2 * (f - r));
    },
    doorSpot(side = 'left') { const d = doors[side]; const s = side === 'left' ? 1 : -1; return new THREE.Vector3(s * (w / 2 + 0.45), 0, d ? d.position.z - 0.75 : 0.2); },
    update(_dt, _time, camera) {
      if (far) { const px = projectedSize(root, radius, camera); const next = showNear ? px > 150 : px > 175; if (next !== showNear) { showNear = next; setLayer(near, next); setLayer(far, !next); } }
      for (const g of [...glows.head, ...glows.tail, ...glows.left, ...glows.right]) g.update(camera);
    },
    dispose() { dispose(); },
  });
  dispose = () => { for (const m of Object.values(mats)) { m.map?.dispose(); m.dispose(); } cones.forEach((c) => { c.object.geometry.dispose(); (c.object.material as THREE.Material).dispose(); }); };
  part.setLights({ head: options.headlights ? 1 : 0, tail: options.taillights ?? options.headlights ? 1 : 0, interior: options.interiorLight ? 1 : 0 });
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
/** Boat with its waterline at y = 0, bow towards +Z. */
export async function createBoat(kind: BoatKind, options: BoatOptions = {}): Promise<BoatPart> {
  const spec = BOATS[kind], seed = options.seed ?? 1;
  const source = await loadVehicleModel(kind).catch((e) => { console.warn(`[vehicles] ${kind}.glb missing, using a stand-in`, e); return boatStandIn(kind); });
  const mats = vehicleMaterials({ dirt: 0.12, snow: 0, wet: 0 }, options.color ?? (kind === 'rowboat' ? '#50685f' : '#e6e6e0'), options.trim ?? '#1f3347', '');
  const root = new THREE.Group(); root.name = `boat:${kind}`; const deck = new THREE.Group(); deck.name = 'deck'; deck.add(dress(source, mats)); root.add(deck);
  const wake = createWake(spec.size[2], spec.size[0]); root.add(wake.object);
  const nav: Glow[] = [];
  const lampAt = (name: string, color: string, size: number, dir?: THREE.Vector3) => { const o = deck.getObjectByName(name); if (!o) return; const g = createGlow(color, size, dir); g.object.position.copy(o.position); deck.add(g.object); nav.push(g); };
  lampAt('at_navRed', '#ff2015', 0.7, new THREE.Vector3(0.7, 0, 0.7)); lampAt('at_navGreen', '#20ff80', 0.7, new THREE.Vector3(-0.7, 0, 0.7)); lampAt('at_navWhite', '#fff1d8', 0.9);
  let speed = 0; const phase = rng(seed)() * 50, bob = options.bob ?? 1, k = kind === 'rowboat' ? 1.5 : kind === 'yacht' ? 0.55 : 1;
  const part: BoatPart = register({
    object: root, kind, deck,
    setSpeed(v) { speed = v; wake.set(v); },
    setLights(on) { for (const n of ['navRed', 'navGreen', 'navWhite', 'lampCabin']) mats[n].emissiveIntensity = on * (mats[n].userData.lamp as number); nav.forEach((g) => g.set(on)); },
    deckPoint(name, out) { const p = spec[name]; return deck.localToWorld(out.set(p[0], p[1], p[2])); },
    update(_dt, time, camera) {
      const t = time + phase, plane = clamp01(speed / 9);
      deck.position.y = (Math.sin(t * 1.13) * 0.035 + Math.sin(t * 1.9 + 1) * 0.018) * bob * k + plane * 0.12;
      deck.rotation.set(-plane * 0.075 + (Math.sin(t * 0.97 + 2) * 0.012 + Math.sin(t * 5.1) * 0.006 * plane) * bob * k, 0, (Math.sin(t * 0.83) * 0.022 + Math.sin(t * 1.61 + 0.6) * 0.012) * bob * k);
      nav.forEach((g) => g.update(camera));
    },
    dispose() { wake.dispose(); for (const m of Object.values(mats)) m.dispose(); },
  });
  part.setLights(options.lights ? 1 : 0);
  return part;
}
/** 8.6 m motor launch with an open cockpit behind the wheelhouse. */
export const createLaunch = (options?: BoatOptions): Promise<BoatPart> => createBoat('launch', options);
