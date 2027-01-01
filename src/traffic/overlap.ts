export type Box = { x: number; z: number; yaw: number; half: number; wide: number };

/** Separating axis test for two things on the road. */
export function overlap(a: Box, b: Box): boolean {
  const dx = b.x - a.x, dz = b.z - a.z;
  for (const q of [a, b]) for (const [ux, uz] of [[Math.sin(q.yaw), -Math.cos(q.yaw)], [Math.cos(q.yaw), Math.sin(q.yaw)]]) {
    const reach = (c: Box) => Math.abs(Math.sin(c.yaw) * ux - Math.cos(c.yaw) * uz) * c.half + Math.abs(Math.cos(c.yaw) * ux + Math.sin(c.yaw) * uz) * c.wide;
    if (Math.abs(dx * ux + dz * uz) > reach(a) + reach(b)) return false;
  }
  return true;
}
