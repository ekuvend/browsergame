import * as THREE from 'three';
import { BAGS, bagGeometry } from '../assets/bag';
import { personMaterials, type PersonModel } from '../assets/people';
import { Crowd } from '../render/Crowd';
import type { Sight } from '../render/Sight';
import type { NightLights } from '../render/NightLights';
import { hasDog } from './Dogs';
import type { People } from './People';

const NEAR = 10, FAR = 24;
/** Past this the light copy will do, m. */
const CLOSE = 26;
/** Bags drawn at once, and the share of people who carry one. */
const CARRIED = 16, SHOPPERS = 0.24;

/** Dyes that go with most clothes; close to white keeps the maker's colours. */
const DYES: [number, number, number][] = [[1, 1, 1], [0.92, 0.94, 1], [0.55, 0.6, 0.75], [0.8, 0.55, 0.5], [0.55, 0.68, 0.52], [0.5, 0.48, 0.5], [0.95, 0.82, 0.62], [0.7, 0.75, 0.78]];

/** Draws the people: every figure of the pack in a detailed and a light batch. */
export class PeopleView {
  private sets: { near: Crowd; far: Crowd; height: number }[];
  private bags: Crowd;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();

  constructor(private people: People, models: PersonModel[], night: NightLights, private scene: THREE.Scene) {
    const cloth = new THREE.MeshStandardMaterial({ roughness: 0.55 });
    cloth.onBeforeCompile = (s) => night.patch(s);
    const bag = new THREE.InstancedMesh(bagGeometry(), cloth, CARRIED);
    bag.setColorAt(0, BAGS[0]);
    bag.castShadow = bag.receiveShadow = true;
    scene.add(bag);
    this.bags = new Crowd(bag, [], 0.5, 0, 0.3);
    this.sets = models.map((model) => {
      const { material, depth } = personMaterials(model.map, night);
      const batch = (g: THREE.BufferGeometry, size: number): Crowd => {
        const gait = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4), cloth = new THREE.InstancedBufferAttribute(new Float32Array(size * 3), 3);
        g.setAttribute('gait', gait);
        g.setAttribute('cloth', cloth);
        const mesh = new THREE.InstancedMesh(g, material, size);
        mesh.customDepthMaterial = depth;
        mesh.castShadow = mesh.receiveShadow = true;
        scene.add(mesh);
        // The models are one unit tall.
        return new Crowd(mesh, [gait, cloth], 0.66, 0.5, 1.05);
      };
      return { near: batch(model.near, NEAR), far: batch(model.far, FAR), height: model.height };
    });
  }

  dispose(): void {
    this.scene.remove(this.bags.mesh);
    this.bags.mesh.geometry.dispose();
    (this.bags.mesh.material as THREE.Material).dispose();
    this.bags.mesh.dispose();
    for (const s of this.sets) for (const b of [s.near, s.far]) {
      this.scene.remove(b.mesh);
      b.mesh.geometry.dispose();
      (b.mesh.material as THREE.Material).dispose();
      b.mesh.dispose();
    }
  }

  update(eye: THREE.Vector3): void {
    this.bags.clear();
    for (const s of this.sets) for (const b of [s.near, s.far]) b.clear();
    for (const w of this.people.walkers) {
      const set = this.sets[Math.floor(w.dice * this.sets.length)], other = (w.dice * 997) % 1, third = (w.dice * 7919) % 1;
      const b = Math.hypot(w.x - eye.x, w.z - eye.z) < CLOSE && !set.near.full ? set.near : set.far;
      if (b.full) continue;
      const h = set.height * (0.95 + 0.09 * other);
      this.q.setFromAxisAngle(this.up, Math.PI - w.yaw);
      const copy = b.add(this.m.compose(this.p.set(w.x, w.y, w.z), this.q, this.s.set(h * (0.96 + 0.1 * third), h, h * (0.96 + 0.1 * third))));
      const swing = w.speed < 0.25 ? w.speed * 2 : Math.min(1.75, 0.55 + w.speed * 0.33);
      b.set(1, copy, w.phase, swing, w.fallen, w.dice);
      b.set(2, copy, ...DYES[Math.floor(other * DYES.length)]);
      const load = (w.dice * 1511) % 1;
      if (load > SHOPPERS || b !== set.near || this.bags.full || w.fallen > 0.05 || w.speed > 2.6 || hasDog(w)) continue;
      // At the hand, as the shader of the figure swings it (see WALK).
      const side = load < SHOPPERS / 2 ? 1 : -1, arm = 0.4 * Math.min(1, swing) * Math.sin(w.phase + (side > 0 ? 0 : Math.PI) + Math.PI), fx = Math.sin(w.yaw), fz = -Math.cos(w.yaw), ahead = h * (0.34 * Math.sin(arm) + 0.02), out = h * 0.122;
      // The figure's own right is -x.
      this.p.set(w.x + fx * ahead + fz * side * out, w.y + h * (0.79 - 0.335 * Math.cos(arm)) - 0.03, w.z + fz * ahead - fx * side * out);
      const hung = this.bags.add(this.m.compose(this.p, this.q.setFromAxisAngle(this.up, Math.PI - w.yaw + Math.sin(w.phase) * 0.12), this.s.setScalar(0.85 + 0.3 * third)));
      const c = BAGS[Math.floor(((w.dice * 4111) % 1) * BAGS.length)];
      this.bags.set(1, hung, c.r, c.g, c.b);
    }
  }

  cull(sight: Sight): void {
    this.bags.cull(sight);
    for (const s of this.sets) for (const b of [s.near, s.far]) b.cull(sight);
  }
}
