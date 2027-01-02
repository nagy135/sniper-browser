/**
 * Shared contract between every module. Units: metres, seconds, radians unless the name says otherwise.
 * World axes: +Y up. Each mission puts the shooter near the origin looking roughly towards -Z (north).
 * Compass bearings: 0 = -Z (north), 90 = +X (east), clockwise. Wind direction is where the wind blows TO.
 */
import type * as THREE from 'three';
import type { Solid } from './solid';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type Difficulty = 'recruit' | 'marksman' | 'ghost';
export type Stance = 'stand' | 'crouch' | 'prone';

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */
export interface Settings {
  quality: Quality;
  difficulty: Difficulty;
  /** Touchpad: scope and lean toggle, Space fires, two fingers zoom. Mouse handling does not change. */
  pointer: 'mouse' | 'touchpad';
  sensitivity: number; // mouse, 0.1 – 3, 1 = default
  touchpadSensitivity: number;
  scopedSensitivity: number; // multiplier while scoped
  invertY: boolean;
  fov: number; // unscoped vertical FOV in degrees
  masterVolume: number; // 0–1
  effectsVolume: number;
  ambienceVolume: number;
  radioVolume: number;
  holdToAim: boolean; // false = toggle scope with RMB
  toggleCrouch: boolean;
  subtitles: boolean;
  motionBlur: boolean;
  filmGrain: boolean;
  killCam: boolean;
  blood: boolean;
  showFps: boolean;
}

/* ------------------------------------------------------------------ */
/* Environment                                                         */
/* ------------------------------------------------------------------ */
export interface EnvConfig {
  /** File name without extension in /assets/hdri */
  hdri: string;
  hdriRotationDeg: number;
  /** IBL strength */
  environmentIntensity: number;
  /** Visible sky strength */
  backgroundIntensity: number;
  sun: { azimuthDeg: number; elevationDeg: number; color: string; intensity: number };
  /** Exponential height fog with sun in-scatter, patched into every material that includes the fog chunks. */
  fog: { color: string; sunColor: string; density: number; heightFalloff: number; baseHeight: number; skyBlend: number };
  exposure: number;
  grade: {
    contrast: number; // 1 = neutral
    saturation: number; // 1 = neutral
    temperature: number; // -1 cold … 1 warm
    shadowsTint: string; // '#808080' = neutral
    highlightsTint: string; // '#808080' = neutral
    vignette: number; // 0–1
    grain: number; // 0–1
  };
  bloom: { strength: number; threshold: number; radius: number };
  /** Heat shimmer seen through the scope, 0–1 */
  mirage: number;
  weather: { rain?: number; snow?: number; dust?: number; lightning?: boolean };
  air: { temperatureC: number; pressureHpa: number; humidity: number };
}

export interface WindConfig {
  /** Bearing the wind blows towards, compass degrees */
  bearingDeg: number;
  speed: number; // m/s
  gust: number; // additional m/s at peak
  gustPeriod: number; // seconds
}

/* ------------------------------------------------------------------ */
/* Player + rifle state (owned by core, read by weapon/ui/audio)       */
/* ------------------------------------------------------------------ */
export type RiflePhase = 'ready' | 'recoil' | 'bolt' | 'reload' | 'empty' | 'lowered';

export interface PlayerState {
  eye: THREE.Vector3;
  velocity: THREE.Vector3;
  yaw: number; // radians, 0 looks along -Z, positive turns left (three.js convention)
  pitch: number;
  stance: Stance;
  /** 0 = standing, 1 = crouched, 2 = prone; smoothed */
  stanceBlend: number;
  lean: number; // -1 … 1
  moving: number; // 0–1 smoothed movement amount
  aiming: boolean;
  /** 0 = hip, 1 = eye behind the scope; smoothed. Viewmodel hides and scope overlay shows near 1. */
  aimBlend: number;
  magnification: number; // current scope magnification
  /** True angular size of the screen height while scoped, radians */
  scopedFov: number;
  breath: number; // 1 = full, 0 = out
  holdingBreath: boolean;
  winded: boolean;
  heartRate: number; // bpm
  heartPhase: number; // 0–1, beat at 0
  breathPhase: number; // 0–1
  /** Sway offset currently applied to the aim, radians */
  sway: { x: number; y: number };
  rested: boolean; // rifle supported (bipod/prone/ledge)
  /** Last rangefinder reading; `actor` is the person hit or within 1.5 m of the beam */
  ranged: { distance: number; actor: string | null; time: number } | null;
  usingSpotter: boolean; // looking through the binocular/rangefinder instead of the rifle
}

