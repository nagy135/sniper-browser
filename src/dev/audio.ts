/** Listening bench and offline renderer for src/audio. Open /dev-audio.html on the dev server. */
import * as THREE from 'three';
import type { AmbienceConfig, OneShot, SurfaceKind } from '../core/types.ts';
import { createAudioSystem, type GameAudio, type LoopName } from '../audio/index.ts';
import type { Space } from '../audio/dsp.ts';

const SHOTS: Record<string, OneShot[]> = {
  Rifle: ['shot', 'shot-suppressed', 'bolt-open', 'bolt-close', 'bolt-cycle', 'reload', 'dry-fire', 'casing', 'turret-click', 'zoom', 'scope-in', 'scope-out', 'range-beep'],
  Body: ['breath-in', 'breath-out', 'breath-gasp', 'heartbeat', 'cloth', 'footstep', 'crawl'],
  Bullet: ['impact', 'glass-break', 'bullet-crack', 'bullet-fly', 'body-fall'],
  World: ['thunder', 'ship-horn', 'dog-bark', 'alarm', 'crowd-panic', 'radio-open', 'radio-close'],
  Interface: ['ui-hover', 'ui-click', 'ui-confirm', 'ui-back', 'success', 'fail'],
};
const SURFACES: SurfaceKind[] = ['dirt', 'grass', 'sand', 'snow', 'rock', 'concrete', 'metal', 'wood', 'glass', 'water', 'brick', 'plaster', 'foliage', 'fabric'];
const LOOPS: LoopName[] = ['engine', 'generator', 'train', 'music-party', 'crane', 'boat', 'helicopter', 'machinery'];
const BEDS: (keyof AmbienceConfig)[] = ['wind', 'rain', 'birds', 'crickets', 'city', 'crowd', 'water', 'industrial', 'music'];

const audio = createAudioSystem(), camera = new THREE.PerspectiveCamera(), app = document.querySelector('#app')!, stat = document.querySelector('#stat')!;
const state = { distance: 0, surface: 'concrete' as SurfaceKind, space: 'open' as Space };
const ambience: AmbienceConfig = {};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] => Object.assign(document.createElement(tag), { textContent: text });
const section = (title: string): HTMLElement => { const d = el('div'); d.append(el('h2', title)); app.append(d); return d; };
const slider = (host: HTMLElement, name: string, min: number, max: number, value: number, on: (v: number) => void): void => {
  const l = el('label'), i = el('input'), o = el('output', String(value));
  Object.assign(i, { type: 'range', min, max, step: (max - min) / 100 }); i.value = String(value);
  i.oninput = () => { o.textContent = (+i.value).toFixed(max > 10 ? 0 : 2); on(+i.value); };
  l.append(el('span', name), i, o); host.append(l);
};
const choice = <T extends string>(host: HTMLElement, name: string, items: T[], value: T, on: (v: T) => void): void => {
  const s = el('select'); s.ariaLabel = name;
  for (const x of items) s.append(new Option(x, x, x === value, x === value));
  s.onchange = () => on(s.value as T); host.append(s);
};
const at = (d: number): THREE.Vector3 | undefined => (d > 0 ? new THREE.Vector3(d * 0.35, 0, -d * 0.94) : undefined);

const setup = section('Conditions');
choice(setup, 'surface', SURFACES, state.surface, (v) => { state.surface = v; });
choice(setup, 'reverb', ['open', 'urban', 'valley', 'indoor'], state.space, (v) => { state.space = v; audio.setSpace(v); });
slider(setup, 'distance m', 0, 1200, 0, (v) => { state.distance = v; });
slider(setup, 'focus', 0, 1, 0, (v) => audio.focus(v));
slider(setup, 'time scale', 0.05, 1, 1, (v) => audio.timeScale(v));
for (const [title, names] of Object.entries(SHOTS)) {
  const s = section(title);
  for (const n of names) { const b = el('button', n); b.onclick = () => audio.play(n, { surface: state.surface, reverb: state.space, position: at(state.distance) }); s.append(b); }
}
const loops = section('Loops');
for (const n of LOOPS) {
  const b = el('button', n);
  let h: ReturnType<GameAudio['loop']> | null = null;
  b.onclick = () => { if (h) { h.stop(); h = null; } else h = audio.loop(n, { position: at(Math.max(20, state.distance)) }); b.classList.toggle('on', !!h); };
  loops.append(b);
}
const amb = section('Ambience');
for (const n of BEDS) slider(amb, n, 0, 1, 0, (v) => { ambience[n] = v; audio.ambience(ambience, 0.5); });

let last = performance.now();
const tick = (now: number): void => {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  audio.setListener(camera); audio.update(dt);
  const s = audio.stats();
  stat.textContent = `${s.state} · ${s.voices} voices · ${s.loops} loops · ${s.beds} beds`;
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);

/* ------------------------------------------------ offline verification */
export interface RenderStep {
  at: number;
  play?: OneShot;
  surface?: SurfaceKind;
  space?: Space;
  distance?: number;
  ambience?: AmbienceConfig;
  fade?: number;
  loop?: LoopName;
  moveTo?: number;
  focus?: number;
  timeScale?: number;
  stopAll?: boolean;
}
/** Run a timeline through the complete mixer and return 16-bit stereo PCM as base64 */
async function render(seconds: number, steps: RenderStep[], master = 1): Promise<string> {
  const ctx = new OfflineAudioContext(2, seconds * 48000, 48000), sys = createAudioSystem(ctx);
  await sys.ready;
  await sys.resume();
  sys.setVolumes({ master, effects: 1, ambience: 1, radio: 1 });
  sys.setListener(camera);
  const todo = [...steps].sort((a, b) => a.at - b.at), handles: { h: ReturnType<GameAudio['loop']>; from: number; to: number; t: number }[] = [], dt = 0.032;
  const run = async (t: number): Promise<void> => {
    while (todo.length && todo[0]!.at <= t + 1e-6) {
      const s = todo.shift()!;
      if (s.space) sys.setSpace(s.space);
      if (s.ambience) sys.ambience(s.ambience, s.fade ?? 0.2);
      if (s.focus !== undefined) sys.focus(s.focus);
      if (s.timeScale !== undefined) sys.timeScale(s.timeScale);
      if (s.stopAll) sys.stopAll();
      if (s.loop) handles.push({ h: sys.loop(s.loop, { position: at(s.distance ?? 20) }), from: s.distance ?? 20, to: s.moveTo ?? s.distance ?? 20, t });
      if (s.play) sys.play(s.play, { surface: s.surface, position: at(s.distance ?? 0) });
      if (s.loop || s.ambience) await new Promise((r) => setTimeout(r, 1800)); // let files decode while the clock is held
    }
    for (const h of handles) h.h.move(at(h.from + ((h.to - h.from) * (t - h.t)) / (seconds - h.t)) ?? new THREE.Vector3());
    sys.update(dt);
  };
  for (let t = dt; t < seconds; t += dt) void ctx.suspend(t).then(() => run(t)).then(() => ctx.resume());
  await run(0);
  const b = await ctx.startRendering(), l = b.getChannelData(0), r = b.getChannelData(1), pcm = new Int16Array(l.length * 2);
  for (let i = 0; i < l.length; i++) { pcm[i * 2] = Math.max(-1, Math.min(1, l[i]!)) * 32767; pcm[i * 2 + 1] = Math.max(-1, Math.min(1, r[i]!)) * 32767; }
  const bytes = new Uint8Array(pcm.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}
Object.assign(window, { __audio: audio, __render: render });
void audio.ready.then(() => { (window as unknown as { __ready: boolean }).__ready = true; });
