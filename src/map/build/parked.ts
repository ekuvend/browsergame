import { RawChunk, XY, type Manifest } from '../format';
import { bankProfile, BANK_SCALE, WALK_SCALE } from '../relief';
import { SDF_SCALE, texelSize } from './mask';
import { gridHeight } from './marks';

/** Numbers per car: x, y, z, yaw, pitch, roll, dice 0..1. */
export const CAR_STRIDE = 7;
/** Room one car takes, half sizes. */
const HALF_W = 0.95, HALF_L = 2.45;
/** The map draws parking aisles at this width, cm. */
const AISLE = 550;
/** Streets where people leave cars at the kerb. */
const KERBSIDE = new Set(['residential', 'living_street', 'unclassified', 'tertiary']);

/** Same number for the same place, whichever chunk asks. */
function dice(x: number, z: number, salt: number): number {
  let h = Math.imul(Math.round(x * 2), 374761393) ^ Math.imul(Math.round(z * 2), 668265263) ^ Math.imul(salt, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 14)) >>> 0) / 4294967296;
}

interface Ground { mask: Uint8Array; relief: Uint8Array; size: number; heights: Float32Array; walls: Float32Array; props: Float32Array }

/**
 * Cars on real parking aisles and along real side streets. Where the cars
 * stand is made up; where cars can stand is not. A place counts only when all
 * of the car fits: on paved ground or carriageway, off the pavement, clear of
 * walls, posts, trees, crossings and other cars.
 */
