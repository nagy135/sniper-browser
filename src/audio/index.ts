import * as THREE from 'three';
import type { AmbienceConfig, AudioSystem, OneShot, SurfaceKind } from '../core/types.ts';
import { Bank, type Clip } from './bank.ts';
import { impulse, type Space } from './dsp.ts';

export type LoopName = Parameters<AudioSystem['loop']>[0];
type PlayOptions = NonNullable<Parameters<AudioSystem['play']>[1]>;
type BusName = 'world' | 'self' | 'heart' | 'ambience' | 'radio' | 'ui';

/** The contract plus a few optional helpers for the game core. */
export interface GameAudio extends AudioSystem {
  /** Default reverb for this mission. Used whenever play() gets no `reverb`. */
  setSpace(space: Space): void;
  /** Fade out every voice, loop and bed, e.g. when leaving a mission. Handles become inert. */
  stopAll(fadeSeconds?: number): void;
  /** Silence the world while a menu is open. Interface sounds stay audible. */
  setPaused(paused: boolean): void;
  /** Resolves once the frequently used one-shots are decoded. */
  readonly ready: Promise<void>;
  /** 'idle' until the first user gesture */
  readonly state: AudioContextState | 'idle';
  /** Diagnostics for the dev page */
  stats(): { voices: number; loops: number; beds: number; state: string };
}

const SPEED_OF_SOUND = 343;
const MAX_VOICES = 40;
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
const rand = (a: number, b: number): number => a + Math.random() * (b - a);

interface Def {
  gain: number;
  bus?: BusName;
  /** Panner reference distance in metres */
  ref?: number;
  /** < 1 keeps distant events audible, which real hearing does and an inverse law through speakers does not */
  roll?: number;
  /** Random pitch and level spread */
  vary?: number;
  /** Reverb send */
  send?: number;
  /** Higher survives voice stealing */
  prio?: number;
  max?: number;
  /** Sound travels at 343 m/s to the listener (default true for positioned world sounds) */
  travel?: boolean;
}

const DEF: Record<OneShot, Def> = {
  shot: { gain: 1, bus: 'self', prio: 10, ref: 60, roll: 0.7 },
  'shot-suppressed': { gain: 0.5, bus: 'self', prio: 10, ref: 20, roll: 0.9 },
  'bolt-open': { gain: 0.34, bus: 'self', vary: 0.03, prio: 6, send: 0.05 },
  'bolt-close': { gain: 0.36, bus: 'self', vary: 0.03, prio: 6, send: 0.05 },
  'bolt-cycle': { gain: 0.36, bus: 'self', vary: 0.02, prio: 6, send: 0.05 },
  reload: { gain: 0.32, bus: 'self', prio: 6, send: 0.05 },
  'dry-fire': { gain: 0.26, bus: 'self', vary: 0.02, prio: 6 },
  casing: { gain: 0.15, bus: 'self', vary: 0.06, prio: 3, send: 0.06, ref: 1.5 },
  'turret-click': { gain: 0.2, bus: 'self', vary: 0.03, prio: 5, max: 6 },
  zoom: { gain: 0.07, bus: 'self', vary: 0.05, prio: 2, max: 2 },
  'scope-in': { gain: 0.09, bus: 'self', vary: 0.06, prio: 3, max: 2 },
  'scope-out': { gain: 0.08, bus: 'self', vary: 0.06, prio: 3, max: 2 },
  'breath-in': { gain: 0.09, bus: 'heart', vary: 0.04, prio: 5, max: 2 },
  'breath-out': { gain: 0.1, bus: 'heart', vary: 0.04, prio: 5, max: 2 },
  'breath-gasp': { gain: 0.2, bus: 'heart', vary: 0.03, prio: 7, max: 1 },
  heartbeat: { gain: 0.2, bus: 'heart', vary: 0.015, prio: 6, max: 3 },
  cloth: { gain: 0.09, bus: 'self', vary: 0.1, prio: 2, max: 3 },
  footstep: { gain: 0.14, bus: 'self', vary: 0.07, prio: 3, ref: 2.5, max: 10 },
  crawl: { gain: 0.13, bus: 'self', vary: 0.08, prio: 3, max: 2 },
  'range-beep': { gain: 0.05, bus: 'self', prio: 5, max: 2 },
  'radio-open': { gain: 0.16, bus: 'radio', vary: 0.02, prio: 8, max: 2 },
  'radio-close': { gain: 0.15, bus: 'radio', vary: 0.02, prio: 8, max: 2 },
  impact: { gain: 0.95, vary: 0.08, ref: 45, roll: 0.75, send: 0.3, prio: 8 },
  'flesh-hit': { gain: 0.68, vary: 0.045, ref: 95, roll: 0.41, send: 0.18, prio: 9 },
  'limb-torn': { gain: 0.68, vary: 0.04, ref: 95, roll: 0.41, send: 0.18, prio: 9 },
  'gore-drop': { gain: 0.52, vary: 0.065, ref: 95, roll: 0.43, send: 0.12, prio: 7 },
  'glass-break': { gain: 0.9, vary: 0.04, ref: 45, roll: 0.75, send: 0.25, prio: 7 },
  'bullet-crack': { gain: 0.6, vary: 0.05, ref: 6, send: 0.3, prio: 8 },
  'bullet-fly': { gain: 0.38, bus: 'self', prio: 9, max: 1 },
  'body-fall': { gain: 0.8, vary: 0.05, ref: 30, roll: 0.8, send: 0.15, prio: 7 },
  thunder: { gain: 0.7, vary: 0.06, ref: 900, roll: 0.6, prio: 9, max: 3 },
  'ship-horn': { gain: 0.62, ref: 220, roll: 0.6, prio: 9, max: 2 },
  'dog-bark': { gain: 0.5, vary: 0.05, ref: 25, roll: 0.8, send: 0.35, prio: 4 },
  alarm: { gain: 0.3, ref: 70, roll: 0.7, send: 0.3, prio: 7, max: 1 },
  'crowd-panic': { gain: 0.42, ref: 60, roll: 0.7, send: 0.2, prio: 7, max: 1 },
  'ui-hover': { gain: 0.035, bus: 'ui', max: 2, prio: 1 },
  'ui-click': { gain: 0.09, bus: 'ui', max: 3, prio: 4 },
  'ui-confirm': { gain: 0.16, bus: 'ui', max: 2, prio: 4 },
  'ui-back': { gain: 0.09, bus: 'ui', max: 2, prio: 4 },
  success: { gain: 0.24, bus: 'ui', max: 1, prio: 9 },
  fail: { gain: 0.3, bus: 'ui', max: 1, prio: 9 },
};

