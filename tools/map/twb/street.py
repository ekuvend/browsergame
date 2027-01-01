"""What stands beside the carriageway: kerbs, ramps, snow banks, signals, lamps."""
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import shapely

from .ortho import frame
from .paint import STREET
from .sources import tags_of

# Height of a ploughed bank on an open street, metres.
BANK = {"trunk": 0.95, "primary": 0.9, "secondary": 0.8, "tertiary": 0.65, "unclassified": 0.55,
        "residential": 0.5, "living_street": 0.28, "service": 0.2}
FILL = 1.6       # gaps up to twice this between kerb, walk and house are paved
WALK_REACH = 7.0


def sidewalks(ways, paths, walls, lots, road, boxes):
    """Per tile: raised pavement next to streets. Fills the slivers that a mapped
    centre line leaves between kerb, walk and house wall."""
    street = np.array([shapely.buffer(w.line, w.width / 2, quad_segs=2) for w in ways
                       if w.cls in STREET and not w.deck and not w.cut])
    walk = np.array([shapely.buffer(g, w / 2, quad_segs=2) for g, w, _ in paths])
    trees = [shapely.STRtree(v) for v in (street, walk, walls, lots)]

    def make(box, roads):
        near = shapely.buffer(box, 6, join_style="mitre")
        st, wk, wl, lt = (t.geometries[t.query(near, predicate="intersects")] for t in trees)
        if not len(st):
            return shapely.Polygon()
        house = shapely.union_all(wl)
        solid = shapely.union_all([roads, house, *wk])
        # Mitred buffers can cross themselves.
        full = shapely.make_valid(shapely.buffer(shapely.buffer(solid, FILL, quad_segs=2, join_style="mitre"), -FILL,
                                                 quad_segs=2, join_style="mitre"))
        reach = shapely.buffer(shapely.union_all(st), WALK_REACH, quad_segs=2)
        out = shapely.intersection(full, reach).difference(shapely.union_all([roads, house, *lt]))
        out = shapely.buffer(shapely.buffer(out, -0.35, quad_segs=1, join_style="mitre"), 0.35,
                             quad_segs=1, join_style="mitre")
        return shapely.simplify(shapely.intersection(shapely.make_valid(out), box), 0.08)

    with ThreadPoolExecutor() as ex:  # GEOS drops the GIL
        return np.array(list(ex.map(make, boxes, road)))


def bank_heights(ways, walls):
    """Metres per way. Narrow streets have no room, so the snow is carted away."""
    tree = shapely.STRtree(walls)
    out = {}
    for w in ways:
        h = BANK.get(w.cls, 0.0)
        if h and not w.deck and not w.covered and not w.cut:
            p = shapely.line_interpolate_point(w.line, np.linspace(0.1, 0.9, 5), normalized=True)
            i, d = tree.query_nearest(p, max_distance=20, return_distance=True, all_matches=False)
            gap = np.full(5, 20.0)
            gap[i[0]] = d
            h *= np.clip((np.percentile(gap, 30) - w.width / 2 - 0.4) / 3.0, 0.2, 1.0)
        else:
            h = 0.0
        out[id(w)] = float(h)
    return out


