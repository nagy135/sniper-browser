/** Cars on straight lanes and parked cars for the city missions. */
import * as THREE from 'three';
import type { MissionContext } from '../core/types';
import { createVehicle, type VehicleKind, type VehiclePart } from '../world/vehicles';
import { lightPools, ticker } from './city-kit';

export interface Lane { from: [number, number]; to: [number, number]; y: number; cars: number; speed: number; seed: number }
const PAINT = ['#15171a', '#3a3f45', '#8d9196', '#1d2a3c', '#4a1614', '#c9c8c2'];
const KIND: VehicleKind[] = ['sedan', 'suv', 'sedan', 'van', 'sedan'];

export async function traffic(ctx: MissionContext, lanes: Lane[], parked: { x: number; z: number; yaw: number }[] = [], y = 0): Promise<void> {
  const moving: { car: VehiclePart; lane: Lane; t: number; length: number; v: number }[] = [];
  await Promise.all([
    ...lanes.flatMap((lane) => Array.from({ length: lane.cars }, async (_, i) => {
      const seed = lane.seed + i, car = await createVehicle({ kind: KIND[seed % 5], color: PAINT[seed % 6], dirt: 0.15, headlights: true, taillights: true, seed });
      const length = Math.hypot(lane.to[0] - lane.from[0], lane.to[1] - lane.from[1]);
      const pool = lightPools([{ x: 0, y: 0.14, z: car.size.z / 2 + 5, r: 6.5, color: [0.7, 0.62, 0.5] }]);
      car.object.add(pool); car.object.rotation.y = Math.atan2(lane.to[0] - lane.from[0], lane.to[1] - lane.from[1]);
      ctx.addDynamic(car.object, { collide: false, shadow: false });
      moving.push({ car, lane, length, v: lane.speed * (0.92 + ((seed * 37) % 17) / 100), t: ((i + 0.3 + ((seed * 13) % 10) / 25) / lane.cars) * length });
    })),
    ...parked.map(async (p, i) => { const car = await createVehicle({ kind: KIND[(i * 3) % 5], color: PAINT[(i * 5 + 1) % 6], dirt: 0.2, headlights: false, taillights: false, seed: i + 50 }); car.object.position.set(p.x, y, p.z); car.object.rotation.y = (p.yaw * Math.PI) / 180; ctx.addStatic(car.object, { collide: false }); }),
  ]);
  const anchor = new THREE.Object3D(); ctx.scene.add(anchor);
  ticker(anchor, (dt) => {
    for (const m of moving) { m.t += m.v * dt; if (m.t > m.length) m.t -= m.length; const k = m.t / m.length; m.car.object.position.set(m.lane.from[0] + (m.lane.to[0] - m.lane.from[0]) * k, m.lane.y, m.lane.from[1] + (m.lane.to[1] - m.lane.from[1]) * k); m.car.drive(m.v * dt); }
  });
}
