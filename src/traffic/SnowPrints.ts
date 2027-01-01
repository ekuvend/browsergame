import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { CELL, type Blade } from '../map/SnowField';
import type { World } from '../map/World';
import type { Walker } from './People';
import type { Driver } from './Traffic';

/** Prints further off than this are not seen. */
const NEAR = 45;

interface Solid { body: RAPIER.RigidBody; half: { x: number; y: number; z: number } }

/** What others leave in the snow: wheel tracks of traffic, steps of people, furrows of cars that are pushed. */
export class SnowPrints {
  private cars = new WeakMap<Driver, { x: number; z: number }>();
  private feet = new WeakMap<Walker, number>();
  private q = new THREE.Quaternion();
  private blade: Blade = { x: 0, y: 0, z: 0, right: new THREE.Vector3(), forward: new THREE.Vector3(), halfWidth: 0, halfLength: 0, vx: 0, vz: 0, turn: 0 };

  constructor(private world: World) {}

  update(dt: number, x: number, z: number, drivers: Driver[], walkers: Walker[], solids: Iterable<Solid>): void {
    const { snow } = this.world;
    for (const d of drivers) {
      if (Math.hypot(d.x - x, d.z - z) > NEAR || d.bridge || d.mood === 'crashed') {
        this.cars.delete(d);
        continue;
      }
      const last = this.cars.get(d);
      if (!last) {
        this.cars.set(d, { x: d.x, z: d.z });
        continue;
      }
      const mx = d.x - last.x, mz = d.z - last.z, far = Math.hypot(mx, mz);
      if (far < CELL * 0.8) continue;
      const fx = Math.sin(d.yaw), fz = -Math.cos(d.yaw), n = far < 4 ? Math.ceil(far / CELL) : 0;
      for (let i = 1; i <= n; i++)
        for (const along of [d.half * 0.62, -d.half * 0.62])
          for (const side of [-1, 1]) {
            const off = side * (d.wide - 0.13);
            snow.roll(last.x + (mx * i) / n + fx * along - fz * off, last.z + (mz * i) / n + fz * along + fx * off, fx, fz, 0.19);
          }
      last.x = d.x;
      last.z = d.z;
    }
    for (const w of walkers) {
      if (w.speed < 0.2 || Math.hypot(w.x - x, w.z - z) > NEAR) continue;
      // One foot comes down every half turn of the gait.
      const step = Math.floor(w.phase / Math.PI), was = this.feet.get(w);
      this.feet.set(w, step);
      if (was === undefined || was === step) continue;
      const side = step & 1 ? 0.1 : -0.1, s = Math.sin(w.yaw), c = -Math.cos(w.yaw);
      for (const a of [-0.07, 0.07]) snow.press(w.x + s * (0.25 + a) - c * side, w.z + c * (0.25 + a) + s * side, 0.06, 0.85);
    }
    for (const { body, half } of solids) {
      const v = body.linvel(), t = body.translation(), speed = Math.hypot(v.x, v.z), b = this.blade;
      if (speed < 0.15 || speed > 60 || Math.hypot(t.x - x, t.z - z) > NEAR || !this.world.onGround(t.x, t.y - half.y, t.z)) continue;
      const r = body.rotation();
      this.q.set(r.x, r.y, r.z, r.w);
      b.right.set(1, 0, 0).applyQuaternion(this.q);
      b.forward.set(0, 0, -1).applyQuaternion(this.q);
      if (b.right.y ** 2 + b.forward.y ** 2 > 0.3) continue;
      Object.assign(b, { x: t.x, y: t.y - half.y + 0.17, z: t.z, halfWidth: half.x, halfLength: half.z, vx: v.x, vz: v.z, turn: -body.angvel().y });
      const p = snow.plough(b, dt), volume = p.fresh + p.churned;
      if (volume <= 0) continue;
      // Snow in the way takes speed out of the slide.
      const work = p.fresh * 9000 + p.churned * 2600 + p.mass * 190 * speed * speed, lost = Math.min(0.25, work / (body.mass() * speed * speed));
      body.setLinvel({ x: v.x * (1 - lost), y: v.y, z: v.z * (1 - lost) }, true);
    }
  }
}