export interface RifleState {
  phase: RiflePhase;
  /** 0–1 progress in the current phase */
  phaseT: number;
  phaseDuration: number;
  rounds: number; // in magazine + chamber
  magazineSize: number;
  chambered: boolean;
  reserve: number;
  /** Turret positions in mils */
  elevationMil: number;
  windageMil: number;
  /** Range at which 0 mil elevation is zeroed */
  zeroRange: number;
  shotsFired: number;
  /** seconds since last shot, large when none */
  sinceShot: number;
}

export interface RangeReading {
  distance: number;
  /** degrees, positive = uphill */
  inclineDeg: number;
  bearingDeg: number;
  label?: string;
  at: number; // mission time
}

/* ------------------------------------------------------------------ */
/* Actors                                                              */
/* ------------------------------------------------------------------ */
export type ActorRole = 'target' | 'civilian' | 'guard';
export type BodyZone = 'head' | 'neck' | 'chest' | 'abdomen' | 'pelvis' | 'arm' | 'leg';

export type ActorStep =
  | { do: 'walk' | 'run'; to: [number, number] | [number, number, number]; speed?: number }
  /** Play a looping clip in place. `face` is a compass bearing. */
  | { do: 'play'; clip: string; seconds: number; face?: number }
  | { do: 'face'; bearing: number }
  | { do: 'teleport'; to: [number, number, number]; face?: number }
  | { do: 'hide' | 'show' }
  | { do: 'emit'; event: string }
  /** Continue only when a flag has been set on the mission */
  | { do: 'waitFlag'; flag: string; clip?: string };

export interface ActorSpec {
  id: string;
  model: string; // key in the character catalogue (src/actors/catalogue.ts)
  role: ActorRole;
  position: [number, number, number];
  face: number; // compass bearing
  script: ActorStep[];
  /** Furniture the body and detached limbs can land on. */
  solids?: Solid[];
  loop?: boolean; // default true: restart the script when it ends
  /** What the actor does when alarmed. Default: civilians cower/run, guards ready weapons, target runs `escape`. */
  escape?: ActorStep[];
  /** Held prop: 'phone' | 'briefcase' | 'cup' | 'rifle' | 'clipboard' | 'umbrella' | 'cigarette' … */
  prop?: string;
  /** Per-instance clothing tint / accessory switches supported by the catalogue entry */
  tint?: string;
  accessories?: string[]; // e.g. 'hat', 'glasses', 'beanie', 'scarf-red', 'hardhat-white'
  scale?: number;
}

export interface ActorHit {
  side?: 'L' | 'R';
  /** Bone of the arm or leg the round met first, such as "L_Hand". With a zone on the trunk it went on into the body. */
  bone?: string;
  /** Where such a round entered the trunk */
  inner?: THREE.Vector3;
  actorId: string;
  role: ActorRole;
  zone: BodyZone;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number; // along the ray segment
}

