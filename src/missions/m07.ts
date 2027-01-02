import * as THREE from 'three';
import { Ballistics, LOAD } from '../core/ballistics';
import { Solid } from '../core/solid';
import type { Actor, ActorStep, MissionDef, MissionRuntime } from '../core/types';
import { createLaunch } from '../world';
import { BALCONY, buildLake, FLOAT, PIER } from './m07-lake';

/** Where the launch lies before it leaves: centre of the hull, bow to the south */
const BERTH = { x: PIER.x - 2.72, z: -386.2 };
const FLOAT_STOP = FLOAT.x - 1.2;
const ROUTE: [number, number][] = [[BERTH.x, BERTH.z], [BERTH.x, -378.5], [-111.6, -372.2], [-104, -369.4], [-86, -369.4], [-40, -370.6], [10, -371.3], [FLOAT_STOP, -371.6], [84, -372.4], [124, -381], [168, -398], [226, -414], [300, -424]];
/** No-wake speed between pier and fuel float, m/s */
const SLOW = { recruit: 1.7, marksman: 2.1, ghost: 2.6 } as const;
const AIR = { temperatureC: 8, pressureHpa: 968, humidity: 0.9 };
const SUN = { azimuthDeg: 82, elevationDeg: 11.5 };

const ashore: ActorStep[] = [
  { do: 'play', clip: 'drink-idle', seconds: 7, face: 172 }, { do: 'play', clip: 'talk-1', seconds: 5.5, face: 262 },
  { do: 'walk', to: [-145, -407.2] }, { do: 'walk', to: [-130.5, -409], speed: 1.45 }, { do: 'walk', to: [-113.4, -409], speed: 1.45 }, { do: 'walk', to: [-112, -404], speed: 1.45 },
  { do: 'walk', to: [-112.1, -391.6], speed: 1.45 }, { do: 'emit', event: 'pier' }, { do: 'play', clip: 'phone', seconds: 7.5, face: 168 }, { do: 'walk', to: [-112.6, -389.3] }, { do: 'emit', event: 'board' }, { do: 'play', clip: 'idle-breathe', seconds: 600 },
];
const aboard: ActorStep[] = [
  { do: 'play', clip: 'look-around', seconds: 7 }, { do: 'play', clip: 'phone', seconds: 17 }, { do: 'play', clip: 'idle-2', seconds: 9 }, { do: 'play', clip: 'thoughtful', seconds: 8 }, { do: 'play', clip: 'idle-breathe', seconds: 10 },
];

