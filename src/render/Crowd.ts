import * as THREE from 'three';
import { CLOSE, REAR, SEEN, SHADE, type Sight } from './Sight';

/**
 * Many copies of one model, of which only those that matter this frame go to the
 * graphics card: first those in the picture, then those that only throw a shadow
 * into it, last those that only the mirrors show.
 */
export class Crowd {
  used = 0;
  private stock: { to: THREE.InstancedBufferAttribute; from: Float32Array }[];
  private order: Int32Array;
  private next: Int32Array;
  /** How many the picture, the sharp shadow map, the wide one and the mirrors take. */
  private count = [0, 0, 0, 0];
  private stale = true;
  private bits: Uint8Array;

  /** `radius` and `middle` (height of the centre) of one copy at size 1, metres. */
  constructor(readonly mesh: THREE.InstancedMesh, more: THREE.InstancedBufferAttribute[], private radius: number, private middle: number, private tall = middle * 2, private casts: 'both' | 'sharp' | 'wide' = 'both') {
    const size = mesh.instanceMatrix.count;
    this.stock = [mesh.instanceMatrix, ...(mesh.instanceColor ? [mesh.instanceColor] : []), ...more].map((to) => ({ to, from: new Float32Array(size * to.itemSize) }));
    for (const { to } of this.stock) to.setUsage(THREE.DynamicDrawUsage);
    this.order = new Int32Array(size);
    this.next = new Int32Array(size);
    this.bits = new Uint8Array(size);
    this.hide();
    mesh.frustumCulled = false;
    mesh.onBeforeRender = (_r, _s, camera) => { mesh.count = this.count[camera.layers.mask & REAR ? 3 : 0]; };
    mesh.onBeforeShadow = (_r, _o, _c, light) => {
      const sharp = (light as THREE.OrthographicCamera).right < 60;
      mesh.count = casts === (sharp ? 'wide' : 'sharp') ? 0 : this.count[sharp ? 1 : 2];
    };
  }

  /** Stands in for a detailed crowd in the wide shadow map, where nobody can tell. Give it the same copies. */
  static shadowOf(model: THREE.BufferGeometry, of: Crowd, scene: THREE.Scene): Crowd {
    const mesh = new THREE.InstancedMesh(model, new THREE.MeshBasicMaterial(), of.room);
    mesh.castShadow = true;
    scene.add(mesh);
    return new Crowd(mesh, [], of.radius, of.middle, of.tall, 'wide');
  }

  private hide(): void {
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  get room(): number {
    return this.order.length;
  }

  get full(): boolean {
    return this.used >= this.room;
  }

  clear(): void {
    this.used = 0;
    this.stale = true;
  }

  /** Adds a copy. Returns its number, for `set`. */
  add(pose: THREE.Matrix4): number {
    pose.toArray(this.stock[0].from, this.used * 16);
    return this.used++;
  }

  /** Values of one extra attribute: 1 = the colour if there is one, then the others. */
  set(attribute: number, copy: number, ...values: number[]): void {
    const s = this.stock[attribute];
    s.from.set(values, copy * s.to.itemSize);
  }

  cull(sight: Sight, shadow = this.mesh.castShadow): void {
    const pose = this.stock[0].from, { next, order, bits } = this, before = this.count[3];
    for (let i = 0; i < this.used; i++) {
      const o = i * 16, up = pose[o + 5], size = Math.max(Math.hypot(pose[o], pose[o + 1], pose[o + 2]), Math.hypot(pose[o + 4], up, pose[o + 6]));
      bits[i] = sight.ball(pose[o + 12] + pose[o + 4] * this.middle, pose[o + 13] + up * this.middle, pose[o + 14] + pose[o + 6] * this.middle, this.radius * size, shadow ? this.tall * size : 0);
      if (this.casts === 'wide') bits[i] &= SHADE | CLOSE;
    }
    let n = 0;
    for (let i = 0; i < this.used; i++) if (bits[i] & SEEN) next[n++] = i;
    this.count[0] = n;
    for (let i = 0; i < this.used; i++) if ((bits[i] & (SEEN | CLOSE)) === CLOSE) next[n++] = i;
    this.count[1] = n;
    for (let i = 0; i < this.used; i++) if ((bits[i] & (SEEN | SHADE | CLOSE)) === SHADE) next[n++] = i;
    this.count[2] = n;
    for (let i = 0; i < this.used; i++) if (bits[i] === REAR) next[n++] = i;
    this.count[3] = n;
    Object.assign(this.mesh, { visible: n > 0, count: n });
    this.mesh.layers.mask = (this.count[0] ? SEEN : 0) | SHADE | (this.casts === 'wide' ? 0 : REAR);
    let same = !this.stale && n === before;
    for (let i = 0; same && i < n; i++) same = next[i] === order[i];
    if (same || !n) return;
    this.stale = false;
    this.next = order;
    this.order = next;
    for (const { to, from } of this.stock) {
      const k = to.itemSize, a = to.array;
      for (let i = 0; i < n; i++) for (let q = 0, s = next[i] * k, d = i * k; q < k; q++) a[d + q] = from[s + q];
      to.clearUpdateRanges();
      to.addUpdateRange(0, n * k);
      to.needsUpdate = true;
    }
  }
}
