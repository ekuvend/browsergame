"""Road and rail network: widths, grade separation, height profile."""
from dataclasses import dataclass, field

import numpy as np
import scipy.sparse as sp
import shapely
from scipy.sparse.linalg import spsolve
from shapely.ops import substring

from .config import (CLEARANCE, TRUE_GAP, LINK_WIDTH, PATH_WIDTH, ROAD_WIDTH, SERVICE_WIDTH)
from .sources import name_of

CLASSES = list(ROAD_WIDTH) + ["rail"]
STEP = 6.0


@dataclass
class Way:
    """A stretch of road or rail with one constant level."""
    cls: str
    name: str
    line: object
    width: float
    level: int
    oneway: bool
    covered: bool          # passes under a building at ground level
    deck: bool = False     # surface is a bridge deck, not terrain
    nodes: np.ndarray = field(default=None, repr=False)
    xy: np.ndarray = field(default=None, repr=False)
    z: np.ndarray = field(default=None, repr=False)
    parapet: np.ndarray = field(default=None, repr=False)  # per point: 1 left, 2 right
    surveyed: bool = False  # width comes from a survey, not from the class

    @property
    def cut(self):
        return self.level < 0


def _has(rules, key, t):
    for r in rules if rules is not None else []:
        b = r["between"]
        if key in r["values"] and (b is None or b[0] <= t <= b[1]):
            return True
    return False


def _value(rules, t, default):
    for r in rules if rules is not None else []:
        b = r["between"]
        if b is None or b[0] <= t <= b[1]:
            return r["value"]
    return default


def _breaks(*rule_lists):
    out = {0.0, 1.0}
    for rules in rule_lists:
        for r in rules if rules is not None else []:
            if r["between"] is not None:
                out.update(float(v) for v in r["between"])
    return sorted(out)


def _oneway(rules):
    for r in rules if rules is not None else []:
        w = r["when"]
        if (r["access_type"] == "denied" and w is not None and w.get("heading") == "backward"
                and w.get("mode") is None):
            return True
    return False


def _default_width(cls, sub, oneway, flags):
    if cls == "service" and sub in SERVICE_WIDTH:
        return SERVICE_WIDTH[sub]
    w = ROAD_WIDTH[cls][1 if oneway else 0]
    if oneway and _has(flags, "is_link", 0.5):
        return min(w, LINK_WIDTH)
    return w


def laid(r):
    """Is there a track on the ground? Rail Baltica is a building site, without rails for now."""
    gone = ("is_tunnel", "is_abandoned", "is_under_construction")
    return not any(_has(r.rail_flags, f, 0.5) for f in gone) and not (r.class_ == "unknown" and "Baltica" in (name_of(r.names) or ""))


def load_ways(seg):
    """Split source segments into constant-level drivable and rail ways."""
    ways, paths = [], []
    for r in seg.itertuples():
        if r.geom.geom_type != "LineString" or r.geom.length < 0.5:
            continue
        if r.subtype == "rail":
            if r.class_ in ("standard_gauge", "unknown"):
                if not laid(r) or _has(r.rail_flags, "is_disused", 0.5):
                    continue
                br = _breaks(r.rail_flags)
                for a, b in zip(br, br[1:]):
                    line = substring(r.geom, a, b, normalized=True)
                    if line.geom_type == "LineString" and line.length > 0.05:
                        ways.append(Way("rail", None, line, 3.4, 0, False, False,
                                        _has(r.rail_flags, "is_bridge", (a + b) / 2)))
            continue
        if r.subtype != "road":
            continue
        cls = r.class_
        if _has(r.road_flags, "is_indoor", 0.5) or _has(r.road_flags, "is_under_construction", 0.5) \
                or _has(r.road_flags, "is_abandoned", 0.5):
            continue
        if cls in PATH_WIDTH:
            if not (_has(r.road_flags, "is_tunnel", 0.5) or _has(r.road_flags, "is_bridge", 0.5)):
                paths.append((r.geom, _value(r.width_rules, 0.5, PATH_WIDTH[cls]),
                              r.subclass == "sidewalk"))
            continue
        if cls not in ROAD_WIDTH:
            continue
        oneway = _oneway(r.access_restrictions)
        br = _breaks(r.road_flags, r.level_rules)
        for a, b in zip(br, br[1:]):
            t = (a + b) / 2
            line = substring(r.geom, a, b, normalized=True)
            if line.geom_type != "LineString" or line.length < 0.05:
                continue
            tunnel = _has(r.road_flags, "is_tunnel", t)
            bridge = _has(r.road_flags, "is_bridge", t)
            level = _value(r.level_rules, t, 0)
            if cls == "service" and tunnel and level < 0:
                continue  # garage ramps
            known = _value(r.width_rules, t, None)
            w = known or _default_width(cls, r.subclass, oneway, r.road_flags)
            w = float(np.clip(w, 2.8, 24))
            ways.append(Way(cls, name_of(r.names), line, w if known else -w,
                            int(level) if (tunnel or bridge) else 0, oneway,
                            (tunnel or _has(r.road_flags, "is_covered", t)) and level >= 0,
                            bridge))
    return ways, paths


