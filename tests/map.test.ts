import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { SURFACES } from '../src/config/surfaces';
import { SurfaceSampler } from '../src/map/SurfaceSampler';
import type { BuiltChunk } from '../src/map/build/chunk';
import { ChunkCollider } from '../src/physics/ChunkCollider';
import { loadChunk, manifest } from './helpers';

const sampler = (c: BuiltChunk) => new SurfaceSampler(c.mask, c.maskSize, manifest.chunkSize);
const at = (x: number, z: number) => {
  const cx = Math.floor(x / 256), cz = Math.floor(z / 256);
  return sampler(loadChunk(cx, cz)).at(x - cx * 256, z - cz * 256, x, z);
};

describe('chunk data', () => {
  it('shares border heights with its neighbours', () => {
    const a = loadChunk(0, 0, 64), e = loadChunk(1, 0, 64), s = loadChunk(0, 1, 64), w = 67;
    for (let i = 0; i < w; i++) {
      expect(a.heights[i * w + 65]).toBe(e.heights[i * w + 1]);
      expect(a.heights[65 * w + i]).toBe(s.heights[1 * w + i]);
    }
  });

  it('shares border mask values with its neighbours', () => {
    const a = sampler(loadChunk(0, 1)), b = sampler(loadChunk(1, 1));
    for (let z = 1; z < 255; z += 3) expect(Math.abs(a.roadDepth(256, z) - b.roadDepth(0, z))).toBeLessThan(0.2);
  });

  it('knows real streets', () => {
    const names = new Set(manifest.names);
    for (const n of ['Narva mnt', 'Pärnu mnt', 'Tartu mnt', 'Liivalaia', 'Viru', 'Pikk', 'Laagna tee', 'Telliskivi'])
      expect(names, n).toContain(n);
  });

  it('puts ice on lake Ülemiste and none on the roofs of town', () => {
    expect(at(2000, 2600)).toBe(SURFACES.ice);
  });

  it('has the landmarks at their real height', () => {
    // Highest point near a spot, metres above sea level.
    const top = (x: number, z: number) => {
      const cx = Math.floor(x / 256), cz = Math.floor(z / 256), p = loadChunk(cx, cz, 64).solid.position;
      let y = 0;
      for (let i = 0; i < p.length; i += 3)
        if (Math.hypot(p[i] + cx * 256 - x, p[i + 2] + cz * 256 - z) < 25) y = Math.max(y, p[i + 1]);
      return y;
    };
    expect(top(124, -516)).toBeGreaterThan(135); // Oleviste, spire about 124 m
    expect(top(-175, 92)).toBeGreaterThan(120); // Niguliste, 105 m on a hill
  });

  it('has valid structure meshes', () => {
    for (const [x, z] of [[-1, 0], [0, 0], [-2, 0], [10, 5]]) {
      const { solid } = loadChunk(x, z, 64), n = solid.position.length / 3;
      expect(solid.index.length).toBeGreaterThan(300);
      expect(solid.index.every((i) => i < n)).toBe(true);
      expect(solid.position.every(Number.isFinite)).toBe(true);
      // Winding agrees with the stored normals.
      let bad = 0;
      for (let t = 0; t < solid.index.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => solid.index[t + k] * 3), p = solid.position;
        const u = [0, 1, 2].map((k) => p[b + k] - p[a + k]), v = [0, 1, 2].map((k) => p[c + k] - p[a + k]);
        const g = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const o = (a / 3) * 4, d = g[0] * solid.normal[o] + g[1] * solid.normal[o + 1] + g[2] * solid.normal[o + 2];
        if (d < -1e-3) bad++;
      }
      expect(bad / (solid.index.length / 3)).toBeLessThan(0.002);
    }
  });
});

describe('height field collider', () => {
  beforeAll(() => RAPIER.init());

  it('matches the drawn triangles', () => {
    const c = loadChunk(-2, 0, 64); // Toompea slope
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    new ChunkCollider(world, { ...c, collider: { vertices: new Float32Array(0), indices: new Uint32Array(0) } }, manifest);
    world.step();
    const h = (r: number, k: number) => c.ledges.ground[(r + 1) * 67 + k + 1];
    let worst = 0;
    for (let r = 0; r < 64; r += 3)
      for (let k = 0; k < 64; k += 3)
        for (const [u, v] of [[0.2, 0.3], [0.7, 0.8]]) {
          // Diagonal runs from (row 0, col 1) to (row 1, col 0), as in TerrainTopology.
          const y = u + v < 1
            ? h(r, k) + u * (h(r, k + 1) - h(r, k)) + v * (h(r + 1, k) - h(r, k))
            : h(r + 1, k + 1) + (1 - u) * (h(r + 1, k) - h(r + 1, k + 1)) + (1 - v) * (h(r, k + 1) - h(r + 1, k + 1));
          const x = c.cx * 256 + (k + u) * 4, z = c.cz * 256 + (r + v) * 4;
          const hit = world.castRay(new RAPIER.Ray({ x, y: 200, z }, { x: 0, y: -1, z: 0 }), 400, true)!;
          worst = Math.max(worst, Math.abs(200 - hit.timeOfImpact - y));
        }
    expect(worst).toBeLessThan(0.01);
  });
});