def ramps(infra, ways, paths):
    """[(x, y, kerb radius, bank radius)]: where people and wheels cross the kerb."""
    street = [w for w in ways if w.cls in STREET and not w.deck]
    tree = shapely.STRtree([w.line for w in street])
    out = []
    pts, kinds = [], []
    for r in infra.itertuples():
        if r.geom.geom_type == "Point" and r.class_ in ("crossing", "kerb", "bus_stop"):
            if r.class_ == "kerb" and tags_of(r.source_tags).get("kerb") not in ("lowered", "flush"):
                continue
            pts.append(r.geom)
            kinds.append(r.class_)
    near, dist = tree.query_nearest(pts, max_distance=9, return_distance=True, all_matches=False)
    for (a, b), d in zip(zip(*near), dist):
        w, p = street[b], pts[a]
        s = w.line.project(p)
        c, n = frame(w.line, np.array([s]))
        if kinds[a] == "crossing" and d < 1:
            for side in (-1, 1):
                out.append((*(c[0] + n[0] * side * (w.width / 2 + 0.5)), 2.3, 3.2))
        elif kinds[a] == "kerb":
            out.append((p.x, p.y, 1.6, 2.2))
        elif kinds[a] == "bus_stop":
            side = np.sign((np.array([p.x, p.y]) - c[0]) @ n[0]) or 1
            for e in (-9, -3, 3, 9):
                q, m = frame(w.line, np.array([np.clip(s + e, 0, w.line.length)]))
                out.append((*(q[0] + m[0] * side * (w.width / 2 + 0.8)), 0.0, 4.0))
    # Walks that meet a street without a mapped crossing.
    bands = np.array([shapely.buffer(w.line, w.width / 2, cap_style="flat").boundary for w in street])
    lines = np.array([g for g, _, side in paths])
    i, j = shapely.STRtree(lines).query(bands, predicate="intersects")
    hits = shapely.intersection(bands[i], lines[j])
    for g in hits:
        for p in shapely.get_parts(g):
            if p.geom_type == "Point":
                out.append((p.x, p.y, 1.6, 2.2))
    out = np.array(out)
    # One is enough where many fall together.
    key = np.round(out / [1.0, 1.0, 5, 5]).astype(int)
    return out[np.unique(key, axis=0, return_index=True)[1]]


def _turn(vx, vy):
    """Yaw that points a model's face (+z) along (vx, vy north)."""
    return np.arctan2(vx, -vy)


