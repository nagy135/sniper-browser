/** Inert stand-ins so the core can run while a module is missing or fails to load. */
import * as THREE from 'three';
import type { Actor, ActorHit, ActorSpec, ActorSystem, AudioSystem, BodyZone } from './types';

export function silentAudio(): AudioSystem {
  const handle = { move() {}, volume() {}, stop() {} };
  return { resume: async () => {}, setVolumes() {}, play() {}, ambience() {}, loop: () => handle, focus() {}, timeScale() {}, setListener() {}, update() {} };
}

class BoxActor implements Actor {
  readonly id: string;
  readonly object = new THREE.Group();
  readonly velocity = new THREE.Vector3();
  alive = true;
  alarmed = false;
  visible = true;
  constructor(readonly spec: ActorSpec) {
    this.id = spec.id;
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 1.3, 6, 16), new THREE.MeshStandardMaterial({ color: spec.role === 'target' ? '#7a3b2e' : '#4a5560' }));
    m.position.y = 0.88;
    m.castShadow = true;
    this.object.add(m);
    this.object.position.set(...spec.position);
  }
  get position(): THREE.Vector3 {
    return this.object.position;
  }
  zonePosition(zone: BodyZone, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.position).add(new THREE.Vector3(0, zone === 'head' ? 1.6 : 1.25, 0));
  }
  setScript(): void {}
  alarm(): void {
    this.alarmed = true;
  }
  kill(_h: ActorHit): void {
    this.alive = false;
    this.object.rotation.x = Math.PI / 2;
  }
}

export function boxActors(): ActorSystem {
  const root = new THREE.Group();
  const list: BoxActor[] = [];
  return {
    root,
    async spawn(spec) {
      const a = new BoxActor(spec);
      list.push(a);
      root.add(a.object);
      return a;
    },
    get: (id) => list.find((a) => a.id === id),
    all: () => list,
    raycast(from, to) {
      const line = new THREE.Line3(from, to);
      let best: ActorHit | null = null;
      for (const a of list)
        for (const [zone, y, r] of [['head', 1.6, 0.12], ['chest', 1.25, 0.22], ['pelvis', 0.85, 0.2], ['leg', 0.4, 0.18]] as [BodyZone, number, number][]) {
          const c = a.position.clone().add(new THREE.Vector3(0, y, 0));
          const p = line.closestPointToPoint(c, true, new THREE.Vector3());
          if (p.distanceTo(c) < r && (!best || p.distanceTo(from) < best.distance)) best = { actorId: a.id, role: a.spec.role, zone, point: p, normal: from.clone().sub(to).normalize(), distance: p.distanceTo(from) };
        }
      return best;
    },
    update() {}, onEvent() {}, setGround() {}, dispose() {},
  };
}
