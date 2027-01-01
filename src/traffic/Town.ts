import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { loadPeople, plainPeople } from '../assets/people';
import type { World } from '../map/World';
import { WHEEL_RAY } from '../physics/PhysicsWorld';
import type { Sight } from '../render/Sight';
import type { Vehicle } from '../vehicle/Vehicle';
import { People, type Threat, type Walker } from './People';
import { PeopleView } from './PeopleView';
import type { Hazard } from './Traffic';
import { Traffic } from './Traffic';
import { mayWalk } from './signals';
import { SnowPrints } from './SnowPrints';
import { bodyOf, TrafficBodies } from './TrafficBodies';
import { TrafficView } from './TrafficView';

/** Figure pack the player may put next to the car model. */
const PACK = 'cars/source/20_npc_characters_pack_-_lowpoly.glb';

/** Life in the streets: ties drivers and people to the world, the physics and the player. */
export class Town {
  readonly traffic: Traffic;
  private bodies: TrafficBodies;
  private cars: TrafficView;
  readonly people: People;
  private folk: PeopleView;
  private prints: SnowPrints;
  private player: Hazard;
  private threats: Threat[] = [];
  private mine: Threat;
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  private shape = { hard: 0, bank: 0, loose: 0 };
  /** The player leaned on the horn. */
  horn = 0;
  private look = new THREE.Vector3();
  private box = { pose: new THREE.Matrix4(), half: new THREE.Vector3(), middle: new THREE.Vector3(), euler: new THREE.Euler(), turn: new THREE.Quaternion(), at: new THREE.Vector3(), one: new THREE.Vector3(1, 1, 1) };
  private fresh = true;
  private crowd = true;
  private wait = 0;

  constructor(private world: World, private physics: RAPIER.World, scene: THREE.Scene, private camera: THREE.Camera, private vehicle: Vehicle, life: { cars: number; people: number }, baseUrl: string, onHit: (w: Walker, speed: number) => void) {
    const { body } = vehicle.spec;
    this.player = { x: 0, z: 0, yaw: 0, speed: 0, half: body.length / 2, radius: body.width / 2 + 0.05 };
    this.mine = { x: 0, z: 0, yaw: 0, speed: 0, vx: 0, vz: 0, half: body.length / 2, wide: body.width / 2, player: true };
    this.traffic = new Traffic(world.streets, { count: life.cars, height: world.height, seen: this.seen });
    this.traffic.hazards = [this.player];
    this.prints = new SnowPrints(world);
    this.bodies = new TrafficBodies(physics, this.traffic, world.fleet, () => {});
    this.cars = new TrafficView(this.traffic, this.bodies, world.fleet, world.night, scene);
    this.people = new People({ count: life.people, seen: this.seen, ground: this.ground, clear: this.clear, onHit,
      lights: (ax, az, bx, bz) => mayWalk(world.clock.value, world.streets.lamps(), ax, az, bx, bz) });
    this.folk = new PeopleView(this.people, plainPeople(), world.night, scene);
    loadPeople(baseUrl + PACK).then((models) => {
      if (!models) return;
      this.folk.dispose();
      this.folk = new PeopleView(this.people, models, world.night, scene);
    }, (e) => console.warn('Figure pack not usable', e));
  }

  /** Where a foot comes down: pavement and snow included. */
  private ground = (x: number, z: number): number => {
    const y = this.world.height(x, z), s = this.world.shapeAt(x, y, z, this.shape);
    const full = s.bank + s.loose;
    return y + s.hard - s.loose + Math.max(0, full + this.world.snow.change(x, z)) * 0.72;
  };

  /** No wall, fence or steep bank between two points. */
  private clear = (ax: number, az: number, bx: number, bz: number): boolean => {
    const ay = this.world.height(ax, az) + 0.8, by = this.world.height(bx, bz) + 0.8, d = Math.hypot(bx - ax, by - ay, bz - az);
    if (d < 1e-3) return true;
    this.ray.origin = { x: ax, y: ay, z: az };
    this.ray.dir = { x: (bx - ax) / d, y: (by - ay) / d, z: (bz - az) / d };
    return !this.physics.castRay(this.ray, d, true, undefined, WHEEL_RAY);
  };

