import * as THREE from 'three';
import { Ballistics, LOAD } from './ballistics';
import type { Cast } from './blood';
import { CollisionWorld } from './collision';
import type { Effects } from './effects';
import type { Environment } from './environment';
import type { Input } from './input';
import { KillCam } from './killcam';
import { SCAN, XRay } from './xray';
import { loadAnatomy } from '../actors/anatomy';
import { windFactor } from './hold';
import { DEG, bearingToVector, bearingToYaw, clamp, noise1, vectorToBearing } from './math';
import { Player, type PlayerWorld } from './player';
import { Rifle } from './rifle';
import { effect, lethal, score, tornPart } from './score';
import { Shot, type ShotHit } from './shot';
import { Tape } from './tape';
import type {
  Actor, ActorHit, ActorSystem, AudioSystem, BodyZone, Difficulty, HudState, KillCamInfo, MissionContext, MissionDef, MissionResult, MissionRuntime, RangeReading, Settings, ShotRecord, Ui, WeaponView,
} from './types';

export interface SessionDeps {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  environment: Environment;
  effects: Effects;
  audio: AudioSystem;
  ui: Ui;
  weapon: WeaponView | null;
  input: Input;
  settings: Settings;
  createActors(hasFlag: (flag: string) => boolean): ActorSystem;
  onEnd(result: MissionResult): void;
}

interface RadioLine {
  speaker: string;
  text: string;
  at: number;
  seconds: number;
}

interface Flight {
  shot: Shot;
  record: ShotRecord;
  origin: THREE.Vector3;
  /** Turret settings when the trigger broke */
  bore: number;
  windage: number;
}

/** The hit that settled the contract */
interface Kill {
  shot: Shot;
  target: Actor;
  hit: ActorHit;
  at: number;
  range: number;
  blood: boolean;
  /** The round took a limb off */
  torn: boolean;
  /** The moving boat or car the target stood on */
  carrier: THREE.Object3D | null;
  /** When the body reached the ground */
  fell: number | null;
  /** Real seconds the player has watched, and for how many of them nothing moved */
  watched: number;
  still: number;
}

/** The target lost an arm and is losing blood: on their feet for a few more seconds */
interface Bleeding extends Omit<Kill, 'fell' | 'watched' | 'still' | 'carrier'> { record: ShotRecord; falls: number }

const FORWARD = new THREE.Vector3(0, 0, -1);
const HEARING_MASK = 0.5;

/** After the hit the player keeps the rifle and watches the fall. The replay starts once the body lies still. */
const WATCH = { least: 2.4, most: 4, still: 0.45 };
/** People this close to the target can appear in the replay */
const NEARBY = 45;

/** Seconds on their feet after losing a hand or an arm */
const FAILING = { least: 3.6, most: 5 };
const TORN_OFF: Record<string, string> = { Hand: 'Hand is gone. Target is bleeding out.', Forearm: 'Took the arm off. Target is bleeding out.', Arm: 'Took the arm off. Target is bleeding out.' };
const CONFIRM = ['Good hit. Target down.', 'Target down. Clean work.', 'Hit confirmed. Pack up.', 'That is a kill. Get out of there.'];
/** After a limb hit */
const MESSY = ['Target down. Not clean, but it counts.', 'Target is not getting up. Pack up.', 'Target is finished. Get out of there.'];

/** One attempt at one mission: world, player, rifle, bullets, alarm state and outcome. */
export class Session implements PlayerWorld {
  readonly player: Player;
  readonly rifle: Rifle;
  readonly collision = new CollisionWorld();
  readonly actors: ActorSystem;
  readonly ballistics: Ballistics;
  runtime!: MissionRuntime;
  time = 0;
  timeScale = 1;
  killCam: KillCam | null = null;
  private tape: Tape | null = null;
  private kill: Kill | null = null;
  private bleeding: Bleeding | null = null;
  private broken: { object: THREE.Object3D; point: THREE.Vector3; normal: THREE.Vector3; at: number }[] = [];
  ended = false;
  /** Fixed for the whole attempt, whatever the settings screen says later */
  readonly difficulty: Difficulty;
  private disposed = false;
  private deferred: { reason: string; delay: number } | null = null;
  private groundFn: (x: number, z: number, y?: number) => number = () => 0;
  private readonly flags = new Set<string>();
  private readonly flagListeners = new Map<string, (() => void)[]>();
  private readonly shots: ShotRecord[] = [];
  private readonly flights: Flight[] = [];
  private readonly radio: RadioLine[] = [];
  private radioBusyUntil = 0;
  private objective = '';
  private range: RangeReading | null = null;
  private solution: HudState['solution'] = null;
  private readonly rangedAlong = new THREE.Vector3();
  private stale = false;
  private covered = false;
  private clear = 0;
  private staleCheck = 0;
  private rangeCooldown = 0;
  private alarm: HudState['alarm'] = 'none';
  private alarmAt = Infinity;
  private pendingAlarm: { at: number; source: THREE.Vector3 } | null = null;
  private detected = false;
  private ending: { success: boolean; reason: string; in: number; at: number; extra: MissionResult['extra'] } | null = null;
  private lookRange = 200;
  private lookTimer = 0;
  private noise = 0;
  private suspicion = 0;
  private readonly windVector = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly aim = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly focusPoint = new THREE.Vector3();
  readonly staticRoots: THREE.Object3D[] = [];
  private readonly shadowOnlyDynamic: THREE.Object3D[] = [];
  /** Where each vehicle stands and since when */
  private readonly places = new Map<THREE.Object3D, { at: THREE.Vector3; since: number }>();

  constructor(readonly mission: MissionDef, private readonly d: SessionDeps) {
    this.player = new Player(d.input, d.audio);
    this.difficulty = d.settings.difficulty;
    this.player.difficulty = this.difficulty;
    this.rifle = new Rifle(d.audio);
    this.actors = d.createActors((flag) => this.flags.has(flag));
    this.ballistics = new Ballistics(LOAD, mission.env.air);
    d.scene.add(this.actors.root, d.effects.root);
  }

