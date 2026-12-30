/** Cached asset loading: models (GLB + meshopt), PBR texture sets (WebP), skies (HDR + sharp background). */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { SurfaceKind } from '../core/types';
import { kit, worldUniforms } from './core';
import { foliageOptions } from './foliage';
import { patchSurface, type SurfaceOptions } from './materials';
import { MODEL_INFO, SKY_INFO, TEXTURE_INFO, type ModelKey, type SkyKey, type TextureKey } from './manifest';
export type { ModelKey, SkyKey, TextureKey } from './manifest';

let started = 0, finished = 0;
const listeners = new Set<(done: number, total: number, label: string) => void>();
/** Progress over all kit downloads. Returns an unsubscribe function. */
export function onWorldProgress(cb: (done: number, total: number, label: string) => void): () => void { listeners.add(cb); return () => listeners.delete(cb); }
async function track<T>(label: string, job: Promise<T>): Promise<T> {
  started++; for (const l of listeners) l(finished, started, label);
  try { return await job; } finally { finished++; for (const l of listeners) l(finished, started, label); }
}
const cache = new Map<string, Promise<unknown>>();
function once<T>(key: string, make: () => Promise<T>): Promise<T> {
  let p = cache.get(key) as Promise<T> | undefined;
  if (!p) { p = track(key, make()); p.catch(() => cache.delete(key)); cache.set(key, p); }
  return p;
}

