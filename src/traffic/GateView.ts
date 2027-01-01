import * as THREE from 'three';
import type { PropAsset } from '../assets/props';
import type { Crossing, Trains } from './Trains';

const MOST = 24, RANGE = 320;

/** One side of a crossing, as the drivers who come from there see it. */
interface Side { c: Crossing; x: number; z: number; /** way they drive */ ux: number; uz: number; long: number; broken: { at: THREE.Vector3; go: THREE.Vector3; turn: number; tilt: number } | null }

/** Warning lights and arms at the level crossings. An arm that a car drives through breaks off. */
export class GateView {
  private posts: THREE.InstancedMesh;
  private arms: THREE.InstancedMesh;
  private sides: Side[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  private size = new THREE.Vector3();
  private lit = new THREE.Color();

  constructor(private trains: Trains, post: PropAsset, arm: PropAsset, scene: THREE.Scene, private ground: (x: number, z: number) => number) {
    const make = ({ geometry, material }: PropAsset) => {
      const mesh = new THREE.InstancedMesh(geometry, material, MOST);
      mesh.setColorAt(0, this.lit);
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      scene.add(mesh);
      return mesh;
    };
    this.posts = make(post);
    this.arms = make(arm);
  }

  /** Posts stand right of the street, in front of the first rail. */
  lay(): void {
    this.sides = this.trains.crossings.flatMap((c) => (c.oneway ? [1] : [1, -1]).map((way): Side => {
      const ux = c.ux * way, uz = c.uz * way, back = c.half + 3.4, out = c.width / 2 + 0.9;
      // Right of the way they drive.
      return { c, ux, uz, x: c.x - ux * back - uz * out, z: c.z - uz * back + ux * out, long: c.street ? (c.oneway ? c.width + 0.8 : c.width / 2 + 0.6) : 0, broken: null };
    }));
  }

  /** `car` = the player's box on the ground. Calls `snap` when an arm gives way. */
  update(dt: number, eye: THREE.Vector3, car: { x: number; z: number; yaw: number; half: number; wide: number; speed: number; vx: number; vz: number }, snap: () => void): void {
    let n = 0, k = 0;
    for (const s of this.sides) {
      const d = Math.hypot(s.x - eye.x, s.z - eye.z), y = d < RANGE ? this.ground(s.x, s.z) : NaN;
      if (Number.isNaN(y) || n >= MOST) {
        s.broken = null;
        continue;
      }
      // The model looks along +z, at the drivers; its arm reaches to the left of them.
      const yaw = Math.atan2(-s.ux, -s.uz), { c } = s;
      this.lit.setScalar(c.closed ? 1 : 0);
      this.posts.setMatrixAt(n, this.m.compose(this.p.set(s.x, y, s.z), this.q.setFromEuler(this.e.set(0, yaw, 0)), this.one));
      this.posts.setColorAt(n++, this.lit);
      if (!s.long) continue;
      const lift = (1 - c.arm * c.arm * (3 - 2 * c.arm)) * 1.45;
      if (!s.broken && lift < 0.35 && Math.abs(car.speed) > 1 && this.touches(s, car)) {
        s.broken = { at: new THREE.Vector3(s.x, y + 0.95, s.z), go: new THREE.Vector3(car.vx * 0.7, 1.5 + Math.abs(car.speed) * 0.12, car.vz * 0.7), turn: 0, tilt: 0 };
        snap();
      }
      if (s.broken) this.fall(s.broken, dt);
      const b = s.broken;
      this.q.setFromEuler(this.e.set(0, yaw + (b?.turn ?? 0), b ? b.tilt : -lift, 'YXZ'));
      this.arms.setMatrixAt(k, this.m.compose(b ? b.at : this.p.set(s.x - s.ux * 0.22, y + 0.95, s.z - s.uz * 0.22), this.q, this.size.set(s.long, 1, 1)));
      this.arms.setColorAt(k++, this.lit);
    }
    for (const [mesh, count] of [[this.posts, n], [this.arms, k]] as const) {
      mesh.count = count;
      mesh.visible = count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private fall(b: NonNullable<Side['broken']>, dt: number): void {
    const floor = this.ground(b.at.x, b.at.z) + 0.12;
    if (b.at.y <= floor && b.go.y <= 0) {
      b.at.y = floor;
      b.go.set(0, 0, 0);
      b.tilt = 0;
      return;
    }
    b.go.y -= 9.81 * dt;
    b.at.addScaledVector(b.go, dt);
    b.turn += dt * 2.2;
    b.tilt = Math.sin(b.turn * 2) * 0.25;
  }

  /** The car's box over the line of the lowered arm. */
  private touches(s: Side, car: { x: number; z: number; yaw: number; half: number; wide: number }): boolean {
    const fx = Math.sin(car.yaw), fz = -Math.cos(car.yaw);
    for (let a = 0.6; a < s.long; a += 0.4) {
      // To the left of the drivers: (uz, -ux).
      const dx = s.x + s.uz * a - car.x, dz = s.z - s.ux * a - car.z;
      if (Math.abs(dx * fx + dz * fz) < car.half && Math.abs(dx * -fz + dz * fx) < car.wide) return true;
    }
    return false;
  }
}
