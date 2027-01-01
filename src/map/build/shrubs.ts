import { RawChunk, XY, type Manifest } from '../format';
import { iceNoise } from '../ice';
import type { Placed } from './chunk';
import { gridHeight } from './marks';
import { dice, type Room } from './room';

const CELL = 7, MOST = 130, TRACK = 3.2;

/** Shrubs in gardens and parks: in clumps on open ground, more of them along walls and fences. */
export function addShrubs(raw: RawChunk, m: Manifest, room: Room, cx: number, cz: number): Placed[] {
  const kind = m.propKinds.indexOf('bush'), S = m.chunkSize, out: Placed[] = [];
  if (kind < 0) return out;
  const xy = raw.get('rail_xy'), rails: number[][] = [];
  raw.parts('rail', (a, b) => {
    for (let p = a + 1; p < b; p++) rails.push([xy[2 * p - 2] * XY, xy[2 * p - 1] * XY, xy[2 * p] * XY, xy[2 * p + 1] * XY]);
  });
  const onTrack = (x: number, z: number) => rails.some(([ax, az, bx, bz]) => {
    const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(ax + dx * t - x, az + dz * t - z) < TRACK;
  });
  const snap = (v: number) => Math.round(v * 64) / 64;
  for (let j = 0; j < S / CELL; j++)
    for (let i = 0; i < S / CELL; i++) {
      const gx = cx * S + i * CELL, gz = cz * S + j * CELL;
      const x = snap((i + dice(gx, gz, 61)) * CELL), z = snap((j + dice(gx, gz, 62)) * CELL);
      if (x < 2 || z < 2 || x > S - 2 || z > S - 2 || room.road(x, z) > -3 || room.pave(x, z) > -1 || room.lake(x, z) || room.bank(x, z) > 0.05 || !room.free(x, z) || onTrack(x, z)) continue;
      const wall = [[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]].some(([a, b]) => !room.free(x + a, z + b));
      const clump = iceNoise(gx * 0.45 + 31, gz * 0.45 + 7);
      if (dice(gx, gz, 63) > (wall ? 0.22 : 0.02) + (clump > 0.68 ? 0.3 : 0)) continue;
      out.push([kind, x, gridHeight(room.ground.heights, m, x, z) - 0.05, z, 0.65 + 0.6 * dice(gx, gz, 64), dice(gx, gz, 65) * Math.PI * 2]);
      room.block(x, z);
      if (out.length >= MOST) return out;
    }
  return out;
}
