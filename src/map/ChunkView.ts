import * as THREE from 'three';
import { createGrassMaterial } from '../foliage/Grass';
import type { PropAsset } from '../assets/props';
import { DetailGrids, GROUND_ORDER, GroundDetail } from '../render/GroundDetail';
import { smokeMesh } from '../fx/ChimneySmoke';
import type { NightLights } from '../render/NightLights';
import { createGroundMaterial, type GroundShared } from '../render/materials/ground';
import type { BuiltChunk } from './build/chunk';
import type { MarkData } from './build/marks';
import type { MeshData } from './build/mesh';
import { TILE } from './build/relief';
import { CELL_STRIDE } from './build/cells';
import type { Manifest } from './format';
import { SHADE, Sight } from '../render/Sight';

const SKIRT = 4;
const COARSE = 4;
/** Road paint is thinner than a pixel past this. */
const PAINT_RANGE = 260;
const SMOKE_RANGE = 520;
/** Houses nearer than this throw shadows. */
const SHADOW_RANGE = 260;

/** A piece that is shown or hidden as one, with its box in the world. */
interface Piece { mesh: THREE.Mesh; box: [number, number, number, number, number, number]; }

/** Index buffers and grid positions shared by every chunk. */
export class TerrainTopology {
  readonly fine: THREE.BufferAttribute;
  readonly coarse: THREE.BufferAttribute;
  /** Grid vertex under each skirt vertex, in ring order. */
  readonly rim: number[] = [];

  constructor(readonly cells: number, private cellSize: number) {
    const n = cells + 1;
    for (let i = 0; i < cells; i++) this.rim.push(i);
    for (let i = 0; i < cells; i++) this.rim.push(i * n + cells);
    for (let i = cells; i > 0; i--) this.rim.push(cells * n + i);
    for (let i = cells; i > 0; i--) this.rim.push(i * n);
    this.fine = this.index(1);
    this.coarse = this.index(COARSE);
  }

  /** Full detail with a hole for every tile that is drawn finer. */
  without(tiles: Uint8Array): THREE.BufferAttribute {
    const per = TILE / this.cellSize, side = this.cells / per;
    return this.index(1, (r, c) => tiles[Math.floor(r / per) * side + Math.floor(c / per)] > 0);
  }

