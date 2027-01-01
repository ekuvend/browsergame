"""Raised platforms beside the railway.

The map has them either as an outline or only as a line down the middle. Either way the edge beside
the track ends up at the same distance from it, so trains fit and nobody has to jump.
"""
import numpy as np
import shapely

from .trains import name_of, tags_of, usable

HIGH = 0.55         # above the rails, as the low floor trains here need it
EDGE = 1.68         # from the middle of the track to the edge; trains are 1.6 half wide
RAMP = 7.0          # the ends come down over this length
STEP = 8.0          # pieces along the track
BOGIES, OVER = 16.9, 3.6     # a car stands on the track at two points, and its nose sticks out; in a bend it cuts the corner
WIDE = (1.6, 4.5)   # half width where only a line is known
DIG = 0.5           # walls go this far into the ground
POSTS = ["shelter", "bench", "bin", "lamp_low"]     # furniture, as the game names it
GAP = 1.6           # wider than this is meant to be there
LAMPS = 26.0        # between two lamps


def _slabs(axis, lo, hi, reach=40.0):
    """Cuts across the track, closer together where the ramps are."""
    at = {lo, hi, lo + RAMP, hi - RAMP} if hi - lo > 2.5 * RAMP else {lo, (lo + hi) / 2, hi}
    at |= set(np.arange(lo + RAMP + STEP, hi - RAMP - STEP / 2, STEP))
    at = np.array(sorted(at))
    p = shapely.get_coordinates(shapely.line_interpolate_point(axis, at))
    q = shapely.get_coordinates(shapely.line_interpolate_point(axis, np.minimum(at + 1, axis.length))) - shapely.get_coordinates(shapely.line_interpolate_point(axis, np.maximum(at - 1, 0)))
    n = np.column_stack([-q[:, 1], q[:, 0]]) / np.hypot(*q.T)[:, None] * reach
    return [shapely.Polygon([p[k] + n[k], p[k] - n[k], p[k + 1] - n[k + 1], p[k + 1] + n[k + 1]]) for k in range(len(at) - 1)]


def _joined(rails, tree, i):
    """A track with each way on past its switches: a car stands on two pieces there."""
    def onward(c, left=30.0):
        # Ways that go on from the end of `c` without a corner.
        out = []
        for k in tree.query(shapely.points(c[-1]), predicate="dwithin", distance=0.05):
            q = shapely.get_coordinates(rails[k])
            q = q if np.hypot(*(q[0] - c[-1])) < 0.05 else q[::-1]
            u, v = c[-1] - c[-2], q[1] - q[0]
            if np.hypot(*(q[0] - c[-1])) < 0.05 and u @ v > 0.9 * np.hypot(*u) * np.hypot(*v):
                long = np.hypot(*np.diff(q, axis=0).T).sum()
                out += [np.vstack([q[1:], w]) for w in (onward(q, left - long) if long < left else [c[:0]])]
        return out or [c[:0]]
    c = shapely.get_coordinates(rails[i])
    for a in onward(c[::-1]):
        for b in onward(c):
            yield shapely.linestrings(np.vstack([a[::-1], c, b]))


def _swept(rail, area):
    """What a train needs on this track beside the platform."""
    s = shapely.line_locate_point(rail, shapely.points(shapely.get_coordinates(area)))
    lo, hi = max(0, s.min() - 30), min(rail.length, s.max() + 30)
    at = np.arange(lo, hi - BOGIES, 2.0)
    parts = [shapely.buffer(rail, EDGE)]
    if len(at):
        a, b = (shapely.get_coordinates(shapely.line_interpolate_point(rail, q)) for q in (at, at + BOGIES))
        u = (b - a) / np.hypot(*(b - a).T)[:, None] * OVER
        parts += list(shapely.buffer(shapely.linestrings(np.stack([a - u, b + u], 1)), EDGE + 0.09, cap_style="flat"))
    return shapely.union_all(parts)


