import * as THREE from 'three';
import type { Actor, ActorHit, ActorSpec, ActorSystem } from '../core/types';
import { ActorImpl, disposeProp, type ActorHost } from './actor';
import { sharedAssets } from './assets';
import { CATALOGUE } from './catalogue';
import { Ragdoll } from './ragdoll';
import { capsuleNormal, rayCapsule } from './rig';
import { createWoundKit } from './wound';

export { CATALOGUE, CHARACTER_KEYS, CLIPS, PROPS, ACCESSORIES } from './catalogue';
export type { CatalogueEntry } from './catalogue';

export interface ActorSystemOptions {
  /** Mission flags for `waitFlag` steps */
  hasFlag?: (flag: string) => boolean;
  anisotropy?: number;
  /** Default '/assets/characters' (respects Vite's base) */
  basePath?: string;
}
export interface ActorSystemExt extends ActorSystem { /** Load models ahead of spawning */ preload(models: string[]): Promise<void> }

const o = new THREE.Vector3(), d = new THREE.Vector3(), c = new THREE.Vector3(), fw = new THREE.Vector3();

/** Throw a limb nobody sees while the mission loads. The first run of the simulation is many times slower than the next ones. */
function rehearse(a: ActorImpl): void {
  const pass = () => 0, bone = new THREE.Bone();
  new THREE.Group().add(bone);
  for (let i = 0; i < 4; i++) {
    const loose = Ragdoll.limb(a.bones, a.object.scale.x, {
      body: 'foreL', share: 0.6, gone: ['handL'], bones: [{ bone, from: 'L_Hand', body: 'handL' }],
      velocity: new THREE.Vector3(0, 1, -2), spin: new THREE.Vector3(5, 0, 2),
    }, pass, pass);
    for (let k = 0; k < 15; k++) loose.update(1 / 60);
  }
}

export function createActorSystem(options: ActorSystemOptions = {}): ActorSystemExt {
  const root = new THREE.Group(); root.name = 'actors'; const wound = createWoundKit(); root.add(wound.warm);
  const assets = sharedAssets(options.basePath ?? `${import.meta.env.BASE_URL}assets/characters`, options.anisotropy ?? 8);
  const actors = new Map<string, ActorImpl>(), listeners: ((a: Actor, e: string) => void)[] = [];
  let ground: (x: number, z: number, y?: number) => number = () => 0, disposed = false;
  const host: ActorHost = { ground: (x, z, y) => ground(x, z, y), emit: (a, e) => listeners.forEach((l) => l(a, e)), hasFlag: options.hasFlag ?? (() => false), meta: {}, wound };

  return {
    root,
    async preload(models) { await Promise.all(models.map((m) => assets.model(m))); },
    async spawn(spec: ActorSpec): Promise<Actor> {
      let key = spec.model; if (!CATALOGUE[key]) { console.warn(`[actors] unknown model "${key}", using man-jacket`); key = 'man-jacket'; }
      const [asset, clips] = await Promise.all([assets.model(key), assets.clips()]); host.meta = clips.meta;
      const a = new ActorImpl(spec, asset, host); if (disposed) { a.dispose(); return a; }
      actors.get(spec.id)?.dispose(); actors.set(spec.id, a); root.add(a.object, a.dropped); a.object.updateMatrixWorld(true); if (spec.role === 'target') rehearse(a); return a;
    },
    get: (id) => actors.get(id),
    all: () => [...actors.values()],
    raycast(from, to): ActorHit | null {
      d.subVectors(to, from); const len = d.length(); if (len < 1e-6) return null; d.divideScalar(len); let best: ActorHit | null = null, limit = len;
      for (const a of actors.values()) {
        if (!a.visible) continue; const reach = a.alive ? 1.5 : 4;
        c.copy(a.position); c.y += a.alive ? 0.95 : 0.3; const t = THREE.MathUtils.clamp(o.subVectors(c, from).dot(d), 0, len); if (o.copy(from).addScaledVector(d, t).distanceToSquared(c) > reach * reach) continue;
        a.fresh();
        for (const cap of a.capsules) { if (cap.gone) continue; const h = rayCapsule(from, d, cap); if (h <= limit) { limit = h; const point = from.clone().addScaledVector(d, h); best = { actorId: a.id, role: a.spec.role, zone: cap.zone, side: cap.side, bone: cap.bone, point, normal: capsuleNormal(point, cap, new THREE.Vector3()), distance: h }; } }
      }
      return best;
    },
    update(dt, camera) {
      const cam = camera as THREE.PerspectiveCamera; const fov = THREE.MathUtils.degToRad(cam.isPerspectiveCamera ? cam.getEffectiveFOV() : 50); const half = Math.atan(Math.tan(fov / 2) * Math.hypot(1, cam.aspect || 1.78));
      cam.getWorldPosition(o); cam.getWorldDirection(fw);
      for (const a of actors.values()) {
        a.think(dt); if ((a.settled && !a.bleeding) || (!a.visible && a.alive)) continue;
        // Throttle by apparent size, so a distant actor in the scope still runs at full rate.
        c.copy(a.position); c.y += 0.95; c.sub(o); const dist = Math.max(0.1, c.length()); const off = c.angleTo(fw) - 1.2 / dist; const px = (1.8 / dist / (2 * Math.tan(fov / 2))) * 1080;
        const step = !a.alive ? 0 : off > half ? 0.2 : px > 45 ? 0 : px > 20 ? 1 / 30 : px > 9 ? 1 / 15 : 1 / 8;
        if (a.lag >= step) a.pose(a.lag);
      }
    },
    onEvent(cb) { listeners.push(cb); },
    setGround(fn) { ground = fn; },
    dispose() { disposed = true; for (const a of actors.values()) a.dispose(); actors.clear(); disposeProp(wound.warm); assets.releaseGpu(); listeners.length = 0; root.removeFromParent(); },
  };
}
