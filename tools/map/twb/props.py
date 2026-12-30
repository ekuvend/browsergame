"""Point props and thin barriers."""
import numpy as np
import shapely

from .sources import tags_of
from .street import face_road

PROPS = ["tree", "conifer", "lamp", "signal", "bus_stop", "lamp_low", "signal_arm", "signal_walk"]
#            height, thickness
BARRIERS = {"fence": (1.6, 0.06), "wall": (1.8, 0.3), "retaining_wall": (1.0, 0.4),
            "city_wall": (8.0, 1.8), "guard_rail": (0.75, 0.15), "hedge": (1.2, 0.7)}
BARRIER_KINDS = list(BARRIERS)
WOOD_SPACING = 7.0
WOOD_MARGIN = 2.5   # planted woods keep this far from a road edge
CONIFER_R = 2.1     # widest branches of the model, metres


def _touches(points, areas):
    hit = np.zeros(len(points), bool)
    hit[shapely.STRtree(points).query(areas, predicate="intersects")[1]] = True
    return hit


def load_props(land, infra, road, decks, water, bounds, ways, poles):
    """(x, y, kind, scale, yaw). `poles` are the finished signals. Real points first, then trees to fill mapped woods."""
    rng = np.random.default_rng(1219)  # first written mention of Tallinn
    pts, kinds = [], []

    def add(p, k):
        pts.append(p)
        kinds.append(k)

    for r in land.itertuples():
        if r.class_ == "tree" and r.geom.geom_type == "Point":
            t = tags_of(r.source_tags)
            add((r.geom.x, r.geom.y), 1 if t.get("leaf_type") == "needleleaved" else 0)
        elif r.class_ == "tree_row" and r.geom.geom_type == "LineString":
            for d in np.arange(0, r.geom.length + 0.1, 8.0):
                p = r.geom.interpolate(d)
                add((p.x, p.y), 0)
    for r in infra.itertuples():
        k = {"street_lamp": 2, "bus_stop": 4}.get(r.class_)
        if k and r.geom.geom_type == "Point":
            add((r.geom.x, r.geom.y), k)

    mapped = len(pts)
    box = shapely.box(*bounds)
    for r in land.itertuples():
        if r.class_ in ("wood", "forest") and r.geom.geom_type.endswith("Polygon"):
            g = shapely.make_valid(r.geom).intersection(box)
            x0, y0, x1, y1 = g.bounds if not g.is_empty else (0, 0, 0, 0)
            gx, gy = np.meshgrid(np.arange(x0, x1, WOOD_SPACING), np.arange(y0, y1, WOOD_SPACING))
            q = np.column_stack([gx.ravel(), gy.ravel()])
            q += rng.uniform(-2.8, 2.8, q.shape)
            leaf = tags_of(r.source_tags).get("leaf_type")
            share = {"needleleaved": 0.95, "broadleaved": 0.05}.get(leaf, 0.35)
            q = q[shapely.contains_xy(g, q[:, 0], q[:, 1])] if len(q) else q
            for p in q:
                add((p[0], p[1]), int(rng.random() < share))

    P, K = np.array(pts), np.array(kinds)
    geoms = shapely.points(P)
    solid = K != 3
    drop = solid & (_touches(geoms, road) | _touches(geoms, decks))
    drop |= (K < 2) & _touches(geoms, np.array([g for g, _ in water]))
    gap = np.full(len(P), 99.0)
    i, d = shapely.STRtree(road[~shapely.is_empty(road)]).query_nearest(
        geoms, max_distance=6, return_distance=True, all_matches=False)
    gap[i[0]] = d
    drop |= (np.arange(len(P)) >= mapped) & (gap < WOOD_MARGIN)
    scale = rng.uniform(0.75, 1.25, len(P))
    # Real conifers stay where they are, but their skirts keep out of the lane.
    skirt = K == 1
    scale[skirt] = np.minimum(scale[skirt], np.maximum(gap[skirt] / CONIFER_R, 0.45))
    yaw = rng.uniform(0, 2 * np.pi, len(P))
    face, kerb = face_road(P, ways)
    post = (K == 2) | (K == 4)
    yaw[post] = face[post]
    K = np.where((K == 2) & (kerb > 7), 5, K)  # park and yard lamps are short
    out = np.column_stack([P, K, scale, yaw])[~drop]
    signs = np.array([(x, y, PROPS.index(kind), phase, a) for x, y, kind, phase, a in poles]).reshape(-1, 5)
    # Lamps and trees must not stand inside a signal.
    if len(signs):
        d = shapely.distance(shapely.points(out[:, :2]), shapely.multipoints(signs[:, :2]))
        out = out[d > 0.5]
    return np.concatenate([out, signs])


def load_barriers(infra, road, low_decks, paths):
    """[(kind, coords)] with gaps where roads and gates pass."""
    gates = [r.geom for r in infra.itertuples()
             if r.class_ in ("gate", "lift_gate") and r.geom.geom_type == "Point"]
    gaps = shapely.buffer(np.array(gates), 2.0, quad_segs=2)
    gap_tree = shapely.STRtree(gaps)
    walk = np.array([shapely.buffer(g, w / 2 + 0.3, quad_segs=1) for g, w, _ in paths])
    walk_tree = shapely.STRtree(walk)
    roads = road[~shapely.is_empty(road)]
    road_tree = shapely.STRtree(roads)
    deck_tree = shapely.STRtree(low_decks)
    out = []
    for r in infra.itertuples():
        if r.class_ not in BARRIERS:
            continue
        g = r.geom.boundary if r.geom.geom_type.endswith("Polygon") else r.geom
        for tree in (gap_tree, walk_tree, road_tree, deck_tree):
            hit = tree.query(g, predicate="intersects")
            if len(hit):
                g = g.difference(shapely.union_all(tree.geometries[hit]))
        for p in shapely.get_parts(g):
            if p.geom_type == "LineString" and p.length > 0.8:
                out.append((BARRIER_KINDS.index(r.class_), shapely.get_coordinates(shapely.simplify(p, 0.1))))
    return out
