import * as THREE from 'three';
import type { PropAsset } from '../assets/props';
import { createGroundMaterial } from '../render/materials/ground';
import type { BuiltChunk } from './build/chunk';
import type { MeshData } from './build/mesh';
import type { Manifest } from './format';

const SKIRT = 4;
const COARSE = 4;

/** Index buffers and grid positions shared by every chunk. */
export class TerrainTopology {
  readonly fine: THREE.BufferAttribute;
  readonly coarse: THREE.BufferAttribute;
  /** Grid vertex under each skirt vertex, in ring order. */
  readonly rim: number[] = [];

  constructor(readonly cells: number) {
    const n = cells + 1;
    for (let i = 0; i < cells; i++) this.rim.push(i);
    for (let i = 0; i < cells; i++) this.rim.push(i * n + cells);
    for (let i = cells; i > 0; i--) this.rim.push(cells * n + i);
    for (let i = cells; i > 0; i--) this.rim.push(i * n);
    this.fine = this.index(1);
    this.coarse = this.index(COARSE);
  }

  private index(step: number): THREE.BufferAttribute {
    const n = this.cells + 1, out: number[] = [];
    // Same diagonal as Rapier's height field, so wheels touch what you see.
    for (let r = 0; r < this.cells; r += step)
      for (let c = 0; c < this.cells; c += step) {
        const a = r * n + c, b = a + step, d = a + step * n, e = d + step;
        out.push(a, d, b, b, d, e);
      }
    const total = this.rim.length;
    for (let i = 0; i < total; i += step) {
      const j = (i + step) % total;
      const a = this.rim[i], b = this.rim[j], sa = n * n + i, sb = n * n + j;
      out.push(a, b, sa, b, sb, sa);
    }
    return new THREE.BufferAttribute(new Uint16Array(out), 1);
  }
}

export interface ViewShared {
  manifest: Manifest;
  topology: TerrainTopology;
  materials: { solid: THREE.Material; fence: THREE.Material };
  props: Record<string, PropAsset>;
}

function terrainGeometry(chunk: BuiltChunk, { manifest: m, topology: t }: ViewShared): THREE.BufferGeometry {
  const n = t.cells + 1, w = n + 2, h = chunk.heights, cell = m.terrainCell;
  const count = n * n + t.rim.length;
  const pos = new Float32Array(count * 3), nor = new Int8Array(count * 4);
  for (let r = 0, k = 0; r < n; r++)
    for (let c = 0; c < n; c++, k++) {
      const o = (r + 1) * w + c + 1;
      pos.set([c * cell, h[o], r * cell], k * 3);
      const dx = h[o - 1] - h[o + 1], dz = h[o - w] - h[o + w], l = 127 / Math.hypot(dx, 2 * cell, dz);
      nor.set([dx * l, 2 * cell * l, dz * l], k * 4);
    }
  t.rim.forEach((v, i) => {
    const k = n * n + i;
    pos.set([pos[v * 3], pos[v * 3 + 1] - SKIRT, pos[v * 3 + 2]], k * 3);
    nor.copyWithin(k * 4, v * 4, v * 4 + 4);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
  g.setIndex(t.fine);
  g.computeBoundingSphere();
  return g;
}

function structureGeometry(d: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(d.normal, 4, true));
  g.setAttribute('tint', new THREE.BufferAttribute(d.tint, 4, true));
  g.setAttribute('wall', new THREE.BufferAttribute(d.wall, 4));
  g.setIndex(new THREE.BufferAttribute(d.index, 1));
  g.computeBoundingSphere();
  return g;
}

/** Three.js objects of one chunk. */
export class ChunkView {
  readonly group = new THREE.Group();
  private terrain: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private mask: THREE.DataTexture;
  private structures: THREE.Mesh[] = [];
  private props: { mesh: THREE.InstancedMesh; asset: PropAsset }[] = [];

  constructor(chunk: BuiltChunk, private shared: ViewShared) {
    const m = shared.manifest;
    this.group.position.set(chunk.cx * m.chunkSize, 0, chunk.cz * m.chunkSize);

    this.mask = new THREE.DataTexture(chunk.mask, chunk.maskSize, chunk.maskSize, THREE.RGBAFormat);
    this.mask.magFilter = THREE.LinearFilter;
    this.mask.minFilter = THREE.LinearMipmapLinearFilter;
    this.mask.generateMipmaps = true;
    this.mask.anisotropy = 8;
    this.mask.needsUpdate = true;
    // The pixels live on in SurfaceSampler; the texture object can forget them.
    this.terrain = new THREE.Mesh(terrainGeometry(chunk, shared), createGroundMaterial(this.mask, chunk.maskSize, m.chunkSize));
    this.terrain.receiveShadow = true;
    this.group.add(this.terrain);

    for (const [data, material] of [[chunk.solid, shared.materials.solid], [chunk.fence, shared.materials.fence]] as const) {
      if (!data.index.length) continue;
      const mesh = new THREE.Mesh(structureGeometry(data), material);
      mesh.receiveShadow = true;
      this.structures.push(mesh);
      this.group.add(mesh);
    }

    const matrix = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3(), s = new THREE.Vector3();
    m.propKinds.forEach((kind, k) => {
      const asset = shared.props[kind], from = chunk.propStart[k], to = chunk.propStart[k + 1];
      if (!asset || from === to) return;
      const mesh = new THREE.InstancedMesh(asset.geometry, asset.material, to - from);
      for (let i = from; i < to; i++) {
        const [x, y, z, scale] = chunk.props.subarray(i * 4, i * 4 + 4);
        const size = asset.radius > 0.2 ? scale : 1; // trees vary, poles do not
        q.setFromAxisAngle(up, scale * 97);
        mesh.setMatrixAt(i - from, matrix.compose(p.set(x, y, z), q, s.set(size, size, size)));
      }
      mesh.computeBoundingSphere();
      this.props.push({ mesh, asset });
      this.group.add(mesh);
    });
    this.group.updateMatrixWorld(true);
    this.group.traverse((o) => (o.matrixAutoUpdate = false));
  }

  /** Detail by distance (metres from the camera to the chunk box). */
  setDistance(d: number): void {
    const near = d < 260;
    const index = d < 380 ? this.shared.topology.fine : this.shared.topology.coarse;
    if (this.terrain.geometry.index !== index) this.terrain.geometry.setIndex(index);
    this.structures.forEach((s) => (s.castShadow = near));
    for (const { mesh, asset } of this.props) {
      mesh.visible = d < asset.range;
      mesh.castShadow = near && asset.castShadow;
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.terrain.geometry.setIndex(null); // shared index must survive
    this.terrain.geometry.dispose();
    this.terrain.material.dispose();
    this.mask.dispose();
    this.structures.forEach((s) => s.geometry.dispose());
    this.props.forEach(({ mesh }) => mesh.dispose());
  }
}
