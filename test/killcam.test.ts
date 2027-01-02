import { expect, it } from 'vitest';
import * as THREE from 'three';
import { Bleeding, stainable } from '../src/actors/wounds';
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

function makeReplay(zone: BodyZone, range: number) {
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
  tape.record(time + 0.75);
  const camera = new THREE.PerspectiveCamera(45, 16 / 9);
  const cam = new KillCam(shot, tape, 0, target, zone, new CollisionWorld(), range);
  return { cam, camera, body, point, shot, target, tape };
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

it('frames the struck side, then stops at the end of a short recording', () => {
  for (const zone of ['arm', 'leg'] as const) {
    const { cam, camera, body, point } = makeReplay(zone, 350);
    body.position.x = 50; // The live actor moved on after recording stopped.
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

it('centres the foot itself above the replay bar even as the torso pitches forward, then widens for the fall', () => {
  const { camera, body, point, shot, target } = makeReplay('leg', 350);
  point.y = 0.05;
  const tape = new Tape([body]);
  tape.record(0);
  tape.record(0.5);
  body.rotation.z = Math.PI / 2;
  body.position.y = 0.15;
  tape.record(1.2);
  tape.record(3);
  const cam = new KillCam(shot, tape, 0, target, 'leg', new CollisionWorld(), 350);
  cam.update(0.5, 0.5, camera);
  for (let frame = 1; frame <= 240; frame++) {
    cam.update(1 / 60, cam.timeScale() / 60, camera);
    camera.updateMatrixWorld();
    if (frame >= 16 && frame <= 72) {
      const impact = point.clone().project(camera);
      expect(Math.abs(impact.y)).toBeLessThan(0.05);
      expect(Math.abs(impact.x)).toBeLessThan(0.05);
      expect(camera.position.distanceTo(point)).toBeGreaterThan(1.5);
      expect(camera.position.distanceTo(point)).toBeLessThan(2.5);
    }
    if (frame >= 125) {
      const head = target.zonePosition('head', new THREE.Vector3()).project(camera);
      expect(Math.abs(head.y)).toBeLessThan(0.8);
      expect(Math.abs(head.x)).toBeLessThan(0.95);
    }
  }
});

it('ramps through the recorded run, clears cover and slows again before the body lands', () => {
  for (const fps of [30, 60, 120]) for (const delay of [4.1, 6.3]) {
    const { shot, camera, body, target } = makeReplay('arm', 350);
    const tape = new Tape([body]);
    const fired = 84, impact = fired + 0.5, fell = impact + delay;
    tape.record(fired);
    tape.record(impact + 1.5);
    body.position.z = -9;
    tape.record(fell - 0.65);
    body.rotation.z = Math.PI / 2;
    body.position.y = 0.15;
    tape.record(fell);
    tape.record(fell + 2.4);
    // Cover on the struck side midway along the escape route.
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.6, 3));
    wall.position.set(-1.3, 0.8, -4.5);
    const world = new CollisionWorld();
    world.addStatic(wall);
    const cam = new KillCam(shot, tape, fired, target, 'arm', world, 350, [], null, fell);
    cam.update(0.5, 0.5, camera);
    let elapsed = 0, accelerated = 0, fastest = 0, landing = 0;
    while (!cam.finished && elapsed < 9) {
      const rate = cam.timeScale();
      fastest = Math.max(fastest, rate);
      if (rate > 1) accelerated += 1 / fps;
      cam.update(1 / fps, rate / fps, camera);
      elapsed += 1 / fps;
      if (elapsed < 1.2) expect(rate).toBeLessThan(0.2);
      if (elapsed < 1.65) continue;
      camera.updateMatrixWorld();
      const chest = target.zonePosition('chest', new THREE.Vector3());
      expect(world.raycast(camera.position, chest)).toBeNull();
      const projected = chest.project(camera);
      expect(Math.abs(projected.x)).toBeLessThan(0.8);
      expect(Math.abs(projected.y)).toBeLessThan(0.8);
      if (fired + cam.time >= fell && !landing) {
        expect(rate).toBeLessThan(0.65);
        landing = elapsed;
      }
    }
    expect(fastest).toBeGreaterThan(2);
    expect(accelerated).toBeGreaterThan(1);
    expect(accelerated).toBeLessThan(1.5);
    expect(landing).toBeGreaterThan(3.5);
    expect(landing).toBeLessThan(5);
    expect(elapsed - landing).toBeGreaterThan(0.7);
    expect(elapsed).toBeLessThan(8.2);
    expect(body.position.z).toBeCloseTo(-9);
    expect(body.rotation.z).toBeCloseTo(Math.PI / 2);
  }
});

it('reaches the last recorded pose when the fall has no ground contact event', () => {
  const { shot, camera, body, target } = makeReplay('arm', 350);
  const tape = new Tape([body]);
  tape.record(0);
  tape.record(4.5);
  body.position.y = -0.75;
  tape.record(8);
  const cam = new KillCam(shot, tape, 0, target, 'arm', new CollisionWorld(), 350);
  cam.update(0.5, 0.5, camera);
  for (let frame = 0; frame < 8 * 60 && !cam.finished; frame++) cam.update(1 / 60, cam.timeScale() / 60, camera);
  expect(cam.finished).toBe(true);
  expect(body.position.y).toBeCloseTo(-0.75);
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

/** One patch of cloth, with the top corner pulled towards the camera. */
function patch(point: THREE.Vector3, width: number, depth: number) {
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute([-width, -0.1, 0, width, -0.1, 0, 0, 0.1, 0], 3));
  shape.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0], 4));
  shape.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const mesh = new THREE.SkinnedMesh(shape, stainable(new THREE.MeshPhysicalMaterial()));
  const bottom = new THREE.Bone(), top = new THREE.Bone();
  mesh.add(bottom, top);
  mesh.bind(new THREE.Skeleton([bottom, top]));
  mesh.position.copy(point);
  top.position.z = depth;
  mesh.updateMatrixWorld(true);
  return mesh;
}

