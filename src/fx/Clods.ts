import * as THREE from 'three';
import type { NightLights } from '../render/NightLights';
import type { Vehicle } from '../vehicle/Vehicle';
import { screenZ } from '../vehicle/Windscreen';

const MAX = 220;

/** Lumps of packed snow: torn up by the tyres, or thrown over the bonnet by the nose. */
export class Clods {
  readonly mesh: THREE.InstancedMesh;
  /** A lump met the windscreen, model frame. */
  onScreen: (x: number, y: number, size: number) => void = () => {};
  private at = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  /** age, size, tumble */
  private info = new Float32Array(MAX * 3);
  private next = 0;
  private debt = [0, 0, 0, 0, 0];
  private p = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private back = new THREE.Quaternion();
  private m = new THREE.Matrix4();
  private s = new THREE.Vector3();
  private axis = new THREE.Vector3(0.5, 0.3, 0.8).normalize();

  constructor(private vehicle: Vehicle, night: NightLights, private ground: (x: number, z: number) => number) {
    const g = new THREE.IcosahedronGeometry(1, 1), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)], k = 0.8 + 0.3 * Math.sin(x * 5 + y * 9) * Math.sin(z * 7 + 1);
      p.setXYZ(i, x * k, y * k * 0.75, z * k);
    }
    g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ color: 0xdfe6ee, roughness: 1, flatShading: true });
    m.onBeforeCompile = (s) => night.patch(s);
    this.mesh = new THREE.InstancedMesh(g, m, MAX);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.info.fill(99);
  }

  private throw(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void {
    const n = this.next;
    this.next = (n + 1) % MAX;
    this.at.set([x, y, z], n * 3);
    this.vel.set([vx, vy, vz], n * 3);
    this.info.set([0, size, Math.random() * 6], n * 3);
  }

  /** A plate of snow bursts: `volume` m3, moving with vx, vy, vz. */
  burst(at: THREE.Vector3, go: THREE.Vector3, volume: number): void {
    const n = Math.min(34, 8 + Math.round(volume * 4500)), r = () => Math.random() - 0.5, hard = Math.min(3, 1 + Math.abs(go.y) * 0.4);
    for (let i = 0; i < n; i++)
      this.throw(at.x + r() * 0.4, at.y + 0.04 + Math.random() * 0.05, at.z + r() * 0.4, go.x * (0.55 + 0.4 * Math.random()) + r() * hard, Math.random() * hard * 0.7, go.z * (0.55 + 0.4 * Math.random()) + r() * hard, 0.014 + Math.random() ** 2 * 0.06);
  }

  update(dt: number): void {
    const v = this.vehicle, lv = v.body.linvel(), r = () => Math.random() - 0.5, fx = Math.sin(v.heading), fz = -Math.cos(v.heading);
    v.wheels.forEach((w, i) => {
      const soft = w.surface.name === 'loose snow' ? 1 : w.surface.name === 'packed snow' ? 0.35 : 0;
      if (!w.grounded || w.slipSpeed < 2.5) return;
      this.debt[i] += soft * Math.min(1, (w.slipSpeed - 2.5) / 7) * 34 * dt;
      // The tread throws opposite to the way it slips.
      const spin = w.spin * v.spec.wheel.radius - v.speed;
      for (; this.debt[i] >= 1; this.debt[i]--) {
        const k = -Math.sign(spin) * Math.min(Math.abs(spin), 14) * (0.25 + Math.random() * 0.35);
        this.throw(w.contact.x + r() * 0.2, w.contact.y + 0.08, w.contact.z + r() * 0.2, lv.x * 0.7 + fx * k + r() * 2.4, 1 + Math.random() * 3.2, lv.z * 0.7 + fz * k + r() * 2.4, 0.012 + Math.random() ** 3 * 0.05);
      }
    });
    const push = v.snow?.shoved ?? 0;
    if (push > 0.05 && v.speed > 2.5)
      for (this.debt[4] += Math.min(push, 1) * 110 * dt; this.debt[4] >= 1; this.debt[4]--) {
        const a = v.snow!.shovedAt, k = 0.55 + Math.random() * 0.4;
        this.throw(a.x + r() * 1.3, a.y + 0.45, a.z + r() * 1.3, lv.x * k + r() * 1.5, 1.8 + Math.random() * (1.5 + v.speed * 0.22), lv.z * k + r() * 1.5, 0.015 + Math.random() ** 2 * 0.055);
      }
    this.back.copy(v.rotation).invert();
    const { screen, axleRear, axleFront, comHeight } = v.spec, mid = (axleRear - axleFront) / 2;
    let n = 0;
    for (let i = 0; i < MAX; i++) {
      const o = i * 3, size = this.info[o + 1];
      if (this.info[o] > 2.6) continue;
      this.info[o] += dt;
      this.vel[o + 1] -= 9.8 * dt;
      const drag = 1 - 0.5 * dt;
      for (let k = 0; k < 3; k++) this.at[o + k] += (this.vel[o + k] *= drag) * dt;
      const x = this.at[o], z = this.at[o + 2], floor = this.ground(x, z) + size * 0.5;
      if (this.at[o + 1] < floor) {
        this.at[o + 1] = floor;
        this.vel[o + 1] *= -0.2;
        this.vel[o] *= 0.55;
        this.vel[o + 2] *= 0.55;
      }
      // Into the car: the glass keeps it, the rest just stops it.
      this.p.set(x, this.at[o + 1], z).sub(v.position).applyQuaternion(this.back);
      const mx = this.p.x, my = this.p.y + comHeight, mz = this.p.z - mid;
      if (Math.abs(mx) < 0.64 && my > screen.bottom && my < screen.top && mz > screenZ(screen.fit, mx, my) && mz < 0.6) {
        this.onScreen(mx, my, size * 1.5);
        this.info[o] = 99;
        continue;
      }
      if (Math.abs(mx) < 0.8 && Math.abs(mz) < 2.1 && my > 0.3 && my < 0.8) {
        this.info[o] = 99;
        continue;
      }
      const shrink = size * Math.min(1, (2.6 - this.info[o]) * 3), spin = Math.hypot(this.vel[o], this.vel[o + 2]);
      this.info[o + 2] += spin * dt * 3;
      this.mesh.setMatrixAt(n++, this.m.compose(this.p.set(x, this.at[o + 1], z), this.q.setFromAxisAngle(this.axis, this.info[o + 2]), this.s.setScalar(shrink)));
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
