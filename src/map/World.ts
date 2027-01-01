import * as THREE from 'three';
import { loadFleet, type FleetCar } from '../assets/fleet';
import { createPropAssets, type PropAsset } from '../assets/props';
import type { Quality } from '../config/quality';
import { SURFACES, type Surface } from '../config/surfaces';
import type { System } from '../engine/Loop';
import { ChunkCollider } from '../physics/ChunkCollider';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { PoleColliders } from '../physics/PoleColliders';
import { DetailGrids } from '../render/GroundDetail';
import type { GroundShared } from '../render/materials/ground';
import { createPaintMaterial } from '../render/materials/paint';
import { Forest, type Grove, type PlantKind } from '../foliage/Forest';
import { createSmokeMaterial } from '../fx/ChimneySmoke';
import type { Sight } from '../render/Sight';
import { NightLights, type LampSpot } from '../render/NightLights';
import { createNoiseTexture } from '../render/noise';
import { loadSurfaces } from '../render/surfaces';
import type { Eave } from '../fx/RoofFalls';
import { EAVE_STRIDE } from './build/eaves';
import type { SnowGround } from '../vehicle/snow';
import { createStructureMaterials } from '../render/materials/structure';
import type { BuiltChunk } from './build/chunk';
import { ChunkLoader } from './ChunkLoader';
import { ChunkView, TerrainTopology, type ViewShared } from './ChunkView';
import { withOwnProps, type Manifest } from './format';
import { ParkedCars } from './ParkedCars';
import { LaneGraph } from '../traffic/LaneGraph';
import { Ledge } from './build/ledges';
import { platformAt } from './build/platforms';
import { signalSpots, stopSpots } from '../traffic/spots';
import { SnowField, type SnowBase } from './SnowField';
import { SurfaceSampler, type GroundShape } from './SurfaceSampler';

/** Colliders exist within this distance of the car. */
const COLLIDER_RADIUS = 110;
/** Unload a little later than load, so borders do not flicker. */
const HYSTERESIS = 180;
/** Share of the view distance kept ready behind the back, and the least of it, metres:
 *  the mirrors look that far, and other drivers turn up there. */
const BEHIND = 0.4, LEAST = 400;
/** Built chunks kept on the shelf after they left the scene. Back in one frame, with no work. */
const SHELF = 48;
/** Triangles of a platform reach so far into the next chunk, m. */
const REACH = 12;

interface LiveChunk {
  data: BuiltChunk;
  view: ChunkView;
  ledge: Ledge;
  surface: SurfaceSampler;
  collider: ChunkCollider | null;
}

const key = (cx: number, cz: number) => `${cx},${cz}`;

/** Streams chunks around a focus point and answers questions about the map. */
export class World implements System, SnowGround {
  readonly snow: SnowField;
  readonly night = new NightLights();
  /** Streets of the loaded chunks, for other drivers. */
  readonly streets = new LaneGraph();
  private ground: GroundShared;
  private detailAt = new THREE.Vector2(Infinity, Infinity);
  /** Seconds, shared with the traffic lights. */
  readonly clock = { value: 0 };
  viewRadius: number;
  readonly loader: ChunkLoader;
  private live = new Map<string, LiveChunk>();
  private pending = new Set<string>();
  private failed = new Map<string, number>();
  private ready: BuiltChunk[] = [];
  private shelf = new Map<string, BuiltChunk>();
  /** Where the player looks, without the quick turns of the head. */
  private gaze = new THREE.Vector2();
  private turn = new THREE.Vector3();
  private changed = true;
  private available: Set<string>;
  private shared: ViewShared;
  private poles: PoleColliders;
  private parked: ParkedCars;
  readonly forest: Forest;
  readonly fleet: FleetCar[];
  private focus = new THREE.Vector3();
  private size: number;
  private shape: GroundShape = { hard: 0, bank: 0, loose: 0 };

