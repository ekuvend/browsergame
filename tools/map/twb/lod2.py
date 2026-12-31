"""Measured building shapes (LOD2) of the Land and Spatial Development Board."""
import hashlib
import pickle
from pathlib import Path

import numpy as np
import pyogrio
import shapely

from .config import CACHE, E0, N0
from .looks import EMPTY, share as share_look
from .sources import fetch_lod2

HOLE = 0x8000        # ring size flag: this ring is a hole in the face before it
ROOF, WALL = 0, 1


def _normal(p):
    """Newell normal; its length is twice the area."""
    q = np.roll(p, -1, axis=0)
    d, s = p - q, p + q
    return np.array([(d[:, 1] * s[:, 2]).sum(), (d[:, 2] * s[:, 0]).sum(), (d[:, 0] * s[:, 1]).sum()]) / 2


def _clean(p):
    """Drops repeated points and points on a straight edge."""
    p = p[np.abs(p - np.roll(p, 1, axis=0)).max(1) > 0.02]
    if len(p) < 4:
        return p
    a, b = p - np.roll(p, 1, axis=0), np.roll(p, -1, axis=0) - p
    off = np.linalg.norm(np.cross(a, b), axis=1) / np.maximum(np.linalg.norm(b + a, axis=1), 1e-6)
    return p[off > 0.015]


def load_lod2(town, bounds):
    """[dict(geom, h, base, roof, rh, kind, z0, faces)] in the pipeline frame.

    `faces` holds [ring, hole, hole ...] lists of (x, y, z), z above sea level.
    `geom` and `h` describe a plain box, for code that has to cut the building.
    """
    meta, _, wkb, cols = pyogrio.raw.read(
        f"/vsizip/{fetch_lod2(town)}/hooned_lod2-{town}.gdb",
        bbox=(bounds[0] + E0, bounds[1] + N0, bounds[2] + E0, bounds[3] + N0), columns=["z_min"])
    out = []
    for g, z0 in zip(shapely.from_wkb(wkb), cols[0]):
        faces, floor, roof_area, roof_vol = [], [], 0.0, 0.0
        for f in shapely.get_parts(g):
            rings = [_clean(shapely.get_coordinates(r, include_z=True)[:-1] - [E0, N0, 0])
                     for r in (f.exterior, *f.interiors)]
            if len(rings[0]) < 3:
                continue
            n = _normal(rings[0])
            size = np.linalg.norm(n)
            if size < 0.04:
                continue
            up = n[2] / size
            if up < -0.5 and rings[0][:, 2].max() < z0 + 0.3:
                floor.append(shapely.Polygon(rings[0][:, :2], [r[:, :2] for r in rings[1:] if len(r) > 2]))
                continue  # never seen
            if up > 0.1:
                roof_area += n[2]
                roof_vol += n[2] * rings[0][:, 2].mean()
            faces.append([r for r in rings if len(r) > 2])
        if not floor or not roof_area:
            continue
        foot = shapely.union_all(shapely.make_valid(np.array(floor)), grid_size=0.01)
        parts = [p for p in shapely.get_parts(foot) if p.geom_type == "Polygon" and p.area > 4]
        if not parts:
            continue
        foot = parts[0] if len(parts) == 1 else shapely.MultiPolygon(parts)
        out.append(dict(geom=foot, h=max(roof_vol / roof_area - z0, 2.2), base=0.0, roof=0, rh=0.0,
                        kind=0, z0=float(z0), faces=faces))
    return out


def load_cached(town, bounds):
    """`load_lod2`, kept on disk until this file or the region changes."""
    key = hashlib.sha256(Path(__file__).read_bytes() + repr((town, bounds)).encode()).hexdigest()[:12]
    path = CACHE / f"lod2-{town}-{key}.pickle"
    if path.exists():
        return pickle.loads(path.read_bytes())
    for old in CACHE.glob(f"lod2-{town}-*.pickle"):
        old.unlink()
    out = load_lod2(town, bounds)
    path.write_bytes(pickle.dumps(out))
    return out


