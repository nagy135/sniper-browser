// Plays the first mission through the real interface with mouse and keyboard, no debug hooks.
//   node tools/journey.mjs [base url]      Screenshots land in shots/j-*.png
import { chromium } from 'playwright-core';
import { ANGLE, takeSlot } from './slot.mjs';

const base = process.argv[2] ?? 'http://localhost:5199';
await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', args: [ANGLE, '--enable-gpu', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const problems = new Set();
page.on('pageerror', (e) => problems.add(`error: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.add(`console: ${m.text().slice(0, 200)}`); });
page.on('requestfailed', (r) => problems.add(`request failed: ${r.url()}`));
const screen = () => page.evaluate(() => document.querySelector('.cb')?.dataset.screen);
const until = (name, ms = 45000) => page.waitForFunction((n) => document.querySelector('.cb')?.dataset.screen === n, name, { timeout: ms });
const snap = (n) => page.screenshot({ path: `shots/j-${n}.png` });
const step = (text) => console.log(`${(performance.now() / 1000).toFixed(1)}s ${text}`);
try {
  await page.goto(base);
  await until('ready', 90000); await page.waitForTimeout(400); await snap('ready'); step('at the rifle');
  const left = await page.evaluate(() => window.game?.effects.particles.length ?? 0);
  if (left) problems.add(`${left} particles in the air before the first shot`);
  await page.mouse.click(800, 450);
  await until('hud'); step('mission running');
  await page.keyboard.press('KeyH');
  await page.locator('.target-card').waitFor({ state: 'visible' });
  await page.keyboard.press('KeyH');
  await page.keyboard.press('Tab'); await until('pause');
  await page.waitForTimeout(500); await snap('briefing'); step('briefing');
  await page.locator('.intel-layer .aim-hint').click();
  await page.waitForFunction(() => [...document.querySelectorAll('.aim-card img')].every((img) => img.naturalWidth));
  await page.waitForTimeout(250); await snap('aim');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab'); await until('hud');
  await page.waitForFunction(() => document.pointerLockElement === document.querySelector('#view')); step('back at the rifle');
  await page.waitForTimeout(800); await snap('hip');
  // A deliberate miss. Move up enough to clear the yard at every frame rate.
  await page.keyboard.press('KeyC');
  await page.mouse.move(800, 450);
  await page.mouse.move(800, 280);
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(900);
  await page.mouse.wheel(0, -400);
  await page.keyboard.down('Shift');
  await page.waitForTimeout(700); await snap('scope'); step(`scope, screen ${await screen()}`);
  await page.mouse.down(); await page.waitForTimeout(60); await page.mouse.up();
  await page.waitForTimeout(150); await snap('fired');
  await page.keyboard.up('Shift'); await page.mouse.up({ button: 'right' });
  step('fired');
  await until('debrief', 45000); await page.waitForTimeout(1500); await snap('debrief'); step('debrief');
  await page.getByRole('heading', { name: 'Mission failed' }).waitFor();
  await page.mouse.move(800, 450);
  await page.keyboard.press('Enter');
  await until('hud', 90000); step('next attempt runs');
  // At 11× on a fresh attempt, Harrow stands 23 mouse counts left of centre.
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(1000);
  await page.mouse.wheel(0, -400);
  await page.keyboard.down('Shift');
  await page.waitForTimeout(1050);
  await page.mouse.move(777, 450);
  await page.waitForTimeout(150);
  await page.keyboard.press('KeyF'); await page.waitForTimeout(200);
  await page.keyboard.press('KeyG'); await page.waitForTimeout(200);
  await snap('aimed');
  await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up();
  await page.waitForTimeout(370); await snap('hit');
  await page.keyboard.up('Shift');
  await page.waitForTimeout(1200); await snap('fall');
  await page.mouse.up({ button: 'right' });
  await page.locator('.killcam.on').waitFor({ timeout: 10000 });
  await page.waitForTimeout(900); await snap('replay'); step('hit and replay');
  await page.keyboard.press('Space'); await until('debrief', 3000);
  await page.getByRole('heading', { name: 'Target down' }).waitFor();
  await page.waitForTimeout(800); await snap('won');
  await page.getByRole('button', { name: 'Next mission' }).click();
  await until('hud', 90000);
  await page.keyboard.press('Tab'); await until('pause');
  await page.getByRole('article', { name: 'Briefing for Last Toast' }).waitFor();
  step('second mission and its briefing');
} catch (e) {
  step(`stopped on screen "${await screen()}": ${e.message.split('\n')[0]}`); await snap('stopped'); process.exitCode = 1;
}
console.log(problems.size ? [...problems].join('\n') : 'no errors');
if (problems.size) process.exitCode = 1;
await browser.close();
