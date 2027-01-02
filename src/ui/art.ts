/** Drawn assets: wordmark, icons and the painted still used until a photograph is available. */
import type { MissionDef, Stance } from '../core/types';

/** Bore cut-out with six lands: alternating arcs of two radii joined by radial steps. */
const RIFLING = (() => {
  const at = (r: number, deg: number): string => `${(1695 + r * Math.cos((deg * Math.PI) / 180)).toFixed(1)} ${(500 + r * Math.sin((deg * Math.PI) / 180)).toFixed(1)}`;
  let d = `M${at(316, 0)}`;
  for (let a = 0; a < 360; a += 60) d += `A316 316 0 0 1 ${at(316, a + 34)}L${at(282, a + 34)}A282 282 0 0 1 ${at(282, a + 60)}L${at(316, a + 60)}`;
  return `${d}Z`;
})();

/** COLD over BORE with the two Os on one axis. The lower one is a muzzle seen from the front, rifling included. */
export const WORDMARK = `<svg class="wordmark" viewBox="0 -20 4439 2190" role="img" aria-label="Cold Bore" fill="currentColor">
<path d="M581 1017Q390 1017 261 960Q131 902 66 787Q0 671 0 499Q0 247 150 114Q300 -19 580 -19Q737 -19 858 28Q980 75 1048 165Q1117 255 1117 384H895Q895 313 855 264Q815 216 744 190Q672 165 577 165Q468 165 390 203Q312 240 272 310Q231 380 231 480V517Q231 618 272 689Q313 759 390 796Q468 833 578 833Q678 833 750 809Q822 785 862 736Q902 688 902 618H1118Q1118 745 1050 834Q983 924 862 971Q741 1017 581 1017Z"/>
<path fill-rule="evenodd" d="M1175 500a520 520 0 1 0 1040 0a520 520 0 1 0-1040 0ZM1385 500a310 310 0 1 1 620 0a310 310 0 1 1-620 0Z"/>
<path d="M2325 1000V-1H2549V806H3275V1000Z"/>
<path fill-rule="evenodd" transform="translate(3377)" d="M0 1000V-1H500Q676 -1 801 55Q927 112 994 223Q1062 334 1062 500Q1062 664 994 775Q927 887 801 943Q676 1000 500 1000ZM224 815H491Q567 815 629 796Q691 777 736 740Q781 703 806 647Q830 590 830 517V482Q830 408 806 352Q781 296 736 259Q691 221 629 202Q567 183 491 183H224Z"/>
<g transform="translate(0 1150)"><path fill-rule="evenodd" d="M0 1000V-1H719Q799 -1 863 30Q926 61 963 116Q1000 172 1000 246Q1000 304 978 351Q956 398 918 429Q881 460 834 475V481Q889 493 933 525Q977 558 1002 608Q1027 658 1027 725Q1027 817 986 879Q944 940 875 970Q805 1000 719 1000ZM224 817H672Q726 817 761 788Q797 759 797 698Q797 663 782 636Q767 609 738 594Q708 579 663 579H224ZM224 402H646Q686 402 714 387Q741 373 756 348Q770 323 770 293Q770 237 738 209Q706 181 654 181H224Z"/>
<path fill-rule="evenodd" d="M1175 500a520 520 0 1 0 1040 0a520 520 0 1 0-1040 0Z${RIFLING}"/>
<path fill-rule="evenodd" transform="translate(2325)" d="M0 1000V-1H726Q834 -1 903 41Q973 83 1008 154Q1042 225 1042 313Q1042 405 997 482Q952 559 860 602L1070 1000H819L638 642H224V1000ZM224 460H672Q739 460 776 420Q813 381 813 317Q813 274 796 244Q780 214 749 199Q717 183 672 183H224Z"/>
<path transform="translate(3475)" d="M0 1000V-1H954V183H225V399H872V582H225V815H964V1000Z"/></g>
</svg>`;

const STANCE_PATH: Record<Stance, string> = {
  stand: '<circle cx="22" cy="6.500" r="3.800"/><path d="M17 12.500q0-1.500 1.500-1.500h6q1.500 0 1.700 1.500L27 16h5v3h-7l-.500 7 2.500 9v11h-3.800V36l-2.700-7-2 7-1 10h-3.900l1.100-12z"/><path d="M12 14.500h26v1.800H12z"/>',
  crouch: '<circle cx="21" cy="14.500" r="3.800"/><path d="M15.500 21q.300-2 2.300-2h5.200q1.500 0 1.800 1.500l.500 3h5.200v3h-6.500l.500 5 8 .500q1.500.200 1.500 1.700V46h-3.800V35.700l-9.200-.400L18 42l5 .200V46H9.500v-3.800h4l2.500-7z"/><path d="M12 22.500h26v1.800H12z"/>',
  prone: '<circle cx="30" cy="31.500" r="3.800"/><path d="M2 41l1-3 16-1 7-3q2-.500 3 1l2 3 4-1v3.500l-6 1.500-3-1.500-6 1.500z"/><path d="M26 36.500h20v1.800H26zM38 38h1.500l2 6H40z"/>',
};
export const stanceIcon = (s: Stance): string => `<svg viewBox="0 0 48 48" fill="currentColor" aria-hidden="true">${STANCE_PATH[s]}</svg>`;

