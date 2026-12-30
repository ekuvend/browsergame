export interface Quality {
  name: string;
  /** Chunks nearer than this are drawn, metres. */
  viewRadius: number;
  /** Ground mask texels per chunk side. */
  maskSize: number;
  shadowSize: number;
  maxPixelRatio: number;
  snowflakes: number;
}

export const QUALITY: Record<string, Quality> = {
  low: { name: 'low', viewRadius: 550, maskSize: 256, shadowSize: 1024, maxPixelRatio: 1, snowflakes: 1500 },
  medium: { name: 'medium', viewRadius: 900, maskSize: 512, shadowSize: 2048, maxPixelRatio: 1, snowflakes: 4000 },
  high: { name: 'high', viewRadius: 1400, maskSize: 512, shadowSize: 4096, maxPixelRatio: 2, snowflakes: 8000 },
};

export function pickQuality(search: string): Quality {
  return QUALITY[new URLSearchParams(search).get('q') ?? 'medium'] ?? QUALITY.medium;
}