/** Implemented by src/actors, consumed by core and missions. */
export interface Actor {
  readonly id: string;
  readonly spec: ActorSpec;
  readonly object: THREE.Object3D;
  readonly dropped: THREE.Group;
  /** Passenger motion is supplied by the deck, including after the hit. */
  carrier?: THREE.Object3D;
  /** Apply the deck's world rotation followed by its translation. */
  carry(by: THREE.Vector3, walls?: THREE.Plane[], turn?: THREE.Quaternion): void;
  readonly position: THREE.Vector3; // feet
  readonly velocity: THREE.Vector3;
  alive: boolean;
  alarmed: boolean;
  visible: boolean;
  /** World position of a body zone centre (head for the spotter, chest for lead prediction) */
  zonePosition(zone: BodyZone, out: THREE.Vector3): THREE.Vector3;
  setScript(steps: ActorStep[], loop?: boolean): void;
  alarm(source: THREE.Vector3): void;
  /** A hit in the arm: the animation goes on around it. `lasting`: the wound will kill, the other hand stays on it. */
  flinch(hit: ActorHit, impulse: THREE.Vector3, lasting?: boolean): void;
  /** Tears the limb off where the round struck it. False when there is nothing to tear. Call before `flinch` or `kill`. */
  sever(hit: ActorHit, impulse: THREE.Vector3, walls?: THREE.Plane[]): boolean;
  /** The end of the last torn limb on the body, and the direction it points in */
  stump(at: THREE.Vector3, direction: THREE.Vector3): boolean;
  /** Stains the clothes and skin where a round went in and came out, and tears the trunk open there. Call before `kill`. */
  bleed(entry: THREE.Vector3, exit: THREE.Vector3, zone: BodyZone): void;
  /** `walls`: upright surfaces nearby that the falling body must stay in front of */
  kill(hit: ActorHit, impulse: THREE.Vector3, walls?: THREE.Plane[], blood?: boolean): void;
  /** Blood on an upright surface behind a head shot, after `delay` seconds */
  splash(point: THREE.Vector3, normal: THREE.Vector3, size: number, delay: number): void;
  /** Shows the wound as it is this many seconds after the hit, closed when negative. For the replay. */
  showWound(since: number): void;
  /** The body and everything it dropped lie still */
  readonly settled: boolean;
}

export interface ActorSystem {
  readonly root: THREE.Group;
  spawn(spec: ActorSpec): Promise<Actor>;
  get(id: string): Actor | undefined;
  all(): Actor[];
  /** Nearest hit along the segment. Uses per-bone capsules, not triangle meshes. */
  raycast(from: THREE.Vector3, to: THREE.Vector3): ActorHit | null;
  update(dt: number, camera: THREE.Camera): void;
  onEvent(cb: (actor: Actor, event: string) => void): void;
  /** Ground height lookup supplied by the mission/world */
  setGround(fn: (x: number, z: number, y?: number) => number): void;
  dispose(): void;
}

/* ------------------------------------------------------------------ */
/* World                                                               */
/* ------------------------------------------------------------------ */
export type SurfaceKind =
  | 'dirt' | 'grass' | 'sand' | 'snow' | 'rock' | 'concrete' | 'metal' | 'wood' | 'glass' | 'water' | 'brick' | 'plaster' | 'foliage' | 'fabric';

/** Set on mesh.userData.surface so bullet impacts know what they hit. Default 'concrete'. */
export interface SurfaceUserData {
  surface?: SurfaceKind;
  /** false = bullets pass through (grass, leaves, particles) */
  bulletproof?: boolean;
  /** Glass: bullet breaks it and continues with a deflection */
  breakable?: boolean;
}

export interface WorldHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
  surface: SurfaceKind;
  object: THREE.Object3D;
  breakable: boolean;
}

/* ------------------------------------------------------------------ */
/* Missions                                                            */
/* ------------------------------------------------------------------ */
export interface IntelItem {
  label: string;
  value: string;
}

export interface MissionBrief {
  /** Two or three short paragraphs, no filler */
  situation: string[];
  target: { name: string; alias?: string; description: string; tells: string[] };
  intel: IntelItem[];
  objectives: string[];
  hints: string[];
}

/** A moment the briefing explains with a picture through the scope (tools/aim.mjs takes the pictures). */
export interface AimMoment {
  /** Shown in the briefing when there is more than one */
  label: string;
  /** From the shooter to the target's chest */
  range: number;
  inclineDeg: number;
  bearingDeg: number;
  /** Speed across the view in m/s, positive to the right */
  across?: number;
  /** Mission time of the picture, seconds */
  at: number;
}

