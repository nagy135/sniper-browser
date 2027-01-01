import * as THREE from 'three';
import type { CollisionWorld } from './collision';
import { clamp, lerp, smooth } from './math';
import type { Shot } from './shot';
import type { Tape } from './tape';
import type { Actor, BodyZone } from './types';

/** The body comes to rest before the picture ends, seconds */
const HOLD = 0.7;
const LONGEST = 5.2;

/**
 * The replay: follows the round from the muzzle to the target, holds on the impact and stays with the fall. It starts once
 * the player has seen the hit through the scope and plays what was recorded, so nothing in it can turn out differently.
 */
export class KillCam {
  /** Seconds since the shot, on the clock of the recording */
  time = 0;
  /** Set in the frame in which the round arrives */
  struck = false;
  finished = false;
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  readonly lens = { distance: 0.5, range: 0.6, bokeh: 3 };
  private real = 0;
  private after = 0;
  private readonly duration: number;
  private readonly side: number;
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly hips = new THREE.Vector3();
  private readonly targetPoint = new THREE.Vector3();
  private readonly endCamera = new THREE.Vector3();
  private readonly berth = new THREE.Vector3();
  private endReady = false;

  /** `firedAt`: when the shot broke on the clock of `tape`. `carrier`: the moving vehicle the target stands on */
  constructor(
    readonly shot: Shot, private readonly tape: Tape, private readonly firedAt: number, private readonly target: Actor, private readonly zone: BodyZone,
    private readonly world: CollisionWorld, range: number, private readonly others: readonly Actor[] = [], private readonly carrier: THREE.Object3D | null = null,
  ) {
    this.duration = clamp(2.3 + range / 460, 2.6, 4.8);
    this.side = Math.sin(range * 12.9) > 0 ? 1 : -1;
  }

  private get flightTime(): number {
    return this.shot.hit!.time;
  }

  get landed(): boolean {
    return this.time >= this.flightTime;
  }

  get progress(): number {
    return clamp(this.time / this.flightTime, 0, 1);
  }

  /** A click ends the replay, but not the one that was meant for the rifle */
  get skippable(): boolean {
    return this.real > 0.35;
  }

  /** Simulation time scale for this frame */
  timeScale(): number {
    if (this.landed) return this.after < 0.9 ? 0.16 : lerp(0.16, 0.8, smooth(0.9, 2.1, this.after));
    const average = this.flightTime / this.duration;
    // Slower at both ends, quicker through the middle
    const p = this.progress;
    return average * (0.5 + 1.15 * Math.sin(Math.PI * clamp(p, 0.02, 0.98))) * (p > 0.9 ? 0.62 : 1);
  }

  private prepareEnd(): void {
    this.target.zonePosition(this.zone, this.targetPoint);
    const from = this.targetPoint;
    let best = -1;
    // Free share of the line between two points
    const clear = (a: THREE.Vector3, b: THREE.Vector3) => {
      const hit = this.world.raycast(a, b);
      return hit ? hit.distance / b.distanceTo(a) : 1;
    };
    // Both ways: from inside a car its panels may only stop what comes from the other side
    const open = (a: THREE.Vector3, b: THREE.Vector3) => Math.min(clear(a, b), clear(b, a));
    // The recorded place: scripts may have moved on since
    const feet = this.target.object.position.clone();
    const low = feet.clone();
    low.y += 0.35;
    if (this.carrier) this.berth.copy(this.carrier.position);
    // The recording knows where the body will lie
    this.tape.show(this.tape.end);
    const fallen = this.target.zonePosition('chest', new THREE.Vector3()).lerp(this.target.zonePosition('pelvis', this.hips), 0.4);
    fallen.y += 0.15;
    if (this.carrier) fallen.sub(this.carrier.position).add(this.berth);
    this.tape.show(this.firedAt + this.time);
    // Pick the angle with the most clear room, both at the wound and down where the body will lie.
    for (const [side, back, rise] of [this.side, -this.side].flatMap((s) => [0.22, 0.95].flatMap((up) => [-1.5, 0.9, -0.3, 2].map((b) => [s, b, up])))) {
      const c = from.clone().addScaledVector(this.right, 2.5 * side).addScaledVector(this.forward, back).add(new THREE.Vector3(0, rise, 0));
      const room = open(from, c);
      const camera = room < 1 ? from.clone().lerp(c, Math.max(0.25, room * 0.85)) : c;
      // Walls beside the sightline would fill the frame, people in it would hide the target
      const across = camera.clone().sub(from).setY(0).normalize().cross(new THREE.Vector3(0, 0.75, 0));
      const beside = clear(from.clone().add(across), camera) + clear(from.clone().sub(across), camera);
      const crowd = this.others.filter((o) => {
        const x = camera.x - from.x, z = camera.z - from.z, at = o.object.position, dx = at.x - from.x, dz = at.z - from.z;
        const along = clamp((dx * x + dz * z) / (x * x + z * z), 0.12, 1.15);
        return Math.abs(at.y - feet.y) < 1.5 && Math.hypot(dx - x * along, dz - z * along) < 0.55;
      }).length;
      const seen = open(fallen, camera);
      const score = room * 2 + open(low, camera) + seen + (seen === 1 ? 1.5 : 0) + beside - crowd * 1.5 - (rise > 0.5 ? 0.3 : 0);
      if (score > best + 0.1) {
        best = score;
        this.endCamera.copy(camera);
      }
    }
    this.endReady = true;
  }