const STEP: Record<SurfaceKind, string> = { dirt: 'dirt', grass: 'grass', sand: 'sand', snow: 'snow', rock: 'rock', concrete: 'rock', brick: 'rock', plaster: 'rock', glass: 'rock', metal: 'metal', wood: 'wood', water: 'water', foliage: 'grass', fabric: 'grass' };
const IMPACT: Record<SurfaceKind, string> = { dirt: 'soft', grass: 'soft', sand: 'soft', foliage: 'soft', snow: 'snow', rock: 'stone', concrete: 'stone', brick: 'stone', plaster: 'stone', metal: 'metal', wood: 'wood', glass: 'glass', water: 'water', fabric: 'flesh' };
const CASING: Record<SurfaceKind, string> = { dirt: 'soft', grass: 'soft', sand: 'soft', snow: 'soft', foliage: 'soft', fabric: 'soft', water: 'soft', wood: 'wood', metal: 'metal', rock: 'hard', concrete: 'hard', brick: 'hard', plaster: 'hard', glass: 'hard' };

const LOOPS: Record<LoopName, { gain: number; ref: number; roll: number; near: number; fall: number; floor: number }> = {
  engine: { gain: 0.4, ref: 14, roll: 0.9, near: 9000, fall: 260, floor: 420 },
  generator: { gain: 0.6, ref: 12, roll: 0.9, near: 9000, fall: 260, floor: 420 },
  train: { gain: 0.95, ref: 45, roll: 0.75, near: 12000, fall: 320, floor: 420 },
  'music-party': { gain: 0.75, ref: 45, roll: 0.8, near: 7000, fall: 130, floor: 230 },
  crane: { gain: 0.17, ref: 28, roll: 0.85, near: 9000, fall: 300, floor: 500 },
  boat: { gain: 0.55, ref: 28, roll: 0.8, near: 9000, fall: 320, floor: 480 },
  helicopter: { gain: 0.8, ref: 70, roll: 0.7, near: 10000, fall: 420, floor: 300 },
  machinery: { gain: 0.45, ref: 22, roll: 0.85, near: 8000, fall: 260, floor: 400 },
};
type BedName = keyof AmbienceConfig;
const BEDS: Record<BedName, number> = { wind: 0.5, rain: 0.5, birds: 0.34, crickets: 0.2, city: 0.4, crowd: 0.4, water: 0.42, industrial: 0.34, music: 0.3 };
/** Occasional distant events that keep a bed from feeling like a loop: id, mean seconds between, level, distance range */
const ACCENTS: Partial<Record<BedName, [string, number, number, number, number][]>> = {
  birds: [['accent-bird', 5, 0.5, 18, 90]],
  city: [['accent-car', 15, 0.5, 80, 220], ['dog-bark', 48, 0.5, 160, 320]],
  crowd: [['accent-clink', 7, 0.3, 25, 70]],
  industrial: [['accent-clang', 11, 0.6, 60, 200]],
  water: [['accent-splash', 9, 0.3, 12, 50]],
};

