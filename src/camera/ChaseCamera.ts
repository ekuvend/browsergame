import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { System } from '../engine/Loop';
import { WHEEL_RAY } from '../physics/PhysicsWorld';
import type { Vehicle } from '../vehicle/Vehicle';

const VIEWS = [
  { distance: 5.6, height: 1.75, look: 0.75 },
  { distance: 8.5, height: 3.0, look: 0.8 },
  { distance: -0.1, height: 0.95, look: 0.85 }, // bonnet
];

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
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });

  constructor(readonly camera: THREE.PerspectiveCamera, private vehicle: Vehicle, private world: RAPIER.World) {}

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
    cam.fov += (THREE.MathUtils.clamp(58 + speed * 0.45, 58, 76) - cam.fov) * Math.min(1, dt * 3);
    cam.updateProjectionMatrix();

    if (view.distance < 0) {
      cam.position.set(0, view.height - v.spec.comHeight, -0.45).applyQuaternion(this.rot).add(this.pos);
      cam.quaternion.copy(this.rot);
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
