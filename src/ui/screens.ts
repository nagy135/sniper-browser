/** Markup for the menu screens. Pure functions of the data; behaviour lives in index.ts. */
import type { MissionDef, MissionResult, Progress, Settings, ShotRecord } from '../core/types';
import { reportShot } from '../core/score';
import { LOCK, WORDMARK, stars } from './art';
import { assetUrl, clock, esc, metres } from './util';

export const TIPS = [
  'Breathe out, hold, then fire in the pause. The hold is steadiest in its first few seconds.',
  'Prone is the steadiest stance. Standing is the worst.',
  'Range first. The drop at 500 metres is far more than twice the drop at 250.',
  'A crosswind pushes the bullet the whole way. The further the target, the more you hold into the wind.',
  'Watch before you shoot. The tells in the briefing are there because someone looks like your target.',
  'For a moving target, aim where they will be when the bullet arrives.',
  'Let your heart settle after moving. A fast pulse shows up in the reticle.',
  'If you miss, you have a few seconds. Work the bolt, correct, and send one more.',
];

const POINTERS: [string, string][] = [['mouse', 'Mouse'], ['touchpad', 'Touchpad']];

const menu = (items: [act: string, label: string, note?: string][]): string =>
  `<nav class="menu" aria-label="Menu">${items.map(([a, l, n], i) => `<button data-act="${a}"${i === 0 ? ' data-autofocus' : ''}><span>${esc(l)}</span>${n ? `<small>${esc(n)}</small>` : ''}</button>`).join('')}</nav>`;

export const title = (next: MissionDef | undefined, started: boolean): string => `<div class="title-wrap">
  <h1>${WORDMARK}</h1>
  ${menu([
    ['play', started ? 'Continue' : 'Play', next ? `${next.codename}, ${next.rangeLabel}` : undefined],
    ['missions', 'Missions'], ['training', 'Training', 'People who stand still'], ['settings', 'Settings'], ['controls', 'Controls'],
  ])}</div>`;

export const pause = (m: MissionDef | undefined): string => `<div class="title-wrap">
  <h1 class="display">Paused</h1>${m ? `<p class="lede">${esc(m.codename)}, ${esc(m.location)}</p>` : ''}
  ${menu([['resume', 'Resume'], ...(m?.practice ? [] : [['intel', 'Briefing'] as [string, string]]), ['retry', m?.practice ? 'Restart training' : 'Restart mission'], ['settings', 'Settings'], ['controls', 'Controls'], ['quit', 'Quit to missions']])}</div>
  <button class="refocus" data-act="resume"><span class="display">Click to continue</span><span>The game paused when the window lost focus.</span></button>`;

export const topbar = (heading: string, right = ''): string =>
  `<header class="topbar"><button class="back" data-act="back"><kbd>Esc</kbd>Back</button><h1>${esc(heading)}</h1><div class="topbar-right">${right}</div></header>`;

export function missions(list: MissionDef[], progress: Progress): string {
  const earned = list.reduce((n, m) => n + (progress.completed[m.id]?.rating ?? 0), 0);
  return `${topbar('Missions', `<button class="secondary" data-act="training">Training</button><span>${earned} of ${list.length * 3} stars</span>`)}
  <ol class="reel" aria-label="Missions">${list.map((m, i) => {
    const done = progress.completed[m.id];
    const open = progress.unlocked.includes(m.id);
    const previous = list[i - 1];
    return `<li class="panel${open ? '' : ' locked'}" data-id="${esc(m.id)}">
      <button class="panel-hit" aria-expanded="false" aria-label="Mission ${m.index}, ${esc(m.codename)}, ${esc(m.rangeLabel)}${open ? '' : ', locked'}"></button>
      <div class="spine" aria-hidden="true"><b>${m.index}</b><span>${esc(m.codename)}</span>${open ? (done ? stars(done.rating, 'small') : '') : `<i class="lock">${LOCK}</i>`}</div>
      <div class="panel-info"><h2>${esc(m.codename)}</h2><p class="where">${esc(m.location)}, ${esc(m.localTime)}</p><p class="pitch">${esc(m.pitch)}</p>
        <dl class="facts"><div><dt>Range</dt><dd>${esc(m.rangeLabel)}</dd></div><div><dt>Weather</dt><dd>${esc(m.weatherLabel)}</dd></div>${done ? `<div><dt>Best score</dt><dd>${done.bestScore.toLocaleString('en-US')}</dd></div>` : ''}</dl>
        <div class="panel-foot">${open ? `<button class="primary" data-act="start">Deploy</button><button class="secondary" data-act="brief">Briefing</button>${stars(done?.rating ?? 0)}` : `<p class="locked-note">${LOCK}<span>${previous ? `Complete ${esc(previous.codename)} to unlock` : 'Locked'}</span></p>`}</div>
      </div></li>`;
  }).join('')}</ol>`;
}

