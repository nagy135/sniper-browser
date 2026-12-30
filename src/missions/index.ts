import type { MissionDef } from '../core/types';
import { range } from './range';

/** Every `mNN.ts` in this folder exports `mission`. */
const modules = import.meta.glob<{ mission: MissionDef }>('./m[0-9][0-9].ts', { eager: true });

export const missions: MissionDef[] = [range, ...Object.values(modules).map((m) => m.mission)].sort((a, b) => a.index - b.index);
