import * as THREE from 'three';
import type { Solid } from '../core/solid';
import type { BodyZone } from '../core/types';
import { basis, wpos, wquat, type BoneMap } from './rig';

type Vec = THREE.Vector3;
type Quat = THREE.Quaternion;
const V = (x = 0, y = 0, z = 0): Vec => new THREE.Vector3(x, y, z);
const Q = (): Quat => new THREE.Quaternion();
const { clamp, smoothstep } = THREE.MathUtils;
const RAD = Math.PI / 180;

/** Small steps with a single pass each stay stiff and stable, better than few steps with many passes */
const STEP = 1 / 480;
const GRAVITY = 9.81;
const FRICTION = 0.62;
const HEAD_UP = 0.1; // centre of the skull above the head bone

/** A sphere on a body that touches the ground, walls and furniture */
interface Ball { at: Vec; r: number; grip: number; ground: number; normal: Vec; solid?: Vec; solidOnly: boolean; age: number; contact: Vec | null; speed: number; now: Vec }
function ballAt(at: Vec, r: number, solidOnly = false, grip = 1, ground = -Infinity): Ball {
  return { at, r, grip, ground, solidOnly, normal: V(0, 1, 0), age: 0, contact: null, speed: 0, now: V() };
}
interface Body {
  name: string; m: number; /** Inverse mass and inverse inertia along the local axes; x runs along the bone */ im: number; ii: Vec;
  x: Vec; q: Quat; v: Vec; w: Vec; px: Vec; pq: Quat; x0: Vec; q0: Quat; inv0: Quat;
  /** Ends of the bone in local space, for the capsule tests between limbs */
  a: Vec; b: Vec; r: number; wa: Vec; wb: Vec; balls: Ball[];
}
interface Joint {
  a: Body; b: Body; la: Vec; lb: Vec;
  /** Ball joint: rest direction and twist reference on the parent, bone axis and twist reference on the child */
  ca: Vec; ta: Vec; cb: Vec; tb: Vec; cone: number; twist: number; cone0: number; twist0: number;
  /** Hinge about `ta` and `tb`: limits of the angle from `ca` to `cb` */
  hinge: boolean; min: number; max: number;
  /** Muscle: holds the pose of the last living moment, bent by `flex` about `axis` (parent space) while it gives way */
  rel: Quat; axis: Vec; flex: number; ramp: number; k: number; from: number; to: number; rest: number; damping: number;
  /** A brief contraction, in parent space, before the muscle loses tone */
  flinch?: Quat;
  /** Passive tension returns a buckled leg to its original length on landing */
  straighten?: boolean;
}
interface Pair { a: Body; b: Body; min: number }
interface Drive { bone: THREE.Bone; body: Body; p: Vec; q: Quat; blend?: Body }

const t1 = V(), t2 = V(), t3 = V(), t4 = V(), t5 = V(), t6 = V(), t7 = V(), t8 = V(), t9 = V();
const q1 = Q(), q2 = Q(), q3 = Q(), qi = Q(), qr = Q();
const m1 = new THREE.Matrix4();

const LIMBS = (['L', 'R'] as const).flatMap((side) =>
  [['UpperArm', 'upper'], ['Forearm', 'fore'], ['Hand', 'hand'], ['Thigh', 'thigh'], ['Calf', 'calf'], ['Foot', 'foot']].map(([bone, body]) =>
    ({ bone: `${side}_${bone}`, body: body + side })));

/** Last two evaluated poses. The live path only copies matrices, even when the scope brings a crowd into full detail. */
export class LimbMotion {
  private readonly limbs = LIMBS.map(l => ({ ...l, last: new THREE.Matrix4(), now: new THREE.Matrix4() }));
  private readonly last = new THREE.Matrix4();
  private readonly now = new THREE.Matrix4();
  private dt = 0;
  private actor?: THREE.Object3D;

  sample(actor: THREE.Object3D, bones: BoneMap, dt: number): void {
    if (dt <= 0) return;
    this.dt = this.actor && dt >= 0.001 && dt <= 0.15 ? dt : 0;
    this.actor = actor;
    this.last.copy(this.now);
    this.now.copy(actor.matrixWorld);
    for (const l of this.limbs) {
      const old = l.last;
      l.last = l.now;
      l.now = old.copy(bones[l.bone].matrixWorld);
    }
  }

  /** Motion of any point rigidly attached to the bone, relative to the actor's travel. */
  private measure(bone: THREE.Bone, last: THREE.Matrix4, align: THREE.Matrix4, point: Vec, scale: number, v: Vec, w: Vec): void {
    const back = m1.copy(bone.matrixWorld).invert().premultiply(last).premultiply(align);
    v.copy(point).applyMatrix4(back).sub(point).multiplyScalar(-1 / this.dt);
    const q = q1.setFromRotationMatrix(back);
    w.set(q.x, q.y, q.z).multiplyScalar((q.w < 0 ? 2 : -2) / this.dt);
    // Discontinuous poses (a clip cut or a flipped IK elbow) are not physical swings.
    if (v.lengthSq() > (12 * scale) ** 2 || w.lengthSq() > 32 ** 2) {
      v.setScalar(0);
      w.setScalar(0);
    }
  }

  /** A dropped item follows its grip, including the arc of its centre around the wrist. */
  release(bones: BoneMap, hand: 'L' | 'R' | 'both', centre: Vec, scale: number): { v: Vec; spin: Vec } {
    const v = V(), spin = V();
    if (this.dt && this.actor) {
      const align = this.last.clone().invert().premultiply(this.actor.matrixWorld);
      for (const side of hand === 'both' ? ['L', 'R'] : [hand]) {
        const l = this.limbs.find(l => l.bone === `${side}_Hand`)!;
        this.measure(bones[l.bone], l.last, align, centre, scale, t1, t2);
        v.addScaledVector(t1, hand === 'both' ? 0.5 : 1);
        spin.addScaledVector(t2, hand === 'both' ? 0.5 : 1);
      }
    }
    return { v: v.clampLength(0, 3 * scale), spin: spin.clampLength(0, 7) };
  }

  seed(bodies: Body[], bones: BoneMap, scale: number): void {
    if (!this.dt || !this.actor) return;
    // The deck can move between animation and impact. Align the last pose with the actor at the actual hit.
    const align = this.last.clone().invert().premultiply(this.actor.matrixWorld);
    const momentum = V();
    for (const l of this.limbs) {
      const b = bodies.find(b => b.name === l.body)!;
      this.measure(bones[l.bone], l.last, align, b.x, scale, b.v, b.w);
      b.v.clampLength(0, 5 * scale);
      b.w.clampLength(0, 12);
      momentum.addScaledVector(b.v, b.m);
    }
    // The animation can redistribute momentum between limbs but must never launch the body.
    momentum.divideScalar(bodies.reduce((sum, b) => sum + b.m, 0));
    for (const b of bodies) b.v.sub(momentum);
  }
}

