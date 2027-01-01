import { beforeAll, describe, expect, it } from 'vitest';
import { SurfaceSampler } from '../src/map/SurfaceSampler';
import { People, type Threat } from '../src/traffic/People';
import { CYCLE, lightAt, mayWalk } from '../src/traffic/signals';
import { loadChunk, manifest } from './helpers';

const S = manifest.chunkSize;
const seeded = (seed: number) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};

describe('people', () => {
  const chunks: { key: string; x: number; z: number; points: Float32Array; start: Uint32Array; road: SurfaceSampler }[] = [];
  beforeAll(() => {
    for (let cx = -1; cx <= 1; cx++) for (let cz = 0; cz <= 2; cz++) {
      const c = loadChunk(cx, cz, 512);
      chunks.push({ key: `${cx},${cz}`, x: cx * S, z: cz * S, points: c.lanes.walkPoints, start: c.lanes.walkStart, road: new SurfaceSampler(c.mask, 512, S) });
    }
  }, 30000);
  const crowd = (seed = 3) => {
    const p = new People({ count: 60, random: seeded(seed), ground: () => 0, clear: () => true });
    p.setPavements(chunks);
    return p;
  };
  const depth = (x: number, z: number) => chunks.find((c) => x >= c.x && z >= c.z && x < c.x + S && z < c.z + S)?.road.roadDepth(x - Math.floor(x / S) * S, z - Math.floor(z / S) * S) ?? -9;

  it('keep off the road unless they cross it', () => {
    const p = crowd();
    let on = 0, all = 0, crossed = 0;
    for (let k = 0; k < 120 * 30; k++) {
      p.update(1 / 30, 100, 380, [], false, k === 0);
      if (k % 15) continue;
      for (const w of p.walkers) {
        if (w.pace === 'cross') crossed++;
        if (w.pace !== 'walk') continue;
        all++;
        if (depth(w.x, w.z) > 0.3) on++;
      }
    }
    console.log(`${p.walkers.length} people, ${((on / all) * 100).toFixed(2)} % of steps on the road, crossing ${crossed}`);
    expect(p.walkers.length).toBeGreaterThan(30);
    expect(crossed).toBeGreaterThan(10);
    expect(on / all).toBeLessThan(0.03);
  });

  it('jump clear of a car they can see coming, and fall when hit', () => {
    const run = (speed: number, warn: boolean) => {
      const p = crowd(5);
      p.update(1 / 30, 100, 380, [], false, true);
      const w = p.walkers[0];
      p.walkers.length = 1;
      const a = w.yaw + 1.2, start = warn ? speed * 2.5 : 3;
      const car: Threat = { x: w.x - Math.sin(a) * start, z: w.z + Math.cos(a) * start, yaw: a, speed, vx: Math.sin(a) * speed, vz: -Math.cos(a) * speed, half: 2.2, wide: 0.85, player: true };
      let fell = false;
      for (let k = 0; k < 150; k++) {
        p.walkers.length = Math.min(1, p.walkers.length);
        car.x += car.vx / 30;
        car.z += car.vz / 30;
        (p as unknown as { options: { count: number } }).options.count = 1;
        p.update(1 / 30, w.x, w.z, [car], false);
        fell ||= p.walkers.some((q) => q.pace === 'down');
      }
      return fell;
    };
    expect(run(10, true)).toBe(false);
    expect(run(14, false)).toBe(true);
  });
});

describe('people at the lights', () => {
  // Cars go north past (0, 0); people cross from west to east.
  const lamp = { x: 6, z: 2, goX: 0, goZ: -1, phase: 0 };
  it('walk only while the cars are held long enough', () => {
    for (let t = 0; t < CYCLE; t += 0.5) {
      const go = mayWalk(t, [lamp], -5, 0, 5, 0);
      if (go) for (let k = 0; k < 6; k += 0.5) expect(lightAt(t + k, 0)).toBe('red');
    }
    expect(mayWalk(22, [lamp], -5, 0, 5, 0)).toBe(true);
    expect(mayWalk(5, [lamp], -5, 0, 5, 0)).toBe(false);
  });
  it('do not mind lights of cars that go their way, or none', () => {
    expect(mayWalk(5, [lamp], 0, 5, 0, -5)).toBe(true);
    expect(mayWalk(5, [], -5, 0, 5, 0)).toBe(true);
  });
  it('get a turn on every crossing up to the widest', () => {
    let turns = 0;
    for (let t = 0; t < CYCLE; t += 0.4) turns += +mayWalk(t, [lamp], -9.5, 0, 9.5, 0);
    expect(turns).toBeGreaterThan(8);
  });
});

describe('people at a stop', () => {
  // A pavement along x = 0 to x = 60 at z = 0; the street lies north of it.
  const points = new Float32Array(Array.from({ length: 25 }, (_, i) => [i * 2.5, 0, 0]).flat());
  const make = (seed: number) => {
    const p = new People({ count: 12, random: seeded(seed * 48611899), ground: () => 0, clear: () => true });
    p.setPavements([{ key: 'a', x: 0, z: 0, points, start: new Uint32Array([0, 25]) }]);
    p.stops = [{ x: 30, z: -2 }];
    return p;
  };
  const waiting = (p: People) => p.walkers.filter((w) => w.pace === 'stand').length;

  it('wait beside the sign, get in where a door opens, and others get out', () => {
    let waited = 0, in_ = 0, out = 0;
    for (let seed = 1; seed < 9; seed++) {
      const p = make(seed);
      p.update(1 / 30, 30, 100, [], false, true);
      const first = new Set(p.walkers.filter((w) => w.pace === 'stand').map((w) => w.id)), all = new Set(p.walkers.map((w) => w.id));
      for (const w of p.walkers) if (w.pace === 'stand') expect(Math.hypot(w.x - 30, w.z + 2)).toBeLessThan(9);
      waited += first.size;
      for (let k = 0; k < 30 * 14; k++) {
        const left = 12 - k / 30;
        p.doors = left > 0 ? [24, 29, 34].map((x, i) => ({ id: `b/${i}`, x, z: -3, left })) : [];
        p.update(1 / 30, 30, 100, [], false);
        for (const w of p.walkers) if (!all.has(w.id) && Math.hypot(w.x - 30, w.z + 2) < 9) { all.add(w.id); if (w.goal) out++; }
      }
      in_ += [...first].filter((id) => !p.walkers.some((w) => w.id === id)).length;
      expect(p.walkers.some((w) => w.pace === 'board')).toBe(false);
    }
    console.log(`${waited} waited, ${in_} got in, ${out} got out`);
    expect(waited).toBeGreaterThan(8);
    expect(in_).toBe(waited);
    expect(out).toBeGreaterThan(8);
  });

  it('turn back to the pavement when the door shuts early', () => {
    // The first crowd with somebody waiting.
    const p = [1, 2, 3, 4, 5, 6].map(make).find((q) => (q.update(1 / 30, 30, 100, [], false, true), waiting(q) > 0))!;
    p.doors = [{ id: 'b/0', x: 30, z: -9, left: 20 }];
    for (let k = 0; k < 60; k++) p.update(1 / 30, 30, 100, [], false);
    expect(p.walkers.some((w) => w.z < -1.5)).toBe(true);
    p.doors = [];
    for (let k = 0; k < 300; k++) p.update(1 / 30, 30, 100, [], false);
    expect(Math.max(...p.walkers.map((w) => Math.abs(w.z)))).toBeLessThan(1.5);
  });
});
