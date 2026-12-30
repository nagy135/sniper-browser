import * as THREE from 'three';
import type { BodyZone } from '../core/types';
import { basis, setWorldQuat, wpos, wquat, type BoneMap } from './rig';

const N = ['Pelvis', 'Spine2', 'Neck', 'Head', 'L_UpperArm', 'L_Forearm', 'L_Hand', 'R_UpperArm', 'R_Forearm', 'R_Hand', 'L_Thigh', 'L_Calf', 'L_Foot', 'R_Thigh', 'R_Calf', 'R_Foot', 'L_Toe0', 'R_Toe0'] as const;
const [PEL, CHE, NEC, HEA, LSH, LEL, LHA, RSH, REL, RHA, LHI, LKN, LFO, RHI, RKN, RFO, LTO, RTO] = N.map((_, i) => i);
const RADIUS = [0.115, 0.125, 0.07, 0.112, 0.075, 0.048, 0.035, 0.075, 0.048, 0.035, 0.095, 0.058, 0.055, 0.095, 0.058, 0.055, 0.03, 0.03];
const MASS = [6, 8, 2, 3, 3, 1.5, 1, 3, 1.5, 1, 4, 2.5, 1.5, 4, 2.5, 1.5, 0.8, 0.8];
const ZONE: Record<BodyZone, number[]> = { head: [HEA, NEC], neck: [NEC, HEA, CHE], chest: [CHE, LSH, RSH, NEC], abdomen: [CHE, PEL, LHI, RHI], pelvis: [PEL, LHI, RHI], arm: [LEL, LSH, CHE], leg: [LKN, LFO, LHI] };
interface Link { a: number; b: number; min: number; max: number; k: number; brace?: boolean }
const HEAD_UP = 0.1; // particle sits in the middle of the skull
const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const d = V(), e = V(), f = V(), g = V(), qa = Q(), qb = Q(), qc = Q();
const STEP = 1 / 120;

/** Position-based ragdoll seeded from the animated pose. Only the ground height function is collided with. */
export class Ragdoll {
  readonly p: THREE.Vector3[]; private o: THREE.Vector3[]; private links: Link[] = [];
  private rest = new Map<string, THREE.Quaternion>(); private f0: Record<string, THREE.Quaternion> = {}; private p0: THREE.Vector3[];
  private acc = 0; private time = 0; private calm = 0; settled = false; private impacted = false;
  constructor(private bones: BoneMap, private root: THREE.Bone, private scale: number, velocity: THREE.Vector3, impulse: THREE.Vector3, zone: BodyZone, hit: THREE.Vector3, private ground: (x: number, z: number, y: number) => number, private onImpact: () => void) {
    this.p = N.map((n) => wpos(bones[n], V()));
    const up = V().setFromMatrixColumn(bones.Head.matrixWorld, 0).normalize(); this.p[HEA].addScaledVector(up, HEAD_UP * scale);
    for (const [name, b] of Object.entries(bones)) this.rest.set(name, wquat(b, Q()));
    this.frames(this.f0); this.p0 = this.p.map((x) => x.clone());
    const L = (a: number, b: number, lo = 1, hi = 1, k = 1, brace = false) => { const D = this.p[a].distanceTo(this.p[b]); this.links.push({ a, b, min: D * lo, max: D * hi, k, brace }); };
    const abs = (a: number, b: number, min: number, max: number, k = 0.6) => this.links.push({ a, b, min: min * scale, max: max * scale, k });
    // Torso: two rigid triangles joined by a spine that bends a little
    L(PEL, LHI); L(PEL, RHI); L(LHI, RHI); L(CHE, NEC); L(CHE, LSH); L(CHE, RSH); L(LSH, RSH); L(NEC, LSH); L(NEC, RSH);
    L(PEL, CHE, 0.94, 1.0); L(LHI, CHE, 0.84, 1.1, 0.7); L(RHI, CHE, 0.84, 1.1, 0.7); L(LSH, LHI, 0.78, 1.12, 0.6); L(RSH, RHI, 0.78, 1.12, 0.6); L(LSH, RHI, 0.82, 1.12, 0.6); L(RSH, LHI, 0.82, 1.12, 0.6); L(PEL, NEC, 0.86, 1.02, 0.6);
    L(NEC, HEA); abs(HEA, LSH, 0.17, 0.33); abs(HEA, RSH, 0.17, 0.33); abs(HEA, CHE, 0.25, 0.42);
    for (const [s, l, h] of [[LSH, LEL, LHA], [RSH, REL, RHA]]) { L(s, l); L(l, h); abs(s, h, 0.2, 0.545); abs(l, CHE, 0.2, 0.6); abs(h, PEL, 0.16, 2); abs(h, CHE, 0.17, 2); }
    for (const [h, k, a, t2] of [[LHI, LKN, LFO, LTO], [RHI, RKN, RFO, RTO]]) { L(h, k); L(k, a); L(a, t2); abs(h, a, 0.3, 0.84); abs(k, CHE, 0.32, 2); const kt = this.p[k].distanceTo(this.p[t2]) / scale; abs(k, t2, Math.max(0.36, kt - 0.05), kt + 0.09, 0.7); }
    abs(LKN, RKN, 0.12, 0.62); abs(LFO, RFO, 0.11, 0.85); abs(LEL, REL, 0.22, 2);
    // Muscle tone that fades out, so the body folds instead of dropping like a rope
    for (const [a, b] of [[LHI, LFO], [RHI, RFO], [PEL, LFO], [PEL, RFO], [LSH, LHA], [RSH, RHA], [LHA, PEL], [RHA, PEL], [HEA, PEL], [CHE, LKN], [CHE, RKN]]) L(a, b, 0.985, 1.015, 0.5, true);
    // Seed velocities: motion of the actor plus a push that decays with distance from the hit
    const push = impulse.clone(); const mag = THREE.MathUtils.clamp(push.length(), 0.5, 3.2); if (push.lengthSq() < 1e-6) push.set(0, 0, 1); push.normalize(); push.y *= 0.25;
    const near = ZONE[zone];
    this.o = this.p.map((x, i) => {
      const w = 0.28 + 0.72 * Math.exp(-x.distanceToSquared(hit) / 0.09); const v = velocity.clone().multiplyScalar(0.9).addScaledVector(push, mag * w * (near.includes(i) ? 1 : 0.55) * (i >= LHI && zone !== 'leg' ? 0.25 : 1));
      v.x += (Math.random() - 0.5) * 0.12; v.z += (Math.random() - 0.5) * 0.12;
      return x.clone().addScaledVector(v, -STEP);
    });
  }

