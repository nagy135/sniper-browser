import * as THREE from 'three';

/**
 * Wounds on bodies and clothes. Every character material carries this shader from the start with no wound in it; a hit
 * gives the actor its own copies. Those share the compiled program, so nothing is built at the moment of impact.
 * Everything lives in the bind pose, which makes it stick to the cloth while the body moves.
 */
export interface Wounds {
  /** xyz = place in the raw bind pose, w = radius of the stain in metres */
  points: THREE.Vector4[];
  /** Radius of the hole torn at the same place, metres */
  holes: { value: number[] };
  /** Raw bind pose units to metres */
  scale: { value: number };
  /** Torn off limbs. xyz = a point of the cut, w = 1: everything beyond is gone, -1: only what is beyond is there, 0: whole */
  cutAt: THREE.Vector4[];
  /** xyz = towards the hand or foot, w = shape of the torn edge */
  cutNormal: THREE.Vector4[];
  /** Which limb: left arm, right arm, left leg, right leg */
  cutLimb: THREE.Vector4[];
}
const four = (n: number) => Array.from({ length: n }, () => new THREE.Vector4(0, 0, 0, 0));
export const unhurt = (): Wounds => ({ points: four(4), holes: { value: [0, 0, 0, 0] }, scale: { value: 1 }, cutAt: four(2), cutNormal: four(2), cutLimb: four(2) });
const CLEAN = unhurt();
const tints = new WeakMap<THREE.Material, THREE.Color>();

const NOISE = /* glsl */ `
  float wh( vec3 p ) { return fract( sin( dot( p, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 ); }
  float wn( vec3 p ) {
    vec3 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( mix( wh( i ), wh( i + vec3( 1, 0, 0 ) ), f.x ), mix( wh( i + vec3( 0, 1, 0 ) ), wh( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
      mix( mix( wh( i + vec3( 0, 0, 1 ) ), wh( i + vec3( 1, 0, 1 ) ), f.x ), mix( wh( i + vec3( 0, 1, 1 ) ), wh( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
  }
  float stain( vec3 p, float r ) {
    float l = length( p );
    if ( r <= 0.0 || l > r * 3.0 ) return 0.0;
    float edge = wn( p * 34.0 ) * 0.6 + wn( p * 90.0 ) * 0.4;
    float soaked = smoothstep( r * 1.05, r * 0.8, l + ( edge - 0.5 ) * r * 1.1 );
    float drops = smoothstep( 0.76, 0.82, wn( p * 75.0 + 9.0 ) - l / r * 0.05 ) * smoothstep( r * 3.0, r * 1.2, l );
    return max( soaked, drops );
  }
  // Metres beyond the torn edge of a limb. Cloth and skin give way in strips.
  float beyondCut( vec3 q, vec4 n, float member ) {
    float d = dot( q, n.xyz );
    vec3 aside = q - n.xyz * d;
    d += 0.03 * ( wn( q * 42.0 + n.w ) - 0.5 ) + 0.016 * ( wn( q * 110.0 + n.w ) - 0.5 );
    d -= 0.045 * smoothstep( 0.62, 0.8, wn( aside * 46.0 + n.w * 3.0 ) );
    return min( d, ( member - 0.4 ) * 0.25 );
  }`;

const uniformsOf = (w: Wounds) => ({ uWounds: { value: w.points }, uHoles: w.holes, uWoundScale: w.scale, uCutAt: { value: w.cutAt }, uCutNormal: { value: w.cutNormal }, uCutLimb: { value: w.cutLimb } });

