"""Road paint: lane lines, zebras, stop lines, arrows, and the lanes they make.

Positions come from the orthophoto (measure.py) where the paint was visible
there, and from road width and class where it was not.
"""
import gzip
import json

import numpy as np
import shapely

from .config import ROOT
from .ortho import ARROWS, arrow_shapes, frame
from .sources import tags_of

MAIN = ("trunk", "primary", "secondary", "tertiary")
STREET = (*MAIN, "unclassified", "residential", "living_street")
LANE = 3.4        # usual lane, metres
KINDS = ["line", "zebra", "stop", "guess"]


def load(region):
    path = ROOT / f"tools/map/data/{region}-paint.json.gz"
    if not path.exists():
        return {"lines": [], "zebras": [], "stops": [], "arrows": []}
    return json.loads(gzip.decompress(path.read_bytes()))


def _pattern(dash, gap):
    """Snaps a measured rhythm to one the road code uses."""
    if dash == 0:
        return 0.0, 0.0
    period = dash + gap
    best = min(((1, 1), (1, 3), (3, 1), (3, 3), (3, 9)),
               key=lambda p: abs(np.log((p[0] + p[1]) / period)) * 2 + abs(p[0] / sum(p) - dash / period))
    return float(best[0]), float(best[1])


class Paint:
    """Everything painted, plus lane layout per way (indexed like `ways`)."""

    def __init__(self, region, ways, infra, log=print):
        data = load(region.id)
        self.ways = [w for w in ways if w.cls in STREET and not w.covered]
        self.lines = []    # (coords, kind, width, dash, gap, way)
        self.arrows = []   # (x, y, heading, shape, size, way)
        self.lanes = {}    # id(way) -> lane centre offsets, metres to the right
        self.tree = shapely.STRtree([w.line for w in self.ways])
        self.bands = np.array([shapely.buffer(w.line, w.width / 2, cap_style="flat") for w in self.ways])
        self.band_tree = shapely.STRtree(self.bands)

        measured = data["zebras"]
        near = shapely.STRtree(shapely.points([z[:2] for z in measured])) if measured else None
        mapped = []  # known to the map, but shaded or under a car in the photo
        for r in infra.itertuples():
            if r.class_ == "crossing" and r.geom.geom_type == "Point":
                t = tags_of(r.source_tags)
                if t.get("crossing:markings", "").startswith("zebra") or t.get("crossing_ref") == "zebra":
                    if near is None or not len(near.query(r.geom, predicate="dwithin", distance=7)):
                        mapped.append((r.geom.x, r.geom.y, 3.5, 0))
        self._zebras(measured + mapped)
        seen = self._lane_lines(data["lines"])
        self._stops(data["stops"])
        for x, y, h, k, score, size in data["arrows"]:
            if k >= 3:  # a worn plain arrow easily passes for a forked one
                if score < 0.6:
                    continue
                k = k if score > 0.7 else 0
            w = self._way_at(x, y)
            if w is not None:
                self.arrows.append((x, y, h, k, size, w))
        log(f"  paint: {seen} of {len(self.ways)} ways have measured lines, {len(self.lines)} marks, "
            f"{len(self.zebra_boxes)} zebras, "
            f"{len(self.arrows)} arrows")

    def _way_at(self, x, y, reach=9.0):
        p = shapely.points(x, y)
        near = self.tree.query(p, predicate="dwithin", distance=reach)
        if not len(near):
            return None
        d = [self.ways[i].line.distance(p) - self.ways[i].width / 2 for i in near]
        k = int(np.argmin(d))
        return self.ways[near[k]] if d[k] < 0.5 else None

    # -- lanes -----------------------------------------------------------------
    def _lane_lines(self, lines):
        by_way = {}
        for xy, dash, gap, power in lines:
            c = np.array(xy)
            mid = c[len(c) // 2]
            w = self._way_at(*mid)
            if w is None or len(c) < 2:
                continue
            s = shapely.line_locate_point(w.line, shapely.points(c))
            p, n = frame(w.line, s)
            t = ((c - p) * n).sum(1)
            by_way.setdefault(id(w), []).append((power, s, t, dash, gap, c))
        seen = 0
        for w in self.ways:
            half, main = w.width / 2, w.cls in MAIN
            kept = []
            for power, s, t, dash, gap, c in sorted(by_way.get(id(w), []), key=lambda v: -v[0]):
                m = float(np.median(t))
                if abs(m) > half - (1.1 if main else 2.0) or np.ptp(t) > 3:
                    continue
                if power < (0.12 if main else 0.2) or (not main and abs(m) > 0.22 * w.width):
                    continue
                if any(min(s.max(), q[1].max()) - max(s.min(), q[1].min()) > 3 and abs(m - q[2]) < 2.4 for q in kept):
                    continue
                kept.append((power, s, m, dash, gap, c))
            for power, s, m, dash, gap, c in kept:
                self._line(w, c, "line", *_pattern(dash, gap))
            seen += bool(kept)
            long = [q[2] for q in kept if np.ptp(q[1]) > 0.4 * w.line.length]
            if not kept and main:
                long = self._usual(w)
                for t in long:
                    s = np.arange(0, w.line.length + 0.1, 5.0)
                    p, n = frame(w.line, s)
                    if len(s) > 1:
                        self._line(w, p + n * t, "guess", 1.0, 3.0)
            self.lanes[id(w)] = self._centres(w, long)
        return seen

    @staticmethod
    def _usual(w):
        """Lane lines by width when the photo shows none."""
        if w.width < (6.4 if w.oneway else 5.8):
            return []
        n = max(2, int(round(w.width / LANE)))
        if not w.oneway:
            n = max(2, 2 * (n // 2))
        return [w.width * (k / n - 0.5) for k in range(1, n)]

    @staticmethod
    def _centres(w, lines):
        edge = [-w.width / 2, *sorted(lines), w.width / 2]
        out = []
        for a, b in zip(edge, edge[1:]):
            if b - a < 2.1:
                continue
            n = max(1, int(round((b - a) / LANE))) if len(edge) > 2 or w.width >= 5.8 else 1
            out += [a + (b - a) * (k + 0.5) / n for k in range(n)]
        return out or [0.0]

    def _line(self, w, coords, kind, dash, gap, width=0.12):
        """Adds a lane line, open where other streets and zebras cross it."""
        g = shapely.linestrings(coords)
        cut = [z for z in self.zebra_boxes[self.zebra_tree.query(g, predicate="intersects")]] \
            if len(self.zebra_boxes) else []
        for i in self.band_tree.query(g, predicate="intersects"):
            o = self.ways[i]
            if o is w or o.cls not in STREET or self._along(o, w):
                continue
            cut.append(self.bands[i])
        g = shapely.intersection(g, shapely.buffer(w.line, w.width / 2, cap_style="flat"))
        if cut:
            g = g.difference(shapely.buffer(shapely.union_all(cut), 0.6))
        for p in shapely.get_parts(g):
            if p.geom_type == "LineString" and p.length > 2:
                self.lines.append((shapely.get_coordinates(shapely.simplify(p, 0.05)), kind, width, dash, gap, w))

    @staticmethod
    def _along(a, b):
        """Same street going on, not a crossing one."""
        ca, cb = a.xy, b.xy
        for i in (0, -1):
            for j in (0, -1):
                if np.hypot(*(ca[i] - cb[j])) < 0.3:
                    da = ca[1] - ca[0] if i == 0 else ca[-2] - ca[-1]
                    db = cb[1] - cb[0] if j == 0 else cb[-2] - cb[-1]
                    if np.dot(da, db) / max(np.hypot(*da) * np.hypot(*db), 1e-6) < -0.8:
                        return True
        return False

    # -- across the road ---------------------------------------------------------
    def _across(self, w, s, t0, t1):
        p, n = frame(w.line, np.array([float(np.clip(s, 0, w.line.length))]))
        return np.array([p[0] + n[0] * t0, p[0] + n[0] * t1])

    def _zebras(self, zebras):
        boxes = []
        for x, y, size, _ in zebras:
            w = self._way_at(x, y, 6)
            if w is None or any(b.contains(shapely.points(x, y)) for b in boxes[-40:]):
                continue
            s = w.line.project(shapely.points(x, y))
            c = self._across(w, s, -w.width / 2 + 0.35, w.width / 2 - 0.35)
            size = float(np.clip(round(size * 2) / 2 + 0.5, 2.5, 6))
            self.lines.append((c, "zebra", size, 0.5, 0.5, w))
            boxes.append(shapely.buffer(shapely.linestrings(c), size / 2, cap_style="flat"))
        self.zebra_boxes = np.array(boxes, object)
        self.zebra_tree = shapely.STRtree(boxes)

    def _stops(self, stops):
        """Measured stop lines. Kept for the signals too: (way, s, sign)."""
        self.stop_at = []
        for x, y, h, score in sorted(stops, key=lambda v: -v[3]):
            w = self._way_at(x, y, 6)
            if w is None:
                continue
            s = w.line.project(shapely.points(x, y))
            _, n = frame(w.line, np.array([s]))
            sign = 1 if np.cos(h) * -n[0, 1] + np.sin(h) * n[0, 0] > 0 else -1
            if any(q[0] is w and q[2] == sign and abs(q[1] - s) < 9 for q in self.stop_at):
                continue
            self.stop_at.append((w, s, sign))
            self.stop_line(w, s, sign)

    def stop_line(self, w, s, sign):
        t0, t1 = -w.width / 2 + 0.3, w.width / 2 - 0.3
        if not w.oneway:
            t0, t1 = (0.15, t1) if sign > 0 else (t0, -0.15)
        c = self._across(w, s, t0, t1)
        mid = shapely.linestrings(c)
        if len(self.zebra_boxes) and len(self.zebra_tree.query(mid, predicate="intersects")):
            return
        self.lines.append((c, "stop", 0.4, 0.0, 0.0, w))

    # -- export --------------------------------------------------------------------
    def lane_paths(self):
        """[(coords)] of every lane centre, for wheel tracks. They end before a
        junction: traffic goes every way there and wears the snow evenly."""
        out, arms = [], {}
        for w in self.ways:
            for node in (w.nodes[0], w.nodes[-1]):
                arms.setdefault(node, []).append(w)
        back = lambda w, node: max((o.width / 2 + 2 for o in arms[node] if o is not w), default=0) \
            if len(arms[node]) > 2 else 0
        for w in self.ways:
            if w.deck:
                continue
            a, b = back(w, w.nodes[0]), w.line.length - back(w, w.nodes[-1])
            if b - a < 2:
                continue
            s = np.append(np.arange(a, b, 6.0), b)
            p, n = frame(w.line, s)
            for t in self.lanes[id(w)]:
                g = shapely.simplify(shapely.linestrings(p + n * t), 0.05)
                if g.length > 0.5:
                    out.append(g)
        return out


def height_on(w, xy, terrain):
    """Road surface at points of a mark: the deck profile on bridges, else the ground."""
    if not w.deck:
        return terrain.sample(*np.asarray(xy).T)
    s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(w.xy, axis=0).T))])
    line = shapely.linestrings(w.xy)
    return np.interp(shapely.line_locate_point(line, shapely.points(xy)), s, w.z) + 0.03


def arrow_table():
    """Triangles of each arrow for the game: flat lists of (forward, right)."""
    out = []
    for name in ARROWS:
        tris = []
        for g in shapely.get_parts(shapely.constrained_delaunay_triangles(arrow_shapes()[name])):
            tris += shapely.get_coordinates(g)[:3].round(3).ravel().tolist()
        out.append(tris)
    return out
