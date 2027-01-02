import { describe, expect, it } from 'vitest';
import { Rifle } from '../src/core/rifle';
import type { AudioSystem, ShooterConfig } from '../src/core/types';

const make = (magazine = 1, reserve = 5) => {
  const rifle = new Rifle({ play: () => {} } as unknown as AudioSystem);
  rifle.equip({ magazine, reserve, zeroRange: 100 } as ShooterConfig);
  return rifle;
};
const run = (r: Rifle, seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) r.update(1 / 60); };

describe('rifle', () => {
  it('keeps the eye on the glass until the last round of the magazine has landed', () => {
    const r = make();
    r.watching = true;
    expect(r.tryFire()).toBe(true);
    run(r, 3);
    expect(r.allowsAim).toBe(true);
    expect(r.state.rounds).toBe(0);
    r.watching = false;
    run(r, 0.1);
    expect(r.state.phase).toBe('reload');
    run(r, 5);
    expect(r.state).toMatchObject({ phase: 'ready', rounds: 1, chambered: true });
  });

  it('reloads at once when the player asks for it', () => {
    const r = make();
    r.watching = true;
    r.tryFire();
    run(r, 1);
    r.reload();
    expect(r.state.phase).toBe('reload');
  });

  it('works the bolt as before while rounds are left', () => {
    const r = make(5);
    r.watching = true;
    r.tryFire();
    run(r, 2);
    expect(r.state).toMatchObject({ phase: 'ready', rounds: 4, chambered: true });
  });
});
