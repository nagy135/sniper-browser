/** Where the target's chest belongs on the reticle, for the picture in the briefing. */
import { Ballistics, LOAD } from './ballistics';
import { clamp, DEG } from './math';
import type { AimMoment, MissionDef } from './types';

/** The tree ends at 10 mil. Anything close to that has to be dialled. */
const LONGEST_HOLD = 9;
/** Average of the gust noise in `Session.windAt` */
const MEAN_GUST = 0.18;

/** Wind picks up a little away from ground cover. `height` is measured from the shooter's feet, metres. */
export const windFactor = (height: number): number => clamp(0.88 + height * 0.004, 0.75, 1.2);

export interface Hold {
  /** Elevation to dial before aiming, mil. 0 when the turrets stay at zero */
  dial: number;
  /** The chest seen from the centre dot, mil: right and up are positive */
  x: number;
  y: number;
  /** What makes up x, mil: positive is right */
  drift: number;
  lead: number;
}

export function holdFor(m: MissionDef, moment: AimMoment): Hold {
  const incline = moment.inclineDeg * DEG;
  const height = windFactor((moment.range * Math.sin(incline)) / 2);
  const across = (m.wind.speed + m.wind.gust * MEAN_GUST) * height * Math.sin((m.wind.bearingDeg - moment.bearingDeg) * DEG);
  const s = new Ballistics(LOAD, m.env.air).solve(moment.range, incline, across, m.shooter.zeroRange);
  const dial = s.elevationMil > LONGEST_HOLD ? Math.round(s.elevationMil * 10) / 10 : 0;
  const drift = -s.windageMil;
  // The target moves on while the bullet flies, so the chest starts on the side it comes from.
  const lead = (-(moment.across ?? 0) * s.time * 1000) / moment.range;
  return { dial, x: drift + lead, y: dial - s.elevationMil, drift, lead };
}

/** Half the height of the close-up in mil: room for the whole person, the centre dot and the mark. */
export function closeUp(h: Hold, moment: AimMoment): number {
  const metre = 1000 / moment.range;
  return Math.max(Math.abs(h.x) + 0.7 * metre, -h.y + 1.35 * metre, h.y + 0.6 * metre) * 1.18;
}
