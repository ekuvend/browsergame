import { beforeAll, describe, expect, it } from 'vitest';
import { flashOn, signalOf } from '../src/traffic/blinkers';
import { LaneGraph } from '../src/traffic/LaneGraph';
import { signalSpots, stopSpots } from '../src/traffic/spots';
import { Traffic } from '../src/traffic/Traffic';
import { loadChunk, manifest } from './helpers';
import { seeded } from './streets';

const S = manifest.chunkSize;

describe('turn signals', () => {
  const g = new LaneGraph();
  beforeAll(() => {
    for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) {
      const c = loadChunk(cx, cz, 256);
      g.add(`${cx},${cz}`, cx * S, cz * S, c.lanes, signalSpots(c, manifest, cx * S, cz * S), stopSpots(c, manifest, cx * S, cz * S));
    }
    g.refresh(() => false);
  }, 60000);

  it('tell beforehand where a car turns', () => {
    const t = new Traffic(g, { count: 40, random: seeded(11) }), dt = 1 / 30;
    /** Per junction: the heading before it and what the car showed then. */
    const begun = new Map<object, { yaw: number; sign: number }>();
    const planned = new Map<number, number>();
    let early = 0, sudden = 0;
    let shown = 0, mute = 0, wrong = 0, needless = 0, on = 0, all = 0;
    for (let k = 0; k < 240 / dt; k++) {
      t.update(dt, k * dt, 128, 128, k === 0);
      if (k % 3) continue;
      for (const d of t.drivers) {
        const sign = signalOf(d);
        all++;
        if (sign) on++;
        if (d.plan) planned.set(d.id, sign);
        if (d.swap && !begun.has(d.swap)) {
          begun.set(d.swap, { yaw: d.yaw, sign });
          planned.get(d.id) === sign ? early++ : sudden++;
        }
        if (d.swap || d.bus || d.dodge) continue;
        for (const c of d.route.crossings) {
          const was = begun.get(c);
          if (!was && c.enter - d.s < 1.5 && c.enter > d.s) begun.set(c, { yaw: d.yaw, sign });
          if (!was || d.s < c.leave - 1) continue;
          begun.delete(c);
          const turn = Math.atan2(Math.sin(d.yaw - was.yaw), Math.cos(d.yaw - was.yaw));
          if (Math.abs(turn) > 1) was.sign === Math.sign(turn) ? shown++ : was.sign ? wrong++ : mute++;
          else if (Math.abs(turn) < 0.3 && was.sign) needless++;
        }
      }
    }
    console.log(`${shown} turns shown, ${mute} not, ${wrong} the wrong way, ${needless} signals without a turn, ${((on / all) * 100).toFixed(0)} % of the time one is on`);
    console.log(`${early} lane changes shown beforehand, ${sudden} not`);
    expect(early).toBeGreaterThan(3);
    expect(sudden).toBe(0);
    expect(shown).toBeGreaterThan(50);
    expect(wrong).toBeLessThanOrEqual(shown * 0.02);
    expect(mute).toBeLessThanOrEqual(shown * 0.1);
    expect(needless).toBeLessThanOrEqual(shown * 0.15);
  });

  it('flash between one and two times a second', () => {
    for (const dice of [0, 0.4, 0.99]) {
      let flips = 0;
      for (let t = 0; t < 10; t += 0.01) if (flashOn(t, dice) !== flashOn(t + 0.01, dice)) flips++;
      expect(flips / 20).toBeGreaterThan(1);
      expect(flips / 20).toBeLessThan(2);
    }
  });
});
