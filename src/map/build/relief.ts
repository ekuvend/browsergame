import { RawChunk, XY, type Manifest } from '../format';
import { BANK_SCALE, KERB_SCALE, LANE_SCALE, smooth, WALK_SCALE } from '../relief';
import { polygonField, texelSize, type GroundFields } from './mask';

/** Side of a ground detail tile, metres. */
export const TILE = 16;
const LANE_REACH = 2.55;
/** Kerb height. Estonian streets use 12 to 15 cm. */
const KERB = 0.13;
/** Coarse grid for things that change slowly along the street. */
const CELL = 1;
const FAR = 9;

export interface Relief {
  data: Uint8Array<ArrayBuffer>;
  /** 1 = this tile has kerbs or banks, row = south. */
  tiles: Uint8Array<ArrayBuffer>;
}

/** Smooth random lumps, 0..1, one per metre of x and z. */
function lumps(x: number, z: number): number {
  const at = (i: number, j: number) => {
    let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    return ((h ^ (h >>> 14)) >>> 0) / 4294967296;
  };
  const i = Math.floor(x), j = Math.floor(z);
  let a = x - i, b = z - j;
  a = a * a * (3 - 2 * a);
  b = b * b * (3 - 2 * b);
  return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
}

/** Lowers `out` to the distance from discs: 0 inside, 1 at `soft` metres outside. */
function discs(xy: ArrayLike<number>, r: ArrayLike<number>, pick: number, n: number, soft: number): Float32Array {
  const out = new Float32Array(n * n).fill(1);
  for (let i = 0; i < r.length / 2; i++) {
    const rad = r[i * 2 + pick] / 10;
    if (!rad) continue;
    const cx = xy[i * 2] * XY, cz = xy[i * 2 + 1] * XY, reach = rad + soft;
    for (let j = Math.max(0, Math.ceil(cz - reach + 1)); j <= Math.min(n - 1, cz + reach + 1); j++)
      for (let k = Math.max(0, Math.ceil(cx - reach + 1)); k <= Math.min(n - 1, cx + reach + 1); k++) {
        const v = (Math.hypot(k - 1 - cx, j - 1 - cz) - rad) / soft;
        if (v < out[j * n + k]) out[j * n + k] = Math.max(0, v);
      }
  }
  return out;
}

/** 0 on and next to bridge decks, 1 away from them. The ground there lies just
 *  below the deck, and a bank would poke through it. */
function besideDecks(raw: RawChunk, n: number): Float32Array {
  const xy = raw.get('deck_xy'), w = raw.get('deck_w'), kind = raw.get('deck_kind'), dots: number[] = [], r: number[] = [];
  raw.parts('deck', (a, b, i) => {
    if (kind[i] === 2) return; // a footbridge is high up or has steps
    const rad = Math.min(255, Math.round((w[i] / 200 + 1.8) * 10));
    for (let k = a + 1; k < b; k++) {
      const dx = xy[k * 2] - xy[k * 2 - 2], dz = xy[k * 2 + 1] - xy[k * 2 - 1], m = Math.max(1, Math.ceil((Math.hypot(dx, dz) * XY) / 2));
      for (let q = 0; q <= m; q++) {
        dots.push(xy[k * 2 - 2] + (dx * q) / m, xy[k * 2 - 1] + (dz * q) / m);
        r.push(rad, rad);
      }
    }
  });
  return discs(dots, r, 0, n, 1.5);
}

