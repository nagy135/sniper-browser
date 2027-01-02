/** Long Grass: a retired general plays farmer. Two of his men walk the hillside right past the shooter. */
import * as THREE from 'three';
import { Ballistics, LOAD } from '../core/ballistics';
import { Solid } from '../core/solid';
import type { Actor, ActorStep, MissionDef } from '../core/types';
import { createGrass, createTerrain, createVehicle, fbm, scatter, smooth, type ScatterModel } from '../world';
import { canScatter, placeModels, texture, type Placement } from './m01-build';
import { buildFarm, farmHeight, inYard, onDrive, onPath, PATH, ploughed, stubble } from './m05-farm';
import { follow } from './m01-vehicles';

const AIR = { temperatureC: 19, pressureHpa: 1012, humidity: 0.5 };
const ZERO = 300;
const solver = new Ballistics(LOAD, AIR);
const up = (range: number) => solver.solve(range, THREE.MathUtils.degToRad(-2.4), 0, ZERO).elevationMil.toFixed(1);

const TARGET = 'general';
const TABLE: [number, number] = [-12.6, -427.4];
const SEAT: [number, number] = [-13.3, -428.1];
const TRUCK: [number, number] = [7.5, -427];
const TRUCK_DOOR: [number, number] = [7.4, -424.9];
const BARN_DOOR: [number, number] = [25.4, -435];
const SMOKE_SPOT: [number, number] = [-3, -419.5];
const FENCE: [number, number] = [16.5, -402.2];
/** Metres: how far the patrol can make out a shape, and how close it must be for a shot to give the hide away */
const SIGHT = 75, CLOSE = 50;

