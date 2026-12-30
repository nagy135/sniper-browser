#!/usr/bin/env node
/** Renders scenarios through the real mixer in muted headless Chrome and reports loudness, peak, DC. node tools/audio/verify.mjs [scenario …] */
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const dir = new URL('../../shots/audio/', import.meta.url).pathname; mkdirSync(dir, { recursive: true });
const amb = (o) => ({ at: 0, ambience: o });
const S = {
  'shot-open': [5, [{ at: 0.2, play: 'shot', space: 'open' }]],
  'shot-urban': [5, [{ at: 0.2, play: 'shot', space: 'urban' }]],
  'shot-valley': [6, [{ at: 0.2, play: 'shot', space: 'valley' }]],
  'shot-indoor': [4, [{ at: 0.2, play: 'shot', space: 'indoor' }]],
  'shot-supp': [4, [{ at: 0.2, play: 'shot-suppressed', space: 'open' }]],
  sequence: [9, [amb({ wind: 0.5, birds: 0.5 }), { at: 0.6, play: 'breath-in' }, { at: 1.6, focus: 1 }, { at: 1.8, play: 'heartbeat' }, { at: 2.6, play: 'heartbeat' }, { at: 3, play: 'shot' }, { at: 3.05, play: 'impact', distance: 300, surface: 'concrete' }, { at: 3.4, focus: 0 }, { at: 4, play: 'bolt-open' }, { at: 4.4, play: 'casing', surface: 'concrete' }, { at: 4.9, play: 'bolt-close' }, { at: 6, play: 'reload' }]],
  impacts: [9, ['dirt', 'concrete', 'metal', 'wood', 'water', 'glass', 'fabric', 'snow'].map((surface, i) => ({ at: 0.2 + i, play: 'impact', surface, distance: 100 }))],
  foley: [10, ['turret-click', 'turret-click', 'zoom', 'scope-in', 'dry-fire', 'cloth', 'crawl', 'breath-out', 'range-beep', 'radio-open', 'radio-close', 'ui-hover', 'ui-click', 'ui-confirm', 'ui-back'].map((play, i) => ({ at: 0.2 + i * 0.6, play }))],
  steps: [9, ['dirt', 'grass', 'sand', 'snow', 'rock', 'metal', 'wood', 'water'].flatMap((surface, i) => [{ at: 0.2 + i, play: 'footstep', surface }, { at: 0.7 + i, play: 'footstep', surface }])],
  world: [30, [{ at: 0, play: 'thunder' }, { at: 9, play: 'ship-horn', distance: 200 }, { at: 16, play: 'dog-bark', distance: 40 }, { at: 18, play: 'crowd-panic', distance: 60 }, { at: 24, play: 'alarm', distance: 60 }]],
  radio: [6, [{ at: 0.3, play: 'radio-open' }, { at: 3.5, play: 'radio-close' }]],
  stings: [12, [{ at: 0.2, play: 'success' }, { at: 6, play: 'fail' }]],
  killcam: [6, [amb({ wind: 0.6 }), { at: 1, play: 'shot' }, { at: 1.1, timeScale: 0.15 }, { at: 1.4, play: 'bullet-fly' }, { at: 4, play: 'impact', surface: 'fabric', distance: 4 }, { at: 4.8, timeScale: 1 }]],
  stress: [6, [amb({ wind: 1, rain: 1, crowd: 1, water: 1, industrial: 1, city: 1 }), { at: 0, loop: 'helicopter', distance: 10 }, { at: 0, loop: 'train', distance: 10 }, ...Array.from({ length: 24 }, (_, i) => ({ at: 0.5 + i * 0.12, play: i % 3 ? 'impact' : 'shot', distance: i % 3 ? 5 : 0 }))]],
  flyby: [10, [{ at: 0, loop: 'boat', distance: 300, moveTo: 20 }]],
  party: [16, [{ at: 0, loop: 'music-party', distance: 310 }]],
  leave: [5, [amb({ wind: 1, rain: 1 }), { at: 0, loop: 'engine', distance: 10 }, { at: 1, play: 'thunder' }, { at: 2, stopAll: true }]],
  ...Object.fromEntries(['wind', 'rain', 'birds', 'crickets', 'city', 'crowd', 'water', 'industrial', 'music'].map((k) => [`amb-${k}`, [30, [amb({ [k]: 0.7 })]]])),
  ...Object.fromEntries(['engine', 'generator', 'train', 'crane', 'helicopter', 'machinery'].map((k) => [`loop-${k}`, [14, [{ at: 0, loop: k, distance: 30 }]]])),
};
const want = process.argv.slice(2).filter((x) => !x.startsWith('--')), names = Object.keys(S).filter((k) => !want.length || want.some((w) => k.startsWith(w)));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] }), page = await browser.newPage();
page.on('console', (m) => { if (m.text().startsWith('audio:') || m.type() === 'error') console.log('[page]', m.text()); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:5199/dev-audio.html'); await page.waitForFunction('window.__ready', null, { timeout: 60000 });
await Promise.all(Array.from({ length: 4 }, async () => {
  while (names.length) {
    const n = names.shift(), [sec, steps] = S[n], pcm = Buffer.from(await page.evaluate(([s, t]) => window.__render(s, t), [sec, steps]), 'base64');
    const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(48000, 24); h.writeUInt32LE(192000, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
    writeFileSync(`${dir}${n}.wav`, Buffer.concat([h, pcm]));
    const e = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', `${dir}${n}.wav`, '-af', 'ebur128=peak=true,astats=measure_perchannel=none', '-f', 'null', '-']).stderr.toString(), g = (r) => e.match(r)?.[1] ?? '?';
    console.log(n.padEnd(16), `I ${g(/I:\s+(-?[\d.]+) LUFS\s+Threshold/)} LUFS  LRA ${g(/LRA:\s+([\d.]+) LU\s+Thr/)}  true peak ${g(/True peak:\s+Peak:\s+(-?[\d.inf]+)/)} dBFS  DC ${g(/DC offset: (-?[\d.]+)/)}`);
  }
}));
await browser.close();