class Platforms:
    def __init__(self, infra, seg, ways, ground, near, log=print):
        rows = [r for r in seg.itertuples() if usable(r) and r.geom.geom_type == "LineString"]
        self.rails = np.array([shapely.line_merge(g) for g in shapely.get_parts(shapely.line_merge(shapely.union_all([r.geom for r in rows])))])
        tree = shapely.STRtree(self.rails)
        road = [shapely.buffer(w.line, w.width / 2 + 0.3, cap_style="flat") for w in ways if w.cls != "rail" and not w.deck]
        road_tree = shapely.STRtree(road)
        self.tops, self.walls, self.areas, self.list = [], [], [], []
        self.posts, self.walks, self.signs = [], [], []
        halts = {name_of(r.names): r.geom for r in infra[infra["class_"].isin(["railway_station", "railway_halt"])].itertuples()}
        lamps = np.array([r.geom for r in infra[infra["class_"] == "street_lamp"].itertuples()])
        for r in infra[infra["class_"] == "platform"].itertuples():
            tag = tags_of(r.source_tags)
            if tag.get("train") != "yes" or not near.contains(r.geom):
                continue
            axis = self.rails[tree.nearest(r.geom)]
            d = axis.distance(r.geom)
            if d > 8:
                continue
            flat = r.geom.geom_type.endswith("Polygon")
            area = r.geom if flat else shapely.buffer(r.geom, float(np.clip(d - EDGE, *WIDE)), cap_style="flat")
            # No gap to the train where the map leaves a little or the track bends away.
            beside = self.rails[tree.query(area, predicate="dwithin", distance=EDGE + GAP)]
            reach = shapely.union_all([shapely.buffer(b, EDGE + GAP) for b in beside])
            area = shapely.union(area, shapely.intersection(shapely.buffer(area, GAP, cap_style="flat", join_style="mitre"), reach))
            area = shapely.difference(area, shapely.union_all([_swept(w, area) for i in tree.query(area, predicate="dwithin", distance=EDGE + 1) for w in _joined(self.rails, tree, i)]))
            on = [road[i] for i in road_tree.query(area, predicate="intersects")]
            if on:
                area = shapely.difference(area, shapely.union_all(on))
            area = shapely.set_precision(shapely.simplify(area, 0.05), 1 / 64)
            parts = [g for g in shapely.get_parts(area) if g.geom_type == "Polygon" and g.area > 30]
            name = min(halts, key=lambda n: halts[n].distance(r.geom))
            for g in parts:
                self._build(g, axis, ground)
                self._furnish(g, axis, tag, name if halts[name].distance(g) < 300 else "", lamps[shapely.distance(lamps, g) < 6])
        self.tree = shapely.STRtree(self.areas)
        log(f"  platforms: {len(self.list)}, {sum(a.area for a in self.areas):.0f} m2, {len(self.tops)} triangles, highest {max((t[:, 2] - t[:, 3]).max() for t in self.tops):.2f} m over the ground")

    def _build(self, g, axis, ground):
        c = shapely.get_coordinates(g)
        s = shapely.line_locate_point(axis, shapely.points(c))
        lo, hi = float(s.min()), float(s.max())
        # A short platform has shorter ramps.
        ramp = min(RAMP, (hi - lo) / 2.5)

        def height(p):
            s = shapely.line_locate_point(axis, shapely.points(p))
            rail = ground(*shapely.get_coordinates(shapely.line_interpolate_point(axis, s)).T)
            low = ground(*p.T)
            k = np.clip(np.minimum(s - lo, hi - s) / ramp, 0, 1)
            return np.maximum(low + 0.02, low + (rail + HIGH - low) * k), low
        rim = shapely.boundary(g)
        beside = shapely.union_all(shapely.buffer(self.rails[shapely.STRtree(self.rails).query(g, predicate="dwithin", distance=4)], EDGE + 0.25))
        for slab in _slabs(axis, lo, hi):
            for q in shapely.get_parts(shapely.intersection(g, slab)):
                if q.geom_type != "Polygon" or q.area < 0.02:
                    continue
                for t in shapely.get_parts(shapely.constrained_delaunay_triangles(q)):
                    p = shapely.get_coordinates(shapely.orient_polygons(t))[:3]
                    z, low = height(p)
                    self.tops.append(np.column_stack([p, z, low]))
                edge = shapely.get_coordinates(shapely.orient_polygons(q).exterior)
                mid = shapely.points((edge[:-1] + edge[1:]) / 2)
                out = shapely.distance(rim, mid) < 0.03
                z, low = height(edge)
                track = shapely.intersects(beside, mid)
                for k in np.flatnonzero(out):
                    if np.hypot(*(edge[k + 1] - edge[k])) > 0.02:
                        self.walls.append((*edge[k], *edge[k + 1], low[k] - DIG, low[k + 1] - DIG, z[k], z[k + 1], int(track[k])))
        self.areas.append(g)
        self.list.append({"height": height, "span": (lo, hi)})

    def _across(self, g, axis, s):
        """Cut across the platform: the end away from the track, the end beside it, and whether that far end has a track as well."""
        p, q = (shapely.get_coordinates(axis.interpolate(s + e))[0] for e in (-1, 1))
        n = np.array([p[1] - q[1], q[0] - p[0]]) / np.hypot(*(q - p))
        m = (p + q) / 2
        cut = [c for c in shapely.get_parts(shapely.intersection(g, shapely.linestrings([m - n * 40, m + n * 40]))) if c.length > 1]
        if not cut:
            return None
        c = shapely.get_coordinates(min(cut, key=lambda c: c.distance(axis)))[[0, -1]]
        near, far = sorted(c, key=lambda e: np.hypot(*(e - m)))
        return far, near, shapely.distance(self.rails, shapely.points(far)).min() < 2.6

    def _furnish(self, g, axis, tag, name, lamps):
        """Shelter, benches, lamps and the name of the halt along the back, a line to walk on between them and the edge."""
        lo, hi = self.list[-1]["span"]
        height, mid = self.list[-1]["height"], (lo + hi) / 2

        def put(s, back, off=0.0):
            """Place and way to look, `back` metres before the far edge; on an island down the middle."""
            c = self._across(g, axis, np.clip(s, lo + 0.3, hi - 0.3))
            if c is None:
                return None
            far, near, island = c
            w = np.hypot(*(near - far))
            u = (near - far) / w
            p = (far + near) / 2 if island else far + u * min(back, w - 0.5)
            return p, u, w, island

        def post(kind, s, back):
            at = put(s, back)
            if at and at[2] > 2.2:
                self.posts.append((*at[0], float(height(at[0][None])[0][0]), POSTS.index(kind), np.arctan2(at[1][1], at[1][0])))
        if hi - lo > 60:
            if tag.get("shelter") == "yes":
                post("shelter", mid, 0.95)
            post("bin", mid + 3.0, 0.5)
            for d in (-24, 24):
                post("bench", mid + d, 0.55)
        for s in np.arange(lo + 9, hi - 8, LAMPS):
            at = put(s, 0.35)
            if at and (not len(lamps) or shapely.distance(lamps, shapely.points(at[0])).min() > LAMPS / 2):
                post("lamp_low", s + 1.2, 0.35)
        if name and hi - lo > 60:
            for d in (-34, 34):
                at = put(mid + d, 0.25)
                if at:
                    self.signs.append({"name": name, "at": (*at[0], float(height(at[0][None])[0][0])), "way": at[1]})
        line = []
        for s in np.arange(lo + 2, hi - 1, 2.5):
            c = self._across(g, axis, s)
            if c and np.hypot(*(c[1] - c[0])) > 2.0:
                w = np.hypot(*(c[1] - c[0]))
                # Behind the line, before the furniture.
                line.append(c[1] + (c[0] - c[1]) / w * min(1.25, w / 2))
        if len(line) > 4:
            self.walks.append(np.array(line))

    def over(self, x, y):
        """Platform below each point, -1 = none."""
        out = np.full(len(x), -1)
        i, j = self.tree.query(shapely.points(x, y), predicate="intersects")
        out[i] = j
        return out

    def settle(self, props, trees):
        """Things on a platform stand on it; trees do not."""
        p = np.array(props).reshape(-1, 5)
        on = self.over(p[:, 0], p[:, 1])
        near = np.zeros(len(p), bool)
        near[np.unique(self.tree.query(shapely.points(p[:, :2]), predicate="dwithin", distance=1.5)[0])] = True
        return [q for q, a, b in zip(props, on, near) if not (b and q[2] in trees)]

    def lift(self, x, y, z):
        """Ground or platform height for points whose ground is z."""
        on, z = self.over(x, y), np.array(z, float)
        for k in np.unique(on[on >= 0]):
            m = on == k
            z[m] = self.list[k]["height"](np.column_stack([np.asarray(x)[m], np.asarray(y)[m]]))[0]
        return z
