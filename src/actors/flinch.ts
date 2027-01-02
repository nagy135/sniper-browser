import * as THREE from 'three';
import { rotateWorld, setWorldQuat, twoBone, wpos, wquat, type BoneMap } from './rig';

type Side = 'L' | 'R';
type Vec = THREE.Vector3;
const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const { smoothstep } = THREE.MathUtils;

/** A surviving hit. All movement is relative to the current clip, so the route, gait clock and escape stay intact. */
export class Flinch {
  private readonly kick: Vec;
  constructor(private readonly zone: 'arm' | 'leg', private readonly side: Side, impulse: Vec, readonly at: number) {
    this.kick = impulse.clone().multiplyScalar(1 / 15).clampLength(0, 1);
  }

  /** Applied after ground contact and before solving grips for any props still in hand. */
  pose(b: BoneMap, time: number, f: Vec, r: Vec, scale: number, speed: number, seated: boolean): void {
    const t = time - this.at;
    if (t <= 0 || t >= 4) return;
    const hurt = this.side, other = hurt === 'L' ? 'R' : 'L', sign = hurt === 'R' ? 1 : -1;
    const arm = this.zone === 'arm';
    const snap = smoothstep(t, 0, 0.055) * (1 - smoothstep(t, 0.055, 0.22));
    const brace = smoothstep(t, 0.055, 0.28) * (1 - smoothstep(t, 0.4, 1.1));
    const guard = smoothstep(t, 0.1, 0.4) * (1 - smoothstep(t, 1.1, 4));
    const at = (name: string) => wpos(b[name], V());
    const bend = (bone: string, axis: Vec, angle: number) => rotateWorld(b[bone], Q().setFromAxisAngle(axis, angle));

    // Load the sound leg and let the hips give on each subsequent footfall of the injured leg.
    const load = (at(`${other}_Foot`).y - at(`${hurt}_Foot`).y) / scale;
    // Keep favouring the leg if the escape begins with a pause, then follow the actual gait.
    const limp = arm ? 0 : guard * THREE.MathUtils.lerp(0.7, smoothstep(load, -0.05, 0.12), smoothstep(speed, 0.3, 1.8));
    if (!seated) {
      const drop = (arm ? 0.055 : 0.145) * brace + 0.04 * limp + (arm ? 0 : 0.018 * snap);
      const shift = (arm ? 0.025 : 0.095) * brace + 0.035 * limp;
      const lift = arm ? 0 : 0.08 * brace + 0.026 * snap;
      if (drop > 0.0001) this.shiftWeight(b, f, r, scale, drop, -sign * shift, lift);
    }

    // The local jerk follows the impact. A little later the shoulders close and the chin tucks.
    const kick = (arm ? 1 : 0.36) * snap;
    const along = this.kick.dot(f) * kick, across = this.kick.dot(r) * kick;
    // Rocketbox parents both thighs to Spine. Only Spine1 and above can bend without sliding the feet.
    bend('Spine1', r, -0.19 * brace - 0.07 * along - 0.05 * guard);
    bend('Spine1', f, 0.12 * across + sign * (arm ? 0.18 * brace : -0.17 * brace - 0.08 * limp));
    bend('Spine2', UP, sign * (0.25 * along + 0.16 * brace));
    bend('Spine2', r, -0.14 * brace);
    bend('Neck', r, -0.2 * brace + 0.07 * along);
    bend('Head', UP, -sign * 0.2 * brace);

    const reach = (side: Side, wrist: Vec, weight: number) => {
      if (weight < 0.001) return;
      const pole = V().copy(UP).negate().addScaledVector(r, side === 'R' ? 0.7 : -0.7).addScaledVector(f, -0.5);
      twoBone(b[`${side}_UpperArm`], b[`${side}_Forearm`], b[`${side}_Hand`], wrist, pole, weight);
    };
    if (arm) {
      // Draw the forearm across the ribs. The other hand catches the elbow, then lets go to balance the run.
      bend(`${hurt}_Clavicle`, f, sign * (-0.22 * snap + 0.16 * brace));
      // Bring the wrists round the front of the jacket as the arms cross.
      const acrossChest = at('R_UpperArm').sub(at('L_UpperArm')).setY(0).normalize();
      const front = V().crossVectors(UP, acrossChest);
      const wrist = at('Spine2').addScaledVector(UP, -0.17 * scale)
        .addScaledVector(acrossChest, sign * 0.24 * (1 - guard) * scale)
        .addScaledVector(front, (0.25 + 1.28 * (1 - guard) ** 2) * scale);
      reach(hurt, wrist, 0.98 * guard);
      const catchArm = smoothstep(t, 0.18, 0.52) * (1 - smoothstep(t, 0.64, 1.4));
      const elbow = at(`${hurt}_Forearm`).addScaledVector(front, (0.12 + 0.95 * (1 - catchArm)) * scale).addScaledVector(acrossChest, -sign * 0.09 * scale);
      reach(other, elbow, catchArm);
    } else {
      // Reach towards the knee and throw the free arm out for balance.
      const knee = at(`${hurt}_Calf`).addScaledVector(UP, 0.14 * scale).addScaledVector(f, 0.09 * scale);
      reach(hurt, knee, 0.86 * brace);
      const out = at(`${other}_UpperArm`).addScaledVector(r, -sign * 0.37 * scale).addScaledVector(f, 0.22 * scale).addScaledVector(UP, -0.15 * scale);
      reach(other, out, 0.9 * brace);
    }
  }

  private shiftWeight(b: BoneMap, f: Vec, r: Vec, scale: number, drop: number, shift: number, lift: number): void {
    const move = r.clone().multiplyScalar(shift).setY(-drop);
    b.Root.position.add(move.clone().applyQuaternion(wquat(b.Root.parent!, Q()).invert()));
    b.Root.updateMatrixWorld(true);
    for (const s of ['L', 'R'] as const) {
      const foot = b[`${s}_Foot`], rotation = wquat(foot, Q());
      const target = wpos(foot, V()).addScaledVector(move, -scale);
      if (s === this.side) target.addScaledVector(UP, lift * scale);
      const hint = f.clone().addScaledVector(r, s === 'R' ? 0.16 : -0.16);
      twoBone(b[`${s}_Thigh`], b[`${s}_Calf`], foot, target, hint);
      setWorldQuat(foot, rotation);
    }
  }
}
