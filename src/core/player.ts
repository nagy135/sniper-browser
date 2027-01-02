import * as THREE from 'three';
import type { Input } from './input';
import { DEG, bearingToYaw, clamp, damp, insidePolygon, lerp, noise1 } from './math';
import type { AudioSystem, Difficulty, PlayerState, Settings, ShooterConfig, Stance } from './types';

const EYE: Record<Stance, number> = { stand: 1.66, crouch: 1.08, prone: 0.34 };
const BLEND: Record<Stance, number> = { stand: 0, crouch: 1, prone: 2 };
const SPEED: Record<Stance, number> = { stand: 1.9, crouch: 1.15, prone: 0.5 };
/** Sway amplitude in mils before breath and rest modifiers */
const SWAY: Record<Stance, number> = { stand: 2.3, crouch: 1.05, prone: 0.42 };
const DIFFICULTY_SWAY: Record<Difficulty, number> = { recruit: 0.6, marksman: 1, ghost: 1.35 };
const HOLD_SECONDS = 7.5;
const SPOTTER_MAGNIFICATION = 7;

export interface PlayerWorld {
  ground(x: number, z: number, y: number): number;
  /** True when something solid supports the rifle in front of the player */
  support(eye: THREE.Vector3, yaw: number): boolean;
}

export class Player {
  readonly state: PlayerState = {
    eye: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, pitch: 0, stance: 'stand', stanceBlend: 0, lean: 0, moving: 0,
    aiming: false, aimBlend: 0, magnification: 6, scopedFov: 0.1, breath: 1, holdingBreath: false, winded: false, heartRate: 68, heartPhase: 0,
    breathPhase: 0, sway: { x: 0, y: 0 }, rested: false, ranged: null, usingSpotter: false,
  };
  readonly feet = new THREE.Vector3();
  private config!: ShooterConfig;
  private eyeHeight = EYE.stand;
  private recoil = { pitch: 0, yaw: 0, vp: 0, vy: 0 };
  private steadiness = 1; // smoothed sway multiplier
  private settle = 0; // extra sway after movement, decays
  private restTimer = 0;
  private stepDistance = 0;
  private clock = 0;
  private zoomGoal = 6;
  private zoomTravel = 0;
  private leaning = 0;
  private breathWasIn = false;
  /** Stance to return to when hold-to-crouch is released */
  private beforeCrouch: Stance | null = null;
  /** Fraction of screen height the eyepiece image keeps when changing between hip FOV and scope */
  baseFov = 60;
  difficulty: Difficulty = 'marksman';

  constructor(private readonly input: Input, private readonly audio: AudioSystem) {}

  spawn(config: ShooterConfig, world: PlayerWorld): void {
    const s = this.state;
    this.config = config;
    this.feet.set(config.position[0], 0, config.position[2]);
    this.feet.y = world.ground(this.feet.x, this.feet.z, config.position[1]);
    s.yaw = bearingToYaw(config.yawDeg);
    s.pitch = (config.pitchDeg ?? 0) * DEG;
    s.stance = config.stance;
    s.stanceBlend = BLEND[config.stance];
    this.eyeHeight = EYE[config.stance];
    s.velocity.set(0, 0, 0);
    s.lean = s.moving = s.aimBlend = this.leaning = 0;
    s.ranged = null;
    s.aiming = s.holdingBreath = s.winded = s.usingSpotter = false;
    s.breath = 1;
    s.heartRate = 72;
    s.magnification = this.zoomGoal = clamp(8, config.minMagnification, config.maxMagnification);
    this.recoil = { pitch: 0, yaw: 0, vp: 0, vy: 0 };
    this.settle = 0;
    this.updateEye();
  }

  private updateEye(): void {
    const s = this.state;
    s.eye.set(this.feet.x, this.feet.y + this.eyeHeight, this.feet.z);
    const side = s.lean * (s.stance === 'prone' ? 0.22 : 0.42);
    s.eye.x += Math.cos(s.yaw) * side;
    s.eye.z -= Math.sin(s.yaw) * side;
    s.eye.y -= Math.abs(s.lean) * 0.07;
  }

  setStance(stance: Stance): void {
    if (this.state.stance === stance) return;
    this.state.stance = stance;
    this.settle = Math.min(1.5, this.settle + 0.8);
    this.audio.play('cloth', { volume: 0.6 });
  }

