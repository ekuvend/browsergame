import * as THREE from 'three';
import { expect, it } from 'vitest';
import { NightLights } from '../src/render/NightLights';
import { E36 } from '../src/vehicle/specs/e36';
import { Drops } from '../src/vehicle/Drops';
import { Windscreen } from '../src/vehicle/Windscreen';

const cover = (s: Windscreen) => {
  const c = (s as unknown as { cells: Float32Array }).cells;
  return c.reduce((a, b) => a + b, 0) / c.length;
};

it('snow gathers on the windscreen and the wipers take it off', () => {
  const s = new Windscreen(E36, new NightLights(), new THREE.MeshBasicMaterial());
  s.mode = 2;
  for (let i = 0; i < 600; i++) s.update(1 / 60, 0.08, 0.02, false);
  s.splat(-0.3, 1.1, 0.05);
  const full = cover(s);
  expect(full).toBeGreaterThan(0.1);
  for (let i = 0; i < 60; i++) s.update(0, 0, 0, false);
  expect(cover(s)).toBeCloseTo(full, 5); // paused game, nothing changes
  s.mode = 1;
  for (let i = 0; i < 90; i++) s.update(1 / 60, 0, 0, false);
  // The corners stay white, the driver's view is clear.
  expect(cover(s)).toBeLessThan(full * 0.6);
  expect(cover(s)).toBeGreaterThan(full * 0.1);
});

const dice = (s = 7) => () => ((s = (s * 16807) % 2147483647) / 2147483647);

it('flakes melt into drops on the warm glass', () => {
  const d = new Drops(0.6, 0.66, dice());
  d.update(0.1, 300, 0, 0);
  const n = d.count;
  expect(n).toBeGreaterThan(20);
  expect(Math.max(...d.melt.slice(0, n))).toBeLessThan(0.5); // still white
  for (let i = 0; i < 180; i++) d.update(1 / 60, 0, 0, 0);
  expect(d.count).toBeGreaterThan(5);
  expect(Math.min(...d.melt.slice(0, d.count))).toBe(1);
});

it('big drops run down a standing car and up a fast one, small ones sit', () => {
  const run = (air: number, r: number) => {
    const d = new Drops(0.6, 0.66, dice());
    d.add(0.1, 0.3, r, 1);
    for (let i = 0; i < 60; i++) d.update(1 / 60, 0, air, 0);
    let big = 0;
    for (let i = 1; i < d.count; i++) if (d.r[i] > d.r[big]) big = i;
    return d.s[big] - 0.3;
  };
  expect(run(0, 5)).toBeLessThan(-0.02);
  expect(run(28, 3)).toBeGreaterThan(0.02);
  expect(run(0, 1.5)).toBeCloseTo(0, 5);
});

it('drops that touch become one, and a blade takes them', () => {
  const d = new Drops(0.6, 0.66, dice());
  d.add(0, 0.3, 4.6, 1);
  d.add(0.001, 0.296, 2, 1);
  for (let i = 0; i < 5; i++) d.update(1 / 60, 0, 0, 0);
  expect(Math.max(...d.r.slice(0, d.count))).toBeGreaterThan(4.6);
  d.wipe((x) => Math.abs(x) < 0.1);
  expect(d.count).toBe(0);
});