def fit_widths(ways, paths, buildings):
    """Guessed widths (stored negative) shrink to fit sidewalks and houses."""
    walks = [g for g, _, side in paths if side]
    wt = shapely.STRtree(walks)
    bt = shapely.STRtree(buildings)
    for w in ways:
        if w.width > 0:
            continue
        w.width = full = -w.width
        n = max(3, int(w.line.length / 8))
        pts = shapely.line_interpolate_point(w.line, np.linspace(0.1, 0.9, n), normalized=True)

        def dist(tree):
            if len(tree.geometries) == 0:
                return np.full(n, 99.0)
            i, d = tree.query_nearest(pts, max_distance=20, return_distance=True, all_matches=False)
            out = np.full(n, 99.0)
            out[i[0]] = d
            return out

        ds = dist(wt)
        ds = ds[ds > 2.2]  # nearer means the walk crosses here
        if len(ds) and not w.surveyed:
            w.width = min(w.width, max(2 * (np.median(ds) - 1.1), full * 0.65))
        if not w.covered:
            w.width = min(w.width, max(2 * (np.percentile(dist(bt), 25) - 0.4), 3.0))


def _beside(w, cut):
    """The road runs along a tunnel and lies partly on top of it."""
    over = shapely.intersection(shapely.buffer(w.line, w.width / 2, cap_style="flat"),
                                shapely.buffer(cut.line, cut.width / 2, cap_style="flat"))
    return shapely.area(over) > 12.0


def split_over_cuts(ways):
    """Ground-level ways that cross a tunnel become decks there.

    Tunnels are drawn as open cuts, because a height field has no holes.
    """
    cuts = [w for w in ways if w.cut]
    if not cuts:
        return ways
    zones = [shapely.buffer(w.line, w.width / 2 + 7.0, cap_style="flat") for w in cuts]
    tree = shapely.STRtree(zones)
    out = []
    for w in ways:
        hits = [] if w.cut or w.deck else [
            i for i in tree.query(w.line, predicate="intersects")
            if cuts[i].line.crosses(w.line) or _beside(w, cuts[i])]
        if not hits:
            out.append(w)
            continue
        zone = shapely.union_all([zones[i] for i in hits])
        for part, deck in ((w.line.intersection(zone), True), (w.line.difference(zone), False)):
            for g in shapely.get_parts(part):
                if g.geom_type == "LineString" and g.length > 0.05:
                    out.append(Way(w.cls, w.name, g, w.width, w.level, w.oneway, w.covered, deck))
    return out