  /** Roughly inside the picture. */
  private seen = (x: number, z: number): boolean => {
    const e = this.camera.matrixWorld.elements, dx = x - e[12], dz = z - e[14], d = Math.hypot(dx, dz) || 1;
    return (dx * this.look.x + dz * this.look.z) / d > 0.55;
  };

  /** The player was put somewhere else. */
  reset(): void {
    this.traffic.clear();
    this.people.clear();
    this.crowd = true;
    this.fresh = true;
  }

  beforeStep(dt: number): void {
    const v = this.vehicle;
    Object.assign(this.player, { x: v.position.x, z: v.position.z, yaw: v.heading, speed: v.speed });
    this.traffic.update(dt, this.world.clock.value, v.position.x, v.position.z, this.fresh && this.world.streets.links.length > 0);
    if (this.world.streets.links.length) this.fresh = false;
    this.bodies.beforeStep(dt);
  }

  afterStep(): void {
    this.bodies.afterStep();
  }

  update(dt: number, night: number): void {
    const p = this.vehicle.position;
    this.camera.getWorldDirection(this.look);
    this.look.y = 0;
    this.look.normalize();
    this.wait -= dt;
    if (this.wait <= 0 || this.fresh) {
      this.wait = 0.5;
      this.world.streets.refresh(this.world.unloaded);
    }
    this.walk(dt);
    this.bodies.assign(p.x, p.z);
    this.cars.update(dt, this.camera.position, night);
    if (dt > 0) this.prints.update(Math.min(dt, 0.05), p.x, p.z, this.traffic.drivers, this.people.walkers, this.solids());
  }

  cull(sight: Sight): void {
    this.cars.cull(sight);
    this.folk.cull(sight);
  }

  /** Boxes around cars and people near the eye, for the motion blur. */
  movers(eye: THREE.Vector3, add: (key: object, pose: THREE.Matrix4, half: THREE.Vector3, middle: THREE.Vector3) => void): void {
    const { pose, half, middle, euler, turn, at, one } = this.box;
    for (const d of this.traffic.drivers) {
      if (Math.hypot(d.x - eye.x, d.z - eye.z) > 90) continue;
      const size = this.world.fleet[bodyOf(d.dice)].half, tilt = this.bodies.wrecks.get(d);
      turn.copy(tilt ?? turn.setFromEuler(euler.set(d.pitch, -d.yaw, 0, 'YXZ')));
      add(d, pose.compose(at.set(d.x, d.y, d.z), turn, one), half.set(size.x + 0.08, size.y, size.z + 0.06), middle.set(0, size.y + 0.05, 0));
    }
    for (const w of this.people.walkers) {
      if (Math.hypot(w.x - eye.x, w.z - eye.z) > 40) continue;
      add(w, pose.compose(at.set(w.x, w.y, w.z), turn.setFromEuler(euler.set(0, -w.yaw, 0, 'YXZ')), one), half.set(0.4, 0.95, 0.5), middle.set(0, 1, 0));
    }
  }

  private *solids() {
    yield* this.bodies.loose();
    yield* this.world.loose();
  }

  private walk(dt: number): void {
    const v = this.vehicle, p = v.position, lv = v.body.linvel();
    Object.assign(this.mine, { x: p.x, z: p.z, yaw: v.heading, speed: v.speed, vx: lv.x, vz: lv.z });
    this.threats.length = 0;
    this.threats.push(this.mine);
    for (const d of this.traffic.drivers)
      if (Math.hypot(d.x - p.x, d.z - p.z) < 170) this.threats.push({ x: d.x, z: d.z, yaw: d.yaw, speed: d.speed, vx: Math.sin(d.yaw) * d.speed, vz: -Math.cos(d.yaw) * d.speed, half: d.half, wide: d.wide, player: false });
    this.people.setPavements(this.world.pavements());
    this.horn = Math.max(0, this.horn - dt);
    if (dt > 0) this.people.update(Math.min(dt, 0.05), p.x, p.z, this.threats, this.horn > 0, this.crowd);
    if (this.people.walkers.length) this.crowd = false;
    this.folk.update(this.camera.position);
    // Drivers see whoever is on the road.
    this.traffic.hazards.length = 1;
    for (const w of this.people.walkers)
      if (w.pace === 'cross' || w.pace === 'run' || w.pace === 'down') this.traffic.hazards.push({ x: w.x, z: w.z, yaw: w.yaw, speed: w.speed, half: 0.3, radius: 0.35 });
  }
}