export interface ShooterConfig {
  position: [number, number, number]; // ground position
  yawDeg: number; // compass bearing the player starts looking at
  pitchDeg?: number;
  stance: Stance;
  /** Player may move only inside these areas (XZ polygons, metres). */
  area: [number, number][];
  zeroRange: number;
  magazine: number;
  reserve: number;
  minMagnification: number;
  maxMagnification: number;
}

export interface MissionDef {
  id: string; // 'm01'
  index: number; // 1-based, 0 keeps it out of the mission list
  /** Free shooting: nobody reacts, nothing ends the session */
  practice?: boolean;
  codename: string; // 'First Light'
  location: string; // fictional place
  localTime: string; // '05:42'
  rangeLabel: string; // '220 m'
  weatherLabel: string; // 'Clear, 2 m/s'
  /** One-line pitch for the mission card */
  pitch: string;
  /** Thumbnail in /assets/ui/<id>.webp */
  thumbnail?: string;
  /** What makes this mission different */
  twist: string;
  brief: MissionBrief;
  env: EnvConfig;
  wind: WindConfig;
  shooter: ShooterConfig;
  aim: AimMoment[];
  /** Seconds until the opportunity is gone; undefined = no limit */
  timeLimit?: number;
  /** Seconds the player has after an alarm before the target escapes, used if the target has no escape script */
  escapeSeconds?: number;
  build(ctx: MissionContext): Promise<MissionRuntime>;
}

/** What core hands to a mission. */
export interface MissionContext {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  quality: Quality;
  difficulty: Difficulty;
  actors: ActorSystem;
  audio: AudioSystem;
  /** Add a static object: added to the scene, included in bullet collision (BVH) and in the static shadow map. */
  addStatic(object: THREE.Object3D, options?: { collide?: boolean; shadow?: boolean }): void;
  /** Add a moving object: collision raycasts its current world matrix. */
  addDynamic(object: THREE.Object3D, options?: { collide?: boolean; shadow?: boolean }): void;
  /** Ground height function used by player, actors and scatter. */
  setGround(fn: (x: number, z: number, y?: number) => number): void;
  windAt(position: THREE.Vector3, time: number, out: THREE.Vector3): THREE.Vector3;
  /** Spotter radio line: subtitle + squelch */
  say(speaker: string, text: string, options?: { delay?: number; seconds?: number; id?: string }): void;
  setObjective(text: string): void;
  flag(name: string): void;
  hasFlag(name: string): boolean;
  onFlag(name: string, cb: () => void): void;
  progress(fraction: number, label: string): void;
  /** End the mission from script (e.g. target left). */
  fail(reason: string): void;
  /** The player aims with a touchpad: name its gestures in instructions */
  readonly touchpad: boolean;
  /** Live player state (read only): stance, movement, eye position. For patrols that may notice the player. */
  readonly player: Readonly<PlayerState>;
  /** Everyone reacts, the target runs its escape */
  alarm(source?: THREE.Vector3): void;
  /** 0–1 "someone is about to notice you"; above 0 the HUD shows it, the mission decides when to call alarm() */
  suspicion(level: number): void;
  /** Lightning burst lighting sky and scene, 0–1 */
  flash(level: number): void;
  /** Echo character of the shot */
  setReverb(kind: 'open' | 'urban' | 'valley' | 'indoor'): void;
}

export interface ShotEvent {
  origin: THREE.Vector3;
  direction: THREE.Vector3;
  time: number;
  /** 0–1: how well ambient noise masked the shot. Core asks the mission via `noiseMask`. */
  masked: number;
}

export interface MissionRuntime {
  targetId: string;
  update(dt: number, time: number): void;
  /** 0 = shot is clearly heard, 1 = fully masked (thunder, train, horn …) */
  noiseMask?(time: number): number;
  onShot?(shot: ShotEvent): void;
  onImpact?(point: THREE.Vector3, surface: SurfaceKind): void;
  /** Practice only: somebody was hit */
  onHit?(actor: Actor, fatal: boolean): void;
  /** Practice only: the player wants everybody back in place */
  reset?(): void;
  onAlarm?(source: THREE.Vector3): void;
  /** Extra lines for the debrief */
  debrief?(): { label: string; value: string }[];
  dispose?(): void;
}

