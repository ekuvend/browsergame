import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS } from '../config/game';
import { SURFACES, type Surface } from '../config/surfaces';
import { VEHICLE_GROUPS, WHEEL_RAY } from '../physics/PhysicsWorld';
import { Drivetrain } from './Drivetrain';
import { SnowContact, type SnowGround } from './snow';
import { tyreForce, type TyreForce } from './tyre';
import type { VehicleSpec } from './VehicleSpec';

export interface Controls {
  /** 0..1 */
  throttle: number;
  brake: number;
  /** -1 left .. 1 right */
  steer: number;
  handbrake: boolean;
  /** Pedal down: the engine turns free. */
  clutch: boolean;
}

export interface WheelState {
  front: boolean;
  /** -1 left, 1 right */
  side: number;
  /** Suspension top in body space. */
  mount: THREE.Vector3;
  /** Spring compression, m. */
  compression: number;
  grounded: boolean;
  load: number;
  /** rad/s, positive rolls forward */
  spin: number;
  angle: number;
  steer: number;
  /** Combined slip over the peak. */
  slip: number;
  /** Rubber speed over ground, m/s. */
  slipSpeed: number;
  contact: THREE.Vector3;
  normal: THREE.Vector3;
  surface: Surface;
  /** Kerb or snow between the ground mesh and the tyre, m. */
  lift: number;
  /** Drag of the snow this wheel cuts, N. */
  rut: number;
}

export type SurfaceQuery = (x: number, y: number, z: number) => Surface;

const G = -PHYSICS.gravity;
const clamp = THREE.MathUtils.clamp;

/** Ray-cast car: Rapier moves the shell, this class makes the wheel forces.
 *  Body axes: +x right, +y up, -z forward. Origin = centre of mass. */