  private constructor(readonly manifest: Manifest, baseUrl: string, private scene: THREE.Scene,
                      private physics: PhysicsWorld, quality: Quality, fleet: FleetCar[]) {
    this.size = manifest.chunkSize;
    this.viewRadius = quality.viewRadius;
    this.available = new Set(manifest.chunks.map(([x, z]) => key(x, z)));
    this.loader = new ChunkLoader(manifest, baseUrl, quality.maskSize);
    this.snow = new SnowField(quality.snowField, this.snowBase);
    const noise = createNoiseTexture(), detail = new DetailGrids(quality.detail, quality.grass);
    this.ground = {
      uNoise: { value: noise }, uSnow: { value: this.snow.texture },
      uSnowAt: { value: new THREE.Vector3(0, 0, 1 / this.snow.span) },
      uFade: { value: new THREE.Vector2(detail.reach * 0.7, detail.reach) },
      uGrassEnd: { value: quality.detail[Math.max(0, quality.grass.length - 1)][0] },
    };
    this.shared = {
      manifest, detail, ground: this.ground, richGround: quality.richGround, anisotropy: quality.anisotropy, props: createPropAssets(this.clock, !!quality.post, this.night), night: this.night,
      materials: { ...createStructureMaterials(noise, !!quality.post, this.night), paint: createPaintMaterial(noise, this.night), smoke: createSmokeMaterial() },
      topology: new TerrainTopology(manifest.chunkSize / manifest.terrainCell, manifest.terrainCell),
    };
    this.forest = new Forest(scene, noise, !!quality.post, this.night, quality.plants);
    this.poles = new PoleColliders(physics.world);
    this.parked = new ParkedCars((this.fleet = fleet), this.night, scene, physics.world, quality.parked);
  }

  static async load(baseUrl: string, scene: THREE.Scene, physics: PhysicsWorld, quality: Quality): Promise<World> {
    const [res, fleet] = await Promise.all([
      fetch(`${baseUrl}manifest.json`), loadFleet(`${baseUrl}../cars/fleet.glb`),
      quality.post ? loadSurfaces(`${baseUrl}../textures/surfaces.webp`, quality.anisotropy) : null,
    ]);
    if (!res.ok) throw new Error(`World manifest: ${res.status}`);
    return new World(withOwnProps(await res.json()), baseUrl, scene, physics, quality, fleet);
  }

  /** Tiling noise every shader shares. */
  get noise(): THREE.Texture {
    return this.ground.uNoise.value;
  }

  get stats() {
    return { live: this.live.size, pending: this.pending.size + this.ready.length };
  }

  /** Follows the camera's view over a second or two. */
  look(camera: THREE.Camera, dt: number): void {
    camera.getWorldDirection(this.turn);
    const l = Math.hypot(this.turn.x, this.turn.z) || 1, k = 1 - Math.exp(-dt / 0.8);
    this.gaze.x += (this.turn.x / l - this.gaze.x) * k;
    this.gaze.y += (this.turn.z / l - this.gaze.y) * k;
  }

  /** How far the map is kept in the direction of a chunk: all the way ahead, less to the rear. */
  private reach(cx: number, cz: number, x: number, z: number): number {
    const dx = (cx + 0.5) * this.size - x, dz = (cz + 0.5) * this.size - z, l = Math.hypot(dx, dz) || 1;
    const t = THREE.MathUtils.smoothstep((dx * this.gaze.x + dz * this.gaze.y) / l, -0.35, 0.35), least = Math.min(this.viewRadius, Math.max(LEAST, this.viewRadius * BEHIND));
    return least + (this.viewRadius - least) * t;
  }

  /** Leaves out what nobody sees this frame. After all cameras have moved. */
  cull(sight: Sight): void {
    const e = sight.eye;
    sight.horizon.update(e.x, e.y, e.z, this.viewRadius + this.size, this.size, this.tops, this.changed);
    this.changed = false;
    for (const c of this.live.values()) c.view.cull(sight);
    this.forest.cull(sight);
    this.parked.cull(sight);
  }

  private tops = (cx: number, cz: number): Float32Array | undefined => this.live.get(key(cx, cz))?.data.tops;

  setFocus(p: { x: number; y: number; z: number }): void {
    this.focus.set(p.x, p.y, p.z);
  }

  /** Distance from a point to a chunk's box. */
  private distance(cx: number, cz: number, x: number, z: number): number {
    const dx = Math.max(cx * this.size - x, 0, x - (cx + 1) * this.size);
    const dz = Math.max(cz * this.size - z, 0, z - (cz + 1) * this.size);
    return Math.hypot(dx, dz);
  }

