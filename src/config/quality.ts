import type { DetailLevels } from '../render/GroundDetail';
import type { PostOptions } from '../render/PostPipeline';
import type { MirrorOptions } from '../render/RearView';
import type { ShadowOptions } from '../render/SunShadows';

export interface Quality {
  name: string;
  /** Chunks nearer than this are drawn, metres. */
  viewRadius: number;
  /** Ground mask texels per chunk side. */
  maskSize: number;
  /** One plain shadow map of this size, unless there is a soft pair. */
  shadowSize: number;
  shadows: ShadowOptions | null;
  maxPixelRatio: number;
  snowflakes: number;
  /** Grains of blown snow: side of a square texture. */
  powder: number;
  /** Fine ground near the car: [reach in metres, cells per 16 m tile]. */
  detail: DetailLevels;
  /** Snow ruts: cells per side of the window around the car, a power of two. */
  snowField: number;
  /** Fine grain, cracks and patches in the ground shader. */
  richGround: boolean;
  /** Tufts of grass per 16 m tile, for the first rings of `detail`. */
  grass: readonly number[];
  anisotropy: number;
  /** Plants nearer than this have real branches, metres. */
  plants: number;
  /** Parked cars: full detail and any detail up to here, metres. */
  parked: { near: number; far: number };
  /** Other drivers and people on foot around the player. */
  life: { cars: number; people: number; trams: number };
  /** The picture in the car's mirrors. */
  mirrors: MirrorOptions;
  /** Occlusion, wet reflections, bloom, air. null draws straight to the screen. */
  post: PostOptions | null;
}

export const QUALITY: Record<string, Quality> = {
  low: {
    name: 'low', viewRadius: 550, maskSize: 256, shadowSize: 1024, shadows: null, maxPixelRatio: 1, snowflakes: 2500, powder: 48, detail: [[7, 64], [26, 32], [64, 16]], snowField: 512, richGround: false, grass: [], anisotropy: 1, plants: 0, parked: { near: 22, far: 220 }, life: { cars: 14, people: 24, trams: 1 }, mirrors: { width: 640, samples: 0, every: 3, far: 180 }, post: null,
  },
  medium: {
    name: 'medium', viewRadius: 900, maskSize: 512, shadowSize: 2048, shadows: { near: 2048, far: 2048, taps: 10, every: 3 }, maxPixelRatio: 1, snowflakes: 9000, powder: 112, detail: [[8, 128], [20, 64], [44, 32], [84, 16]], snowField: 1024, richGround: true, grass: [1500, 900], anisotropy: 4, plants: 55, parked: { near: 40, far: 420 }, life: { cars: 26, people: 60, trams: 2 }, mirrors: { width: 1024, samples: 2, every: 2, far: 240 },
    post: { samples: 4, aoDirections: 3, aoSteps: 3, reflectionSteps: 14, planar: { share: 0.4, every: 2, far: 180 }, airSteps: 12, blurTaps: 9, bloomLevels: 5 },
  },
  high: {
    name: 'high', viewRadius: 1400, maskSize: 512, shadowSize: 4096, shadows: { near: 3072, far: 4096, taps: 18, every: 2 }, maxPixelRatio: 2, snowflakes: 20000, powder: 180, detail: [[18, 128], [36, 64], [72, 32], [150, 16]], snowField: 1024, richGround: true, grass: [2600, 1600], anisotropy: 8, plants: 95, parked: { near: 65, far: 600 }, life: { cars: 38, people: 110, trams: 3 }, mirrors: { width: 1536, samples: 4, every: 1, far: 320 },
    post: { samples: 4, aoDirections: 4, aoSteps: 5, reflectionSteps: 26, planar: { share: 0.6, every: 1, far: 320 }, airSteps: 24, blurTaps: 15, bloomLevels: 6 },
  },
};

export function pickQuality(search: string): Quality {
  return QUALITY[new URLSearchParams(search).get('q') ?? 'medium'] ?? QUALITY.medium;
}