  update(dt: number): void {
    if (this.settled) return;
    this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= STEP) { this.acc -= STEP; this.step(); }
    this.apply();
  }

  private step(): void {
    this.time += STEP; const p = this.p, o = this.o; const tone = Math.max(0, 1 - this.time / 0.42) ** 2; const damp = this.time > 1.6 ? 0.985 : 0.9975;
    for (let i = 0; i < p.length; i++) { d.subVectors(p[i], o[i]).multiplyScalar(damp); if (d.length() > 0.12) d.setLength(0.12); o[i].copy(p[i]); p[i].add(d); p[i].y -= 9.81 * STEP * STEP; }
    for (let it = 0; it < 10; it++) {
      for (const l of this.links) {
        const k = l.brace ? l.k * tone : l.k; if (k <= 0.001) continue;
        d.subVectors(p[l.b], p[l.a]); const D = d.length() || 1e-5, T = D < l.min ? l.min : D > l.max ? l.max : D; if (T === D) continue;
        const wa = 1 / MASS[l.a], wb = 1 / MASS[l.b]; d.multiplyScalar(((D - T) / D / (wa + wb)) * k); p[l.a].addScaledVector(d, wa); p[l.b].addScaledVector(d, -wb);
      }
      this.hinges();
      for (let i = 0; i < p.length; i++) { const r = RADIUS[i] * this.scale, y = this.ground(p[i].x, p[i].z, p[i].y + 0.4) + r; if (p[i].y < y) p[i].y = y; }
    }
    let move = 0;
    for (let i = 0; i < p.length; i++) {
      const y = this.ground(p[i].x, p[i].z, p[i].y + 0.4) + RADIUS[i] * this.scale;
      if (p[i].y <= y + 0.004) { // friction, and no bounce
        if (!this.impacted && (i === PEL || i === CHE)) { this.impacted = true; this.onImpact(); }
        const mu = i === LTO || i === RTO || i === LFO || i === RFO ? (this.time < 0.5 ? 0.35 : 0.2) : 0.24; o[i].x += (p[i].x - o[i].x) * mu; o[i].z += (p[i].z - o[i].z) * mu; if (o[i].y > p[i].y) o[i].y = p[i].y;
      }
      move = Math.max(move, p[i].distanceTo(o[i]));
    }
    this.calm = move < 0.0007 ? this.calm + STEP : 0; if (this.time > 1.2 && (this.calm > 0.25 || this.time > 7)) this.settled = true;
  }

  /** Knees bend forwards, elbows backwards. */
  private hinges(): void {
    const p = this.p; e.subVectors(p[LHI], p[RHI]); f.subVectors(p[CHE], p[PEL]); const fw = g.crossVectors(e, f).normalize();
    for (const [h, k, a, s] of [[LHI, LKN, LFO, 1], [RHI, RKN, RFO, 1]]) {
      // forward for the knee, tilted along with the thigh
      d.addVectors(p[h], p[a]).multiplyScalar(0.5).sub(p[k]).negate(); const x = d.dot(fw) * s; if (x < 0.012) { const c = (0.012 - x) * 0.35; p[k].addScaledVector(fw, c * s); p[h].addScaledVector(fw, -c * 0.4 * s); p[a].addScaledVector(fw, -c * 0.6 * s); }
    }
  }

  private frames(out: Record<string, THREE.Quaternion>): Record<string, THREE.Quaternion> {
    const p = this.p; const side = V().subVectors(p[LHI], p[RHI]), sideC = V().subVectors(p[LSH], p[RSH]); const fr = (x: THREE.Vector3, y: THREE.Vector3) => basis(x, y, Q());
    out.pel = fr(d.subVectors(p[CHE], p[PEL]), side); out.che = fr(d.subVectors(p[NEC], p[PEL]), sideC); out.head = fr(d.subVectors(p[HEA], p[NEC]), sideC);
    const limb = (n: string, a: number, b: number, pole: THREE.Vector3) => { out[n] = fr(d.subVectors(p[b], p[a]), pole); };
    limb('L_Thigh', LHI, LKN, side); limb('R_Thigh', RHI, RKN, side); limb('L_Calf', LKN, LFO, side); limb('R_Calf', RKN, RFO, side);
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
    const lu = swing('L_UpperArm', dChe, LSH, LEL), ll = swing('L_Forearm', lu, LEL, LHA); rot('L_Hand', ll);
    const ru = swing('R_UpperArm', dChe, RSH, REL), rl = swing('R_Forearm', ru, REL, RHA); rot('R_Hand', rl);
    for (const s of ['L', 'R'] as const) { rot(`${s}_Thigh`, delta(`${s}_Thigh`)); const c = delta(`${s}_Calf`); rot(`${s}_Calf`, c); const L = s === 'L'; swing(`${s}_Foot`, c, L ? LFO : RFO, L ? LTO : RTO); }
  }
}
