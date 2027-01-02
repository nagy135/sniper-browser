import * as THREE from 'three';
import type { ActorStep, MissionDef, MissionRuntime } from '../core/types';
import { createForklift, createReachStacker, createVehicle, setNight, setWetness } from '../world';
import { HULL_LAYER, litRain, lightCone } from './m04-lights';
import { buildPort, DECK, TOWER } from './m04-port';

/* ---------- sound cover ---------- */
const HORN = { first: 26, every: 40, seconds: 6.4 };
/** Lightning: time of the flash and seconds until the thunder arrives */
const STRIKES: [number, number][] = [[9, 3.6], [47, 3], [86, 4.2], [125, 2.6], [168, 3.4], [205, 3], [247, 3.8], [287, 2.6], [326, 3.2]];
const ROLL = 5.2;
/** The horn plays from its true direction but close by, so that it starts with the cover window; the level stands in for the 300 m */
const HORN_LEVEL = 0.8;
const envelope = (t: number, length: number, attack: number, release: number) => (t < 0 || t > length ? 0 : Math.min(1, t / attack, (length - t) / release));
const hornAt = (t: number) => (t < HORN.first ? 0 : envelope((t - HORN.first) % HORN.every, HORN.seconds, 0.35, 0.9));
const thunderAt = (t: number) => STRIKES.reduce((m, [at, delay]) => Math.max(m, envelope(t - at - delay, ROLL, 0.3, 2.4)), 0);

const DOOR_A: [number, number] = [14.4, -358.95], DOOR_B: [number, number] = [6.12, -358.95], MEET: [number, number] = [-6.6, -351.6], WAIT: [number, number] = [-9.6, -341.2];
const CAR = { x: -15.6, z: -341.4 };

const routine: ActorStep[] = [
  { do: 'walk', to: [24, -349.5] }, { do: 'walk', to: [16, -356.4] }, { do: 'walk', to: DOOR_A },
  { do: 'play', clip: 'clipboard', seconds: 7, face: 0 }, { do: 'play', clip: 'clipboard-write', seconds: 9, face: 0 },
  { do: 'walk', to: [11, -357.2] }, { do: 'walk', to: DOOR_B },
  { do: 'play', clip: 'look-around', seconds: 3, face: 0 }, { do: 'play', clip: 'clipboard', seconds: 10, face: 0 },
  { do: 'emit', event: 'meeting' }, { do: 'walk', to: [0, -355.6] }, { do: 'walk', to: MEET },
  { do: 'play', clip: 'talk-2', seconds: 12, face: 270 }, { do: 'play', clip: 'listen', seconds: 7, face: 270 }, { do: 'play', clip: 'shrug', seconds: 0, face: 270 }, { do: 'play', clip: 'talk-1', seconds: 6, face: 270 },
  { do: 'emit', event: 'to-car' }, { do: 'walk', to: [-7.4, -345.4] }, { do: 'walk', to: WAIT },
  { do: 'play', clip: 'phone', seconds: 14, face: 150 }, { do: 'play', clip: 'idle-waiting', seconds: 9, face: 100 },
  { do: 'emit', event: 'second-round' }, { do: 'walk', to: [2, -346.5] }, { do: 'walk', to: [16, -350.5] },
];

