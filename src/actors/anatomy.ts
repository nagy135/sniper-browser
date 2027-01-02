/**
 * What is inside a body. One model of the skeleton, the organs and the vessels (tools/anatomy) is fitted to every character:
 * the trunk along the spine and to the outline of the clothes, the head to the face, each piece of a limb to its bone.
 * The replay poses it once, at the moment of the hit, and asks which parts the round goes through.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

type Vec = THREE.Vector3;
const { clamp, lerp, smoothstep } = THREE.MathUtils;

/** How a part is drawn and how it gives way. The order is the number the shader knows. */
export const KINDS = ['bone', 'cartilage', 'brain', 'organ', 'heart', 'lung', 'liver', 'bowel', 'artery', 'vein', 'airway', 'nerve'] as const;
export type Kind = (typeof KINDS)[number];

export interface Part {
  name: string;
  /** What the replay calls it */
  label: string;
  kind: Kind;
  /** The piece of the body it moves with: torso, head, upper_L, fore_L … */
  seg: string;
  /** Triangles in the shared index */
  from: number;
  to: number;
}

/** A part on the way of the round, in metres along its path */
export interface Pierced { part: Part; from: number; to: number }

interface Joints { [name: string]: [number, number, number] }
/** Height, half width, back and front of the trunk */
type Outline = [number, number, number, number][];

/** Per model: where each vertex lies in the bind pose, and the bones that carry it */
interface Fit { position: Float32Array; normal: Float32Array; bone: Uint8Array; weight: Float32Array; names: string[] }

const V = (x = 0, y = 0, z = 0): Vec => new THREE.Vector3(x, y, z);

/** Linear between the points, and on beyond them */
export function along(points: [number, number][], x: number): number {
  let i = 1;
  while (i < points.length - 1 && x > points[i][0]) i++;
  const [a, b] = [points[i - 1], points[i]];
  return a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
}

/** Turns an axis and a second direction into a frame: x along the limb, y towards the second direction */
function frame(x: Vec, y: Vec): THREE.Matrix3 {
  const X = x.clone().normalize(), Z = X.clone().cross(y).normalize(), Y = Z.clone().cross(X);
  return new THREE.Matrix3().set(X.x, Y.x, Z.x, X.y, Y.y, Z.y, X.z, Y.z, Z.z);
}

export class Anatomy {
  readonly parts: Part[] = [];
  /** Tissue colour, and in the fourth channel how open the place lies */
  readonly color: THREE.BufferAttribute;
  readonly index: Uint32Array;
  /** Part of each vertex */
  readonly owner: Uint8Array;
  private readonly position: Float32Array;
  private readonly normal: Float32Array;
  private readonly joints: Joints;
  private readonly outline: Outline;
  private readonly fits = new WeakMap<object, Fit>();

