import type { MissionDef } from '../core/types';

type Module = { mission: MissionDef };
const IDS = ['m01', 'm02', 'm03', 'm04', 'm05', 'm06', 'm07', 'm08'];

/** `only` restricts development loads to one mission, so that a broken neighbour cannot stop it. */
export async function loadMissions(only?: string | null): Promise<MissionDef[]> {
  let list: MissionDef[];
  if (import.meta.env.DEV) {
    const ids = only ? IDS.filter((id) => id === only) : IDS;
    const loaded = await Promise.allSettled(ids.map((id) => import(/* @vite-ignore */ `/src/missions/${id}.ts`) as Promise<Module>));
    list = loaded.flatMap((r) => (r.status === 'fulfilled' ? [r.value.mission] : (console.warn(String(r.reason)), [])));
    list.push((await import('./range')).range);
  } else {
    const modules = import.meta.glob<Module>('./m[0-9][0-9].ts', { eager: true });
    list = Object.values(modules).map((m) => m.mission);
  }
  return list.sort((a, b) => a.index - b.index);
}