  /* ---------------------------------------------------------------- */
  /* Loading                                                           */
  /* ---------------------------------------------------------------- */
  async build(progress: (fraction: number, label: string) => void): Promise<void> {
    const { d, mission } = this;
    this.actors.setGround((x, z, y) => this.groundFn(x, z, y));
    this.actors.onEvent((actor, event) => {
      if (event === 'limb-fell') {
        this.limbFell = this.time;
        return d.audio.play('gore-drop', { position: actor.position.clone() });
      }
      if (event === 'escaped' && actor.id === this.runtime?.targetId && this.bleeding) this.bleeding.falls = this.time; // not far
      else if (event === 'escaped' && actor.id === this.runtime?.targetId) this.end(false, `${mission.brief.target.name} got away.`, 0.6);
      else this.setFlag(event);
      if (event === 'fell') {
        d.audio.play('body-fall', { position: actor.position.clone(), volume: 0.6 });
        if (this.kill && actor === this.kill.target) this.kill.fell = this.time;
      }
    });
    const ctx: MissionContext = {
      scene: d.scene, renderer: d.renderer, camera: d.camera, quality: d.settings.quality, difficulty: this.difficulty,
      actors: this.actors, audio: d.audio,
      addStatic: (o, opt) => {
        if (this.disposed) return;
        d.scene.add(o);
        this.staticRoots.push(o);
        if (opt?.collide !== false) this.collision.addStatic(o);
        if (opt?.shadow === false) o.traverse((m) => (m.castShadow = false));
      },
      addDynamic: (o, opt) => {
        if (this.disposed) return;
        d.scene.add(o);
        this.shadowOnlyDynamic.push(o);
        if (opt?.collide !== false) this.collision.addDynamic(o);
        if (opt?.shadow === false) o.traverse((m) => (m.castShadow = false));
      },
      setGround: (fn) => (this.groundFn = fn),
      windAt: (p, t, out) => this.windAt(p, t, out),
      say: (speaker, text, o) => this.say(speaker, text, o?.delay ?? 0, o?.seconds),
      setObjective: (t) => (this.objective = t),
      flag: (n) => this.setFlag(n),
      hasFlag: (n) => this.flags.has(n),
      onFlag: (n, cb) => this.flagListeners.set(n, [...(this.flagListeners.get(n) ?? []), cb]),
      progress,
      fail: (reason) => this.end(false, reason, 0.8),
      get touchpad() {
        return d.input.touchpad;
      },
      player: this.player.state,
      alarm: (source) => this.raiseAlarm(source ?? this.player.state.eye.clone()),
      suspicion: (level) => (this.suspicion = clamp(level, 0, 1)),
      flash: (level) => d.environment.flash(level),
      setReverb: (kind) => {
        this.reverb = kind;
        d.audio.setSpace(kind);
      },
    };
    this.objective = mission.brief.objectives[0] ?? '';
    // The replay can do without the look inside the body
    const [runtime, anatomy] = await Promise.all([mission.build(ctx), loadAnatomy().catch((e: unknown) => console.warn('[anatomy]', e))]);
    this.runtime = runtime;
    if (anatomy && !this.disposed) d.scene.add((this.xray = new XRay(anatomy, d.effects.bullet)).root);
    this.rifle.equip(mission.shooter);
    this.player.spawn(mission.shooter, this);
    // Bake static shadows without actors or moving objects.
    const hidden = [this.actors.root, ...this.shadowOnlyDynamic].filter((o) => o.visible);
    hidden.forEach((o) => (o.visible = false));
    const bounds = new THREE.Box3();
    const target = this.actors.get(this.runtime.targetId);
    if (target) bounds.expandByPoint(target.position);
    bounds.expandByPoint(this.player.state.eye);
    bounds.expandByScalar(60);
    d.environment.bakeSceneShadow(bounds);
    d.scene.updateMatrixWorld(true);
    d.renderer.compile(d.scene, d.camera);
    d.camera.position.copy(this.player.state.eye);
    d.renderer.render(d.scene, d.camera);
    hidden.forEach((o) => (o.visible = true));
  }

  /* ---------------------------------------------------------------- */
  /* World queries                                                     */
  /* ---------------------------------------------------------------- */
  ground(x: number, z: number, y: number): number {
    return this.groundFn(x, z, y);
  }

  /** Something solid under the fore-end, just ahead of the shooter */
  support(eye: THREE.Vector3, yaw: number): boolean {
    const f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    for (const ahead of [0.45, 0.8]) {
      const a = eye.clone().addScaledVector(f, ahead).add(new THREE.Vector3(0, -0.04, 0));
      const b = a.clone().add(new THREE.Vector3(0, -0.42, 0));
      if (this.collision.raycast(a, b)) return true;
    }
    return false;
  }

  windAt(p: THREE.Vector3, t: number, out: THREE.Vector3): THREE.Vector3 {
    const w = this.mission.wind;
    const phase = (t / w.gustPeriod) * 2 + (p.x + p.z) * 0.004;
    const gust = Math.max(0, noise1(phase, 11) * 0.75 + noise1(phase * 2.7, 12) * 0.3);
    const swing = noise1(t / (w.gustPeriod * 1.8), 13) * 16;
    return bearingToVector(w.bearingDeg + swing, out).multiplyScalar((w.speed + w.gust * gust) * windFactor(p.y - this.player.feet.y));
  }

  private aimDirection(out: THREE.Vector3): THREE.Vector3 {
    this.euler.set(this.player.aimPitch, this.player.aimYaw, 0);
    this.aim.setFromEuler(this.euler);
    return out.copy(FORWARD).applyQuaternion(this.aim);
  }

  /* ---------------------------------------------------------------- */
  /* Flags, radio, alarm                                               */
  /* ---------------------------------------------------------------- */
  setFlag(name: string): void {
    if (this.flags.has(name)) return;
    this.flags.add(name);
    this.flagListeners.get(name)?.forEach((cb) => cb());
  }

  say(speaker: string, text: string, delay = 0, seconds?: number): void {
    if (this.ending?.success) return; // whatever the script still had to say is out of date
    this.radio.push({ speaker, text, at: this.time + delay, seconds: seconds ?? clamp(1.6 + text.length * 0.055, 2.4, 8) });
  }

  private updateRadio(): void {
    if (this.time < this.radioBusyUntil) return;
    const i = this.radio.findIndex((l) => l.at <= this.time);
    if (i < 0) return;
    const [line] = this.radio.splice(i, 1);
    this.radioBusyUntil = this.time + line.seconds + 0.35;
    this.d.audio.play('radio-open', { volume: 0.5 });
    this.d.audio.play('radio-close', { volume: 0.4, delay: line.seconds });
    this.d.ui.subtitle(line.speaker, line.text, line.seconds, this.time);
  }

  raiseAlarm(source: THREE.Vector3): void {
    if (this.alarm === 'alarmed' || this.ending || this.kill || this.mission.practice) return;
    this.alarm = 'alarmed';
    this.alarmAt = this.time;
    this.detected = true;
    for (const a of this.actors.all()) if (a.alive) a.alarm(source);
    // Whatever was still queued is about a target that does not know yet.
    this.radio.length = 0;
    this.radioBusyUntil = Math.min(this.radioBusyUntil, this.time + 0.3);
    this.setFlag('alarm');
    this.runtime.onAlarm?.(source);
    this.player.stress(16);
  }

