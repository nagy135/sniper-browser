import * as THREE from 'three';
import type { BodyZone } from '../core/types';
import { basis, setWorldQuat, wpos, wquat, type BoneMap } from './rig';

const N = ['Pelvis', 'Spine2', 'Neck', 'Head', 'L_UpperArm', 'L_Forearm', 'L_Hand', 'R_UpperArm', 'R_Forearm', 'R_Hand', 'L_Thigh', 'L_Calf', 'L_Foot', 'R_Thigh', 'R_Calf', 'R_Foot', 'L_Toe0', 'R_Toe0'] as const;
const [PEL, CHE, NEC, HEA, LSH, LEL, LHA, RSH, REL, RHA, LHI, LKN, LFO, RHI, RKN, RFO, LTO, RTO] = N.map((_, i) => i);
const RADIUS = [0.115, 0.125, 0.07, 0.112, 0.075, 0.048, 0.035, 0.075, 0.048, 0.035, 0.095, 0.058, 0.055, 0.095, 0.058, 0.055, 0.03, 0.03];
const MASS = [6, 8, 2, 3, 3, 1.5, 1, 3, 1.5, 1, 4, 2.5, 1.5, 4, 2.5, 1.5, 0.8, 0.8];
const ZONE: Record<BodyZone, number[]> = { head: [HEA, NEC], neck: [NEC, HEA, CHE], chest: [CHE, LSH, RSH, NEC], abdomen: [CHE, PEL, LHI, RHI], pelvis: [PEL, LHI, RHI], arm: [LEL, LSH, CHE], leg: [LKN, LFO, LHI] };
interface Link { a: number; b: number; min: number; max: number; k: number; brace?: 'leg' | 'arm' | 'trunk' }
const LEGS = [[LHI, LKN, LFO, LTO, 1], [RHI, RKN, RFO, RTO, -1]] as const, ARMS = [[LSH, LEL, LHA], [RSH, REL, RHA]] as const;
const RAD = Math.PI / 180, { clamp, lerp, smoothstep } = THREE.MathUtils;
const HEAD_UP = 0.1; // particle sits in the middle of the skull
const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const d = V(), e = V(), f = V(), g = V(), up = V(), side = V(), fw = V(), u = V(), w = V(), n = V(), qa = Q(), qb = Q(), qc = Q();
const STEP = 1 / 120;

/**
 * Position-based ragdoll seeded from the animated pose. Collides with the ground height function and with the wall planes given at the start.
 * Phases: the knees give way under a trunk that still holds itself, the body topples along the shot, and once the
 * trunk is down the joints relax towards nearly straight while the weight sinks to the floor, so it always ends lying flat.
 * Angular limits (hip, knee, spine twist) are enforced in the solver, not only as distances.
 */
