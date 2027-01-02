/**
 * Every UI screen with mock data.
 *   /dev-ui.html?screen=title|missions|briefing|loading|ready|hud|scope|spotter|killcam|intel|pause|focus|settings|controls|debrief|fail|unsupported
 *   &bg=dark|bright|snow  &alarm=suspicious|alarmed  &busy=1 (everything on)  &new=1 (fresh profile)  &live=1 (animate)
 */
import * as THREE from 'three';
import { createUi } from '../ui/index';
import { paintStill, type StillLook } from '../ui/art';
import { unsupported } from '../ui/screens';
import type { EnvConfig, HudState, MissionDef, MissionResult, Progress, Settings } from '../core/types';

const q = new URLSearchParams(location.search);
const screen = q.get('screen') ?? 'title';
const bg = q.get('bg') ?? 'dark';

const LOOKS: Record<string, StillLook> = {
  dark: { sky: '#05080c', horizon: '#1b2730', glow: '#3a4a55', ground: '#030506', seed: 5, sunX: 0.7, sunY: 0.4 },
  bright: { sky: '#7fa3c4', horizon: '#e8d6b4', glow: '#fff1cf', ground: '#5d4a30', seed: 9, sunX: 0.65, sunY: 0.3 },
  snow: { sky: '#dfe6ec', horizon: '#f5f7f9', glow: '#ffffff', ground: '#c3ccd4', seed: 12, sunX: 0.5, sunY: 0.2 },
};
const view = document.getElementById('view') as HTMLCanvasElement;
view.width = innerWidth; view.height = innerHeight;
paintStill(view, LOOKS[bg] ?? LOOKS.dark);
if (screen === 'scope') {
  const c = view.getContext('2d');
  if (c) {
    c.fillStyle = 'rgba(0,0,0,.72)'; c.beginPath(); c.rect(0, 0, view.width, view.height);
    c.moveTo(view.width / 2 + view.height * 0.46, view.height / 2); c.arc(view.width / 2, view.height / 2, view.height * 0.46, 0, Math.PI * 2); c.fill('evenodd');
    c.strokeStyle = '#000'; c.lineWidth = 10; c.beginPath(); c.arc(view.width / 2, view.height / 2, view.height * 0.46, 0, 7); c.stroke();
    c.lineWidth = 1; c.beginPath(); c.moveTo(view.width / 2, view.height * 0.04); c.lineTo(view.width / 2, view.height * 0.96);
    c.moveTo(view.width / 2 - view.height * 0.46, view.height / 2); c.lineTo(view.width / 2 + view.height * 0.46, view.height / 2); c.stroke();
  }
}