/** Squared distance to lane centres. Lanes end flat, not with a round loop. */
function laneField(raw: RawChunk, n: number, s: number): Float32Array | null {
  const xy = raw.get('lane_xy');
  if (!xy.length) return null;
  const d2 = new Float32Array(n * n).fill(LANE_REACH * LANE_REACH);
  raw.parts('lane', (a, b) => {
    for (let i = a + 1; i < b; i++) {
      const ax = xy[i * 2 - 2] * XY, az = xy[i * 2 - 1] * XY, bx = xy[i * 2] * XY, bz = xy[i * 2 + 1] * XY;
      const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz || 1;
      const x0 = Math.max(0, Math.ceil((Math.min(ax, bx) - LANE_REACH) / s + 0.5)), x1 = Math.min(n - 1, (Math.max(ax, bx) + LANE_REACH) / s + 0.5);
      const z0 = Math.max(0, Math.ceil((Math.min(az, bz) - LANE_REACH) / s + 0.5)), z1 = Math.min(n - 1, (Math.max(az, bz) + LANE_REACH) / s + 0.5);
      for (let j = z0; j <= z1; j++)
        for (let k = x0; k <= x1; k++) {
          const px = (k - 0.5) * s - ax, pz = (j - 0.5) * s - az, t = (px * dx + pz * dz) / len2;
          if ((t < 0 && i === a + 1) || (t > 1 && i === b - 1)) continue;
          const u = Math.min(1, Math.max(0, t)), d = (px - u * dx) ** 2 + (pz - u * dz) ** 2, o = j * n + k;
          if (d < d2[o]) d2[o] = d;
        }
    }
  });
  return d2;
}

/** Nearest kerb of streets and of lanes into yards, with the bank of that street. */
function edges(raw: RawChunk, n: number) {
  const street = new Float32Array(n * n).fill(FAR), lane = new Float32Array(n * n).fill(FAR);
  const bank = new Float32Array(n * n), laneBank = new Float32Array(n * n);
  const xy = raw.get('edge_xy'), attr = raw.get('edge_attr');
  raw.parts('edge', (a, b, w) => {
    const half = attr[w * 3] / 200, high = attr[w * 3 + 1] / 100, kerbed = attr[w * 3 + 2] > 0;
    const best = kerbed ? street : lane, amp = kerbed ? bank : laneBank, reach = half + 6;
    for (let i = a + 1; i < b; i++) {
      const ax = xy[i * 2 - 2] * XY, az = xy[i * 2 - 1] * XY, bx = xy[i * 2] * XY, bz = xy[i * 2 + 1] * XY;
      const dx = bx - ax, dz = bz - az, inv = 1 / (dx * dx + dz * dz || 1);
      const x1 = Math.min(n - 1, Math.max(ax, bx) + reach + 1), z1 = Math.min(n - 1, Math.max(az, bz) + reach + 1);
      for (let j = Math.max(0, Math.ceil(Math.min(az, bz) - reach + 1)); j <= z1; j++)
        for (let k = Math.max(0, Math.ceil(Math.min(ax, bx) - reach + 1)); k <= x1; k++) {
          const px = k - 1 - ax, pz = j - 1 - az, t = Math.min(1, Math.max(0, (px * dx + pz * dz) * inv));
          const e = Math.hypot(px - t * dx, pz - t * dz) - half, o = j * n + k;
          if (e < best[o]) {
            best[o] = e;
            amp[o] = high;
          }
        }
    }
  });
  return { street, lane, bank, laneBank };
}

