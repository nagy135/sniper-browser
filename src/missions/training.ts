/** Training: people stand on a shooting range, face the shooter and react to nothing. Opened from the menu, not part of the campaign. */
import * as THREE from 'three';
import { vectorToBearing } from '../core/math';
import type { ActorSpec, MissionDef } from '../core/types';
import { createGrass, createTerrain, fbm, paint, scatter, smooth } from '../world';
import { texture } from './m01-build';

/** Distance, bearing in degrees and model. The rows are staggered, so nobody stands in front of anybody else. */
const PEOPLE: [range: number, bearing: number, model: string][] = [
  [25, -12, 'suit-navy'], [25, -4, 'lumberjack'], [25, 4, 'business-woman-burgundy'], [25, 12, 'man-jacket'],
  [50, -14.5, 'worker-hivis-yellow'], [50, -8, 'waiter'], [50, 0, 'elder-blazer'], [50, 8, 'woman-cardigan'], [50, 14.5, 'farmer-vest'],
  [100, -6, 'suit-black'], [100, -2, 'worker-hivis-orange'], [100, 2, 'man-sweater'], [100, 6, 'business-woman-charcoal'],
  [200, -10, 'waistcoat-bald'], [200, 10, 'party-woman-dark'],
  [300, -5.1, 'worker-overalls'], [300, 5.1, 'suit-charcoal'],
];
/** Where the board with the distance of each row stands */
const BOARDS: [range: number, bearing: number][] = [[25, 18], [50, -19], [100, 11.8], [200, -11.8], [300, 7]];
/** Seconds until somebody new takes the place of a person who fell */
const REPLACE = 9;
const MOUND = 1.5;

/** A level range between two banks, closed by a high one. The shooter sits on a low mound. */
export function rangeHeight(x: number, z: number): number {
  const side = smooth(46, 62, Math.abs(x)) * (1 - smooth(70, 92, Math.abs(x))) * 5 * (1 - smooth(20, 45, z));
  const end = smooth(-322, -340, z) * (1 - smooth(-352, -376, z)) * 9 * (1 - smooth(70, 110, Math.abs(x)));
  const far = smooth(90, 420, Math.hypot(x, z + 160)) * (fbm(x, z, 260, 4) * 16 + 5);
  return Math.max(side, end) + far + fbm(x, z, 20, 3) * 0.1 * smooth(8, 20, Math.hypot(x, z)) + MOUND * (1 - smooth(4, 13, Math.hypot(x, z)));
}

const placeAt = (range: number, bearing: number): [number, number] => [Math.sin(THREE.MathUtils.degToRad(bearing)) * range, -Math.cos(THREE.MathUtils.degToRad(bearing)) * range];

function specs(ground: (x: number, z: number) => number): ActorSpec[] {
  return PEOPLE.map(([range, bearing, model], i) => {
    const [x, z] = placeAt(range, bearing);
    return {
      id: `dummy-${i + 1}`, model, role: 'civilian', position: [x, ground(x, z), z], face: vectorToBearing(new THREE.Vector3(-x, 0, -z)),
      script: [{ do: 'play', clip: i % 3 === 1 ? 'idle-1' : 'idle-breathe', seconds: 600 }],
    };
  });
}

/** A board beside each row that gives its distance */
function sign(range: number): THREE.Group {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 128;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#e9e5d8'; g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#23272a'; g.font = '700 84px Archivo, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(range), 128, 70);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const wood = paint('#6d5a45', { roughness: 0.9 }), group = new THREE.Group(), size = Math.max(1, range / 90);
  const board = new THREE.Mesh(new THREE.BoxGeometry(1.3 * size, 0.65 * size, 0.04), new THREE.MeshStandardMaterial({ map, roughness: 0.8 }));
  board.position.y = 1 + 0.325 * size;
  const posts = [-0.5, 0.5].map((s) => { const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1 + 0.65 * size, 0.08), wood); post.position.set(s * size, (1 + 0.65 * size) / 2, -0.06); return post; });
  for (const m of [board, ...posts]) { m.castShadow = m.receiveShadow = true; m.userData.surface = 'wood'; group.add(m); }
  return group;
}