/** What a limb lost: `body` was cut `share` of the way down, `gone` hung below it */
export interface Lost { body: string; share: number; gone: string[] }
/** A limb on its own: its bodies from the cut down, and the bones each of them carries */
export interface Limb { body: string; share: number; gone: string[]; bones: { bone: THREE.Bone; from: string; body: string }[]; velocity: Vec; spin: Vec }
/** Less than this much of a bone is left: the next part carries it */
const STUB = 0.2;

/** out = inverse inertia of `b` applied to the world vector `v` */
function inertia(b: Body, v: Vec, out: Vec): Vec {
  qi.copy(b.q).conjugate();
  return out.copy(v).applyQuaternion(qi).multiply(b.ii).applyQuaternion(b.q);
}
function turn(q: Quat, w: Vec, k: number): void {
  qr.set(w.x * k * 0.5, w.y * k * 0.5, w.z * k * 0.5, 0).multiply(q);
  q.set(q.x + qr.x, q.y + qr.y, q.z + qr.z, q.w + qr.w).normalize();
}

/**
 * Rigid-body ragdoll (extended position-based dynamics) seeded from the animated pose: sixteen bodies with human masses,
 * joints with anatomical limits, dry friction and no bounce.
 *
 * The impact loads one body. The shoulders recoil, the trunk curls and one leg loses support before the other.
 * A head hit bypasses that reflex. Gravity, momentum and contact determine where the body comes to rest.
 */
export class Ragdoll {
  settled = false;
  /** Seconds since the hit */
  time = 0;
  private readonly bodies: Body[] = [];
  private readonly joints: Joint[] = [];
  private readonly pairs: Pair[] = [];
  private readonly drives: Drive[] = [];
  private readonly h = STEP;
  private readonly rootRest = V();
  private readonly rootTurn = Q();
  private acc = 0;
  private down = -1;
  /** How long nothing has moved much: the body goes to sleep over this time */
  private quiet = 0;
  /** Brain hit: how long every muscle cramps before it goes limp, 0 when it goes limp at once */
  private brain = false;
  private readonly cramp = Math.random() < 0.3 ? 0.09 + Math.random() * 0.15 : 0;

  constructor(
    private readonly bones: BoneMap, private readonly root: THREE.Bone, private readonly scale: number, velocity: Vec, impulse: Vec, zone: BodyZone, hit: Vec,
    private readonly ground: (x: number, z: number, y: number) => number, private readonly onImpact: () => void, dress = false, private walls: THREE.Plane[] = [], motion?: LimbMotion, lost: Lost[] = [], private readonly solids: Solid[] = [], private readonly limb?: Limb,
  ) {
    this.build(dress);
    if (limb) {
      this.isolate(limb);
      return;
    }
    this.muscles(zone, hit, impulse, lost.find((l) => /^(thigh|calf)/.test(l.body))?.body.slice(-1) as 'L' | 'R' | undefined);
    motion?.seed(this.bodies, bones, scale);
    this.launch(velocity, impulse, zone, hit);
    for (const l of lost) this.amputate(l);
    this.track();
  }

  /** The fall of a torn off limb. `bones` are still those of the body it came from. */
  static limb(bones: BoneMap, scale: number, limb: Limb, ground: (x: number, z: number, y: number) => number, onImpact: () => void, walls: THREE.Plane[] = [], solids?: Solid[]): Ragdoll {
    return new Ragdoll(bones, bones.Root, scale, V(), V(), 'arm', V(), ground, onImpact, false, walls, undefined, [], solids, limb);
  }

  private only(keep: (b: Body) => boolean): void {
    const filter = <T>(list: T[], ok: (x: T) => boolean) => void list.splice(0, list.length, ...list.filter(ok));
    filter(this.bodies, keep);
    filter(this.joints, (j) => keep(j.a) && keep(j.b));
    filter(this.pairs, (p) => keep(p.a) && keep(p.b));
  }

  /** Keep the part of a bone between two places along it, 0 at the near joint and 1 at the far one */
  private shorten(b: Body, from: number, to: number): void {
    const a = b.a.clone().lerp(b.b, from), e = b.a.clone().lerp(b.b, to), by = a.clone().add(e).multiplyScalar(0.5), left = Math.max(0.15, to - from);
    const low = Math.min(a.x, e.x), high = Math.max(a.x, e.x), cut = from > 0 ? a : e;
    for (const j of this.joints) { if (j.a === b) j.la.sub(by); if (j.b === b) j.lb.sub(by); }
    b.balls = b.balls.filter((x) => x.at.x > low - 0.02 && x.at.x < high + 0.02);
    b.balls.push(ballAt(cut.clone(), 0.04 * this.scale));
    for (const x of b.balls) x.at.sub(by);
    b.a.copy(a).sub(by); b.b.copy(e).sub(by);
    b.x.add(by.applyQuaternion(b.q)); b.px.copy(b.x); b.x0.copy(b.x);
    b.im /= left; b.m *= left; b.ii.set(b.ii.x / left, b.ii.y / left ** 2, b.ii.z / left ** 2);
  }

  private amputate({ body, share, gone }: Lost): void {
    this.only((b) => !gone.includes(b.name));
    const b = this.bodies.find((x) => x.name === body);
    if (b && share < 1 - STUB) this.shorten(b, 0, share);
  }

  private isolate({ body, share, gone, bones, velocity, spin }: Limb): void {
    const stub = share > 1 - STUB;
    this.only((b) => gone.includes(b.name) || (b.name === body && !stub));
    const first = this.bodies.find((b) => b.name === (stub ? gone[0] : body))!;
    if (!stub) this.shorten(first, share, 1);
    // Nothing holds the joints any more except their limits
    for (const j of this.joints) { j.k = 0; j.rest = 0; j.damping *= 0.4; }
    const mass = this.bodies.reduce((m, b) => m + b.m, 0), centre = this.bodies.reduce((c, b) => c.addScaledVector(b.x, b.m / mass), V());
    for (const b of this.bodies) {
      b.w.copy(spin);
      b.v.copy(spin).cross(t1.subVectors(b.x, centre)).add(velocity);
    }
    for (const d of bones) {
      const b = this.bodies.find((x) => x.name === d.body) ?? first, from = this.bones[d.from];
      this.drives.push({ bone: d.bone, body: b, p: wpos(from, V()).sub(b.x0).applyQuaternion(b.inv0), q: b.inv0.clone().multiply(wquat(from, Q())) });
      d.bone.scale.setFromMatrixScale(from.matrixWorld).divide(t2.setFromMatrixScale(d.bone.parent!.matrixWorld));
    }
    this.apply();
  }

