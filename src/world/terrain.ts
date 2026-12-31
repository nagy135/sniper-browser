/** Splat-blended PBR terrain on an adaptive grid. */
import * as THREE from 'three';
import type { SurfaceKind } from '../core/types';
import { clamp01, kit, noise2, register, smooth, type WorldPart } from './core';
import { patchSurface } from './materials';
import { TEXTURE_INFO, type TextureKey } from './manifest';

export interface TerrainLayer {
  texture: TextureKey;
  /** Metres per tile, default from the manifest */
  metres?: number;
  tint?: THREE.ColorRepresentation;
  /** Degrees [start, full]: layer appears on slopes steeper than this */
  slope?: [number, number];
  /** World height [start, full]; reversed order ([40, 20]) fades in below */
  height?: [number, number];
  /** Breaks the layer into patches. amount = share of ground covered (0–1), scale = patch size in metres */
  noise?: { scale: number; amount: number; softness?: number };
  /** 0–1 coverage, multiplied with the rules above */
  mask?: (x: number, z: number, height: number, slopeDeg: number) => number;
  normalScale?: number; roughness?: number;
}
export interface TerrainOptions {
  /** Fewer triangles on even ground, up to about half. Can make very shallow shorelines angular, so check puddles. Default false */
  adaptive?: boolean;
  /** Edge length in metres */
  size: number;
  center?: [number, number];
  height: (x: number, z: number) => number;
  /** Finest grid resolution over the whole size, default 1024 (size 1024 → 1 m). Focus areas may go finer. */
  segments?: number;
  /** Places that need dense geometry and sharp layer borders: near the player, near the target, along roads */
  focus?: { x: number; z: number; radius: number; /** metres between vertices, default 0.5 */ resolution?: number }[];
  /** Base layer first, up to 4 */
  layers: TerrainLayer[];
  /** Macro variation strength, default 0.5 */
  macro?: number;
  castShadow?: boolean;
}
export interface Terrain extends WorldPart {
  object: THREE.Group;
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, out?: THREE.Vector3): THREE.Vector3;
  slopeAt(x: number, z: number): number;
  /** Layer weights at a point, in layer order */
  weightsAt(x: number, z: number): number[];
  surfaceAt(x: number, z: number): SurfaceKind;
  material: THREE.MeshStandardMaterial;
}

async function pixels(url: string, size: number): Promise<Uint8ClampedArray> {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(size, size), g = canvas.getContext('2d', { willReadFrequently: true })!; g.drawImage(bmp, 0, 0); bmp.close();
  return g.getImageData(0, 0, size, size).data;
}
const arrays = new Map<string, Promise<THREE.DataArrayTexture>>();
/** Texture array of one map type ('d' | 'n' | 'r') for several sets. Cached. */
export function loadTextureArray(keys: TextureKey[], kind: 'd' | 'n' | 'r', size: number): Promise<THREE.DataArrayTexture> {
  const id = `${keys.join()}|${kind}|${size}`; let p = arrays.get(id);
  if (!p) { p = (async () => {
    const data = new Uint8Array(size * size * 4 * keys.length);
    await Promise.all(keys.map(async (k, i) => data.set(await pixels(`${kit.base}/textures/${k}_${kind}.webp`, size), i * size * size * 4)));
    const t = new THREE.DataArrayTexture(data, size, size, keys.length); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = kind === 'd' ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = Math.min(kit.anisotropy, kind === 'd' ? 8 : kind === 'n' ? 4 : 2); t.needsUpdate = true; return t;
  })(); arrays.set(id, p); p.catch(() => arrays.delete(id)); }
  return p;
}

