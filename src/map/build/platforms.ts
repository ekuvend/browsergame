import { XY, type Manifest, type RawChunk } from '../format';
import type { Placed } from './chunk';
import { ROOF_SNOW } from './looks';
import type { ColliderBuilder, MeshBuilder, Rgb } from './mesh';
import { STYLE } from './mesh';
import type { Room } from './room';

/** Raised ground beside the railway. Writer: tools/map/twb/platforms.py */
export interface PlatformData {
  /** x, y, z per corner, three corners a triangle; chunk-local. */
  tops: Float32Array<ArrayBuffer>;
  /** Lines people walk along, x and z per point. */
  strolls: number[][];
}

const CONCRETE: Rgb = [150, 149, 145], COPING: Rgb = [176, 174, 168], LINE: Rgb = [204, 172, 74], DARK: Rgb = [92, 92, 92];
/** Kerb stone along the track: how far it reaches in and out, how thick it is; where the line lies that nobody should pass, m. */
const STONE = 0.42, LIP = 0.05, THICK = 0.11, FROM = 0.62, TO = 0.74;

export function addPlatforms(raw: RawChunk, m: Manifest, mesh: MeshBuilder, col: ColliderBuilder): PlatformData {
  const at = raw.get('plat_xy'), zq = raw.get('plat_z'), high = (q: number) => q / m.heightScale + m.heightBase;
  const tops = new Float32Array(zq.length * 3), strolls: number[][] = [];
  for (let i = 0; i < zq.length; i++) tops.set([at[i * 2] * XY, high(zq[i]), at[i * 2 + 1] * XY], i * 3);
  for (let i = 0; i < tops.length; i += 9) {
    const t = tops.subarray(i, i + 9), v = [0, 3, 6].map((k) => mesh.vertex(t[k], t[k + 1], t[k + 2], 0, 1, 0, ROOF_SNOW, STYLE.trod));
    // Counter-clockwise on the map is the same seen from above.
    mesh.tri(v[0], v[1], v[2]);
  }
  const xy = raw.get('rim_xy'), z = raw.get('rim_z'), on = raw.get('rim_on');
  for (let i = 0; i < on.length; i++) {
    const [ax, az, bx, bz] = [0, 1, 2, 3].map((k) => xy[i * 4 + k] * XY), [ya, yb, ta, tb] = [0, 1, 2, 3].map((k) => high(z[i * 4 + k]));
    // The outline runs with the platform on its left, and a wall faces right.
    mesh.wall(ax, az, bx, bz, ya, yb, ta, tb, on[i] ? DARK : CONCRETE, STYLE.plain, Math.abs(bx - ax) > Math.abs(bz - az) ? ax : az);
    col.quad(ax, ya, az, bx, yb, bz, bx, tb, bz, ax, ta, az);
    const len = Math.hypot(bx - ax, bz - az);
    if (!on[i] || len < 0.25) continue;
    const nx = -(bz - az) / len, nz = (bx - ax) / len;     // out, over the track
    const strip = (from: number, to: number, lift: number, c: Rgb) => {
      const v = ([[ax, ta, az, from], [bx, tb, bz, from], [bx, tb, bz, to], [ax, ta, az, to]] as const).map(([x, y, q, d]) => mesh.vertex(x - nx * d, y + lift, q - nz * d, 0, 1, 0, c, STYLE.trod));
      mesh.tri(v[0], v[1], v[2]);
      mesh.tri(v[0], v[2], v[3]);
    };
    // Swept edge: stone, and the line behind it.
    strip(-LIP, STONE, 0.02, COPING);
    strip(FROM, TO, 0.015, LINE);
    mesh.wall(ax + nx * LIP, az + nz * LIP, bx + nx * LIP, bz + nz * LIP, ta - THICK, tb - THICK, ta + 0.02, tb + 0.02, COPING, STYLE.plain, ax);
  }
  const s = raw.get('stroll_xy');
  raw.parts('stroll', (a, b) => strolls.push(Array.from(s.subarray(a * 2, b * 2), (v) => v * XY)));
  return { tops, strolls };
}

/** Lets wheels stand on top. Apart from the walls, as with the caps of ledges. */
export function addTops({ tops }: PlatformData, col: ColliderBuilder): void {
  for (let i = 0; i < tops.length; i += 9) col.tri(tops.subarray(i, i + 9));
}

/** Keeps shrubs, benches and parked cars off. */
export function blockPlatforms({ tops }: PlatformData, room: Room): void {
  for (let i = 0; i < tops.length; i += 9) {
    const t = tops.subarray(i, i + 9), lo = (k: number) => Math.floor(Math.min(t[k], t[k + 3], t[k + 6])), hi = (k: number) => Math.ceil(Math.max(t[k], t[k + 3], t[k + 6]));
    for (let z = lo(2); z <= hi(2); z++) for (let x = lo(0); x <= hi(0); x++) if (platformAt(t, x + 0.5, z + 0.5) > -Infinity) room.block(x, z);
  }
}

/** Shelters, benches, bins and lamps of the platforms. */
export function platformPosts(raw: RawChunk, m: Manifest): Placed[] {
  const xy = raw.get('post_xy'), z = raw.get('post_z'), kind = raw.get('post_kind'), yaw = raw.get('post_yaw'), names = m.platformPosts ?? [], out: Placed[] = [];
  for (let i = 0; i < kind.length; i++) {
    const k = m.propKinds.indexOf(names[kind[i]]);
    if (k >= 0) out.push([k, xy[i * 2] * XY, z[i] / m.heightScale + m.heightBase, xy[i * 2 + 1] * XY, 1, (yaw[i] / 256) * Math.PI * 2]);
  }
  return out;
}

/** Height of a platform at a place, or -Infinity beside it. */
export function platformAt(tops: Float32Array, x: number, z: number): number {
  for (let i = 0; i < tops.length; i += 9) {
    const ax = tops[i], az = tops[i + 2], bx = tops[i + 3] - ax, bz = tops[i + 5] - az, cx = tops[i + 6] - ax, cz = tops[i + 8] - az, px = x - ax, pz = z - az;
    const d = bx * cz - cx * bz, u = (px * cz - cx * pz) / d, v = (bx * pz - px * bz) / d;
    if (u >= -1e-4 && v >= -1e-4 && u + v <= 1.0002) return tops[i + 1] + u * (tops[i + 4] - tops[i + 1]) + v * (tops[i + 7] - tops[i + 1]);
  }
  return -Infinity;
}
