import * as THREE from 'three';
import type { Ballistics, Bullet, WindFn } from './ballistics';
import type { CollisionWorld } from './collision';
import type { ActorHit, ActorSystem, WorldHit } from './types';

export const STEP = 1 / 480;
const MAX_FLIGHT = 6;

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

  constructor(
    origin: THREE.Vector3, direction: THREE.Vector3, sightLine: THREE.Vector3, private readonly ballistics: Ballistics,
    private readonly world: CollisionWorld, private readonly actors: ActorSystem, private readonly wind: WindFn, private readonly clock: number,
    private readonly seed: number,
  ) {
    this.origin = origin.clone();
    this.sightLine = sightLine.clone();
    this.bullet = { position: origin.clone(), velocity: direction.clone().multiplyScalar(ballistics.load.muzzleVelocity), time: 0 };
  }

  private advance(lead: { id: string; velocity: THREE.Vector3 } | null): boolean {
    const b = this.bullet;
    this.previous.copy(b.position);
    this.ballistics.step(b, STEP, this.wind, this.clock + b.time);
    const world = this.solid(this.previous, b.position);
    const end = world && !world.breakable ? world.point : b.position;
    let actor: ActorHit | null = null;
    if (lead) {
      // Prediction: move the segment into the target's frame, everyone else is tested where they stand.
      this.shiftedA.copy(this.previous).addScaledVector(lead.velocity, -b.time);
      this.shiftedB.copy(end).addScaledVector(lead.velocity, -b.time);
      const t = this.actors.raycast(this.shiftedA, this.shiftedB);
      actor = t && t.actorId === lead.id ? t : null;
      if (!actor) {
        const o = this.actors.raycast(this.previous, end);
        if (o && o.actorId !== lead.id) actor = o;
      }
    } else actor = this.actors.raycast(this.previous, end);
    const speed = b.velocity.length();
    if (actor) {
      this.hit = { kind: 'actor', actor, time: b.time, speed };
      if (!lead) b.position.copy(actor.point);
      return true;
    }
    if (world) {
      if (world.breakable) {
        this.passed.add(world.object);
        this.glassBroken.push(world);
        this.deflect();
        return false;
      }
      this.hit = { kind: 'world', world, time: b.time, speed };
      b.position.copy(world.point);
      return true;
    }
    if (b.time > MAX_FLIGHT || b.position.y < -400) {
      this.hit = { kind: 'lost', time: b.time, speed };
      return true;
    }
    return false;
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
    const n = this.glassBroken.length;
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
    return out.copy(this.bullet.position).addScaledVector(this.bullet.velocity, this.hit ? 0 : this.carry);
  }
}
