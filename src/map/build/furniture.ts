import { RawChunk, XY, type Manifest } from '../format';
import type { Placed } from './chunk';
import { gridHeight } from './marks';
import { dice, type Room } from './room';

/** Shelters at real stops where one fits, benches and bins along wide pavements. */
export function addFurniture(raw: RawChunk, m: Manifest, room: Room): Placed[] {
  const [shelter, bench, bin, stop, low] = ['shelter', 'bench', 'bin', 'bus_stop', 'lamp_low'].map((k) => m.propKinds.indexOf(k)), out: Placed[] = [];
  if (shelter < 0) return out;
  const S = m.chunkSize, xy = raw.get('prop_xy'), kind = raw.get('prop_kind'), yaw = raw.get('prop_yaw');
  const inside = (x: number, z: number) => x > 2 && z > 2 && x < S - 2 && z < S - 2;
  const put = (k: number, x: number, z: number, a: number) => {
    out.push([k, x, gridHeight(room.ground.heights, m, x, z) + (room.walk(x, z) > 0.1 ? 0.13 : 0), z, 1, a]);
    room.block(x, z);
  };
  for (let i = 0; i < kind.length; i++) {
    const x = xy[i * 2] * XY, z = xy[i * 2 + 1] * XY, a = (yaw[i] / 256) * Math.PI * 2;
    // Props look along +x turned by yaw about the vertical.
    const fx = Math.cos(a), fz = -Math.sin(a), spot = (f: number, s: number): [number, number] => [x + fx * f - fz * s, z + fz * f + fx * s];
    if (kind[i] === stop) {
      for (const along of [2.6, -2.6, 3.4, -3.4]) {
        const ok = [-1.7, 0, 1.7].every((s) => [-1.4, -0.2].every((f) => {
          const [px, pz] = spot(f, along + s);
          return inside(px, pz) && room.road(px, pz) < -0.35 && room.free(px, pz);
        }));
        if (!ok) continue;
        const [px, pz] = spot(-0.8, along);
        put(shelter, px, pz, a);
        const [bx, bz] = spot(-0.7, along + Math.sign(along) * 2.6);
        if (inside(bx, bz) && room.road(bx, bz) < -0.35) put(bin, bx, bz, a);
        break;
      }
    } else if (kind[i] === low && dice(x, z, 51) < 0.4) {
      // Park paths and squares: a bench beside the lamp.
      const [px, pz] = spot(0.1, 1.9), [qx, qz] = spot(0.1, 3.4);
      if (inside(px, pz) && room.road(px, pz) < -1 && room.free(px, pz)) {
        put(bench, px, pz, a);
        if (dice(x, z, 52) < 0.5 && inside(qx, qz) && room.road(qx, qz) < -1) put(bin, qx, qz, a);
      }
    }
  }
  return out;
}
