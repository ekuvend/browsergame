import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { MIX } from '../map/ParkedCars';
import type { FleetCar } from '../assets/fleet';
import { LAYER, SOLID_GROUPS } from '../physics/PhysicsWorld';
import type { Driver, Traffic } from './Traffic';

const POOL = 10, REACH = 55;
/** On its wheels a car follows its driver; only other cars can touch it. */
const DRIVEN_GROUPS = ((LAYER.solid << 16) | LAYER.vehicle | LAYER.solid) >>> 0;

interface Slot { body: RAPIER.RigidBody; shell: RAPIER.Collider; driver: Driver | null; high: number; wanted: THREE.Vector3; fresh: boolean }

/** Which body type a driver has. The bus comes after the cars in the model file. */
export const bodyOf = (d: Driver) => (d.bus ? MIX.length : Math.max(0, MIX.findIndex((s) => d.dice < s)));

/**
 * Makes the drivers near the player solid. A driven body is led along by speed,
 * not put in place, so a hit moves both cars the way it should. The first hard
 * knock ends the led part: from then on the car only slides.
 */
export class TrafficBodies {
  private pool: Slot[] = [];
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  /** Tilt of crashed cars, by driver. */
  readonly wrecks = new WeakMap<Driver, THREE.Quaternion>();

  constructor(world: RAPIER.World, private traffic: Traffic, private fleet: FleetCar[], private onCrash: (d: Driver, speed: number) => void) {
    for (let i = 0; i < POOL; i++) {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, -800 - i * 9, 0).setGravityScale(0).setAngularDamping(0.8).setLinearDamping(0.2));
      const shell = world.createCollider(RAPIER.ColliderDesc.cuboid(0.8, 0.5, 2).setMass(1350).setFriction(0.45).setRestitution(0.08).setCollisionGroups(DRIVEN_GROUPS), body);
      this.pool.push({ body, shell, driver: null, high: 0, wanted: new THREE.Vector3(), fresh: true });
    }
  }

  /** Crashed cars that may still slide. */
  *loose() {
    for (const s of this.pool) if (s.driver?.mood === 'crashed') yield { body: s.body, half: this.fleet[bodyOf(s.driver)].half };
  }

  private target(d: Driver, high: number): void {
    const tilt = this.wrecks.get(d);
    if (tilt) this.q.copy(tilt);
    else this.q.setFromEuler(this.e.set(d.pitch, -d.yaw, 0, 'YXZ'));
    this.p.set(0, high, 0).applyQuaternion(this.q);
    this.p.x += d.x;
    this.p.y += d.y;
    this.p.z += d.z;
  }

  /** Picks who is solid. Once per frame is enough. */
  assign(x: number, z: number): void {
    const away = (d: Driver) => Math.hypot(d.x - x, d.z - z), alive = new Set(this.traffic.drivers);
    for (const s of this.pool) if (s.driver && (!alive.has(s.driver) || away(s.driver) > REACH + 12)) this.drop(s);
    const near = this.traffic.drivers.filter((d) => away(d) < REACH && !this.pool.some((s) => s.driver === d)).sort((a, b) => away(a) - away(b));
    for (const d of near) {
      const s = this.pool.find((q) => !q.driver);
      if (!s) break;
      const { half } = this.fleet[bodyOf(d)];
      s.driver = d;
      s.high = half.y + 0.03;
      s.fresh = true;
      s.shell.setHalfExtents({ x: half.x, y: half.y, z: half.z });
      s.shell.setMass(d.bus ? 11500 : 1350);
      const wreck = d.mood === 'crashed';
      s.shell.setCollisionGroups(wreck ? SOLID_GROUPS : DRIVEN_GROUPS);
      s.body.setGravityScale(wreck ? 1 : 0, true);
      this.target(d, s.high);
      s.body.setTranslation(this.p, true);
      s.body.setRotation(this.q, true);
      s.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      s.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  private drop(s: Slot): void {
    s.driver = null;
    s.body.setGravityScale(0, false);
    s.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
    s.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
    s.body.setTranslation({ x: 0, y: -800 - this.pool.indexOf(s) * 9, z: 0 }, false);
  }

  /** After the drivers moved, before the world does. */
  beforeStep(dt: number): void {
    for (const s of this.pool) {
      const d = s.driver;
      if (!d || d.mood === 'crashed') continue;
      this.target(d, s.high);
      const at = s.body.translation();
      s.wanted.set(this.p.x - at.x, this.p.y - at.y, this.p.z - at.z).divideScalar(dt);
      if (s.wanted.length() > 60) { // jumped: just put it there
        s.body.setTranslation(this.p, true);
        s.wanted.set(0, 0, 0);
      }
      s.body.setLinvel(s.wanted, true);
      s.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      s.body.setRotation(this.q, true);
    }
  }

  afterStep(): void {
    for (const s of this.pool) {
      const d = s.driver;
      if (!d) continue;
      const v = s.body.linvel();
      if (d.mood === 'drive') {
        const lost = Math.hypot(v.x - s.wanted.x, v.y - s.wanted.y, v.z - s.wanted.z);
        if (s.fresh || lost < 0.9) {
          s.fresh = false;
          continue;
        }
        d.mood = 'crashed';
        d.since = 0;
        s.shell.setCollisionGroups(SOLID_GROUPS);
        s.body.setGravityScale(1, true);
        this.onCrash(d, lost);
      }
      const t = s.body.translation(), r = s.body.rotation();
      let tilt = this.wrecks.get(d);
      if (!tilt) this.wrecks.set(d, (tilt = new THREE.Quaternion()));
      tilt.set(r.x, r.y, r.z, r.w);
      this.p.set(0, -s.high, 0).applyQuaternion(tilt);
      d.x = t.x + this.p.x;
      d.y = t.y + this.p.y;
      d.z = t.z + this.p.z;
      d.yaw = -this.e.setFromQuaternion(tilt, 'YXZ').y;
    }
  }
}