  /* ---------------------------------------------------------------- */
  /* Setup                                                             */
  /* ---------------------------------------------------------------- */
  private build(dress: boolean): void {
    const { bones, scale: s } = this;
    const at = (n: string) => wpos(bones[n], V());
    const hipL = at('L_Thigh'), hipR = at('R_Thigh'), waist = at('Spine'), ribs = at('Spine2'), neck = at('Neck'), head = at('Head');
    const shL = at('L_UpperArm'), shR = at('R_UpperArm');
    const hips = hipL.clone().add(hipR).multiplyScalar(0.5);
    const crown = V().setFromMatrixColumn(bones.Head.matrixWorld, 0).normalize();
    const skull = head.clone().addScaledVector(crown, HEAD_UP * s);
    // Trunk directions: up the spine, left, and out of the belly
    const up = ribs.clone().sub(hips).normalize();
    const left = hipL.clone().sub(hipR).normalize();
    const front = left.clone().cross(up).normalize();
    const chestLeft = shL.clone().sub(shR).normalize();
    const chestUp = neck.clone().sub(ribs).normalize();

    const body = (name: string, mass: number, a: Vec, b: Vec, side: Vec, r: number, box: [number, number] | null, balls: [Vec, number, number?][]): Body => {
      const q0 = basis(b.clone().sub(a), side, Q());
      const x0 = a.clone().add(b).multiplyScalar(0.5);
      const L = a.distanceTo(b), m = mass * s ** 3;
      // Trunk parts are boxes (width, depth), limbs are rods. Thin rods get some extra inertia, which keeps hands calm.
      const R = Math.max(r, 0.05 * s);
      const ix = box ? (m * (box[0] ** 2 + box[1] ** 2) * s * s) / 12 : m * R * R * 0.6;
      const iy = box ? (m * (L * L + (box[1] * s) ** 2)) / 12 : m * (L * L / 12 + R * R / 4);
      const iz = box ? (m * (L * L + (box[0] * s) ** 2)) / 12 : iy;
      const inv0 = q0.clone().invert();
      const local = (p: Vec) => p.clone().sub(x0).applyQuaternion(inv0);
      const made: Body = {
        name, m, im: 1 / m, ii: V(1 / ix, 1 / iy, 1 / iz), x: x0.clone(), q: q0.clone(), v: V(), w: V(), px: x0.clone(), pq: q0.clone(), x0, q0, inv0,
        a: local(a), b: local(b), r, wa: a.clone(), wb: b.clone(),
        balls: balls.map(([p, radius, grip = 1]) => {
          const g = this.ground(p.x, p.z, p.y + 0.4);
          // Whatever already touches the ground in the pose starts exactly on it
          return ballAt(local(p), clamp(p.y - g, 0.008, radius * s), false, grip, g);
        }),
      };
      this.bodies.push(made);
      return made;
    };
    const mid = (a: Vec, b: Vec, k = 0.5) => a.clone().lerp(b, k);
    const off = (p: Vec, d: Vec, k: number) => p.clone().addScaledVector(d, k * s);

    const pelvis = body('pelvis', 11, hips, waist.distanceTo(hips) > 0.04 * s ? waist : off(hips, up, 0.1), left, 0.11, [0.34, 0.22],
      [[off(hipL, left, 0.03), 0.1], [off(hipR, left, -0.03), 0.1], [off(hips, front, -0.045), 0.09], [off(hips, front, 0.03), 0.09]]);
    const belly = body('belly', 10, waist, ribs, left, 0.115, [0.3, 0.2], [[mid(waist, ribs), 0.115]]);
    const chest = body('chest', 20, ribs, neck, chestLeft, 0.13, [0.36, 0.24],
      [[mid(ribs, neck, 0.35), 0.125], [off(shL, chestLeft, -0.02), 0.075], [off(shR, chestLeft, 0.02), 0.075], [off(mid(ribs, neck, 0.45), chestLeft, 0.09), 0.105], [off(mid(ribs, neck, 0.45), chestLeft, -0.09), 0.105]]);
    const skullBody = body('head', 5.2, neck, off(skull, crown, 0.06), chestLeft, 0.09, null, [[skull, 0.1], [off(skull, crown, 0.025), 0.095], [mid(neck, head, 0.6), 0.06]]);

    const joint = (a: Body, b: Body, p: Vec, o: { rest: Vec; ref: Vec; axis: Vec; refB?: Vec; cone?: number; twist?: number; hinge?: [number, number]; k: number; damping: number; soft?: number }): Joint => {
      const ia = a.inv0, ib = b.inv0;
      const cb = o.axis.clone().normalize();
      const flat = (v: Vec, n: Vec) => v.clone().addScaledVector(n, -v.dot(n)).normalize();
      const rest = o.rest.clone().normalize();
      const ta = o.hinge ? o.ref.clone().normalize() : flat(o.ref, rest), tb = o.hinge ? ta.clone() : flat(o.refB ?? o.ref, cb);
      const j: Joint = {
        a, b, la: p.clone().sub(a.x0).applyQuaternion(ia), lb: p.clone().sub(b.x0).applyQuaternion(ib),
        ca: rest.clone().applyQuaternion(ia), ta: ta.clone().applyQuaternion(ia), cb: cb.clone().applyQuaternion(ib), tb: tb.clone().applyQuaternion(ib),
        cone: (o.cone ?? 0) * RAD, twist: (o.twist ?? 0) * RAD, cone0: 0, twist0: 0, hinge: !!o.hinge, min: (o.hinge?.[0] ?? 0) * RAD, max: (o.hinge?.[1] ?? 0) * RAD,
        rel: a.inv0.clone().multiply(b.q0), axis: V(0, 1, 0), flex: 0, ramp: 0.2, k: o.k, from: 0, to: 0.1, rest: o.soft ?? 0, damping: o.damping,
      };
      if (j.hinge) {
        const now = angleAbout(rest, cb, ta);
        j.min = Math.min(j.min, now);
        j.max = Math.max(j.max, now);
      } else {
        // A pose beyond the limits is not snapped back, it eases into them
        j.cone0 = Math.max(0, rest.angleTo(cb) - j.cone);
        j.twist0 = Math.max(0, Math.abs(twistOf(rest, ta, cb, tb)) - j.twist);
      }
      this.joints.push(j);
      return j;
    };
    const mix = (...parts: [Vec, number][]) => parts.reduce((o, [v, k]) => o.addScaledVector(v, k), V()).normalize();

    const tight = dress ? 0.5 : 1;
    joint(pelvis, belly, waist, { rest: mix([up, 1], [front, 0.16]), ref: left, axis: ribs.clone().sub(waist), cone: 26, twist: 12, k: 520, damping: 9, soft: 14 });
    joint(belly, chest, ribs, { rest: mix([up, 1], [front, 0.16]), ref: left, axis: chestUp, refB: chestLeft, cone: 26, twist: 16, k: 480, damping: 8, soft: 10 });
    joint(chest, skullBody, neck, { rest: mix([chestUp, 1], [front, 0.2]), ref: chestLeft, axis: skull.clone().sub(neck), refB: chestLeft, cone: 46, twist: 50, k: 60, damping: 1.1, soft: 1.2 });

    for (const S of ['L', 'R'] as const) {
      const out = left.clone().multiplyScalar(S === 'L' ? 1 : -1), outChest = chestLeft.clone().multiplyScalar(S === 'L' ? 1 : -1);
      /* leg */
      const hip = S === 'L' ? hipL : hipR, knee = at(`${S}_Calf`), ankle = at(`${S}_Foot`), toe = at(`${S}_Toe0`);
      const thighDir = knee.clone().sub(hip).normalize(), calfDir = ankle.clone().sub(knee).normalize(), footDir = toe.clone().sub(ankle).normalize();
      // The knee bends about the axis visible in the pose, or towards where the toes point when the leg is straight
      const toes = footDir.clone().cross(thighDir).normalize(), seen = thighDir.clone().cross(calfDir), bent = smoothstep(seen.length(), 0.12, 0.35);
      if (seen.lengthSq() > 1e-8) seen.normalize();
      if (seen.dot(left) < 0) seen.negate();
      const kneeAxis = toes.multiplyScalar(1 - bent).addScaledVector(seen, bent);
      kneeAxis.addScaledVector(thighDir, -kneeAxis.dot(thighDir)).normalize();
      const thigh = body(`thigh${S}`, 9.5, hip, knee, kneeAxis, 0.075, null, [[off(knee, thighDir, -0.01), 0.058], [mid(hip, knee, 0.5), 0.075], [mid(hip, knee, 0.2), 0.085]]);
      const calf = body(`calf${S}`, 3.7, knee, ankle, kneeAxis, 0.05, null, [[mid(knee, ankle, 0.35), 0.055], [mid(knee, ankle, 0.85), 0.042]]);
      // A seat edge can fit between the usual contacts along a thigh or shin.
      if (this.solids.length) {
        for (const k of [0.35, 0.67, 0.82, 1]) thigh.balls.push(ballAt(mid(thigh.a, thigh.b, k), 0.074 * s, true));
        for (const k of [0.16, 0.58, 0.96]) calf.balls.push(ballAt(mid(calf.a, calf.b, k), 0.052 * s, true));
      }
      const sole = V(0, -1, 0), ahead = footDir.clone().setY(0).normalize(), across = ahead.clone().cross(sole).normalize();
      const foot = body(`foot${S}`, 1.3, off(ankle, ahead, -0.04), off(toe, ahead, 0.05), across, 0.04, null, [
        [off(off(ankle, sole, 0.05), ahead, -0.045), 0.035, 1.3], [off(off(toe, across, 0.03), ahead, 0.0), 0.03, 1.3], [off(off(toe, across, -0.03), ahead, 0.0), 0.03, 1.3], [off(toe, ahead, 0.06), 0.022, 1.2],
      ]);
      joint(pelvis, thigh, hip, { rest: mix([up, -Math.cos((dress ? 18 : 36) * RAD)], [front, Math.sin((dress ? 18 : 36) * RAD)], [out, dress ? 0 : 0.12]), ref: left, axis: thighDir, refB: kneeAxis, cone: 58 * tight, twist: 32 * tight, k: 620, damping: 6 });
      joint(thigh, calf, knee, { rest: thighDir, ref: kneeAxis, axis: calfDir, hinge: [1, 138], k: 640, damping: 3 });
      const level = footDir.clone().addScaledVector(calfDir, -footDir.dot(calfDir)).normalize();
      joint(calf, foot, ankle, { rest: mix([level, 0.8], [calfDir, 0.6]), ref: kneeAxis, axis: footDir, cone: 34, twist: 14, k: 420, damping: 0.9, soft: 2 });

      /* arm */
      const sh = S === 'L' ? shL : shR, elbow = at(`${S}_Forearm`), wrist = at(`${S}_Hand`);
      const finger = bones[`${S}_Finger2`] ? at(`${S}_Finger2`) : wrist.clone().add(wrist.clone().sub(elbow).setLength(0.09 * s));
      const upperDir = elbow.clone().sub(sh).normalize(), foreDir = wrist.clone().sub(elbow).normalize(), handDir = finger.clone().sub(wrist).normalize();
      const elbowAxis = upperDir.clone().cross(foreDir);
      if (elbowAxis.length() < 0.12) {
        elbowAxis.setFromMatrixColumn(bones[`${S}_Forearm`].matrixWorld, 2);
        if (elbowAxis.dot(chestLeft) > 0) elbowAxis.negate();
      }
      elbowAxis.addScaledVector(upperDir, -elbowAxis.dot(upperDir)).normalize();
      const upper = body(`upper${S}`, 2.2, sh, elbow, elbowAxis, 0.048, null, [[elbow, 0.045], [mid(sh, elbow, 0.45), 0.052]]);
      const fore = body(`fore${S}`, 1.3, elbow, wrist, elbowAxis, 0.04, null, [[mid(elbow, wrist, 0.5), 0.042], [wrist, 0.032]]);
      const palm = V().setFromMatrixColumn(bones[`${S}_Hand`].matrixWorld, 2);
      const hand = body(`hand${S}`, 0.6, wrist, off(finger, handDir, 0.07), palm, 0.03, null, [[finger, 0.024], [off(finger, handDir, 0.065), 0.016]]);
      joint(chest, upper, sh, { rest: mix([chestUp, -0.62], [outChest, 0.5], [front, 0.6]), ref: chestLeft.clone().negate(), axis: upperDir, refB: elbowAxis, cone: 88, twist: 75, k: 45, damping: 1.6 });
      joint(upper, fore, elbow, { rest: upperDir, ref: elbowAxis, axis: foreDir, hinge: [2, 142], k: 26, damping: 0.7 });
      joint(fore, hand, wrist, { rest: foreDir, ref: palm, axis: handDir, cone: 55, twist: 10, k: 5, damping: 0.12, soft: 0.6 });
    }

    // Limbs do not pass through the trunk or each other
    const by = (n: string) => this.bodies.find((b) => b.name === n)!;
    const apart = (a: string, b: string) => {
      const A = by(a), B = by(b);
      this.pairs.push({ a: A, b: B, min: Math.min((A.r + B.r) * s, nearest(A, B)) });
    };
    for (const S of ['L', 'R']) {
      const O = S === 'L' ? 'R' : 'L';
      for (const limb of [`fore${S}`, `hand${S}`]) for (const other of ['pelvis', 'belly', 'chest', 'head', 'thighL', 'thighR']) apart(limb, other);
      for (const other of ['belly', 'pelvis', 'head']) apart(`upper${S}`, other);
      apart(`thigh${S}`, `calf${O}`); apart(`thigh${S}`, `foot${O}`); apart(`calf${S}`, `foot${O}`);
      apart(`calf${S}`, 'pelvis');
    }
    apart('thighL', 'thighR'); apart('calfL', 'calfR'); apart('footL', 'footR'); apart('foreL', 'foreR'); apart('handL', 'handR');
  }

