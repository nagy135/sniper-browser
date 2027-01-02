/** How a rifle round opens a head: the scalp tears in long strips towards the crown. Lengths are metres, see `wound.ts` for the space they are measured in. */
export const HEAD_WOUND = {
  /** Radius of the opening, and where its middle lies between the point where the bullet leaves (0) and the crown (1) */
  radius: 0.058, towardsCrown: 0.62,
  /** The middle of the opening lies this far outside the head: a shallow, wide opening */
  outside: 0.012,
  /** Tears that run on from the edge: length and how many */
  tear: 0.03, tears: 4,
  /** Unevenness of the edge, 1 is about 18 mm */
  rough: 0.5,
  /** Torn scalp that stays attached: length, and how far it folds back in radians */
  flap: 0.05, curl: 2,
  /** How far the broken skull sinks in, and how far pressure lifts it for a few milliseconds */
  sink: 0.008, swell: 0.018,
  /** Cracks in the skin around the entry */
  crack: 0.025,
  /** Depth of the hollow behind the edge, number and size of the bone splinters around it */
  hollow: 0.03, splinters: 18, splinter: 1.1,
  /** Loose pieces that fly off and their size */
  pieces: 22, piece: 0.65,
  /** Blood in the air: speed, amount, width of the cone, share that comes back towards the shooter, size of the drops */
  force: 1.2, amount: 1.4, spread: 1, back: 0.2, drop: 0.36,
};
