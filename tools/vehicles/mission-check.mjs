#!/usr/bin/env node
// Close-ups of every kit vehicle inside a real mission, with ground contact measured at the wheels.
//   node tools/vehicles/mission-check.mjs m01 [skipSeconds] [max] → shots/vm-m01-0.png …
import { chromium } from 'playwright-core';
import { takeSlot } from '../slot.mjs';
const [id, skip = '6', max = '4'] = process.argv.slice(2);
await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 675 } });
page.on('console', (m) => { if (/error|warning/.test(m.type()) && !/404/.test(m.text())) console.log(`[${id} ${m.type()}]`, m.text().slice(0, 500)); });
page.on('pageerror', (e) => console.log(`[${id} pageerror]`, String(e).slice(0, 400)));
await page.goto(`http://localhost:5199/?mission=${id}`); await page.waitForFunction('window.__ready', null, { timeout: 75000, polling: 250 }).catch(() => console.log(id, 'not ready in time'));
await page.waitForTimeout(500);
const list = await page.evaluate((s) => {
  const g = window.game; g.debug.skip(+s); const out = [];
  g.scene.updateMatrixWorld(true);
  g.scene.traverse((o) => {
    if (!/^(vehicle|boat):|^(reach-stacker|forklift|gantry-crane)$/.test(o.name)) return;
    const e = o.matrixWorld.elements, gaps = []; let shown = true; for (let p = o; p; p = p.parent) shown &&= p.visible;
    o.traverse((w) => { if (/^wheel_/.test(w.name)) { const m = w.matrixWorld.elements, r = w.userData.radius ?? w.position.y; gaps.push(+(m[13] - r - g.session.ground(m[12], m[14], m[13])).toFixed(3)); } });
    out.push({ name: o.name, shown, at: [e[12], e[13], e[14]].map((v) => +v.toFixed(2)), fwd: [+e[8].toFixed(2), +e[10].toFixed(2)], wheelGap: gaps });
  }); return out;
}, skip);
list.forEach((v) => console.log(id, JSON.stringify(v)));
const seen = new Set(), pick = list.filter((v) => v.shown && !seen.has(v.name + v.at) && seen.add(v.name + v.at)).slice(0, +max);
for (const [i, v] of pick.entries()) {
  const d = /truck|stacker/.test(v.name) ? 9.5 : 6.2, a = Math.atan2(v.fwd[0], v.fwd[1]) + 0.6;
  await page.evaluate(([p, t]) => window.game.debug.free(p, t, 42), [[v.at[0] + Math.sin(a) * d, v.at[1] + 1.8, v.at[2] + Math.cos(a) * d], [v.at[0], v.at[1] + (d > 7 ? 1.4 : 0.8), v.at[2]]]);
  await page.waitForTimeout(700); await page.screenshot({ path: `shots/vm-${id}-${i}.png` });
}
await browser.close();
