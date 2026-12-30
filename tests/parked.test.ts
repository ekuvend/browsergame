import { describe, expect, it } from 'vitest';
import { SPAWNS } from '../src/config/game';
import { CAR_STRIDE } from '../src/map/build/parked';
import { SurfaceSampler } from '../src/map/SurfaceSampler';
import { loadChunk, manifest } from './helpers';

const S = manifest.chunkSize;

describe('parked cars', () => {
  it('stand on real ground, clear of each other and of the start places', () => {
    let count = 0, onStreet = 0, overlap = 0, worst = 0;
    for (const [cx, cz] of manifest.chunks) {
      const c = loadChunk(cx, cz, 256), s = new SurfaceSampler(c.mask, c.maskSize, S);
      for (let i = 0; i < c.cars.length; i += CAR_STRIDE) {
        const [x, y, z, yaw] = c.cars.subarray(i, i + 4);
        count++;
        if (s.roadDepth(x, z) > 0) onStreet++;
        worst = Math.max(worst, Math.abs(y - c.heights[Math.round(z / 4 + 1) * 67 + Math.round(x / 4 + 1)]));
        for (let k = i + CAR_STRIDE; k < c.cars.length; k += CAR_STRIDE)
          if (Math.hypot(c.cars[k] - x, c.cars[k + 2] - z) < 1.95) overlap++;
        expect(Number.isFinite(yaw)).toBe(true);
        for (const p of SPAWNS) expect(Math.hypot(cx * S + x - p.x, cz * S + z - p.z), p.name).toBeGreaterThan(4);
      }
    }
    console.log(`${count} parked cars, ${onStreet} at the kerb, height off by ${worst.toFixed(2)} m at most`);
    expect(count).toBeGreaterThan(1500);
    expect(overlap).toBe(0);
    expect(worst).toBeLessThan(1);
  }, 30000);
});
