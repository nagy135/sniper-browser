/**
 * A limb torn off by the round. The body keeps its skinned mesh minus the triangles beyond the cut; those become a second,
 * smaller skinned mesh with up to three bones of its own, moved by the limb half of the ragdoll solver. Both ends are
 * closed by a stump of torn muscle and broken bone that fits the outline of the limb at that place.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { wpos, type BoneMap } from './rig';
import { any, BONE, noise, paint, RAW, splinter } from './wound';
import { skinMatrix, unhurt, wounded, type Loss } from './wounds';

type Vec = THREE.Vector3;
const V = (x = 0, y = 0, z = 0): Vec => new THREE.Vector3(x, y, z);
const { clamp, smoothstep } = THREE.MathUtils;

type Part = 'UpperArm' | 'Forearm' | 'Hand' | 'Thigh' | 'Calf' | 'Foot';
const NEXT: Partial<Record<Part, Part>> = { UpperArm: 'Forearm', Forearm: 'Hand', Thigh: 'Calf', Calf: 'Foot' };
/** Where along the bone the cut may run: the joints stay whole */
const RANGE: Partial<Record<Part, [number, number]>> = { UpperArm: [0.38, 0.9], Forearm: [0.14, 0.9], Thigh: [0.45, 0.9], Calf: [0.12, 0.86] };
const RADIUS: Partial<Record<Part, number>> = { UpperArm: 0.052, Forearm: 0.04, Thigh: 0.082, Calf: 0.052 };
/** Broken bones in the cross-section: offset from the middle as a share of the outline, radius in metres */
const BONES: Partial<Record<Part, [number, number, number][]>> = {
  UpperArm: [[0, 0, 0.0125]], Forearm: [[0.34, 0.12, 0.0085], [-0.34, -0.1, 0.0075]], Thigh: [[0, 0.05, 0.0165]], Calf: [[0.1, 0.25, 0.014], [-0.35, -0.2, 0.0068]],
};
/** Body of the ragdoll that carries each part */
export const BODY: Record<Part, string> = { UpperArm: 'upper', Forearm: 'fore', Hand: 'hand', Thigh: 'thigh', Calf: 'calf', Foot: 'foot' };

export interface Cut {
  side: 'L' | 'R'; part: Part;
  /** 0 left arm, 1 right arm, 2 left leg, 3 right leg */
  limb: number;
  /** Share of the bone that stays on the body */
  share: number;
  /** In the space of the bone: a point of the cut, and the direction to the hand or foot */
  at: Vec; axis: Vec;
  seed: number;
  /** Parts that are gone, the cut one excluded */
  gone: Part[];
}

/** Where a round that struck `bone` (such as "L_Hand") at `point` tears the limb off. World matrices must be current. */
export function cutAt(bones: BoneMap, bone: string | undefined, point: Vec): Cut | null {
  const match = bone?.match(/^([LR])_(UpperArm|Forearm|Hand|Thigh|Calf|Foot)$/);
  if (!match) return null;
  const side = match[1] as 'L' | 'R';
  let part = match[2] as Part, share = 1;
  // A hand or a foot goes as a whole
  if (part === 'Hand') part = 'Forearm';
  else if (part === 'Foot') part = 'Calf';
  else {
    const a = wpos(bones[bone!], V()), along = wpos(bones[`${side}_${NEXT[part]}`], V()).sub(a);
    share = point.clone().sub(a).dot(along) / along.lengthSq();
  }
  share = clamp(share, ...RANGE[part]!);
  const reach = bones[`${side}_${NEXT[part]}`].position, gone: Part[] = [];
  for (let p = NEXT[part]; p; p = NEXT[p]) gone.push(p);
  return { side, part, limb: (part === 'Thigh' || part === 'Calf' ? 2 : 0) + (side === 'L' ? 0 : 1), share, at: reach.clone().multiplyScalar(share), axis: reach.clone().normalize(), seed: any(0, 40), gone };
}

