import type { DetailLevels } from '../render/GroundDetail';
import type { PostOptions } from '../render/PostPipeline';
import type { MirrorOptions } from '../render/RearView';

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
  /** Parked cars: full detail and any detail up to here, metres. */
  parked: { near: number; far: number };
  /** Other drivers and people on foot around the player. */
  life: { cars: number; people: number };
  /** The picture in the car's mirrors. */
  mirrors: MirrorOptions;
  /** Occlusion, wet reflections, bloom, air. null draws straight to the screen. */
  post: PostOptions | null;
}

export const QUALITY: Record<string, Quality> = {
  low: {
    name: 'low', viewRadius: 550, maskSize: 256, shadowSize: 1024, maxPixelRatio: 1, snowflakes: 1500, detail: [[7, 64], [26, 32], [64, 16]], snowField: 512, richGround: false, anisotropy: 1, parked: { near: 22, far: 220 }, life: { cars: 14, people: 24 }, mirrors: { width: 640, samples: 0, every: 3, far: 180 }, post: null,
  },
  medium: {
    name: 'medium', viewRadius: 900, maskSize: 512, shadowSize: 2048, maxPixelRatio: 1, snowflakes: 4000, detail: [[8, 128], [20, 64], [44, 32], [84, 16]], snowField: 1024, richGround: true, anisotropy: 4, parked: { near: 40, far: 420 }, life: { cars: 26, people: 60 }, mirrors: { width: 1024, samples: 2, every: 2, far: 240 },
    post: { samples: 4, aoDirections: 3, aoSteps: 3, reflectionSteps: 14, bloomLevels: 5 },
  },
  high: {
    name: 'high', viewRadius: 1400, maskSize: 512, shadowSize: 4096, maxPixelRatio: 2, snowflakes: 8000, detail: [[18, 128], [36, 64], [72, 32], [150, 16]], snowField: 1024, richGround: true, anisotropy: 8, parked: { near: 65, far: 600 }, life: { cars: 38, people: 110 }, mirrors: { width: 1536, samples: 4, every: 1, far: 320 },
    post: { samples: 4, aoDirections: 4, aoSteps: 5, reflectionSteps: 26, bloomLevels: 6 },
  },
};

export function pickQuality(search: string): Quality {
  return QUALITY[new URLSearchParams(search).get('q') ?? 'medium'] ?? QUALITY.medium;
}
