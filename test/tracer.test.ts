import { expect, it } from 'vitest';
import * as THREE from 'three';
import { Ballistics, LOAD } from '../src/core/ballistics';
import { CollisionWorld } from '../src/core/collision';
import { Shot } from '../src/core/shot';
import { Tracer } from '../src/core/tracer';
import type { ActorSystem } from '../src/core/types';

const still = new THREE.Vector3();
const forward = new THREE.Vector3(0, 0, -1);

function flight(time: number) {
  const shot = new Shot(new THREE.Vector3(0, -0.055, 0), forward, forward,
    new Ballistics(LOAD, { temperatureC: 15, pressureHpa: 1013, humidity: 0.4 }),
    new CollisionWorld(), { raycast: () => null } as unknown as ActorSystem, (_p, _t, out) => out.set(0, 0, 0), 0, 1);
  shot.update(time);
  return shot;
}

const at = (mesh: THREE.Mesh, i: number) => new THREE.Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position'), i);
const across = (mesh: THREE.Mesh, i: number) => at(mesh, i).lerp(at(mesh, i + 1), 0.5);

it('keeps the head on the actual round and gives it a pixel floor at every zoom and range', () => {
  const root = new THREE.Group(), tracer = new Tracer(root, new THREE.Color());
  const mesh = root.children[0] as THREE.Mesh;
  for (const fov of [65, 12, 1.8]) for (const t of [0.26, 1.84, 3.99]) {
    const shot = flight(t);
    const camera = new THREE.PerspectiveCamera(fov, 16 / 9);
    tracer.follow(shot);
    tracer.update(0, still, camera, 720);
    expect(across(mesh, 0).lerp(across(mesh, 2), 1.6 / 2.6).distanceTo(shot.bullet.position)).toBeLessThan(0.0002);
    const a = at(mesh, 0).project(camera), b = at(mesh, 1).project(camera);
    expect(Math.hypot((a.x - b.x) * 640, (a.y - b.y) * 360)).toBeGreaterThan(27);
    expect(mesh.geometry.drawRange.count).toBeLessThanOrEqual(mesh.geometry.index!.count);
    expect(mesh.material).toMatchObject({ fog: true, depthTest: true, depthWrite: false });
    tracer.clear();
  }
});

it('follows independent tracks, lets the wake widen and drift after impact, then reuses it', () => {
  const root = new THREE.Group(), tracer = new Tracer(root, new THREE.Color());
  const camera = new THREE.PerspectiveCamera(20);
  const a = flight(0.28), b = flight(0.13);
  tracer.follow(a);
  tracer.follow(a);
  tracer.follow(b);
  tracer.update(0, still, camera, 720);
  expect(root.children.filter((m) => m.visible)).toHaveLength(2);
  const [first, second] = root.children as THREE.Mesh[];
  const last = 4 + 2 * (a.track.length - 2);
  expect(across(first, last).distanceTo(a.bullet.position)).toBeLessThan(0.0001);
  const width = at(first, last).distanceTo(at(first, last + 1));
  a.hit = { kind: 'lost', time: a.bullet.time, speed: a.bullet.velocity.length() };
  tracer.update(0.5, new THREE.Vector3(4, 0, 0), camera, 720);
  expect(across(first, last).x).toBeGreaterThan(0.1);
  expect(at(first, last).distanceTo(at(first, last + 1))).toBeGreaterThan(width);
  expect(first.geometry.drawRange.start).toBe(6);
  tracer.update(0.6, still, camera, 720);
  expect(first.visible).toBe(false);
  expect(second.visible).toBe(true);
  tracer.follow(flight(0.1));
  expect(root.children).toHaveLength(2);
  tracer.clear();
  expect(root.children.every((m) => !m.visible)).toBe(true);
});

it('holds a glow at the edge of the glass while the round is outside it', () => {
  const root = new THREE.Group(), tracer = new Tracer(root, new THREE.Color()), mesh = root.children[0] as THREE.Mesh;
  const camera = new THREE.PerspectiveCamera(1.8, 16 / 9), shot = flight(0.5);
  const seen = (pitch: number) => {
    camera.rotation.x = pitch; camera.updateMatrixWorld(true);
    tracer.follow(shot); tracer.update(0, still, camera, 720, 0.85);
    const head = across(mesh, 0).lerp(across(mesh, 2), 1.6 / 2.6), p = head.clone().project(camera);
    return { head, r: Math.hypot(p.x * camera.aspect, p.y), y: p.y };
  };
  const on = Math.atan2(shot.bullet.position.y, -shot.bullet.position.z);
  expect(seen(on).head.distanceTo(shot.bullet.position)).toBeLessThan(0.0002);
  for (const off of [-0.03, 0.03]) {
    const { r, y } = seen(on + off);
    expect(r).toBeCloseTo(0.85, 2);
    expect(Math.sign(y)).toBe(-Math.sign(off));
  }
});
