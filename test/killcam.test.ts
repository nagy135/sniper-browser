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
    hit: { time: 1, speed: 750, kind: 'actor', actor: { point: new THREE.Vector3(6, 1.3, 0) } },
    bullet: { velocity: new THREE.Vector3(0, 0, -750) },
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
  // The chase holds through contact before cutting to the uninterrupted fall view.
  cam.update(0.15, 0.15, camera);
  expect(cam.struck).toBe(true);
  expect(cam.tip.distanceTo(new THREE.Vector3(6, 1.3, 0))).toBeLessThan(1e-6);
  cam.update(0.3, 0.005, camera);
  expect(cam.showBullet).toBe(false);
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

function makeReplay(zone: BodyZone, range: number, until?: number) {
  const body = new THREE.Group();
  const target = {
    object: body,
    zonePosition(zone: BodyZone, out: THREE.Vector3) {
      if (zone === 'arm' || zone === 'leg') throw new Error('zonePosition would select the wrong limb');
      return body.localToWorld(out.set(0, zone === 'head' ? 1.65 : zone === 'chest' ? 1.3 : 0.9, 0));
    },
  } as unknown as Actor;
  const point = new THREE.Vector3(-0.25, zone === 'leg' ? 0.45 : 1.3, 0);
  const speed = 700, time = range / speed;
  const shot = {
    hit: { kind: 'actor', time, speed, actor: { point, side: 'R' } },
    bullet: { velocity: new THREE.Vector3(0, 0, -speed) },
    replay(t: number, pos: THREE.Vector3, velocity: THREE.Vector3) {
      pos.copy(point).setZ(Math.max(0, range - t * speed));
      velocity.set(0, 0, -speed);
    },
  } as unknown as Shot;
  const tape = new Tape([body]);
  tape.record(0);
  tape.record(2);
  body.position.x = 50;
  tape.record(7);
  const camera = new THREE.PerspectiveCamera(45, 16 / 9);
  const cam = new KillCam(shot, tape, 0, target, zone, new CollisionWorld(), range, [], null, until);
  return { cam, camera, body, point };
}

it('keeps the round in frame and slows for the final metres without stretching the replay', () => {
  for (const range of [220, 1150]) for (const fps of [60, 120]) {
    const { cam, camera, point } = makeReplay('chest', range);
    let elapsed = 0, approach = 0;
    while (!cam.landed && elapsed < 7) {
      cam.update(1 / fps, cam.timeScale() / fps, camera);
      elapsed += 1 / fps;
      if (cam.position.distanceTo(point) < 3) approach += 1 / fps;
      camera.updateMatrixWorld();
      const p = cam.tip.clone().project(camera);
      expect(Math.abs(p.x)).toBeLessThan(0.85);
      expect(Math.abs(p.y)).toBeLessThan(0.8);
    }
    expect(cam.struck && cam.showBullet).toBe(true);
    expect(cam.tip.distanceTo(point)).toBeLessThan(1e-6);
    expect(approach).toBeGreaterThan(0.6);
    expect(elapsed).toBeLessThan(3.3 + range / 460);
    expect(cam.skippable).toBe(true);
    const eye = camera.position.clone();
    cam.update(0.05, 0.05 * cam.timeScale(), camera);
    expect(cam.struck).toBe(false);
    expect(camera.position.distanceTo(eye)).toBeLessThan(0.001);
  }
});

it('frames the struck side, then stops at the requested tape pose even if the actor runs on', () => {
  for (const zone of ['arm', 'leg'] as const) {
    const { cam, camera, body, point } = makeReplay(zone, 350, 1.25);
    cam.update(0.5, 0.5, camera);
    cam.update(0.5, 0.01, camera);
    camera.updateMatrixWorld();
    expect(camera.position.x).toBeLessThan(point.x);
    expect(Math.abs(point.clone().project(camera).y)).toBeLessThan(0.01);
    expect(Math.tan(camera.fov * Math.PI / 360) * 2 * camera.position.distanceTo(point)).toBeCloseTo(1.5);
    for (let i = 0; i < 240 && !cam.finished; i++) cam.update(1 / 60, cam.timeScale() / 60, camera);
    expect(cam.finished).toBe(true);
    expect(body.position.x).toBe(0);
  }
});

it('does not stall when the last recorded step only travelled two centimetres', () => {
  const { cam, camera, point } = makeReplay('chest', 350);
  cam.shot.replay = (time, pos, velocity) => {
    pos.copy(point).setZ((0.5 - time) * 10);
    velocity.set(0, 0, -700);
  };
  cam.update(0.1, 0.498, camera);
  expect(cam.skippable).toBe(false);
  let frames = 0;
  while (!cam.landed && frames < 30) {
    cam.update(1 / 60, cam.timeScale() / 60, camera);
    frames++;
  }
  expect(frames).toBeGreaterThan(2);
  expect(frames).toBeLessThan(9);
});
