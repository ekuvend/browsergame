import * as THREE from 'three';
import { PHYSICS } from '../config/game';
import type { Blade, SnowField } from '../map/SnowField';
import type { VehicleSpec } from './VehicleSpec';

/** What the car needs to know about snow. World is one; tests bring their own. */
export interface SnowGround {
  snow: SnowField;
  /** False on a bridge: the snow lies below it. */
  onGround(x: number, y: number, z: number): boolean;
}

/** Work to break settled snow and to shove loose snow, J per m3 (= N/m2). */
const BREAK = 9000, SHOVE = 2600;
/** Fresh snow in a bank, kg/m3. */
const DENSITY = 190;
/** Work to press a rut, J per m3. */
const RUT = 16000;
/** What packed snow under the floor carries, N/m2, and how it drags. */
const BEARING = 26000, BELLY_DRAG = 0.13;
/** The most that snow may slow the car, m/s2. Keeps a bank from being a wall. */
const MAX_BRAKING = 17;
/** Forces from single cells are spread over this time, s. */
const EVEN = 0.035;
/** Lowest part of the bumpers above the road, m. */
const SILL = 0.19;

/** Deep snow against tyres and body. */
export class SnowContact {
  private under = { floor: 0, depth: 0, packed: 0 };
  private blade: Blade;
  private at = new THREE.Vector3();
  private f = new THREE.Vector3();
  /** Work still to be paid to the snow, J: body, then each wheel. */
  private debt = 0;
  private ruts = [0, 0, 0, 0];
  /** Snow moved in the last step, 0..1. For spray and sound. */
  shoved = 0;
  readonly shovedAt = new THREE.Vector3();
  /** Cubic metres moved per second, for the spray. */
  flow = 0;
  /** Share of the weight that lies on snow. */
  aground = 0;

  constructor(private ground: SnowGround, private spec: VehicleSpec) {
    this.blade = { x: 0, y: 0, z: 0, right: new THREE.Vector3(), forward: new THREE.Vector3(), halfWidth: spec.body.width / 2, halfLength: spec.body.length / 2, vx: 0, vz: 0, turn: 0 };
  }

  clear(): void {
    this.debt = this.shoved = this.flow = this.aground = 0;
    this.ruts.fill(0);
  }

  /** Lift of the contact point under a round tyre, and the slope it rolls up. */
  tyre(x: number, y: number, z: number, fx: number, fz: number, out: { lift: number; slope: number; soft: number }): void {
    out.lift = out.slope = out.soft = 0;
    if (!this.ground.onGround(x, y, z)) return;
    // A tyre touches a kerb before its centre is above it.
    const R = this.spec.wheel.radius, a = R * 0.6, drop = R - Math.sqrt(R * R - a * a), { snow } = this.ground, u = this.under;
    snow.read(x, z, u);
    const at = u.floor + u.packed;
    out.soft = u.depth - u.packed;
    snow.read(x + fx * a, z + fz * a, u);
    const front = u.floor + u.packed - drop;
    snow.read(x - fx * a, z - fz * a, u);
    const back = u.floor + u.packed - drop;
    out.lift = Math.max(at, front, back);
    out.slope = Math.min(0.5, Math.max(-0.5, front > at ? (front - at) / a : back > at ? (at - back) / a : (front - back) / (2 * a)));
  }

  /** Drag of a tyre that cuts through snow, N. Presses the rut as well. `slip` = how fast it spins free, m/s. */
  rut(wheel: number, x: number, z: number, fx: number, fz: number, speed: number, slip: number, dt: number): number {
    const gone = this.ground.snow.roll(x, z, fx, fz, this.spec.wheel.width, Math.max(0, Math.abs(slip) - 1.5) * 0.016 * dt);
    this.ruts[wheel] += gone * RUT;
    const pay = this.ruts[wheel] * (1 - Math.exp(-dt / EVEN));
    this.ruts[wheel] -= pay;
    return Math.min(2600, pay / (Math.max(speed, 0.4) * dt));
  }

  /** Body against deep snow. `push` gets a force and the point it acts on. */
  body(position: THREE.Vector3, rotation: THREE.Quaternion, v: THREE.Vector3, spin: THREE.Vector3, grounded: boolean,
       push: (f: THREE.Vector3, at: THREE.Vector3, brakes: boolean) => void): void {
    const b = this.blade, dt = PHYSICS.dt, { spec, at, f } = this;
    this.shoved = this.aground = 0;
    if (!this.ground.onGround(position.x, position.y - spec.comHeight, position.z)) return;
    b.right.set(1, 0, 0).applyQuaternion(rotation);
    b.forward.set(0, 0, -1).applyQuaternion(rotation);
    at.set(0, SILL - spec.comHeight, 0).applyQuaternion(rotation).add(position);
    b.x = at.x; b.y = at.y; b.z = at.z;
    b.vx = v.x; b.vz = v.z;
    b.turn = -spin.y;
    if (b.right.y * b.right.y + b.forward.y * b.forward.y > 0.5) return; // on its side
    const out = this.ground.snow.plough(b, dt), volume = out.fresh + out.churned, speed = Math.hypot(v.x, v.z);
    this.flow += (volume / dt - this.flow) * Math.min(1, dt * 12);

    // Every cubic metre costs work to break, and every kilo has to be sped up.
    this.debt += out.fresh * BREAK + out.churned * SHOVE + out.mass * DENSITY * speed * speed * (out.fresh + 0.3 * out.churned) / Math.max(volume, 1e-9);
    const pay = this.debt * (1 - Math.exp(-dt / EVEN));
    this.debt -= pay;
    if (volume > 0) this.shovedAt.set(out.x, out.y, out.z);
    this.shoved = Math.min(1, this.flow * 0.55);
    if (pay > 0.01 && speed > 0.05) {
      const force = Math.min(spec.mass * MAX_BRAKING, pay / (Math.max(speed, 0.3) * dt));
      if (volume <= 0) at.copy(position);
      else at.set(out.x, Math.min(out.y, position.y), out.z);
      push(f.set((-v.x / speed) * force, 0, (-v.z / speed) * force), at, true);
    }
    if (out.belly > 0) {
      // Sitting on snow: it carries, so the wheels lose their load.
      const weight = spec.mass * -PHYSICS.gravity, carry = Math.min(weight * 1.3, out.belly * BEARING * Math.min(2, Math.max(0, 1 - 5 * v.y)));
      this.aground = Math.min(1, carry / weight);
      push(f.set(0, carry, 0), at.set(out.bx, b.y, out.bz), false);
      if (speed > 0.05 && grounded) push(f.set((-v.x / speed) * carry * BELLY_DRAG, 0, (-v.z / speed) * carry * BELLY_DRAG), at, true);
    }
  }
}
