import { beforeAll, describe, expect, it } from 'vitest';
import { LaneGraph, type SignalSpot } from '../src/traffic/LaneGraph';
import { lightAt } from '../src/traffic/signals';
import { signalSpots, stopSpots } from '../src/traffic/spots';
import { Traffic } from '../src/traffic/Traffic';
import { loadChunk, manifest } from './helpers';

const S = manifest.chunkSize;
const seeded = (seed: number) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const graphOf = (x0: number, x1: number, z0: number, z1: number) => {
  const g = new LaneGraph(), have = new Set(manifest.chunks.map((c) => c.join()));
  for (const [cx, cz] of manifest.chunks) {
    if (cx < x0 || cx > x1 || cz < z0 || cz > z1) continue;
    const c = loadChunk(cx, cz, 256);
    g.add(`${cx},${cz}`, cx * S, cz * S, c.lanes, signalSpots(c, manifest, cx * S, cz * S), stopSpots(c, manifest, cx * S, cz * S));
  }
  const inside = (x: number, z: number) => x > x0 * S + 1 && x < (x1 + 1) * S - 1 && z > z0 * S + 1 && z < (z1 + 1) * S - 1;
  g.refresh((x, z) => !inside(x, z) && have.has(`${Math.floor(x / S)},${Math.floor(z / S)}`));
  return { g, inside };
};

describe('traffic', () => {
  let town: ReturnType<typeof graphOf>;
  beforeAll(() => void (town = graphOf(-2, 2, -2, 2)), 60000);

  it('joins the streets across chunk borders', () => {
    const { g, inside } = town, km = g.links.reduce((s, l) => s + l.length, 0) / 1000;
    const loose = g.links.filter((l) => l.to.arms < 2 && inside(l.to.x, l.to.z));
    const onBorder = loose.filter((l) => [l.to.x, l.to.z].some((v) => Math.abs(v / S - Math.round(v / S)) * S < 0.05));
    const alive = g.links.filter((l) => !l.dead), lit = g.links.filter((l) => l.light);
    console.log(`${g.links.length} lanes, ${km.toFixed(1)} km, ${alive.length} lead on, ${lit.length} with lights, ${loose.length} loose ends, ${onBorder.length} at chunk borders`);
    expect(onBorder.length).toBeLessThanOrEqual(g.links.length * 0.005);
    expect(alive.length).toBeGreaterThan(g.links.length * 0.5);
    expect(lit.length).toBeGreaterThan(40);
  });

  it('drives for five minutes without a crash, a jam or a red light run', () => {
    const t = new Traffic(town.g, { count: 40, random: seeded(7) }), dt = 1 / 30;
    const buses = new Set<number>(), calls = new Set<object>();
    let hits = 0, km = 0, red = 0, still = 0, all = 0, worst = 0;
    const last = new Map<number, number>();
    const where: string[] = [];
    for (let k = 0; k < 300 / dt; k++) {
      const clock = k * dt;
      t.update(dt, clock, 0, 200, k === 0);
      for (const d of t.drivers) {
        km += (d.speed * dt) / 1000;
        all++;
        if (d.speed < 0.3) still++;
        if (d.bus) buses.add(d.id);
        if (d.served) calls.add(d.served);
        worst = Math.max(worst, d.stuck);
        const nose = d.s + d.half - d.base / 2, was = last.get(d.id) ?? nose;
        for (const h of d.route.halts) if (was < h.at && nose >= h.at && lightAt(clock, h.phase) === 'red' && lightAt(clock - 1, h.phase) === 'red') red++;
        last.set(d.id, nose);
      }
      if (k % 6) continue;
      for (const [i, a] of t.drivers.entries()) for (const b of t.drivers.slice(i + 1)) {
        const dx = b.x - a.x, dz = b.z - a.z;
        if (dx * dx + dz * dz > (a.half + b.half + 1) ** 2 || Math.abs(a.y - b.y) > 2.5) continue;
        if (overlap(a, b)) { hits++; if (where.length < 12) where.push(`${a.id}/${b.id} @${a.x.toFixed()},${a.z.toFixed()} v${a.speed.toFixed(1)}/${b.speed.toFixed(1)}`); }
      }
    }
    console.log(`${t.drivers.length} cars, ${km.toFixed(1)} km, ${((still / all) * 100).toFixed(0)} % standing, longest wait ${worst.toFixed(0)} s, ${hits} overlaps, ${red} red lights run, ${buses.size} buses at ${calls.size} stops`, where);
    expect(calls.size).toBeGreaterThan(2);
    expect(km).toBeGreaterThan(40);
    expect(hits).toBeLessThan(30);
    expect(red).toBe(0);
    expect(still / all).toBeLessThan(0.5);
  }, 60000);
});

type Box = { x: number; z: number; yaw: number; half: number; wide: number };
/** Separating axis test for two cars. */
function overlap(a: Box, b: Box): boolean {
  const dx = b.x - a.x, dz = b.z - a.z;
  for (const q of [a, b]) for (const [ux, uz] of [[Math.sin(q.yaw), -Math.cos(q.yaw)], [Math.cos(q.yaw), Math.sin(q.yaw)]]) {
    const reach = (c: Box) => Math.abs(Math.sin(c.yaw) * ux - Math.cos(c.yaw) * uz) * c.half + Math.abs(Math.cos(c.yaw) * ux + Math.sin(c.yaw) * uz) * c.wide;
    if (Math.abs(dx * ux + dz * uz) > reach(a) + reach(b)) return false;
  }
  return true;
}
export type { SignalSpot };
