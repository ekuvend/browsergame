import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { PHYSICS } from '../src/config/game';
import { SURFACES, type Surface } from '../src/config/surfaces';
import { GROUND_GROUPS } from '../src/physics/PhysicsWorld';
import { E36 } from '../src/vehicle/specs/e36';
import { M3 } from '../src/vehicle/specs/m3';
import { Vehicle, type Controls } from '../src/vehicle/Vehicle';

/** Car on an endless flat plate of one surface. */
function rig(surface: Surface, slope = 0, spec = E36) {
  const world = new RAPIER.World({ x: 0, y: PHYSICS.gravity, z: 0 });
  world.timestep = PHYSICS.dt;
  const q = { x: Math.sin(slope / 2), y: 0, z: 0, w: Math.cos(slope / 2) };
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 1, 5000).setTranslation(0, -Math.cos(slope), -Math.sin(slope)).setRotation(q).setCollisionGroups(GROUND_GROUPS));
  const car = new Vehicle(world, spec, () => surface);
  world.step();
  car.place(0, 0, 0, 0);
  const run = (seconds: number, c: Partial<Controls>, each?: (t: number) => void) => {
    for (let t = 0; t < seconds; t += PHYSICS.dt) {
      Object.assign(car.controls, { throttle: 0, brake: 0, steer: 0, handbrake: false, clutch: false }, c);
      car.beforeStep(PHYSICS.dt);
      world.step();
      car.afterStep();
      each?.(t);
    }
  };
  return { car, run, world };
}
const deg = (r: number) => (r * 180) / Math.PI;

