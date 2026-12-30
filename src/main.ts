import './core/patchShaders';
import { Game, type GameModules } from './core/game';
import { boxActors, silentAudio } from './core/stubs';
import type { ActorSystem, AudioSystem, ScopeOverlay, WeaponView } from './core/types';
import { missions } from './missions';
import { createUi } from './ui';

type Loader = Record<string, () => Promise<Record<string, unknown>>>;
const optional = async (g: Loader): Promise<Record<string, unknown>> => {
  const load = Object.values(g)[0];
  if (!load) return {};
  try {
    return await load();
  } catch (e) {
    console.error(e);
    return {};
  }
};

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
  const ui = createUi();
  const [weapon, audio, actors] = await Promise.all([
    optional(import.meta.glob('./weapon/index.ts') as Loader), optional(import.meta.glob('./audio/index.ts') as Loader), optional(import.meta.glob('./actors/index.ts') as Loader),
  ]);
  const make = <T>(m: Record<string, unknown>, key: string, ...args: unknown[]): T | null => (typeof m[key] === 'function' ? (m[key] as (...a: unknown[]) => T)(...args) : null);
  const modules: GameModules = {
    ui, missions, audio: make<AudioSystem>(audio, 'createAudioSystem') ?? silentAudio(), weapon: make<WeaponView>(weapon, 'createWeaponView'),
    scope: make<ScopeOverlay>(weapon, 'createScopeOverlay'), spotter: make<ScopeOverlay>(weapon, 'createSpotterOverlay'),
    createActors: (renderer, quality) => make<ActorSystem>(actors, 'createActorSystem', { renderer, quality }) ?? boxActors(),
  };
  const game = new Game(canvas, document.querySelector<HTMLElement>('#ui')!, modules);
  const params = new URLSearchParams(location.search);
  if (import.meta.env.DEV || params.has('debug')) (window as unknown as { game: Game }).game = game;
  const direct = params.get('mission');
  if (direct && (import.meta.env.DEV || params.has('debug'))) await game.debug.start(direct);
  (window as unknown as { __ready: boolean }).__ready = true;
}

void boot();
