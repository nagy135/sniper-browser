import { render, type Job } from './render.ts';

self.onmessage = ({ data }: MessageEvent<Job>) => {
  const result = render(data);
  self.postMessage(result, { transfer: result?.channels.map((c) => c.buffer) });
};
