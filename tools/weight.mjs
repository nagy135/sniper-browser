// Download size per mission and assets nobody asked for.   node tools/weight.mjs [m01 …]
import { chromium } from 'playwright-core';
import { readdirSync, statSync } from 'node:fs';
import { takeSlot } from './slot.mjs';
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['m01', 'm02', 'm03', 'm04', 'm05', 'm06', 'm07', 'm08'];
await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--mute-audio'] });
const used = new Set();
const size = (f) => { try { return statSync('public' + f).size; } catch { return 0; } };
await Promise.all([0, 1].map(async (lane) => {
  for (const id of ids.filter((_, i) => i % 2 === lane)) {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    const files = new Set();
    page.on('request', (r) => { const p = decodeURIComponent(new URL(r.url()).pathname); if (p.startsWith('/assets/')) { files.add(p); used.add(p); } });
    await page.goto(`${process.env.BASE ?? 'http://localhost:5199'}/?mission=${id}&debug`);
    const ok = await page.waitForFunction('window.__ready', null, { timeout: 40000 }).then(() => true, () => false);
    const by = {};
    for (const f of files) by[f.split('/')[2]] = (by[f.split('/')[2]] ?? 0) + size(f) / 1e6;
    console.log(id, ok ? '' : 'NOT READY', `${[...files].reduce((n, f) => n + size(f) / 1e6, 0).toFixed(0)} MB`, Object.entries(by).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(', '));
    await page.close();
  }
}));
const all = readdirSync('public/assets', { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => `/${d.parentPath}/${d.name}`.replace('/public', ''));
const idle = all.filter((f) => !used.has(f) && !f.includes('/audio/') && !f.includes('/ui/'));
console.log(`unused: ${idle.length} files, ${(idle.reduce((n, f) => n + size(f), 0) / 1e6).toFixed(0)} MB`);
if (process.env.LIST) console.log(idle.join('\n'));
await browser.close();
