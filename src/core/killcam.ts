import * as THREE from 'three';
import { checkViews, contactFor } from '../actors/wounds';
import type { CollisionWorld } from './collision';
import { clamp, lerp, smooth } from './math';
import { STEP, type Shot } from './shot';
import type { Tape } from './tape';
import type { Actor, BodyZone } from './types';
import { SCAN, type XRay } from './xray';

/** The body comes to rest before the picture ends, seconds */
const HOLD = 0.7;
const LONGEST = 5.2;
const CONTACT = 0.26;
// Keep the recorded pose but stay one microsecond before debris is added to the tape.
const BEFORE_CUT = 1e-6;
const CLOSE_UP = 1.2;
const RUN = 1.45;
const RAMP = 0.35;
const SETTLE = 1.2;
/** What the look inside the body shows from top to bottom, metres */
const INSIDE: Record<BodyZone, number> = { head: 0.34, neck: 0.36, chest: 0.42, abdomen: 0.44, pelvis: 0.46, arm: 0.36, leg: 0.42 };
const INSIDE_FOV = 30;

/**
 * The replay: follows the round from the muzzle to the target, holds on the impact and stays with the fall. It starts once
 * the player has seen the hit through the scope and plays what was recorded, so nothing in it can turn out differently.
 */
export class KillCam {
  /** Seconds since the shot, on the clock of the recording */
  time = 0;
  /** Trigger the sound and debris once, after the first view of the opening. */
  struck = false;
  finished = false;
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  readonly lens = { distance: 0.5, range: 0.6, bokeh: 3 };
  readonly sunDirection = new THREE.Vector3();
  readonly tip = new THREE.Vector3();
  spinTime = 0;
  private real = 0;
  private readonly wound?: THREE.Vector3;
  private readonly surfaceOffset = new THREE.Vector3();
  private sunSide = 0;
  private readonly impact = new THREE.Vector3();
  private readonly startRoot = new THREE.Vector3();
  private readonly travel = new THREE.Vector3();
  /** Seconds from impact to a delayed landing, or zero for an immediate collapse. */
  private readonly fall: number;
  private readonly until: number;
  private strikeSide = 1;
  private after = 0;
  private readonly duration: number;
  private readonly side: number;
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly hips = new THREE.Vector3();
  private readonly targetPoint = new THREE.Vector3();
  private readonly endCamera = new THREE.Vector3();
  private readonly focus = new THREE.Vector3();
  private endReady = false;
  /** Seconds into the look inside the body. Time stands still meanwhile. */
  private looked = 0;
  private readonly insideFrom = new THREE.Vector3();
  private readonly insideAt = new THREE.Vector3();

  /** All times are on the tape clock. A recording may run on past the end of this shot's replay. */
  constructor(
    readonly shot: Shot, private readonly tape: Tape, private readonly firedAt: number, private readonly target: Actor, private readonly zone: BodyZone,
    private readonly world: CollisionWorld, range: number, private readonly others: readonly Actor[] = [], private readonly carrier: THREE.Object3D | null = null,
    fell: number | null = null, private readonly xray: XRay | null = null,
  ) {
    if (shot.hit?.kind === 'actor') this.wound = contactFor(shot.hit.actor.inner ?? shot.hit.actor.point);
    this.duration = clamp(2.3 + range / 460, 2.6, 4.8);
    this.side = Math.sin(range * 12.9) > 0 ? 1 : -1;
    // A body wedged against scenery may never signal ground contact. In
    // that case play through the last recorded pose, easing into the tail.
    const impact = firedAt + this.flightTime;
    const landing = fell ?? tape.end - SETTLE;
    this.fall = zone === 'arm' && landing > impact + 2 ? landing - impact : 0;
    this.until = this.fall ? Math.min(tape.end, landing + SETTLE) : tape.end;
  }

  private get limb(): boolean {
    return this.zone === 'arm' || this.zone === 'leg';
  }

  get showBullet(): boolean {
    return this.after < 0.115 && !(this.landed && this.xray);
  }

