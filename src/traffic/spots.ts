import type { BuiltChunk } from '../map/build/chunk';
import type { Manifest } from '../map/format';
import type { SignalSpot } from './LaneGraph';

/** Traffic lights of a chunk, for drivers. */
export function signalSpots(c: BuiltChunk, m: Manifest, ox: number, oz: number): SignalSpot[] {
  const out: SignalSpot[] = [];
  for (const kind of ['signal', 'signal_arm']) {
    const k = m.propKinds.indexOf(kind);
    if (k < 0) continue;
    for (let i = c.propStart[k]; i < c.propStart[k + 1]; i++) {
      const [x, , z, scale, yaw] = c.props.subarray(i * 5, i * 5 + 5);
      // The head looks at the drivers, so they come from where it faces.
      out.push({ x: x + ox, z: z + oz, goX: -Math.sin(yaw), goZ: -Math.cos(yaw), phase: scale > 0.015 ? 1 : 0 });
    }
  }
  return out;
}
