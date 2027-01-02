// Exercise all contracts in one tab, including saved scores and the return to the rifle.
// A fresh browser with reduced motion should keep the fall live and skip the camera sweep.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { ANGLE, takeSlot } from './slot.mjs';

await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', args: [ANGLE, '--enable-gpu', '--mute-audio'] });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
  page.on('pageerror', (err) => { console.error(err); process.exitCode = 1; });
  const start = async (id) => {
    await page.goto((process.argv[2] ?? 'http://localhost:5199/') + '?debug');
    await page.waitForFunction('window.__ready', null, { timeout: 90000 });
    assert.equal(await page.evaluate(() => game.current.id), id);
    assert.ok(await page.locator('.take-rifle').isVisible());
    console.log('Opened at the rifle in', id);
  };

  await start('m01');
  await page.evaluate(() => game.debug.speed(0));
  let completed = 0;
  // Start at the end of the list and save Whiteout for the final contract.
  for (const [id, at] of Object.entries({ m08: 42, m01: 3, m02: 65, m04: 76, m05: 85, m06: 60, m07: 110, m03: 64 })) {
    const report = await page.evaluate(async ([id, at]) => {
      const g = window.game;
      await g.debug.start(id);
      const s = g.session;
      let replay = false;
      g.debug.skip(at);
      g.debug.autoShot('chest');
      for (let i = 0; i < 900 && g.mode === 'play'; i++) {
        g.step(1 / 60, false);
        replay ||= !!s.killCam;
      }
      if (id === 'm02' && !s.actors.get('double-1').alarmed) throw new Error('nearby guest ignored the hit');
      if (id === 'm07') {
        if (!s.actors.get('driver').alarmed) throw new Error('boat driver missed the impact');
        if (s.actors.get('angler').alarmed) throw new Error('distant angler reacted across the lake');
      }
      const saved = JSON.parse(localStorage.getItem('cold-bore.progress') || '{}').completed ?? {};
      return { saved: Object.keys(saved).length, best: saved[id]?.bestScore, shot: s.shots[0]?.outcome,
        mode: g.mode, replay, next: g.next()?.id, primary: document.activeElement?.dataset.act };
    }, [id, at]);
    console.log(id, report);
    assert.equal(report.mode, 'debrief');
    assert.equal(report.shot, 'target');
    assert.equal(report.saved, ++completed);
    assert.ok(report.best > 0);
    assert.equal(report.replay, false);
    assert.equal(report.primary, completed === 8 ? 'to-missions' : 'next');
    if (id === 'm08') assert.equal(report.next, 'm01');
    if (id === 'm07') assert.equal(report.next, 'm03');
    if (completed === 8) assert.equal(report.next, undefined);
  }
  await start('m01');
  await page.evaluate(() => {
    const key = 'cold-bore.progress', progress = JSON.parse(localStorage.getItem(key));
    delete progress.completed.m05;
    localStorage.setItem(key, JSON.stringify(progress));
  });
  await start('m05');
} finally {
  await browser.close();
}
