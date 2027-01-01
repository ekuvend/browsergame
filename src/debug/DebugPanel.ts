import type { WebGLRenderer } from 'three';
import type { Loop, System } from '../engine/Loop';
import type { World } from '../map/World';
import type { GpuTimer } from '../render/GpuTimer';
import type { QualityGovernor } from '../render/QualityGovernor';
import type { Vehicle } from '../vehicle/Vehicle';

/** F3 overlay with live numbers. Costs nothing while hidden. */
export class DebugPanel implements System {
  private node = document.createElement('div');
  private times: number[] = [];
  private wait = 0;

  constructor(root: HTMLElement, private renderer: WebGLRenderer, private loop: Loop,
              private world: World, private vehicle: Vehicle, private governor: QualityGovernor, private gpu: GpuTimer) {
    this.node.className = 'debug';
    this.node.hidden = true;
    root.append(this.node);
  }

  toggle(): void {
    this.node.hidden = !this.node.hidden;
    this.gpu.on = !this.node.hidden;
  }

  update(dt: number): void {
    this.times.push(dt * 1000);
    if (this.times.length > 240) this.times.shift();
    if (this.node.hidden || (this.wait += dt) < 0.25) return;
    this.wait = 0;
    const sorted = [...this.times].sort((a, b) => a - b);
    const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    const v = this.vehicle, r = this.renderer.info, w = this.world, ms = w.loader.buildMs;
    this.node.textContent = [
      `fps      ${(1000 / mean).toFixed(0)}   p99 ${sorted[Math.floor(sorted.length * 0.99)].toFixed(1)} ms`,
      `cpu      ${this.loop.cpuMs.toFixed(1)} ms   physics ${this.loop.physicsMs.toFixed(1)} ms   gpu ${Number.isNaN(this.gpu.ms) ? 'hidden by the browser' : `${this.gpu.ms.toFixed(1)} ms`}`,
      `draw     ${r.render.calls} calls  ${(r.render.triangles / 1000).toFixed(0)}k tris`,
      `quality  x${this.governor.scale.toFixed(2)}  savings ${this.governor.thrift}  view ${w.viewRadius} m`,
      `chunks   ${w.stats.live} live  ${w.stats.pending} pending  build ${(ms.reduce((a, b) => a + b, 0) / (ms.length || 1)).toFixed(0)} ms`,
      `pos      ${v.position.x.toFixed(1)}  ${v.position.y.toFixed(1)}  ${v.position.z.toFixed(1)}`,
      `L-EST97  ${(w.manifest.origin[0] + v.position.x).toFixed(0)}  ${(w.manifest.origin[1] - v.position.z).toFixed(0)}`,
      `drift    ${((v.slipAngle * 180) / Math.PI).toFixed(0)}°`,
      ...v.wheels.map((q) => `${q.front ? 'F' : 'R'}${q.side < 0 ? 'L' : 'R'} ${q.load.toFixed(0).padStart(5)} N  slip ${q.slip.toFixed(1).padStart(4)}  ${q.grounded ? q.surface.name : 'air'}`),
    ].join('\n');
  }
}
