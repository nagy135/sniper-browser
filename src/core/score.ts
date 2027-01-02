import type { ActorRole, BodyZone, Difficulty, MissionResult, ShotRecord } from './types';

export interface ScoreInput {
  missionId: string;
  success: boolean;
  reason: string;
  time: number;
  /** Includes rounds still airborne when the result was confirmed. */
  shotsFired: number;
  shots: ShotRecord[];
  detected: boolean;
  difficulty: Difficulty;
  extra: { label: string; value: string }[];
}

const ZONE_POINTS: Record<BodyZone, number> = { head: 500, neck: 450, chest: 350, abdomen: 200, pelvis: 150, arm: 60, leg: 60 };
const ZONE_NAME: Record<BodyZone, string> = { head: 'Head', neck: 'Neck', chest: 'Chest', abdomen: 'Abdomen', pelvis: 'Pelvis', arm: 'Arm', leg: 'Leg' };
const MULTIPLIER: Record<Difficulty, number> = { recruit: 0.8, marksman: 1, ghost: 1.35 };

export function lethal(zone: BodyZone): boolean {
  return zone !== 'arm' && zone !== 'leg';
}

export function outcomeOf(role: ActorRole): ShotRecord['outcome'] {
  return role;
}

const TORN: Record<string, string> = { UpperArm: 'Arm', Forearm: 'Forearm', Hand: 'Hand', Thigh: 'Leg', Calf: 'Lower leg', Foot: 'Foot' };
/** What a round that struck this bone takes off, in words */
export const tornPart = (bone: string | undefined): string | undefined => (bone ? TORN[bone.slice(2)] : undefined);

/** What a hit does. A lost leg puts anyone on the ground at once; a lost arm leaves a few seconds on their feet. */
export function effect(hit: { zone: BodyZone }): 'dead' | 'bleeding' {
  return hit.zone === 'arm' ? 'bleeding' : 'dead';
}

const settles = (s: ShotRecord): boolean => s.outcome === 'target' && (s.fatal ?? (s.zone !== undefined && lethal(s.zone)));

/** Shots are recorded in arrival order. A previous miss can land after the winning hit. */
export function reportShot({ success, shots }: Pick<MissionResult, 'success' | 'shots'>): ShotRecord | undefined {
  if (!success) return shots.at(-1);
  return shots.find(settles) ?? shots.at(-1);
}

export function score(i: ScoreInput): MissionResult {
  const breakdown: MissionResult['breakdown'] = [];
  let total = 0;
  let stars: MissionResult['rating'] = 0;
  if (i.success) {
    const last = reportShot(i);
    if (!last) throw new Error('A successful mission requires a confirmed shot');
    const add = (label: string, value: string, points: number) => {
      breakdown.push({ label, value, points });
      total += points;
    };
    add('Contract', 'Complete', 1000);
    add('Range', `${Math.round(last.range)} m`, Math.round(last.range * 1.2));
    const first = i.shotsFired === 1;
    add('Rounds used', first ? 'One' : String(i.shotsFired), first ? 800 : Math.max(0, 300 - i.shotsFired * 100));
    if (last.zone) add('Placement', last.severed && !lethal(last.zone) ? `${last.severed} torn off` : ZONE_NAME[last.zone], ZONE_POINTS[last.zone]);
    add('Shot heard', i.detected ? 'Yes' : 'No', i.detected ? 0 : 400);
    const pace = Math.max(0, Math.round(300 - i.time / 2));
    add('Time', `${Math.floor(i.time / 60)}:${String(Math.floor(i.time % 60)).padStart(2, '0')}`, pace);
    if (MULTIPLIER[i.difficulty] !== 1) {
      const bonus = Math.round(total * (MULTIPLIER[i.difficulty] - 1));
      add('Difficulty', i.difficulty === 'ghost' ? 'Ghost' : 'Recruit', bonus);
    }
    const clean = last.zone === 'head' || last.zone === 'neck' || last.zone === 'chest';
    stars = (1 + (first ? 1 : 0) + (first && clean && !i.detected ? 1 : 0)) as MissionResult['rating'];
  }
  return { missionId: i.missionId, success: i.success, reason: i.reason, time: i.time, shotsFired: i.shotsFired, shots: i.shots, detected: i.detected, rating: stars, score: total, breakdown, extra: i.extra };
}
