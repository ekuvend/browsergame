import type { Quality } from '../config/quality';

const TARGET_MS = 1000 / 58;

/**
 * What to give up first when the frame is late. Each step is [share of full
 * resolution, savings in the post pipeline]; view distance goes last.
 */
const LADDER: [scale: number, thrift: number][] = [[1, 0], [0.9, 0], [0.9, 1], [0.8, 1], [0.8, 2], [0.72, 2], [0.72, 3], [0.64, 3]];

/** Trades mirrors, resolution, smear, mist and then view distance for a steady frame rate. */
export class QualityGovernor {
  viewRadius: number;
  private step = 0;
  private acc = 0;
  private frames = 0;
  private calm = 0;
  private long = 0;
  /** Seconds to wait before climbing; grows each time a climb fails. */
  private patience = 6;
  private climbed = Infinity;

  constructor(private quality: Quality, private apply: (scale: number, viewRadius: number, thrift: number) => void) {
    this.viewRadius = quality.viewRadius;
  }

  get scale(): number {
    return LADDER[this.step][0];
  }

  get thrift(): number {
    return LADDER[this.step][1];
  }

  /** Feed with real frame time. Decides once a second. */
  frame(dt: number): void {
    // One long frame is a tab switch; several in a row are a slow machine.
    this.long = dt >= 0.25 ? this.long + 1 : 0;
    if (dt >= 0.25 && this.long < 4) return;
    this.acc += dt;
    this.frames++;
    if (this.acc < 1) return;
    const ms = (this.acc / this.frames) * 1000, before = this.step * 1e4 + this.viewRadius;
    this.acc = this.frames = 0;
    this.climbed++;
    if (ms > TARGET_MS * 1.15) {
      this.calm = 0;
      // The last climb was too much: do not see-saw.
      if (this.climbed < 8) this.patience = Math.min(60, this.patience * 2);
      this.climbed = Infinity;
      if (this.step < LADDER.length - 1) this.step += ms > TARGET_MS * 1.7 && this.step < LADDER.length - 2 ? 2 : 1;
      else this.viewRadius = Math.max(400, this.viewRadius - 100);
    } else if (ms < TARGET_MS * 1.03 && ++this.calm > this.patience) {
      // Climb back slowly; view distance first.
      this.calm = this.climbed = 0;
      if (this.viewRadius < this.quality.viewRadius) this.viewRadius = Math.min(this.quality.viewRadius, this.viewRadius + 100);
      else if (this.step) this.step--;
    }
    if (before !== this.step * 1e4 + this.viewRadius) this.apply(this.scale, this.viewRadius, this.thrift);
  }
}
