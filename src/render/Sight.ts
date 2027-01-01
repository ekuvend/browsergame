import * as THREE from 'three';
import { Horizon } from './Horizon';

/** Who needs a thing this frame. Also the render layers, one bit each. */
export const SEEN = 1, SHADE = 2, REAR = 4;
/** Its shadow may fall close to the car, where the sharp map counts. */
export const CLOSE = 8;
/** Shadows longer than this fade into the haze. */
const LONGEST = 220;
/** From the car to the far corner of the sharp map. */
const SHARP = 15 + 27 * 1.42;

/** Lets a camera see what was kept for it alone. */
export const allow = (camera: THREE.Camera, bits: number): void => { camera.layers.mask = SEEN | bits; };

/** What must be drawn this frame: in the picture, in the mirrors, or only for the shadow it throws. */
export class Sight {
  readonly horizon = new Horizon();
  private front = new Float64Array(20);
  private back: Float64Array | null = null;
  private m = new THREE.Matrix4();
  private sun = new THREE.Vector3(0, 1, 0);
  private light = { x: 0, z: 0, half: 0 };
  /** Off = draw everything, to compare. */
  on = true;
  eye = new THREE.Vector3();

  /** Five planes, near one left out: a x + b y + c z + d >= 0 inside. */
  private planes(camera: THREE.PerspectiveCamera, out: Float64Array): void {
    camera.updateMatrixWorld();
    const e = this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
    for (let i = 0; i < 5; i++) {
      const row = i >> 1, s = i & 1 ? -1 : 1;
      const p = [0, 1, 2, 3].map((k) => (i === 4 ? e[k * 4 + 3] - e[k * 4 + 2] : e[k * 4 + 3] + s * e[k * 4 + row]));
      const l = Math.hypot(p[0], p[1], p[2]);
      for (let k = 0; k < 4; k++) out[i * 4 + k] = p[k] / l;
    }
  }

  /** `sun` points to the light, `light` is the middle of the shadow map and half its side. */
  begin(camera: THREE.PerspectiveCamera, rear: THREE.PerspectiveCamera | null, sun: THREE.Vector3, light: { x: number; z: number; half: number }): void {
    this.planes(camera, this.front);
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.sun.copy(sun);
    Object.assign(this.light, light);
    if (rear) this.planes(rear, (this.back ??= new Float64Array(20)));
    else this.back = null;
  }

  private static within(p: Float64Array, x: number, y: number, z: number, r: number, dx = 0, dy = 0, dz = 0): boolean {
    for (let i = 0; i < 20; i += 4) {
      const d = p[i] * x + p[i + 1] * y + p[i + 2] * z + p[i + 3] + r;
      // A thing with its shadow is a long pill: out only when both ends are.
      if (d < 0 && d + p[i] * dx + p[i + 1] * dy + p[i + 2] * dz < 0) return false;
    }
    return true;
  }

  /** A ball of radius `r`; `tall` = how high its top stands over the ground, 0 = throws no shadow. */
  ball(x: number, y: number, z: number, r: number, tall: number): number {
    if (!this.on) return SEEN | SHADE | REAR | CLOSE;
    let bits = 0;
    if (Sight.within(this.front, x, y, z, r + 0.3) && !this.horizon.hides(x - r, z - r, x + r, z + r, y + r)) bits = SEEN;
    if (tall > 0) bits |= this.shades(x, y, z, r, tall);
    if (this.back && Sight.within(this.back, x, y, z, r)) bits |= REAR;
    return bits;
  }

  /** The same for a box. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, shadow: boolean): number {
    if (!this.on) return SEEN | SHADE | REAR;
    const x = (x0 + x1) / 2, y = (y0 + y1) / 2, z = (z0 + z1) / 2, r = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2;
    let bits = 0;
    if (Sight.within(this.front, x, y, z, r + 0.3) && !this.horizon.hides(x0, z0, x1, z1, y1)) bits = SEEN;
    if (shadow) bits |= this.shades(x, y, z, r, y1 - y0);
    if (this.back && Sight.within(this.back, x, y, z, r)) bits |= REAR;
    return bits;
  }

  private shades(x: number, y: number, z: number, r: number, tall: number): number {
    const { sun: s, light: l } = this, k = Math.min(tall / Math.max(s.y, 0.03), LONGEST);
    if (Math.hypot(x - l.x, z - l.z) > l.half * 1.5 + k + r) return 0;
    // Some slack: the wide map is kept for a few frames while the head turns.
    if (!Sight.within(this.front, x, y, z, r + 6, -s.x * k, -s.y * k, -s.z * k)) return 0;
    return Math.hypot(x - l.x, z - l.z) < SHARP + k + r ? SHADE | CLOSE : SHADE;
  }

  /** Shows an object to those who need it. */
  static show(o: THREE.Object3D, bits: number): void {
    o.visible = bits !== 0;
    o.layers.mask = bits & (SEEN | SHADE | REAR);
  }
}