def cut_passage(b, zone, lift):
    """Opens `zone` (plan polygon) through a measured building, up to height `lift`."""
    faces = []
    for face in b["faces"]:
        ring = face[0]
        n = _normal(ring)
        plan = shapely.LineString(ring[:, :2])
        if abs(n[2]) > 0.1 * np.linalg.norm(n) or ring[:, 2].min() >= lift or not zone.intersects(plan):
            faces.append(face)
            continue
        # Work in wall coordinates: u along the wall, height.
        d = np.array([-n[1], n[0]]) / np.hypot(n[0], n[1])
        o = ring[0, :2]
        flat = lambda r: np.column_stack([(r[:, :2] - o) @ d, r[:, 2]])
        wall = shapely.make_valid(shapely.Polygon(flat(ring), [flat(r) for r in face[1:]]))
        u = flat(ring)[:, 0]
        ends = o + np.outer([u.min(), u.max()], d)
        doors = []
        for g in shapely.get_parts(zone.intersection(shapely.LineString(ends))):
            if g.geom_type == "LineString":
                v = (shapely.get_coordinates(g) - o) @ d
                doors.append((v.min(), v.max()))
        # Upright strips, so a piece of wall never spans the opening.
        lo, hi = ring[:, 2].min() - 5, ring[:, 2].max() + 5
        gap = shapely.union_all([shapely.box(p, lo, q, hi) for p, q in doors])
        above = shapely.union_all([shapely.box(p, lift, q, hi) for p, q in doors])
        for p in [*shapely.get_parts(wall.difference(gap)), *shapely.get_parts(wall.intersection(above))]:
            if p.geom_type == "Polygon" and p.area > 0.05:
                p = shapely.orient_polygons(p)
                # u, height is seen from outside when u runs left to right.
                faces.append([np.column_stack([o + np.outer(c[:-1, 0], d), c[:-1, 1]])
                              for c in map(shapely.get_coordinates, (p.exterior, *p.interiors))])
    for p in shapely.get_parts(zone.intersection(b["geom"])):
        if p.geom_type != "Polygon" or p.area < 1:
            continue
        p = shapely.orient_polygons(p)
        c = shapely.get_coordinates(p.exterior)
        faces.append([np.column_stack([c[-1:0:-1], np.full(len(c) - 1, lift)])])  # ceiling, looks down
        for s, e in zip(c, c[1:]):
            mid = shapely.Point((s + e) / 2)
            if b["geom"].boundary.distance(mid) < 0.05:
                continue  # the mouth
            q = np.array([[*s, lift], [*e, lift], [*e, b["z0"]], [*s, b["z0"]]])
            faces.append([q])  # side wall, faces the passage
    return dict(b, faces=faces, geom=b["geom"].difference(zone))


def _spires(measured, lg, mapped, mg, ground):
    """Lidar often misses the thin tip of a spire. Take that from the map."""
    out = []
    tree = shapely.STRtree(lg)
    for b, g in zip(mapped, mg):
        if b["kind"] != 7 or not b["roof"]:
            continue
        hit = tree.query(g, predicate="intersects")
        if not len(hit):
            continue
        top = max(f[0][:, 2].max() for k in hit for f in measured[k]["faces"])
        c = g.centroid
        if float(ground([c.x], [c.y])[0]) + b["h"] > top - 5 and g.area < 100:
            out.append(b)
    return out


def merge(measured, mapped, ground, log=print):
    """Measured shapes win. Mapped footprints stay where nothing was measured
    (new houses, canopies), and lend their use to the measured ones."""
    mg = np.array([b["geom"] for b in mapped])
    lg = np.array([b["geom"] for b in measured])
    i, j = shapely.STRtree(lg).query(mg, predicate="intersects")
    both = shapely.area(shapely.intersection(mg[i], lg[j]))
    share = np.zeros(len(mg))
    np.add.at(share, i, both)
    share /= shapely.area(mg)
    for k in np.argsort(both):  # largest overlap last: it decides
        kind = mapped[i[k]]["kind"]
        if kind and kind != 8:
            measured[j[k]]["kind"] = kind
        # A look counts when the footprints mean the same house.
        if kind != 8 and both[k] > 0.3 * min(shapely.area(lg[j[k]]), shapely.area(mg[i[k]])):
            m = measured[j[k]]
            m["look"] = share_look(mapped[i[k]]["look"], m.get("look", EMPTY))
    for b in measured:
        b.setdefault("look", EMPTY)
    rest = [b for b, s in zip(mapped, share) if s < 0.35 or (b["base"] >= 3 and b["kind"] == 8)]
    spires = _spires(measured, lg, mapped, mg, ground)
    log(f"  buildings: {len(measured)} measured, {len(rest)} from the map only, {len(spires)} spire parts")
    return measured + rest + spires


def pack(blds, z_shift):
    """Flat arrays for the chunk: points, ring sizes, faces per building, kinds."""
    xy, z, rings, per, kind = [], [], [], [], []
    for b, low in zip(blds, z_shift):
        for face in b["faces"]:
            for k, r in enumerate(face):
                # The foot goes into the ground, so slopes show no gap.
                h = np.where(r[:, 2] < b["z0"] + 0.05, low, r[:, 2])
                xy.append(r[:, :2])
                z.append(h)
                rings.append(len(r) | (HOLE if k else 0))
        per.append(len(b["faces"]))
        kind.append(b["kind"])
    return xy, z, np.array(rings, "u2"), np.array(per, "u2"), np.array(kind, "u1")