export function buildRelief(raw: RawChunk, m: Manifest, size: number, { road, pave, rail }: GroundFields): Relief {
  const s = texelSize(size, m.chunkSize), count = size * size;
  const data = new Uint8Array(count * 4);
  const side = m.chunkSize / TILE, tiles = new Uint8Array(side * side);
  for (let k = 0; k < count; k++) data[k * 4 + 2] = 255;
  if (!road) return { data, tiles };

  const walk = polygonField(raw, 'walk', size, s);
  const lanes = laneField(raw, size, s);
  // One spare cell on every side, like the mask.
  const n = m.chunkSize / CELL + 3;
  const { street, lane, bank, laneBank } = edges(raw, n);
  const rxy = raw.get('ramp_xy'), rr = raw.get('ramp_r');
  const kerbCut = discs(rxy, rr, 0, n, 1.3), bankCut = discs(rxy, rr, 1, n, 1.4), open = besideDecks(raw, n);

  // Mix down to two coarse fields: kerb height and bank height, cuts included.
  const kerbAt = new Float32Array(n * n), bankAt = new Float32Array(n * n);
  for (let k = 0; k < n * n; k++) {
    const drive = Math.min(1, Math.max(0, (lane[k] - 0.3) / 1.3));
    const near = 1 - smooth(1.5, 5, street[k]);
    kerbAt[k] = KERB * near * kerbCut[k] * drive;
    kerbAt[k] *= open[k];
    bankAt[k] = open[k] * (street[k] < lane[k] + 1.5 ? bank[k] * bankCut[k] * drive : street[k] > 2 ? laneBank[k] * bankCut[k] : 0);
  }
  const ox = raw.cx * m.chunkSize, oz = raw.cz * m.chunkSize;
  const mix = (f: Float32Array, u: number, v: number) => {
    const i = Math.min(n - 2, Math.floor(u)), j = Math.min(n - 2, Math.floor(v)), a = u - i, b = v - j, o = j * n + i;
    return (f[o] * (1 - a) + f[o + 1] * a) * (1 - b) + (f[o + n] * (1 - a) + f[o + n + 1] * a) * b;
  };
  for (let j = 0, k = 0; j < size; j++)
    for (let i = 0; i < size; i++, k++) {
      const o = k * 4;
      if (lanes) data[o + 2] = Math.min(255, Math.round(Math.sqrt(lanes[k]) * LANE_SCALE));
      const side_ = walk ? walk[k] : -FAR;
      if (walk) data[o + 3] = Math.min(255, Math.max(0, Math.round(128 + side_ * WALK_SCALE)));
      const d = -road[k];
      if (d > 6.2 || d < -1.5) continue;
      const x = (i - 0.5) * s, z = (j - 0.5) * s, u = x + 1, v = z + 1;
      // Kerbs hold on under the pavement and fade out on grass behind it.
      const kerb = mix(kerbAt, u, v);
      if (kerb > 0.004) data[o + 1] = Math.round(kerb * KERB_SCALE);
      let high = mix(bankAt, u, v);
      // Trams keep their own path clear. The field holds squares.
      if (rail) high *= smooth(1.5, 2.9, Math.sqrt(rail[k]));
      if (high < 0.03) continue;
      // Lots and squares are cleared right up to the lane.
      if (pave) high *= 1 - 0.75 * smooth(-0.5, 0.5, pave[k]) * smooth(0.8, 2, -side_);
      const wx = ox + x, wz = oz + z;
      // Each layer lies at its own angle, or its squares cut teeth into the crest of a slanted street.
      const slow = lumps((wx * 0.87 + wz * 0.5) / 9, (wz * 0.87 - wx * 0.5) / 9) * 0.6 + lumps((wx * 0.95 - wz * 0.31) / 4.9, (wz * 0.95 + wx * 0.31) / 4.9) * 0.4;
      const lump = (lumps((wx * 0.78 + wz * 0.63) / 2.6, (wz * 0.78 - wx * 0.63) / 2.6) + lumps((wx * 0.64 - wz * 0.77) / 3.1, (wz * 0.64 + wx * 0.77) / 3.1)) / 2;
      data[o] = Math.min(255, Math.round(high * (0.45 + 0.95 * slow) * (0.86 + 0.28 * lump) * BANK_SCALE));
    }

  for (let k = 0; k < count; k++) {
    if (!data[k * 4] && !data[k * 4 + 1]) continue;
    // A step shows only next to the road edge; inside the road it has no height.
    if (road[k] > 1) continue;
    const i = k % size, j = (k - i) / size;
    const c0 = Math.floor(Math.max(0, (i - 1.5) * s) / TILE), c1 = Math.floor(Math.min(m.chunkSize - 0.01, (i + 0.5) * s) / TILE);
    const r0 = Math.floor(Math.max(0, (j - 1.5) * s) / TILE), r1 = Math.floor(Math.min(m.chunkSize - 0.01, (j + 0.5) * s) / TILE);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) tiles[r * side + c] = 1;
  }
  return { data, tiles };
}
