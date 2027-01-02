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

describe('campaign progress', () => {
  const win = score({
    missionId: 'm08', time: 23, difficulty: 'marksman', detected: false, extra: [], success: true,
    shots: [{ ...wound, zone: 'chest' }], shotsFired: 1, reason: '',
  });

  it('returns to Missions after completing the campaign and shows the improvement', () => {
    const html = debrief(win, undefined, false, { campaignStars: 21, previousBest: win.score - 100 });
    expect(html).toContain('21/24 stars');
    expect(html).toContain('data-act="to-missions" data-autofocus>Missions');
    expect(html.match(/data-act="to-missions"/g)).toHaveLength(1);
    expect(html).toContain('New personal best · +100');
  });

  it('keeps Next mission available and reports the previous best on a replay', () => {
    const html = debrief(win, undefined, true, { previousBest: 99999 });
    expect(html).toContain('Personal best · 99,999');
    expect(html).toContain('data-act="next" data-autofocus>Next mission');
    expect(html).not.toContain('Campaign complete');
    expect(debrief(win, undefined, true)).not.toContain('personal-best');
  });
});
