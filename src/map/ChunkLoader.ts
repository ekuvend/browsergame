import type { BuiltChunk } from './build/chunk';
import type { WorkerIn, WorkerOut } from './build/chunk.worker';
import type { Manifest } from './format';

/** Fetch + build on a small worker pool. */
export class ChunkLoader {
  private workers: Worker[] = [];
  private waiting = new Map<number, { resolve: (c: BuiltChunk) => void; reject: (e: Error) => void; worker: number }>();
  private load: number[] = [];
  private nextId = 1;
  /** Build time of recent chunks, ms. */
  buildMs: number[] = [];

  constructor(private manifest: Manifest, private baseUrl: string, maskSize: number) {
    const n = Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./build/chunk.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = ({ data }: MessageEvent<WorkerOut>) => this.done(data);
      w.postMessage({ type: 'init', manifest, maskSize } satisfies WorkerIn);
      this.workers.push(w);
      this.load.push(0);
    }
  }

  /** Free slots. Keep the queue short so priorities stay fresh. */
  get capacity(): number {
    return this.workers.length * 2 - this.waiting.size;
  }

  request(cx: number, cz: number): Promise<BuiltChunk> {
    const id = this.nextId++;
    const worker = this.load.indexOf(Math.min(...this.load));
    this.load[worker]++;
    const url = new URL(`${this.baseUrl}chunks/${cx}_${cz}.bin?v=${this.manifest.version}`, location.href).href;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, worker });
      this.workers[worker].postMessage({ type: 'build', id, url } satisfies WorkerIn);
    });
  }

  private done({ id, chunk, error, ms }: WorkerOut): void {
    const job = this.waiting.get(id);
    if (!job) return;
    this.waiting.delete(id);
    this.load[job.worker]--;
    if (chunk) {
      this.buildMs.push(ms);
      if (this.buildMs.length > 200) this.buildMs.shift();
      job.resolve(chunk);
    } else job.reject(new Error(error));
  }
}
