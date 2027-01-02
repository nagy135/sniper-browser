/** M02 "Last Toast": find one man among his guests and two paid doubles. */
import * as THREE from 'three';
import type { Actor, ActorSpec, ActorStep, MissionContext, MissionDef, MissionRuntime } from '../core/types';
import { BELL, buildCity, cityMaterials, LOWER, PARTY, TERRACE } from './m02-city';
import { traffic } from './city-traffic';
import { buildTerrace, DAIS, STAIR } from './m02-terrace';

type P = [number, number];
/** Terrace-local to world */
const w = (x: number, z: number): P => [PARTY.x + x, PARTY.z + z];
const at = (x: number, z: number): [number, number, number] => [PARTY.x + x, TERRACE, PARTY.z + z];
const go = (x: number, z: number, speed?: number): ActorStep => ({ do: 'walk', to: w(x, z), ...(speed ? { speed } : {}) });
const play = (clip: string, seconds: number, face?: number): ActorStep => ({ do: 'play', clip, seconds, ...(face === undefined ? {} : { face }) });

const ROUNDS = 3;
/** One round of the host: two short chats, two looks at the phone in the open, then the toast. His hands are empty until he takes a glass on the way to the step. */
const round = (n: number): ActorStep[] => [
  play('talk-2', 5, 200), go(-2.4, 6.6), { do: 'emit', event: `phone-${n}` }, play('phone-text', 9, 172), go(1.4, 4.9), go(5.4, 4.7), play('talk-1', 5, 70),
  go(8.6, 3.4), go(9.6, 6.7), play('phone', 9, 190), play('look-around', 3, 200), go(7.0, 4.9), { do: 'emit', event: `glass-${n}` }, go(3.4, 3.2), { do: 'emit', event: `gather-${n}` }, go(DAIS.x, DAIS.z + 0.1, 1),
  { do: 'emit', event: `toast-${n}` }, play('drink-idle', 13, 180), play('drink', 5, 180), play('drink-idle', 4, 180), { do: 'emit', event: `after-${n}` },
  go(-1.6, 3), go(-4.9, 3.9), { do: 'emit', event: `down-${n}` },
];
const escape: ActorStep[] = [
  play('startled', 0.8), { do: 'run', to: w(4.2, 0.1) }, { do: 'run', to: w(9.8, -0.9) }, { do: 'run', to: w(15.6, 0) }, { do: 'run', to: w(STAIR.x0, 0), speed: 3.4 }, { do: 'run', to: w(STAIR.x1, 0), speed: 3 },
  { do: 'run', to: [LOWER.x - 4, LOWER.z + 4.6] }, { do: 'run', to: [LOWER.x + 8.6, LOWER.z - 0.9] }, { do: 'emit', event: 'locked' }, play('work', 6.5, 0), { do: 'walk', to: [LOWER.x + 8.6, LOWER.z - 2.4], speed: 1.6 }, { do: 'hide' },
];

