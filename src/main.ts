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
  const missions = await loadMissions(params.get('mission'));
  const game = new Game(document.querySelector<HTMLCanvasElement>('#view')!, document.querySelector<HTMLElement>('#ui')!, {
    ui: createUi(), audio: createAudioSystem(), weapon: createWeaponView(), scope: createScopeOverlay(), spotter: createSpotterOverlay(),
    createActors: (hasFlag, anisotropy) => createActorSystem({ hasFlag, anisotropy }), missions,
  });
  const hooks = window as unknown as { game?: Game; __ready?: boolean };
  if (automation) {
    hooks.game = game;
    const direct = params.get('mission');
    if (direct) await game.debug.start(direct);
  }
  hooks.__ready = true;
}

void boot();