function dress(m: THREE.MeshPhysicalMaterial, wounds: Wounds): void {
  const tint = tints.get(m);
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniformsOf(wounds));
    if (tint) s.uniforms.uTint = { value: tint };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vBind; attribute vec4 aLimb; varying vec4 vLimb;${tint ? '\nattribute float aCloth; varying float vCloth;' : ''}`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvBind = position; vLimb = aLimb;${tint ? '\nvCloth = aCloth;' : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec4 uWounds[4]; uniform float uHoles[4]; uniform float uWoundScale; uniform vec4 uCutAt[2]; uniform vec4 uCutNormal[2]; uniform vec4 uCutLimb[2];
        varying vec3 vBind; varying vec4 vLimb;${tint ? '\nuniform vec3 uTint; varying float vCloth;' : ''}${NOISE}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        ${tint ? 'diffuseColor.rgb *= mix(vec3(1.0), uTint, smoothstep(0.35, 0.65, vCloth));' : ''}
        float blood = 0.0, gore = 0.0, pit = 0.0;
        for ( int i = 0; i < 2; i ++ ) if ( uCutAt[ i ].w != 0.0 ) {
          float d = beyondCut( ( vBind - uCutAt[ i ].xyz ) * uWoundScale, uCutNormal[ i ], dot( vLimb, uCutLimb[ i ] ) );
          if ( d * uCutAt[ i ].w > 0.0 ) discard;
          blood = max( blood, smoothstep( 0.075, 0.02, abs( d ) + 0.05 * wn( vBind * uWoundScale * 60.0 ) ) );
        }
        for ( int i = 0; i < 4; i ++ ) {
          vec3 p = ( vBind - uWounds[ i ].xyz ) * uWoundScale;
          blood = max( blood, stain( p, uWounds[ i ].w ) );
          float r = uHoles[ i ] * ( 0.55 + 0.9 * wn( p * 38.0 + float( i ) ) ), l = length( p );
          if ( uHoles[ i ] > 0.0 && l < r ) { gore = max( gore, smoothstep( r, r * 0.86, l ) ); pit = max( pit, 1.0 - l / r ); }
        }
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.115, 0.004, 0.003 ), blood * 0.94 );
        float lumps = wn( vBind * uWoundScale * 130.0 ) * 0.6 + wn( vBind * uWoundScale * 300.0 ) * 0.4;
        vec3 flesh = mix( mix( vec3( 0.11, 0.006, 0.005 ), vec3( 0.21, 0.06, 0.045 ), smoothstep( 0.62, 0.8, lumps ) * smoothstep( 0.55, 0.1, pit ) ), vec3( 0.012, 0.0008, 0.0008 ), smoothstep( 0.25, 0.75, pit + 0.35 * ( lumps - 0.5 ) ) );
        diffuseColor.rgb = mix( diffuseColor.rgb, flesh, gore );
        float relief = gore * ( 0.006 * lumps - 0.014 * pit );`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 slope = vec2( dFdx( relief ), dFdy( relief ) );
        if ( gore > 0.0 ) {
          vec3 sx = dFdx( - vViewPosition ), sy = dFdy( - vViewPosition ), r1 = cross( sy, normal ), r2 = cross( normal, sx );
          float det = dot( sx, r1 );
          normal = normalize( abs( det ) * normal - sign( det ) * ( slope.x * r1 + slope.y * r2 ) );
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( mix( roughnessFactor, 0.3, blood ), 0.22, gore );');
  };
  m.customProgramCacheKey = () => (tint ? 'actor-tint' : 'actor');
}

