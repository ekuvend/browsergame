"""Bridges for people, and the columns that hold up every bridge.

The map gives where a footbridge runs and which steps lead up to it, but no
height. The height comes from the ground at its ends and from the room needed
over the roads below.
"""
import numpy as np
import scipy.sparse as sp
import shapely
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.sparse.linalg import spsolve
from shapely.ops import substring

from .config import PATH_WIDTH
from .roads import Way, _breaks, _has, _value, deck_bands

STEP = 4.0
ROOM = 5.3        # from a road or rail to the walking surface above it
RAMP = 0.08       # steepest ramp on the bridge itself
STAIR = 0.55      # steepest stairs
LOW = 1.3         # a deck nearer to the ground is a boardwalk, not a bridge


def _spans(seg):
    """Bridge pieces, and the steps and paths that may lead up to them."""
    spans, leads = [], []
    for r in seg.itertuples():
        if r.subtype != "road" or r.class_ not in PATH_WIDTH or r.geom.geom_type != "LineString" \
                or _has(r.road_flags, "is_tunnel", 0.5) or _has(r.road_flags, "is_under_construction", 0.5):
            continue
        br = _breaks(r.road_flags)
        for a, b in zip(br, br[1:]):
            line = substring(r.geom, a, b, normalized=True)
            if line.geom_type != "LineString" or line.length < 0.3:
                continue
            if _has(r.road_flags, "is_bridge", (a + b) / 2):
                width = _value(r.width_rules, (a + b) / 2, {"cycleway": 3.5, "footway": 3.0}.get(r.class_, 2.2))
                spans.append((line, float(np.clip(width, 1.6, 6.0))))
            elif r.class_ == "steps":
                leads.append((line, 2.2))
    return spans, leads


def footbridges(seg, ways, ground, log=print):
    """Decks of class "foot" with heights. `ground(x, y)` is the finished terrain."""
    spans, leads = _spans(seg)
    if not spans:
        return []
    index, pts = {}, []

    def node(p):
        k = (round(p[0] * 5), round(p[1] * 5))
        if k not in index:
            index[k] = len(pts)
            pts.append(p)
        return index[k]

    lines = [shapely.get_coordinates(shapely.segmentize(g, STEP)) for g, _ in spans]
    nodes = [np.array([node(p) for p in c]) for c in lines]
    n = len(pts)
    P = np.array(pts)
    a = np.concatenate([q[:-1] for q in nodes])
    b = np.concatenate([q[1:] for q in nodes])
    length = np.maximum(np.hypot(*(P[a] - P[b]).T), 0.05)
    W = sp.csr_matrix((length, (a, b)), shape=(n, n))
    W = W.maximum(W.T)
    _, part = connected_components(W, directed=False)
    degree = np.diff(W.indptr)
    base = ground(*P.T)

    # What passes below.
    tree = shapely.STRtree([w.line for w in ways])
    over = []  # node, height the deck must reach there
    for (g, _), q in zip(spans, nodes):
        for j in tree.query(g, predicate="intersects"):
            w = ways[j]
            for p in shapely.get_parts(g.intersection(w.line)):
                if p.geom_type != "Point" or min(p.distance(shapely.Point(P[q[0]])), p.distance(shapely.Point(P[q[-1]]))) < 0.5:
                    continue
                s = np.hypot(*(w.xy - [p.x, p.y]).T)
                near = q[np.argsort(np.hypot(*(P[q] - [p.x, p.y]).T))[:2]]
                over += [(int(k), float(w.z[np.argmin(s)]) + ROOM) for k in near]
    need = np.full(n, -np.inf)
    if over:
        src, first = np.unique([k for k, _ in over], return_inverse=True)
        lift = np.full(len(src), -np.inf)
        np.maximum.at(lift, first, [z for _, z in over])
        d = dijkstra(W, directed=False, indices=src)
        need = (lift[:, None] - RAMP * d).max(0)

    # A tight string between the ends, pushed up where something passes below.
    ends = degree <= 1
    z = np.maximum(base, need)
    lap = sp.diags(np.asarray((W.power(-1)).sum(1)).ravel()) - W.power(-1)
    free = ~ends
    hold = np.isin(part, np.unique(part[ends]))
    solve = free & hold
    if solve.any():
        A = lap.tocsr()[solve]
        z[solve] = np.maximum(spsolve(A[:, solve].tocsc(), -A[:, ~solve] @ z[~solve]), np.maximum(need, base + 0.1)[solve])

    high = np.zeros(part.max() + 1)
    np.maximum.at(high, part, z - base)
    keep = high >= LOW
    lanes = np.array([shapely.buffer(w.line, w.width / 2 + 0.4, cap_style="flat") for w in ways if not w.deck])
    lane_tree = shapely.STRtree(lanes)
    out, stairs = [], 0
    for (g, width), c, q in zip(spans, lines, nodes):
        if keep[part[q[0]]]:
            out.append(_deck(c, z[q], width))
    # Ends in the air: stairs of the map, or plain ones straight on or to a side.
    step_ends = {}
    for g, width in leads:
        c = shapely.get_coordinates(shapely.segmentize(g, STEP))
        for e in (c, c[::-1]):
            step_ends.setdefault((round(e[0][0] * 5), round(e[0][1] * 5)), []).append((e, width))
    width_at = {}
    for (_, width), q in zip(spans, nodes):
        for k in (q[0], q[-1]):
            width_at[k] = width
    for k, i in index.items():
        up = z[i] - base[i]
        if not ends[i] or not keep[part[i]] or up < 0.5:
            continue
        mapped = [(e, w) for e, w in step_ends.get(k, [])]
        for e, width in mapped:
            s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(e, axis=0).T))])
            foot = float(ground(e[-1:, 0], e[-1:, 1])[0])
            out.append(_deck(e, np.maximum(z[i] + (foot - z[i]) * s / s[-1], ground(*e.T)), width))
            stairs += 1
        if mapped:
            continue
        j = W.indices[W.indptr[i]]
        d = (P[i] - P[j]) / np.hypot(*(P[i] - P[j]))
        for turn in (d, np.array([-d[1], d[0]]), np.array([d[1], -d[0]])):
            run = up / STAIR
            e = P[i] + turn * np.linspace(0, run, max(2, int(run / 2)))[:, None]
            if len(lane_tree.query(shapely.linestrings(e[1:]) if len(e) > 2 else shapely.linestrings(e), predicate="intersects")):
                continue
            foot = float(ground(e[-1:, 0], e[-1:, 1])[0])
            out.append(_deck(e, np.linspace(z[i], foot, len(e)), width_at[i]))
            stairs += 1
            break
    log(f"  footbridges: {len(np.unique(part[np.isin(part, np.nonzero(keep)[0])]))} of {part.max() + 1} are high, "
        f"{len(out) - stairs} pieces, {stairs} stairs, top {max((w.z.max() for w in out), default=0):.0f} m")
    return out