const TERRAIN_PARS = /* glsl */ `
uniform highp sampler2DArray tD,tN,tR; uniform vec4 tScale,tRough,tNormal; uniform vec3 tTint[4]; uniform float tMacro; varying vec4 vSplat;
vec3 kTN=vec3(0.0,1.0,0.0); float kTR=1.0; float kTAO=1.0;
struct TS{ vec3 c; vec3 n; vec2 ra; };
void tTap(int i,vec2 uv,vec2 dx,vec2 dy,float mixer,float bl,vec2 ra,inout TS s,float w,vec3 T,vec3 U,vec3 N){
  float l=float(i);
  vec2 uv2=mat2(0.8253,0.5646,-0.5646,0.8253)*uv*0.237+0.37; vec2 dx2=mat2(0.8253,0.5646,-0.5646,0.8253)*dx*0.237*bl, dy2=mat2(0.8253,0.5646,-0.5646,0.8253)*dy*0.237*bl;
  vec3 c=textureGrad(tD,vec3(uv2,l),dx2,dy2).rgb; vec3 nb=textureGrad(tN,vec3(uv2,l),dx2,dy2).xyz*2.0-1.0; vec2 nxy=nb.xy*(0.35+mixer*0.4); float nz=1.0;
  // the fine scale is only sampled while it is still visible
  if(mixer<0.985){ c=mix(textureGrad(tD,vec3(uv,l),dx,dy).rgb,c,mixer); vec3 na=textureGrad(tN,vec3(uv,l),dx,dy).xyz*2.0-1.0; nxy+=na.xy*(1.0-mixer*0.35); nz=mix(max(na.z,0.2),1.0,mixer); }
  nxy*=tNormal[i]; s.c+=c*w; s.n+=normalize(N*nz+T*nxy.x+U*nxy.y)*w; s.ra+=ra*w;
}`;
const TERRAIN_MAP = /* glsl */ `
{ vec3 N=normalize(kNor); vec3 aN=pow(abs(N),vec3(5.0)); aN.y*=1.6; aN/=aN.x+aN.y+aN.z; aN=max(aN-0.14,0.0); aN/=aN.x+aN.y+aN.z;
  vec3 P=kPos; vec3 dX=dFdx(P), dY=dFdy(P);
  vec4 w=vSplat; w=max(w,0.0); w/=max(dot(w,vec4(1.0)),1e-3);
  float edge=(kFbm(P.xz*0.9)-0.47)*0.55+(kFbm(P.xz*0.13+2.0)-0.47)*1.1; vec4 hgt=vec4(0.0); vec2 rr[4]; rr[0]=rr[1]=rr[2]=rr[3]=vec2(1.0);
  for(int i=0;i<4;i++) if(w[i]>0.004){ vec2 uv=P.xz*tScale[i]; vec3 r3=textureGrad(tR,vec3(uv,float(i)),dX.xz*tScale[i],dY.xz*tScale[i]).rgb; float h=r3.b; rr[i]=r3.rg; hgt[i]=w[i]*1.6+(h+edge*(mod(float(i),2.0)*2.0-1.0))*0.55*smoothstep(0.0,0.12,w[i]); }
  float top=max(max(hgt.x,hgt.y),max(hgt.z,hgt.w))-mix(0.22,0.9,smoothstep(0.01,0.12,max(length(dFdx(P)),length(dFdy(P))))); vec4 b=max(hgt-top,0.0)*step(0.004,w); b/=max(dot(b,vec4(1.0)),1e-4); b*=step(0.04,b); b/=max(dot(b,vec4(1.0)),1e-4);
  vec3 col=vec3(0.0); vec3 nor=vec3(0.0); vec2 ra=vec2(0.0);
  float fp=max(length(dX),length(dY));
  float mx=smoothstep(0.38,0.62,kFbm(P.xz*0.17+5.0));
  for(int i=0;i<4;i++) if(b[i]>0.01){ TS s; s.c=vec3(0.0); s.n=vec3(0.0); s.ra=vec2(0.0); float k=tScale[i];
    float far=fp*k; float m=mix(0.12+0.55*mx,1.0,smoothstep(0.004,0.02,far)); float bl=1.0+7.0*smoothstep(0.03,0.12,far);
    if(aN.y>0.01) tTap(i,P.xz*k,dX.xz*k,dY.xz*k,m,bl,rr[i],s,aN.y,vec3(1,0,0),vec3(0,0,-1),N);
    if(aN.x>0.01) tTap(i,vec2(P.z,-P.y)*k,vec2(dX.z,-dX.y)*k,vec2(dY.z,-dY.y)*k,m,bl,rr[i],s,aN.x,vec3(0,0,1),vec3(0,1,0),N);
    if(aN.z>0.01) tTap(i,vec2(P.x,-P.y)*k,vec2(dX.x,-dX.y)*k,vec2(dY.x,-dY.y)*k,m,bl,rr[i],s,aN.z,vec3(1,0,0),vec3(0,1,0),N);
    col+=s.c*tTint[i]*b[i]; nor+=s.n*b[i]; ra+=vec2(s.ra.x,s.ra.y*tRough[i])*b[i]; }
  float M1=kFbm(P.xz*0.021), M2=kFbm(P.xz*0.11+8.0), M3=kFbm(P.xz*0.0043+3.0);
  col*=1.0+tMacro*((M1-0.47)*0.9+(M2-0.47)*0.6+(M3-0.47)*0.7); col=mix(col,col*vec3(1.09,1.0,0.86),tMacro*smoothstep(0.42,0.66,M1)); 
  diffuseColor.rgb*=col; kTN=normalize(nor); kTR=clamp(ra.y,0.05,1.0); kTAO=ra.x; }`;