class Signals:
    """Turns signal nodes, which the map puts on the centre line, into poles at the kerb."""

    def __init__(self, infra, ways, paint, road, walls, log=print):
        self.ways, self.paint = ways, paint
        self.road = shapely.STRtree(road[~shapely.is_empty(road)])
        self.walls = shapely.STRtree(walls)
        self.poles = []   # (x, y, kind, yaw, phase angle)
        ends = {}
        self.street = [w for w in ways if w.cls not in ("rail", "track", "pedestrian")]
        for w in self.street:
            ends.setdefault(w.nodes[0], []).append((w, -1))   # travels towards its start
            ends.setdefault(w.nodes[-1], []).append((w, 1))
        self.ends = ends
        self.tree = shapely.STRtree([w.line for w in self.street])
        self.bands = shapely.STRtree([shapely.buffer(w.line, w.width / 2, cap_style="flat") for w in self.street])
        nodes, tags, walk = [], [], []
        for r in infra.itertuples():
            if r.geom.geom_type != "Point":
                continue
            t = tags_of(r.source_tags)
            if r.class_ == "traffic_signals":
                nodes.append(r.geom)
                tags.append(t)
            elif r.class_ == "crossing" and (t.get("crossing") == "traffic_signals" or t.get("crossing:signals") == "yes"):
                walk.append(r.geom)
        lost, inner = 0, 0
        done, later = set(), []
        for p, t in zip(nodes, tags):
            for w, s, sign in self._approaches(p, t):
                key = (id(w), sign, int(s // 12))
                if key in done:
                    continue
                done.add(key)
                if not self._vehicle(w, s, sign):
                    later.append((w, s, sign))
        for a in later:
            if self._covered(*a):
                inner += 1
            elif not any(self._vehicle(*b) for b in self._upstream(*a)) and not self._vehicle(*a, far=True):
                lost += 1
        cars = len(self.poles)
        for p in walk:
            self._people(p)
        self._phases()
        log(f"  signals: {len(nodes)} nodes -> {cars} poles at the kerb ({inner} more are inside a junction that has lights before it, {lost} had no room), "
            f"{len(self.poles) - cars} for people")

    def _approaches(self, p, t):
        i, d = self.tree.query_nearest(p, max_distance=1.5, return_distance=True, all_matches=True)
        if not len(i):
            return []
        w = self.street[i[0]]
        s = w.line.project(p)
        L = w.line.length
        if 1.0 < s < L - 1.0:
            want = t.get("traffic_signals:direction")
            if w.oneway or want == "forward":
                return [(w, s, 1)]
            if want == "backward":
                return [(w, s, -1)]
            if want == "both" or t.get("traffic_signals") == "pedestrian_crossing" or min(s, L - s) > 45:
                return [(w, s, 1), (w, s, -1)]
            return [(w, s, 1 if L - s < s else -1)]
        node = w.nodes[0] if s <= 1.0 else w.nodes[-1]
        arms = self.ends.get(node, [])
        if len(arms) < 3:  # split point in the middle of a street
            want = t.get("traffic_signals:direction")
            out = [(a, a.line.length if sign > 0 else 0.0, sign) for a, sign in arms if not (a.oneway and sign < 0)]
            if want in ("forward", "backward"):
                out = [o for o in out if (o[2] > 0) == (want == "forward")]
            return out[:2]
        out = []
        for a, sign in arms:
            if (a.oneway and sign < 0) or a.cls == "service" or a.line.length < 6:
                continue
            others = [k for k in self.bands.query(p, predicate="dwithin", distance=1)
                      if self.street[k] is not a]
            zone = shapely.union_all(self.bands.geometries[others]) if others else shapely.Polygon()
            back = 4.0
            while back < min(28, a.line.length - 1):
                q = a.line.interpolate(a.line.length - back if sign > 0 else back)
                if zone.distance(q) > 1.0:
                    break
                back += 1.0
            out.append((a, a.line.length - back if sign > 0 else back, sign))
        return out

    def _free(self, x, y, gap=0.35):
        p = shapely.points(x, y)
        return not len(self.road.query(p, predicate="dwithin", distance=gap)) \
            and not len(self.walls.query(p, predicate="dwithin", distance=0.3))

    def _upstream(self, w, s, sign, reach=45.0, step=5.0):
        """Places further back on the way that leads here, one after the other."""
        left, seen = reach, {id(w)}
        while True:
            back = s if sign > 0 else w.line.length - s
            for d in np.arange(step, min(back, left), step):
                yield w, s - sign * d, sign
            left -= back
            if left <= 0:
                return
            node = w.nodes[0] if sign > 0 else w.nodes[-1]
            _, n = frame(w.line, np.array([0.5 if sign > 0 else max(w.line.length - 0.5, 0)]))
            go, best = np.array([-n[0, 1], n[0, 0]]) * sign, None
            for a, end in self.ends.get(node, []):   # `end` = the way runs into the node
                if id(a) in seen or a.cls == "service" or (a.oneway and end < 0):
                    continue
                _, m = frame(a.line, np.array([a.line.length - 0.5 if end > 0 else 0.5]))
                same = float(np.array([-m[0, 1], m[0, 0]]) * end @ go)
                if same > 0.75 and (best is None or same > best[0]):
                    best = same, a, end
            if best is None:
                return
            _, w, sign = best
            s = w.line.length if sign > 0 else 0.0
            seen.add(id(w))

    def _covered(self, w, s, sign):
        """Who comes here has passed a light for this direction just before."""
        for a, t, g in ((w, s, sign), *self._upstream(w, s, sign)):
            c, n = frame(a.line, np.array([float(np.clip(t, 0, a.line.length))]))
            way = np.arctan2(n[0, 0] * g, -n[0, 1] * g)
            for x, y, _, _, phase in self.poles:
                if np.hypot(x - c[0, 0], y - c[0, 1]) < a.width / 2 + 7 and np.cos(phase - way) > 0.8:
                    return True
        return False

    def _beside(self, w, s, side, reach=5.1):
        """First free spot outward from the kerb, or None."""
        c, n = frame(w.line, np.array([float(np.clip(s, 0, w.line.length))]))
        for out in np.arange(0.6, reach, 0.4):
            q = c[0] + n[0] * side * (w.width / 2 + out)
            if self._free(*q):
                return q
        return None

    def _vehicle(self, w, s, sign, far=False):
        line = None
        stop = [q for q in self.paint.stop_at if q[0] is w and q[2] == sign and abs(q[1] - s) < 25]
        if stop:
            s = min(stop, key=lambda q: abs(q[1] - s))[1]
        elif w in self.paint.ways:
            # Zebra ahead: stop in front of it.
            c, _ = frame(w.line, np.array([s]))
            boxes = self.paint.zebra_boxes
            if len(boxes):
                k = self.paint.zebra_tree.query(shapely.points(c[0]), predicate="dwithin", distance=5)
                if len(k):
                    s = w.line.project(shapely.centroid(boxes[k[0]])) - sign * (3.6)
            s = float(np.clip(s, 1, max(w.line.length - 1, 1)))
            line = w, s, sign
        for e in (1.5, 0.5, 3.0, -1.0, 5.0, -3.0):
            for side in (sign, -sign) if w.oneway else (sign,):
                q = self._beside(w, s + sign * e, side, 8.5 if far else 5.1)
                if q is None:
                    continue
                if line:
                    self.paint.stop_line(*line)
                    self.paint.stop_at.append(line)
                _, n = frame(w.line, np.array([float(np.clip(s, 0, w.line.length))]))
                go = np.array([-n[0, 1], n[0, 0]]) * sign   # travel direction
                lanes = self.paint.lanes.get(id(w), [0.0])
                count = len(lanes) if w.oneway else sum(1 for t in lanes if t * sign > 0)
                mast = (count >= 3 or far) and side == sign
                self.poles.append((*q, "signal_arm" if mast else "signal", _turn(*-go), np.arctan2(go[1], go[0])))
                return True
        return False

    def _people(self, p):
        i, d = self.tree.query_nearest(p, max_distance=1.5, return_distance=True, all_matches=False)
        if not len(i):
            return
        w = self.street[i[0]]
        s = w.line.project(p)
        for side in (1, -1):
            for e in (2.2, -2.2, 3.0, -3.0):
                q = self._beside(w, s + e, side)
                if q is None or np.hypot(*(q - [p.x, p.y])) > w.width / 2 + 5:
                    continue
                if any(np.hypot(q[0] - o[0], q[1] - o[1]) < 1.8 for o in self.poles):
                    break
                _, n = frame(w.line, np.array([s]))
                look = -n[0] * side          # faces people on the far side
                self.poles.append((*q, "signal_walk", _turn(*look), np.arctan2(-n[0, 0], n[0, 1])))
                break

    def _phases(self):
        """Two phases per junction: one street, then the other. People go when their street stops."""
        if not self.poles:
            return
        xy = np.array([(p[0], p[1]) for p in self.poles])
        n = len(xy)
        group = np.arange(n)
        pairs = shapely.STRtree(shapely.points(xy)).query(shapely.points(xy), predicate="dwithin", distance=32)
        for _ in range(12):
            for a, b in pairs.T:
                m = min(group[a], group[b])
                group[a] = group[b] = m
        out = []
        for g in np.unique(group):
            who = np.nonzero(group == g)[0]
            cars = [k for k in who if self.poles[k][2] != "signal_walk"] or list(who)
            v = np.exp(2j * np.array([self.poles[k][4] for k in cars]))
            axis = np.angle(v[0] if abs(v.sum()) < 0.3 else v.sum()) / 2
            for k in who:
                x, y, kind, yaw, a = self.poles[k]
                along = abs(np.cos(a - axis)) > 0.707
                go = along != (kind == "signal_walk")
                out.append((x, y, kind, 0.01 if go else 0.02, yaw))
        self.poles = out


def face_road(points, ways, reach=14.0):
    """(yaw that points +x to the nearest road, distance to its kerb) per point."""
    sel = [w for w in ways if w.cls not in ("rail", "track", "pedestrian", "unknown")]
    lines = np.array([w.line for w in sel])
    half = np.array([w.width / 2 for w in sel])
    g = shapely.points(points)
    i, d = shapely.STRtree(lines).query_nearest(g, max_distance=reach + 12, return_distance=True, all_matches=False)
    yaw = np.arange(len(points)) * 2.4 % (2 * np.pi)
    gap = np.full(len(points), 99.0)
    foot = shapely.get_coordinates(shapely.line_interpolate_point(lines[i[1]], shapely.line_locate_point(lines[i[1]], g[i[0]])))
    v = foot - np.asarray(points)[i[0]]
    yaw[i[0]] = np.arctan2(v[:, 1], v[:, 0])
    gap[i[0]] = d - half[i[1]]
    return yaw, gap
