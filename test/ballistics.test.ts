import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Ballistics, LOAD, airDensity } from '../src/core/ballistics';

const air = { temperatureC: 15, pressureHpa: 1013.25, humidity: 0 };

describe('ballistics', () => {
  const b = new Ballistics(LOAD, air);
  it('uses standard sea-level density', () => expect(airDensity(air)).toBeCloseTo(1.225, 2));
  it('is zero at the zero range', () => {
    const s = b.solve(200, 0, 0, 200);
    expect(Math.abs(s.elevationMil)).toBeLessThan(0.01);
  });
  it('matches published .338-class drop at 1000 m from a 100 m zero (about 8.5–10 mil)', () => {
    const s = b.solve(1000, 0, 0, 100);
    expect(s.elevationMil).toBeGreaterThan(7.8);
    expect(s.elevationMil).toBeLessThan(10);
    expect(s.time).toBeGreaterThan(1.35);
    expect(s.time).toBeLessThan(1.75);
  });
  it('drifts with the wind and asks for the opposite dial', () => {
    const s = b.solve(600, 0, 5, 100);
    expect(s.windageMil).toBeLessThan(-0.7);
    expect(s.windageMil).toBeGreaterThan(-2);
  });
  it('needs less elevation on steep angles', () => {
    expect(b.solve(600, 0.6, 0, 100).elevationMil).toBeLessThan(b.solve(600, 0, 0, 100).elevationMil);
  });
  it('integration is stable for frame-sized steps', () => {
    const run = (dt: number) => {
      const s = { position: new THREE.Vector3(), velocity: new THREE.Vector3(0, 0, -LOAD.muzzleVelocity), time: 0 };
      while (s.position.z > -800) b.step(s, dt);
      return s.position.y;
    };
    expect(Math.abs(run(1 / 1000) - run(1 / 240))).toBeLessThan(0.12);
  });
});