const textureLoader = new THREE.TextureLoader();
export function loadTexture(url: string, srgb: boolean): Promise<THREE.Texture> {
  return once(`tex:${url}:${srgb}`, async () => {
    const t = await textureLoader.loadAsync(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = kit.anisotropy;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; return t;
  });
}

export interface TextureSet {
  key: TextureKey; map: THREE.Texture; normalMap: THREE.Texture;
  /** R = ambient occlusion, G = roughness, B = height */
  armMap: THREE.Texture;
  metres: number; surface: SurfaceKind; average: THREE.Color;
}
/**
 * PBR set. Geometry UVs are expected in METRES (all kit builders do this), so by default one tile covers `metres` (see manifest).
 * Pass `repeat` to override: tiles per UV unit.
 */
export function loadTextureSet(key: TextureKey, repeat?: number | [number, number]): Promise<TextureSet> {
  const info = TEXTURE_INFO[key]; if (!info) return Promise.reject(new Error(`Unknown texture set "${key}"`));
  const r = repeat === undefined ? [1 / info.metres, 1 / info.metres] : typeof repeat === 'number' ? [repeat, repeat] : repeat;
  return once(`set:${key}:${r.join()}`, async () => {
    const u = `${kit.base}/textures/${key}`;
    const maps = await Promise.all([loadTexture(`${u}_d.webp`, true), loadTexture(`${u}_n.webp`, false), loadTexture(`${u}_r.webp`, false)]);
    const [map, normalMap, armMap] = maps.map((t) => { const c = t.clone(); c.repeat.set(r[0], r[1]); return c; });
    return { key, map, normalMap, armMap, metres: info.metres, surface: info.surface, average: new THREE.Color().setRGB(...info.average) };
  });
}
export interface MaterialOptions extends SurfaceOptions {
  /** Multiplies the albedo */
  tint?: THREE.ColorRepresentation;
  /** Recolours the texture so that its average becomes this colour (keeps the detail). Use instead of `tint` for painted plaster and concrete */
  albedo?: THREE.ColorRepresentation;
  roughness?: number; metalness?: number; normalScale?: number; repeat?: number | [number, number]; side?: THREE.Side; vertexColors?: boolean;
}
/** Shared, cached material for a texture set with macro variation, wetness and snow support. */
export function loadMaterial(key: TextureKey, o: MaterialOptions = {}): Promise<THREE.MeshStandardMaterial> {
  return once(`mat:${key}:${JSON.stringify({ ...o, tint: o.tint === undefined ? 0 : new THREE.Color(o.tint).getHex(), albedo: o.albedo === undefined ? 0 : new THREE.Color(o.albedo).getHex() })}`, async () => {
    const s = await loadTextureSet(key, o.repeat);
    const { tint = '#ffffff', albedo, roughness = 1, metalness = 0, normalScale = 1, side = THREE.FrontSide, vertexColors = false, repeat: _r, ...surface } = o;
    const m = new THREE.MeshStandardMaterial({ map: s.map, normalMap: s.normalMap, roughnessMap: s.armMap, aoMap: s.armMap, color: tint, roughness, metalness, side, vertexColors, normalScale: new THREE.Vector2(normalScale, normalScale) });
    if (albedo !== undefined) { const c = new THREE.Color(albedo), a = s.average; m.color.setRGB(Math.min(4, c.r / Math.max(0.02, a.r)), Math.min(4, c.g / Math.max(0.02, a.g)), Math.min(4, c.b / Math.max(0.02, a.b))); }
    m.name = key; m.userData.surface = s.surface;
    return patchSurface(m, surface);
  });
}

export interface ModelAsset {
  key: ModelKey; size: THREE.Vector3; tris: number; surface: SurfaceKind;
  /** LOD0 first. Each level is a list of geometry + material pairs in model space (origin at the bottom centre). */
  lods: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial; part: string; name: string }[][];
  /** Named parts for modular kits and multi-variant models, e.g. 'fir_sapling_a'. Each keeps its own origin at the bottom centre. */
  parts: string[];
  /** New Object3D sharing geometry and materials. `part` selects one part of a modular set. */
  instantiate(options?: { part?: string; lod?: number; castShadow?: boolean }): THREE.Group;
}
let gltf: GLTFLoader | null = null;
interface ModelMeta { offset: THREE.Vector3; part: string }
export function loadModel(key: ModelKey): Promise<ModelAsset> {
  const info = MODEL_INFO[key]; if (!info) return Promise.reject(new Error(`Unknown model "${key}"`));
  return once(`model:${key}`, async () => {
    gltf ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const file = await gltf.loadAsync(`${kit.base}/models/${key}.glb`);
    file.scene.updateMatrixWorld(true);
    const lods: ModelAsset['lods'] = [], meta: ModelMeta[][] = [], parts: string[] = [];
    file.scene.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      let n: THREE.Object3D | null = m; let match: RegExpExecArray | null = null;
      while (n && !(match = /^(.*)__lod(\d)/.exec(n.name))) n = n.parent;
      const part = match?.[1] ?? key, lod = match ? +match[2] : 0;
      // Quantised, interleaved attributes → plain floats, so that matrices, raycasts and instancing just work.
      const g = new THREE.BufferGeometry(); g.setIndex(m.geometry.index);
      for (const name of ['position', 'normal', 'uv', 'color']) {
        const a = m.geometry.attributes[name]; if (!a) continue;
        const f = new Float32Array(a.count * a.itemSize); for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent(i, c);
        g.setAttribute(name, new THREE.BufferAttribute(f, a.itemSize));
      }
      const holder = n ?? file.scene; const offset = new THREE.Vector3().setFromMatrixPosition(holder.matrixWorld);
      g.applyMatrix4(m.matrixWorld).translate(-offset.x, -offset.y, -offset.z);
      g.computeBoundingBox(); g.computeBoundingSphere();
      const mat = m.material as THREE.MeshStandardMaterial;
      if (!mat.userData.kitPatched) {
        for (const t of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap]) if (t) t.anisotropy = Math.min(8, kit.anisotropy);
        if (mat.alphaTest > 0 || mat.transparent) { mat.transparent = false; mat.alphaTest = Math.max(mat.alphaTest, 0.35); mat.side = THREE.DoubleSide; }
        if (info.surface === 'foliage') patchSurface(mat, foliageOptions(Math.max(1, info.size[1]), mat.alphaTest > 0)); else patchSurface(mat, { macro: 0.1 });
      }
      if (!parts.includes(part)) parts.push(part);
      (lods[lod] ??= []).push({ geometry: g, material: mat, part, name: mat.name }); (meta[lod] ??= []).push({ offset, part });
    });
    const size = new THREE.Vector3(...info.size);
    return {
      key, size, tris: info.tris, surface: info.surface, lods, parts,
      instantiate({ part, lod = 0, castShadow = true } = {}) {
        const g = new THREE.Group(); g.name = key; const level = Math.min(lod, lods.length - 1);
        if (part && !parts.includes(part)) console.warn(`[world] model ${key} has no part "${part}"; parts: ${parts.join(', ')}`);
        lods[level].forEach((p, i) => { if (part && meta[level][i].part !== part) return; const mesh = new THREE.Mesh(p.geometry, p.material); mesh.castShadow = castShadow; mesh.receiveShadow = true; if (!part) mesh.position.copy(meta[level][i].offset); mesh.userData.surface = info.surface; if (info.surface === 'foliage' && p.material.alphaTest > 0) mesh.userData.bulletproof = false; g.add(mesh); });
        return g;
      },
    };
  });
}
/** Load several models, for `ctx.progress` friendly preloading. */
export const loadModels = (keys: readonly ModelKey[]) => Promise.all(keys.map(loadModel));