  fixedUpdate(): void {
    this.snow.relax();
  }

  update(dt: number): void {
    const { x, z } = this.focus;
    this.clock.value += dt;
    this.snow.follow(x, z);
    this.snow.flush();
    this.ground.uSnowAt.value.set(x, z, 1 / this.snow.span);
    // Fine tiles are picked again every few metres.
    const moved = Math.hypot(x - this.detailAt.x, z - this.detailAt.y) > 2.5;
    if (moved) this.detailAt.set(x, z);
    // One upload per frame keeps the frame time flat.
    this.ready.sort((a, b) => this.distance(b.cx, b.cz, x, z) - this.distance(a.cx, a.cz, x, z));
    const next = this.ready.pop();
    if (next) this.attach(next);
    if (moved || next)
      for (const c of this.live.values()) c.view.setFocus(x - c.data.cx * this.size, z - c.data.cz * this.size);

    for (const [k, c] of this.live) {
      const d = this.distance(c.data.cx, c.data.cz, x, z);
      if (d > this.reach(c.data.cx, c.data.cz, x, z) + HYSTERESIS) {
        this.keep(k, c.data);
        this.changed = true;
        c.view.dispose();
        c.collider?.dispose();
        this.live.delete(k);
        this.streets.remove(k);
        this.night.touch();
        this.parked.touch();
        continue;
      }
      c.view.setDistance(d);
      if (d < COLLIDER_RADIUS) c.collider ??= new ChunkCollider(this.physics.world, c.data, this.manifest);
      else if (d > COLLIDER_RADIUS + 60 && c.collider) {
        c.collider.dispose();
        c.collider = null;
      }
    }
    this.request(x, z);
    this.night.update(dt, x, z, this.lamps);
    this.parked.follow();
    this.parked.update(x, z, this.lots());
    this.forest.update(this.clock.value, this.focus, this.groves());
    this.poles.update(x, z, this.polesNear);
  }

  private request(x: number, z: number): void {
    const r = this.viewRadius, want: [number, number, number][] = [];
    for (let cz = Math.floor((z - r) / this.size); cz <= Math.floor((z + r) / this.size); cz++)
      for (let cx = Math.floor((x - r) / this.size); cx <= Math.floor((x + r) / this.size); cx++) {
        const k = key(cx, cz), d = this.distance(cx, cz, x, z);
        if (d > this.reach(cx, cz, x, z) || !this.available.has(k) || this.live.has(k) || this.pending.has(k)) continue;
        if ((this.failed.get(k) ?? 0) > performance.now()) continue;
        want.push([d, cx, cz]);
      }
    want.sort((a, b) => a[0] - b[0]);
    for (const [, cx, cz] of want) {
      const k = key(cx, cz), old = this.shelf.get(k);
      if (old) {
        this.shelf.delete(k);
        this.pending.add(k);
        this.ready.push(old);
        continue;
      }
      if (this.loader.capacity <= 0) continue;
      this.pending.add(k);
      this.loader.request(cx, cz).then(
        (c) => { this.ready.push(c); },
        (e) => {
          console.warn('Chunk failed, will retry', e);
          this.pending.delete(k);
          this.failed.set(k, performance.now() + 3000);
        });
    }
  }

  private keep(k: string, data: BuiltChunk): void {
    this.shelf.set(k, data);
    for (const first of this.shelf.keys()) {
      if (this.shelf.size <= SHELF) break;
      this.shelf.delete(first);
    }
  }

  private attach(data: BuiltChunk): void {
    const k = key(data.cx, data.cz);
    this.changed = true;
    this.pending.delete(k);
    const view = new ChunkView(data, this.shared);
    this.scene.add(view.group);
    this.night.touch();
    this.forest.touch();
    this.parked.touch();
    this.streets.add(k, data.cx * this.size, data.cz * this.size, data.lanes, signalSpots(data, this.manifest, data.cx * this.size, data.cz * this.size), stopSpots(data, this.manifest, data.cx * this.size, data.cz * this.size));
    this.live.set(k, { data, view, ledge: new Ledge(data.heights, data.ledges, this.manifest.terrainCell, this.size), collider: null, surface: new SurfaceSampler(data.mask, data.maskSize, this.size, data.relief) });
  }

