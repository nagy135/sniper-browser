/** Kitbash helpers for the quarry and the farm: merged geometry per material, UVs in metres, assets with fallbacks. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SurfaceKind } from '../core/types';
import { loadMaterial, loadModel, rng, TREE_KEYS, type MaterialOptions, type ModelKey, type TextureKey } from '../world';
import { MODEL_INFO, TEXTURE_INFO } from '../world/manifest';

export const hasModel = (key: string): key is ModelKey => key in MODEL_INFO;
export const canScatter = (key: string): boolean => hasModel(key) || (TREE_KEYS as readonly string[]).includes(key);
/** First texture set that exists; later entries are fallbacks while the kit is incomplete */
export const texture = (...keys: string[]): TextureKey => (keys.find((k) => k in TEXTURE_INFO) ?? 'concrete') as TextureKey;
export const surfaceMaterial = (keys: string[], options: MaterialOptions = {}) => loadMaterial(texture(...keys), options);

type Vec3 = [number, number, number];

/** Box with UVs in metres on every face. */
export function boxGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const size: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) { const k = f * 4 + i; uv.setXY(k, uv.getX(k) * size[f][0], uv.getY(k) * size[f][1]); }
  return g;
}

export function tubeGeometry(bottom: number, top: number, h: number, sides = 20, open = false): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(top, bottom, h, sides, 1, open);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const round = Math.max(bottom, top) * Math.PI * 2;
  const wall = (sides + 1) * 2;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (i < wall ? round : top * 2), uv.getY(i) * (i < wall ? h : top * 2));
  return g;
}

/** Collects geometry per material and turns it into one mesh per material. */
export class Batch {
  private readonly lists = new Map<THREE.Material, { surface: SurfaceKind; parts: THREE.BufferGeometry[] }>();
  private readonly frame = new THREE.Matrix4();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();

  /** Local frame for the following calls: position and compass-free yaw in degrees (counter-clockwise from above) */
  at(x: number, y: number, z: number, yawDeg = 0): this {
    this.frame.makeRotationY(THREE.MathUtils.degToRad(yawDeg)).setPosition(x, y, z);
    return this;
  }

  add(material: THREE.Material, geometry: THREE.BufferGeometry, position: Vec3 = [0, 0, 0], rotationDeg: Vec3 = [0, 0, 0], surface?: SurfaceKind): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    this.e.set(...(rotationDeg.map(THREE.MathUtils.degToRad) as Vec3));
    this.m.compose(new THREE.Vector3(...position), this.q.setFromEuler(this.e), new THREE.Vector3(1, 1, 1)).premultiply(this.frame);
    g.applyMatrix4(this.m);
    const list = this.lists.get(material) ?? { surface: surface ?? (material.userData.surface as SurfaceKind | undefined) ?? 'metal', parts: [] };
    list.parts.push(g);
    this.lists.set(material, list);
    return this;
  }

  /** Box centred on x/z, standing on y */
  box(material: THREE.Material, size: Vec3, position: Vec3, rotationDeg: Vec3 = [0, 0, 0]): this {
    return this.add(material, boxGeometry(...size), [position[0], position[1] + size[1] / 2, position[2]], rotationDeg);
  }

  /** Cylinder or cone standing on y */
  tube(material: THREE.Material, bottom: number, top: number, height: number, position: Vec3, sides = 20, open = false): this {
    return this.add(material, tubeGeometry(bottom, top, height, sides, open), [position[0], position[1] + height / 2, position[2]]);
  }

  /** Beam between two points; width sideways, height upwards */
  beam(material: THREE.Material, a: Vec3, b: Vec3, width: number, height = width): this {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b), length = from.distanceTo(to);
    const g = boxGeometry(width, height, length);
    const up = Math.abs(to.y - from.y) / length > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    g.applyMatrix4(new THREE.Matrix4().lookAt(from, to, up)).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    return this.add(material, g);
  }

  /** Cable with sag */
  cable(material: THREE.Material, a: Vec3, b: Vec3, sag: number, radius = 0.02, steps = 12): this {
    const p = (t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
    for (let i = 0; i < steps; i++) this.beam(material, p(i / steps), p((i + 1) / steps), radius * 2);
    return this;
  }

  build(name = 'batch'): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [material, { surface, parts }] of this.lists) {
      const mesh = new THREE.Mesh(mergeGeometries(parts), material);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.surface = surface;
      mesh.name = `${name}:${material.name || surface}`;
      group.add(mesh);
    }
    this.lists.clear();
    return group;
  }
}

