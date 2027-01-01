/** Cells per chunk side of the height map that hides things, and metres per cell. */
export const TOP_CELLS = 128;
const NONE = -1e3;

/** Marks where a house stands, and how high at least, one sample per metre. */
export class Cover {
  private high: Float32Array;

  constructor(private size: number) {
    this.high = new Float32Array(size * size).fill(NONE);
  }

  /** A piece of roof seen from above: x, y, z of its corners. `open` = air below it, so it hides nothing. */
  tri(a: ArrayLike<number>, b: ArrayLike<number>, c: ArrayLike<number>, open = false): void {
    const n = this.size, area = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    if (Math.abs(area) < 1e-6) return;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(n - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const z0 = Math.max(0, Math.floor(Math.min(a[2], b[2], c[2]))), z1 = Math.min(n - 1, Math.ceil(Math.max(a[2], b[2], c[2])));
    for (let j = z0; j <= z1; j++)
      for (let i = x0; i <= x1; i++) {
        const x = i + 0.5, z = j + 0.5;
        const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / area, v = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / area;
        if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
        const k = j * n + i;
        if (open) this.high[k] = Infinity;
        else if (this.high[k] !== Infinity) this.high[k] = Math.max(this.high[k], a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v);
      }
  }

  /**
   * Lowest thing that blocks the view in each cell: the roof where a house fills
   * all of the cell, else the ground. `heights` is the chunk's 4 m grid.
   */
  build(heights: Float32Array, cell: number): Float32Array<ArrayBuffer> {
    const out = new Float32Array(TOP_CELLS * TOP_CELLS), step = this.size / TOP_CELLS, w = this.size / cell + 3;
    for (let r = 0; r < TOP_CELLS; r++)
      for (let c = 0; c < TOP_CELLS; c++) {
        const o = (Math.floor((r * step) / cell) + 1) * w + Math.floor((c * step) / cell) + 1;
        const ground = Math.min(heights[o], heights[o + 1], heights[o + w], heights[o + w + 1]) - 0.2;
        let roof = Infinity;
        for (let j = 0; j < step; j++)
          for (let i = 0; i < step; i++) {
            const h = this.high[(r * step + j) * this.size + c * step + i];
            roof = Math.min(roof, h === Infinity ? NONE : h);
          }
        out[r * TOP_CELLS + c] = Math.max(ground, roof - 0.4);
      }
    return out;
  }
}