export const mission: MissionDef = {
  id: 'm07', index: 7, codename: 'Slack Water', location: 'Lake Orsenna, south shore', localTime: '06:52', rangeLabel: '380 m', weatherLabel: 'Haze, almost still',
  pitch: 'He is only out of his house for as long as the crossing takes.', twist: 'The target stands in a moving boat. Aim where he will be half a second from now.', thumbnail: '/assets/ui/m07.webp',
  brief: {
    situation: [
      'Aurel Castan launders the money that keeps the Halvard Sten in business. He has lived behind the walls of Villa Marenda for two years and has every car searched twice. He trusts the water.',
      'Each Thursday a launch takes him across the lake to a road nobody watches. From the villa pier to the fuel float the boat keeps to the no-wake limit. Beyond the float the driver opens the throttle and heads behind the island.',
      'You have the balcony of an empty boathouse on the south shore. There is no cover on the lake, for him or for you.',
    ],
    target: {
      name: 'Aurel Castan', alias: 'The Ferryman', description: 'Private banker, 66. Always rides in the open stern because he dislikes the cabin.',
      tells: ['White hair, grey blazer over a dark red shirt', 'Stands alone in the stern', 'The man in the black suit is his bodyguard, the one at the wheel is hired'],
    },
    intel: [
      { label: 'Range', value: '370 to 410 m on the water' }, { label: 'Bullet flight', value: 'About half a second' }, { label: 'Lead', value: 'About 1.3 mil per 1 m/s across your view' },
      { label: 'Boat', value: '1.7 to 2.6 m/s on the crossing, then 7 m/s beyond the float' }, { label: 'Wind', value: 'Under 1.5 m/s' },
    ],
    objectives: ['Identify and eliminate Aurel Castan', 'Spare the boat driver and the people on shore'],
    hints: [
      'Watch the stern. It swings left as the launch leaves the pier, then tracks right across the lake.', 'Keep the rifle moving with the boat through the shot, or hold still and let him walk into the mark.', 'He stands still twice: on the pier before he steps aboard, and while the launch waits at the fuel float.',
    ],
  },
  env: {
    hdri: 'dawn_clear', hdriRotationDeg: 0, environmentIntensity: 0.55, backgroundIntensity: 0.85, sun: { ...SUN, color: '#ffd2a2', intensity: 9.5 },
    fog: { color: '#a9b3bd', sunColor: '#ffcf9c', density: 0.00055, heightFalloff: 0.014, baseHeight: 0, skyBlend: 0.7 }, exposure: 1.12,
    grade: { contrast: 1.05, saturation: 1.04, temperature: -0.02, shadowsTint: '#76808c', highlightsTint: '#87807a', vignette: 0.3, grain: 0.24 },
    bloom: { strength: 0.5, threshold: 1.1, radius: 0.75 }, mirage: 0.05, weather: {}, air: AIR,
  },
  wind: { bearingDeg: 70, speed: 0.8, gust: 0.6, gustPeriod: 13 },
  aim: [{ label: 'On the pier', range: 407, inclineDeg: -0.6, bearingDeg: -16, at: 54 }, { label: 'On the boat', range: 376, inclineDeg: -0.7, bearingDeg: -7, across: 2.1, at: 110 }],
  shooter: { position: [0, BALCONY, -0.92], yawDeg: 340.3, pitchDeg: -0.45, stance: 'crouch', area: [[-3.9, -0.95], [3.9, -0.95], [3.9, 0.7], [-3.9, 0.7]], zeroRange: 100, magazine: 5, reserve: 5, minMagnification: 5, maxMagnification: 25 },
  // No fixed escapeSeconds countdown: the distance to the island depends on when the alarm sounds.
  timeLimit: 230,

  async build(ctx) {
    const { scene, actors, audio, difficulty } = ctx, slow = SLOW[difficulty];
    ctx.setReverb('valley');
    ctx.progress(0.05, 'Surveying the lake');
    const az = THREE.MathUtils.degToRad(SUN.azimuthDeg), el = THREE.MathUtils.degToRad(SUN.elevationDeg);
    const lake = await buildLake(ctx, new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)));
    ctx.progress(0.75, 'Warming up the launch');

    /* launch */
    const launch = await createLaunch({ color: '#e9e6dc', trim: '#5a2a1c', lights: false });
    ctx.addDynamic(launch.object);
    const hull = launch.object, path = new THREE.CatmullRomCurve3(ROUTE.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal'); path.arcLengthDivisions = 800;
    const length = path.getLength(), tangent = new THREE.Vector3(0, 0, 1), delta = new THREE.Vector3(), v = new THREE.Vector3();
    const previousDeck = new THREE.Matrix4(), deckMotion = new THREE.Matrix4(), deckTurn = new THREE.Quaternion();
    const sides = [
      new THREE.Plane(new THREE.Vector3(1, 0, 0), 1.01), new THREE.Plane(new THREE.Vector3(-1, 0, 0), 1.01),
      new THREE.Plane(new THREE.Vector3(0, 0, 1), 4), new THREE.Plane(new THREE.Vector3(0, 0, -1), 1.65),
    ];
    const deckWalls = sides.map(w => w.clone());
    // Stern bench, backrest and engine cover, in deck coordinates.
    const deck = new Solid([0, 0.39, -0.88], [2.3, 0.06, 6.56]);
    const solids = [
      new Solid([0, 0.6675, -3.78], [1.84, 0.495, 0.54]),
      new Solid([0, 1.05, -4.05], [1.82, 0.34, 0.1], -0.15),
      new Solid([0, 0.6175, -2.52], [0.95, 0.395, 0.95]),
    ];
    let stopAt = 0; for (let i = 0, best = Infinity; i <= 1200; i++) { const d = Math.abs(path.getPointAt(i / 1200, v).x - FLOAT_STOP); if (d < best) { best = d; stopAt = (i / 1200) * length; } }
    let s = 0, speed = 0, state: 'berth' | 'slow' | 'float' | 'open' = 'berth', wait = 0, fleeing = false, castOff = false, dead = false;
    const place = () => { path.getPointAt(Math.min(1, s / length), hull.position); path.getTangentAt(Math.min(1, s / length), tangent); hull.rotation.y = Math.atan2(tangent.x, tangent.z); };
    place(); hull.updateMatrixWorld(true); previousDeck.copy(launch.deck.matrixWorld);

    const supports = [deck, ...solids];
    for (const box of supports) box.place(launch.deck.matrixWorld);
    ctx.setGround((x, z, y = Infinity) => {
      const floor = deck.top(x, z);
      if (floor > -Infinity) {
        let height = floor;
        for (const box of solids) {
          const top = box.top(x, z);
          if (top <= y) height = Math.max(height, top);
        }
        return height;
      }
      return lake.floor(x, z);
    });

    /* people */
    const say = (text: string, delay = 0) => ctx.say('Overwatch', text, { delay });
    const at = (x: number, z: number): THREE.Vector3Tuple => [x, lake.floor(x, z), z];
    const crouched: ActorStep[] = [{ do: 'play', clip: 'cower', seconds: 60 }];
    const [target, guard, driver, angler] = await Promise.all([
      actors.spawn({ id: 'castan', model: 'elder-blazer', role: 'target', position: at(-149.6, -405.4), face: 172, script: ashore, solids,
        escape: [{ do: 'run', to: [-130.5, -409] }, { do: 'run', to: [-113.4, -409] }, { do: 'run', to: [-112.6, -389.3] }, { do: 'emit', event: 'board' }, { do: 'play', clip: 'crouch', seconds: 600 }] }),
      actors.spawn({ id: 'bodyguard', model: 'suit-black', role: 'guard', position: at(-111.6, -382.4), face: 170, accessories: ['sunglasses'], script: [{ do: 'play', clip: 'guard-stand', seconds: 14 }, { do: 'play', clip: 'look-around', seconds: 6 }] }),
      actors.spawn({ id: 'driver', model: 'man-jacket', role: 'civilian', position: at(BERTH.x, BERTH.z), face: 180, accessories: ['cap'], script: [{ do: 'play', clip: 'idle-breathe', seconds: 20 }], escape: crouched }),
      actors.spawn({ id: 'angler', model: 'farmer-vest', role: 'civilian', position: [-62, 0.4, -236], face: 110, script: [{ do: 'play', clip: 'sit-idle', seconds: 22 }, { do: 'play', clip: 'sit-look', seconds: 8 }], escape: [{ do: 'play', clip: 'sit-look', seconds: 60 }] }),
      actors.spawn({ id: 'wife', model: 'woman-cardigan', role: 'civilian', position: at(-151.3, -405.6), face: 82, script: [{ do: 'play', clip: 'listen', seconds: 12.5, face: 82 }, { do: 'play', clip: 'wave', seconds: 5, face: 110 }, { do: 'walk', to: [-157, -406.6], speed: 1 }, { do: 'play', clip: 'idle-2', seconds: 30, face: 160 }, { do: 'play', clip: 'phone-text', seconds: 40, face: 190 }] }),
      actors.spawn({ id: 'waiter', model: 'waiter', role: 'civilian', position: at(-140.6, -412), face: 90, script: [{ do: 'walk', to: [-138.8, -411.6] }, { do: 'play', clip: 'work', seconds: 9, face: 160 }, { do: 'walk', to: [-150, -411.2] }, { do: 'play', clip: 'work', seconds: 8, face: 170 }, { do: 'walk', to: [-144.6, -412.4] }, { do: 'play', clip: 'idle-1', seconds: 7, face: 180 }] }),
      actors.spawn({ id: 'gardener', model: 'farmhand', role: 'civilian', position: at(-172, -400), face: 120, script: [{ do: 'play', clip: 'work', seconds: 16, face: 120 }, { do: 'walk', to: [-178, -404] }, { do: 'play', clip: 'stretch', seconds: 5, face: 190 }, { do: 'play', clip: 'work', seconds: 14, face: 240 }, { do: 'walk', to: [-172, -400] }] }),
      actors.spawn({ id: 'pump', model: 'lumberjack', role: 'civilian', position: at(FLOAT.x + 0.3, FLOAT.z + 0.4), face: 200, prop: 'none', script: [{ do: 'play', clip: 'idle-waiting', seconds: 14, face: 230 }, { do: 'play', clip: 'smoke', seconds: 15, face: 190 }, { do: 'play', clip: 'work', seconds: 8, face: 300 }] }),
    ]);

    /* passengers: seat in boat space, heading relative to the bow */
    interface Rider { actor: Actor; seat: THREE.Vector3; turn: number; blend: number; from: THREE.Vector3; on: boolean }
    const rider = (actor: Actor, seat: [number, number, number], turn: number, on: boolean): Rider => ({ actor, seat: new THREE.Vector3(...seat), turn, blend: on ? 1 : 0, from: actor.position.clone(), on });
    const boss = rider(target, [0, 0.42, -3.34], -1.35, false), body = rider(guard, [-0.55, 0.42, -0.95], -0.9, false), helm = rider(driver, [0.45, 0.42, -0.55], 0, true), riders = [boss, body, helm];
    const last = new Map<Rider, THREE.Vector3>(riders.map((r) => [r, r.actor.position.clone()]));
    const ride = (r: Rider, dt: number) => {
      const a = r.actor; if (!r.on) return;
      // The body travels with the deck, and so does what was torn off it
      a.carry(delta, deckWalls, deckTurn);
      if (!a.alive) return;
      r.blend = Math.min(1, r.blend + dt / 1.1);
      if (r.blend === 1) a.carrier = hull;
      launch.deck.localToWorld(v.copy(r.seat)); const e = r.blend * r.blend * (3 - 2 * r.blend);
      if (r.blend < 1) { v.lerpVectors(r.from, v, e); v.y += Math.sin(e * Math.PI) * 0.12; }
      const yaw = hull.rotation.y + r.turn, body = a as unknown as { yaw: number; yawGoal: number | null }; body.yawGoal = null;
      body.yaw += Math.atan2(Math.sin(yaw - body.yaw), Math.cos(yaw - body.yaw)) * Math.min(1, dt * 5);
      const old = last.get(r)!; if (dt > 0) a.velocity.copy(v).sub(old).divideScalar(dt).setY(0); old.copy(v);
      a.position.copy(v); a.object.position.copy(v); a.object.rotation.y = body.yaw;
    };
    const board = (r: Rider) => { if (r.on) return; r.on = true; r.from.copy(r.actor.position); last.get(r)!.copy(r.actor.position); };

    /* sound */
    audio.ambience({ water: 0.5, birds: 0.55, wind: 0.14, music: 0.28 }, 2);
    const engine = audio.loop('boat', { position: hull.position.clone(), volume: 0.35, refDistance: 26 });

    /* firing data from the same solver the rifle uses */
    const solver = new Ballistics(LOAD, AIR);
    const leadAt = (range: number, across: number) => (across * solver.solve(range, 0, 0, 100).time * 1000) / range;
    const crossing = (actor: Actor) => { const p = actor.position, r = Math.hypot(p.x, p.z) || 1; return { range: r, across: (actor.velocity.x * -p.z + actor.velocity.z * p.x) / r }; };
    const leadText = (range: number, across: number) => Math.abs(across) < 0.15 ? 'None' : `${Math.abs(leadAt(range, across)).toFixed(1)} mil ${across > 0 ? 'right' : 'left'}`;
    const slowLead = leadText(375, slow);

    say('Villa terrace, straight ahead, four hundred and thirty metres. White hair, grey blazer. That is Castan.', 1.5);
    say('He will walk down to the pier. The launch is already running.', 11.5);
    let casting = 0, steady = 0, calledLead = false, told = 0, moment = '', lead = '', boatSpeed = '';
    ctx.onFlag('pier', () => say('He has stopped on the pier to take a call.'));
    ctx.onFlag('board', () => {
      board(boss); casting = 0; castOff = true;
      if (target.alarmed) return;
      target.setScript(aboard, true); (target.spec as { escape?: ActorStep[] }).escape = [{ do: 'emit', event: 'flee' }, { do: 'play', clip: 'crouch', seconds: 600 }];
      say('Castan is aboard. Watch the stern.', 1.4);
    });
    ctx.onFlag('flee', () => { fleeing = true; });

    const runtime: MissionRuntime = {
      targetId: 'castan',
      update(dt, time) {
        lake.update(dt, time);
        if (!target.alive || !driver.alive) dead = true;
        if (castOff && state === 'berth') { casting += dt; if (casting > 1.4) board(body); if (casting > (fleeing || target.alarmed ? 1.6 : 5)) state = 'slow'; }
        let goal = 0, rate = 0.45;
        if (state === 'slow') {
          goal = Math.min(s < 16 ? 1.5 : slow, Math.sqrt(2 * 0.32 * Math.max(0, stopAt - s)) + 0.04);
          if (s >= stopAt - 0.05) { state = 'float'; wait = 0; speed = 0; say('He is stopped at the float. Twelve seconds, no lead. Mind the man at the pump.'); }
        } else if (state === 'float') { wait += dt; if (wait > 12) { state = 'open'; say('Throttle is open. You lose him behind the island.', 0.6); } }
        else if (state === 'open') { goal = 7; rate = 0.85; }
        if (fleeing || (target.alarmed && castOff && state !== 'berth')) { goal = 8.5; rate = 0.95; if (state !== 'open') state = 'open'; }
        if (dead) { goal = 0; rate = 0.7; }
        speed += THREE.MathUtils.clamp(goal - speed, -rate * dt * (state === 'slow' ? 2 : 1), rate * dt);
        s = Math.min(length, s + Math.max(0, speed) * dt); place(); hull.updateMatrixWorld(true);
        // Keep contact points in deck space while the hull turns, pitches and heaves.
        deckMotion.multiplyMatrices(launch.deck.matrixWorld, previousDeck.invert());
        previousDeck.copy(launch.deck.matrixWorld);
        deckTurn.setFromRotationMatrix(deckMotion);
        delta.setFromMatrixPosition(deckMotion);
        launch.setSpeed(speed); lake.water.setWake(hull.position.x, hull.position.z, Math.atan2(tangent.x, -tangent.z), speed);
        engine.move(hull.position); engine.volume(0.3 + Math.min(1, speed / 8) * 0.7);
        sides.forEach((side, i) => deckWalls[i].copy(side).applyMatrix4(launch.deck.matrixWorld));
        for (const box of supports) box.place(launch.deck.matrixWorld);
        for (const r of riders) ride(r, dt);
        if (!calledLead && state === 'slow' && !dead && !target.alarmed) {
          const { range, across } = crossing(target);
          steady = across >= slow * 0.95 && leadText(range, across) === slowLead ? steady + dt : 0;
          if (steady >= 0.25) {
            calledLead = true;
            say(`Crossing now. Hold ${slowLead}.`);
          }
        }
        // Angler sits in the drifting rowboat
        if (angler.alive) { lake.angler.deckPoint('helm', v); angler.position.copy(v); angler.object.position.copy(v); }
        if (told === 0 && state === 'slow' && s > stopAt * 0.55) { told = 1; if (!target.alarmed) say('Steady speed, steady range. This is the best of the crossing.'); }
        // The island blocks even a standing passenger at the stern by x = 174.
        if (told < 2 && target.alive && target.position.x >= 174) { told = 2; ctx.fail('Aurel Castan disappeared behind the island.'); }
      },
      onShot() {
        const { range, across } = crossing(target); boatSpeed = `${(boss.on ? speed : 0).toFixed(1)} m/s`; lead = leadText(range, across);
        moment = !boss.on ? (target.position.x > -114 && target.position.z > -400 ? 'On the pier' : 'On shore') : state === 'berth' ? 'Stepping aboard' : state === 'slow' ? 'Under way, no-wake zone' : state === 'float' ? 'At the fuel float' : 'Under full throttle';
      },
      onAlarm() {
        // Run on from where he is, never back to an earlier corner of the path
        const steps = target.spec.escape, x = target.position.x;
        if (!boss.on && steps) (target.spec as { escape?: ActorStep[] }).escape = steps.slice(x > -114 ? 2 : x > -131 ? 1 : 0);
        say(boss.on ? 'They heard it. The driver is opening up. Take the shot before he disappears behind the island.' : 'They heard it. He is running for the boat.', 0.4); audio.play('dog-bark', { position: new THREE.Vector3(-160, 2, -405), volume: 0.7, delay: 1.2 }); },
      debrief: () => [{ label: 'Moment of the shot', value: moment || 'No shot fired' }, ...(moment ? [{ label: 'Boat speed', value: boatSpeed }, { label: 'Lead needed', value: lead }] : [])],
      dispose() { engine.stop(); },
    };
    ctx.progress(0.88, 'Letting the haze settle');
    await ctx.renderer.compileAsync(scene, ctx.camera);
    ctx.progress(1, 'In position');
    return runtime;
  },
};