  constructor(scene: THREE.Object3D) {
    const extras = scene.userData as { joints: string; outline: string };
    this.joints = JSON.parse(extras.joints) as Joints;
    this.outline = JSON.parse(extras.outline) as Outline;
    const meshes: THREE.Mesh[] = [];
    scene.updateMatrixWorld(true);
    scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    const count = meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0);
    this.position = new Float32Array(count * 3);
    this.normal = new Float32Array(count * 3);
    this.owner = new Uint8Array(count);
    const color = new Uint8Array(count * 4), index: number[] = [], v = V();
    let at = 0;
    for (const m of meshes) {
      const { position, normal, color: c } = m.geometry.attributes, { seg, kind, label } = m.userData as { seg: string; kind: Kind; label: string };
      const from = index.length, id = this.parts.length;
      for (const i of m.geometry.index!.array) index.push(at + i);
      for (let i = 0; i < position.count; i++, at++) {
        v.fromBufferAttribute(position, i).applyMatrix4(m.matrixWorld).toArray(this.position, at * 3);
        v.fromBufferAttribute(normal, i).normalize().toArray(this.normal, at * 3);
        for (let k = 0; k < 4; k++) color[at * 4 + k] = Math.round((k < 3 || c.itemSize > 3 ? c.getComponent(i, k) : 1) * 255);
        this.owner[at] = id;
      }
      this.parts.push({ name: m.name, label, kind, seg, from, to: index.length });
    }
    this.index = Uint32Array.from(index);
    this.color = new THREE.BufferAttribute(color, 4, true);
  }

  get count(): number { return this.owner.length; }

  /** `body` decides the fit: its geometry is shared by everybody who wears this model. */
  private fit(meshes: THREE.SkinnedMesh[]): Fit {
    const key = meshes[0].geometry.attributes.position;
    let fit = this.fits.get(key);
    if (!fit) this.fits.set(key, fit = this.lay(meshes));
    return fit;
  }

  /** Bring the model into the bind pose of a character. */
  private lay(meshes: THREE.SkinnedMesh[]): Fit {
    const rest: Record<string, Vec> = {};
    for (const m of meshes) m.skeleton.bones.forEach((b, i) => { rest[b.name.replace('Bip01_', '')] ??= V().setFromMatrixPosition(m.skeleton.boneInverses[i].clone().invert()); });
    const J = (name: string) => V().fromArray(this.joints[name]);
    const count = this.count, position = new Float32Array(count * 3), normal = new Float32Array(count * 3), bone = new Uint8Array(count * 2), weight = new Float32Array(count * 2);
    const names = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head'];
    for (const s of ['L', 'R']) names.push(...['Clavicle', 'UpperArm', 'Forearm', 'Hand', 'Thigh', 'Calf', 'Foot', 'Toe0'].map((n) => `${s}_${n}`),
      ...[0, 1, 2, 3, 4].flatMap((f) => ['', '1', '2'].map((n) => `${s}_Finger${f}${n}`)));
    const id = (name: string) => names.indexOf(name);

    /* ---- Trunk and head */
    const hip = (rest.L_Thigh.y + rest.R_Thigh.y) / 2;
    const heights: [number, number][] = [[this.joints.hip_L[1], hip], [this.joints.c7[1] - 0.006, rest.Neck.y], [this.joints.c1[1] + 0.004, rest.Head.y]];
    const tall = (heights[1][1] - heights[0][1]) / (heights[1][0] - heights[0][0]);
    const shape = this.measure(meshes, rest, hip, tall);
    const body = (p: Vec, out: Vec) => {
      const y = along(heights, p.y), t = shape(p.y);
      return out.set(p.x * t.wide, y, t.back + (p.z - t.from) * t.deep);
    };
    const head = this.face(meshes, rest);
    const shoulder = { L: body(J('shoulder_L'), V()), R: body(J('shoulder_R'), V()) }, socket = { L: body(J('hip_L'), V()), R: body(J('hip_R'), V()) };

    /* ---- Limbs: a straight piece from joint to joint, turned so that the same side faces forward */
    interface Piece { bone: number; from: Vec; to: Vec; turn: THREE.Matrix3; long: number; round: number }
    const pieces = new Map<string, Piece>(), front = V(0, 0, 1), up = V(0, 1, 0);
    const piece = (seg: string, name: string, a: string, b: string, A: Vec, B: Vec, refA: Vec, refB: Vec, thick = 1) => {
      const p = J(a), q = J(b), long = A.distanceTo(B) / p.distanceTo(q);
      const turn = frame(B.clone().sub(A), refB).multiply(frame(q.clone().sub(p), refA).transpose());
      // Along the axis first, then across: the stretch is applied in the frame of the atlas
      pieces.set(seg, { bone: id(name), from: p, to: A, turn, long, round: clamp(long, 0.88 * tall, 1.12 * tall) * thick });
      axes.set(seg, q.sub(p).normalize());
    };
    const axes = new Map<string, Vec>();
    for (const s of ['L', 'R'] as const) {
      const r = (n: string) => rest[`${s}_${n}`], across = r('Finger1').clone().sub(r('Finger4')), radial = J(`radial_${s}`);
      piece(`upper_${s}`, `${s}_UpperArm`, `shoulder_${s}`, `elbow_${s}`, r('UpperArm'), r('Forearm'), front, front);
      piece(`fore_${s}`, `${s}_Forearm`, `elbow_${s}`, `wrist_${s}`, r('Forearm'), r('Hand'), radial, across);
      piece(`hand_${s}`, `${s}_Hand`, `wrist_${s}`, `finger2_${s}`, r('Hand'), r('Finger2'), radial, across);
      const palm = { atlas: J(`finger2_${s}`).sub(J(`wrist_${s}`)).cross(radial), mine: r('Finger2').clone().sub(r('Hand')).cross(across) };
      for (let f = 0; f < 5; f++) {
        const refA = f ? radial : palm.atlas, refB = f ? across : palm.mine;
        const b = [r(`Finger${f}`), r(`Finger${f}1`), r(`Finger${f}2`)];
        b.push(b[2].clone().add(b[2].clone().sub(b[1]).multiplyScalar(f ? 0.85 : 0.9)));
        for (let k = 0; k < 3; k++) { const n = k ? `${k}` : ''; piece(`finger${f}${n}_${s}`, `${s}_Finger${f}${n}`, `finger${f}${n}_${s}`, `finger${f}${k + 1}_${s}`, b[k], b[k + 1], refA, refB); }
      }
      piece(`thigh_${s}`, `${s}_Thigh`, `hip_${s}`, `knee_${s}`, r('Thigh'), r('Calf'), front, front);
      piece(`calf_${s}`, `${s}_Calf`, `knee_${s}`, `ankle_${s}`, r('Calf'), r('Foot'), front, front);
      piece(`foot_${s}`, `${s}_Foot`, `ankle_${s}`, `ball_${s}`, r('Foot'), r('Toe0'), up, up);
      piece(`toes_${s}`, `${s}_Toe0`, `ball_${s}`, `toe_${s}`, r('Toe0'), r('Toe0').clone().add(V(0, -0.008, 0.075 * tall)), up, up);
    }

    /* ---- Spine: two bones share the vertices around each joint */
    const spine = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head'], joints = spine.map((n) => rest[n].y);
    const p = V(), q = V(), out = V(), n = V(), axis = V(), N = new THREE.Matrix3();
    const delta = V(), e1 = V(), e2 = V();
    const place = (part: Part, seat: Vec, to: Vec): void => {
      if (part.seg === 'head') return void head(seat, to);
      const limb = pieces.get(part.seg);
      if (limb) {
        const ax = axes.get(part.seg)!;
        q.copy(seat).sub(limb.from);
        const t = q.dot(ax);
        q.addScaledVector(ax, -t).multiplyScalar(limb.round).addScaledVector(ax, t * limb.long);
        to.copy(q.applyMatrix3(limb.turn)).add(limb.to);
        return;
      }
      body(seat, to);
      const s = seat.x > 0 ? 'L' : 'R';
      if (/^(clavicle|scapula|subclavian|great_veins)/.test(part.name)) {
        // The shoulder girdle reaches from the breastbone to the character's own shoulder joint
        const t = smoothstep(Math.abs(seat.x), 0.01, Math.abs(this.joints[`shoulder_${s}`][0]) * (part.name.startsWith('scapula') ? 0.8 : 1));
        to.addScaledVector(delta.copy(rest[`${s}_UpperArm`]).sub(shoulder[s]), t);
      } else if (/^(pelvis|sacrum|iliac)/.test(part.name)) {
        const t = smoothstep(Math.abs(seat.x), 0, 0.085) * smoothstep(seat.y, 1.02, 0.86);
        to.addScaledVector(delta.copy(rest[`${s}_Thigh`]).sub(socket[s]), t);
      }
      // The top of the neck belongs to the skull
      const k = smoothstep(seat.y, this.joints.c7[1] + 0.02, this.joints.c1[1] - 0.01);
      if (k > 0) to.lerp(head(seat, q), k);
    };
    for (let i = 0; i < count; i++) {
      const part = this.parts[this.owner[i]];
      p.fromArray(this.position, i * 3);
      place(part, p, out);
      out.toArray(position, i * 3);
      // Turn the normal along: how the neighbourhood is stretched, from two small steps within the surface
      n.fromArray(this.normal, i * 3);
      axis.set(Math.abs(n.x) < 0.6 ? 1 : 0, Math.abs(n.x) < 0.6 ? 0 : 1, 0);
      e1.copy(n).cross(axis).normalize(); e2.copy(n).cross(e1);
      const a = V(), b = V();
      place(part, p.fromArray(this.position, i * 3).addScaledVector(e1, 1e-3), a); place(part, p.fromArray(this.position, i * 3).addScaledVector(e2, 1e-3), b);
      a.sub(out).cross(b.sub(out)).normalize().toArray(normal, i * 3);
      const limb = pieces.get(part.seg);
      if (limb) { bone[i * 2] = limb.bone; weight[i * 2] = 1; continue; }
      if (part.seg === 'head') { bone[i * 2] = id('Head'); weight[i * 2] = 1; continue; }
      let k = spine.length - 1;
      while (k > 0 && out.y < joints[k]) k--;
      // Half way between its own joint and the next one a vertebra belongs to one bone alone
      const span = (joint: number) => 0.5 + 0.5 * clamp((out.y - joints[joint]) / 0.035, -1, 1);
      const upper = k + 1 < spine.length ? span(k + 1) : 0, lower = k > 0 ? 1 - span(k) : 0;
      const other = upper > lower ? k + 1 : k - 1, w = Math.max(upper, lower);
      bone[i * 2] = id(spine[k]); bone[i * 2 + 1] = id(spine[Math.max(0, other)]); weight[i * 2] = 1 - w; weight[i * 2 + 1] = w;
      if (/^(clavicle|scapula|subclavian|great_veins)/.test(part.name)) {
        const s = out.x > 0 ? 'L' : 'R';
        bone[i * 2] = id('Spine2'); bone[i * 2 + 1] = id(`${s}_Clavicle`);
        weight[i * 2 + 1] = smoothstep(Math.abs(out.x), 0.02, 0.11); weight[i * 2] = 1 - weight[i * 2 + 1];
      }
    }
    return { position, normal, bone, weight, names };
  }

  /** The trunk of the character at a height of the atlas: how far to widen and deepen the ribs, and where the back is */
  private measure(meshes: THREE.SkinnedMesh[], rest: Record<string, Vec>, hip: number, tall: number) {
    const step = 0.05 * tall, rows = Array.from({ length: 16 }, () => ({ x: [] as number[], back: 0, front: 0 }));
    for (const m of meshes) {
      if (!/body/.test((m.material as THREE.Material).name)) continue;
      const { position, aLimb } = m.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        if (aLimb && aLimb.getX(i) + aLimb.getY(i) > 0.35) continue;
        const k = Math.round((position.getY(i) - hip) / step), row = rows[k];
        if (!row) continue;
        const x = Math.abs(position.getX(i)), z = position.getZ(i);
        row.x.push(x);
        if (x < 0.07) { row.back = Math.min(row.back || z, z); row.front = Math.max(row.front || z, z); }
      }
    }
    // Clothes stand off the skin, and lapels and hoods even more
    const skin = 0.012 * tall, neutral = 0.98 * tall;
    const shapes = rows.map((row, k) => {
      const y = this.joints.hip_L[1] + k * 0.05;
      const at = this.outline.reduce((a, b) => (Math.abs(b[0] - y) < Math.abs(a[0] - y) ? b : a));
      const half = Math.min(at[1], 0.166), from = at[2], depth = at[3] - at[2];
      row.x.sort((a, b) => a - b);
      const mine = row.x.length > 8 ? row.x[Math.floor(row.x.length * 0.9)] - skin : half * neutral, deep = row.front > row.back ? row.front - row.back - 2 * skin : depth * neutral;
      const wide = clamp(mine / half, 0.9 * tall, 1.1 * tall), d = clamp(deep / depth, 0.84 * tall, 1.08 * tall);
      const middle = row.front > row.back ? (row.front + row.back) / 2 : rest.Spine2.z + 0.06;
      return { wide, deep: d, from, back: middle - (depth * d) / 2 };
    });
    const smooth = shapes.map((_, k) => {
      const near = shapes.slice(Math.max(0, k - 1), k + 2), mean = (f: (s: (typeof shapes)[0]) => number) => near.reduce((a, s) => a + f(s), 0) / near.length;
      return { wide: mean((s) => s.wide), deep: mean((s) => s.deep), from: mean((s) => s.from), back: mean((s) => s.back) };
    });
    const top = Math.floor((this.joints.c7[1] - this.joints.hip_L[1]) / 0.05);
    return (y: number) => {
      const k = clamp((y - this.joints.hip_L[1]) / 0.05, 0, top), i = Math.min(top - 1, Math.floor(k)), f = k - i, a = smooth[i], b = smooth[i + 1];
      return { wide: lerp(a.wide, b.wide, f), deep: lerp(a.deep, b.deep, f), from: lerp(a.from, b.from, f), back: lerp(a.back, b.back, f) };
    };
  }

  /** Fit the skull under the skin of the face: chin, crown, temples, forehead and back of the head */
  private face(meshes: THREE.SkinnedMesh[], rest: Record<string, Vec>): (p: Vec, out: Vec) => Vec {
    const at = rest.Head, profile = new Map<number, number>();
    let crown = at.y + 0.15, half = 0.06, front = at.z + 0.08, back = at.z - 0.08;
    const each = (run: (x: number, y: number, z: number) => void) => {
      for (const m of meshes) if (/head/.test((m.material as THREE.Material).name)) {
        const { position } = m.geometry.attributes;
        for (let i = 0; i < position.count; i++) run(position.getX(i), position.getY(i), position.getZ(i));
      }
    };
    each((x, y, z) => {
      crown = Math.max(crown, y);
      if (Math.abs(x) < 0.018) { const k = Math.round((y - at.y) / 0.01); profile.set(k, Math.max(profile.get(k) ?? -1, z)); }
    });
    const face = crown - at.y;
    each((x, y, z) => {
      if (y < at.y + face * 0.68 || y > at.y + face * 0.86) return;
      half = Math.max(half, Math.abs(x)); front = Math.max(front, z); back = Math.min(back, z);
    });
    // Down the middle of the face: below the chin the skin falls back to the neck
    let chin = at.y - 0.02;
    for (let k = 6; k > -9; k--) { const z = profile.get(k); if (z === undefined) continue; if (z < front - 0.035) break; chin = at.y + k * 0.01; }
    const { crown: top, chin: bottom, skull_min: a, skull_max: b } = this.joints, tall = (crown - chin - 0.016) / (top[1] - bottom[1]);
    const wide = clamp((half - 0.007) / 0.0755, tall * 0.85, tall * 1.12), deep = clamp((front - back - 0.016) / (a[2] - b[2]), tall * 0.85, tall * 1.1);
    const middle = (front + back) / 2, mid = (a[2] + b[2]) / 2;
    return (p, out) => out.set(p.x * wide, chin + 0.008 + (p.y - bottom[1]) * tall, middle + (p.z - mid) * deep);
  }

  /** Vertices in the world, relative to `origin`, as the character stands now. World matrices must be current. */
  pose(meshes: THREE.SkinnedMesh[], origin: Vec, position: Float32Array, normal: Float32Array): void {
    const fit = this.fit(meshes), m = new THREE.Matrix4(), flat = new Float32Array(fit.names.length * 12);
    fit.names.forEach((name, b) => {
      for (const mesh of meshes) {
        const i = mesh.skeleton.bones.findIndex((x) => x.name === `Bip01_${name}`);
        if (i < 0) continue;
        const e = m.multiplyMatrices(mesh.skeleton.bones[i].matrixWorld, mesh.skeleton.boneInverses[i]).elements;
        flat.set([e[0], e[4], e[8], e[12] - origin.x, e[1], e[5], e[9], e[13] - origin.y, e[2], e[6], e[10], e[14] - origin.z], b * 12);
        return;
      }
    });
    for (let i = 0; i < fit.weight.length / 2; i++) {
      const a = fit.bone[i * 2] * 12, b = fit.bone[i * 2 + 1] * 12, w = fit.weight[i * 2], u = fit.weight[i * 2 + 1], o = i * 3;
      const x = fit.position[o], y = fit.position[o + 1], z = fit.position[o + 2], nx = fit.normal[o], ny = fit.normal[o + 1], nz = fit.normal[o + 2];
      let length = 0;
      for (let r = 0; r < 3; r++) {
        const k = r * 4, c0 = flat[a + k] * w + flat[b + k] * u, c1 = flat[a + k + 1] * w + flat[b + k + 1] * u, c2 = flat[a + k + 2] * w + flat[b + k + 2] * u;
        position[o + r] = c0 * x + c1 * y + c2 * z + flat[a + k + 3] * w + flat[b + k + 3] * u;
        const v = normal[o + r] = c0 * nx + c1 * ny + c2 * nz;
        length += v * v;
      }
      length = 1 / Math.sqrt(length || 1);
      normal[o] *= length; normal[o + 1] *= length; normal[o + 2] *= length;
    }
  }

  /** The shortest step across the path that leads it through the middle of a bone, or null when it already meets one */
  toBone(position: Float32Array, dir: Vec, limit: [number, number], allow: (p: Part) => boolean): Vec | null {
    const bones = (p: Part) => p.kind === 'bone' && allow(p);
    if (this.trace(position, dir, limit, bones, 0).length) return null;
    const p = V(), best = V(), sum = V();
    let nearest = Infinity;
    for (const part of this.parts) {
      if (!bones(part)) continue;
      let count = 0, close = Infinity;
      sum.set(0, 0, 0);
      for (let t = part.from; t < part.to; t++) {
        p.fromArray(position, this.index[t] * 3);
        const s = p.dot(dir);
        // The slice of the bone that the round passes
        if (s < limit[0] - 0.02 || s > limit[1] + 0.02 || Math.abs(p.addScaledVector(dir, -s).y) > 0.03) continue;
        close = Math.min(close, p.length()); sum.add(p); count++;
      }
      if (count && close < nearest) { nearest = close; best.copy(sum).divideScalar(count); }
    }
    return nearest < 0.06 ? best : null;
  }

  /** The shortest step across the path that leads it through an organ of the trunk, or null when it already meets one */
  toOrgan(position: Float32Array, dir: Vec): Vec | null {
    const { side, up } = across(dir), soft = this.parts.filter((p) => p.seg === 'torso' && /brain|organ|heart|lung|liver|bowel/.test(p.kind));
    // Organs as a cloud of points in the plane across the path: one that lies in the middle of its neighbours leads through them
    const near: [number, number][] = [];
    for (const p of soft) for (let t = p.from; t < p.to; t += 9) {
      const o = this.index[t] * 3, x = position[o], y = position[o + 1], z = position[o + 2], s = x * dir.x + y * dir.y + z * dir.z;
      if (s < -0.1 || s > 0.65) continue;
      const a = x * side.x + y * side.y + z * side.z, b = x * up.x + y * up.y + z * up.z;
      if (Math.abs(a) < 0.2 && Math.abs(b) < 0.2) near.push([a, b]);
    }
    const inside = (a: number, b: number) => [0, 1, 2, 3].every((q) => near.some(([x, y]) => { const u = x - a, v = y - b; return Math.hypot(u, v) < 0.03 && (q & 1 ? u : -u) >= 0 && (q & 2 ? v : -v) >= 0; }));
    if (!near.length || inside(0, 0)) return null;
    for (let r = 0.01; r < 0.105; r += 0.01) for (let k = 0; k < 16; k++) {
      const a = Math.cos(k * Math.PI / 8) * r, b = Math.sin(k * Math.PI / 8) * r;
      if (inside(a, b)) return V().addScaledVector(side, a).addScaledVector(up, b).multiplyScalar(1 + 0.015 / r); // not just its edge
    }
    return null;
  }

  /**
   * The parts on the line through the origin along `dir`, in the order the round meets them. A vessel or a rib counts when the
   * round only brushes it: `reach` metres from the line.
   */
  trace(position: Float32Array, dir: Vec, limit: [number, number], allow: (p: Part) => boolean, reach = 0.003): Pierced[] {
    const { side, up } = across(dir), count = this.count, s = new Float32Array(count), x = new Float32Array(count), y = new Float32Array(count);
    for (let i = 0, o = 0; i < count; i++, o += 3) {
      const a = position[o], b = position[o + 1], c = position[o + 2];
      s[i] = a * dir.x + b * dir.y + c * dir.z; x[i] = a * side.x + b * side.y + c * side.z; y[i] = a * up.x + b * up.y + c * up.z;
    }
    const found: Pierced[] = [];
    for (const part of this.parts) {
      if (!allow(part)) continue;
      let from = Infinity, to = -Infinity;
      for (let t = part.from; t < part.to; t += 3) {
        const at = crossing(x, y, s, this.index[t], this.index[t + 1], this.index[t + 2], reach);
        if (!(at >= limit[0] && at <= limit[1])) continue; // NaN: passed by
        from = Math.min(from, at); to = Math.max(to, at);
      }
      if (to > -Infinity) found.push({ part, from, to });
    }
    return found.sort((a, b) => a.from - b.from);
  }
}

