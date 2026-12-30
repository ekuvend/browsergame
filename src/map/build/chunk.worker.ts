import { gunzip, type Manifest } from '../format';
import { buildChunk, transferables, type BuiltChunk } from './chunk';

export type WorkerIn =
  | { type: 'init'; manifest: Manifest; maskSize: number }
  | { type: 'build'; id: number; url: string };
export type WorkerOut = { id: number; chunk?: BuiltChunk; error?: string; ms: number };

const scope = self as unknown as DedicatedWorkerGlobalScope;
let manifest: Manifest;
let maskSize = 512;

scope.onmessage = async ({ data }: MessageEvent<WorkerIn>) => {
  if (data.type === 'init') {
    ({ manifest, maskSize } = data);
    return;
  }
  try {
    const res = await fetch(data.url);
    if (!res.ok) throw new Error(`${res.status} ${data.url}`);
    const bytes = await gunzip(await res.arrayBuffer());
    const t = performance.now();
    const chunk = buildChunk(bytes, manifest, maskSize);
    scope.postMessage({ id: data.id, chunk, ms: performance.now() - t } satisfies WorkerOut, transferables(chunk));
  } catch (e) {
    scope.postMessage({ id: data.id, error: String(e), ms: 0 } satisfies WorkerOut);
  }
};