export const mission: MissionDef = {
  id: 'm05', index: 5, codename: 'Long Grass', location: 'Barrow Farm, Ellmoor valley', localTime: '18:47', rangeLabel: '420 m', weatherLabel: 'Clear evening, 3 m/s from the left',
  pitch: 'A general retired to a farm he does not know how to run. His men still walk the hill.',
  twist: 'A patrol passes within metres of your hide. Prone and still, you are grass.',
  brief: {
    situation: [
      'Three years ago General Osric Vane signed the order for Tarn Bridge and vanished before the inquiry opened. He now lives on Barrow Farm under the name of the previous owner.',
      'He kept some of his soldiers. Two of them walk the footpath below your position every few minutes. It runs about twenty metres from the grass you are lying in.',
      'They look for shapes and movement. Lie flat and keep still while they are close, then use the quiet when they reach the far end of the path.',
    ],
    target: {
      name: 'General Osric Vane', alias: 'Mr. Barrow', description: 'Late fifties, upright, used to being served. Real farm workers do the work around him.',
      tells: ['Grey beard, no hat', 'Spotless pale vest with a dark red scarf', 'Never lifts or carries anything', 'Sits alone at the garden table'],
    },
    intel: [
      { label: 'Range', value: '400 to 435 m, downhill' }, { label: 'Zero', value: `${ZERO} m` }, { label: 'Dial up', value: `${up(400)} mil at 400 m, ${up(420)} at 420, ${up(435)} at 435` }, { label: 'Wind', value: '3 m/s left to right, watch the grass' },
      { label: 'Patrol', value: 'Two soldiers on the path, 20 m away' }, { label: 'Others', value: 'Farmer in a blue cap, farmhand, one gate guard' },
    ],
    objectives: ['Stay down and find Vane'],
    hints: ['The patrol cannot see you if you are prone and do not move.', 'Range with F. If a solution appears, dial it with G. On Ghost, use the arrow keys.', 'A shot while the patrol is close will bring them straight to you.'],
  },
  env: {
    hdri: 'golden_hour', hdriRotationDeg: 0, environmentIntensity: 0.9, backgroundIntensity: 1.5,
    sun: { azimuthDeg: 238, elevationDeg: 14, color: '#ffdcb2', intensity: 9.4 },
    fog: { color: '#a9b0b0', sunColor: '#ffdcae', density: 0.00042, heightFalloff: 0.012, baseHeight: 0, skyBlend: 0.65 },
    exposure: 1.1,
    grade: { contrast: 1.04, saturation: 1, temperature: 0, shadowsTint: '#7b8087', highlightsTint: '#878078', vignette: 0.3, grain: 0.25 },
    bloom: { strength: 0.45, threshold: 1.1, radius: 0.75 }, mirage: 0.12, weather: {}, air: AIR,
  },
  wind: { bearingDeg: 96, speed: 2.8, gust: 2, gustPeriod: 11 },
  aim: [{ label: 'In the garden', range: 429, inclineDeg: -2, bearingDeg: -1.8, at: 85 }],
  shooter: {
    position: [0, 15, 0], yawDeg: 3.3, pitchDeg: -1.9, stance: 'prone', area: [[-2.4, -1.6], [2.6, -1.6], [3.4, 0.6], [2.4, 3], [-2.2, 3], [-3.2, 0.6]],
    zeroRange: ZERO, magazine: 5, reserve: 5, minMagnification: 5, maxMagnification: 25,
  },
  timeLimit: 440,

  async build(ctx) {
    ctx.progress(0.02, 'Shaping the valley');
    const terrain = await createTerrain({
      size: 5200, center: [0, -500], height: farmHeight, segments: 340,
      focus: [{ x: 0, z: -2, radius: 9, resolution: 0.3 }, { x: 2, z: -424, radius: 50, resolution: 0.6 }, { x: 0, z: -40, radius: 60, resolution: 1.4 }],
      layers: [
        { texture: texture('grass_dry'), tint: '#d6d8b0' },
        { texture: texture('grass'), tint: '#b6c78c', mask: (x, z) => Math.max((1 - stubble(x, z)) * smooth(-0.12, 0.3, fbm(x, z, 34, 4)) * 0.8, 1 - smooth(24, 60, Math.hypot(x, z))) },
        { texture: texture('farm_soil', 'dirt'), tint: '#a39c92', mask: (x, z) => ploughed(x, z) },
        { texture: texture('sand_gravel', 'dry_ground'), tint: '#c3c9ba', normalScale: 0.8, mask: (x, z) => Math.max(inYard(x, z), onDrive(x, z), onPath(x, z) * 0.9) },
      ],
      macro: 0.6,
    });
    const ground = terrain.heightAt;
    ctx.addStatic(terrain.object);
    ctx.setGround((x, z) => ground(x, z));
    ctx.setReverb('open');

    ctx.progress(0.3, 'Raising the farm');
    const farm = await buildFarm(ground);
    for (const o of farm.roots) ctx.addStatic(o);
    const truck = await createVehicle({ kind: 'pickup', color: '#5c6a5a', dirt: 0.75, seed: 6 });
    truck.object.position.set(TRUCK[0], 0, TRUCK[1]);
    truck.object.rotation.y = THREE.MathUtils.degToRad(82);
    ctx.addDynamic(truck.object);

    ctx.progress(0.45, 'Dressing the yard');
    // The walk stops just short of its waypoint, on the side he approaches from.
    const chairAt: [number, number] = [SEAT[0] + 0.06, SEAT[1] - 0.01];
    const chairY = ground(...chairAt);
    const chair = new THREE.Matrix4().makeRotationY(Math.PI / 4).setPosition(chairAt[0], chairY, chairAt[1]);
    const solids = [
      new Solid([0, 0.43, 0.025], [0.5, 0.07, 0.51]),
      new Solid([0, 0.67, -0.26], [0.48, 0.45, 0.06], -0.2),
      ...[-0.27, 0.27].map(x => new Solid([x, 0.65, -0.025], [0.055, 0.065, 0.38])),
    ].map(box => box.place(chair));
    // The near edge of the round top catches a forward slump.
    const table = new THREE.Matrix4().makeRotationY(Math.PI / 4).setPosition(TABLE[0], ground(...TABLE), TABLE[1]);
    solids.push(new Solid([0, 0.75, 0], [0.65, 0.04, 1.04]).place(table));
    const props: Placement[] = [
      { model: 'round_wooden_table_01', at: TABLE, yaw: 20, scale: 0.78 }, { model: 'plastic_monobloc_chair_01', at: chairAt, y: chairY, yaw: 45 }, { model: 'plastic_monobloc_chair_01', at: [-11.6, -426.7], yaw: 200 },
      { model: 'wooden_barrels_01', at: [18.9, -434.8], yaw: 10 }, { model: 'wooden_bucket_01', at: [-7.6, -412.9], yaw: 30 }, { model: 'wooden_bucket_01', at: [19.4, -433.2], yaw: 80 },
      { model: 'wooden_crate_01', at: [18.2, -432.5], yaw: 12 }, { model: 'wooden_crate_02', at: [32.3, -434.6], yaw: 95 }, { model: 'plastic_crate_01', at: [32.2, -433.4], yaw: 20 },
      { model: 'metal_jerrycan_green', at: [10.8, -429.4], yaw: 40 }, { model: 'old_tyre', at: [-48.6, -430.5], tilt: [0, 0, 0] }, { model: 'old_tyre', at: [-48.4, -430.4], y: 0.2 + ground(-48.4, -430.4), yaw: 30 },
      { model: 'Barrel_01', at: [34.8, -436.6] }, { model: 'Barrel_01', at: [35.5, -437], yaw: 50 }, { model: 'tree_stump_01', at: [-12.5, -416.5], yaw: 30, scale: 0.7 }, { model: 'wooden_ladder', at: [20.1, -437.2], yaw: 84, tilt: [-14, 0, 0] },
      { model: 'painted_wooden_bench', at: [-30.5, -432.6], yaw: 8 }, { model: 'potted_plant_02', at: [-23.4, -432.5] }, { model: 'potted_plant_02', at: [-28.2, -432.2], yaw: 90 },
      { model: 'dead_tree_trunk_02', at: [2.7, -1.75], yaw: 14, scale: 0.8 }, { model: 'propane_tank', at: [-18.8, -438.4] }, { model: 'covered_car', at: [-52, -433.2], yaw: 104 },
    ];
    ctx.addStatic(await placeModels(ground, props));

    ctx.progress(0.55, 'Planting trees');
    const plant = async (keys: string[], o: Omit<Parameters<typeof scatter>[0], 'model' | 'ground'>, collide = true, shadow = true) => {
      const model = keys.filter(canScatter) as ScatterModel[];
      if (model.length) ctx.addStatic((await scatter({ ...o, model, ground })).object, { collide, shadow });
    };
    const open = (x: number, z: number) => (1 - inYard(x, z)) * (1 - onDrive(x, z)) * (1 - onPath(x, z));
    const along = (points: [number, number][], every: number, jitter: number, seed: number) => {
      const out: { x: number; z: number; scale: number }[] = [];
      for (let i = 0; i + 1 < points.length; i++) {
        const [ax, az] = points[i], [bx, bz] = points[i + 1], n = Math.round(Math.hypot(bx - ax, bz - az) / every);
        for (let k = 0; k < n; k++) { const s = Math.sin((k + i * 31 + seed) * 78.2) * 0.5; out.push({ x: ax + ((bx - ax) * k) / n + s * jitter, z: az + ((bz - az) * k) / n + Math.sin(s * 91) * jitter, scale: 0.8 + Math.abs(s) * 0.7 }); }
      }
      return out;
    };
    await Promise.all([
      plant(['oak_a', 'oak_b'], { points: [{ x: -39, z: -456, scale: 1.05 }, { x: 58, z: -452, scale: 1.1 }, { x: -66, z: -458, scale: 1.2 }, { x: -9, z: -457, scale: 1 }, { x: 78, z: -300, scale: 1.15 }, { x: -72, z: -150, scale: 1.05 }], seed: 2 }),
      plant(['oak_a', 'birch_a', 'oak_b', 'fir_a'], { area: { x: 0, z: -560, width: 760, depth: 130 }, count: 340, spacing: 5, scale: [0.8, 1.3], mask: (x, z) => smooth(-0.35, 0.1, fbm(x, z, 70)), seed: 3 }, false, false),
      plant(['poplar_a'], { points: along([[96, -402], [150, -399], [260, -374]], 9, 1.2, 4), seed: 4 }, false),
      plant(['bush_a', 'oak_a'], { points: along([[-200, -232], [-96, -226], [-40, -221]], 7, 2.4, 7), seed: 5, scale: [0.6, 1] }, false),
      plant(['bush_a'], { points: [...along([[44, -224], [130, -236], [230, -262]], 5, 2, 9), ...along([[204, -262], [212, -372]], 5, 2, 3), ...along([[-200, -240], [-214, -400]], 6, 2.5, 5)], seed: 6, scale: [0.7, 1.3] }, false),
      plant(['oak_b', 'birch_a', 'oak_a'], { area: { x: -330, z: -330, width: 240, depth: 460 }, count: 190, spacing: 6, scale: [0.8, 1.3], mask: (x, z) => smooth(-0.2, 0.2, fbm(x, z, 80)), seed: 7 }, false, false),
      plant(['oak_b', 'birch_a', 'fir_b'], { area: { x: 380, z: -300, width: 260, depth: 480 }, count: 190, spacing: 6, scale: [0.8, 1.3], mask: (x, z) => smooth(-0.1, 0.3, fbm(x, z, 80)) * (1 - onDrive(x, z)), seed: 8 }, false, false),
      plant(['bush_a', 'shrub_02'], { area: { x: 0, z: -110, width: 260, depth: 170 }, count: 34, scale: [0.4, 0.9], mask: (x, z) => (Math.abs(x) < 16 ? 0 : open(x, z)), seed: 9 }, false),
      plant(['weed_plant_02', 'nettle_plant', 'grass_medium_01'], { area: { x: 0, z: -424, width: 110, depth: 60 }, count: 260, scale: [0.7, 1.4], mask: (x, z) => open(x, z) * 0.8, seed: 10 }, false),
    ]);

    ctx.progress(0.8, 'Growing the long grass');
    /* narrow lane of flattened stems in front of the muzzle, opening towards the farm */
    const lane = (x: number, z: number) => (z < 0.6 && z > -6.5 && Math.abs(x + 0.1) < 0.3 - z * 0.12 ? 0 : 1);
    /* waist-high stems at the sides, shorter grass ahead so that the path and the farm stay in view */
    const ahead = (x: number, z: number) => 1 - smooth(0, 1.4, Math.abs(x) - 1.5 - Math.max(0, -z) * 2);
    const nest = (x: number, z: number) => (Math.hypot(x / 0.95, (z - 0.9) / 1.6) < 1 ? 0 : 1);
    const meadow = (x: number, z: number) => smooth(-0.45, 0.05, fbm(x, z, 9, 3));
    const grass = await Promise.all([
      createGrass({ area: { x: 0, z: -2, radius: 9 }, ground, density: 58, height: [0.07, 0.2], width: 0.0085, color: '#5a6b30', tip: '#98a254', dry: '#b0a062', dryness: 0.36, softness: 0.5, seed: 20 }),
      createGrass({ area: { x: 0, z: -2, radius: 15 }, ground, density: 16, height: [0.45, 0.95], width: 0.0065, color: '#56672f', tip: '#a3a865', dry: '#b9ab78', dryness: 0.38, seeds: 0.4, softness: 0.95, mask: (x, z) => (z > 0.5 ? 1 : 1 - ahead(x, z)) * lane(x, z) * nest(x, z) * (1 - onPath(x, z)), seed: 21 }),
      createGrass({ area: { x: 0, z: -34, width: 150, depth: 76 }, ground, density: 4.4, height: [0.24, 0.56], width: 0.014, color: '#546a2e', tip: '#9ba65c', dry: '#b7a877', dryness: 0.34, seeds: 0.35, softness: 0.95, mask: (x, z) => (Math.hypot(x, z + 2) < 13.5 || z > -13 && ahead(x, z) > 0.5 ? 0 : 1) * lane(x, z) * (1 - onPath(x, z)) * (0.35 + 0.65 * meadow(x, z)), seed: 22 }),
      createGrass({ area: { x: 0, z: -8, width: 36, depth: 18 }, ground, density: 21, height: [0.14, 0.36], width: 0.009, color: '#526a2b', tip: '#98a658', dry: '#b7a970', dryness: 0.32, seeds: 0.3, softness: 0.9, mask: (x, z) => ahead(x, z) * lane(x, z) * nest(x, z) * (1 - onPath(x, z)), seed: 26 }),
      createGrass({ area: { x: 0, z: -150, width: 260, depth: 160 }, ground, density: 1.1, height: [0.45, 0.9], width: 0.028, color: '#5a6838', tip: '#989a63', dry: '#ada076', dryness: 0.5, softness: 0.9, mask: (x, z) => meadow(x, z), minSize: 0.002, seed: 23 }),
      createGrass({ area: { x: 0, z: -420, width: 124, depth: 72 }, ground, density: 3, height: [0.1, 0.36], width: 0.017, color: '#586836', tip: '#959a62', dry: '#aca177', dryness: 0.38, mask: (x, z) => open(x, z) * (0.3 + 0.7 * meadow(x, z)), minSize: 0.0015, seed: 24 }),
      createGrass({ area: { x: -6, z: -312, width: 96, depth: 150 }, ground, density: 1.35, height: [0.2, 0.55], width: 0.022, color: '#5b6a38', tip: '#969a63', dry: '#ada177', dryness: 0.4, mask: (x, z) => (1 - stubble(x, z)) * (1 - ploughed(x, z)) * (0.35 + 0.65 * meadow(x, z)), minSize: 0.0015, seed: 27 }),
      createGrass({ area: { x: -100, z: -315, width: 140, depth: 150 }, ground, density: 1.3, height: [0.12, 0.24], width: 0.016, color: '#a08a50', tip: '#cdb271', dry: '#d2b878', dryness: 0.9, mask: (x, z) => stubble(x, z), minSize: 0.0015, seed: 25 }),
    ]);
    for (const g of grass) ctx.addStatic(g.object, { collide: false });

    ctx.audio.ambience({ wind: 0.5, birds: 0.4, crickets: 0.5, music: 0.14 }, 2);
    const engine = ctx.audio.loop('engine', { position: truck.object.position, volume: 0, refDistance: 16 });

    /* people on the farm */
    const slow = ctx.difficulty === 'recruit' ? 1.35 : ctx.difficulty === 'ghost' ? 0.75 : 1;
    const routine: ActorStep[] = [
      { do: 'play', clip: 'talk-2', seconds: 13, face: 262 },
      { do: 'walk', to: [16, -424.6], speed: 1.15 }, { do: 'walk', to: [9.6, -424.4], speed: 1.15 }, { do: 'emit', event: 'at-truck' }, { do: 'play', clip: 'look-around-2', seconds: 10, face: 170 },
      { do: 'walk', to: [-5, -425.5], speed: 1.15 }, { do: 'walk', to: [-10.4, -429.4], speed: 1.1 }, { do: 'walk', to: SEAT, speed: 0.9 }, { do: 'emit', event: 'seated' },
      { do: 'play', clip: 'sit-table', seconds: 34 * slow, face: 135 }, { do: 'play', clip: 'sit-look', seconds: 12, face: 135 },
      { do: 'walk', to: [-10.4, -429.4], speed: 1 }, { do: 'walk', to: [-7.5, -425], speed: 1.15 }, { do: 'walk', to: SMOKE_SPOT, speed: 1.1 }, { do: 'emit', event: 'smoking' },
      { do: 'play', clip: 'smoke', seconds: 32 * slow, face: 165 }, { do: 'emit', event: 'smoked' },
      { do: 'walk', to: [9, -412], speed: 1.15 }, { do: 'walk', to: FENCE, speed: 1.1 }, { do: 'play', clip: 'thoughtful', seconds: 9, face: 190 }, { do: 'play', clip: 'talk-1', seconds: 10, face: 95 },
      { do: 'walk', to: [22, -420], speed: 1.15 }, { do: 'walk', to: BARN_DOOR, speed: 1.15 }, { do: 'emit', event: 'round' },
    ];
    const walkPath = (offset: number, pause: [string, string], first: number): ActorStep[] => {
      const line = PATH.slice(1, -1).map(([x, z]) => [x, z + offset] as [number, number]);
      const step = (to: [number, number]): ActorStep => ({ do: 'walk', to, speed: 1.42 });
      return [...line.slice(first).map(step), { do: 'play', clip: pause[0], seconds: 17, face: 40 }, ...line.slice(0, -1).reverse().map(step), { do: 'play', clip: pause[1], seconds: 14, face: 320 }, ...line.slice(1, first).map(step)];
    };
    const [target, lead, second] = await Promise.all([
      ctx.actors.spawn({
        id: TARGET, model: 'farmer-vest', tint: '#8a9ab8', accessories: ['scarf-#7a1f22'], role: 'target', position: [BARN_DOOR[0], 0, BARN_DOOR[1]], face: 262, script: routine, solids,
      }),
      ctx.actors.spawn({ id: 'patrol-1', model: 'soldier-cap', role: 'guard', position: [-70, 0, -42.6], face: 60, prop: 'rifle', script: walkPath(0, ['guard-idle', 'look-around'], 1) }),
      ctx.actors.spawn({ id: 'patrol-2', model: 'soldier-helmet', role: 'guard', position: [-73, 0, -42.6], face: 60, prop: 'rifle', script: walkPath(1.2, ['look-around-2', 'guard-idle'], 1) }),
      ctx.actors.spawn({
        id: 'farmer', model: 'man-jacket', accessories: ['cap-#2f4a78'], role: 'civilian', position: [22.6, 0, -435.2], face: 85,
        script: [{ do: 'play', clip: 'listen', seconds: 15, face: 85 }, { do: 'walk', to: [15, -431.3] }, { do: 'play', clip: 'work', seconds: 38, face: 330 }, { do: 'walk', to: [19, -417] }, { do: 'walk', to: [18.6, -402.4] }, { do: 'play', clip: 'work', seconds: 46, face: 180 }, { do: 'play', clip: 'listen', seconds: 24, face: 270 }, { do: 'walk', to: [22.6, -420] }, { do: 'walk', to: [22.6, -435.2] }, { do: 'play', clip: 'idle-waiting', seconds: 12, face: 85 }],
      }),
      ctx.actors.spawn({
        id: 'hand', model: 'farmhand', role: 'civilian', position: [-6.4, 0, -412], face: 0,
        script: [{ do: 'play', clip: 'work', seconds: 20, face: 0 }, { do: 'walk', to: [-22, -409.5] }, { do: 'walk', to: [-46, -427.6] }, { do: 'play', clip: 'work', seconds: 26, face: 300 }, { do: 'walk', to: [-22, -409.5] }, { do: 'walk', to: [-6.4, -412] }, { do: 'play', clip: 'stretch', seconds: 5, face: 190 }],
      }),
      ctx.actors.spawn({
        id: 'gate', model: 'soldier-cap', role: 'guard', position: [38, 0, -411.5], face: 120, prop: 'rifle',
        script: [{ do: 'play', clip: 'guard-idle', seconds: 26, face: 110 }, { do: 'walk', to: [31, -409.8], speed: 1.1 }, { do: 'play', clip: 'guard-stand', seconds: 18, face: 200 }, { do: 'walk', to: [38, -411.5], speed: 1.1 }],
      }),
    ]);

    /* patrol awareness */
    let level = 0, peak = 0, near = Infinity, stepTimer = 0, spotted = false, shotGap = -1, carTime = -1, passes = 0, wasNear = false, calmSince = 0;
    const out = new THREE.CatmullRomCurve3([[...TRUCK], [16, -424.5], [30, -417.4], [70, -408], [140, -392], [240, -372], [330, -361]].map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const told = new Set<string>();
    const tell = (id: string, text: string, delay = 0) => { if (!told.has(id)) { told.add(id); ctx.say('Overwatch', text, { delay }); } };
    const notice = (a: Actor, dt: number): number => {
      const p = ctx.player, dx = p.eye.x - a.position.x, dz = p.eye.z - a.position.z, d = Math.hypot(dx, dz);
      if (!a.alive || d > SIGHT) return 0;
      const speed = Math.hypot(a.velocity.x, a.velocity.z);
      const facing = speed > 0.2 ? (a.velocity.x * dx + a.velocity.z * dz) / (speed * d) : 0.4;
      const shape = p.stance === 'stand' ? 1.5 : p.stance === 'crouch' ? 0.62 : 0;
      const motion = p.moving * (p.stance === 'prone' ? 0.42 : 0.8);
      const range = 1 - smooth(16, SIGHT - 8, d);
      return (shape + motion) * range * (facing > -0.35 ? 1 : 0.4) * dt * 0.62;
    };
    const step = new THREE.Vector3();
    ctx.say('Overwatch', 'Two men on the path, left of you, coming this way. Stay flat and do not move.', { delay: 1.5 });
    ctx.setObjective('Stay prone and still until the patrol has passed');
    ctx.onFlag('seated', () => tell('seat', 'Grey beard, pale vest, red scarf, alone at the table. That is Vane.', 1));
    // A wounded Vane doubles over in his chair. A miss still sends him to the pickup.
    let woundedInChair = false;
    ctx.onFlag('target-wounded', () => {
      if (Math.hypot(target.position.x - SEAT[0], target.position.z - SEAT[1]) > 0.1 || target.zonePosition('pelvis', step).y > chairY + 0.72) return;
      woundedInChair = true;
      target.spec.escape = [{ do: 'play', clip: 'sit-look', seconds: 6 }];
    });
    ctx.onFlag('smoking', () => { if (!ctx.hasFlag('alarm')) tell('smoke', 'He has stopped in the yard for a cigarette. Check the patrol, then take your time.', 0.5); });
    ctx.onFlag('at-truck-door', () => ctx.say('Overwatch', 'He is stuck at the pickup door. Last chance.'));
    ctx.onFlag('fled', () => (carTime = 0));

    return {
      targetId: TARGET,
      update(dt, time) {
        near = Math.min(...[lead, second].map((a) => (a.alive ? Math.hypot(a.position.x - ctx.player.eye.x, a.position.z - ctx.player.eye.z) : Infinity)));
        /* boots in the grass while they are close */
        stepTimer -= dt;
        if (stepTimer <= 0 && near < 60) {
          stepTimer = 0.29;
          const a = Math.floor(time / 0.29) % 2 ? lead : second;
          if (a.velocity.lengthSq() > 0.3) ctx.audio.play('footstep', { position: step.copy(a.position), volume: 0.75, surface: 'grass', rate: 0.92 + Math.random() * 0.16 });
        }
        if (carTime >= 0) {
          carTime += dt;
          follow(truck, out, Math.min(1, Math.pow(carTime / 17, 1.5)), ground);
          engine.move(truck.object.position);
          engine.volume(0.7);
        }
        if (ctx.hasFlag('alarm')) return;

        const seen = Math.max(notice(lead, dt), notice(second, dt));
        level = seen > 0.00005 ? Math.min(1, level + seen) : Math.max(0, level - dt * 0.17);
        peak = Math.max(peak, level);
        ctx.suspicion(level);
        if (level > 0.3) tell('seen', 'They are looking your way. Down, and stay still.');
        if (level >= 1) {
          spotted = true;
          ctx.say('Patrol', 'Contact! In the grass, up on the rise!');
          ctx.alarm(ctx.player.eye.clone());
          return;
        }
        const isNear = near < CLOSE;
        if (isNear !== wasNear) {
          if (isNear) {
            passes++;
            ctx.setObjective('Patrol close: stay prone, do not move, do not fire');
            if (passes > 1) tell(`back${passes}`, 'Patrol is on its way back. Flat and still again.');
          } else {
            calmSince = time;
            ctx.setObjective('Find Vane: grey beard, pale vest, red scarf');
            tell('clear', 'They are past you. Range the yard and dial it in, you have a good minute.', 1);
          }
          wasNear = isNear;
        }
        if (time > 395) tell('late', 'Light is going. Take the next clean look at him or we pull out.');
      },
      onShot() {
        if (shotGap < 0) shotGap = near;
        if (near < CLOSE && !ctx.hasFlag('alarm')) {
          spotted = true;
          ctx.alarm(ctx.player.eye.clone());
        }
      },
      onAlarm() {
        if (woundedInChair) return;
        const { x, z } = target.position;
        // Round the nearer end of the pickup unless already on the door side.
        const approach: ActorStep[] = z < TRUCK_DOOR[1] - 0.3 ? [{ do: 'run', to: [x > TRUCK[0] ? 11.6 : 3.4, -424.4] }] : [];
        target.spec.escape = [
          { do: 'play', clip: 'startled', seconds: 1 }, ...approach, { do: 'run', to: TRUCK_DOOR }, { do: 'emit', event: 'at-truck-door' },
          { do: 'play', clip: 'crouch', seconds: 2.4, face: 0 }, { do: 'play', clip: 'idle-nervous', seconds: 6, face: 200 }, { do: 'hide' }, { do: 'emit', event: 'fled' }, { do: 'play', clip: 'idle-1', seconds: 6 },
        ];
        ctx.setObjective('Vane is running for the pickup. Stop him');
        ctx.say('Overwatch', spotted ? 'They have you. Vane is making for the pickup, finish it.' : 'He heard it. He is running for the pickup, green, by the barn.', { delay: 1.4 });
      },
      debrief: () => [
        { label: 'Patrol at the shot', value: shotGap < 0 ? 'No shot fired' : Number.isFinite(shotGap) ? `${Math.round(shotGap)} m away` : 'Out of the fight' },
        { label: 'Closest to being seen', value: spotted ? 'Spotted' : peak < 0.02 ? 'Never noticed' : `${Math.round(peak * 100)} %` },
        { label: 'Patrol passes survived', value: String(calmSince > 0 ? passes : 0) },
      ],
      dispose() { engine.stop(); },
    };
  },
};
