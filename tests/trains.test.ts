import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { LaneGraph } from '../src/traffic/LaneGraph';
import { signalSpots } from '../src/traffic/spots';
import { Traffic } from '../src/traffic/Traffic';
import { TRAIN, WAGONS, Trains, type TrainFile } from '../src/traffic/Trains';
import { loadChunk, manifest } from './helpers';
import { overlap, seeded } from './streets';

const S = manifest.chunkSize, file = JSON.parse(readFileSync('public/world/trains.json', 'utf8')) as TrainFile;
const boxes = (t: Trains) => t.list.flatMap((q) => q.coaches.map((c, i) => ({ id: q.id, x: c.x, z: c.z, yaw: c.yaw, half: q.cars[i] / 2 - 0.3, wide: TRAIN.wide })));

it('the lines call at the halts of the town', () => {
  const names = new Set(file.routes.flatMap((r) => r.s.map(([, n]) => n)));
  for (const n of ['Lilleküla', 'Tondi', 'Järve', 'Nõmme', 'Pääsküla', 'Kitseküla', 'Ülemiste', 'Liiva']) expect(names).toContain(n);
  expect(file.length).toBe(TRAIN.length);
  expect(TRAIN.cars.reduce((a, b) => a + b)).toBe(TRAIN.length);
  expect(file.wagons).toEqual(WAGONS);
  expect(file.routes.filter((r) => r.freight).length).toBe(2);
});

it('no two trains touch in half an hour, and none jumps', () => {
  const t = new Trains(() => 0, Infinity), last = new Map<number, number>();
  t.lay(file);
  let most = 0, fast = 0, worst = 0;
  for (let clock = 0; clock < 1800; clock += 0.5) {
    t.update(0.5, clock, 0, 0);
    most = Math.max(most, t.list.length);
    for (const q of t.list) {
      fast = Math.max(fast, q.speed);
      if (last.has(q.id)) worst = Math.max(worst, Math.abs(q.s - last.get(q.id)! - q.speed * 0.5));
      last.set(q.id, q.s);
    }
    const all = boxes(t);
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) if (a.id !== b.id && Math.hypot(a.x - b.x, a.z - b.z) < 24 && overlap(a, b)) throw new Error(`trains ${a.id} and ${b.id} meet at ${a.x.toFixed()}, ${a.z.toFixed()} after ${clock} s`);
  }
  console.log('most trains', most, 'fastest', fast.toFixed(1), 'jump', worst.toFixed(2));
  expect(most).toBeGreaterThan(5);
  expect(fast).toBeLessThan(25);
  expect(worst).toBeLessThan(0.4);
});

const streets = file.crossings.filter((c) => c.street);
it.each(streets.map((c, i) => [i, Math.round(c.x), Math.round(c.z)]))('crossing %i at %i, %i: arms are down in time and no car is hit', (i) => {
  const c = streets[i], g = new LaneGraph(), cx0 = Math.floor(c.x / S), cz0 = Math.floor(c.z / S);
  for (let cx = cx0 - 1; cx <= cx0 + 1; cx++) for (let cz = cz0 - 1; cz <= cz0 + 1; cz++) {
    if (!existsSync(`public/world/chunks/${cx}_${cz}.bin`)) continue;
    const d = loadChunk(cx, cz, 16);
    g.add(`${cx},${cz}`, cx * S, cz * S, d.lanes, signalSpots(d, manifest, cx * S, cz * S));
  }
  g.refresh((x, z) => x < (cx0 - 1) * S + 1 || z < (cz0 - 1) * S + 1 || x > (cx0 + 2) * S - 1 || z > (cz0 + 2) * S - 1);
  const traffic = new Traffic(g, { count: 30, random: seeded(i + 2) }), trains = new Trains(() => 0), dt = 1 / 30;
  trains.lay(file);
  traffic.gates = trains.crossings;
  const own = trains.crossings[file.crossings.indexOf(c)];
  let hits = 0, passed = 0, open = 0, shut = 0, waited = 0, crossed = 0;
  const on = new Set<number>(), where = new Set<string>();
  for (let k = 0; k < 620 / dt; k++) {
    trains.update(dt, k * dt, c.x, c.z);
    traffic.update(dt, k * dt, c.x, c.z, k === 0);
    shut += own.closed ? dt : 0;
    for (const b of boxes(trains)) {
      if (Math.hypot(b.x - c.x, b.z - c.z) < b.half) {
        passed += dt;
        if (own.arm < 1) open++;
      }
      for (const d of traffic.drivers) if (Math.hypot(d.x - b.x, d.z - b.z) < 18 && overlap(b, { x: d.x, z: d.z, yaw: d.yaw, half: d.half, wide: d.wide })) {
        hits++;
        where.add(`${Math.round(d.x / 4) * 4},${Math.round(d.z / 4) * 4}`);
      }
    }
    for (const d of traffic.drivers) {
      const near = Math.hypot(d.x - c.x, d.z - c.z);
      if (near < 30 && own.closed && d.speed < 0.1) waited += dt;
      if (near < c.half + 1 && !on.has(d.id)) crossed += on.add(d.id) ? 1 : 0;
    }
  }
  console.log(i, `train on it ${passed.toFixed()} s, shut ${shut.toFixed()} s, cars over ${crossed}, waited ${waited.toFixed()} s, hits ${hits}, open ${open}`, [...where].join(' '));
  expect(passed).toBeGreaterThan(1);
  expect(open).toBe(0);
  expect(hits).toBe(0);
  expect(shut).toBeLessThan(330);
}, 30000);
