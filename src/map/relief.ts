import { iceNoise } from './ice';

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

/** Loose snow on streets nobody salts and on yards, metres at most. */
const STREET_LOOSE = 0.045, KERB_LOOSE = 0.07, YARD_LOOSE = 0.07, LAKE_LOOSE = 0.09;

/**
 * Depth of snow that lies below the surface of the height grid: deep on grass,
 * thin on side streets (gone from the wheel tracks) and in drifts on yards.
 * `road`, `pave`, `walk` = metres inside each, `lane` = metres to the lane
 * centre, `open` = mask alpha (0 salted, 0.5 normal, 1 lake), `n` = noise 0..1.
 * On a lake `n` is lakeSnow: the wind leaves drifts between bare ice.
 */
export function looseDepth(road: number, pave: number, walk: number, lane: number, open: number, n: number): number {
  if (open > 0.588) return LAKE_LOOSE * smooth(0.75, 0.95, open) * n;
  const out = -road, bare = smooth(-0.3, 0.1, pave);
  const lawn = LOOSE_DEPTH * smooth(0.3, 1.2, out) * (1 - bare);
  const plain = smooth(0.35, 0.48, open), off = smooth(0.34, 0.66, Math.abs(lane - 0.76));
  const street = plain * smooth(0.02, 0.4, road) * off * (STREET_LOOSE * (0.4 + 0.9 * n) + KERB_LOOSE * (1 - smooth(0.5, 1.9, road)));
  const yard = YARD_LOOSE * smooth(0.25, 0.9, out) * bare * (1 - smooth(-0.35, 0.05, walk)) * smooth(0.22, 0.75, n);
  return lawn + street + yard;
}

/** How much of a drift lies here on the ice, 0..1. */
export const lakeSnow = (x: number, z: number): number => 1 - smooth(0.36, 0.62, iceNoise(x * 0.31 + 9, z * 0.31 + 9) * 0.62 + iceNoise(x * 1.7 + 3, z * 1.7 + 3) * 0.38);

/** Needs ICE_GLSL. */
export const LOOSE_GLSL = /* glsl */ `
  float lakeSnow(vec2 p) { return 1.0 - smoothstep(0.36, 0.62, iceNoise(p * 0.31 + 9.0) * 0.62 + iceNoise(p * 1.7 + 3.0) * 0.38); }
  float looseDepth(float road, float pave, float walk, float lane, float open, float n) {
    float out_ = -road, bare = smoothstep(-0.3, 0.1, pave), plain = smoothstep(0.35, 0.48, open), off = smoothstep(0.34, 0.66, abs(lane - 0.76));
    if (open > 0.588) return ${LAKE_LOOSE} * smoothstep(0.75, 0.95, open) * n;
    return (${LOOSE_DEPTH} * smoothstep(0.3, 1.2, out_) * (1.0 - bare)
      + plain * smoothstep(0.02, 0.4, road) * off * (${STREET_LOOSE} * (0.4 + 0.9 * n) + ${KERB_LOOSE} * (1.0 - smoothstep(0.5, 1.9, road)))
      + ${YARD_LOOSE} * smoothstep(0.25, 0.9, out_) * bare * (1.0 - smoothstep(-0.35, 0.05, walk)) * smoothstep(0.22, 0.75, n));
  }`;
