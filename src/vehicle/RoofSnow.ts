import * as THREE from 'three';
import { CELL, type CarTop } from './snowCover';

/** Snow falls faster here than outside, or nobody would see it: m per second at the most. */
const FALL = 0.00030;
/** Mean size of a plate the sheet breaks into, m. */
const PLATE = 0.36;
/** What holds a plate on cold paint, and the share that is left over a warm cabin, m/s2. */
const HOLD = [6, 15], WARM = 0.48;
/** Friction of a sliding plate on paint and on the wet windscreen. */
const SLIDE = 0.16, GLASS = 0.10;
const G = 9.81;

/** What the car does to its load in one frame. */
export interface Ride {
  /** Falling snow, share of the most. */
  snowfall: number;
  /** Forward speed, m/s. */
  speed: number;
  /** Gravity less the car's own acceleration, in the frame of the car, m/s2. At rest on level ground (0, -9.81, 0). */
  felt: THREE.Vector3;
  /** Speed lost in a knock this frame, m/s. */
  knock: number;
  /** Frame of the model in the world, and how that frame moves, m/s. */
  pose: THREE.Matrix4;
  velocity: THREE.Vector3;
  /** Height of the ground. */
  ground: (x: number, z: number) => number;
}

interface Slab {
  mesh: THREE.Mesh<THREE.BufferGeometry>;
  /** Snow in it, m3. */
  volume: number;
  /** Model frame while it lies on the car, world once it has left. */
  at: THREE.Vector3;
  go: THREE.Vector3;
  spin: THREE.Vector3;
  turn: THREE.Quaternion;
  /** Turn about the upright while it slides. */
  yaw: number;
  twist: number;
  free: boolean;
  age: number;
  /** Seconds it has lain still, or been in the wind. */
  rest: number;
  left: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Snow on the roof and the boot. New snow settles on it, wind takes the loose
 * top away, and the sheet itself breaks into plates that let go when the car
 * brakes, turns or is knocked harder than they stick. A loose plate slides over
 * the real shape of the car, down the windscreen if it must, and falls off.
 */
export class RoofSnow {
  /** Lies in the model frame: the sheet and the plates that still slide on the car. */
  readonly onCar = new THREE.Group();
  /** World frame: plates in the air. */
  readonly inAir = new THREE.Group();
  /** A plate broke up: place, speed, m3 of snow. */
  onBreak: (at: THREE.Vector3, go: THREE.Vector3, volume: number) => void = () => {};
  /** A plate lies on the windscreen at model x, y. */
  onGlass: (x: number, y: number, dt: number) => void = () => {};
  /** Loose snow the wind takes now, m3 per second. */
  blown = 0;
  /** 0 a cold roof .. 1 the heater has run for a while. */
  warm = 0;
  /** Settled snow and what fell since, m. */
  readonly crust: Float32Array;
  readonly fresh: Float32Array;
  readonly slabs: Slab[] = [];
  private cap: Float32Array;
  private plate: Int16Array;
  private bond: number[] = [];
  private load: number[] = [];
  private cells: number[][] = [];
  private beside: Set<number>[] = [];
  private ids: number[] = [];
  private vertex: Int32Array;
  private sheet: THREE.Mesh<THREE.BufferGeometry>;
  private stale = 0;
  private felt = new THREE.Vector3(0, -G, 0);
  private n = new THREE.Vector3();
  private v = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private back = new THREE.Matrix4();
  private up = new THREE.Vector3(0, 1, 0);