export class Ragdoll {
  p: THREE.Vector3[]; private last: THREE.Vector3[]; private shown: THREE.Vector3[]; private o: THREE.Vector3[]; private links: Link[] = [];
  private rest = new Map<string, THREE.Quaternion>(); private f0: Record<string, THREE.Quaternion> = {}; private p0: THREE.Vector3[];
  private acc = 0; private time = 0; private calm = 0; settled = false; private impacted = false; private down = -1; private flat = 0; private rested = 0; private topple = V();
  private hip0 = [0, 0]; private hipEnd = [0, 0]; private kneeEnd = [0, 0]; private elbow: THREE.Vector3[] = []; private elbowOff = [0, 0]; private elbowTurn = [0, 0];
  constructor(private bones: BoneMap, private root: THREE.Bone, private scale: number, velocity: THREE.Vector3, impulse: THREE.Vector3, zone: BodyZone, hit: THREE.Vector3, private ground: (x: number, z: number, y: number) => number, private onImpact: () => void, private dress = false, private walls: THREE.Plane[] = []) {
    this.p = N.map((n) => wpos(bones[n], V()));
    const crown = V().setFromMatrixColumn(bones.Head.matrixWorld, 0).normalize(); this.p[HEA].addScaledVector(crown, HEAD_UP * scale);
    for (const [name, b] of Object.entries(bones)) this.rest.set(name, wquat(b, Q()));
    // One leg ends almost straight, the other loosely bent: nobody lands symmetrically
    const loose = Math.random() < 0.5 ? 0 : 1; for (const i of [0, 1]) { this.hipEnd[i] = (i === loose ? 22 + Math.random() * 20 : 8 + Math.random() * 8) * RAD; this.kneeEnd[i] = (i === loose ? 35 + Math.random() * 35 : 8 + Math.random() * 14) * RAD; }
    if (dress) { this.hipEnd = [7 * RAD, 10 * RAD]; this.kneeEnd = [14 * RAD, 20 * RAD]; } // skirts: legs stay together
    this.axes(); LEGS.forEach(([h, k], i) => { d.subVectors(this.p[k], this.p[h]).normalize(); this.hip0[i] = Math.atan2(d.dot(fw), -d.dot(up)); });
    // Elbow axis: from the bend in the pose, or from the bone when the arm is straight
    ARMS.forEach(([a, b, c], i) => { u.subVectors(this.p[b], this.p[a]).normalize(); w.subVectors(this.p[c], this.p[b]).normalize(); n.crossVectors(u, w); if (n.length() < 0.12) { n.setFromMatrixColumn(bones[i ? 'R_Forearm' : 'L_Forearm'].matrixWorld, 2); if (n.dot(side) > 0) n.negate(); } this.elbow.push(n.clone().normalize()); });
    this.frames(this.f0); this.p0 = this.p.map((x) => x.clone()); this.last = this.p.map((x) => x.clone()); this.shown = this.p.map((x) => x.clone());
    const L = (a: number, b: number, lo = 1, hi = 1, k = 1, brace?: Link['brace']) => { const D = this.p[a].distanceTo(this.p[b]); this.links.push({ a, b, min: D * lo, max: D * hi, k, brace }); };
    const abs = (a: number, b: number, min: number, max: number, k = 0.6) => this.links.push({ a, b, min: min * scale, max: max * scale, k });
    // Torso: two rigid triangles joined by a spine that bends a little
    L(PEL, LHI); L(PEL, RHI); L(LHI, RHI); L(CHE, NEC); L(CHE, LSH); L(CHE, RSH); L(LSH, RSH); L(NEC, LSH); L(NEC, RSH);
    L(PEL, CHE, 0.97, 1.0); L(LHI, CHE, 0.93, 1.06, 0.7); L(RHI, CHE, 0.93, 1.06, 0.7); L(LSH, LHI, 0.84, 1.1, 0.6); L(RSH, RHI, 0.84, 1.1, 0.6); L(PEL, NEC, 0.965, 1.01, 0.8);
    L(NEC, HEA); abs(HEA, LSH, 0.17, 0.33); abs(HEA, RSH, 0.17, 0.33); { const D = this.p[CHE].distanceTo(this.p[NEC]) + this.p[NEC].distanceTo(this.p[HEA]); this.links.push({ a: HEA, b: CHE, min: D * 0.9, max: D, k: 0.3 }); }
    for (const [s, l, h] of [[LSH, LEL, LHA], [RSH, REL, RHA]]) { L(s, l); L(l, h); this.links.push({ a: s, b: h, min: 0.2 * scale, max: (this.p[s].distanceTo(this.p[l]) + this.p[l].distanceTo(this.p[h])) * 0.999, k: 0.6 }); abs(l, CHE, 0.2, 0.6); abs(h, PEL, 0.16, 2); abs(h, CHE, 0.17, 2); }
    for (const [h, k, a, t2] of [[LHI, LKN, LFO, LTO], [RHI, RKN, RFO, RTO]]) { L(h, k); L(k, a); L(a, t2); abs(h, a, 0.3, 0.84); const kt = this.p[k].distanceTo(this.p[t2]) / scale; abs(k, t2, Math.max(0.36, kt - 0.05), kt + 0.09, 0.7); }
    abs(LKN, RKN, 0.12, 0.62); abs(LFO, RFO, 0.11, 0.85); abs(LEL, REL, 0.22, 2);
    // Muscle tone that fades out: the legs go first, the trunk holds until the body is on its way down
    const tone = (kind: Link['brace'], ...pairs: number[][]) => { for (const [a, b] of pairs) L(a, b, 0.985, 1.015, kind === 'trunk' ? 0.35 : 0.5, kind); };
    tone('leg', [LHI, LFO], [RHI, RFO], [PEL, LFO], [PEL, RFO]); tone('arm', [LSH, LHA], [RSH, RHA], [LHA, PEL], [RHA, PEL]); tone('trunk', [HEA, PEL], [HEA, CHE]);
    // Seed velocities: motion of the actor plus a push that decays with distance from the hit
    const push = impulse.clone(); const mag = clamp(push.length(), 0.5, 2.6); if (push.lengthSq() < 1e-6) push.set(0, 0, 1); push.normalize(); push.y *= 0.25; this.topple.set(push.x, 0, push.z).normalize();
    const near = ZONE[zone];
    this.o = this.p.map((x, i) => {
      const w = 0.42 + 0.4 * Math.exp(-x.distanceToSquared(hit) / 0.09); const v = velocity.clone().multiplyScalar(0.9).addScaledVector(push, mag * w * (near.includes(i) ? 1 : 0.55) * (i >= LHI && zone !== 'leg' ? 0.25 : 1));
      v.x += (Math.random() - 0.5) * 0.12; v.z += (Math.random() - 0.5) * 0.12;
      return x.clone().addScaledVector(v, -STEP);
    });
  }

