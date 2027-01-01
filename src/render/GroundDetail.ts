import * as THREE from 'three';
import { grassPatch } from '../foliage/Grass';
import { TILE } from '../map/build/relief';
import { REAR, SEEN, SHADE, type Sight } from './Sight';

/** [reach in metres, cells per tile side], nearest first. */
export type DetailLevels = readonly (readonly [number, number])[];

const SKIRT = 0.35;
/** Ground has the dearest pixels: draw it after houses and trees hid some. */
export const GROUND_ORDER = 1;

/** One square grid from 0 to 1 with a short skirt. y = how far a vertex hangs. */
function tileGrid(cells: number): { position: THREE.BufferAttribute; index: THREE.BufferAttribute } {
  const n = cells + 1, p: number[] = [], index: number[] = [], rim: number[] = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) p.push(c / cells, 0, r / cells);
  for (let r = 0; r < cells; r++)
    for (let c = 0; c < cells; c++) {
      const a = r * n + c;
      index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  for (let i = 0; i < cells; i++) rim.push(i);
  for (let i = 0; i < cells; i++) rim.push(i * n + cells);
  for (let i = cells; i > 0; i--) rim.push(cells * n + i);
  for (let i = cells; i > 0; i--) rim.push(i * n);
  rim.forEach((v, i) => {
    p.push(p[v * 3], SKIRT, p[v * 3 + 2]);
    const b = rim[(i + 1) % rim.length], sa = n * n + i, sb = n * n + ((i + 1) % rim.length);
    index.push(v, b, sa, b, sb, sa);
  });
  return { position: new THREE.BufferAttribute(new Float32Array(p), 3), index: new THREE.BufferAttribute(new Uint16Array(index), 1) };
}

/** Grids shared by every chunk. */
export class DetailGrids {
  readonly grids: ReturnType<typeof tileGrid>[];

  /** Grass per level, nearest first. */
  readonly grass: ReturnType<typeof grassPatch>[];

  constructor(readonly levels: DetailLevels, tufts: readonly number[] = []) {
    this.grids = levels.map(([, cells]) => tileGrid(cells));
    this.grass = tufts.map(grassPatch);
  }

  get reach(): number {
    return this.levels[this.levels.length - 1][0];
  }
}

/** Fine ground tiles of one chunk near the car. Only these have real kerbs,
 *  banks and ruts; the plain 4 m mesh leaves a hole where they are. */
export class GroundDetail {
  private meshes: THREE.Mesh<THREE.InstancedBufferGeometry>[];
  private grass: THREE.Mesh<THREE.InstancedBufferGeometry>[] = [];
  /** Level + 1 per tile, 0 = plain ground. */
  private state: Uint8Array;
  private side: number;
  /** Tiles of each level, those shown now, and the height range of every tile. */
  private lists: number[][];
  private shown: string[] = [];
  private counts: [number, number][];
  private span: Float32Array | null = null;

  constructor(private grids: DetailGrids, private tiles: Uint8Array, chunkSize: number, material: THREE.Material, grass: THREE.Material | null,
              sphere: THREE.Sphere, parent: THREE.Group) {
    this.side = chunkSize / TILE;
    this.state = new Uint8Array(tiles.length);
    this.lists = grids.grids.map(() => []);
    this.counts = grids.grids.map(() => [0, 0]);
    const fewer = (mesh: THREE.Mesh<THREE.InstancedBufferGeometry>, l: number, mirrored: boolean) => {
      mesh.onBeforeRender = (_r, _s, camera) => { mesh.geometry.instanceCount = camera.layers.mask & REAR ? (mirrored ? this.counts[l][1] : 0) : this.counts[l][0]; };
    };
    this.meshes = grids.grids.map(({ position, index }, l) => {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', position);
      g.setIndex(index);
      g.setAttribute('tile', new THREE.InstancedBufferAttribute(new Float32Array(tiles.length * 4), 4).setUsage(THREE.DynamicDrawUsage));
      g.instanceCount = 0;
      g.boundingSphere = sphere;
      const mesh = new THREE.Mesh(g, material);
      mesh.receiveShadow = true;
      mesh.renderOrder = GROUND_ORDER;
      mesh.visible = false;
      parent.add(mesh);
      mesh.updateMatrixWorld(true);
      mesh.matrixAutoUpdate = false;
      fewer(mesh, l, true);
      return mesh;
    });
    if (grass)
      this.grass = grids.grass.map(({ index, attributes }, l) => {
        const g = new THREE.InstancedBufferGeometry();
        for (const [name, a] of Object.entries(attributes)) g.setAttribute(name, a);
        g.setIndex(index);
        g.setAttribute('tile', this.meshes[l].geometry.getAttribute('tile'));
        g.boundingSphere = sphere;
        const mesh = new THREE.Mesh(g, grass);
        mesh.receiveShadow = true;
        mesh.visible = false;
        parent.add(mesh);
        mesh.updateMatrixWorld(true);
        mesh.matrixAutoUpdate = false;
        fewer(mesh, l, false);
        return mesh;
      });
  }