def solve_profiles(ways, dem, log=print):
    """Smooth heights for the whole network, with clearance at crossings.

    Least squares: stay near the ground, keep grade changes small, and keep
    decks CLEARANCE above what passes below.
    """
    index, xs, ys = {}, [], []

    def node(x, y):
        k = (round(x * 10), round(y * 10))
        if k not in index:
            index[k] = len(xs)
            xs.append(x)
            ys.append(y)
        return index[k]

    for w in ways:
        w.xy = shapely.get_coordinates(shapely.segmentize(w.line, STEP))
        w.nodes = np.array([node(x, y) for x, y in w.xy])
    n = len(xs)
    xs, ys = np.array(xs), np.array(ys)
    ground = dem.sample(xs, ys)

    weight = np.full(n, 1.0)
    for w in ways:
        if w.cls == "rail":
            weight[w.nodes] = 0.2

    # Crossings: upper way, lower way.
    tree = shapely.STRtree([w.line for w in ways])
    pairs = []
    for i, up in enumerate(ways):
        if not up.deck:
            continue
        for j in tree.query(up.line, predicate="crosses"):
            lo = ways[j]
            if j == i or (lo.deck and lo.level >= up.level):
                continue
            for p in shapely.get_parts(up.line.intersection(lo.line)):
                if p.geom_type == "Point":
                    pairs.append((_interp(up, p), _interp(lo, p), p))
    if dem.exact:
        # Trust the lidar model: it has the ramps and banks. Smooth only the noise.
        weight *= 30
        # Near a bridge the points show the bank or a pier, not the road.
        decks = [w for w in ways if w.deck]
        doubt = [shapely.buffer(w.line, w.width / 2 + 5, cap_style="flat") for w in decks]
        doubt += [shapely.buffer(shapely.points(w.xy[[0, -1]]), 13.0) for w in decks]
        if doubt:
            near = shapely.STRtree(shapely.points(xs, ys)).query(
                np.concatenate([np.atleast_1d(g) for g in doubt]), predicate="intersects")[1]
            weight[near] = 0.05
    elif pairs:
        # Near a crossing the ground guess may give way to the ramp.
        d = shapely.distance(shapely.points(xs, ys), shapely.multipoints([p for *_, p in pairs]))
        weight *= np.clip((d - 60) / 140, 0.004, 1)
    for w in ways:
        if w.deck or w.cut:
            weight[w.nodes[1:-1]] = 1e-5
    ground_nodes = weight >= 1

    rows, cols, vals, m = [], [], [], 0
    bend = 60.0
    for w in ways:
        k = bend * (8 if w.cls == "rail" else 3 if w.cls in ("trunk", "primary") else 1)
        s = np.maximum(np.hypot(*np.diff(w.xy, axis=0).T), 0.3)
        nd = w.nodes
        for a in range(1, len(nd) - 1):
            l, r = 1 / s[a - 1], 1 / s[a]
            rows += [m] * 3
            cols += [nd[a - 1], nd[a], nd[a + 1]]
            vals += [k * l, -k * (l + r), k * r]
            m += 1
        # Weak tie so short two-node ways cannot make steps.
        for a in range(len(nd) - 1):
            rows += [m] * 2
            cols += [nd[a], nd[a + 1]]
            vals += [2.0 / s[a], -2.0 / s[a]]
            m += 1
    B = sp.csr_matrix((vals, (rows, cols)), shape=(m, n))
    H = B.T @ B + sp.diags(weight)
    rhs = weight * ground
    z = spsolve(H.tocsc(), rhs)

    # Measured ground shows the true gap; only a missing one needs a guess.
    enough = TRUE_GAP if dem.exact else CLEARANCE - 0.05
    active = {}
    for _ in range(12):
        bad = 0
        for q, (up, lo, _p) in enumerate(pairs):
            gap = _at(z, up) - _at(z, lo)
            if gap < enough and q not in active:
                active[q] = True
                bad += 1
        if not bad:
            break
        r, c, v = [], [], []
        for t, q in enumerate(active):
            for (idx, wt), sign in ((pairs[q][0], 1), (pairs[q][1], -1)):
                r += [t] * 2
                c += list(idx)
                v += [sign * wt[0], sign * wt[1]]
        C = sp.csr_matrix((v, (r, c)), shape=(len(active), n))
        z = spsolve((H + 1e3 * C.T @ C).tocsc(),
                    rhs + 1e3 * C.T @ np.full(len(active), CLEARANCE))
    for w in ways:
        w.z = z[w.nodes]
    slopes = [(np.max(np.abs(np.diff(w.z)) / np.maximum(np.hypot(*np.diff(w.xy, axis=0).T), 0.5)), w)
              for w in ways if len(w.z) > 1]
    for g, w in sorted(slopes, key=lambda t: -t[0])[:6]:
        log(f"    steep {g:.0%} {w.cls} {w.name} at {w.xy.mean(0).round()} deck={w.deck} level={w.level}")
    gr = np.concatenate([np.abs(np.diff(w.z)) / np.maximum(np.hypot(*np.diff(w.xy, axis=0).T), 0.5)
                         for w in ways if len(w.z) > 1])
    off = np.abs(z - ground)[ground_nodes]
    if len(off):
        log(f"  road height against ground: median {np.median(off):.2f} m, p99 {np.percentile(off, 99):.2f} m")
    log(f"  profiles: {n} nodes, {len(pairs)} crossings, {len(active)} lifted, "
        f"grade p99 {np.percentile(gr, 99):.1%} max {gr.max():.1%}")
    return pairs


def _interp(w, p):
    s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(w.xy, axis=0).T))])
    t = w.line.project(p)
    i = int(np.clip(np.searchsorted(s, t) - 1, 0, len(s) - 2))
    f = (t - s[i]) / max(s[i + 1] - s[i], 1e-6)
    return (w.nodes[i], w.nodes[i + 1]), (1 - f, f)


def _at(z, ref):
    (a, b), (wa, wb) = ref
    return z[a] * wa + z[b] * wb


def junctions(ways):
    """Points where three or more drivable arms meet."""
    deg = {}
    for w in ways:
        if w.cls == "rail":
            continue
        for k, nd in enumerate(w.nodes):
            arms = 1 if k in (0, len(w.nodes) - 1) else 2
            c, _ = deg.get(nd, (0, None))
            deg[nd] = (c + arms, w.xy[k])
    return np.array([p for c, p in deg.values() if c >= 3])


LAP = 11.0  # metres a deck reaches past its end


