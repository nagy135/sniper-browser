import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { CATALOGUE } from './catalogue';
import { Bleeding, prepareSkin, stainable } from './wounds';
import { BODY, cutAt, prepareLimbs, sever } from './sever';
import { Ragdoll } from './ragdoll';
import { cuttable } from './wound';

export type ClipMeta = { duration: number; speed?: number; once?: boolean };
/** Head measurements relative to the head bone, used to fit hats. */
export type HeadFit = { halfWidth: number; front: number; back: number; top: number; /** Chest surface in front of the Spine2 bone, by height step (0.15, 0.1 … -0.15 m) */ chest: number[] };
export interface ModelAsset {
  key: string;
  scene: THREE.Group;
  mesh: THREE.SkinnedMesh[];
  hip: number;
  headFit: HeadFit;
  /** Clips whose hip track is scaled to this model */
  clips: Map<string, THREE.AnimationClip>;
}

const HAND_BONES = /Hand|Finger|Neck|Head|Blink|Jaw/;
const LIMB_BONES = [/_L_(UpperArm|Forearm|Hand|Finger)/, /_R_(UpperArm|Forearm|Hand|Finger)/, /_L_(Thigh|Calf|Foot|Toe)/, /_R_(Thigh|Calf|Foot|Toe)/];
/** Hip height of the skeletons the clips were captured on. */
const CLIP_HIP = { m: 0.8952, f: 0.9194 };

const caches = new Map<string, ActorAssets>();
/** One decoded-asset cache per base path, shared by all actor systems. */
export function sharedAssets(base: string, anisotropy: number): ActorAssets { let c = caches.get(base); if (!c) caches.set(base, (c = new ActorAssets(base, anisotropy))); return c; }

export class ActorAssets {
  private loader = new GLTFLoader();
  private models = new Map<string, Promise<ModelAsset>>();
  private warmed = false;
  private shared: Promise<{ m: Map<string, THREE.AnimationClip>; f: Map<string, THREE.AnimationClip>; meta: Record<string, ClipMeta> }> | null = null;
  constructor(readonly base: string, private anisotropy: number) {
    this.loader.setMeshoptDecoder(MeshoptDecoder);
  }

  clips() {
    return (this.shared ??= (async () => {
      const [m, f, meta] = await Promise.all([
        this.loader.loadAsync(`${this.base}/clips-m.glb`), this.loader.loadAsync(`${this.base}/clips-f.glb`),
        fetch(`${this.base}/clips.json`).then((r) => r.json() as Promise<Record<string, ClipMeta>>),
      ]);
      const map = (a: THREE.AnimationClip[]) => new Map(a.map((c) => [c.name, c]));
      return { m: map(m.animations), f: map(f.animations), meta };
    })());
  }

  model(key: string): Promise<ModelAsset> {
    let p = this.models.get(key);
    if (!p) { this.models.set(key, (p = this.loadModel(key))); p.catch(() => this.models.delete(key)); }
    return p;
  }

  /** Free GPU memory but keep the decoded assets: three.js uploads them again on the next use. */
  releaseGpu(): void {
    for (const p of this.models.values()) p.then((a) => a.mesh.forEach((m) => {
      m.geometry.dispose(); flattened.get(m.geometry)?.dispose(); m.skeleton.dispose(); const mat = m.material as THREE.MeshPhysicalMaterial; mat.map?.dispose(); mat.normalMap?.dispose(); mat.dispose();
    }), () => {});
  }

