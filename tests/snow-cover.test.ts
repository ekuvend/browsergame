import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { RoofSnow, type Ride } from '../src/vehicle/RoofSnow';
import { CarTop } from '../src/vehicle/snowCover';

/** A panel over x, z; its height runs from y0 (front) to y1 (back). */
const panel = (x0: number, x1: number, z0: number, z1: number, y0: number, y1 = y0, holds = true) => ({ position: [x0, y0, z0, x1, y0, z0, x0, y1, z1, x1, y1, z1], index: [0, 2, 1, 1, 2, 3], holds });
/** Bonnet, windscreen, roof, rear window, boot. */
const car = () => CarTop.of([panel(-0.7, 0.7, -2, -0.8, 0.9, 0.95), panel(-0.65, 0.65, -0.8, -0.1, 0.95, 1.33, false), panel(-0.6, 0.6, -0.1, 1.1, 1.33, 1.35), panel(-0.6, 0.6, 1.1, 1.7, 1.35, 1.0, false), panel(-0.7, 0.7, 1.7, 2.2, 1.0)], -0.5)!;
const ride = (o: Partial<Ride> = {}): Ride => ({ snowfall: 0, speed: 0, felt: new THREE.Vector3(0, -9.81, 0), knock: 0, pose: new THREE.Matrix4(), velocity: new THREE.Vector3(), ground: () => 0, ...o });
const roof = (seed = 1) => {
  let s = seed;
  return new RoofSnow(car(), new THREE.MeshBasicMaterial(), () => ((s = (s * 16807) % 2147483647) / 2147483647));
};
const run = (r: RoofSnow, seconds: number, o: Partial<Ride> = {}) => { for (let t = 0; t < seconds; t += 1 / 60) r.update(1 / 60, ride(o)); };

describe('snow on the car', () => {
  it('lies thick on roof and boot, ends in a rim, and stays off glass and bonnet', () => {
    const top = car(), d = top.sheet();
    let most = 0;
    d.forEach((v, k) => {
      const z = top.z(Math.floor(k / top.w));
      if (v > 0) expect((z > -0.13 && z < 1.13) || z > 1.67).toBe(true);
      most = Math.max(most, v);
    });
    expect(most).toBeGreaterThan(0.025);
    expect(most).toBeLessThan(0.06);
    expect(CarTop.of([panel(-0.6, 0.6, 0, 1.2, 0.3)], -0.5)).toBeNull();
  });

  it('grows while it snows and stops at a full load', () => {
    const r = roof(), v = r.volume;
    run(r, 40, { snowfall: 1 });
    const later = r.volume;
    expect(later).toBeGreaterThan(v * 1.15);
    run(r, 400, { snowfall: 1 });
    expect(r.volume).toBeLessThan(v * 2.6);
  });

  it('stays on in gentle driving, blows off thin at speed', () => {
    const r = roof(), v = r.volume;
    run(r, 60, { speed: 12, felt: new THREE.Vector3(1, -9.81, 1.5) });
    expect(r.volume).toBeCloseTo(v, 6);
    run(r, 30, { snowfall: 1 });
    const full = r.volume;
    r.update(1 / 60, ride({ speed: 24 }));
    expect(r.blown).toBeGreaterThan(0);
    run(r, 5, { speed: 24 });
    expect(r.volume).toBeLessThan(full);
  });

  it('slides over the windscreen in an emergency stop, and falls off the car', () => {
    for (const seed of [1, 2, 3]) {
      const r = roof(seed), v = r.volume;
      let glass = 0, lost = 0;
      r.onGlass = (_, y) => {
        expect(y).toBeGreaterThan(0.9);
        glass++;
      };
      r.onBreak = (at, _, volume) => {
        expect(at.y).toBeLessThan(0.3);
        lost += volume;
      };
      run(r, 1.5, { speed: 12, felt: new THREE.Vector3(0, -9.81, -10) });
      expect(r.volume).toBeLessThan(v * 0.9);
      expect(glass).toBeGreaterThan(5);
      run(r, 6, { speed: 0, felt: new THREE.Vector3(0, -9.81, -6) });
      expect(lost).toBeGreaterThan(0);
    }
  });

  it('comes down in a crash', () => {
    const r = roof(), v = r.volume;
    r.update(1 / 60, ride({ knock: 9 }));
    expect(r.volume).toBeLessThan(v * 0.7);
  });
});