  /** Automation: jump straight to a sight picture */
  forceZoom(magnification: number): void {
    this.zoomGoal = clamp(magnification, this.config.minMagnification, this.config.maxMagnification);
    this.state.magnification = this.zoomGoal;
  }

  kick(): void {
    const s = this.state;
    const support = s.stance === 'prone' ? 0.55 : s.stance === 'crouch' ? 0.8 : 1;
    const kick = (s.rested ? 0.75 : 1) * support * 0.62;
    // The spring peaks at about 0.04 radians per unit of impulse. At high zoom
    // leave room inside the field stop to see the round even when standing.
    const scale = s.aimBlend > 0.85 ? Math.min(1, 8.5 * s.scopedFov / kick) : 1;
    this.recoil.vp += kick * scale;
    this.recoil.vy += (Math.random() - 0.35) * 0.16 * support * scale;
    this.settle = Math.min(2, this.settle + 0.7);
    s.heartRate = Math.min(150, s.heartRate + 9);
  }

  stress(amount: number): void {
    this.state.heartRate = Math.min(155, this.state.heartRate + amount);
  }

  /** With a touchpad Space is the trigger while looking through glass, so that the aiming finger stays still */
  get spaceFires(): boolean {
    return this.input.touchpad && this.input.active && this.state.aimBlend > 0.5;
  }

  get spotterFov(): number {
    return 2 * Math.atan(Math.tan((this.baseFov * DEG) / 2) / SPOTTER_MAGNIFICATION);
  }

  get aimYaw(): number {
    return this.state.yaw + this.state.sway.x + this.recoil.yaw;
  }

  get aimPitch(): number {
    return clamp(this.state.pitch + this.state.sway.y + this.recoil.pitch, -1.5, 1.5);
  }

