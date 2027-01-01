import RAPIER from '@dimforge/rapier3d-compat';
import { writeFileSync } from 'node:fs';
import { expect } from 'vitest';
import { parseChunk, XY } from '../../src/map/format';
import { ChunkCollider } from '../../src/physics/ChunkCollider';
import { loadChunk, manifest, rawChunk } from '../helpers';

/** Strips of the map with the same number of chunks. */
export function strip(part: number, parts: number): [number, number][] {
  const all = [...manifest.chunks].sort((a, b) => a[0] - b[0] || a[1] - b[1]), size = Math.ceil(all.length / parts);
  return all.slice(part * size, (part + 1) * size);
}

/** Every named or public street in the map: is it free, and is it smooth?
 *  Set ROAD_REPORT=file for lists of bad places, file.0 and so on. */
export async function drive(part: number, parts: number): Promise<void> {
  await RAPIER.init();
  const S = manifest.chunkSize, world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  // With a border of its neighbours.
  const mine = strip(part, parts), near = new Set(mine.flatMap(([x, z]) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((k) => `${x + i},${z + k}`))));
  for (const [cx, cz] of manifest.chunks) if (near.has(`${cx},${cz}`)) new ChunkCollider(world, loadChunk(cx, cz, 16), manifest);
  world.step();
  const skip = new Set(['service', 'track', 'unknown', 'rail', 'pedestrian']);
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  /** First surface below height y. */
  const below = (x: number, y: number, z: number) => {
    ray.origin = { x, y, z };
    ray.dir = { x: 0, y: -1, z: 0 };
    const hit = world.castRay(ray, 300, true);
    return hit ? y - hit.timeOfImpact : -300;
  };
  const bad: { kind: string; x: number; z: number; street: string; cls: string; value: number }[] = [];
  let km = 0;
  for (const [cx, cz] of mine) {
    const raw = parseChunk(rawChunk(cx, cz)), xy = raw.get('way_xy'), attr = raw.get('way_attr');
    raw.parts('way', (a, b, i) => {
      const cls = manifest.roadClasses[attr[i * 4 + 1]], street = manifest.names[attr[i * 4]];
      if (skip.has(cls)) return;
      /** Follows the way like a car would, from a given start height. */
      const walk = (y: number) => {
        const found: typeof bad = [];
        for (let k = a + 1; k < b; k++) {
          const x0 = cx * S + xy[k * 2 - 2] * XY, z0 = cz * S + xy[k * 2 - 1] * XY;
          const x1 = cx * S + xy[k * 2] * XY, z1 = cz * S + xy[k * 2 + 1] * XY;
          const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(len / 3)), d = len / n;
          for (let s = 1; s <= n; s++) {
            const px = x0 + ((x1 - x0) * (s - 1)) / n, pz = z0 + ((z1 - z0) * (s - 1)) / n;
            const x = x0 + ((x1 - x0) * s) / n, z = z0 + ((z1 - z0) * s) / n, qy = below(x, y + 2, z);
            const grade = Math.abs(qy - y) / d, dy = qy - y, l = Math.hypot(d, dy) || 1;
            if (d > 0.8 && grade > 0.35) found.push({ kind: 'step', x, z, street, cls, value: grade });
            else {
              ray.origin = { x: px, y: y + 0.7, z: pz };
              ray.dir = { x: (x - px) / l, y: dy / l, z: (z - pz) / l };
              if (world.castRay(ray, l, true)) found.push({ kind: 'wall', x, z, street, cls, value: d });
            }
            y = qy;
          }
          if (y > -299) continue;
          break;
        }
        return found;
      };
      for (let k = a + 1; k < b; k++) km += Math.hypot(xy[k * 2] - xy[k * 2 - 2], xy[k * 2 + 1] - xy[k * 2 - 1]) * XY / 1000;
      // The way may start under a bridge or a passage: try each level.
      const x = cx * S + xy[a * 2] * XY, z = cz * S + xy[a * 2 + 1] * XY;
      const high = below(x, 150, z), low = below(x, high - 3, z);
      const runs = [walk(high), ...(low > -299 ? [walk(low)] : [])].sort((p, q) => p.length - q.length);
      bad.push(...runs[0]);
    });
  }
  const steps = bad.filter((b) => b.kind === 'step').length;
  process.stderr.write(`${km.toFixed(0)} km of streets, ${bad.length - steps} blocked spots, ${steps} steps\n`);
  if (process.env.ROAD_REPORT) writeFileSync(`${process.env.ROAD_REPORT}.${part}`, JSON.stringify(bad));
  expect((bad.length - steps) / ((km * 1000) / 3)).toBeLessThan(0.0003);
  expect(steps / ((km * 1000) / 3)).toBeLessThan(0.0003);
}