export const mission: MissionDef = {
  id: 'training', index: 0, practice: true, codename: 'Training', location: 'Shooting range', localTime: '10:30', rangeLabel: '25 to 300 m', weatherLabel: 'Clear, light wind',
  pitch: 'People stand still and face you. Nobody reacts.', twist: '',
  brief: {
    situation: [], target: { name: 'Training', description: 'People stand still, face you and react to nothing. Ammunition never runs out.', tells: [] }, intel: [],
    objectives: ['Shoot anyone. Nobody will react.'], hints: [],
  },
  env: {
    hdri: 'partly_cloudy', hdriRotationDeg: 0, environmentIntensity: 0.75, backgroundIntensity: 1,
    sun: { azimuthDeg: 148, elevationDeg: 36, color: '#fff0dc', intensity: 4.2 },
    fog: { color: '#aebccb', sunColor: '#ffe6c4', density: 0.00035, heightFalloff: 0.01, baseHeight: 0, skyBlend: 0.7 }, exposure: 0.9,
    grade: { contrast: 1.02, saturation: 1, temperature: 0.03, shadowsTint: '#808080', highlightsTint: '#808080', vignette: 0.25, grain: 0.2 },
    bloom: { strength: 0.35, threshold: 1.1, radius: 0.7 }, mirage: 0.08, weather: {}, air: { temperatureC: 17, pressureHpa: 1013, humidity: 0.45 },
  },
  wind: { bearingDeg: 80, speed: 0.6, gust: 0.5, gustPeriod: 12 },
  aim: [],
  shooter: {
    position: [0, MOUND, 0], yawDeg: 0, pitchDeg: -2.2, stance: 'crouch', area: [[-3, -2], [3, -2], [3, 2.5], [-3, 2.5]],
    zeroRange: 100, magazine: 5, reserve: Infinity, minMagnification: 4, maxMagnification: 25,
  },

  async build(ctx) {
    ctx.progress(0.05, 'Levelling the range');
    const worn = (x: number, z: number) => Math.max(...BOARDS.map(([r]) => 1 - smooth(1.2, 2.6, Math.abs(Math.hypot(x, z) - r) + fbm(x, z, 5, 2) * 1.2))) * (1 - smooth(17, 21, Math.abs((Math.atan2(x, -z) * 180) / Math.PI)));
    const terrain = await createTerrain({
      size: 2600, center: [0, -250], height: rangeHeight, segments: 300,
      focus: [{ x: 0, z: 0, radius: 14, resolution: 0.4 }, { x: 0, z: -70, radius: 50, resolution: 1.2 }],
      layers: [
        { texture: texture('grass'), tint: '#b6c78c' },
        { texture: texture('grass_dry'), tint: '#d6d8b0', mask: (x, z) => smooth(-0.1, 0.35, fbm(x, z, 38, 4)) * 0.7 },
        { texture: texture('dirt', 'dry_ground'), tint: '#b9ab94', mask: (x, z) => worn(x, z) * 0.85 },
      ],
      macro: 0.6,
    });
    const ground = terrain.heightAt;
    ctx.addStatic(terrain.object);
    ctx.setGround((x, z) => ground(x, z));
    ctx.setReverb('open');
    for (const [range, bearing] of BOARDS) {
      const [x, z] = placeAt(range, bearing);
      const board = sign(range);
      board.position.set(x, ground(x, z), z);
      board.rotation.y = Math.atan2(-x, -z);
      ctx.addStatic(board);
    }

    ctx.progress(0.3, 'Planting trees');
    const beyond = (x: number, z: number) => (Math.abs(x) > 92 || z < -378 || z > 60 ? smooth(-0.3, 0.15, fbm(x, z, 70)) : 0);
    const [trees, near, turf] = await Promise.all([
      scatter({ model: ['oak_a', 'birch_a', 'oak_b', 'fir_a'], area: { x: 0, z: -260, width: 620, depth: 520 }, count: 520, spacing: 6, scale: [0.8, 1.3], mask: beyond, seed: 3, ground }),
      createGrass({ area: { x: 0, z: -2, radius: 13 }, ground, density: 42, height: [0.06, 0.16], width: 0.009, color: '#526a2b', tip: '#98a658', dry: '#b7a970', dryness: 0.3, softness: 0.6, mask: (x, z) => 1 - smooth(5, 13, Math.hypot(x, z + 2)), seed: 20 }),
      createGrass({ area: { x: 0, z: -58, width: 78, depth: 92 }, ground, density: 10, height: [0.05, 0.13], width: 0.011, color: '#546a2e', tip: '#9ba65c', dry: '#b7a877', dryness: 0.3, mask: (x, z) => smooth(4, 12, Math.hypot(x, z + 2)) * (1 - worn(x, z)), seed: 21 }),
    ]);
    ctx.addStatic(trees.object, { collide: false });
    for (const g of [near, turf]) ctx.addStatic(g.object, { collide: false });
    ctx.audio.ambience({ wind: 0.35, birds: 0.5 }, 2);

    ctx.progress(0.7, 'Calling people to the range');
    const people = specs(ground);
    await Promise.all(people.map((spec) => ctx.actors.spawn(spec)));
    const due = new Map<string, number>(), touched = new Set<string>();
    let now = 0;
    const replace = (id: string): void => {
      due.delete(id);
      touched.delete(id);
      void ctx.actors.spawn(people.find((spec) => spec.id === id)!);
    };
    return {
      targetId: '',
      update(dt) {
        now += dt;
        // One at a time: nobody notices a new person, but several in the same frame would
        for (const [id, at] of due) if (now >= at) { replace(id); break; }
      },
      onHit(actor, fatal) {
        touched.add(actor.id);
        if (fatal) due.set(actor.id, now + REPLACE);
      },
      reset() {
        for (const id of touched) due.set(id, 0);
      },
    };
  },
};