export const CARTRIDGE = '<svg viewBox="0 0 10 34" aria-hidden="true"><path d="M5 1C6.700 4 7.300 7 7.300 11v2.500L9 17v13H1V17l1.700-3.500V11C2.700 7 3.300 4 5 1Z"/><path d="M1 31.500h8v2H1z"/></svg>';
export const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.800l3 6.900 7.500.700-5.700 4.900 1.700 7.300L12 17.700l-6.500 3.900 1.700-7.300L1.500 9.400 9 8.700z"/></svg>';
export const LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 11h14v10H5zM8 11V7.500a4 4 0 0 1 8 0V11"/></svg>';
export const WIND_ARROW = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3l8 11h-5.500v15h-5V14H8z"/></svg>';
export const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21C5 15.500 2 12 2 8a5 5 0 0 1 10-1.500A5 5 0 0 1 22 8c0 4-3 7.500-10 13z"/></svg>';

export const stars = (n: number, cls = ''): string =>
  `<span class="stars ${cls}" role="img" aria-label="${n} of 3 stars">${[1, 2, 3].map((i) => `<i class="${i <= n ? 'on' : ''}">${STAR}</i>`).join('')}</span>`;

/* ---------------------------------------------------------------- */

export interface StillLook { sky: string; horizon: string; glow: string; ground: string; seed: number; sunX: number; sunY: number }

const rgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.replace(/./g, '$&$&') : h;
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0) as [number, number, number];
};
const mix = (a: string, b: string, t: number): string => {
  const x = rgb(a); const y = rgb(b);
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',')})`;
};

/** Layered ridgelines in haze. Stands in for a mission photograph that has not been supplied. */
export function paintStill(canvas: HTMLCanvasElement, look: StillLook): void {
  const c = canvas.getContext('2d');
  if (!c) return;
  const { width: w, height: h } = canvas;
  let s = look.seed * 9301 + 49297;
  const rnd = (): number => ((s = (s * 16807) % 2147483647) / 2147483647);
  const sky = c.createLinearGradient(0, 0, 0, h * 0.62);
  sky.addColorStop(0, look.sky); sky.addColorStop(1, look.horizon);
  c.fillStyle = sky; c.fillRect(0, 0, w, h);
  const sun = c.createRadialGradient(w * look.sunX, h * look.sunY, 0, w * look.sunX, h * look.sunY, h * 0.75);
  sun.addColorStop(0, look.glow); sun.addColorStop(1, 'rgba(0,0,0,0)');
  c.globalAlpha = 0.6; c.fillStyle = sun; c.fillRect(0, 0, w, h); c.globalAlpha = 1;
  const layers = 6;
  for (let i = 0; i < layers; i++) {
    const t = (i + 1) / layers;
    const p = Array.from({ length: 6 }, () => rnd() * 6.283);
    const base = h * (0.5 + 0.09 * i + 0.015 * i * i);
    const amp = h * (0.045 + 0.02 * rnd()) * (1.25 - t * 0.5);
    c.beginPath(); c.moveTo(0, h);
    for (let x = 0; x <= w; x += 2) {
      const u = (x / w) * 6.283;
      let y = 0;
      for (let k = 0; k < 6; k++) y += Math.sin(u * (0.7 + k * k * 0.9 + t) + p[k]) / (1 + k * 1.5);
      y += (Math.abs(Math.sin(u * 47 + p[0])) + Math.abs(Math.sin(u * 83 + p[1]))) * 0.05 * t;
      c.lineTo(x, base - y * amp * 0.5);
    }
    c.lineTo(w, h); c.closePath();
    const g = c.createLinearGradient(0, base - amp, 0, h);
    g.addColorStop(0, mix(look.horizon, look.ground, 0.15 + t * 0.75));
    g.addColorStop(1, mix(look.horizon, look.ground, Math.min(1, t * 0.8 + (i === layers - 1 ? 0.3 : 0))));
    c.fillStyle = g; c.fill();
  }
  const img = c.getImageData(0, 0, w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 13;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  c.putImageData(img, 0, 0);
}

export function missionLook(m: MissionDef): StillLook {
  const { fog, sun, exposure } = m.env;
  const night = sun.elevationDeg < 0 || exposure < 0.35;
  return {
    sky: mix(fog.color, '#0d1720', night ? 0.8 : 0.45), horizon: fog.color, glow: fog.sunColor,
    ground: '#0c1012', seed: m.index * 7 + 3, sunX: 0.25 + ((m.index * 0.37) % 0.6), sunY: 0.5 - Math.min(0.35, Math.max(0, sun.elevationDeg) / 140),
  };
}

/** Show the sky colours immediately. Only paint a landscape if the photograph is missing. */
export function missionPicture(m: MissionDef, src: string, w = 720, h = 450): HTMLElement {
  const box = document.createElement('div');
  box.className = 'picture';
  box.setAttribute('aria-hidden', 'true');
  const look = missionLook(m);
  box.style.background = `linear-gradient(${look.sky}, ${look.horizon} 56%, ${look.ground})`;
  const img = new Image();
  img.alt = ''; img.decoding = 'async'; img.draggable = false;
  img.onload = () => img.classList.add('ready');
  img.onerror = () => {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 480 / w);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    paintStill(canvas, look);
    img.replaceWith(canvas);
  };
  img.src = src;
  box.append(img);
  return box;
}
