import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { CATALOGUE } from './catalogue';

export type ClipMeta = { duration: number; speed?: number; once?: boolean };
/** Head measurements relative to the head bone, used to fit hats. */
export type HeadFit = { halfWidth: number; front: number; back: number; top: number };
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
/** Hip height of the skeletons the clips were captured on. */
const CLIP_HIP = { m: 0.8952, f: 0.9194 };

export class ActorAssets {
  private loader = new GLTFLoader();
  private models = new Map<string, Promise<ModelAsset>>();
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
    if (!p) this.models.set(key, (p = this.loadModel(key)));
    return p;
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
    if (head) { mat.specularIntensity = 0.55; mat.sheen = 0.25; mat.sheenRoughness = 0.5; mat.sheenColor.set('#ffd9c8'); }
    else if (hair) { mat.side = THREE.DoubleSide; mat.alphaToCoverage = false; mat.shadowSide = THREE.DoubleSide; }
    else if (!hard) { mat.specularIntensity = 0.45; mat.sheen = 0.3; mat.sheenRoughness = 0.75; mat.sheenColor.set('#8c8c90'); }
    for (const t of [mat.map, mat.normalMap]) if (t) t.anisotropy = this.anisotropy;
    mesh.material = mat;
    mesh.castShadow = mesh.receiveShadow = true;
    // Cloth mask: 0 on hands and neck so tints never colour the skin.
    const g = mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, cloth = new Float32Array(si.count);
    const skin = mesh.skeleton.bones.map((b) => HAND_BONES.test(b.name));
    for (let i = 0; i < si.count; i++) {
      let w = 0; for (let k = 0; k < 4; k++) if (!skin[si.getComponent(i, k)]) w += sw.getComponent(i, k);
      cloth[i] = head || hair ? 0 : w > 0.5 ? 1 : 0;
    }
    g.setAttribute('aCloth', new THREE.BufferAttribute(cloth, 1));
  }
}

function measureHead(scene: THREE.Object3D, meshes: THREE.SkinnedMesh[]): HeadFit {
  const head = scene.getObjectByName('Bip01_Head')!.getWorldPosition(new THREE.Vector3());
  const v = new THREE.Vector3(); const fit = { halfWidth: 0.07, front: 0.08, back: -0.08, top: 0.2 };
  for (const m of meshes) {
    if (!/head|opacity/.test((m.material as THREE.Material).name)) continue;
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      m.getVertexPosition(i, v); m.localToWorld(v).sub(head);
      fit.top = Math.max(fit.top, v.y);
      if (v.y > 0.145 && v.y < 0.18) { fit.halfWidth = Math.max(fit.halfWidth, Math.abs(v.x)); fit.front = Math.max(fit.front, v.z); fit.back = Math.min(fit.back, v.z); }
    }
  }
  return fit;
}

/** Multiply the clothing (not skin) with a colour. */
export function tinted(src: THREE.MeshPhysicalMaterial, tint: string): THREE.MeshPhysicalMaterial {
  const m = src.clone(); const color = new THREE.Color(tint);
  m.onBeforeCompile = (s) => {
    s.uniforms.uTint = { value: color };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aCloth; varying float vCloth;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvCloth = aCloth;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uTint; varying float vCloth;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(vec3(1.0), uTint, smoothstep(0.35, 0.65, vCloth));');
  };
  m.customProgramCacheKey = () => 'actor-tint';
  return m;
}
