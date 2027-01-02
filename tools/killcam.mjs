// Films one kill step by step: the fall as the player sees it through the scope, then the replay. Needs `npm run dev`.
//   node tools/killcam.mjs m03 [seconds into the mission = 20] [chest|head|R_Hand|L_Calf|...]      Writes shots/killcam-m03.png (with the limb in the name)
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { ANGLE, takeSlot } from './slot.mjs';

const [mission = 'm01', at = '20', zone = 'chest'] = process.argv.slice(2);
await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', args: [ANGLE, '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.on('pageerror', (e) => { console.log(`error: ${e.message}`); process.exitCode = 1; });
await page.goto(`${process.env.BASE ?? 'http://localhost:5199'}/?mission=${mission}`);
await page.waitForFunction('window.__ready', null, { timeout: 120000 });
await page.evaluate(([at, zone]) => {
  const g = window.game;
  g.debug.speed(0); g.debug.skip(at); g.debug.scope(14); g.debug.skip(0.6); g.debug.autoShot(zone);
}, [+at, zone]);

const tiles = [];
/** Steps the game until `when` holds (s = session, t = target), then takes a picture */
const film = async (label, when) => {
  const ok = await page.evaluate((when) => {
    const g = window.game, s = g.session, t = s.actors.get(s.runtime.targetId), done = new Function('s', 't', `return ${when}`);
    let n = 0;
    while (g.mode === 'play' && !done(s, t) && n++ < 600) g.step(1 / 60, false);
    const reached = g.mode === 'play' && !!done(s, t);
    if (reached) g.step(0, true);
    return reached;
  }, when);
  if (!ok) throw new Error(`never got to "${label}": the target may have walked out of the shot, try another time`);
  await page.waitForTimeout(80);
  tiles.push(await sharp(await page.screenshot()).resize(640).toBuffer());
};
const limb = zone.includes('_'), name = `killcam-${mission}${limb ? `-${zone}` : ''}`;
try {
  if (limb) {
    await film('hit', 's.shots.length > 0');
    for (const s of [0.1, 0.25, 0.5, 0.9]) await film(`${s} s after the hit`, `s.time >= ${s} + (window.hitAt ??= s.time)`);
    await film('down', '!t.alive');
  } else await film('hit', '!t.alive');
  for (const s of [0.3, 0.6, 0.9, 1.5]) await film(`${s} s after the hit`, `s.kill.watched >= ${s}`);
  await film('replay', 's.killCam');
  await film('flight', 's.killCam.progress > 0.5');
  await film('impact', 's.killCam.landed');
  for (const s of [0.5, 1, 1.5, 2.4]) await film(`inside the body, ${s} s`, `s.killCam.inside >= ${s}`);
  for (const s of [0.9, 1.6, 2.3, 3]) await film(`replay, ${s} s after the impact`, `s.killCam.after >= ${s}`);
} catch (e) { console.log(e.message.split('\n')[0]); process.exitCode = 1; }
if (tiles.length) {
  mkdirSync('shots', { recursive: true });
  await sharp({ create: { width: 1920, height: Math.ceil(tiles.length / 3) * 360, channels: 3, background: '#111' } })
    .composite(tiles.map((input, i) => ({ input, left: (i % 3) * 640, top: Math.floor(i / 3) * 360 }))).png().toFile(`shots/${name}.png`);
  console.log(`shots/${name}.png`);
}
await browser.close();
