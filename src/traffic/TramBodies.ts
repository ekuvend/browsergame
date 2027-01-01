import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { SOLID_GROUPS } from '../physics/PhysicsWorld';
import { COACH, type Tram, type Trams } from './Trams';

const POOL = 2, REACH = 90, HIGH = 1.6;

/** Makes the nearest trams solid. Nothing in this town moves forty tonnes, so they push and are never pushed. */
export class TramBodies {
  private pool: { bodies: RAPIER.RigidBody[]; tram: Tram | null }[] = [];
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(world: RAPIER.World, private trams: Trams) {
    for (let i = 0; i < POOL; i++) {
      const bodies = [COACH.end, COACH.mid, COACH.end].map((half, k) => {
        const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(i * 20, -900, k * 20));
        world.createCollider(RAPIER.ColliderDesc.cuboid(COACH.wide, HIGH - 0.12, half + COACH.gap / 2).setFriction(0.35).setCollisionGroups(SOLID_GROUPS), body);
        return body;
      });
      this.pool.push({ bodies, tram: null });
    }
  }

  /** After the trams moved, before the world does. */
  beforeStep(x: number, z: number): void {
    const away = (t: Tram) => Math.min(...t.coaches.map((c) => Math.hypot(c.x - x, c.z - z))), { list } = this.trams;
    for (const s of this.pool) if (s.tram && (!list.includes(s.tram) || away(s.tram) > REACH + 15)) {
      s.tram = null;
      for (const [k, b] of s.bodies.entries()) b.setTranslation({ x: this.pool.indexOf(s) * 20, y: -900, z: k * 20 }, false);
    }
    for (const t of list) {
      let s = this.pool.find((p) => p.tram === t);
      const fresh = !s;
      if (!s) {
        if (away(t) > REACH || !(s = this.pool.find((p) => !p.tram))) continue;
        s.tram = t;
      }
      for (const [i, c] of t.coaches.entries()) {
        const at = { x: c.x, y: c.y + HIGH + 0.15, z: c.z };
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
