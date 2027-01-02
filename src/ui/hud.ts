/** In-mission read-outs. update() runs every frame: it compares quantised numbers and touches the DOM only on change. */
import type { BodyZone, HudState, KillCamInfo, MissionDef, Stance } from '../core/types';
import { CARTRIDGE, HEART, WIND_ARROW, stanceIcon } from './art';
import { Cell, Flag, clock, compass, el, esc, pick } from './util';

const ZONES: Record<BodyZone, string> = {
  head: 'Head', neck: 'Neck', chest: 'Chest', abdomen: 'Abdomen', pelvis: 'Pelvis', arm: 'Arm', leg: 'Leg',
};
const STANCES: Record<Stance, string> = { stand: 'Standing', crouch: 'Crouched', prone: 'Prone' };
const OBJECTIVE_MS = 7000;

const signedMil = (plus: string, minus: string) => (k: number): string =>
  k === 0 ? '0.0' : `${k > 0 ? plus : minus} ${(Math.abs(k) / 10).toFixed(1)}`;
const elevation = signedMil('Up', 'Down');
const windage = signedMil('Right', 'Left');

export class Hud {
  readonly root: HTMLElement;
  private readonly stance: HTMLElement;
  private readonly roundsBox: HTMLElement;
  private readonly arrow: HTMLElement;
  private readonly heart: HTMLElement;
  private readonly breathBar: HTMLElement;
  private readonly noticeBar: HTMLElement;
  private readonly breathArc: SVGElement;
  private readonly prompts: HTMLElement;
  private readonly objective: HTMLElement;
  private readonly objectiveText: HTMLElement;
  private marker: HTMLElement;
  private readonly rangeLabel: HTMLElement;
  private readonly c: Record<'reserve' | 'wind' | 'heart' | 'range' | 'incline' | 'elev' | 'wdg' | 'solElev' | 'solWdg' | 'zoom' | 'time' | 'escape' | 'fps' | 'spotRange' | 'spotIncline' | 'spotBearing', Cell>;
  private readonly f: Record<'breath' | 'breathLow' | 'range' | 'dial' | 'solution' | 'solOk' | 'stale' | 'time' | 'timeLow' | 'suspicious' | 'alarmed' | 'escape' | 'masked' | 'fps' | 'spotEmpty' | 'reserve' | 'objective' | 'rested', Flag>;

  private mode = '';
  private lastStance = '';
  private lastRounds = -1;
  private lastMagazine = -1;
  private lastPhase = '';
  private windKey = NaN;
  private beatKey = NaN;
  private breathKey = NaN;
  private noticeKey = NaN;
  private lastObjective = '';
  private objectiveUntil = 0;
  private lastLabel: string | undefined = '';
  private promptKeys: string[] = [];
  private promptTexts: string[] = [];
  showFps = false;
  targetShown = false;

