import * as THREE from 'three';
import type { CollisionWorld } from './collision';
import { clamp, lerp, smooth } from './math';
import type { Shot } from './shot';
import type { Actor, BodyZone } from './types';

/**
 * Follows a bullet that is going to hit. Drives the simulation's time scale so that the flight always reads well,
 * regardless of range, then holds on the impact.
 */
export class KillCam {
  private real = 0;
  private after = 0;
  private readonly duration: number;
  private readonly side: number;
  private readonly position = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly targetPoint = new THREE.Vector3();
  private readonly endCamera = new THREE.Vector3();
  private endReady = false;
  finished = false;
  readonly lens = { distance: 0.5, range: 0.6, bokeh: 3 };

  constructor(readonly shot: Shot, private readonly target: Actor, private readonly flightTime: number, private readonly zone: BodyZone, private readonly world: CollisionWorld, range: number) {
    this.duration = clamp(2.5 + range / 420, 2.9, 5.2);
    this.side = Math.sin(range * 12.9) > 0 ? 1 : -1;
  }

  /** True while the first-person view should still show, so that the recoil is felt before the cut. */
  get firstPerson(): boolean {
    return this.real < 0.14;
  }

  /** The bullet flew past the predicted impact: the target moved. */
  get missed(): boolean {
    return !this.shot.hit && this.shot.bullet.time > this.flightTime + 0.02;
  }

  get progress(): number {
    return clamp(this.shot.bullet.time / this.flightTime, 0, 1);
  }

  /** Simulation time scale for this frame */
  timeScale(): number {
    if (this.shot.hit) return this.after < 1.15 ? 0.16 : lerp(0.16, 1, smooth(1.15, 1.9, this.after));
    if (this.real < 0.14) return 0.02;
    const average = this.flightTime / this.duration;
    // Slower at both ends, quicker through the middle
    const p = this.progress;
    return average * (0.5 + 1.15 * Math.sin(Math.PI * clamp(p, 0.02, 0.98))) * (p > 0.9 ? 0.62 : 1);
  }

  private prepareEnd(): void {
    this.target.zonePosition(this.zone, this.targetPoint);
    const from = this.targetPoint;
    this.forward.copy(this.shot.bullet.velocity).normalize();
    this.right.set(-this.forward.z, 0, this.forward.x).normalize();
    let best = -1;
    // Pick the side with the most clear room around the target.
    for (const s of [this.side, -this.side])
      for (const back of [-1.5, 0.9]) {
        const c = from.clone().addScaledVector(this.right, 2.5 * s).addScaledVector(this.forward, back).add(new THREE.Vector3(0, 0.22, 0));
        const hit = this.world.raycast(from, c);
        const room = hit ? hit.distance / c.distanceTo(from) : 1;
        if (room > best + 0.05) {
          best = room;
          this.endCamera.copy(hit ? from.clone().lerp(c, Math.max(0.25, room * 0.85)) : c);
        }
      }
    this.endReady = true;
  }

  update(realDt: number, camera: THREE.PerspectiveCamera): void {
    this.real += realDt;
    if (this.shot.hit) this.after += realDt;
    if (this.firstPerson) return;
    const p = this.progress;
    this.shot.renderPosition(this.position);
    this.forward.copy(this.shot.bullet.velocity).normalize();
    this.right.set(-this.forward.z, 0, this.forward.x).normalize();
    camera.near = 0.015;
    if (p < 0.8 && !this.shot.hit) {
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
      if (!this.shot.hit) this.target.zonePosition(this.zone, this.targetPoint);
      else {
        // Drift down with the falling body
        const chest = this.target.zonePosition('chest', this.look);
        this.targetPoint.lerp(chest, 1 - Math.exp(-realDt * 2.2));
      }
      camera.position.copy(this.endCamera);
      camera.position.addScaledVector(this.forward, this.after * 0.05);
      camera.up.set(0, 1, 0);
      camera.lookAt(this.targetPoint);
      camera.fov = 44;
      this.lens.distance = camera.position.distanceTo(this.targetPoint);
      this.lens.range = this.lens.distance * 0.9;
      this.lens.bokeh = 2.4;
    }
    camera.updateProjectionMatrix();
    if (this.after > 3.3) this.finished = true;
  }
}
