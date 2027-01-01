import { RawChunk, XY, type Manifest } from '../format';
import { CAR_STRIDE } from './parked';
import type { Room } from './room';

/** Streets that carry through traffic, best first. */
export const DRIVEN = ['trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential'];
/** Streets people walk along. */
const WALKED = new Set(['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street']);

/** Numbers per stretch of street: rank in DRIVEN, one-way, bridge, usable band left and right of the centre line, m. */
export const LANE_STRIDE = 5;

/** Where cars drive and people walk in one chunk. Points are x, y, z, chunk-local. */
export interface LaneData {
  points: Float32Array<ArrayBuffer>;
  start: Uint32Array<ArrayBuffer>;
  info: Float32Array<ArrayBuffer>;
  walkPoints: Float32Array<ArrayBuffer>;
  walkStart: Uint32Array<ArrayBuffer>;
  /** From this walk on they lie on platforms. */
  strolls: number;
  /** Turn arrows measured on the road: x, z, direction x, z, ways allowed (see WAY). */
  arrows: Float32Array<ArrayBuffer>;
  /** Zebras, kerb to kerb: x, z to x, z, half the width. One on the edge of the chunk is cut there. */
  zebras: Float32Array<ArrayBuffer>;
}

/** Ways a turn arrow allows, as bits. */
export const WAY = { ahead: 1, right: 2, left: 4 };
/** In the order of ARROWS in tools/map/twb/ortho.py. */
const ARROW_WAYS = [1, 2, 4, 3, 5];
export const ARROW_STRIDE = 5;
export const ZEBRA_STRIDE = 5;

/** Half the width a tram sweeps, plus a step. Nobody strolls there. */
const TRACK = 1.9;
/** Room a parked car takes from the street, kerb to mirror. */
const PARKED = 2.1;