  constructor() {
    this.root = el(`<div class="hud" data-mode="hip" aria-hidden="true">
      <div class="dot"></div>
      <svg class="breath-arc" viewBox="0 0 200 200" fill="none"><path class="track" d="M8 100A92 92 0 0 1 34.900 34.900" pathLength="100"/><path class="fill" d="M8 100A92 92 0 0 1 34.900 34.900" pathLength="100"/></svg>
      <div class="objective"><p></p><span><kbd>H</kbd>Target <kbd>Tab</kbd>Briefing</span><span class="practice-keys"><kbd>T</kbd>Put everyone back <kbd>Esc</kbd>Menu</span></div>
      <div class="target-card"></div>
      <div class="status">
        <div class="status-line"><p class="marker"></p><div class="time"></div></div>
        <div class="alarm"><span class="alarm-text suspicious-text">Someone is about to notice you</span><span class="notice-bar"><i></i></span><span class="alarm-text alarmed-text">Target alarmed</span><span class="escape"></span></div>
        <div class="masked">Noise covers your shot</div>
      </div>
      <div class="self">
        <div class="stance"></div>
        <div class="ammo"><div class="rounds"></div><span class="reserve"></span><span class="phase"></span></div>
        <div class="wind"><div class="arrow">${WIND_ARROW}</div><div><b></b><small>Wind</small></div></div>
        <div class="pulse"><div class="heart">${HEART}</div><b></b></div>
        <div class="breath"><small>Breath</small><div class="bar"><i></i></div></div>
      </div>
      <div class="ballistics">
        <div class="range"><b></b><small><span class="incline"></span><span class="range-label"></span></small></div>
        <div class="dial">
          <div class="dial-row"><small>Elevation</small><b class="elev"></b><span class="set sol-elev"></span></div>
          <div class="dial-row"><small>Windage</small><b class="wdg"></b><span class="set sol-wdg"></span></div>
          <p class="dial-hint"><kbd>G</kbd>Dial it in</p>
          <p class="stale-hint"><kbd>F</kbd>Wind has changed</p>
        </div>
        <div class="zoom"><b></b><span class="cycle"></span></div>
      </div>
      <div class="spot">
        <div class="spot-read"><b class="spot-range"></b><span class="spot-incline"></span><span class="spot-bearing"></span></div>
        <p class="spot-empty">Press F to range</p>
      </div>
      <div class="prompts"></div>
      <div class="fps"></div>
    </div>`);
    const q = (s: string): HTMLElement => pick(this.root, s);
    this.stance = q('.stance'); this.roundsBox = q('.rounds'); this.arrow = q('.arrow'); this.heart = q('.heart');
    this.breathBar = q('.bar i'); this.noticeBar = q('.notice-bar i'); this.breathArc = pick<SVGElement>(this.root, '.breath-arc .fill');
    this.prompts = q('.prompts'); this.objective = q('.objective'); this.objectiveText = q('.objective p');
    this.marker = q('.marker'); this.rangeLabel = q('.range-label');
    q('.status-line').addEventListener('animationend', (e) => { if (e.target === this.marker) this.marker.className = 'marker'; });
    const incline = (k: number): string => (k === 0 ? 'Level' : `${Math.abs(k)}° ${k > 0 ? 'up' : 'down'}`);
    const dist = (k: number): string => `${k.toLocaleString('en-US')} m`;
    this.c = {
      reserve: new Cell(q('.reserve'), (k) => (k === Infinity ? 'Unlimited' : `${k} spare`)),
      wind: new Cell(q('.wind b'), (k) => `${(k / 10).toFixed(1)} m/s`),
      heart: new Cell(q('.pulse b'), (k) => `${k} bpm`),
      range: new Cell(q('.range b'), dist),
      incline: new Cell(q('.incline'), incline),
      elev: new Cell(q('.elev'), elevation),
      wdg: new Cell(q('.wdg'), windage),
      solElev: new Cell(q('.sol-elev'), (k) => `Dial ${elevation(k).toLowerCase()}`),
      solWdg: new Cell(q('.sol-wdg'), (k) => `Dial ${windage(k).toLowerCase()}`),
      zoom: new Cell(q('.zoom b'), (k) => `${k % 10 === 0 ? k / 10 : (k / 10).toFixed(1)}×`),
      time: new Cell(q('.time'), (k) => clock(k)),
      escape: new Cell(q('.escape'), (k) => `Escapes in ${(k / 10).toFixed(1)} s`),
      fps: new Cell(q('.fps'), (k) => `${k} fps`),
      spotRange: new Cell(q('.spot-range'), dist),
      spotIncline: new Cell(q('.spot-incline'), incline),
      spotBearing: new Cell(q('.spot-bearing'), (k) => `${String(k).padStart(3, '0')}° ${compass(k)}`),
    };
    const r = this.root;
    this.f = {
      breath: new Flag(r, 'has-breath'), breathLow: new Flag(r, 'low-breath'), range: new Flag(r, 'has-range'),
      dial: new Flag(r, 'has-dial'), solution: new Flag(r, 'has-solution'), solOk: new Flag(r, 'is-dialled'), stale: new Flag(r, 'is-stale'),
      time: new Flag(r, 'has-time'), timeLow: new Flag(r, 'low-time'), suspicious: new Flag(r, 'is-suspicious'),
      alarmed: new Flag(r, 'is-alarmed'), escape: new Flag(r, 'has-escape'), masked: new Flag(r, 'is-masked'),
      fps: new Flag(r, 'has-fps'), spotEmpty: new Flag(r, 'no-reading'), reserve: new Flag(r, 'has-reserve'),
      objective: new Flag(this.objective, 'on'), rested: new Flag(r, 'is-rested'),
    };
  }

  /** Forget one-off state so a new attempt shows its objective again. */
  reset(): void {
    this.lastObjective = '';
    this.objectiveUntil = 0;
    this.marker.className = 'marker';
    this.showTarget(null);
  }

