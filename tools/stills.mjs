// Renders the mission pictures and the title backdrop from the game itself.
//   node tools/stills.mjs [m01 m03 title …]     (dev server must be running)
import { chromium } from 'playwright-core';
import { takeSlot } from './slot.mjs';
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

/** after: seconds of mission time. view: either a camera [x,y,z] looking at [x,y,z], or the shooter's eye through a long lens */
const SHOTS = {
  m01: { after: 6, fov: 24, lift: 9 }, m02: { after: 6, fov: 12 }, m03: { after: 6, fov: 12 }, m04: { after: 6, fov: 14 },
  m05: { after: 6, fov: 14 }, m06: { after: 6, fov: 12 }, m07: { after: 6, fov: 30, lift: 22 }, m08: { after: 6, fov: 6 },
  title: { mission: 'm05', after: 1, hip: true, stance: 'crouch' },
};
const wanted = process.argv.slice(2);
mkdirSync('public/assets/ui', { recursive: true });
await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--mute-audio'] });
for (const [name, s] of Object.entries(SHOTS)) {
  if (wanted.length && !wanted.includes(name)) continue;
  const page = await browser.newPage({ viewport: { width: 1920, height: 1200 } });
  await page.goto(`${process.env.BASE ?? 'http://localhost:5199'}/?mission=${s.mission ?? name}&debug`);
  page.on('pageerror', (e) => console.log(`[${name}] ${e.message}`));
  const ready = await page.waitForFunction('window.__ready', null, { timeout: 45000 }).catch(() => null);
  if (!ready) { console.log(`[${name}] did not load in 45 s`); process.exitCode = 1; await page.close(); continue; }
  await page.addStyleTag({ content: '.cb { opacity: 0 !important; }' });
  await page.evaluate((s) => {
    const g = window.game;
    g.debug.skip(s.after);
    if (s.stance) g.debug.stance(s.stance);
    if (s.hip) return;
    const eye = g.session.player.state.eye.toArray();
    const at = s.at ?? g.session.actors.get(g.session.runtime.targetId).position.toArray();
    g.debug.free(s.from ?? eye, [at[0], at[1] + (s.lift ?? 1.5), at[2]], s.fov);
  }, s);
  await page.waitForTimeout(900);
  const png = await page.screenshot();
  const out = name === 'title' ? 'src/ui/assets/title.webp' : `public/assets/ui/${name}.webp`;
  await sharp(png).resize(name === 'title' ? 1920 : 1600).webp({ quality: name === 'title' ? 80 : 76 }).toFile(out);
  console.log(out);
  await page.close();
}
await browser.close();