/** Prepare a shared character material. */
export function stainable(m: THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial { dress(m, CLEAN); return m; }

/** A copy with its own wounds. Missions patch materials too (baked light, for example): the copy takes over everything. */
export function wounded(source: THREE.Material, wounds: Wounds): THREE.Material {
  const material = source.clone();
  material.onBeforeCompile = (s, renderer) => { source.onBeforeCompile(s, renderer); Object.assign(s.uniforms, uniformsOf(wounds)); };
  material.customProgramCacheKey = () => source.customProgramCacheKey();
  return material;
}

/** Multiply the clothing (not skin) with a colour. */
export function tinted(src: THREE.MeshPhysicalMaterial, tint: string): THREE.MeshPhysicalMaterial {
  const m = src.clone(); const color = new THREE.Color(tint); const luma = Math.max(0.02, color.r * 0.21 + color.g * 0.72 + color.b * 0.07);
  color.multiplyScalar(Math.min(4, luma ** -0.6)); // shift the hue without darkening as much as a plain multiply
  tints.set(m, color); dress(m, CLEAN); return m;
}

const REACH = 0.3;
const v = new THREE.Vector3(), skin = new THREE.Matrix4(), part = new THREE.Matrix4();

/** Matrix from the raw bind pose of a vertex to the world */
export function skinMatrix(mesh: THREE.SkinnedMesh, i: number): THREE.Matrix4 {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, { bones, boneInverses } = mesh.skeleton;
  const e = skin.elements.fill(0);
  for (let k = 0; k < 4; k++) {
    const w = skinWeight.getComponent(i, k); if (!w) continue;
    const b = skinIndex.getComponent(i, k); part.multiplyMatrices(bones[b].matrixWorld, boneInverses[b]);
    for (let n = 0; n < 16; n++) e[n] += part.elements[n] * w;
  }
  return skin.multiply(mesh.bindMatrix);
}

/** `hole`: how wide the cloth and the flesh under it are torn open */
interface Site { at: THREE.Vector3; from: number; to: number; hole?: number }
/** One torn off limb on one mesh: where the cut runs in its raw bind pose, and the triangles that are left */
export interface Loss { mesh: THREE.SkinnedMesh; at: THREE.Vector3; normal: THREE.Vector3; seed: number; limb: number; scale: number; rest: THREE.BufferGeometry }

// A skinned vertex is a weighted average of positions transformed by its bones.
// Group vertices by their influences and bound each group by the union of the
// posed bone boxes. The two sides of a wound can then share one skinning pass.
interface Patch { bones: number[]; vertices: number[] }
interface Skin { local: THREE.Box3[]; posed: THREE.Box3[]; patches: Patch[]; weightError: number }
const skins = new WeakMap<THREE.BufferAttribute | THREE.InterleavedBufferAttribute, Skin>();

export function prepareSkin(mesh: THREE.SkinnedMesh): Skin {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const { bones, boneInverses } = mesh.skeleton;
  const local = bones.map(() => new THREE.Box3()), groups = new Map<number, Patch>();
  const step = position.count > 6000 ? 2 : 1;
  let weightError = 0;
  for (let i = 0; i < position.count; i += step) {
    let key = 0, sum = 0;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k); if (!w) continue;
      const b = skinIndex.getComponent(i, k);
      key = key * (bones.length + 1) + b + 1;
      sum += w;
      local[b].expandByPoint(v.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix).applyMatrix4(boneInverses[b]));
    }
    weightError = Math.max(weightError, Math.abs(sum - 1));
    let group = groups.get(key);
    if (!group) {
      group = { bones: [], vertices: [] };
      for (let k = 0; k < 4; k++) if (skinWeight.getComponent(i, k)) group.bones.push(skinIndex.getComponent(i, k));
      groups.set(key, group);
    }
    group.vertices.push(i);
  }
  const data = { local, posed: bones.map(() => new THREE.Box3()), patches: [...groups.values()], weightError };
  skins.set(position, data);
  return data;
}

const bounds = new THREE.Box3(), surface = new THREE.Vector3();
function nearest(mesh: THREE.SkinnedMesh, sites: [Site, Site]) {
  const { local, posed, patches, weightError } = skins.get(mesh.geometry.attributes.position) ?? prepareSkin(mesh);
  const { bones } = mesh.skeleton;
  for (let b = 0; b < bones.length; b++) {
    if (local[b].isEmpty()) continue;
    const box = posed[b].copy(local[b]).applyMatrix4(bones[b].matrixWorld);
    // Allow for quantised weights whose sum differs slightly from one.
    box.expandByScalar(1e-6 + weightError * Math.max(box.min.length(), box.max.length()));
  }
  const best = [{ index: -1, distanceSq: Infinity }, { index: -1, distanceSq: Infinity }];
  for (const patch of patches) {
    bounds.makeEmpty();
    for (const b of patch.bones) bounds.union(posed[b]);
    if (bounds.clampPoint(sites[0].at, v).distanceToSquared(sites[0].at) > Math.min(REACH * REACH, best[0].distanceSq) &&
        bounds.clampPoint(sites[1].at, v).distanceToSquared(sites[1].at) > Math.min(REACH * REACH, best[1].distanceSq)) continue;
    for (const i of patch.vertices) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      for (let s = 0; s < 2; s++) {
        const d = v.distanceToSquared(sites[s].at), prev = best[s];
        if (d < prev.distanceSq || (d === prev.distanceSq && i < prev.index)) { prev.index = i; prev.distanceSq = d; }
      }
    }
  }
  return best;
}

