import { describe, expect, it } from 'vitest';
import { score } from '../src/core/score';
import type { ShotRecord } from '../src/core/types';
import { debrief } from '../src/ui/screens';

const wound: ShotRecord = {
  outcome: 'target', zone: 'arm', range: 300, flightTime: 0.39, impactVelocity: 690, drop: 0.8, windDrift: 0.05,
  magnification: 8, stance: 'prone', heldBreath: true, high: 0, heartRate: 69,
};
const miss: ShotRecord = { ...wound, outcome: 'miss', zone: undefined, range: 500, flightTime: 0.72, miss: 'High and left' };
const report = (shots: ShotRecord[], success = false, shotsFired = shots.length) => debrief(score({
  missionId: 'm01', time: 23, difficulty: 'marksman', detected: false, extra: [], success, shots, shotsFired, reason: '',
}), undefined, false);

describe('mission report', () => {
  it('shows the last resolved miss after a wound', () => {
    const html = report([wound, miss]);
    expect(html).toContain('Last shot');
    expect(html).toContain('High and left');
    expect(html).toContain('0.72 s');
  });

  it('shows the guard hit that ended the attempt', () => {
    const html = report([wound, { ...wound, outcome: 'guard', flightTime: 0.31 }]);
    expect(html).toContain('Guard');
    expect(html).toContain('0.31 s');
  });

  it('reports the winning shot even if an earlier miss landed later', () => {
    const html = report([wound, { ...wound, zone: 'chest', flightTime: 0.35 }, miss], true, 4);
    expect(html).toContain('Chest');
    expect(html).toContain('0.35 s');
    expect(html).toContain('Shots fired</dt><dd>4');
  });

  it('distinguishes no shots from an airborne round', () => {
    expect(report([])).toContain('No shots fired');
    expect(report([], false, 1)).toContain('No impact recorded');
  });
});