export async function createTerrain(o: TerrainOptions): Promise<Terrain> {
  if (o.layers.length < 1 || o.layers.length > 4) throw new Error('Terrain needs 1 to 4 layers');
  const [cx, cz] = o.center ?? [0, 0], height = o.height, layers = o.layers;
  const slopeOf = (x: number, z: number, e: number, out: THREE.Vector3) => out.set(height(x - e, z) - height(x + e, z), 2 * e, height(x, z - e) - height(x, z + e)).normalize();
  const nTmp = new THREE.Vector3();
  const weights = (x: number, z: number, h: number, slope: number, out: number[]) => {
    for (let i = 0; i < 4; i++) out[i] = 0;
    out[0] = 1;
    for (let i = 1; i < layers.length; i++) {
      const l = layers[i]; let a = 1;
      if (l.slope) a *= smooth(l.slope[0], l.slope[1], slope + (noise2(x * 0.15, z * 0.15) - 0.5) * 9);
      if (l.height) { const hh = h + (noise2(x * 0.06, z * 0.06) - 0.5) * Math.abs(l.height[1] - l.height[0]) * 0.8; a *= l.height[0] < l.height[1] ? smooth(l.height[0], l.height[1], hh) : 1 - smooth(l.height[1], l.height[0], hh); }
      if (l.noise) { const f = 1 / l.noise.scale, s = l.noise.softness ?? 0.26, n = noise2(x * f + i * 31, z * f) * 0.46 + noise2(x * f * 2.7, z * f * 2.7 + i * 17) * 0.32 + noise2(x * f * 7.1 + 5, z * f * 7.1) * 0.22; const t = 0.78 - l.noise.amount * 0.56; a *= smooth(t - s, t + s, n); }
      if (l.mask && a > 0) a *= clamp01(l.mask(x, z, h, slope));
      for (let j = 0; j < i; j++) out[j] *= 1 - a; out[i] = a;
    }
    return out;
  };

  /* geometry: quadtree leaves of 32×32 quads with skirts, merged into cells */
  const finest = o.size / (o.segments ?? 1024), focus = o.focus ?? [{ x: 0, z: 0, radius: 40 }], Q = 32;
  /** Would finer triangles change anything here? Compares quad centres with their corners, in height and in layer weights. */
  const wA = [0, 0, 0, 0], wB = [0, 0, 0, 0], sum = [0, 0, 0, 0];
  const weigh = (x: number, z: number, h: number, out: number[]) => weights(x, z, h, THREE.MathUtils.radToDeg(Math.acos(Math.min(1, slopeOf(x, z, 0.5, nTmp).y))), out);
  const uneven = (x0: number, z0: number, step: number) => {
    for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) {
      const x = x0 + Math.min(Q - 1, Math.floor((i + noise2(i * 7.3 + x0, j * 3.1 + z0)) * (Q / 12))) * step, z = z0 + Math.min(Q - 1, Math.floor((j + noise2(j * 5.7 + z0, i * 9.1 + x0)) * (Q / 12))) * step;
      const a = height(x, z), b = height(x + step, z), c = height(x, z + step), d = height(x + step, z + step), mx = x + step / 2, mz = z + step / 2, m = height(mx, mz);
      if (Math.abs(m - (a + b + c + d) / 4) > Math.min(0.012, 0.018 * step)) return true;
      if (layers.length > 1 && (i + j) % 2 === 0) { sum.fill(0); for (const [px, pz, ph] of [[x, z, a], [x + step, z, b], [x, z + step, c], [x + step, z + step, d]]) { weigh(px, pz, ph, wB); for (let k = 0; k < 4; k++) sum[k] += wB[k] / 4; } weigh(mx, mz, m, wA); for (let k = 0; k < 4; k++) if (Math.abs(sum[k] - wA[k]) > 0.3) return true; }
    }
    return false;
  };
  const group = new THREE.Group(); group.name = 'terrain';
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }); material.name = 'terrain';
  const cells = o.size > 1500 ? 6 : 5, cell = o.size / cells, wOut = [0, 0, 0, 0], geometries: THREE.BufferGeometry[] = [];
  for (let gz = 0; gz < cells; gz++) for (let gx = 0; gx < cells; gx++) {
    let pos: number[] = [], nor: number[] = [], spl: number[] = [], idx: number[] = [];
    /** Dense cells become several meshes, so that views and shadow maps can cull them */
    const flush = () => {
      if (!idx.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('splat', new THREE.BufferAttribute(new Uint8Array(spl), 4, true)); g.setIndex(idx); geometries.push(g);
      const mesh = new THREE.Mesh(g, material); mesh.receiveShadow = true; mesh.castShadow = o.castShadow ?? true; mesh.userData.surface = TEXTURE_INFO[layers[0].texture].surface; mesh.name = `terrain-${gx}-${gz}`; mesh.renderOrder = 1; /* after buildings and plants, which hide much of it */ group.add(mesh);
      pos = []; nor = []; spl = []; idx = [];
    };
    const leaf = (x0: number, z0: number, s: number) => {
      const step = s / Q, base = pos.length / 3, W = Q + 3, e = Math.max(0.25, step * 0.75);
      for (let j = -1; j <= Q + 1; j++) for (let i = -1; i <= Q + 1; i++) {
        const ii = Math.min(Q, Math.max(0, i)), jj = Math.min(Q, Math.max(0, j)), x = x0 + ii * step, z = z0 + jj * step, h = height(x, z), skirt = i !== ii || j !== jj;
        slopeOf(x, z, e, nTmp); const sl = THREE.MathUtils.radToDeg(Math.acos(Math.min(1, nTmp.y))); weights(x, z, h, sl, wOut);
        pos.push(x, skirt ? h - step * 1.5 - 0.1 : h, z); nor.push(nTmp.x, nTmp.y, nTmp.z); spl.push(wOut[0] * 255, wOut[1] * 255, wOut[2] * 255, wOut[3] * 255);
      }
      for (let j = 0; j < W - 1; j++) for (let i = 0; i < W - 1; i++) { const a = base + j * W + i, b = a + 1, c = a + W, d = c + 1; if ((i + j) & 1) idx.push(a, c, b, b, c, d); else idx.push(a, c, d, a, d, b); }
      if (idx.length > 110000) flush();
    };
    const split = (x0: number, z0: number, s: number) => {
      const step = s / Q; let want = Infinity; const mx = x0 + s / 2, mz = z0 + s / 2;
      for (const f of focus) { const d = Math.max(0, Math.max(Math.abs(mx - f.x), Math.abs(mz - f.z)) - s / 2 - f.radius); const r = f.resolution ?? 0.5; want = Math.min(want, d <= 0 ? r : Math.max(r, finest * 0.5, d * 0.035)); }
      want = Math.max(want, 0.2);
      if (step > want * 1.01 && s > 4 && (!o.adaptive || step > want * 4.1 || uneven(x0, z0, step))) { const q = s / 2; split(x0, z0, q); split(x0 + q, z0, q); split(x0, z0 + q, q); split(x0 + q, z0 + q, q); } else leaf(x0, z0, s);
    };
    split(cx - o.size / 2 + gx * cell, cz - o.size / 2 + gz * cell, cell);
    flush();
    if ((gz * cells + gx) % 6 === 5) await new Promise((r) => setTimeout(r)); // keep the loading screen alive
  }

  const keys = layers.map((l) => l.texture), size = kit.quality === 'ultra' || kit.quality === 'high' ? 2048 : 1024;
  const [d, n, r] = await Promise.all([loadTextureArray(keys, 'd', size), loadTextureArray(keys, 'n', size), loadTextureArray(keys, 'r', 1024)]);
  const v4 = (f: (l: TerrainLayer) => number) => new THREE.Vector4(...([0, 1, 2, 3].map((i) => (layers[i] ? f(layers[i]) : 1)) as [number, number, number, number]));
  patchSurface(material, {
    macro: 0, key: 'terrain', wet: true, snow: true,
    uniforms: { tD: { value: d }, tN: { value: n }, tR: { value: r }, tScale: { value: v4((l) => 1 / (l.metres ?? TEXTURE_INFO[l.texture].metres)) }, tRough: { value: v4((l) => l.roughness ?? 1) }, tNormal: { value: v4((l) => l.normalScale ?? 1) }, tTint: { value: [0, 1, 2, 3].map((i) => new THREE.Color(layers[i]?.tint ?? '#ffffff')) }, tMacro: { value: o.macro ?? 0.5 } },
    vertexPars: 'attribute vec4 splat; varying vec4 vSplat;', vertexBegin: 'vSplat=splat;', fragmentPars: TERRAIN_PARS, fragment: TERRAIN_MAP,
    roughnessCode: 'roughnessFactor=kTR;', normalCode: 'normal=normalize((viewMatrix*vec4(kTN,0.0)).xyz);',
    aoCode: 'reflectedLight.indirectDiffuse*=kTAO; reflectedLight.indirectSpecular*=kTAO*kTAO;',
  });
  const wq: number[] = [0, 0, 0, 0];
  const slopeAt = (x: number, z: number) => THREE.MathUtils.radToDeg(Math.acos(Math.min(1, slopeOf(x, z, 0.5, nTmp).y)));
  const weightsAt = (x: number, z: number) => weights(x, z, height(x, z), slopeAt(x, z), wq).slice(0, layers.length);
  return register({
    object: group, material, heightAt: (x: number, z: number) => height(x, z), normalAt: (x: number, z: number, out = new THREE.Vector3()) => slopeOf(x, z, 0.5, out), slopeAt, weightsAt,
    surfaceAt(x: number, z: number) { const w = weightsAt(x, z); return TEXTURE_INFO[layers[w.indexOf(Math.max(...w))].texture].surface; },
    dispose() { for (const g of geometries) g.dispose(); material.dispose(); },
  });
}
