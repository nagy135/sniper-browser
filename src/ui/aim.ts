/** "Where to aim": pictures through the scope with the place for the target's chest marked. */
import type { MissionDef, Settings } from '../core/types';
import { closeUp, holdFor } from '../core/hold';
import { assetUrl, esc } from './util';

const shown = (v: number): string => Math.abs(v).toFixed(1);
/** Too small to see or to matter */
const some = (v: number): boolean => Math.abs(v) >= 0.095;
const side = (v: number): string => (v > 0 ? 'right' : 'left');

function place(x: number, y: number): string {
  const parts = [
    ...(some(y) ? [`${shown(y)} mil ${y < 0 ? 'below' : 'above'} the centre dot`] : []),
    ...(some(x) ? [`${shown(x)} mil to the ${side(x)}${some(y) ? '' : ' of the centre dot'}`] : []),
  ];
  return parts.length ? `Put the chest ${parts.join(' and ')}.` : 'Put the centre dot on the chest.';
}

export function aimHint(m: MissionDef, index: number, difficulty: Settings['difficulty']): string {
  const moment = m.aim[index];
  const h = holdFor(m, moment);
  const field = closeUp(h, moment);
  const { x, y } = h;
  const full = (Math.tan(Math.PI / 6) / m.shooter.maxMagnification) * 1000; // the same for the whole view at full zoom, 60° without the scope
  const range = Math.round(moment.range);
  const picture = (wide: string): string => assetUrl(`assets/ui/aim-${m.id}-${index + 1}${wide}.webp`);

  // Drawn in mil with y upwards turned round, on top of a picture that is `field` mil from the middle to the edge.
  const u = field / 100;
  const ring = Math.max(0.17 * (1000 / moment.range), 6 * u);
  const elbow = some(y) ? -y : 0;
  const path = (some(y) || some(x)) && Math.hypot(x, y) > ring ? `M0 0V${elbow}H${x}` : ''; // no line when the ring is around the dot
  const circle = (r: number): string => `<circle class="under" cx="${x}" cy="${-y}" r="${r}"/><circle cx="${x}" cy="${-y}" r="${r}"/>`;
  const label = (tx: number, ty: number, text: string, anchor = 'middle'): string => `<text x="${tx}" y="${ty}" font-size="${6.2 * u}" text-anchor="${anchor}">${text}</text>`;
  const away = x < 0 ? 1 : -1; // numbers go on the side the target is not on
  const marks = `<svg viewBox="${-field} ${-field} ${2 * field} ${2 * field}" style="--u:${u}" aria-hidden="true">
      <mask id="aim-gap"><rect x="${-field}" y="${-field}" width="${2 * field}" height="${2 * field}" fill="#fff"/><circle cx="${x}" cy="${-y}" r="${ring}" fill="#000"/></mask>
      ${path ? `<g mask="url(#aim-gap)"><path class="under" d="${path}"/><path d="${path}"/></g>` : ''}
      ${circle(ring)}
      ${path && some(y) ? label(away * 3.5 * u, -y / 2 + 2 * u, shown(y), away > 0 ? 'start' : 'end') : ''}
      ${path && some(x) && Math.abs(x) > ring * 1.6 ? label(x / 2, elbow + (some(y) ? 8 : -4) * u, shown(x)) : ''}</svg>`;

  const why: string[] = [];
  if (h.dial) why.push(`The bullet falls ${shown(h.dial)} mil at ${range.toLocaleString('en-US')} m. That is more than the marks can show, so the turret has to do it.`);
  else if (some(y)) why.push(`The rifle is zeroed at ${m.shooter.zeroRange} m. At ${range} m the bullet arrives ${shown(y)} mil ${y < 0 ? 'lower' : 'higher'}.`);
  else why.push(`The rifle is zeroed for this distance, so height needs no correction.`);
  if (some(h.drift)) why.push(`The usual wind carries the bullet ${shown(h.drift)} mil to the ${side(h.drift)}. In a gust it is more, in a lull less.`);
  if (h.lead) why.push(`The boat moves to the ${side(-h.lead)} at about ${shown(moment.across ?? 0)} m/s. It covers ${shown(h.lead)} mil while the bullet flies.`);
  const solver = difficulty === 'ghost' ? '' : h.lead
    ? `<p class="after">After <kbd>F</kbd> and <kbd>G</kbd> the turrets hold height and wind. Only the ${shown(h.lead)} mil of lead are left.</p>`
    : '<p class="after">Or press <kbd>F</kbd> on the target and <kbd>G</kbd> to dial. Then the centre dot goes on the chest.</p>';

  return `<div class="aim-card" role="dialog" aria-modal="true" aria-labelledby="aim-title">
    <figure class="sight">
      <div class="glass"><img src="${picture('')}" alt="The target seen through the scope" draggable="false">${marks}</div>
      <figcaption class="wide"><div><img src="${picture('-wide')}" alt="" draggable="false"><svg viewBox="${-full} ${-full} ${2 * full} ${2 * full}" style="--u:${full / 32}" aria-hidden="true">${circle(Math.max(ring, full * 0.075))}</svg></div><span>In your scope at ${m.shooter.maxMagnification}×</span></figcaption>
    </figure>
    <div class="aim-text"><h2 id="aim-title">Where to aim</h2>
      ${m.aim.length > 1 ? `<div class="views">${m.aim.map((v, i) => `<button data-view="${i}" aria-pressed="${i === index}">${esc(v.label)}</button>`).join('')}</div>` : ''}
      ${h.dial ? `<p class="lede">First dial ${shown(h.dial)} up with <kbd>↑</kbd>.</p>` : ''}
      <p class="lede">${place(x, y)}</p>
      ${why.map((t) => `<p>${t}</p>`).join('')}
      ${h.dial ? '' : '<p>This is for turrets at zero. The marks are right at every zoom.</p>'}
      ${solver}
      <button class="secondary" data-act="close-aim"><kbd>Esc</kbd>Close</button></div>
  </div>`;
}