/** Rotation that takes x to the axis of the limb */
const along = (axis: Vec): THREE.Quaternion => new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), axis);

const ANGLES = 20;
/** Outline of the limb where it is cut, as radii around the axis. Measured on the triangles the cut runs through. */
function outline(distance: Float32Array, place: Float32Array, member: Float32Array, index: ArrayLike<number>, into: number[]): void {
  const cross = (a: number, b: number) => {
    if (distance[a] > 0 === distance[b] > 0) return;
    const k = distance[a] / (distance[a] - distance[b]), y = place[a * 2] + (place[b * 2] - place[a * 2]) * k, z = place[a * 2 + 1] + (place[b * 2 + 1] - place[a * 2 + 1]) * k;
    const at = Math.round(((Math.atan2(z, y) / (Math.PI * 2)) + 1) * ANGLES) % ANGLES;
    into[at] = Math.max(into[at], Math.hypot(y, z));
  };
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]];
    if (member[a] < 0.5 || member[b] < 0.5 || member[c] < 0.5) continue;
    cross(a, b); cross(b, c); cross(c, a);
  }
}

/** Fill the gaps between measured radii, and leave out folds that stand off the limb */
function complete(radii: number[], usual: number): number[] {
  const known = radii.filter((r) => r > 0).sort((a, b) => a - b), middle = known.length ? known[known.length >> 1] : usual;
  return radii.map((r, i) => {
    if (r > 0) return clamp(r, middle * 0.6, middle * 1.35);
    for (let k = 1; k <= ANGLES / 2; k++) { const near = radii[(i + k) % ANGLES] || radii[(i - k + ANGLES) % ANGLES]; if (near > 0) return clamp(near, middle * 0.6, middle * 1.35); }
    return usual;
  });
}

const MUSCLE = new THREE.Color('#5c0f0c'), DEEP = new THREE.Color('#210303'), FAT = new THREE.Color('#9a6a44'), MARROW = new THREE.Color('#2c0605');

