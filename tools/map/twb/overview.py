"""Small map of the whole region for the map screen: streets, rails, water, woods, names."""
import json

import numpy as np
import shapely

from .sources import load_overture, name_of
from .surfaces import water_bodies

AROUND = 9000

# Drawn from the least to the most important.
STREETS = [("small", ("unclassified", "residential", "living_street", "pedestrian"), 3.0), ("rail", ("rail",), 4.0),
           ("middle", ("tertiary", "secondary"), 2.5), ("big", ("primary", "trunk"), 2.5)]


def _flat(coords):
    """Game metres, whole numbers, each point as a step from the last one."""
    c = np.rint(coords * [1, -1]).astype(int)
    c = c[np.append(True, np.any(np.diff(c, axis=0) != 0, axis=1))]
    return np.diff(c, axis=0, prepend=[[0, 0]]).ravel().tolist() if len(c) > 1 else []


def _areas(polys, near, least, tolerance):
    g = shapely.union_all(shapely.intersection(shapely.make_valid(np.array(polys)), near)) if len(polys) else shapely.Polygon()
    g = shapely.simplify(shapely.buffer(shapely.buffer(g, 6), -6), tolerance)
    return [[r for r in (_flat(shapely.get_coordinates(q)) for q in (p.exterior, *p.interiors) if shapely.Polygon(q).area > least) if r]
            for p in shapely.get_parts(g) if p.geom_type == "Polygon" and p.area > least]


def write(path, region, ways, land, log=print):
    land_near = region.near(0)
    # The sheet shows some sea around the town, so the coast does not stop at the edge.
    wide = region.bounds(margin=AROUND)
    near, water = shapely.box(*wide), water_bodies(
        load_overture("water", wide, f"{region.id}-wide").rename(columns={"class": "class_"}))
    out = {"water": _areas([g for g, _ in water], near, 1500, 4.0),
           "wood": _areas([g for g in land if g.area > 3000], shapely.buffer(land_near, 0), 12000, 8.0), "lines": {}}
    for kind, classes, tolerance in STREETS:
        lines = [w.line for w in ways if w.cls in classes]
        merged = shapely.line_merge(shapely.union_all(shapely.set_precision(np.array(lines), 0.1))) if lines else None
        merged = shapely.get_parts(shapely.simplify(merged, tolerance)) if merged is not None else []
        out["lines"][kind] = [f for g in merged if g.length > 15 for f in [_flat(shapely.get_coordinates(g))] if f]
    names = []
    for r in load_overture("division_area", region.bounds(), region.id).itertuples():
        name = name_of(r.names) or ""
        if r.subtype != "locality" or r._asdict().get("class_", "land") != "land" or r.geom.area < 5e5 \
                or any(k in name for k in ("linnaosa", "vald", "küla", "alevik", "Tallinn")):
            continue
        p = r.geom.representative_point()
        if land_near.contains(p):
            names.append([name, round(p.x), round(-p.y), round(r.geom.area / 1e4)])
    out["places"] = sorted(names, key=lambda n: -n[3])
    x0, y0, x1, y1 = region.bounds()
    out["bounds"] = [round(v) for v in (x0, -y1, x1, -y0)]
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    log(f"  overview: {sum(map(len, out['lines'].values()))} lines, {len(names)} places, {path.stat().st_size // 1024} kB")
