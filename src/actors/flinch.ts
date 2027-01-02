import * as THREE from 'three';
import { basis, rotateWorld, setWorldQuat, twoBone, wpos, wquat, type BoneMap } from './rig';

type Side = 'L' | 'R';
type Vec = THREE.Vector3;
const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const { smoothstep } = THREE.MathUtils;

/** A surviving hit. All movement is relative to the current clip, so the route, gait clock and escape stay intact. */
export class Flinch {
  private readonly kick: Vec;
  /** `stump`: what is left of a torn arm. The other hand holds on to it, and the pain does not pass. */
  constructor(private readonly zone: 'arm' | 'leg', private readonly side: Side, impulse: Vec, readonly at: number, private readonly lasting = false, private readonly stump?: (out: Vec) => void) {
    this.kick = impulse.clone().multiplyScalar(1 / 15).clampLength(0, 1);
  }

  over(time: number): boolean {
    return !this.lasting && time - this.at >= 4;
  }

  /** Applied after ground contact and before solving grips for any props still in hand. */
  pose(b: BoneMap, time: number, f: Vec, r: Vec, scale: number, speed: number, seated: boolean): void {
    const t = time - this.at;
    if (t <= 0 || this.over(time)) return;
    const hurt = this.side, other = hurt === 'L' ? 'R' : 'L', sign = hurt === 'R' ? 1 : -1;
    const arm = this.zone === 'arm';
    const snap = smoothstep(t, 0, 0.055) * (1 - smoothstep(t, 0.055, 0.22));
    const brace = smoothstep(t, 0.055, 0.28) * (1 - smoothstep(t, 0.4, 1.1));
    const guard = smoothstep(t, 0.1, 0.4) * (this.lasting ? 1 : 1 - smoothstep(t, 1.1, 4));
    // Doubled over the stump, rocking, and weaker by the second
    const agony = this.lasting ? smoothstep(t, 0.12, 0.5) : 0;
    const at = (name: string) => wpos(b[name], V());
    const bend = (bone: string, axis: Vec, angle: number) => rotateWorld(b[bone], Q().setFromAxisAngle(axis, angle));

    // A kneeling clip has already folded the torso towards the thighs.
    const soundFoot = at(`${other}_Foot`).y, hurtFoot = at(`${hurt}_Foot`).y;
    const upright = smoothstep((at('Spine2').y - Math.min(soundFoot, hurtFoot)) / scale, 0.68, 1.08);
    const fold = agony * (0.32 + 0.68 * upright);
    // A quick attempt to straighten up and look for the way out, then another spasm.
    const recoil = fold * smoothstep(t, 0.78, 1.04) * (1 - smoothstep(t, 1.22, 1.51));
    const rock = fold * Math.sin(t * 5.2 + 0.8 * Math.sin(t * 2.3));
    const weak = this.lasting ? smoothstep(t, 1, 4.5) : 0;

    // Load the sound leg and let the hips give on each subsequent footfall of the injured leg.
    const load = (soundFoot - hurtFoot) / scale;
    // A missed step on the hurt side and a growing sag as the sound leg takes the weight.
    const stumble = agony * smoothstep(speed, 0.4, 1.8) * smoothstep(load, -0.03, 0.13) * (0.5 + 0.5 * weak);
    // Keep favouring the leg if the escape begins with a pause, then follow the actual gait.
    const limp = arm ? 0 : guard * THREE.MathUtils.lerp(0.7, smoothstep(load, -0.05, 0.12), smoothstep(speed, 0.3, 1.8));
    if (!seated) {
      const drop = (arm ? 0.055 : 0.145) * brace + 0.04 * limp + (arm ? 0 : 0.018 * snap) + 0.05 * fold - 0.032 * recoil + 0.065 * weak * upright + 0.05 * stumble;
      const shift = (arm ? 0.025 : 0.095) * brace + 0.035 * limp + 0.022 * rock + 0.035 * stumble;
      const lift = arm ? 0 : 0.08 * brace + 0.026 * snap;
      if (drop > 0.0001) this.shiftWeight(b, f, r, scale, drop, -sign * shift, lift);
    }

    // The local jerk follows the impact. A little later the shoulders close and the chin tucks.
    const kick = (arm ? 1 : 0.36) * snap;
    const along = this.kick.dot(f) * kick, across = this.kick.dot(r) * kick;
    // Rocketbox parents both thighs to Spine. Only Spine1 and above can bend without sliding the feet.
    bend('Spine1', r, -0.19 * brace - 0.07 * along - 0.05 * guard - 0.4 * fold - 0.18 * weak * upright + 0.09 * rock + 0.15 * recoil - 0.16 * stumble);
    bend('Spine1', f, sign * (0.1 * agony + 0.08 * rock - 0.14 * stumble) + 0.12 * across + sign * (arm ? 0.18 * brace : -0.17 * brace - 0.08 * limp));
    bend('Spine2', UP, sign * (0.25 * along + 0.16 * brace - 0.13 * recoil));
    bend('Spine2', r, -0.14 * brace - 0.18 * fold);
    bend('Neck', r, -0.2 * brace + 0.07 * along - 0.12 * agony + 0.1 * rock + 0.22 * recoil);
    bend('Head', UP, -sign * 0.2 * brace);

    const reach = (side: Side, wrist: Vec, weight: number) => {
      if (weight < 0.001) return;
      const pole = V().copy(UP).negate().addScaledVector(r, side === 'R' ? 0.7 : -0.7).addScaledVector(f, -0.5);
      twoBone(b[`${side}_UpperArm`], b[`${side}_Forearm`], b[`${side}_Hand`], wrist, pole, weight);
    };
    if (arm) {
      bend(`${hurt}_Clavicle`, f, sign * (-0.22 * snap + 0.16 * brace));
      if (this.lasting) {
        bend(`${hurt}_Clavicle`, UP, sign * 0.4 * guard);
        bend(`${other}_Clavicle`, UP, -sign * 0.4 * guard);
        return this.clutch(b, t, scale, guard, weak, Math.max(recoil, smoothstep(speed, 0.2, 1.7) * (1 - weak)));
      }
      // A passing injury: briefly catch the elbow, then let go to balance the run.
      const acrossChest = at('R_UpperArm').sub(at('L_UpperArm')).setY(0).normalize();
      const front = V().crossVectors(UP, acrossChest);
      const wrist = at('Spine2').addScaledVector(UP, -0.17 * scale)
        .addScaledVector(acrossChest, sign * 0.24 * (1 - guard) * scale)
        .addScaledVector(front, (0.25 + 1.28 * (1 - guard) ** 2) * scale);
      reach(hurt, wrist, 0.98 * guard);
      const catchArm = smoothstep(t, 0.18, 0.52) * (1 - smoothstep(t, 0.64, 1.4));
      const elbow = at(`${hurt}_Forearm`);
      elbow.addScaledVector(front, (0.12 + 0.95 * (1 - catchArm)) * scale).addScaledVector(acrossChest, -sign * 0.09 * scale);
      reach(other, elbow, catchArm);
    } else {
      // Reach towards the knee and throw the free arm out for balance.
      const knee = at(`${hurt}_Calf`).addScaledVector(UP, 0.14 * scale).addScaledVector(f, 0.09 * scale);
      reach(hurt, knee, 0.86 * brace);
      const out = at(`${other}_UpperArm`).addScaledVector(r, -sign * 0.37 * scale).addScaledVector(f, 0.22 * scale).addScaledVector(UP, -0.15 * scale);
      reach(other, out, 0.9 * brace);
    }
  }