  /** Which muscles let go when, and how the body reacts in the moment before */
  private muscles(zone: BodyZone, hit: Vec, impulse: Vec, legless?: 'L' | 'R'): void {
    const j = (a: string, b: string) => this.joints.find((x) => x.a.name === a && x.b.name === b)!;
    const local = (x: Joint, v: Vec) => x.axis.copy(v).applyQuaternion(x.a.inv0);
    const left = wpos(this.bones.L_Thigh, V()).sub(wpos(this.bones.R_Thigh, V())).normalize();
    const brain = (this.brain = zone === 'head' || zone === 'neck');
    const spine = [j('pelvis', 'belly'), j('belly', 'chest')], neck = j('chest', 'head');
    const curl = brain ? 0 : zone === 'chest' ? 11 : 16; // degrees per spine joint
    const { cramp } = this, limp = cramp + 0.12;
    for (const x of spine) { local(x, left); Object.assign(x, brain ? { from: cramp, to: limp, ramp: 0.08, flex: cramp ? -7 * RAD : 0, rest: 3 } : { from: 0.35, to: 1.05, ramp: 0.3, flex: curl * RAD }); }
    local(neck, left);
    Object.assign(neck, brain ? { from: 0, to: 0.06, rest: 0.6 } : { from: 0.25, to: 0.8, ramp: 0.28, flex: 20 * RAD });

    const chest = spine[1].b;
    const across = wpos(this.bones.L_UpperArm, V()).sub(wpos(this.bones.R_UpperArm, V())).normalize();
    const up = chest.wb.clone().sub(chest.wa).normalize();
    const offset = hit.clone().sub(chest.x);
    const side = clamp(offset.dot(across) / (0.12 * this.scale), -1, 1);
    if (!brain) {
      // Recoil at the ribs, with the head lagging behind. A hit away from the centre
      // turns the nearer shoulder first. A lower hit makes the trunk fold instead.
      const kick = impulse.clone().normalize();
      const turn = clamp(offset.cross(kick).dot(up) / (0.12 * this.scale), -1, 1);
      const bend = zone === 'chest' ? up.clone().cross(kick) : left.clone();
      const flinch = (x: Joint, axis: Vec, degrees: number) => {
        if (axis.lengthSq() < 1e-6) return;
        x.flinch = Q().setFromAxisAngle(axis.clone().normalize().applyQuaternion(x.a.inv0), degrees * RAD);
      };
      flinch(neck, bend, -15);
      flinch(spine[1], bend.addScaledVector(up, turn * 1.4), 19 + 8 * Math.abs(turn));
      flinch(spine[0], left, zone === 'chest' ? 6 : 13);
    }

    // The leg under the hit tends to buckle first. A central hit can go either way.
    const first = legless ?? (Math.random() < (brain ? 0.5 : 0.5 + 0.5 * side) ? 'L' : 'R');
    for (const S of ['L', 'R']) {
      const lead = S === first, hip = j('pelvis', `thigh${S}`), knee = j(`thigh${S}`, `calf${S}`), ankle = j(`calf${S}`, `foot${S}`);
      const wait = brain ? cramp + (lead ? 0 : 0.03 + Math.random() * 0.09) : legless ? (lead ? 0 : 0.1) : zone === 'leg' ? (lead ? 0 : 0.3) : (lead ? 0.04 : 0.26) + Math.random() * 0.1;
      const fade = brain ? 0.12 : 0.27 + Math.random() * 0.12;
      local(hip, left); local(ankle, left); knee.axis.copy(knee.ta);
      Object.assign(hip, { from: wait, to: wait + fade * 1.3, ramp: wait + fade, flex: -(lead ? 30 : 10) * RAD });
      Object.assign(knee, { from: wait, to: wait + fade, ramp: wait + fade, flex: (lead ? 65 : 28) * RAD });
      Object.assign(ankle, { from: wait, to: wait + fade * 1.2, ramp: wait + fade, flex: -(lead ? 23 : 8) * RAD });
      if (brain) {
        // Unlock the loaded knee as support vanishes. The other foot can slide
        // under the body. Passive tension straightens the legs again on landing.
        hip.flex = -(lead ? 16 : 4) * RAD;
        knee.flex = (lead ? 32 : 9) * RAD;
        ankle.flex = -(lead ? 12 : 4) * RAD;
        hip.rest = 30;
        knee.rest = 14;
        hip.straighten = knee.straighten = true;
        for (const x of ankle.b.balls) x.grip *= 0.5;
      }

      const shoulder = j('chest', `upper${S}`), elbow = j(`upper${S}`, `fore${S}`), wrist = j(`fore${S}`, `hand${S}`);
      local(shoulder, left); elbow.axis.copy(elbow.ta);
      // Draw the arms towards the ribs. Start from the current bend so a hand
      // already raised to a phone or a rifle comes down as the grip goes slack.
      const react = lead ? 0.21 : 0.33;
      const upper = elbow.a.wb.clone().sub(elbow.a.wa);
      const raised = angleAbout(up.clone().negate(), upper, across);
      const elbowBend = upper.angleTo(elbow.b.wb.clone().sub(elbow.b.wa));
      const arm = (lead ? -20 : -11) * RAD - clamp(raised, -1.2, 1.2) * 0.6;
      const forearm = (lead ? 80 : 48) * RAD - elbowBend;
      Object.assign(shoulder, brain ? { from: cramp, to: limp, ramp: 0.1, flex: cramp ? -14 * RAD : 0 } : { from: 0.3, to: 0.7, ramp: react, flex: arm });
      Object.assign(elbow, brain ? { from: cramp, to: limp, ramp: 0.1, flex: cramp ? 34 * RAD : 0 } : { from: 0.3, to: 0.75, ramp: react, flex: forearm });
      if (brain && elbowBend > 90 * RAD) Object.assign(elbow, { rest: 2, ramp: 0.4, flex: 48 * RAD - elbowBend });
      Object.assign(wrist, { from: 0, to: 0.3 });
    }
  }