export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly wheels: WheelState[];
  readonly drivetrain: Drivetrain;
  /** Kerbs and deep snow; null on a plain test plate. */
  readonly snow: SnowContact | null;
  readonly controls: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false, clutch: false };

  /** Signed forward speed, m/s. */
  speed = 0;
  /** Body slip angle, rad. Positive = moving to the right of the nose. */
  slipAngle = 0;
  /** Velocity lost to a hit in the last step, m/s. */
  impact = 0;

  readonly position = new THREE.Vector3();
  readonly rotation = new THREE.Quaternion();
  private prevPosition = new THREE.Vector3();
  private prevRotation = new THREE.Quaternion();

  private steer = 0;
  private gas = 0;
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private readonly spring: number;
  private readonly damper: number;
  private readonly restLength: number;

  // Scratch
  private dt = PHYSICS.dt;
  private touch = { lift: 0, slope: 0, soft: 0 };
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private expected = new THREE.Vector3();
  private up = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private side = new THREE.Vector3();
  private p = new THREE.Vector3();
  private f = new THREE.Vector3();
  private r = new THREE.Vector3();
  private tyre: TyreForce = { long: 0, lat: 0, stiffness: 0, slip: 0 };

  constructor(private world: RAPIER.World, readonly spec: VehicleSpec, private surfaceAt: SurfaceQuery, ground?: SnowGround) {
    this.snow = ground ? new SnowContact(ground, spec) : null;
    const { mass, body: b, suspension: s, wheel } = spec;
    const omega = 2 * Math.PI * s.frequency, corner = mass / 4;
    this.spring = omega * omega * corner;
    this.damper = 2 * s.damping * omega * corner;
    const sag = G / (omega * omega);
    this.restLength = s.travel;

    // Real cars resist yaw more than a solid box of the same size.
    const box = (a: number, c: number, k: number) => (mass / 12) * (a * a + c * c) * k;
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setCanSleep(false).setAngularDamping(0.05)
        .setAdditionalMassProperties(mass, { x: 0, y: 0, z: 0 },
          { x: box(b.height, b.length, 1.05), y: box(b.width, b.length, 1.0), z: box(b.width, b.height, 1.25) },
          { x: 0, y: 0, z: 0, w: 1 }));
    // Shell from sill to waist, plus a narrower cabin on top.
    const sill = 0.2, waist = 0.86, r = 0.08;
    const shell = (hx: number, y0: number, y1: number, hz: number, z: number) =>
      world.createCollider(
        RAPIER.ColliderDesc.roundCuboid(hx - r, (y1 - y0) / 2 - r, hz - r, r)
          .setTranslation(0, (y0 + y1) / 2 - spec.comHeight, z).setDensity(0).setFriction(0.25).setRestitution(0.1)
          .setCollisionGroups(VEHICLE_GROUPS), this.body);
    shell(b.width / 2, sill, waist, b.length / 2, 0);
    shell(b.width / 2 - 0.18, waist - 0.1, b.height, b.length * 0.27, 0.25);

    const mountY = wheel.radius - spec.comHeight + (this.restLength - sag);
    this.wheels = [[true, -1], [true, 1], [false, -1], [false, 1]].map(([front, side]) => ({
      front: front as boolean, side: side as number,
      mount: new THREE.Vector3((side as number) * spec.track / 2, mountY, front ? -spec.axleFront : spec.axleRear),
      compression: sag, grounded: false, load: 0, spin: 0, angle: 0, steer: 0, slip: 0, slipSpeed: 0,
      contact: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), surface: SURFACES.packed as Surface, lift: 0, rut: 0,
    }));
    this.drivetrain = new Drivetrain(spec);
  }

  /** Puts the car on the ground at rest. Heading in radians, clockwise from north. */
  place(x: number, groundY: number, z: number, heading: number): void {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -heading);
    this.body.setTranslation({ x, y: groundY + this.spec.comHeight + 0.08, z }, true);
    this.body.setRotation(q, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.body.resetForces(true);
    this.wheels.forEach((w) => Object.assign(w, { spin: 0, steer: 0, slip: 0, slipSpeed: 0 }));
    this.steer = this.gas = 0;
    this.drivetrain.setDirection(false);
    this.sync();
    this.prevPosition.copy(this.position);
    this.prevRotation.copy(this.rotation);
    this.expected.set(0, 0, 0);
    this.impact = 0;
  }

  get heading(): number {
    this.fwd.set(0, 0, -1).applyQuaternion(this.rotation);
    return Math.atan2(this.fwd.x, -this.fwd.z);
  }

  get grounded(): number {
    return this.wheels.reduce((n, w) => n + (w.grounded ? 1 : 0), 0);
  }

  /** Blended pose for drawing between two physics steps. */
  pose(alpha: number, position: THREE.Vector3, rotation: THREE.Quaternion): void {
    position.lerpVectors(this.prevPosition, this.position, alpha);
    rotation.slerpQuaternions(this.prevRotation, this.rotation, alpha);
  }

  private sync(): void {
    const t = this.body.translation(), q = this.body.rotation();
    this.position.set(t.x, t.y, t.z);
    this.rotation.set(q.x, q.y, q.z, q.w);
  }

  /** Call right after the world step. */
  afterStep(): void {
    this.prevPosition.copy(this.position);
    this.prevRotation.copy(this.rotation);
    this.sync();
    // Whatever speed we did not plan for came from a collision.
    const v = this.body.linvel();
    this.impact = Math.hypot(v.x - this.expected.x, v.y - this.expected.y, v.z - this.expected.z);
  }

  /** Call right before the world step. */
  beforeStep(dt: number): void {
    const { spec, body, controls: c } = this;
    this.dt = dt;
    const lv = body.linvel(), av = body.angvel();
    this.v.set(lv.x, lv.y, lv.z);
    this.w.set(av.x, av.y, av.z);
    this.up.set(0, 1, 0).applyQuaternion(this.rotation);
    this.fwd.set(0, 0, -1).applyQuaternion(this.rotation);
    this.side.set(1, 0, 0).applyQuaternion(this.rotation);
    this.speed = this.v.dot(this.fwd);
    const drift = this.v.dot(this.side);
    this.slipAngle = this.v.lengthSq() > 4 ? Math.atan2(drift, Math.abs(this.speed)) : 0;
    this.expected.copy(this.v);
    this.expected.y -= G * dt;

    // Brake pedal doubles as reverse once the car stands still.
    const reversing = this.drivetrain.gear < 0;
    if (!reversing && c.brake > 0.1 && this.speed < 0.6 && c.throttle < 0.1) this.drivetrain.setDirection(true);
    else if (reversing && c.throttle > 0.1 && this.speed > -0.6) this.drivetrain.setDirection(false);
    const back = this.drivetrain.gear < 0;
    const gasWanted = back ? (c.throttle > 0.1 ? 0 : c.brake) : c.throttle;
    // Nobody on the pedals and nearly stopped: hold the car, even on a hill.
    const parked = c.throttle + c.brake < 0.05 && this.v.lengthSq() < 0.6;
    const brake = parked ? 1 : back ? c.throttle : c.brake;
    this.gas += clamp(gasWanted - this.gas, -dt * 8, dt * 5);

    // Before any impulse, since this writes the body's spin outright.
    // Only the spin that makes the slide worse is damped, so exits stay quick.
    const yaw = this.w.dot(this.up);
    if (spec.yawAssist && this.grounded > 2 && yaw * this.slipAngle > 0) {
      const k = clamp((Math.abs(this.slipAngle) - 0.26) / 0.4, 0, 1) * Math.min(1, Math.abs(this.v.length()) / 5);
      this.body.setAngvel(this.w.addScaledVector(this.up, -yaw * spec.yawAssist * k * dt), true);
    }

    this.updateSteering(dt);
    this.suspend(dt);
    this.drive(dt, brake);

    if (this.snow && this.grounded) {
      const on = this.wheels.filter((w) => w.grounded);
      this.snow.floorY = on.reduce((s, w) => s + w.contact.y - w.lift, 0) / on.length;
      this.snow.body(this.position, this.rotation, this.velocityAt, this.shove);
    }

    const v = this.v.length();
    if (v > 0.1) this.push(this.f.copy(this.v).multiplyScalar(-0.5 * 1.29 * spec.drag * v), dt);
  }

  private updateSteering(dt: number): void {
    const s = this.spec.steering, v = Math.max(0, this.speed);
    // Less lock at speed: a key press is always full travel.
    const lock = s.maxAngle / (1 + (v / 17) ** 1.7);
    const align = v > 3 ? clamp(this.slipAngle, -0.7, 0.7) * s.selfAlign * Math.min(1, (v - 3) / 4) : 0;
    const target = clamp(this.controls.steer * lock + align, -s.maxAngle, s.maxAngle);
    this.steer += clamp(target - this.steer, -s.speed * dt, s.speed * dt);
    // Ackermann: the inner wheel turns tighter.
    const L = this.spec.axleFront + this.spec.axleRear, t = this.spec.track / 2;
    for (const w of this.wheels) {
      if (!w.front) continue;
      const k = Math.tan(this.steer);
      w.steer = Math.atan((L * k) / (L - w.side * t * k));
    }
  }

  private suspend(dt: number): void {
    const { spec, world } = this;
    const reach = this.restLength + spec.wheel.radius, { snow, touch } = this;
    // Kerbs and packed snow stand above the ground mesh, so look a bit further.
    const far = snow ? reach + 0.6 : reach;
    for (const w of this.wheels) {
      this.p.copy(w.mount).applyQuaternion(this.rotation).add(this.position);
      this.ray.origin = { x: this.p.x, y: this.p.y, z: this.p.z };
      this.ray.dir = { x: -this.up.x, y: -this.up.y, z: -this.up.z };
      const hit = world.castRayAndGetNormal(this.ray, far, false, undefined, WHEEL_RAY, undefined, this.body);
      // A wall face is not ground.
      w.grounded = !!hit && hit.normal.y > 0.4;
      touch.lift = touch.slope = touch.soft = 0;
      if (hit && w.grounded && snow) {
        const t = hit.timeOfImpact, d = this.ray.dir;
        const x = this.p.x + d.x * t, y = this.p.y + d.y * t, z = this.p.z + d.z * t;
        this.f.copy(this.fwd).applyAxisAngle(this.up, -w.steer);
        snow.tyre(x, y, z, this.f.x, this.f.z, touch);
        w.grounded = t - touch.lift < reach;
      }
      if (!hit || !w.grounded) {
        w.compression = Math.max(0, w.compression - dt * 2);
        w.load = w.lift = w.rut = 0;
        continue;
      }
      const drop = hit.timeOfImpact - touch.lift;
      w.lift = touch.lift;
      w.compression = reach - drop;
      w.normal.set(hit.normal.x, hit.normal.y, hit.normal.z);
      if (touch.slope) w.normal.addScaledVector(this.f, -touch.slope).normalize();
      w.contact.copy(this.p).addScaledVector(this.up, -drop);
      this.r.copy(w.contact).sub(this.position);
      const vn = this.pointVelocity(this.r).dot(w.normal);
      const bump = Math.max(0, w.compression - this.restLength * 0.8);
      w.load = this.spring * w.compression - this.damper * vn + this.spring * 6 * bump;
      const ground = w.contact.y - w.lift;
      w.surface = this.surfaceAt(w.contact.x, ground, w.contact.z);
      w.rut = touch.soft > 0 ? snow!.rut(w.contact.x, ground, w.contact.z, spec.wheel.width) : 0;
    }
    for (const i of [0, 2]) {
      const [l, r] = [this.wheels[i], this.wheels[i + 1]];
      const k = i ? spec.suspension.antiRollRear : spec.suspension.antiRollFront;
      const d = (l.compression - r.compression) * k;
      if (l.grounded) l.load += d;
      if (r.grounded) r.load -= d;
    }
    for (const w of this.wheels) {
      w.load = clamp(w.load, 0, spec.mass * G * 1.8);
      if (w.load > 0) this.pushAt(this.f.copy(w.normal).multiplyScalar(w.load), w.contact, dt);
    }
  }

  private drive(dt: number, brake: number): void {
    const { spec, controls: c } = this;
    const R = spec.wheel.radius;
    const mean = (front: boolean) => {
      const [a, b] = front ? [0, 1] : [2, 3];
      return (this.wheels[a].spin + this.wheels[b].spin) / 2;
    };
    const fd = spec.frontDrive;
    const axleSpeed = fd === 0 ? mean(false) : fd === 1 ? mean(true) : (mean(false) + mean(true)) / 2;
    // Handbrake opens the clutch, as a driver would.
    const ground = Math.hypot(this.v.x, this.v.z);
    // Straight ahead the foot looks for grip; in a slide it lets the wheels spin.
    const loose = Math.min(1, Math.abs(this.slipAngle) / 0.12 + Math.abs(c.steer));
    const over = Math.abs(axleSpeed) * R - ground - spec.spinAssist * (0.3 + 0.7 * loose);
    const foot = spec.spinAssist ? clamp(1 - over / 4, 0.12, 1) : 1;
    const torque = this.drivetrain.update(dt, this.gas * foot, axleSpeed, this.speed / R, c.handbrake || c.clutch);

    for (const w of this.wheels) {
      const share = w.front ? fd : 1 - fd;
      const other = this.wheels[w.front ? (w.side < 0 ? 1 : 0) : w.side < 0 ? 3 : 2];
      const lock = share > 0 ? clamp((other.spin - w.spin) * spec.lsd.rate, -spec.lsd.max, spec.lsd.max) : 0;
      const engaged = this.drivetrain.reflectedInertia;
      const inertia = spec.wheel.inertia + (share * engaged) / 2;
      const drive = (torque * share) / 2 + lock;
      let stop = brake * spec.brakes.torque * (w.front ? spec.brakes.frontBias : 1 - spec.brakes.frontBias) / 2;
      if (c.handbrake && !w.front) stop += spec.brakes.handbrake;

      let reaction = 0, soft = 0;
      if (w.grounded && w.load > 1) {
        // Wheel axes on the contact plane.
        this.f.copy(this.fwd).applyAxisAngle(this.up, -w.steer);
        this.f.addScaledVector(w.normal, -this.f.dot(w.normal)).normalize();
        this.p.crossVectors(this.f, w.normal);
        this.r.copy(w.contact).sub(this.position);
        const v = this.pointVelocity(this.r);
        const vLong = v.dot(this.f), vLat = v.dot(this.p);
        const grip = spec.tyres.grip * (w.front ? spec.tyres.frontGrip : 1);
        const t = tyreForce(this.tyre, w.surface, w.load, grip, vLong, vLat, w.spin * R);
        w.slip = t.slip;
        w.slipSpeed = Math.hypot(w.spin * R - vLong, vLat);
        reaction = t.long * R;
        soft = t.stiffness * R * R;
        const s = w.surface;
        const roll = -clamp(vLong * 2, -1, 1) * s.roll * w.load - vLong * s.plough - clamp(vLong * 2, -1, 1) * w.rut;
        const latPlough = -vLat * s.plough;
        const force = this.f.multiplyScalar(t.long + roll).addScaledVector(this.p, t.lat + latPlough);
        // Side force acts a little above ground (roll centre): less body roll.
        this.r.copy(w.contact).addScaledVector(this.up, 0.12);
        this.pushAt(force, this.r, dt);
      } else {
        w.slip = w.slipSpeed = 0;
      }
      // Semi-implicit: tyre stiffness would blow up an explicit step.
      w.spin += (dt * (drive - reaction)) / (inertia + dt * soft);
      const dSpin = (dt * stop) / (inertia + dt * soft);
      w.spin = Math.abs(w.spin) <= dSpin ? 0 : w.spin - Math.sign(w.spin) * dSpin;
      w.angle = (w.angle + w.spin * dt) % (Math.PI * 2);
    }
  }

  /** Velocity at offset r from the centre of mass. Shared scratch result. */
  private pv = new THREE.Vector3();
  private pointVelocity(r: THREE.Vector3): THREE.Vector3 {
    return this.pv.crossVectors(this.w, r).add(this.v);
  }

  private velocityAt = (r: THREE.Vector3): THREE.Vector3 => this.pointVelocity(r);
  /** Snow may slow the car but never throw it back. */
  private shove = (f: THREE.Vector3, at: THREE.Vector3): void => {
    const speed = Math.hypot(this.v.x, this.v.z);
    const most = (this.spec.mass * speed * 0.2) / this.dt;
    const size = f.length();
    this.pushAt(size > most ? f.multiplyScalar(most / size) : f, at, this.dt);
  };

  private push(force: THREE.Vector3, dt: number): void {
    force.multiplyScalar(dt);
    this.body.applyImpulse(force, true);
    this.expected.addScaledVector(force, 1 / this.spec.mass);
  }

  private pushAt(force: THREE.Vector3, at: THREE.Vector3, dt: number): void {
    force.multiplyScalar(dt);
    this.body.applyImpulseAtPoint(force, at, true);
    this.expected.addScaledVector(force, 1 / this.spec.mass);
  }
}