  private async loadModel(key: string): Promise<ModelAsset> {
    const sex = CATALOGUE[key]?.sex ?? 'm';
    const [gltf, shared] = await Promise.all([this.loader.loadAsync(`${this.base}/${key}.glb`), this.clips()]);
    const scene = gltf.scene as THREE.Group;
    scene.updateMatrixWorld(true);
    const mesh: THREE.SkinnedMesh[] = [];
    scene.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh.push(o as THREE.SkinnedMesh); });
    for (const m of mesh) this.prepare(m);
    const hip = scene.getObjectByName('Bip01')!.position.y;
    const clips = new Map<string, THREE.AnimationClip>();
    const adopt = (from: Map<string, THREE.AnimationClip>, ref: number) => {
      const k = hip / ref;
      for (const [name, clip] of from) clips.set(name, new THREE.AnimationClip(name, clip.duration, clip.tracks.map((t) => {
        if (t.name !== 'Bip01.position') return t;
        const c = t.clone(); c.values = Float32Array.from(t.values, (v) => v * k); return c;
      })));
    };
    adopt(shared.m, CLIP_HIP.m);
    if (sex === 'f') adopt(shared.f, CLIP_HIP.f);
    return { key, scene, mesh, hip, headFit: measureHead(scene, mesh), clips };
  }

  private prepare(mesh: THREE.SkinnedMesh): void {
    const old = mesh.material as THREE.MeshStandardMaterial;
    const n = old.name;
    const mat = new THREE.MeshPhysicalMaterial({ name: n, map: old.map, normalMap: old.normalMap, roughness: old.roughness, metalness: 0, alphaTest: old.alphaTest, side: old.side });
    mat.normalScale.copy(old.normalScale);
    const head = /head/.test(n), hard = /helmet|pistol|glasses/.test(n), hair = /opacity/.test(n);
    if (head) { mat.specularIntensity = 0.5; }
    else if (hair) { mat.side = THREE.DoubleSide; mat.specularIntensity = 0.25; mat.roughness = 0.75; mat.envMapIntensity = 0.8; mat.transparent = true; mat.alphaTest = 0.12; mat.depthWrite = true; mesh.renderOrder = 1; mat.shadowSide = THREE.DoubleSide; }
    else if (!hard) { mat.specularIntensity = 0.4; }
    for (const t of [mat.map, mat.normalMap]) if (t) t.anisotropy = this.anisotropy;
    if (head || hair) {
      // Both sides are drawn: a wound shows the inside. Shadows stay as they were.
      if (head) { mat.shadowSide = mat.side === THREE.FrontSide ? THREE.BackSide : mat.shadowSide; mat.side = THREE.DoubleSide; }
      const i = mesh.skeleton.bones.findIndex((b) => b.name === 'Bip01_Head');
      cuttable(mat, new THREE.Matrix4().multiplyMatrices(mesh.skeleton.boneInverses[i], mesh.bindMatrix));
    }
    mesh.material = head || hair ? mat : stainable(mat);
    mesh.castShadow = true; mesh.receiveShadow = !hair;
    // Cloth mask: 0 on hands and neck so tints never colour the skin.
    const g = mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, cloth = new Float32Array(si.count);
    const skin = mesh.skeleton.bones.map((b) => HAND_BONES.test(b.name));
    for (let i = 0; i < si.count; i++) {
      let w = 0; for (let k = 0; k < 4; k++) if (!skin[si.getComponent(i, k)]) w += sw.getComponent(i, k);
      cloth[i] = head || hair ? 0 : w > 0.5 ? 1 : 0;
    }
    g.setAttribute('aCloth', new THREE.BufferAttribute(cloth, 1));
    // How far each vertex belongs to the left arm, right arm, left leg and right leg: a limb can be torn off
    const limb = mesh.skeleton.bones.map((b) => LIMB_BONES.findIndex((r) => r.test(b.name))), limbs = new Uint8Array(si.count * 4);
    for (let i = 0; i < si.count; i++) {
      const sum = [0, 0, 0, 0]; for (let k = 0; k < 4; k++) { const l = limb[si.getComponent(i, k)]; if (l >= 0) sum[l] += sw.getComponent(i, k); }
      for (let l = 0; l < 4; l++) limbs[i * 4 + l] = Math.round(Math.min(1, sum[l]) * 255);
    }
    const mask = new THREE.BufferAttribute(limbs, 4, true);
    g.setAttribute('aLimb', mask);
    if (!head && !hair) { prepareLimbs(mask); prepareSkin(mesh); }
    if (!this.warmed && /body/.test(n)) {
      warmCuts(mesh);
      this.warmed = true;
    }
  }
}

/** Warm the CPU side of the first impact during loading. Work on a copy
 * in the bind pose, leaving the shared asset and all live actors untouched. */
