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
/** Everybody within w metres of this place, in the space of the camera, turns to glass. Only the replay does that (core/xray.ts). */
export const SEE_THROUGH = { value: new THREE.Vector4(0, 0, 0, 0) };
export const SEEN_THROUGH = /* glsl */ `
  if ( uSeeThrough.w > 0.0 && distance( - vViewPosition, uSeeThrough.xyz ) < uSeeThrough.w ) discard;`;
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

const uniformsOf = (w: Wounds) => ({ uWounds: { value: w.points }, uHoles: w.holes, uWoundScale: w.scale, uLimbAt: { value: w.cutAt }, uLimbNormal: { value: w.cutNormal }, uCutLimb: { value: w.cutLimb } });

function dress(m: THREE.MeshPhysicalMaterial, wounds: Wounds, head = false): void {
  const tint = tints.get(m);
  const cut = m.onBeforeCompile;
  m.onBeforeCompile = (s, renderer) => {
    if (head) cut.call(m, s, renderer);
    Object.assign(s.uniforms, uniformsOf(wounds), head ? {} : { uSeeThrough: SEE_THROUGH });
    if (tint) s.uniforms.uTint = { value: tint };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vBind; attribute vec4 aLimb; varying vec4 vLimb;${tint ? '\nattribute float aCloth; varying float vCloth;' : ''}`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvBind = position; vLimb = aLimb;${tint ? '\nvCloth = aCloth;' : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec4 uWounds[4]; uniform float uHoles[4]; uniform float uWoundScale; uniform vec4 uLimbAt[2]; uniform vec4 uLimbNormal[2]; uniform vec4 uCutLimb[2];${head ? '' : ' uniform vec4 uSeeThrough;'}
        varying vec3 vBind; varying vec4 vLimb;${tint ? '\nuniform vec3 uTint; varying float vCloth;' : ''}${NOISE}`)
      .replace('#include <map_fragment>', `#include <map_fragment>${head ? '' : SEEN_THROUGH}
        ${tint ? 'diffuseColor.rgb *= mix(vec3(1.0), uTint, smoothstep(0.35, 0.65, vCloth));' : ''}
        float blood = 0.0, gore = 0.0, pit = 0.0;
        for ( int i = 0; i < 2; i ++ ) if ( uLimbAt[ i ].w != 0.0 ) {
          float d = beyondCut( ( vBind - uLimbAt[ i ].xyz ) * uWoundScale, uLimbNormal[ i ], dot( vLimb, uCutLimb[ i ] ) );
          if ( d * uLimbAt[ i ].w > 0.0 ) discard;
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
  m.customProgramCacheKey = () => (head ? 'actor-neck' : tint ? 'actor-tint' : 'actor');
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

// A skinned patch stays within the combined bounds of the bones that
// influence it. Cull whole regions before testing the smaller patches.
interface Part { bone: number; box: THREE.Box3 }
interface Patch { parts: Part[]; faces: number[] }
interface Region { parts: Part[]; patches: Patch[] }
interface Skin { regions: Region[]; weightError: number; index: THREE.BufferAttribute | null }
const skins = new WeakMap<THREE.BufferAttribute | THREE.InterleavedBufferAttribute, Skin>();
const posed: THREE.Vector3[] = [];
let visited = new Uint8Array();

function partBox(parts: Part[], bone: number) {
  let part = parts.find((p) => p.bone === bone);
  if (!part) { part = { bone, box: new THREE.Box3() }; parts.push(part); }
  return part.box;
}

export function prepareSkin(mesh: THREE.SkinnedMesh): Skin {
  const { attributes: { position, skinIndex, skinWeight }, index } = mesh.geometry;
  const { boneInverses } = mesh.skeleton;
  const regions = new Map<number, Region>(), patches = new Map<number, Patch>(), center = new THREE.Vector3();
  const key = () => center.x + 256 * center.y + 65536 * center.z;
  const vertex = (i: number) => index ? index.getX(i) : i;
  let weightError = 0;
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    center.setScalar(0);
    for (let j = i; j < i + 3; j++) center.add(v.fromBufferAttribute(position, vertex(j)));
    center.multiplyScalar(1 / 3).applyMatrix4(mesh.bindMatrix).multiplyScalar(32).floor();
    let patch = patches.get(key());
    if (!patch) {
      patch = { parts: [], faces: [] }; patches.set(key(), patch);
      center.multiplyScalar(1 / 4).floor();
      let region = regions.get(key());
      if (!region) { region = { parts: [], patches: [] }; regions.set(key(), region); }
      region.patches.push(patch);
    }
    for (let j = i; j < i + 3; j++) {
      const n = vertex(j);
      patch.faces.push(n);
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.getComponent(n, k); if (!w) continue;
        const bone = skinIndex.getComponent(n, k);
        partBox(patch.parts, bone).expandByPoint(v.fromBufferAttribute(position, n).applyMatrix4(mesh.bindMatrix).applyMatrix4(boneInverses[bone]));
        sum += w;
      }
      weightError = Math.max(weightError, Math.abs(sum - 1));
    }
  }
  for (const region of regions.values()) for (const patch of region.patches) {
    for (const part of patch.parts) partBox(region.parts, part.bone).union(part.box);
  }
  if (position.count > posed.length) {
    while (posed.length < position.count) posed.push(new THREE.Vector3());
    visited = new Uint8Array(position.count);
  }
  const data = { regions: [...regions.values()], weightError, index };
  skins.set(position, data);
  return data;
}

// The neck is part of the head material. Keep its existing skull shader.
const dressed = new WeakSet<THREE.Material>();
export function prepareNeck(mesh: THREE.SkinnedMesh): void {
  const material = mesh.material as THREE.MeshPhysicalMaterial;
  if (!skins.has(mesh.geometry.attributes.position)) prepareSkin(mesh);
  if (!/head/.test(material.name)) return;
  if (!dressed.has(material)) { dress(material, CLEAN, true); dressed.add(material); }
}

const bounds = new THREE.Box3(), center = new THREE.Vector3(), half = new THREE.Vector3();
const triangle = new THREE.Triangle(), hit = new THREE.Vector3(), weights = new THREE.Vector3();
// The shot keeps the original entry vector, even through a second hit.
const contacts = new WeakMap<THREE.Vector3, THREE.Vector3>();
export const contactFor = (entry: THREE.Vector3): THREE.Vector3 | undefined => contacts.get(entry);

function visit(mesh: THREE.SkinnedMesh, select: (box: THREE.Box3) => boolean, face: (a: number, b: number, c: number) => void) {
  const { attributes: { position }, index } = mesh.geometry;
  const skin = skins.get(position) ?? prepareSkin(mesh);
  const overlaps = (parts: Part[]) => {
    bounds.makeEmpty();
    // Transform the centre and half extents instead of all eight corners.
    for (const { bone, box } of parts) {
      const m = mesh.skeleton.bones[bone].matrixWorld, e = m.elements;
      box.getCenter(center).applyMatrix4(m);
      const { x, y, z } = box.getSize(half).multiplyScalar(0.5);
      half.set(
        Math.abs(e[0]) * x + Math.abs(e[4]) * y + Math.abs(e[8]) * z,
        Math.abs(e[1]) * x + Math.abs(e[5]) * y + Math.abs(e[9]) * z,
        Math.abs(e[2]) * x + Math.abs(e[6]) * y + Math.abs(e[10]) * z,
      );
      bounds.min.min(v.subVectors(center, half)); bounds.max.max(v.addVectors(center, half));
    }
    if (skin.weightError > 1e-8) bounds.expandByScalar(skin.weightError * Math.max(bounds.min.length(), bounds.max.length()));
    return select(bounds);
  };
  // After a cut, only the triangle index changes.
  visited.fill(0);
  if (index && index !== skin.index) {
    visited.fill(2);
    for (const i of index.array) visited[i] = 0;
  }
  const vertex = (i: number) => {
    if (!visited[i]) { mesh.getVertexPosition(i, posed[i]).applyMatrix4(mesh.matrixWorld); visited[i] = 1; }
    return posed[i];
  };
  for (const region of skin.regions) {
    if (!overlaps(region.parts)) continue;
    for (const { parts, faces } of region.patches) {
      if (!overlaps(parts)) continue;
      for (let i = 0; i < faces.length; i += 3) {
        const a = faces[i], b = faces[i + 1], c = faces[i + 2];
        if ((visited[a] | visited[b] | visited[c]) & 2) continue;
        triangle.set(vertex(a), vertex(b), vertex(c));
        face(a, b, c);
      }
    }
  }
}

/** Test the replay's sightlines together, skinning the nearby triangles only once. */
export function checkViews(mesh: THREE.SkinnedMesh, views: THREE.Raycaster[]): void {
  visit(mesh, (box) => views.some((r) => r.far && r.ray.intersectsBox(box)), () => {
    for (const r of views) {
      if (!r.far || !r.ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit)) continue;
      const d = r.ray.origin.distanceTo(hit);
      if (d >= r.near && d <= r.far) r.far = 0;
    }
  });
}

function surface(meshes: THREE.SkinnedMesh[], entry: THREE.Vector3, exit: THREE.Vector3) {
  const dir = exit.clone().sub(entry).normalize();
  if (!dir.lengthSq()) dir.set(0, 0, -1); // The loading rehearsal supplies just one point.
  // The collision system can report the chest behind a raised arm.
  const ray = new THREE.Ray(entry.clone().addScaledVector(dir, -0.55), dir);
  const end = ray.origin.distanceTo(exit) + 0.12;
  const mark = () => ({ mesh: null as THREE.SkinnedMesh | null, point: new THREE.Vector3(), bind: new THREE.Vector3(), scale: 1 });
  const first = mark(), last = mark();
  let near = end, far = 0, nearest = 0.09 ** 2;
  const scan = (graze: boolean) => {
    for (const mesh of meshes) {
      if (!mesh.visible) continue;
      visit(mesh, (box) => graze ? box.clampPoint(entry, v).distanceToSquared(entry) < nearest : ray.intersectsBox(box), (a, b, c) => {
        let site = first;
        if (graze) {
          const d = triangle.closestPointToPoint(entry, hit).distanceToSquared(entry);
          if (d >= nearest) return;
          nearest = d;
        } else {
          if (!ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit)) return;
          const d = hit.distanceTo(ray.origin);
          if (d > end) return;
          if (triangle.isFrontFacing(dir)) {
            if (d >= near) return;
            near = d;
          } else {
            if (d <= far) return;
            far = d; site = last;
          }
        }
        // Interpolate the same bind coordinates as the fragment shader.
        triangle.getBarycoord(hit, weights);
        site.point.copy(hit); site.mesh = mesh;
        THREE.Triangle.getInterpolatedAttribute(mesh.geometry.attributes.position, a, b, c, weights, site.bind);
        site.scale = skinMatrix(mesh, a).getMaxScaleOnAxis();
      });
    }
  };
  scan(false);
  if (!first.mesh) scan(true); // A capsule can extend just outside the silhouette.
  if (far <= near + 0.025) last.mesh = null;
  return [first, last];
}

/** The stains of one actor: room for two hits, each with the way in and the way out. */
export class Bleeding {
  private readonly own = new Map<THREE.SkinnedMesh, { material: THREE.Material; wounds: Wounds }>();
  private readonly growing = new Map<THREE.Vector4, { from: number; to: number; at: number; holes: number[]; slot: number; hole: number }>();
  /** Each cut knows the geometry before and after it, for the replay */
  private readonly cuts: { at: number; mesh: THREE.SkinnedMesh; point: THREE.Vector4; whole: THREE.BufferGeometry; rest: THREE.BufferGeometry }[] = [];
  private hits = 0;

  constructor(private readonly meshes: THREE.SkinnedMesh[]) {}

  private dress(mesh: THREE.SkinnedMesh) {
    let own = this.own.get(mesh);
    if (!own) {
      const wounds = unhurt(), material = wounded(mesh.material as THREE.Material, wounds);
      mesh.material = material;
      this.own.set(mesh, own = { material, wounds });
    }
    return own.wounds;
  }

  /** World matrices must be current. */
  hit(at: number, sites: [Site, Site]): void {
    const slot = (this.hits++ % 2) * 2;
    const marks = surface(this.meshes, sites[0].at, sites[1].at);
    if (marks[0].mesh) contacts.set(sites[0].at, marks[0].point);
    sites.forEach((site, s) => {
      for (const { wounds } of this.own.values()) {
        const previous = wounds.points[slot + s];
        this.growing.delete(previous);
        previous.w = 0;
        wounds.holes.value[slot + s] = 0;
      }
      const { mesh, bind, scale } = marks[s];
      if (!mesh) return;
      const wounds = this.dress(mesh);
      wounds.scale.value = scale;
      const point = wounds.points[slot + s].set(bind.x, bind.y, bind.z, site.from);
      this.growing.set(point, { from: site.from, to: site.to, at, holes: wounds.holes.value, slot: slot + s, hole: site.hole ?? 0 });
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
    for (let i = this.cuts.length - 1; i >= 0; i--) { const c = this.cuts[i]; c.point.w = time <= c.at ? 0 : 1; if (time <= c.at) c.mesh.geometry = c.whole; }
    for (const c of this.cuts) if (time > c.at) c.mesh.geometry = c.rest;
  }

  /** Take a limb off at actor time `at`. At most two. */
  cut(at: number, losses: Loss[]): void {
    for (const loss of losses) {
      const wounds = this.dress(loss.mesh), i = wounds.cutAt.findIndex((c) => c.w === 0);
      if (i < 0) continue;
      wounds.scale.value = loss.scale;
      const point = wounds.cutAt[i].set(loss.at.x, loss.at.y, loss.at.z, 1);
      wounds.cutNormal[i].set(loss.normal.x, loss.normal.y, loss.normal.z, loss.seed);
      wounds.cutLimb[i].set(0, 0, 0, 0).setComponent(loss.limb, 1);
      this.cuts.push({ at, mesh: loss.mesh, point, whole: loss.mesh.geometry, rest: loss.rest });
      loss.mesh.geometry = loss.rest;
    }
  }

  dispose(): void { for (const { material } of this.own.values()) material.dispose(); for (const c of this.cuts) c.rest.dispose(); }
}
