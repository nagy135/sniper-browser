// Feed the same input to the live mission at different display rates.
// The game still integrates flight, actor motion, replay and sound cues as usual.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { ANGLE, takeSlot } from './slot.mjs';

await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', args: [ANGLE, '--enable-gpu', '--mute-audio'] });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (err) => { console.error(err); process.exitCode = 1; });
  await page.goto((process.argv[2] ?? 'http://localhost:5199/') + '?mission=m01&debug');
  await page.waitForFunction('window.__ready', null, { timeout: 90000 });
  await page.evaluate(() => game.debug.speed(0));
  const results = [];
  for (const fps of [60, 30, 15]) {
    const report = await page.evaluate(async (fps) => {
      const g = window.game, random = Math.random;
      let seed = 41, elapsed = 0;
      // The starting animation phase is random too. Reuse it for each speed.
      Math.random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
      await g.debug.start('m01');
      const s = g.session, ui = g.m.ui, audio = g.m.audio;
      const play = audio.play, subtitle = ui.subtitle, update = s.update;
      const cues = {}, counts = {};
      // Keep random calls in the renderer from changing the chosen fall.
      let tickIndex = 0;
      s.update = (...args) => {
        seed = 15000 + tickIndex++;
        update.apply(s, args);
      };
      audio.play = (name, ...args) => {
        if (name === 'body-fall') cues[s.killCam ? 'replayContact' : 'contact'] = elapsed;
        if (name === 'impact' && args[0]?.surface === 'fabric') {
          const key = s.killCam ? 'replayImpact' : 'impact';
          cues[key] = elapsed;
          counts[key] = (counts[key] ?? 0) + 1;
        }
        play.call(audio, name, ...args);
      };
      ui.subtitle = (who, text, ...args) => {
        if (text) cues.caption ??= elapsed;
        subtitle.call(ui, who, text, ...args);
      };
      try {
        const tick = () => {
          elapsed += 1 / fps;
          g.step(1 / fps, false);
          g.input.endFrame();
        };
        g.input.set('KeyZ', true);
        g.input.set('ArrowUp', true);
        g.input.set('Mouse2', true);
        g.input.dx = 7;
        const yaw = s.player.state.yaw;
        tick();
        const moved = +(s.player.state.yaw - yaw).toFixed(5);
        for (let i = 1; i < fps; i++) {
          if (i === Math.floor(fps / 2)) g.input.wheel = -1;
          tick();
        }
        const initial = { stance: s.player.state.stance, dial: s.rifle.state.elevationMil, moved, scope: s.player.state.aimBlend,
          zoom: +s.player.state.magnification.toFixed(2) };
        s.perfectAim(s.actors.get(s.runtime.targetId));
        g.input.set('Mouse0', true);
        while (g.mode === 'play' && elapsed < 18) {
          tick();
          if (s.kill) cues.hit ??= elapsed;
          if (s.killCam) cues.replay ??= elapsed;
          if (s.killCam?.landed) cues.landed ??= elapsed;
        }
        return { fps, initial, cues, counts, fired: s.rifle.state.shotsFired, complete: g.mode === 'debrief' && s.ending.success };
      } finally {
        audio.play = play;
        ui.subtitle = subtitle;
        s.update = update;
        Math.random = random;
      }
    }, fps);
    console.log(fps + ' fps', Object.fromEntries(Object.entries(report.cues).map(([k, t]) => [k, +t.toFixed(3)])));
    assert.deepEqual(report.initial, { stance: 'prone', dial: 0.1, moved: -0.0147, scope: 1, zoom: 9.04 });
    assert.equal(report.fired, 1);
    assert.deepEqual(report.counts, { impact: 1, replayImpact: 1 });
    assert.equal(report.cues.impact, report.cues.hit);
    assert.equal(report.cues.replayImpact, report.cues.landed);
    assert.ok(report.complete);
    results.push(report);
  }
  for (const { fps, cues } of results) {
    for (const key of ['caption', 'hit', 'impact', 'contact', 'replay', 'landed', 'replayImpact', 'replayContact']) {
      assert.ok(Number.isFinite(cues[key]), 'missing ' + key);
      const delta = Math.abs(cues[key] - results[0].cues[key]);
      assert.ok(delta < 0.085, key + ' differed at ' + fps + ' fps by ' + delta.toFixed(3) + ' s');
    }
  }
} finally {
  await browser.close();
}
