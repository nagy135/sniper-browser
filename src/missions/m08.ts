/** The Long One: a dealer in stolen antiquities, 1,150 m across a desert wadi, nearly two seconds of flight. */
import * as THREE from 'three';
import { airDensity, Ballistics, LOAD } from '../core/ballistics';
import type { ActorSpec, ActorStep, EnvConfig, IntelItem, MissionDef, WindConfig } from '../core/types';
import { createDust, smooth } from '../world';
import { createVehicle } from '../world/vehicles';
import { createFlames, createSmoke, lightShadows, Route } from './m03-kit';
import { BALCONY, buildFort, buildHide, buildTerrain, dress, EDGE, floorAt, FORT_Z, height, LEVEL, ROOF, TERRACE, TRACK } from './m08-place';

const AIR: EnvConfig['air'] = { temperatureC: 35, pressureHpa: 975, humidity: 0.12 };
const ZERO = 100;
const WIND: WindConfig = { bearingDeg: 84, speed: 3.2, gust: 0.7, gustPeriod: 13 };
const ballistics = new Ballistics(LOAD, AIR);
const DOWNHILL = -Math.atan((EDGE - LEVEL - BALCONY) / 1150);
const at = (range: number, wind = 0) => ballistics.solve(range, DOWNHILL, wind, ZERO);
const reference = at(1150, 1);
const mil = (v: number): string => Math.abs(v).toFixed(1);
/** Standard-atmosphere altitude with the same air density */
const densityAltitude = Math.round((44330.8 * (1 - Math.pow(airDensity(AIR) / 1.225, 1 / 4.2559))) / 50) * 50;
const table: IntelItem[] = [1100, 1125, 1150, 1175].map((r) => { const s = at(r); return { label: `${r.toLocaleString('en-GB')} m`, value: `${mil(s.elevationMil)} mil up, ${s.time.toFixed(2)} s` }; });

const w = (x: number, z: number): [number, number] => [x, FORT_Z + z];
const w3 = (x: number, y: number, z: number): [number, number, number] => [x, LEVEL + y, FORT_Z + z];

