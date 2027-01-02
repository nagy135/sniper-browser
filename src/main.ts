import './core/patchShaders';
import { createActorSystem } from './actors';
import { createAudioSystem } from './audio';
import { Game } from './core/game';
import { canRender } from './core/pipeline';
import { loadMissions } from './missions';
import { createUi, showUnsupported } from './ui';
import { createScopeOverlay, createSpotterOverlay, createWeaponView } from './weapon';

async function boot(): Promise<void> {
  const hooks = window as unknown as { game?: Game; __ready?: boolean };
  const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
  const root = document.querySelector<HTMLElement>('#ui')!;
  const touchOnly = navigator.maxTouchPoints > 0 && !matchMedia('(any-pointer: fine)').matches;
  if (touchOnly || !canRender(canvas)) {
    showUnsupported(root, touchOnly ? 'touch' : 'webgl');
    hooks.__ready = true;
    return;
  }
  const params = new URLSearchParams(location.search);
  const automation = import.meta.env.DEV || params.has('debug');
  const direct = params.get('mission');
  let missions = await loadMissions(direct);
  if (import.meta.env.DEV && direct && !missions.some((m) => m.id === direct)) missions = await loadMissions();
  const game = new Game(canvas, root, {
    ui: createUi(), audio: createAudioSystem(), weapon: createWeaponView(), scope: createScopeOverlay(), spotter: createSpotterOverlay(),
    createActors: (hasFlag, anisotropy) => createActorSystem({ hasFlag, anisotropy }), missions,
  });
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

void boot().catch((error) => {
  console.error(error);
  document.getElementById('startup')?.classList.add('failed');
});
