"""Building volumes from footprints: height, roof, ground level, passages."""
import numpy as np
import pandas as pd
import shapely

from .lod2 import cut_passage
from .looks import look_of

ROOFS = ["flat", "gabled", "hipped", "pyramidal", "skillion", "round"]
ROOF_ALIAS = {"half_hipped": "hipped", "mansard": "hipped", "gambrel": "gabled",
              "saltbox": "gabled", "dome": "pyramidal"}
KINDS = ["generic", "apartments", "house", "commercial", "industrial", "garage", "civic", "sacral", "canopy"]
KIND_OF = {
    "apartments": 1, "dormitory": 1, "residential": 1,
    "house": 2, "detached": 2, "semidetached_house": 2, "terrace": 2,
    "commercial": 3, "retail": 3, "office": 3, "hotel": 3, "supermarket": 3, "kiosk": 3,
    "industrial": 4, "warehouse": 4, "hangar": 4, "manufacture": 4, "transformer_tower": 4,
    "garage": 5, "garages": 5, "shed": 5, "service": 5, "greenhouse": 5,
    "school": 6, "kindergarten": 6, "university": 6, "hospital": 6, "public": 6, "government": 6,
    "civic": 6, "train_station": 6, "transportation": 6, "stadium": 6,
    "church": 7, "cathedral": 7, "chapel": 7, "religious": 7,
    "roof": 8, "carport": 8, "shelter": 8,
}
FLOOR = 3.1
DEFAULT_H = {0: 6.0, 1: 15.0, 2: 6.5, 3: 9.0, 4: 8.0, 5: 3.0, 6: 10.0, 7: 14.0, 8: 4.5}
PASSAGE = 4.3


def _num(v):
    return None if v is None or pd.isna(v) else float(v)


def _height(r, kind):
    h, f = _num(r.height), _num(r.num_floors)
    if h and h >= 2:
        return h
    if f and f > 0:
        return f * FLOOR + 1.0
    return DEFAULT_H[kind]


def load_buildings(bld, parts):
    """[dict(geom, h, base, roof, rh, kind)], heights relative to the ground."""
    by_parent = {k: g for k, g in parts.groupby("building_id")}
    out = []

    def add(r, kind, geom, parent=None):
        if r.is_underground:
            return
        look = look_of(r, parent)
        h = _height(r, kind)
        lo = _num(r.min_height)
        if lo is None:
            mf = _num(r.min_floor)
            lo = mf * FLOOR if mf else 0.0
        if kind == 8:
            lo = max(lo, h - 0.7)
        roof = ROOF_ALIAS.get(r.roof_shape, r.roof_shape)
        rh = _num(r.roof_height)
        for g in shapely.get_parts(shapely.make_valid(geom)):
            if g.geom_type != "Polygon" or g.area < 4:
                continue
            g = shapely.simplify(g, 0.15)
            box = shapely.oriented_envelope(g)
            e = np.hypot(*np.diff(shapely.get_coordinates(box)[:3], axis=0).T)
            fill = g.area / max(box.area, 1)
            shape = roof if roof in ROOFS else None
            if shape is None:
                # Unmapped roof: small box-like houses in Tallinn are pitched.
                pitched = kind in (0, 2) and 40 < g.area < 320 and fill > 0.8 and h < 13 and parent is None
                shape = "gabled" if pitched else "flat"
            top = 0.0
            if shape != "flat":
                span = e.min()
                top = rh or min(span * (0.9 if shape == "pyramidal" else 0.42), h * 0.5)
                top = float(np.clip(top, 0.3, max(h - lo - 0.3, 0.3)))
            out.append(dict(geom=g, h=h, base=min(lo, h - 0.3), roof=ROOFS.index(shape), rh=top, kind=kind, look=look))

    for r in bld.itertuples():
        kind = KIND_OF.get(r.class_, KIND_OF.get(r.subtype, 0))
        own = by_parent.get(r.id) if r.has_parts else None
        if own is None or not len(own):
            add(r, kind, r.geom)
            continue
        for p in own.itertuples():
            add(p, 0 if kind == 8 else kind, p.geom, r)
        rest = shapely.difference(r.geom, shapely.union_all(shapely.buffer(own.geom.values, 0.2)))
        if rest.area > 0.15 * r.geom.area:
            add(r, kind, rest, r)
    return out


