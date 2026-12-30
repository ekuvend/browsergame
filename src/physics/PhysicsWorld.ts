import RAPIER from '@dimforge/rapier3d-compat';
import { PHYSICS } from '../config/game';

/** Collision layers. Wheels look at GROUND only; the body hits everything. */
export const LAYER = { ground: 0x0001, solid: 0x0002, vehicle: 0x0004 };
const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;
export const GROUND_GROUPS = groups(LAYER.ground, 0xffff);
export const SOLID_GROUPS = groups(LAYER.solid, 0xffff);
export const VEHICLE_GROUPS = groups(LAYER.vehicle, 0xffff);
export const WHEEL_RAY = groups(0xffff, LAYER.ground);

/** Thin owner of the Rapier world. */
export class PhysicsWorld {
  readonly world: RAPIER.World;

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: PHYSICS.gravity, z: 0 });
    this.world.timestep = PHYSICS.dt;
  }

  static async create(): Promise<PhysicsWorld> {
    await RAPIER.init();
    return new PhysicsWorld();
  }

  step(): void {
    this.world.step();
  }
}