  /** The body keeps moving as it did; the bullet adds only its real momentum where it struck. */
  private launch(velocity: Vec, impulse: Vec, zone: BodyZone, hit: Vec): void {
    // Nobody stands in perfect balance, and a hit costs what there was: the body tips somewhere, more often away from the shot
    const brain = zone === 'head' || zone === 'neck';
    const way = Math.atan2(impulse.x, impulse.z) + (Math.random() + Math.random() - 1) * Math.PI;
    const tip = brain ? 0.42 + Math.random() * 0.44 : 0.18 + Math.random() * 0.32;
    const sway = V(Math.sin(way) * tip, 0, Math.cos(way) * tip).multiplyScalar(clamp(1 - velocity.length() / 2, 0.2, 1));
    const feet = this.bodies.reduce((y, b) => Math.min(y, b.wa.y, b.wb.y), Infinity);
    for (const b of this.bodies) {
      // A swaying body moves most at the top; a planted foot not at all
      b.v.add(velocity).addScaledVector(sway, clamp((b.x.y - feet) / 1.2, 0, 1));
    }
    const struck: Record<BodyZone, string[]> = { head: ['head'], neck: ['head', 'chest'], chest: ['chest'], abdomen: ['belly'], pelvis: ['pelvis'], arm: ['upperL', 'upperR', 'foreL', 'foreR'], leg: ['thighL', 'thighR', 'calfL', 'calfR'] };
    const b = this.bodies.filter((x) => struck[zone].includes(x.name)).sort((x, y) => x.x.distanceToSquared(hit) - y.x.distanceToSquared(hit))[0];
    const push = impulse.clone();
    if (push.lengthSq() < 1e-8) return;
    // More than the round carries: at scope distance the true shove on a chest cannot be seen
    const trunk = zone === 'chest' || zone === 'abdomen' || zone === 'pelvis';
    push.setLength(clamp(push.length(), 2, 9) * (trunk ? 2.9 : 1));
    const speed = push.length() * b.im, most = trunk ? 2.6 : 2.2;
    if (speed > most) push.multiplyScalar(most / speed);
    b.v.addScaledVector(push, b.im);
    b.w.add(inertia(b, t1.copy(hit).sub(b.x).clampLength(0, 0.16).cross(push), t2)).clampLength(0, 9);
  }