export interface Placement { model: string; at: [number, number]; y?: number; yaw?: number; scale?: number; tilt?: Vec3 }

/** Places kit models on the ground; unknown keys are skipped so a mission still loads while assets are missing. */
export async function placeModels(ground: (x: number, z: number) => number, list: Placement[]): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = 'props';
  const byModel = new Map<string, Placement[]>();
  for (const p of list) if (hasModel(p.model)) byModel.set(p.model, [...(byModel.get(p.model) ?? []), p]);
  await Promise.all([...byModel].map(async ([key, places]) => {
    const asset = await loadModel(key as ModelKey);
    const matrices = places.map((p) => {
      const tilt = (p.tilt ?? [0, 0, 0]).map(THREE.MathUtils.degToRad) as Vec3;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt[0], THREE.MathUtils.degToRad(p.yaw ?? 0) + tilt[1], tilt[2], 'YXZ'));
      const s = p.scale ?? 1;
      return new THREE.Matrix4().compose(new THREE.Vector3(p.at[0], p.y ?? ground(p.at[0], p.at[1]) - 0.015, p.at[1]), q, new THREE.Vector3(s, s, s));
    });
    for (const child of asset.instantiate().children as THREE.Mesh[]) {
      child.updateMatrix();
      const mesh = new THREE.InstancedMesh(child.geometry, child.material, matrices.length);
      matrices.forEach((m, i) => mesh.setMatrixAt(i, m.clone().multiply(child.matrix)));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = key;
      Object.assign(mesh.userData, child.userData);
      mesh.computeBoundingSphere();
      mesh.computeBoundingBox();
      group.add(mesh);
    }
  }));
  return group;
}

/** Stacked sacks or crates: rows on a pallet with small random offsets */
export function stack(model: string, x: number, z: number, size: Vec3, counts: Vec3, base: number, seed: number, yaw = 0): Placement[] {
  const r = rng(seed), out: Placement[] = [], c = Math.cos(THREE.MathUtils.degToRad(yaw)), s = Math.sin(THREE.MathUtils.degToRad(yaw));
  for (let j = 0; j < counts[1]; j++) for (let i = 0; i < counts[0]; i++) for (let k = 0; k < counts[2]; k++) {
    if (j === counts[1] - 1 && r() < 0.35) continue;
    const lx = (i - (counts[0] - 1) / 2) * size[0] + (r() - 0.5) * 0.05, lz = (k - (counts[2] - 1) / 2) * size[2] + (r() - 0.5) * 0.05;
    out.push({ model, at: [x + lx * c + lz * s, z - lx * s + lz * c], y: base + j * size[1], yaw: yaw + (r() - 0.5) * 9 + (r() < 0.5 ? 180 : 0) });
  }
  return out;
}

/** Soft additive sprite used for lamp halos */
export function glow(color: THREE.ColorRepresentation, size: number, intensity: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d')!;
  const gradient = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.12, 'rgba(255,255,255,0.42)');
  gradient.addColorStop(0.4, 'rgba(255,255,255,0.09)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gradient;
  g.fillRect(0, 0, 128, 128);
  const material = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), color: new THREE.Color(color).multiplyScalar(intensity), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(size);
  Object.assign(sprite.userData, { noCollide: true, bulletproof: false });
  return sprite;
}