  constructor(private car: CarTop, private material: THREE.Material, private random: () => number = Math.random) {
    const { w, h, holds } = car;
    this.crust = car.sheet();
    this.cap = car.sheet(1.9);
    this.fresh = new Float32Array(w * h);
    this.plate = new Int16Array(w * h).fill(-1);
    this.vertex = new Int32Array(w * h).fill(-1);
    this.split();

    const index: number[] = [], id = (k: number) => {
      if (this.vertex[k] < 0) this.vertex[k] = this.ids.push(k) - 1;
      return this.vertex[k];
    };
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
      const k = j * w + i;
      if (!holds[k] || !holds[k + 1] || !holds[k + w] || !holds[k + w + 1]) continue;
      const a = id(k), b = id(k + 1), c = id(k + w), d = id(k + w + 1);
      index.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.ids.length * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.ids.length * 3), 3));
    g.setIndex(index);
    this.sheet = new THREE.Mesh(g, material);
    this.sheet.castShadow = this.sheet.receiveShadow = true;
    this.sheet.frustumCulled = false;
    this.onCar.add(this.sheet);
    this.redraw();
  }

  /** As it was in the morning. */
  reset(): void {
    this.crust.set(this.car.sheet());
    this.fresh.fill(0);
    this.load.fill(0);
    for (const s of this.slabs.splice(0)) this.remove(s);
    this.felt.set(0, -G, 0);
    this.redraw();
  }

  /** A lump from a house roof comes down at a point of the world. False when it misses the car. */
  catch(at: THREE.Vector3, pose: THREE.Matrix4, volume: number): boolean {
    const { car, fresh, crust } = this, p = this.v.copy(at).applyMatrix4(this.back.copy(pose).invert()), k = car.cell(p.x, p.z);
    if (k < 0 || p.y > car.top[k] + 0.08 || p.y < 0) return false;
    // It spreads over what holds snow; the rest bounces off.
    const near: number[] = [];
    for (const c of this.ids) if (Math.hypot(car.x(c % car.w) - p.x, car.z(Math.floor(c / car.w)) - p.z) < 0.28) near.push(c);
    for (const c of near) fresh[c] += Math.max(0, Math.min((volume / (near.length * CELL * CELL)) * (0.5 + this.random()), 0.13 - fresh[c] - crust[c])) * clamp01(car.edge[c] / 0.06);
    this.stale = 9;
    return true;
  }

  /** All snow that lies on the car, m3. */
  get volume(): number {
    let s = 0;
    for (let k = 0; k < this.crust.length; k++) s += this.crust[k] + this.fresh[k];
    return s * CELL * CELL;
  }

  /** Cuts the sheet into plates with ragged borders. */
  private split(): void {
    const { car } = this, seeds: [number, number][] = [];
    for (let z = car.z(0); z < car.z(car.h); z += PLATE) for (let x = -1.2; x < 1.2; x += PLATE)
      seeds.push([x + (this.random() - 0.5) * PLATE * 0.8, z + (this.random() - 0.5) * PLATE * 0.8]);
    const number = new Map<number, number>();
    for (let j = 0, k = 0; j < car.h; j++) for (let i = 0; i < car.w; i++, k++) {
      if (!car.holds[k]) continue;
      const x = car.x(i) + 0.022 * Math.sin(j * 1.7 + i * 0.4), z = car.z(j) + 0.022 * Math.sin(i * 1.3 + j * 0.6);
      let best = Infinity, at = 0;
      seeds.forEach(([a, b], n) => {
        const d = (x - a) ** 2 + (z - b) ** 2;
        if (d < best) [best, at] = [d, n];
      });
      if (!number.has(at)) {
        number.set(at, this.cells.length);
        this.cells.push([]);
        this.beside.push(new Set());
        this.bond.push(HOLD[0] + (HOLD[1] - HOLD[0]) * this.random());
        this.load.push(0);
      }
      const p = number.get(at)!;
      this.plate[k] = p;
      this.cells[p].push(k);
      for (const d of [1, car.w]) {
        const o = this.plate[k - d];
        if (o >= 0 && o !== p) this.beside[p].add(o), this.beside[o].add(p);
      }
    }
  }

  /** Slope of the car under a model point, as its normal; coarse on purpose, a plate is stiff. */
  private normal(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const { car } = this, e = 4 * CELL, y = (a: number, b: number) => {
      const k = car.cell(x + a, z + b);
      return k < 0 ? NaN : car.top[k];
    };
    const here = y(0, 0), rise = (a: number, b: number) => {
      const p = y(a, b), m = y(-a, -b), up = Math.abs(p - here) < 0.14 ? p - here : NaN, down = Math.abs(here - m) < 0.14 ? here - m : NaN;
      return Number.isNaN(up) ? (Number.isNaN(down) ? 0 : down / e) : Number.isNaN(down) ? up / e : (up + down) / (2 * e);
    };
    return out.set(-rise(e, 0), 1, -rise(0, e)).normalize();
  }

  update(dt: number, ride: Ride): void {
    if (dt <= 0) return;
    const { crust, fresh, cap } = this, run = Math.abs(ride.speed);
    this.warm = clamp01(this.warm + dt / 150);
    this.felt.lerp(ride.felt, 1 - Math.exp(-dt * 11));

    // Flakes settle where there is room; the faster the car, the more fly over it. Wind takes the loose top.
    const land = ride.snowfall * FALL * clamp01(1 - run / 15) * dt, gale = clamp01((run - 8) / 18) ** 2, settle = Math.min(1, dt / 90);
    let blown = 0;
    for (const k of this.ids) {
      if (land > 0 && crust[k] + fresh[k] < cap[k]) fresh[k] += land * (0.8 + 0.4 * ((k * 7919) % 101) / 101);
      const f = fresh[k];
      if (f <= 0) continue;
      const off = Math.min(f, gale * dt * (0.0035 + f * 0.5)), set = (f - off) * settle;
      fresh[k] = f - off - set;
      crust[k] += set;
      blown += off;
    }
    this.blown = (blown * CELL * CELL) / dt;
    this.stale += land > 0 || blown > 0 ? dt : 0;

    for (let p = 0; p < this.cells.length; p++) this.strain(p, dt, run * ride.speed, ride.knock);
    for (let i = this.slabs.length - 1; i >= 0; i--) if (!this.move(this.slabs[i], dt, ride)) this.remove(this.slabs.splice(i, 1)[0]);
    if (this.stale > 0.3) this.redraw();
  }

  /** Pulls at one plate; lets it go when that lasts. */
  private strain(p: number, dt: number, wind: number, knock: number): void {
    const cells = this.cells[p], { car, crust, fresh, felt } = this;
    let deep = 0, x = 0, z = 0;
    for (const k of cells) {
      const d = crust[k] + fresh[k];
      deep += d;
      x += d * car.x(k % car.w);
      z += d * car.z(Math.floor(k / car.w));
    }
    const mean = deep / cells.length;
    if (mean < 0.006) {
      this.load[p] = 0;
      return;
    }
    x /= deep;
    z /= deep;
    const n = this.normal(x, z, this.n), pull = this.v.copy(felt).addScaledVector(n, -felt.dot(n));
    // The wind gets under a thick rim. It blows to the tail (+z).
    pull.z += wind * 0.0062 * Math.min(1.3, mean / 0.03);
    // A neighbour in the way props it up.
    let propped = false;
    const l = pull.length();
    for (const o of this.beside[p]) {
      const c = this.cells[o], m = c[c.length >> 1];
      if (crust[m] + fresh[m] < 0.008) continue;
      propped ||= (car.x(m % car.w) - x) * pull.x + (car.z(Math.floor(m / car.w)) - z) * pull.z > 0.8 * l * Math.hypot(car.x(m % car.w) - x, car.z(Math.floor(m / car.w)) - z);
    }
    // Thin snow is frozen on, a thick sheet pulls itself loose.
    const hold = this.bond[p] * (1 - (1 - WARM) * this.warm) * (propped ? 1.22 : 1) * Math.min(1.7, Math.max(0.8, Math.sqrt(0.024 / mean)));
    this.load[p] = Math.max(0, this.load[p] + (l / hold - 1) * dt * (l > hold ? 9 : 3)) + (knock > 1.5 ? (knock / 5) * (0.5 + this.random()) : 0);
    if (this.load[p] > 1) this.release(p, x, z);
  }

  /** Cuts a plate out of the sheet and makes it a body of its own. */
  private release(p: number, x: number, z: number): void {
    const { car, crust, fresh, plate } = this, base = car.cell(x, z), w = car.w;
    this.load[p] = 0;
    if (base < 0) return;
    const n = this.normal(x, z, new THREE.Vector3()), flat = new THREE.Quaternion().setFromUnitVectors(n, this.up), y0 = car.top[base];
    const position: number[] = [], index: number[] = [], id = new Map<number, number>(), v = this.v;
    const mine = (k: number) => plate[k] === p && crust[k] + fresh[k] > 0.002;
    const vertex = (k: number) => {
      let i = id.get(k);
      if (i === undefined) {
        id.set(k, (i = position.length / 3));
        const a = car.x(k % w) - x, c = car.z(Math.floor(k / w)) - z;
        for (const up of [crust[k] + fresh[k], 0]) position.push(...v.set(a, car.top[k] - y0, c).applyQuaternion(flat).setY(v.y + up).toArray());
      }
      return i;
    };
    let volume = 0;
    const S = 1, rim = new Map<number, number[]>(), side = (a: number, b: number) => {
      index.push(a, b, a + 1, b, b + 1, a + 1);
      for (const [p, q] of [[a, b], [b, a]]) (rim.get(p) ?? rim.set(p, []).get(p)!).push(q);
    };
    const full = (k: number) => mine(k) && mine(k + S) && mine(k + S * w) && mine(k + S * w + S);
    for (const k of this.cells[p]) {
      volume += (crust[k] + fresh[k]) * CELL * CELL;
      const i = k % w, j = Math.floor(k / w);
      if (i % S || j % S || !full(k)) continue;
      const a = vertex(k), b = vertex(k + S), c = vertex(k + S * w), d = vertex(k + S * w + S);
      index.push(a, c, b, b, c, d, a + 1, b + 1, c + 1, b + 1, d + 1, c + 1);
      if (!full(k - S * w)) side(a, b);
      if (!full(k + S * w)) side(d, c);
      if (!full(k - S)) side(c, a);
      if (!full(k + S)) side(b, d);
    }
    for (const k of this.cells[p]) crust[k] = fresh[k] = 0;
    this.stale = 9;
    if (index.length < 30) return;
    // The cells leave steps along the break. Snow crumbles there: round them off, lower on top than at the foot.
    for (let pass = 0; pass < 5; pass++) {
      const next = new Map<number, [number, number]>();
      for (const [i, o] of rim) next.set(i, [0, 2].map((c) => position[i * 3 + c] * 0.4 + (o.reduce((t, q) => t + position[q * 3 + c], 0) / o.length) * 0.6) as [number, number]);
      for (const [i, [a, c]] of next) [position[i * 3], position[i * 3 + 2], position[i * 3 + 3], position[i * 3 + 5]] = [a, c, a * 1.03, c * 1.03];
    }
    for (const i of rim.keys()) position[i * 3 + 1] -= (position[i * 3 + 1] - position[i * 3 + 4]) * (0.3 + 0.35 * this.random());
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, this.material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.onCar.add(mesh);
    this.slabs.push({ mesh, volume, at: new THREE.Vector3(x, y0, z), go: new THREE.Vector3(), spin: new THREE.Vector3(), turn: new THREE.Quaternion(), yaw: 0, twist: (this.random() - 0.5) * 1.2, free: false, age: 0, rest: 0, left: 1 });
  }

  /** One frame of a loose plate. False when it is gone. */
  private move(s: Slab, dt: number, ride: Ride): boolean {
    s.age += dt;
    if (s.free) return this.fly(s, dt, ride);
    const { car, felt } = this, steps = Math.ceil(dt * 120), d = dt / steps;
    for (let i = 0; i < steps; i++) {
      const k = car.cell(s.at.x, s.at.z), lies = k < 0 ? 0 : this.crust[k] + this.fresh[k], floor = k < 0 ? -Infinity : car.top[k] + lies;
      if (floor < s.at.y - 0.05) return this.leave(s, ride);
      const n = this.normal(s.at.x, s.at.z, this.n), glass = n.y < 0.9 && s.at.z < 0, press = Math.max(0, -felt.dot(n));
      const a = this.v.copy(felt).addScaledVector(n, -felt.dot(n));
      a.z += ride.speed * Math.abs(ride.speed) * 0.0062;
      const rub = (glass ? GLASS : SLIDE) * press, v = s.go.length();
      if (v < 0.05 && a.length() < rub * 1.3) {
        s.go.set(0, 0, 0);
        s.rest += d;
      } else {
        s.rest = 0;
        s.go.addScaledVector(a, d);
        // Friction can stop it, not turn it round.
        s.go.multiplyScalar(Math.max(0, 1 - (rub * d) / Math.max(s.go.length(), 1e-4)));
        s.go.addScaledVector(n, -s.go.dot(n));
        s.yaw += s.twist * Math.min(1, v) * d;
      }
      s.at.addScaledVector(s.go, d);
      const now = car.cell(s.at.x, s.at.z);
      if (now >= 0 && car.top[now] > s.at.y - 0.12) s.at.y = Math.max(car.top[now] + lies, s.at.y - 2.5 * d);
      if (glass) this.onGlass(s.at.x, s.at.y, d);
      // It wears away on the warm glass and over the engine.
      if (s.at.z < -0.45) s.left -= d * (glass ? 0.10 : 0.025);
    }
    if (s.left < 0.25) return false;
    this.n.copy(this.normal(s.at.x, s.at.z, this.n));
    s.turn.slerp(this.q.setFromUnitVectors(this.up, this.n), Math.min(1, dt * 14));
    s.mesh.position.copy(s.at);
    s.mesh.quaternion.copy(s.turn).multiply(this.q.setFromAxisAngle(this.up, s.yaw));
    s.mesh.scale.set(0.6 + 0.4 * s.left, s.left, 0.6 + 0.4 * s.left);
    return true;
  }

  private leave(s: Slab, ride: Ride): boolean {
    s.free = true;
    s.rest = 0;
    s.at.applyMatrix4(ride.pose);
    this.q.setFromRotationMatrix(ride.pose);
    s.turn.copy(s.mesh.quaternion).premultiply(this.q);
    s.spin.set(s.go.z * 1.8, 0, -s.go.x * 1.8).applyQuaternion(this.q);
    s.go.applyQuaternion(this.q).add(ride.velocity);
    this.inAir.add(s.mesh);
    return this.fly(s, 0, ride);
  }

  private fly(s: Slab, dt: number, ride: Ride): boolean {
    s.go.y -= G * dt;
    const fast = Math.hypot(s.go.x, s.go.z);
    s.go.x *= 1 - Math.min(0.9, dt * 0.05 * fast);
    s.go.z *= 1 - Math.min(0.9, dt * 0.05 * fast);
    s.at.addScaledVector(s.go, dt);
    // Not through the car it came from.
    const p = this.v.copy(s.at).applyMatrix4(this.back.copy(ride.pose).invert()), k = this.car.cell(p.x, p.z);
    if (k >= 0 && p.y > 0.3 && p.y < this.car.top[k]) {
      s.at.copy(p.setY(this.car.top[k] + 0.01)).applyMatrix4(ride.pose);
      s.go.lerp(ride.velocity, 0.5);
      s.go.y = Math.max(s.go.y, ride.velocity.y);
    }
    const a = s.spin.length() * dt;
    if (a > 0) s.turn.premultiply(this.q.setFromAxisAngle(this.v.copy(s.spin).normalize(), a));
    // A gale tears it apart in the air, the ground does it in any case.
    s.rest += fast > 13 ? dt * (fast / 13) : 0;
    if (s.rest > 0.45 || s.at.y < ride.ground(s.at.x, s.at.z) + 0.05) {
      this.onBreak(s.at, s.go, s.volume * s.left);
      return false;
    }
    s.mesh.position.copy(s.at);
    s.mesh.quaternion.copy(s.turn);
    return s.age < 90;
  }

  private remove(s: Slab): void {
    s.mesh.removeFromParent();
    s.mesh.geometry.dispose();
  }

  /** Writes the sheet to its mesh. */
  private redraw(): void {
    const { car, crust, fresh, ids } = this, w = car.w, g = this.sheet.geometry, p = g.getAttribute('position') as THREE.BufferAttribute, n = g.getAttribute('normal') as THREE.BufferAttribute;
    this.stale = 0;
    // A thin veil shows in patches first: the paint is not even, and the bare sheet lies just under it.
    const high = (k: number) => car.top[k] + crust[k] + fresh[k] - 0.0035 - 0.0035 * (((k * 7919) % 101) / 101) * clamp01(1 - crust[k] / 0.008);
    const y = (k: number, from: number) => (this.vertex[k] < 0 ? from : high(k));
    for (let i = 0; i < ids.length; i++) {
      const k = ids[i], h = high(k);
      p.setXYZ(i, car.x(k % w), h, car.z(Math.floor(k / w)));
      const a = (y(k - 1, h) - y(k + 1, h)) / (2 * CELL), b = (y(k - w, h) - y(k + w, h)) / (2 * CELL), l = 1 / Math.hypot(a, 1, b);
      n.setXYZ(i, a * l, l, b * l);
    }
    p.needsUpdate = n.needsUpdate = true;
  }
}
