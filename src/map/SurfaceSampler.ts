import { SURFACES, type Surface } from '../config/surfaces';
import { SDF_SCALE, texelSize } from './build/mask';
import { ICE_ON_ROAD, iceNoise } from './ice';
import { bankProfile, BANK_SCALE, KERB_FACE, KERB_SCALE, lakeSnow, LANE_SCALE, looseDepth, smooth, WALK_SCALE } from './relief';

/** Shape of the ground on top of the height grid, before any car drove there. */
export interface GroundShape {
  /** Kerb and pavement, metres above the grid. */
  hard: number;
  /** Ploughed snow on top of that. */
  bank: number;
  /** Loose snow below the grid surface. */
  loose: number;
}

/** CPU side of the ground textures. Same rules as the ground shader. */
export class SurfaceSampler {
  private scale: number;

  constructor(private mask: Uint8Array, private size: number, chunkSize: number, private relief?: Uint8Array) {
    this.scale = 1 / texelSize(size, chunkSize);
  }

  private read(x: number, z: number, channel: number, m = this.mask): number {
    const n = this.size;
    const u = Math.min(Math.max(x * this.scale + 0.5, 0), n - 1.001);
    const v = Math.min(Math.max(z * this.scale + 0.5, 0), n - 1.001);
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    const o = (j * n + i) * 4 + channel, d = n * 4;
    return (m[o] * (1 - a) + m[o + 4] * a) * (1 - b) + (m[o + d] * (1 - a) + m[o + d + 4] * a) * b;
  }

  /** Metres inside the kerb; negative is off the road. */
  roadDepth(x: number, z: number): number {
    return (this.read(x, z, 0) - 128) / SDF_SCALE;
  }

  /** x, z chunk-local; wx, wz world (for the ice noise). */
  at(x: number, z: number, wx: number, wz: number): Surface {
    const special = this.read(x, z, 3) / 255;
    if (special > 0.75) return SURFACES.ice;
    const road = this.roadDepth(x, z);
    if (road > 0) {
      if (special < 0.25) return SURFACES.asphalt;
      if (road < 0.35) return SURFACES.loose;
      return iceNoise(wx, wz) > ICE_ON_ROAD ? SURFACES.ice : SURFACES.packed;
    }
    if (this.relief && bankProfile(this.read(x, z, 0, this.relief) / BANK_SCALE, -road) > 0.06) return SURFACES.loose;
    return this.read(x, z, 1) > 128 ? SURFACES.packed : SURFACES.loose;
  }

  /** x, z chunk-local; wx, wz world (for the noise). */
  shape(x: number, z: number, wx: number, wz: number, out: GroundShape): GroundShape {
    out.hard = out.bank = out.loose = 0;
    if (!this.relief) return out;
    const d = -this.roadDepth(x, z);
    if (d > 0) {
      out.hard = (this.read(x, z, 1, this.relief) / KERB_SCALE) * smooth(0, KERB_FACE, d);
      out.bank = bankProfile(this.read(x, z, 0, this.relief) / BANK_SCALE, d);
    }
    const open = this.read(x, z, 3) / 255;
    out.loose = looseDepth(-d, (this.read(x, z, 1) - 128) / SDF_SCALE, (this.read(x, z, 3, this.relief) - 128) / WALK_SCALE,
      this.read(x, z, 2, this.relief) / LANE_SCALE, open, open > 0.588 ? lakeSnow(wx, wz) : iceNoise(wx * 1.3, wz * 1.3));
    return out;
  }
}