interface Guest { spec: Omit<ActorSpec, 'script' | 'position' | 'role'> & { role?: ActorSpec['role'] }; from: P; script: ActorStep[]; toast: P }
const chat = (face: number, order: string[], base = 6): ActorStep[] => order.map((c, i) => play(c, base + ((i * 7 + face) % 5), i === 0 ? face : undefined));
const GUESTS: Guest[] = [
  // The two doubles
  { spec: { id: 'double-1', model: 'waistcoat-bald', face: 120, prop: 'glass' }, from: [9.9, 3.9], script: [play('drink-idle', 8, 110), play('drink', 5), play('drink-idle', 4), go(6.2, 4.4), play('drink-idle', 9, 260), play('drink', 5), play('listen', 7), go(9.9, 3.9)], toast: [4.7, 2.7] },
  { spec: { id: 'double-2', model: 'waistcoat-bald', face: 250, prop: 'glass', accessories: ['sunglasses'] }, from: [-3.1, -0.5], script: [play('drink-idle', 10, 250), play('drink', 5), play('listen', 7), go(-7.6, 3.4), play('drink', 5, 300), play('drink-idle', 12), go(-3.2, 5.9), play('drink-idle', 8, 175), play('drink', 5), go(-3.1, -0.5)], toast: [-3.4, 2.2] },
  { spec: { id: 'g1', model: 'suit-black', face: 70, prop: 'glass' }, from: [-7.2, 5.2], script: chat(75, ['talk-1', 'listen', 'laugh', 'drink-idle', 'talk-3']), toast: [-4.6, 4.2] },
  { spec: { id: 'g2', model: 'party-woman-dark', face: 290, prop: 'glass' }, from: [-5.6, 5.8], script: chat(300, ['listen', 'talk-2', 'laugh', 'talk-1', 'drink-idle']), toast: [-2.9, 4.0] },
  { spec: { id: 'g3', model: 'suit-violet-tie', face: 180, prop: 'glass' }, from: [-6.2, 4.4], script: chat(190, ['drink-idle', 'listen', 'talk-2', 'drink', 'laugh']), toast: [-5.6, 1.6] },
  { spec: { id: 'g4', model: 'elder-blazer', face: 200, prop: 'glass' }, from: [6.3, 6.8], script: chat(330, ['talk-2', 'listen', 'thoughtful', 'talk-1', 'drink']), toast: [5.2, 4.4] },
  { spec: { id: 'g5', model: 'business-woman-burgundy', face: 250, prop: 'glass' }, from: [7.5, 5.5], script: chat(265, ['listen', 'talk-1', 'laugh', 'listen', 'drink-idle']), toast: [6.4, 2.6] },
  { spec: { id: 'g6', model: 'party-woman-brown', face: 60, prop: 'glass' }, from: [12.3, 3.7], script: [...chat(280, ['talk-3', 'laugh', 'listen']), go(12.6, 6.6), play('look-around', 9, 185), play('drink', 5), go(12.3, 3.7)], toast: [6.9, 0.4] },
  { spec: { id: 'g7', model: 'suit-navy', face: 110, prop: 'glass' }, from: [10.9, 2.6], script: chat(60, ['listen', 'talk-2', 'drink', 'talk-1']), toast: [4.2, -0.6] },
  { spec: { id: 'g8', model: 'man-sweater', face: 330, prop: 'glass' }, from: [-12.9, 3.2], script: chat(10, ['idle-2', 'talk-1', 'drink-idle', 'laugh']), toast: [-6.6, 3.2] },
  { spec: { id: 'g9', model: 'business-woman-navy', face: 350, prop: 'glass' }, from: [-11.6, 3.3], script: [...chat(300, ['talk-2', 'listen', 'drink']), go(-10.8, 6.7), play('phone', 12, 200), go(-11.6, 3.3)], toast: [-2.8, -0.6] },
  { spec: { id: 'g10', model: 'woman-cardigan', face: 120, prop: 'glass' }, from: [-4.4, -1.2], script: chat(100, ['listen', 'talk-1', 'listen', 'laugh']), toast: [-4.5, -0.2] },
  { spec: { id: 'g11', model: 'suit-charcoal', face: 0 }, from: [13.4, -6.35], script: [play('sit-talk', 14, 180), play('sit-idle', 9), play('sit-look', 9)], toast: [13.4, -6.35] },
  { spec: { id: 'barman', model: 'waiter', face: 180 }, from: [-12.4, -0.9], script: [play('work', 9, 180), go(-13.8, -0.9), play('work', 6, 10), go(-12.4, -0.9), play('idle-2', 7, 180)], toast: [-12.4, -0.9] },
  { spec: { id: 'waiter', model: 'waiter', face: 90, prop: 'glass' }, from: [-9.2, 1.6], script: [go(-1.6, 3.6), play('drink-idle', 3, 120), go(5.2, 3.5), play('idle-1', 3, 60), go(9.2, 4.9), play('drink-idle', 3, 90), go(3.4, 6.7), go(-7.8, 6.7), play('idle-1', 3, 300), go(-9.2, 1.6), play('idle-1', 6, 0)], toast: [-8.4, 2.6] },
  { spec: { id: 'guard', model: 'guard-security', role: 'guard', face: 180, accessories: ['earpiece'] }, from: [-7.2, -3.4], script: [play('guard-stand', 14, 170), play('look-around', 5, 200)], toast: [-7.2, -3.4] },
];

