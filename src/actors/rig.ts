import * as THREE from 'three';
import type { BodyZone } from '../core/types';

export type BoneMap = Record<string, THREE.Bone>;
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();
const m1 = new THREE.Matrix4();

export const wpos = (b: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 => out.setFromMatrixPosition(b.matrixWorld);
/** World rotation without the scale. */
export function wquat(b: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion { b.matrixWorld.decompose(v4, out, _s); return out; }
const _s = new THREE.Vector3();
export function basis(x: THREE.Vector3, y: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const X = v1.copy(x).normalize(), Z = v2.crossVectors(X, y).normalize(), Y = v3.crossVectors(Z, X);
  return out.setFromRotationMatrix(m1.makeBasis(X, Y, Z));
}
/** Set the world rotation of a bone and refresh it and its children. */
export function setWorldQuat(b: THREE.Object3D, q: THREE.Quaternion): void {
  wquat(b.parent!, q3).invert(); b.quaternion.copy(q3.multiply(q)); b.updateMatrixWorld(true);
}
export function rotateWorld(b: THREE.Object3D, r: THREE.Quaternion): void { const q = wquat(b, new THREE.Quaternion()).premultiply(r); setWorldQuat(b, q); }

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), t = new THREE.Vector3(), pole = new THREE.Vector3(), dir = new THREE.Vector3();
/** Analytic two-bone IK in world space; `hint` is the direction the elbow or knee points to. */
export function twoBone(upper: THREE.Bone, lower: THREE.Bone, end: THREE.Bone, target: THREE.Vector3, hint: THREE.Vector3, weight = 1): void {
  wpos(upper, a); wpos(lower, b); wpos(end, c);
  const l1 = a.distanceTo(b), l2 = b.distanceTo(c); t.copy(target); if (weight < 1) t.lerpVectors(c, target, weight);
  dir.subVectors(t, a); const d = THREE.MathUtils.clamp(dir.length(), Math.abs(l1 - l2) + 0.01, (l1 + l2) * 0.998); dir.normalize();
  pole.copy(hint).addScaledVector(dir, -hint.dot(dir)).normalize();
  if (weight < 1) { v1.subVectors(b, a); v1.addScaledVector(dir, -v1.dot(dir)).normalize(); pole.lerpVectors(v1, pole, weight).normalize(); }
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const elbow = v3.copy(a).addScaledVector(dir, x).addScaledVector(pole, h).clone(); const hand = a.clone().addScaledVector(dir, d);
  q1.setFromUnitVectors(v1.subVectors(b, a).normalize(), v2.subVectors(elbow, a).normalize()); rotateWorld(upper, q1.clone());
  wpos(lower, b); wpos(end, c);
  q2.setFromUnitVectors(v1.subVectors(c, b).normalize(), v2.subVectors(hand, b).normalize()); rotateWorld(lower, q2.clone());
}

/* ---------------------------------------------------------------- capsules */
export interface Capsule { zone: BodyZone; side?: 'L' | 'R'; /** Bone of an arm or a leg */ bone?: string; /** Torn off */ gone?: boolean; a: THREE.Vector3; b: THREE.Vector3; r: number }
type End = [bone: string, along?: number, forward?: number];
/** Offsets: `along` = bone X axis (towards the next joint), `forward` = the actor's face direction, metres. */
const CAPS: [BodyZone, End, End, number][] = [
  ['head', ['Head', 0.075, 0.002], ['Head', 0.118, -0.004], 0.1], ['head', ['Head', 0.02, 0.038], ['Head', 0.05, 0.042], 0.062], ['neck', ['Neck', -0.01], ['Head', 0.01], 0.062],
  ['chest', ['Spine1', 0.02, 0.02], ['Neck', -0.07, 0.01], 0.142], ['chest', ['Spine2', 0.05, 0.01], ['L_UpperArm', -0.045], 0.08], ['chest', ['Spine2', 0.05, 0.01], ['R_UpperArm', -0.045], 0.08],
  ['abdomen', ['Spine', 0.0, 0.015], ['Spine1', 0.0, 0.02], 0.138], ['pelvis', ['L_Thigh', 0], ['R_Thigh', 0], 0.118],
  ...(['L', 'R'] as const).flatMap((s): [BodyZone, End, End, number][] => [
    ['arm', [`${s}_UpperArm`], [`${s}_Forearm`], 0.055], ['arm', [`${s}_Forearm`], [`${s}_Hand`], 0.044], ['arm', [`${s}_Hand`], [`${s}_Hand`, 0.13], 0.045],
    ['leg', [`${s}_Thigh`, 0.06], [`${s}_Calf`], 0.08], ['leg', [`${s}_Calf`], [`${s}_Foot`], 0.058], ['leg', [`${s}_Foot`, 0.03], [`${s}_Toe0`, 0.02], 0.042],
  ]),
];
export const makeCapsules = (): Capsule[] => CAPS.map(([zone, [bone], , r]) => ({
  zone, side: zone === 'arm' || zone === 'leg' ? (bone.startsWith('L_') ? 'L' : 'R') : undefined, bone: zone === 'arm' || zone === 'leg' ? bone : undefined,
  a: new THREE.Vector3(), b: new THREE.Vector3(), r,
}));
export function updateCapsules(caps: Capsule[], bones: BoneMap, scale: number): void {
  // Face direction from the head bone: its local Y axis (Biped convention), sign resolved in `measureForward`.
  const put = (e: End, out: THREE.Vector3) => {
    const bone = bones[e[0]]; wpos(bone, out); const m = bone.matrixWorld.elements;
    if (e[1]) out.addScaledVector(v1.set(m[0], m[1], m[2]).normalize(), e[1] * scale);
    if (e[2]) out.addScaledVector(v1.set(m[4], m[5], m[6]).normalize(), e[2] * scale);
  };
  CAPS.forEach(([, A, B, r], i) => { put(A, caps[i].a); put(B, caps[i].b); caps[i].r = r * scale; });
}
const d1 = new THREE.Vector3(), oa = new THREE.Vector3(), ba = new THREE.Vector3();
/** Nearest entry of the ray (unit direction) into the capsule, or Infinity. */
export function rayCapsule(o: THREE.Vector3, d: THREE.Vector3, cap: Capsule): number {
  ba.subVectors(cap.b, cap.a); oa.subVectors(o, cap.a); const baba = ba.dot(ba), bard = ba.dot(d), baoa = ba.dot(oa), rdoa = d.dot(oa), oaoa = oa.dot(oa);
  const A = baba - bard * bard; let B = baba * rdoa - baoa * bard; let C = baba * oaoa - baoa * baoa - cap.r * cap.r * baba; let h = B * B - A * C;
  if (baba > 1e-9 && A > 1e-9 && h >= 0) { const T = (-B - Math.sqrt(h)) / A, y = baoa + T * bard; if (y > 0 && y < baba) return T >= 0 ? T : Infinity; if (h < 0) return Infinity; }
  let best = Infinity;
  for (const p of [cap.a, cap.b]) { d1.subVectors(o, p); B = d.dot(d1); C = d1.dot(d1) - cap.r * cap.r; h = B * B - C; if (h > 0) { const T = -B - Math.sqrt(h); if (T >= 0 && T < best) best = T; } }
  return best;
}
export function capsuleNormal(p: THREE.Vector3, cap: Capsule, out: THREE.Vector3): THREE.Vector3 {
  ba.subVectors(cap.b, cap.a); const k = THREE.MathUtils.clamp(oa.subVectors(p, cap.a).dot(ba) / Math.max(1e-9, ba.lengthSq()), 0, 1);
  return out.copy(p).sub(cap.a).addScaledVector(ba, -k).normalize();
}
