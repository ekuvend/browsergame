import * as THREE from 'three';
import { dogMaterials, type DogModel } from '../assets/dog';
import { Crowd } from '../render/Crowd';
import type { NightLights } from '../render/NightLights';
import type { Sight } from '../render/Sight';
import type { Dogs } from './Dogs';

const NEAR = 6, FAR = 14, CLOSE = 22, BITS = 8;

/** Draws the dogs and their leashes. */
export class DogView {
  private near: Crowd;
  private far: Crowd;
  private leash: THREE.LineSegments;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();

  constructor(private dogs: Dogs, model: DogModel, night: NightLights, scene: THREE.Scene) {
    const { material, depth } = dogMaterials(night);
    const batch = (g: THREE.BufferGeometry, size: number) => {
      const gait = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4), coat = new THREE.InstancedBufferAttribute(new Float32Array(size), 1);
      g.setAttribute('gait', gait);
      g.setAttribute('coat', coat);
      const mesh = new THREE.InstancedMesh(g, material, size);
      mesh.customDepthMaterial = depth;
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
      return new Crowd(mesh, [gait, coat], 0.85, 0.4, 0.9);
    };
    this.near = batch(model.near, NEAR);
    this.far = batch(model.far, FAR);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((NEAR + FAR) * BITS * 6), 3).setUsage(THREE.DynamicDrawUsage));
    this.leash = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x0c0a0a }));
    this.leash.frustumCulled = false;
    scene.add(this.leash);
  }

  update(eye: THREE.Vector3): void {
    this.near.clear();
    this.far.clear();
    const line = this.leash.geometry.getAttribute('position') as THREE.BufferAttribute;
    let n = 0;
    for (const d of this.dogs.list) {
      const away = Math.hypot(d.x - eye.x, d.z - eye.z), b = away < CLOSE && !this.near.full ? this.near : this.far;
      if (b.full) continue;
      const { dice, x: ox, y: oy, z: oz, yaw } = d.owner, size = 0.62 + 0.45 * ((dice * 2713) % 1), stout = size * (0.94 + 0.2 * ((dice * 5231) % 1));
      this.q.setFromAxisAngle(this.up, Math.PI - d.yaw);
      const copy = b.add(this.m.compose(this.p.set(d.x, d.y, d.z), this.q, this.s.set(stout, size, size)));
      b.set(1, copy, d.phase, Math.min(1.5, d.speed < 0.25 ? d.speed * 2 : 0.45 + d.speed * 0.38), d.sniff, d.wag);
      b.set(2, copy, (dice * 8761) % 1);
      if (away > 35) continue;
      // From the hand on the dog's side to the collar, hanging a little.
      const hx = ox + Math.cos(yaw) * d.side * 0.24 + Math.sin(yaw) * 0.08, hz = oz + Math.sin(yaw) * d.side * 0.24 - Math.cos(yaw) * 0.08, hy = oy + 0.82;
      const reach = (0.3 + 0.16 * d.sniff) * size, cx = d.x + Math.sin(d.yaw) * reach, cz = d.z - Math.cos(d.yaw) * reach, cy = d.y + (0.64 - 0.33 * d.sniff) * size;
      const sag = Math.max(0, 1.75 - Math.hypot(hx - cx, hy - cy, hz - cz)) * 0.3;
      const at = (t: number) => line.setXYZ(n++, hx + (cx - hx) * t, hy + (cy - hy) * t - sag * 4 * t * (1 - t), hz + (cz - hz) * t);
      for (let i = 0; i < BITS; i++) {
        at(i / BITS);
        at((i + 1) / BITS);
      }
    }
    this.leash.geometry.setDrawRange(0, n);
    this.leash.visible = n > 0;
    line.needsUpdate = true;
  }

  cull(sight: Sight): void {
    this.near.cull(sight);
    this.far.cull(sight);
  }
}
