import type { Manifest } from '../format';
import { STYLE, type Rgb } from './mesh';

const PLASTER: Rgb[] = [[214, 196, 160], [201, 178, 142], [190, 120, 96], [170, 182, 160], [205, 205, 198], [222, 206, 176], [160, 170, 182], [198, 160, 120]];
const OLD_TOWN: Rgb[] = [[226, 206, 166], [214, 190, 150], [206, 154, 122], [224, 216, 200], [196, 204, 184], [230, 220, 190], [204, 178, 160]];
const PANEL: Rgb[] = [[176, 174, 168], [188, 180, 164], [160, 162, 164], [196, 186, 168], [170, 160, 150]];
const TIMBER: Rgb[] = [[122, 138, 116], [168, 142, 96], [140, 98, 78], [112, 126, 140], [186, 172, 138], [150, 134, 112]];
const METAL: Rgb[] = [[142, 150, 158], [170, 172, 172], [120, 130, 142], [158, 146, 134]];
const GLASS: Rgb[] = [[120, 134, 146], [150, 156, 160], [104, 116, 128], [176, 172, 164]];
const LIMESTONE: Rgb[] = [[168, 164, 152], [182, 176, 162]];
/** Burnt clay, and the white lime brick of the sixties. */
const BRICK: Rgb[] = [[146, 82, 62], [158, 92, 68], [132, 76, 60], [196, 188, 160], [186, 176, 146]];
export const ROOF_SNOW: Rgb = [232, 238, 246];
const TILES: Rgb[] = [[164, 88, 62], [150, 80, 58], [172, 102, 74]];
const SHEET: Rgb[] = [[98, 100, 102], [118, 74, 62], [82, 86, 90], [96, 110, 100]];

/** Usual look of a kind of house, when the map says nothing better. */
const USUAL: Record<string, [Rgb[], number]> = {
  generic: [PLASTER, STYLE.homes], apartments: [PANEL, STYLE.homes], house: [TIMBER, STYLE.homes],
  commercial: [GLASS, STYLE.office], industrial: [METAL, STYLE.hall], garage: [METAL, STYLE.plain],
  civic: [PLASTER, STYLE.homes], sacral: [LIMESTONE, STYLE.church], canopy: [METAL, STYLE.plain],
};

export interface House {
  kind: string;
  seedX: number; seedZ: number;
  /** Ground floor to the top, and to the eaves, m. */
  high: number; eave: number;
  /** In the world, m. */
  x: number; z: number;
}

export interface Look { color: Rgb; style: number; floors: number; roof: { color: Rgb; tiles: boolean } }

/** Photos show roofs through haze. */
function clearer(r: number, g: number, b: number): Rgb {
  const mean = (r + g + b) / 3, k = (v: number) => Math.max(18, Math.min(235, (mean + (v - mean) * 1.12) * 0.80));
  return [k(r), k(g), k(b)];
}

/** Mapped wall colours are pure hues; real plaster is duller. */
function weathered(r: number, g: number, b: number): Rgb {
  const mean = (r + g + b) / 3, k = (v: number) => Math.min(228, 14 + (v * 0.78 + mean * 0.22) * 0.92);
  return [k(r), k(g), k(b)];
}

/** Walls, windows and roof of one house. Known facts first, see tools/map/twb/looks.py;
 *  then the usual look of its kind and district. The seed keeps it the same between visits. */
export function lookOf(m: Manifest, data: ArrayLike<number>, index: number, h: House): Look {
  const o = index * 9, bits = data[o] ?? 0, wall = m.wallKinds?.[bits & 15] ?? '', floors = data[o + 1] ?? 0, roofing = m.roofing?.[data[o + 2]] ?? '';
  let [palette, style] = USUAL[h.kind] ?? USUAL.generic;
  const seed = Math.abs(Math.imul(h.seedX | 0, 73856093) ^ Math.imul(h.seedZ | 0, 19349663)), usual = style;
  const oldTown = Math.hypot(h.x + 60, h.z + 60) < 520, tall = h.high > 14.5;
  if (usual === STYLE.homes || usual === STYLE.office) {
    if (wall === 'plaster') [palette, style] = [PLASTER, STYLE.homes];
    else if (wall === 'wood') [palette, style] = h.high < 16 && !oldTown ? [TIMBER, STYLE.timber] : [PLASTER, STYLE.homes];
    else if (wall === 'brick') [palette, style] = [BRICK, STYLE.brick];
    else if (wall === 'stone') [palette, style] = [LIMESTONE, STYLE.brick];
    else if (wall === 'glass') [palette, style] = [GLASS, STYLE.office];
    else if (wall === 'metal') [palette, style] = [METAL, usual === STYLE.office ? STYLE.office : STYLE.hall];
    else if (wall === 'concrete' && !oldTown) [palette, style] = [PANEL, usual === STYLE.office ? STYLE.office : STYLE.panel];
    else if (usual === STYLE.homes && !oldTown && h.kind !== 'civic') {
      if (tall) [palette, style] = [PANEL, STYLE.panel];
      else if (h.high < 11 && (h.kind === 'house' || seed % 5 < 3)) [palette, style] = [TIMBER, STYLE.timber];
    }
    if (oldTown && style === STYLE.homes) palette = OLD_TOWN;
  } else if (usual === STYLE.hall && wall === 'brick') [palette, style] = [BRICK, STYLE.brick];
  else if (usual === STYLE.hall && wall === 'glass') [palette, style] = [GLASS, STYLE.office];
  else if (usual === STYLE.church && wall === 'wood') [palette, style] = [TIMBER, STYLE.timber];
  else if (usual === STYLE.church && wall === 'plaster') palette = OLD_TOWN;
  if (wall === 'monument') [palette, style] = [LIMESTONE, STYLE.stone];
  if (h.high < 2.6) style = STYLE.plain;

  // Nobody paints a church black: that colour belongs to its roof or spire.
  const told = bits & 16 && !(h.kind === 'sacral' && data[o + 3] + data[o + 4] + data[o + 5] < 330);
  const color: Rgb = told ? weathered(data[o + 3], data[o + 4], data[o + 5]) : palette[(seed >> 3) % palette.length];
  const old = oldTown || style === STYLE.church;
  const tile = TILES[(seed >> 5) % 3], shot = bits & 32, warm = shot && data[o + 6] - data[o + 8] > 30 && data[o + 6] > data[o + 7];
  const seen: Rgb = shot ? clearer(data[o + 6], data[o + 7], data[o + 8]) : old ? tile : SHEET[(seed >> 5) % 4];
  // The photo tells that a roof is of clay; its true red is lost in the haze.
  const cover: Rgb = warm ? [0, 1, 2].map((i) => seen[i] * 0.45 + tile[i] * 0.55) as unknown as Rgb : seen;
  const red = !!warm || cover === tile;
  // A floor is 2.4 to 5.5 m high, or the count means something else.
  const one = floors ? (h.eave > 3 ? h.eave : h.high) / floors : 0;
  return { color, style, floors: one > 2.3 && one < 5.6 ? floors : 0, roof: { color: cover, tiles: roofing === 'roof_tiles' || (roofing === '' && red) } };
}