function party(ctx: MissionContext): { update(dt: number): void } {
  const bearing = (a: P, b: P): number => (Math.atan2(b[0] - a[0], a[1] - b[1]) * 180) / Math.PI;
  const set = (id: string, steps: ActorStep[], loop: boolean): void => { const a = ctx.actors.get(id); if (a?.alive && !a.alarmed) a.setScript(steps, loop); };
  const gather = (): void => {
    GUESTS.forEach((g, i) => {
      if (['barman', 'guard', 'g11', 'waiter'].includes(g.spec.id)) return;
      const face = bearing(g.toast, [DAIS.x, DAIS.z]);
      set(g.spec.id, [play('idle-2', 0.3 + (i % 5) * 0.5), go(...g.toast, 1.3), play('listen', 6, face), play('drink-idle', 7), play('drink', 5), play('drink-idle', 40)], false);
    });
  };
  const disperse = (): void => GUESTS.forEach((g) => { if (!['barman', 'guard', 'g11', 'waiter'].includes(g.spec.id)) set(g.spec.id, [go(...g.from, 1.25), ...g.script], true); });
  for (let n = 1; n <= ROUNDS; n++) {
    ctx.onFlag(`gather-${n}`, gather); ctx.onFlag(`after-${n}`, disperse);
    ctx.onFlag(`toast-${n}`, () => {
      // One waiter walks through the line of fire in the middle of every toast
      set('waiter', [play('idle-1', 1.5, 90), go(-3.9, 5.6, 1.5), go(5.6, 5.9, 1.05), play('drink-idle', 4, 90), go(-9.2, 6.4), go(-9.2, 1.6)], false);
      ctx.say('Overwatch', n === 1 ? 'He is on the step. Glass in hand, standing still. This is the moment.' : 'Same step, same speech. Take him.', { delay: 0.6 });
      if (n === 1) ctx.say('Overwatch', 'Waiter coming across. Let him pass.', { delay: 5.2 });
    });
  }
  const host = ctx.actors.get('host')!, crowd = GUESTS.filter((g) => !['barman', 'g11'].includes(g.spec.id)).map((g) => ctx.actors.get(g.spec.id)!);
  return {
    update(dt) {
      // Guests step aside for the host instead of walking through him
      if (!host.alive || host.alarmed) return;
      for (const a of crowd) {
        const x = a.position.x - host.position.x, z = a.position.z - host.position.z, d = Math.hypot(x, z);
        if (!a.alive || d > 0.75) continue;
        const side = d > 0.05 ? 1 / d : 0, step = Math.min(0.75 - d, dt * 1.6);
        a.position.x += (side ? x * side : 1) * step; a.position.z += z * side * step;
      }
    },
  };
}

