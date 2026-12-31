import { ROOF_SNOW, type Look } from './looks';
import { STYLE, type MeshBuilder } from './mesh';

/** Flatter than this, snow hides the roof until spring. */
const FLAT = 0.985;

/** Vertex of a roof plane. The shader gets metres along the eaves, metres down
 *  the slope, the slope itself and whether the cover is tiles or sheet metal. */
export function roofPoint(mesh: MeshBuilder, x: number, y: number, z: number, nx: number, ny: number, nz: number, roof: Look['roof']): number {
  const h = Math.hypot(nx, nz);
  if (ny > FLAT || h < 1e-3) return mesh.vertex(x, y, z, nx, ny, nz, ROOF_SNOW, STYLE.snow);
  return mesh.vertex(x, y, z, nx, ny, nz, roof.color, STYLE.roof, (x * nz - z * nx) / h, -y / h, ny, roof.tiles ? 1 : 0);
}
