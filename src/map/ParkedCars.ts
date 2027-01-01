import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { fleetMaterial, PAINTS, type FleetCar } from '../assets/fleet';
import { SOLID_GROUPS } from '../physics/PhysicsWorld';
import type { NightLights } from '../render/NightLights';
import { CAR_STRIDE } from './build/parked';

/** Share of each body type on the street, in the order of the model file. */
export const MIX = [0.26, 0.54, 0.74, 0.93, 1];
const POOL = 24;
const REACH = 30;

/** One solid car. `cars` and `at` say which one it stands for. */
interface Slot { body: RAPIER.RigidBody; shell: RAPIER.Collider; cars: Float32Array | null; at: number; ox: number; oz: number; high: number; half: { x: number; y: number; z: number } }

interface Batch { mesh: THREE.InstancedMesh; dress: THREE.InstancedBufferAttribute; used: number }

/** Shadows of cars further off are too small to see. */
const SHADOWS = 90;

/** Draws every parked car in three batches per body type: full detail close by,
 *  a light copy further off, first with and then without a shadow. Those near the player are solid
 *  and slide when hit; where they end up is written back, so they stay there. */
export class ParkedCars {
  private batches: { near: Batch; mid: Batch; far: Batch; car: FleetCar }[];
  private pool: Slot[] = [];
  private at = new THREE.Vector2(Infinity, Infinity);
  private dirty = true;
  private near: { d: number; x: number; y: number; z: number; q: THREE.Quaternion; car: FleetCar; cars: Float32Array; at: number; ox: number; oz: number }[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);

  constructor(fleet: FleetCar[], night: NightLights, scene: THREE.Scene, world: RAPIER.World, private range: { near: number; far: number }) {
    const material = fleetMaterial(night);
    const batch = (g: THREE.BufferGeometry, size: number, shadow: boolean): Batch => {
      const own = g.clone(), dress = new THREE.InstancedBufferAttribute(new Float32Array(size * 3), 3);
      own.setAttribute('dress', dress);
      const mesh = new THREE.InstancedMesh(own, material, size);
      mesh.setColorAt(0, PAINTS[0]);
      mesh.count = 0;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false; // spread all around the player
      scene.add(mesh);
      return { mesh, dress, used: 0 };
    };
    this.batches = fleet.map((car) => ({ car, near: batch(car.near, 48, true), mid: batch(car.far, 90, true), far: batch(car.far, 420, false) }));
    for (let i = 0; i < POOL; i++) {
      // Free to move, but asleep until something runs into it.
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, -500 - i * 9, 0).setGravityScale(0).setLinearDamping(0.35).setAngularDamping(0.8).setSleeping(true));
      const shell = world.createCollider(RAPIER.ColliderDesc.cuboid(0.8, 0.5, 2).setMass(1300).setFriction(0.45).setRestitution(0.08).setCollisionGroups(SOLID_GROUPS), body);
      this.pool.push({ body, shell, cars: null, at: 0, ox: 0, oz: 0, high: 0, half: fleet[0].half });
    }
  }

  /** Those that have been hit and slide. */
  *loose() {
    for (const s of this.pool) if (s.cars && !s.body.isSleeping()) yield s;
  }

  /** Writes back where pushed cars have slid to. */
  follow(): void {
    for (const s of this.pool) {
      if (!s.cars || s.body.isSleeping()) continue;
      const t = s.body.translation(), r = s.body.rotation(), v = s.body.linvel();
      if (Math.hypot(v.x, v.y, v.z) < 0.02) continue;
      this.e.setFromQuaternion(this.q.set(r.x, r.y, r.z, r.w), 'YXZ');
      this.p.set(0, -s.high, 0).applyQuaternion(this.q);
      s.cars.set([t.x + this.p.x - s.ox, t.y + this.p.y, t.z + this.p.z - s.oz, -this.e.y, this.e.x, -this.e.z], s.at);
      this.dirty = true;
    }
  }

  /** Chunks came or went. */
  touch(): void {
    this.dirty = true;
  }

  update(x: number, z: number, chunks: Iterable<{ x: number; z: number; cars: Float32Array }>): void {
    if (!this.dirty && Math.hypot(x - this.at.x, z - this.at.y) < 5) return;
    this.dirty = false;
    this.at.set(x, z);
    for (const b of this.batches) b.near.used = b.mid.used = b.far.used = 0;
    for (const c of chunks)
      for (let i = 0; i < c.cars.length; i += CAR_STRIDE) {
        const [cx, cy, cz, yaw, pitch, roll, dice] = c.cars.subarray(i, i + CAR_STRIDE);
        const wx = c.x + cx, wz = c.z + cz, d = Math.hypot(wx - x, wz - z);
        if (d > this.range.far) continue;
        const set = this.batches[MIX.findIndex((s) => dice < s)] ?? this.batches[0];
        const b = d < this.range.near && set.near.used < set.near.dress.count ? set.near : d < SHADOWS && set.mid.used < set.mid.dress.count ? set.mid : set.far;
        if (b.used >= b.dress.count) continue;
        this.q.setFromEuler(this.e.set(pitch, -yaw, -roll, 'YXZ'));
        b.mesh.setMatrixAt(b.used, this.m.compose(this.p.set(wx, cy, wz), this.q, this.one));
        const other = (dice * 997) % 1, third = (dice * 7919) % 1;
        b.mesh.setColorAt(b.used, PAINTS[Math.floor(other * PAINTS.length)]);
        b.dress.setXYZ(b.used++, third < 0.72 ? 1 : 0, 0.35 + 0.65 * other, 0);
        if (d < REACH) this.near.push({ d, x: wx, y: cy, z: wz, q: this.q.clone(), car: set.car, cars: c.cars, at: i, ox: c.x, oz: c.z });
      }
    for (const { near, mid, far } of this.batches)
      for (const b of [near, mid, far]) {
        b.mesh.count = b.used;
        b.mesh.visible = b.used > 0;
        b.mesh.instanceMatrix.needsUpdate = b.dress.needsUpdate = true;
        b.mesh.instanceColor!.needsUpdate = true;
      }
    this.near.sort((a, b) => a.d - b.d);
    this.near.length = Math.min(this.near.length, POOL);
    const same = (s: Slot) => this.near.findIndex((c) => c.cars === s.cars && c.at === s.at);
    const free: Slot[] = [];
    for (const s of this.pool) {
      const i = s.cars ? same(s) : -1;
      if (i >= 0) this.near.splice(i, 1);
      else free.push(s);
    }
    for (const s of free) {
      const c = this.near.pop();
      if (!c) {
        if (s.cars) {
          s.cars = null;
          s.body.setGravityScale(0, false);
          s.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
          s.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
          s.body.setTranslation({ x: 0, y: -500 - this.pool.indexOf(s) * 9, z: 0 }, false);
          s.body.sleep();
        }
        continue;
      }
      const h = c.car.half.y;
      Object.assign(s, { cars: c.cars, at: c.at, ox: c.ox, oz: c.oz, high: h + 0.02, half: c.car.half });
      this.p.set(0, s.high, 0).applyQuaternion(c.q);
      s.shell.setHalfExtents({ x: c.car.half.x, y: h, z: c.car.half.z });
      s.body.setTranslation({ x: c.x + this.p.x, y: c.y + this.p.y, z: c.z + this.p.z }, false);
      s.body.setRotation(c.q, false);
      s.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
      s.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
      s.body.setGravityScale(1, false);
      s.body.sleep();
    }
    this.near.length = 0;
  }
}