/* ------------------------------------------------------------------ */
/* Results                                                             */
/* ------------------------------------------------------------------ */
export interface ShotRecord {
  range: number;
  flightTime: number;
  impactVelocity: number;
  drop: number; // metres of bullet drop relative to the bore line
  windDrift: number; // metres
  magnification: number;
  stance: Stance;
  heldBreath: boolean;
  heartRate: number;
  /** Impact height relative to the point of aim, metres */
  high: number;
  /** Where a missed round went, in words */
  miss?: string;
  zone?: BodyZone;
  /** The limb it tore off, in words */
  severed?: string;
  /** It ended the contract, at once or by loss of blood. Hits in the trunk always do. */
  fatal?: boolean;
  outcome: 'target' | 'civilian' | 'guard' | 'miss';
}

export interface MissionResult {
  missionId: string;
  success: boolean;
  reason: string;
  time: number;
  /** Includes rounds still airborne when the result was confirmed. */
  shotsFired: number;
  shots: ShotRecord[];
  detected: boolean;
  rating: 0 | 1 | 2 | 3; // stars
  score: number;
  breakdown: { label: string; value: string; points: number }[];
  extra: { label: string; value: string }[];
}

/* ------------------------------------------------------------------ */
/* Audio                                                               */
/* ------------------------------------------------------------------ */
export type OneShot =
  | 'shot' | 'shot-suppressed' | 'bolt-open' | 'bolt-close' | 'bolt-cycle' | 'reload' | 'dry-fire' | 'casing' | 'turret-click' | 'zoom'
  | 'scope-in' | 'scope-out' | 'breath-in' | 'breath-out' | 'breath-gasp' | 'heartbeat' | 'cloth' | 'footstep' | 'crawl' | 'range-beep'
  | 'radio-open' | 'radio-close' | 'impact' | 'glass-break' | 'bullet-crack' | 'bullet-fly' | 'body-fall' | 'thunder' | 'ship-horn' | 'dog-bark'
  | 'flesh-hit' | 'limb-torn' | 'gore-drop'
  | 'alarm' | 'crowd-panic' | 'ui-hover' | 'ui-click' | 'ui-confirm' | 'ui-back' | 'success' | 'fail';

export interface AmbienceConfig {
  wind?: number;
  rain?: number;
  birds?: number;
  crickets?: number;
  city?: number;
  crowd?: number;
  water?: number;
  industrial?: number;
  music?: number; // low tension drone
}

export interface AudioSystem {
  resume(): Promise<void>;
  setVolumes(v: { master: number; effects: number; ambience: number; radio: number }): void;
  /** Positioned sounds arrive late by distance / speed of sound on their own */
  play(name: OneShot, options?: { position?: THREE.Vector3; volume?: number; rate?: number; delay?: number; surface?: SurfaceKind; reverb?: 'open' | 'urban' | 'valley' | 'indoor' }): void;
  /** Cancel delayed sounds and fade out any already playing. */
  stop(...names: OneShot[]): void;
  ambience(config: AmbienceConfig, fadeSeconds?: number): void;
  /** Looping positional source; returns a handle */
  loop(name: 'engine' | 'generator' | 'train' | 'music-party' | 'crane' | 'boat' | 'helicopter' | 'machinery', options?: { position?: THREE.Vector3; volume?: number; refDistance?: number }): { move(p: THREE.Vector3): void; volume(v: number): void; stop(): void };
  /** Muffle the world while the breath is held (0–1) and slow it down in the kill cam */
  focus(amount: number): void;
  timeScale(scale: number): void;
  setListener(camera: THREE.Camera): void;
  /** Default reverb of the place */
  setSpace(space: 'open' | 'urban' | 'valley' | 'indoor'): void;
  /** Silence the world while menus stay audible */
  setPaused(paused: boolean): void;
  /** Fade out everything when a mission ends */
  stopAll(fadeSeconds?: number): void;
  update(dt: number): void;
}

