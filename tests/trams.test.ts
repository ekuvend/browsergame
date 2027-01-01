import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { LaneGraph } from '../src/traffic/LaneGraph';
import { lightAt } from '../src/traffic/signals';
import { signalSpots, stopSpots } from '../src/traffic/spots';
import { Traffic } from '../src/traffic/Traffic';
import { COACH, readTrams, Trams, type TramFile } from '../src/traffic/Trams';
import { loadChunk, manifest } from './helpers';
import { overlap, seeded } from './streets';

const S = manifest.chunkSize, rails = readTrams(JSON.parse(readFileSync('public/world/trams.json', 'utf8')) as TramFile);

it('every track leads on, and has stops on the way', () => {
  for (const r of rails) {
    expect(r.next.length).toBeGreaterThan(0);
    for (const n of r.next) expect(Math.hypot(n.x[0] - r.x[r.x.length - 1], n.z[0] - r.z[r.z.length - 1])).toBeLessThan(0.15);
  }
  const names = new Set(rails.flatMap((r) => r.stops.map((s) => s.name)));
  for (const n of ['Hobujaama', 'Kadriorg', 'Kopli', 'Lennujaam', 'Tondi', 'Vabaduse väljak', 'Balti jaam']) expect(names).toContain(n);
});

it.each([1, 5, 13, 19, 21, 28, 33, 34])('trams share the streets for six minutes, throw %i', (seed) => {
  const g = new LaneGraph(), x0 = -3, x1 = 5, z0 = -4, z1 = 4;
  for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
    const c = loadChunk(cx, cz, 16);
    g.add(`${cx},${cz}`, cx * S, cz * S, c.lanes, signalSpots(c, manifest, cx * S, cz * S), stopSpots(c, manifest, cx * S, cz * S));
  }
  g.refresh((x, z) => x < x0 * S + 1 || z < z0 * S + 1 || x > (x1 + 1) * S - 1 || z > (z1 + 1) * S - 1);
  const t = new Traffic(g, { count: 42, random: seeded(seed + 3) }), trams = new Trams(rails, { count: 5, random: seeded(seed), lamps: () => g.lamps() }), dt = 1 / 30;
  const calls = new Set<object>(), where: string[] = [], last = new Map<number, number>();
  let km = 0, hits = 0, still = 0, all = 0, worst = 0, slow = 0;
  for (let k = 0; k < 360 / dt; k++) {
    const clock = k * dt;
    t.hazards = [...trams.hazards()];
    t.claims = trams.list.map((q) => q.claim);
    t.update(dt, clock, 450, 0, k === 0);
    trams.update(dt, clock, 450, 0, t.drivers, t.hazards, k === 0);
    for (const q of trams.list) {
      km += (q.speed * dt) / 1000;
      all++;
      if (q.speed < 0.1 && q.dwell <= 0) still++;
      if (q.accel < -2.7) slow++;
      if (q.served) calls.add(q.served);
      worst = Math.max(worst, q.stuck);
      last.set(q.id, q.s);
    }
    if (k % 6) continue;
    const boxes = trams.list.flatMap((q) => q.coaches.map((c, i) => ({ ...c, id: q.id, half: i === 1 ? COACH.mid : COACH.end, wide: COACH.wide, v: q.speed })));
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) if (a.id !== b.id && overlap(a, b)) { hits++; where.push(`tram ${a.id}/${b.id} @${a.x.toFixed()},${a.z.toFixed()}`); }
      for (const d of t.drivers) if (Math.hypot(d.x - a.x, d.z - a.z) < 14 && overlap(a, d)) { hits++; where.push(`${clock.toFixed(1)} tram ${a.id} v${a.v.toFixed(1)} car ${d.id} v${d.speed.toFixed(1)} @${a.x.toFixed()},${a.z.toFixed()}`); }
    }
  }
  console.log(`${trams.list.length} trams, ${km.toFixed(1)} km, ${((still / all) * 100).toFixed(0)} % held up, longest ${worst.toFixed(0)} s, ${calls.size} stops, ${hits} touches, hard braking ${((slow / all) * 100).toFixed(1)} %, light ${lightAt(0, 0)}`, where.slice(0, 20));
  expect(calls.size).toBeGreaterThan(5);
  expect(km).toBeGreaterThan(4);
  expect(hits).toBe(0);
  expect(worst).toBeLessThan(60);
}, 60000);