export const mission: MissionDef = {
  id: 'm04', index: 4, codename: 'Dead Freight', location: 'Port Sorrel, east terminal', localTime: '23:18', rangeLabel: '360 m', weatherLabel: 'Heavy rain, 4 m/s, thunder',
  pitch: 'A quiet yard and a loud sky. Shoot under the thunder.', twist: 'Your shot carries across the whole terminal unless something louder covers it.', thumbnail: '/assets/ui/m04.webp',
  brief: {
    situation: [
      'For six years Emil Varga has decided which containers at Port Sorrel are opened and which are not. Tonight he is walking the inspection row himself, clearing nine boxes of stolen guidance parts for the Halvard Sten.',
      'You are on the walkway of a laid-up crane, 22 metres above the quay. Rain hides you well. It does not hide a rifle shot: the security company has patrols on foot and a car at the gate.',
      'The ship sounds one long blast every forty seconds while she waits for her pilot, and the storm is close. Use either one.',
    ],
    target: {
      name: 'Emil Varga', alias: 'The Stamp', description: 'Customs broker, 52. Checks the seals himself because he trusts nobody.',
      tells: ['Dark suit under a white hard hat, no reflective vest', 'Carries a clipboard and stands close to the container doors', 'Never holds the umbrella. The man under it is his contact, not him'],
    },
    intel: [
      { label: 'Range', value: 'About 360 m, 4° downhill' }, { label: 'Wind', value: 'From the left, 4 m/s, gusting 6' }, { label: 'Sound cover', value: 'Ship’s horn, 6 s in every 40 s' },
      { label: 'Security', value: 'Two guards with torches' }, { label: 'Bystanders', value: 'Dockers, truck driver, contact' },
    ],
    objectives: ['Identify and eliminate Emil Varga', 'Fire under the horn or thunder to stay unheard'],
    hints: [
      'Lightning comes first. Thunder follows about three seconds later and rolls for five.', 'Kneel at the cable tray and let it carry the rifle. The switch cabinet on the right works when standing.', 'He is easiest to read where a lamp lights him: at the doors, under the sodium mast and in the car’s headlights.',
    ],
  },
  env: {
    hdri: 'overcast', hdriRotationDeg: 0, environmentIntensity: 0.085, backgroundIntensity: 0.036, sun: { azimuthDeg: 250, elevationDeg: 42, color: '#9db6e6', intensity: 0.09 },
    fog: { color: '#1a212c', sunColor: '#202836', density: 0.0012, heightFalloff: 0.012, baseHeight: 0, skyBlend: 0.75 }, exposure: 2.5,
    grade: { contrast: 1.06, saturation: 1.02, temperature: -0.04, shadowsTint: '#7a8086', highlightsTint: '#84807a', vignette: 0.34, grain: 0.42 },
    bloom: { strength: 0.55, threshold: 1.2, radius: 0.74 }, mirage: 0, weather: { rain: 1, lightning: true }, air: { temperatureC: 9, pressureHpa: 1002, humidity: 0.97 },
  },
  wind: { bearingDeg: 95, speed: 3.6, gust: 2.4, gustPeriod: 11 },
  aim: [{ label: 'On the quay', range: 352, inclineDeg: -3.5, bearingDeg: -1.1, at: 76 }],
  shooter: { position: [0, DECK, -0.7], yawDeg: 2.55, pitchDeg: -3.6, stance: 'crouch', area: [[-3.4, -0.86], [3.4, -0.86], [3.4, 1.1], [-3.4, 1.1]], zeroRange: 100, magazine: 5, reserve: 5, minMagnification: 5, maxMagnification: 25 },
  timeLimit: 300,

  async build(ctx) {
    const { scene, actors, audio, difficulty } = ctx;
    setNight(1); setWetness(0.9, 1);
    ctx.setGround((x, z) => (Math.abs(x) < 9 && Math.abs(z) < 5 ? DECK : 0));
    ctx.setReverb('urban');
    ctx.progress(0.05, 'Unloading containers');
    const port = await buildPort(ctx);
    ctx.progress(0.7, 'Calling the night shift');

    /* key lights with shadows: light tower at the doors, sodium mast over the meeting point */
    const spot = (color: string, power: number, from: THREE.Vector3Tuple, to: THREE.Vector3Tuple, angle: number, penumbra: number, size: number, far: number) => {
      const l = new THREE.SpotLight(color, power, far, angle, penumbra, 2); l.position.set(...from); l.target.position.set(...to);
      if (size) { l.castShadow = true; l.shadow.mapSize.set(size, size); l.shadow.camera.near = 1; l.shadow.camera.far = far; l.shadow.bias = -0.0006; l.shadow.normalBias = 0.03; l.shadow.radius = 2.4; }
      scene.add(l, l.target); return l;
    };
    const mapSize = ctx.quality === 'low' ? 512 : 1024;
    spot('#dbe8ff', 3400, [TOWER[0] - 0.1, 8.05, TOWER[1] - 0.2], [7.4, 0.4, -359], 0.62, 0.75, mapSize, 48);
    spot('#ff9d45', 1900, [-9.6, 10.6, -359.2], [-8, 0, -349.4], 0.86, 0.8, mapSize, 40);
    const torch = spot('#e6efff', 260, [0, -40, 0], [0, -41, 0], 0.26, 0.6, 0, 30);
    const towerCone = lightCone(new THREE.Vector3(TOWER[0], 8, TOWER[1] - 0.2), new THREE.Vector3(9, 0.6, -358.6), 24, '#dbe8ff', 0.075, port.clock, 0.7); scene.add(towerCone);

    /* vehicles */
    const [car, truck, stacker, lift] = await Promise.all([
      createVehicle({ kind: 'sedan', color: '#14171b', dirt: 0.15, headlights: true, beams: 0.5, seed: 4, interiorLight: false }),
      createVehicle({ kind: 'box-truck', color: '#7d8a92', cargoColor: '#c9ccc8', dirt: 0.5, headlights: true, beams: 0.8, seed: 9 }),
      createReachStacker({ color: '#b8791a', load: '#1c3a58', lights: true }), createForklift({ color: '#c0861f', lights: true }),
    ]);
    car.object.position.set(CAR.x, 0, CAR.z); car.object.rotation.y = Math.PI / 2 - 0.05; ctx.addDynamic(car.object);
    // Own headlamp: the kit's `spot` leaves the scene with the near model and would recompile every material
    const lamp = spot('#fff0da', 1100, [0, 0.75, 2.4], [0, 0.1, 17], 0.55, 0.8, 0, 60); car.object.add(lamp, lamp.target);
    stacker.object.position.set(37, 0, -351.5); stacker.object.rotation.y = -1.9; ctx.addDynamic(stacker.object); ctx.addDynamic(lift.object);
    ctx.addDynamic(truck.object); truck.object.position.set(70, 0, -349);

    /* people */
    const say = (text: string, delay = 0) => ctx.say('Overwatch', text, { delay });
    const at = (x: number, z: number): THREE.Vector3Tuple => [x, 0, z];
    const target = await actors.spawn({
      id: 'varga', model: 'suit-charcoal', tint: '#767a86', role: 'target', position: at(33, -347.4), face: 270, accessories: ['hardhat-white'], prop: 'clipboard', script: routine,
      escape: [
        { do: 'run', to: [-4.5, -345.6] }, { do: 'run', to: [-15, -339.4] }, { do: 'emit', event: 'at-car-door' }, { do: 'play', clip: 'work', seconds: 3.4, face: 0 },
        { do: 'emit', event: 'drive-off' }, { do: 'hide' }, { do: 'play', clip: 'idle-1', seconds: 6.5 },
      ],
    });
    const contactRoute: ActorStep[] = [
      { do: 'play', clip: 'umbrella', seconds: 10, face: 60 }, { do: 'walk', to: [-19.5, -352.6], speed: 1.05 }, { do: 'walk', to: [-8.3, -351.6], speed: 1.05 }, { do: 'play', clip: 'umbrella', seconds: 72, face: 90 },
      { do: 'walk', to: [-19.5, -353.2], speed: 1.05 }, { do: 'walk', to: [-28, -350.4], speed: 1.05 }, { do: 'play', clip: 'umbrella', seconds: 14, face: 60 },
    ];
    await Promise.all([
      actors.spawn({ id: 'contact', model: 'suit-navy', role: 'civilian', position: at(-28, -350.4), face: 60, prop: 'umbrella', script: contactRoute, escape: [{ do: 'run', to: [-20, -357] }, { do: 'run', to: [-21, -372] }, { do: 'hide' }] }),
      actors.spawn({ id: 'checker', model: 'worker-overalls', role: 'civilian', position: at(25.4, -358.9), face: 0, script: [
        { do: 'play', clip: 'clipboard', seconds: 14, face: 0 }, { do: 'walk', to: [28.2, -358.9] }, { do: 'play', clip: 'clipboard-write', seconds: 11, face: 0 }, { do: 'play', clip: 'look-around', seconds: 4, face: 200 }, { do: 'walk', to: [25.4, -358.9] }] }),
      actors.spawn({ id: 'docker-1', model: 'worker-hivis-orange', role: 'civilian', position: at(-34.5, -303), face: 200, script: [{ do: 'play', clip: 'work', seconds: 16, face: 270 }, { do: 'walk', to: [-37, -292] }, { do: 'play', clip: 'look-around', seconds: 6, face: 280 }, { do: 'play', clip: 'wave', seconds: 4, face: 280 }, { do: 'walk', to: [-34.5, -303] }] }),
      actors.spawn({ id: 'docker-2', model: 'worker-hivis-yellow', role: 'civilian', position: at(23.6, -341), face: 20, script: [{ do: 'play', clip: 'work', seconds: 21, face: 20 }, { do: 'play', clip: 'stretch', seconds: 5, face: 200 }, { do: 'play', clip: 'work', seconds: 14, face: 20 }] }),
      actors.spawn({ id: 'docker-3', model: 'worker-hivis-orange', role: 'civilian', position: at(-28.4, -346.4), face: 90, script: [{ do: 'play', clip: 'drink', seconds: 18, face: 110 }, { do: 'play', clip: 'yawn', seconds: 5, face: 60 }, { do: 'play', clip: 'idle-waiting', seconds: 16, face: 100 }] }),
      actors.spawn({ id: 'docker-4', model: 'worker-hivis-yellow', role: 'civilian', position: at(-2.5, -246), face: 160, script: [{ do: 'walk', to: [-13, -212] }, { do: 'play', clip: 'talk-1', seconds: 9, face: 250 }, { do: 'walk', to: [-13.5, -262] }, { do: 'play', clip: 'look-around', seconds: 7, face: 330 }, { do: 'walk', to: [-2.5, -246] }] }),
      actors.spawn({ id: 'docker-5', model: 'worker-hivis-orange', role: 'civilian', position: at(-14.6, -211), face: 70, script: [{ do: 'play', clip: 'listen', seconds: 20, face: 70 }, { do: 'play', clip: 'smoke', seconds: 18, face: 40 }] }),
      actors.spawn({ id: 'guard-1', model: 'guard-security', role: 'guard', position: at(28, -343.6), face: 270, prop: 'radio', script: [
        { do: 'walk', to: [2, -343.4], speed: 1.15 }, { do: 'play', clip: 'look-around', seconds: 6, face: 190 }, { do: 'walk', to: [-12, -347.5], speed: 1.15 }, { do: 'walk', to: [-24, -355], speed: 1.15 }, { do: 'play', clip: 'look-around-2', seconds: 9, face: 20 },
        { do: 'walk', to: [-11, -347.8], speed: 1.15 }, { do: 'walk', to: [28, -343.6], speed: 1.15 }, { do: 'play', clip: 'idle-2', seconds: 6, face: 240 }] }),
      actors.spawn({ id: 'guard-2', model: 'guard-security', role: 'guard', position: at(-36, -330), face: 180, prop: 'radio', script: [{ do: 'walk', to: [-37, -262], speed: 1.2 }, { do: 'play', clip: 'look-around', seconds: 8, face: 100 }, { do: 'walk', to: [-36, -330], speed: 1.2 }, { do: 'play', clip: 'look-around-2', seconds: 8, face: 45 }] }),
    ]);

    /* rain */
    const wind = new THREE.Vector3(2.6, 0, -0.4), dense = ctx.quality === 'low' ? 0.4 : ctx.quality === 'medium' ? 0.7 : 1;
    const rains = [
      litRain(port.field, port.clock, { box: new THREE.Box3(new THREE.Vector3(-36, 0, -384), new THREE.Vector3(48, 9, -306)), count: Math.round(20000 * dense), wind, splashes: Math.round(5000 * dense), gain: 0.06 }),
      litRain(port.field, port.clock, { box: new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(30, 18, 30)), count: Math.round(5000 * dense), follow: true, wind, ambient: 0.01, length: 0.55, gain: 0.03 }),
    ];
    rains.forEach((r) => { scene.add(r.object); port.wet.hide.push(r.object); });

    /* baked light on everything that takes it, people included */
    port.field.apply(scene);

    // Keep the detailed stacks out of every depth pass. The environment
    // reuses its directional lights, so restore their layers on mission exit.
    const shadowLayers: THREE.Layers[] = [];
    scene.traverse((light) => {
      if (!(light instanceof THREE.DirectionalLight || light instanceof THREE.SpotLight) || !light.castShadow) return;
      const layers = light.shadow.camera.layers;
      if (!layers.isEnabled(HULL_LAYER)) { layers.enable(HULL_LAYER); shadowLayers.push(layers); }
    });

    /* sound */
    audio.ambience({ rain: 0.85, wind: 0.3, water: 0.25, industrial: 0.45, music: 0.35 }, 2);
    const shipPos = new THREE.Vector3(-64, 36, -300);
    const loops = [audio.loop('generator', { position: new THREE.Vector3(TOWER[0], 1, TOWER[1]), volume: 0.5, refDistance: 14 }), audio.loop('crane', { position: new THREE.Vector3(-58, 34, -232), volume: 0.45, refDistance: 30 }), audio.loop('engine', { position: truck.object.position.clone(), volume: 0.6, refDistance: 14 })];

    say('Inspection row, three-sixty metres, under the light tower. Varga is on foot, coming in from the right.', 1.5);
    say('White hard hat, dark suit, clipboard.', 11);
    ctx.onFlag('meeting', () => say('He is walking over to someone under an umbrella. Varga is the one getting wet.'));
    ctx.onFlag('to-car', () => say('They are done talking. He will wait by the car, in the headlights.'));
    ctx.onFlag('second-round', () => say('He is going round again. Same doors, same order.'));
    ctx.onFlag('at-car-door', () => { doorGoal = 1; });
    ctx.onFlag('drive-off', () => { doorGoal = 0; leaving = 0; });

    /* moving parts */
    const route = [[74, -349.4], [12, -349.4], [5.4, -347.2], [2.4, -341], [2.2, 60]].map(([x, z]) => new THREE.Vector3(x, 0, z));
    const curve = new THREE.CatmullRomCurve3(route, false, 'catmullrom', 0.08), length = curve.getLength();
    let doorGoal = 0, door = 0, leaving = -1, carSpeed = 0, warned = false, cover = 'No shot fired', place = '', strike = 0, rolls = 0, horns = 0, liftZ = -264, explained = false, clock = 0;
    const forward = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Vector3();
    const torches = ['guard-1', 'guard-2'].map((id) => actors.get(id)!);

    const runtime: MissionRuntime = {
      targetId: 'varga',
      noiseMask: (t) => Math.max(hornAt(t), thunderAt(t)),
      update(dt, time) {
        clock = time; port.update(dt, time); rains.forEach((r) => r.update(ctx.camera));
        // Storm and horn
        while (strike < STRIKES.length && time >= STRIKES[strike][0]) {
          ctx.flash(0.95); strike++;
          if (strike === 1 && !target.alarmed) say('Count from the flash. Thunder follows, and the roll covers a shot.', 1.2);
        }
        // Started by the mission clock, the same one the cover window uses, so that a pause cannot separate them
        if (rolls < STRIKES.length && time >= STRIKES[rolls][0] + STRIKES[rolls][1]) { rolls++; audio.play('thunder', { volume: 0.95 }); }
        const h = Math.floor((time - HORN.first) / HORN.every) + 1;
        if (h > horns) { horns = h; audio.play('ship-horn', { position: q.copy(shipPos).sub(ctx.camera.position).setLength(12).add(ctx.camera.position).clone(), volume: HORN_LEVEL }); if (!explained && !target.alarmed) { explained = true; say('Ship’s horn. Six seconds of cover, every forty seconds.', 0.8); } }
        if (!warned && time > 225) { warned = true; if (!target.alarmed) say('Pilot is aboard. Varga leaves with the car in about a minute.'); }

        // Box truck: enters behind the stacks, turns and drives down the lane under the crane
        const cycle = (time + 34) % 118, s = Math.max(0, cycle - 40) * 7.4;
        truck.object.visible = s > 0 && s < length;
        if (truck.object.visible) {
          const u = Math.min(0.9995, s / length); curve.getPointAt(u, p); curve.getTangentAt(u, q);
          truck.object.position.copy(p); truck.object.rotation.y = Math.atan2(q.x, q.z); truck.drive(7.4 * dt); loops[2].move(p);
        }
        loops[2].volume(truck.object.visible ? 0.6 : 0);

        // Reach stacker lowers and lifts its box, forklift shuttles along the quay
        const lifting = 0.5 + 0.5 * Math.sin(time * 0.16); stacker.setBoom(0.12 + lifting * 0.4, 0.25);
        const beat = (time % 64) / 64, going = beat < 0.5, run = Math.min(1, (beat % 0.5) / 0.4), eased = run * run * (3 - 2 * run), z = going ? -264 - eased * 58 : -322 + eased * 58;
        lift.object.position.set(-25.6 + Math.sin(eased * Math.PI) * 0.6, 0, z); lift.object.rotation.y = going ? Math.PI : 0; lift.drive(Math.abs(z - liftZ)); liftZ = z; lift.setForks(run >= 1 ? 0.9 : 0.16);

        // Torches: light, beam and halo follow the guards
        torches.forEach((g, i) => {
          const yaw = g.object.rotation.y + Math.sin(time * 0.7 + i * 2) * 0.28; forward.set(Math.sin(yaw), -0.16 + Math.sin(time * 0.43 + i) * 0.05, Math.cos(yaw)).normalize();
          p.copy(g.position).addScaledVector(q.set(Math.sin(g.object.rotation.y), 0, Math.cos(g.object.rotation.y)), 0.34); p.y += 1.08;
          port.glows.setPosition(port.torchGlow[i], g.alive ? p : q.set(0, -50, 0));
          const facing = forward.dot(q.copy(ctx.camera.position).sub(p).normalize()); port.glows.setPower(port.torchGlow[i], 0.5 + 3.5 * Math.pow(Math.max(0, facing), 6));
          if (i === 0) { torch.position.copy(p); torch.target.position.copy(p).addScaledVector(forward, 10); torch.target.updateMatrixWorld(); }
        });

        // Car
        door += (doorGoal - door) * Math.min(1, dt * 3.5); car.setDoor(door, 'right');
        if (leaving >= 0) {
          leaving += dt;
          if (leaving > 1.2) { carSpeed = Math.min(16, carSpeed + dt * 4.5); const c = car.object, turn = Math.min(1, (leaving - 1.6) / 1.6); c.rotation.y -= Math.max(0, turn) * dt * 0.62 * (c.rotation.y > 0.02 ? 1 : 0); c.position.x += Math.sin(c.rotation.y) * carSpeed * dt; c.position.z += Math.cos(c.rotation.y) * carSpeed * dt; car.drive(carSpeed * dt); }
        }
      },
      onShot(shot) {
        const horn = hornAt(shot.time), roll = thunderAt(shot.time); cover = Math.max(horn, roll) < 0.5 ? 'None, heard across the yard' : roll >= horn ? 'Thunder' : 'Ship’s horn';
        const t = target.position; place = Math.hypot(t.x - MEET[0], t.z - MEET[1]) < 4 ? 'With his contact' : Math.hypot(t.x - WAIT[0], t.z - WAIT[1]) < 5 ? 'By the car' : t.z < -356 ? 'At the container doors' : 'Between stops';
      },
      onAlarm() { say(difficulty === 'ghost' ? 'They heard it. He is running.' : 'They heard it. He is running for the car, he has to open that door first.', 0.4); audio.play('alarm', { position: new THREE.Vector3(-30, 4, -346), volume: 0.5, delay: 1.5 }); },
      debrief: () => [{ label: 'Sound cover', value: cover }, { label: 'Position', value: place || 'No shot fired' }, { label: 'Horn blasts let pass', value: String(Math.max(0, Math.floor((clock - HORN.first) / HORN.every))) }],
      dispose() { shadowLayers.forEach((layers) => layers.disable(HULL_LAYER)); loops.forEach((l) => l.stop()); rains.forEach((r) => r.dispose()); port.dispose(); },
    };
    // Link all shaders in parallel; the first frame would otherwise do it one by one
    ctx.progress(0.85, 'Adjusting to the dark');
    await ctx.renderer.compileAsync(scene, ctx.camera);
    ctx.progress(1, 'In position');
    return runtime;
  },
};