export const mission: MissionDef = {
  id: 'm08', index: 8, codename: 'The Long One', location: 'Fort Asmareh, Dry Basin', localTime: '12:20', rangeLabel: '1,150 m', weatherLabel: 'Clear, 35 °C, heavy mirage',
  pitch: 'One man on a balcony, a desert between you, and nearly two seconds before the bullet arrives.',
  twist: `The bullet flies for ${reference.time.toFixed(1)} seconds and drops far below your crosshair. Dial the turrets.`,
  thumbnail: '/assets/ui/m08.webp',
  brief: {
    situation: [
      'Fort Asmareh was a caravan post. Now Lucan Merrin uses it as a packing room. Everything in that courtyard was cut out of somebody else’s ground.',
      'Merrin buys from armed diggers and sells to private collections. Last spring a survey team found one of his sites. None of the six came home.',
      'He has a buyer today. There is no way across the wadi without being seen, so you will not cross it. This is the longest shot we have ever asked for.',
    ],
    target: {
      name: 'Lucan Merrin', alias: 'the Curator',
      description: 'Dealer, mid sixties, white hair. Dark jacket over an open red shirt.',
      tells: ['Pale hat, dark jacket, red shirt', 'Stops and studies the pieces, hand on his chin', 'His buyer wears a pale hat too, but a suit with a tie', 'Never carries anything himself'],
    },
    intel: [
      { label: 'Range', value: '1,130 to 1,155 m, 3° downhill' },
      ...table,
      { label: 'Wind', value: `Left to right, about 3 m/s, small gusts. ${reference.windageMil === 0 ? '' : `${Math.abs(reference.windageMil).toFixed(2)} mil for each 1 m/s`}` },
      { label: 'Indicators', value: 'Red cloth on the tower, cooking smoke, dust on the terrace' },
      { label: 'Air', value: `${AIR.temperatureC} °C, density altitude ${densityAltitude.toLocaleString('en-GB')} m` },
    ],
    objectives: ['Find Merrin and stop him with one long shot'],
    hints: [
      'Range him with F, then dial elevation with the up arrow. One click is 0.1 mil.',
      `Fire soon after he settles. If he walks off while the bullet is in the air, it misses. It flies for nearly ${Math.ceil(reference.time)} seconds.`,
      `If he strolls across your view, lead him by about ${mil((1.0 * reference.time * 1000) / 1150)} mil.`,
      'Heat shimmer leans with the wind. Straight up means the wind has dropped.',
    ],
  },
  env: {
    hdri: 'desert_noon', hdriRotationDeg: 0, environmentIntensity: 1.75, backgroundIntensity: 1.9,
    sun: { azimuthDeg: 236, elevationDeg: 50, color: '#fff1dc', intensity: 5.2 },
    fog: { color: '#c3bcae', sunColor: '#f2dfc0', density: 0.00021, heightFalloff: 0.0035, baseHeight: 20, skyBlend: 0.75 },
    exposure: 1.2,
    grade: { contrast: 1.06, saturation: 1.0, temperature: 0.14, shadowsTint: '#7f7e82', highlightsTint: '#84817a', vignette: 0.32, grain: 0.26 },
    bloom: { strength: 0.3, threshold: 1.6, radius: 0.7 },
    mirage: 0.85, weather: { dust: 0.4 }, air: AIR,
  },
  wind: WIND,
  aim: [{ label: 'On the balcony', range: 1150, inclineDeg: -2.5, bearingDeg: 0.2, at: 42 }],
  shooter: {
    position: [0, EDGE, 0], yawDeg: 0, pitchDeg: -2.5, stance: 'prone', area: [[-1.9, -0.55], [3.2, -0.55], [3.2, 2.6], [-1.5, 2.6]],
    zeroRange: ZERO, magazine: 5, reserve: 5, minMagnification: 6, maxMagnification: 40,
  },
  timeLimit: 420,

  async build(ctx) {
    ctx.setReverb('open');
    ctx.progress(0.05, 'Desert');
    const terrain = await buildTerrain(ctx);
    ctx.progress(0.4, 'Fort');
    const [fort, , scenery] = await Promise.all([buildFort(ctx), buildHide(ctx), dress(ctx, terrain)]);
    ctx.progress(0.75, 'Vehicles');

    /* Small movement that shows the wind */
    const flag = createCloth(2.9, 1.7, '#9c2f22');
    flag.object.position.set(...fort.flag);
    const flames = createFlames(fort.fire, 0.5, 0.45);
    const cooking = createSmoke({ at: [fort.fire[0], fort.fire[1] + 0.9, fort.fire[2]], rate: 7, life: 9, size: [0.4, 5], rise: 1.5, color: '#a39c92', opacity: 0.4, spread: 0.25 });
    const plume = createSmoke({ at: [0, 0, 0], rate: 0, life: 6, size: [1.2, 9], rise: 0.8, color: '#c9ab80', opacity: 0.42, spread: 1.4, count: 90, drag: 0.7 });
    const devil = createSmoke({ at: [-240, 6, -830], rate: 9, life: 7, size: [2.5, 13], rise: 7, color: '#cdb084', opacity: 0.16, spread: 3, drag: 0.25 });
    const veil = createDust({ area: { x: 0, z: FORT_Z + 6, width: 150, depth: 70 }, ground: (x, z) => Math.max(height(x, z), LEVEL - 14), color: '#d2b488', opacity: 0.3, height: 1.1 });
    ctx.scene.add(flag.object, flames.object, cooking.object, plume.object, devil.object, veil.object);

    /* Vehicles: the buyer arrives, Merrin's own car waits by the gate */
    const [buyerCar, ownCar, truck, pickup] = await Promise.all([
      createVehicle({ kind: 'suv', color: '#d8d4c8', dirt: 0.75, seed: 31 }),
      createVehicle({ kind: 'suv', color: '#2c2f2b', dirt: 0.8, seed: 12 }),
      createVehicle({ kind: 'box-truck', color: '#7d6a48', cargoColor: '#a59a80', dirt: 0.9, seed: 5 }),
      createVehicle({ kind: 'pickup', color: '#8c8f88', dirt: 0.9, seed: 9 }),
    ]);
    for (const v of [buyerCar, ownCar, truck, pickup]) lightShadows(v.object);
    truck.object.position.set(...w3(22.5, 0, -4.6));
    truck.object.rotation.y = -Math.PI / 2;
    pickup.object.position.set(...w3(-33.5, 0, -12));
    pickup.object.rotation.y = 0.35;
    ctx.addStatic(truck.object);
    ctx.addStatic(pickup.object);
    const wait: [number, number] = [31, 7.6];
    ownCar.object.position.set(...w3(wait[0], 0, wait[1]));
    ownCar.object.rotation.y = Math.PI / 2 + 0.35;
    ctx.addDynamic(ownCar.object);
    ctx.addDynamic(buyerCar.object);
    const approach = new Route([...TRACK].reverse().slice(3).map(([x, z]) => [x, z] as [number, number]).concat([w(19.5, 0.6)]));
    const ARRIVE = 33;
    let rolled = 0;
    const driveBuyer = (t: number): boolean => {
      const p = Math.min(1, Math.max(0, t / ARRIVE));
      const s = approach.length * (p < 0.8 ? p * 1.111 : 1 - 0.1112 * ((1 - p) / 0.2) ** 2);
      const a = approach.sample(s), b = approach.sample(s + 3), c = approach.sample(s - 3);
      const y = floorAt(a.x, a.z);
      buyerCar.object.position.set(a.x, y, a.z);
      buyerCar.object.rotation.set(0, Math.atan2(b.x - c.x, b.z - c.z), 0);
      buyerCar.settle(floorAt);
      buyerCar.drive(s - rolled);
      rolled = s;
      return p >= 1;
    };
    driveBuyer(0);
    const engine = ctx.audio.loop('engine', { position: buyerCar.object.position.clone(), volume: 0.8, refDistance: 60 });
    const generator = ctx.audio.loop('generator', { position: new THREE.Vector3(...w3(34, 1, -24)), volume: 0.35, refDistance: 50 });
    ctx.audio.ambience({ wind: 0.34, birds: 0.05, music: 0.24 }, 2);

    /* People */
    const inside = w3(0, BALCONY, -12.6);
    const radio = (text: string, delay = 0) => ctx.say('Overwatch', text, { delay });
    /** Routine lines: pointless once he is running */
    const say = (text: string, delay = 0) => { if (!ctx.hasFlag('alarm')) radio(text, delay); };
    const routine: ActorStep[] = [
      // 1. Balcony
      { do: 'show' },
      { do: 'emit', event: 'balcony' },
      { do: 'walk', to: w(0, -8.3), speed: 1.0 },
      { do: 'play', clip: 'look-around', seconds: 5, face: 178 },
      { do: 'play', clip: 'phone', seconds: 13, face: 172 },
      { do: 'walk', to: w(4.3, -8.1), speed: 0.9 },
      { do: 'play', clip: 'thoughtful', seconds: 14, face: 165 },
      { do: 'walk', to: w(0, -8.5), speed: 1.0 },
      { do: 'walk', to: w(0, -12.6), speed: 1.1 },
      { do: 'hide' },
      { do: 'teleport', to: w3(0, 0, -13), face: 180 },
      { do: 'play', clip: 'idle-2', seconds: 3 },
      { do: 'show' },
      { do: 'emit', event: 'courtyard' },
      // 2. Crates
      { do: 'walk', to: w(0, -7), speed: 1.2 },
      { do: 'walk', to: w(6.6, 4.4), speed: 1.15 },
      { do: 'play', clip: 'thoughtful', seconds: 16, face: 25 },
      { do: 'play', clip: 'present', seconds: 6, face: 65 },
      { do: 'walk', to: w(11.6, 4.7), speed: 0.8 },
      { do: 'play', clip: 'thoughtful', seconds: 14, face: 350 },
      // 3. Awning
      { do: 'walk', to: w(0, 6.2), speed: 1.15 },
      { do: 'walk', to: w(-15.4, 6.4), speed: 1.15 },
      { do: 'walk', to: w(-22, 2.55), speed: 1.0 },
      { do: 'emit', event: 'awning' },
      { do: 'play', clip: 'sit-look', seconds: 13, face: 180 },
      { do: 'play', clip: 'sit-talk', seconds: 12, face: 176 },
      { do: 'walk', to: w(-16.5, 6.2), speed: 1.0 },
      { do: 'walk', to: w(0, -5.5), speed: 1.2 },
      { do: 'walk', to: w(0, -13), speed: 1.2 },
      { do: 'hide' },
      // 4. Roof terrace of the right wing
      { do: 'teleport', to: w3(25, TERRACE, -17.7), face: 180 },
      { do: 'play', clip: 'idle-2', seconds: 5 },
      { do: 'show' },
      { do: 'emit', event: 'terrace' },
      { do: 'walk', to: w(23.6, -10.4), speed: 1.0 },
      { do: 'play', clip: 'look-around', seconds: 9, face: 185 },
      { do: 'play', clip: 'phone', seconds: 11, face: 178 },
      { do: 'walk', to: w(25, -17.7), speed: 1.1 },
      { do: 'hide' },
      { do: 'teleport', to: inside, face: 180 },
      { do: 'play', clip: 'idle-2', seconds: 4 },
    ];
    const target = await ctx.actors.spawn({
      id: 'merrin', model: 'elder-blazer', role: 'target', position: inside, face: 180, tint: '#6a6467', accessories: ['hat-#e6dcc4'],
      script: [{ do: 'hide' }, { do: 'play', clip: 'idle-2', seconds: 9 }, ...routine], loop: false, escape: [{ do: 'run', to: w(30, 5) }, { do: 'hide' }],
    });
    const people: ActorSpec[] = [
      { id: 'buyer', model: 'suit-charcoal', role: 'civilian', position: w3(19, 0, 2.4), face: 180, accessories: ['hat-#d8ccb0'], loop: false,
        script: [{ do: 'hide' }, { do: 'waitFlag', flag: 'buyer-here' }, { do: 'show' }, { do: 'play', clip: 'look-around', seconds: 3, face: 200 }, { do: 'walk', to: w(9.4, 4.9), speed: 1.1 }, { do: 'emit', event: 'buyer-set' }] },
      { id: 'packer', model: 'farmhand', role: 'civilian', position: w3(14.6, 0, 3.9), face: 335,
        script: [{ do: 'play', clip: 'work', seconds: 16, face: 335 }, { do: 'walk', to: w(16.6, 3.2), speed: 0.9 }, { do: 'play', clip: 'work', seconds: 9, face: 350 }, { do: 'play', clip: 'stretch', seconds: 5, face: 200 }, { do: 'walk', to: w(14.6, 3.9), speed: 0.9 }] },
      { id: 'clerk', model: 'man-sweater', role: 'civilian', position: w3(3.3, 0, 5.1), face: 340,
        script: [{ do: 'play', clip: 'clipboard', seconds: 14, face: 340 }, { do: 'walk', to: w(1.4, 5.4), speed: 0.9 }, { do: 'play', clip: 'clipboard-write', seconds: 9, face: 20 }, { do: 'walk', to: w(3.3, 5.1), speed: 0.9 }] },
      { id: 'cook', model: 'farmer-vest', role: 'civilian', position: w3(-12.1, 0, 3.4), face: 80,
        script: [{ do: 'play', clip: 'crouch', seconds: 15, face: 100 }, { do: 'play', clip: 'work', seconds: 10, face: 100 }, { do: 'walk', to: w(-9, -7.4), speed: 1.1 }, { do: 'play', clip: 'work', seconds: 6, face: 0 }, { do: 'walk', to: w(-12.1, 3.4), speed: 1.1 }] },
      { id: 'roof', model: 'soldier-cap', role: 'guard', position: w3(-9, ROOF, -11.8), face: 180, prop: 'rifle', tint: '#d9c4a0',
        script: [{ do: 'play', clip: 'guard-idle', seconds: 15, face: 190 }, { do: 'walk', to: w(9.5, -11.8), speed: 0.9 }, { do: 'play', clip: 'guard-idle', seconds: 13, face: 165 }, { do: 'walk', to: w(-9, -11.8), speed: 0.9 }] },
      { id: 'gate', model: 'soldier-cap', role: 'guard', position: w3(37.8, 0, 1.4), face: 100, prop: 'rifle', tint: '#d9c4a0',
        script: [{ do: 'play', clip: 'guard-idle', seconds: 20, face: 100 }, { do: 'play', clip: 'smoke', seconds: 12, face: 190 }] },
      { id: 'yard', model: 'soldier-cap', role: 'guard', position: w3(-6.5, 0, 11), face: 180, prop: 'rifle', tint: '#d9c4a0',
        script: [{ do: 'play', clip: 'guard-idle', seconds: 11, face: 178 }, { do: 'walk', to: w(-27, 11.2), speed: 1.0 }, { do: 'play', clip: 'look-around', seconds: 7, face: 200 }, { do: 'walk', to: w(-6.5, 11), speed: 1.0 }] },
    ];
    await Promise.all(people.map((p) => ctx.actors.spawn(p)));
    ctx.progress(1, 'Heat');

    /* Radio */
    say('Fort is north of you, across the wadi. Car on the track to the right, that is the buyer.', 1.5);
    ctx.onFlag('balcony', () => {
      say(`Pale hat on the balcony. That is Merrin. ${ctx.difficulty === 'recruit' ? `Dial ${mil(reference.elevationMil)} mil up.` : 'Range him and dial.'}`);
      ctx.setObjective('Range Merrin, dial the turrets, take the shot');
    });
    ctx.onFlag('buyer-here', () => say('Buyer is out. Pale hat as well. Check for the tie before you commit.'));
    ctx.onFlag('courtyard', () => say('He is down in the courtyard, going to the crates. He always takes his time there.'));
    ctx.onFlag('awning', () => say('He is sitting down under the awning. You will not get him stiller than that.'));
    ctx.onFlag('terrace', () => say('Roof terrace, right side.'));

    const escapeFrom = (x: number, y: number, z: number): ActorStep[] => {
      const run = (lx: number, lz: number): ActorStep => ({ do: 'run', to: w(lx, lz), speed: 3.9 });
      const car = [run(27.4, 5.0), { do: 'play', clip: 'cower', seconds: 3.4, face: 200 }, run(27.5, 10.6), run(31.7, 9.3), { do: 'play', clip: 'idle-nervous', seconds: 4, face: 170 }, { do: 'hide' }, { do: 'emit', event: 'drive-off' }, { do: 'play', clip: 'idle-2', seconds: 4.5 }] as ActorStep[];
      const down: ActorStep[] = [{ do: 'hide' }, { do: 'teleport', to: w3(0, 0, -12.5), face: 180 }, { do: 'play', clip: 'idle-2', seconds: 2.6 }, { do: 'show' }, run(0, -6.5), run(12, 6.6), ...car];
      if (y > LEVEL + 2) return z < -14 || !target.visible ? down : x > 12 ? [run(25, -17.6), ...down] : [run(0, -8.6), run(0, -12.6), ...down];
      if (!target.visible) return down;
      if (z < -5) return [run(0, -5.5), run(12, 6.6), ...car];
      return [...(x < 0 ? [run(-6, 7)] : []), ...(x < 12 ? [run(12, 6.8)] : []), ...car];
    };

    let parked = false, driven = 0, lapping = false, last = false, buyerSet = false;
    const wind = new THREE.Vector3(), probe = new THREE.Vector3(0, LEVEL + 3, FORT_Z);
    const homeRun = new Route([w(...wait), w(36, 3), w(41, -2.4), [84, -1139], [150, -1112], [212, -1060]]);
    return {
      targetId: 'merrin',
      update(dt, time) {
        ctx.windAt(probe, time, wind);
        if (scenery.length) [...scenery.splice(0), terrain.object].forEach((o) => o.traverse((m) => (m.castShadow = false)));

        if (!parked) {
          const there = driveBuyer(time);
          engine.move(buyerCar.object.position);
          const p = buyerCar.object.position;
          plume.position.set(p.x, p.y + 0.4, p.z);
          plume.rate = 13 * (1 - smooth(ARRIVE * 0.84, ARRIVE, time));
          if (there) {
            parked = true;
            ctx.flag('buyer-here');
            engine.volume(0.15);
          }
        } else if (!ctx.hasFlag('drive-off')) {
          plume.rate = 0;
          buyerCar.setDoor(smooth(0, 0.7, time - ARRIVE) * (1 - smooth(4, 5, time - ARRIVE)), 'right');
        }
        if (ctx.hasFlag('buyer-set') && !buyerSet) {
          buyerSet = true;
          ctx.actors.get('buyer')?.setScript([
            { do: 'play', clip: 'idle-waiting', seconds: 9, face: 350 }, { do: 'play', clip: 'thoughtful', seconds: 11, face: 330 }, { do: 'play', clip: 'talk-2', seconds: 8, face: 270 },
            { do: 'walk', to: w(13.4, 5.4), speed: 0.9 }, { do: 'play', clip: 'look-around', seconds: 9, face: 200 }, { do: 'walk', to: w(9.4, 5.2), speed: 0.9 },
          ], true);
        }
        // The first lap starts after a delay; later laps skip it
        if (!lapping && ctx.hasFlag('terrace') && target.alive && !target.alarmed && target.position.y > LEVEL + 3 && !target.visible && target.position.z < FORT_Z - 12 && Math.abs(target.position.x) < 1) {
          lapping = true;
          target.setScript([{ do: 'play', clip: 'idle-2', seconds: 4 }, ...routine], true);
        }
        if (target.alive && !target.alarmed) target.spec.escape = escapeFrom(target.position.x, target.position.y, target.position.z - FORT_Z);

        if (ctx.hasFlag('drive-off')) {
          const v = Math.min(15, 2 + driven * 0.55);
          driven += v * dt;
          const a = homeRun.sample(driven), b = homeRun.sample(driven + 2.5), c = homeRun.sample(driven - 2.5);
          ownCar.object.position.set(a.x, floorAt(a.x, a.z), a.z);
          ownCar.object.rotation.set(0, Math.atan2(b.x - c.x, b.z - c.z), 0);
          ownCar.settle(floorAt);
          ownCar.drive(v * dt);
          plume.position.set(a.x, ownCar.object.position.y + 0.3, a.z);
          plume.rate = 16;
          engine.move(ownCar.object.position);
          engine.volume(0.9);
        }
        if (!last && time > 350 && !ctx.hasFlag('alarm')) {
          last = true;
          say('The crates are nearly loaded. They leave within the minute.');
          ctx.setObjective('Last chance: they are about to leave');
        }
        flag.update(dt, time, wind);
        flames.update(time, wind);
        cooking.update(dt, wind);
        plume.update(dt, wind);
        devil.position.x = -240 + time * 0.9;
        devil.position.z = -830 + Math.sin(time * 0.1) * 20;
        devil.position.y = height(devil.position.x, devil.position.z);
        devil.update(dt, wind);
        veil.setOpacity(0.16 + 0.05 * wind.length());
      },
      onAlarm() {
        radio('They know. He will run for the dark car on the right. Lead him, or wait until he stops at the door.', 0.8);
        ctx.setObjective('Stop Merrin before the car leaves');
      },
      debrief() {
        const s = at(1150);
        return [
          { label: 'Bullet flight at 1,150 m', value: `${s.time.toFixed(2)} s, landing at ${Math.round(s.speed)} m/s` },
          { label: 'The collection', value: target.alive ? 'Gone with the convoy' : 'Recovered, 31 crates' },
        ];
      },
      dispose() {
        engine.stop();
        generator.stop();
        for (const e of [flag, flames, cooking, plume, devil]) e.dispose();
      },
    };
  },
};

