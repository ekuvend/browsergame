import * as THREE from 'three';
import { personMaterials, type PersonModel } from '../assets/people';
import type { NightLights } from '../render/NightLights';
import type { People } from './People';

const NEAR = 10, FAR = 24;
/** Past this the light copy will do, m. */
const CLOSE = 26;

interface Batch { mesh: THREE.InstancedMesh; gait: THREE.InstancedBufferAttribute; cloth: THREE.InstancedBufferAttribute; used: number }

/** Dyes that go with most clothes; close to white keeps the maker's colours. */
const DYES: [number, number, number][] = [[1, 1, 1], [0.92, 0.94, 1], [0.55, 0.6, 0.75], [0.8, 0.55, 0.5], [0.55, 0.68, 0.52], [0.5, 0.48, 0.5], [0.95, 0.82, 0.62], [0.7, 0.75, 0.78]];

/** Draws the people: every figure of the pack in a detailed and a light batch. */
export class PeopleView {
  private sets: { near: Batch; far: Batch; height: number }[];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();

  constructor(private people: People, models: PersonModel[], night: NightLights, private scene: THREE.Scene) {
    this.sets = models.map((model) => {
      const { material, depth } = personMaterials(model.map, night);
      const batch = (g: THREE.BufferGeometry, size: number): Batch => {
        const gait = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4), cloth = new THREE.InstancedBufferAttribute(new Float32Array(size * 3), 3);
        g.setAttribute('gait', gait);
        g.setAttribute('cloth', cloth);
        const mesh = new THREE.InstancedMesh(g, material, size);
        mesh.customDepthMaterial = depth;
        mesh.count = 0;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        scene.add(mesh);
        return { mesh, gait, cloth, used: 0 };
      };
      return { near: batch(model.near, NEAR), far: batch(model.far, FAR), height: model.height };
    });
  }

  dispose(): void {
    for (const s of this.sets) for (const b of [s.near, s.far]) {
      this.scene.remove(b.mesh);
      b.mesh.geometry.dispose();
      (b.mesh.material as THREE.Material).dispose();
      b.mesh.dispose();
    }
  }

  update(eye: THREE.Vector3): void {
    for (const s of this.sets) s.near.used = s.far.used = 0;
    for (const w of this.people.walkers) {
      const set = this.sets[Math.floor(w.dice * this.sets.length)], other = (w.dice * 997) % 1, third = (w.dice * 7919) % 1;
      const b = Math.hypot(w.x - eye.x, w.z - eye.z) < CLOSE && set.near.used < NEAR ? set.near : set.far;
      if (b.used >= b.gait.count) continue;
      const h = set.height * (0.95 + 0.09 * other);
      this.q.setFromAxisAngle(this.up, Math.PI - w.yaw);
      b.mesh.setMatrixAt(b.used, this.m.compose(this.p.set(w.x, w.y, w.z), this.q, this.s.set(h * (0.96 + 0.1 * third), h, h * (0.96 + 0.1 * third))));
      const swing = w.speed < 0.25 ? w.speed * 2 : Math.min(1.75, 0.55 + w.speed * 0.33);
      b.gait.setXYZW(b.used, w.phase, swing, w.fallen, w.dice);
      b.cloth.setXYZ(b.used++, ...DYES[Math.floor(other * DYES.length)]);
    }
    for (const s of this.sets) for (const b of [s.near, s.far]) {
      b.mesh.count = b.used;
      b.mesh.visible = b.used > 0;
      b.mesh.instanceMatrix.needsUpdate = b.gait.needsUpdate = b.cloth.needsUpdate = true;
    }
  }
}
