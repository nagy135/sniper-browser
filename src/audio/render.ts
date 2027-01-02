import { impulse, resample, SR, type Space } from './dsp.ts';
import { synth } from './synth.ts';

export type Job = { space: Space; sampleRate: number } | { id: string; variant: number };
export type Samples = ReturnType<typeof synth>;

export function render(job: Job): Samples {
  if ('id' in job) return synth(job.id, job.variant);
  // ConvolverNode insists on the context rate.
  const ir = impulse(job.space);
  const channels = job.sampleRate === SR ? ir : ir.map((c) => resample(c, SR / job.sampleRate));
  return { channels, loop: false };
}
