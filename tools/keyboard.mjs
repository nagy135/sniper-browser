// Browser checks for the two ways into the game, using keyboard navigation only.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { ANGLE, takeSlot } from './slot.mjs';

await takeSlot();
const base = process.argv[2] ?? 'http://localhost:5199';
async function check(args, run) {
  const browser = await chromium.launch({ channel: 'chrome', args: [...args, '--mute-audio'] });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base);
    await page.waitForFunction(() => window.__ready, null, { timeout: 90000 });
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

await check(['--disable-webgl'], async (page) => {
  assert.equal(await page.evaluate(() => document.querySelector('#view').getContext('webgl2') === null), true);
  assert.match(await page.getByRole('alert').innerText(), /WebGL 2/);
  console.log('WebGL disabled: explanation visible');
});

await check([ANGLE, '--enable-gpu'], async (page) => {
  const key = (k) => page.keyboard.press(k);
  const screen = (s) => page.waitForFunction((s) => {
    if (document.querySelector('.cb')?.dataset.screen !== s) return false;
    // Menus and pointer capture change asynchronously. Exercise both directions of the handoff.
    return s === 'hud' ? document.pointerLockElement === document.querySelector('#view') : !document.pointerLockElement;
  }, s, { timeout: s === 'ready' ? 90000 : 5000 });
  const focus = async (selector) => assert.equal(await page.evaluate((s) => document.activeElement?.matches(s + ':focus-visible'), selector), true, selector);
  await screen('ready');
  await focus('.take-rifle');
  await key('Enter'); await screen('hud');
  await page.locator('.rounds i').first().waitFor({ state: 'attached' });
  assert.equal(await page.locator('.rounds .spent').count(), 0);
  console.log('Enter from a fresh visit takes the rifle without firing');
  await page.evaluate(() => localStorage.setItem('cold-bore.progress', '{"completed":null}'));
  await page.reload();
  await screen('ready');
  await focus('.take-rifle');
  assert.equal(await page.locator('.ready-intel kbd').innerText(), 'B');
  await key('Shift+Tab'); await focus('[data-act=controls]');
  await key('Enter'); await screen('controls'); await focus('.back');
  await key('Tab'); await key('Tab'); await focus('.keys');
  await key('ArrowDown'); await focus('.keys');
  await key('Escape'); await focus('[data-act=controls]');
  await key('Shift+Tab'); await focus('[data-act=settings]');
  await key('Shift+Tab'); await focus('[data-act=missions]');
  await key('Enter'); await screen('missions');
  await key('ArrowRight'); await key('Tab'); await focus('.panel.on [data-act=start]');
  await key('Tab'); await focus('.panel.on [data-act=brief]');
  await key('Enter'); await screen('briefing'); await focus('[data-act=deploy]');
  await key('Escape'); await screen('missions'); await key('Escape'); await focus('[data-act=missions]');
  await key('Tab'); await focus('[data-act=settings]');
  await key('Enter'); await screen('settings'); await focus('.back');
  const slider = page.locator('input[type=range]:visible').first();
  await slider.focus();
  const before = Number(await slider.inputValue());
  await key('ArrowUp'); await focus('input[type=range]');
  assert.ok(Number(await slider.inputValue()) > before);
  await key('ArrowDown'); await key('Escape'); await focus('[data-act=settings]');
  await key('Tab'); await focus('[data-act=controls]');
  await key('Tab'); await focus('.take-rifle');
  await key('Tab'); await focus('.ready-intel');
  await key('Tab'); await focus('[name=pointer][value=mouse]');
  await key('ArrowRight'); await focus('[name=pointer][value=touchpad]');
  await key('ArrowLeft'); await key('Shift+Tab'); await focus('.ready-intel');
  await key('Enter'); await focus('.dossier');
  assert.equal(await page.locator('.radio-log').count(), 0);
  await key('Tab'); await focus('.intel-close');
  await key('Tab'); await focus('.aim-hint');
  await key('Enter'); await focus('[data-view="0"]');
  await key('Tab'); await key('Enter'); await focus('[data-view="1"]');
  await key('Escape'); await focus('.aim-hint');
  await key('Escape'); await focus('.ready-intel');
  await key('KeyB'); await focus('.dossier'); await key('Escape');
  await key('Shift+Tab'); await focus('.take-rifle');
  await key('Enter'); await screen('hud');
  await page.locator('.subtitles p').filter({ hasText: 'Harrow' }).waitFor({ timeout: 8000 });
  await key('Tab'); await screen('pause');
  assert.equal(await page.locator('.radio-log li').count(), 1);
  assert.match(await page.locator('.radio-log p').innerText(), /Harrow/);
  await key('Tab'); await screen('hud');
  await key('Tab'); await screen('pause');
  await key('Shift+Tab'); await focus('.aim-hint'); await key('Enter'); await focus('[data-view="0"]');
  await page.waitForFunction(() => document.querySelector('.aim-card img')?.naturalWidth > 0);
  await page.locator('.aim-card').waitFor({ state: 'visible' });
  await key('Escape'); await key('Escape'); await screen('hud');
  await page.locator('.rounds i').first().waitFor({ state: 'attached' });
  assert.equal(await page.locator('.rounds .spent').count(), 0);
  console.log('Keyboard navigation, briefing, radio log, scope pictures, pointer capture and return passed');

  if (!process.argv[2]) {
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: 360 });
      await page.goto(base + '/dev-ui.html?screen=debrief');
      await screen('debrief');
      await key('Tab'); await key('Tab'); await key('Tab'); await focus('.report');
      const scroller = width > 900 ? '.report' : '.screen-debrief';
      const start = await page.locator(scroller).evaluate((el) => el.scrollTop);
      await key('ArrowDown');
      await page.waitForFunction(({ start, scroller }) => document.querySelector(scroller).scrollTop > start, { start, scroller }, { timeout: 3000 });
      await focus('.report');
      await key('Shift+Tab'); await focus('[data-act=to-missions]');
    }
    console.log('Arrow keys scroll the report on both wide and narrow screens');

    await page.goto(base + '/dev-ui.html?screen=fail');
    await screen('debrief');
    const report = await page.locator('.report').innerText();
    await key('Tab'); await focus('[data-act=intel]');
    await key('Enter'); await focus('.dossier');
    await page.waitForFunction(() => document.querySelector('.dossier img')?.naturalWidth > 0);
    await key('Enter'); await page.waitForFunction(() => document.querySelector('.aim-card img')?.naturalWidth > 0);
    await key('Escape'); await key('Escape'); await focus('[data-act=intel]');
    assert.equal(await page.locator('.report').innerText(), report);
    await key('Shift+Tab'); await focus('[data-act=retry]');
    console.log('Reviewing the target and aiming picture keeps the failed report and restores keyboard focus');
  }
});