export interface Transmission { speaker: string; text: string; at: number }

export function radioLog(lines: readonly Transmission[]): string {
  if (!lines.length) return '';
  return `<aside class="radio-log" aria-label="Recent radio messages" tabindex="0">
    <h2>Radio log</h2>
    <ol>${lines.map(({ speaker, text, at }) => `<li>
      <header><span>${esc(speaker)}</span><span>${clock(Math.floor(at))}</span></header>
      <p>${esc(text)}</p>
    </li>`).join('')}</ol>
  </aside>`;
}

export function dossier(m: MissionDef): string {
  const b = m.brief;
  return `<article class="sheet dossier" aria-label="Briefing for ${esc(m.codename)}" tabindex="-1">
    <header class="identity">
      ${m.index > 0 ? `<img src="${assetUrl('assets/ui/portrait-' + m.id + '.webp')}" width="360" height="450" alt="Identification photo of ${esc(b.target.name)}" draggable="false">` : ''}
      <div><p class="file-number">Target ${String(m.index).padStart(2, '0')} / ${esc(m.codename)}</p>
        <h2>${esc(b.target.name)}</h2>${b.target.alias ? `<p class="alias">Known as ${esc(b.target.alias)}</p>` : ''}
      </div>
    </header>
    <section class="orders"><h3>Objectives</h3><ul>${b.objectives.map((o) => `<li>${esc(o)}</li>`).join('')}</ul></section>
    <div><section class="who">
      <p class="desc">${esc(b.target.description)}</p>
      ${b.target.tells.length ? `<h3 class="pencil">How to know the target</h3><ul class="tells">${b.target.tells.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</section>
    ${b.hints.length || m.aim.length ? `<section class="hints"><h3>Advice</h3>${m.aim.length ? '<button class="aim-hint" data-act="aim-hint">Show me where to aim</button>' : ''}${b.hints.map((x) => `<p>${esc(x)}</p>`).join('')}</section>` : ''}</div>
    <div><section class="situation"><h3>Situation</h3>${b.situation.map((p) => `<p>${esc(p)}</p>`).join('')}</section>
    <section class="intel"><h3>Conditions</h3><dl>${b.intel.map((i) => `<div><dt>${esc(i.label)}</dt><dd>${esc(i.value)}</dd></div>`).join('')}</dl></section></div>
  </article>`;
}

/** Mouse or touchpad. Rows and notes marked for the other one are hidden by the stylesheet. */
const aimWith = (note = true): string => `<div class="aim-with" role="radiogroup" aria-label="Aim with"><span>Aim with</span><div class="choice">${POINTERS.map(([v, t]) => `<label><input type="radio" name="pointer" value="${v}"><span>${t}</span></label>`).join('')}</div>
      ${note ? '<p class="for-touchpad"><kbd>V</kbd> scope, <kbd>Space</kbd> fire, pinch to zoom, <kbd>Shift</kbd> hold breath</p>' : ''}</div>`;

export const ready = (m: MissionDef): string => `<div class="ready-view">
  <header>${WORDMARK}<nav aria-label="Menu">
    <button data-act="missions">Missions</button>${m.practice ? '' : '<button data-act="training">Training</button>'}<button data-act="settings">Settings</button><button data-act="controls">Controls</button>
  </nav></header>
  <footer>
    <div class="ready-contract">
      <p class="ready-number">${m.practice ? esc(m.location) : `Target ${String(m.index).padStart(2, '0')} &nbsp; / &nbsp; ${esc(m.codename)}`} &nbsp; · &nbsp; ${esc(m.rangeLabel)}</p>
      <h1 class="display">${esc(m.brief.target.name)}</h1>
      <p class="ready-tell">${esc(m.brief.target.tells[0] ?? m.brief.target.description)}</p>
      <div class="actions">
        <button class="primary take-rifle" data-act="resume" data-autofocus>Click to aim</button>
        ${m.practice ? '' : '<button class="ready-intel" data-act="intel"><kbd>B</kbd> Briefing</button>'}
      </div>
    </div>
    <div class="ready-pointer">${aimWith(false)}
      <p class="for-mouse">Right mouse to scope · Left mouse to fire</p>
      <p class="for-touchpad"><kbd>V</kbd> Scope &nbsp; <kbd>Space</kbd> Fire &nbsp; Pinch to zoom</p>
    </div>
  </footer>
</div>`;

export const briefing = (m: MissionDef): string => `<div class="brief-side">
    <button class="back" data-act="back"><kbd>Esc</kbd>Missions</button>
    <div class="brief-head"><h1 class="display">${esc(m.codename)}</h1><p class="lede">${esc(m.location)}, ${esc(m.localTime)}</p>
      <dl class="facts"><div><dt>Range</dt><dd>${esc(m.rangeLabel)}</dd></div><div><dt>Weather</dt><dd>${esc(m.weatherLabel)}</dd></div></dl>
      <button class="primary big" data-act="deploy" data-autofocus>Deploy</button>
      ${aimWith()}</div>
  </div>${dossier(m)}`;

export const loading = (m: MissionDef | undefined): string => `<div class="load-body"><h1 class="display">${esc(m?.codename ?? 'Cold Bore')}</h1>
    <p class="tip"></p>
    <div class="load-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-label="Loading"><i></i></div>
    <p class="load-label" aria-live="polite"></p></div>`;

/* ---- settings ---- */
const CC_BY = '<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>';
type Key = keyof Settings;
type Pointer = Settings['pointer'];
type Row = { only?: Pointer } & (
  | { k: Key; label: string; kind: 'choice'; options: [string, string][]; note?: string }
  | { k: Key; label: string; kind: 'range'; min: number; max: number; step: number; unit: 'x' | '%' | '°' }
  | { k: Key; label: string; kind: 'switch'; note?: string }
);

const GROUPS: { name: string; rows: Row[] }[][] = [
  [
    { name: 'Game', rows: [
      { k: 'difficulty', label: 'Difficulty', kind: 'choice', options: [['recruit', 'Recruit'], ['marksman', 'Marksman'], ['ghost', 'Ghost']], note: 'Ghost gives you no firing solution.' },
      { k: 'killCam', label: 'Kill cam', kind: 'switch' },
      { k: 'blood', label: 'Blood', kind: 'switch' },
      { k: 'subtitles', label: 'Radio subtitles', kind: 'switch', note: 'Press Tab during a mission to read recent messages.' },
    ] },
    { name: 'Aiming', rows: [
      { k: 'pointer', label: 'Aim with', kind: 'choice', options: POINTERS },
      { k: 'sensitivity', label: 'Mouse sensitivity', kind: 'range', min: 0.1, max: 3, step: 0.05, unit: 'x', only: 'mouse' },
      { k: 'touchpadSensitivity', label: 'Touchpad sensitivity', kind: 'range', min: 0.1, max: 4, step: 0.05, unit: 'x', only: 'touchpad' },
      { k: 'scopedSensitivity', label: 'Sensitivity in scope', kind: 'range', min: 0.1, max: 3, step: 0.05, unit: 'x' },
      { k: 'invertY', label: 'Invert vertical aim', kind: 'switch' },
      { k: 'holdToAim', label: 'Hold to use the scope', kind: 'switch', only: 'mouse' },
      { k: 'toggleCrouch', label: 'Toggle crouch', kind: 'switch' },
    ] },
  ],
  [
    { name: 'Picture', rows: [
      { k: 'quality', label: 'Quality', kind: 'choice', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']] },
      { k: 'fov', label: 'Field of view', kind: 'range', min: 40, max: 90, step: 1, unit: '°' },
      { k: 'motionBlur', label: 'Motion blur', kind: 'switch' },
      { k: 'filmGrain', label: 'Film grain', kind: 'switch' },
      { k: 'showFps', label: 'Show frame rate', kind: 'switch' },
    ] },
    { name: 'Sound', rows: [
      { k: 'masterVolume', label: 'Master volume', kind: 'range', min: 0, max: 1, step: 0.01, unit: '%' },
      { k: 'effectsVolume', label: 'Effects', kind: 'range', min: 0, max: 1, step: 0.01, unit: '%' },
      { k: 'ambienceVolume', label: 'Ambience', kind: 'range', min: 0, max: 1, step: 0.01, unit: '%' },
      { k: 'radioVolume', label: 'Radio', kind: 'range', min: 0, max: 1, step: 0.01, unit: '%' },
    ] },
  ],
];

export const settingText = (unit: string, v: number): string =>
  unit === '%' ? `${Math.round(v * 100)}%` : unit === '°' ? `${Math.round(v)}°` : `${v.toFixed(2)}×`;

const row = (r: Row): string => {
  const id = `set-${r.k}`;
  const cls = r.only ? `row for-${r.only}` : 'row';
  if (r.kind === 'choice') {
    return `<div class="${cls}" role="radiogroup" aria-labelledby="${id}"><span id="${id}">${r.label}${r.note ? `<small>${r.note}</small>` : ''}</span><div class="choice">${r.options.map(([v, t]) => `<label><input type="radio" name="${r.k}" value="${v}"><span>${t}</span></label>`).join('')}</div></div>`;
  }
  if (r.kind === 'range') {
    return `<label class="${cls}"><span>${r.label}</span><span class="slider"><input type="range" name="${r.k}" min="${r.min}" max="${r.max}" step="${r.step}" data-unit="${r.unit}"><output></output></span></label>`;
  }
  return `<label class="${cls}"><span>${r.label}${r.note ? `<small>${r.note}</small>` : ''}</span><input type="checkbox" role="switch" class="switch" name="${r.k}"></label>`;
};

export const settings = (): string => `${topbar('Settings')}<form class="settings">${GROUPS.map((col) => `<div>${col.map((g) => `<fieldset><legend>${g.name}</legend>${g.rows.map(row).join('')}</fieldset>`).join('')}</div>`).join('')}</form>
  <p class="credit">Anatomy in the replay, adapted: BodyParts3D, © The Database Center for Life Science, and HRA reference organs, Browne and Schlehlein. Both ${CC_BY}.</p>`;

const KEYS: [string, [keys: string[], action: string, only?: Pointer][]][] = [
  ['Rifle', [
    [['Mouse'], 'Aim', 'mouse'], [['Right mouse'], 'Scope', 'mouse'], [['Left mouse'], 'Fire', 'mouse'], [['Wheel', '+', '−'], 'Zoom', 'mouse'],
    [['One finger'], 'Aim', 'touchpad'], [['V', 'Two-finger click'], 'Scope in or out', 'touchpad'], [['Space', 'Press'], 'Fire through the scope', 'touchpad'], [['Pinch', '+', '−'], 'Zoom, two-finger scroll works too', 'touchpad'],
    [['Shift'], 'Hold breath'], [['R'], 'Reload'],
  ]],
  ['Body', [
    [['C'], 'Crouch', 'mouse'], [['C'], 'Crouch or stand', 'touchpad'], [['Z', 'X'], 'Go prone'], [['Space'], 'Stand up one step', 'mouse'], [['W', 'A', 'S', 'D'], 'Move inside the hide'], [['Q', 'E'], 'Lean left or right', 'mouse'], [['Q', 'E'], 'Lean, press again to return', 'touchpad'],
  ]],
  ['Range and turrets', [
    [['B'], 'Binocular rangefinder'], [['F'], 'Range the point you are aiming at'], [['G'], 'Dial in the firing solution'], [['↑', '↓'], 'Elevation turret'], [['←', '→'], 'Windage turret'], [['Backspace'], 'Zero the turrets'],
  ]],
  ['Mission', [[['Tab'], 'Briefing'], [['H'], 'Who to look for'], [['Esc', 'P'], 'Pause'], [['T'], 'Put everyone back, in training']]],
];
export const controls = (): string => `${topbar('Controls', aimWith(false))}<div class="keys" tabindex="0">${KEYS.map(([name, rows]) => `<section><h2>${name}</h2><dl>${rows.map(([k, t, only]) => `<div${only ? ` class="for-${only}"` : ''}><dt>${k.map((x) => `<kbd>${x}</kbd>`).join('')}</dt><dd>${t}</dd></div>`).join('')}</dl></section>`).join('')}</div>`;

/* ---- debrief ---- */
const STANCE_TEXT = { stand: 'Standing', crouch: 'Crouched', prone: 'Prone' } as const;
const cm = (m: number): string => (Math.abs(m) >= 1 ? `${Math.abs(m).toFixed(2)} m` : `${Math.round(Math.abs(m) * 100)} cm`);

/** Side view of the shot: bore line rising, bullet falling back to the point of aim. Vertical scale is exaggerated. */
function shotPlot(s: ShotRecord): string {
  const W = 420; const H = 118; const y0 = 92; const x0 = 2; const x1 = W - 96; const lift = 66;
  // Where the round really arrived, on the same exaggerated scale as the drop
  const rise = Math.max(-22, Math.min(40, (s.high / Math.max(0.05, Math.abs(s.drop))) * lift));
  let path = `M${x0} ${y0}`;
  for (let i = 1; i <= 24; i++) { const t = i / 24; path += `L${(x0 + (x1 - x0) * t).toFixed(1)} ${(y0 - lift * (t - t * t) - rise * t).toFixed(1)}`; }
  return `<svg class="plot" viewBox="0 0 ${W} ${H}" role="img" aria-label="The bullet dropped ${cm(s.drop)} over ${metres(s.range)}">
    <path class="bore" d="M${x0} ${y0}L${x1} ${y0 - lift}"/><path class="sight" d="M${x0} ${y0}H${x1}"/><path class="arc" pathLength="100" d="${path}"/>
    <path class="dim" d="M${x1 + 8} ${y0 - lift}h7M${x1 + 11.5} ${y0 - lift}V${y0}M${x1 + 8} ${y0}h7"/><circle cx="${x1}" cy="${(y0 - rise).toFixed(1)}" r="3.500"/>
    <text x="${x1 + 22}" y="${y0 - lift / 2 - 2}">${cm(s.drop)}</text><text class="soft" x="${x1 + 22}" y="${y0 - lift / 2 + 12}">drop</text>
    <text class="soft" x="${x0}" y="${H - 6}">Muzzle</text><text class="soft" x="${x1}" y="${H - 6}" text-anchor="middle">${metres(s.range)}</text></svg>`;
}

export function debrief(r: MissionResult, m: MissionDef | undefined, hasNext: boolean,
  { previousBest, campaignStars }: { previousBest?: number; campaignStars?: number } = {}): string {
  const shot = reportShot(r);
  const complete = r.success && campaignStars !== undefined;
  const next = r.success && hasNext && !complete;
  const primary = complete ? 'to-missions' : next ? 'next' : 'retry';
  const best = r.success && previousBest !== undefined
    ? r.score > previousBest ? `New personal best · +${(r.score - previousBest).toLocaleString('en-US')}` : `Personal best · ${previousBest.toLocaleString('en-US')}`
    : '';
  const plot = shot && shot.range >= 2 ? shotPlot(shot) : ''; // nothing to draw for a round that hit the player's own cover
  const headline = r.success ? 'Target down' : 'Mission failed';
  const reason = r.reason.replace(new RegExp(`^${headline}[.!]?\\s*`, 'i'), '');
  const data: [string, string][] = shot ? [
    ['Impact', shot.miss ?? { guard: 'Guard', civilian: 'Civilian', target: 'Target', miss: 'Miss' }[shot.outcome]],
    ['Flight time', `${shot.flightTime.toFixed(2)} s`],
    ['Impact speed', `${Math.round(shot.impactVelocity)} m/s`],
    ['Wind drift', Math.abs(shot.windDrift) < 0.005 ? 'None' : `${cm(shot.windDrift)} ${shot.windDrift > 0 ? 'right' : 'left'}`],
    ['Zoom', `${Math.round(shot.magnification * 10) / 10}×`],
    ['Stance', STANCE_TEXT[shot.stance]],
    ['Breath', shot.heldBreath ? 'Held' : 'Not held'],
    ['Heart rate', `${Math.round(shot.heartRate)} bpm`],
  ] : [];
  const extra: [string, string][] = [['Shots fired', String(r.shotsFired)], ...(r.breakdown.some((b) => b.label === 'Time') ? [] : [['Time', clock(Math.floor(r.time))] as [string, string]]), ...r.extra.map((e): [string, string] => [e.label, e.value])];
  const table = (rows: [string, string][]): string => `<dl>${rows.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>`;
  return `<div class="brief-side"><div class="brief-head"><h1 class="display">${headline}</h1>${reason ? `<p class="lede">${esc(reason)}</p>` : ''}
      ${r.success ? stars(r.rating, 'large') : ''}
      ${complete ? `<p class="campaign-complete">Campaign complete · <b>${campaignStars}/24 stars</b></p>` : ''}
      <div class="actions">
        <button class="primary big" data-act="${primary}" data-autofocus>${complete ? 'Missions' : next ? 'Next mission' : 'Retry'}</button>
        ${next || complete ? '<button class="secondary" data-act="retry">Retry</button>' : ''}
        ${!r.success && m ? '<button class="secondary" data-act="intel">Review target</button>' : ''}
        ${complete ? '' : '<button class="secondary" data-act="to-missions">Missions</button>'}</div></div></div>
    <article class="sheet report" aria-label="Report" tabindex="0">
      <section class="score"><h2>${m ? esc(m.codename) : 'Score'}</h2><ul>${r.breakdown.map((b, i) => `<li style="--i:${i}"><span>${esc(b.label)}<small>${esc(b.value)}</small></span><b>${b.points > 0 ? '+' : b.points < 0 ? '−' : ''}${Math.abs(b.points).toLocaleString('en-US')}</b></li>`).join('')}</ul>
        <p class="total" style="--i:${r.breakdown.length}"><span>Score</span><b data-total="${r.score}">${r.score.toLocaleString('en-US')}</b></p>
        ${best ? `<p class="personal-best">${best}</p>` : ''}</section>
      <section class="shot"><h3>${shot ? (r.success ? 'The shot' : 'Last shot') : r.shotsFired ? 'No impact recorded' : 'No shots fired'}</h3>${shot ? plot + table(data) : r.shotsFired ? '' : '<p>You never took the shot.</p>'}</section>
      <section class="extra"><h3>Mission</h3>${table(extra)}</section>
    </article>`;
}

export const unsupported = (kind: 'webgl' | 'touch'): string => `<div class="title-wrap"><h1>${WORDMARK}</h1>
  <div class="notice" role="alert"><h2>${kind === 'webgl' ? 'This browser cannot draw the game' : 'You need a keyboard and a mouse or touchpad'}</h2>
  <p>${kind === 'webgl' ? 'Cold Bore needs WebGL 2. Update your browser, or turn on hardware acceleration in its settings and reload the page.' : 'Cold Bore does not work on a touchscreen alone. Open this page on a computer, or connect a keyboard and a mouse or touchpad and reload.'}</p></div></div>`;