export interface Sky {
  key: SkyKey;
  /** Equirectangular HDR for `scene.environment` (three builds the PMREM). Sun disc is clamped, pair it with a directional light. */
  environment: THREE.DataTexture;
  /** Sharp sky dome. Add to the scene; follows the camera, drawn at infinity, not affected by fog except a horizon blend. */
  dome: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Direction towards the brightest point (sun or moon) with the current rotation, and its colour */
  sunDirection: THREE.Vector3; sunAzimuthDeg: number; sunElevationDeg: number; sunColor: THREE.Color; hasSunDisc: boolean;
  /** Average linear colours, useful for fog */
  horizonColor: THREE.Color; zenithColor: THREE.Color; averageColor: THREE.Color;
  /** Rotate dome (degrees, same sign as `scene.environmentRotation.y`). */
  setRotation(deg: number): void;
  /** Fade the lower sky into the fog colour: 0 none … 1 full at the horizon */
  setHorizon(color: THREE.Color, blend: number, height?: number): void;
  setIntensity(v: number): void;
  /** Multiply the sky colour, e.g. `overcast` with '#33415c' for a clouded night. Tint the IBL through `scene.environmentIntensity` and a HemisphereLight. */
  setTint(color: THREE.ColorRepresentation): void;
  dispose(): void;
}
/** three.js equirect convention: u = atan2(z, x) / 2π + 0.5 */
const uToDir = (u: number, elevation: number) => { const a = (u - 0.5) * Math.PI * 2, e = THREE.MathUtils.degToRad(elevation); return new THREE.Vector3(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)); };
export async function loadSky(key: SkyKey, options: { rotationDeg?: number; intensity?: number } = {}): Promise<Sky> {
  const info = SKY_INFO[key]; if (!info) throw new Error(`Unknown sky "${key}"`);
  const [environment, map] = await Promise.all([
    once(`hdr:${key}`, async () => { const t = await new HDRLoader().loadAsync(`${kit.base}/hdri/${key}.hdr`); t.mapping = THREE.EquirectangularReflectionMapping; return t; }),
    once(`sky:${key}`, async () => { const t = await textureLoader.loadAsync(`${kit.base}/hdri/${key}_sky.jpg`); t.colorSpace = THREE.NoColorSpace; t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; return t; }),
  ]);
  const material = new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, peak: { value: info.peak }, bottom: { value: THREE.MathUtils.degToRad(info.bottom) }, rot: { value: 0 }, intensity: { value: options.intensity ?? 1 }, tint: { value: new THREE.Color(1, 1, 1) }, horizon: { value: new THREE.Vector4(1, 1, 1, 0) }, horizonHeight: { value: 0.12 }, texel: { value: new THREE.Vector2(1 / (map.image as { width: number }).width, 1 / (map.image as { height: number }).height) } },
    vertexShader: `varying vec3 vDir; void main(){ vDir=position; vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.0); gl_Position=p.xyww; gl_Position.z=p.w*0.9999995; }`,
    fragmentShader: /* glsl */ `varying vec3 vDir; uniform sampler2D map; uniform float peak,bottom,rot,intensity,horizonHeight; uniform vec4 horizon; uniform vec2 texel; uniform vec3 tint;
      vec3 dec(vec2 uv){ vec3 c=texture2D(map,uv).rgb; return pow(c,vec3(2.2)); }
      float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
      void main(){ vec3 d=normalize(vDir); float c=cos(rot),s=sin(rot); vec3 r=vec3(c*d.x-s*d.z,d.y,s*d.x+c*d.z);
        float el=asin(clamp(r.y,-1.0,1.0)); float v=clamp((el-bottom)/(1.5707963-bottom),texel.y,1.0-texel.y); float u=atan(r.z,r.x)*0.15915494+0.5;
        vec2 uv=vec2(u,v); // smooth the magnified background with a small tent so 8-bit steps and texels never show in the scope
        vec2 o=texel*0.55; vec3 col=(dec(uv+o)+dec(uv-o)+dec(uv+vec2(o.x,-o.y))+dec(uv+vec2(-o.x,o.y)))*0.25;
        col=min(col,vec3(0.997)); vec3 hi=max(col-0.8,0.0); col=mix(col,0.8-0.2*log(max(1.0-hi/0.2,0.02)),step(0.8,col));
        col*=peak*intensity*tint; col*=1.0+(h(gl_FragCoord.xy)-0.5)*0.012;
        float hb=horizon.a*(1.0-smoothstep(0.0,horizonHeight,d.y)); col=mix(col,horizon.rgb,hb); gl_FragColor=vec4(col,1.0); }`,
    side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, toneMapped: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), material);
  dome.frustumCulled = false; dome.renderOrder = -1000; dome.name = `sky:${key}`; dome.userData.noCollide = true; dome.userData.bulletproof = false; dome.raycast = () => {};
  const base = uToDir(info.sun.u, info.sun.elevation);
  const sky: Sky = {
    key, environment, dome, sunDirection: base.clone(), sunAzimuthDeg: 0, sunElevationDeg: info.sun.elevation, hasSunDisc: info.sun.disc,
    sunColor: new THREE.Color().setRGB(...info.sun.color), horizonColor: new THREE.Color().setRGB(...info.horizon), zenithColor: new THREE.Color().setRGB(...info.zenith), averageColor: new THREE.Color().setRGB(...info.average),
    setRotation(deg) { const r = THREE.MathUtils.degToRad(deg); material.uniforms.rot.value = r; sky.sunDirection.copy(base).applyAxisAngle(new THREE.Vector3(0, 1, 0), r); sky.sunAzimuthDeg = (THREE.MathUtils.radToDeg(Math.atan2(sky.sunDirection.x, -sky.sunDirection.z)) + 360) % 360; },
    setHorizon(color, blend, height = 0.12) { (material.uniforms.horizon.value as THREE.Vector4).set(color.r, color.g, color.b, blend); material.uniforms.horizonHeight.value = height; },
    setTint(c) { (material.uniforms.tint.value as THREE.Color).set(c); },
    setIntensity(v) { material.uniforms.intensity.value = v; },
    dispose() { dome.removeFromParent(); dome.geometry.dispose(); material.dispose(); },
  };
  sky.setRotation(options.rotationDeg ?? 0);
  return sky;
}
/** Drop all cached GPU textures and models (only needed under memory pressure between missions). */
export async function clearWorldCache(): Promise<void> {
  const all = [...cache.values()]; cache.clear();
  for (const p of all) { const v = await p.catch(() => null) as { dispose?: () => void; lods?: ModelAsset['lods'] } | null; v?.dispose?.(); v?.lods?.flat().forEach((x) => { x.geometry.dispose(); for (const t of [x.material.map, x.material.normalMap, x.material.roughnessMap]) t?.dispose(); x.material.dispose(); }); }
}
export { worldUniforms };