/** Champagne glasses in the guests' hands: kept level unless they are at the lips, and bright enough to be read from the tower */
function glasses(ctx: MissionContext): { host(held: boolean): void; update(): void } {
  const all: { glass: THREE.Object3D; grip: THREE.Object3D | null; head: THREE.Object3D | null; host: boolean; owner: Actor }[] = [];
  for (const a of ctx.actors.all()) {
    let head: THREE.Object3D | null = null;
    a.object.traverse((o) => { if ((o as THREE.Bone).isBone && /head$/i.test(o.name)) head = o; });
    a.object.traverse((o) => {
      const wine = o.children.length === 3 ? ((o.children[1] as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined) : undefined;
      if (wine?.color?.getHex() !== 0xd9b25a) return;
      o.scale.setScalar(1.18); wine.transparent = false; wine.color.set('#c98a24'); wine.emissive.set('#d08a20'); wine.emissiveIntensity = 1.2;
      for (const i of [0, 2]) { const m = (o.children[i] as THREE.Mesh).material as THREE.MeshStandardMaterial; m.opacity = i ? 0.5 : 0.2; m.depthWrite = false; }
      all.push({ glass: o, grip: o.parent, head, host: a.id === 'host', owner: a });
    });
  }
  let held = false;
  const parent = new THREE.Quaternion(), level = new THREE.Quaternion(), rest = new THREE.Quaternion(), p = new THREE.Vector3(), h = new THREE.Vector3();
  return {
    host: (v) => { held = v; },
    update() {
      for (const g of all) {
        if (!g.owner.alive || g.glass.parent !== g.grip) continue;
        if (g.host) g.glass.visible = held;
        if (!g.glass.visible || !g.glass.parent || !g.head) continue;
        g.glass.parent.updateWorldMatrix(true, false); g.glass.parent.getWorldQuaternion(parent); g.glass.getWorldPosition(p); g.head.getWorldPosition(h);
        g.glass.quaternion.slerpQuaternions(level.copy(parent).invert(), rest, 1 - THREE.MathUtils.smoothstep(p.distanceTo(h), 0.24, 0.36));
      }
    },
  };
}

export const mission: MissionDef = {
  id: 'm02', index: 2, codename: 'Last Toast', location: 'Old Quarter, Valmora', localTime: '20:47', rangeLabel: '310 m', weatherLabel: 'Clear dusk, 2–4 m/s',
  pitch: 'A roof party at dusk. Three men look like the host. Only one of them is.', twist: 'Pick the host out of his own guests and two paid doubles.',
  brief: {
    situation: [
      'Casimir Dorn sells the names of protected witnesses. Four people on his last list are dead. Tonight he celebrates the next sale on the roof of the Hotel Meridian.',
      'He knows he is hunted, so he pays two men to look like him: same shaved head, same waistcoat. They do not know what he sells. They must go home tonight.',
      'You are in the bell tower across the square. Watch how he behaves, then decide.',
    ],
    target: {
      name: 'Casimir Dorn', alias: 'The Host', description: 'Mid-forties, heavy build, shaved head, dark waistcoat over a grey-green shirt.',
      tells: ['Wears sunglasses, even after sunset. One double copies this.', 'Checks his phone at the balustrade between chats. The doubles are not allowed phones.', 'Never holds a drink before his own toast. Both doubles do.', 'Gives the toast himself, on the round step under the lights.'],
    },
    intel: [
      { label: 'Range', value: '312 m, 25 m below you' }, { label: 'Wind', value: 'Left to right, 2 to 4 m/s' }, { label: 'Doubles', value: 'Two, both innocent' },
      { label: 'Toast', value: 'About a minute in, then after every round' }, { label: 'Way out', value: 'East stair, lower roof, locked door' },
    ],
    objectives: ['Identify Casimir Dorn', 'Take the shot without harming a guest'],
    hints: ['Watch the hands: phone or glass.', 'He stands still for twenty seconds during the toast, but guests move around him.', 'If you miss, he runs for the lower roof. The door there sticks.', 'The parapet steadies you when crouched. The gap on the right works lying down.'],
  },
  env: {
    hdri: 'dusk_city', hdriRotationDeg: 0, environmentIntensity: 0.34, backgroundIntensity: 0.42,
    sun: { azimuthDeg: 318, elevationDeg: 4.2, color: '#ff9a5c', intensity: 2.6 },
    fog: { color: '#94858f', sunColor: '#ffb27a', density: 0.00062, heightFalloff: 0.011, baseHeight: 0, skyBlend: 0.75 }, exposure: 1.0,
    grade: { contrast: 1.04, saturation: 1.04, temperature: 0.06, shadowsTint: '#7c8088', highlightsTint: '#84807a', vignette: 0.34, grain: 0.3 },
    bloom: { strength: 0.55, threshold: 1.15, radius: 0.72 }, mirage: 0.08, weather: {}, air: { temperatureC: 17, pressureHpa: 1009, humidity: 0.5 },
  },
  wind: { bearingDeg: 78, speed: 2.3, gust: 1.9, gustPeriod: 11 },
  aim: [{ label: 'During the toast', range: 307, inclineDeg: -4.5, bearingDeg: 3.1, at: 65 }],
  shooter: { position: [0.1, BELL, -1.62], yawDeg: 3, pitchDeg: -4.7, stance: 'crouch', area: [[-2.1, -1.74], [2.2, -1.74], [2.2, 2.2], [-1.6, 2.2], [-2.1, 1.4]], zeroRange: 300, magazine: 5, reserve: 5, minMagnification: 5, maxMagnification: 25 },
  timeLimit: 285,
  async build(ctx): Promise<MissionRuntime> {
    ctx.setReverb('urban');
    ctx.progress(0.05, 'Raising the old quarter');
    const m = await cityMaterials();
    ctx.progress(0.3, 'Laying roof tiles');
    buildCity(ctx, m);
    await traffic(ctx, [{ from: [-12.6, -30], to: [-12.6, -590], y: 0.02, cars: 3, speed: 9, seed: 1 }, { from: [-19.4, -590], to: [-19.4, -30], y: 0.02, cars: 3, speed: 8, seed: 4 }, { from: [-90, -292], to: [66, -292], y: 0.14, cars: 1, speed: 7, seed: 9 }],
      [-70, -92, -118, -150, -196, -212].map((z, i) => ({ x: i % 2 ? -7.4 : -24.6, z, yaw: i % 2 ? 180 : 0 })));
    ctx.progress(0.55, 'Setting the tables');
    await buildTerrace(ctx, m);
    ctx.setGround((x, z, y) => {
      if (Math.abs(x) < 4 && Math.abs(z) < 5) return BELL;
      const lx = x - PARTY.x, lz = z - PARTY.z;
      if (Math.abs(lx) <= PARTY.w / 2 && Math.abs(lz) <= PARTY.d / 2) { const d = Math.hypot(lx - DAIS.x, lz - DAIS.z); return TERRACE + (d < DAIS.r ? DAIS.h : 0); }
      if (lx > STAIR.x0 && lx < STAIR.x1 && Math.abs(lz) < 1.2) return TERRACE - ((lx - STAIR.x0) / (STAIR.x1 - STAIR.x0)) * 3;
      if (Math.abs(x - LOWER.x) < LOWER.w / 2 && Math.abs(z - LOWER.z) < LOWER.d / 2) return LOWER.y;
      return y !== undefined && y > 1 && lx > 0 && lx < 45 ? LOWER.y : 0;
    });
    ctx.progress(0.7, 'Welcoming the guests');
    const script: ActorStep[] = []; for (let n = 1; n <= ROUNDS; n++) script.push(...round(n)); script.push(go(-3, 0.6), go(-1.2, -3.2), go(-1.2, -5.6), { do: 'hide' }, { do: 'emit', event: 'gone' });
    await Promise.all([
      ctx.actors.spawn({ id: 'host', model: 'waistcoat-bald', role: 'target', position: at(-4.9, 3.9), face: 230, accessories: ['sunglasses'], prop: 'glass', script, loop: false, escape }),
      ...GUESTS.map((g) => ctx.actors.spawn({ role: 'civilian', ...g.spec, position: at(...g.from), script: g.script })),
    ]);
    const { update } = party(ctx), glass = glasses(ctx);
    for (let n = 1; n <= ROUNDS; n++) { ctx.onFlag(`glass-${n}`, () => glass.host(true)); ctx.onFlag(`down-${n}`, () => glass.host(false)); }
    glass.update();
    ctx.audio.ambience({ wind: 0.3, city: 0.45, crowd: 0.22, birds: 0.1, music: 0.12 }, 2);
    const music = ctx.audio.loop('music-party', { position: new THREE.Vector3(PARTY.x - 9, TERRACE + 1.5, PARTY.z - 2.4), volume: 0.75, refDistance: 45 });
    ctx.say('Overwatch', 'Terrace ahead, string lights, three hundred and ten metres.', { delay: 1.5 });
    ctx.say('Overwatch', 'Three shaved heads in waistcoats. Two are doubles. Watch their hands.', { delay: 7 });
    ctx.onFlag('phone-1', () => ctx.say('Overwatch', 'The doubles are not allowed phones.', { delay: 4.5 }));
    ctx.onFlag('gather-1', () => { ctx.say('Overwatch', 'Guests are turning to the step. Toast in a few seconds.'); ctx.setObjective('Take the shot during the toast, or wait for a cleaner one'); });
    ctx.onFlag('after-1', () => ctx.say('Overwatch', 'He is doing another round. You will get him again.', { delay: 1 }));
    ctx.onFlag('after-3', () => ctx.say('Overwatch', 'He is heading inside. Last chance.'));
    ctx.onFlag('after-3', () => { if (!ctx.hasFlag('alarm')) ctx.setObjective('Stop Dorn before he goes inside'); });
    ctx.onFlag('gone', () => ctx.fail('Dorn left the terrace.'));
    ctx.onFlag('locked', () => ctx.say('Overwatch', 'The door sticks. He is stuck there. Now!'));
    let alarmed = false, toasts = 0;
    for (let n = 1; n <= ROUNDS; n++) ctx.onFlag(`toast-${n}`, () => toasts++);
    return {
      targetId: 'host',
      update(dt) { update(dt); glass.update(); },
      onAlarm() { alarmed = true; music.volume(0); ctx.audio.play('crowd-panic', { position: new THREE.Vector3(PARTY.x, TERRACE + 1.5, PARTY.z), volume: 0.8, delay: 0.4 }); ctx.setObjective('Stop Dorn before he gets off the roof'); ctx.say('Overwatch', 'He is running. East stair, then the lower roof.', { delay: 0.4 }); },
      debrief: () => [{ label: 'Toasts given', value: toasts ? String(toasts) : 'None' }, { label: 'Doubles', value: ctx.actors.get('double-1')?.alive !== false && ctx.actors.get('double-2')?.alive !== false ? 'Both unharmed' : 'One was shot' }, { label: 'Terrace', value: alarmed || GUESTS.some((g) => ctx.actors.get(g.spec.id)?.alive === false) ? 'Cleared in panic' : ctx.actors.get('host')?.alive === false ? 'Never saw it coming' : 'The party goes on' }],
      dispose() { music.stop(); },
    };
  },
};
