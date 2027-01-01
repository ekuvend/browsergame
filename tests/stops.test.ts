import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { People } from '../src/traffic/People';
import { stopSpots } from '../src/traffic/spots';
import { readTrams, tramStops } from '../src/traffic/Trams';
import { loadChunk, manifest } from './helpers';
import { seeded } from './streets';

const S = manifest.chunkSize;

it('people wait at most real stops of the centre', () => {
  const chunks: { key: string; x: number; z: number; points: Float32Array; start: Uint32Array }[] = [], bus: { x: number; z: number }[] = [];
  for (let cx = 1; cx <= 5; cx++) for (let cz = -1; cz <= 2; cz++) {
    const c = loadChunk(cx, cz, 256);
    chunks.push({ key: `${cx},${cz}`, x: cx * S, z: cz * S, points: c.lanes.walkPoints, start: c.lanes.walkStart });
    bus.push(...stopSpots(c, manifest, cx * S, cz * S));
  }
  const inside = (p: { x: number; z: number }) => p.x > S + 12 && p.x < 6 * S - 12 && p.z > -S + 12 && p.z < 3 * S - 12;
  const tram = tramStops(readTrams(JSON.parse(readFileSync('public/world/trams.json', 'utf8')))).filter(inside);
  const near = (list: { x: number; z: number; reach?: number }[], what: string) => {
    let served = 0;
    for (const [i, s] of list.entries()) {
      let n = 0;
      for (let seed = 1; seed < 6; seed++) {
        const p = new People({ count: 40, random: seeded(seed * 48611899 + i), ground: () => 0, clear: () => true });
        p.setPavements(chunks);
        p.stops = [s];
        p.update(1 / 30, s.x + 40, s.z, [], false, true);
        n += p.walkers.filter((w) => w.pace === 'stand').length;
      }
      if (n) served++;
      else console.log(`${what}: nobody at ${s.x.toFixed()}, ${s.z.toFixed()}`);
    }
    console.log(`${what}: people at ${served} of ${list.length} stops`);
    return served / list.length;
  };
  expect(tram.length).toBeGreaterThan(4);
  expect(near(bus.filter(inside), 'bus')).toBeGreaterThan(0.9);
  expect(near(tram, 'tram')).toBeGreaterThan(0.9);
}, 60000);
