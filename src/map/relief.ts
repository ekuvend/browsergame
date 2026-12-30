/** Small shapes on top of the 4 m height grid: kerbs and ploughed snow banks.
 *  The worker bakes them into one texture per chunk. The ground shader and the
 *  car read the same texels, so what you see is what the wheels feel.
 *
 *  R bank size (the profile across it is bankProfile), G kerb height, B distance to the lane centre, A signed
 *  distance to raised pavement. */
export const BANK_SCALE = 200;
export const KERB_SCALE = 1000;
export const LANE_SCALE = 100;
export const WALK_SCALE = 40;

/** Width of the kerb face, metres. */
export const KERB_FACE = 0.2;
/** Fresh snow on grass and in yards. Its top is the height grid itself. */
export const LOOSE_DEPTH = 0.13;
/** Snow left under a tyre, share of the full depth. */
export const PACKED_SHARE = 0.28;

export const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Height of a ploughed bank `d` metres outside the kerb line. `size` is about
 *  its top. Worked out where it is needed and not baked: a half-metre texel is
 *  too coarse for the steep side and would leave teeth along slanted streets. */
export function bankProfile(size: number, d: number): number {
  if (size <= 0 || d <= 0) return 0;
  const crest = 0.75 + 0.55 * size;
  return size * smooth(0.02, crest, d) * (1 - smooth(crest, crest + 0.8 + 1.6 * size, d));
}

export const BANK_GLSL = /* glsl */ `
  float bankProfile(float size, float d) {
    float crest = 0.75 + 0.55 * size;
    return size * smoothstep(0.02, crest, d) * (1.0 - smoothstep(crest, crest + 0.8 + 1.6 * size, d));
  }`;
