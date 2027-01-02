/** DOM interface: menus, briefing, HUD and debrief. See the contract in src/core/types.ts. */
import './ui.css';
import type { MissionDef, Progress, Screen, Settings, Ui, UiActions } from '../core/types';
import { aimHint } from './aim';
import { missionPicture } from './art';
import { Hud, KillCam } from './hud';
import * as S from './screens';
import { assetUrl, el, pick, reducedMotion } from './util';

const MENUS: ReadonlySet<Screen> = new Set(['title', 'missions', 'briefing', 'ready', 'pause', 'debrief', 'settings', 'controls']);
type ShowData = NonNullable<Parameters<Ui['show']>[1]>;

export function showUnsupported(root: HTMLElement, kind: 'webgl' | 'touch'): void {
  root.classList.add('cb');
  root.dataset.screen = 'unsupported';
  root.innerHTML = `<main class="screen on screen-unsupported">${S.unsupported(kind)}</main>`;
}

class GameUi implements Ui {
  private root!: HTMLElement;
  private actions!: UiActions;
  private list: MissionDef[] = [];
  private settings!: Settings;
  private activeDifficulty?: Settings['difficulty'];
  private progress: Progress = { completed: {}, unlocked: [] };

  private readonly hudView = new Hud();
  private readonly cam = new KillCam();
  private readonly menu = el('<main class="screen"></main>');
  private readonly intel = el('<div class="intel-layer" role="dialog" aria-modal="true" aria-label="Target briefing" inert></div>');
  private readonly aim = el('<div class="aim-layer" inert></div>');
  private readonly subs = el('<div class="subtitles" aria-live="polite"></div>');
  private readonly toasts = el('<div class="toasts" role="status"></div>');
  private readonly black = el('<div class="fade" aria-hidden="true"></div>');

  private current: Screen = 'none';
  private back: Screen = 'title';
  private mission: MissionDef | undefined;
  private readyMission: MissionDef | undefined;
  private selected = '';
  private shownAt = 0;
  private lastTip = -1;
  private intelOpen = false;
  private resumeAfterIntel = false;
  private navigatingIntel = false;
  private intelFrom: HTMLElement | null = null;
  private aimView = -1; // which picture of the aiming hint is open
  private aimFrom: HTMLElement | null = null;
  private readonly dossierSize = new ResizeObserver(() => this.updateScrollHint());
  private readonly transmissions: S.Transmission[] = [];
  private subTimer = 0;
  private subEnd = 0;
  private subLeft = 0; // seconds a paused line still has to stay
  private fadeTimer = 0;
  private fadeDone: (() => void) | null = null;
  private loadBar: HTMLElement | null = null;
  private loadLabel: HTMLElement | null = null;

