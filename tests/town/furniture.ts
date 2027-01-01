import { expect } from 'vitest';
import { SPAWNS } from '../../src/config/game';
import { parseChunk, XY } from '../../src/map/format';
import { CAR_STRIDE } from '../../src/map/build/parked';
import type { BuiltChunk } from '../../src/map/build/chunk';
import { type GroundShape, SurfaceSampler } from '../../src/map/SurfaceSampler';
import { loadChunk, manifest, rawChunk } from '../helpers';
import { strip } from './drive';

const S = manifest.chunkSize, W = S / manifest.terrainCell + 3;

/** What stands in the streets, chunk by chunk: signals, lamps, stops, parked cars, bridge decks. */
export function furniture(part: number, parts: number): void {
  const counts: Record<string, number> = {}, deck = { points: 0, worst: 0 }, cars = { count: 0, kerb: 0, overlap: 0, off: 0 };
  for (const [cx, cz] of strip(part, parts)) {
    const raw = parseChunk(rawChunk(cx, cz)), bridges = raw.get('deck_w').length > 0, c = loadChunk(cx, cz, bridges ? 512 : 256);
    const s = new SurfaceSampler(c.mask, c.maskSize, S, c.relief);
    manifest.propKinds.forEach((kind, k) => {
      if (!/signal|lamp|bus_stop/.test(kind)) return;
      for (let i = c.propStart[k]; i < c.propStart[k + 1]; i++)
        if (s.roadDepth(c.props[i * 5], c.props[i * 5 + 2]) > 0.3) counts[`${kind} on road`] = (counts[`${kind} on road`] ?? 0) + 1;
      counts[kind] = (counts[kind] ?? 0) + c.propStart[k + 1] - c.propStart[k];
    });
    for (let i = 0; i < c.cars.length; i += CAR_STRIDE) {
      const [x, y, z, yaw] = c.cars.subarray(i, i + 4);
      cars.count++;
      if (s.roadDepth(x, z) > 0) cars.kerb++;
      cars.off = Math.max(cars.off, Math.abs(y - c.heights[Math.round(z / 4 + 1) * W + Math.round(x / 4 + 1)]));
      for (let k = i + CAR_STRIDE; k < c.cars.length; k += CAR_STRIDE) if (Math.hypot(c.cars[k] - x, c.cars[k + 2] - z) < 1.95) cars.overlap++;
      if (!Number.isFinite(yaw)) throw new Error('car without a direction');
      for (const p of SPAWNS) expect(Math.hypot(cx * S + x - p.x, cz * S + z - p.z), p.name).toBeGreaterThan(4);
    }
    if (bridges) decks(raw, c, s, deck);
  }
  console.log(JSON.stringify({ counts, cars, deck }));
  expect(Object.keys(counts).filter((k) => k.endsWith('on road'))).toEqual([]);
  expect(counts.signal + counts.signal_arm).toBeGreaterThan(50);
  expect(cars.count).toBeGreaterThan(1000);
  expect(cars.overlap).toBe(0);
  expect(cars.off).toBeLessThan(1);
  expect(deck.worst).toBeLessThan(0.1);
}

/** No snow bank may poke through a bridge. Footbridges come down to the ground, so they do not count. */
function decks(raw: ReturnType<typeof parseChunk>, c: BuiltChunk, s: SurfaceSampler, found: { points: number; worst: number }): void {
  const xy = raw.get('deck_xy'), zq = raw.get('deck_z'), w = raw.get('deck_w'), kind = raw.get('deck_kind'), o: GroundShape = { hard: 0, bank: 0, loose: 0 };
  raw.parts('deck', (a, b, i) => {
    if (kind[i] === 2) return;
    for (let k = a + 1; k < b; k++) {
      const ax = xy[k * 2 - 2] * XY, az = xy[k * 2 - 1] * XY, dx = xy[k * 2] * XY - ax, dz = xy[k * 2 + 1] * XY - az, l = Math.hypot(dx, dz) || 1;
      for (const e of [-1, -0.5, 0, 0.5, 1]) {
        const x = ax + dx / 2 - (dz / l) * e * (w[i] / 200), z = az + dz / 2 + (dx / l) * e * (w[i] / 200);
        if (x < 1 || z < 1 || x > S - 1 || z > S - 1) continue;
        found.points++;
        const deck = (zq[k - 1] + zq[k]) / 2 / manifest.heightScale + manifest.heightBase, g = ground(c, x, z);
        s.shape(x, z, x, z, o);
        if (g < deck + 0.05 && g + o.hard + o.bank - deck > found.worst) Object.assign(found, { worst: g + o.hard + o.bank - deck, at: [Math.round(c.cx * S + x), Math.round(c.cz * S + z)] });
      }
    }
  });
}

function ground(c: BuiltChunk, x: number, z: number): number {
  const u = x / manifest.terrainCell + 1, v = z / manifest.terrainCell + 1, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * W + i, h = c.heights;
  return (h[o] * (1 - a) + h[o + 1] * a) * (1 - b) + (h[o + W] * (1 - a) + h[o + W + 1] * a) * b;
}