def finish_decks(ways):
    """Laps decks onto the road at both ends and opens parapets for side roads.

    The terrain grid is 4 m wide, so the ground next to an abutment is a slope.
    The lap covers it.
    """
    at = {}
    for w in ways:
        for nd in (w.nodes[0], w.nodes[-1]):
            at.setdefault(nd, []).append(w)
    decks = [w for w in ways if w.deck]
    laps = {id(w): [_lap(w, end, at) for end in (0, -1)] for w in decks}

    others = [w for w in ways if w.cls != "rail"]
    bands = np.array([shapely.buffer(w.line, w.width / 2 + 0.3, cap_style="flat") for w in others])
    tree = shapely.STRtree(bands)
    for w in decks:
        n = len(w.xy)
        t = np.gradient(w.xy, axis=0)
        t /= np.maximum(np.hypot(*t.T), 1e-6)[:, None]
        left = np.column_stack([-t[:, 1], t[:, 0]])
        mask = np.zeros(n, "u1")
        for bit, side in ((1, 1), (2, -1)):
            edge = shapely.points(w.xy + left * side * (w.width / 2 + 0.6))
            blocked = np.zeros(n, bool)
            for i, j in zip(*tree.query(edge, predicate="within")):
                o = others[j]
                if o is w:
                    continue
                k = np.argmin(np.hypot(*(o.xy - w.xy[i]).T))
                blocked[i] |= abs(o.z[k] - w.z[i]) < 2.5
            mask[~blocked] |= bit
        head, tail = laps[id(w)]
        w.xy = np.concatenate([head[0][::-1], w.xy, tail[0]])
        w.z = np.concatenate([head[1][::-1], w.z, tail[1]])
        w.parapet = np.concatenate([np.zeros(len(head[1]), "u1"), mask, np.zeros(len(tail[1]), "u1")])


def _lap(w, end, at):
    """Points past one end of a deck, along the way that continues it."""
    node = w.nodes[end]
    p = w.xy[end]
    d = p - w.xy[1 if end == 0 else -2]
    d = d / max(np.hypot(*d), 1e-6)
    best, pick = 0.6, None
    for o in at[node]:
        if o is w or o.cut or o.deck or (o.cls == "rail") != (w.cls == "rail"):
            continue
        xy, z = (o.xy, o.z) if o.nodes[0] == node else (o.xy[::-1], o.z[::-1])
        e = xy[1] - xy[0]
        c = float(e @ d) / max(np.hypot(*e), 1e-6)
        if c > best:
            best, pick = c, (xy, z)
    if pick is None:
        return np.zeros((0, 2)), np.zeros(0)
    xy, z = pick
    s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))])
    t = np.append(s[(s > 0.5) & (s < LAP)], min(LAP, s[-1]))
    return np.column_stack([np.interp(t, s, xy[:, 0]), np.interp(t, s, xy[:, 1])]), np.interp(t, s, z)


def deck_bands(ways, ground=None, gap=None):
    """Deck footprints. With `ground`, only pieces less than `gap` above it."""
    out = []
    for w in ways:
        if not w.deck:
            continue
        low = np.ones(len(w.z), bool) if ground is None else w.z - ground(*w.xy.T) < gap
        for k in range(len(w.z) - 1):
            if low[k] or low[k + 1]:
                out.append(shapely.buffer(shapely.linestrings(w.xy[k:k + 2]), w.width / 2 + 0.6, cap_style="flat"))
    return np.array(out)


def surveyed_widths(ways, lines, widths):
    """Takes carriageway widths from the topographic database where its line runs along ours."""
    ok = widths >= 2.5
    lines, widths = lines[ok], widths[ok]
    tree = shapely.STRtree(lines)
    hits = 0
    for w in ways:
        if w.cls == "rail" or w.width > 0 or w.line.length < 3:
            continue
        n = max(3, int(w.line.length / 10))
        t = np.linspace(0.08, 0.92, n)
        p = shapely.line_interpolate_point(w.line, t, normalized=True)
        q = shapely.line_interpolate_point(w.line, t + 0.01, normalized=True)
        d = shapely.get_coordinates(q) - shapely.get_coordinates(p)
        found = []
        for k in range(n):
            near = tree.query(p[k], predicate="dwithin", distance=4.0)
            best = None
            for i in near:
                s = lines[i].project(p[k])
                a, b = (shapely.get_coordinates(lines[i].interpolate(max(0, s + e)))[0] for e in (-1, 1))
                c = abs(np.dot(b - a, d[k])) / max(np.hypot(*(b - a)) * np.hypot(*d[k]), 1e-6)
                gap = lines[i].distance(p[k])
                if c > 0.93 and gap < (2.5 if w.oneway else 4.0) and (best is None or gap < best[0]):
                    best = gap, widths[i]
            if best:
                found.append(best[1])
        if len(found) * 2 >= n:
            w.width = -float(np.clip(np.median(found), 2.8, 24))
            w.surveyed = True
            hits += 1
    return hits