  mount(root: HTMLElement, actions: UiActions, missions: MissionDef[], settings: Settings, progress: Progress): void {
    this.root = root; this.actions = actions; this.list = missions;
    this.settings = { ...settings }; this.progress = progress;
    root.classList.add('cb');
    root.dataset.pointer = settings.pointer;
    const still = document.createElement('div');
    still.className = 'title-still';
    root.replaceChildren(still, this.hudView.root, this.cam.root, this.intel, this.menu, this.aim, this.subs, this.toasts, this.black);
    this.hudView.showFps = settings.showFps;
    root.addEventListener('scroll', () => this.updateScrollHint(), true);
    this.menu.addEventListener('click', (e) => this.onClick(e));
    this.menu.addEventListener('input', (e) => this.onInput(e));
    this.menu.addEventListener('submit', (e) => e.preventDefault());
    this.intel.addEventListener('click', (e) => {
      const act = (e.target as Element).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'close-intel' || e.target === this.intel) this.closeIntel();
      else if (act === 'aim-hint') this.showAim(0);
    });
    this.aim.addEventListener('click', (e) => {
      const t = e.target as Element;
      const view = t.closest<HTMLElement>('[data-view]')?.dataset.view;
      if (view) this.showAim(Number(view));
      else if (t === this.aim || t.closest('[data-act="close-aim"]')) this.showAim(-1);
    });
    // Capture phase, so a key the menu uses never reaches the game.
    window.addEventListener('keydown', (e) => this.onKey(e), { capture: true });
    // Pointer lock can drop a moment before the window reports the blur.
    window.addEventListener('blur', () => { if (this.current === 'pause' && performance.now() - this.shownAt < 600) this.loseFocus(); });
  }

  screen(): Screen { return this.current; }

  show(screen: Screen, data: ShowData = {}): void {
    const from = this.current;
    if (data.mission) this.mission = data.mission;
    if (data.result) this.mission = this.list.find((m) => m.id === data.result?.missionId) ?? this.mission;
    if ((screen === 'settings' || screen === 'controls') && from !== 'settings' && from !== 'controls') this.back = from;
    if (screen === 'loading') {
      this.activeDifficulty = this.settings.difficulty;
      this.transmissions.length = 0;
    }
    if (screen === 'ready') this.readyMission = this.mission;
    if (screen === 'loading' || screen === 'hud') this.readyMission = undefined;
    this.current = screen;
    this.shownAt = performance.now();
    this.root.dataset.screen = screen;
    this.root.classList.toggle('practice', this.mission?.practice === true);
    this.root.classList.toggle('at-title', screen === 'title' || ((screen === 'settings' || screen === 'controls') && this.back === 'title'));
    this.resumeAfterIntel = false;
    this.toggleIntel(false);
    this.showAim(-1);
    this.loadBar = this.loadLabel = null;
    if (screen === 'hud' && from !== 'pause') this.hudView.reset();
    if (screen !== 'hud') this.killCam(null);
    if (screen !== 'hud' && screen !== 'pause') this.clearSubtitle();
    if (screen === 'pause' && this.subEnd) { clearTimeout(this.subTimer); this.subLeft = Math.max(0.5, this.subEnd - performance.now() / 1000); this.subEnd = 0; }
    if (screen === 'hud' && this.subLeft) this.expireSubtitle(this.subLeft);

    const m = this.mission;
    let html = '';
    switch (screen) {
      case 'title': html = S.title(this.nextUp(), Object.keys(this.progress.completed).length > 0); break;
      case 'missions': html = S.missions(this.list, this.progress); break;
      case 'briefing': if (m) html = S.briefing(m); break;
      case 'loading': html = S.loading(m); break;
      case 'ready': if (m) html = S.ready(m); break;
      case 'pause': html = S.pause(m); break;
      case 'settings': html = S.settings(); break;
      case 'controls': html = S.controls(); break;
      case 'debrief': if (data.result) html = S.debrief(data.result, m, data.hasNext ?? false, data); break;
      case 'hud': case 'none': break;
    }
    this.menu.className = html ? `screen on screen-${screen}` : 'screen';
    this.menu.innerHTML = html;
    this.menu.scrollTop = 0;
    this.watchDossier();
    if (!html) { (document.activeElement as HTMLElement | null)?.blur?.(); return; }

    if (screen === 'missions') this.setupMissions();
    if ((screen === 'briefing' || screen === 'loading') && m && m.index > 0) this.menu.prepend(this.picture(m, 1600, 900));
    this.fillSettings();
    if (screen === 'loading') this.setupLoading();
    if (screen === 'pause' && from === 'hud' && !document.hasFocus()) { this.loseFocus(); return; }
    if (screen === 'debrief') this.countScore();
    const returning = from === 'settings' || from === 'controls' || from === 'missions';
    const previous = returning ? this.menu.querySelector<HTMLElement>(`[data-act="${from}"]`) : null;
    const focus = previous ?? this.menu.querySelector<HTMLElement>(
      screen === 'settings' || screen === 'controls' ? '[data-act="back"]' : '[data-autofocus]');
    focus?.focus({ preventScroll: true });
  }

  private loseFocus(): void {
    this.menu.classList.add('lost-focus');
    pick(this.menu, '.refocus').focus({ preventScroll: true });
  }

  /* ---- navigation ---- */
  private nextUp(): MissionDef | undefined {
    const open = this.list.filter((m) => this.progress.unlocked.includes(m.id));
    return open.find((m) => !this.progress.completed[m.id]) ?? open[0] ?? this.list[0];
  }

  private onClick(e: MouseEvent): void {
    const target = e.target as Element;
    const act = target.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act) { this.act(act); return; }
    const panel = target.closest<HTMLElement>('.panel');
    if (panel?.dataset.id) {
      if (panel.dataset.id === this.selected) this.deploy(this.selected);
      else this.select(panel.dataset.id);
    }
  }

  private act(name: string): void {
    const m = this.mission;
    switch (name) {
      case 'play': { const n = this.nextUp(); if (n) this.deploy(n.id); break; }
      case 'training': if (this.readyMission?.practice) this.actions.resume(); else this.actions.startMission('training'); break;
      case 'missions': this.selected = this.readyMission?.id ?? ''; this.show('missions'); break;
      case 'settings': case 'controls': this.show(name); break;
      case 'brief': this.openBriefing(this.selected); break;
      case 'start': this.deploy(this.selected); break;
      case 'deploy': if (m) this.deploy(m.id); break;
      case 'resume': this.actions.resume(); break;
      case 'retry': this.actions.retry(); break;
      case 'next': this.actions.nextMission(); break;
      case 'quit': this.selected = m?.id ?? ''; this.actions.quitToMenu(); break;
      case 'to-missions': this.selected = m?.id ?? ''; this.actions.quitToMenu(); if (this.current !== 'missions') this.show('missions'); break;
      case 'intel': this.toggleIntel(true); break;
      case 'aim-hint': this.showAim(0); break;
      case 'back': this.goBack(); break;
    }
  }

  private goBack(): void {
    if (this.current === 'settings' || this.current === 'controls') this.show(this.back);
    else if (this.current === 'briefing') { this.selected = this.mission?.id ?? ''; this.show('missions'); }
    else if (this.current === 'missions') {
      if (this.readyMission) this.show('ready', { mission: this.readyMission });
      else this.show('title');
    }
  }

  private deploy(id: string): void {
    if (!this.progress.unlocked.includes(id)) return;
    if (this.readyMission?.id === id) {
      this.show('ready', { mission: this.readyMission });
      this.actions.resume();
    } else this.actions.startMission(id);
  }

  private openBriefing(id: string): void {
    const m = this.list.find((x) => x.id === id);
    if (m && this.progress.unlocked.includes(id)) this.show('briefing', { mission: m });
  }

  private onKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const take = (): void => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (this.current === 'hud') {
      if (e.code === 'Tab') {
        take();
        if (e.repeat) return;
        this.actions.pause();
        if (this.mission?.practice) return;
        this.resumeAfterIntel = true;
        this.toggleIntel(true);
      }
      if (e.code === 'KeyH' && this.mission && !this.mission.practice) {
        take();
        if (e.repeat) return;
        this.hudView.showTarget(this.hudView.targetShown ? null : this.mission);
      }
      return;
    }
    if (!MENUS.has(this.current)) return;
    if (this.aimView >= 0) {
      if (e.code === 'Escape') { take(); if (!e.repeat) this.showAim(-1); }
      if (e.code === 'Tab') { take(); this.moveFocus(this.aim, e.shiftKey); }
      return;
    }
    if (this.intelOpen) {
      // In play a second Tab goes straight back to the rifle. Shift+Tab
      // enters keyboard navigation, after which both directions cycle normally.
      if (e.code === 'Escape' || (e.code === 'Tab' && this.resumeAfterIntel && !this.navigatingIntel && !e.shiftKey)) {
        take(); if (!e.repeat) this.closeIntel(); return;
      }
      if (e.code === 'Tab') { take(); this.navigatingIntel = true; this.moveFocus(this.intel, e.shiftKey); }
      if (e.code === 'Enter' && document.activeElement?.matches('.dossier')) { take(); if (!e.repeat) this.showAim(0); }
      return;
    }
    if (this.current === 'ready' && e.code === 'KeyB' && !this.mission?.practice) { take(); if (!e.repeat) this.toggleIntel(true); return; }
    if (e.code === 'Escape') {
      // The key press that opened the pause menu must not close it again.
      if (e.repeat || (this.current === 'pause' && performance.now() - this.shownAt < 250)) return;
      if (this.current === 'pause') { take(); this.actions.resume(); }
      else if (this.current !== 'title' && this.current !== 'debrief') { take(); this.goBack(); }
      return;
    }
    const focused = document.activeElement;
    if (this.current === 'missions') {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.code];
      const i = this.list.findIndex((m) => m.id === this.selected);
      if (step) { take(); this.select(this.list[Math.min(this.list.length - 1, Math.max(0, i + step))].id, true); }
      if (e.code === 'Home' || e.code === 'End') { take(); this.select((e.code === 'Home' ? this.list[0] : this.list[this.list.length - 1]).id, true); }
      return;
    }
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      if (focused?.closest('.sheet, .keys, input[type="range"], input[type="radio"]')) return;
      const items = [...this.menu.querySelectorAll<HTMLElement>('button, input')].filter((n) =>
        n.offsetParent !== null && !(n instanceof HTMLInputElement && n.type === 'radio' && !n.checked));
      const at = items.indexOf(focused as HTMLElement);
      take();
      items[at < 0 ? 0 : (at + (e.code === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    }
  }

  private moveFocus(dialog: HTMLElement, backwards: boolean): void {
    const controls = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')];
    const i = controls.findIndex((button) => button === document.activeElement);
    const next = i < 0 ? (backwards ? controls.length - 1 : 0) : (i + (backwards ? -1 : 1) + controls.length) % controls.length;
    controls[next]?.focus();
  }

  /* ---- missions ---- */
  private picture(m: MissionDef, w?: number, h?: number): HTMLElement {
    return missionPicture(m, assetUrl(m.thumbnail ?? `assets/ui/${m.id}.webp`), w, h);
  }

  private setupMissions(): void {
    for (const m of this.list) {
      const panel = pick(this.menu, `.panel[data-id="${m.id}"]`);
      panel.prepend(this.picture(m, 900, 640));
      pick(panel, '.panel-hit').addEventListener('focus', () => { if (this.keyboardFocus()) this.select(m.id); });
    }
    this.select((this.list.some((m) => m.id === this.selected) && this.selected) || this.nextUp()?.id || this.list[0]?.id || '', true);
  }

  private keyboardFocus(): boolean { return document.activeElement?.matches(':focus-visible') ?? false; }

  private select(id: string, focus = false): void {
    this.selected = id;
    for (const p of this.menu.querySelectorAll<HTMLElement>('.panel')) {
      const on = p.dataset.id === id;
      p.classList.toggle('on', on);
      const hit = pick(p, '.panel-hit');
      hit.setAttribute('aria-expanded', String(on));
      pick(p, '.panel-info').toggleAttribute('inert', !on);
      if (on && focus) hit.focus({ preventScroll: true });
      if (on) p.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  /* ---- settings ---- */
  private fillSettings(): void {
    const active = this.activeDifficulty;
    if (this.current === 'settings' && this.back === 'pause' && active) {
      const row = pick(this.menu, '#set-difficulty');
      const status = row.querySelector('small')!;
      const label = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
      const next = this.settings.difficulty;
      status.setAttribute('role', 'status');
      status.classList.toggle('pending', active !== next);
      status.textContent = active === next ? 'Ghost gives you no firing solution.'
        : `${label(active)} is active. ${label(next)} applies on restart.`;
    }
    for (const n of this.menu.querySelectorAll<HTMLInputElement>('input')) {
      const v = this.settings[n.name as keyof Settings];
      if (n.type === 'radio') n.checked = n.value === v;
      else if (n.type === 'checkbox') n.checked = v === true;
      else { n.value = String(v); this.paintSlider(n); }
    }
  }

  private paintSlider(n: HTMLInputElement): void {
    const text = S.settingText(n.dataset.unit ?? '', Number(n.value));
    n.style.setProperty('--p', String((Number(n.value) - Number(n.min)) / (Number(n.max) - Number(n.min))));
    n.setAttribute('aria-valuetext', text);
    if (n.nextElementSibling) n.nextElementSibling.textContent = text;
  }

  private onInput(e: Event): void {
    const n = e.target;
    if (!(n instanceof HTMLInputElement) || !(n.name in this.settings)) return;
    const value = n.type === 'checkbox' ? n.checked : n.type === 'range' ? Number(n.value) : n.value;
    if (n.type === 'range') this.paintSlider(n);
    const patch = { [n.name]: value } as Partial<Settings>;
    Object.assign(this.settings, patch);
    this.root.dataset.pointer = this.settings.pointer;
    this.hudView.showFps = this.settings.showFps;
    this.actions.changeSettings(patch);
  }

  setSettings(settings: Settings): void {
    this.settings = { ...settings };
    this.hudView.showFps = settings.showFps;
    if (!this.root) return; // the game applies its settings once before mounting
    this.root.dataset.pointer = settings.pointer;
    this.fillSettings();
  }

  setProgress(progress: Progress): void {
    this.progress = progress;
    if (this.current === 'title' || this.current === 'missions') this.show(this.current);
  }

  /* ---- loading ---- */
  private setupLoading(): void {
    let i = Math.floor(Math.random() * S.TIPS.length);
    if (i === this.lastTip) i = (i + 1) % S.TIPS.length;
    this.lastTip = i;
    pick(this.menu, '.tip').textContent = S.TIPS[i];
    this.loadBar = pick(this.menu, '.load-bar');
    this.loadLabel = pick(this.menu, '.load-label');
    this.loading(0, 'Loading');
  }

  loading(fraction: number, label: string): void {
    if (!this.loadBar || !this.loadLabel) return;
    const f = Math.min(1, Math.max(0, fraction));
    this.loadBar.setAttribute('aria-valuenow', String(Math.round(f * 100)));
    (this.loadBar.firstElementChild as HTMLElement).style.transform = `scaleX(${f})`;
    if (this.loadLabel.textContent !== label) this.loadLabel.textContent = label;
  }

  /* ---- in mission ---- */
  hud(state: Parameters<Ui['hud']>[0]): void {
    if (this.mission !== state.mission) this.mission = state.mission;
    this.hudView.update(state);
  }

  private watchDossier(): void {
    this.dossierSize.disconnect();
    this.intel.classList.remove('more-below');
    this.menu.classList.remove('more-below');
    const host = this.intelOpen ? this.intel : this.menu;
    const sheet = host.querySelector<HTMLElement>('.dossier');
    if (!sheet) return;
    this.dossierSize.observe(host);
    this.dossierSize.observe(sheet);
    for (const column of sheet.children) this.dossierSize.observe(column);
    this.updateScrollHint();
  }

  private updateScrollHint(): void {
    if (!this.intelOpen && this.current !== 'briefing') return;
    const host = this.intelOpen ? this.intel : this.menu;
    const sheet = host.querySelector<HTMLElement>('.dossier');
    if (!sheet) return;
    // In a narrow menu the whole screen scrolls, including its mission photo.
    const scroller = getComputedStyle(sheet).overflowY === 'visible' ? host : sheet;
    host.classList.toggle('more-below', scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 2);
  }

  private closeIntel(): void {
    const resume = this.resumeAfterIntel;
    this.resumeAfterIntel = false;
    this.toggleIntel(false);
    if (resume) this.actions.resume();
  }

  private toggleIntel(open: boolean): void {
    if (open === this.intelOpen || (open && !this.mission)) return;
    this.intelOpen = open;
    if (!open) this.showAim(-1);
    if (open && this.mission) {
      this.navigatingIntel = false;
      this.intelFrom = document.activeElement as HTMLElement | null;
      const log = this.current === 'pause' ? S.radioLog(this.transmissions) : '';
      this.intel.innerHTML = `<button class="intel-close" data-act="close-intel" aria-label="Close briefing"><kbd>Esc</kbd>${this.resumeAfterIntel ? 'Resume' : 'Close'}</button>${log}${S.dossier(this.mission)}`;
    }
    this.intel.inert = !open;
    this.menu.inert = open;
    this.root.classList.toggle('intel-open', open);
    this.watchDossier();
    if (open) pick(this.intel, '.sheet').focus({ preventScroll: true });
    else {
      this.hudView.recallObjective();
      if (this.intelFrom && this.menu.contains(this.intelFrom)) this.intelFrom.focus({ preventScroll: true });
      this.intelFrom = null;
    }
  }

  /** The aiming hint lies on top of the briefing, before a mission or while it is paused. -1 closes it. */
  private showAim(view: number): void {
    const m = this.mission;
    if (view === this.aimView || (view >= 0 && !m?.aim[view])) return;
    const wasOpen = this.aimView >= 0;
    this.aimView = view;
    const open = view >= 0;
    if (open && m) {
      if (!wasOpen) this.aimFrom = document.activeElement as HTMLElement | null;
      this.aim.innerHTML = aimHint(m, view, this.current === 'pause' ? this.activeDifficulty ?? this.settings.difficulty : this.settings.difficulty);
    }
    this.aim.inert = !open;
    this.menu.inert = open || this.intelOpen;
    this.intel.inert = open || !this.intelOpen;
    this.root.classList.toggle('aim-open', open);
    if (open) this.aim.querySelector<HTMLElement>(`[data-view="${view}"], [data-act="close-aim"]`)?.focus({ preventScroll: true });
    else if (this.aimFrom?.isConnected) this.aimFrom.focus({ preventScroll: true });
  }

  subtitle(speaker: string, text: string, seconds: number, at?: number): void {
    if (!text) { this.clearSubtitle(); return; }
    if (at !== undefined) {
      this.transmissions.unshift({ speaker, text, at });
      if (this.transmissions.length > 4) this.transmissions.pop();
    }
    if (!this.settings.subtitles) return;
    clearTimeout(this.subTimer);
    const p = document.createElement('p');
    if (speaker) { const b = document.createElement('b'); b.textContent = speaker; p.append(b, ' '); }
    p.append(text);
    this.subs.replaceChildren(p);
    this.expireSubtitle(Math.max(0.5, seconds));
  }
  private expireSubtitle(seconds: number): void {
    this.subLeft = 0;
    this.subEnd = performance.now() / 1000 + seconds;
    this.subTimer = window.setTimeout(() => this.clearSubtitle(), seconds * 1000);
  }
  private clearSubtitle(): void { clearTimeout(this.subTimer); this.subEnd = this.subLeft = 0; this.subs.replaceChildren(); }

  toast(text: string, tone: 'neutral' | 'good' | 'bad' = 'neutral'): void {
    const t = document.createElement('p');
    t.className = tone; t.textContent = text;
    this.toasts.append(t);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild?.remove();
    window.setTimeout(() => t.classList.add('out'), 3000);
    window.setTimeout(() => t.remove(), 3400);
  }

  hitMarker(...hit: Parameters<Ui['hitMarker']>): void { this.hudView.hit(...hit); }

  killCam(data: Parameters<Ui['killCam']>[0]): void {
    if (this.current !== 'hud') data = null; // the game may still be running the shot behind the debrief
    this.cam.set(data);
    this.root.classList.toggle('in-killcam', data !== null);
  }

  fade(to: number, seconds: number): Promise<void> {
    clearTimeout(this.fadeTimer);
    this.fadeDone?.();
    this.black.style.transitionDuration = `${seconds}s`;
    void this.black.offsetWidth;
    this.black.style.opacity = String(to);
    return new Promise((done) => {
      const finish = (): void => { this.fadeDone = null; done(); };
      this.fadeDone = finish;
      this.fadeTimer = window.setTimeout(finish, seconds * 1000);
    });
  }

  /* ---- debrief ---- */
  private countScore(): void {
    const n = this.menu.querySelector<HTMLElement>('[data-total]');
    if (!n || reducedMotion()) return;
    const total = Number(n.dataset.total);
    const start = performance.now() + 350;
    const tick = (now: number): void => {
      if (!n.isConnected) return;
      const t = Math.min(1, Math.max(0, (now - start) / 1300));
      n.textContent = Math.round(total * (1 - (1 - t) ** 3)).toLocaleString('en-US');
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}

export function createUi(): Ui { return new GameUi(); }
