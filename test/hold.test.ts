import { describe, expect, it } from 'vitest';
import { holdFor } from '../src/core/hold';
import type { MissionDef } from '../src/core/types';

const files = import.meta.glob<{ mission: MissionDef }>('../src/missions/m0?.ts', { eager: true });
const pictures = Object.keys(import.meta.glob('../public/assets/ui/aim-*.webp'));
const missions = Object.values(files).map((f) => f.mission);
const hold = (id: string, i = 0) => { const m = missions.find((x) => x.id === id)!; return holdFor(m, m.aim[i]); };

describe('where to aim', () => {
  it('has pictures for every moment of every mission', () => {
    expect(missions).toHaveLength(8);
    for (const m of missions) {
      expect(m.aim.length).toBeGreaterThan(0);
      m.aim.forEach((_, i) => { for (const kind of ['', '-wide']) expect(pictures).toContain(`../public/assets/ui/aim-${m.id}-${i + 1}${kind}.webp`); });
    }
  });
  it('is dead on where the rifle is zeroed for the range and the air is calm', () => {
    expect(Math.hypot(hold('m01').x, hold('m01').y)).toBeLessThan(0.12);
  });
  it('puts the chest low for drop and downwind for drift', () => {
    const h = hold('m03');
    expect(h.dial).toBe(0);
    expect(h.y).toBeCloseTo(-2.7, 1);
    expect(h.x).toBeGreaterThan(0.3); // the wind blows to the right
  });
  it('leads a moving target: the chest starts on the side it comes from', () => {
    expect(hold('m07', 0).lead).toBeCloseTo(0);
    expect(hold('m07', 1).lead).toBeCloseTo(-2.75, 1);
  });
  it('dials what the marks cannot show', () => {
    expect(hold('m08').dial).toBeCloseTo(10.7, 1);
    expect(Math.abs(hold('m08').y)).toBeLessThan(0.06);
  });
});
