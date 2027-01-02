/** M06 "Glasshouse": one shot through a curtain wall into a working office. */
import * as THREE from 'three';
import { Solid } from '../core/solid';
import type { ActorSpec, ActorStep, MissionDef, MissionRuntime } from '../core/types';
import { createRain, setWetness } from '../world';
import { traffic } from './city-traffic';
import { buildCity06, materials06, SLAB, TOWER } from './m06-city';
import { buildOffice, spot, STAIRS } from './m06-office';

const U = TOWER.upper, L = TOWER.lower;
const SEAT: [number, number] = [4.2, -5.54];
const go = (x: number, z: number, speed?: number): ActorStep => ({ do: 'walk', to: spot(x, z), ...(speed ? { speed } : {}) });
const run = (x: number, z: number, speed?: number): ActorStep => ({ do: 'run', to: spot(x, z), ...(speed ? { speed } : {}) });
const play = (clip: string, seconds: number, face?: number): ActorStep => ({ do: 'play', clip, seconds, ...(face === undefined ? {} : { face }) });
const emit = (event: string): ActorStep => ({ do: 'emit', event });
const pos = (x: number, z: number, y: number): [number, number, number] => [TOWER.x + x, y, TOWER.z + z];

/** Desk → window → coffee point → meeting → back. About 95 seconds. */
const round: ActorStep[] = [
  play('sit-table', 9, 180), emit('up'), go(6.2, -5.4), go(6.2, -2.6), go(5.37, -1.8), emit('window'), play('phone', 9, 184), go(8.4, -2.1),
  go(20.7, -2.1), emit('coffee'), play('drink', 5, 215), play('talk-2', 4, 240), go(32.2, -2.1), go(33, -3.4), emit('meeting'), play('present', 5, 120), play('talk-3', 7, 105),
  go(32.2, -2.1), go(8.6, -2.1, 1.5), go(5.37, -1.9), emit('back'), play('thoughtful', 7, 178), go(6.2, -2.6), go(6.2, -5.35), go(...SEAT),
];
const flight: ActorStep[] = [
  run(40.2, STAIRS.a), run(STAIRS.x0, STAIRS.a, 3.4), run(STAIRS.x1 - 0.3, STAIRS.a, 2.8), run(STAIRS.x1 - 0.3, STAIRS.b, 2.8), run(STAIRS.x0, STAIRS.b, 2.8), run(40.2, STAIRS.b), run(28.8, -3.4), run(25.2, -4.5, 3.4), emit('lift'),
  play('idle-nervous', 6.5, 0), go(25.2, -5.2, 1.6), { do: 'hide' },
];
const fromOffice: ActorStep[] = [run(6.4, -5.2), run(6.6, -2.2), run(8.6, -2.1)];

type Extra = Omit<ActorSpec, 'role' | 'position' | 'face'> & { at: [number, number, number]; face: number };
const sit = (clips: [string, number][]): ActorStep[] => clips.map(([c, s]) => play(c, s));
const typing = (n: number): ActorStep[] => sit([['sit-table', 11 + n], ['sit-idle', 5], ['sit-table', 9], ['sit-look', 4 + (n % 3)]]);
/** Someone sitting at a desk from the office kit; `yaw` as passed to desk() */
const seat = (x: number, z: number, yaw: number, y: number): Pick<Extra, 'at' | 'face'> => { const a = (yaw * Math.PI) / 180; return { at: [x + Math.sin(a) * 0.5, z + Math.cos(a) * 0.5, y], face: -yaw }; };
const STAFF: Extra[] = [
  { id: 'analyst-1', model: 'waiter', ...seat(11.6, -5.2, 0, U), script: typing(1) }, { id: 'analyst-2', model: 'business-woman-charcoal', ...seat(16.4, -5.2, 0, U), script: typing(3) }, { id: 'analyst-3', model: 'suit-navy', ...seat(14, -8, 180, U), script: typing(2) },
  { id: 'analyst-4', model: 'man-sweater', ...seat(27.4, -8, 180, U), script: typing(4) }, { id: 'assistant', model: 'business-woman-navy', at: [19.2, -3, U], face: 90, script: [play('clipboard', 14, 95), play('talk-1', 6), go(24.4, -3.1), play('clipboard-write', 9, 20), go(17.2, -2.7), play('phone-text', 8, 180), go(19.2, -3)] },
  { id: 'runner', model: 'suit-violet-tie', at: [28.4, -2.7, U], face: 270, prop: 'clipboard', script: [go(10.4, -3.1, 1.2), play('talk-2', 8, 20), go(23.2, -2.9, 1.3), play('look-around', 6, 170), go(28.4, -2.7), play('listen', 9, 0)] },
  { id: 'board-1', model: 'suit-charcoal', at: [35.2, -7.05, U], face: 180, script: sit([['sit-talk', 9], ['sit-table', 12]]) }, { id: 'board-2', model: 'business-woman-charcoal', at: [36.4, -7.4, U], face: 180, script: sit([['sit-table', 14], ['sit-look', 6]]) },
  { id: 'board-3', model: 'suit-black', at: [37.6, -7.05, U], face: 180, script: sit([['sit-idle', 10], ['sit-talk', 7]]) }, { id: 'board-4', model: 'woman-cardigan', at: [36.9, -2.8, U], face: 0, script: sit([['sit-table', 13], ['sit-idle', 6]]) },
  { id: 'low-1', model: 'man-sweater', ...seat(6.8, -5.4, 180, L), script: typing(5) }, { id: 'low-2', model: 'business-woman-navy', ...seat(16, -5.4, 180, L), script: typing(2) }, { id: 'low-3', model: 'suit-charcoal', ...seat(33.8, -5.4, 180, L), script: typing(1) },
  { id: 'low-4', model: 'woman-cardigan', at: [13.4, -2.8, L], face: 90, prop: 'cup', script: [go(20.2, -3), play('drink', 6, 170), play('look-around', 6, 180), go(6.4, -3.2), play('talk-1', 8, 10), go(13.4, -2.8)] }, { id: 'low-5', model: 'guard-security', at: [22.2, -4.7, L], face: 180, script: [play('guard-stand', 16, 180), play('look-around', 5, 180)] },
];