export function parkCars(raw: RawChunk, m: Manifest, g: Ground): Float32Array<ArrayBuffer> {
  const S = m.chunkSize, scale = 1 / texelSize(g.size, S), out: number[] = [];
  const read = (px: Uint8Array, x: number, z: number, c: number) => {
    const i = Math.min(g.size - 1, Math.max(0, Math.round(x * scale + 0.5))), j = Math.min(g.size - 1, Math.max(0, Math.round(z * scale + 0.5)));
    return px[(j * g.size + i) * 4 + c];
  };
  const road = (x: number, z: number) => (read(g.mask, x, z, 0) - 128) / SDF_SCALE;
  const pave = (x: number, z: number) => (read(g.mask, x, z, 1) - 128) / SDF_SCALE;
  const walk = (x: number, z: number) => (read(g.relief, x, z, 3) - 128) / WALK_SCALE;

  // Walls, fences and posts on a 1 m grid.
  const n = S + 1, taken = new Uint8Array(n * n);
  const block = (x: number, z: number) => {
    if (x >= 0 && z >= 0 && x < n && z < n) taken[Math.floor(z) * n + Math.floor(x)] = 1;
  };
  const w = g.walls;
  for (let i = 0; i + 11 < w.length; i += 12) {
    const dx = w[i + 3] - w[i], dz = w[i + 5] - w[i + 2], k = Math.ceil(Math.hypot(dx, dz) * 2);
    if (k > 1200) continue;
    for (let q = 0; q <= k; q++) block(w[i] + (dx * q) / (k || 1), w[i + 2] + (dz * q) / (k || 1));
  }
  for (let i = 0; i < g.props.length; i += 5) block(g.props[i], g.props[i + 2]);

  // Keep crossings and stop lines free.
  const paint = raw.get('mark_xy'), attr = raw.get('mark_attr'), free: [number, number][] = [];
  raw.parts('mark', (a, b, i) => {
    if (m.markKinds[attr[i * 6]] === 'zebra' || m.markKinds[attr[i * 6]] === 'stop') for (let k = a; k < b; k++) free.push([paint[k * 2] * XY, paint[k * 2 + 1] * XY]);
  });

  const fits = (x: number, z: number, yaw: number, kerb: boolean): boolean => {
    // Borders stay empty: the neighbour's walls are not known here.
    if (x < 3 || z < 3 || x > S - 3 || z > S - 3) return false;
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);
    for (const u of [-1, -0.5, 0, 0.5, 1])
      for (const v of [-1, 0, 1]) {
        const px = x + fx * u * HALF_L - fz * v * HALF_W, pz = z + fz * u * HALF_L + fx * v * HALF_W, r = road(px, pz);
        if (kerb) {
          if (r < 0.02) return false;
        } else if (r > -0.15 || pave(px, pz) < 0.05 || walk(px, pz) > -0.2 || bankProfile(read(g.relief, px, pz, 0) / BANK_SCALE, -r) > 0.08) return false;
        const i = Math.floor(px), j = Math.floor(pz);
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (taken[Math.min(n - 1, Math.max(0, j + b)) * n + Math.min(n - 1, Math.max(0, i + a))]) return false;
      }
    if (kerb && free.some(([a, b]) => Math.hypot(a - x, b - z) < 8)) return false;
    for (let i = 0; i < out.length; i += CAR_STRIDE) {
      const dx = out[i] - x, dz = out[i + 2] - z;
      if (dx * dx + dz * dz > 30) continue;
      // Clear along or across, seen from either car.
      const apart = (a: number) => {
        const s = Math.sin(a), c = Math.cos(a), along = Math.abs(dx * s - dz * c), across = Math.abs(dx * c + dz * s), turn = Math.abs(Math.sin(yaw - out[i + 3]));
        const l = HALF_L * (1 - turn) + HALF_W * turn, b = HALF_W * (1 - turn) + HALF_L * turn;
        return along > HALF_L + l + 0.1 || across > HALF_W + b + 0.3;
      };
      if (!apart(yaw) && !apart(out[i + 3])) return false;
    }
    return true;
  };
  const put = (x: number, z: number, yaw: number) => {
    const fx = Math.sin(yaw), fz = -Math.cos(yaw), h = (a: number, b: number) => gridHeight(g.heights, m, x + fx * a - fz * b, z + fz * a + fx * b);
    const front = h(1.35, 0), back = h(-1.35, 0), right = h(0, 0.75), left = h(0, -0.75);
    // Nobody parks on a cliff; the height grid is wrong there anyway.
    if (Math.abs(front - back) > 0.45 || Math.abs(right - left) > 0.25) return;
    out.push(x, (front + back + left + right) / 4 + 0.01, z, yaw, Math.atan2(front - back, 2.7), Math.atan2(right - left, 1.5), dice(x, z, 3));
  };

  const xy = raw.get('way_xy'), way = raw.get('way_attr');
  raw.parts('way', (a, b, i) => {
    const cls = m.roadClasses[way[i * 4 + 1]], cm = way[i * 4 + 2], half = cm / 200;
    const lot = cls === 'service' && cm === AISLE, street = KERBSIDE.has(cls) && cm >= 680;
    if (!lot && !street) return;
    let total = 0, run = 0;
    for (let k = a + 1; k < b; k++) total += Math.hypot(xy[k * 2] - xy[k * 2 - 2], xy[k * 2 + 1] - xy[k * 2 - 1]) * XY;
    const gap = lot ? 2.65 : 5.9, end = lot ? 1.5 : 11;
    for (let k = a + 1; k < b; k++) {
      const ax = xy[k * 2 - 2] * XY, az = xy[k * 2 - 1] * XY, dx = xy[k * 2] * XY - ax, dz = xy[k * 2 + 1] * XY - az, len = Math.hypot(dx, dz);
      if (len < 0.2) continue;
      const ux = dx / len, uz = dz / len, along = Math.atan2(ux, -uz);
      for (let at = Math.ceil(run / gap) * gap - run; at < len; at += gap) {
        if (run + at < end || run + at > total - end) continue;
        const cx = ax + ux * at, cz = az + uz * at;
        for (const side of [1, -1]) {
          const roll = dice(cx, cz, side);
          if (lot) {
            // Fuller close to one end, as lots are.
            if (roll > 0.62) continue;
            const off = half + HALF_L + 0.25, yaw = along + (side * Math.PI) / 2 + (dice(cx, cz, 9) > 0.7 ? Math.PI : 0) + (roll - 0.3) * 0.06;
            const x = cx - uz * side * off, z = cz + ux * side * off;
            if (fits(x, z, yaw, false)) put(x, z, yaw);
          } else {
            // Cars come in groups; narrow streets have them on one side.
            const group = dice(Math.floor(cx / 24) * 24, Math.floor(cz / 24) * 24, 5);
            if (roll > group * 0.85 || (cm < 900 && side !== (dice(way[i * 4], 0, 7) > 0.5 ? 1 : -1))) continue;
            const off = half - HALF_W - 0.12, x = cx - uz * side * off, z = cz + ux * side * off, yaw = along + (side < 0 && !way[i * 4 + 3] ? Math.PI : 0) + (roll - 0.4) * 0.05;
            if (fits(x, z, yaw, true)) put(x, z, yaw);
          }
        }
      }
      run += len;
    }
  });
  return new Float32Array(out);
}
