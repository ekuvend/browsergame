"""Tram tracks as one directed network for the whole town, with the real stops.

OpenStreetMap draws a tram track the way trams run on it: 98 % of the tracks that
have a second one beside them have it on the left, as right-hand running wants.
"""
import json

import numpy as np
import shapely
import shapely.ops

from .roads import _breaks, _has
from .sources import name_of, tags_of

SHARP = np.radians(75)      # trams do not turn sharper than this at a switch
STOP_REACH = 4.0


def _directed(seg):
    """[(points, bridge flag per point)] cut at the switches."""
    out = []
    for r in seg[(seg.subtype == "rail") & (seg.class_ == "tram")].itertuples():
        if r.geom.geom_type != "LineString":
            continue
        at = sorted({0.0, 1.0} | {float(c["at"]) for c in r.connectors} | set(_breaks(r.rail_flags)))
        for a, b in zip(at, at[1:]):
            g = shapely.ops.substring(r.geom, a, b, normalized=True)
            if g.geom_type == "LineString" and g.length > 0.05:
                out.append((shapely.get_coordinates(g), _has(r.rail_flags, "is_bridge", (a + b) / 2)))
    return out


def _follow(a, b):
    u, v = a[-1] - a[-2], b[1] - b[0]
    return abs(np.arctan2(u[0] * v[1] - u[1] * v[0], u @ v)) < SHARP


def _loops(n, nxt):
    """Edges from which a tram can get back to where it was: the largest strongly connected part (Kosaraju)."""
    prev = [[] for _ in range(n)]
    for i, js in enumerate(nxt):
        for j in js:
            prev[j].append(i)

    def walk(start, to, seen):
        order, stack = [], [(start, iter(to[start]))]
        seen.add(start)
        while stack:
            i, it = stack[-1]
            j = next((j for j in it if j not in seen), None)
            if j is None:
                order.append(stack.pop()[0])
            else:
                seen.add(j)
                stack.append((j, iter(to[j])))
        return order

    seen, order = set(), []
    for i in range(n):
        if i not in seen:
            order += walk(i, nxt, seen)
    seen, best = set(), []
    for i in reversed(order):
        if i not in seen:
            best = max(best, walk(i, prev, seen), key=len)
    return set(best)


def write(path, seg, infra, decks, log=print):
    edges = _directed(seg)
    key = lambda p: tuple(np.rint(p * 10).astype(int))
    starts = {}
    for i, (c, _) in enumerate(edges):
        starts.setdefault(key(c[0]), []).append(i)
    nxt = [[j for j in starts.get(key(c[-1]), []) if _follow(c, edges[j][0])] for c, _ in edges]
    keep = _loops(len(edges), nxt)
    nxt = [[j for j in js if j in keep] if i in keep else [] for i, js in enumerate(nxt)]
    into = np.bincount([j for js in nxt for j in js], minlength=len(edges))

    # Plain joints disappear, so that an edge runs from switch to switch.
    heads = [i for i in sorted(keep) if into[i] != 1 or len(nxt[next(k for k in keep if i in nxt[k])]) != 1]
    runs = []
    for i in heads or [min(keep)]:
        run = [i]
        while len(nxt[run[-1]]) == 1 and into[nxt[run[-1]][0]] == 1 and nxt[run[-1]][0] != i:
            run.append(nxt[run[-1]][0])
        runs.append(run)
    number = {r[0]: k for k, r in enumerate(runs)}

    tree = shapely.STRtree([w.line for w in decks]) if decks else None
    stops = [(r.geom, name_of(r.names) or "") for r in infra[infra["class_"] == "stop_position"].itertuples()
             if r.geom.geom_type == "Point" and tags_of(r.source_tags).get("tram") == "yes"]
    out, total, called, high = [], 0, 0, 0
    for run in runs:
        c = np.concatenate([edges[run[0]][0][:1]] + [edges[i][0][1:] for i in run])
        bridge = np.concatenate([[edges[run[0]][1]]] + [np.full(len(edges[i][0]) - 1, edges[i][1]) for i in run])
        line = shapely.linestrings(c)
        s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(c, axis=0).T))])
        z = np.zeros(len(c))
        for k in np.nonzero(bridge)[0]:
            # A track on a street bridge lies on its deck.
            p = shapely.points(c[k])
            near = tree.query(p, predicate="dwithin", distance=14) if tree else []
            near = [w for w in (decks[j] for j in near) if w.line.distance(p) < w.width / 2 + 1.5]
            if near:
                w = min(near, key=lambda w: w.line.distance(p))
                t = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(w.xy, axis=0).T))])
                z[k] = np.interp(shapely.line_locate_point(shapely.linestrings(w.xy), p), t, w.z)
                high += 1
        here = sorted((round(float(line.project(g)), 1), n) for g, n in stops if line.distance(g) < STOP_REACH)
        # One stop has a position for each tram that may stand there.
        here = [h for k, h in enumerate(here) if not k or h[0] - here[k - 1][0] > 45]
        q = np.rint(c * [100, -100]).astype(int)
        out.append({"p": np.diff(q, axis=0, prepend=[[0, 0]]).ravel().tolist(), "n": [number[j] for j in nxt[run[-1]]],
                    "s": [list(h) for h in here], **({"z": np.rint(z * 100).astype(int).tolist()} if z.any() else {})})
        total += s[-1]
        called += len(here)
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    log(f"  trams: {total / 1000:.1f} km of track in {len(out)} runs, {called} stops, {high} points on bridges, "
        f"{len(edges) - len(keep)} sidings left out, {path.stat().st_size // 1024} kB")
