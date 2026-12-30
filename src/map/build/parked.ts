import { RawChunk, XY, type Manifest } from '../format';
import { gridHeight } from './marks';
import { dice, type Room } from './room';

/** Numbers per car: x, y, z, yaw, pitch, roll, dice 0..1. */
export const CAR_STRIDE = 7;
/** Room one car takes, half sizes. */
const HALF_W = 0.95, HALF_L = 2.45;
/** The map draws parking aisles at this width, cm. */
const AISLE = 550;
/** Streets where people leave cars at the kerb. */
const KERBSIDE = new Set(['residential', 'living_street', 'unclassified', 'tertiary']);

/**
 * Cars on real parking aisles and along real side streets. Where the cars
 * stand is made up; where cars can stand is not. A place counts only when all
 * of the car fits: on paved ground or carriageway, off the pavement, clear of
 * walls, posts, trees, crossings and other cars.
 */
export function parkCars(raw: RawChunk, m: Manifest, room: Room): Float32Array<ArrayBuffer> {
  const S = m.chunkSize, heights = room.ground.heights, out: number[] = [];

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
        const px = x + fx * u * HALF_L - fz * v * HALF_W, pz = z + fz * u * HALF_L + fx * v * HALF_W, r = room.road(px, pz);
        if (kerb) {
          if (r < 0.02) return false;
        } else if (r > -0.15 || room.pave(px, pz) < 0.05 || room.walk(px, pz) > -0.2 || room.bank(px, pz) > 0.08) return false;
        if (!room.free(px, pz)) return false;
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
    const fx = Math.sin(yaw), fz = -Math.cos(yaw), h = (a: number, b: number) => gridHeight(heights, m, x + fx * a - fz * b, z + fz * a + fx * b);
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
            const off = half - HALF_W - 0.12, x = cx - uz * side * off, z = cz + ux * side * off, yaw = along + (side < 0 && !(way[i * 4 + 3] & 1) ? Math.PI : 0) + (roll - 0.4) * 0.05;
            if (fits(x, z, yaw, true)) put(x, z, yaw);
          }
        }
      }
      run += len;
    }
  });
  return new Float32Array(out);
}
