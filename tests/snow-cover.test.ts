import { expect, it } from 'vitest';
import { snowCover } from '../src/vehicle/snowCover';

/** A level panel of x, z at a height. */
const panel = (x0: number, x1: number, z0: number, z1: number, y: number, holds = true) => ({ position: [x0, y, z0, x1, y, z0, x0, y, z1, x1, y, z1], index: [0, 2, 1, 1, 2, 3], holds });

it('snow lies thick on the roof, ends in a rim and stays off the glass and the bonnet', () => {
  const g = snowCover([panel(-0.6, 0.6, 0, 1.2, 1.35), panel(-0.5, 0.5, 1.2, 1.8, 1.2, false), panel(-0.7, 0.7, -2, -0.9, 0.95)], -0.5)!;
  const p = g.getAttribute('position'), n = g.getAttribute('normal');
  let most = 0;
  for (let i = 0; i < p.count; i++) {
    expect(Math.abs(p.getX(i))).toBeLessThan(0.63);
    expect(p.getZ(i)).toBeGreaterThan(-0.03);
    expect(p.getZ(i)).toBeLessThan(1.23);
    most = Math.max(most, p.getY(i) - 1.35);
    expect(n.getY(i)).toBeGreaterThan(0);
  }
  expect(most).toBeGreaterThan(0.025);
  expect(most).toBeLessThan(0.06);
  // Nothing to lie on, no snow.
  expect(snowCover([panel(-0.6, 0.6, 0, 1.2, 0.3)], -0.5)).toBeNull();
});
