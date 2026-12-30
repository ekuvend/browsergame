import type { Surface } from '../config/surfaces';

export interface TyreForce {
  /** N along the wheel and to its right. */
  long: number;
  lat: number;
  /** d(long force)/d(slip speed), for the implicit wheel spin step. */
  stiffness: number;
  /** Combined slip over the peak: 1 = at the limit, above = sliding. */
  slip: number;
}

/** Below this the slip ratio would blow up; forces turn viscous instead. */
const LOW_SPEED = 2.5;

/**
 * Combined-slip tyre. Long and side slip share one friction budget, so power
 * takes side grip away: that is what makes a rear-drive car drift.
 *
 * Curve over s = slip / peakSlip: rises as 2s/(1+s²) to 1 at the peak, then
 * settles at `slide`. Snow has a late peak and a high slide share.
 */
export function tyreForce(
  out: TyreForce, surface: Surface, load: number, grip: number,
  vLong: number, vLat: number, wheelSpeed: number,
): TyreForce {
  const dv = wheelSpeed - vLong;
  const ref = Math.max(Math.abs(vLong), Math.abs(wheelSpeed) * 0.9, LOW_SPEED);
  const sx = dv / ref, sy = -vLat / ref;
  const s = Math.hypot(sx, sy) / surface.peakSlip;
  const rise = (2 * s) / (1 + s * s);
  const shape = s < 1 ? rise : surface.slide + (1 - surface.slide) * rise;
  // Grip per kilo falls a little as load goes up.
  const mu = surface.mu * grip * (1.08 - 0.08 * Math.min(load / 3000, 2.5));
  const peak = mu * load;
  const k = s > 1e-6 ? (peak * shape) / (s * surface.peakSlip) : (2 * peak) / surface.peakSlip;
  out.long = k * sx;
  out.lat = k * sy;
  out.stiffness = k / ref;
  out.slip = s;
  return out;
}
