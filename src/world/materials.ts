/** Material factory: PBR sets with metre-based UVs, macro variation, global wetness and snow. */
import * as THREE from 'three';
import { worldUniforms } from './core';

export const NOISE_GLSL = /* glsl */ `
float kHash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float kNoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(kHash(i),kHash(i+vec2(1,0)),f.x),mix(kHash(i+vec2(0,1)),kHash(i+vec2(1,1)),f.x),f.y); }
float kFbm(vec2 p){ float s=0.0,a=0.5; for(int i=0;i<4;i++){ s+=kNoise(p)*a; p=mat2(1.6,1.2,-1.2,1.6)*p+3.7; a*=0.5; } return s; }
`;
/** Same value range as NOISE_GLSL, but kFbm reads a tiling, mipmapped texture: far cheaper and free of shimmer at a distance. */
const NOISE_TEXTURE_GLSL = `uniform sampler2D kNoiseMap;\n${NOISE_GLSL.slice(0, NOISE_GLSL.indexOf('float kFbm'))}float kFbm(vec2 p){ return texture2D(kNoiseMap,p*${(1 / 32).toFixed(5)}).r; }\n`;
let noiseMap: THREE.DataTexture | null = null;
function noiseTexture(): THREE.DataTexture {
  if (noiseMap) return noiseMap;
  const N = 1024, P = 32, sum = new Float32Array(N * N);
  for (let o = 0, cells = P, a = 0.5; o < 4; o++, cells *= 2, a *= 0.5) {
    const grid = new Float32Array(cells * cells); let h = 97 + o * 7919; for (let i = 0; i < grid.length; i++) { h = (Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0; let t = Math.imul(h ^ (h >>> 13), 0x297a2d39); t ^= t >>> 16; grid[i] = (t >>> 0) / 4294967296; }
    const k = cells / N, i0 = new Int32Array(N), i1 = new Int32Array(N), f = new Float32Array(N); for (let x = 0; x < N; x++) { const u = x * k, i = Math.floor(u), q = u - i; i0[x] = i; i1[x] = (i + 1) % cells; f[x] = q * q * (3 - 2 * q); }
    for (let y = 0; y < N; y++) { const r0 = i0[y] * cells, r1 = i1[y] * cells, fy = f[y], row = y * N; for (let x = 0; x < N; x++) { const A = i0[x], B = i1[x], fx = f[x], t = grid[r0 + A] + (grid[r0 + B] - grid[r0 + A]) * fx, b = grid[r1 + A] + (grid[r1 + B] - grid[r1 + A]) * fx; sum[row + x] += (t + (b - t) * fy) * a; } }
  }
  const data = new Uint8Array(N * N); for (let i = 0; i < data.length; i++) data[i] = Math.round(sum[i] * 255);
  noiseMap = new THREE.DataTexture(data, N, N, THREE.RedFormat); noiseMap.wrapS = noiseMap.wrapT = THREE.RepeatWrapping; noiseMap.magFilter = THREE.LinearFilter; noiseMap.minFilter = THREE.LinearMipmapLinearFilter; noiseMap.generateMipmaps = true; noiseMap.needsUpdate = true; return noiseMap;
}
/** Rain rings: returns an xy normal offset. */
export const RIPPLE_GLSL = /* glsl */ `
vec2 kRipple(vec2 p,float t){ vec2 r=vec2(0.0); for(int l=0;l<2;l++){ vec2 q=p*(l==0?2.2:3.1)+float(l)*7.7; vec2 c=floor(q); for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){ vec2 g=c+vec2(i,j); float h=kHash(g); float ph=fract(t*(0.7+h*0.5)+h*9.0); vec2 o=g+vec2(kHash(g+3.1),kHash(g+7.9))-q; float d=length(o); float w=sin((d-ph*1.1)*28.0)*smoothstep(0.16,0.0,abs(d-ph*1.1))*(1.0-ph); r+=o/max(d,0.01)*w; } } return r*0.35; }
`;

export interface SurfaceOptions {
  /** Large-scale brightness/hue variation, 0–1 (default 0.35) */
  macro?: number;
  /** Vertical dirt streaks on walls, 0–1 */
  streaks?: number;
  /** Dirt rising from the local ground (world height in metres), strength 0–1 */
  grime?: { base: number; height: number; strength: number };
  /** React to setWetness (default true). `indoor` parts should pass false. */
  wet?: boolean;
  /** React to setSnowCover (default true) */
  snow?: boolean;
  /** Extra fragment code after the albedo is known: may change diffuseColor, uses kPos (world), kNor (world) */
  fragment?: string;
  key?: string;
  /** Advanced hooks used by the kit's own shaders */
  uniforms?: Record<string, THREE.IUniform>; vertexPars?: string; vertexBegin?: string; vertexEnd?: string; fragmentPars?: string; roughnessCode?: string; normalCode?: string; aoCode?: string; lightCode?: string; emissiveCode?: string;
}

interface Shader { uniforms: Record<string, THREE.IUniform>; vertexShader: string; fragmentShader: string }

/** Adds the kit features to a MeshStandardMaterial or MeshPhysicalMaterial. Safe to call once per material. */
export function patchSurface<T extends THREE.MeshStandardMaterial>(material: T, o: SurfaceOptions = {}): T {
  if (material.userData.kitPatched) return material;
  material.userData.kitPatched = true;
  const macro = o.macro ?? 0.35, streaks = o.streaks ?? 0, wet = o.wet !== false, snow = o.snow !== false;
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    const s = shader as unknown as Shader;
    Object.assign(s.uniforms, worldUniforms, o.uniforms ?? {}, { kNoiseMap: { value: noiseTexture() }, kGrime: { value: new THREE.Vector3(o.grime?.base ?? 0, o.grime?.height ?? 1, o.grime?.strength ?? 0) } });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 kPos; varying vec3 kNor; uniform float kitTime; uniform vec3 kitWind;\n${o.vertexPars ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vertexBegin ?? ''}`)
      .replace('#include <project_vertex>', /* glsl */ `#include <project_vertex>
        { vec4 kp=vec4(transformed,1.0); vec3 kn=objectNormal;
        #ifdef USE_INSTANCING
          kp=instanceMatrix*kp; kn=mat3(instanceMatrix)*kn;
        #endif
        kPos=(modelMatrix*kp).xyz; kNor=normalize(mat3(modelMatrix)*kn); }
        ${o.vertexEnd ?? ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 kPos; varying vec3 kNor; uniform float kitWet,kitSnow,kitTime,kitRipple; uniform vec3 kGrime; float kPuddle=0.0; float kSnowAmt=0.0;\n${NOISE_TEXTURE_GLSL}${RIPPLE_GLSL}${o.fragmentPars ?? ''}`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        vec3 kN=normalize(kNor)*(gl_FrontFacing?1.0:-1.0);
        { vec2 kq=abs(kN.y)>0.6?kPos.xz:vec2(kPos.x+kPos.z,kPos.y);
          ${macro > 0 ? `float m1=kFbm(kq*0.23), m2=kFbm(kq*1.7+9.0); diffuseColor.rgb*=1.0+${macro.toFixed(3)}*((m1-0.47)*1.1+(m2-0.47)*0.55); diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.05,1.0,0.92),${macro.toFixed(3)}*smoothstep(0.4,0.7,m1));` : ''}
          ${streaks > 0 ? `if(abs(kN.y)<0.5){ float sx=kPos.x*abs(kN.z)+kPos.z*abs(kN.x); float st=kNoise(vec2(sx*5.0,kPos.y*0.35))*kNoise(vec2(sx*17.0,kPos.y*0.8+4.0)); st*=smoothstep(0.35,0.75,kFbm(vec2(sx*0.6,kPos.y*0.25))); diffuseColor.rgb*=1.0-${streaks.toFixed(3)}*smoothstep(0.12,0.5,st)*0.75; }` : ''}
          ${o.grime ? 'float gr=1.0-smoothstep(kGrime.x,kGrime.x+kGrime.y*(0.5+kFbm(kq*1.3)),kPos.y); diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(0.42,0.37,0.31),gr*kGrime.z);' : ''}
        }
        ${o.fragment ?? ''}
        ${wet ? `if(kitWet>0.0){ float up=smoothstep(0.93,0.99,kN.y); kPuddle=up*smoothstep(0.62-0.32*kitWet,0.70-0.30*kitWet,kFbm(kPos.xz*0.35+2.0))*smoothstep(0.35,0.7,kitWet); diffuseColor.rgb*=mix(1.0,mix(0.62,0.42,kPuddle),kitWet); }` : ''}
        ${snow ? `if(kitSnow>0.0){ float sn=kFbm(kPos.xz*2.3)*0.35+kFbm(kPos.xz*9.0+3.0)*0.15; kSnowAmt=smoothstep(0.62,0.80,kN.y+sn-0.25+(kitSnow-0.5)*0.5)*smoothstep(0.0,0.25,kitSnow); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.80,0.83,0.88),kSnowAmt); }` : ''}`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
        ${o.roughnessCode ?? ''}
        ${wet ? 'roughnessFactor=mix(roughnessFactor,mix(roughnessFactor*0.45,0.03,kPuddle),kitWet);' : ''}
        roughnessFactor=mix(roughnessFactor,0.75,kSnowAmt);`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor*=1.0-kSnowAmt;')
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        ${o.normalCode ?? ''}
        ${wet ? `if(kPuddle>0.0||kSnowAmt>0.0){ vec3 kw=kN; if(kitRipple>0.0&&kPuddle>0.0){ vec2 rp=kRipple(kPos.xz*2.0,kitTime)*kitRipple*0.5; kw=normalize(kw+vec3(rp.x,0.0,rp.y)); } normal=normalize(mix(normal,normalize((viewMatrix*vec4(kw,0.0)).xyz),max(kPuddle,kSnowAmt*0.6))); }` : ''}`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${o.aoCode ?? ''}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${o.lightCode ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${o.emissiveCode ?? ''}`);
  };
  const key = `kit|${macro}|${streaks}|${wet}|${snow}|${o.grime ? 1 : 0}|${o.key ?? o.fragment ?? ''}`;
  material.customProgramCacheKey = () => key + (material.userData.kitExtraKey ?? '');
  return material;
}

/** Plain painted/metal/plastic material without textures, still with macro variation, wetness and snow. */
export function paint(color: THREE.ColorRepresentation, options: { roughness?: number; metalness?: number; clearcoat?: number; emissive?: THREE.ColorRepresentation; emissiveIntensity?: number } & SurfaceOptions = {}): THREE.MeshStandardMaterial {
  const { roughness = 0.6, metalness = 0, clearcoat = 0, emissive, emissiveIntensity = 1, ...surface } = options;
  const p = { color, roughness, metalness, ...(emissive !== undefined ? { emissive, emissiveIntensity } : {}) };
  const m = clearcoat > 0 ? new THREE.MeshPhysicalMaterial({ ...p, clearcoat, clearcoatRoughness: 0.12 }) : new THREE.MeshStandardMaterial(p);
  return patchSurface(m, { macro: 0.15, ...surface });
}