/** The torn end, pointing along +x from the origin. `reach`: how far the bone stands out. */
export function stump(radii: number[], part: Part, seed: number, reach: number, material: THREE.Material): THREE.Mesh {
  const round = 30, rings = [0, 0.16, 0.32, 0.48, 0.62, 0.74, 0.84, 0.92, 0.97, 0.96], p: number[] = [], share: number[] = [], index: number[] = [];
  const radius = (a: number) => { const x = ((a / (Math.PI * 2)) * ANGLES + ANGLES) % ANGLES, i = Math.floor(x); return radii[i % ANGLES] + (radii[(i + 1) % ANGLES] - radii[i % ANGLES]) * (x - i); };
  rings.forEach((f, k) => {
    for (let i = 0; i < round; i++) {
      const a = (i / round) * Math.PI * 2, r = radius(a) * f * 0.97, y = Math.cos(a) * r, z = Math.sin(a) * r;
      // Lumps of muscle around a hollow, the rim torn back, and a sleeve of flesh that reaches under the cloth
      const lump = noise(y * 95 + seed, z * 95, seed) - 0.5, fine = noise(y * 260, z * 260 + seed, seed) - 0.5;
      const x = k === rings.length - 1 ? -0.055 : 0.026 * lump * (1 - f * 0.3) + 0.01 * fine - 0.012 * (1 - smoothstep(f, 0.05, 0.5)) - 0.016 * smoothstep(f, 0.8, 1);
      p.push(x, y, z); share.push(k === rings.length - 1 ? 1.1 : f);
    }
  });
  for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < round; i++) { const a = k * round + i, b = k * round + (i + 1) % round, c = a + round, d = b + round; index.push(a, c, d, a, d, b); }
  const face = new THREE.BufferGeometry();
  face.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); face.setIndex(index); face.computeVertexNormals();
  paint(face, (q, i, c) => {
    const strand = noise(q.y * 210 + seed, q.z * 210, seed), f = share[i];
    c.copy(DEEP).lerp(MUSCLE, smoothstep(strand, 0.25, 0.75)).lerp(RAW, 0.5 * smoothstep(q.x, 0, -0.03));
    c.lerp(FAT, 0.55 * smoothstep(f, 0.84, 0.92) * (1 - smoothstep(f, 0.97, 1.02)) * smoothstep(strand, 0.4, 0.7));
  });
  const parts = [face.toNonIndexed()];
  const size = Math.min(...radii);
  for (const [oy, oz, r] of BONES[part]!) {
    const y = oy * size, z = oz * size, length = reach * any(0.7, 1.15), tube = new THREE.CylinderGeometry(r * 0.94, r * 1.08, length + 0.03, 14, 5, true).toNonIndexed();
    tube.deleteAttribute('uv'); tube.rotateZ(-Math.PI / 2); tube.translate(length / 2 - 0.015, y, z);
    const t = tube.attributes.position;
    for (let i = 0; i < t.count; i++) if (t.getX(i) > length - 0.004) t.setX(i, t.getX(i) - 0.016 * noise(t.getY(i) * 420 + seed, t.getZ(i) * 420, seed));
    tube.computeVertexNormals();
    parts.push(paint(tube, (q, _i, c) => void c.copy(BONE).lerp(RAW, clamp(0.25 + 0.9 * smoothstep(noise(q.x * 150 + seed, q.y * 190, q.z * 190), 0.45, 0.75) + 0.5 * smoothstep(q.x, length * 0.5, 0), 0, 0.92))));
    const core = new THREE.CircleGeometry(r * 0.8, 12).toNonIndexed();
    core.deleteAttribute('uv'); core.rotateY(Math.PI / 2); core.translate(length - 0.014, y, z);
    parts.push(paint(core, (_q, _i, c) => void c.copy(MARROW)));
    for (let i = 0; i < 4; i++) { const a = any(0, 6.28), out = V(0, Math.cos(a), Math.sin(a)); parts.push(splinter(V(length - 0.006, y, z).addScaledVector(out, r * 0.9), V(1, 0, 0).addScaledVector(out, any(-0.1, 0.35)).normalize(), out, any(0.009, 0.02))); }
  }
  // Strings of sinew and skin
  for (let n = 0; n < 11; n++) {
    const a = any(0, 6.28), from = radius(a) * any(0.45, 0.96), steps = 7, length = any(0.018, 0.075), width = any(0.0016, 0.0055), turn = any(-1.4, 1.4), lean = any(-0.5, 0.9), spine: Vec[] = [];
    for (let i = 0; i <= steps; i++) { const t = i / steps, b = a + turn * t * t * 0.6; spine.push(V(-0.012 + length * t, Math.cos(b) * from * (1 + lean * t * t), Math.sin(b) * from * (1 + lean * t * t))); }
    const q: number[] = [], side = V(0, -Math.sin(a), Math.cos(a)), out = V(0, Math.cos(a), Math.sin(a));
    for (let i = 0; i < steps; i++) {
      const w0 = width * (1 - (i / steps) ** 2), w1 = width * (1 - ((i + 1) / steps) ** 2), A = spine[i], B = spine[i + 1];
      const corners = [A.clone().addScaledVector(side, w0), A.clone().addScaledVector(side, -w0), A.clone().addScaledVector(out, w0 * 0.8), B.clone().addScaledVector(side, w1), B.clone().addScaledVector(side, -w1), B.clone().addScaledVector(out, w1 * 0.8)];
      for (const [i0, i1, i2] of [[0, 3, 1], [1, 3, 4], [1, 4, 2], [2, 4, 5], [2, 5, 0], [0, 5, 3]]) for (const c of [corners[i0], corners[i1], corners[i2]]) q.push(c.x, c.y, c.z);
    }
    const string = new THREE.BufferGeometry(); string.setAttribute('position', new THREE.Float32BufferAttribute(q, 3)); string.computeVertexNormals();
    const pale = Math.random() < 0.35;
    parts.push(paint(string, (_p, _i, c) => void c.copy(pale ? FAT : MUSCLE).lerp(DEEP, any(0.15, 0.5))));
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts), material);
  mesh.castShadow = mesh.receiveShadow = true; mesh.userData.noCollide = true; mesh.name = 'stump';
  return mesh;
}

