/** Vehicles for the quarry: kit vehicles plus a small driver that follows a curve. */
import * as THREE from 'three';
import { createVehicle, type VehiclePart } from '../world/vehicles';

export const createTipper = (color = '#8f8a80', cargoColor = '#9a5a22', dirt = 0.7) => createVehicle({ kind: 'tipper-truck', color, cargoColor, dirt, seed: color.length + cargoColor.charCodeAt(2) });
export const createCar = (color = '#14161a') => createVehicle({ kind: 'sedan', color, dirt: 0.35, headlights: true, taillights: true, beams: 0.5, seed: 4 });

const at = new THREE.Vector3(), dir = new THREE.Vector3(), ahead = new THREE.Vector3();
/** Puts the vehicle at fraction t of the curve, pitched to the ground, wheels rolling and steering */
export function follow(car: VehiclePart, curve: THREE.CatmullRomCurve3, t: number, ground: (x: number, z: number) => number): void {
  curve.getPointAt(t, at);
  curve.getTangentAt(t, dir);
  curve.getTangentAt(Math.min(1, t + 0.03), ahead);
  const o = car.object, moved = Math.hypot(at.x - o.position.x, at.z - o.position.z);
  const front = ground(at.x + dir.x * 1.4, at.z + dir.z * 1.4), back = ground(at.x - dir.x * 1.4, at.z - dir.z * 1.4);
  o.position.set(at.x, (front + back) / 2, at.z);
  o.rotation.set(-Math.atan2(front - back, 2.8), Math.atan2(dir.x, dir.z), 0, 'YXZ');
  if (moved < 20) car.drive(moved);
  car.steer(THREE.MathUtils.clamp((dir.z * ahead.x - dir.x * ahead.z) * 2, -0.5, 0.5));
}
