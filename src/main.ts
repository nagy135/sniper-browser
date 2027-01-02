import './core/patchShaders';
import { createActorSystem } from './actors';
import { createAudioSystem } from './audio';
import { Game } from './core/game';
import { loadMissions } from './missions';
import { createUi } from './ui';
import { createScopeOverlay, createSpotterOverlay, createWeaponView } from './weapon';

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const automation = import.meta.env.DEV || params.has('debug');
  const direct = params.get('mission');
  let missions = await loadMissions(direct);
  if (import.meta.env.DEV && direct && !missions.some((m) => m.id === direct)) missions = await loadMissions();
  const game = new Game(document.querySelector<HTMLCanvasElement>('#view')!, document.querySelector<HTMLElement>('#ui')!, {
    ui: createUi(), audio: createAudioSystem(), weapon: createWeaponView(), scope: createScopeOverlay(), spotter: createSpotterOverlay(),
    createActors: (hasFlag, anisotropy) => createActorSystem({ hasFlag, anisotropy }), missions,
  });
  const hooks = window as unknown as { game?: Game; __ready?: boolean };
  if (automation) hooks.game = game;
  if (automation && direct && missions.some((m) => m.id === direct)) await game.debug.start(direct);
  else {
    const contracts = missions.filter((m) => m.index > 0);
    const first = contracts.find((m) => m.id === direct) ?? contracts.find((m) => !game.progress.completed[m.id]) ?? contracts[0];
    if (first) await game.load(first);
    else game.m.ui.show('title');
  }
  hooks.__ready = true;
}

void boot();