  update(dt: number, settings: Settings, world: PlayerWorld, controllable: boolean, canAim: boolean): void {
    const s = this.state;
    const i = this.input;
    this.clock += dt;

    /* stance */
    if (controllable) {
      if (settings.toggleCrouch) {
        if (i.hit('KeyC')) this.setStance(s.stance === 'crouch' ? 'stand' : 'crouch');
      } else if (i.hit('KeyC') && s.stance !== 'crouch') {
        this.beforeCrouch = s.stance;
        this.setStance('crouch');
      } else if (this.beforeCrouch && !i.held('KeyC')) {
        this.setStance(this.beforeCrouch);
        this.beforeCrouch = null;
      }
      if (i.hit('KeyZ', 'KeyX', 'Space')) this.beforeCrouch = null;
      if (i.hit('KeyZ', 'KeyX')) this.setStance(s.stance === 'prone' ? 'crouch' : 'prone');
      // Never with a touchpad: pressing the trigger early, while the bolt cycles, must not make the player stand up
      if (i.hit('Space') && !i.touchpad) this.setStance(s.stance === 'prone' ? 'crouch' : 'stand');
      if (i.hit('KeyB')) {
        s.usingSpotter = !s.usingSpotter;
        s.aiming = false;
        this.audio.play('cloth', { volume: 0.35 });
      }
      const wasAiming = s.aiming;
      if (i.touchpad) {
        if (i.hit('Mouse2', 'KeyV')) s.aiming = !s.aiming;
      } else if (settings.holdToAim) s.aiming = i.held('Mouse2');
      else if (i.hit('Mouse2')) s.aiming = !s.aiming;
      if (s.aiming && s.usingSpotter) s.usingSpotter = false;
      if (s.aiming !== wasAiming) this.audio.play(s.aiming ? 'scope-in' : 'scope-out', { volume: 0.5 });
    }
    const wantAim = (s.aiming && canAim) || s.usingSpotter;
    const stanceRate = s.stance === 'prone' || s.stanceBlend > 1.02 ? 4.2 : 7;
    this.eyeHeight = damp(this.eyeHeight, EYE[s.stance], stanceRate, dt);
    s.stanceBlend = damp(s.stanceBlend, BLEND[s.stance], stanceRate, dt);
    const aimSpeed = wantAim ? 3.6 : 5.5;
    s.aimBlend = clamp(s.aimBlend + (wantAim ? dt : -dt) * aimSpeed, 0, 1);

    /* zoom */
    if (controllable && s.aimBlend > 0.4 && !s.usingSpotter) {
      const steps = -i.wheel + (i.hit('Equal', 'NumpadAdd') ? 1 : 0) - (i.hit('Minus', 'NumpadSubtract') ? 1 : 0);
      if (steps) {
        this.zoomGoal = clamp(this.zoomGoal * Math.pow(1.13, clamp(steps, -3, 3)), this.config.minMagnification, this.config.maxMagnification);
        // One click per mouse notch; two fingers send many small steps
        this.zoomTravel += Math.abs(steps);
        if (this.zoomTravel >= 1) {
          this.zoomTravel = 0;
          this.audio.play('zoom', { volume: 0.25 });
        }
      }
    }
    s.magnification = damp(s.magnification, this.zoomGoal, 14, dt);
    s.scopedFov = s.usingSpotter ? this.spotterFov : 2 * Math.atan(Math.tan((this.baseFov * DEG) / 2) / s.magnification);

    /* look */
    if (controllable) {
      const scoped = s.aimBlend > 0.5;
      const scale = scoped ? ((s.usingSpotter ? this.spotterFov : s.scopedFov) / (this.baseFov * DEG)) * settings.scopedSensitivity * 1.25 : 1;
      // Holding the breath also calms the touchpad for the last correction
      const sensitivity = i.touchpad ? settings.touchpadSensitivity * (s.holdingBreath ? 0.6 : 1) : settings.sensitivity;
      const k = 0.0021 * sensitivity * scale;
      s.yaw -= i.dx * k;
      s.pitch = clamp(s.pitch - i.dy * k * (settings.invertY ? -1 : 1), -1.35, 1.35);
    }

    /* move */
    let fx = 0;
    let fz = 0;
    if (controllable) {
      fz = (i.held('KeyW') ? 1 : 0) - (i.held('KeyS') ? 1 : 0);
      fx = (i.held('KeyD') ? 1 : 0) - (i.held('KeyA') ? 1 : 0);
    }
    const length = Math.hypot(fx, fz) || 1;
    const speed = SPEED[s.stance] * (s.aimBlend > 0.5 ? 0.45 : 1);
    const gx = ((-Math.sin(s.yaw) * fz + Math.cos(s.yaw) * fx) / length) * speed;
    const gz = ((-Math.cos(s.yaw) * fz - Math.sin(s.yaw) * fx) / length) * speed;
    s.velocity.x = damp(s.velocity.x, gx, 9, dt);
    s.velocity.z = damp(s.velocity.z, gz, 9, dt);
    const nx = this.feet.x + s.velocity.x * dt;
    const nz = this.feet.z + s.velocity.z * dt;
    if (insidePolygon(nx, nz, this.config.area)) this.feet.set(nx, this.feet.y, nz);
    else if (insidePolygon(nx, this.feet.z, this.config.area)) {
      this.feet.x = nx;
      s.velocity.z = 0;
    } else if (insidePolygon(this.feet.x, nz, this.config.area)) {
      this.feet.z = nz;
      s.velocity.x = 0;
    } else s.velocity.set(0, 0, 0);
    this.feet.y = damp(this.feet.y, world.ground(this.feet.x, this.feet.z, this.feet.y + 0.5), 14, dt);
    const planar = Math.hypot(s.velocity.x, s.velocity.z);
    s.moving = damp(s.moving, clamp(planar / speed, 0, 1), 8, dt);
    this.stepDistance += planar * dt;
    if (this.stepDistance > (s.stance === 'prone' ? 0.5 : 0.78)) {
      this.stepDistance = 0;
      this.audio.play(s.stance === 'prone' ? 'crawl' : 'footstep', { volume: s.stance === 'stand' ? 0.35 : 0.2 });
    }

    /* lean */
    let lean = controllable ? (i.held('KeyE') ? 1 : 0) - (i.held('KeyQ') ? 1 : 0) : 0;
    if (i.touchpad) {
      // Many laptops ignore the touchpad while a letter key is held, so one press leans and the next returns
      if (controllable && i.hit('KeyE')) this.leaning = this.leaning === 1 ? 0 : 1;
      if (controllable && i.hit('KeyQ')) this.leaning = this.leaning === -1 ? 0 : -1;
      lean = this.leaning;
    } else this.leaning = 0;
    s.lean = damp(s.lean, lean, 7, dt);

    /* rest */
    this.restTimer -= dt;
    if (this.restTimer <= 0) {
      this.restTimer = 0.2;
      s.rested = s.stance === 'prone' ? planar < 0.1 : planar < 0.1 && world.support(s.eye, s.yaw);
    }

    /* breath and heart */
    const wantsHold = controllable && i.held('ShiftLeft', 'ShiftRight') && s.aimBlend > 0.6 && !s.usingSpotter;
    if (wantsHold && !s.winded && s.breath > 0) {
      if (!s.holdingBreath) {
        s.holdingBreath = true;
        this.audio.play('breath-in', { volume: 0.7 });
      }
      s.breath = Math.max(0, s.breath - (dt / HOLD_SECONDS) * lerp(0.85, 1.5, clamp((s.heartRate - 65) / 70, 0, 1)));
      if (s.breath === 0) {
        s.winded = true;
        s.holdingBreath = false;
        this.audio.play('breath-gasp');
        s.heartRate += 10;
      }
    } else {
      if (s.holdingBreath) this.audio.play('breath-out', { volume: 0.6 });
      s.holdingBreath = false;
      s.breath = Math.min(1, s.breath + dt / 5.5);
      if (s.winded && s.breath > 0.55) s.winded = false;
    }
    const restRate = s.stance === 'prone' ? 58 : s.stance === 'crouch' ? 66 : 74;
    const goal = restRate + s.moving * (s.stance === 'prone' ? 38 : 30) - (s.holdingBreath ? 4 : 0);
    s.heartRate = damp(s.heartRate, goal, goal > s.heartRate ? 0.5 : 0.11, dt);
    const beat = s.heartPhase;
    s.heartPhase = (s.heartPhase + (dt * s.heartRate) / 60) % 1;
    if (s.heartPhase < beat && s.holdingBreath) this.audio.play('heartbeat', { volume: 0.55 });
    if (!s.holdingBreath) s.breathPhase = (s.breathPhase + dt * lerp(0.22, 0.45, clamp((s.heartRate - 60) / 80, 0, 1))) % 1;
    const inhaling = s.breathPhase < 0.4;
    if (inhaling && !this.breathWasIn && s.aimBlend > 0.9 && !s.holdingBreath && s.heartRate > 88) this.audio.play('breath-in', { volume: 0.18 });
    this.breathWasIn = inhaling;

    /* sway */
    this.settle = Math.max(s.moving * 1.6, this.settle - dt * 0.55);
    const fatigue = s.holdingBreath && s.breath < 0.28 ? 1 + (0.28 - s.breath) * 7 : 1;
    const breathFactor = s.holdingBreath ? 0.1 * fatigue : s.winded ? 1.9 : 1;
    const heartFactor = lerp(0.85, 1.7, clamp((s.heartRate - 58) / 80, 0, 1));
    const target = SWAY[s.stance] * (s.rested ? (s.stance === 'prone' ? 0.8 : 0.42) : 1) * breathFactor * heartFactor * (1 + this.settle) * DIFFICULTY_SWAY[this.difficulty];
    this.steadiness = damp(this.steadiness, target, s.holdingBreath ? 3.2 : 2.2, dt);
    const a = this.steadiness * 0.001;
    const t = this.clock;
    const breathing = Math.sin(s.breathPhase * Math.PI * 2);
    const pulse = Math.exp(-s.heartPhase * 9) * Math.sin(s.heartPhase * 26);
    s.sway.x = a * (noise1(t * 0.55, 1) * 0.95 + noise1(t * 1.9, 2) * 0.22 + Math.sin(t * 0.7) * 0.18) + 0.00005 * pulse * heartFactor;
    s.sway.y = a * (breathing * (s.holdingBreath ? 0.1 : 0.85) + noise1(t * 0.6, 3) * 0.6 + noise1(t * 2.1, 4) * 0.2) + 0.00009 * pulse * heartFactor;
    if (s.usingSpotter) {
      s.sway.x *= 0.5;
      s.sway.y *= 0.5;
    }

    /* recoil spring: fast climb, damped return with a small residual handled by the player */
    const r = this.recoil;
    const stiffness = 95;
    const damping = 13;
    r.vp += (-stiffness * r.pitch - damping * r.vp) * dt;
    r.vy += (-stiffness * r.yaw - damping * r.vy) * dt;
    r.pitch += r.vp * dt;
    r.yaw += r.vy * dt;

    this.updateEye();
  }
}