const env = (fog: string, sun: string, elevationDeg: number, exposure = 1): EnvConfig => ({
  hdri: '', hdriRotationDeg: 0, environmentIntensity: 1, backgroundIntensity: 1,
  sun: { azimuthDeg: 90, elevationDeg, color: sun, intensity: 3 },
  fog: { color: fog, sunColor: sun, density: 0.002, heightFalloff: 0.1, baseHeight: 0, skyBlend: 0.5 },
  exposure, grade: { contrast: 1, saturation: 1, temperature: 0, shadowsTint: '#808080', highlightsTint: '#808080', vignette: 0.3, grain: 0.2 },
  bloom: { strength: 0.2, threshold: 1, radius: 0.5 }, mirage: 0, weather: {}, air: { temperatureC: 10, pressureHpa: 1000, humidity: 0.6 },
});
type Row = [string, string, string, string, string, string, EnvConfig];
const ROWS: Row[] = [
  ['First Light', 'Harrow Quarry', '05:42', '220 m', 'Mist, 1 m/s', 'An arms broker meets a truck at dawn. Be there first.', env('#8f9aa0', '#e8b98a', 4)],
  ['Last Toast', 'Vell Old City', '20:17', '310 m', 'Clear, 2 m/s', 'A rooftop party with thirty guests and one host. Find the host.', env('#a0705c', '#ffb070', 2)],
  ['Whiteout', 'Karst Pass checkpoint', '14:05', '480 m', 'Snow, gusts to 9 m/s', 'The pass opens for a few seconds at a time. So does the shot.', env('#c9d2d8', '#eef3f6', 20)],
  ['Dead Freight', 'Port of Osmund', '23:48', '360 m', 'Rain and thunder', 'Fire under the thunder and nobody will know where you were.', env('#26343d', '#7f97a5', -10, 0.8)],
  ['Long Grass', 'Tarrow Farm', '18:31', '420 m', 'Clear, 3 m/s', 'A patrol walks right past your hide. Stay down.', env('#c69a5a', '#ffd48a', 9)],
  ['Glasshouse', 'Meridian Tower', '17:02', '540 m', 'Overcast, 4 m/s', 'Two panes of glass and a short walk between offices.', env('#5d7486', '#a9bccb', 1)],
  ['Slack Water', 'Lake Ivers', '09:26', '380 m', 'Clear, 2 m/s', 'The launch passes the pier once, at speed.', env('#9db4ba', '#fff0d0', 24)],
  ['The Long One', 'Fort Sahl', '12:10', '1,150 m', 'Hot, 5 m/s', 'Two seconds is a long time for a bullet to be in the air.', env('#d8bd92', '#fff0cc', 70)],
];
const missions: MissionDef[] = ROWS.map(([codename, place, localTime, rangeLabel, weatherLabel, pitch, e], i) => ({
  id: `m0${i + 1}`, index: i + 1, codename, location: place, localTime, rangeLabel, weatherLabel, pitch, twist: '', env: e,
  brief: {
    situation: [
      'The host is selling a list of names tonight. The buyer lands at nine, and after that the list is gone.',
      'You are in a bell tower across the river. The party is on the roof terrace opposite.',
    ],
    target: {
      name: 'Anton Reiss', alias: 'the Host', description: 'Mid fifties, silver hair, dark dinner jacket. Two other guests are dressed almost the same.',
      tells: ['Holds the glass in the left hand', 'Limps slightly on the right leg', 'Checks a pocket watch before every toast'],
    },
    intel: [{ label: 'Range', value: '310 m' }, { label: 'Wind', value: '2 m/s from the left' }, { label: 'Angle', value: '4° down' }, { label: 'Time', value: '6 minutes' }],
    objectives: ['Identify the host', 'Take the shot before the buyer arrives', 'Harm nobody else'],
    hints: ['Use the binoculars first. Watch all three before you touch the rifle.'],
  },
  wind: { bearingDeg: 90, speed: 2, gust: 1, gustPeriod: 8 },
  shooter: { position: [0, 0, 0], yawDeg: 0, stance: 'crouch', area: [], zeroRange: 200, magazine: 5, reserve: 5, minMagnification: 4, maxMagnification: 16 },
  aim: [{ label: 'At the car', range: [210, 307, 479, 352, 429, 538, 407, 1145][i], inclineDeg: -3, bearingDeg: 0, at: 0 }, ...(i === 6 ? [{ label: 'On the boat', range: 385, inclineDeg: -1, bearingDeg: 0, across: 2, at: 0 }] : [])],
  build: () => Promise.reject(new Error('mock')),
}));

const settings: Settings = {
  quality: 'high', difficulty: 'marksman', pointer: q.has('touchpad') ? 'touchpad' : 'mouse', sensitivity: 1, touchpadSensitivity: 1.4, scopedSensitivity: 0.8, invertY: false, fov: 60, masterVolume: 0.8, effectsVolume: 1,
  ambienceVolume: 0.7, radioVolume: 0.9, holdToAim: false, toggleCrouch: true, subtitles: true, motionBlur: true, filmGrain: true, killCam: true, blood: true, showFps: q.has('busy'),
};
const progress: Progress = q.has('new') ? { completed: {}, unlocked: ['m01'] } : {
  completed: { m01: { rating: 3, bestScore: 4850, bestTime: 94, longestShot: 221 }, m02: { rating: 2, bestScore: 3920, bestTime: 201, longestShot: 312 } },
  unlocked: ['m01', 'm02', 'm03'],
};
const result = (success: boolean): MissionResult => ({
  missionId: 'm02', success, reason: success ? 'Target down. The party went on for another minute.' : 'You shot a guest. The host left by the stairs.', time: 187,
  shotsFired: 1,
  shots: [{ range: 312, flightTime: 0.41, impactVelocity: 684, drop: 0.86, windDrift: 0.07, magnification: 10, stance: 'crouch', heldBreath: true, high: 0.04, heartRate: 71, zone: 'head', outcome: success ? 'target' : 'civilian' }],
  detected: !success, rating: success ? 2 : 0, score: success ? 3920 : 0,
  breakdown: success ? [
    { label: 'Target down', value: 'Head', points: 2000 }, { label: 'First shot', value: '1 round', points: 1000 }, { label: 'Range', value: '312 m', points: 620 },
    { label: 'Time left', value: '2:53', points: 450 }, { label: 'Standing up too early', value: '1 time', points: -150 },
  ] : [{ label: 'Civilian hit', value: '1 guest', points: 0 }],
  extra: [{ label: 'Guests watched', value: '11 of 30' }],
});