  /* ---------------------------------------------------------------- */
  /* Shooting                                                          */
  /* ---------------------------------------------------------------- */
  fire(): void {
    if (this.ending || this.deferred || this.kill) return;
    if (!this.rifle.tryFire()) return;
    const { d, player, rifle } = this;
    const p = player.state;
    const los = this.aimDirection(new THREE.Vector3());
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.aim);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.aim);
    const bore = this.ballistics.zeroAngle(rifle.state.zeroRange) + rifle.state.elevationMil * 0.001;
    const direction = los.clone().multiplyScalar(Math.cos(bore)).addScaledVector(up, Math.sin(bore)).addScaledVector(right, rifle.state.windageMil * 0.001).normalize();
    if (p.aimBlend < 0.85) {
      // Fired from the hip: no optical reference
      direction.addScaledVector(right, (Math.random() - 0.5) * 0.03).addScaledVector(up, (Math.random() - 0.5) * 0.03).normalize();
    }
    const origin = p.eye.clone().addScaledVector(up, -LOAD.sightHeight);
    const make = () => new Shot(origin, direction, los, this.ballistics, this.collision, this.actors, (q, t, o) => this.windAt(q, t, o), this.time, rifle.state.shotsFired);
    const record: ShotRecord = {
      range: 0, flightTime: 0, impactVelocity: 0, drop: 0, windDrift: 0, magnification: p.aimBlend > 0.8 ? p.magnification : 1, stance: p.stance,
      heldBreath: p.holdingBreath, heartRate: Math.round(p.heartRate), high: 0, outcome: 'miss',
    };
    const masked = this.runtime.noiseMask?.(this.time) ?? 0;
    const heard = masked < HEARING_MASK;
    const flight: Flight = { shot: make(), record, origin, bore, windage: rifle.state.windageMil * 0.001 };
    this.flights.push(flight);
    if (this.runtime.noiseMask && heard) this.detected = true;
    this.runtime.onShot?.({ origin, direction, time: this.time, masked });
    this.setFlag('shot-fired');

    d.audio.play('shot', { reverb: this.reverb });
    d.weapon?.fire();
    player.kick();
    if (p.stance === 'prone') {
      for (let i = 0; i < 9; i++) {
        const at = origin.clone().addScaledVector(direction, 0.9 + Math.random() * 0.7).addScaledVector(right, (Math.random() - 0.5) * 1.1);
        at.y = this.groundFn(at.x, at.z, at.y) + 0.05;
        d.effects.puff(at, right.clone().multiplyScalar((Math.random() - 0.5) * 3).addScaledVector(direction, 1.2).add(new THREE.Vector3(0, 0.5, 0)), '#9a8f80', 0.22, 0.9 + Math.random() * 0.7, 0.16);
      }
    }

    const target = this.actors.get(this.runtime.targetId);
    if (!target?.alive) return;
    // The report reaches them after the bullet does; a confirmed hit cancels it.
    if (heard) this.scheduleAlarm(this.time + target.position.distanceTo(origin) / this.ballistics.sound + 0.15, origin);
    const predicted: ShotHit = make().predict({ id: target.id, velocity: target.velocity.clone() });
    if (predicted.kind === 'actor' && predicted.actor.actorId === target.id && lethal(predicted.actor.zone)) {
      flight.shot.commit(predicted.actor, predicted.time, target.velocity, target);
    }
    // Nothing is taken out of the player's hands: the shot is only recorded, and shown again after the fall.
    if (d.settings.killCam && !this.tape) {
      const near = this.actors.all().filter((a) => a === target || a.position.distanceTo(target.position) < NEARBY);
      this.tape = new Tape(near.flatMap((a) => [a.object, a.dropped]), this.shadowOnlyDynamic);
      this.broken = [];
      this.tape.record(this.time);
    }
  }

  private scheduleAlarm(at: number, source: THREE.Vector3): void {
    if (!this.pendingAlarm || at < this.pendingAlarm.at) this.pendingAlarm = { at, source };
  }

  reverb: 'open' | 'urban' | 'valley' | 'indoor' = 'open';

  private resolve(flight: Flight): void {
    const { shot, record, origin } = flight;
    const { d } = this;
    const hit = shot.hit!;
    this.flights.splice(this.flights.indexOf(flight), 1);
    this.landed = this.time;
    d.effects.hideBullet();
    record.flightTime = hit.time;
    record.impactVelocity = hit.speed;
    const end = hit.kind === 'actor' ? hit.actor.point : hit.kind === 'world' ? hit.world.point : shot.bullet.position;
    record.range = end.distanceTo(origin);
    const along = this.tmp.copy(end).sub(origin).dot(shot.sightLine);
    const ideal = shot.origin.clone().addScaledVector(shot.sightLine, along);
    const crossRight = new THREE.Vector3(-shot.sightLine.z, 0, shot.sightLine.x).normalize();
    record.windDrift = end.clone().sub(ideal).dot(crossRight) - along * flight.windage;
    record.high = (end.y - ideal.y) / Math.max(0.2, Math.cos(Math.asin(clamp(shot.sightLine.y, -1, 1))));
    record.drop = along * Math.tan(flight.bore) - record.high;
    this.shots.push(record);

    if (hit.kind === 'actor') {
      const a = this.actors.get(hit.actor.actorId)!;
      record.zone = hit.actor.zone;
      record.outcome = a.spec.role;
      if (!a.alive) { // a second round committed to the same target
        if (this.mission.practice) { this.strikeSound(hit.actor, false); this.strike(hit.actor, shot.bullet.velocity, false); }
        return;
      }
      const impulse = shot.bullet.velocity.clone().multiplyScalar(LOAD.massGrams / 1000);
      const isTarget = a.id === this.runtime.targetId;
      const fatal = effect(hit.actor) === 'dead';
      // A passenger is carried every frame by the deck. Start the fall at rest relative to it.
      if (fatal && a.carrier) a.velocity.set(0, 0, 0);
      const walls = this.wallsAround(a.position);
      const along = shot.bullet.velocity.clone().normalize();
      const tears = d.settings.blood && this.tears(hit.actor, along);
      if (d.settings.blood && hit.actor.zone !== 'head') this.bleed(a, hit.actor, along, fatal, tears ? 1.35 : 1);
      const torn = tears && a.sever(hit.actor, impulse, walls);
      if (torn) {
        record.severed = tornPart(hit.actor.bone);
        d.effects.blood.spurt((at, out) => a.stump(at, out), fatal ? 3.2 : FAILING.most + 1.5, this.landing);
      }
      this.strikeSound(hit.actor, torn);
      this.strike(hit.actor, shot.bullet.velocity, torn);
      record.fatal = fatal;
      if (fatal) {
        a.kill(hit.actor, impulse, walls, d.settings.blood);
        if (d.settings.blood && hit.actor.zone === 'head') this.stainWall(a, hit.actor.point, impulse.clone().normalize());
      } else if (!this.mission.practice) a.flinch(hit.actor, impulse, true);
      this.tape?.record(this.time, true);
      if (this.mission.practice) {
        d.ui.hitMarker(fatal ? 'target' : 'standing', hit.actor.zone, record.severed);
        this.runtime.onHit?.(a, fatal);
        return;
      }
      d.ui.hitMarker(isTarget && !fatal ? 'wounded' : a.spec.role, hit.actor.zone, record.severed);
      if (isTarget) {
        const wound = { shot, target: a, hit: hit.actor, at: this.time, range: record.range, blood: d.settings.blood, torn };
        if (fatal) this.settle(wound);
        else if (!this.bleeding) {
          this.setFlag('target-wounded');
          this.raiseAlarm(origin); // empties the radio queue
          this.bleeding = { ...wound, record, falls: this.time + FAILING.least + Math.random() * (FAILING.most - FAILING.least) };
          this.say('Overwatch', record.severed ? TORN_OFF[record.severed] : 'Arm hit. Target is bleeding out.', 0.5);
        }
      } else {
        // A wrong hit fails the contract immediately, even when the person survives.
        this.kill = null;
        if (!fatal) a.alarm(origin);
        this.alertWitnesses(hit.actor.point);
        this.end(false, a.spec.role === 'civilian' ? 'You shot a bystander.' : 'Wrong person. That was a guard.', 1.8, true);
      }
    } else {
      if (hit.kind === 'world') {
        d.effects.impact(hit.world.point, hit.world.normal, hit.world.surface, 1);
        d.effects.decal(hit.world.point, hit.world.normal, hit.world.surface, d.scene);
        d.audio.play('impact', { position: hit.world.point, surface: hit.world.surface });
        this.runtime.onImpact?.(hit.world.point, hit.world.surface);
        const close = this.actors.all().some((a) => a.alive && a.visible && a.position.distanceTo(hit.world.point) < 9);
        if (close) this.scheduleAlarm(this.time + 0.35, origin);
      }
      if (!this.kill) d.ui.hitMarker('miss'); // an older round must not take back the kill
      record.miss = this.describeMiss(hit, origin);
      this.callMiss(hit);
    }
    if (!this.ending && !this.bleeding && this.rifle.state.rounds === 0 && this.rifle.state.reserve === 0) this.end(false, 'Out of ammunition.', 2.5);
  }

  /** When the torn off limb reached the ground */
  private xray: XRay | null = null;
  private limbFell = -1;
  /** When the last round struck something */
  private landed = -Infinity;

  /** Watch the fall now, but another round can still hit the wrong person. */
  private settle(wound: Omit<Kill, 'fell' | 'watched' | 'still' | 'carrier'>): void {
    if (this.ending) return;
    const { d } = this, { target } = wound;
    this.bleeding = null;
    this.alertWitnesses(wound.hit.point);
    this.pendingAlarm = null;
    this.deferred = null;
    this.radio.length = 0;
    this.radioBusyUntil = 0;
    d.ui.subtitle('', '', 0); // advice from before the shot
    this.kill = { ...wound, carrier: target.carrier ?? this.carrierOf(target), fell: null, watched: 0, still: 0 };
  }

  /** Nobody stays on their feet for long without an arm */
  private bleedOut(): void {
    const b = this.bleeding;
    if (!b || this.ending || this.time < b.falls) return;
    const { target } = b;
    b.record.fatal = true;
    if (target.carrier) target.velocity.set(0, 0, 0);
    target.kill({ ...b.hit, zone: 'abdomen' }, new THREE.Vector3(), this.wallsAround(target.position), false);
    this.settle(b);
  }

  /** A hand, a forearm or a leg in the way always goes. An upper arm beside the chest only when the round meets the bone. */
  private tears(hit: ActorHit, direction: THREE.Vector3): boolean {
    if (!hit.bone) return false;
    return hit.zone === 'arm' || hit.zone === 'leg' || !hit.bone.endsWith('UpperArm') || hit.normal.dot(direction) < -0.7;
  }

  /** A confirmed hit cancels the general alarm, but nearby people still
   * react to the impact. Farther away they need a view of what happened. */
  private alertWitnesses(point: THREE.Vector3): void {
    const eye = new THREE.Vector3();
    for (const actor of this.actors.all()) {
      if (!actor.alive || !actor.visible || actor.alarmed) continue;
      const distance = actor.position.distanceTo(point);
      if (distance > NEARBY) continue;
      if (distance >= 9) {
        const obstruction = this.collision.raycast(actor.zonePosition('head', eye), point);
        if (obstruction && !obstruction.breakable && obstruction.surface !== 'glass') continue;
      }
      actor.alarm(point);
    }
  }

  /** What a drop of blood lands on */
  private readonly landing: Cast = (from, to) => {
    const w = this.collision.raycast(from, to);
    return w && { point: w.point, normal: w.normal, surface: w.surface, parent: this.vehicle(w.object) ?? this.d.scene };
  };

  private bleed(a: Actor, hit: ActorHit, direction: THREE.Vector3, dies: boolean, power: number): void {
    const { blood } = this.d.effects;
    // Look back from behind the body to find where the round came out
    const out = this.actors.raycast(hit.point.clone().addScaledVector(direction, 0.7), hit.point);
    const exit = out?.actorId === a.id ? out.point : hit.point.clone().addScaledVector(direction, 0.2);
    a.bleed(hit.inner ?? hit.point, exit, hit.zone);
    blood.spray(hit.point, exit, direction, this.landing, power);
    if (dies) blood.pool((p) => a.zonePosition(hit.zone, p), this.landing);
  }

  /** The world audio bus applies distance, sound travel time and the replay rate. */
  private strikeSound(hit: ActorHit, torn: boolean): void {
    this.d.audio.play('flesh-hit', { position: hit.point.clone() });
    if (torn) this.d.audio.play('limb-torn', { position: hit.point.clone() });
  }

  /** What the round throws up where it enters a body */
  private strike(hit: ActorHit, velocity: THREE.Vector3, torn: boolean, blood = this.d.settings.blood): void {
    const { effects } = this.d;
    if (torn) effects.sever(hit.point, velocity.clone().normalize(), blood);
    else if (blood && hit.zone === 'head') effects.burst(hit.point, velocity.clone().normalize());
    else effects.impact(hit.point, hit.normal, 'fabric', 1);
  }

  private stainWall(a: Actor, from: THREE.Vector3, direction: THREE.Vector3): void {
    const wall = this.collision.raycast(from, from.clone().addScaledVector(direction, 3.2));
    if (!wall || Math.abs(wall.normal.y) > 0.5) return;
    const vehicle = this.vehicle(wall.object);
    if (vehicle && !this.parked(vehicle)) return;
    const normal = wall.normal.clone();
    if (normal.dot(direction) > 0) normal.negate();
    const side = new THREE.Vector3(0, 1, 0).cross(normal).normalize(), up = normal.clone().cross(side);
    // Only as large as the surface behind it
    for (const size of [0.5 + 0.35 * wall.distance, 0.45, 0.22]) {
      const covered = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([x, y]) => {
        const p = wall.point.clone().addScaledVector(side, x * size * 0.5).addScaledVector(up, y * size * 0.5);
        const hit = this.collision.raycast(p.clone().addScaledVector(normal, 0.1), p.clone().addScaledVector(normal, -0.05));
        return hit !== null && Math.abs(hit.distance - 0.1) < 0.03;
      });
      if (covered) return a.splash(wall.point, normal, size, 0.02 + wall.distance / 8);
    }
  }

  /** Fixed upright surfaces within reach of someone who falls here */
  private wallsAround(at: THREE.Vector3): THREE.Plane[] {
    const planes: THREE.Plane[] = [];
    // The lower rays find the doors of a parked car below its windows; furniture that low is no wall
    for (let i = 0; i < 24; i++) {
      const a = (i / 12) * Math.PI * 2;
      const from = at.clone().setY(at.y + (i < 12 ? 1.15 : 0.65));
      const hit = this.collision.raycast(from, new THREE.Vector3(from.x + Math.cos(a) * 2.1, from.y, from.z + Math.sin(a) * 2.1));
      if (!hit || Math.abs(hit.normal.y) > 0.4) continue;
      const vehicle = this.vehicle(hit.object);
      if (vehicle ? !this.parked(vehicle) : i >= 12) continue;
      const normal = hit.normal.clone().setY(0).normalize();
      if (from.clone().sub(hit.point).dot(normal) < 0) normal.negate();
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, hit.point);
      // Compare parallel faces at the actor. World-space plane constants
      // vary with the map origin, and a recessed panel behind a door must
      // never displace the nearer surface just because its ray came first.
      const parallel = planes.find((p) => p.normal.dot(normal) > 0.95);
      if (!parallel) planes.push(plane);
      else if (plane.distanceToPoint(at) < parallel.distanceToPoint(at)) parallel.copy(plane);
    }
    return planes;
  }

  private vehicle(object: THREE.Object3D): THREE.Object3D | null {
    for (let o: THREE.Object3D | null = object; o; o = o.parent) if (this.shadowOnlyDynamic.includes(o)) return o;
    return null;
  }

  private carrierOf(a: Actor): THREE.Object3D | null {
    const from = a.position.clone().setY(a.position.y + 0.8);
    const below = this.collision.raycast(from, from.clone().setY(from.y - 2));
    const vehicle = below && this.vehicle(below.object);
    return vehicle && !this.parked(vehicle) ? vehicle : null;
  }

  /** Boats and cars on the move carry their passengers along, so their walls are not fixed in the world. */
  private parked(vehicle: THREE.Object3D): boolean {
    const last = this.places.get(vehicle);
    return last !== undefined && this.time - last.since > 1;
  }

  private watchVehicles(): void {
    for (const o of this.shadowOnlyDynamic) {
      const last = this.places.get(o);
      // Vehicles already standing in the opening view provide cover from
      // the first frame. Only a vehicle seen moving needs the settling delay.
      if (!last) this.places.set(o, { at: o.position.clone(), since: -Infinity });
      else if (last.at.distanceToSquared(o.position) > 1e-8) {
        last.at.copy(o.position);
        last.since = this.time;
      }
    }
  }

  /** For the report: what stopped the round, or how far it passed from the target */
  private describeMiss(hit: ShotHit, origin: THREE.Vector3): string {
    const target = this.actors.get(this.runtime.targetId);
    if (!target || hit.kind !== 'world') return 'No impact seen';
    const chest = target.zonePosition('chest', new THREE.Vector3());
    const range = chest.distanceTo(origin);
    const reached = hit.world.point.distanceTo(origin);
    if (reached < 2) return `Stopped by ${hit.world.surface} at ${Math.round(reached * 100)} cm`;
    const dir = chest.clone().sub(origin).divideScalar(range);
    const path = hit.world.point.clone().sub(origin).divideScalar(reached);
    const x = path.dot(new THREE.Vector3(-dir.z, 0, dir.x).normalize()) * range;
    const y = (path.y - dir.y) * range;
    const size = (v: number) => (Math.abs(v) >= 1 ? `${Math.abs(v).toFixed(1)} m` : `${Math.round(Math.abs(v) * 100)} cm`);
    if (Math.hypot(x, y) > range * 0.05) return 'Nowhere near the target';
    const parts = [Math.abs(y) < 0.08 ? '' : `${size(y)} ${y > 0 ? 'high' : 'low'}`, Math.abs(x) < 0.08 ? '' : `${size(x)} ${x > 0 ? 'right' : 'left'}`].filter(Boolean);
    if (range - reached > 0.6 && (!parts.length || Math.hypot(x, y) < 0.5)) return `Stopped by ${hit.world.surface} at ${Math.round(reached)} m`;
    return parts.join(', ') || 'Just past the target';
  }

  /** Spotter correction after a miss, in mils from the target's chest */
  private callMiss(hit: ShotHit): void {
    if (this.kill || this.ending || this.mission.practice || (this.alarm === 'alarmed' && this.radio.length > 0)) return; // something more urgent is waiting
    const target = this.actors.get(this.runtime.targetId);
    if (!target || hit.kind !== 'world' || this.difficulty === 'ghost') {
      this.say('Overwatch', 'Miss.', 0.4);
      return;
    }
    const chest = target.zonePosition('chest', new THREE.Vector3());
    const eye = this.player.state.eye;
    const range = chest.distanceTo(eye);
    const dir = chest.clone().sub(eye).normalize();
    const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    const v = hit.world.point.clone().sub(eye).normalize();
    const x = v.dot(right) * 1000;
    const y = (Math.asin(clamp(v.y, -1, 1)) - Math.asin(clamp(dir.y, -1, 1))) * 1000;
    if (Math.abs(x) > 25 || Math.abs(y) > 25) {
      this.say('Overwatch', 'Miss. No splash near the target.', 0.4);
      return;
    }
    const part = (value: number, plus: string, minus: string) => (Math.abs(value) < 0.15 ? '' : `${Math.abs(value).toFixed(1)} mil ${value > 0 ? plus : minus}`);
    const parts = [part(y, 'high', 'low'), part(x, 'right', 'left')].filter(Boolean);
    this.say('Overwatch', parts.length ? `Miss, ${parts.join(', ')}. ${range > 0 ? 'Correct and send it.' : ''}` : 'Miss, right beside the target. Again.', 0.4);
  }

  end(success: boolean, reason: string, delay: number, byShot = success): void {
    if (this.ending || this.ended || (!byShot && this.kill)) return;
    // Whatever else would end it: the target is not going to make it
    if (!byShot && this.bleeding) {
      this.bleeding.falls = this.time;
      return;
    }
    // A round already in the air may still settle the contract before the failure counts.
    if (!byShot && this.flights.length > 0) {
      this.deferred ??= { reason, delay };
      return;
    }
    this.ending = { success, reason, in: delay, at: this.time, extra: this.runtime.debrief?.() ?? [] };
  }

  /** The target is down, but the player leaves before the replay ends: the contract still counts. */
  confirmed(): MissionResult | null {
    return this.ending?.success && !this.ended ? this.result() : null;
  }

  private result(): MissionResult {
    const e = this.ending!;
    return score({
      missionId: this.mission.id, success: e.success, reason: e.reason, time: e.at, shotsFired: this.rifle.state.shotsFired, shots: this.shots, detected: this.detected,
      difficulty: this.difficulty, extra: e.extra,
    });
  }

  private finish(): void {
    const e = this.ending!;
    this.ended = true;
    this.d.audio.play(e.success ? 'success' : 'fail', { volume: 0.7 });
    this.d.onEnd(this.result());
  }

  /* ---------------------------------------------------------------- */
  /* Rangefinder                                                       */
  /* ---------------------------------------------------------------- */
  measure(): void {
    if (this.rangeCooldown > 0) return;
    this.rangeCooldown = 0.45;
    const eye = this.player.state.eye;
    const dir = this.aimDirection(new THREE.Vector3());
    const hit = this.cast(eye, dir, 3000);
    this.d.audio.play('range-beep', { volume: 0.4 });
    if (!hit) {
      this.range = this.solution = this.player.state.ranged = null; // an old reading must not be dialled by mistake
      this.d.ui.toast('No return');
      return;
    }
    const incline = Math.asin(clamp(dir.y, -1, 1));
    this.range = { distance: hit.distance, inclineDeg: incline / DEG, bearingDeg: vectorToBearing(dir), at: this.time, label: hit.actor ? 'Person' : undefined };
    // People close to the beam count: a moving target is easily overshot by a hand's width
    const chest = new THREE.Vector3();
    const beam = new THREE.Line3(eye.clone(), eye.clone().addScaledVector(dir, hit.distance));
    const near = this.actors.all().filter((a) => a.alive && a.visible)
      .map((a) => ({ id: a.id, off: beam.closestPointToPoint(a.zonePosition('chest', chest), true, this.tmp2).distanceTo(chest) })).sort((a, b) => a.off - b.off)[0];
    this.player.state.ranged = { distance: hit.distance, actor: near && near.off < 1.5 ? near.id : null, time: this.time };
    this.rangedAlong.copy(dir);
    this.solve(incline, dir);
  }

  /** A solution goes stale when the wind would now push the round more than a hand's width elsewhere. */
  private checkWind(dt: number): void {
    if (!this.range || !this.solution) this.stale = false;
    else if ((this.staleCheck -= dt) <= 0) {
      this.staleCheck = 0.4;
      const now = this.windageFor(this.range.distance, Math.asin(clamp(this.rangedAlong.y, -1, 1)), this.rangedAlong);
      const off = Math.abs(now.windageMil - this.solution.windageMil) * 0.001 * this.range.distance;
      this.stale = off > (this.stale ? 0.09 : 0.15);
    }
  }

  private solve(incline: number, dir: THREE.Vector3): void {
    if (!this.range || this.range.distance < 50 || this.difficulty === 'ghost') {
      this.solution = null;
      return;
    }
    const s = this.windageFor(this.range.distance, incline, dir);
    this.solution = { elevationMil: s.elevationMil, windageMil: s.windageMil };
    this.stale = false;
  }

  private windageFor(distance: number, incline: number, dir: THREE.Vector3): { elevationMil: number; windageMil: number } {
    const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    // The wind along the whole path counts, not only what blows at the muzzle.
    let w = 0;
    for (let i = 0; i < 5; i++) w += this.windAt(this.tmp2.copy(this.player.state.eye).addScaledVector(dir, distance * (0.1 + i * 0.2)), this.time, this.tmp).dot(right) / 5;
    return this.ballistics.solve(Math.max(20, distance), incline, w, this.rifle.state.zeroRange);
  }

  private cast(from: THREE.Vector3, dir: THREE.Vector3, max: number): { distance: number; actor: boolean } | null {
    const to = from.clone().addScaledVector(dir, max);
    const w = this.collision.raycast(from, to);
    const a = this.actors.raycast(from, w ? w.point : to);
    if (a) return { distance: a.point.distanceTo(from), actor: true };
    return w ? { distance: w.distance, actor: false } : null;
  }

  /* ---------------------------------------------------------------- */
  /* Frame                                                             */
  /* ---------------------------------------------------------------- */
  update(realDt: number, controllable: boolean): void {
    if (this.ended) return;
    if (this.killCam) return this.replay(realDt, this.killCam, controllable);
    const { d, player, rifle } = this;
    const input = d.input;
    const dt = realDt;
    this.time += dt;
    const inControl = controllable && !(this.ending && !this.ending.success);

    if (inControl) {
      if (input.hit('ArrowUp')) rifle.dial(0.1, 0);
      if (input.hit('ArrowDown')) rifle.dial(-0.1, 0);
      if (input.hit('ArrowRight')) rifle.dial(0, 0.1);
      if (input.hit('ArrowLeft')) rifle.dial(0, -0.1);
      if (input.hit('Backspace')) rifle.dial(-rifle.state.elevationMil, -rifle.state.windageMil);
      if (input.hit('KeyG') && this.solution) rifle.dial(this.solution.elevationMil - rifle.state.elevationMil, this.solution.windageMil - rifle.state.windageMil);
      if (input.hit('KeyR')) rifle.reload();
      if (input.hit('KeyT') && this.runtime.reset) {
        d.effects.blood.clear();
        this.runtime.reset();
      }
      if (input.hit('KeyF')) this.measure();
      if (input.hit('Mouse0') || (player.spaceFires && input.hit('Space'))) {
        if (player.state.usingSpotter) this.measure();
        else this.fire();
      }
    }
    this.checkWind(dt);
    player.baseFov = d.settings.fov;
    player.update(dt, d.settings, this, inControl, rifle.allowsAim);
    rifle.watching = this.flights.length > 0 || this.bleeding !== null || this.time < this.landed + 1.6;
    rifle.update(dt);
    this.rangeCooldown = Math.max(0, this.rangeCooldown - dt);

    // People, script-driven movement and bullets share one timeline: short steps while a round is in the air.
    for (const { shot } of this.flights) d.effects.tracer.follow(shot);
    const steps = this.flights.length > 0 ? Math.max(1, Math.ceil(dt * 120)) : 1;
    const h = dt / steps;
    const start = this.time - dt;
    for (let i = 1; i <= steps; i++) {
      this.time = start + h * i;
      this.actors.update(h, d.camera);
      this.runtime.update(h, this.time);
      for (const flight of [...this.flights]) {
        const landed = flight.shot.update(h);
        for (const g of flight.shot.glassBroken.splice(0)) this.breakGlass(g.object, g.point, g.normal);
        if (landed) this.resolve(flight);
      }
      if (this.pendingAlarm && this.time >= this.pendingAlarm.at) {
        const { source } = this.pendingAlarm;
        this.pendingAlarm = null;
        this.raiseAlarm(source);
      }
      this.bleedOut();
      if (this.kill && !this.ending && this.flights.length === 0) {
        const lines = /arm|leg/.test(this.kill.hit.zone) ? MESSY : CONFIRM;
        this.say('Overwatch', lines[Math.floor(this.time * 7) % lines.length], Math.max(0, 1.3 - this.kill.watched));
        this.end(true, 'Target down.', 3.4 - this.kill.watched);
      }
      this.tape?.record(this.time);
    }
    this.watchVehicles();
    // Only a kill is worth keeping
    if (this.tape && !this.kill && !this.bleeding && this.flights.length === 0) this.tape = null;
    if (this.deferred && this.flights.length === 0) {
      const { reason, delay } = this.deferred;
      this.deferred = null;
      this.end(false, reason, delay);
    }

    this.updateRadio();
    this.windAt(player.state.eye, this.time, this.windVector);
    this.noise = this.runtime.noiseMask?.(this.time) ?? 0;
    d.effects.update(dt, this.windVector);

    if (!this.ending) {
      if (this.mission.timeLimit && this.time > this.mission.timeLimit) this.end(false, 'The window closed.', 0.8);
      const target = this.actors.get(this.runtime.targetId);
      if (this.alarm === 'alarmed' && this.mission.escapeSeconds && target?.alive && this.time - this.alarmAt > this.mission.escapeSeconds) {
        this.end(false, `${this.mission.brief.target.name} got away.`, 0.6);
      }
    }
    this.updateCamera(realDt);
    d.effects.tracer.update(dt, this.windVector, d.camera, d.renderer.domElement.height, this.scoped ? 0.85 : Infinity);
    const left = this.kill ? this.watchFall(realDt, this.kill) : 0;
    if (!this.ending || this.flights.length > 0) return;
    if (this.kill && this.tape) {
      // Fade before the cut, then catch any last impact at the cut itself.
      if (left < 0 || (left < 0.08 && left + realDt >= 0.08)) {
        d.audio.stop('impact', 'glass-break', 'flesh-hit', 'limb-torn', 'gore-drop', 'body-fall');
      }
      if (left < 0) this.startReplay(this.kill, this.tape);
    } else if ((this.ending.in -= realDt) <= 0) this.finish();
  }

  /** Seconds left to watch if the body stays still. */
  private watchFall(realDt: number, kill: Kill): number {
    kill.watched += realDt;
    kill.still = kill.target.settled ? kill.still + realDt : 0;
    return Math.min(WATCH.most - kill.watched, Math.max(WATCH.least - kill.watched, WATCH.still - kill.still));
  }

  private startReplay(kill: Kill, tape: Tape): void {
    const { shot, target, hit, at, range } = kill;
    const firedAt = at - shot.hit!.time;
    this.d.ui.subtitle('', '', 0);
    this.d.effects.tracer.clear();
    const others = this.actors.all().filter((o) => o !== target && o.visible);
    const xray = kill.blood ? this.xray : null;
    if (xray) {
      // The body as it was when the round touched it
      tape.show(at - 1e-6);
      target.showWound(-1e-3);
      (kill.carrier ?? target.object).updateWorldMatrix(true, true);
      target.object.updateWorldMatrix(true, true);
      const near = others.filter((o) => o.object.position.distanceTo(target.object.position) < 2.6).map((o) => o.object);
      xray.begin(target.object, hit, hit.point, shot.bullet.velocity, near, 1 / this.mission.env.exposure);
    }
    this.killCam = new KillCam(shot, tape, firedAt, target, hit.zone, this.collision, range, others, kill.carrier, kill.fell, xray);
    this.killCam.sunDirection.copy(this.d.environment.sunDirection);
    this.broken = this.broken.filter((b) => b.object.userData.onMend && b.at >= firedAt);
    for (const b of this.broken) (b.object.userData.onMend as ((p: THREE.Vector3) => void) | undefined)?.(b.point);
    this.replay(0, this.killCam, false); // the first picture already comes from the new camera
    // Short flights run more slowly on the tape. Keep the rush of air audible through the approach.
    this.d.audio.play('bullet-fly', { volume: 0.35, rate: Math.min(2, 1 / Math.sqrt(shot.hit!.time)) });
  }

  /** The recorded shot from close up. The world around it runs on, slowed down. */
  private replay(realDt: number, cam: KillCam, controllable: boolean): void {
    const { d, player } = this;
    const kill = this.kill!;
    const firedAt = kill.at - cam.shot.hit!.time;
    if (controllable && cam.skippable && d.input.hit('Mouse0', 'Space', 'Enter')) {
      if (!cam.landed) d.audio.stop('bullet-fly');
      return this.finish();
    }
    this.timeScale = cam.timeScale();
    const dt = realDt * this.timeScale;
    this.time += dt;
    this.runtime.update(dt, this.time);
    this.windAt(player.state.eye, this.time, this.windVector);
    // Sample the moving stump at least once per 60 Hz pulse tick, even
    // when several ticks of the recorded run pass in a single frame.
    const steps = kill.torn ? Math.max(1, Math.ceil(dt * 60)) : 1;
    for (let i = 0; i < steps; i++) {
      const before = cam.time, looked = cam.inside ?? 0;
      cam.update(realDt / steps, dt / steps, d.camera);
      const passed = (moment: number) => moment > before && moment <= cam.time;
      for (const b of this.broken) if (passed(b.at - firedAt)) this.shatter(b.object, b.point, b.normal);
      const sinceHit = cam.time - cam.shot.hit!.time;
      const inside = cam.inside, through = this.xray?.passage;
      kill.target.showWound(inside === null ? sinceHit : -1e-3);
      if (through) {
        if (!cam.landed) this.xray!.prepare(4 / steps);
        if (inside !== null) {
          this.xray!.show(inside, d.camera, cam.spinTime);
          if (looked < SCAN.open && inside >= SCAN.open) d.audio.play('flesh-hit', { volume: 0.8, rate: 0.55 });
        } else if (cam.landed) this.xray!.end();
      }
      if (kill.blood && kill.hit.zone !== 'head') d.effects.blood.replay(inside === null ? sinceHit : -1e-3, cam.struck);
      if (passed(cam.shot.hit!.time)) {
        d.audio.stop('bullet-fly');
        if (!through) this.strikeSound(kill.hit, kill.torn);
      }
      // The picture waits until the opening has been seen
      if (cam.struck && through) this.strikeSound(kill.hit, kill.torn);
      if (cam.struck) this.strike(kill.hit, cam.velocity, kill.torn, kill.blood);
      if (kill.fell !== null && passed(kill.fell - firedAt)) {
        d.audio.play('body-fall', { position: kill.target.zonePosition('chest', new THREE.Vector3()), volume: 0.5 });
      }
      if (kill.torn && passed(this.limbFell - firedAt)) d.audio.play('gore-drop', { position: kill.target.object.position.clone() });
      d.effects.update(dt / steps, this.windVector);
    }
    if (cam.showBullet) d.effects.showBullet(cam.tip, cam.velocity, cam.spinTime, cam.wake);
    else d.effects.hideBullet();
    d.environment.focus(cam.progress > 0.78 ? this.focusPoint.copy(d.camera.position) : cam.position, 14);
    this.updateRadio();
    if (cam.finished) this.finish();
  }

  private breakGlass(object: THREE.Object3D, point: THREE.Vector3, normal: THREE.Vector3): void {
    if (this.tape) this.broken.push({ object, point: point.clone(), normal: normal.clone(), at: this.time });
    this.shatter(object, point, normal);
  }

  private shatter(object: THREE.Object3D, point: THREE.Vector3, normal: THREE.Vector3): void {
    this.d.effects.impact(point, normal, 'glass', 1);
    this.d.audio.play('glass-break', { position: point.clone() });
    (object.userData.onBreak as ((p: THREE.Vector3) => void) | undefined)?.(point);
  }

  private updateCamera(realDt: number): void {
    const { camera, environment } = this.d;
    const p = this.player.state;
    camera.position.copy(p.eye);
    camera.up.set(0, 1, 0);
    this.euler.set(this.player.aimPitch, this.player.aimYaw, -p.lean * 0.1 * (1 - p.aimBlend * 0.7));
    camera.quaternion.setFromEuler(this.euler);
    const base = this.d.settings.fov;
    if (p.usingSpotter) {
      camera.fov = p.aimBlend > 0.85 ? this.player.spotterFov / DEG : base * (1 - p.aimBlend * 0.2);
    } else camera.fov = this.scoped ? p.scopedFov / DEG : base * (1 - p.aimBlend * 0.24);
    // Far away, depth is as coarse as the near plane is close, and thin layers start to flicker. What the plane cuts off lies within
    // 3 cm of the line of sight, which is clear. The smoke of a shot stays visible.
    const narrow = this.scoped && this.rifle.state.sinceShot > 2 ? Math.min(0.03 / Math.tan((camera.fov * DEG) / 2), 3, this.clear * 0.4) : 0;
    camera.near = this.optical && !this.covered ? Math.max(0.6, narrow) : 0.07;
    camera.far = 9000;
    camera.updateProjectionMatrix();

    // Shadow focus follows what the player looks at.
    this.lookTimer -= realDt;
    if (this.optical) {
      if (this.lookTimer <= 0) {
        this.lookTimer = 0.1;
        const dir = this.aimDirection(this.tmp);
        const hit = this.cast(p.eye, dir, 3000);
        this.clear = hit?.distance ?? 3000;
        this.covered = this.clear < 1.2; // the glass must show the wall that would stop the round
        this.lookRange += ((hit?.distance ?? this.lookRange) - this.lookRange) * 0.6;
      }
      const half = this.lookRange * Math.tan((camera.fov * DEG) / 2) * camera.aspect;
      this.focusPoint.copy(p.eye).addScaledVector(this.aimDirection(this.tmp), this.lookRange);
      environment.focus(this.focusPoint, clamp(half * 1.35 + 5, 8, 160));
    } else {
      this.focusPoint.copy(p.eye).addScaledVector(this.aimDirection(this.tmp), 14);
      environment.focus(this.focusPoint, 26);
    }
  }

  get scoped(): boolean {
    return this.player.state.aimBlend > 0.85 && !this.player.state.usingSpotter && !this.inKillCam;
  }

  get optical(): boolean {
    return this.player.state.aimBlend > 0.85 && !this.inKillCam;
  }

  get inKillCam(): boolean {
    return this.killCam !== null;
  }

  /** The body before the loading screen goes: compiles and uploads what the replay shows inside it. */
  rehearse(camera: THREE.Camera): () => void {
    const all = this.actors.all(), body = [this.actors.get(this.runtime.targetId), ...all].find((a) => a?.visible);
    if (!this.xray || !body) return () => {};
    const from = camera.getWorldPosition(new THREE.Vector3()), at = body.zonePosition('chest', new THREE.Vector3());
    body.object.updateWorldMatrix(true, true);
    this.xray.begin(body.object, { zone: 'chest' }, at, at.clone().sub(from), [], 1);
    this.xray.face(from);
    this.xray.show(1.4, camera, 0);
    return () => this.xray!.end();
  }

  killCamInfo(): KillCamInfo {
    const cam = this.killCam!, inside = cam.inside, point = new THREE.Vector3();
    const organs = this.xray?.found.map(({ label, at, when }) => {
      point.copy(at).project(this.d.camera);
      return { label, x: point.x * 0.5 + 0.5, y: 0.5 - point.y * 0.5, on: inside !== null && inside >= when && inside < this.xray!.passage!.total - SCAN.close };
    });
    return { organs: this.kill!.blood ? organs : undefined, inside: inside !== null,  range: cam.position.distanceTo(cam.shot.origin), speed: cam.velocity.length(), elapsed: Math.min(cam.time, cam.shot.hit!.time), zone: cam.landed ? this.kill!.hit.zone : undefined, severed: this.kill!.torn ? tornPart(this.kill!.hit.bone) : undefined };
  }

  get wind(): THREE.Vector3 {
    return this.windVector;
  }

  hud(fps: number): HudState {
    const p = this.player.state;
    const relative = vectorToBearing(this.windVector) - ((-p.yaw / DEG) % 360);
    const prompts: HudState['prompts'] = [];
    return {
      time: this.time, mission: this.mission, player: p, rifle: this.rifle.state,
      wind: { speed: Math.hypot(this.windVector.x, this.windVector.z), relativeDeg: ((relative % 360) + 360) % 360 },
      range: this.range, objective: this.ending?.success ? '' : this.objective, timeLeft: this.mission.timeLimit ? Math.max(0, this.mission.timeLimit - this.time) : null,
      alarm: this.kill ? 'none' : this.alarm === 'none' && this.suspicion > 0.02 ? 'suspicious' : this.alarm, suspicion: this.kill ? 0 : this.suspicion,
      escapeLeft: this.alarm === 'alarmed' && !this.kill && this.mission.escapeSeconds ? Math.max(0, this.mission.escapeSeconds - (this.time - this.alarmAt)) : null,
      solution: this.solution, stale: this.stale, prompts, fps, noiseMask: this.noise,
    };
  }

  /* ---------------------------------------------------------------- */
  /* Automation (tests and screenshots)                                */
  /* ---------------------------------------------------------------- */
  lookAt(point: THREE.Vector3): void {
    const v = point.clone().sub(this.player.state.eye).normalize();
    this.player.state.yaw = Math.atan2(-v.x, -v.z);
    this.player.state.pitch = Math.asin(clamp(v.y, -1, 1));
  }

  lookBearing(bearing: number, pitch = 0): void {
    this.player.state.yaw = bearingToYaw(bearing);
    this.player.state.pitch = pitch * DEG;
  }

  /** Dial and aim a shot that will hit `zone` given the target's present motion. Returns the predicted outcome. */
  perfectAim(actor: Actor, at: 'head' | 'chest' | THREE.Vector3 = 'chest'): { range: number; elevationMil: number; windageMil: number; time: number } {
    const eye = this.player.state.eye;
    const point = typeof at === 'string' ? actor.zonePosition(at, new THREE.Vector3()) : at.clone();
    let solution = { elevationMil: 0, windageMil: 0, time: 0, speed: 0 };
    let range = point.distanceTo(eye);
    const aim = point.clone();
    for (let i = 0; i < 4; i++) {
      aim.copy(point).addScaledVector(actor.velocity, solution.time);
      const dir = aim.clone().sub(eye).normalize();
      range = aim.distanceTo(eye);
      const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
      const w = this.windAt(eye, this.time, new THREE.Vector3()).dot(right);
      solution = this.ballistics.solve(range, Math.asin(dir.y), w, this.rifle.state.zeroRange);
    }
    this.rifle.state.elevationMil = solution.elevationMil;
    this.rifle.state.windageMil = solution.windageMil;
    this.player.state.sway.x = this.player.state.sway.y = 0;
    this.lookAt(aim);
    return { range, ...solution };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.runtime?.dispose?.();
    this.xray?.dispose();
    this.actors.dispose();
    this.collision.clear();
    this.d.effects.clear();
    this.d.scene.remove(this.actors.root, this.d.effects.root);
  }
}
