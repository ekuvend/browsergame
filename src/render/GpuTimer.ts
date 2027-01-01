import type { WebGLRenderer } from 'three';

/** TIME_ELAPSED_EXT and GPU_DISJOINT_EXT. */
const ELAPSED = 0x88bf, DISJOINT = 0x8fbb;

/** Real work of the graphics card per frame, where the browser tells. Answers come a few frames late. */
export class GpuTimer {
  /** Smoothed, ms. NaN when the browser keeps it secret. */
  ms = NaN;
  /** Reading costs a little, so it is off until someone looks. */
  on = false;
  private gl: WebGL2RenderingContext;
  private able: boolean;
  private free: WebGLQuery[] = [];
  private asked: WebGLQuery[] = [];
  private open = false;

  constructor(renderer: WebGLRenderer) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.able = !!this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }

  begin(): void {
    if (!this.on || !this.able || this.asked.length > 6) return;
    const q = this.free.pop() ?? this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(ELAPSED, q);
    this.asked.push(q);
    this.open = true;
  }

  end(): void {
    const gl = this.gl;
    if (this.open) gl.endQuery(ELAPSED);
    this.open = false;
    while (this.asked.length && gl.getQueryParameter(this.asked[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.asked.shift()!, ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      if (!gl.getParameter(DISJOINT)) this.ms = Number.isNaN(this.ms) ? ms : this.ms + (ms - this.ms) * 0.15;
      this.free.push(q);
    }
  }
}
