/** Render every procedural sound and report time, peak, RMS, DC and loop seam */
import { SYNTH, synth } from '../../src/audio/synth.ts';
for (const id of Object.keys(SYNTH)) for (let v = 0; v < 1; v++) {
  const t = performance.now(), r = synth(id, v), ms = performance.now() - t, x = r.channels[0];
  let p = 0, e = 0, d = 0, bad = 0; for (const s of x) { p = Math.max(p, Math.abs(s)); e += s * s; d += s; if (!Number.isFinite(s)) bad++; }
  let step = 0; for (let i = 1; i < x.length; i++) step += Math.abs(x[i] - x[i - 1]); step /= x.length;
  console.log(id.padEnd(18), `${ms.toFixed(0)}ms`.padStart(7), (x.length / 48000).toFixed(2), `pk ${p.toFixed(2)} rms ${(10 * Math.log10(e / x.length)).toFixed(1)} dc ${(d / x.length).toFixed(4)}`, r.loop ? `seam x${(Math.abs(x[0] - x[x.length - 1]) / step).toFixed(1)}` : `end ${Math.abs(x[x.length - 1]).toFixed(4)}`, bad ? 'NAN!' : '');
}