  update(dt: number): void {
    if (this.settled) return;
    this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= STEP) { this.acc -= STEP; this.p.forEach((x, i) => this.last[i].copy(x)); this.step(); }
    // Draw between the last two steps: the kill cam runs slower than the solver, whole steps would stutter
    const real = this.p, k = this.settled ? 1 : this.acc / STEP; this.shown.forEach((x, i) => x.lerpVectors(this.last[i], real[i], k)); this.p = this.shown; this.apply(); this.p = real;
  }

  /** Trunk axes from the particles: up along the spine, side towards the left hip, fw out of the belly. */
  private axes(): void { const p = this.p; up.subVectors(p[CHE], p[PEL]).normalize(); side.subVectors(p[LHI], p[RHI]); side.addScaledVector(up, -side.dot(up)).normalize(); fw.crossVectors(side, up); }
  private floor(i: number): number { const x = this.p[i]; return this.ground(x.x, x.z, x.y + 0.4) + RADIUS[i] * this.scale; }

  private step(): void {
    this.time += STEP; const p = this.p, o = this.o, t = this.time; const fade = (s: number) => Math.max(0, 1 - t / s) ** 2; const tone = { leg: fade(0.3), arm: fade(0.5), trunk: this.down < 0 ? 1 - smoothstep(t, 0.5, 1.4) * 0.8 : 0.2 * fade(3) };
    // Lying down: once the trunk is low (or it takes too long) everything sinks and straightens
    const high = Math.max(p[PEL].y - this.floor(PEL), p[CHE].y - this.floor(CHE)); if (this.down < 0 && (high < 0.12 * this.scale || t > 1.45)) this.down = t;
    const s = this.flat = this.down < 0 ? 0 : smoothstep(t - this.down, 0.05, 1.0); const late = this.down < 0 ? 0 : smoothstep(t - this.down, 0.8, 1.7);
    const damp = 0.9975 - 0.02 * s - 0.09 * late, lean = this.down < 0 && t > 0.12 ? 1.6 * STEP * STEP : 0;
    for (let i = 0; i < p.length; i++) {
      d.subVectors(p[i], o[i]).multiplyScalar(damp); if (d.length() > 0.12) d.setLength(0.12); o[i].copy(p[i]); p[i].add(d); p[i].y -= 9.81 * STEP * STEP;
      if (lean && (i === CHE || i === NEC || i === HEA || i === LSH || i === RSH)) p[i].addScaledVector(this.topple, lean);
      if (s > 0 && i !== LHI && i !== RHI && i !== LSH && i !== RSH && i !== LTO && i !== RTO) { const h = p[i].y - this.floor(i); if (h > 0) { const c = Math.min(h, 0.75 * s * STEP); p[i].y -= c; o[i].y -= c; } }
    }
    for (let it = 0; it < 10; it++) {
      for (const l of this.links) {
        const k = l.brace ? l.k * tone[l.brace] : l.k; if (k <= 0.001) continue;
        d.subVectors(p[l.b], p[l.a]); const D = d.length() || 1e-5, T = D < l.min ? l.min : D > l.max ? l.max : D; if (T === D) continue;
        const wa = 1 / MASS[l.a], wb = 1 / MASS[l.b]; d.multiplyScalar(((D - T) / D / (wa + wb)) * k); p[l.a].addScaledVector(d, wa); p[l.b].addScaledVector(d, -wb);
      }
      this.joints();
      for (let i = 0; i < p.length; i++) { const y = this.floor(i); if (p[i].y < y) p[i].y = y; }
      for (const wall of this.walls) for (let i = 0; i < p.length; i++) { const gap = wall.distanceToPoint(p[i]) - (RADIUS[i] + (i === HEA ? 0.16 : i === NEC || i === CHE ? 0.08 : 0.02)) * this.scale; if (gap < 0) p[i].addScaledVector(wall.normal, Math.min(-gap, 0.006)); } // hats and shoulders need room
    }
    if (this.down >= 0 && (t - this.down > 2.1 || p.every((x, i) => i === LTO || i === RTO || x.y - this.floor(i) < (i >= LSH && i <= RHA || i === LHI || i === RHI ? 0.22 : 0.09) * this.scale))) this.rested += STEP;
    const hold = Math.min(smoothstep(t - this.down, 1.2, 2), smoothstep(this.rested, 0.3, 1)); let move = 0; // comes to a complete rest, no creeping
    for (let i = 0; i < p.length; i++) {
      if (p[i].y <= this.floor(i) + 0.004) { // friction, and no bounce
        if (!this.impacted && (i === PEL || i === CHE)) { this.impacted = true; this.onImpact(); }
        const foot = i === LTO || i === RTO || i === LFO || i === RFO; const mu = lerp(foot ? (t < 0.6 ? 0.45 : 0.2) : 0.24, foot || i === LKN || i === RKN ? 0.08 : 0.16, s * (1 - late)); o[i].x += (p[i].x - o[i].x) * mu; o[i].z += (p[i].z - o[i].z) * mu; if (o[i].y > p[i].y) o[i].y = p[i].y;
      }
      if (hold) p[i].lerp(o[i], hold); move = Math.max(move, p[i].distanceTo(o[i]));
    }
    this.calm = move < 0.0004 ? this.calm + STEP : 0; if (hold > 0 && (this.calm > 0.2 || hold === 1)) this.settled = true;
  }

  /** Move particles by the given offsets without adding momentum: the rest of the pair takes the opposite share. */
  private push(a: number, by: THREE.Vector3, amount: number, against: number): void { const wa = 1 / MASS[a], wb = 1 / MASS[against], k = amount / (wa + wb); this.p[a].addScaledVector(by, k * wa); this.p[against].addScaledVector(by, -k * wb); }

  /** Angular limits: hip flexion and extension, one-way knees and elbows, spine twist, arms outside the trunk. */
  private joints(): void {
    const p = this.p, t = this.time, s = this.flat, S = this.scale; const fold = (this.dress ? 34 : 48) * RAD, soft = 0.08 + 0.42 * smoothstep(t, 0, 0.35);
    this.axes();
    // Twist between hips and shoulders
    e.subVectors(p[LSH], p[RSH]); const wide = e.length(); e.addScaledVector(up, -e.dot(up)).normalize(); const twist = Math.atan2(-e.dot(fw), e.dot(side)), lim = lerp(26, 14, s) * RAD;
    if (Math.abs(twist) > lim) {
      const over = clamp(twist - Math.sign(twist) * lim, -0.5, 0.5) * soft; f.crossVectors(up, e); g.crossVectors(up, side); const hips = p[LHI].distanceTo(p[RHI]);
      p[LSH].addScaledVector(f, -over * wide * 0.25); p[RSH].addScaledVector(f, over * wide * 0.25); p[LHI].addScaledVector(g, over * hips * 0.3); p[RHI].addScaledVector(g, -over * hips * 0.3); this.axes();
    }
    LEGS.forEach(([h, k, a, , sgn], i) => {
      // Hip: flexion shrinks from the seeded pose to about 48 degrees while falling and to a relaxed angle at rest
      u.subVectors(p[k], p[h]); const thigh = u.length(); u.divideScalar(thigh); const flex = Math.atan2(u.dot(fw), -u.dot(up));
      const most = lerp(lerp(Math.min(Math.max(this.hip0[i], fold), 105 * RAD), fold, smoothstep(t, 0.2, 1)), this.hipEnd[i], s), least = -lerp(18, 8, s) * RAD; const goal = clamp(flex, least, most);
      if (goal !== flex) { const over = clamp(flex - goal, -0.6, 0.6) * soft; w.crossVectors(side, u); this.push(k, w, over * thigh, h); this.push(CHE, fw, -over * 0.35 * p[CHE].distanceTo(p[PEL]), PEL); }
      // Thighs neither spread nor cross far
      const out = u.dot(side) * sgn, far = this.dress ? 0.12 : lerp(0.62, 0.5, s); const c = out > far ? far - out : out < -0.12 ? -0.12 - out : 0; if (c) this.push(k, side, c * sgn * thigh * 0.5, h);
      // Knee: one way, forwards or turned outwards, never inwards
      d.addVectors(p[h], p[a]).multiplyScalar(0.5); d.subVectors(p[k], d); const x = d.dot(fw), y = d.dot(side) * sgn;
      const slip = x < 0.012 ? 0.012 - x : 0; if (slip) { p[k].addScaledVector(fw, slip * 0.35); p[h].addScaledVector(fw, -slip * 0.14); p[a].addScaledVector(fw, -slip * 0.21); }
      const inw = Math.max(0, -y - Math.max(0, x) * 0.4); if (inw) { p[k].addScaledVector(side, inw * 0.35 * sgn); p[a].addScaledVector(side, -inw * 0.35 * sgn); }
      const calf = p[k].distanceTo(p[a]), bend = lerp(135 * RAD, this.kneeEnd[i], s), near = Math.sqrt(thigh * thigh + calf * calf + 2 * thigh * calf * Math.cos(bend)); w.subVectors(p[a], p[h]); const D = w.length(); if (D < near && D > 1e-4) this.push(a, w.divideScalar(D), (near - D) * 0.4, h);
    });
    ARMS.forEach(([a, b, c], i) => {
      if (this.elbowOff[i] > 0) { // bent against its axis: swing the elbow through to the other side
        d.addVectors(p[a], p[c]).multiplyScalar(0.5).sub(p[b]); const D = d.length() || 1; d.multiplyScalar(((D + 0.012 * S) / D) * 0.22 * this.elbowOff[i] * (1 - s * 0.7)); p[b].addScaledVector(d, 1.2); p[c].addScaledVector(d, -0.8); p[a].addScaledVector(d, -0.3);
        if (s > 0.4) { w.subVectors(p[c], p[a]); const l = w.length() || 1, T = (p[a].distanceTo(p[b]) + p[b].distanceTo(p[c])) * 0.9985; if (l < T) this.push(c, w.divideScalar(l), (T - l) * 0.6, a); } // pinned by the body: straighten it instead
      }
      for (const j of [b, c]) { d.subVectors(p[j], p[PEL]); const y = clamp(d.dot(up), -0.05, p[CHE].distanceTo(p[PEL])); d.addScaledVector(up, -y); const D = d.length(), T = (j === b ? 0.17 : 0.165) * S; if (D < T && D > 1e-4) this.push(j, d.divideScalar(D), (T - D) * 0.3, y > 0.2 ? CHE : PEL); }
    });
  }

  private frames(out: Record<string, THREE.Quaternion>): Record<string, THREE.Quaternion> {
    const p = this.p; const hipSide = V().subVectors(p[LHI], p[RHI]).normalize(), sideC = V().subVectors(p[LSH], p[RSH]); const fr = (x: THREE.Vector3, y: THREE.Vector3) => basis(x, y, Q());
    out.pel = fr(d.subVectors(p[CHE], p[PEL]), hipSide); out.che = fr(d.subVectors(p[NEC], p[PEL]), sideC); out.head = fr(d.subVectors(p[HEA], p[NEC]), sideC);
    // Legs turn about their length so that the knee always bends about its own axis
    LEGS.forEach(([h, k, a], i) => { const S = i ? 'R' : 'L'; u.subVectors(p[k], p[h]).normalize(); w.subVectors(p[a], p[k]).normalize(); const pole = V().crossVectors(u, w); if (pole.dot(hipSide) < 0) pole.addScaledVector(hipSide, -pole.dot(hipSide)); pole.addScaledVector(hipSide, 0.22); out[`${S}_Thigh`] = fr(u, pole); out[`${S}_Calf`] = fr(w, pole); });
    return out;
  }

  private lids: { bone: THREE.Bone; from: THREE.Vector3; to: THREE.Vector3 }[] | null = null;
  private closeEyes(): void {
    this.lids ??= ['L', 'R'].flatMap((s) => { const bone = this.bones[`${s}EyeBlinkTop`]; if (!bone) return []; const from = bone.position.clone(); return [{ bone, from, to: from.clone().add(V().set(-0.0095, 0.0015, 0)) }]; });
    const k = Math.min(1, Math.max(0, (this.time - 0.25) / 0.3)); for (const l of this.lids) l.bone.position.lerpVectors(l.from, l.to, k * 0.85);
  }

  private apply(): void {
    const b = this.bones, f1 = this.frames({}); const inv = this.root.parent!; inv.updateWorldMatrix(true, false);
    const delta = (k: string) => qa.copy(f1[k]).multiply(qb.copy(this.f0[k]).invert()).clone();
    const dPel = delta('pel'), dChe = delta('che'), dHead = delta('head');
    this.root.position.copy(inv.worldToLocal(d.copy(this.p[PEL])));
    const rot = (name: string, r: THREE.Quaternion) => { const bone = b[name]; if (bone) setWorldQuat(bone, qc.copy(r).multiply(this.rest.get(name)!)); };
    setWorldQuat(this.root, qc.copy(dPel).multiply(this.rest.get('Root')!)); rot('Pelvis', dPel);
    rot('Spine', dPel.clone().slerp(dChe, 0.33)); rot('Spine1', dPel.clone().slerp(dChe, 0.66)); rot('Spine2', dChe); rot('Neck', dChe.clone().slerp(dHead, 0.5)); rot('Head', dHead); this.closeEyes(); rot('L_Clavicle', dChe); rot('R_Clavicle', dChe);
    const swing = (name: string, base: THREE.Quaternion, i: number, j: number): THREE.Quaternion => {
      e.subVectors(this.p0[j], this.p0[i]).normalize().applyQuaternion(base); f.subVectors(this.p[j], this.p[i]).normalize(); const r = Q().setFromUnitVectors(e, f).multiply(base); rot(name, r); return r;
    };
    ARMS.forEach(([sh, el, ha], i) => {
      const S = i ? 'R' : 'L', up1 = swing(`${S}_UpperArm`, dChe, sh, el); u.subVectors(this.p[el], this.p[sh]).normalize(); w.subVectors(this.p[ha], this.p[el]).normalize(); n.crossVectors(u, w); const bend = n.length();
      // Turn the upper arm about its length until the elbow bends about its own axis
      d.copy(this.elbow[i]).applyQuaternion(up1); d.addScaledVector(u, -d.dot(u)).normalize(); const ang = bend > 1e-3 ? Math.atan2(e.crossVectors(d, n.divideScalar(bend)).dot(u), d.dot(n)) : 0, want = clamp(ang, -1.5, 1.5) * smoothstep(bend, 0.05, 0.35);
      const turn = this.elbowTurn[i] += clamp(want - this.elbowTurn[i], -0.12, 0.12); this.elbowOff[i] = smoothstep(Math.abs(ang), 1.45, 2.0) * smoothstep(bend, 0.08, 0.2); up1.premultiply(qa.setFromAxisAngle(u, turn)); rot(`${S}_UpperArm`, up1); rot(`${S}_Hand`, swing(`${S}_Forearm`, up1, el, ha));
    });
    for (const s of ['L', 'R'] as const) { rot(`${s}_Thigh`, delta(`${s}_Thigh`)); const c = delta(`${s}_Calf`); rot(`${s}_Calf`, c); const L = s === 'L'; swing(`${s}_Foot`, c, L ? LFO : RFO, L ? LTO : RTO); }
  }
}
