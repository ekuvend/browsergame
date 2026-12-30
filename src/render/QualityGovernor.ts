import type { Quality } from '../config/quality';

const TARGET_MS = 1000 / 58;

/** Trades resolution, then view distance, for a steady frame rate. */
export class QualityGovernor {
  /** Share of full resolution. */
  scale = 1;
  viewRadius: number;
  private acc = 0;
  private frames = 0;
  private calm = 0;

  constructor(private quality: Quality, private apply: (scale: number, viewRadius: number) => void) {
    this.viewRadius = quality.viewRadius;
  }

  /** Feed with real frame time. Decides once a second. */
  frame(dt: number): void {
    if (dt >= 0.25) return; // tab switch, not a slow frame
    this.acc += dt;
    this.frames++;
    if (this.acc < 1) return;
    const ms = (this.acc / this.frames) * 1000;
    this.acc = this.frames = 0;
    const before = this.scale * 1e4 + this.viewRadius;
    if (ms > TARGET_MS * 1.15) {
      this.calm = 0;
      if (this.scale > 0.65) this.scale = Math.max(0.65, this.scale - 0.1);
      else this.viewRadius = Math.max(400, this.viewRadius - 100);
    } else if (ms < TARGET_MS * 1.03 && ++this.calm > 6) {
      // Climb back slowly; view distance first.
      this.calm = 0;
      if (this.viewRadius < this.quality.viewRadius) this.viewRadius = Math.min(this.quality.viewRadius, this.viewRadius + 100);
      else this.scale = Math.min(1, this.scale + 0.05);
    }
    if (before !== this.scale * 1e4 + this.viewRadius) this.apply(this.scale, this.viewRadius);
  }
}
