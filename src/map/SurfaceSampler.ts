import { SURFACES, type Surface } from '../config/surfaces';
import { SDF_SCALE, texelSize } from './build/mask';
import { ICE_ON_ROAD, iceNoise } from './ice';

/** CPU side of the ground mask. Same rules as the ground shader. */
export class SurfaceSampler {
  private scale: number;

  constructor(private mask: Uint8Array, private size: number, chunkSize: number) {
    this.scale = 1 / texelSize(size, chunkSize);
  }

  private read(x: number, z: number, channel: number): number {
    const n = this.size;
    const u = Math.min(Math.max(x * this.scale + 0.5, 0), n - 1.001);
    const v = Math.min(Math.max(z * this.scale + 0.5, 0), n - 1.001);
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    const o = (j * n + i) * 4 + channel, m = this.mask, d = n * 4;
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
    return this.read(x, z, 1) > 128 ? SURFACES.packed : SURFACES.loose;
  }
}