  /** `dt` is `realDt` slowed down by `timeScale` */
  update(realDt: number, dt: number, camera: THREE.PerspectiveCamera): void {
    const flying = !this.landed;
    this.real += realDt;
    // Land on the exact moment of the hit, whatever the frame rate
    this.time = flying ? Math.min(this.time + dt, this.flightTime) : this.time + dt;
    this.struck = flying && this.landed;
    if (!flying) this.after += realDt;
    this.tape.show(this.firedAt + this.time);
    const p = this.progress;
    this.shot.replay(this.time, this.position, this.velocity);
    this.forward.copy(this.velocity).normalize();
    this.right.set(-this.forward.z, 0, this.forward.x).normalize();
    camera.near = 0.015;
    if (p < 0.8) {
      const orbit = smooth(0, 0.78, p);
      const angle = lerp(0.3, 1.9, orbit) * this.side;
      const distance = lerp(0.24, 0.42, Math.sin(orbit * Math.PI));
      camera.position.copy(this.position)
        .addScaledVector(this.forward, -Math.cos(angle) * distance)
        .addScaledVector(this.right, Math.sin(angle) * distance);
      camera.position.y += lerp(0.06, 0.11, orbit);
      this.look.copy(this.position).addScaledVector(this.forward, 0.04);
      camera.up.set(0, 1, 0);
      camera.lookAt(this.look);
      camera.rotateZ(Math.sin(this.real * 1.3) * 0.02);
      camera.fov = lerp(36, 30, orbit);
      this.lens.distance = distance;
      this.lens.range = 0.8;
      this.lens.bokeh = 3.2;
    } else {
      if (!this.endReady) this.prepareEnd();
      if (!this.landed) this.target.zonePosition(this.zone, this.targetPoint);
      else {
        // Drift down with the falling body
        const middle = this.target.zonePosition('chest', this.look).lerp(this.target.zonePosition('pelvis', this.hips), 0.4);
        // After a head shot the head stays in the picture until the body drops
        if (this.zone === 'head') middle.lerp(this.target.zonePosition('head', this.hips), 1 - smooth(0.9, 1.9, this.after));
        this.targetPoint.lerp(middle, 1 - Math.exp(-realDt * lerp(1.5, 5, smooth(0.6, 1.5, this.after))));
      }
      camera.position.copy(this.endCamera);
      if (this.carrier) camera.position.add(this.carrier.position).sub(this.berth); // sail along
      camera.position.addScaledVector(this.forward, this.after * 0.05);
      camera.up.set(0, 1, 0);
      camera.lookAt(this.targetPoint);
      // A head is small: closer at first, wider as the body goes down
      camera.fov = this.zone === 'head' ? lerp(18, 44, smooth(0.95, 2.1, this.after)) : 44;
      this.lens.distance = camera.position.distanceTo(this.targetPoint);
      this.lens.range = this.lens.distance * 0.9;
      this.lens.bokeh = this.zone === 'head' ? 1.1 : 2.4;
    }
    camera.updateProjectionMatrix();
    const still = this.firedAt + this.time > this.tape.end + HOLD;
    if ((still && this.after > 2.5) || this.after > LONGEST) this.finished = true;
  }
}
