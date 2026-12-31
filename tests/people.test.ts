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
