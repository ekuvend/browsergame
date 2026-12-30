import * as THREE from 'three';
import { expect, it } from 'vitest';
import { NightLights } from '../src/render/NightLights';
import { E36 } from '../src/vehicle/specs/e36';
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
