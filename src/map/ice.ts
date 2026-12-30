/** Ice patch noise. The GLSL twin gives the same field, so ice you see is the
 *  ice you drive on. Integer hash: same bits on CPU and GPU. */
const CELL = 11;

function hash(x: number, z: number): number {
  let h = (Math.imul(x, 0x27d4eb2d) ^ Math.imul(z, 0x165667b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return (h & 0xffff) / 0xffff;
}

export function iceNoise(x: number, z: number): number {
  const u = x / CELL, v = z / CELL;
  const i = Math.floor(u), j = Math.floor(v);
  let a = u - i, b = v - j;
  a = a * a * (3 - 2 * a);
  b = b * b * (3 - 2 * b);
  const top = hash(i, j) * (1 - a) + hash(i + 1, j) * a;
  const bottom = hash(i, j + 1) * (1 - a) + hash(i + 1, j + 1) * a;
  return top * (1 - b) + bottom * b;
}

/** Noise above this is bare ice. */
export const ICE_ON_ROAD = 0.74;

export const ICE_GLSL = /* glsl */ `
  float iceHash(ivec2 p) {
    uint h = (uint(p.x) * 0x27d4eb2du) ^ (uint(p.y) * 0x165667b1u);
    h = (h ^ (h >> 15)) * 0x85ebca6bu;
    h = h ^ (h >> 13);
    return float(h & 0xffffu) / 65535.0;
  }
  float iceNoise(vec2 p) {
    p /= ${CELL.toFixed(1)};
    vec2 f = floor(p);
    ivec2 i = ivec2(f);
    vec2 w = p - f;
    w = w * w * (3.0 - 2.0 * w);
    return mix(mix(iceHash(i), iceHash(i + ivec2(1, 0)), w.x),
               mix(iceHash(i + ivec2(0, 1)), iceHash(i + ivec2(1, 1)), w.x), w.y);
  }
`;
