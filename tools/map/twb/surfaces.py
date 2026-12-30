"""Flat surface polygons: carriageway, paved lots and paths, water, rails."""
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import shapely

from .sources import tags_of

FILLET = 5.0


def _tiled(items, boxes, make, reach):
    """make(items near tile) for every tile, on threads (GEOS drops the GIL)."""
    tree = shapely.STRtree(items)

    def one(box):
        near = items[np.sort(tree.query(shapely.buffer(box, reach, join_style="mitre")))]
        g = make(near, box)
        shapely.prepare(g)
        return g

    with ThreadPoolExecutor() as ex:
        return np.array(list(ex.map(one, boxes)))


def carriageway(ways, joints, boxes):
    """Per tile: union of all ground roads, kerbs rounded at real junctions."""
    bands = np.array([shapely.buffer(w.line, w.width / 2, quad_segs=3)
                      for w in ways if w.cls != "rail" and not w.deck])
    spots = shapely.buffer(shapely.points(joints), 14, quad_segs=3)
    spot_tree = shapely.STRtree(spots)

    def make(near, box):
        road = shapely.union_all(near)
        closed = shapely.buffer(shapely.buffer(road, FILLET, quad_segs=3), -FILLET, quad_segs=3)
        here = shapely.union_all(spots[spot_tree.query(box, predicate="intersects")])
        road = shapely.union_all([road, shapely.intersection(closed, here)])
        return shapely.simplify(shapely.intersection(road, box), 0.08)

    return _tiled(bands, boxes, make, 3 * FILLET)


def paved(infra, land_use, paths, boxes):
    parts = []
    for r in infra.itertuples():
        if r.class_ == "parking" and r.geom.geom_type.endswith("Polygon"):
            if tags_of(r.source_tags).get("parking") not in ("underground", "multi-storey", "rooftop", "carports"):
                parts.append(r.geom)
    for r in land_use.itertuples():
        if r.class_ in ("pedestrian", "plaza") and r.geom.geom_type.endswith("Polygon"):
            parts.append(r.geom)
    parts += [shapely.buffer(g, w / 2, quad_segs=2) for g, w, _ in paths]
    parts = shapely.make_valid(np.array(parts))
    return _tiled(parts, boxes, lambda near, box: shapely.simplify(
        shapely.intersection(shapely.union_all(near), box), 0.08), 1.0)


def water_bodies(water):
    """[(polygon, is_sea)]"""
    out = []
    for r in water.itertuples():
        if not r.geom.geom_type.endswith("Polygon") or r.class_ == "swimming_pool":
            continue
        sea = r.class_ in ("ocean", "bay", "strait", "dock") or bool(r.is_salt)
        out.append((shapely.make_valid(r.geom), sea))
    sea_all = shapely.union_all([g for g, s in out if s])
    # A basin that touches the open sea is sea too (harbour docks).
    return [(g, s or g.distance(sea_all) < 1.0) for g, s in out]


def clip_all(polys, boxes):
    polys = np.array(polys)
    return _tiled(polys, boxes, lambda near, box: shapely.union_all(shapely.intersection(near, box)), 0.0) \
        if len(polys) else np.array([shapely.Polygon()] * len(boxes))


def rings_of(geom):
    out = []
    for p in shapely.get_parts(geom):
        if p.geom_type == "Polygon" and p.area > 0.05:
            out += [shapely.get_coordinates(q)[:-1] for q in (p.exterior, *p.interiors)]
    return out