const CORE = ['shot-body', 'tail-open', 'tail-urban', 'tail-valley', 'tail-indoor', 'shot-suppressed', 'bolt-open', 'bolt-close', 'bolt-cycle', 'mag-out', 'mag-in', 'dry-fire', 'turret-click', 'zoom', 'cloth', 'crawl',
  'casing-hard', 'casing-metal', 'casing-wood', 'casing-soft', 'breath-in', 'breath-out', 'breath-gasp', 'heartbeat', 'radio-open', 'radio-close', 'radio-bed', 'range-beep', 'glass-break', 'bullet-crack', 'bullet-fly', 'body-fall',
  'ui-hover', 'ui-click', 'ui-confirm', 'ui-back', 'success', 'fail', 'step-dirt', 'step-grass', 'step-sand', 'step-snow', 'step-rock', 'step-metal', 'step-wood', 'step-water',
  'impact-soft', 'impact-snow', 'impact-stone', 'impact-metal', 'impact-wood', 'impact-water', 'impact-flesh', 'flesh-hit', 'limb-torn', 'gore-drop', 'crowd-panic', 'alarm', 'dog-bark', 'ship-horn', 'thunder'];
const UI_FIRST = ['ui-hover', 'ui-click', 'ui-confirm', 'ui-back'];

interface Voice {
  name: string;
  prio: number;
  started: number;
  rate: number;
  src: AudioBufferSourceNode;
  out: GainNode;
  nodes: AudioNode[];
  /** UI sounds ignore the kill-cam time scale */
  scaled: boolean;
  ended: boolean;
}

interface LoopState {
  name: LoopName;
  position: THREE.Vector3 | null;
  last: THREE.Vector3 | null;
  speed: number;
  level: number;
  ref: number;
  stopped: boolean;
  node: { src: AudioBufferSourceNode; gain: GainNode; lp: BiquadFilterNode; pan: PannerNode | null } | null;
}

interface BedState {
  target: number;
  current: number;
  fade: number;
  node: { src: AudioBufferSourceNode; gain: GainNode; lp: BiquadFilterNode } | null;
  loading: boolean;
}

interface Graph {
  ctx: BaseAudioContext;
  bus: Record<BusName, GainNode>;
  volume: { master: GainNode; effects: GainNode; world: GainNode; ambience: GainNode; radio: GainNode };
  worldFilter: BiquadFilterNode;
  ambienceFilter: BiquadFilterNode;
  duck: GainNode;
  heart: GainNode;
  reverbIn: Partial<Record<Space, GainNode>>;
}

function buildGraph(ctx: BaseAudioContext): Graph {
  const gain = (v = 1): GainNode => { const g = ctx.createGain(); g.gain.value = v; return g; };
  const lowpass = (): BiquadFilterNode => { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 20000; f.Q.value = 0.3; return f; };
  const master = gain(), effects = gain(), world = gain(), ambience = gain(), radio = gain(), duck = gain(), heart = gain(0.55);
  const worldFilter = lowpass(), ambienceFilter = lowpass();
  const bus = { world: gain(), self: gain(), heart: gain(), ambience: gain(), radio: gain(), ui: gain() };
  bus.world.connect(world).connect(worldFilter).connect(effects);
  bus.self.connect(effects);
  bus.heart.connect(heart).connect(effects);
  bus.ui.connect(effects);
  bus.ambience.connect(ambienceFilter).connect(duck).connect(ambience).connect(master);
  effects.connect(master);
  bus.radio.connect(radio).connect(master);
  // Gentle glue, then a brick wall. DynamicsCompressor adds make-up gain by itself, `trim` undoes it.
  // The 0.5 in front of the shaper keeps ±2 inside its ±1 input range.
  const glue = ctx.createDynamicsCompressor(), wall = ctx.createDynamicsCompressor(), trim = gain(0.62), clip = ctx.createWaveShaper();
  glue.threshold.value = -16; glue.knee.value = 14; glue.ratio.value = 2.4; glue.attack.value = 0.012; glue.release.value = 0.28;
  wall.threshold.value = -5; wall.knee.value = 2; wall.ratio.value = 20; wall.attack.value = 0.001; wall.release.value = 0.14;
  const N = 4097, curve = new Float32Array(N), knee = 0.62, top = 0.84;
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * 2 - 1, a = Math.abs(x) * 2;
    curve[i] = Math.sign(x) * (a < knee ? a : knee + (top - knee) * Math.tanh((a - knee) / (top - knee)));
  }
  clip.curve = curve;
  clip.oversample = '4x';
  master.connect(glue).connect(trim).connect(wall).connect(gain(0.5)).connect(clip).connect(ctx.destination);
  return { ctx, bus, volume: { master, effects, world, ambience, radio }, worldFilter, ambienceFilter, duck, heart, reverbIn: {} };
}

/** Fixed rate: headsets in call mode offer 16 kHz, which would dull every filter. The browser resamples for the device. */
function openContext(): AudioContext {
  try {
    return new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
  } catch {
    return new AudioContext({ latencyHint: 'interactive' });
  }
}

