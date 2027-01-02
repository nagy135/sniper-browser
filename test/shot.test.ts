import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { score } from '../src/core/score';
import { Ballistics, LOAD } from '../src/core/ballistics';
import { CollisionWorld } from '../src/core/collision';
import { Shot } from '../src/core/shot';
import type { ActorHit, ActorSystem } from '../src/core/types';

const ballistics = new Ballistics(LOAD, { temperatureC: 15, pressureHpa: 1013, humidity: 0.4 });
const still = (_p: THREE.Vector3, _t: number, out: THREE.Vector3) => out.set(0, 0, 0);

const slab = (z: number, breakable: boolean, y = 0): THREE.Mesh => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 0.02), new THREE.MeshBasicMaterial());
  m.position.set(0, y, z);
  m.userData = { breakable, surface: breakable ? 'glass' : 'concrete' };
  m.updateMatrixWorld(true);
  return m;
};
/** A sphere-shaped person of 0.3 m radius */
const person = (position: THREE.Vector3): ActorSystem => ({
  raycast(from: THREE.Vector3, to: THREE.Vector3): ActorHit | null {
    const p = new THREE.Line3(from, to).closestPointToPoint(position, true, new THREE.Vector3());
    return p.distanceTo(position) < 0.3 ? { actorId: 't', role: 'target', zone: 'chest', point: p, normal: new THREE.Vector3(0, 0, 1), distance: p.distanceTo(from) } : null;
  },
}) as unknown as ActorSystem;
const nobody = { raycast: () => null } as unknown as ActorSystem;
const forward = new THREE.Vector3(0, 0, -1);
const make = (world: CollisionWorld, actors: ActorSystem, direction = forward) => new Shot(new THREE.Vector3(), direction, direction, ballistics, world, actors, still, 0, 1);
const fly = (s: Shot, dt: number, each?: (time: number) => void) => {
  for (let t = 0; t < 5 && !s.update(dt); t += dt) each?.(t + dt);
  return s.hit!;
};
const world = (...m: THREE.Mesh[]) => {
  const w = new CollisionWorld();
  m.forEach((x) => w.addStatic(x));
  return w;
};

describe('shot', () => {
  it('passes glass but not the wall right behind it', () => {
    const s = make(world(slab(-20.5, true), slab(-21, false)), nobody);
    expect(fly(s, 1 / 60)).toMatchObject({ kind: 'world' });
    expect(s.glassBroken).toHaveLength(1);
  });
  it('breaks the pane in front of a person', () => {
    const s = make(world(slab(-50, true)), person(new THREE.Vector3(0, 0, -50.6)));
    expect(fly(s, 1 / 60)).toMatchObject({ kind: 'actor' });
    expect(s.glassBroken).toHaveLength(1);
  });
  it('flies exactly as predicted through two panes even when the caller drains the pane list', () => {
    const w = world(slab(-60, true), slab(-90, true), slab(-300, false));
    const predicted = make(w, nobody).predict({ id: 'none', velocity: new THREE.Vector3() });
    const live = make(w, nobody);
    const hit = fly(live, 1 / 60, () => (live.glassBroken.length = 0));
    if (predicted.kind !== 'world' || hit.kind !== 'world') throw new Error('expected wall hits');
    expect(hit.world.point.distanceTo(predicted.world.point)).toBeLessThan(1e-6);
  });
  it('hits a running target that it was predicted to hit, at any frame rate', () => {
    const velocity = new THREE.Vector3(4.6, 0, 0);
    const start = new THREE.Vector3(-1.95, -0.7, -300);
    const time = ballistics.solve(300, 0, 0, 100).time;
    const aim = start.clone().addScaledVector(velocity, time).add(new THREE.Vector3(0, 0.7, 0)).normalize();
    expect(make(world(), person(start), aim).predict({ id: 't', velocity }).kind).toBe('actor');
    for (const dt of [1 / 120, 1 / 60]) {
      const at = start.clone();
      const s = make(world(), person(at), aim);
      expect(fly(s, dt, () => at.addScaledVector(velocity, dt)).kind).toBe('actor');
    }
  });
  it('keeps a committed hit when the target changes step, but not when it runs away or gets into a car', () => {
    const run = (speed: number, visible = true) => {
      const at = new THREE.Vector3(0, -0.7, -300);
      const velocity = new THREE.Vector3(1.3, 0, 0);
      const aim = make(world(slab(-320, false)), person(at), new THREE.Vector3(0.0018, 0, -1).normalize());
      const predicted = make(world(slab(-320, false)), person(at), new THREE.Vector3(0.0018, 0, -1).normalize()).predict({ id: 't', velocity });
      if (predicted.kind !== 'actor') throw new Error('expected a predicted hit');
      aim.commit(predicted.actor, predicted.time, velocity, { position: at, visible });
      return fly(aim, 1 / 120, () => (at.x += speed / 120)).kind;
    };
    expect(run(0)).toBe('actor');
    expect(run(-4)).toBe('world');
    expect(run(0, false)).toBe('world');
  });
  it('replays the flight without a jump and ends on the hit, even when the target shifted meanwhile', () => {
    const at = new THREE.Vector3(0, -0.7, -300);
    const aim = make(world(), person(at));
    const predicted = make(world(), person(at)).predict({ id: 't', velocity: new THREE.Vector3() });
    if (predicted.kind !== 'actor') throw new Error('expected a predicted hit');
    aim.commit(predicted.actor, predicted.time, new THREE.Vector3(), { position: at, visible: true });
    const hit = fly(aim, 1 / 120, () => (at.x += 0.008));
    if (hit.kind !== 'actor') throw new Error('expected a hit');
    const p = new THREE.Vector3(), v = new THREE.Vector3(), last = new THREE.Vector3();
    for (let i = 0; i <= 600; i++) {
      aim.replay((hit.time * i) / 600, p, v);
      if (i) expect(p.distanceTo(last)).toBeLessThan((1000 * hit.time) / 600);
      last.copy(p);
    }
    expect(p.distanceTo(hit.actor.point)).toBeLessThan(1e-6);
  });
});

describe('score', () => {
  it('counts an unresolved round when the player leaves immediately after a hit', () => {
    const result = score({
      missionId: 'm', success: true, reason: '', time: 60, detected: false, difficulty: 'marksman', extra: [], shotsFired: 2,
      shots: [{ range: 400, zone: 'chest', outcome: 'target', flightTime: 0.6, impactVelocity: 620, drop: 1, windDrift: 0,
        magnification: 8, stance: 'prone', heldBreath: true, heartRate: 60, high: 0 }],
    });
    expect(result.shotsFired).toBe(2);
    expect(result.shots).toHaveLength(1);
    expect(result.breakdown.find((b) => b.label === 'Rounds used')).toMatchObject({ value: '2', points: 100 });
    expect(result.rating).toBe(1);
  });


  it('counts the lethal round when an earlier miss lands after it', () => {
    const base = { flightTime: 1, impactVelocity: 500, drop: 1, windDrift: 0, magnification: 8, stance: 'prone', heldBreath: true, heartRate: 60, high: 0 } as const;
    const r = score({ missionId: 'm', success: true, reason: '', time: 60, detected: false, difficulty: 'marksman', extra: [], shotsFired: 2, shots: [{ ...base, range: 400, zone: 'chest', outcome: 'target' }, { ...base, range: 1800, outcome: 'miss' }] });
    expect(r.breakdown.find((b) => b.label === 'Range')?.value).toBe('400 m');
    expect(r.breakdown.some((b) => b.label === 'Placement')).toBe(true);
  });
});