export const mission: MissionDef = {
  id: 'm06', index: 6, codename: 'Glasshouse', location: 'Harrow Quay, Sund', localTime: '17:18', rangeLabel: '540 m', weatherLabel: 'Overcast, light rain, 3–6 m/s',
  pitch: 'One target, two lit floors, thirty panes of glass between you.', twist: 'Shoot through glass at a target who is only visible for seconds.',
  brief: {
    situation: [
      'Leonora Rehn runs a fund that buys hospitals, empties them and sells the land. The insurance fires came afterwards: eleven dead, no charges.',
      'She is on the twelfth floor of Harrow Quay 9 until her driver calls. The staff around her know nothing about the fires.',
      'You have an unfinished floor across the river. No one works on the site after four.',
    ],
    target: { name: 'Leonora Rehn', alias: 'The Landlady', description: 'Mid-forties, blonde bob, glasses.', tells: ['Burgundy jacket, the only red one on either floor.', 'Blonde hair cut at the jaw. The other women there have darker hair, tied back.', 'Takes her calls at the window of the corner office, far left.', 'Walks between corner office, coffee point and meeting room along the glass.'] },
    intel: [{ label: 'Range', value: '540 m, 14 m below you' }, { label: 'Wind', value: 'Left to right between the towers, gusting' }, { label: 'Glass', value: 'One pane. It breaks and nudges the bullet slightly' }, { label: 'Way out', value: 'Stairwell far right, then the lifts one floor down' }, { label: 'Time', value: 'Her car comes in four and a half minutes' }],
    objectives: ['Find Rehn on the upper lit floor', 'Shoot her through the glass, no one else'],
    hints: ['Glass bends the bullet a little. Aim for the chest, not the head.', 'Columns and blinds hide her while she walks. Wait where she stops.', 'If you miss, someone will cut the lights upstairs. Follow her down the stairwell to the lifts.', 'The block stack steadies you. The open edge on the right works lying down.'],
  },
  env: {
    hdri: 'overcast', hdriRotationDeg: 0, environmentIntensity: 0.27, backgroundIntensity: 0.26, sun: { azimuthDeg: 236, elevationDeg: 23, color: '#a9bcd8', intensity: 0.4 },
    fog: { color: '#66727f', sunColor: '#7b8796', density: 0.00052, heightFalloff: 0.005, baseHeight: 0, skyBlend: 0.85 }, exposure: 1.05,
    grade: { contrast: 1.05, saturation: 0.98, temperature: -0.2, shadowsTint: '#7a8088', highlightsTint: '#83807c', vignette: 0.34, grain: 0.32 },
    bloom: { strength: 0.5, threshold: 1.1, radius: 0.7 }, mirage: 0, weather: { rain: 0.3 }, air: { temperatureC: 7, pressureHpa: 1004, humidity: 0.85 },
  },
  wind: { bearingDeg: 82, speed: 3.2, gust: 2.6, gustPeriod: 10 },
  aim: [{ label: 'At the window', range: 538, inclineDeg: -1.4, bearingDeg: 2.6, at: 58 }],
  shooter: { position: [-0.4, SLAB, -1.65], yawDeg: 359.55, pitchDeg: -1.5, stance: 'crouch', area: [[-2.0, -1.72], [1.05, -1.72], [1.15, -2.3], [3.0, -2.3], [3.0, 0.1], [1.8, 1.6], [-2.0, 0.1]], zeroRange: 500, magazine: 5, reserve: 5, minMagnification: 6, maxMagnification: 25 },
  timeLimit: 270,
  async build(ctx): Promise<MissionRuntime> {
    ctx.setReverb('urban'); setWetness(0.62, 0.8);
    ctx.progress(0.05, 'Crossing the river'); const kit = await materials06();
    ctx.progress(0.25, 'Raising the towers'); await buildCity06(ctx, kit);
    ctx.progress(0.5, 'Switching on the lights'); const office = await buildOffice(ctx, kit);
    await traffic(ctx, [{ from: [-460, -352], to: [460, -352], y: 0.02, cars: 4, speed: 11, seed: 2 }, { from: [460, -348], to: [-460, -348], y: 0.02, cars: 4, speed: 12, seed: 11 }, { from: [179.5, -100], to: [179.5, -345], y: 3.72, cars: 2, speed: 10, seed: 21 }, { from: [172.5, -345], to: [172.5, -100], y: 3.72, cars: 2, speed: 10, seed: 25 }]);
    ctx.setGround((x, z, y = 0) => {
      if (Math.abs(x) < 15 && z > -3 && z < 21) return SLAB;
      const lx = x - TOWER.x, lz = z - TOWER.z; if (lx < -1 || lx > TOWER.w + 1 || lz > 1 || lz < -14 || y < 20) return 0;
      if (lx > STAIRS.x0) { const t = Math.min(1, (lx - STAIRS.x0) / (STAIRS.x1 - STAIRS.x0 - 0.7)); return lz > (STAIRS.a + STAIRS.b) / 2 && y > L + 1.9 ? U - 2.1 * t : L + 2.1 * t; }
      return y > U - 0.8 ? U : L;
    });
    ctx.addStatic(createRain({ density: 0.3, opacity: 0.35 }).object, { collide: false, shadow: false });
    ctx.progress(0.7, 'Filling the office');
    // The corner desk in m06-office has its swivel chair turned about five degrees.
    const chair = new THREE.Matrix4().makeRotationY(0.094).setPosition(...pos(4.2, -5.65, U));
    const solids = [
      new Solid([0, 0.435, 0], [0.46, 0.09, 0.46]),
      new Solid([0, 0.81, -0.29], [0.44, 0.52, 0.06], -0.14),
      ...[-0.27, 0.27].map(x => new Solid([x, 0.665, 0], [0.06, 0.03, 0.24])),
    ].map(box => box.place(chair));
    solids.push(new Solid(pos(4.2, -4.7, U + 0.7275), [1.6, 0.035, 0.8]));
    const escape: ActorStep[] = [...flight];
    const [target] = await Promise.all([
      ctx.actors.spawn({ id: 'rehn', model: 'business-woman-burgundy', role: 'target', position: pos(...SEAT, U), face: 180, script: round, escape, solids }),
      ...STAFF.map(({ at, ...s }) => ctx.actors.spawn({ ...s, role: s.id === 'low-5' ? 'guard' : 'civilian', position: pos(...at) })),
    ]);
    ctx.audio.ambience({ wind: 0.55, rain: 0.28, city: 0.5, music: 0.12 }, 2);
    ctx.say('Overwatch', 'Two lit floors, dead ahead. She is on the upper one. Blonde, burgundy jacket.', { delay: 1.5 });
    ctx.onFlag('window', () => ctx.say('Overwatch', 'Corner office, far left. She is at the glass with her phone.'));
    ctx.onFlag('coffee', () => ctx.say('Overwatch', 'Stopped at the coffee point. Staff on both sides.'));
    ctx.onFlag('meeting', () => ctx.say('Overwatch', 'Meeting room. She stays on her feet when she talks.'));
    ctx.onFlag('back', () => ctx.say('Overwatch', 'Back at her window. She will walk the same round again.'));
    ctx.onFlag('lift', () => ctx.say('Overwatch', 'She is waiting for the lift. Last chance.'));
    let alarmAt = -1, time = 0, warned = false;
    return {
      targetId: 'rehn',
      update(_dt, t) {
        time = t;
        // Only the way out of the corner office differs
        const inside = target.position.x - TOWER.x < 9.3, first = inside ? [...(target.position.z - TOWER.z < -4 ? fromOffice : fromOffice.slice(2))] : [];
        if (alarmAt < 0) { escape.length = 0; escape.push(...first, ...flight); }
        else { const q = t - alarmAt - 2.6; office.setLights(q < 0 ? 1 : q < 0.5 ? (Math.floor(q * 14) % 2 ? 0.7 : 0.12) : 0.1, 1); }
        if (alarmAt < 0 && !warned && t > 210) { warned = true; ctx.say('Overwatch', 'Her car is a minute out.'); }
      },
      onAlarm() { alarmAt = time; ctx.audio.play('alarm', { volume: 0.25, delay: 1.6 }); ctx.setObjective('Stop Rehn before she reaches the lifts'); ctx.say('Overwatch', 'They are cutting the lights. Follow her right, down the stairwell.', { delay: 1.4 }); },
      debrief: () => [{ label: 'Panes broken', value: String(office.broken()) }, { label: 'Lights', value: alarmAt < 0 ? 'Still on' : 'Cut after the first shot' }, ...(target.alive ? [] : [{ label: 'Left on the clock', value: `${Math.max(0, Math.round(270 - time))} s` }])],
    };
  },
};
