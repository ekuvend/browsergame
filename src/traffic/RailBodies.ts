import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { SOLID_GROUPS } from '../physics/PhysicsWorld';
import type { Coach } from './Trams';

const REACH = 90;

/** Something on rails, in stiff parts. */
export interface Consist { coaches: Coach[] }

/** Makes the nearest trams or trains solid. Nothing in this town moves forty tonnes, so they push and are never pushed. */
export class RailBodies<T extends Consist> {
  private pool: { bodies: RAPIER.RigidBody[]; tram: T | null }[] = [];
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');

  /** `halves` = half lengths of the parts; `deep` = how far they hide under the town while not used. */
  constructor(world: RAPIER.World, private trams: { list: T[] }, pool: number, halves: number[], wide: number, private high: number, private deep: number) {
    for (let i = 0; i < pool; i++) {
      const bodies = halves.map((half, k) => {
        const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(i * 20, -deep, k * 30));
        world.createCollider(RAPIER.ColliderDesc.cuboid(wide, high - 0.12, half).setFriction(0.35).setCollisionGroups(SOLID_GROUPS), body);
        return body;
      });
      this.pool.push({ bodies, tram: null });
    }
  }

  /** After the trams moved, before the world does. */
  beforeStep(x: number, z: number): void {
    const away = (t: T) => Math.min(...t.coaches.map((c) => Math.hypot(c.x - x, c.z - z))), { list } = this.trams;
    for (const s of this.pool) if (s.tram && (!list.includes(s.tram) || away(s.tram) > REACH + 15)) {
      s.tram = null;
      for (const [k, b] of s.bodies.entries()) b.setTranslation({ x: this.pool.indexOf(s) * 20, y: -this.deep, z: k * 30 }, false);
    }
    for (const t of list) {
      let s = this.pool.find((p) => p.tram === t);
      const fresh = !s;
      if (!s) {
        if (away(t) > REACH || !(s = this.pool.find((p) => !p.tram))) continue;
        s.tram = t;
      }
      for (const [i, c] of t.coaches.entries()) {
        const at = { x: c.x, y: (Number.isNaN(c.y) ? -this.deep : c.y) + this.high + 0.15, z: c.z };
        this.q.setFromEuler(this.e.set(c.pitch, -c.yaw, 0));
        if (fresh) {
          s.bodies[i].setTranslation(at, true);
          s.bodies[i].setRotation(this.q, true);
        }
        s.bodies[i].setNextKinematicTranslation(at);
        s.bodies[i].setNextKinematicRotation(this.q);
      }
    }
  }
}