/** Plain cloth on the tower mast: ripples with the wind and droops when it drops. */
function createCloth(length: number, drop: number, color: string): { object: THREE.Mesh; update(dt: number, time: number, wind: THREE.Vector3): void; dispose(): void } {
  const nx = 22, ny = 10, geometry = new THREE.PlaneGeometry(length, drop, nx, ny), p = geometry.attributes.position as THREE.BufferAttribute;
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.9, side: THREE.DoubleSide });
  const object = new THREE.Mesh(geometry, material);
  object.castShadow = true;
  object.frustumCulled = false;
  Object.assign(object.userData, { noCollide: true, bulletproof: false, surface: 'fabric' });
  const flow = new THREE.Vector3(3, 0, 0);
  return {
    object,
    update(dt, time, wind) {
      flow.lerp(wind, 1 - Math.exp(-dt * 1.2));
      const speed = Math.hypot(flow.x, flow.z), heading = Math.atan2(flow.z, flow.x), lift = Math.min(1, speed / 6.5), droop = (1 - lift) * 1.15;
      const cx = Math.cos(heading), cz = Math.sin(heading);
      for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
        const u = i / nx, v = j / ny, along = u * length * (1 - 0.18 * (1 - lift));
        const wave = Math.sin(time * (3 + speed * 0.5) - u * 8 + v * 1.3) * 0.17 * u * length * 0.45 + Math.sin(time * 6.1 - u * 15) * 0.04 * u;
        const out = along * Math.cos(droop * (0.4 + 0.6 * u)), down = along * Math.sin(droop * (0.4 + 0.6 * u)) + v * drop;
        p.setXYZ(j * (nx + 1) + i, cx * out - cz * wave, -down, cz * out + cx * wave);
      }
      p.needsUpdate = true;
      geometry.computeVertexNormals();
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
