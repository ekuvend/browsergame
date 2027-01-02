import { describe, expect, it } from 'vitest';
import { LaneGraph, turnInto } from '../src/traffic/LaneGraph';
import { laneLine, Route } from '../src/traffic/Route';
import { loadChunk, manifest } from './helpers';

const S = manifest.chunkSize, g = new LaneGraph();
for (let cx = -1; cx <= 1; cx++) for (let cz = 0; cz <= 2; cz++) g.add(`${cx},${cz}`, cx * S, cz * S, loadChunk(cx, cz, 256).lanes, [], []);
g.refresh(() => false);

describe('lanes', () => {
  it('never turn back on themselves in a junction', () => {
    const kinks: string[] = [];
    let turns = 0;
    for (const l of g.links) for (const o of l.to.out) {
      if (o === l.back || Math.abs(turnInto(l, o)) > 2.5) continue;
      turns++;
      const r = new Route(l, 0, laneLine(l, 0).length * 0.3, () => 0.5), p = r.points;
      r.extend(0, 60);
      for (let i = 8; i < p.length; i += 4) {
        const a = Math.atan2(p[i] - p[i - 4], p[i + 2] - p[i - 2]), b = Math.atan2(p[i - 4] - p[i - 8], p[i - 2] - p[i - 6]);
        if (Math.cos(a - b) < 0.1) kinks.push(`${p[i].toFixed()},${p[i + 2].toFixed()}`);
      }
    }
    expect(turns).toBeGreaterThan(100);
    expect(kinks).toEqual([]);
  });

  it('of the two sides of a divided road do not overlap', () => {
    const cells = new Map<string, { link: number; x: number; z: number; dx: number; dz: number }[]>(), bad: string[] = [];
    let points = 0;
    for (const check of [false, true]) g.links.forEach((l, link) => l.lanes.forEach((_, n) => {
      const { line, length } = laneLine(l, n);
      let run = 0;
      for (let i = 0; i + 5 < line.length; i += 3) {
        const dx = line[i + 3] - line[i], dz = line[i + 5] - line[i + 2], len = Math.hypot(dx, dz);
        for (let s = 0; s < len; s += 2) {
          if (run + s < 14 || run + s > length - 14) continue;
          const q = { link, x: line[i] + (dx * s) / len, z: line[i + 2] + (dz * s) / len, dx: dx / len, dz: dz / len }, cx = Math.floor(q.x / 4), cz = Math.floor(q.z / 4);
          if (!check) {
            (cells.get(`${cx},${cz}`) ?? cells.set(`${cx},${cz}`, []).get(`${cx},${cz}`)!).push(q);
            continue;
          }
          points++;
          for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const o of cells.get(`${cx + a},${cz + b}`) ?? [])
            if (o.link !== link && o.dx * q.dx + o.dz * q.dz < -0.8 && Math.hypot(o.x - q.x, o.z - q.z) < 2.2) bad.push(`${q.x.toFixed()},${q.z.toFixed()}`);
        }
        run += len;
      }
    }));
    expect(points).toBeGreaterThan(3000);
    expect(bad).toEqual([]);
  });
});
