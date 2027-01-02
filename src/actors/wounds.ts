import * as THREE from 'three';

/**
 * Blood on people. Every character material carries the stain shader from the start with no stain in it; a hit gives the
 * actor its own copies. Those share the compiled program, so nothing is built at the moment of impact.
 * Stains live in the bind pose, which makes them stick to the cloth while the body moves.
 */
export interface Wounds {
  /** xyz = place in the raw bind pose, w = radius in metres */
  points: THREE.Vector4[];
  /** Raw bind pose units to metres */
  scale: { value: number };
}
const none = (): Wounds => ({ points: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0)), scale: { value: 1 } });
const CLEAN = none();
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
  }`;

function dress(m: THREE.MeshPhysicalMaterial, wounds: Wounds): void {
  const tint = tints.get(m);
  m.onBeforeCompile = (s) => {
    s.uniforms.uWounds = { value: wounds.points };
    s.uniforms.uWoundScale = wounds.scale;
    if (tint) s.uniforms.uTint = { value: tint };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vBind;${tint ? '\nattribute float aCloth; varying float vCloth;' : ''}`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvBind = position;${tint ? '\nvCloth = aCloth;' : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec4 uWounds[4]; uniform float uWoundScale; varying vec3 vBind;${tint ? '\nuniform vec3 uTint; varying float vCloth;' : ''}${NOISE}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        ${tint ? 'diffuseColor.rgb *= mix(vec3(1.0), uTint, smoothstep(0.35, 0.65, vCloth));' : ''}
        float blood = 0.0;
        for ( int i = 0; i < 4; i ++ ) blood = max( blood, stain( ( vBind - uWounds[ i ].xyz ) * uWoundScale, uWounds[ i ].w ) );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.115, 0.004, 0.003 ), blood * 0.94 );`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.3, blood );');
  };
  m.customProgramCacheKey = () => (tint ? 'actor-tint' : 'actor');
}

/** Prepare a shared character material. */
export function stainable(m: THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial { dress(m, CLEAN); return m; }

/** Multiply the clothing (not skin) with a colour. */
export function tinted(src: THREE.MeshPhysicalMaterial, tint: string): THREE.MeshPhysicalMaterial {
  const m = src.clone(); const color = new THREE.Color(tint); const luma = Math.max(0.02, color.r * 0.21 + color.g * 0.72 + color.b * 0.07);
  color.multiplyScalar(Math.min(4, luma ** -0.6)); // shift the hue without darkening as much as a plain multiply
  tints.set(m, color); dress(m, CLEAN); return m;
}

const REACH = 0.3;
const v = new THREE.Vector3(), skin = new THREE.Matrix4(), part = new THREE.Matrix4();

/** Matrix from the raw bind pose of a vertex to the world */
function skinMatrix(mesh: THREE.SkinnedMesh, i: number): THREE.Matrix4 {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, { bones, boneInverses } = mesh.skeleton;
  const e = skin.elements.fill(0);
  for (let k = 0; k < 4; k++) {
    const w = skinWeight.getComponent(i, k); if (!w) continue;
    const b = skinIndex.getComponent(i, k); part.multiplyMatrices(bones[b].matrixWorld, boneInverses[b]);
    for (let n = 0; n < 16; n++) e[n] += part.elements[n] * w;
  }
  return skin.multiply(mesh.bindMatrix);
}

interface Site { at: THREE.Vector3; from: number; to: number }

/** The stains of one actor: room for two hits, each with the way in and the way out. */
export class Bleeding {
  private readonly own: { mesh: THREE.SkinnedMesh; material: THREE.Material; wounds: Wounds }[];
  private readonly growing = new Map<THREE.Vector4, { from: number; to: number; at: number }>();
  private hits = 0;

  constructor(meshes: THREE.SkinnedMesh[]) {
    this.own = meshes.map((mesh) => {
      const old = mesh.material as THREE.MeshPhysicalMaterial, material = old.clone(), wounds = none();
      const tint = tints.get(old); if (tint) tints.set(material, tint);
      dress(material, wounds); mesh.material = material; return { mesh, material, wounds };
    });
  }

  /** World matrices must be current. */
  hit(at: number, sites: [Site, Site]): void {
    if (!this.own.length) return;
    const slot = (this.hits++ % 2) * 2;
    sites.forEach((site, s) => {
      for (const { wounds } of this.own) {
        const previous = wounds.points[slot + s];
        this.growing.delete(previous);
        previous.w = 0;
      }
      const near = this.own.map(({ mesh }) => {
        const p = mesh.geometry.attributes.position; let best = Infinity, index = 0;
        const step = p.count > 6000 ? 2 : 1;
        for (let i = 0; i < p.count; i += step) { mesh.getVertexPosition(i, v); const d = mesh.localToWorld(v).distanceToSquared(site.at); if (d < best) { best = d; index = i; } }
        return { index, distance: Math.sqrt(best) };
      });
      // The capsules are rounder than the body: use the nearest skin or cloth of any part
      const first = near.reduce((a, b, i) => (b.distance < near[a].distance ? i : a), 0);
      const surface = this.own[first].mesh.localToWorld(this.own[first].mesh.getVertexPosition(near[first].index, new THREE.Vector3()));
      this.own.forEach(({ mesh, wounds }, n) => {
        if (near[n].distance > REACH) return;
        const m = skinMatrix(mesh, near[n].index); wounds.scale.value = m.getMaxScaleOnAxis();
        v.copy(surface).applyMatrix4(m.invert()); const point = wounds.points[slot + s].set(v.x, v.y, v.z, site.from);
        this.growing.set(point, { from: site.from, to: site.to, at });
      });
    });
  }

  /** Absolute actor time lets the replay wind back just the last hit, keeping earlier ones. */
  show(time: number): void {
    for (const [point, g] of this.growing) {
      const age = time - g.at;
      point.w = age < 0 ? 0 : g.from + (g.to - g.from) * (1 - Math.exp(-age / 1.5));
    }
  }

  dispose(): void { for (const { material } of this.own) material.dispose(); }
}