if (q.has('long')) {
  const b = missions[1].brief;
  b.situation.push('The river path is closed for the festival, so nobody will come up the tower stairs. The bells ring on the hour and will cover a single shot.');
  b.target.name = 'Konstantin Oberländer-Vasić'; b.target.tells.push('Never sits down, even when the others do');
  b.intel.push({ label: 'Guards', value: 'Two at the terrace door, one on the stairs' }); b.hints.push('The bells give you about eight seconds of cover on the hour.');
  missions[1].codename = 'Last Toast at Vell';
}
const root = document.getElementById('ui') as HTMLElement;
const ui = createUi();
const log = (name: string) => (...a: unknown[]): void => { console.info('action', name, ...a); };
ui.mount(root, {
  startMission: (id) => { log('startMission')(id); ui.show('loading', { mission: missions.find((m) => m.id === id) }); },
  pause: () => ui.show('pause'),
  retry: log('retry'), nextMission: log('nextMission'), resume: () => { log('resume')(); ui.show('hud'); },
  quitToMenu: () => { log('quitToMenu')(); ui.show('title'); }, changeSettings: log('changeSettings'),
}, missions, settings, progress);

const busy = q.has('busy');
const alarm = (q.get('alarm') ?? 'none') as HudState['alarm'];
const state: HudState = {
  time: 0, mission: missions[1],
  player: {
    eye: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, pitch: 0, stance: (q.get('stance') ?? 'crouch') as 'crouch', stanceBlend: 1, lean: 0, moving: 0,
    aiming: screen === 'scope', aimBlend: screen === 'scope' ? 1 : 0, magnification: 8, scopedFov: 0.05, breath: busy ? 0.55 : 1, holdingBreath: busy, winded: false,
    heartRate: 74, heartPhase: 0.1, breathPhase: 0, sway: { x: 0, y: 0 }, rested: true, ranged: null, usingSpotter: screen === 'spotter',
  },
  rifle: { phase: 'ready', phaseT: 0, phaseDuration: 0, rounds: 4, magazineSize: 5, chambered: true, reserve: 5, elevationMil: 1.2, windageMil: 0, zeroRange: 200, shotsFired: 1, sinceShot: 10 },
  wind: { speed: 2.4, relativeDeg: 70 },
  range: q.has('norange') ? null : { distance: 312, inclineDeg: -4, bearingDeg: 47, at: 0 },
  objective: 'Find the host among the guests', timeLeft: busy ? 173 : null, alarm, suspicion: alarm === 'suspicious' ? 0.6 : 0, escapeLeft: alarm === 'alarmed' ? 8.4 : null,
  solution: q.has('ghost') ? null : { elevationMil: 1.4, windageMil: -0.3 }, stale: q.has('stale'),
  prompts: busy ? [{ key: 'F', text: 'Range' }, { key: 'Shift', text: 'Hold breath' }] : [], fps: 60, noiseMask: q.has('masked') ? 1 : 0,
};

const mission = missions[1];
switch (screen) {
  case 'missions': case 'settings': case 'controls': case 'title': ui.show(screen); break;
  case 'ready': case 'briefing': ui.show(screen, { mission }); break;
  case 'loading': ui.show('loading', { mission }); ui.loading(0.62, 'Placing the guests'); break;
  case 'debrief': ui.show('debrief', { result: result(true), hasNext: true }); break;
  case 'fail': ui.show('debrief', { result: result(false), hasNext: true }); break;
  case 'pause': ui.show('hud', { mission }); ui.show('pause'); break;
  case 'focus': ui.show('hud', { mission }); ui.show('pause'); root.querySelector('.screen')?.classList.add('lost-focus'); break;
  case 'unsupported': { const s = root.querySelector('.screen'); if (s) { s.className = 'screen on screen-unsupported'; s.innerHTML = unsupported((q.get('kind') ?? 'webgl') as 'webgl'); } break; }
  default: {
    ui.show('hud', { mission });
    ui.hud(state);
    if (screen === 'killcam') ui.killCam({ range: 214, speed: 731, elapsed: 0.28, zone: busy ? 'head' : undefined });
    if (screen === 'intel') window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab' }));
    if (busy) { ui.subtitle('Overwatch', 'Three men in dinner jackets. Watch the hands, not the faces.', 60); ui.toast('Range set to 312 m'); }
    const hit = q.get('hit'); if (hit) setTimeout(() => ui.hitMarker(hit as 'miss'), 900);
    if (q.has('live')) {
      const t0 = performance.now();
      const loop = (now: number): void => {
        const t = (now - t0) / 1000;
        state.time = t; state.wind.speed = 2.4 + Math.sin(t) * 1.2; state.wind.relativeDeg = 70 + Math.sin(t * 0.4) * 30;
        state.player.heartPhase = (t * 1.2) % 1; state.player.breath = 0.5 + 0.5 * Math.cos(t * 0.6);
        ui.hud(state); requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }
  }
}
declare global { interface Window { __ready?: boolean } }
void document.fonts.load('600 16px Archivo').then(() => document.fonts.ready).then(() => { window.__ready = true; });
