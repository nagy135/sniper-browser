#!/usr/bin/env node
/**
 * The "Where to aim" pictures of the briefing, taken in the real game, and proof that they are right.
 *   node tools/aim.mjs m01 [m02 …]          takes public/assets/ui/aim-<id>-<n>.webp (close-up) and …-wide.webp (full zoom)
 *   node tools/aim.mjs --check m01 [m02 …]  fires with the chest on the mark, turrets as the briefing says, in the wind of the moment
 */
import { chromium } from 'playwright-core';
import { ANGLE, takeSlot } from './slot.mjs';
import sharp from 'sharp';
const a = process.argv.slice(2);
const check = a.includes('--check');
const SIZE = 1000;
await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [ANGLE, '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
let failed = 0;
for (const id of a.filter((x) => !x.startsWith('--'))) {
  const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } });
  page.on('pageerror', (e) => { failed++; console.log(id, 'ERROR', String(e).slice(0, 300)); });
  await page.goto(`http://localhost:5199/?mission=${id}`);
  await page.waitForFunction('window.__ready', null, { timeout: 60000 });
  await page.addStyleTag({ content: '.cb { visibility: hidden !important; }' });
  const moments = await page.evaluate(async () => {
    const { holdFor, closeUp } = await import('/src/core/hold.ts');
    const { GLASS } = await import('/src/core/math.ts');
    const g = window.game;
    g.changeSettings({ killCam: false, filmGrain: false, motionBlur: false });
    window.sight = {
      GLASS,
      moments: g.session.mission.aim.map((m) => { const h = holdFor(g.session.mission, m); return { ...m, hold: h, field: closeUp(h, m) }; }),
      async until(t) { if (g.session.time > t) await g.debug.start(g.session.mission.id); g.debug.skip(t - g.session.time); },
      where() {
        const s = g.session, eye = s.player.state.eye, actor = s.actors.get(s.runtime.targetId);
        const c = actor.zonePosition('chest', eye.clone()).sub(eye), flat = Math.hypot(c.x, c.z);
        return { yaw: Math.atan2(-c.x, -c.z), pitch: Math.atan2(c.y, flat), range: c.length(), across: (actor.velocity.x * -c.z + actor.velocity.z * c.x) / flat };
      },
      /** Turn the rifle until the chest sits on the mark */
      put(h) {
        const p = g.session.player.state, w = this.where();
        p.yaw = w.yaw + h.x / 1000 - p.sway.x;
        p.pitch = w.pitch - h.y / 1000 - p.sway.y;
      },
    };
    return window.sight.moments;
  });
  for (const [i, m] of moments.entries()) {
    if (check) {
      const rows = await page.evaluate(async ({ i }) => {
        const g = window.game, { hold, at, across } = window.sight.moments[i], out = [];
        for (const wait of across ? [-8, 0, 12] : [-2, 0, 2]) {
          await g.debug.start(g.session.mission.id);
          await window.sight.until(at + wait);
          const s = g.session, w = window.sight.where();
          s.player.state.aimBlend = 1;
          s.rifle.state.elevationMil = hold.dial;
          s.rifle.state.windageMil = 0;
          window.sight.put(hold);
          s.fire();
          for (let k = 0; k < 240 && !s.shots.length; k++) g.step(1 / 60, false);
          const r = s.shots[0];
          out.push(`${at + wait}s ${w.range.toFixed(0)} m, ${w.across.toFixed(1)} m/s across: ${r?.outcome} ${r?.zone ?? ''}`);
        }
        return out;
      }, { i });
      for (const r of rows) { const ok = r.includes(': target'); if (!ok) failed++; console.log(id, m.label, ok ? 'ok  ' : 'MISS', r); }
      continue;
    }
    for (const [kind, size] of [['', 800], ['-wide', 400]]) {
      const real = await page.evaluate(async ({ i, wide }) => {
        const g = window.game, m = window.sight.moments[i], s0 = g.session;
        await window.sight.until(m.at - 1.5);
        const s = g.session, top = s0.mission.shooter.maxMagnification;
        // The close-up is stronger than the player's scope. The marks grow with the zoom, so they stay true.
        const zoom = wide ? top : window.sight.GLASS / Math.tan(m.field / 1000);
        s.player.config = { ...s.player.config, maxMagnification: Math.max(top, zoom) };
        g.debug.scope(zoom);
        s.rifle.state.elevationMil = m.hold.dial;
        for (let k = 0; k < 90; k++) { window.sight.put(m.hold); g.step(1 / 60, k > 70); }
        const loop = () => { window.sight.put(m.hold); g.step(0, true); };
        g.mode = 'capture';
        for (let k = 0; k < 6; k++) loop();
        window.redrawSight = loop;
        const w = window.sight.where();
        return { time: +s.time.toFixed(1), range: +w.range.toFixed(0), across: +w.across.toFixed(1), bearing: +((-w.yaw * 180) / Math.PI).toFixed(1), incline: +((w.pitch * 180) / Math.PI).toFixed(1), zoom: +s.player.state.magnification.toFixed(1) };
      }, { i, wide: kind !== '' });
      const url = await page.evaluate(() => { window.redrawSight(); return document.querySelector('canvas').toDataURL('image/png'); });
      await sharp(Buffer.from(url.split(',')[1], 'base64')).resize(size).webp({ quality: 80 }).toFile(`public/assets/ui/aim-${id}-${i + 1}${kind}.webp`);
      console.log(id, m.label, kind || 'close', JSON.stringify(real), JSON.stringify(m.hold, (_, v) => (typeof v === 'number' ? +v.toFixed(2) : v)));
      await page.evaluate(() => { window.game.mode = 'play'; });
    }
  }
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
