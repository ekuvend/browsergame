import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { World } from '../map/World';
import type { Vehicle } from '../vehicle/Vehicle';
import type { Hazard } from './Traffic';
import { Traffic } from './Traffic';
import { TrafficBodies } from './TrafficBodies';
import { TrafficView } from './TrafficView';

/** Life in the streets: ties drivers and people to the world, the physics and the player. */
export class Town {
  readonly traffic: Traffic;
  private bodies: TrafficBodies;
  private cars: TrafficView;
  private player: Hazard;
  private look = new THREE.Vector3();
  private fresh = true;
  private wait = 0;

  constructor(private world: World, physics: RAPIER.World, scene: THREE.Scene, private camera: THREE.Camera, private vehicle: Vehicle, life: { cars: number; people: number }) {
    const { body } = vehicle.spec;
    this.player = { x: 0, z: 0, yaw: 0, speed: 0, half: body.length / 2, radius: body.width / 2 + 0.05 };
    this.traffic = new Traffic(world.streets, { count: life.cars, height: world.height, seen: this.seen });
    this.traffic.hazards = [this.player];
    this.bodies = new TrafficBodies(physics, this.traffic, world.fleet, () => {});
    this.cars = new TrafficView(this.traffic, this.bodies, world.fleet, world.night, scene);
  }

  /** Roughly inside the picture. */
  private seen = (x: number, z: number): boolean => {
    const e = this.camera.matrixWorld.elements, dx = x - e[12], dz = z - e[14], d = Math.hypot(dx, dz) || 1;
    return (dx * this.look.x + dz * this.look.z) / d > 0.55;
  };

  /** The player was put somewhere else. */
  reset(): void {
    this.traffic.clear();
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
    this.bodies.assign(p.x, p.z);
    this.cars.update(dt, this.camera.position, night);
  }
}
