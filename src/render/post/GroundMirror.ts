import * as THREE from 'three';

/**
 * The scene as level ground mirrors it: drawn once more with the camera flipped
 * below the road. True for the plane under the car, so wet streets and lake ice
 * show what stands outside the picture as well.
 */
export class GroundMirror {
  readonly target: THREE.WebGLRenderTarget;
  /** Plane in world space: normal and distance. */
  readonly plane = { value: new THREE.Vector4(0, 1, 0, 0) };
  readonly viewProj = { value: new THREE.Matrix4() };
  readonly on = { value: 0 };
  /** Things that must not be in it, such as falling snow. */
  hidden: THREE.Object3D[] = [];
  private camera = new THREE.PerspectiveCamera();
  private clip = new THREE.Vector4();
  private q = new THREE.Vector4();
  private flip = new THREE.Matrix4();
  private p = new THREE.Plane();
  private frame = 0;

  constructor(private share: number, private every: number, private far: number) {
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: true });
  }

  setSize(w: number, h: number): void {
    this.target.setSize(Math.max(2, Math.round(w * this.share)), Math.max(2, Math.round(h * this.share)));
  }

  /** `wanted` 0 switches it off where nothing shines. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, view: THREE.PerspectiveCamera, normal: THREE.Vector3, point: THREE.Vector3, wanted: boolean): void {
    const above = this.p.setFromNormalAndCoplanarPoint(normal, point).distanceToPoint(view.position);
    if (!wanted || above < 0.05) {
      this.on.value = 0;
      return;
    }
    if (this.on.value && this.frame++ % this.every) return;
    this.on.value = 1;
    this.plane.value.set(normal.x, normal.y, normal.z, this.p.constant);
    const { x, y, z } = normal, k = this.p.constant, c = this.camera;
    // Flip at the plane. The picture comes out upside down and mirrored; flipping the camera's x
    // back keeps the winding of the faces.
    this.flip.set(1 - 2 * x * x, -2 * x * y, -2 * x * z, -2 * x * k, -2 * x * y, 1 - 2 * y * y, -2 * y * z, -2 * y * k, -2 * x * z, -2 * y * z, 1 - 2 * z * z, -2 * z * k, 0, 0, 0, 1);
    c.matrixAutoUpdate = false;
    c.matrixWorld.multiplyMatrices(this.flip, view.matrixWorld);
    c.matrixWorld.elements.forEach((_, i, e) => { if (i < 4) e[i] = -e[i]; });
    c.matrix.copy(c.matrixWorld);
    c.matrixWorldAutoUpdate = false;
    c.matrixWorldInverse.copy(c.matrixWorld).invert();
    c.fov = view.fov;
    c.aspect = view.aspect;
    c.near = view.near;
    c.far = this.far;
    c.updateProjectionMatrix();
    // Near plane = the ground, so nothing below it is drawn.
    this.clip.set(x, y, z, k + 0.03).applyMatrix4(this.flip.copy(c.matrixWorld).transpose());
    const e = c.projectionMatrix.elements, q = this.q;
    q.set((Math.sign(this.clip.x) + e[8]) / e[0], (Math.sign(this.clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    this.clip.multiplyScalar(2 / this.clip.dot(q));
    e[2] = this.clip.x;
    e[6] = this.clip.y;
    e[10] = this.clip.z + 1;
    e[14] = this.clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    this.viewProj.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);

    const auto = renderer.shadowMap.autoUpdate, seen = this.hidden.map((o) => o.visible);
    renderer.shadowMap.autoUpdate = false;
    this.hidden.forEach((o) => (o.visible = false));
    renderer.setRenderTarget(this.target);
    renderer.render(scene, c);
    renderer.setRenderTarget(null);
    this.hidden.forEach((o, i) => (o.visible = seen[i]));
    renderer.shadowMap.autoUpdate = auto;
  }
}