  /** x, z chunk-local. Returns the new tile state if it changed. */
  update(x: number, z: number): Uint8Array | null {
    const { levels } = this.grids, n = this.side;
    // Level ground without kerbs gets fine tiles too, where a car may have heaped up snow.
    const bare = levels[Math.max(0, levels.length - 2)][0];
    let changed = false;
    for (let k = 0; k < this.state.length; k++) {
      const c = (k % n) * TILE, r = Math.floor(k / n) * TILE;
      const d = Math.hypot(Math.max(c - x, 0, x - c - TILE), Math.max(r - z, 0, z - r - TILE));
      const level = this.tiles[k] || d < bare ? levels.findIndex(([reach]) => d < reach) + 1 : 0;
      if (level !== this.state[k]) {
        this.state[k] = level;
        changed = true;
      }
    }
    if (!changed) return null;
    for (const l of this.lists) l.length = 0;
    this.state.forEach((s, k) => { if (s) this.lists[s - 1].push(k); });
    this.shown.length = 0;
    return this.state;
  }

  private spans(heights: Float32Array, cell: number): Float32Array {
    const per = TILE / cell, w = this.side * per + 3, out = new Float32Array(this.state.length * 2);
    for (let k = 0; k < this.state.length; k++) {
      let low = Infinity, high = -Infinity;
      for (let r = 0; r <= per; r++)
        for (let c = 0; c <= per; c++) {
          const h = heights[(Math.floor(k / this.side) * per + r + 1) * w + (k % this.side) * per + c + 1];
          low = Math.min(low, h);
          high = Math.max(high, h);
        }
      out.set([low, high], k * 2);
    }
    return out;
  }

  /** Sends only the tiles that show. x, z: corner of the chunk; `heights`: its grid. */
  cull(sight: Sight, x: number, z: number, heights: Float32Array, cell: number): void {
    const span = (this.span ??= this.spans(heights, cell)), n = this.side;
    this.meshes.forEach((mesh, l) => {
      const seen: number[] = [], rear: number[] = [];
      for (const k of this.lists[l]) {
        const tx = x + (k % n) * TILE, tz = z + Math.floor(k / n) * TILE;
        // Banks and grass stand above the ground.
        const bits = sight.box(tx, span[k * 2] - 1, tz, tx + TILE, span[k * 2 + 1] + 2, tz + TILE, false);
        if (bits & SEEN) seen.push(k);
        else if (bits & REAR) rear.push(k);
      }
      const all = seen.concat(rear), key = all.join(), bits = (seen.length ? SEEN : 0) | SHADE | (all.length ? REAR : 0);
      this.counts[l] = [seen.length, all.length];
      mesh.visible = all.length > 0;
      mesh.layers.mask = bits;
      if (this.grass[l]) {
        // Too thin for the mirrors.
        this.grass[l].visible = seen.length > 0;
        this.grass[l].layers.mask = SEEN;
      }
      if (key === this.shown[l]) return;
      this.shown[l] = key;
      const at = mesh.geometry.getAttribute('tile') as THREE.InstancedBufferAttribute;
      all.forEach((k, i) => at.setXYZW(i, (k % n) * TILE, Math.floor(k / n) * TILE, TILE, TILE / this.grids.levels[l][1]));
      at.clearUpdateRanges();
      at.addUpdateRange(0, Math.max(all.length, 1) * 4);
      at.needsUpdate = true;
    });
  }

  dispose(): void {
    for (const m of [...this.grass, ...this.meshes]) {
      m.removeFromParent();
      // The grid buffers are shared: detach them first.
      m.geometry.deleteAttribute('position');
      m.geometry.deleteAttribute('root');
      m.geometry.deleteAttribute('twist');
      m.geometry.setIndex(null);
      m.geometry.dispose();
    }
  }
}
