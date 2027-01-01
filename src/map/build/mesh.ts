/** Growable triangle mesh with the vertex layout of the structure material. */
export interface MeshData {
  position: Float32Array<ArrayBuffer>;
  normal: Int8Array<ArrayBuffer>;
  /** rgb + style id (see STYLE). */
  tint: Uint8Array<ArrayBuffer>;
  /** metres along wall, metres above the ground floor, wall length, wall height */
  wall: Float32Array<ArrayBuffer>;
  /** ground at both ends of the wall, metres above the ground floor */
  foot: Float32Array<ArrayBuffer>;
  index: Uint32Array<ArrayBuffer>;
}

export const STYLE = { plain: 0, homes: 1, office: 2, hall: 3, stone: 4, snow: 5, fence: 6, timber: 7, panel: 8, road: 9, church: 10, roof: 11, pane: 12, brick: 13, trod: 14 } as const;

/** Style byte with the floor count the map knows for a wall, 0 = not known. */
export const withFloors = (style: number, floors: number): number => style + 16 * (floors < 16 ? floors : 0);

export type Rgb = readonly [number, number, number];

export class MeshBuilder {
  /** Chimneys with a fire below: x, y, z. */
  readonly smoke: number[] = [];
  private p: number[] = [];
  private n: number[] = [];
  private t: number[] = [];
  private w: number[] = [];
  private g: number[] = [];
  private i: number[] = [];

  get count(): number {
    return this.p.length / 3;
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: Rgb, style: number, u = 0, v = 0, len = 0, h = 0,
         ground0 = 0, ground1 = 0): number {
    this.p.push(x, y, z);
    this.n.push(nx * 127, ny * 127, nz * 127, 0);
    this.t.push(c[0], c[1], c[2], style);
    this.w.push(u, v, len, h);
    this.g.push(ground0, ground1);
    return this.p.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.i.push(a, b, c);
  }

  /** Vertical wall from a to b. It faces right of the walk direction (y up). */
  wall(ax: number, az: number, bx: number, bz: number, y0a: number, y0b: number, y1a: number, y1b: number,
       c: Rgb, style: number, u0 = 0, len?: number, foot = Math.min(y0a, y0b), height = Math.max(y1a, y1b) - foot,
       ga = 0, gb = 0): void {
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 1e-3) return;
    const nx = -(bz - az) / l, nz = (bx - ax) / l;
    const full = len ?? l;
    const a0 = this.vertex(ax, y0a, az, nx, 0, nz, c, style, u0, y0a - foot, full, height, ga, gb);
    const b0 = this.vertex(bx, y0b, bz, nx, 0, nz, c, style, u0 + l, y0b - foot, full, height, ga, gb);
    const b1 = this.vertex(bx, y1b, bz, nx, 0, nz, c, style, u0 + l, y1b - foot, full, height, ga, gb);
    const a1 = this.vertex(ax, y1a, az, nx, 0, nz, c, style, u0, y1a - foot, full, height, ga, gb);
    this.tri(a0, b0, b1);
    this.tri(a0, b1, a1);
  }

  /** Railing from a to b, seen from the right. Height on it is counted from its own foot, so rails follow a slope. */
  rail(ax: number, az: number, bx: number, bz: number, ya: number, yb: number, high: number, c: Rgb, u0 = 0): void {
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 1e-3) return;
    const nx = -(bz - az) / l, nz = (bx - ax) / l;
    const at = (x: number, y: number, z: number, u: number, v: number) => this.vertex(x, y + v, z, nx, 0, nz, c, STYLE.fence, u, v, l, high);
    const a0 = at(ax, ya, az, u0, 0), b0 = at(bx, yb, bz, u0 + l, 0), b1 = at(bx, yb, bz, u0 + l, high), a1 = at(ax, ya, az, u0, high);
    this.tri(a0, b0, b1);
    this.tri(a0, b1, a1);
  }

  build(): MeshData {
    return {
      position: new Float32Array(this.p), normal: new Int8Array(this.n), tint: new Uint8Array(this.t),
      wall: new Float32Array(this.w), foot: new Float32Array(this.g), index: new Uint32Array(this.i),
    };
  }
}

/** Plain triangles for the physics engine. */
export class ColliderBuilder {
  private p: number[] = [];
  private i: number[] = [];

  quad(ax: number, ay: number, az: number, bx: number, by: number, bz: number,
       cx: number, cy: number, cz: number, dx: number, dy: number, dz: number): void {
    const o = this.p.length / 3;
    this.p.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    this.i.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }

  tri(p: ArrayLike<number>): void {
    const o = this.p.length / 3;
    for (let k = 0; k < 9; k++) this.p.push(p[k]);
    this.i.push(o, o + 1, o + 2);
  }

  build() {
    return { vertices: new Float32Array(this.p), indices: new Uint32Array(this.i) };
  }
}