  /** Fold the hurt arm in towards the ribs, then solve the other arm onto the moving sleeve. */
  private clutch(b: BoneMap, t: number, scale: number, guard: number, weak: number, glance: number): void {
    const hurt = this.side, other = hurt === 'L' ? 'R' : 'L', sign = hurt === 'R' ? 1 : -1;
    const at = (name: string) => wpos(b[name], V());
    const shoulder = at(`${hurt}_UpperArm`), elbow = at(`${hurt}_Forearm`);
    // The stump lies on one of the two bone segments. With Blood off, hold the intact forearm.
    const stump = V();
    const locate = this.stump ?? ((p: Vec) => p.lerpVectors(at(`${hurt}_Forearm`), at(`${hurt}_Hand`), 0.55));
    locate(stump);
    const upper = shoulder.distanceTo(stump) + elbow.distanceTo(stump) < shoulder.distanceTo(elbow) + 0.001 * scale;

    // Lower both shoulders for a high cut so the reaching forearm clears the chin.
    if (upper) {
      const push = UP.clone().cross(shoulder.clone().sub(at(`${other}_UpperArm`))).normalize();
      rotateWorld(b[`${hurt}_Clavicle`], Q().setFromAxisAngle(push, 0.51 * guard));
      rotateWorld(b[`${other}_Clavicle`], Q().setFromAxisAngle(push, -0.4 * guard));
      wpos(b[`${hurt}_UpperArm`], shoulder);
    }

    // Follow the shoulder line in pitch, roll and yaw, including the twist of the run clip.
    const out = shoulder.clone().sub(at(`${other}_UpperArm`)).normalize();
    const front = at('Spine2').sub(at('Spine1')).normalize().lerp(UP, 0.62).cross(out).normalize().multiplyScalar(sign);
    const down = front.clone().cross(out).multiplyScalar(sign);
    const pull = Math.sin(t * 11) * 0.04 + weak * 0.12;
    const short = 1 - smoothstep(elbow.distanceTo(stump) / scale, 0.04, 0.23);
    const arm = down.clone().addScaledVector(out, -0.09).addScaledVector(front, upper ? 0.6 : 0.35 + 0.45 * short).normalize();
    const fore = front.clone().multiplyScalar(0.52).addScaledVector(out, -0.53).addScaledVector(down, -0.68 + pull).normalize();
    const draw = (bone: THREE.Bone, end: THREE.Bone, direction: Vec) => {
      const current = wpos(end, V()).sub(wpos(bone, V())).normalize();
      rotateWorld(bone, Q().slerp(Q().setFromUnitVectors(current, direction), guard));
    };
    draw(b[`${hurt}_UpperArm`], b[`${hurt}_Forearm`], arm);
    draw(b[`${hurt}_Forearm`], b[`${hurt}_Hand`], fore);
    const reach = smoothstep(t, 0.09, 0.5);
    if (!reach) return;

    // The stump moves with the first solve. Grip just above its end, leaving the cut visible.
    const joint = upper ? shoulder : at(`${hurt}_Forearm`);
    locate(stump);
    const axis = upper ? arm : fore;
    const radius = upper ? 0.058 : 0.045;
    const contact = stump.clone().addScaledVector(axis, -Math.min(0.046 * scale, stump.distanceTo(joint) * 0.7));
    const normal = front.clone().addScaledVector(axis, -front.dot(axis)).normalize();
    // Approach the upper arm from outside, with the fingers angled towards the shoulder.
    if (upper) normal.applyAxisAngle(axis, sign * 0.52);
    const palm = normal.clone().negate();
    const fingers = palm.clone().cross(axis).multiplyScalar(upper ? sign : -sign);
    if (upper) fingers.applyAxisAngle(normal, -sign * 0.38);
    // Back up from the palm centre to the wrist. The extra arc clears the jacket on the way in.
    const goal = contact.addScaledVector(normal, (radius + 0.014) * scale).addScaledVector(fingers, -0.064 * scale);
    goal.addScaledVector(front, 0.74 * scale * (1 - reach)).addScaledVector(out, -0.24 * scale * (1 - reach));
    const pole = down.clone().addScaledVector(out, upper ? -0.75 : -1.45).addScaledVector(front, (upper ? 1.25 : 0.12 + 0.76 * short) * reach);
    const hand = b[`${other}_Hand`];
    twoBone(b[`${other}_UpperArm`], b[`${other}_Forearm`], hand, goal, pole, reach);
    // Rocketbox: local X runs along the palm, Y points out of its soft side.
    setWorldQuat(hand, wquat(hand, Q()).slerp(basis(fingers, palm, Q()), reach));
    this.wrapFingers(b, other, upper ? 0.85 : 1, smoothstep(t, 0.35, 0.54));

    // Look down at the injury, briefly lifting the chin to find a way out.
    const face = V().setFromMatrixColumn(b.Head.matrixWorld, 1).normalize();
    const look = stump.sub(at('Head')).normalize();
    const turn = Q().setFromUnitVectors(face, look);
    const weight = reach * (0.9 - 0.56 * glance) * Math.min(1, 0.98 / face.angleTo(look));
    rotateWorld(b.Neck, Q().slerp(turn, 0.46 * weight));
    rotateWorld(b.Head, Q().slerp(turn, 0.54 * weight));
  }

  private wrapFingers(b: BoneMap, side: Side, curl: number, weight: number): void {
    const sign = side === 'R' ? 1 : -1;
    const angle = new THREE.Euler(), q = Q();
    const pose = (name: string, x: number, y: number, z: number) => {
      b[`${side}_Finger${name}`].quaternion.slerp(q.setFromEuler(angle.set(x, y, z, 'ZYX')), weight);
    };
    // Oppose the thumb. The little finger starts further back on the palm than the index.
    pose('0', -sign * 1.35, -sign * 0.12, 1.42);
    pose('01', 0, sign * 0.22, 0.36);
    pose('02', 0, sign * 0.44, 0.26);
    const knuckles = [0, 0.93, 0.96, 0.87, 0.61];
    for (let i = 1; i <= 4; i++) {
      pose(String(i), 0, 0, knuckles[i] * curl);
      pose(`${i}1`, 0, 0, 0.65 * curl);
      pose(`${i}2`, 0, 0, 0.48 * curl);
    }
    b[`${side}_Hand`].updateMatrixWorld(true);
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
