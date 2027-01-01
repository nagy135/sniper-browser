// Limits how many test browsers run at once on this machine, whoever starts them.
import { mkdirSync, rmdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Real GPU rendering in headless Chrome */
export const ANGLE = `--use-angle=${process.platform === 'darwin' ? 'metal' : 'vulkan'}`;
const SLOTS = Number(process.env.BROWSERS ?? 4);
const STALE = 180_000;

/** Waits for a free slot and gives it back when the process ends. */
export async function takeSlot() {
  for (;;) {
    for (let i = 0; i < SLOTS; i++) {
      const dir = join(tmpdir(), `cold-bore-browser-${i}`);
      try { if (Date.now() - statSync(dir).mtimeMs > STALE) rmdirSync(dir); } catch { /* free */ }
      try { mkdirSync(dir); } catch { continue; }
      const free = () => { try { rmdirSync(dir); } catch { /* already gone */ } };
      process.on('exit', free);
      for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));
      return;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
}