/** The stains of one actor: room for two hits, each with the way in and the way out. */
export class Bleeding {
  private readonly own: { mesh: THREE.SkinnedMesh; material: THREE.Material; wounds: Wounds }[];
  private readonly growing = new Map<THREE.Vector4, { from: number; to: number; at: number; holes: number[]; slot: number; hole: number }>();
  /** Each cut knows the geometry before and after it, for the replay */
  private readonly cuts: { at: number; mesh: THREE.SkinnedMesh; point: THREE.Vector4; whole: THREE.BufferGeometry; rest: THREE.BufferGeometry }[] = [];
  private hits = 0;

  constructor(meshes: THREE.SkinnedMesh[]) {
    this.own = meshes.map((mesh) => {
      const wounds = unhurt(), material = wounded(mesh.material as THREE.Material, wounds);
      mesh.material = material; return { mesh, material, wounds };
    });
  }

  /** World matrices must be current. */
  hit(at: number, sites: [Site, Site]): void {
    if (!this.own.length) return;
    const slot = (this.hits++ % 2) * 2;
    const near = this.own.map(({ mesh }) => nearest(mesh, sites));
    sites.forEach((site, s) => {
      for (const { wounds } of this.own) {
        const previous = wounds.points[slot + s];
        this.growing.delete(previous);
        previous.w = 0;
        wounds.holes.value[slot + s] = 0;
      }
      // The capsules are rounder than the body: use the nearest skin or cloth of any part
      const first = near.reduce((a, b, i) => (b[s].distanceSq < near[a][s].distanceSq ? i : a), 0);
      if (near[first][s].distanceSq > REACH * REACH) return;
      const closest = this.own[first].mesh;
      closest.getVertexPosition(near[first][s].index, surface).applyMatrix4(closest.matrixWorld);
      this.own.forEach(({ mesh, wounds }, n) => {
        if (near[n][s].distanceSq > REACH * REACH) return;
        const m = skinMatrix(mesh, near[n][s].index); wounds.scale.value = m.getMaxScaleOnAxis();
        v.copy(surface).applyMatrix4(m.invert()); const point = wounds.points[slot + s].set(v.x, v.y, v.z, site.from);
        this.growing.set(point, { from: site.from, to: site.to, at, holes: wounds.holes.value, slot: slot + s, hole: site.hole ?? 0 });
      });
    });
  }

  /** Absolute actor time lets the replay wind back just the last hit, keeping earlier ones. */
  show(time: number): void {
    for (const [point, g] of this.growing) {
      const age = time - g.at;
      point.w = age < 0 ? 0 : g.from + (g.to - g.from) * (1 - Math.exp(-age / 1.5));
      g.holes[g.slot] = age < 0 ? 0 : g.hole;
    }
    // A second cut starts from what the first one left: undo from the last, do from the first
    for (let i = this.cuts.length - 1; i >= 0; i--) { const c = this.cuts[i]; c.point.w = time < c.at ? 0 : 1; if (time < c.at) c.mesh.geometry = c.whole; }
    for (const c of this.cuts) if (time >= c.at) c.mesh.geometry = c.rest;
  }

  /** Take a limb off at actor time `at`. At most two. */
  cut(at: number, losses: Loss[]): void {
    for (const loss of losses) {
      const own = this.own.find((o) => o.mesh === loss.mesh), i = own?.wounds.cutAt.findIndex((c) => c.w === 0) ?? -1;
      if (!own || i < 0) continue;
      const { wounds } = own;
      wounds.scale.value = loss.scale;
      const point = wounds.cutAt[i].set(loss.at.x, loss.at.y, loss.at.z, 1);
      wounds.cutNormal[i].set(loss.normal.x, loss.normal.y, loss.normal.z, loss.seed);
      wounds.cutLimb[i].set(0, 0, 0, 0).setComponent(loss.limb, 1);
      this.cuts.push({ at, mesh: loss.mesh, point, whole: loss.mesh.geometry, rest: loss.rest });
      loss.mesh.geometry = loss.rest;
    }
  }

  dispose(): void { for (const { material } of this.own) material.dispose(); for (const c of this.cuts) c.rest.dispose(); }
}
