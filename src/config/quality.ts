import type { DetailLevels } from '../render/GroundDetail';

export interface Quality {
  name: string;
  /** Chunks nearer than this are drawn, metres. */
  viewRadius: number;
  /** Ground mask texels per chunk side. */
  maskSize: number;
  shadowSize: number;
  maxPixelRatio: number;
  snowflakes: number;
  /** Fine ground near the car: [reach in metres, cells per 16 m tile]. */
  detail: DetailLevels;
  /** Snow ruts: cells per side of the window around the car, a power of two. */
  snowField: number;
  /** Fine grain, cracks and patches in the ground shader. */
  richGround: boolean;
  anisotropy: number;
}

export const QUALITY: Record<string, Quality> = {
  low: {
    name: 'low', viewRadius: 550, maskSize: 256, shadowSize: 1024, maxPixelRatio: 1, snowflakes: 1500, detail: [[24, 32], [64, 16]], snowField: 512, richGround: false, anisotropy: 1,
  },
  medium: {
    name: 'medium', viewRadius: 900, maskSize: 512, shadowSize: 2048, maxPixelRatio: 1, snowflakes: 4000, detail: [[14, 64], [40, 32], [84, 16]], snowField: 1024, richGround: true, anisotropy: 4,
  },
  high: {
    name: 'high', viewRadius: 1400, maskSize: 512, shadowSize: 4096, maxPixelRatio: 2, snowflakes: 8000, detail: [[24, 64], [64, 32], [150, 16]], snowField: 1024, richGround: true, anisotropy: 8,
  },
};

export function pickQuality(search: string): Quality {
  return QUALITY[new URLSearchParams(search).get('q') ?? 'medium'] ?? QUALITY.medium;
}
