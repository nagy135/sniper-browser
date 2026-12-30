/** Skinned gloved arms: finger poses plus two-bone IK from a shoulder point to a hand target. */
import * as THREE from 'three';

const V = () => new THREE.Vector3();
const DEG = Math.PI / 180;

/** Flexion in degrees per joint (knuckle, middle, tip) and sideways spread for index…little; thumb as [oppose, abduct, flex1, flex2]. */
export interface FingerPose {
  index: [number, number, number, number?];
  middle: [number, number, number, number?];
  ring: [number, number, number, number?];
  little: [number, number, number, number?];
  thumb: [number, number, number, number];
}

/** Hand target in the space of its reference object. `palm` is the middle-finger knuckle. */
export interface HandPose {
  palm: THREE.Vector3;
  /** wrist → knuckles */
  dir: THREE.Vector3;
  /** direction the palm faces */
  normal: THREE.Vector3;
  fingers: FingerPose;
}

const FINGERS = ['index', 'middle', 'ring', 'little'] as const;

interface Joint {
  bone: THREE.Bone;
  restLocal: THREE.Quaternion;
  restWorld: THREE.Quaternion;
  parentWorld: THREE.Quaternion;
}

function basis(dir: THREE.Vector3, normal: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const x = dir.clone().normalize();
  const y = normal.clone().addScaledVector(x, -normal.dot(x)).normalize();
  const z = V().crossVectors(x, y);
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

export class Arm {
  private readonly upper: Joint;
  private readonly fore: Joint;
  private readonly hand: Joint;
  private readonly digits: Joint[][] = [];
  private readonly restBasisInv = new THREE.Quaternion();
  private readonly flexAxis = V();
  private readonly restDir = V();
  private readonly restNormal = V();
  private readonly knuckleLocal = V(); // hand bone → middle knuckle, rest world axes
  private readonly restUpperDir = V();
  private readonly restForeDir = V();
  private readonly lenUpper: number;
  private readonly lenFore: number;
  /** Extra reach so the elbow never locks */
  readonly shoulder = V();
  readonly pole = V();

  constructor(root: THREE.Object3D, side: 'L' | 'R') {
    root.updateWorldMatrix(true, true);
    const find = (n: string): THREE.Bone => {
      const o = root.getObjectByName(`Bip01_${side}_${n}`);
      if (!o) throw new Error(`arm bone ${side} ${n} missing`);
      return o as THREE.Bone;
    };
    const joint = (n: string): Joint => {
      const bone = find(n);
      return { bone, restLocal: bone.quaternion.clone(), restWorld: bone.getWorldQuaternion(new THREE.Quaternion()), parentWorld: bone.parent!.getWorldQuaternion(new THREE.Quaternion()) };
    };
    const pos = (n: string) => find(n).getWorldPosition(V());
    this.upper = joint('UpperArm');
    this.fore = joint('Forearm');
    this.hand = joint('Hand');
    for (let f = 0; f < 5; f++) this.digits.push([joint(`Finger${f}`), joint(`Finger${f}1`), joint(`Finger${f}2`)]);
    const hand = pos('Hand');
    const knuckle = pos('Finger2');
    this.restDir.subVectors(knuckle, hand).normalize();
    const lateral = pos('Finger1').sub(pos('Finger4')).normalize();
    this.restNormal.crossVectors(this.restDir, lateral).normalize();
    const curl = pos('Finger22').sub(knuckle);
    curl.addScaledVector(this.restDir, -curl.dot(this.restDir));
    if (curl.dot(this.restNormal) < 0) this.restNormal.negate();
    this.flexAxis.crossVectors(this.restDir, this.restNormal).normalize();
    basis(this.restDir, this.restNormal, this.restBasisInv).invert();
    this.knuckleLocal.subVectors(knuckle, hand);
    const s = pos('UpperArm');
    const e = pos('Forearm');
    this.lenUpper = s.distanceTo(e);
    this.lenFore = e.distanceTo(hand);
    this.restUpperDir.subVectors(e, s).normalize();
    this.restForeDir.subVectors(hand, e).normalize();
  }

  /** Rotate a joint by a rotation expressed in rest-pose world axes; children follow. */
  private bend(j: Joint, q: THREE.Quaternion): void {
    j.bone.quaternion.copy(j.parentWorld).invert().multiply(q).multiply(j.parentWorld).multiply(j.restLocal);
  }

  setFingers(p: FingerPose): void {
    const q = new THREE.Quaternion();
    const q2 = new THREE.Quaternion();
    FINGERS.forEach((name, i) => {
      const a = p[name];
      const chain = this.digits[i + 1]!;
      for (let k = 0; k < 3; k++) {
        q.setFromAxisAngle(this.flexAxis, (a[k] as number) * DEG);
        if (k === 0 && a[3]) q.premultiply(q2.setFromAxisAngle(this.restNormal, a[3] * DEG));
        this.bend(chain[k]!, q);
      }
    });
    const [oppose, abduct, f1, f2] = p.thumb;
    const t = this.digits[0]!;
    q.setFromAxisAngle(this.restDir, oppose * DEG).multiply(q2.setFromAxisAngle(this.restNormal, abduct * DEG));
    this.bend(t[0]!, q);
    this.bend(t[1]!, q.setFromAxisAngle(this.restNormal, f1 * DEG));
    this.bend(t[2]!, q.setFromAxisAngle(this.restNormal, f2 * DEG));
  }

  /** All arguments in the space of the arm root's parent (the camera rig). */
  solve(palm: THREE.Vector3, handBasis: THREE.Quaternion): void {
    const qHand = handBasis.clone().multiply(this.restBasisInv); // rest world → posed
    const wrist = palm.clone().sub(this.knuckleLocal.clone().applyQuaternion(qHand));
    const toWrist = V().subVectors(wrist, this.shoulder);
    let d = toWrist.length();
    const max = (this.lenUpper + this.lenFore) * 0.985;
    const start = this.shoulder.clone();
    if (d > max) {
      start.addScaledVector(toWrist, (d - max) / d);
      toWrist.subVectors(wrist, start);
      d = max;
    }
    const n = toWrist.clone().normalize();
    const a = (this.lenUpper ** 2 - this.lenFore ** 2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, this.lenUpper ** 2 - a * a));
    const side = this.pole.clone().addScaledVector(n, -this.pole.dot(n)).normalize();
    const elbow = start.clone().addScaledVector(n, a).addScaledVector(side, h);
    const upDir = V().subVectors(elbow, start).normalize();
    const foDir = V().subVectors(wrist, elbow).normalize();
    // forearm inherits the hand's roll, the upper arm absorbs the rest off screen
    const qFore = new THREE.Quaternion().setFromUnitVectors(this.restForeDir.clone().applyQuaternion(qHand), foDir).multiply(qHand);
    const qUpper = new THREE.Quaternion().setFromUnitVectors(this.restUpperDir.clone().applyQuaternion(qFore), upDir).multiply(qFore);
    const wUpper = qUpper.clone().multiply(this.upper.restWorld);
    const wFore = qFore.clone().multiply(this.fore.restWorld);
    const wHand = qHand.clone().multiply(this.hand.restWorld);
    const parent = this.upper.bone.parent!;
    this.upper.bone.position.copy(start).applyMatrix4(this.parentInverse(parent));
    this.upper.bone.quaternion.copy(this.upper.parentWorld).invert().multiply(wUpper);
    this.fore.bone.quaternion.copy(wUpper).invert().multiply(wFore);
    this.hand.bone.quaternion.copy(wFore).invert().multiply(wHand);
  }

  private inverse: THREE.Matrix4 | null = null;
  /** The skeleton root never moves relative to the rig, so its inverse is constant. */
  private parentInverse(parent: THREE.Object3D): THREE.Matrix4 {
    if (!this.inverse) {
      const m = new THREE.Matrix4();
      let o: THREE.Object3D | null = parent;
      while (o && !o.userData.armRoot) {
        o.updateMatrix();
        m.premultiply(o.matrix);
        o = o.parent;
      }
      this.inverse = m.invert();
    }
    return this.inverse;
  }
}

export function poseBasis(p: { dir: THREE.Vector3; normal: THREE.Vector3 }): THREE.Quaternion {
  return basis(p.dir, p.normal, new THREE.Quaternion());
}

export function lerpFingers(a: FingerPose, b: FingerPose, t: number): FingerPose {
  const m = (x: readonly (number | undefined)[], y: readonly (number | undefined)[]) => [0, 1, 2, 3].map((i) => (x[i] ?? 0) + ((y[i] ?? 0) - (x[i] ?? 0)) * t) as [number, number, number, number];
  return { index: m(a.index, b.index), middle: m(a.middle, b.middle), ring: m(a.ring, b.ring), little: m(a.little, b.little), thumb: m(a.thumb, b.thumb) };
}