def _deck(xy, z, width):
    w = Way("foot", None, shapely.linestrings(xy), width, 1, False, False, True)
    w.xy, w.z = np.asarray(xy), np.asarray(z, float)
    w.parapet = np.full(len(z), 3, "u1")
    return w


def piers(decks, ways, water, ground, log=print):
    """(x, y, top, half size) of columns under bridges, clear of the roads and rails below."""
    low = [w for w in ways if not w.deck]
    lanes = shapely.STRtree([shapely.buffer(w.line, w.width / 2 + 1.0, cap_style="flat") for w in low])
    out = []
    for w in decks:
        s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(w.xy, axis=0).T))])
        every, half = (13.0, 0.25) if w.cls == "foot" else (21.0, 0.45)
        under = 0.45 if w.cls == "foot" else 0.8
        count = int(s[-1] // every)
        for t in s[-1] * (np.arange(count) + 1) / (count + 1) if count else []:
            # A road below may be in the way: try a little before and after.
            for shift in (0, 2, -2, 4, -4, 6, -6):
                u = t + shift
                if not 0 < u < s[-1]:
                    continue
                p = np.array([np.interp(u, s, w.xy[:, k]) for k in (0, 1)])
                k = int(np.clip(np.searchsorted(s, u), 1, len(s) - 1))
                d = (w.xy[k] - w.xy[k - 1]) / max(s[k] - s[k - 1], 1e-6)
                side = np.array([-d[1], d[0]])
                cols = np.array([p]) if w.width < 5 else p + side * np.linspace(-0.5, 0.5, max(2, int(w.width / 5)))[:, None] * (w.width - 1.5)
                top = float(np.interp(u, s, w.z)) - under
                if (top - ground(*cols.T) < 1.6).any():
                    break
                if len(lanes.query(shapely.points(cols), predicate="intersects")[0]):
                    continue
                out += [(*c, top + 0.1, half) for c in cols]
                break
    log(f"  {len(out)} columns under bridges")
    return np.array(out).reshape(-1, 4)