  /** Every bone rides rigidly on its body, whatever the hierarchy of the skeleton looks like */
  private track(): void {
    const by = new Map(this.bodies.map((b) => [b.name, b]));
    const drive = (name: string, body: string, blend?: string) => {
      const bone = this.bones[name], b = by.get(body);
      if (bone && b) this.drives.push({ bone, body: b, p: wpos(bone, V()).sub(b.x0).applyQuaternion(b.inv0), q: b.inv0.clone().multiply(wquat(bone, Q())), blend: blend ? by.get(blend) : undefined });
    };
    drive('Pelvis', 'pelvis'); drive('Spine', 'belly', 'pelvis'); drive('Spine1', 'belly'); drive('Spine2', 'chest', 'belly'); drive('Neck', 'chest', 'head'); drive('Head', 'head');
    drive('L_Clavicle', 'chest'); drive('R_Clavicle', 'chest');
    for (const l of LIMBS) drive(l.bone, l.body);
    const p = by.get('pelvis')!;
    this.rootRest.copy(wpos(this.root, V())).sub(p.x0).applyQuaternion(p.inv0);
    this.rootTurn.copy(p.inv0).multiply(wquat(this.root, Q()));
  }

  /* ---------------------------------------------------------------- */
  /* Simulation                                                        */
  /* ---------------------------------------------------------------- */
  update(dt: number): void {
    if (this.settled) return;
    this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= STEP && !this.settled) {
      this.acc -= STEP;
      this.step();
    }
    this.apply();
  }

  /** Carry body poses and update the moving contact planes for the next solver step. */
  carry(by: Vec, walls?: THREE.Plane[], turn?: Quat): void {
    if (walls) this.walls = walls;
    for (const b of this.bodies) {
      if (turn) {
        b.x.applyQuaternion(turn);
        b.q.premultiply(turn);
        b.v.applyQuaternion(turn);
        b.w.applyQuaternion(turn);
      }
      b.x.add(by);
      for (const ball of b.balls) ball.age = 0;
    }
    // At rest update() no longer runs. Keep the sleeping pose rigid on its deck.
    if (this.settled) this.apply();
  }

  /** Lowest and highest point of the bones, for tests */
  bounds(): THREE.Box3 {
    const box = new THREE.Box3();
    for (const b of this.bodies) box.expandByPoint(this.world(b, b.a, V())).expandByPoint(this.world(b, b.b, V()));
    return box;
  }

  /** Greatest gap between two bodies that share a joint, for tests */
  gap(): number {
    return Math.max(...this.joints.map((j) => this.world(j.a, j.la, V()).distanceTo(this.world(j.b, j.lb, V()))));
  }

  private world(b: Body, p: Vec, out: Vec): Vec {
    return out.copy(p).applyQuaternion(b.q).add(b.x);
  }

  private step(): void {
    const { h } = this;
    this.time += h;
    // Lying down, soft tissue swallows what is left of the motion
    const lying = this.down < 0 ? 0 : this.time - this.down;
    const drag = 0.15 + 5 * smoothstep(lying, 0.7, 2.2) + 30 * smoothstep(lying, 3.2, 4.5) + 30 * smoothstep(this.time, 7, 9);
    for (const b of this.bodies) {
      const touching = b.balls.some((x) => x.contact);
      b.v.multiplyScalar(Math.max(0, 1 - drag * h));
      b.w.multiplyScalar(Math.max(0, 1 - (drag + (touching ? 3 : 0.2)) * h));
      b.v.y -= GRAVITY * h;
      b.px.copy(b.x);
      b.pq.copy(b.q);
      b.x.addScaledVector(b.v, h);
      turn(b.q, b.w, h);
    }
    for (const j of this.joints) this.muscle(j);
    for (const j of this.joints) this.limit(j);
    for (const j of this.joints) this.pin(j);
    for (const p of this.pairs) this.separate(p);
    for (const b of this.bodies) this.contacts(b);

    let fastest = 0;
    const asleep = smoothstep(this.quiet, 0.1, 0.8);
    for (const b of this.bodies) {
      if (asleep > 0) {
        b.x.lerp(b.px, asleep);
        b.q.slerp(b.pq, asleep);
      }
      b.v.subVectors(b.x, b.px).divideScalar(h);
      q1.copy(b.pq).conjugate().premultiply(b.q);
      b.w.set(q1.x, q1.y, q1.z).multiplyScalar((q1.w < 0 ? -2 : 2) / h);
      // A correction must never turn into a jump
      if (b.v.lengthSq() > 144) b.v.setLength(12);
      if (b.w.lengthSq() > 625) b.w.setLength(25);
    }
    for (const j of this.joints) this.damp(j);
    for (const b of this.bodies) {
      this.land(b);
      fastest = Math.max(fastest, b.v.length());
    }
    // The later it gets, the more readily it sleeps. Waking up needs a real push.
    const still = this.down < 0 ? 0 : 0.1 + 0.3 * smoothstep(lying, 1, 2.5);
    this.quiet = fastest < still ? this.quiet + h : Math.max(0, this.quiet - h);
    if (this.quiet > 0.85 || this.time > 12) this.settled = true;
  }

  /** Move two bodies so that a point on each comes closer along `d` by `amount` metres */
  private shift(a: Body, ra: Vec, b: Body, rb: Vec, d: Vec, amount: number): void {
    const na = t7.copy(ra).cross(d), nb = t8.copy(rb).cross(d);
    const ia = inertia(a, na, t9), wa = a.im + ia.dot(na);
    const wb = b.im + inertia(b, nb, t6).dot(nb);
    const l = amount / (wa + wb);
    a.x.addScaledVector(d, l * a.im);
    turn(a.q, t9, l);
    b.x.addScaledVector(d, -l * b.im);
    turn(b.q, t6, -l);
  }

  /** Turn `a` by its share of `by` (rotation vector) and `b` the opposite way. `stiffness` in Nm/rad */
  private twistApart(a: Body, b: Body, by: Vec, stiffness: number): void {
    const angle = by.length();
    if (angle < 1e-6) return;
    const n = t7.copy(by).divideScalar(angle);
    inertia(a, n, t8);
    inertia(b, n, t9);
    const l = angle / (n.dot(t8) + n.dot(t9) + 1 / (stiffness * this.h * this.h));
    turn(a.q, t8, l);
    turn(b.q, t9, -l);
  }

  private pin(j: Joint): void {
    const ra = t1.copy(j.la).applyQuaternion(j.a.q), rb = t2.copy(j.lb).applyQuaternion(j.b.q);
    const d = t3.copy(j.b.x).add(rb).sub(j.a.x).sub(ra), gap = d.length();
    if (gap > 1e-7) this.shift(j.a, ra, j.b, rb, d.divideScalar(gap), gap);
  }

  private muscle(j: Joint): void {
    const strength = j.k * (1 - smoothstep(this.time, j.from, j.to)) * this.scale ** 4;
    // On the ground, legs caught under the body slide out from there
    const k = Math.max(strength, this.brain && this.down >= 0 ? j.rest * (1 + 2 * smoothstep(this.time - this.down, 0, 0.7)) : j.rest);
    if (k < 0.05) return;
    q1.copy(j.a.q);
    // Once limp, only the tissue pulls gently back to the middle
    if (j.flex) {
      const release = j.straighten && this.down >= 0 ? smoothstep(this.time - this.down, 0, 0.5) : 0;
      q1.multiply(q2.setFromAxisAngle(j.axis, j.flex * smoothstep(this.time, 0.03, j.ramp) * (1 - release)));
    }
    if (j.flinch && this.time < 0.26) {
      const weight = smoothstep(this.time, 0.02, 0.1) * (1 - smoothstep(this.time, 0.1, 0.26));
      q1.multiply(q2.identity().slerp(j.flinch, weight));
    }
    q1.multiply(j.rel);
    // Rotation that takes the child from where it is to where the muscle wants it
    q1.multiply(q3.copy(j.b.q).conjugate());
    if (q1.w < 0) q1.set(-q1.x, -q1.y, -q1.z, -q1.w);
    const s = Math.hypot(q1.x, q1.y, q1.z);
    if (s < 1e-6) return;
    this.twistApart(j.a, j.b, t1.set(q1.x, q1.y, q1.z).multiplyScalar((-2 * Math.atan2(s, q1.w)) / s), k);
  }

  private limit(j: Joint): void {
    const ca = t1.copy(j.ca).applyQuaternion(j.a.q), ta = t2.copy(j.ta).applyQuaternion(j.a.q);
    const cb = t3.copy(j.cb).applyQuaternion(j.b.q), tb = t4.copy(j.tb).applyQuaternion(j.b.q);
    if (j.hinge) {
      this.twistApart(j.a, j.b, t5.copy(ta).cross(tb), 6000);
      const angle = angleAbout(ca, cb, ta), over = angle - clamp(angle, j.min, j.max);
      if (over) this.twistApart(j.a, j.b, t5.copy(ta).multiplyScalar(over), 2500);
      return;
    }
    const ease = 1 - smoothstep(this.time, 0, 0.9);
    const angle = ca.angleTo(cb), wide = j.cone + j.cone0 * ease;
    if (angle > wide) {
      t5.copy(ca).cross(cb);
      if (t5.lengthSq() > 1e-8) this.twistApart(j.a, j.b, t5.setLength(angle - wide), 2000);
    }
    if (angle > 2.9) return; // the twist has no meaning when the bone points backwards
    const twist = twistOf(ca, ta, cb, tb), most = j.twist + j.twist0 * ease, over = twist - clamp(twist, -most, most);
    if (over) this.twistApart(j.a, j.b, t5.copy(cb).multiplyScalar(clamp(over, -0.5, 0.5)), 900);
  }

  private separate(p: Pair): void {
    const { a, b } = p;
    // Far apart: nothing to do
    const reach = a.a.distanceTo(a.b) / 2 + b.a.distanceTo(b.b) / 2 + p.min;
    if (a.x.distanceToSquared(b.x) > reach * reach) return;
    this.world(a, a.a, a.wa); this.world(a, a.b, a.wb); this.world(b, b.a, b.wa); this.world(b, b.b, b.wb);
    closest(a.wa, a.wb, b.wa, b.wb, t1, t2);
    const d = t3.subVectors(t2, t1), gap = d.length();
    if (gap >= p.min || gap < 1e-5) return;
    // Slowly, so that crossed limbs slide apart
    this.shift(a, t1.sub(a.x), b, t2.sub(b.x), d.divideScalar(gap), Math.max(gap - p.min, -0.6 * this.h - 0.12 * (p.min - gap)));
  }

  private contacts(b: Body): void {
    const { h } = this;
    for (const ball of b.balls) {
      const r = t1.copy(ball.at).applyQuaternion(b.q), p = ball.now.copy(r).add(b.x);
      ball.contact = null;
      if (!ball.solidOnly) {
        // The ground is looked up less often while the ball is well above it
        if (--ball.age <= 0) {
          ball.ground = this.ground(p.x, p.z, p.y + 0.4);
          const near = p.y - ball.ground < 0.35;
          ball.age = near ? 3 : 12;
          if (near) this.slope(ball, p);
        }
        const depth = (p.y - ball.ground) * ball.normal.y - ball.r;
        if (depth < 0) this.touch(b, ball, r, ball.normal, -depth, h);
        for (const wall of this.walls) {
          const gap = wall.distanceToPoint(p) - ball.r - (b.name === 'head' ? 0.06 : 0.02) * this.scale; // hats and clothes need room
          if (gap < 0 && gap > -0.6) this.touch(b, ball, t1.copy(ball.at).applyQuaternion(b.q), wall.normal, -gap, h);
        }
      }
      for (const solid of this.solids) {
        if (ball.contact) this.world(b, ball.at, p);
        const overlap = solid.contact(p, ball.r, t5);
        if (overlap > 0) this.touch(b, ball, t1.copy(ball.at).applyQuaternion(b.q), t5, overlap, h, true);
      }
    }
  }

  private slope(ball: Ball, p: Vec): void {
    const e = 0.07, y = p.y + 0.4;
    const dx = this.ground(p.x + e, p.z, y) - this.ground(p.x - e, p.z, y), dz = this.ground(p.x, p.z + e, y) - this.ground(p.x, p.z - e, y);
    // A step is an edge, not a steep slope
    if (Math.abs(dx) > e * 2.4 || Math.abs(dz) > e * 2.4) ball.normal.set(0, 1, 0);
    else ball.normal.set(-dx, 2 * e, -dz).normalize();
  }

  /** Push a ball out of a surface and hold it by friction */
  private touch(b: Body, ball: Ball, r: Vec, n: Vec, depth: number, h: number, solid = false): void {
    // Speed of the point into the surface in this step; anything deeper than that is resolved gently
    const before = t2.copy(ball.at).applyQuaternion(b.pq).add(b.px), moved = t3.copy(r).add(b.x).sub(before);
    const into = moved.dot(n);
    // The correction and its velocity limit must use the same surface normal.
    if (!ball.contact) {
      ball.contact = solid ? (ball.solid ??= V()).copy(n) : n;
      ball.speed = into / h;
    }
    // A clip may start inside furniture. Don't accelerate a ball already on its way out.
    const push = Math.min(depth, solid ? Math.max(0, 0.5 * h - into) : Math.max(0, -into) + 0.5 * h);
    this.nudge(b, r, n, push);
    const slide = t3.addScaledVector(n, -into), length = slide.length();
    if (length > 1e-8) this.nudge(b, t1.copy(ball.at).applyQuaternion(b.q), slide.divideScalar(-length), Math.min(length, FRICTION * ball.grip * push));
  }

  private nudge(b: Body, r: Vec, d: Vec, amount: number): void {
    const n = t7.copy(r).cross(d), l = amount / (b.im + inertia(b, n, t8).dot(n));
    b.x.addScaledVector(d, l * b.im);
    turn(b.q, t8, l);
  }

  /** No bounce: what was pushed out of the ground must not fly up */
  private land(b: Body): void {
    for (const ball of b.balls) {
      const n = ball.contact;
      if (!n) continue;
      const r = t1.copy(ball.at).applyQuaternion(b.q);
      const speed = t2.copy(b.w).cross(r).add(b.v).dot(n), allowed = Math.max(0, ball.speed);
      if (speed > allowed) {
        const m = t3.copy(r).cross(n), l = (allowed - speed) / (b.im + inertia(b, m, t4).dot(m));
        b.v.addScaledVector(n, l * b.im);
        b.w.addScaledVector(t4, l);
      }
      const supported = n.y > 0.3 && (n === ball.solid || (n === ball.normal && b.x.y - ball.ground < 0.35 * this.scale));
      if (this.down < 0 && supported && (this.limb || b.name === 'pelvis' || b.name === 'chest' || b.name === 'belly')) {
        this.down = this.time;
        this.onImpact();
      }
    }
  }

  /** Joints are not oiled bearings: tissue brakes them */
  private damp(j: Joint): void {
    const d = t1.subVectors(j.b.w, j.a.w), speed = d.length();
    if (speed < 1e-5) return;
    d.divideScalar(speed);
    inertia(j.a, d, t2);
    inertia(j.b, d, t3);
    const w = d.dot(t2) + d.dot(t3), l = (speed * Math.min(0.9, j.damping * this.h * w)) / w;
    j.a.w.addScaledVector(t2, l);
    j.b.w.addScaledVector(t3, -l);
  }

  /* ---------------------------------------------------------------- */
  /* Skeleton                                                          */
  /* ---------------------------------------------------------------- */
  private lids: { bone: THREE.Bone; from: Vec; to: Vec }[] | null = null;
  private closeEyes(): void {
    this.lids ??= ['L', 'R'].flatMap((s) => {
      const bone = this.bones[`${s}EyeBlinkTop`];
      return bone ? [{ bone, from: bone.position.clone(), to: bone.position.clone().add(V(-0.0095, 0.0015, 0)) }] : [];
    });
    for (const l of this.lids) l.bone.position.lerpVectors(l.from, l.to, clamp((this.time - 0.25) / 0.3, 0, 1) * 0.85);
  }

  private place(bone: THREE.Object3D, p: Vec, q: Quat): void {
    const parent = bone.parent!;
    parent.updateWorldMatrix(true, false);
    m1.copy(parent.matrixWorld).invert();
    bone.position.copy(p).applyMatrix4(m1);
    bone.quaternion.copy(wquat(parent, q3).invert().multiply(q));
  }

  private apply(): void {
    const pelvis = this.bodies[0];
    if (!this.limb) this.place(this.root, t1.copy(this.rootRest).applyQuaternion(pelvis.q).add(pelvis.x), q1.copy(pelvis.q).multiply(this.rootTurn));
    for (const d of this.drives) {
      q1.copy(d.body.q).multiply(d.q);
      // Bones between two bodies share the bend, so that the spine curves instead of folding
      if (d.blend) q1.copy(half(d.body, d.blend)).multiply(d.body.q0).multiply(d.q);
      this.place(d.bone, t1.copy(d.p).applyQuaternion(d.body.q).add(d.body.x), q1);
    }
    if (!this.limb) this.closeEyes();
  }
}

