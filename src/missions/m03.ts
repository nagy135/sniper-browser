/** Whiteout: a courier crosses a snowbound checkpoint while squalls open and close the view. */
import * as THREE from 'three';
import type { ActorStep, MissionDef, WindConfig } from '../core/types';
import { createSnowfall, setSnowCover, smooth } from '../world';
import { createVehicle } from '../world/vehicles';
import { createFlames, createGroundDrift, createSmoke, createWindsock, lightShadows, releaseCanopySnow, Route } from './m03-kit';
import { buildCheckpoint, buildTerrain, height, placeModels, placeRocks, plantTrees, roadY, roadZ, ROAD_Z } from './m03-place';

/** Squall rhythm in seconds: clear, closing, closed, opening */
const PERIOD = 50;
const CLOSING = 29, CLOSED = 35, OPENING = 43;
const CLEAR = 0.0008, SHUT = 0.0062;
const WIND: WindConfig = { bearingDeg: 82, speed: 3.4, gust: 2.6, gustPeriod: 8 };
const SQUALL_WIND = 5.2;
const SUV_STOP = -7;

/** 0 = clear, 1 = whiteout */
const squall = (t: number): number => {
  const p = ((t % PERIOD) + PERIOD) % PERIOD;
  return smooth(CLOSING, CLOSED, p) * (1 - smooth(OPENING, PERIOD, p));
};
/** Wind leads the snow by about five seconds and drops first */
const gale = (t: number): number => {
  const p = ((t % PERIOD) + PERIOD) % PERIOD;
  return smooth(CLOSING - 6, CLOSED - 3, p) * (1 - smooth(OPENING - 3, OPENING + 4, p));
};

const wind: WindConfig = { ...WIND };

