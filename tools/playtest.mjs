#!/usr/bin/env node
/**
 * Automated mission check in the real game: load time, scene cost, sight lines and computed shots at several moments, and a deliberate miss.
 *   node tools/playtest.mjs m01 [m02 …] [--at 20,60,100]
 */
import { chromium } from 'playwright-core';
import { takeSlot } from './slot.mjs';
const a = process.argv.slice(2);
const i = a.indexOf('--at');
const times = (i >= 0 ? a.splice(i, 2)[1] : '20,60,100').split(',').map(Number);
await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
let failed = 0;
for (const id of a) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)));
  const t0 = Date.now();
  await page.goto(`http://localhost:5199/?mission=${id}`);
  await page.waitForFunction('window.__ready', null, { timeout: 60000 }).catch(() => errors.push('not ready after 60 s'));
  const load = ((Date.now() - t0) / 1000).toFixed(1);
  const report = await page.evaluate(async ({ id, times }) => {
    const g = window.game;
    if (!g?.session) return { error: 'no session' };
    g.changeSettings({ killCam: false });
    const info = g.debug.info();
    const out = { hipMs: g.debug.bench(20), calls: info.calls, tris: +(info.triangles / 1e6).toFixed(2), textures: info.textures, actors: info.actors.length, shots: [] };
    g.debug.scope(12); g.debug.aimAt(); g.debug.skip(0.6);
    out.scopedMs = g.debug.bench(20);
    g.debug.scope();
    let first = true;
    for (const t of times) {
      if (!first) await g.debug.start(id);
      first = false;
      const s = g.session;
      if (s.time < t) g.debug.skip(t - s.time);
      if (g.mode !== 'play') { out.shots.push({ t, note: 'mission already over: ' + (s.ending?.reason ?? '') }); continue; }
      const clear = g.debug.clear().filter((c) => c.blockedBy && !c.blockedBy.includes('breakable')).map((c) => c.zone + ' blocked by ' + c.blockedBy);
      const sol = g.debug.autoShot('chest');
      for (let k = 0; k < 240 && !s.shots.length; k++) g.step(1 / 60, false);
      const r = s.shots[0];
      out.shots.push({ t, range: Math.round(sol.range), el: +sol.elevationMil.toFixed(1), wind: +sol.windageMil.toFixed(1), hit: r ? `${r.outcome}/${r.zone ?? ''}` : 'none', ...(clear.length ? { clear } : {}) });
    }
    await g.debug.start(id);
    const s = g.session;
    g.debug.skip(times[0]);
    s.raiseAlarm(s.player.state.eye.clone());
    let left = 0;
    while (g.mode === 'play' && left < 90) { g.debug.skip(1); left++; }
    out.escape = { seconds: left, reason: s.ending?.reason ?? 'still running' };
    return out;
  }, { id, times }).catch((e) => ({ error: String(e).slice(0, 300) }));
  if (errors.length || report.error) failed++;
  console.log(id, `load ${load}s`, JSON.stringify(report), errors.length ? `\n  ERRORS ${JSON.stringify([...new Set(errors)].slice(0, 5))}` : '');
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