describe('car', () => {
  beforeAll(() => RAPIER.init());

  it('sits still and level at rest', () => {
    const { car, run } = rig(SURFACES.packed);
    run(3, {});
    expect(Math.hypot(car.position.x, car.position.z)).toBeLessThan(0.05);
    expect(car.position.y).toBeCloseTo(E36.comHeight, 1);
    const load = car.wheels.reduce((s, w) => s + w.load, 0);
    expect(load / (E36.mass * 9.81)).toBeCloseTo(1, 1);
  });

  it('accelerates in the right order of surfaces', () => {
    const to50 = (s: Surface) => {
      const { car, run } = rig(s);
      let at = 99;
      run(40, { throttle: 1 }, (t) => { if (at === 99 && car.speed > 13.9) at = t; });
      return at;
    };
    const [a, p, i] = [to50(SURFACES.asphalt), to50(SURFACES.packed), to50(SURFACES.ice)];
    console.log(`0-50 km/h: asphalt ${a.toFixed(1)} s, packed ${p.toFixed(1)} s, ice ${i.toFixed(1)} s`);
    expect(a).toBeGreaterThan(2.5);
    expect(a).toBeLessThan(5.8);
    expect(p).toBeGreaterThan(a);
    expect(p).toBeLessThan(12);
    expect(i).toBeGreaterThan(p);
  });

  it('matches the road tests of the real 325i on dry asphalt', () => {
    const dry = { ...SURFACES.asphalt, mu: 0.95 };
    const { car, run } = rig(dry);
    let to100 = 99, top = 0;
    const log: string[] = [];
    run(75, { throttle: 1 }, (t) => {
      if (to100 === 99 && car.speed > 100 / 3.6) to100 = t;
      if (t < 10 && Math.abs(t * 2 - Math.round(t * 2)) < 0.008) log.push(`${t.toFixed(1)}:${(car.speed * 3.6).toFixed(0)}/${car.drivetrain.gear}/${car.drivetrain.rpm.toFixed(0)}`);
      top = Math.max(top, car.speed * 3.6);
    });
    console.log(`0-100 ${to100.toFixed(1)} s (real 8.0), top ${top.toFixed(0)} km/h (real 233)`);
    if (process.env.TRACE) console.log(log.join(' '));
    expect(to100).toBeGreaterThan(7);
    expect(to100).toBeLessThan(9.4); // winter tyres, automatic foot
    expect(top).toBeGreaterThan(222);
    expect(top).toBeLessThan(244);
  });

  it('matches the road tests of the real M3 on dry asphalt and summer tyres', () => {
    const { car, run } = rig({ ...SURFACES.asphalt, mu: 1.2 }, 0, M3);
    let to100 = 99, top = 0;
    run(75, { throttle: 1 }, (t) => {
      if (to100 === 99 && car.speed > 100 / 3.6) to100 = t;
      top = Math.max(top, car.speed * 3.6);
    });
    console.log(`M3: 0-100 ${to100.toFixed(1)} s (real 6.0), top ${top.toFixed(0)} km/h (real 250)`);
    expect(to100).toBeGreaterThan(5.4);
    expect(to100).toBeLessThan(7.2); // automatic foot, no launch tricks
    expect(top).toBeGreaterThan(240);
    expect(top).toBeLessThan(253);
  });

  it('lets the engine rev with the clutch open and stutters at the limiter', () => {
    const { car, run } = rig(SURFACES.packed);
    run(1, {});
    expect(car.drivetrain.rpm).toBeGreaterThan(600);
    expect(car.drivetrain.rpm).toBeLessThan(950);
    run(1.5, { throttle: 1, clutch: true });
    expect(car.drivetrain.rpm).toBeGreaterThan(5500);
    expect(car.drivetrain.rpm).toBeLessThan(6900);
    expect(Math.abs(car.speed)).toBeLessThan(0.3);
  });

  it('keeps the gear the driver chose', () => {
    const { car, run } = rig(SURFACES.asphalt);
    run(3, { throttle: 1 });
    car.drivetrain.manual = true;
    run(0.5, { throttle: 1 });
    car.drivetrain.shift(1);
    const g = car.drivetrain.gear;
    run(0.6, { throttle: 1 });
    expect(car.drivetrain.gear).toBe(g + 1);
    run(4, { throttle: 1 });
    expect(car.drivetrain.gear).toBe(g + 1);
  });

  it('stops within what the friction allows', () => {
    for (const s of [SURFACES.asphalt, SURFACES.packed, SURFACES.ice]) {
      const { car, run } = rig(s);
      car.body.setLinvel({ x: 0, y: 0, z: -50 / 3.6 }, true);
      car.wheels.forEach((w) => (w.spin = 50 / 3.6 / E36.wheel.radius));
      let stop = 0;
      run(16, { brake: 1 }, () => { if (car.speed > 0.7) stop = -car.position.z; });
      const best = (50 / 3.6) ** 2 / (2 * 9.81 * s.mu);
      console.log(`50-0 ${s.name}: ${stop.toFixed(0)} m (ideal ${best.toFixed(0)} m)`);
      expect(stop).toBeGreaterThan(best * 0.8);
      expect(stop).toBeLessThan(best * 1.5);
    }
  });

  it('turns the way you steer, without power', () => {
    const { car, run } = rig(SURFACES.asphalt);
    run(4, { throttle: 0.5 });
    const x = car.position.x;
    run(1.5, { steer: 1 });
    expect(car.heading).toBeGreaterThan(0.2);
    expect(car.position.x).toBeGreaterThan(x + 1);
  });

  it.each([E36, M3])('drifts on snow, and on/off keys can hold the drift: $name', (spec) => {
    const { car, run } = rig(SURFACES.packed, 0, spec);
    run(4.5, { throttle: 1 });
    run(0.45, { steer: 1, handbrake: true });
    // A player: taps keys around a wanted angle, reacts 0.15 s late.
    const seen: number[] = [], late: number[] = [];
    for (let i = 0; i < 160; i++) {
      late.push(deg(car.slipAngle));
      const now = -late[Math.max(0, late.length - 4)]; // tail out to the left = positive
      run(0.05, { throttle: now < 45 ? 1 : 0, steer: now > 32 ? -1 : now < 20 ? 1 : 0 });
      seen.push(-deg(car.slipAngle));
    }
    const tail = seen.slice(30), mean = tail.reduce((a, b) => a + b, 0) / tail.length;
    console.log(`drift: mean ${mean.toFixed(0)}°, ${Math.min(...tail).toFixed(0)}..${Math.max(...tail).toFixed(0)}°, ${(car.speed * 3.6).toFixed(0)} km/h, gear ${car.drivetrain.gear}`);
    expect(mean).toBeGreaterThan(12);
    expect(Math.min(...tail)).toBeGreaterThan(-10);
    expect(Math.max(...tail)).toBeLessThan(75);
    expect(car.speed).toBeGreaterThan(4);
  });

  it.each([E36, M3])('recovers when you let go: $name', (spec) => {
    const { car, run } = rig(SURFACES.packed, 0, spec);
    run(5, { throttle: 1 });
    run(0.5, { steer: 1, handbrake: true });
    run(3.5, {});
    expect(Math.abs(deg(car.slipAngle))).toBeLessThan(8);
  });

  it('reverses with the brake key and comes back', () => {
    const { car, run } = rig(SURFACES.packed);
    run(3, { brake: 1 });
    expect(car.speed).toBeLessThan(-2);
    run(5, { throttle: 1 });
    expect(car.speed).toBeGreaterThan(2);
  });

  it('stays upright and finite through wild input', () => {
    const { car, run } = rig(SURFACES.asphalt);
    let seed = 1;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 60; i++) run(0.4, { throttle: r(), brake: r() > 0.8 ? 1 : 0, steer: r() * 2 - 1, handbrake: r() > 0.85 });
    expect(Number.isFinite(car.position.x + car.speed)).toBe(true);
    const up = car.body.rotation();
    expect(1 - 2 * (up.x ** 2 + up.z ** 2)).toBeGreaterThan(0.9);
  });
});
