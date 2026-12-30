import { RawChunk, XY, type Manifest } from '../format';
import type { Placed } from './chunk';
import { block, quad } from './details';
import { gridHeight } from './marks';
import type { MeshBuilder, Rgb } from './mesh';
import type { Room } from './room';

const WIRE: Rgb = [30, 31, 33];
/** Tallinn trams take power about this high above the rail. */
const HIGH = 5.6;
const SPACING = 31;

/** Contact wire above every tram track, on masts beside it where there is room. */
export function addTramWires(raw: RawChunk, m: Manifest, room: Room, mesh: MeshBuilder): Placed[] {
  const kind = m.propKinds.indexOf('mast'), xy = raw.get('rail_xy'), tram = raw.get('rail_kind'), out: Placed[] = [], S = m.chunkSize;
  if (kind < 0) return out;
  const ground = (x: number, z: number) => gridHeight(room.ground.heights, m, x, z);
  const rails: [number, number][] = [];
  raw.parts('rail', (a, b, i) => {
    if (!tram[i]) return;
    for (let k = a + 1; k < b; k++) {
      const ax = xy[k * 2 - 2] * XY, az = xy[k * 2 - 1] * XY, dx = xy[k * 2] * XY - ax, dz = xy[k * 2 + 1] * XY - az, n = Math.ceil(Math.hypot(dx, dz) / 2);
      for (let q = 0; q <= n; q++) rails.push([ax + (dx * q) / (n || 1), az + (dz * q) / (n || 1)]);
    }
  });
  raw.parts('rail', (a, b, i) => {
    if (!tram[i]) return;
    let run = 0;
    for (let k = a + 1; k < b; k++) {
      const ax = xy[k * 2 - 2] * XY, az = xy[k * 2 - 1] * XY, dx = xy[k * 2] * XY - ax, dz = xy[k * 2 + 1] * XY - az, len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const ux = dx / len, uz = dz / len, inside = (x: number, z: number) => x >= 0 && z >= 0 && x < S && z < S;
      // The line reaches past the chunk; each chunk draws its own part.
      for (let s = 0; s < len; s += 8) {
        const e = Math.min(len, s + 8), x0 = ax + ux * s, z0 = az + uz * s, x1 = ax + ux * e, z1 = az + uz * e;
        if (!inside((x0 + x1) / 2, (z0 + z1) / 2)) continue;
        const y0 = ground(x0, z0) + HIGH, y1 = ground(x1, z1) + HIGH, t = 0.02;
        quad(mesh, [x0 - uz * t, y0, z0 + ux * t], [x1 - uz * t, y1, z1 + ux * t], [x1 + uz * t, y1, z1 - ux * t], [x0 + uz * t, y0, z0 - ux * t], [0, -1, 0], WIRE);
        for (const o of [1, -1]) quad(mesh, [x0, y0 - t, z0], [x1, y1 - t, z1], [x1, y1 + t, z1], [x0, y0 + t, z0], [-uz * o, 0, ux * o], WIRE);
      }
      for (let s = Math.ceil(run / SPACING) * SPACING - run; s < len; s += SPACING) {
        const cx = ax + ux * s, cz = az + uz * s;
        find: for (const off of [2.3, 2.8, 3.6, 4.6, 6, 7.5])
          for (const side of [1, -1]) {
            const x = cx - uz * side * off, z = cz + ux * side * off;
            if (x < 1 || z < 1 || x > S - 1 || z > S - 1 || room.road(x, z) > -0.35 || !room.free(x, z)) continue;
            if (rails.some(([p, q]) => Math.hypot(p - x, q - z) < 1.9) || out.some((p) => Math.hypot(p[1] - x, p[3] - z) < 9)) continue;
            const y = ground(x, z), top = ground(cx, cz) + HIGH + 0.5;
            out.push([kind, x, y, z, 1, 0]);
            // Arm from the mast to just past the wire, with a dropper.
            block(mesh, (x + cx) / 2, (z + cz) / 2, uz * side, -ux * side, off / 2 + 0.2, 0.03, top, top + 0.07, [96, 101, 106], true, true);
            block(mesh, cx, cz, 1, 0, 0.015, 0.015, top - 0.5, top, WIRE, false);
            break find;
          }
      }
      run += len;
    }
  });
  for (const p of out) room.block(p[1], p[3]);
  return out;
}
