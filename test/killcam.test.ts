import { expect, it } from 'vitest';
import * as THREE from 'three';
import { CollisionWorld } from '../src/core/collision';
import { KillCam } from '../src/core/killcam';
import type { Shot } from '../src/core/shot';
import { Tape } from '../src/core/tape';
import type { Actor, BodyZone } from '../src/core/types';

it('restores the playhead after scouting the fall and keeps the camera on a turning deck', () => {
  const deck = new THREE.Group();
  const body = new THREE.Group();
  deck.add(body);
  const target = {
    object: body,
    zonePosition(zone: BodyZone, out: THREE.Vector3) {
      return body.localToWorld(out.set(0, zone === 'head' ? 1.65 : zone === 'chest' ? 1.3 : 0.9, 0));
    },
  } as unknown as Actor;
  const shot = {
    hit: { time: 1 },
    replay(_time: number, _position: THREE.Vector3, velocity: THREE.Vector3) { velocity.set(0, 0, -1); },
  } as unknown as Shot;
  const tape = new Tape([deck]);
  for (const t of [0, 0.85, 1, 1.55, 1.95, 3]) {
    deck.position.x = 6 * t;
    deck.rotation.y = t;
    body.rotation.z = Math.min(Math.PI / 2, Math.max(0, t - 1) * 1.8);
    tape.record(t);
  }
  const camera = new THREE.PerspectiveCamera(45, 16 / 9);
  const cam = new KillCam(shot, tape, 0, target, 'chest', new CollisionWorld(), 250, [], deck);
  cam.update(0.1, 0.85, camera);
  expect(deck.position.x).toBeCloseTo(5.1);
  expect(body.rotation.z).toBeCloseTo(0);
  const anchor = deck.worldToLocal(camera.position.clone());
  for (let frame = 0; frame < 140; frame++) {
    cam.update(1 / 60, 1 / 60, camera);
    camera.updateMatrixWorld();
    expect(deck.worldToLocal(camera.position.clone()).distanceTo(anchor)).toBeLessThan(0.0001);
    const head = target.zonePosition('head', new THREE.Vector3()).project(camera);
    expect(Math.abs(head.x)).toBeLessThan(0.95);
    expect(Math.abs(head.y)).toBeLessThan(0.8);
  }
});
