/** Loads recorded assets listed in the generated manifest and falls back to the procedural synth when a file is unavailable. */
import { MANIFEST, LOOP_PAD } from './manifest.ts';
import { SYNTH } from './synth.ts';
import type { Buf } from './dsp.ts';
import { render, type Job, type Samples } from './render.ts';

let worker: Worker | null | undefined;
const queue: ((s: Samples | undefined) => void)[] = [];

// The worker renders one job at a time and returns its channels in order.
export async function prepare(job: Job): Promise<Samples> {
  if (worker === undefined) {
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<Samples>) => queue.shift()!(data);
      worker.onerror = () => {
        worker?.terminate();
        worker = null;
        for (const resolve of queue.splice(0)) resolve(undefined);
      };
    } catch { worker = null; }
  }
  if (worker) {
    const result = await new Promise<Samples | undefined>((resolve) => {
      queue.push(resolve);
      worker!.postMessage(job);
    });
    if (result !== undefined) return result;
  }
  // Fall back to one task per clip if the browser blocks workers.
  await new Promise((resolve) => setTimeout(resolve, 0));
  return render(job);
}

export function toBuffer(channels: Buf[], sampleRate: number): AudioBuffer {
  const buffer = new AudioBuffer({ length: channels[0]!.length, numberOfChannels: channels.length, sampleRate });
  channels.forEach((c, i) => buffer.copyToChannel(c, i));
  return buffer;
}

export interface Clip {
  buffer: AudioBuffer;
  loopStart: number;
  loopEnd: number;
  source: 'file' | 'synth';
}

const base = (): string => `${import.meta.env.BASE_URL}assets/audio/`;

export class Bank {
  private readonly clips = new Map<string, Clip>();
  private readonly pending = new Map<string, Promise<Clip | null>>();
  private readonly decoder = new OfflineAudioContext(1, 1, 48000);
  /** Test hook: pretend no file can be fetched */
  offline = false;

  variants(id: string): number {
    return MANIFEST[id]?.files.length ?? SYNTH[id]?.[0] ?? 0;
  }

  has(id: string): boolean {
    return this.variants(id) > 0;
  }

  get(id: string, variant: number): Clip | null {
    return this.clips.get(`${id}/${variant}`) ?? null;
  }

  load(id: string, variant: number): Promise<Clip | null> {
    const key = `${id}/${variant}`, ready = this.clips.get(key);
    if (ready) return Promise.resolve(ready);
    let p = this.pending.get(key);
    if (!p) {
      p = this.fetch(id, variant).then((c) => {
        if (c) this.clips.set(key, c);
        this.pending.delete(key);
        return c;
      });
      this.pending.set(key, p);
    }
    return p;
  }

  /** Load many ids with limited concurrency. Synthesis runs alongside file decodes. */
  async preload(ids: string[]): Promise<void> {
    const jobs = ids.flatMap((id) => Array.from({ length: this.variants(id) }, (_, v) => [id, v] as const));
    let i = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (i < jobs.length) {
        const [id, v] = jobs[i++]!;
        await this.load(id, v);
      }
    }));
  }

  private async fetch(id: string, variant: number): Promise<Clip | null> {
    const m = MANIFEST[id], file = m?.files[variant];
    if (m && file && !this.offline) {
      try {
        const r = await fetch(base() + file);
        // A dev server answers missing files with an HTML page
        if (!r.ok || (r.headers.get('content-type') ?? '').includes('text/html')) throw new Error(`${r.status}`);
        const buffer = await this.decoder.decodeAudioData(await r.arrayBuffer());
        return { buffer, loopStart: LOOP_PAD, loopEnd: m.loop ? LOOP_PAD + m.loop : 0, source: 'file' };
      } catch (e) {
        console.info(`audio: ${file} unavailable (${String(e)}), using synth`);
      }
    }
    const s = await prepare({ id, variant });
    if (!s) return null;
    const buffer = toBuffer(s.channels, 48000);
    return { buffer, loopStart: 0, loopEnd: s.loop ? buffer.duration : 0, source: 'synth' };
  }
}
