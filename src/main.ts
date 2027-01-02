import './core/patchShaders';
import { createActorSystem } from './actors';
import { createAudioSystem } from './audio';
import { Game } from './core/game';
import { canRender } from './core/pipeline';
import { loadMissions } from './missions';
import { createUi, showUnsupported } from './ui';
import { createScopeOverlay, createSpotterOverlay, createWeaponView } from './weapon';

const startup = document.getElementById('startup')!;
const root = document.getElementById('ui')!;

function showFailure(message?: string): void {
  if (startup.classList.contains('failed')) return;
  root.inert = true;
  if (message) startup.querySelector('[role=alert] p')!.textContent = message;
  startup.classList.add('failed');
  // A capture request may still be pending when the renderer fails.
  const release = () => { if (document.pointerLockElement) document.exitPointerLock(); };
  document.addEventListener('pointerlockchange', release);
  release();
  startup.querySelector('a')!.focus();
}

// Keep global menu shortcuts from resuming the game behind the recovery screen.
window.addEventListener('keydown', (event) => {
  if (startup.classList.contains('failed')) event.stopImmediatePropagation();
}, true);

async function boot(): Promise<void> {
  const hooks = window as unknown as { game?: Game; __ready?: boolean };
  const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
  let game: Game | undefined;
  canvas.addEventListener('webglcontextlost', () => {
    showFailure('The browser lost its connection to the graphics card.');
    game?.pause();
    // Cancel a pending load or bank a confirmed shot if the replay was interrupted.
    if (game?.mode === 'loading' || game?.session?.confirmed()) game.quitToMenu();
  }, { once: true });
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
  if (startup.classList.contains('failed')) return;
  game = new Game(canvas, root, {
    ui: createUi(), audio: createAudioSystem(), weapon: createWeaponView(), scope: createScopeOverlay(), spotter: createSpotterOverlay(),
    createActors: (hasFlag, anisotropy) => createActorSystem({ hasFlag, anisotropy }), missions,
  });
  if (automation) hooks.game = game;
  if (automation && direct && missions.some((m) => m.id === direct)) await game.debug.start(direct);
  else {
    const contracts = missions.filter((m) => m.index > 0);
    const first = missions.find((m) => m.id === direct && (m.practice || m.index > 0)) ?? contracts.find((m) => !game.progress.completed[m.id]) ?? contracts[0];
    if (first) await game.load(first);
    else game.m.ui.show('title');
  }
  hooks.__ready = true;
}

void boot().catch((error) => {
  console.error(error);
  showFailure();
});
