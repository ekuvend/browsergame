import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { PHYSICS, SPAWNS } from '../src/config/game';
import { SurfaceSampler } from '../src/map/SurfaceSampler';
import type { BuiltChunk } from '../src/map/build/chunk';
import { ChunkCollider } from '../src/physics/ChunkCollider';
import { BEATER } from '../src/vehicle/specs/beater';
import { Vehicle } from '../src/vehicle/Vehicle';
import { loadChunk, manifest } from './helpers';

const S = manifest.chunkSize;

/** Real chunks around a point, with real colliders. */
function scene(x: number, z: number) {
  const world = new RAPIER.World({ x: 0, y: PHYSICS.gravity, z: 0 });
  world.timestep = PHYSICS.dt;
  const chunks = new Map<string, { c: BuiltChunk; s: SurfaceSampler }>();
  for (let cz = Math.floor((z - 120) / S); cz <= Math.floor((z + 120) / S); cz++)
    for (let cx = Math.floor((x - 120) / S); cx <= Math.floor((x + 120) / S); cx++) {
      if (!manifest.chunks.some(([a, b]) => a === cx && b === cz)) continue;
      const c = loadChunk(cx, cz, 256);
      chunks.set(`${cx},${cz}`, { c, s: new SurfaceSampler(c.mask, c.maskSize, S) });
      new ChunkCollider(world, c, manifest);
    }
  world.step();
  const car = new Vehicle(world, BEATER, (px, _y, pz) => {
    const cx = Math.floor(px / S), cz = Math.floor(pz / S);
    return chunks.get(`${cx},${cz}`)!.s.at(px - cx * S, pz - cz * S, px, pz);
  });
  const hit = world.castRay(new RAPIER.Ray({ x, y: 300, z }, { x: 0, y: -1, z: 0 }), 400, true, undefined, undefined, undefined, car.body)!;
  return { world, car, ground: 300 - hit.timeOfImpact };
}

describe('spawn points', () => {
  beforeAll(() => RAPIER.init());

  for (const s of SPAWNS)
    it(`${s.name}: car stands, holds, and can drive off`, () => {
      const { world, car, ground } = scene(s.x, s.z);
      car.place(s.x, ground, s.z, (s.heading * Math.PI) / 180);
      const run = (sec: number, throttle: number) => {
        let hit = 0;
        for (let t = 0; t < sec; t += PHYSICS.dt) {
          Object.assign(car.controls, { throttle, brake: 0, steer: 0, handbrake: false });
          car.beforeStep(PHYSICS.dt);
          world.step();
          car.afterStep();
          hit = Math.max(hit, car.impact);
        }
        return hit;
      };
      run(1, 0);
      const x = car.position.x, z = car.position.z;
      run(2, 0);
      expect(car.grounded).toBe(4);
      expect(Math.hypot(car.position.x - x, car.position.z - z)).toBeLessThan(0.3);
      expect(run(3, 1)).toBeLessThan(1); // no wall in the first metres
      expect(Math.hypot(car.position.x - x, car.position.z - z)).toBeGreaterThan(3);
    });
});
