/** What a tyre stands on. Peak friction values follow published winter tests
 *  in order of size (wet asphalt > packed snow > ice), then tuned for play. */
export interface Surface {
  name: string;
  /** Peak friction coefficient. */
  mu: number;
  /** Combined slip at the peak. Loose ground peaks late, which reads as "soft". */
  peakSlip: number;
  /** Share of the peak kept in a full slide. High = drifts are easy to hold. */
  slide: number;
  /** Rolling drag as a share of wheel load. */
  roll: number;
  /** Speed-dependent plough drag, N per (m/s) per wheel. */
  plough: number;
  /** Loose snow thrown up by a spinning wheel, 0..1. */
  spray: number;
}

export const SURFACES = {
  asphalt: { name: 'wet asphalt', mu: 0.78, peakSlip: 0.1, slide: 0.8, roll: 0.013, plough: 0, spray: 0.15 },
  packed: { name: 'packed snow', mu: 0.52, peakSlip: 0.15, slide: 0.88, roll: 0.014, plough: 0, spray: 0.7 },
  ice: { name: 'ice', mu: 0.25, peakSlip: 0.1, slide: 0.78, roll: 0.012, plough: 0, spray: 0.2 },
  loose: { name: 'loose snow', mu: 0.46, peakSlip: 0.24, slide: 0.96, roll: 0.045, plough: 14, spray: 1 },
} satisfies Record<string, Surface>;

export type SurfaceId = keyof typeof SURFACES;