def indoor_tunnels(blds, ways):
    """A "tunnel" that lies under a house, not under ground, is a passage."""
    geoms = np.array([b["geom"] for b in blds])
    tree = shapely.STRtree(geoms)
    for w in ways:
        if w.cut:
            hit = tree.query(w.line, predicate="intersects")
            if shapely.length(shapely.intersection(w.line, shapely.union_all(geoms[hit]))) > 0.8 * w.line.length:
                w.level, w.covered = 0, True


def clear_cuts(blds, ways):
    """Tunnels are open cuts here, so what stands on their roof has no ground."""
    zones = [shapely.buffer(w.line, w.width / 2 + 1, cap_style="flat") for w in ways if w.cut]
    if not zones:
        return blds
    zone = shapely.union_all(zones)
    out = []
    for b in blds:
        g = b["geom"]
        if g.intersects(zone):
            for p in shapely.get_parts(g.difference(zone)):
                if p.geom_type == "Polygon" and p.area > max(12, 0.3 * g.area):
                    out.append(dict(b, geom=p, roof=0, rh=0.0, faces=None))
        else:
            out.append(b)
    return out


def drop_phantoms(blds, ways):
    """Small footprints that sit on a street are not houses.

    Most come from machine-read aerial photos: a parked lorry, a shadow.
    """
    bands = np.array([shapely.buffer(w.line, w.width / 2, cap_style="flat") for w in ways
                      if w.cls not in ("rail", "service", "unknown", "track") and not w.covered and not w.deck])
    geoms = np.array([b["geom"] for b in blds])
    i, j = shapely.STRtree(bands).query(geoms, predicate="intersects")
    share = np.zeros(len(blds))
    np.maximum.at(share, i, shapely.area(shapely.intersection(geoms[i], bands[j])) / shapely.area(geoms[i]))
    keep = [b for b, s in zip(blds, share) if not (s > 0.3 and b["geom"].area < 200 and b["base"] < 3)]
    return keep, len(blds) - len(keep)


def _unmapped_passages(blds, ways):
    """Lanes that enter a house on one side and leave on the other.

    The source often lacks the "tunnel" tag there. A lane that ends inside
    is a garage door or a loading bay and stays closed. A public street never
    ends in a house, so there the end does not matter.
    """
    lanes = [w for w in ways if w.cls != "rail" and not (w.covered or w.deck or w.cut)]
    lines, geoms = np.array([w.line for w in lanes]), np.array([b["geom"] for b in blds])
    i, j = shapely.STRtree(lines).query(geoms, predicate="intersects")
    out = []
    for g, k in zip(geoms[i], j):
        core = g.buffer(-0.3)
        if lanes[k].cls in ("service", "unknown", "track") and any(core.contains(p) for p in shapely.points(shapely.get_coordinates(lines[k])[[0, -1]])):
            continue
        for part in shapely.get_parts(shapely.intersection(lines[k], g)):
            if part.geom_type == "LineString" and 0.5 < part.length < 45:
                out.append(shapely.buffer(part, lanes[k].width / 2 + 0.4, cap_style="square"))
    return out


def open_passages(blds, ways, ground):
    """Lift the part of a building that a mapped passage runs through."""
    zones = [shapely.buffer(w.line, w.width / 2 + 0.6, cap_style="square") for w in ways if w.covered]
    zones += _unmapped_passages(blds, ways)
    if not zones:
        return blds
    tree = shapely.STRtree(zones)
    out = []
    for b in blds:
        hit = tree.query(b["geom"], predicate="intersects")
        if not len(hit) or b["base"] >= PASSAGE:
            out.append(b)
            continue
        zone = shapely.union_all([zones[i] for i in hit])
        if b.get("faces"):
            p = shapely.get_coordinates(zone.intersection(b["geom"]))
            if len(p):
                out.append(cut_passage(b, zone, float(ground(*p.T).max()) + PASSAGE))
                continue
        lifted = min(PASSAGE, max(b["h"] - 0.6, 3.2))
        for part, base in ((b["geom"].difference(zone), b["base"]), (b["geom"].intersection(zone), lifted)):
            for g in shapely.get_parts(part):
                if g.geom_type == "Polygon" and g.area > 1 and b["h"] > base:
                    out.append(dict(b, geom=g, base=base, roof=0, rh=0.0, faces=None))
    return out
