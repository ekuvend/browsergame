import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { loadDog } from '../assets/dog';
import { loadPeople, plainPeople } from '../assets/people';
import type { Passer } from '../audio/CarSound';
import type { World } from '../map/World';
import { WHEEL_RAY } from '../physics/PhysicsWorld';
import type { Sight } from '../render/Sight';
import type { Vehicle } from '../vehicle/Vehicle';
import { Dogs } from './Dogs';
import { DogView } from './DogView';
import { People, type Door, type Threat, type Walker } from './People';
import { PeopleView } from './PeopleView';
import type { Hazard } from './Traffic';
import { Traffic } from './Traffic';
import { hasLights, mayWalk } from './signals';
import { SnowPrints } from './SnowPrints';
import { bodyOf, TrafficBodies } from './TrafficBodies';
import { TrafficView } from './TrafficView';
import { GateView } from './GateView';
import { RailBodies } from './RailBodies';
import { StationSigns } from './StationSigns';
import { platformStops, TRAIN, TRAIN_DOORS, Trains, WAGONS, type Train, type TrainFile } from './Trains';
import { COACH, readTrams, tramStops, Trams, type Tram, type TramFile } from './Trams';

/** Figure pack the player may put next to the car model. */
const PACK = 'cars/source/20_npc_characters_pack_-_lowpoly.glb';

/** Middles of the doors, m ahead of the middle of a bus and of the three parts of a tram (tools/car/bus.py, tram.py). */
const BUS_DOORS = [4.72, 0.25, -3.55], TRAM_DOORS = [[2.75, -2.1], [1.5, -1.7], [2.1, -2.3]];

/** Life in the streets: ties drivers and people to the world, the physics and the player. */
export class Town {
  readonly traffic: Traffic;
  /** Empty until the tracks are loaded. */
  trams: Trams;
  /** Empty until its tracks are loaded. */
  readonly trains: Trains;
  private gates: GateView;
  private coaches: RailBodies<Tram>;
  private carriages: RailBodies<Train>[];
  private chime = 0;
  /** A level crossing rings: loudness and place. An arm broke. */
  onRing: (x: number, y: number, z: number) => void = () => {};
  onSnap: () => void = () => {};
  private bodies: TrafficBodies;
  private cars: TrafficView;
  readonly people: People;
  private folk: PeopleView;
  readonly dogs: Dogs;
  private pack: DogView | null = null;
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
  /** The player and people on the road come first in the list of hazards, then the trams. */
  private afoot = 1;
  /** People on the pavement. Only a tram driver minds them, where a path crosses the track. */
  private strollers: Hazard[] = [];
  /** Tram stops: a point on the rails beside the platform. */
  private halts: { x: number; z: number; reach: number }[] = [];
  /** The same along the platforms of the railway. */
  private platforms: { x: number; z: number; reach: number }[] = [];
  private boards: StationSigns;
  private wait = 0;