  private index(step: number, skip?: (r: number, c: number) => boolean): THREE.BufferAttribute {
    const n = this.cells + 1, out: number[] = [];
    // Same diagonal as Rapier's height field, so wheels touch what you see.
    for (let r = 0; r < this.cells; r += step)
      for (let c = 0; c < this.cells; c += step) {
        if (skip?.(r, c)) continue;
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
  detail: DetailGrids;
  ground: GroundShared;
  richGround: boolean;
  night: NightLights;
  anisotropy: number;
  materials: { solid: THREE.Material; fence: THREE.Material; paint: THREE.Material; smoke: THREE.Material };
  props: Record<string, PropAsset>;
}

function terrainGeometry(chunk: BuiltChunk, { manifest: m, topology: t }: ViewShared): THREE.BufferGeometry {
  const n = t.cells + 1, w = n + 2, h = chunk.ledges.ground, cell = m.terrainCell;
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

/** Heights and slopes of the 4 m grid, for the vertex shader of fine tiles. */
function gridTexture(h: Float32Array, m: Manifest): THREE.DataTexture {
  const n = m.chunkSize / m.terrainCell + 1, w = n + 2, px = new Float32Array(n * n * 4);
  for (let r = 0, k = 0; r < n; r++)
    for (let c = 0; c < n; c++, k += 4) {
      const o = (r + 1) * w + c + 1;
      px[k] = h[o];
      px[k + 1] = (h[o - 1] - h[o + 1]) / (2 * m.terrainCell);
      px[k + 2] = (h[o - w] - h[o + w]) / (2 * m.terrainCell);
    }
  const t = new THREE.DataTexture(px, n, n, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

/** One geometry per piece. They share the corners and the index and differ in the range they draw. */
function pieceGeometries(d: MeshData, cells: Float32Array): THREE.BufferGeometry[] {
  const parts = Object.entries({
    position: new THREE.BufferAttribute(d.position, 3), normal: new THREE.BufferAttribute(d.normal, 4, true), tint: new THREE.BufferAttribute(d.tint, 4, true),
    wall: new THREE.BufferAttribute(d.wall, 4), foot: new THREE.BufferAttribute(d.foot, 2),
  }), index = new THREE.BufferAttribute(d.index, 1), out: THREE.BufferGeometry[] = [];
  for (let i = 0; i < cells.length; i += CELL_STRIDE) {
    const g = new THREE.BufferGeometry(), [from, count, x0, y0, z0, x1, y1, z1] = cells.subarray(i, i + CELL_STRIDE);
    for (const [name, a] of parts) g.setAttribute(name, a);
    g.setIndex(index);
    g.setDrawRange(from, count);
    g.boundingSphere = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1)).getBoundingSphere(new THREE.Sphere());
    out.push(g);
  }
  return out;
}

function paintGeometry(d: MarkData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
  g.setAttribute('stripe', new THREE.BufferAttribute(d.stripe, 4));
  g.setAttribute('look', new THREE.BufferAttribute(d.look, 1));
  g.setIndex(new THREE.BufferAttribute(d.index, 1));
  g.computeBoundingSphere();
  return g;
}

function fieldTexture(data: Uint8Array<ArrayBuffer>, size: number, anisotropy: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

/** Three.js objects of one chunk. */
export class ChunkView {
  readonly group = new THREE.Group();
  private terrain: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private mask: THREE.DataTexture;
  private relief: THREE.DataTexture;
  private grid: THREE.DataTexture | null = null;
  private raised: THREE.Material | null = null;
  private grass: THREE.Material | null = null;
  private detail: GroundDetail | null = null;
  /** Own index with holes for the fine tiles, while there are any. */
  private holed: THREE.BufferAttribute | null = null;
  /** Ground on top of walls. */
  private cap: THREE.Mesh | null = null;
  private paint: THREE.Mesh | null = null;
  private structures: Piece[] = [];
  private near = true;
  /** Lowest and highest ground, and the top of what stands on it. */
  private low = Infinity;
  private high = -Infinity;
  private tall = -Infinity;
  private smoke: THREE.Mesh | null = null;
  private props: { mesh: THREE.InstancedMesh; asset: PropAsset }[] = [];

  constructor(private chunk: BuiltChunk, private shared: ViewShared) {
    const m = shared.manifest;
    this.group.position.set(chunk.cx * m.chunkSize, 0, chunk.cz * m.chunkSize);

    this.mask = fieldTexture(chunk.mask, chunk.maskSize, shared.anisotropy);
    this.relief = fieldTexture(chunk.relief, chunk.maskSize, 1);
    // The pixels live on in SurfaceSampler; the texture object can forget them.
    this.terrain = new THREE.Mesh(terrainGeometry(chunk, shared), this.material(false));
    this.terrain.receiveShadow = true;
    this.terrain.renderOrder = GROUND_ORDER;
    this.group.add(this.terrain);

    if (chunk.ledges.cap.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(chunk.ledges.cap, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(chunk.ledges.normal, 4, true));
      g.computeBoundingSphere();
      this.cap = new THREE.Mesh(g, this.terrain.material);
      this.cap.receiveShadow = true;
      this.cap.renderOrder = GROUND_ORDER;
      this.group.add(this.cap);
    }

    if (chunk.marks.index.length) {
      this.paint = new THREE.Mesh(paintGeometry(chunk.marks), shared.materials.paint);
      this.paint.receiveShadow = true;
      this.group.add(this.paint);
    }

    const { x: ox, z: oz } = this.group.position;
    for (const [data, cells, material] of [[chunk.solid, chunk.cells.solid, shared.materials.solid], [chunk.fence, chunk.cells.fence, shared.materials.fence]] as const)
      pieceGeometries(data, cells).forEach((g, i) => {
        const mesh = new THREE.Mesh(g, material), [x0, y0, z0, x1, y1, z1] = cells.subarray(i * CELL_STRIDE + 2, (i + 1) * CELL_STRIDE);
        mesh.receiveShadow = mesh.castShadow = true;
        this.structures.push({ mesh, box: [x0 + ox, y0, z0 + oz, x1 + ox, y1, z1 + oz] });
        this.group.add(mesh);
      });
    for (const h of chunk.ledges.ground) {
      this.low = Math.min(this.low, h);
      this.high = Math.max(this.high, h);
    }
    for (let i = 1; i < chunk.ledges.cap.length; i += 3) this.high = Math.max(this.high, chunk.ledges.cap[i]);
    this.tall = this.high + 2;

    if (chunk.smoke.length) this.group.add((this.smoke = smokeMesh(chunk.smoke, shared.materials.smoke)));

    const matrix = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
    m.propKinds.forEach((kind, k) => {
      const asset = shared.props[kind], from = chunk.propStart[k], to = chunk.propStart[k + 1];
      if (!asset || from === to) return;
      const mesh = new THREE.InstancedMesh(asset.geometry, asset.material, to - from);
      for (let i = from; i < to; i++) {
        const [x, y, z, scale, yaw] = chunk.props.subarray(i * 5, i * 5 + 5);
        const size = asset.sized ? scale : 1; // trees vary, poles do not
        this.tall = Math.max(this.tall, y + 13 * size);
        q.setFromAxisAngle(up, yaw);
        mesh.setMatrixAt(i - from, matrix.compose(p.set(x, y, z), q, s.set(size, size, size)));
        // Signals keep their phase (1 or 2 hundredths) where trees keep size.
        if (asset.phased) mesh.setColorAt(i - from, c.setRGB(scale > 0.015 ? 1 : 0, 0, 0));
      }
      if (asset.shadow) mesh.customDepthMaterial = asset.shadow;
      mesh.computeBoundingSphere();
      this.props.push({ mesh, asset });
      this.group.add(mesh);
    });
    this.group.updateMatrixWorld(true);
    this.group.traverse((o) => (o.matrixAutoUpdate = false));
  }

  private material(raised: boolean): THREE.MeshStandardMaterial {
    return createGroundMaterial({ mask: this.mask, relief: this.relief, grid: this.grid ?? this.mask },
      this.shared.ground, this.chunk.maskSize, this.shared.manifest.chunkSize, raised, this.shared.richGround, this.shared.night);
  }

  /** Picks the finely drawn tiles around the car (chunk-local x, z). */
  setFocus(x: number, z: number): void {
    const { detail, manifest: m, topology } = this.shared, size = m.chunkSize;
    const d = Math.hypot(Math.max(-x, 0, x - size), Math.max(-z, 0, z - size));
    if (d >= detail.reach) return this.dropDetail();
    if (!this.detail) {
      this.grid ??= gridTexture(this.chunk.ledges.ground, m);
      this.raised ??= this.material(true);
      if (detail.grass.length) this.grass ??= createGrassMaterial({ mask: this.mask, relief: this.relief, grid: this.grid }, this.shared.ground, this.chunk.maskSize, size, this.shared.night);
      this.detail = new GroundDetail(detail, this.chunk.detailTiles, size, this.raised, this.grass, this.terrain.geometry.boundingSphere!, this.group);
    }
    const tiles = this.detail.update(x, z);
    if (!tiles) return;
    // A fresh attribute each time: the old one is freed with its geometry slot.
    this.useIndex(topology.without(tiles));
  }

  private useIndex(next: THREE.BufferAttribute | null): void {
    const g = this.terrain.geometry, old = this.holed;
    this.holed = next;
    if (next && old && old.array.length >= next.array.length) {
      // Reuse the GPU buffer when it is large enough.
      (old.array as Uint16Array).set(next.array as Uint16Array);
      old.needsUpdate = true;
      this.holed = old;
      g.setDrawRange(0, next.count);
      g.setIndex(old);
      return;
    }
    if (next) {
      const room = new THREE.BufferAttribute(new Uint16Array(this.shared.topology.fine.count), 1).setUsage(THREE.DynamicDrawUsage);
      (room.array as Uint16Array).set(next.array as Uint16Array);
      this.holed = room;
      g.setDrawRange(0, next.count);
      g.setIndex(room);
    } else {
      g.setDrawRange(0, Infinity);
      g.setIndex(this.shared.topology.fine);
    }
  }

  private dropDetail(): void {
    if (!this.detail) return;
    this.detail.dispose();
    this.detail = null;
    this.useIndex(null);
  }

  /** Detail by distance (metres from the camera to the chunk box). */
  setDistance(d: number): void {
    const near = d < SHADOW_RANGE;
    if (!this.holed) {
      const index = d < 380 || this.cap ? this.shared.topology.fine : this.shared.topology.coarse;
      if (this.terrain.geometry.index !== index) this.terrain.geometry.setIndex(index);
    }
    if (this.paint) this.paint.userData.near = d < PAINT_RANGE;
    if (this.smoke) this.smoke.visible = d < SMOKE_RANGE;
    this.near = near;
    for (const { mesh, asset } of this.props) {
      mesh.userData.near = d < asset.range;
      mesh.castShadow = near && asset.castShadow;
    }
  }

  /** Hides what nobody needs this frame. */
  cull(sight: Sight): void {
    const { x, z } = this.group.position, s = this.shared.manifest.chunkSize, { low, high } = this;
    // Trees and tram masts at the border lean over it.
    const all = sight.box(x - 6, low - SKIRT, z - 6, x + s + 6, this.tall, z + s + 6, this.near);
    const ground = all ? sight.box(x, low - SKIRT, z, x + s, high + 2, z + s, false) : 0;
    Sight.show(this.terrain, ground);
    if (this.cap) Sight.show(this.cap, ground);
    if (this.paint) Sight.show(this.paint, this.paint.userData.near ? ground : 0);
    for (const { mesh } of this.props) Sight.show(mesh, mesh.userData.near ? (mesh.castShadow ? all : all & ~SHADE) : 0);
    for (const { mesh, box } of this.structures) Sight.show(mesh, sight.box(...box, this.near));
    if (this.detail) this.detail.cull(sight, x, z, this.chunk.ledges.ground, this.shared.manifest.terrainCell);
  }

  dispose(): void {
    this.dropDetail();
    this.group.removeFromParent();
    this.terrain.geometry.setIndex(null); // shared index must survive
    this.terrain.geometry.dispose();
    this.terrain.material.dispose();
    this.raised?.dispose();
    this.grass?.dispose();
    this.mask.dispose();
    this.relief.dispose();
    this.grid?.dispose();
    this.cap?.geometry.dispose();
    this.paint?.geometry.dispose();
    this.smoke?.geometry.dispose();
    this.structures.forEach((s) => s.mesh.geometry.dispose());
    this.props.forEach(({ mesh }) => mesh.dispose());
  }
}
