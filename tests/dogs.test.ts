import { describe, expect, it } from 'vitest';
import { Dogs, hasDog } from '../src/traffic/Dogs';
import type { Threat, Walker } from '../src/traffic/People';
import { seeded } from './streets';

const walker = (dice: number): Walker => ({ dice, x: 0, y: 0, z: 0, yaw: 0, speed: 1.3, pace: 'walk' }) as Walker;

describe('dogs', () => {
  const owners = Array.from({ length: 900 }, (_, i) => walker(i / 900 + 0.0003)).filter(hasDog);
  const dogs = () => new Dogs({ random: seeded(5), ground: () => 0, clear: () => true });

  it('come with a few of the people and leave with them', () => {
    expect(owners.length).toBeGreaterThan(900 * 0.03);
    expect(owners.length).toBeLessThan(900 * 0.12);
    const d = dogs();
    d.update(0.1, owners, []);
    expect(d.list.length).toBe(owners.length);
    d.update(0.1, owners.slice(3), []);
    expect(d.list.length).toBe(owners.length - 3);
  });

  it('stay on the leash, walk nose first and keep up', () => {
    const w = owners[2], d = dogs(), dt = 1 / 30;
    let sniffed = 0, back = 0, far = 0, sum = 0, n = 0;
    for (let k = 0; k < 120 / dt; k++) {
      // Walks a winding way, stands for a while, then runs.
      const t = k * dt;
      w.speed = t > 60 && t < 75 ? 0 : t > 110 ? 4 : 1.3;
      w.yaw = Math.sin(t * 0.3) * 1.5;
      w.x += Math.sin(w.yaw) * w.speed * dt;
      w.z -= Math.cos(w.yaw) * w.speed * dt;
      const was = d.list[0] && { ...d.list[0] };
      d.update(dt, [w], []);
      const q = d.list[0];
      far = Math.max(far, Math.hypot(q.x - w.x, q.z - w.z));
      sum += Math.hypot(q.x - w.x, q.z - w.z);
      n++;
      if (q.nosy) sniffed++;
      if (was && ((q.x - was.x) * Math.sin(q.yaw) - (q.z - was.z) * Math.cos(q.yaw)) / dt < -0.3) back++;
    }
    console.log(`farthest ${far.toFixed(2)} m, mean ${(sum / n).toFixed(2)} m, sniffs ${((sniffed / n) * 100).toFixed(0)} %, walks backwards ${((back / n) * 100).toFixed(1)} %`);
    expect(far).toBeLessThan(1.76);
    expect(sum / n).toBeLessThan(1.3);
    expect(sniffed / n).toBeGreaterThan(0.03);
    expect(back / n).toBeLessThan(0.02);
  });

  it('are never inside a car', () => {
    const w = { ...owners[4], speed: 0 }, d = dogs(), dt = 1 / 30;
    d.update(dt, [w], []);
    const car: Threat = { x: d.list[0].x, z: 30, yaw: 0, speed: 12, vx: 0, vz: -12, half: 2.2, wide: 0.9, player: true };
    for (let k = 0; k < 200; k++) {
      car.z -= 12 * dt;
      d.update(dt, [w], [car]);
      const q = d.list[0];
      expect(Math.abs(q.x - car.x) < 0.9 && Math.abs(q.z - car.z) < 2.2).toBe(false);
    }
  });
});