  /** What the target looks like, small enough to read beside the scope. null puts it away. */
  showTarget(m: MissionDef | null): void {
    this.targetShown = m !== null;
    this.root.classList.toggle('has-target', this.targetShown);
    if (!m) return;
    const t = m.brief.target;
    pick(this.root, '.target-card').innerHTML = `<h2>${esc(t.name)}<kbd>H</kbd></h2><p>${esc(t.description)}</p><ul>${t.tells.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  }

  recallObjective(): void { this.objectiveUntil = performance.now() + OBJECTIVE_MS; }

  update(s: HudState): void {
    const { player: p, rifle: r, range } = s;
    const { c, f } = this;

    const mode = p.usingSpotter ? 'spotter' : p.aimBlend > 0.88 ? 'scope' : 'hip';
    if (mode !== this.mode) { this.mode = mode; this.root.dataset.mode = mode; }

    if (p.stance !== this.lastStance) {
      this.lastStance = p.stance;
      this.stance.innerHTML = `${stanceIcon(p.stance)}<small>${STANCES[p.stance]}</small>`;
    }
    f.rested.set(p.rested);

    if (r.magazineSize !== this.lastMagazine) {
      this.lastMagazine = r.magazineSize;
      this.lastRounds = -1;
      this.roundsBox.innerHTML = `<i>${CARTRIDGE}</i>`.repeat(Math.max(1, r.magazineSize));
    }
    if (r.rounds !== this.lastRounds) {
      this.lastRounds = r.rounds;
      for (let i = 0; i < this.roundsBox.children.length; i++) this.roundsBox.children[i].classList.toggle('spent', i >= r.rounds);
    }
    if (r.phase !== this.lastPhase) {
      this.lastPhase = r.phase;
      this.root.dataset.phase = r.phase;
      pick(this.root, '.phase').textContent = pick(this.root, '.cycle').textContent = r.phase === 'reload' ? 'Reloading' : r.phase === 'bolt' || (r.phase === 'recoil' && r.rounds > 0) ? 'Working the bolt' : r.phase === 'empty' ? 'Empty' : '';
    }
    f.reserve.set(r.reserve > 0);
    c.reserve.set(r.reserve);

    c.wind.set(Math.round(s.wind.speed * 10));
    const wk = s.wind.speed < 0.15 ? -1000 : Math.round(s.wind.relativeDeg / 3) * 3;
    if (wk !== this.windKey) {
      this.windKey = wk;
      this.arrow.style.opacity = wk === -1000 ? '0.25' : '1';
      if (wk !== -1000) this.arrow.style.transform = `rotate(${wk}deg)`;
    }

    f.breath.set(p.holdingBreath || p.winded || p.breath < 0.97);
    f.breathLow.set(p.winded || p.breath < 0.3);
    const bk = Math.round(p.breath * 100);
    if (bk !== this.breathKey) {
      this.breathKey = bk;
      this.breathBar.style.transform = `scaleX(${bk / 100})`;
      this.breathArc.style.strokeDashoffset = String(100 - bk);
    }
    c.heart.set(Math.round(p.heartRate));
    const beat = Math.round(Math.max(0, 1 - p.heartPhase * 3.2) * 6);
    if (beat !== this.beatKey) { this.beatKey = beat; this.heart.style.transform = `scale(${1 + beat * 0.035})`; }

    f.range.set(range !== null);
    f.spotEmpty.set(range === null);
    if (range) {
      c.range.set(Math.round(range.distance)); c.spotRange.set(Math.round(range.distance));
      c.incline.set(Math.round(range.inclineDeg)); c.spotIncline.set(Math.round(range.inclineDeg));
      c.spotBearing.set(((Math.round(range.bearingDeg) % 360) + 360) % 360);
      if (range.label !== this.lastLabel) { this.lastLabel = range.label; this.rangeLabel.textContent = range.label ?? ''; }
    }

    const e = Math.round(r.elevationMil * 10); const w = Math.round(r.windageMil * 10);
    c.elev.set(e); c.wdg.set(w);
    f.dial.set(e !== 0 || w !== 0 || s.solution !== null);
    f.solution.set(s.solution !== null); f.stale.set(s.stale);
    if (s.solution) {
      const se = Math.round(s.solution.elevationMil * 10); const sw = Math.round(s.solution.windageMil * 10);
      c.solElev.set(se); c.solWdg.set(sw);
      f.solOk.set(Math.abs(se - e) <= 1 && Math.abs(sw - w) <= 1);
    }
    c.zoom.set(Math.round(p.magnification * 10));

    f.time.set(s.timeLeft !== null);
    if (s.timeLeft !== null) { c.time.set(Math.ceil(s.timeLeft)); f.timeLow.set(s.timeLeft < 30); }
    f.suspicious.set(s.alarm === 'suspicious');
    const nk = Math.round(s.suspicion * 50);
    if (nk !== this.noticeKey) { this.noticeKey = nk; this.noticeBar.style.transform = `scaleX(${nk / 50})`; }
    f.alarmed.set(s.alarm === 'alarmed');
    f.escape.set(s.alarm === 'alarmed' && s.escapeLeft !== null);
    if (s.escapeLeft !== null) c.escape.set(Math.max(0, Math.round(s.escapeLeft * 10)));
    f.masked.set(s.noiseMask > 0.5);

    const now = performance.now();
    if (s.objective !== this.lastObjective) {
      this.lastObjective = s.objective;
      this.objectiveText.textContent = s.objective;
      this.objectiveUntil = s.objective ? now + OBJECTIVE_MS : 0;
    }
    f.objective.set(now < this.objectiveUntil);

    this.syncPrompts(s.prompts);
    f.fps.set(this.showFps);
    if (this.showFps) c.fps.set(Math.round(s.fps));
  }

  private syncPrompts(list: HudState['prompts']): void {
    let same = list.length === this.promptKeys.length;
    for (let i = 0; same && i < list.length; i++) same = list[i].key === this.promptKeys[i] && list[i].text === this.promptTexts[i];
    if (same) return;
    this.promptKeys = list.map((x) => x.key);
    this.promptTexts = list.map((x) => x.text);
    this.prompts.replaceChildren(...list.map((x) => {
      const n = el('<p><kbd></kbd><span></span></p>');
      pick(n, 'kbd').textContent = x.key;
      pick(n, 'span').textContent = x.text;
      return n;
    }));
  }

  hit(kind: 'target' | 'wounded' | 'standing' | 'civilian' | 'guard' | 'miss', zone?: BodyZone, severed?: string): void {
    const where = severed ? `${severed} torn off` : zone ? `${ZONES[zone]} hit` : 'Hit';
    // A new element restarts the animation without a forced layout, which took 2 ms of the frame of the hit
    const marker = document.createElement('p');
    marker.textContent = { target: `${where}, target down`, wounded: `${where}, still moving`, standing: `${where}, still standing`, civilian: 'Civilian hit', guard: 'Guard hit', miss: 'Miss' }[kind];
    marker.className = `marker on ${kind}`;
    this.marker.replaceWith(marker);
    this.marker = marker;
  }
}

export class KillCam {
  readonly root = el(`<div class="killcam" aria-hidden="true">
    <div class="bar top">
      <p class="kc-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 4v6h6M3.3 10a9 9 0 1 1 .8 6.5"/><path d="M10 8v8l6-4Z" fill="currentColor" stroke="none"/></svg>Shot replay</p>
      <p class="kc-skip"><kbd>Space</kbd> or click to skip</p>
    </div>
    <div class="bar bottom">
      <dl>
        <div><dt>Range</dt><dd class="kc-range"></dd></div>
        <div><dt>Speed</dt><dd class="kc-speed"></dd></div>
        <div><dt>Flight time</dt><dd class="kc-time"></dd></div>
      </dl>
      <p class="kc-zone">In flight</p>
    </div>
    <ul class="kc-organs"></ul>
  </div>`);
  private readonly organs = pick(this.root, '.kc-organs');
  private tags: { item: HTMLElement; on: Flag }[] = [];
  private named = '';
  private readonly range = new Cell(pick(this.root, '.kc-range'), (k) => `${k.toLocaleString('en-US')} m`);
  private readonly speed = new Cell(pick(this.root, '.kc-speed'), (k) => `${k} m/s`);
  private readonly time = new Cell(pick(this.root, '.kc-time'), (k) => `${(k / 100).toFixed(2)} s`);
  private readonly on = new Flag(this.root, 'on');
  private readonly zoneOn = new Flag(this.root, 'has-zone');
  private line = 'In flight';

  set(d: KillCamInfo | null): void {
    this.on.set(d !== null);
    if (!d) return;
    this.range.set(Math.round(d.range));
    this.speed.set(Math.round(d.speed));
    this.time.set(Math.round(d.elapsed * 100));
    this.zoneOn.set(d.zone !== undefined);
    const organs = d.organs ?? [], list = organs.map((o) => o.label).join(', ');
    if (list !== this.named) {
      this.named = list;
      this.tags = organs.map((o) => { const item = el(`<li><i></i><b></b></li>`); pick(item, 'b').textContent = o.label; return { item, on: new Flag(item, 'on') }; });
      this.organs.replaceChildren(...this.tags.map((t) => t.item));
    }
    // One above the path, the next below it, so that neighbours do not cover each other
    organs.forEach((o, i) => { const { item, on } = this.tags[i]; on.set(o.on); if (o.on) { item.style.translate = `${(o.x * 100).toFixed(2)}vw ${(o.y * 100).toFixed(2)}vh`; item.style.setProperty('--lift', String(i)); item.classList.toggle('under', i % 2 === 1); } });
    // A torn off hand needs no word about its bones
    const told = d.zone && !d.inside ? organs.filter((o) => !d.severed || !/bone/i.test(o.label)).map((o) => o.label).join(', ') : '', text = d.zone ? (d.severed ? `${d.severed} torn off` : `${ZONES[d.zone]} shot`) : 'In flight', line = told ? `${text}: ${told.toLowerCase()}` : text;
    if (line !== this.line) pick(this.root, '.kc-zone').textContent = this.line = line;
  }
}