/** `testContext` renders the same graph offline for verification. */
export function createAudioSystem(testContext?: OfflineAudioContext): GameAudio {
  const bank = new Bank();
  let g: Graph | null = null;
  let live: AudioContext | null = null;
  let volumes = { master: 0.8, effects: 1, ambience: 0.8, radio: 0.9 };
  let space: Space = 'open';
  let focusAmount = 0, scale = 1, open = 1;
  let clock = 0;
  const voices = new Set<Voice>(), loops = new Set<LoopState>(), lastVariant = new Map<string, number>();
  const pending = new Set<Emit>();
  const beds = new Map<BedName, BedState>();
  const accentAt = new Map<string, number>();
  const ear = new THREE.Vector3(), forward = new THREE.Vector3(0, 0, -1), up = new THREE.Vector3(0, 1, 0), tmp = new THREE.Vector3();

  const ready = bank.preload(UI_FIRST).then(() => bank.preload(CORE));

  /* ------------------------------------------------------------ context */
  const running = (): boolean => !!g && (!!testContext || live?.state === 'running');
  const pitch = (): number => clamp(scale ** 0.55, 0.3, 1.5);

  function ensure(): Graph {
    if (g) return g;
    const ctx = testContext ?? (live = openContext());
    g = buildGraph(ctx);
    applyVolumes(0);
    applyFocus(0);
    for (const l of loops) void startLoop(l);
    for (const k of beds.keys()) void startBed(k);
    return g;
  }

  async function resume(): Promise<void> {
    ensure();
    if (live && live.state !== 'running' && !document.hidden) await live.resume().catch(() => undefined);
  }

  const gesture = (): void => { void resume(); };
  const visibility = (): void => {
    if (!live) return;
    if (document.hidden) void live.suspend().catch(() => undefined);
    else void live.resume().catch(() => undefined);
  };
  if (!testContext) {
    // Stay registered: iOS and Safari may interrupt the context at any time
    for (const e of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(e, gesture, { capture: true, passive: true });
    document.addEventListener('visibilitychange', visibility);
  }

  const glideTo = (p: AudioParam, v: number, tau: number): void => {
    const now = g!.ctx.currentTime;
    p.cancelScheduledValues(now);
    if (tau <= 0) p.setValueAtTime(v, now);
    else p.setTargetAtTime(v, now, tau);
  };

  function applyVolumes(tau: number): void {
    if (!g) return;
    const curve = (v: number): number => clamp(v, 0, 1) ** 1.6; // perceptual slider
    glideTo(g.volume.master.gain, curve(volumes.master), tau);
    glideTo(g.volume.effects.gain, curve(volumes.effects), tau);
    glideTo(g.volume.ambience.gain, curve(volumes.ambience), tau);
    glideTo(g.volume.radio.gain, curve(volumes.radio), tau);
  }

  function applyFocus(tau: number): void {
    if (!g) return;
    const f = focusAmount, slow = clamp(1 - scale, 0, 1);
    const cut = 20000 * (900 / 20000) ** Math.max(f * 0.92, slow * 0.8);
    glideTo(g.worldFilter.frequency, cut, tau);
    glideTo(g.ambienceFilter.frequency, cut * 0.8, tau);
    glideTo(g.volume.world.gain, open * (1 - 0.3 * f), tau);
    glideTo(g.bus.self.gain, open, tau);
    glideTo(g.bus.ambience.gain, open * (1 - 0.5 * f) * (1 - 0.45 * slow), tau);
    glideTo(g.heart.gain, open * (0.5 + 0.8 * f), tau);
  }

  /* ------------------------------------------------------------ reverb */
  function reverb(s: Space): GainNode {
    const gr = g!, have = gr.reverbIn[s];
    if (have) return have;
    const ctx = gr.ctx, input = ctx.createGain(), conv = ctx.createConvolver(), ir = impulse(s);
    const b = new AudioBuffer({ length: ir[0].length, numberOfChannels: 2, sampleRate: 48000 });
    b.copyToChannel(ir[0], 0); b.copyToChannel(ir[1], 1);
    let buffer = b;
    if (ctx.sampleRate !== 48000) { // ConvolverNode insists on the context rate
      buffer = new AudioBuffer({ length: Math.floor((b.length * ctx.sampleRate) / 48000), numberOfChannels: 2, sampleRate: ctx.sampleRate });
      for (let c = 0; c < 2; c++) {
        const src = b.getChannelData(c), dst = buffer.getChannelData(c);
        for (let i = 0; i < dst.length; i++) { const p = (i * 48000) / ctx.sampleRate, j = Math.floor(p); dst[i] = src[j]! + ((src[j + 1] ?? 0) - src[j]!) * (p - j); }
      }
    }
    conv.buffer = buffer;
    input.connect(conv).connect(gr.bus.world);
    gr.reverbIn[s] = input;
    return input;
  }

  /* ------------------------------------------------------------ voices */
  function pick(id: string): number {
    const n = bank.variants(id);
    if (n < 2) return 0;
    const last = lastVariant.get(id) ?? -1;
    let v = Math.floor(Math.random() * (last < 0 ? n : n - 1));
    if (last >= 0 && v >= last) v++;
    lastVariant.set(id, v);
    return v;
  }

  function release(v: Voice, seconds: number): void {
    if (v.ended) return;
    v.ended = true;
    voices.delete(v);
    const now = g!.ctx.currentTime;
    v.out.gain.cancelScheduledValues(now);
    if (v.started >= now) return v.src.stop(now);
    v.out.gain.setTargetAtTime(0, now, seconds / 5);
    v.src.stop(now + seconds);
  }

  function makeRoom(name: string, prio: number, max: number): boolean {
    let same = 0, oldest: Voice | null = null, weakest: Voice | null = null;
    for (const v of voices) {
      if (v.name === name) { same++; if (!oldest || v.started < oldest.started) oldest = v; }
      if (!weakest || v.prio < weakest.prio || (v.prio === weakest.prio && v.started < weakest.started)) weakest = v;
    }
    if (same >= max && oldest) release(oldest, 0.03);
    else if (voices.size >= MAX_VOICES && weakest) {
      if (weakest.prio > prio) return false;
      release(weakest, 0.03);
    }
    return true;
  }

  interface Emit { name: string; id: string; bus: BusName; gain: number; rate?: number; delay?: number; prio?: number; max?: number; position?: THREE.Vector3; ref?: number; roll?: number; travel?: boolean; send?: number; space?: Space; lowpass?: number; pan?: number; seconds?: number; attack?: number }

  /** Start one clip. Late decodes still play when they arrive within a moment of the request. */
  function emit(e: Emit): void {
    if (!g || !bank.has(e.id)) return;
    const variant = pick(e.id), clip = bank.get(e.id, variant), asked = performance.now();
    if (clip) return start(e, clip, 0);
    pending.add(e);
    void bank.load(e.id, variant).then((c) => {
      const late = (performance.now() - asked) / 1000;
      if (pending.delete(e) && c && running() && late < 0.25 + (e.delay ?? 0)) start(e, c, late);
    });
  }

  function start(e: Emit, clip: Clip, late: number): void {
    const gr = g!, ctx = gr.ctx, prio = e.prio ?? 3;
    let delay = e.delay ?? 0, distance = 0;
    if (e.position) {
      distance = tmp.copy(e.position).sub(ear).length();
      const ref = e.ref ?? 10;
      if ((e.gain * ref) / (ref + (e.roll ?? 1) * Math.max(0, distance - ref)) < 0.0012) return; // inaudible
      if (e.travel !== false) delay += distance / SPEED_OF_SOUND / clamp(scale, 0.05, 1);
    }
    if (!makeRoom(e.name, prio, e.max ?? 8)) return;
    const src = ctx.createBufferSource(), out = ctx.createGain(), nodes: AudioNode[] = [src, out];
    src.buffer = clip.buffer;
    const scaled = e.bus !== 'ui' && e.bus !== 'radio', rate = e.rate ?? 1;
    src.playbackRate.value = rate * (scaled ? open * pitch() : 1);
    const t = ctx.currentTime + Math.max(0, delay - late);
    let tail: AudioNode = src;
    const cut = Math.min(e.lowpass ?? 20000, e.position ? 700 + 19000 * Math.exp(-distance / 420) : 20000);
    if (cut < 16000) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = cut; lp.Q.value = 0.3;
      tail.connect(lp); tail = lp; nodes.push(lp);
    }
    if (e.attack) { out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(e.gain, t + e.attack); } else out.gain.value = e.gain;
    tail.connect(out);
    let end: AudioNode = out;
    if (e.position && distance > 0.3) {
      const pan = panner(ctx, e.position, e.ref ?? 10, e.roll ?? 1);
      out.connect(pan); end = pan; nodes.push(pan);
    } else if (e.pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = e.pan; out.connect(p); end = p; nodes.push(p);
    }
    end.connect(gr.bus[e.bus]);
    if (e.send) {
      const send = ctx.createGain();
      send.gain.value = e.send * (e.position ? clamp(0.6 + distance / 200, 0.6, 2) : 1);
      end.connect(send).connect(reverb(e.space ?? space));
      nodes.push(send);
    }
    const v: Voice = { name: e.name, prio, started: t, rate, src, out, nodes, scaled, ended: false };
    voices.add(v);
    src.onended = () => { v.ended = true; voices.delete(v); for (const n of nodes) n.disconnect(); };
    if (clip.loopEnd && e.seconds) {
      src.loop = true; src.loopStart = clip.loopStart; src.loopEnd = clip.loopEnd;
      src.start(t, clip.loopStart);
      out.gain.setValueAtTime(e.gain, t + e.seconds - 1.5);
      out.gain.linearRampToValueAtTime(0, t + e.seconds);
      src.stop(t + e.seconds + 0.05);
    } else src.start(t);
  }

  function panner(ctx: BaseAudioContext, p: THREE.Vector3, ref: number, roll: number): PannerNode {
    const pan = ctx.createPanner();
    pan.panningModel = 'equalpower'; pan.distanceModel = 'inverse';
    pan.refDistance = ref; pan.rolloffFactor = roll; pan.maxDistance = 1e5;
    pan.positionX.value = p.x; pan.positionY.value = p.y; pan.positionZ.value = p.z;
    return pan;
  }

  /** Hearing dulls for a moment after a rifle goes off next to you. */
  function duckAfterShot(amount: number): void {
    const p = g!.duck.gain, now = g!.ctx.currentTime;
    p.cancelScheduledValues(now);
    p.setTargetAtTime(1 - amount, now, 0.01);
    p.setTargetAtTime(1, now + 0.55, 0.9);
  }

  function shot(o: PlayOptions, quiet: boolean): void {
    const d = DEF[quiet ? 'shot-suppressed' : 'shot'], vol = d.gain * (o.volume ?? 1), sp = o.reverb ?? space, delay = o.delay ?? 0;
    const rate = (o.rate ?? 1) * rand(0.985, 1.015), far = o.position ? tmp.copy(o.position).sub(ear).length() > 4 : false;
    const place = far ? { position: o.position, ref: d.ref, roll: d.roll, bus: 'world' as const } : { bus: 'self' as const };
    if (quiet) {
      emit({ name: 'shot', id: 'shot-suppressed', gain: vol, rate, delay, prio: 10, ...place });
      emit({ name: 'tail', id: `tail-${sp}`, gain: vol * 0.13, rate: rate * 1.12, delay, prio: 9, max: 2, lowpass: 1500, ...place });
    } else {
      emit({ name: 'shot', id: 'shot-body', gain: vol, rate, delay, prio: 10, ...place });
      emit({ name: 'tail', id: `tail-${sp}`, gain: vol * (sp === 'indoor' ? 0.42 : 0.34), rate, delay, prio: 9, max: 3, ...place });
      if (!far) duckAfterShot(0.72);
    }
  }

  function play(name: OneShot, o: PlayOptions = {}): void {
    if (!running()) return;
    const d = DEF[name], vol = d.gain * (o.volume ?? 1), vary = d.vary ?? 0;
    const e: Emit = {
      name, id: name, bus: d.bus ?? 'world', gain: vol * (vary ? rand(1 - vary * 1.6, 1 + vary) : 1), rate: (o.rate ?? 1) * rand(1 - vary, 1 + vary), delay: o.delay, prio: d.prio, max: d.max,
      position: o.position, ref: d.ref, roll: d.roll, travel: d.travel, send: d.send, space: o.reverb,
    };
    // Positioned foley (someone else's footsteps, a casing on the floor) belongs to the world
    if (o.position && e.bus === 'self') e.bus = 'world';
    switch (name) {
      case 'shot': shot(o, false); return;
      case 'shot-suppressed': shot(o, true); return;
      case 'reload':
        emit({ ...e, id: 'mag-out' }); emit({ ...e, name: 'cloth', id: 'cloth', gain: vol * 0.3, delay: (o.delay ?? 0) + 0.4 });
        emit({ ...e, id: 'mag-in', delay: (o.delay ?? 0) + 1.15 / (o.rate ?? 1) }); return;
      case 'scope-in': case 'scope-out': e.id = 'cloth'; e.rate! *= name === 'scope-in' ? 1.15 : 0.95; break;
      case 'footstep': e.id = `step-${STEP[o.surface ?? 'dirt']}`; break;
      case 'casing': e.id = `casing-${CASING[o.surface ?? 'dirt']}`; e.pan = 0.4; break;
      case 'impact': {
        const k = IMPACT[o.surface ?? 'concrete'];
        if (k === 'glass') { e.id = 'glass-break'; break; }
        e.id = `impact-${k}`;
        if (k === 'flesh') e.gain *= 0.45; // restraint: a dull thud, not a movie punch
        break;
      }
      case 'radio-open': // carrier noise under the spoken line, until the channel closes
        emit({ name: 'radio-bed', id: 'radio-bed', bus: 'radio', gain: vol * 0.22, delay: (o.delay ?? 0) + 0.1, prio: 7, max: 1, seconds: 12, attack: 0.12 }); break;
      case 'radio-close': for (const v of [...voices]) if (v.name === 'radio-bed') release(v, 0.12); break;
      case 'bullet-fly': e.position = undefined; e.rate = o.rate ?? 1; e.attack = 0.05; break;
      case 'alarm': e.seconds = 24; e.attack = 0.4; break;
          }
    emit(e);
  }

  /* ------------------------------------------------------------ loops */
  const loopCut = (l: LoopState): number => {
    const d = LOOPS[l.name], r = l.position ? l.position.distanceTo(ear) : 0;
    return d.floor + (d.near - d.floor) * Math.exp(-r / d.fall);
  };

  async function startLoop(l: LoopState): Promise<void> {
    const clip = await bank.load(`loop-${l.name}`, 0);
    if (!g || !clip || l.stopped || l.node) return;
    const ctx = g.ctx, src = ctx.createBufferSource(), gain = ctx.createGain(), lp = ctx.createBiquadFilter();
    src.buffer = clip.buffer; src.loop = true; src.loopStart = clip.loopStart; src.loopEnd = clip.loopEnd;
    src.playbackRate.value = pitch();
    lp.type = 'lowpass'; lp.Q.value = 0.4; lp.frequency.value = loopCut(l);
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(l.level * LOOPS[l.name].gain, ctx.currentTime, 0.25);
    src.connect(lp).connect(gain);
    const pan = l.position ? panner(ctx, l.position, l.ref, LOOPS[l.name].roll) : null;
    (pan ? gain.connect(pan) : gain).connect(g.bus.world);
    // Random phase, so two generators do not beat in lockstep
    src.start(0, clip.loopStart + Math.random() * (clip.loopEnd - clip.loopStart));
    src.onended = () => { for (const n of [src, lp, gain, pan]) n?.disconnect(); };
    l.node = { src, gain, lp, pan };
  }

  function stopLoop(l: LoopState, seconds: number): void {
    if (l.stopped) return;
    l.stopped = true;
    loops.delete(l);
    if (l.node && g) {
      const now = g.ctx.currentTime;
      glideTo(l.node.gain.gain, 0, seconds / 4);
      l.node.src.stop(now + seconds + 0.05);
    }
  }

  /* ------------------------------------------------------------ ambience */
  async function startBed(k: BedName): Promise<void> {
    const b = beds.get(k)!;
    if (b.node || b.loading || !g) return;
    b.loading = true;
    const clip = await bank.load(`bed-${k}`, 0);
    b.loading = false;
    if (!g || !clip || b.node || b.target <= 0) return;
    const ctx = g.ctx, src = ctx.createBufferSource(), gain = ctx.createGain(), lp = ctx.createBiquadFilter();
    src.buffer = clip.buffer; src.loop = true; src.loopStart = clip.loopStart; src.loopEnd = clip.loopEnd;
    src.playbackRate.value = pitch();
    lp.type = 'lowpass'; lp.frequency.value = 20000; lp.Q.value = 0.3;
    gain.gain.value = 0;
    src.connect(lp).connect(gain).connect(g.bus.ambience);
    src.start(0, clip.loopStart + Math.random() * (clip.loopEnd - clip.loopStart));
    src.onended = () => { src.disconnect(); lp.disconnect(); gain.disconnect(); };
    b.node = { src, gain, lp };
  }

  function updateBeds(dt: number): void {
    const now = g!.ctx.currentTime;
    // Slow, never repeating gusts from incommensurate sines
    const gust = clamp(0.5 + 0.3 * Math.sin(clock * 0.23) + 0.24 * Math.sin(clock * 0.61 + 1.3) + 0.16 * Math.sin(clock * 1.37 + 4), 0, 1.2);
    for (const [k, b] of beds) {
      const step = dt / Math.max(b.fade, 0.05);
      b.current += clamp(b.target - b.current, -step, step);
      if (!b.node) { if (b.target > 0) void startBed(k); continue; }
      let level = b.current ** 1.25 * BEDS[k];
      if (k === 'wind') {
        level *= 0.45 + 0.75 * gust;
        b.node.lp.frequency.setTargetAtTime(900 + 5200 * gust * (0.4 + b.current), now, 0.25);
      }
      if (k === 'rain') level *= 0.92 + 0.12 * gust;
      if (k === 'music') level *= 1 + 0.35 * focusAmount;
      b.node.gain.gain.setTargetAtTime(level, now, 0.12);
      if (b.target <= 0 && b.current <= 0) { b.node.src.stop(now + 0.6); b.node = null; }
    }
    if (scale < 0.9) return;
    for (const [k, list] of Object.entries(ACCENTS) as [BedName, [string, number, number, number, number][]][]) {
      const level = beds.get(k)?.current ?? 0;
      for (const [id, mean, gain, near, far] of list) {
        const at = accentAt.get(id);
        if (level < 0.05) { accentAt.delete(id); continue; }
        if (at === undefined) { accentAt.set(id, clock + rand(0.3, 1) * mean); void bank.preload([id]); continue; }
        if (clock < at) continue;
        accentAt.set(id, clock + (rand(0.35, 1.65) * mean) / (0.5 + level));
        const a = Math.random() * 6.283, d = rand(near, far);
        emit({ name: 'accent', id, bus: 'ambience', gain: gain * level * rand(0.5, 1), rate: rand(0.93, 1.07), prio: 0, max: 5, position: new THREE.Vector3(ear.x + Math.cos(a) * d, ear.y + rand(0, 8), ear.z + Math.sin(a) * d), ref: near, roll: 0.8, travel: false, send: 0.35 });
      }
    }
  }

  /* ------------------------------------------------------------ public API */
  return {
    ready,
    get state() { return testContext ? 'running' : live?.state ?? 'idle'; },
    resume,
    setSpace(s) { space = s; },
    setPaused(p) {
      open = p ? 0 : 1; applyFocus(0.12);
      // Hold every world sound where it is: a horn that covers the shot must not run out behind the menu
      if (g) for (const x of voices) if (x.scaled) x.src.playbackRate.cancelScheduledValues(0).setValueAtTime(p ? 0 : x.rate * pitch(), g.ctx.currentTime);
    },
    setVolumes(v) { volumes = { ...v }; applyVolumes(0.03); },
    play,
    stop(...names) {
      const selected = new Set<string>(names);
      for (const e of pending) if (selected.has(e.name)) pending.delete(e);
      for (const v of voices) if (selected.has(v.name)) release(v, 0.008);
    },
    ambience(config, fadeSeconds = 2.5) {
      for (const k of Object.keys(BEDS) as BedName[]) {
        const target = clamp(config[k] ?? 0, 0, 1), have = beds.get(k);
        if (!have && target <= 0) continue;
        const b = have ?? { target: 0, current: 0, fade: 1, node: null, loading: false };
        // `fade` is seconds per unit of level, so every bed arrives together
        b.fade = Math.max(fadeSeconds, 0.05) / Math.max(Math.abs(target - b.current), 0.001);
        b.target = target;
        beds.set(k, b);
        if (target > 0) void (g ? startBed(k) : bank.load(`bed-${k}`, 0));
      }
    },
    loop(name, o = {}) {
      const l: LoopState = { name, position: o.position?.clone() ?? null, last: null, speed: 0, level: o.volume ?? 1, ref: o.refDistance ?? LOOPS[name].ref, stopped: false, node: null };
      loops.add(l);
      void (g ? startLoop(l) : bank.load(`loop-${name}`, 0));
      return {
        move(p) {
          if (l.stopped) return;
          if (l.position) l.position.copy(p); else l.position = p.clone();
          // A loop created without a position gets its panner on the first move
          if (l.node && !l.node.pan && g) {
            const pan = panner(g.ctx, p, l.ref, LOOPS[name].roll);
            l.node.gain.disconnect(); l.node.gain.connect(pan).connect(g.bus.world); l.node.pan = pan;
          }
        },
        volume(v) { l.level = v; if (l.node && g && !l.stopped) glideTo(l.node.gain.gain, v * LOOPS[name].gain, 0.12); },
        stop() { stopLoop(l, 0.8); },
      };
    },
    focus(amount) {
      const a = clamp(amount, 0, 1);
      if (Math.abs(a - focusAmount) < 0.004 && a !== 0 && a !== 1) return;
      if (a === focusAmount) return;
      focusAmount = a;
      applyFocus(0.08);
    },
    timeScale(s) {
      const v = clamp(s, 0.02, 4);
      if (v === scale) return;
      scale = v;
      applyFocus(0.06);
      if (!g) return;
      for (const x of voices) if (x.scaled) glideTo(x.src.playbackRate, open * x.rate * pitch(), 0.05);
      for (const b of beds.values()) if (b.node) glideTo(b.node.src.playbackRate, pitch(), 0.08);
    },
    setListener(camera) {
      camera.updateWorldMatrix(true, false);
      const m = camera.matrixWorld.elements;
      ear.set(m[12]!, m[13]!, m[14]!);
      forward.set(-m[8]!, -m[9]!, -m[10]!).normalize();
      up.set(m[4]!, m[5]!, m[6]!).normalize();
      if (!g) return;
      const l = g.ctx.listener, t = g.ctx.currentTime;
      if (l.positionX) {
        for (const [p, v] of [[l.positionX, ear.x], [l.positionY, ear.y], [l.positionZ, ear.z], [l.forwardX, forward.x], [l.forwardY, forward.y], [l.forwardZ, forward.z], [l.upX, up.x], [l.upY, up.y], [l.upZ, up.z]] as const) p.setTargetAtTime(v, t, 0.015);
      } else { // Firefox
        l.setPosition(ear.x, ear.y, ear.z);
        l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
      }
    },
    update(dt) {
      if (!running()) return;
      clock += dt;
      const now = g!.ctx.currentTime;
      updateBeds(dt);
      for (const l of loops) {
        if (!l.node || !l.position) continue;
        l.node.lp.frequency.setTargetAtTime(loopCut(l), now, 0.1);
        const pan = l.node.pan;
        if (pan) { pan.positionX.setTargetAtTime(l.position.x, now, 0.04); pan.positionY.setTargetAtTime(l.position.y, now, 0.04); pan.positionZ.setTargetAtTime(l.position.z, now, 0.04); }
        // Doppler from the source's own movement
        if (l.last && dt > 0.001) {
          const v = (tmp.copy(l.position).sub(ear).length() - tmp.copy(l.last).sub(ear).length()) / dt;
          if (Math.abs(v) < 90) l.speed += (v - l.speed) * Math.min(1, dt * 4);
        }
        (l.last ??= new THREE.Vector3()).copy(l.position);
        l.node.src.playbackRate.setTargetAtTime(pitch() * (SPEED_OF_SOUND / (SPEED_OF_SOUND + l.speed)), now, 0.08);
      }
    },
    stopAll(fadeSeconds = 0.6) {
      pending.clear();
      for (const l of [...loops]) stopLoop(l, fadeSeconds);
      if (g) for (const v of [...voices]) if (v.scaled) release(v, fadeSeconds);
      for (const b of beds.values()) { b.target = 0; b.fade = fadeSeconds / Math.max(b.current, 0.001); }
      focusAmount = 0; scale = 1; open = 1;
      applyFocus(0.1);
    },
    stats: () => ({ voices: voices.size, loops: loops.size, beds: [...beds.values()].filter((b) => b.node).length, state: testContext ? 'offline' : live?.state ?? 'idle' }),
  };
}