  get wake(): number {
    return 1 - smooth(0, 0.08, this.after);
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

  /** The body is glass: the seconds since the round touched it, or null */
  get inside(): number | null {
    return this.landed && this.looked < (this.xray?.passage?.total ?? 0) ? this.looked : null;
  }

  /** A click ends the replay, but not the one that was meant for the rifle */
  get skippable(): boolean {
    return this.real > 0.35;
  }

  private get gap(): number {
    const hit = this.shot.hit!;
    if (this.landed) return 0;
    return hit.kind === 'actor' && this.time > 0 ? this.position.distanceTo(hit.actor.point) : (this.flightTime - this.time) * hit.speed;
  }

  /** Simulation time scale for this frame */
  timeScale(): number {
    if (this.inside !== null) return 0;
    if (this.landed && this.after < CONTACT) return 0.018;
    if (this.landed && this.fall) {
      // The ramps contribute half their duration each at cruise speed.
      // Reserve a second of tape for contact, ramp tails and the fall.
      const t = this.after - CLOSE_UP;
      const cruise = (this.fall - 1) / (RUN - RAMP);
      const run = lerp(0.16, cruise, smooth(0, RAMP, t));
      const sinceLanding = this.time - this.flightTime - this.fall;
      const drop = lerp(0.36, 0.8, smooth(-0.2, 0.3, sinceLanding));
      return lerp(run, drop, smooth(RUN - RAMP, RUN, t));
    }
    if (this.landed) return this.after < 0.9 ? 0.16 : lerp(0.16, 0.8, smooth(0.9, 2.1, this.after));
    const average = this.flightTime / this.duration;
    // Slower at both ends, quicker through the middle
    const p = this.progress;
    const cruise = average * (0.55 + 1.15 * Math.sin(Math.PI * p));
    // Ease exponentially down to a crawl, so even the final centimetres get several frames.
    // A hit can truncate the last fixed step to a few millimetres. Measure its
    // actual speed on the tape or the camera can stop short and then creep in.
    const left = this.flightTime - this.time, gap = this.gap;
    const speed = left <= STEP ? Math.max(0.01, gap / left) : this.shot.hit!.speed;
    return Math.min(cruise, (5.5 * gap + 0.22) / speed);
  }

  private checkSurface(): void {
    const dir = this.shot.bullet.velocity.clone().normalize();
    const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    const clothes: THREE.SkinnedMesh[] = [], props: THREE.Mesh[] = [];
    this.target.object.traverseVisible((o) => {
      if (o instanceof THREE.SkinnedMesh) clothes.push(o);
      else if (o instanceof THREE.Mesh) props.push(o);
    });
    let surface = this.wound;
    if (!surface) {
      // Head hits and shots with Blood off have no clothing stain.
      const ray = new THREE.Raycaster(this.impact.clone().addScaledVector(dir, -0.18), dir, 0, 0.3);
      surface = ray.intersectObjects(clothes, false)[0]?.point;
    }
    if (surface) {
      this.surfaceOffset.subVectors(surface, this.impact);
      this.impact.copy(surface);
    }
    // A clear view of the tail does not guarantee a clear view of the nose.
    const options = [1, -1, 0.45, -0.45].map((side) => {
      side *= this.strikeSide;
      const eye = this.chaseEye(this.impact.clone(), dir, right, 1, 1, 0, side);
      const rays = [0, 0.027, 0.054].map((back) => {
        const to = this.impact.clone().addScaledVector(dir, -back).sub(eye);
        return new THREE.Raycaster(eye, to.clone().normalize(), 0.015, to.length() - 0.001);
      });
      return { side, rays };
    });
    const rays = options.flatMap((o) => o.rays);
    for (const mesh of clothes) checkViews(mesh, rays);
    const clear = options.find((o) => o.rays.every((r) => r.far && !r.intersectObjects(props, false).length));
    this.strikeSide = clear?.side ?? this.strikeSide * 0.16;
  }

  private chaseEye(eye: THREE.Vector3, dir: THREE.Vector3, right: THREE.Vector3, chase: number, contact: number, azimuth: number, side: number) {
    const tight = Math.abs(side) < 1;
    const angle = lerp(azimuth, lerp(0.29, 0.77, contact) * side, chase);
    const distance = lerp(0.104, tight ? 0.105 : 0.17, contact);
    eye.addScaledVector(dir, -0.027 - Math.cos(angle) * distance).addScaledVector(right, Math.sin(angle) * distance);
    eye.y += lerp(0.048, lerp(0.014, 0.023 * Math.abs(side), contact), chase);
    return eye;
  }

  /** Track the recorded root through the run. Once the ragdoll takes
   * over the root stops, leaving the camera steady for the landing. */
  private movement(): THREE.Vector3 {
    if (this.fall && !this.carrier) this.travel.subVectors(this.target.object.position, this.startRoot);
    return this.travel;
  }

  /** Choose one uninterrupted view of the collapse and landing.
   * Keep the camera and its pan in the boat's frame so turns and lateral
   * motion don't drag the subject out from under the lens. */
  private prepareEnd(): void {
    const now = this.firedAt + this.time;
    const impact = this.firedAt + this.flightTime;
    const deck = this.carrier;
    const sample = (at: number) => {
      this.tape.show(Math.min(at, this.until));
      // The tape sets local transforms. Raycasts need the recorded world
      // matrices, even when the last rendered frame was metres away.
      deck?.updateWorldMatrix(true, true);
    };
    sample(impact - (this.wound ? BEFORE_CUT : 0));
    this.startRoot.copy(this.target.object.position);
    const hit = this.shot.hit!;
    const chest = this.target.zonePosition('chest', new THREE.Vector3());
    const pelvis = this.target.zonePosition('pelvis', new THREE.Vector3());
    // zonePosition cannot distinguish the two arms or legs. Anchor to the actual strike.
    this.impact.copy(hit.kind === 'actor' ? hit.actor.point : chest);
    const from = this.limb ? this.impact.clone() : this.target.zonePosition(this.zone, new THREE.Vector3());
    const outward = this.impact.clone().sub(this.zone === 'leg' ? pelvis : chest).setY(0);
    if (this.limb && hit.kind === 'actor' && hit.actor.side) {
      // The character faces local +Z, so their right is -X.
      const flank = new THREE.Vector3(hit.actor.side === 'R' ? -1 : 1, 0, 0).applyQuaternion(this.target.object.quaternion);
      outward.addScaledVector(flank, 0.14);
    }
    outward.normalize();
    this.strikeSide = Math.sign(this.right.dot(outward)) || this.side;
    if (hit.kind === 'actor') this.checkSurface();
    deck?.worldToLocal(this.impact);
    const candidates: { eye: THREE.Vector3; cost: number }[] = [];
    // A lateral view shows the bend in the knees. Try higher angles over
    // seats and parapets, and on both sides of the incoming shot.
    const elevations = deck ? [1.35, 2.15, 2.75] : [0.35, 1.15, 2.05];
    for (const rise of elevations) {
      const radius = Math.sqrt(3.1 ** 2 - rise ** 2);
      for (const flank of [this.side, -this.side]) for (const angle of [-0.55, 0.3, -1.2, 1.05]) {
        const eye = from.clone().addScaledVector(this.right, flank * radius * Math.cos(angle))
          .addScaledVector(this.forward, radius * Math.sin(angle));
        eye.y += rise;
        // A tight interior may only have room for a shorter lens.
        const wall = this.world.raycast(from, eye);
        if (wall) eye.lerp(from, 1 - 0.88 * wall.distance / from.distanceTo(eye));
        const short = Math.max(0, 2.65 - from.distanceTo(eye));
        let cost = short * 3 + Math.abs(angle) * 0.18 + (deck ? Math.abs(rise - 2) : rise) * 0.28;
        if (this.limb) {
          const facing = eye.clone().sub(from).normalize().dot(outward);
          cost += 5 * Math.max(0, 0.5 - facing);
        }
        candidates.push({ eye: deck ? deck.worldToLocal(eye) : eye, cost });
      }
    }

    // Score each placement against the actual recorded poses, not the
    // character's original standing position. The head and shoulders can
    // finish on the other side of a car even when the hips remain in view.
    const eye = new THREE.Vector3(), axis = new THREE.Vector3(), offset = new THREE.Vector3();
    const poses: { parts: THREE.Vector3[]; travel: THREE.Vector3 }[] = [];
    const strikeFrame = deck?.matrixWorld.clone();
    const times = [impact, impact + 0.55, impact + 0.95, this.until];
    if (this.fall) {
      for (let t = 1.3; t < this.fall; t += 0.35) times.push(impact + t);
      times.push(impact + this.fall);
    }
    for (const at of times) {
      sample(at);
      const travel = this.movement().clone();
      const head = new THREE.Vector3(), chest = new THREE.Vector3(), pelvis = new THREE.Vector3();
      this.target.zonePosition('head', head);
      this.target.zonePosition('chest', chest);
      this.target.zonePosition('pelvis', pelvis);
      for (const c of candidates) {
        eye.copy(c.eye).add(travel);
        if (deck) deck.localToWorld(eye);
        const distance = eye.distanceTo(chest);
        c.cost += 2 * Math.max(0, 2.25 - distance) + 0.4 * Math.max(0, distance - 3.6);
        // Avoid looking along the length of the body or through a bystander.
        axis.subVectors(eye, chest).normalize();
        c.cost += 0.55 * Math.abs(axis.dot(offset.subVectors(head, pelvis).normalize()));
        const horizontal = Math.max(0.001, Math.hypot(axis.x, axis.z));
        for (const other of this.others) {
          if (!other.object.visible) continue;
          offset.subVectors(other.object.position, chest);
          const along = (offset.x * axis.x + offset.z * axis.z) / (horizontal * horizontal);
          if (along <= 0 || along >= distance) continue;
          const side = Math.abs(offset.x * axis.z - offset.z * axis.x);
          if (side < 0.48 * horizontal && offset.y + 1.8 > along * axis.y && offset.y < along * axis.y + 0.4) c.cost += 1.5;
        }
      }
      // Compare all poses with the deck in its impact position.
      const pose = [head, chest, pelvis];
      if (deck && strikeFrame) {
        for (const point of pose) deck.worldToLocal(point).applyMatrix4(strikeFrame);
      }
      poses.unshift({ parts: pose, travel });
    }

    // Test the most promising angles first. A blocked sightline can only
    // increase the cost, so skip the remaining rays once an angle loses.
    sample(impact);
    let best = Infinity;
    candidates.sort((a, b) => a.cost - b.cost);
    angles: for (const c of candidates) {
      if (c.cost >= best) break;
      for (const { parts, travel } of poses) {
        eye.copy(c.eye).add(travel);
        if (deck) deck.localToWorld(eye);
        for (const part of parts) {
          if (this.world.raycast(eye, part)) c.cost += part === parts[2] ? 2 : 5;
          if (c.cost >= best) continue angles;
        }
      }
      best = c.cost;
      this.endCamera.copy(c.eye);
    }
    if (this.xray) { sample(impact - BEFORE_CUT); this.prepareInside(); }
    sample(now);
    this.endReady = true;
  }

  /** `dt` is `realDt` multiplied by `timeScale` */
  update(realDt: number, dt: number, camera: THREE.PerspectiveCamera): void {
    const flying = !this.landed;
    this.real += realDt;
    this.spinTime += realDt * smooth(0, 4, this.gap);
    // Land on the exact moment of the hit, whatever the frame rate
    this.time = flying ? Math.min(this.time + dt, this.flightTime) : this.time + dt;
    if (!flying && this.inside !== null) this.looked += realDt;
    const inside = this.inside !== null;
    // Show the point of contact for one frame before the loose limb and debris appear.
    this.struck = this.wound || this.xray ? !flying && !inside && this.after === 0 && realDt > 0 : flying && this.landed;
    if (!flying && !inside) this.after += realDt;
    const touching = inside || (this.wound && this.landed && !this.after);
    this.tape.show(Math.min(this.until, this.firedAt + this.time - (touching ? BEFORE_CUT : 0)));
    const p = this.progress;
    this.shot.replay(this.time, this.position, this.velocity);
    this.forward.copy(this.velocity).normalize();
    this.right.set(-this.forward.z, 0, this.forward.x).normalize();
    camera.near = 0.015;
    if (!this.endReady && p >= 0.62) this.prepareEnd();
    if (inside) this.lookInside(camera, realDt);
    else if (!this.landed || (this.after < CONTACT && !this.xray)) this.follow(camera);
    else this.stay(camera, realDt);
    camera.updateProjectionMatrix();
    const still = this.fall ? this.time - this.flightTime >= this.fall + SETTLE : this.firedAt + this.time > this.until + HOLD;
    if ((still && this.after > 2.5) || this.after > LONGEST + (this.fall ? 3 : 0)) this.finished = true;
  }

  /** The view that stays with the fall */
  private stay(camera: THREE.PerspectiveCamera, realDt: number): void {
    const close = this.limb ? 1 - smooth(CLOSE_UP, this.fall ? 1.65 : 2, this.after) : this.zone === 'head' ? 1 - smooth(0.85, 1.95, this.after) : 0;
    const middle = this.target.zonePosition('chest', this.look).lerp(this.target.zonePosition('pelvis', this.hips), 0.45);
    if (this.zone === 'head' && close > 0) middle.lerp(this.target.zonePosition('head', this.hips), close);
    if (this.carrier) this.carrier.worldToLocal(middle);
    // Pan relative to the runner so smoothing cannot leave the camera
    // metres behind when the tape speeds up. Hold the actual strike
    // point at centre until the limb has separated.
    const travel = this.movement();
    middle.sub(travel);
    if (this.limb) middle.lerp(this.impact, close);
    travel.multiplyScalar(1 - close);
    if (this.after - realDt < CONTACT) this.targetPoint.copy(middle);
    else this.targetPoint.lerp(middle, 1 - Math.exp(-realDt * lerp(4, 9, smooth(0.6, 1.5, this.after))));
    camera.position.copy(this.endCamera);
    if (this.limb && close) {
      const distance = this.endCamera.distanceTo(this.impact);
      if (distance > 2.1) camera.position.lerp(this.impact, close * (1 - 2.1 / distance));
    }
    camera.position.add(travel);
    this.focus.copy(this.targetPoint).add(travel);
    if (this.carrier) {
      this.carrier.localToWorld(camera.position);
      this.carrier.localToWorld(this.focus);
    }
    camera.up.set(0, 1, 0);
    camera.lookAt(this.focus);
    this.lens.distance = camera.position.distanceTo(this.focus);
    // Maintain a readable silhouette inside the letterbox even in the
    // office, where the nearest wall may force the camera in close.
    const height = lerp(2.62, this.limb ? 1.5 : 0.96, close);
    camera.fov = clamp(2 * Math.atan2(height * 0.5, this.lens.distance) * 180 / Math.PI, 14, 65);
    this.lens.range = this.lens.distance * 0.9;
    this.lens.bokeh = this.zone === 'head' ? 1.1 : 2.4;
  }

  /** Where the look inside the body is taken from: beside the path and a little ahead of the round, with a clear view */
  private prepareInside(): void {
    const { passage, origin, dir } = this.xray!, middle = this.insideAt.copy(origin).addScaledVector(dir, (passage!.from + passage!.to) / 2);
    const end = this.endCamera.clone();
    this.carrier?.localToWorld(end);
    const flank = Math.sign(this.right.dot(end.sub(middle))) || this.side, eye = new THREE.Vector3();
    const wanted = INSIDE[this.zone] / 2 / Math.tan((INSIDE_FOV * Math.PI) / 360);
    let best = Infinity;
    [flank, -flank].forEach((side, s) => [62, 46, 80, 30, 104].forEach((angle, a) => [9, 24, -3].forEach((rise, r) => {
      const t = (angle * Math.PI) / 180, e = (rise * Math.PI) / 180;
      eye.copy(this.forward).setY(0).normalize().multiplyScalar(-Math.cos(t) * Math.cos(e)).addScaledVector(this.right, side * Math.sin(t) * Math.cos(e));
      eye.y += Math.sin(e);
      const wall = this.world.raycast(middle, eye.clone().multiplyScalar(wanted + 0.1).add(middle));
      const room = Math.min(wanted, (wall?.distance ?? Infinity) - 0.1), cost = 8 * (1 - room / wanted) + 0.7 * s + 0.3 * a + 0.25 * r;
      if (cost >= best) return;
      best = cost;
      this.insideFrom.copy(eye).multiplyScalar(Math.max(room, 0.25));
    })));
    this.xray!.face(eye.copy(middle).add(this.insideFrom));
  }

  /** Swing from the round to the side of the body, drift while it crosses, and hand over to the view of the fall */
  private lookInside(camera: THREE.PerspectiveCamera, realDt: number): void {
    const t = this.looked, { total } = this.xray!.passage!, middle = this.insideAt;
    const offset = new THREE.Vector3().copy(this.insideFrom).applyAxisAngle(camera.up, (this.insideFrom.dot(this.right) > 0 ? -1 : 1) * 0.2 * (t / total - 0.4));
    const fov = (360 / Math.PI) * Math.atan(INSIDE[this.zone] / 2 / offset.length());
    const swing = (from: THREE.Vector3, look: THREE.Vector3, angle: number, k: number) => {
      // Round the body, never through it
      const a = new THREE.Spherical().setFromVector3(from.sub(middle)), b = new THREE.Spherical().setFromVector3(offset);
      const turn = Math.atan2(Math.sin(b.theta - a.theta), Math.cos(b.theta - a.theta));
      camera.position.setFromSphericalCoords(a.radius * (b.radius / a.radius) ** k, lerp(a.phi, b.phi, k), a.theta + turn * k).add(middle);
      camera.up.set(0, 1, 0);
      camera.lookAt(look.lerp(middle, k));
      camera.fov = lerp(angle, fov, k);
    };
    const away = smooth(total - SCAN.close - 0.25, total, t);
    if (away > 0) { this.stay(camera, realDt); swing(camera.position.clone(), this.focus.clone(), camera.fov, 1 - away); }
    else { this.follow(camera); swing(camera.position.clone(), this.look.clone(), camera.fov, smooth(0.04, SCAN.open + 0.25, t)); }
    this.lens.distance = camera.position.distanceTo(middle);
    this.lens.range = 2;
    this.lens.bokeh = 0.4;
  }

  /** A high, sunward orbit, then tuck in behind the bullet. Keep the nose and the
   * impact in the same picture as we swing out for the final few centimetres. */
  private follow(camera: THREE.PerspectiveCamera): void {
    const p = this.progress;
    const orbit = smooth(0, 0.56, p);
    const chase = smooth(0.62, 0.95, p);
    if (!this.sunSide) this.sunSide = this.sunDirection.dot(this.right) < 0 ? -1 : 1;
    const azimuth = lerp(0.68, 1.72, orbit) * this.sunSide;
    const gap = this.gap;
    const contact = 1 - smooth(0.01, 0.48, gap);

    if (this.landed) {
      this.tip.copy(this.impact);
      this.carrier?.localToWorld(this.tip);
    } else this.tip.copy(this.position).addScaledVector(this.surfaceOffset, 1 - smooth(0.2, 1.5, gap));
    this.chaseEye(camera.position.copy(this.tip), this.forward, this.right, chase, contact, azimuth, this.strikeSide);
    this.look.copy(this.tip).addScaledVector(this.forward, lerp(-0.02, 0.025, chase) - 0.032 * contact);
    camera.up.set(0, 1, 0);
    camera.lookAt(this.look);
    camera.fov = lerp(37, 46, chase) + 4 * contact;
    this.lens.distance = camera.position.distanceTo(this.look);
    this.lens.range = lerp(0.14, 0.45, chase);
    this.lens.bokeh = lerp(3.2, 0.8, chase);
    // Keep the tip on the ballistic path up to impact, then let the jacket sink into the surface.
    this.tip.addScaledVector(this.forward, this.after * 0.62);
  }
}
