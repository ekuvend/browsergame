import RAPIER from '@dimforge/rapier3d-compat';
import { SOLID_GROUPS } from './PhysicsWorld';

const POOL = 40;
const REACH = 28;

/** Trees and lamp posts near the car. A fixed pool of cylinders moves with it. */
export class PoleColliders {
  private slots: { body: RAPIER.RigidBody; collider: RAPIER.Collider }[] = [];
  private lastX = Infinity;
  private lastZ = Infinity;

  constructor(world: RAPIER.World) {
    for (let i = 0; i < POOL; i++) {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -500, 0));
      const collider = world.createCollider(
        RAPIER.ColliderDesc.cylinder(2, 0.2).setFriction(0.3).setRestitution(0.1).setCollisionGroups(SOLID_GROUPS), body);
      this.slots.push({ body, collider });
    }
  }

  /** `near` yields props within a radius: x, y, z, radius. */
  update(x: number, z: number, near: (x: number, z: number, r: number) => [number, number, number, number][]): void {
    if (Math.hypot(x - this.lastX, z - this.lastZ) < 6) return;
    this.lastX = x;
    this.lastZ = z;
    const found = near(x, z, REACH)
      .sort((a, b) => Math.hypot(a[0] - x, a[2] - z) - Math.hypot(b[0] - x, b[2] - z));
    this.slots.forEach(({ body, collider }, i) => {
      const p = found[i];
      body.setTranslation(p ? { x: p[0], y: p[1] + 1.8, z: p[2] } : { x: 0, y: -500, z: 0 }, false);
      if (p) collider.setRadius(p[3]);
    });
  }
}
