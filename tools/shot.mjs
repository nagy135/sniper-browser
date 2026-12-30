#!/usr/bin/env node
/**
 * Screenshot a page of the running dev server with GPU-accelerated headless Chrome.
 *   node tools/shot.mjs --url "/dev-actors.html" --out shots/actors.png --wait 3000 [--w 1600 --h 900] [--eval "js"] [--ready "window.__ready"]
 * --eval runs before the screenshot; several may be given and run in order, each followed by --step ms (default 400).
 * With several --out values one screenshot is taken after each eval.
 */
import { chromium } from 'playwright-core';
import { takeSlot } from './slot.mjs';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
const a = process.argv.slice(2);
const all = (k) => a.flatMap((v, i) => (v === `--${k}` ? [a[i + 1]] : []));
const one = (k, d) => all(k)[0] ?? d;
const base = one('base', 'http://localhost:5199');
await takeSlot();
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
});
const page = await browser.newPage({ viewport: { width: +one('w', 1600), height: +one('h', 900) }, deviceScaleFactor: +one('dpr', 1) });
let errors = 0;
const seen = new Map(); // identical messages are printed once
const say = (t) => { const k = t.slice(0, 160); const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); if (n === 1) console.log(t); };
page.on('console', (m) => { const t = m.type(); if (t === 'error' || t === 'warning' || a.includes('--log')) { if (t === 'error') errors++; say(`[${t}] ${m.text().slice(0, 1200)}`); } });
page.on('pageerror', (e) => { errors++; console.log('[pageerror]', String(e.stack ?? e).slice(0, 1500)); });
page.on('requestfailed', (r) => say(`[requestfailed] ${r.url()}`));
page.on('response', (r) => { if (r.status() >= 400) say(`[http] ${r.status()} ${r.url()}`); });
await page.goto(base + one('url', '/'), { waitUntil: 'load' });
const ready = one('ready');
if (ready) await page.waitForFunction(ready, null, { timeout: +one('timeout', 90000), polling: 200 }).catch((e) => { errors++; console.log('[ready-timeout]', String(e).slice(0, 200)); });
await page.waitForTimeout(+one('wait', 1500));
const outs = all('out'); const evals = all('eval'); const step = +one('step', 400);
const snap = async (o) => { mkdirSync(dirname(o), { recursive: true }); await page.screenshot({ path: o }); console.log('saved', o); };
if (outs.length > 1) for (let i = 0; i < outs.length; i++) { if (evals[i]) console.log('eval →', JSON.stringify(await page.evaluate(evals[i]))); await page.waitForTimeout(step); await snap(outs[i]); }
else { for (const e of evals) { console.log('eval →', JSON.stringify(await page.evaluate(e))); await page.waitForTimeout(step); } if (outs[0]) await snap(outs[0]); }
await browser.close();
process.exit(errors ? 1 : 0);
