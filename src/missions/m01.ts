/** First Light: the opening contract. A quiet quarry, a slow target and a spotter who teaches by watching the player. */
import * as THREE from 'three';
import type { ActorStep, MissionDef } from '../core/types';
import { createGrass, createTerrain, fbm, scatter, setWetness, smooth, type ScatterModel } from '../world';
import { canScatter, glow, placeModels, stack, texture, type Placement } from './m01-build';
import { createMistBanks } from './m01-mist';
import { buildWorks, inYard, onHeap, onRoad, quarryHeight, WATER_LEVEL } from './m01-quarry';
import { createCar, createTipper, follow } from './m01-vehicles';

const TARGET = 'broker';
const CAR_SPOT: [number, number] = [24, -212.5];
const CAR_DOOR: [number, number] = [23.2, -210.6];
const CRATE: [number, number] = [-2.6, -217.2];
const CALL_SPOT: [number, number] = [-8.5, -208.5];

export const mission: MissionDef = {
  id: 'm01', index: 1, codename: 'First Light', location: 'Halden Cut quarry, Varrow district', localTime: '05:42', rangeLabel: '220 m', weatherLabel: 'Clear, ground mist, 1 m/s',
  pitch: 'An arms broker checks one crate at sunrise. You have been on the ledge since midnight.',
  twist: 'Your first contract. Learn the rifle: stance, scope, breath, trigger.',
  brief: {
    situation: [
      'Halden Cut closed eleven years ago. The gates still open for people who pay in cash, and this morning a tipper truck is waiting beside the old crusher with one crate that is not on any manifest.',
      'The buyer sends Leon Harrow to check the goods in person. He never stays longer than three minutes and he never comes twice.',
      'You are on a rock shelf above the southern face, 220 metres out. The sun comes up on your right, the air is still, and nobody has a reason to look up.',
    ],
    target: {
      name: 'Leon Harrow', alias: 'The Middleman', description: 'Arms broker. Arrives by car, inspects the crate, speaks to the driver, then calls his buyer.',
      tells: ['Charcoal suit, no overcoat', 'Dark glasses, even at dawn', 'Carries his own briefcase', 'Walks away from the others to make his call'],
    },
    intel: [
      { label: 'Range', value: '220 m, slightly downhill' }, { label: 'Zero', value: '220 m. Hold dead on' }, { label: 'Wind', value: '1 m/s, ignore it' },
      { label: 'Others', value: 'Truck driver, quarry hand, one armed escort' }, { label: 'Window', value: 'About three minutes' },
    ],
    objectives: ['Take up your position on the ledge'],
    hints: ['Lie prone before you aim. The ledge carries the rifle.', 'Hold your breath only when you are ready to fire. You have about seven seconds.', 'He stands still during the phone call. There is no need to rush.'],
  },
  env: {
    hdri: 'dawn_clear', hdriRotationDeg: 0, environmentIntensity: 0.42, backgroundIntensity: 0.8,
    sun: { azimuthDeg: 82, elevationDeg: 11.5, color: '#ffd0a0', intensity: 10.5 },
    fog: { color: '#a3aab4', sunColor: '#ffcd98', density: 0.00115, heightFalloff: 0.04, baseHeight: 0, skyBlend: 0.75 },
    exposure: 0.98,
    grade: { contrast: 1.04, saturation: 1.02, temperature: -0.03, shadowsTint: '#76808e', highlightsTint: '#86807a', vignette: 0.32, grain: 0.28 },
    bloom: { strength: 0.5, threshold: 1.1, radius: 0.75 }, mirage: 0.04, weather: {}, air: { temperatureC: 7, pressureHpa: 1009, humidity: 0.88 },
  },
  wind: { bearingDeg: 250, speed: 0.8, gust: 0.5, gustPeriod: 14 },
  shooter: {
    position: [0, 26, 0], yawDeg: 17, pitchDeg: -4.6, stance: 'crouch', area: [[-3.2, -1.7], [3.4, -1.7], [4, 0.6], [3, 2.8], [-3, 2.8], [-3.8, 0.6]],
    zeroRange: 220, magazine: 5, reserve: 5, minMagnification: 5, maxMagnification: 20,
  },

  async build(ctx) {
    ctx.progress(0.02, 'Cutting the terraces');
    setWetness(0.34);
    const terrain = await createTerrain({
      size: 3600, center: [0, -300], height: quarryHeight, segments: 240,
      focus: [{ x: 0, z: -2, radius: 8, resolution: 0.28 }, { x: 0, z: -222, radius: 50, resolution: 0.55 }, { x: 0, z: -292, radius: 78, resolution: 1.6 }, { x: -118, z: -170, radius: 62, resolution: 1.8 }, { x: -10, z: -60, radius: 80, resolution: 2.4 }],
      layers: [
        { texture: texture('grass', 'grass_dry'), tint: '#a5a183' },
        { texture: texture('gravel', 'dry_ground'), tint: '#cfc4b4', mask: (x, z, h) => Math.max(inYard(x, z), onHeap(x, z), onRoad(x, z), z < -285 && h > 4 && h < 48 ? 0.85 : 0, z > -9 && z < 4 && Math.abs(x) < 7 ? 0.45 + fbm(x, z, 3, 3) : 0, smooth(0.12, 0.4, fbm(x + 90, z, 17, 4)) * 0.9) },
        { texture: texture('sand_gravel', 'gravel'), tint: '#9d9a92', normalScale: 0.7, roughness: 1.25, mask: (x, z) => onRoad(x, z) * 0.9 },
        { texture: texture('quarry', 'cliff'), tint: '#cfc8bf', slope: [33, 46], mask: (x, z) => 1 - onHeap(x, z) },
      ],
      macro: 0.55,
    });
    const ground = terrain.heightAt;
    ctx.addStatic(terrain.object);
    ctx.setGround((x, z) => ground(x, z));
    ctx.setReverb('valley');

    ctx.progress(0.3, 'Setting up the works');
    const works = await buildWorks(ground);
    ctx.addStatic(works.group);

    ctx.progress(0.45, 'Dressing the yard');
    const tipper = await createTipper();
    tipper.object.position.set(4.6, ground(4.6, -220.5), -220.5);
    tipper.object.rotation.y = THREE.MathUtils.degToRad(84);
    ctx.addStatic(tipper.object);
    const old = await createTipper('#5f665c', '#6d6a60', 1);
    old.object.position.set(52, ground(52, -246) + 0.05, -246.5);
    old.object.rotation.y = THREE.MathUtils.degToRad(76);
    ctx.addStatic(old.object);

    const props: Placement[] = [
      { model: 'wooden_military_crate', at: [CRATE[0], CRATE[1] - 1.05], yaw: 4, scale: 1.15 },
      { model: 'old_military_crate', at: [-4.3, -218.9], yaw: 22 }, { model: 'wooden_crate_01', at: [-5.6, -219.6], yaw: -14 }, { model: 'wooden_crate_02', at: [-6.7, -218.6], yaw: 34 },
      ...stack('cement_bag', -14.5, -228.5, [0.62, 0.16, 0.42], [3, 6, 2], ground(-14.5, -228.5), 3, 8), ...stack('cement_bag', -11.2, -229.3, [0.62, 0.16, 0.42], [3, 4, 2], ground(-11, -229), 7, -6),
      { model: 'cement_bag', at: [-9.4, -227.2], yaw: 50 },
      { model: 'Barrel_02', at: [16.5, -231], yaw: 10 }, { model: 'Barrel_02', at: [17.2, -231.4], yaw: 70 }, { model: 'Barrel_01', at: [16.7, -231.9], yaw: 140 }, { model: 'Barrel_02', at: [18.6, -230.1], yaw: 0, y: ground(18.6, -230.1) + 0.24, tilt: [90, 30, 0] },
      { model: 'barrel_03', at: [41, -240.5] }, { model: 'barrel_03', at: [41.8, -240.9], yaw: 60 },
      ...[0, 1, 2, 3].map((i): Placement => ({ model: 'old_tyre', at: [44.5, -238.5], y: ground(44.5, -238.5) + i * 0.24, yaw: i * 40 })), { model: 'old_tyre', at: [45.6, -237.7], yaw: 20 }, { model: 'rusted_wheel_rim_01', at: [46.5, -238.6] },
      { model: 'concrete_road_barrier', at: [34, -217.6], yaw: 3 }, { model: 'concrete_road_barrier', at: [37.2, -217.9], yaw: -5 }, { model: 'concrete_road_barrier', at: [-29, -213], yaw: 64 },
      { model: 'portable_generator', at: [23.4, -240.6], yaw: -10 }, { model: 'metal_jerrycan_green', at: [22.2, -239.9], yaw: 30 }, { model: 'propane_tank', at: [34.2, -240.6] },
      { model: 'utility_box_02', at: [-27.8, -255.4], yaw: 0 }, { model: 'hand_truck', at: [-8.3, -228.4], yaw: 120 }, { model: 'dead_tree_trunk', at: [-31, -188], yaw: 40 },
    ];
    ctx.addStatic(await placeModels(ground, props));

    ctx.progress(0.6, 'Scattering stone');
    const only = (...keys: string[]) => keys.filter(canScatter) as ScatterModel[];
    const rocks = async (keys: string[], o: Omit<Parameters<typeof scatter>[0], 'model' | 'ground'>, solid = true) => {
      const model = only(...keys);
      if (model.length) ctx.addStatic((await scatter({ ...o, model, ground })).object, { collide: solid });
    };
    await Promise.all([
      // rockfall at the foot of the faces
      rocks(['namaqualand_boulder_02', 'namaqualand_boulder_03', 'namaqualand_boulder_05', 'boulder_01'], { area: { x: -10, z: -285, width: 190, depth: 40 }, count: 90, scale: [0.35, 1.3], align: 0.5, sink: 0.22, slope: [3, 34], mask: (x, z) => (1 - inYard(x, z) * 0.93) * 0.9, seed: 3 }),
      rocks(['namaqualand_boulder_02', 'boulder_01', 'rock_07', 'rock_09'], { area: { x: 0, z: -75, width: 190, depth: 130 }, count: 120, scale: [0.4, 1.7], align: 0.6, sink: 0.25, slope: [4, 40], seed: 4 }),
      rocks(['namaqualand_stones_01', 'stone_01', 'sand_rocks_small_01'], { area: { x: -5, z: -222, width: 130, depth: 80 }, count: 420, scale: [0.35, 1.1], align: 0.9, sink: 0.2, mask: (x, z) => (onRoad(x, z) > 0.4 ? 0.06 : 0.75), seed: 5 }),
      // the hide: a boulder on each side, small stones along the lip
      rocks([canScatter('boulder_01') ? 'boulder_01' : 'coast_rocks_05'], { points: [{ x: -3.3, z: -3.0, yaw: 0.7, scale: 0.62 }, { x: 3.9, z: -3.1, yaw: 2.4, scale: 0.8 }, { x: -5.6, z: -1.2, yaw: 1.9, scale: 0.9 }], sink: 0.24, seed: 6 }),
      rocks(['stone_01', 'namaqualand_stones_01'], { area: { x: 0, z: -1.6, width: 9, depth: 4 }, count: 34, scale: [0.12, 0.4], align: 0.9, sink: 0.3, mask: (x) => (Math.abs(x) < 0.7 ? 0.1 : 0.9), seed: 7 }),
      // vegetation
      rocks(['fir_a', 'fir_b', 'pine_a'], { area: { x: -60, z: -420, width: 520, depth: 170 }, count: 420, scale: [0.7, 1.25], spacing: 4, slope: [0, 24], height: [40, 400], mask: (x, z) => smooth(-0.25, 0.3, fbm(x, z, 60)), seed: 8 }, false),
      rocks(['fir_a', 'fir_b', 'birch_a'], { area: { x: 210, z: -360, width: 380, depth: 330 }, count: 260, scale: [0.6, 1.1], spacing: 5, slope: [0, 26], mask: (x, z) => smooth(0, 0.35, fbm(x, z, 50)) * (1 - onRoad(x, z)) * smooth(110, 170, x) * (x < 230 && Math.abs(z + 222 + (x - 0) * 0.14) < 62 ? 0 : 1), seed: 9 }, false),
      rocks(['fir_a', 'pine_b', 'birch_a'], { area: { x: -210, z: -200, width: 200, depth: 420 }, count: 260, scale: [0.7, 1.2], spacing: 5, slope: [0, 26], height: [36, 200], seed: 10 }, false),
      rocks(['bush_a', 'shrub_02', 'wild_rooibos_bush'], { area: { x: 0, z: -80, width: 220, depth: 130 }, count: 330, scale: [0.45, 1.15], slope: [0, 34], mask: (x, z) => smooth(0, 0.3, fbm(x, z, 22)), seed: 11 }, false),
      rocks(['bush_a', 'wild_rooibos_bush', 'birch_a'], { area: { x: -10, z: -300, width: 200, depth: 60 }, count: 60, scale: [0.35, 0.8], slope: [0, 26], height: [8, 46], seed: 12 }, false),
      rocks(['weed_plant_02', 'nettle_plant', 'dandelion_01', 'grass_medium_01'], { area: { x: 0, z: -225, width: 120, depth: 90 }, count: 220, scale: [0.6, 1.3], slope: [0, 20], mask: (x, z) => (onRoad(x, z) > 0.1 ? 0 : 0.35 + smooth(0, 0.4, fbm(x, z, 12))), seed: 13 }, false),
    ]);

    ctx.progress(0.82, 'Growing grass');
    const grass = await Promise.all([
      createGrass({ area: { x: 0, z: 0, radius: 9 }, ground, density: 16, height: [0.1, 0.34], color: '#6b6d3c', tip: '#b7a66e', dryness: 0.6, seeds: 0.25, softness: 0.7, mask: (x, z) => (Math.abs(x) < 1.1 - z * 0.12 && z < 0.4 ? 0 : 0.25) + (Math.abs(x) < 1.1 - z * 0.12 && z < 0.4 ? 0 : 1) * smooth(-0.1, 0.35, fbm(x, z, 2.6, 3)), seed: 2 }),
      createGrass({ area: { x: 0, z: -70, width: 170, depth: 120 }, ground, density: 1.7, height: [0.3, 0.75], width: 0.016, color: '#6b6d42', tip: '#8c8761', dryness: 0.45, mask: (x, z) => smooth(-0.2, 0.2, fbm(x, z, 14, 3)), seed: 3 }),
    ]);
    for (const g of grass) ctx.addStatic(g.object, { collide: false });

    const banks: [number, number][] = [];
    for (let i = 0; i < 34; i++) banks.push([Math.sin(i * 12.9) * 95 - 5, -182 - ((i * 37) % 100)]);
    const mist = createMistBanks({ points: banks, ground: (x, z) => Math.min(ground(x, z), 2.5), size: [42, 5.5], color: '#d3bfa8', opacity: 0.2, drift: [-0.1, 0.03] });
    ctx.addStatic(mist.object, { collide: false, shadow: false });

    // standing water wherever the yard dips below one level
    const water = new THREE.Mesh(new THREE.PlaneGeometry(150, 100).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#17150f', roughness: 0.035, metalness: 0, envMapIntensity: 1.25 }));
    water.position.set(-4, WATER_LEVEL, -222);
    water.receiveShadow = true;
    water.name = 'puddles';
    water.userData.surface = 'water';
    ctx.addStatic(water, { shadow: false });

    const halos: THREE.Sprite[] = [];
    for (const p of works.lamps) {
      const halo = glow('#ff9a42', 2.6, 1.6);
      halo.position.copy(p);
      const light = new THREE.PointLight('#ff9340', 60, 26, 2);
      light.position.copy(p).add(new THREE.Vector3(0, -0.4, 0.2));
      ctx.scene.add(light);
      ctx.addStatic(halo, { collide: false, shadow: false });
      halos.push(halo);
    }

    /* the car that brings him */
    const car = await createCar('#14161a');
    ctx.addDynamic(car.object);
    /* headlight glare in the haze, so that the car can be spotted from the ledge without the scope */
    const glare = glow('#ffe2b4', 8, 3);
    glare.position.set(0, 0.95, 2.9);
    car.object.add(glare);
    const inbound = new THREE.CatmullRomCurve3([[190, -243], [150, -227], [110, -217.5], [70, -213], [44, -212.4], [CAR_SPOT[0], CAR_SPOT[1]]].map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const outbound = new THREE.CatmullRomCurve3([[CAR_SPOT[0], CAR_SPOT[1]], [12, -211], [2, -204], [6, -196.5], [18, -197], [40, -206], [80, -214], [150, -228], [230, -252]].map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const drive = (curve: THREE.CatmullRomCurve3, t: number) => follow(car, curve, t, ground);
    drive(inbound, 0);
    const engine = ctx.audio.loop('engine', { position: car.object.position, volume: 0.5, refDistance: 18 });
    const generator = ctx.audio.loop('generator', { position: new THREE.Vector3(23.4, 1, -240.6), volume: 0.35, refDistance: 14 });
    ctx.audio.ambience({ wind: 0.22, birds: 0.6, industrial: 0.12, music: 0.18 }, 2);

    /* people */
    const callSeconds = ctx.difficulty === 'recruit' ? 58 : ctx.difficulty === 'ghost' ? 26 : 42;
    const routine: ActorStep[] = [
      { do: 'hide' }, { do: 'waitFlag', flag: 'parked' }, { do: 'teleport', to: [CAR_DOOR[0], 0, CAR_DOOR[1]], face: 200 }, { do: 'show' },
      { do: 'play', clip: 'look-around', seconds: 4, face: 215 },
      { do: 'walk', to: [10, -211] }, { do: 'walk', to: [CRATE[0] + 0.3, CRATE[1] + 0.25] }, { do: 'emit', event: 'at-crate' },
      { do: 'play', clip: 'work', seconds: 9, face: 0 }, { do: 'play', clip: 'thoughtful', seconds: 6, face: 40 },
      { do: 'walk', to: [2.8, -216.5] }, { do: 'emit', event: 'talking' },
      { do: 'play', clip: 'talk-2', seconds: 13, face: 138 },
      { do: 'walk', to: CALL_SPOT }, { do: 'emit', event: 'calling' },
      { do: 'play', clip: 'phone', seconds: callSeconds, face: 170 }, { do: 'emit', event: 'call-over' },
      { do: 'walk', to: [2, -213.8] }, { do: 'play', clip: 'talk-1', seconds: 9, face: 60 },
      { do: 'walk', to: [12, -209.6] }, { do: 'emit', event: 'last-stop' }, { do: 'play', clip: 'look-around-2', seconds: 11, face: 195 },
      { do: 'walk', to: CAR_DOOR }, { do: 'play', clip: 'look-around', seconds: 4, face: 200 }, { do: 'hide' }, { do: 'emit', event: 'boarded' },
      { do: 'play', clip: 'idle-1', seconds: 600 },
    ];
    const escape: ActorStep[] = [
      { do: 'play', clip: 'startled', seconds: 0.9 }, { do: 'show' }, { do: 'run', to: [14, -209.2] }, { do: 'run', to: CAR_DOOR }, { do: 'emit', event: 'at-door' },
      { do: 'play', clip: 'crouch', seconds: 2.2, face: 0 }, { do: 'play', clip: 'idle-nervous', seconds: 5.5, face: 200 }, { do: 'hide' }, { do: 'emit', event: 'fled' }, { do: 'play', clip: 'idle-1', seconds: 5 },
    ];
    /* still in the car when the shot falls: nobody gets out, the car itself is the escape */
    const inside: ActorStep[] = [{ do: 'hide' }, { do: 'play', clip: 'idle-1', seconds: 600 }];
    await Promise.all([
      ctx.actors.spawn({
        id: TARGET, model: 'suit-charcoal', role: 'target', position: [CAR_DOOR[0], 0, CAR_DOOR[1]], face: 200, script: routine, loop: false, prop: 'briefcase', accessories: ['sunglasses'],
        escape,
      }),
      ctx.actors.spawn({
        id: 'driver', model: 'worker-overalls', role: 'civilian', position: [4.6, 0, -214.9], face: 180,
        script: [
          { do: 'play', clip: 'smoke', seconds: 16, face: 150 }, { do: 'play', clip: 'idle-waiting', seconds: 7, face: 100 }, { do: 'walk', to: [7.2, -216.2] }, { do: 'play', clip: 'idle-2', seconds: 6, face: 200 }, { do: 'walk', to: [4.6, -214.9] },
          { do: 'waitFlag', flag: 'talking', clip: 'idle-waiting' }, { do: 'play', clip: 'listen', seconds: 7, face: 312 }, { do: 'play', clip: 'talk-1', seconds: 7, face: 312 }, { do: 'walk', to: [6.6, -216] }, { do: 'play', clip: 'smoke', seconds: 400, face: 170 },
        ],
        loop: false,
      }),
      ctx.actors.spawn({
        id: 'hand', model: 'worker-hivis-yellow', role: 'civilian', position: [-12.6, 0, -226.9], face: 0,
        script: [
          { do: 'play', clip: 'work', seconds: 14, face: 5 }, { do: 'play', clip: 'stretch', seconds: 5, face: 170 }, { do: 'walk', to: [-22, -231.6] }, { do: 'play', clip: 'clipboard', seconds: 12, face: 190 },
          { do: 'walk', to: [-12.6, -226.9] }, { do: 'play', clip: 'scratch-head', seconds: 4, face: 200 },
        ],
      }),
      ctx.actors.spawn({
        id: 'escort', model: 'guard-tactical', role: 'guard', position: [17.5, 0, -214.6], face: 200, prop: 'rifle',
        script: [
          { do: 'play', clip: 'guard-idle', seconds: 22, face: 205 }, { do: 'walk', to: [27.5, -217.6], speed: 1.1 }, { do: 'play', clip: 'guard-stand', seconds: 16, face: 100 }, { do: 'walk', to: [17.5, -214.6], speed: 1.1 }, { do: 'play', clip: 'guard-idle', seconds: 14, face: 250 },
        ],
      }),
    ]);

    /* story and lessons */
    let carState: 'in' | 'parked' | 'out' | 'braking' | 'turned' = 'in';
    let carTime = 0;
    let carSpeed = 0;
    let carAt = 0; // metres along the current curve
    let retreat: THREE.CatmullRomCurve3 | null = null;
    const arrival = inbound.getLength();
    /** Tight turn towards the open side of the yard, then back along the haul road */
    const turnRound = (): THREE.CatmullRomCurve3 => {
      const u = Math.min(1, carAt / arrival), p = inbound.getPointAt(u), d = inbound.getTangentAt(u).setY(0).normalize();
      const side = new THREE.Vector3(-d.z, 0, d.x);
      if (side.z < 0) side.negate();
      const points = [[0, 0], [6, 0.6], [10, 5], [6.5, 10], [-3, 10.5], [-16, 6]].map(([a, b]) => p.clone().addScaledVector(d, a).addScaledVector(side, b));
      for (let m = carAt - 38; m > 0; m -= 26) points.push(inbound.getPointAt(m / arrival).addScaledVector(side, 1.5));
      points.push(new THREE.Vector3(262, 0, -263), new THREE.Vector3(330, 0, -292));
      return new THREE.CatmullRomCurve3(points, false, 'centripetal');
    };
    let steadySince = -1;
    let ranged = false;
    let fPressed = -Infinity;
    let firstZoom = 0;
    let zoomed = false;
    let settled = false;
    const look = new THREE.Vector3(), probe = new THREE.Vector3();
    /** Same question the rangefinder asks: does the line of sight meet a person or the ground? */
    const reading = (): boolean => {
      ctx.camera.getWorldDirection(look);
      const eye = ctx.player.eye;
      if (ctx.actors.raycast(eye, probe.copy(eye).addScaledVector(look, 900))) return true;
      for (let d = 60; d < 900; d += 3) { probe.copy(eye).addScaledVector(look, d); if (ground(probe.x, probe.z) > probe.y) return true; }
      return false;
    };
    const told = new Set<string>();
    const tell = (id: string, text: string, delay = 0): boolean => {
      if (told.has(id)) return false;
      told.add(id);
      ctx.say('Overwatch', text, { delay });
      return true;
    };
    const onKey = (e: KeyboardEvent) => { if (e.code === 'KeyF' && !e.repeat) fPressed = performance.now(); };
    addEventListener('keydown', onKey);
    ctx.onFlag('calling', () => { if (!ctx.hasFlag('alarm')) { tell('call', 'He is on the phone and standing still. This is your shot.'); } });
    ctx.onFlag('last-stop', () => { if (!ctx.hasFlag('alarm')) tell('last', 'He is heading for the car. Last clean look at him.'); });
    ctx.onFlag('boarded', () => { carState = 'out'; carTime = 0; });
    ctx.onFlag('fled', () => { carState = 'out'; carTime = 0; });
    ctx.onFlag('at-door', () => ctx.say('Overwatch', 'He is at the car door. One more chance, take it.'));
    ctx.say('Overwatch', 'Car on the haul road, right side. That is our man.', { delay: 2 });

    return {
      targetId: TARGET,
      update(dt, time) {
        mist.update(time);
        halos.forEach((h, i) => ((h.material as THREE.SpriteMaterial).opacity = 0.9 + 0.1 * Math.sin(time * 31 + i * 2) * (Math.sin(time * 0.9 + i) > 0.93 ? 3 : 0.3)));
        carTime += dt;
        if (carState === 'in') {
          const t = Math.min(1, carTime / 15);
          drive(inbound, 1 - Math.pow(1 - t, 1.7));
          engine.move(car.object.position);
          engine.volume(0.5 * (1 - t * 0.7));
          if (t >= 1) { carState = 'parked'; glare.visible = false; car.setLights({ head: 0.25, brake: 0 }); engine.volume(0.08); ctx.flag('parked'); }
        } else if (carState === 'braking') {
          carSpeed = Math.max(0, carSpeed - 8.5 * dt);
          carAt = Math.min(arrival, carAt + carSpeed * dt);
          drive(inbound, carAt / arrival);
          engine.move(car.object.position);
          if (carSpeed === 0 && carTime > 0.9) { retreat = turnRound(); carState = 'turned'; glare.visible = false; carTime = 0; carAt = 0; car.setLights({ head: 1, brake: 0 }); }
        } else if (carState === 'turned' && retreat) {
          carSpeed = Math.min(carAt < 24 ? 6.5 : 21, carSpeed + 5.5 * dt);
          const length = retreat.getLength();
          carAt = Math.min(length, carAt + carSpeed * dt);
          drive(retreat, carAt / length);
          engine.move(car.object.position);
          engine.volume(0.65);
          if (carTime > 8.5) ctx.fail('The shot warned Harrow before he arrived. His car turned back.');
        } else if (carState === 'out') {
          const t = Math.min(1, carTime / 15);
          drive(outbound, Math.pow(t, 1.6));
          engine.move(car.object.position);
          engine.volume(0.6);
          if (ctx.hasFlag('boarded') && !ctx.hasFlag('alarm') && carTime > 6) ctx.fail('Harrow drove away with the deal done.');
        }

        /* one lesson at a time, driven by what the player actually does */
        if (ctx.hasFlag('alarm') || ctx.hasFlag('shot-fired')) return;
        const p = ctx.player;
        if (p.stance !== 'prone') {
          ctx.setObjective('Go prone (Z)');
          if (time > 8) tell('prone', 'Get flat on the ledge. Prone is the steadiest you will ever be.');
        } else if (p.aimBlend < 0.6) {
          ctx.setObjective(ctx.hasFlag('parked') ? 'Look through the scope (right mouse)' : 'Watch the car through the scope (right mouse)');
          if (time > 11) tell('scope', ctx.hasFlag('parked') ? 'Now get behind the glass. Use the wheel to pull the yard closer.' : 'Get behind the glass and follow that car. The wheel changes the zoom.');
        } else if (!ctx.hasFlag('parked')) {
          if (!firstZoom) firstZoom = p.magnification;
          if (Math.abs(p.magnification - firstZoom) > 0.6) zoomed = true;
          if (p.holdingBreath) settled = true;
          ctx.setObjective(!zoomed ? 'Follow the car. Change the zoom with the wheel' : !settled ? 'Hold your breath (Shift) and watch the picture settle' : 'Follow the car until it stops. Do not fire yet');
        } else if (ctx.hasFlag('call-over')) {
          ctx.setObjective('Stop Harrow before he reaches his car');
        } else if (ctx.hasFlag('calling')) {
          ctx.setObjective('Take the shot while he is on the phone');
        } else {
          if (!ranged && performance.now() - fPressed < 250) ranged = reading();
          ctx.setObjective(ranged ? 'Identify Harrow: charcoal suit, dark glasses, briefcase' : 'Find Harrow. Range him with F');
          if (ctx.hasFlag('at-crate')) tell('ident', 'Charcoal suit, dark glasses, briefcase. That is Harrow. Two hundred and twenty metres, hold dead on.');
        }
        if (p.holdingBreath && p.aimBlend > 0.8) {
          if (steadySince < 0) steadySince = time;
          if (time - steadySince > 0.7) { if (ctx.hasFlag('calling')) tell('breath', 'Good. Now squeeze, do not pull.'); else tell('steady', 'Good, that is how steady it gets. Save your breath for the shot.'); }
        } else {
          steadySince = -1;
          if (ctx.hasFlag('calling') && !ctx.hasFlag('call-over') && p.aimBlend > 0.8) tell('hold', 'Hold your breath with Shift, settle the cross on his chest.', 3.5);
        }
      },
      onAlarm() {
        if (carState === 'in') {
          const t = Math.min(1, carTime / 15);
          carAt = (1 - Math.pow(1 - t, 1.7)) * arrival;
          carSpeed = ((1.7 * arrival) / 15) * Math.pow(1 - t, 0.7);
          carState = 'braking';
          carTime = 0;
          car.setLights({ brake: 1 });
          escape.splice(0, escape.length, ...inside);
          ctx.setObjective('The car is turning back');
          ctx.say('Overwatch', 'Too early. They heard it and the car is turning round. We have lost him.', { delay: 0.8 });
          return;
        }
        // already next to the car: no detour across the yard
        const broker = ctx.actors.get(TARGET), detour = escape.findIndex((e) => e.do === 'run');
        const atCar = !!broker && Math.hypot(broker.position.x - CAR_DOOR[0], broker.position.z - CAR_DOOR[1]) < 11;
        if (atCar) escape.splice(detour, 1);
        ctx.setObjective(atCar ? 'Harrow is getting back into the car. Stop him' : 'Harrow is running for the car. Stop him');
        ctx.say('Overwatch', atCar ? 'They heard that. He is ducking behind the car door.' : 'They heard that. He is running for the car. Stay on him.', { delay: 1.2 });
      },
      debrief: () => [
        { label: 'Window used', value: retreat || carState === 'braking' ? 'Too early, he was still in the car' : ctx.hasFlag('alarm') ? 'On the run' : ctx.hasFlag('call-over') ? 'On his way out' : ctx.hasFlag('calling') ? 'During the call' : ctx.hasFlag('at-crate') ? 'At the truck' : 'On arrival' },
        { label: 'Crate', value: ctx.actors.get(TARGET)?.alive ? 'Sold on before noon' : 'Recovered at 06:10' },
      ],
      dispose() {
        removeEventListener('keydown', onKey);
        engine.stop();
        generator.stop();
        mist.dispose();
      },
    };
  },
};
