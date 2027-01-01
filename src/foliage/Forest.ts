import * as THREE from 'three';
import type { NightLights } from '../render/NightLights';
import { bareTree, foliagePicture, shrub, spruceTree } from './grow';
import { BAKED, COLUMNS, foliageUniforms, plantBake, plantDice, plantMaterial, plantShadow } from './material';

/** Height and width of the card each kind is baked on, metres. */
export const CARD = { tree: [10.5, 10.5], conifer: [5.4, 10.1], bush: [2.4, 2.0] } as const;
export type PlantKind = keyof typeof CARD;
const ROOM = { tree: 90, conifer: 50, bush: 130 };

/** Plants of one chunk, as the map has them: x, y, z, size, yaw. */
export interface Grove { x: number; z: number; kind: PlantKind; props: Float32Array; from: number; to: number }

/**
 * Real branches near the eye, pictures of the same plants farther out. The
 * pictures are taken from the models at start, so the change does not show.
 */
export class Forest {
  private meshes: { kind: PlantKind; mesh: THREE.InstancedMesh }[] = [];
  private last = new THREE.Vector3(Infinity, 0, 0);
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();

  /** `reach` 0 = pictures only. */
  constructor(scene: THREE.Scene, private noise: THREE.Texture, rich: boolean, night: NightLights, private reach: number) {
    foliageUniforms.uPicture.value ??= foliagePicture();
    const look = plantMaterial(noise, rich, night), shadow = plantShadow();
    const plants: [PlantKind, THREE.BufferGeometry][] = [
      ['tree', bareTree(11, { crown: 1, spread: 0.95, rise: 0.16 })], ['tree', bareTree(58, { crown: 1.12, spread: 1.12, rise: 0.10 })], ['tree', bareTree(91, { crown: 0.82, spread: 0.72, rise: 0.22 })],
      ['conifer', spruceTree(23, 2.15)], ['conifer', spruceTree(77, 1.75)], ['bush', shrub(5)],
    ];
    for (const [kind, g] of plants) {
      const mesh = new THREE.InstancedMesh(g, look, ROOM[kind]);
      mesh.customDepthMaterial = shadow;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.visible = false;
      scene.add(mesh);
      this.meshes.push({ kind, mesh });
    }
  }

  /** Takes the pictures. Once, before the first frame. */
  bake(renderer: THREE.WebGLRenderer): void {
    const size = 512, target = new THREE.WebGLRenderTarget(size * COLUMNS, size * 2, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 });
    const scene = new THREE.Scene(), eye = new THREE.OrthographicCamera(), material = plantBake(this.noise), clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
    renderer.setRenderTarget(target);
    renderer.autoClear = false;
    this.meshes.forEach(({ kind, mesh }, i) => {
      const [w, h] = CARD[kind], plant = new THREE.Mesh(mesh.geometry, material);
      scene.add(plant);
      Object.assign(eye, { left: -w / 2, right: w / 2, bottom: 0, top: h, near: -20, far: 20 });
      eye.updateProjectionMatrix();
      for (const row of [0, 1]) {
        // The second card is the first one turned by a quarter.
        plant.rotation.y = row ? -Math.PI / 2 : 0;
        target.viewport.set(i * size, row * size, size, size);
        target.scissor.copy(target.viewport);
        target.scissorTest = true;
        renderer.setRenderTarget(target);
        // Clear pixels hold the colour of the plant, or far mipmaps turn black.
        renderer.setClearColor(new THREE.Color(...(kind === 'conifer' ? [0.36, 0.42, 0.39] : [0.60, 0.59, 0.60]) as [number, number, number]), 0);
        renderer.clear();
        renderer.render(scene, eye);
      }
      scene.remove(plant);
    });
    target.scissorTest = false;
    target.viewport.set(0, 0, size * COLUMNS, size * 2);
    renderer.setRenderTarget(target);
    renderer.setRenderTarget(null);
    renderer.autoClear = true;
    renderer.setClearColor(clear, alpha);
    material.dispose();
    foliageUniforms.uBaked.value = target.texture;
  }

  touch(): void {
    this.last.set(Infinity, 0, 0);
  }

  update(time: number, eye: THREE.Vector3, groves: Iterable<Grove>): void {
    foliageUniforms.uWindTime.value = time;
    if (!this.reach || eye.distanceToSquared(this.last) < 4) return;
    this.last.copy(eye);
    foliageUniforms.uGrove.value.set(eye.x, eye.y, eye.z, this.reach);
    for (const { mesh } of this.meshes) mesh.count = 0;
    // Cards fade in over the last stretch; branches stay until the cards are whole.
    const reach = this.reach + 2, near: [number, number, Float32Array, number, number, number][] = [];
    for (const g of groves) {
      const [first, n] = BAKED[g.kind];
      for (let i = g.from * 5; i < g.to * 5; i += 5) {
        const x = g.props[i], z = g.props[i + 2], d = Math.hypot(x + g.x - eye.x, z + g.z - eye.z);
        if (d < reach) near.push([d, first + Math.floor(plantDice(x, z) * n), g.props, i, g.x, g.z]);
      }
    }
    near.sort((a, b) => a[0] - b[0]);
    for (const [, k, props, i, gx, gz] of near) {
      const { kind, mesh } = this.meshes[k];
      if (mesh.count >= ROOM[kind]) continue;
      const size = props[i + 3];
      this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, props[i + 4]);
      mesh.setMatrixAt(mesh.count++, this.m.compose(this.p.set(props[i] + gx, props[i + 1], props[i + 2] + gz), this.q, this.s.setScalar(size)));
    }
    for (const { mesh } of this.meshes) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, Math.max(1, mesh.count) * 16);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

/** Crossed cards for the far pictures. Row 0 of the atlas is the front, row 1 the side. */
export function plantCards(kind: PlantKind): THREE.BufferGeometry {
  const [w, h] = CARD[kind], pos: number[] = [], nor: number[] = [], uv: number[] = [], index: number[] = [];
  [0, 1].forEach((row) => {
    const o = pos.length / 3;
    // A few columns, so that the light can go round the crown.
    for (const [x, y] of [[-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const) {
      const n = new THREE.Vector3(row ? 0 : x, 0.35 + 0.9 * y, row ? -x : 0).normalize();
      pos.push(row ? 0 : (x * w) / 2, y * h, row ? (-x * w) / 2 : 0);
      nor.push(n.x, n.y, n.z);
      uv.push((x + 1) / 2, (row + y) / 2);
    }
    index.push(o, o + 1, o + 3, o + 1, o + 4, o + 3, o + 1, o + 2, o + 4, o + 2, o + 5, o + 4);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}