/** The limb on its own. Its bones are moved from outside (see `Ragdoll.limb`). */
export interface Severed { root: THREE.Group; bones: Partial<Record<Part, THREE.Bone>>; stump: THREE.Mesh; losses: Loss[]; dispose(): void }

/**
 * Cuts the skinned meshes of a body. `meshes` keep their geometry; the caller swaps in `losses[].rest`. World matrices must be current.
 * `root` has to be added to the scene before the bones are placed.
 */
export function sever(meshes: THREE.SkinnedMesh[], bones: BoneMap, cut: Cut, flesh: THREE.Material): Severed {
  const bone = bones[`${cut.side}_${cut.part}`], frame = along(cut.axis), toFrame = frame.clone().invert();
  const origin = cut.at.clone().applyMatrix4(bone.matrixWorld);
  const root = new THREE.Group(); root.name = 'severed';
  const own: Partial<Record<Part, THREE.Bone>> = {}, parts: Part[] = [cut.part, ...cut.gone];
  const inverses = parts.map((part) => {
    const from = bones[`${cut.side}_${part}`], b = new THREE.Bone();
    own[part] = b; root.add(b);
    return from.matrixWorld.clone().invert().multiply(new THREE.Matrix4().makeTranslation(origin));
  });
  const skeleton = new THREE.Skeleton(parts.map((p) => own[p]!), inverses);
  const radii = Array<number>(ANGLES).fill(0), losses: Loss[] = [], made: THREE.SkinnedMesh[] = [], v = V(), n = V(), normal = new THREE.Matrix3();
  const member = (['x', 'y', 'z', 'w'] as const)[cut.limb];
  for (const mesh of meshes) {
    const g = mesh.geometry, at = g.attributes, limbs = at.aLimb as THREE.BufferAttribute | undefined, b = mesh.skeleton.bones.indexOf(bone);
    if (!limbs || b < 0 || !g.index) continue;
    const toBone = new THREE.Matrix4().multiplyMatrices(mesh.skeleton.boneInverses[b], mesh.bindMatrix), count = at.position.count;
    const distance = new Float32Array(count), place = new Float32Array(count * 2), part = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(at.position, i).applyMatrix4(toBone).sub(cut.at).applyQuaternion(toFrame);
      distance[i] = v.x; place[i * 2] = v.y; place[i * 2 + 1] = v.z; part[i] = member === 'x' ? limbs.getX(i) : member === 'y' ? limbs.getY(i) : member === 'z' ? limbs.getZ(i) : limbs.getW(i);
    }
    const index = g.index.array, rest: number[] = [], off: number[] = [];
    outline(distance, place, part, index, radii);
    for (let i = 0; i < index.length; i += 3) {
      const t = [index[i], index[i + 1], index[i + 2]];
      // The shader tears the edge between these two
      if (!t.every((k) => part[k] > 0.75 && distance[k] > 0.075)) rest.push(...t);
      if (t.some((k) => part[k] > 0.3 && distance[k] > -0.03)) off.push(...t);
    }
    if (!off.length) continue;
    const toBind = toBone.clone().invert(), scale = toBone.getMaxScaleOnAxis();
    const left = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(at)) left.setAttribute(name, a);
    left.setIndex(rest); left.boundingSphere = g.boundingSphere; left.boundingBox = g.boundingBox;
    losses.push({ mesh, at: cut.at.clone().applyMatrix4(toBind), normal: cut.axis.clone().transformDirection(toBind), seed: cut.seed, limb: cut.limb, scale, rest: left });

    // The limb as it is posed right now, seen from the cut
    const used = [...new Set(off)], where = new Map(used.map((k, i) => [k, i])), size = used.length;
    const position = new Float32Array(size * 3), normals = new Float32Array(size * 3), uv = new Float32Array(size * 2), skinIndex = new Uint16Array(size * 4), skinWeight = new Float32Array(size * 4), cloth = new Float32Array(size), mask = new Uint8Array(size * 4);
    const partOf = mesh.skeleton.bones.map((x) => { const name = x.name.replace('Bip01_', ''); if (!name.startsWith(`${cut.side}_`)) return 0; const k = parts.findIndex((q) => name === `${cut.side}_${q}`); return k >= 0 ? k : /Finger|Toe/.test(name) ? parts.length - 1 : 0; });
    used.forEach((k, i) => {
      const m = skinMatrix(mesh, k);
      v.fromBufferAttribute(at.position, k).applyMatrix4(m).sub(origin).toArray(position, i * 3);
      n.fromBufferAttribute(at.normal, k).applyMatrix3(normal.getNormalMatrix(m)).normalize().toArray(normals, i * 3);
      uv[i * 2] = at.uv.getX(k); uv[i * 2 + 1] = at.uv.getY(k);
      for (let w = 0; w < 4; w++) { const weight = at.skinWeight.getComponent(k, w); if (weight) skinWeight[i * 4 + partOf[at.skinIndex.getComponent(k, w)]] += weight; }
      for (let w = 0; w < parts.length; w++) skinIndex[i * 4 + w] = w;
      cloth[i] = at.aCloth ? at.aCloth.getX(k) : 0;
      mask[i * 4] = Math.round(part[k] * 255);
    });
    const piece = new THREE.BufferGeometry();
    piece.setAttribute('position', new THREE.BufferAttribute(position, 3)); piece.setAttribute('normal', new THREE.BufferAttribute(normals, 3)); piece.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    piece.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4)); piece.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
    piece.setAttribute('aCloth', new THREE.BufferAttribute(cloth, 1)); piece.setAttribute('aLimb', new THREE.BufferAttribute(mask, 4, true));
    piece.setIndex(off.map((k) => where.get(k)!));
    const wounds = unhurt(), axis = cut.axis.clone().transformDirection(bone.matrixWorld);
    wounds.scale.value = 1;
    wounds.cutAt[0].set(0, 0, 0, -1); wounds.cutNormal[0].set(axis.x, axis.y, axis.z, cut.seed); wounds.cutLimb[0].set(1, 0, 0, 0);
    wounds.points[0].set(axis.x * 0.02, axis.y * 0.02, axis.z * 0.02, 0.07);
    const skinned = new THREE.SkinnedMesh(piece, wounded(mesh.material as THREE.Material, wounds));
    skinned.castShadow = skinned.receiveShadow = true; skinned.frustumCulled = false; skinned.userData.noCollide = true;
    root.add(skinned); skinned.bind(skeleton, new THREE.Matrix4());
    made.push(skinned);
  }
  const fitted = complete(radii, RADIUS[cut.part]!);
  const body = stump(fitted, cut.part, cut.seed, any(0.018, 0.045), flesh), end = stump(fitted.map((_, i) => fitted[(ANGLES / 2 - i + ANGLES) % ANGLES]), cut.part, cut.seed + 7, any(0.006, 0.025), flesh);
  body.position.copy(cut.at).addScaledVector(cut.axis, -0.012); body.quaternion.copy(frame);
  // Half a turn about z: the other end looks back at the body
  end.position.copy(cut.at).addScaledVector(cut.axis, 0.012); end.quaternion.copy(frame).multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.PI));
  own[cut.part]!.add(end);
  return {
    root, bones: own, stump: body, losses,
    dispose() { root.removeFromParent(); for (const m of made) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } skeleton.dispose(); end.geometry.dispose(); body.geometry.dispose(); },
  };
}
