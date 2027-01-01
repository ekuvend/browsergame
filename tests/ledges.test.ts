import { expect, it } from 'vitest';
import { Ledge, WALL } from '../src/map/build/ledges';
import { gridHeight } from '../src/map/build/marks';
import { loadChunk, manifest } from './helpers';

const S = manifest.chunkSize;
/** Height of the cap over a point, or NaN. */
function capAt(cap: Float32Array, x: number, z: number): number {
  for (let i = 0; i < cap.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = cap.subarray(i, i + 9), d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-6) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
    if (u >= 0 && v >= 0 && u + v <= 1) return u * ay + v * by + (1 - u - v) * cy;
  }
  return NaN;
}

it.each([[20, -2, 'Laagna tee, the canal'], [21, -2, 'Laagna tee, further east'], [-1, 1, 'bastions of Toompea']])('walls of chunk %i, %i stand upright and are closed on top: %s', (cx, cz) => {
  const c = loadChunk(cx, cz), { ground, cap, walls } = c.ledges, side = new Ledge(c.heights, c.ledges, manifest.terrainCell, S);
  expect(walls.length / WALL).toBeGreaterThan(10);
  let open = 0, buried = 0, over = 0, lost = 0, tried = 0, sum = 0;
  for (let i = 0; i < walls.length; i += WALL) {
    const [ax, az, bx, bz] = walls.subarray(i, i + 4), l = Math.hypot(bx - ax, bz - az);
    if (l < 0.8) continue;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, nx = -(bz - az) / l, nz = (bx - ax) / l, e = 0.25;
    if ([mx - nx, mx + nx, mz - nz, mz + nz].some((v) => v < 1 || v > S - 1)) continue;
    // The face looks to (nx, nz): low there, high behind.
    tried++;
    const foot = gridHeight(ground, manifest, mx + nx * e, mz + nz * e), top = capAt(cap, mx - nx * e, mz - nz * e);
    if (Number.isNaN(top)) open++;
    else {
      sum += top - foot;
      if (gridHeight(ground, manifest, mx - nx * e, mz - nz * e) > top + 0.05) buried++;
    }
    if (!Number.isNaN(capAt(cap, mx + nx * e, mz + nz * e))) over++;
    if (Math.abs(side.height(mx + nx * e, mz + nz * e) - foot) > 0.6 || Math.abs(side.height(mx - nx * e, mz - nz * e) - top) > 0.6) lost++;
  }
  console.log(`${cx},${cz}: ${tried} pieces, ${open} open, ${buried} buried, ${over} roofed at the foot, ${lost} on the wrong side, ${(sum / tried).toFixed(1)} m high on average, ${cap.length / 9} cap triangles`);
  expect(open / tried).toBeLessThan(0.02);
  expect(buried / tried).toBeLessThan(0.02);
  expect(over / tried).toBeLessThan(0.02);
  expect(lost / tried).toBeLessThan(0.02);
  expect(sum / tried).toBeGreaterThan(2);
});

it('gives the height on both sides of a wall', () => {
  // Cells of 4 m, a wall at x = 2 that runs north (towards -z): the high side is on the left, in the west.
  const w = 64 / 4 + 3, low = new Float32Array(w * w).fill(1), high = low.slice();
  for (let j = 0; j < w; j++) for (let i = 0; i <= 1; i++) high[j * w + i] = 6;
  const l = new Ledge(high, { ground: low, walls: new Float32Array([2, 4, 2, 0, 5, 5]) }, 4, 64);
  expect(l.height(3, 2)).toBe(1);
  expect(l.height(1.99, 2)).toBeCloseTo(5, 1);
  expect(l.height(0.1, 2)).toBeCloseTo(5.7, 1);
  expect(l.height(30, 2)).toBe(1);
});
