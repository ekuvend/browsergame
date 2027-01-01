import * as THREE from 'three';
import type { NightLights } from '../render/NightLights';

/** Edge of a sloped roof in the world: both ends, height, which way is out, how steep. */
export interface Eave { ax: number; az: number; bx: number; bz: number; y: number; nx: number; nz: number; steep: number }

/** What a fall needs to know and who wants to hear of it. */
export interface FallHost {
  eaves: (x: number, z: number, reach: number) => Iterable<Eave>;
  ground: (x: number, z: number) => number;
  /** A lump hits the ground, m3. `first` of its fall. */
  land: (at: THREE.Vector3, go: THREE.Vector3, volume: number, first: boolean) => void;
  /** Takes a lump that meets the car; false when it missed. */
  onCar: (at: THREE.Vector3, go: THREE.Vector3, volume: number) => boolean;
  /** Snow dust on the way down. */
  dust: (at: THREE.Vector3, go: THREE.Vector3) => void;
}

interface Lump { at: THREE.Vector3; go: THREE.Vector3; size: THREE.Vector3; axis: THREE.Vector3; turn: number; spin: number; wait: number; edge: Eave; free: boolean; first: boolean }

const MOST = 130, G = 9.81;
/** Falls happen this near, and about this often, s. */
const REACH = 60, EVERY = [16, 38];

/** Now and then the snow on a steep roof lets go and comes down in front of the house. */
export class RoofFalls {
  readonly mesh: THREE.InstancedMesh;
  readonly lumps: Lump[] = [];
  private timer = 9;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();

  constructor(private host: FallHost, night: NightLights, private random: () => number = Math.random) {
    const g = new THREE.IcosahedronGeometry(0.5, 2), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i) * 2, p.getY(i) * 2, p.getZ(i) * 2], s = (v: number) => Math.sign(v) * Math.abs(v) ** 0.85, k = 0.5 * (0.88 + 0.22 * Math.sin(x * 4.1 + z * 3) * Math.sin(y * 3 + z * 5) + 0.12 * Math.sin(x * 9 + y * 7 - z * 8));
      p.setXYZ(i, s(x) * k, s(y) * k, s(z) * k);
    }
    g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ color: 0xe2e9f1, roughness: 1 });
    m.onBeforeCompile = (s) => night.patch(s);
    this.mesh = new THREE.InstancedMesh(g, m, MOST);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  clear(): void {
    this.lumps.length = this.mesh.count = 0;
    this.timer = 9;
  }

  /** Snow comes off the nearest roof, or a random one within `reach`. False when there is none. */
  drop(x: number, z: number, reach: number, nearest = false): boolean {
    let best: Eave | null = null, score = Infinity;
    for (const e of this.host.eaves(x, z, reach)) {
      const dx = e.bx - e.ax, dz = e.bz - e.az, t = Math.min(1, Math.max(0, ((x - e.ax) * dx + (z - e.az) * dz) / (dx * dx + dz * dz))), px = e.ax + dx * t, pz = e.az + dz * t;
      const d = Math.hypot(px - x, pz - z), high = e.y - this.host.ground(px + e.nx, pz + e.nz);
      // Only the side one can see.
      if (d > reach || high < 2.5 || high > 30 || (x - px) * e.nx + (z - pz) * e.nz < 0) continue;
      const s = nearest ? d : this.random();
      if (s < score) [score, best] = [s, e];
    }
    if (!best) return false;
    const e = best, l = Math.hypot(e.bx - e.ax, e.bz - e.az), wide = Math.min(l, 2 + this.random() * 5), ux = (e.bx - e.ax) / l, uz = (e.bz - e.az) / l;
    const near = Math.min(l - wide / 2, Math.max(wide / 2, (x - e.ax) * ux + (z - e.az) * uz)), mid = nearest ? near : wide / 2 + this.random() * (l - wide);
    const n = Math.min(MOST - this.lumps.length, Math.round(wide * 9)), down = 1 / Math.hypot(1, e.steep);
    for (let i = 0; i < n; i++) {
      const along = mid + (this.random() - 0.5) * wide, up = 0.2 + this.random() * 1.6;
      // A few big plates and a lot of crumbs.
      const big = 0.10 + 0.95 * this.random() ** 3.2, flat = 0.25 + 0.35 * this.random();
      this.lumps.push({
        at: new THREE.Vector3(e.ax + ux * along - e.nx * up * down, e.y + up * down * e.steep + 0.06, e.az + uz * along - e.nz * up * down), go: new THREE.Vector3(),
        size: new THREE.Vector3(big * (0.8 + 0.5 * this.random()), Math.min(0.24, big * (0.35 + flat)), big * (0.7 + 0.5 * this.random())), axis: new THREE.Vector3(this.random() - 0.5, 0.3 * (this.random() - 0.5), this.random() - 0.5).normalize(),
        turn: 0, spin: 1 + 4 * this.random(), wait: Math.abs(along - mid) * 0.12 + this.random() * 0.35, edge: e, free: false, first: i === 0,
      });
    }
    return n > 0;
  }

  update(dt: number, x: number, z: number): void {
    if (dt > 0 && (this.timer -= dt) < 0) this.timer = this.drop(x, z, REACH) ? EVERY[0] + (EVERY[1] - EVERY[0]) * this.random() : 5;
    for (let i = this.lumps.length - 1; i >= 0 && dt > 0; i--) {
      const l = this.lumps[i], e = l.edge;
      if ((l.wait -= dt) > 0) continue;
      if (!l.free) {
        // Down the slope on a film of water.
        const c = 1 / Math.hypot(1, e.steep), a = G * Math.max(0.12, e.steep * c - 0.16 * c);
        l.go.x += e.nx * a * c * dt;
        l.go.z += e.nz * a * c * dt;
        l.go.y -= a * e.steep * c * dt;
        l.free = (l.at.x - e.ax) * e.nx + (l.at.z - e.az) * e.nz > 0;
      } else {
        l.go.y -= G * dt;
        l.turn += l.spin * dt;
        if (this.random() < dt * 4) this.host.dust(l.at, l.go);
      }
      l.at.addScaledVector(l.go, dt);
      const volume = l.size.x * l.size.y * l.size.z * 0.7, hit = l.free && this.host.onCar(l.at, l.go, volume);
      if (!hit && l.at.y > this.host.ground(l.at.x, l.at.z) + l.size.y * 0.4) continue;
      if (!hit) this.host.land(l.at, l.go, volume, l.first);
      this.lumps.splice(i, 1);
    }
    let n = 0;
    for (const l of this.lumps) {
      const e = l.edge;
      // It lies flat on the roof, then tumbles.
      this.q.setFromAxisAngle(l.axis, l.turn);
      const lean = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(e.nx * e.steep, 1, e.nz * e.steep).normalize());
      this.mesh.setMatrixAt(n++, this.m.compose(l.at, this.q.multiply(lean), l.size));
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    if (n) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
