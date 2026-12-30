/**
 * Point-mass external ballistics with the G7 drag model, air density and a full 3D wind vector.
 * The cartridge is a fictional long-range round in the .338 class.
 */
import * as THREE from 'three';

export interface Load {
  muzzleVelocity: number; // m/s
  bcG7: number; // lb/in²
  massGrams: number;
  /** Height of the optical axis above the bore, metres */
  sightHeight: number;
}

export const LOAD: Load = { muzzleVelocity: 838, bcG7: 0.381, massGrams: 19.4, sightHeight: 0.055 };

export interface Air {
  temperatureC: number;
  pressureHpa: number;
  humidity: number; // 0–1
}

const G = 9.80665;

/** G7 standard drag: Mach, Cd */
const G7: readonly (readonly [number, number])[] = [
  [0, 0.1198], [0.5, 0.1194], [0.7, 0.1201], [0.8, 0.1242], [0.85, 0.1306], [0.9, 0.1464], [0.925, 0.166], [0.95, 0.2054],
  [0.975, 0.2993], [1, 0.3803], [1.025, 0.4015], [1.05, 0.4043], [1.1, 0.4014], [1.2, 0.3884], [1.3, 0.3732], [1.4, 0.3579],
  [1.5, 0.344], [1.6, 0.3315], [1.8, 0.3101], [2, 0.298], [2.2, 0.2864], [2.4, 0.2752], [2.6, 0.2647], [2.8, 0.2552], [3, 0.2466], [4, 0.2094],
];

export function dragG7(mach: number): number {
  let i = 1;
  while (i < G7.length - 1 && G7[i][0] < mach) i++;
  const [m0, c0] = G7[i - 1];
  const [m1, c1] = G7[i];
  return c0 + (c1 - c0) * Math.min(1, Math.max(0, (mach - m0) / (m1 - m0)));
}

export function airDensity(a: Air): number {
  const t = a.temperatureC + 273.15;
  const saturation = 610.94 * Math.exp((17.625 * a.temperatureC) / (a.temperatureC + 243.04));
  const vapour = a.humidity * saturation;
  return (a.pressureHpa * 100 - vapour) / (287.05 * t) + vapour / (461.495 * t);
}

export const speedOfSound = (a: Air): number => 331.3 * Math.sqrt(1 + a.temperatureC / 273.15);

export type WindFn = (position: THREE.Vector3, time: number, out: THREE.Vector3) => THREE.Vector3;

export interface Bullet {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  time: number;
}

const relative = new THREE.Vector3();
const wind = new THREE.Vector3();
const accel = new THREE.Vector3();
const mid = new THREE.Vector3();

export class Ballistics {
  private readonly k: number;
  readonly sound: number;
  private readonly zeroCache = new Map<number, number>();

  constructor(readonly load: Load, readonly air: Air) {
    this.k = (airDensity(air) * Math.PI) / (8 * load.bcG7 * 703.07);
    this.sound = speedOfSound(air);
  }

  private acceleration(velocity: THREE.Vector3, w: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    relative.copy(velocity).sub(w);
    const speed = relative.length();
    out.copy(relative).multiplyScalar(-this.k * dragG7(speed / this.sound) * speed);
    out.y -= G;
    return out;
  }

  /** Midpoint integration; accurate to millimetres at 1 km with steps up to about 5 ms. */
  step(b: Bullet, dt: number, windAt?: WindFn, clock = 0): void {
    if (windAt) windAt(b.position, clock, wind);
    else wind.set(0, 0, 0);
    this.acceleration(b.velocity, wind, accel);
    mid.copy(b.velocity).addScaledVector(accel, dt / 2);
    b.position.addScaledVector(mid, dt);
    this.acceleration(mid, wind, accel);
    b.velocity.addScaledVector(accel, dt);
    b.time += dt;
  }

  /** Height of the bullet relative to the line of sight at a distance along it. */
  private missAt(range: number, boreAngle: number, incline: number, crosswind: number): { up: number; right: number; time: number; speed: number } {
    const w = new THREE.Vector3(crosswind, 0, 0);
    const los = new THREE.Vector3(0, Math.sin(incline), -Math.cos(incline));
    const up = new THREE.Vector3(0, Math.cos(incline), Math.sin(incline));
    const b: Bullet = {
      position: up.clone().multiplyScalar(-this.load.sightHeight),
      velocity: los.clone().multiplyScalar(Math.cos(boreAngle)).addScaledVector(up, Math.sin(boreAngle)).multiplyScalar(this.load.muzzleVelocity),
      time: 0,
    };
    const dt = 1 / 500;
    const previous = b.position.clone();
    let travelled = 0;
    for (let i = 0; i < 5000; i++) {
      previous.copy(b.position);
      this.step(b, dt, (_p, _t, out) => out.copy(w));
      const next = b.position.dot(los);
      if (next >= range) {
        const f = (range - travelled) / (next - travelled);
        previous.lerp(b.position, f);
        return { up: previous.dot(up), right: previous.x, time: b.time - dt * (1 - f), speed: b.velocity.length() };
      }
      travelled = next;
    }
    return { up: -Infinity, right: 0, time: b.time, speed: b.velocity.length() };
  }

  /** Bore angle above the line of sight that hits the point of aim. */
  boreAngle(range: number, incline = 0): number {
    let angle = 0.002;
    for (let i = 0; i < 8; i++) {
      const miss = this.missAt(range, angle, incline, 0).up;
      angle -= miss / range;
      if (Math.abs(miss) < 0.0005) break;
    }
    return angle;
  }

  zeroAngle(zeroRange: number): number {
    let a = this.zeroCache.get(zeroRange);
    if (a === undefined) {
      a = this.boreAngle(zeroRange);
      this.zeroCache.set(zeroRange, a);
    }
    return a;
  }

  /** Turret solution. `crosswind` in m/s, positive blows to the right; the answer is the dial, positive = right. */
  solve(range: number, incline: number, crosswind: number, zeroRange: number): { elevationMil: number; windageMil: number; time: number; speed: number } {
    const angle = this.boreAngle(range, incline);
    const shot = this.missAt(range, angle, incline, crosswind);
    return {
      elevationMil: (angle - this.zeroAngle(zeroRange)) * 1000,
      windageMil: (-shot.right / range) * 1000,
      time: shot.time,
      speed: shot.speed,
    };
  }
}
