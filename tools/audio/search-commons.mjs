#!/usr/bin/env node
/** List audio files on Wikimedia Commons whose licence is public domain or CC0. node tools/audio/search-commons.mjs "thunder" "rain" */
for (const q of process.argv.slice(2)) {
  const u = new URL('https://commons.wikimedia.org/w/api.php');
  u.search = new URLSearchParams({ action: 'query', format: 'json', generator: 'search', gsrsearch: `filetype:audio ${q}`, gsrnamespace: '6', gsrlimit: '50', prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiextmetadatafilter: 'LicenseShortName|Artist|ImageDescription' });
  const r = await fetch(u, { headers: { 'User-Agent': 'AudioAssetSearch/1.0 (generic script)' } });
  if (!r.ok) { console.log(q, r.status); continue; }
  const j = await r.json();
  console.log(`## ${q}`);
  for (const p of Object.values(j.query?.pages ?? {})) {
    const i = p.imageinfo?.[0]; const m = i?.extmetadata ?? {}; const lic = m.LicenseShortName?.value ?? '';
    if (!/public domain|cc0|^pd/i.test(lic)) continue;
    const strip = (s) => (s ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    console.log(`${p.title.slice(5)} | ${lic} | ${Math.round(i.duration ?? 0)}s ${Math.round(i.size / 1024)}k | ${strip(m.Artist?.value).slice(0, 40)} | ${strip(m.ImageDescription?.value).slice(0, 90)}`);
  }
  await new Promise((r) => setTimeout(r, 300));
}