const h1 = Q(), h2 = Q();
/** Rotation since the start, half-way between two bodies */
function half(a: Body, b: Body): Quat {
  h1.copy(a.q).multiply(a.inv0);
  h2.copy(b.q).multiply(b.inv0);
  return h1.slerp(h2, 0.5);
}

const n1 = V(), n2 = V();
/** Signed angle from `a` to `b` about `n` */
function angleAbout(a: Vec, b: Vec, n: Vec): number {
  return Math.atan2(n1.copy(a).cross(b).dot(n), a.dot(b) - a.dot(n) * b.dot(n));
}

const sw = Q();
/** Twist of the child about its own axis once the swing from `ca` to `cb` is taken out */
function twistOf(ca: Vec, ta: Vec, cb: Vec, tb: Vec): number {
  n2.copy(ta).applyQuaternion(sw.setFromUnitVectors(ca, cb));
  return angleAbout(n2, tb, cb);
}

const c1 = V(), c2 = V(), c3 = V();
/** Closest points of two segments */
function closest(p1: Vec, e1: Vec, p2: Vec, e2: Vec, out1: Vec, out2: Vec): void {
  const d1 = c1.subVectors(e1, p1), d2 = c2.subVectors(e2, p2), r = c3.subVectors(p1, p2);
  const a = d1.lengthSq() || 1e-9, e = d2.lengthSq() || 1e-9, f = d2.dot(r), c = d1.dot(r), b = d1.dot(d2), k = a * e - b * b;
  let s = k > 1e-9 ? clamp((b * f - c * e) / k, 0, 1) : 0.5;
  let t = (b * s + f) / e;
  if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
  out1.copy(p1).addScaledVector(d1, s);
  out2.copy(p2).addScaledVector(d2, t);
}
function nearest(a: Body, b: Body): number {
  const p = V(), q = V();
  closest(a.wa, a.wb, b.wa, b.wb, p, q);
  return p.distanceTo(q);
}