/** Two directions square to the path */
export function across(dir: Vec): { side: Vec; up: Vec } {
  const side = V(-dir.z, 0, dir.x).normalize();
  return { side, up: V().crossVectors(side, dir).normalize() };
}

/** Where the line x = y = 0 passes the triangle within `reach`, or NaN */
export function crossing(x: Float32Array, y: Float32Array, s: Float32Array, a: number, b: number, c: number, reach: number): number {
  const ax = x[a], ay = y[a], bx = x[b], by = y[b], cx = x[c], cy = y[c];
  if (Math.min(ax, bx, cx) > reach || Math.max(ax, bx, cx) < -reach || Math.min(ay, by, cy) > reach || Math.max(ay, by, cy) < -reach) return NaN;
  const u = bx * cy - by * cx, v = cx * ay - cy * ax, w = ax * by - ay * bx, sum = u + v + w;
  if (Math.abs(sum) > 1e-14 && ((u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0))) return (u * s[a] + v * s[b] + w * s[c]) / sum;
  const near = (px: number, py: number, qx: number, qy: number) => { const dx = qx - px, dy = qy - py, t = clamp(-(px * dx + py * dy) / (dx * dx + dy * dy || 1), 0, 1); return Math.hypot(px + dx * t, py + dy * t); };
  return Math.min(near(ax, ay, bx, by), near(bx, by, cx, cy), near(cx, cy, ax, ay)) < reach ? (s[a] + s[b] + s[c]) / 3 : NaN;
}

let shared: Promise<Anatomy> | null = null;
/** Loaded once and kept: every mission uses it. */
export function loadAnatomy(): Promise<Anatomy> {
  return (shared ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}assets/anatomy/anatomy.glb`)
    .then((g) => new Anatomy(g.scene)).catch((e: unknown) => { shared = null; throw e; }));
}
