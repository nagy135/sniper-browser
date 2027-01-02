/** Ways a rifle round can open a head. All lengths are metres, see `wound.ts` for the space they are measured in. */
export interface HeadLook {
  name: string;
  /** Radius of the opening, and where its middle lies between the point where the bullet leaves (0) and the crown (1) */
  radius: number; towardsCrown: number;
  /** The middle of the opening lies this far outside the head: a shallow, wide opening */
  outside: number;
  /** Tears that run on from the edge: length and how many */
  tear: number; tears: number;
  /** Unevenness of the edge, 1 is about 18 mm */
  rough: number;
  /** Torn scalp that stays attached: length, and how far it folds back in radians */
  flap: number; curl: number;
  /** How far the broken skull sinks in, and how far pressure lifts it for a few milliseconds */
  sink: number; swell: number;
  /** Cracks in the skin around the entry */
  crack: number;
  /** Depth of the hollow behind the edge, number and size of the bone splinters around it */
  hollow: number; splinters: number; splinter: number;
  /** Loose pieces that fly off and their size */
  pieces: number; piece: number;
  /** Blood in the air: speed, amount, width of the cone, share that comes back towards the shooter */
  force: number; amount: number; spread: number; back: number; drop: number;
}

/** The first one is the look up to now: a straight cut. */
export const HEAD_LOOKS: HeadLook[] = [
  { name: 'Straight cut', radius: 0, towardsCrown: 0, outside: 0, tear: 0, tears: 3, rough: 1, flap: 0, curl: 0, sink: 0, swell: 0, crack: 0, hollow: 0.03, splinters: 13, splinter: 1, pieces: 30, piece: 1, force: 1.18, amount: 1, spread: 1, back: 0.15, drop: 1 },
  { name: 'Exit wound', radius: 0.036, towardsCrown: 0.42, outside: 0.004, tear: 0.022, tears: 5, rough: 0.35, flap: 0.02, curl: 1.3, sink: 0.004, swell: 0.008, crack: 0.012, hollow: 0.026, splinters: 9, splinter: 0.7, pieces: 14, piece: 0.5, force: 1.35, amount: 1.15, spread: 0.5, back: 0.1, drop: 0.34 },
  { name: 'Shattered skull', radius: 0.03, towardsCrown: 0.5, outside: 0.004, tear: 0.07, tears: 3, rough: 0.4, flap: 0.014, curl: 0.9, sink: 0.021, swell: 0.02, crack: 0.05, hollow: 0.02, splinters: 12, splinter: 0.8, pieces: 12, piece: 0.5, force: 1.05, amount: 1.1, spread: 0.85, back: 0.2, drop: 0.34 },
  { name: 'Torn scalp', radius: 0.058, towardsCrown: 0.62, outside: 0.012, tear: 0.03, tears: 4, rough: 0.5, flap: 0.05, curl: 2, sink: 0.008, swell: 0.018, crack: 0.025, hollow: 0.03, splinters: 18, splinter: 1.1, pieces: 22, piece: 0.65, force: 1.2, amount: 1.4, spread: 1, back: 0.2, drop: 0.36 },
  { name: 'Blown open', radius: 0.086, towardsCrown: 0.4, outside: 0.018, tear: 0.03, tears: 5, rough: 0.95, flap: 0.034, curl: 1.6, sink: 0.01, swell: 0.024, crack: 0.035, hollow: 0.036, splinters: 24, splinter: 1.15, pieces: 32, piece: 0.75, force: 1.3, amount: 1.7, spread: 1.15, back: 0.25, drop: 0.38 },
  { name: 'Full burst', radius: 0.135, towardsCrown: 0.8, outside: 0.03, tear: 0.025, tears: 4, rough: 1.1, flap: 0.036, curl: 1.3, sink: 0.004, swell: 0.034, crack: 0, hollow: 0.03, splinters: 30, splinter: 1, pieces: 46, piece: 0.85, force: 1.25, amount: 2, spread: 1.7, back: 0.5, drop: 0.4 },
];

let current = 4;
export const headLook = (): HeadLook => HEAD_LOOKS[current];
export const setHeadLook = (i: number): HeadLook => HEAD_LOOKS[(current = Math.min(HEAD_LOOKS.length - 1, Math.max(0, i)))];
