import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { System } from '../engine/Loop';
import { WHEEL_RAY } from '../physics/PhysicsWorld';
import type { Vehicle } from '../vehicle/Vehicle';

const VIEWS = [
  { distance: 5.6, height: 1.75, look: 0.75 },
  { distance: 8.5, height: 3.0, look: 0.8 },
  { distance: -1, height: 0, look: 0 }, // driver's seat
  { distance: -2, height: 1.02, look: 0.85 }, // bonnet
];

const clamp = (v: number, m: number) => THREE.MathUtils.clamp(v, -m, m);

/** Third-person camera. It follows where the car is going more than where it
 *  points, so a drift shows the side of the car. */
export class ChaseCamera implements System {
  private view = 0;
  private yaw = 0;
  private height = 0;
  private pos = new THREE.Vector3();
  private rot = new THREE.Quaternion();
  private dir = new THREE.Vector3();
  private target = new THREE.Vector3();
  private lastV = new THREE.Vector3();
  private head = new THREE.Vector3();
  private back = new THREE.Quaternion();
  private turn = new THREE.Euler();
  private look = 0;
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });

  constructor(readonly camera: THREE.PerspectiveCamera, private vehicle: Vehicle, private world: RAPIER.World, private eye: THREE.Vector3) {}

  get inside(): boolean {
    return VIEWS[this.view].distance === -1;
  }

  next(): void {
    this.view = (this.view + 1) % VIEWS.length;
  }

  /** Jump behind the car with no smoothing. */
  snap(): void {
    this.yaw = this.vehicle.heading;
    this.height = this.vehicle.position.y;
  }

  update(dt: number, alpha: number): void {
    const v = this.vehicle, view = VIEWS[this.view];
    v.pose(alpha, this.pos, this.rot);
    const speed = Math.abs(v.speed);
    const cam = this.camera;
    cam.fov += ((this.inside ? 68 : THREE.MathUtils.clamp(52 + speed * 0.5, 52, 74)) - cam.fov) * Math.min(1, dt * 3);
    cam.updateProjectionMatrix();

    if (view.distance < 0) {
      if (this.inside) {
        // The head leans against the push and looks into the slide.
        const v2 = v.body.linvel(), k = Math.min(1, dt * 5);
        this.dir.set(v2.x - this.lastV.x, v2.y - this.lastV.y, v2.z - this.lastV.z).divideScalar(Math.max(dt, 1e-3)).applyQuaternion(this.back.copy(this.rot).invert());
        this.lastV.set(v2.x, v2.y, v2.z);
        this.head.lerp(this.target.set(clamp(-this.dir.x, 8) * 0.006, clamp(-this.dir.y, 12) * 0.002, clamp(-this.dir.z, 8) * 0.007), k);
        this.look += (THREE.MathUtils.clamp(v.speed > 3 ? v.slipAngle * 0.6 + v.wheels[0].steer * 0.25 : 0, -0.7, 0.7) - this.look) * k;
        cam.position.copy(this.eye).add(this.head).applyQuaternion(this.rot).add(this.pos);
        cam.quaternion.copy(this.rot).multiply(this.back.setFromEuler(this.turn.set(-0.07, -this.look, 0, 'YXZ')));
      } else {
        cam.position.set(0, view.height - v.spec.comHeight, -0.62).applyQuaternion(this.rot).add(this.pos);
        cam.quaternion.copy(this.rot);
      }
      this.snap();
      return;
    }
    const heading = v.heading;
    const wanted = v.speed > 3 ? heading + THREE.MathUtils.clamp(v.slipAngle, -0.9, 0.9) * 0.55 : heading;
    let d = (wanted - this.yaw) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    this.yaw += d * (1 - Math.exp(-dt * 5.5));
    this.height += (this.pos.y - this.height) * (1 - Math.exp(-dt * 9));

    this.target.set(this.pos.x, this.height + view.look, this.pos.z);
    this.dir.set(-Math.sin(this.yaw) * view.distance, view.height - view.look + 0.35, Math.cos(this.yaw) * view.distance);
    const len = this.dir.length();
    this.dir.divideScalar(len);
    // Pull in when a wall or slope is in the way.
    this.ray.origin = this.target;
    this.ray.dir = this.dir;
    const hit = this.world.castRay(this.ray, len + 0.3, true, undefined, WHEEL_RAY);
    const dist = hit ? Math.max(hit.timeOfImpact - 0.3, 1.2) : len;
    cam.position.copy(this.target).addScaledVector(this.dir, dist);
    cam.lookAt(this.target);
  }
}