export const mission: MissionDef = {
  id: 'm03', index: 3, codename: 'Whiteout', location: 'Karven Pass, 1,940 m', localTime: '15:42', rangeLabel: '480 m', weatherLabel: 'Snow squalls, gusts to 11 m/s',
  pitch: 'A courier crosses a mountain checkpoint while the snow opens and closes the view.',
  twist: 'Gusting crosswind. The view comes and goes, and you hear the wind before you lose it.',
  thumbnail: '/assets/ui/m03.webp',
  brief: {
    situation: [
      'Karven Pass has been shut to normal traffic for three days. Control Point 4 still opens its barrier for anyone who pays the shift commander.',
      'Edvin Rask pays well. He carries firing codes for a crew that sells stolen mining charges. Their last delivery brought down the Sella dam road, with eleven road workers on it.',
      'He crosses this afternoon with the next set of codes. On the far side of the tunnel we lose him.',
    ],
    target: {
      name: 'Edvin Rask', alias: 'Postmaster',
      description: 'Courier, early forties. Grey jacket and black cap, the same as the man who drives with him.',
      tells: ['Red scarf', 'Carries a briefcase and never puts it down', 'Unarmed. His driver has a rifle on his back', 'Walks fast, even on ice'],
    },
    intel: [
      { label: 'Range', value: '478 m to the barrier, 5° downhill' },
      { label: 'Elevation', value: 'About 2.7 mil from the 100 m zero' },
      { label: 'Wind', value: 'Left to right, 3 to 6 m/s. Up to 11 m/s in a squall' },
      { label: 'Indicators', value: 'Orange windsock by the road, stove smoke, drifting snow' },
      { label: 'Squalls', value: 'Roughly every 50 s. The wind rises first' },
      { label: 'Others', value: 'Four soldiers, two truck drivers, one bodyguard' },
    ],
    objectives: ['Find Rask at the checkpoint and stop him before he crosses'],
    hints: [
      'At this range the wind moves the bullet about 0.13 mil for every 1 m/s across. Hold into the wind or dial it.',
      'When the wind rises, you have about five seconds of clear view left.',
      'He stands still at the car, at the fire barrel and outside the hut.',
    ],
  },
  env: {
    hdri: 'overcast_snow', hdriRotationDeg: 0, environmentIntensity: 0.62, backgroundIntensity: 0.72,
    sun: { azimuthDeg: 266, elevationDeg: 17, color: '#ffe0be', intensity: 2.9 },
    fog: { color: '#a3aebb', sunColor: '#d8c8b4', density: CLEAR, heightFalloff: 0.004, baseHeight: 0, skyBlend: 0.92 },
    exposure: 1.2,
    grade: { contrast: 1.08, saturation: 0.95, temperature: -0.12, shadowsTint: '#7a8088', highlightsTint: '#838180', vignette: 0.34, grain: 0.28 },
    bloom: { strength: 0.4, threshold: 1.2, radius: 0.7 },
    mirage: 0, weather: { snow: 1 }, air: { temperatureC: -11, pressureHpa: 801, humidity: 0.85 },
  },
  wind,
  aim: [{ label: 'At the checkpoint', range: 479, inclineDeg: -5.3, bearingDeg: 1.6, at: 62 }],
  shooter: {
    position: [0, 45, 0.1], yawDeg: 0.6, pitchDeg: -5.2, stance: 'prone', area: [[-1.7, -0.5], [4.2, -0.5], [4.4, 3.2], [-2.6, 3.2]],
    zeroRange: 100, magazine: 5, reserve: 5, minMagnification: 5, maxMagnification: 25,
  },
  timeLimit: 330,

  async build(ctx) {
    Object.assign(wind, WIND);
    setSnowCover(0.72);
    ctx.setReverb('valley');
    ctx.progress(0.05, 'Snowfields');
    const terrain = await buildTerrain(ctx);
    ctx.progress(0.35, 'Forest');
    const [forest] = await Promise.all([plantTrees(ctx, terrain), placeRocks(ctx, terrain)]);
    ctx.progress(0.6, 'Control point');
    const place = await buildCheckpoint(ctx, terrain);
    await placeModels(ctx, terrain);

    /* Weather and small movement */
    const snowfall = createSnowfall({ density: 1, speed: 1.4 });
    ctx.scene.add(snowfall.object);
    const windsock = createWindsock(2.3, 0.3, ['#d4571a', '#d9dad4']);
    windsock.object.position.set(...place.sock);
    const flames = createFlames([place.fire[0], place.fire[1] - 0.12, place.fire[2]], 0.62, 0.95);
    const fireSmoke = createSmoke({ at: [place.fire[0], 1.5, place.fire[2]], rate: 7, life: 4.5, size: [0.4, 2.6], rise: 1.5, color: '#54565a', opacity: 0.34, spread: 0.25 });
    const stove = createSmoke({ at: place.chimney, rate: 9, life: 7, size: [0.3, 3.8], rise: 1.3, color: '#a3a6ab', opacity: 0.42, spread: 0.08 });
    const exhaustGen = createSmoke({ at: place.generator, rate: 6, life: 2.2, size: [0.12, 1.0], rise: 0.9, color: '#5c5e62', opacity: 0.3, spread: 0.03 });
    const exhaust = createSmoke({ at: [0, 0.4, -478], rate: 8, life: 2.4, size: [0.15, 1.3], rise: 0.35, color: '#b4b8be', opacity: 0.3, spread: 0.05 });
    const emitters = [fireSmoke, stove, exhaustGen, exhaust];
    const drift = createGroundDrift({ x: 0, z: ROAD_Z + 2, width: 230, depth: 46, ground: (x, z) => Math.min(height(x, z), roadY(x) + 0.7), color: '#c3ccd8', heights: [0.12, 0.45, 1.0] });
    const nearDrift = createGroundDrift({ x: 0, z: 0, width: 26, depth: 12, ground: height, color: '#c3ccd8', heights: [0.06, 0.16], scale: 2.2 });
    ctx.scene.add(windsock.object, flames.object, drift.object, nearDrift.object, ...emitters.map((e) => e.object));

    /* Rask's car */
    const suv = await createVehicle({ kind: 'suv', color: '#23272b', dirt: 0.65, snow: 0.35, headlights: true, taillights: true, beams: 0.5, seed: 17 });
    lightShadows(suv.object);
    ctx.addDynamic(suv.object);
    const route = new Route(Array.from({ length: 60 }, (_, i): [number, number] => { const x = -190 + ((SUV_STOP + 190) * i) / 59; return [x, roadZ(x)]; }));
    const CAR_START = 0.5, CAR_TIME = 18.5;
    let travelled = 0, carTime = 0, retreat = 0;
    const driveCar = (t: number): boolean => {
      const p = Math.min(1, Math.max(0, (t - CAR_START) / CAR_TIME));
      // Even speed, then a long gentle stop on ice
      const s = route.length * (p < 0.72 ? p * 1.163 : 1 - 0.1627 * ((1 - p) / 0.28) ** 2);
      const a = route.sample(s), b = route.sample(s + 1.6), c = route.sample(s - 1.6);
      suv.object.position.set(a.x, height(a.x, a.z), a.z);
      suv.object.rotation.set(0, Math.atan2(b.x - c.x, b.z - c.z), 0);
      suv.settle(height);
      suv.drive(s - travelled);
      travelled = s;
      suv.lean(p > 0.72 && p < 1 ? 0.012 : 0, 0);
      return p >= 1;
    };
    driveCar(0);
    const engine = ctx.audio.loop('engine', { position: suv.object.position.clone(), volume: 0.7 });
    const generator = ctx.audio.loop('generator', { position: new THREE.Vector3(...place.generator), volume: 0.55 });
    ctx.audio.ambience({ wind: 0.5, music: 0.16 }, 2);

    /* People */
    const side = suv.doorSpot('right');
    const exit: [number, number, number] = [SUV_STOP + side.z, 0, ROAD_Z - side.x];
    const talk: [number, number] = [-2.7, -474.9];
    const aroundBoom: [number, number][] = [[2.4, -472.6], [6.0, -472.6]];
    const routine: ActorStep[] = [
      // 1. Argument beside the car
      { do: 'walk', to: talk, speed: 1.75 },
      { do: 'play', clip: 'talk-angry', seconds: 9, face: 98 },
      { do: 'play', clip: 'idle-waiting', seconds: 4, face: 110 },
      { do: 'play', clip: 'talk-angry', seconds: 7, face: 98 },
      { do: 'emit', event: 'to-fire' },
      // 2. Fire barrel
      ...aroundBoom.map((to): ActorStep => ({ do: 'walk', to, speed: 1.75 })),
      { do: 'walk', to: [13.25, -476.9], speed: 1.75 },
      { do: 'play', clip: 'idle-breathe', seconds: 9, face: 128 },
      { do: 'play', clip: 'look-around', seconds: 5, face: 128 },
      { do: 'play', clip: 'idle-2', seconds: 5, face: 128 },
      // 3. Hut, then a call outside it
      { do: 'walk', to: [11.6, -482.6], speed: 1.75 },
      { do: 'walk', to: [10.5, -485.9], speed: 1.6 },
      { do: 'emit', event: 'door-open' },
      { do: 'play', clip: 'idle-waiting', seconds: 1.3, face: 0 },
      { do: 'walk', to: [10.5, -488.4], speed: 1.2 },
      { do: 'hide' },
      { do: 'emit', event: 'inside' },
      { do: 'play', clip: 'idle-2', seconds: 9, face: 180 },
      { do: 'show' },
      { do: 'emit', event: 'outside' },
      { do: 'walk', to: [10.5, -485.0], speed: 1.4 },
      { do: 'play', clip: 'idle-2', seconds: 5, face: 175 },
      { do: 'play', clip: 'look-around', seconds: 6, face: 190 },
      { do: 'play', clip: 'thoughtful', seconds: 6, face: 185 },
      // 4. Back to the car, past the barrier post
      { do: 'walk', to: [1.5, -484.6], speed: 1.75 },
      { do: 'walk', to: [-2.9, -479.6], speed: 1.75 },
      { do: 'walk', to: [-3.2, -475.6], speed: 1.75 },
      { do: 'walk', to: [-10.3, -475.2], speed: 1.75 },
      { do: 'play', clip: 'talk-1', seconds: 10, face: 95 },
    ];
    const jacket = '#7f858b';
    const target = await ctx.actors.spawn({
      id: 'rask', model: 'man-jacket', role: 'target', position: exit, face: 90, prop: 'briefcase', tint: jacket, accessories: ['beanie-black', 'scarf-#c32e27'],
      script: [{ do: 'hide' }, { do: 'waitFlag', flag: 'car-stopped', clip: 'idle-2' }, { do: 'show' }, { do: 'play', clip: 'idle-2', seconds: 0.8, face: 180 }, { do: 'emit', event: 'rask-out' }, { do: 'play', clip: 'look-around', seconds: 2.5, face: 170 }, { do: 'emit', event: 'routine' }, { do: 'play', clip: 'idle-2', seconds: 600, face: 100 }],
      loop: false, escape: [{ do: 'hide' }, { do: 'waitFlag', flag: 'car-stopped' }],
    });
    const people: Parameters<typeof ctx.actors.spawn>[0][] = [
      // Same jacket and cap, no scarf, rifle on his back, slow
      { id: 'driver', model: 'man-jacket', role: 'guard', position: [exit[0] - 2.4, 0, exit[2]], face: 180, prop: 'rifle-slung', tint: jacket, accessories: ['beanie-black', 'scarf-grey'], loop: false,
        script: [{ do: 'hide' }, { do: 'waitFlag', flag: 'rask-out' }, { do: 'show' }, { do: 'play', clip: 'look-around', seconds: 4, face: 200 }, { do: 'walk', to: [-7.4, -474.2], speed: 1.1 }, { do: 'emit', event: 'driver-set' }, { do: 'play', clip: 'idle-2', seconds: 600, face: 110 }] },
      { id: 'sergeant', model: 'soldier-cap', role: 'guard', position: [3.2, 0, -475.4], face: 270, prop: 'rifle-slung', loop: false,
        script: [{ do: 'play', clip: 'idle-waiting', seconds: 4, face: 262 }, { do: 'waitFlag', flag: 'rask-out', clip: 'look-around' }, { do: 'walk', to: [-1.0, -475.2], speed: 1.2 }, { do: 'emit', event: 'sergeant-set' }, { do: 'play', clip: 'listen', seconds: 600, face: 275 }] },
      { id: 'sentry', model: 'soldier-helmet', role: 'guard', position: [5.6, 0, -474.6], face: 270, prop: 'rifle',
        script: [{ do: 'play', clip: 'guard-idle', seconds: 13, face: 265 }, { do: 'walk', to: [5.7, -481.4], speed: 1.05 }, { do: 'play', clip: 'guard-idle', seconds: 10, face: 285 }, { do: 'play', clip: 'look-around', seconds: 4, face: 240 }, { do: 'walk', to: [5.6, -474.6], speed: 1.05 }] },
      { id: 'warming', model: 'soldier-helmet', role: 'guard', position: [15.5, 0, -478.6], face: 300, prop: 'rifle-slung',
        script: [{ do: 'play', clip: 'idle-breathe', seconds: 14, face: 300 }, { do: 'play', clip: 'talk-2', seconds: 6, face: 245 }, { do: 'play', clip: 'idle-2', seconds: 9, face: 300 }] },
      { id: 'trucker', model: 'lumberjack', role: 'civilian', position: [15.4, 0, -476.8], face: 235,
        script: [{ do: 'play', clip: 'drink', seconds: 12, face: 300 }, { do: 'play', clip: 'talk-1', seconds: 8, face: 350 }, { do: 'play', clip: 'idle-2', seconds: 7, face: 300 }] },
      // Red cap, no red scarf: a reminder to look twice
      { id: 'mechanic', model: 'farmer-vest', role: 'civilian', position: [29.2, 0, -483.0], face: 20, accessories: ['beanie-red'],
        script: [{ do: 'play', clip: 'work', seconds: 14, face: 20 }, { do: 'walk', to: [37.5, -482.9], speed: 1.0 }, { do: 'play', clip: 'thoughtful', seconds: 7, face: 5 }, { do: 'play', clip: 'smoke', seconds: 12, face: 190 }, { do: 'walk', to: [29.2, -483.0], speed: 1.0 }] },
      { id: 'picket', model: 'soldier-helmet', role: 'guard', position: [-24, 0, -473.1], face: 270, prop: 'rifle',
        script: [{ do: 'play', clip: 'guard-idle', seconds: 17, face: 275 }, { do: 'walk', to: [-18.6, -473.6], speed: 1.0 }, { do: 'play', clip: 'look-around', seconds: 7, face: 120 }, { do: 'walk', to: [-24, -473.1], speed: 1.0 }] },
    ];
    for (const p of people) p.position[1] = height(p.position[0], p.position[2]);
    await Promise.all(people.map((p) => ctx.actors.spawn(p)));
    ctx.progress(1, 'Snow');

    /* Radio */
    const radio = (text: string, delay = 0) => ctx.say('Overwatch', text, { delay });
    /** Routine lines: pointless once he is running */
    const say = (text: string, delay = 0) => { if (!ctx.hasFlag('alarm')) radio(text, delay); };
    say('Control Point 4 in sight. Rask is not there yet. Dark SUV coming in from the left.', 2);
    ctx.onFlag('rask-out', () => {
      say('Two men out of the car, same jackets. Red scarf and briefcase is Rask.', 0.5);
      ctx.setObjective('Identify Rask and take the shot');
    });
    ctx.onFlag('to-fire', () => say('He is walking to the fire barrel. Let him settle.'));
    ctx.onFlag('inside', () => say('He is in the hut. He will come out by the same door.'));

    let doorGoal = 0, doorAngle = 0, warned = false, cleared = false, lastCall = false, ran = false;
    let started = false, visibility = 0;
    let doorShut = Infinity;
    const windNow = new THREE.Vector3(), probe = new THREE.Vector3(0, 2, ROAD_Z);
    const fog = ctx.scene.fog as THREE.FogExp2;
    const dome = ctx.scene.children.find((o) => o.name.startsWith('sky:')) as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | undefined;
    let bed = -1;
    const escapeFrom = (x: number, z: number): ActorStep[] => {
      const run = (to: [number, number]): ActorStep => ({ do: 'run', to, speed: 4.3 });
      const steps: ActorStep[] = [{ do: 'show' }];
      if (z < -485.8) steps.push(run([10.5, -485.8]));
      if (z < -484) steps.push(run([13.2, -483.5]));
      else if (x < 4) steps.push(run([2.6, -472.6]), run([6.4, -472.6]));
      steps.push(run([26.5, -476.2]), { do: 'play', clip: 'cower', seconds: 2.6, face: 200 }, run([57, -477.4]), run([83, -478.6]), { do: 'hide' });
      return steps;
    };

    return {
      targetId: 'rask',
      update(dt, time) {
        const s = squall(time), g = gale(time);
        visibility = 1 - s;
        wind.speed = WIND.speed + SQUALL_WIND * g;
        fog.density = CLEAR + (SHUT - CLEAR) * s;
        if (dome) {
          (dome.material.uniforms.horizon.value as THREE.Vector4).w = 0.92 + 0.08 * s;
          dome.material.uniforms.horizonHeight.value = 0.2 + 0.55 * s;
        }
        snowfall.setIntensity(0.4 + 0.6 * s);
        const level = Math.round((0.42 + 0.58 * g) * 5) / 5;
        if (level !== bed) ctx.audio.ambience({ wind: (bed = level), music: 0.16 }, 2.2);
        ctx.windAt(probe, time, windNow);

        // The forest is in the baked shadow map; drawing it into the moving one as well costs millions of triangles
        if (forest.length) forest.splice(0).forEach((o) => o.traverse((m) => (m.castShadow = false)));

        if (!started) {
          // Brake, then reverse along the approach without letting anyone out.
          if (target.alarmed) {
            retreat += dt;
            carTime += dt * Math.max(-1, 1 - retreat);
          } else carTime = time;
          const parked = driveCar(carTime);
          engine.move(suv.object.position);
          const braking = target.alarmed ? retreat < 1 : carTime - CAR_START > CAR_TIME * 0.7;
          suv.setLights({ head: 1, tail: 0.7, brake: braking ? 1 : 0 });
          if (retreat > 3) ctx.fail('Rask’s driver backed away from the checkpoint.');
          if (parked && !target.alarmed) {
            started = true;
            ctx.flag('car-stopped');
            engine.volume(0.28);
            suv.setLights({ head: 0.8, tail: 0.6, brake: 0, interior: 0.5 });
          }
        } else {
          const since = time - CAR_START - CAR_TIME;
          suv.setDoor(smooth(0, 0.8, since) * (1 - smooth(4.6, 5.6, since)), 'right');
        }
        const back = suv.object.position;
        exhaust.position.set(back.x - 2.5, back.y + 0.35, back.z + 0.5);

        // Scripts that begin once the car has emptied
        if (!ran && ctx.hasFlag('routine')) {
          ran = true;
          target.setScript(routine, true);
        }
        if (ctx.hasFlag('sergeant-set') && !ctx.hasFlag('sergeant-loop')) {
          ctx.flag('sergeant-loop');
          ctx.actors.get('sergeant')?.setScript([{ do: 'play', clip: 'listen', seconds: 7, face: 275 }, { do: 'play', clip: 'talk-angry', seconds: 6, face: 275 }, { do: 'play', clip: 'shrug', seconds: 3, face: 275 }, { do: 'play', clip: 'idle-waiting', seconds: 9, face: 285 }], true);
        }
        if (ctx.hasFlag('driver-set') && !ctx.hasFlag('driver-loop')) {
          ctx.flag('driver-loop');
          ctx.actors.get('driver')?.setScript([{ do: 'play', clip: 'idle-2', seconds: 11, face: 110 }, { do: 'play', clip: 'smoke', seconds: 14, face: 160 }, { do: 'play', clip: 'look-around', seconds: 6, face: 200 }], true);
        }
        if (started && target.alive && !target.alarmed) target.spec.escape = escapeFrom(target.position.x, target.position.z);

        // The door follows Rask: open while he stands on the threshold
        const near = Math.hypot(target.position.x - 10.5, target.position.z + 487) < 1.9 && ran;
        doorGoal = near ? 1 : 0;
        doorShut = near ? time : doorShut;
        doorAngle += (doorGoal - doorAngle) * Math.min(1, dt * 4.5);
        place.door.rotation.y = -doorAngle * 1.75;

        if (!warned && time > 20 && g > 0.25) {
          warned = true;
          say('Hear the wind? You lose the picture in a few seconds.');
        }
        if (warned && !cleared && time > OPENING && s < 0.45) {
          cleared = true;
          say('It is opening up. The wind drops as the snow thins. That is your window.');
        }
        if (!lastCall && time >= 6 * PERIOD && !ctx.hasFlag('alarm')) {
          lastCall = true;
          say('They are about to lift the barrier. This is the last clear spell.');
          ctx.setObjective('Last chance: stop Rask before the barrier opens');
        }

        windsock.update(dt, time, windNow);
        flames.update(time, windNow);
        const flicker = 0.82 + 0.18 * Math.sin(time * 11) * Math.sin(time * 7.3) + 0.12 * Math.sin(time * 23.7);
        place.lights.fire.intensity = 60 * flicker;
        for (const e of emitters) e.update(dt, windNow);
        drift.strength = 0.28 + 0.6 * g;
        nearDrift.strength = 0.25 + 0.45 * g;
        drift.update(dt, windNow);
        nearDrift.update(dt, windNow);
        place.updateGlow(ctx.camera);
      },
      onShot() {
        ctx.flag(visibility > 0.7 ? 'shot-clear' : 'shot-snow');
      },
      onAlarm() {
        if (!started) {
          ctx.setObjective('The SUV is turning back');
          radio('Too early. They heard that. The SUV is turning back.', 0.4);
          return;
        }
        radio('They heard that. He is running for the gallery on the right. You have one more chance.', 0.6);
        ctx.setObjective('Stop Rask before he reaches the gallery');
      },
      debrief() {
        return [
          { label: 'View when you fired', value: ctx.hasFlag('shot-snow') ? 'Through the snow' : ctx.hasFlag('shot-clear') ? 'Clear spell' : 'No shot fired' },
          { label: 'Firing codes', value: target.alive ? 'Crossed the pass' : 'Recovered with the briefcase' },
        ];
      },
      dispose() {
        Object.assign(wind, WIND);
        releaseCanopySnow();
        engine.stop();
        generator.stop();
        windsock.dispose();
        flames.dispose();
        drift.dispose();
        nearDrift.dispose();
        emitters.forEach((e) => e.dispose());
      },
    };
  },
};