  private chunkAt(x: number, z: number): LiveChunk | undefined {
    return this.live.get(key(Math.floor(x / this.size), Math.floor(z / this.size)));
  }

  /** True when the ground under and next to a point can carry a car. */
  isSolid(x: number, z: number): boolean {
    return [-20, 20].every((dx) => [-20, 20].every((dz) => {
      const k = key(Math.floor((x + dx) / this.size), Math.floor((z + dz) / this.size));
      return !this.available.has(k) || !!this.live.get(k)?.collider;
    }));
  }

  /** The map goes on here, but is not loaded yet. */
  unloaded = (x: number, z: number): boolean => [-1, 1].some((dx) => [-1, 1].some((dz) => this.exists(x + dx, z + dz) && !this.chunkAt(x + dx, z + dz)));

  /** Loaded pavements, for people on foot. */
  *pavements() {
    for (const [key, { data: d }] of this.live) yield { key, x: d.cx * this.size, z: d.cz * this.size, points: d.lanes.walkPoints, start: d.lanes.walkStart, strolls: d.lanes.strolls, zebras: d.lanes.zebras };
  }

  /** False past the edge of the built map. */
  loaded(x: number, z: number): boolean {
    return !!this.chunkAt(x, z);
  }

  exists(x: number, z: number): boolean {
    return this.available.has(key(Math.floor(x / this.size), Math.floor(z / this.size)));
  }

  height = (x: number, z: number): number => {
    const c = this.chunkAt(x, z);
    if (!c) return 0;
    return c.ledge.height(x - c.data.cx * this.size, z - c.data.cz * this.size);
  };

  /** Top of a platform here, -Infinity where there is none. */
  platform(x: number, z: number): number {
    let top = -Infinity;
    // A triangle belongs to one chunk and may reach into the next.
    const S = this.size, cx = Math.floor(x / S), cz = Math.floor(z / S), u = x - cx * S, v = z - cz * S;
    for (let j = v < REACH ? -1 : 0; j <= (v > S - REACH ? 1 : 0); j++) for (let i = u < REACH ? -1 : 0; i <= (u > S - REACH ? 1 : 0); i++) {
      const tops = this.chunkAt((cx + i + 0.5) * S, (cz + j + 0.5) * S)?.data.platforms.tops;
      if (tops?.length) top = Math.max(top, platformAt(tops, u - i * S, v - j * S));
    }
    return top;
  }

  /** `y` tells a bridge deck from the ground below it. */
  surfaceAt = (x: number, y: number, z: number): Surface => {
    const c = this.chunkAt(x, z);
    if (!c) return SURFACES.loose;
    if (this.platform(x, z) > -Infinity) return SURFACES.packed;
    if (y > this.height(x, z) + 0.6) return SURFACES.asphalt;
    return c.surface.at(x - c.data.cx * this.size, z - c.data.cz * this.size, x, z);
  };

  /** Where cars drive, kerb to kerb. */
  isRoad = (x: number, z: number): boolean => {
    const c = this.chunkAt(x, z);
    return !!c && c.surface.roadDepth(x - c.data.cx * this.size, z - c.data.cz * this.size) > 0.2;
  };

  /** Kerb and untouched snow at a point. Nothing on bridges. */
  shapeAt(x: number, y: number, z: number, out: GroundShape): GroundShape {
    const c = this.chunkAt(x, z);
    if (c && this.onGround(x, y, z)) return c.surface.shape(x - c.data.cx * this.size, z - c.data.cz * this.size, x, z, out);
    out.hard = out.bank = out.loose = 0;
    return out;
  }

  /** False on a bridge deck or a platform. */
  onGround(x: number, y: number, z: number): boolean {
    return y < this.height(x, z) + 0.6 && this.platform(x, z) === -Infinity;
  }

  /** Ground and snow before any car came. */
  private snowBase = (x: number, z: number, out: SnowBase): boolean => {
    const c = this.chunkAt(x, z);
    if (!c) return false;
    const s = c.surface.shape(x - c.data.cx * this.size, z - c.data.cz * this.size, x, z, this.shape);
    out.ground = this.height(x, z);
    out.floor = s.hard - s.loose;
    out.depth = s.bank + s.loose;
    return true;
  };