function warmCuts(source: THREE.SkinnedMesh): void {
  const mesh = source.clone(false);
  const bones = Object.fromEntries(mesh.skeleton.bones.map((b) => [b.name === 'Bip01' ? 'Root' : b.name.replace('Bip01_', ''), b]));
  const cloth = new Bleeding([mesh]);
  for (const name of ['L_Hand', 'R_Calf']) {
    if (!bones[name]) continue;
    const at = new THREE.Vector3().setFromMatrixPosition(bones[name].matrixWorld);
    cloth.hit(0, [{ at, from: 0.02, to: 0.05 }, { at, from: 0.03, to: 0.1 }]);
    const cut = cutAt(bones, name, at)!;
    const piece = sever([mesh], bones, cut, mesh.material as THREE.Material);
    cloth.cut(0, piece.losses);
    const body = (p: keyof typeof BODY) => BODY[p] + cut.side;
    const loose = Ragdoll.limb(bones, 1, {
      body: body(cut.part), share: cut.share, gone: cut.gone.map(body),
      bones: Object.entries(piece.bones).map(([p, bone]) => ({ bone, from: cut.side + '_' + p, body: body(p as keyof typeof BODY) })),
      velocity: new THREE.Vector3(0, 1, -2), spin: new THREE.Vector3(5, 0, 2),
    }, () => 0, () => {});
    for (let i = 0; i < 20; i++) loose.update(1 / 60);
    piece.dispose();
  }
  cloth.dispose();
}

function measureHead(scene: THREE.Object3D, meshes: THREE.SkinnedMesh[]): HeadFit {
  const head = scene.getObjectByName('Bip01_Head')!.getWorldPosition(new THREE.Vector3());
  const v = new THREE.Vector3(); const fit = { halfWidth: 0.07, front: 0.08, back: -0.08, top: 0.2, chest: [0.09, 0.1, 0.11, 0.12, 0.12, 0.12, 0.12] };
  for (const m of meshes) {
    if (!/head|opacity/.test((m.material as THREE.Material).name)) continue;
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      m.getVertexPosition(i, v); m.localToWorld(v).sub(head);
      fit.top = Math.max(fit.top, v.y);
      if (v.y > 0.145 && v.y < 0.18) { fit.halfWidth = Math.max(fit.halfWidth, Math.abs(v.x)); fit.front = Math.max(fit.front, v.z); fit.back = Math.min(fit.back, v.z); }
    }
  }
  const spine = scene.getObjectByName('Bip01_Spine2')!.getWorldPosition(new THREE.Vector3()); const depth = fit.chest.map(() => 0);
  for (const m of meshes) { if (!/body/.test((m.material as THREE.Material).name)) continue; const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { m.getVertexPosition(i, v); m.localToWorld(v).sub(spine); const x = Math.abs(v.x), k = Math.round((0.15 - v.y) / 0.05); if (x > 0.06 && x < 0.16) for (const j of [k - 1, k, k + 1]) if (j >= 0 && j < depth.length) depth[j] = Math.max(depth[j], v.z); } }
  fit.chest = depth.map((z, i) => (z > 0.03 ? z : fit.chest[i]));
  return fit;
}

const flattened = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
/** Geometry with the hair pressed down, for wearing under a hat. Call on the asset meshes in the bind pose. */
export function underHat(mesh: THREE.SkinnedMesh, fit: HeadFit): THREE.BufferGeometry {
  const src = mesh.geometry; let g = flattened.get(src); if (g) return g;
  g = src.clone(); const head = mesh.skeleton.bones.findIndex((b) => b.name === 'Bip01_Head'), p = src.attributes.position, si = src.attributes.skinIndex, sw = src.attributes.skinWeight, out = new Float32Array(p.count * 3);
  const M = new THREE.Matrix4().multiplyMatrices(mesh.skeleton.bones[head].matrixWorld, mesh.skeleton.boneInverses[head]).multiply(mesh.bindMatrix), I = M.clone().invert(); const c = new THREE.Vector3().setFromMatrixPosition(mesh.skeleton.bones[head].matrixWorld), mid = (fit.front + fit.back) / 2, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); let w = 0; for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === head) w += sw.getComponent(i, k);
    if (w > 0.5) { v.applyMatrix4(M).sub(c); const t = THREE.MathUtils.smoothstep(v.y, 0.115, 0.155); if (t > 0) { const s = 1 - 0.13 * t; v.x *= s; v.z = mid + (v.z - mid) * s; v.y = 0.12 + (v.y - 0.12) * (1 - 0.12 * t); } v.add(c).applyMatrix4(I); }
    v.toArray(out, i * 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(out, 3)); flattened.set(src, g); return g;
}
