import * as THREE from 'three';
import './patchShaders';
import { campaignStars, nextContract } from './campaign';
import { Effects } from './effects';
import { Environment } from './environment';
import { Input } from './input';
import { Pipeline } from './pipeline';
import { Session } from './session';
import { loadProgress, loadSettings, saveProgress, saveSettings } from './store';
import type { ActorSystem, AudioSystem, MissionDef, MissionResult, Progress, ScopeOverlay, Settings, Ui, UiActions, WeaponView } from './types';
import * as World from '../world';

export interface GameModules {
  ui: Ui;
  audio: AudioSystem;
  weapon: WeaponView | null;
  scope: ScopeOverlay | null;
  spotter: ScopeOverlay | null;
  createActors(hasFlag: (flag: string) => boolean, anisotropy: number): ActorSystem;
  missions: MissionDef[];
}

type Mode = 'menu' | 'loading' | 'play' | 'paused' | 'debrief';

export class Game implements UiActions {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.07, 9000);
  readonly pipeline: Pipeline;
  readonly environment: Environment;
  readonly effects = new Effects();
  readonly input: Input;
  readonly settings: Settings = loadSettings();
  readonly progress: Progress = loadProgress();
  session: Session | null = null;
  private building: Session | null = null;
  private killCamShown = false;
  mode: Mode = 'menu';
  fps = 60;
  /** Automation: overrides the camera after the session has updated it */
  freeCamera: { position: THREE.Vector3; target: THREE.Vector3; fov: number } | null = null;
  automated = false;
  private last = performance.now();
  private current: MissionDef | null = null;
  private loadToken = 0;
  private lightLevel = 1;
  private redraw = false;
  private readonly clockSpeed = { value: 1 };

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement, readonly m: GameModules) {
    this.pipeline = new Pipeline(canvas, this.scene, this.camera);
    this.environment = new Environment(this.pipeline.renderer, this.scene);
    this.input = new Input(canvas);
    this.pipeline.weapon = m.weapon;
    World.configureWorld({ renderer: this.pipeline.renderer, quality: this.settings.quality });
    this.applySettings();
    this.input.onLockLost = () => {
      if (this.mode === 'play' && !this.automated) this.pause();
    };
    canvas.addEventListener('click', () => {
      if (this.mode === 'play') void this.input.capture(true);
    });
    addEventListener('blur', () => { if (this.mode === 'play' && this.input.free) this.pause(); });
    addEventListener('pointerdown', () => void m.audio.resume());
    addEventListener('keydown', (e) => {
      void m.audio.resume();
      if (e.code === 'Escape' && this.mode === 'play' && !this.input.locked) this.pause();
      if (e.code === 'KeyP' && this.mode === 'play') this.pause();
      if (e.code !== 'Escape' && !e.repeat && this.mode === 'play') void this.input.capture(false);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'play' && !this.automated) this.pause();
    });
    this.progress.unlocked = m.missions.map((x) => x.id); // every contract is open from the start
    m.ui.mount(uiRoot, this, m.missions.filter((x) => x.index > 0), this.settings, this.progress);
    addEventListener('resize', () => (this.redraw = true));
    void m.weapon?.load();
    requestAnimationFrame(this.frame);
  }

  /* ---------------------------------------------------------------- */
  /* UI actions                                                        */
  /* ---------------------------------------------------------------- */
  startMission(id: string): void {
    const mission = this.m.missions.find((x) => x.id === id);
    if (mission) {
      void this.input.lock();
      void this.load(mission);
    }
  }

  retry(): void {
    if (this.current) this.startMission(this.current.id);
  }

  nextMission(): void {
    const next = this.next();
    if (!next) {
      this.quitToMenu();
      return;
    }
    this.startMission(next.id);
  }

  private next(): MissionDef | undefined {
    if (!this.current) return;
    const id = nextContract(this.current.id, this.progress);
    return this.m.missions.find((m) => m.id === id);
  }

  pause(): void {
    if (this.mode !== 'play') return;
    this.mode = 'paused';
    this.input.listen(false);
    this.input.reset();
    this.input.unlock();
    this.m.audio.setPaused(true);
    this.m.ui.show('pause', { mission: this.current ?? undefined });
  }

  resume(): void {
    if (this.mode !== 'paused') return;
    // Difficulty is baked into the mission. Honour a change made before the first click.
    if (this.m.ui.screen() === 'ready' && this.session?.difficulty !== this.settings.difficulty) return this.retry();
    if (this.automated) return this.enter();
    const token = this.loadToken;
    // Browsers do not hand over the pointer on Escape, and some never answer. Play goes on regardless: the next click or key gets it.
    void Promise.race([this.input.lock(), new Promise((r) => setTimeout(r, 400))]).then(() => {
      if (token !== this.loadToken || this.mode !== 'paused') return;
      this.enter();
      if (this.input.free) this.m.ui.toast('Click to capture the mouse');
    });
  }

  private enter(): void {
    this.mode = 'play';
    this.input.reset();
    this.input.listen(true);
    this.m.audio.setPaused(false);
    this.m.ui.show('hud', { mission: this.current ?? undefined });
  }

  quitToMenu(): void {
    this.loadToken++;
    this.teardown();
    this.mode = 'menu';
    this.input.listen(false);
    this.input.unlock();
    this.m.ui.show('missions');
  }

  changeSettings(patch: Partial<Settings>): void {
    const quality = this.settings.quality;
    Object.assign(this.settings, patch);
    saveSettings(this.settings);
    this.applySettings(quality !== this.settings.quality);
    if ((this.mode === 'paused' || this.mode === 'debrief') &&
        (patch.quality || patch.fov || patch.motionBlur !== undefined || patch.filmGrain !== undefined)) this.redraw = true;
  }

  private applySettings(qualityChanged = true): void {
    const s = this.settings;
    this.input.setTouchpad(s.pointer === 'touchpad');
    if (qualityChanged) {
      this.pipeline.setQuality(s.quality);
      this.m.weapon?.setQuality(s.quality);
      World.configureWorld({ renderer: this.pipeline.renderer, quality: s.quality });
      if (this.session) this.environment.setQuality(s.quality);
    }
    this.pipeline.motionBlur = s.motionBlur;
    this.pipeline.filmGrain = s.filmGrain;
    this.m.audio.setVolumes({ master: s.masterVolume, effects: s.effectsVolume, ambience: s.ambienceVolume, radio: s.radioVolume });
    this.m.ui.setSettings(s);
  }

  /* ---------------------------------------------------------------- */
  /* Mission lifecycle                                                 */
  /* ---------------------------------------------------------------- */
  async load(mission: MissionDef): Promise<void> {
    const token = ++this.loadToken;
    const { ui, audio, weapon } = this.m;
    this.teardown();
    this.mode = 'loading';
    this.current = mission;
    ui.show('loading', { mission });
    ui.loading(0.02, 'Preparing');
    const session = new Session(mission, {
      scene: this.scene, camera: this.camera, renderer: this.pipeline.renderer, environment: this.environment, effects: this.effects, audio, ui, weapon,
      input: this.input, settings: this.settings, createActors: (hasFlag) => this.m.createActors(hasFlag, Math.min(8, this.pipeline.renderer.capabilities.getMaxAnisotropy())), onEnd: (r) => this.finish(r),
    });
    this.building = session;
    try {
      const [sky] = await Promise.all([World.loadSky(mission.env.hdri as World.SkyKey), weapon?.load()]);
      if (token !== this.loadToken) return session.dispose();
      this.environment.apply(mission.env, sky, this.settings.quality);
      this.pipeline.applyEnv(mission.env);
      const e = mission.env;
      this.lightLevel = Math.min(1, (e.sun.intensity * Math.max(0.1, Math.sin((e.sun.elevationDeg * Math.PI) / 180)) + e.environmentIntensity) * e.exposure * 0.4);
      weapon?.setEnvironment(this.environment.environmentMap, e.environmentIntensity, this.environment.sunDirection, this.environment.sunColor, e.sun.intensity);
      weapon?.scene.environmentRotation.copy(this.scene.environmentRotation);
      this.effects.light.copy(this.environment.sunColor).multiplyScalar(e.sun.intensity * 0.22).addScalar(e.environmentIntensity * 0.35);
      ui.loading(0.12, 'Building the area');
      await session.build((f, label) => token === this.loadToken && ui.loading(0.12 + f * 0.82, label));
      if (token !== this.loadToken) return session.dispose();
      this.session = session;
      this.building = null;
      this.pipeline.resize();
      // A few hidden frames settle shaders, LODs and shadows before the first visible one.
      ui.loading(0.97, 'Settling in');
      await this.warmUp(session);
      if (token !== this.loadToken) return;
      ui.loading(1, 'Ready');
    } catch (error) {
      console.error(error);
      if (token === this.loadToken) {
        ui.toast('The mission could not be loaded. Check your connection and try again.', 'bad');
        this.quitToMenu();
      }
      return;
    }
    audio.setListener(this.camera);
    if (this.automated || this.input.locked) return this.enter();
    // First visit, or pointer lock was lost while loading. Keep the last warm-up frame
    // in the hide and wait for a gesture without spending any of the player's time.
    this.mode = 'paused';
    this.input.listen(false);
    this.input.reset();
    audio.setPaused(true);
    ui.show('ready', { mission });
  }

  /** Draw every kind of frame once behind the loading screen, so that nothing compiles when the player first aims or fires. */
  private async warmUp(session: Session): Promise<void> {
    const p = session.player.state;
    const breathe = () => new Promise((r) => setTimeout(r, 0));
    const lens = { distance: 1, range: 1, bokeh: 2 };
    const cool = this.effects.warm(this.camera, this.scene);
    for (const view of ['hip', 'scope', 'spotter', 'kill', 'hip'] as const) {
      const close = view === 'kill' ? session.rehearse(this.camera) : null;
      p.usingSpotter = view === 'spotter';
      p.aimBlend = view === 'scope' || view === 'spotter' ? 1 : 0;
      this.warmLens = view === 'kill' ? lens : null;
      this.step(1 / 60, true);
      close?.();
      await breathe();
    }
    cool();
    p.usingSpotter = false;
    p.aimBlend = 0;
    this.step(1 / 60, true); // what the ready screen shows
    session.time = 0;
  }

  private warmLens: { distance: number; range: number; bokeh: number } | null = null;

  private teardown(): void {
    const session = this.session ?? this.building;
    if (!session) return;
    const won = this.session?.confirmed();
    if (won) this.record(won);
    // Collect first: modules detach their own objects when they are disposed.
    const roots = this.scene.children.filter((o) => o !== this.effects.root);
    const meshes: THREE.Mesh[] = [], materials: THREE.Material[] = [];
    for (const root of roots) root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
      if ((o as THREE.Mesh).isMesh || (o as THREE.Sprite).isSprite) materials.push(...[(o as THREE.Mesh).material].flat());
    });
    session.dispose();
    this.session = this.building = null;
    this.environment.dispose();
    World.disposeWorld();
    for (const mesh of meshes) {
      mesh.geometry.dispose(); // re-uploaded on demand if a cache still holds it
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) (mesh as THREE.InstancedMesh).dispose();
    }
    for (const material of materials) {
      for (const value of Object.values(material)) if ((value as THREE.CanvasTexture | null)?.isCanvasTexture) (value as THREE.CanvasTexture).dispose();
    }
    for (const root of roots) this.scene.remove(root);
    this.scene.fog = null;
    this.m.audio.timeScale(1);
    this.m.audio.focus(0);
    this.m.audio.setPaused(false);
    this.m.audio.stopAll();
    this.pipeline.desaturate = 0;
  }

  private finish(result: MissionResult): void {
    this.mode = 'debrief';
    // Keep the last picture under the report even if a simulation-only step ended the mission.
    this.redraw = true;
    this.input.listen(false);
    this.input.reset();
    this.input.unlock();
    const previousBest = this.progress.completed[result.missionId]?.bestScore;
    if (result.success) this.record(result);
    this.m.ui.killCam(null);
    this.m.ui.show('debrief', {
      mission: this.current ?? undefined, result, hasNext: result.success && this.next() !== undefined, previousBest,
      campaignStars: result.success && this.current?.index ? campaignStars(this.progress) : undefined,
    });
  }

  private record(result: MissionResult): void {
    const best = this.progress.completed[result.missionId];
    const longest = Math.max(...result.shots.filter((s) => s.outcome === 'target').map((s) => s.range), 0);
    this.progress.completed[result.missionId] = {
      rating: Math.max(best?.rating ?? 0, result.rating), bestScore: Math.max(best?.bestScore ?? 0, result.score),
      bestTime: Math.min(best?.bestTime ?? Infinity, result.time), longestShot: Math.max(best?.longestShot ?? 0, longest),
    };
    saveProgress(this.progress);
    this.m.ui.setProgress(this.progress);
  }

  /* ---------------------------------------------------------------- */
  /* Loop                                                              */
  /* ---------------------------------------------------------------- */
  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    // Let slow displays keep real time down to 10 fps. After a longer stall,
    // discard the excess instead of advancing an entire shot in one picture.
    const dt = Math.min(0.1, Math.max(0.0001, (now - this.last) / 1000));
    this.last = now;
    this.fps += (1 / dt - this.fps) * 0.06;
    if (!this.session || this.mode === 'loading') return;
    if (this.mode === 'play') {
      // Before drawing: a new resolution clears the canvas, which would otherwise show as a black frame.
      if (!this.automated) this.pipeline.adapt(dt);
      this.step(dt * this.clockSpeed.value, true);
    } else if (this.redraw) this.step(0, true);
    this.input.endFrame();
  };

  step(dt: number, draw: boolean): void {
    const s = this.session!;
    const { audio, ui, weapon } = this.m;
    const p = s.player.state;
    // At 15 fps take four ordinary ticks but draw once. The input delta, wheel
    // and key edges belong to the first tick. Held keys span the whole frame.
    const ticks = Math.max(1, Math.min(6, Math.round(dt * 60)));
    const h = dt / ticks;
    let scaled = 0;
    for (let i = 0; i < ticks; i++) {
      if (i === 1) this.input.endFrame();
      s.update(h, this.mode === 'play');
      scaled += h * s.timeScale;
      weapon?.update(h, p, s.rifle.state);
    }
    const kill = s.inKillCam;
    if (this.freeCamera) {
      const f = this.freeCamera;
      this.camera.position.copy(f.position);
      this.camera.lookAt(f.target);
      this.camera.fov = f.fov;
      this.camera.near = 0.1;
      this.camera.updateProjectionMatrix();
      this.environment.focus(f.target, Math.max(10, f.position.distanceTo(f.target) * Math.tan((f.fov * Math.PI) / 360) * 1.6));
    }
    this.camera.updateMatrixWorld();
    World.updateWorld(scaled, s.time, this.camera, s.wind);
    this.environment.update(dt);
    audio.timeScale(s.killCam ? Math.max(0.12, s.timeScale) : 1);
    audio.focus(p.holdingBreath && !s.killCam ? 0.75 : 0);
    audio.setListener(this.camera);
    audio.update(dt);
    this.pipeline.desaturate = kill ? 0.18 : 0;
    if (kill && s.killCam && this.mode === 'play') {
      const shots = s.killCamInfo();
      ui.killCam(shots);
      this.killCamShown = true;
    } else if (this.mode === 'play') ui.hud(s.hud(this.fps));
    if (!kill && this.killCamShown) {
      ui.killCam(null);
      this.killCamShown = false;
    }
    if (!draw) return;
    this.redraw = false;
    this.pipeline.optics.capture = p.aimBlend < 0.35 && !kill && !this.freeCamera;
    const overlay = kill || this.freeCamera ? null : s.optical ? (p.usingSpotter ? this.m.spotter : this.m.scope) : null;
    this.pipeline.render(dt, {
      showWeapon: !kill && !this.freeCamera && !s.optical && !p.usingSpotter && this.mode !== 'debrief',
      overlay, time: s.time, player: p, rifle: s.rifle.state, mirage: s.mission.env.mirage, wind: s.wind, light: this.lightLevel,
      blur: this.mode === 'debrief' || s.optical ? 0 : kill ? 0.7 : 0.45, blurClear: kill ? 1.2 : 0, lens: kill ? s.killCam!.lens : this.warmLens,
    });
  }

  /* ---------------------------------------------------------------- */
  /* Automation, used by tools/ and by level design screenshots        */
  /* ---------------------------------------------------------------- */
  readonly debug = {
    start: async (id: string): Promise<string> => {
      this.automated = true;
      this.input.virtual = true;
      const mission = this.m.missions.find((x) => x.id === id);
      if (!mission) return `unknown mission ${id}`;
      await this.load(mission);
      return this.mode;
    },
    look: (bearing: number, pitch = 0): void => this.session?.lookBearing(bearing, pitch),
    aimAt: (id?: string, zone: 'head' | 'chest' = 'chest'): void => {
      const a = this.session?.actors.get(id ?? this.session.runtime.targetId);
      if (a) this.session!.lookAt(a.zonePosition(zone, new THREE.Vector3()));
    },
    scope: (magnification?: number): void => {
      const s = this.session!;
      s.player.state.usingSpotter = false;
      if (magnification === undefined) this.input.set('Mouse2', false);
      else {
        this.input.set('Mouse2', true);
        s.player.forceZoom(magnification);
      }
    },
    spotter: (): void => void this.input.set('KeyB', true),
    key: (code: string, down = true): void => this.input.set(code, down),
    stance: (s: 'stand' | 'crouch' | 'prone'): void => this.session?.player.setStance(s),
    /** Fast-forward the simulation without drawing */
    skip: (seconds: number): void => {
      for (let t = 0; t < seconds && this.session && this.mode === 'play'; t += 1 / 30) this.step(1 / 30, false);
    },
    speed: (v: number): void => void (this.clockSpeed.value = v),
    /** Perfect shot on the target (or another actor), returns the solution. `zone` may be a limb: "R_Hand", "L_Calf" ... */
    autoShot: (zone: string = 'chest', id?: string): unknown => {
      const s = this.session!;
      const a = s.actors.get(id ?? s.runtime.targetId);
      if (!a) return 'no actor';
      s.player.state.aimBlend = 1;
      const limb = (a as unknown as { capsules?: { bone?: string; a: THREE.Vector3; b: THREE.Vector3 }[] }).capsules?.find((c) => c.bone === zone);
      if (limb) a.zonePosition('chest', new THREE.Vector3()); // brings the capsules up to date
      const solution = s.perfectAim(a, limb ? limb.a.clone().lerp(limb.b, 0.5) : (zone as 'head' | 'chest'));
      s.fire();
      return solution;
    },
    free: (position: [number, number, number] | null, target: [number, number, number] = [0, 0, 0], fov = 50): void => {
      this.freeCamera = position ? { position: new THREE.Vector3(...position), target: new THREE.Vector3(...target), fov } : null;
    },
    /** Free camera looking at an actor from `distance` metres at a compass bearing */
    portrait: (id?: string, distance = 3, bearing = 180, height = 1.4): void => {
      const a = this.session!.actors.get(id ?? this.session!.runtime.targetId)!;
      const b = (bearing * Math.PI) / 180;
      const p = a.position;
      this.freeCamera = { position: new THREE.Vector3(p.x + Math.sin(b) * distance, p.y + height, p.z - Math.cos(b) * distance), target: new THREE.Vector3(p.x, p.y + 1.05, p.z), fov: 40 };
    },
    info: (): unknown => {
      const s = this.session;
      const i = this.pipeline.renderer.info;
      return {
        mode: this.mode, fps: Math.round(this.fps), calls: i.render.calls, triangles: i.render.triangles, textures: i.memory.textures, geometries: i.memory.geometries, time: s?.time,
        actors: s?.actors.all().map((a) => ({ id: a.id, role: a.spec.role, alive: a.alive, at: a.position.toArray().map((v) => +v.toFixed(1)), range: Math.round(a.position.distanceTo(s.player.state.eye)) })),
      };
    },
    /** Is there a clear line from the shooter's eye to this actor? */
    clear: (id?: string): unknown => {
      const s = this.session!;
      const a = s.actors.get(id ?? s.runtime.targetId)!;
      return (['head', 'chest'] as const).map((z) => {
        const hit = s.collision.raycast(s.player.state.eye, a.zonePosition(z, new THREE.Vector3()));
        return { zone: z, blockedBy: hit ? `${hit.object.name || hit.object.type} (${hit.surface}) at ${hit.distance.toFixed(1)} m${hit.breakable ? ', breakable' : ''}` : null };
      });
    },
    /** GPU-synchronised frame time in ms */
    bench: (frames = 40): number => {
      const gl = this.pipeline.renderer.getContext();
      const px = new Uint8Array(4);
      const sync = () => {
        this.pipeline.renderer.setRenderTarget(null);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      };
      for (let i = 0; i < 3; i++) this.step(1 / 60, true);
      sync();
      const t = performance.now();
      for (let i = 0; i < frames; i++) this.step(1 / 60, true);
      sync();
      return +((performance.now() - t) / frames).toFixed(2);
    },
  };
}
