import * as THREE from 'three';
import { MOVER, MOVER_VERT } from './passes';

const ROOM = 140;

/** Boxes around things that move by themselves, now and one frame ago. */
export class Movers {
  readonly mesh: THREE.InstancedMesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  private back: THREE.InstancedBufferAttribute[];
  private last = new WeakMap<object, { m: THREE.Matrix4; frame: number }>();
  private frame = 0;
  private used = 0;
  private box = new THREE.Matrix4();
  private d = new THREE.Matrix4();

  constructor(uniforms: Record<string, THREE.IUniform>) {
    const g = new THREE.BoxGeometry(1, 1, 1);
    this.back = [0, 1, 2].map((i) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(ROOM * 4), 4).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(`back${i}`, a);
      return a;
    });
    // Back faces, so a box around the eye still covers the picture.
    const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: MOVER_VERT, fragmentShader: MOVER, uniforms, side: THREE.BackSide, depthTest: false, depthWrite: false, toneMapped: false });
    this.mesh = new THREE.InstancedMesh(g, m, ROOM);
    this.mesh.frustumCulled = false;
  }

  begin(): void {
    this.frame++;
    this.used = 0;
  }

  /** `key` stands for the thing, `pose` is where it is, the box is given in its own frame. */
  add(key: object, pose: THREE.Matrix4, half: THREE.Vector3, middle: THREE.Vector3): void {
    const was = this.last.get(key);
    if (was && was.frame === this.frame - 1 && this.used < ROOM) {
      const i = this.used++;
      this.box.makeScale(half.x * 2, half.y * 2, half.z * 2).setPosition(middle).premultiply(pose);
      this.mesh.setMatrixAt(i, this.box);
      const e = this.d.copy(pose).invert().premultiply(was.m).elements;
      this.back.forEach((a, r) => a.setXYZW(i, e[r], e[r + 4], e[r + 8], e[r + 12]));
    }
    if (was) {
      was.m.copy(pose);
      was.frame = this.frame;
    } else this.last.set(key, { m: pose.clone(), frame: this.frame });
  }

  end(): void {
    this.mesh.count = this.used;
    this.mesh.visible = this.used > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const a of this.back) a.needsUpdate = true;
  }
}
