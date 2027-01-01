import { beforeAll, describe, expect, it } from 'vitest';
import { LaneGraph } from '../src/traffic/LaneGraph';
import { People } from '../src/traffic/People';
import { hasLights, mayWalk } from '../src/traffic/signals';
import { signalSpots, stopSpots } from '../src/traffic/spots';
import { Traffic } from '../src/traffic/Traffic';
import { SurfaceSampler } from '../src/map/SurfaceSampler';
import { joinZebras, offRoad, type Zebra } from '../src/traffic/zebras';
import { loadChunk, manifest } from './helpers';
import { seeded } from './streets';

const S = manifest.chunkSize;

describe('zebras', () => {
  const chunks: { key: string; x: number; z: number; points: Float32Array; start: Uint32Array; zebras: Float32Array; road: SurfaceSampler }[] = [], g = new LaneGraph();
  let zebras: Zebra[] = [];
  beforeAll(() => {
    for (let cx = -1; cx <= 1; cx++) for (let cz = 0; cz <= 2; cz++) {
      const c = loadChunk(cx, cz, 256), x = cx * S, z = cz * S;
      chunks.push({ key: `${cx},${cz}`, x, z, points: c.lanes.walkPoints, start: c.lanes.walkStart, zebras: c.lanes.zebras, road: new SurfaceSampler(c.mask, 256, S) });
      g.add(`${cx},${cz}`, x, z, c.lanes, signalSpots(c, manifest, x, z), stopSpots(c, manifest, x, z));
    }
    g.refresh(() => false);
    zebras = joinZebras(chunks);
  }, 30000);
  const road = (x: number, z: number) => (chunks.find((c) => x >= c.x && z >= c.z && x < c.x + S && z < c.z + S)?.road.roadDepth(x - Math.floor(x / S) * S, z - Math.floor(z / S) * S) ?? -9) > 0.2;
  const off = (q: Zebra, x: number, z: number) => {
    const dx = q.bx - q.ax, dz = q.bz - q.az, t = Math.min(1, Math.max(0, ((x - q.ax) * dx + (z - q.az) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(q.ax + dx * t - x, q.az + dz * t - z);
  };

  it('are whole, kerb to kerb', () => {
    const long = zebras.map((q) => Math.hypot(q.bx - q.ax, q.bz - q.az));
    console.log(`${zebras.length} zebras, ${Math.min(...long).toFixed(1)} to ${Math.max(...long).toFixed(1)} m`);
    expect(zebras.length).toBeGreaterThan(20);
    expect(Math.max(...long)).toBeLessThan(40);
  });

  it('are where most people cross, and drivers let them', () => {
    const hits: string[] = [];
    let on = 0, all = 0, near = 0, yielded = 0, km = 0;
    for (const seed of [3, 11]) {
      let now = 0;
      const p = new People({ count: 60, random: seeded(seed * 48611899), ground: () => 0, clear: () => true, road, lights: (...a) => mayWalk(now, g.lamps(), ...a),
        onHit: (w, v) => hits.push(`${w.x.toFixed()},${w.z.toFixed()} ${v.toFixed(1)} m/s ${now.toFixed(1)} s zebra ${!!w.zebra}`) }), t = new Traffic(g, { count: 40, random: seeded(seed) }), dt = 1 / 30;
      p.setPavements(chunks);
      const counted = new Map<number, string>(), held = new Set<number>();
      for (let k = 0; k < 150 / dt; k++) {
        now = k * dt;
        t.zebras = [...new Set(p.busy())].filter((q) => !hasLights(g.lamps(), q.ax, q.az, q.bx, q.bz));
        t.hazards = p.walkers.filter((w) => ['cross', 'run', 'down', 'board'].includes(w.pace)).map((w) => ({ x: w.x, z: w.z, yaw: w.yaw, speed: w.speed, half: 0.3, radius: 0.35 }));
        t.update(dt, 50, 350, k * dt, !k);
        p.update(dt, 50, 350, t.drivers.map((d) => ({ x: d.x, z: d.z, yaw: d.yaw, speed: d.speed, vx: Math.sin(d.yaw) * d.speed, vz: -Math.cos(d.yaw) * d.speed, half: d.half, wide: d.wide, player: false })), false, !k);
        for (const d of t.drivers) {
          km += (d.speed * dt) / 1000;
          if (d.speed < 0.3 && t.zebras.some((q) => off(q, d.x, d.z) < 9)) held.add(d.id);
        }
        for (const w of p.walkers) {
          if (w.pace !== 'cross' || !w.goal) { if (w.pace === 'walk') counted.delete(w.id); continue; }
          if (counted.has(w.id)) continue;
          counted.set(w.id, 'x');
          // Not those who walk on to the next pavement or get off a bus.
          if (offRoad(road, w.x, w.z, w.goal.x, w.goal.z)) continue;
          all++;
          if (zebras.some((q) => off(q, w.x, w.z) < 20)) near++;
          if (w.zebra && off(w.zebra, w.x, w.z) < w.zebra.half + 1.5) on++;
        }
      }
      yielded += held.size;
    }
    console.log(`${all} crossings, ${near} with a zebra near by, ${on} on it, ${yielded} drivers stopped for people, ${km.toFixed(0)} km, ${hits.length} hit`, hits);
    expect(all).toBeGreaterThan(20);
    expect(on / near).toBeGreaterThan(0.75);
    expect(yielded).toBeGreaterThan(3);
    expect(km).toBeGreaterThan(25);
    expect(hits).toEqual([]);
  }, 60000);
});
