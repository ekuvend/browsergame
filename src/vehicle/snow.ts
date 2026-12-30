import * as THREE from 'three';
import { PACKED_SHARE } from '../map/relief';
import type { GroundShape } from '../map/SurfaceSampler';
import type { VehicleSpec } from './VehicleSpec';

/** What the car needs to know about snow. World is one; tests bring their own. */
export interface SnowGround {
  shapeAt(x: number, y: number, z: number, out: GroundShape): GroundShape;
  snow: {
    change(x: number, z: number): number;
    press(x: number, z: number, radius: number, depth: number): void;
    heap(x: number, z: number, radius: number, amount: number, top: number): void;
  };
}

/** Result of one probe, metres above the drawn 4 m ground grid. */
export interface SnowProbe {
  /** Where a tyre ends up. */
  floor: number;
  /** Top of the snow. */
  top: number;
  /** Snow the tyre has to push through. */
  soft: number;
  /** All the snow there ever was at this point. */
  full: number;
}

/** Snow pushed by the body: strength when slow, N/m2, and drag of moving mass. */
const CRUSH = 7000;
const DENSITY = 190;
/** Snow in the way of a tyre, N per m2 of cut. */
const RUT = 24000;
/** The most that snow may slow the car, m/s2. Keeps a bank from being a wall. */
const MAX_BRAKING = 17;

interface Point { at: THREE.Vector3; out: THREE.Vector3; area: number }

/** Deep snow against tyres and body. Costs a few texture reads per step. */
export class SnowContact {
  private shape: GroundShape = { hard: 0, bank: 0, loose: 0 };
  private points: Point[] = [];
  private p = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private probe: SnowProbe = { floor: 0, top: 0, soft: 0, full: 0 };
  /** Snow moved in the last step, 0..1. For spray and sound. */
  shoved = 0;
  readonly shovedAt = new THREE.Vector3();

  constructor(private ground: SnowGround, private spec: VehicleSpec) {
    // Lower edge of the body, all around.
    const { width: w, length: l } = spec.body, low = 0.2 - spec.comHeight;
    const add = (x: number, z: number, ox: number, oz: number, area: number) =>
      this.points.push({ at: new THREE.Vector3(x, low, z), out: new THREE.Vector3(ox, 0, oz), area });
    for (const s of [-1, 1]) {
      for (let i = -2; i <= 2; i++) add((i / 2) * (w / 2 - 0.1), s * (l / 2 - 0.08), 0, s, w / 5);
      for (const z of [-1.2, 0, 1.2]) add(s * (w / 2 - 0.05), z, s, 0, l / 3);
    }
  }

  read(x: number, y: number, z: number, out: SnowProbe = this.probe): SnowProbe {
    const s = this.ground.shapeAt(x, y, z, this.shape), full = s.bank + s.loose;
    const now = full || s.hard ? Math.max(0, full + this.ground.snow.change(x, z)) : Math.max(0, this.ground.snow.change(x, z));
    const packed = full * PACKED_SHARE;
    out.full = full;
    out.soft = Math.max(0, now - packed);
    out.floor = s.hard - s.loose + Math.min(now, packed);
    out.top = s.hard - s.loose + now;
    return out;
  }

  /** Lift of the contact point under a round tyre, and the slope it rolls up. */
  tyre(x: number, y: number, z: number, fx: number, fz: number, out: { lift: number; slope: number; soft: number }): void {
    // A tyre touches a kerb before its centre is above it.
    const R = this.spec.wheel.radius, a = R * 0.6, drop = R - Math.sqrt(R * R - a * a);
    const mid = this.read(x, y, z), at = mid.floor;
    out.soft = mid.soft;
    const front = this.read(x + fx * a, y, z + fz * a).floor - drop, back = this.read(x - fx * a, y, z - fz * a).floor - drop;
    out.lift = Math.max(at, front, back);
    out.slope = Math.min(0.5, Math.max(-0.5, front > at ? (front - at) / a : back > at ? (at - back) / a : (front - back) / (2 * a)));
  }

  /** Drag of a tyre that cuts through snow, N. Presses the rut as well. */
  rut(x: number, y: number, z: number, wide: number): number {
    const s = this.read(x, y, z);
    if (s.soft < 0.004) return 0;
    const depth = s.soft;
    this.ground.snow.press(x, z, wide / 2 + 0.03, s.full * (1 - PACKED_SHARE));
    return Math.min(depth, 0.35) * wide * RUT;
  }

  /** Body against deep snow. `push` gets a force and the point it acts on. */
  body(position: THREE.Vector3, rotation: THREE.Quaternion, velocityAt: (r: THREE.Vector3) => THREE.Vector3,
       push: (f: THREE.Vector3, at: THREE.Vector3) => void): void {
    this.shoved = 0;
    let budget = this.spec.mass * MAX_BRAKING;
    for (const { at, out, area } of this.points) {
      const p = this.p.copy(at).applyQuaternion(rotation), d = this.dir.copy(out).applyQuaternion(rotation);
      const v = velocityAt(p), into = v.x * d.x + v.z * d.z, speed = Math.hypot(v.x, v.z);
      const vx = v.x, vz = v.z;
      p.add(position);
      if (into < 0.05) continue;
      // The grid height under the point is what the wheels report through `floorY`.
      const s = this.read(p.x, this.floorY, p.z), deep = this.floorY + s.top - p.y;
      if (deep < 0.02) continue;
      const cut = Math.min(deep, 0.8) * area;
      const force = Math.min(budget, cut * (CRUSH * Math.min(1, speed) + DENSITY * into * into) * (into / speed));
      budget -= force;
      const left = Math.max(0, s.top - deep - (s.floor - Math.min(s.full * PACKED_SHARE, s.full)));
      // Behind the point, so it always meets fresh snow.
      this.ground.snow.press(p.x - d.x * 0.22, p.z - d.z * 0.22, 0.24, s.full - left);
      // Most of it is packed below; the rest rolls up ahead of the car.
      this.ground.snow.heap(p.x + d.x * 0.42, p.z + d.z * 0.42, 0.26, deep * 0.10, 0.32);
      const strength = Math.min(1, cut * speed * 0.6);
      if (strength > this.shoved) {
        this.shoved = strength;
        this.shovedAt.copy(p);
      }
      push(d.set((-vx / speed) * force, 0, (-vz / speed) * force), p);
    }
  }

  /** Height of the 4 m ground grid below the car. */
  floorY = 0;
}
