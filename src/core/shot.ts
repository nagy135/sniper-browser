import * as THREE from 'three';
import type { Ballistics, Bullet, WindFn } from './ballistics';
import type { CollisionWorld } from './collision';
import type { ActorHit, ActorSystem, WorldHit } from './types';

export const STEP = 1 / 480;
const MAX_FLIGHT = 4;
/** How far (m) a target may stray from its predicted path and still be hit by a round the kill cam already follows */
const FORGIVENESS = 0.6;

export type ShotHit = { kind: 'actor'; actor: ActorHit; time: number; speed: number } | { kind: 'world'; world: WorldHit; time: number; speed: number } | { kind: 'lost'; time: number; speed: number };

/** One bullet in flight. Fixed steps make the prediction and the live flight identical. */
export class Shot {
  readonly bullet: Bullet;
  readonly origin: THREE.Vector3;
  readonly sightLine: THREE.Vector3;
  hit: ShotHit | null = null;
  glassBroken: WorldHit[] = [];
  private carry = 0;
  private readonly previous = new THREE.Vector3();
  private readonly shiftedA = new THREE.Vector3();
  private readonly shiftedB = new THREE.Vector3();
  private readonly passed = new Set<THREE.Object3D>();
  private panes = 0;

  constructor(
    origin: THREE.Vector3, direction: THREE.Vector3, sightLine: THREE.Vector3, private readonly ballistics: Ballistics,
    private readonly world: CollisionWorld, private readonly actors: ActorSystem, private readonly wind: WindFn, private readonly clock: number,
    private readonly seed: number,
  ) {
    this.origin = origin.clone();
    this.sightLine = sightLine.clone();
    this.bullet = { position: origin.clone(), velocity: direction.clone().multiplyScalar(ballistics.load.muzzleVelocity), time: 0 };
  }

  private promise: { hit: ActorHit; time: number; start: THREE.Vector3; velocity: THREE.Vector3; target: { position: THREE.Vector3; visible: boolean } } | null = null;
  private readonly drift = new THREE.Vector3();

  /**
   * The kill cam has committed to this hit. A target that shifts its weight or changes step in the meantime is still hit;
   * one that really moves away or gets into a car is not.
   */
  commit(hit: ActorHit, time: number, velocity: THREE.Vector3, target: { position: THREE.Vector3; visible: boolean }): void {
    this.promise = { hit, time, start: target.position.clone(), velocity: velocity.clone(), target };
  }

  private kept(actor: ActorHit | null): ActorHit | null {
    const p = this.promise;
    if (!p) return actor;
    if (actor) return actor.actorId === p.hit.actorId ? { ...actor, zone: p.hit.zone } : actor;
    if (this.bullet.time < p.time - 1e-9) return null;
    this.promise = null;
    if (!p.target.visible || this.strayed(p).length() > FORGIVENESS) return null;
    return { ...p.hit, point: p.hit.point.clone().add(p.target.position).sub(p.start) };
  }

  private strayed(p: NonNullable<Shot['promise']>): THREE.Vector3 {
    return this.drift.copy(p.target.position).sub(p.start).addScaledVector(p.velocity, -this.bullet.time);
  }

  private advance(lead: { id: string; velocity: THREE.Vector3 } | null): boolean {
    const b = this.bullet;
    this.previous.copy(b.position);
    this.ballistics.step(b, STEP, this.wind, this.clock + b.time);
    const from = this.previous.clone();
    const end = b.position.clone();
    // Walk everything on this short segment in the order the bullet meets it.
    for (let guard = 0; guard < 8; guard++) {
      const world = this.solid(from, end);
      const seen = this.person(from, world ? world.point : end, lead);
      const actor = lead ? seen : this.kept(seen);
      const speed = b.velocity.length();
      if (actor) {
        this.hit = { kind: 'actor', actor, time: b.time, speed };
        if (!lead) b.position.copy(actor.point);
        return true;
      }
      if (!world) break;
      if (!world.breakable) {
        this.hit = { kind: 'world', world, time: b.time, speed };
        b.position.copy(world.point);
        return true;
      }
      this.passed.add(world.object);
      this.panes++;
      this.glassBroken.push(world);
      this.deflect();
      from.copy(world.point);
    }
    if (b.time > MAX_FLIGHT || b.position.y < -400) {
      this.hit = { kind: 'lost', time: b.time, speed: b.velocity.length() };
      return true;
    }
    return false;
  }

