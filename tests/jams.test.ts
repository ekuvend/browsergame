import { describe, expect, it } from 'vitest';
import { LaneGraph } from '../src/traffic/LaneGraph';
import { signalSpots, stopSpots } from '../src/traffic/spots';
import { Traffic } from '../src/traffic/Traffic';
import { seeded } from './streets';
import { loadChunk, manifest } from './helpers';

const S = manifest.chunkSize;

/** Seconds that drivers spend without moving for more than a minute while somebody watches, so that nobody is taken away. */
function jam(x: number, z: number, seed: number, minutes: number): { lost: number; km: number } {
  const have = new Set(manifest.chunks.map((c) => c.join())), X = Math.floor(x / S), Z = Math.floor(z / S), g = new LaneGraph();
  const inside = (px: number, pz: number) => px > (X - 2) * S + 1 && px < (X + 3) * S - 1 && pz > (Z - 2) * S + 1 && pz < (Z + 3) * S - 1;
  for (let cx = X - 2; cx <= X + 2; cx++)
    for (let cz = Z - 2; cz <= Z + 2; cz++) {
      if (!have.has(`${cx},${cz}`)) continue;
      const c = loadChunk(cx, cz, 256);
      g.add(`${cx},${cz}`, cx * S, cz * S, c.lanes, signalSpots(c, manifest, cx * S, cz * S), stopSpots(c, manifest, cx * S, cz * S));
    }
  g.refresh((px, pz) => !inside(px, pz) && have.has(`${Math.floor(px / S)},${Math.floor(pz / S)}`));
  const t = new Traffic(g, { count: 40, random: seeded(seed), seen: (px, pz) => Math.hypot(px - x, pz - z) < 250 }), dt = 1 / 30;
  let lost = 0, km = 0;
  for (let k = 0; k < (minutes * 60) / dt; k++) {
    t.update(dt, k * dt, x, z, k === 0);
    for (const d of t.drivers) {
      km += (d.speed * dt) / 1000;
      if (d.stuck > 60) lost += dt;
    }
  }
  return { lost, km };
}

describe('queues', () => {
  it.each([['Kesklinn', 900, 300, 4], ['Mustamäe', -3600, 3300, 3], ['Nõmme', -3070, 5620, 1], ['Vabaduse väljak', 0, 200, 2]])('dissolve at %s', (_, x, z, seed) => {
    const { lost, km } = jam(x, z, seed, 7);
    expect(km).toBeGreaterThan(60);
    expect(lost).toBeLessThan(40);
  }, 60000);
});