export function buildLanes(raw: RawChunk, m: Manifest, room: Room, cars: Float32Array, platforms: number[][] = []): LaneData {
  const xy = raw.get('way_xy'), zq = raw.get('way_z'), attr = raw.get('way_attr');
  const points: number[] = [], start = [0], info: number[] = [], walkPoints: number[] = [], walkStart = [0];
  const at = (k: number) => [xy[k * 2] * XY, zq.length ? zq[k] / m.heightScale + m.heightBase : 0, xy[k * 2 + 1] * XY] as const;
  const driven = (i: number) => DRIVEN.indexOf(m.roadClasses[attr[i * 4 + 1]]);

  const rails: number[] = [], railAt = raw.get('rail_xy'), railKind = raw.get('rail_kind');
  raw.parts('rail', (a, b, i) => {
    if (railKind[i] === 1) for (let k = a + 1; k < b; k++) rails.push(railAt[k * 2 - 2] * XY, railAt[k * 2 - 1] * XY, railAt[k * 2] * XY, railAt[k * 2 + 1] * XY);
  });
  const onTrack = (x: number, z: number) => {
    for (let i = 0; i < rails.length; i += 4) {
      const ax = rails[i], az = rails[i + 1], dx = rails[i + 2] - ax, dz = rails[i + 3] - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      if ((ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2 < TRACK * TRACK) return true;
    }
    return false;
  };

  // Streets may cross in the middle of a way. Cut them there.
  const seen = new Map<number, number>(), id = (k: number) => xy[k * 2] * 65536 + xy[k * 2 + 1];
  raw.parts('way', (a, b, i) => {
    if (driven(i) < 0) return;
    for (let k = a; k < b; k++) seen.set(id(k), (seen.get(id(k)) ?? 0) + 1);
  });

  raw.parts('way', (a, b, i) => {
    const cls = m.roadClasses[attr[i * 4 + 1]], rank = driven(i), half = attr[i * 4 + 2] / 200, flags = attr[i * 4 + 3];
    if (WALKED.has(cls) && !(flags & 2)) for (const side of [1, -1]) sidewalk(a, b, half, side);
    if (rank < 0) return;
    // Parked cars narrow the whole stretch: drivers keep one line, they do not weave.
    let left = -half, right = half;
    for (let c = 0; c < cars.length; c += CAR_STRIDE)
      for (let k = a + 1; k < b; k++) {
        const [ax, , az] = at(k - 1), [bx, , bz] = at(k), dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
        const px = cars[c] - ax, pz = cars[c + 2] - az, along = (px * dx + pz * dz) / len, side = (-px * dz + pz * dx) / len;
        if (along < -3 || along > len + 3 || Math.abs(side) > half) continue;
        if (side > 0) right = Math.min(right, half - PARKED);
        else left = Math.max(left, PARKED - half);
      }
    for (let k = a, from = a; k < b; k++) {
      points.push(...at(k));
      const cut = k > from && (k === b - 1 || (seen.get(id(k)) ?? 0) > 1);
      if (!cut) continue;
      start.push(points.length / 3);
      info.push(rank, flags & 1, (flags >> 1) & 1, left, right);
      if (k < b - 1) points.push(...at(k));
      from = k;
    }
  });

  /** Follows the pavement beside a street and keeps each clear run of it. */
  function sidewalk(a: number, b: number, half: number, side: number): void {
    let run: number[] = [], last = 1.6, length = 0, gap = 0;
    const end = () => {
      if (length > 12) {
        walkPoints.push(...run);
        walkStart.push(walkPoints.length / 3);
      }
      run = [];
      length = gap = 0;
    };
    for (let k = a + 1; k < b; k++) {
      const [ax, , az] = at(k - 1), [bx, , bz] = at(k), dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
      if (len < 0.3) continue;
      const nx = (-dz / len) * side, nz = (dx / len) * side, n = Math.max(1, Math.ceil(len / 2.5));
      for (let s = k === a + 1 ? 0 : 1; s <= n; s++) {
        const cx = ax + (dx * s) / n, cz = az + (dz * s) / n;
        let best = 0, cost = 9;
        for (let o = 0.9; o <= 6.6; o += 0.4) {
          const x = cx + nx * (half + o), z = cz + nz * (half + o);
          if (x < 0.5 || z < 0.5 || x > m.chunkSize - 0.5 || z > m.chunkSize - 0.5) continue;
          if (room.walk(x, z) < 0.35 || room.road(x, z) > -0.4 || room.bank(x, z) > 0.12 || !room.free(x, z) || onTrack(x, z)) continue;
          const c = Math.abs(o - last) + Math.abs(o - 2) * 0.15;
          if (c < cost) [best, cost] = [o, c];
        }
        if (!best || cost > 2.3) {
          // Step around a post; a longer gap ends the walk.
          if (++gap > 2) end();
          if (!best) continue;
        }
        const x = cx + nx * (half + best), z = cz + nz * (half + best), p = run.length;
        const step = p ? Math.hypot(x - run[p - 3], z - run[p - 1]) : 0;
        if (step > 9) end();
        else length += step;
        gap = 0;
        last = best;
        run.push(x, 0, z);
      }
    }
    end();
  }
  const arrows: number[] = [], arrowAt = raw.get('arrow_xy'), arrowInfo = raw.get('arrow_attr');
  for (let i = 0; i < arrowInfo.length / 4; i++) {
    const a = (arrowInfo[i * 4 + 2] / 65536) * Math.PI * 2;
    arrows.push(arrowAt[i * 2] * XY, arrowAt[i * 2 + 1] * XY, Math.cos(a), -Math.sin(a), ARROW_WAYS[arrowInfo[i * 4]]);
  }
  const zebras: number[] = [], markAt = raw.get('mark_xy'), markInfo = raw.get('mark_attr');
  raw.parts('mark', (a, b, i) => {
    if (m.markKinds[markInfo[i * 6]] === 'zebra') zebras.push(...[a, b - 1].flatMap((k) => [markAt[k * 2] * XY, markAt[k * 2 + 1] * XY]), markInfo[i * 6 + 1] / 200);
  });
  // On a platform nobody takes another way than its ends.
  const strolls = walkStart.length - 1;
  for (const s of platforms) {
    for (let i = 0; i < s.length; i += 2) walkPoints.push(s[i], 0, s[i + 1]);
    walkStart.push(walkPoints.length / 3);
  }
  const f = (v: number[]) => new Float32Array(v), u = (v: number[]) => new Uint32Array(v);
  return { points: f(points), start: u(start), info: f(info), walkPoints: f(walkPoints), walkStart: u(walkStart), strolls, arrows: f(arrows), zebras: f(zebras) };
}