/* ------------------------------------------------------------------ */
/* Weapon rendering                                                    */
/* ------------------------------------------------------------------ */
export interface WeaponView {
  /** Rendered after the world with cleared depth, before post-processing. */
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  load(): Promise<void>;
  setEnvironment(env: THREE.Texture | null, intensity: number, sunDir: THREE.Vector3, sunColor: THREE.Color, sunIntensity: number): void;
  update(dt: number, player: PlayerState, rifle: RifleState): void;
  /** World-space muzzle position for flash, smoke and tracer start */
  muzzleWorld(viewCamera: THREE.Camera, out: THREE.Vector3): THREE.Vector3;
  fire(): void;
  setQuality(q: Quality): void;
}

export interface ScopeOverlay {
  /**
   * Fullscreen post pass drawn after tone mapping while aimBlend > 0.
   * `sceneTexture` = magnified view, `peripheryTexture` = low-res unmagnified view shown blurred outside the tube.
   */
  render(renderer: THREE.WebGLRenderer, input: { sceneTexture: THREE.Texture; peripheryTexture: THREE.Texture | null; target: THREE.WebGLRenderTarget | null; width: number; height: number; time: number; player: PlayerState; rifle: RifleState; mirage: number; wind: THREE.Vector3; light: number }): void;
  setSize(width: number, height: number): void;
}

/* ------------------------------------------------------------------ */
/* UI                                                                  */
/* ------------------------------------------------------------------ */
export interface HudState {
  time: number;
  mission: MissionDef;
  player: PlayerState;
  rifle: RifleState;
  /** Wind at the shooter in m/s and its direction relative to the current view: 0 = blowing away, 90 = to the right */
  wind: { speed: number; relativeDeg: number };
  range: RangeReading | null;
  objective: string;
  timeLeft: number | null;
  alarm: 'none' | 'suspicious' | 'alarmed';
  /** 0–1 while someone is about to notice the player */
  suspicion: number;
  escapeLeft: number | null;
  /** Ballistic solution for the last range reading, only on 'recruit' and 'marksman' */
  solution: { elevationMil: number; windageMil: number } | null;
  /** The wind has changed so much since the reading that the solution would miss */
  stale: boolean;
  prompts: { key: string; text: string }[];
  fps: number;
  noiseMask: number;
}

export interface UiActions {
  startMission(id: string): void;
  retry(): void;
  nextMission(): void;
  pause(): void;
  resume(): void;
  quitToMenu(): void;
  changeSettings(patch: Partial<Settings>): void;
}

export interface Progress {
  completed: Record<string, { rating: number; bestScore: number; bestTime: number; longestShot: number }>;
  unlocked: string[];
}

export type Screen = 'ready' | 'title' | 'missions' | 'briefing' | 'loading' | 'hud' | 'pause' | 'debrief' | 'settings' | 'controls' | 'none';

export interface KillCamInfo {
  range: number; speed: number; elapsed: number; zone?: BodyZone; severed?: string;
  /** What the round went through, in that order. `x` and `y` are shares of the picture. */
  organs?: { label: string; x: number; y: number; on: boolean }[];
  /** The body is see-through at the moment */
  inside?: boolean;
}

export interface Ui {
  mount(root: HTMLElement, actions: UiActions, missions: MissionDef[], settings: Settings, progress: Progress): void;
  show(screen: Screen, data?: { mission?: MissionDef; result?: MissionResult; hasNext?: boolean; previousBest?: number; campaignStars?: number }): void;
  screen(): Screen;
  loading(fraction: number, label: string): void;
  hud(state: HudState): void;
  /** A timestamp also saves this transmission in the current mission’s radio log. */
  subtitle(speaker: string, text: string, seconds: number, at?: number): void;
  toast(text: string, tone?: 'neutral' | 'good' | 'bad'): void;
  /** `severed`: what the round took off */
  hitMarker(kind: 'target' | 'wounded' | 'standing' | 'civilian' | 'guard' | 'miss', zone?: BodyZone, severed?: string): void;
  /** Kill-cam letterbox and data read-out; null hides it */
  killCam(data: KillCamInfo | null): void;
  fade(to: number, seconds: number): Promise<void>;
  setProgress(progress: Progress): void;
  setSettings(settings: Settings): void;
}
