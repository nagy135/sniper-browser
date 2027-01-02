// Plays the first mission through the real interface with touchpad events only, and checks what a touchpad gets wrong.
//   node tools/touchpad.mjs [base url]     Needs the dev server. Screenshots land in shots/t-*.png
import { chromium } from 'playwright-core';
import { ANGLE, takeSlot } from './slot.mjs';

const base = process.argv[2] ?? 'http://localhost:5199';
await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', args: [ANGLE, '--enable-gpu', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(8000);
const problems = new Set();
page.on('pageerror', (e) => problems.add(`error: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.add(`console: ${m.text().slice(0, 200)}`); });
const until = (name, ms = 25000) => page.waitForFunction((n) => document.querySelector('.cb')?.dataset.screen === n, name, { timeout: ms });
const snap = (n) => page.screenshot({ path: `shots/t-${n}.png` });
const state = () => page.evaluate(() => {
  const s = window.game.session, p = s.player.state;
  return { aim: p.aimBlend, zoom: p.magnification, yaw: p.yaw, pitch: p.pitch, stance: p.stance, lean: p.lean, breath: p.holdingBreath, shots: s.rifle.state.shotsFired, objective: s.objective, scale: window.visualViewport.scale, ratio: window.devicePixelRatio };
});
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${detail}`); if (!ok) process.exitCode = 1; };
const wait = (ms) => page.waitForTimeout(ms);
const key = async (k, ms = 700) => { await page.keyboard.press(k); await wait(ms); return state(); };
try {
  await page.goto(base, { timeout: 60000 });
  await until('ready', 90000); await wait(400); await snap('ready-mouse');
  await page.keyboard.press('KeyB'); await page.locator('.intel-layer .dossier').waitFor({ state: 'visible' });
  await wait(400); await snap('briefing');
  await page.getByRole('button', { name: 'Close briefing' }).click();
  await page.locator('label:has(input[name=pointer][value=touchpad])').click(); await wait(200); await snap('ready');
  check('the opening waits for a gesture', await page.evaluate(() => game.session.time === 0 && !game.input.active));
  await page.getByRole('button', { name: 'Click to aim' }).click();
  await until('hud', 90000); await wait(800);
  let s = await key('KeyZ', 1500);
  check('the tutorial names the touchpad controls', s.objective.includes('(V)'), s.objective);
  s = await key('Space'); check('Space does nothing outside the scope', s.stance === 'prone' && s.shots === 0);
  s = await key('KeyE'); check('lean stays after the key is released', s.lean > 0.8, s.lean.toFixed(2));
  s = await key('KeyE'); check('second press returns', Math.abs(s.lean) < 0.1, s.lean.toFixed(2));
  s = await key('KeyV', 900); check('V opens the scope and it stays open', s.aim === 1);
  await snap('scope');
  await page.mouse.move(640, 360); await wait(100);
  await page.mouse.click(640, 360, { button: 'right' }); await wait(700);
  s = await state(); check('two-finger click closes the scope', s.aim === 0);
  s = await key('KeyV', 900);
  const zoom0 = s.zoom;
  for (let i = 0; i < 20; i++) { await page.mouse.wheel(0, -4); await wait(12); }
  await wait(500); s = await state();
  check('80 px of two-finger scroll is a small zoom step', s.zoom / zoom0 > 1.05 && s.zoom / zoom0 < 1.3, `${zoom0.toFixed(2)} -> ${s.zoom.toFixed(2)}`);
  const zoom1 = s.zoom;
  await page.keyboard.down('Control');
  for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, -3); await wait(12); }
  await page.keyboard.up('Control'); await wait(500); s = await state();
  check('pinching zooms the scope, not the page', s.zoom / zoom1 > 1.15 && s.scale === 1 && s.ratio === 1, `${zoom1.toFixed(2)} -> ${s.zoom.toFixed(2)}, page ${s.scale}/${s.ratio}`);
  let before = s;
  await page.mouse.down(); await page.mouse.up(); await wait(400);
  s = await state(); check('a tap does not fire', s.shots === 0);
  await page.mouse.move(660, 360, { steps: 4 }); await wait(100);
  s = await state(); check('one finger aims', s.yaw !== before.yaw, (s.yaw - before.yaw).toFixed(5));
  await page.keyboard.down('Shift'); await wait(700); s = await state(); check('Shift holds the breath', s.breath);
  before = s;
  await page.mouse.down(); await page.mouse.move(675, 375, { steps: 3 }); await wait(130); await page.mouse.up(); await wait(100);
  s = await state(); check('a firm press fires without moving the aim', s.shots === 1 && s.yaw === before.yaw && s.pitch === before.pitch, `shots ${s.shots}, moved ${s.yaw - before.yaw} ${s.pitch - before.pitch}`);
  await page.keyboard.up('Shift');
  s = await key('Space', 300); check('Space while the bolt cycles changes nothing', s.stance === "prone" && s.shots === 1, `${s.stance} ${s.shots}`);
  await until('debrief', 60000); await wait(500);
  await page.getByRole('button', { name: 'Retry' }).click();
  await until('hud', 90000); await wait(500);
  await page.waitForFunction(() => game.input.active && game.session.time > 0);
  await key('KeyZ', 1500);
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => game.session.player.state.aimBlend === 1);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => game.session.rifle.state.shotsFired >= 1);
  s = await state(); check('Space fires in the scope', s.shots === 1, `shots ${s.shots}`);
  await page.keyboard.press('KeyP'); await until('pause'); await wait(300);
  await page.getByRole('button', { name: 'Settings' }).click(); await until('settings'); await wait(300); await snap('settings');
  await page.locator('label:has(input[name=pointer][value=mouse])').click(); await wait(200); await snap('settings-mouse');
  await page.locator('label:has(input[name=pointer][value=touchpad])').click();
  await page.keyboard.press('Escape'); await until('pause'); await wait(300);
  await page.getByRole('button', { name: 'Controls' }).click(); await until('controls'); await wait(300); await snap('controls');
  await page.locator('label:has(input[name=pointer][value=mouse])').click(); await wait(200); await snap('controls-mouse');
} catch (e) {
  console.log(`stopped: ${e.message.split('\n')[0]}`); await snap('stopped'); process.exitCode = 1;
}
console.log(problems.size ? [...problems].join('\n') : 'no errors');
if (problems.size) process.exitCode = 1;
await browser.close();
