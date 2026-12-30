/** Small DOM helpers shared by the UI modules. */
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]);

export function el<T extends Element = HTMLElement>(html: string): T {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as T;
}

export const pick = <T extends Element = HTMLElement>(root: ParentNode, sel: string): T => {
  const n = root.querySelector<T>(sel);
  if (!n) throw new Error(`UI node missing: ${sel}`);
  return n;
};

export const assetUrl = (path: string): string => import.meta.env.BASE_URL + path.replace(/^\/+/, '');

export const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const metres = (m: number): string => `${Math.round(m).toLocaleString('en-US')} m`;

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (deg: number): string => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

/** Text node that only touches the DOM when its quantised key changes. */
export class Cell {
  private key = NaN;
  constructor(readonly node: HTMLElement, private readonly format: (key: number) => string) {}
  set(key: number): void {
    if (key === this.key) return;
    this.key = key;
    this.node.textContent = this.format(key);
  }
}

/** Class toggle that remembers its state. */
export class Flag {
  private on: boolean | null = null;
  constructor(private readonly node: Element, private readonly name: string) {}
  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.node.classList.toggle(this.name, on);
  }
}