it('opens the cloth between moving vertices at the same point the replay reaches', () => {
  const { shot, tape, target, camera, point, body } = makeReplay('chest', 350);
  const cloth = patch(point, 0.12, 0.08);
  body.add(cloth);
  const wounds = new Bleeding([cloth]);
  wounds.hit(10, [{ at: point, from: 0.03, to: 0.1, hole: 0.011 }, { at: point.clone().setZ(-0.2), from: 0.06, to: 0.17 }]);
  const shader = { uniforms: {} as Record<string, { value: THREE.Vector4[] }>, vertexShader: '', fragmentShader: '' };
  cloth.material.onBeforeCompile(shader as never, null as never);
  const stain = shader.uniforms.uWounds.value[0];
  wounds.show(10);
  expect(Math.hypot(stain.x, stain.y, stain.z)).toBeLessThan(1e-6);
  expect(stain.w).toBe(0.03);
  wounds.show(9);
  expect(stain.w).toBe(0);
  wounds.show(10);
  expect(stain.w).toBe(0.03);
  const cam = new KillCam(shot, tape, 0, target, 'chest', new CollisionWorld(), 350);
  cam.update(0.5, 0.5, camera);
  expect(cam.tip.distanceTo(point.clone().setZ(0.04))).toBeLessThan(1e-6);
  expect(cam.struck).toBe(false);
  cam.update(0, 0, camera);
  expect(cam.struck).toBe(false);
  cam.update(1 / 60, cam.timeScale() / 60, camera);
  expect(cam.struck).toBe(true);
  cam.update(1 / 60, cam.timeScale() / 60, camera);
  expect(cam.struck).toBe(false);
});

it('switches sides when a sleeve covers the tip and tucks in when both views are blocked', () => {
  for (const both of [false, true]) {
    const { cam, camera, point, body } = makeReplay('chest', 350);
    for (const side of both ? [-1, 1] : [-1]) {
      const sleeve = patch(point.clone().add(new THREE.Vector3(side * 0.064, 0.012, 0.08)), 0.026, 0);
      body.add(sleeve);
    }
    cam.update(0.5, 0.5, camera);
    const eye = camera.position.clone().sub(point);
    if (both) expect(Math.abs(eye.x)).toBeLessThan(0.05);
    else expect(eye.x).toBeGreaterThan(0.1);
    expect(cam.tip.distanceTo(point)).toBeLessThan(1e-6);
  }
});