  /** Name of the street under a point, or '' when off any named street. */
  streetAt(x: number, z: number): string {
    const c = this.chunkAt(x, z);
    if (!c) return '';
    const { xy, start, name, width } = c.data.ways;
    const px = x - c.data.cx * this.size, pz = z - c.data.cz * this.size;
    let best = 6, found = 0;
    for (let w = 0; w < name.length; w++) {
      if (!name[w]) continue;
      for (let i = start[w] + 1; i < start[w + 1]; i++) {
        const ax = xy[i * 2 - 2], az = xy[i * 2 - 1], dx = xy[i * 2] - ax, dz = xy[i * 2 + 1] - az;
        const t = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
        const d = Math.hypot(px - ax - t * dx, pz - az - t * dz) - width[w] / 2;
        if (d < best) {
          best = d;
          found = name[w];
        }
      }
    }
    return this.manifest.names[found];
  }

  /** Edges of steep roofs around a point. */
  *eaves(x: number, z: number, reach: number): Iterable<Eave> {
    for (const { data: d } of this.live.values()) {
      if (this.distance(d.cx, d.cz, x, z) > reach) continue;
      const ox = d.cx * this.size, oz = d.cz * this.size, e = d.eaves;
      for (let i = 0; i < e.length; i += EAVE_STRIDE) {
        if (Math.hypot((e[i] + e[i + 2]) / 2 + ox - x, (e[i + 1] + e[i + 3]) / 2 + oz - z) > reach + 30) continue;
        yield { ax: e[i] + ox, az: e[i + 1] + oz, bx: e[i + 2] + ox, bz: e[i + 3] + oz, y: e[i + 4], nx: e[i + 5], nz: e[i + 6], steep: e[i + 7] };
      }
    }
  }

  /** Shared model of a prop. */
  prop(kind: string): PropAsset {
    return this.shared.props[kind];
  }

  /** Parked cars that slide after a hit. */
  loose() {
    return this.parked.loose();
  }

  private *lots() {
    for (const { data: d } of this.live.values()) yield { x: d.cx * this.size, z: d.cz * this.size, cars: d.cars };
  }

  private *groves(): Iterable<Grove> {
    const { x, z } = this.focus;
    for (const { data: d } of this.live.values()) {
      if (this.distance(d.cx, d.cz, x, z) > 130) continue;
      for (const kind of ['tree', 'conifer', 'bush'] as PlantKind[]) {
        const k = this.manifest.propKinds.indexOf(kind);
        if (k >= 0) yield { x: d.cx * this.size, z: d.cz * this.size, kind, props: d.props, from: d.propStart[k], to: d.propStart[k + 1] };
      }
    }
  }

  private lamps = (each: (l: LampSpot) => void): void => {
    const spot = { x: 0, y: 0, z: 0, high: 8 }, kinds = this.manifest.propKinds;
    for (const [kind, high, out] of [['lamp', 8, 1.4], ['lamp_low', 4, 0]] as const) {
      const k = kinds.indexOf(kind);
      if (k < 0) continue;
      for (const { data: d } of this.live.values())
        for (let i = d.propStart[k]; i < d.propStart[k + 1]; i++) {
          const [x, y, z, , yaw] = d.props.subarray(i * 5, i * 5 + 5);
          spot.x = d.cx * this.size + x + Math.cos(yaw) * out;
          spot.y = y;
          spot.z = d.cz * this.size + z - Math.sin(yaw) * out;
          spot.high = high;
          each(spot);
        }
    }
  };

  private polesNear = (x: number, z: number, r: number): [number, number, number, number][] => {
    const out: [number, number, number, number][] = [];
    for (const c of this.live.values()) {
      if (this.distance(c.data.cx, c.data.cz, x, z) > r) continue;
      const ox = c.data.cx * this.size, oz = c.data.cz * this.size, p = c.data.props;
      this.manifest.propKinds.forEach((kind, k) => {
        const radius = this.shared.props[kind]?.radius ?? 0;
        if (!radius) return;
        for (let i = c.data.propStart[k]; i < c.data.propStart[k + 1]; i++) {
          const wx = p[i * 5] + ox, wz = p[i * 5 + 2] + oz;
          if (Math.abs(wx - x) < r && Math.abs(wz - z) < r) out.push([wx, p[i * 5 + 1], wz, radius]);
        }
      });
    }
    return out;
  };
}