  private person(from: THREE.Vector3, to: THREE.Vector3, lead: { id: string; velocity: THREE.Vector3 } | null): ActorHit | null {
    if (!lead) return this.through(this.actors.raycast(from, to));
    // Prediction: move the segment into the target's frame, everyone else is tested where they stand.
    this.shiftedA.copy(from).addScaledVector(lead.velocity, -this.bullet.time);
    this.shiftedB.copy(to).addScaledVector(lead.velocity, -this.bullet.time);
    const t = this.actors.raycast(this.shiftedA, this.shiftedB);
    if (t?.actorId === lead.id) return this.through(t);
    const other = this.actors.raycast(from, to);
    return other && other.actorId !== lead.id ? other : null;
  }

  /** A round this heavy does not stop at an arm: when the path behind the limb leads into the body, the body is hit. */
  private through(hit: ActorHit | null): ActorHit | null {
    if (!hit || (hit.zone !== 'arm' && hit.zone !== 'leg')) return hit;
    const dir = this.bullet.velocity.clone().normalize();
    const end = hit.point.clone().addScaledVector(dir, 0.55);
    for (let d = 0.06; d < 0.5; d += 0.06) {
      const next = this.actors.raycast(hit.point.clone().addScaledVector(dir, d), end);
      if (!next || next.actorId !== hit.actorId) return hit;
      if (next.zone !== 'arm' && next.zone !== 'leg') return { ...hit, zone: next.zone };
    }
    return hit;
  }

  private solid(a: THREE.Vector3, b: THREE.Vector3): WorldHit | null {
    const w = this.world.raycast(a, b);
    if (!w || !this.passed.has(w.object)) return w;
    // Already flew through this pane: look past it.
    const past = w.point.clone().addScaledVector(b.clone().sub(a).normalize(), 0.02);
    return past.distanceTo(a) < b.distanceTo(a) ? this.solid(past, b) : null;
  }

  /** Glass bends the path slightly and costs energy; the amount is fixed per shot. */
  private deflect(): void {
    const v = this.bullet.velocity;
    const speed = v.length();
    const n = this.panes;
    const r = (k: number) => {
      const s = Math.sin((this.seed + 1) * 91.7 + n * 13.1 + k * 7.7) * 43758.5453;
      return (s - Math.floor(s)) * 2 - 1;
    };
    const right = new THREE.Vector3(0, 1, 0).cross(v).normalize();
    v.addScaledVector(right, r(1) * speed * 0.0011);
    v.y += r(2) * speed * 0.0011;
    v.setLength(speed * 0.93);
  }

  /** Run to the end against extrapolated target motion without side effects. */
  predict(lead: { id: string; velocity: THREE.Vector3 }): ShotHit {
    while (!this.advance(lead)) {
      /* fixed-step simulation */
    }
    return this.hit!;
  }

  update(dt: number): boolean {
    if (this.hit) return true;
    this.carry += dt;
    while (this.carry >= STEP) {
      this.carry -= STEP;
      if (this.advance(null)) return true;
    }
    return false;
  }

  /** Smooth position between fixed steps for slow motion */
  renderPosition(out: THREE.Vector3): THREE.Vector3 {
    out.copy(this.bullet.position).addScaledVector(this.bullet.velocity, this.hit ? 0 : this.carry);
    const p = this.promise;
    if (p && !this.hit && this.strayed(p).length() <= FORGIVENESS) out.addScaledVector(this.drift, Math.min(1, this.bullet.time / p.time) ** 2);
    return out;
  }
}
