import type { AudioSystem, RiflePhase, RifleState, ShooterConfig } from './types';
import { clamp } from './math';

const DURATION: Partial<Record<RiflePhase, number>> = { recoil: 0.42, bolt: 1.35, reload: 3.1 };

export class Rifle {
  readonly state: RifleState = {
    phase: 'ready', phaseT: 0, phaseDuration: 1, rounds: 5, magazineSize: 5, chambered: true, reserve: 5, elevationMil: 0, windageMil: 0,
    zeroRange: 100, shotsFired: 0, sinceShot: 1e6,
  };
  private lowered = false;
  /** A round is in the air or has just landed: no reload by itself, which would take the eye off the glass */
  watching = false;

  constructor(private readonly audio: AudioSystem) {}

  equip(c: ShooterConfig): void {
    Object.assign(this.state, {
      phase: 'ready', phaseT: 0, phaseDuration: 1, rounds: c.magazine, magazineSize: c.magazine, chambered: true, reserve: c.reserve,
      elevationMil: 0, windageMil: 0, zeroRange: c.zeroRange, shotsFired: 0, sinceShot: 1e6,
    } satisfies RifleState);
  }

  private enter(phase: RiflePhase): void {
    this.state.phase = phase;
    this.state.phaseT = 0;
    this.state.phaseDuration = DURATION[phase] ?? 1;
    if (phase === 'bolt') this.audio.play('bolt-cycle', { volume: 0.8 });
    if (phase === 'bolt' && this.state.shotsFired > 0) this.audio.play('casing', { volume: 0.35, delay: 0.75 });
    if (phase === 'reload') this.audio.play('reload', { volume: 0.8 });
  }

  /** The eye leaves the scope for a reload only; a rested bolt cycle keeps the sight picture. */
  get allowsAim(): boolean {
    return this.state.phase !== 'reload';
  }

  tryFire(): boolean {
    const s = this.state;
    if (s.phase === 'empty') {
      this.audio.play('dry-fire');
      this.reload();
      return false;
    }
    if (s.phase !== 'ready' || !s.chambered) return false;
    s.chambered = false;
    s.rounds--;
    s.shotsFired++;
    s.sinceShot = 0;
    this.enter('recoil');
    return true;
  }

  reload(): void {
    const s = this.state;
    if (s.phase !== 'ready' && s.phase !== 'empty' && !(s.phase === 'recoil' && s.phaseT === 1)) return;
    if (s.reserve <= 0 || s.rounds >= s.magazineSize) return;
    this.enter('reload');
  }

  dial(elevation: number, windage: number): void {
    const s = this.state;
    const e = clamp(Math.round((s.elevationMil + elevation) * 10) / 10, -5, 30);
    const w = clamp(Math.round((s.windageMil + windage) * 10) / 10, -12, 12);
    if (e === s.elevationMil && w === s.windageMil) return;
    s.elevationMil = e;
    s.windageMil = w;
    this.audio.play('turret-click', { volume: 0.5, rate: 1 + (Math.random() - 0.5) * 0.06 });
  }

  update(dt: number): void {
    const s = this.state;
    s.sinceShot += dt;
    if (s.phase === 'ready' || s.phase === 'empty' || s.phase === 'lowered') return;
    s.phaseT = Math.min(1, s.phaseT + dt / s.phaseDuration);
    if (s.phaseT < 1) return;
    if (s.phase === 'recoil') {
      if (s.rounds > 0) this.enter('bolt');
      else if (this.watching && s.reserve > 0) return;
      else this.enter(s.reserve > 0 ? 'reload' : 'empty');
    } else if (s.phase === 'bolt') {
      s.chambered = true;
      this.enter('ready');
    } else if (s.phase === 'reload') {
      const need = Math.min(s.magazineSize - s.rounds, s.reserve);
      s.rounds += need;
      s.reserve -= need;
      s.chambered = false;
      this.enter('bolt');
    }
  }

  get isLowered(): boolean {
    return this.lowered;
  }
}