  constructor(private world: World, private physics: RAPIER.World, scene: THREE.Scene, private camera: THREE.Camera, private vehicle: Vehicle, life: { cars: number; people: number; trams: number }, baseUrl: string, onHit: (w: Walker, speed: number) => void) {
    const { body } = vehicle.spec;
    this.player = { x: 0, z: 0, yaw: 0, speed: 0, half: body.length / 2, radius: body.width / 2 + 0.05 };
    this.mine = { x: 0, z: 0, yaw: 0, speed: 0, vx: 0, vz: 0, half: body.length / 2, wide: body.width / 2, player: true };
    this.traffic = new Traffic(world.streets, { count: life.cars, height: world.height, seen: this.seen });
    this.traffic.hazards = [this.player];
    this.prints = new SnowPrints(world);
    this.bodies = new TrafficBodies(physics, this.traffic, world.fleet, () => {});
    this.trams = new Trams([], { count: 0, seen: this.seen, lamps: () => world.streets.lamps(), height: (x, z) => (world.loaded(x, z) ? world.height(x, z) : NaN) });
    this.coaches = new RailBodies(physics, this.trams, 2, [COACH.end, COACH.mid, COACH.end].map((h) => h + COACH.gap / 2), COACH.wide, 1.6, 900);
    this.trains = new Trains((x, z) => (world.loaded(x, z) ? world.height(x, z) : NaN));
    const { trains } = this, only = (freight: boolean) => ({ get list() { return trains.list.filter((t) => t.freight === freight); } });
    this.carriages = [new RailBodies(physics, only(false), 2, TRAIN.cars.map((l) => l / 2), TRAIN.wide, TRAIN.high / 2, 1000), new RailBodies(physics, only(true), 1, WAGONS.map((l) => l / 2), TRAIN.wide, TRAIN.high / 2, 1000)];
    this.gates = new GateView(this.trains, world.prop('gate_post'), world.prop('gate_arm'), scene, (x, z) => (world.loaded(x, z) ? world.height(x, z) : NaN));
    this.traffic.gates = this.trains.crossings;
    this.boards = new StationSigns(scene, world.night);
    fetch(`${baseUrl}world/trains.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((f: TrainFile) => {
      this.trains.lay(f);
      this.gates.lay();
      this.boards.lay(f.signs ?? []);
      this.platforms = platformStops(f.signs ?? []);
    }, (e) => console.warn('No trains', e));
    this.cars = new TrafficView(this.traffic, this.trams, this.trains, this.bodies, world.fleet, world.night, scene);
    this.people = new People({ count: life.people, seen: this.seen, ground: this.ground, clear: this.clear, road: world.isRoad, onHit,
      lights: (ax, az, bx, bz) => mayWalk(world.clock.value, world.streets.lamps(), ax, az, bx, bz) });
    fetch(`${baseUrl}world/trams.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((f: TramFile) => {
      const rails = readTrams(f);
      this.trams.lay(rails, life.trams);
      this.halts = tramStops(rails);
      this.fresh = true;
    }, (e) => console.warn('No tram tracks', e));
    this.folk = new PeopleView(this.people, plainPeople(), world.night, scene);
    this.dogs = new Dogs({ ground: this.ground, clear: this.clear });
    loadDog(`${baseUrl}folk/dog.glb`).then((m) => void (this.pack = new DogView(this.dogs, m, world.night, scene)), (e) => console.warn('No dogs', e));
    loadPeople(baseUrl + PACK).then((models) => {
      if (!models) return;
      this.folk.dispose();
      this.folk = new PeopleView(this.people, models, world.night, scene);
    }, (e) => console.warn('Figure pack not usable', e));
  }

  /** Where a foot comes down: pavement and snow included. */
  private ground = (x: number, z: number): number => {
    const top = this.world.platform(x, z);
    if (top > -Infinity) return top + 0.02;
    const y = this.world.height(x, z), s = this.world.shapeAt(x, y, z, this.shape);
    const full = s.bank + s.loose;
    return y + s.hard - s.loose + Math.max(0, full + this.world.snow.change(x, z)) * 0.72;
  };

  private floor = (x: number, z: number): number => Math.max(this.world.height(x, z), this.world.platform(x, z));

  /** No wall, fence or steep bank between two points. */
  private clear = (ax: number, az: number, bx: number, bz: number): boolean => {
    const ay = this.floor(ax, az) + 0.8, by = this.floor(bx, bz) + 0.8, d = Math.hypot(bx - ax, by - ay, bz - az);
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
    this.trams.clear();
    this.people.clear();
    this.crowd = true;
    this.fresh = true;
  }

  beforeStep(dt: number): void {
    const v = this.vehicle;
    Object.assign(this.player, { x: v.position.x, z: v.position.z, yaw: v.heading, speed: v.speed });
    const fresh = this.fresh && this.world.streets.links.length > 0, { x, z } = v.position, clock = this.world.clock.value;
    this.traffic.hazards.length = this.afoot;
    this.trams.update(dt, clock, x, z, this.traffic.drivers, [...this.traffic.hazards, ...this.strollers], fresh);
    this.trains.update(dt, clock, x, z);
    this.traffic.hazards.push(...this.trams.hazards());
    this.traffic.zebras = [...new Set(this.people.busy())].filter((z) => !hasLights(this.world.streets.lamps(), z.ax, z.az, z.bx, z.bz));
    this.traffic.claims = this.trams.list.map((t) => t.claim);
    this.traffic.update(dt, clock, x, z, fresh);
    if (fresh) this.fresh = false;
    this.bodies.beforeStep(dt);
    this.coaches.beforeStep(x, z);
    for (const c of this.carriages) c.beforeStep(x, z);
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
    const lv = this.vehicle.body.linvel();
    this.gates.update(dt, this.camera.position, { x: p.x, z: p.z, yaw: this.vehicle.heading, half: this.player.half, wide: this.player.radius, speed: this.vehicle.speed, vx: lv.x, vz: lv.z }, () => this.onSnap());
    if ((this.chime -= dt) < 0) {
      this.chime = 0.62;
      for (const c of this.trains.crossings) if (c.closed && c.arm < 1 && Math.hypot(c.x - p.x, c.z - p.z) < 130) this.onRing(c.x, this.world.height(c.x, c.z) + 2.5, c.z);
    }
    this.bodies.assign(p.x, p.z);
    this.cars.update(dt, this.camera.position, night);
    this.boards.update(this.camera.position);
    if (dt > 0) this.prints.update(Math.min(dt, 0.05), p.x, p.z, this.traffic.drivers, this.people.walkers, this.solids());
  }

  cull(sight: Sight): void {
    this.cars.cull(sight);
    this.folk.cull(sight);
    this.pack?.cull(sight);
  }

  /** Boxes around cars and people near the eye, for the motion blur. */
  movers(eye: THREE.Vector3, add: (key: object, pose: THREE.Matrix4, half: THREE.Vector3, middle: THREE.Vector3) => void): void {
    const { pose, half, middle, euler, turn, at, one } = this.box;
    for (const d of this.traffic.drivers) {
      if (Math.hypot(d.x - eye.x, d.z - eye.z) > 90) continue;
      const size = this.world.fleet[bodyOf(d)].half, tilt = this.bodies.wrecks.get(d);
      turn.copy(tilt ?? turn.setFromEuler(euler.set(d.pitch, -d.yaw, 0, 'YXZ')));
      add(d, pose.compose(at.set(d.x, d.y, d.z), turn, one), half.set(size.x + 0.08, size.y, size.z + 0.06), middle.set(0, size.y + 0.05, 0));
    }
    for (const t of this.trams.list) for (const [i, c] of t.coaches.entries()) {
      if (Math.hypot(c.x - eye.x, c.z - eye.z) > 90) continue;
      turn.setFromEuler(euler.set(c.pitch, -c.yaw, 0, 'YXZ'));
      add(c, pose.compose(at.set(c.x, c.y, c.z), turn, one), half.set(COACH.wide + 0.08, 1.7, (i === 1 ? COACH.mid : COACH.end) + 0.3), middle.set(0, 1.75, 0));
    }
    for (const t of this.trains.list) for (const [i, c] of t.coaches.entries()) {
      if (Number.isNaN(c.y) || Math.hypot(c.x - eye.x, c.z - eye.z) > 120) continue;
      turn.setFromEuler(euler.set(c.pitch, -c.yaw, 0, 'YXZ'));
      add(c, pose.compose(at.set(c.x, c.y, c.z), turn, one), half.set(TRAIN.wide + 0.1, 2.1, t.cars[i] / 2), middle.set(0, 2.15, 0));
    }
    for (const w of this.people.walkers) {
      if (Math.hypot(w.x - eye.x, w.z - eye.z) > 40) continue;
      add(w, pose.compose(at.set(w.x, w.y, w.z), turn.setFromEuler(euler.set(0, -w.yaw, 0, 'YXZ')), one), half.set(0.4, 0.95, 0.5), middle.set(0, 1, 0));
    }
  }

  /** Everybody who can be heard. A tram sounds from its two bogie ends. */
  *noisy(): Iterable<Passer> {
    for (const d of this.traffic.drivers) yield { ...d, kind: d.bus ? 'bus' : 'car' };
    for (const t of this.trams.list) for (const i of [0, 2]) yield { ...t.coaches[i], id: -t.id * 3 - i, speed: t.speed, honk: !i && t.bell > 0, kind: 'tram' };
    for (const t of this.trains.list) for (const [i, c] of t.coaches.entries()) if ((t.freight ? i % 4 === 0 : i !== 1) && !Number.isNaN(c.y)) yield { ...c, id: -1e6 - t.id * 20 - i, speed: t.speed, honk: !i && t.horn > 3, kind: t.freight && !i ? 'diesel' : 'train' };
  }

  private *solids() {
    yield* this.bodies.loose();
    yield* this.world.loose();
  }

  /** Doors that stand open: on the right side of buses and trams at a stop. They close before it leaves. */
  private doors(): Door[] {
    const out: Door[] = [], add = (id: string, c: { x: number; z: number; yaw: number }, wide: number, along: number[], dwell: number) => {
      const fx = Math.sin(c.yaw), fz = -Math.cos(c.yaw);
      for (const [i, a] of along.entries()) out.push({ id: `${id}/${i}`, x: c.x + fx * a - fz * (wide + 0.3), z: c.z + fz * a + fx * (wide + 0.3), left: dwell - 2 });
    };
    for (const d of this.traffic.drivers) if (d.bus && d.dwell > 2 && d.speed < 0.05) add(`b${d.id}`, d, d.wide, BUS_DOORS, d.dwell);
    for (const t of this.trams.list) if (t.dwell > 2 && t.speed < 0.05) for (const [i, c] of t.coaches.entries()) add(`t${t.id}.${i}`, c, COACH.wide, TRAM_DOORS[i], t.dwell);
    // Trains open toward the platform.
    for (const t of this.trains.list) if (t.dwell > 2 && t.speed < 0.05) for (const [i, c] of t.coaches.entries()) {
      const fx = Math.sin(c.yaw), fz = -Math.cos(c.yaw);
      for (const [k, a] of TRAIN_DOORS[i].entries()) for (const side of [1, -1]) {
        const x = c.x + fx * a - fz * side * (TRAIN.wide + 0.45), z = c.z + fz * a + fx * side * (TRAIN.wide + 0.45);
        if (this.world.platform(x, z) > -Infinity) out.push({ id: `r${t.id}.${i}.${k}.${side}`, x, z, left: t.dwell - 2 });
      }
    }
    return out;
  }

  private walk(dt: number): void {
    const v = this.vehicle, p = v.position, lv = v.body.linvel();
    Object.assign(this.mine, { x: p.x, z: p.z, yaw: v.heading, speed: v.speed, vx: lv.x, vz: lv.z });
    this.threats.length = 0;
    this.threats.push(this.mine);
    for (const d of this.traffic.drivers)
      if (Math.hypot(d.x - p.x, d.z - p.z) < 170) this.threats.push({ x: d.x, z: d.z, yaw: d.yaw, speed: d.speed, vx: Math.sin(d.yaw) * d.speed, vz: -Math.cos(d.yaw) * d.speed, half: d.half, wide: d.wide, player: false });
    for (const t of this.trams.list) for (const [i, c] of t.coaches.entries())
      if (Math.hypot(c.x - p.x, c.z - p.z) < 170) this.threats.push({ x: c.x, z: c.z, yaw: c.yaw, speed: t.speed, vx: Math.sin(c.yaw) * t.speed, vz: -Math.cos(c.yaw) * t.speed, half: i === 1 ? COACH.mid : COACH.end, wide: COACH.wide, player: false, rail: true });
    for (const t of this.trains.list) for (const [i, c] of t.coaches.entries())
      if (Math.hypot(c.x - p.x, c.z - p.z) < 250) this.threats.push({ x: c.x, z: c.z, yaw: c.yaw, speed: t.speed, vx: Math.sin(c.yaw) * t.speed, vz: -Math.cos(c.yaw) * t.speed, half: t.cars[i] / 2, wide: TRAIN.wide, player: false, rail: true });
    this.people.stops = [...this.world.streets.stops(), ...this.halts, ...this.platforms];
    this.people.doors = this.doors();
    this.people.setPavements(this.world.pavements());
    this.horn = Math.max(0, this.horn - dt);
    if (dt > 0) this.people.update(Math.min(dt, 0.05), p.x, p.z, this.threats, this.horn > 0, this.crowd);
    if (this.people.walkers.length) this.crowd = false;
    this.dogs.update(Math.min(dt, 0.05), this.people.walkers, this.threats);
    this.folk.update(this.camera.position);
    this.pack?.update(this.camera.position);
    // Drivers see whoever is on the road.
    this.traffic.hazards.length = 1;
    this.strollers.length = 0;
    for (const w of this.people.walkers)
      (w.pace === 'cross' || w.pace === 'run' || w.pace === 'down' || w.pace === 'board' ? this.traffic.hazards : this.strollers).push({ x: w.x, z: w.z, yaw: w.yaw, speed: w.speed, half: 0.3, radius: 0.35 });
    this.afoot = this.traffic.hazards.length;
  }
}
