"""Trains: three passenger lines from the Baltic station to the town border and back, and freight
round the town, on the real tracks and with the real halts, with a timetable in which no two trains meet on one track.

The map has the tracks, switches, halts and platforms. Which platform a line uses, speeds and
times are ours. `src/traffic/Trains.ts` only looks up where a train is at a given second.
"""
import heapq
import itertools
import json

import numpy as np
import shapely
import shapely.ops

from .roads import _breaks, _has
from .sources import name_of, tags_of

# Line -> its last halt in town. Trains leave the map where the nearest tracks do.
LINES = {"Pääsküla": "Laagri", "Ülemiste": "Vesse", "Liiva": "Valdeku"}
# A train each way every so many seconds; single track has room for fewer.
WIRED = ("Pääsküla", "Ülemiste")       # electric lines; the one to Liiva is not
EVERY = {"Pääsküla": 600, "Ülemiste": 600, "Liiva": 1800}
TERMINUS = "Tallinn"
LENGTH, WIDE = 74.0, 1.6    # length and half width, as in src/traffic/Trains.ts
# Freight from the line of Liiva to the track that leaves for the port of Muuga, and back.
MUUGA = (10284, 1332)
WAGONS = [15.0] + [13.0] * 16      # a diesel and its wagons, as in src/traffic/Trains.ts
HEAVY = {"fast": 13.0, "pull": 0.12, "brake": 0.22}
ASIDE = 1500.0      # so much longer a way is worth a platform, m
SHARP = np.radians(25)
FAST, SLOW = 24.0, 11.0     # m/s on the line and among the switches of the station
PULL, BRAKE, SIDE = 0.75, 0.65, 0.65
DWELL = 32
NEAR, CLEAR, STEP = 3.6, 12.0, 3.0     # tracks closer than this cannot hold two trains; spare metres between trains; how fine we look
STREETS = ("trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street")


def usable(r):
    """Track that exists and carries trains."""
    off = ("is_tunnel", "is_abandoned", "is_disused", "is_under_construction")
    return r.subtype == "rail" and r.class_ == "standard_gauge" and not any(_has(r.rail_flags, f, 0.5) for f in off)


class Net:
    """Tracks cut at the switches. State 2i runs along edge i, 2i + 1 against it."""

    def __init__(self, seg, plats=()):
        self.c, self.bridge = [], []
        for r in seg.itertuples():
            if not usable(r) or r.geom.geom_type != "LineString":
                continue
            at = sorted({0.0, 1.0} | {float(c["at"]) for c in r.connectors} | set(_breaks(r.rail_flags)))
            for a, b in zip(at, at[1:]):
                g = shapely.ops.substring(r.geom, a, b, normalized=True)
                if g.geom_type == "LineString" and g.length > 0.05:
                    self.c.append(shapely.get_coordinates(g))
                    self.bridge.append(_has(r.rail_flags, "is_bridge", (a + b) / 2))
        self.line = np.array([shapely.linestrings(c) for c in self.c])
        self.tree = shapely.STRtree(self.line)
        self.starts = {}
        for s in range(2 * len(self.c)):
            self.starts.setdefault(self.key(self.way(s)[0]), []).append(s)
        self.cost = np.array([self._cost(s) for s in range(2 * len(self.c))])
        if len(plats):
            # Past a halt on the track that has the platform.
            stand = shapely.STRtree(plats)
            for i, line in enumerate(self.line):
                if len(stand.query(line, predicate="dwithin", distance=12)) and not len(stand.query(line, predicate="dwithin", distance=4.6)):
                    self.cost[2 * i:2 * i + 2] += ASIDE

    @staticmethod
    def key(p):
        return tuple(np.rint(p * 10).astype(int))

    def way(self, s):
        return self.c[s // 2][::-1] if s % 2 else self.c[s // 2]

    def next(self, s):
        a = self.way(s)
        u = a[-1] - a[-2]
        for t in self.starts.get(self.key(a[-1]), []):
            b = self.way(t)
            v = b[1] - b[0]
            if t // 2 != s // 2 and abs(np.arctan2(u[0] * v[1] - u[1] * v[0], u @ v)) < SHARP:
                yield t

    def _cost(self, s):
        """Length, dearer on the left of two tracks: Estonian trains keep right."""
        line, a = self.line[s // 2], self.way(s)
        p = shapely.get_coordinates(line.interpolate(0.5, normalized=True))[0]
        q = shapely.get_coordinates(line.interpolate(min(0.5 + 2 / line.length, 1), normalized=True))[0]
        d = (q - p) / (np.hypot(*(q - p)) or 1) * (-1 if s % 2 else 1)
        side = {1: False, -1: False}
        for k in self.tree.query(shapely.points(p), predicate="dwithin", distance=8):
            foot = shapely.get_coordinates(self.line[k].interpolate(self.line[k].project(shapely.points(p))))[0] - p
            off = d[0] * foot[1] - d[1] * foot[0]      # to the left
            if 2.5 < abs(off) and abs(foot @ d) < 1:
                side[1 if off > 0 else -1] = True
        return line.length * (3.0 if side[-1] and not side[1] else 1.0) + 2

    def route(self, start, goals):
        """Cheapest states from one to any of the goals."""
        best, back, heap = {start: 0.0}, {}, [(0.0, start)]
        while heap:
            d, s = heapq.heappop(heap)
            if d > best[s]:
                continue
            if s in goals:
                out = [s]
                while out[-1] in back:
                    out.append(back[out[-1]])
                return d, out[::-1]
            for t in self.next(s):
                e = d + self.cost[t]
                if e < best.get(t, np.inf):
                    best[t], back[t] = e, s
                    heapq.heappush(heap, (e, t))
        return np.inf, []


def _speeds(xy, s, stops, home, long=LENGTH, fast=FAST, pull=PULL, brake=BRAKE):
    """Highest speed every metre: bends, switches, halts, then what the motors and brakes can do."""
    m = np.arange(0, s[-1], 1.0)
    at = lambda d: np.column_stack([np.interp(d, s, xy[:, k]) for k in (0, 1)])
    a, b, c = at(np.clip(m - 15, 0, s[-1])), at(m), at(np.clip(m + 15, 0, s[-1]))
    u, v = b - a, c - b
    bend = np.abs(np.arctan2(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0], (u * v).sum(1))) / 15
    top = np.minimum(fast, np.sqrt(SIDE / np.maximum(bend, 1e-5)))
    top = np.where(np.abs(m - home) < 750, np.minimum(top, SLOW), np.maximum(top, 7))
    # The whole train, not only its nose, leaves the slow part first.
    top = np.array([top[max(0, i - int(long)):i + 1].min() for i in range(len(m))])
    for d in stops:
        top[min(len(m) - 1, int(round(d)))] = 0.0
    for i in range(1, len(m)):
        top[i] = min(top[i], np.sqrt(top[i - 1] ** 2 + 2 * pull))
    for i in range(len(m) - 2, -1, -1):
        top[i] = min(top[i], np.sqrt(top[i + 1] ** 2 + 2 * brake))
    return m, top


def _table(xy, s, halts, home, out, wait):
    """Distance of the nose at every second."""
    first, last = (LENGTH + 2, s[-1]) if out else (LENGTH, s[-1] - 2)
    stops = [h for h in halts if first + 30 < h < last - 30] + ([first] if out else [last])
    m, v = _speeds(xy, s, stops, home)
    lo, hi = int(round(first)), min(len(m) - 1, int(round(last)))
    step = 2.0 / np.maximum(v[lo:hi] + v[lo + 1:hi + 1], 0.35)
    held = np.zeros(hi - lo)
    for d in stops:
        k = int(round(d)) - lo
        if 0 <= k < len(held):
            held[k] = wait if out and d == first else DWELL
    t = np.concatenate([[0], np.cumsum(step + held)])
    d = m[lo:hi + 1]
    # Two rows for a stand: when it stops and when it goes on.
    k = np.nonzero(held)[0]
    t2, d2 = np.insert(t, k + 1, t[k] + held[k]), np.insert(d, k + 1, d[k])
    # Whole seconds; the train that comes in ends exactly where it stands.
    return np.append(np.interp(np.arange(0, np.floor(t[-1]) + 1), t2, d2), [] if out else [hi])


def _through(xy, s):
    """Distance of the nose at every second for a train that only passes."""
    long = sum(WAGONS)
    m, v = _speeds(xy, s, [], -1e9, long, **HEAVY)
    t = np.concatenate([[0], np.cumsum(2.0 / (v[:-1] + v[1:]))])
    on = m >= long
    return np.interp(np.arange(0, np.floor(t[-1] - t[on][0])) + t[on][0], t, m)


def _between(run, placed, every):
    """First start at which a train meets none of those already in the timetable, or None."""
    bad = np.zeros(every, bool)
    for r, start, other in placed:
        period = int(np.gcd(every, other))
        bad |= _meet(r, run, period)[(np.arange(every) - start) % period]
    free = np.flatnonzero(~bad)
    return int(free[0]) if len(free) else None


def _meet(a, b, period):
    """Seconds after which b may not start when a starts at 0."""
    pa, pb = (np.column_stack([np.interp(np.arange(0, r["s"][-1], STEP), r["s"], r["xy"][:, k]) for k in (0, 1)]) for r in (a, b))
    i, j = shapely.STRtree(shapely.points(pb)).query(shapely.points(pa), predicate="dwithin", distance=NEAR)
    when = lambda r, d: np.interp(d, *_rising(r["d"]), left=0, right=len(r["d"]) - 1)
    leave = lambda r, d: np.interp(d, *_rising(r["d"], True), left=0, right=len(r["d"]) - 1)
    bad = np.zeros(period, bool)
    lo = when(a, i * STEP - CLEAR) - leave(b, j * STEP + b.get("long", LENGTH) + CLEAR)
    hi = leave(a, i * STEP + a.get("long", LENGTH) + CLEAR) - when(b, j * STEP - CLEAR)
    for x, y in set(zip(np.floor(lo).astype(int) + 1, np.ceil(hi).astype(int) - 1)):
        if y - x >= period:
            bad[:] = True
        else:
            bad[np.arange(x, y + 1) % period] = True
    return bad


def _rising(d, late=False):
    """Distance -> first (or last) second at which the nose is there."""
    t = np.arange(len(d))
    keep = np.concatenate([d[1:] > d[:-1] + 1e-6, [True]]) if late else np.concatenate([[True], d[1:] > d[:-1] + 1e-6])
    return d[keep], t[keep]


def _plan(build, names, log):
    """Waits at the terminus and starting times such that no two trains share a track."""
    lines = []
    for n in names:
        for wait in range(80, 480, 15):
            i, o = build(n, wait)
            gap = len(i["d"]) - 1
            if not _meet(i, o, EVERY[n])[gap % EVERY[n]]:
                lines.append((i, o, gap, EVERY[n]))
                break
        else:
            raise SystemExit(f"trains: no timetable for {n}")

    def against(p, q):
        """Seconds between two lines as wholes at which some of their trains meet."""
        period = int(np.gcd(p[3], q[3]))
        bad = np.zeros(period, bool)
        for a, da in ((p[0], 0), (p[1], p[2])):
            for b, db in ((q[0], 0), (q[1], q[2])):
                bad |= np.roll(_meet(a, b, period), da - db)
        return bad

    pair = {(a, b): against(lines[a], lines[b]) for a, b in itertools.combinations(range(len(lines)), 2)}
    log("  trains: free seconds between the lines " + ", ".join(f"{int((~v).sum())} of {len(v)}" for v in pair.values()))
    for rest in itertools.product(*(range(0, l[3], 5) for l in lines[1:])):
        at = (0, *rest)
        if all(not v[(at[b] - at[a]) % len(v)] for (a, b), v in pair.items()):
            return [(r, (t + shift) % every, every) for t, (i, o, gap, every) in zip(at, lines) for r, shift in ((i, 0), (o, gap))]
    raise SystemExit("trains: no common timetable")


def _heights(xy, decks):
    """Bridges under the track; 0 = on the ground."""
    z = np.zeros(len(xy))
    if not decks:
        return z
    tree = shapely.STRtree([w.line for w in decks])
    i, j = tree.query(shapely.points(xy), predicate="dwithin", distance=2.0)
    for a, b in zip(i, j):
        w = decks[b]
        t = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(w.xy, axis=0).T))])
        z[a] = np.interp(shapely.line_locate_point(shapely.linestrings(w.xy), shapely.points(xy[a])), t, w.z)
    return z


def crossings(routes, ways, rails):
    """Streets that cross the tracks on the level: middle, way of the street, half the way over all rails, width."""
    road = [w for w in ways if w.cls != "rail" and not w.deck and not w.cut and not w.covered]
    tree = shapely.STRtree([w.line for w in road])
    every = shapely.STRtree(rails)
    hits = {}
    for n, r in enumerate(routes):
        line = shapely.linestrings(r["xy"])
        for k in tree.query(line, predicate="intersects"):
            for p in shapely.get_parts(shapely.intersection(road[k].line, line)):
                if p.geom_type != "Point":
                    continue
                d = line.project(p)
                i = min(len(r["xy"]) - 2, int(np.searchsorted(r["s"], d)) - 1)
                if r["z"][max(i, 0)] or r["z"][i + 1]:
                    continue
                q = road[k].line.project(p)
                u, v = (np.subtract(*shapely.get_coordinates(shapely.line_interpolate_point(g, [e + 1, e - 1]))) for g, e in ((road[k].line, q), (line, d)))
                cos = min(0.94, abs(u @ v) / (np.hypot(*u) * np.hypot(*v) or 1))
                # A track that comes in at a slant takes more of the street.
                slant = (WIDE + road[k].width / 2 * cos) / np.sqrt(1 - cos * cos) - WIDE
                # In a bend it may stay over the road longer still.
                strip = shapely.buffer(shapely.ops.substring(line, max(0, d - 70), d + 70), WIDE + 0.5, cap_style="flat")
                over = shapely.get_parts(shapely.intersection(shapely.buffer(road[k].line, road[k].width / 2, cap_style="flat"), strip))
                e = shapely.line_locate_point(road[k].line, shapely.points(shapely.get_coordinates(min(over, key=p.distance))))
                hits.setdefault(int(k), []).append((q, n, d, slant, min(q - slant, float(e.min()) + WIDE), max(q + slant, float(e.max()) - WIDE)))
    out = []
    for k, hs in hits.items():
        w = road[k]
        hs.sort()
        while hs:
            group = [hs.pop(0)]
            while hs and hs[0][0] - group[-1][0] < 22:
                group.append(hs.pop(0))
            lo, hi, slant = group[0][0], group[-1][0], max(h[3] for h in group)
            # Other tracks beside them lie behind the same barrier.
            more = sorted(w.line.project(p) for e in every.query(w.line, predicate="intersects")
                          for p in shapely.get_parts(shapely.intersection(w.line, rails[e])) if p.geom_type == "Point")
            for s in more[::-1]:
                lo = s if lo - 12 < s < lo else lo
            for s in more:
                hi = s if hi < s < hi + 12 else hi
            a, b = (shapely.get_coordinates(w.line.interpolate(np.clip(s, 0, w.line.length)))[0] for s in (lo - 2, hi + 2))
            u = (b - a) / (np.hypot(*(b - a)) or 1)
            first, last = min(lo - slant, *(h[4] for h in group)), max(hi + slant, *(h[5] for h in group))
            a, b = (shapely.get_coordinates(w.line.interpolate(np.clip(s, 0, w.line.length)))[0] for s in (first, last))
            out.append({"c": (a + b) / 2, "u": u, "half": (last - first) / 2, "width": w.width, "oneway": bool(w.oneway), "street": w.cls in STREETS,
                        "at": sorted({(n, round(float(d), 1)) for _, n, d, *_ in group})})
    return out


def write(path, seg, infra, ways, decks, near, log=print, platforms=None):
    """Writes the file; returns the ground below the contact wire."""
    halts = {name_of(r.names): r.geom for r in infra[infra["class_"].isin(["railway_station", "railway_halt"])].itertuples()}
    plats = [r.geom for r in infra[infra["class_"] == "platform"].itertuples() if tags_of(r.source_tags).get("train") == "yes"]
    net = Net(seg, plats)
    home = halts[TERMINUS]
    nodes = {}
    for s in range(2 * len(net.c)):
        nodes.setdefault(net.key(net.way(s)[0]), set()).add(s)
    ends = [next(iter(v)) for k, v in nodes.items() if len(v) == 1 and shapely.points(np.array(k) / 10).distance(home) < 160
            and min(net.line[next(iter(v)) // 2].distance(p) for p in plats) < 6]
    inside = [near.contains(shapely.points(net.way(s)[0])) and not near.contains(shapely.points(net.way(s)[-1])) for s in range(2 * len(net.c))]
    exits = {}
    for n, last in LINES.items():
        far = {s: shapely.intersection(net.line[s // 2], near.boundary).distance(halts[last]) for s in np.nonzero(inside)[0]}
        exits[n] = {s for s, d in far.items() if d < min(far.values()) + 250}

    ways_out = {(n, e): net.route(e, exits[n]) for n in LINES for e in ends}
    ways_in = {(n, e): min((net.route(x ^ 1, {e ^ 1}) for x in exits[n]), key=lambda r: r[0]) for n in LINES for e in ends}
    pick = min(itertools.permutations(ends, len(LINES)), key=lambda p: sum(ways_out[n, e][0] + ways_in[n, e][0] for n, e in zip(LINES, p)))
    track = dict(zip(LINES, pick))

    def lay(states, out):
        xy = np.concatenate([net.way(states[0])[:1]] + [net.way(s)[1:] for s in states])
        line = shapely.linestrings(xy)
        # Not further than the town goes.
        leave = [line.project(p) for p in shapely.get_parts(shapely.intersection(line, near.boundary)) if p.geom_type == "Point"]
        if leave:
            line = shapely.ops.substring(line, 0, max(leave)) if out else shapely.ops.substring(line, min(leave), line.length)
        xy = shapely.get_coordinates(line)
        return xy, np.concatenate([[0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))])

    def calls(xy, s):
        """Where the nose stands: the train's middle at the middle of the platform."""
        line, got = shapely.linestrings(xy), []
        for n, p in halts.items():
            if n == TERMINUS or line.distance(p) > 60:
                continue
            here = [q for q in plats if q.distance(p) < 220 and q.distance(line) < 5]
            if not here:
                continue        # passes without a platform on its side
            m = shapely.centroid(min(here, key=lambda q: q.distance(line)))
            got.append((float(line.project(m)) + LENGTH / 2, n))
        return sorted(got)

    laid = {}
    for n in LINES:
        for out, (_, states) in ((False, ways_in[n, track[n]]), (True, ways_out[n, track[n]])):
            xy, s = lay(states, out)
            laid[n, out] = xy, s, calls(xy, s)

    def build(n, wait):
        both = []
        for out in (False, True):
            xy, s, c = laid[n, out]
            both.append({"line": n, "out": out, "xy": xy, "s": s, "calls": c,
                         "d": _table(xy, s, [d for d, _ in c], 0 if out else s[-1], out, wait)})
        return both

    plan = _plan(build, list(LINES), log)
    gate = min(np.nonzero(inside)[0], key=lambda s: shapely.intersection(net.line[s // 2], near.boundary).distance(shapely.points(MUUGA)))
    for out, (_, states) in ((False, min((net.route(gate ^ 1, {e}) for e in exits["Liiva"]), key=lambda r: r[0])), (True, min((net.route(e ^ 1, {gate}) for e in exits["Liiva"]), key=lambda r: r[0]))):
        xy = np.concatenate([net.way(states[0])[:1]] + [net.way(s)[1:] for s in states])
        line = shapely.linestrings(xy)
        cut = sorted(line.project(p) for p in shapely.get_parts(shapely.intersection(line, near.boundary)) if p.geom_type == "Point")
        xy = shapely.get_coordinates(shapely.ops.substring(line, cut[0], cut[-1]))
        s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))])
        run = {"line": "Muuga", "out": out, "xy": xy, "s": s, "calls": [], "d": _through(xy, s), "long": sum(WAGONS)}
        for every in (1800, 3600, 5400):
            start = _between(run, plan, every)
            if start is not None:
                plan.append((run, start, every))
                break
        else:
            raise SystemExit("trains: no room for freight")
    rail_decks = [w for w in decks if w.cls == "rail"]
    routes = []
    for r, start, every in plan:
        r["z"] = _heights(r["xy"], rail_decks)
        r["start"], r["every"] = int(start), every
        routes.append(r)
    cross = crossings(routes, ways, net.line)
    q = lambda xy: np.diff(np.rint(xy * [100, -100]).astype(int), axis=0, prepend=[[0, 0]]).ravel().tolist()
    path.write_text(json.dumps({
        "length": LENGTH,
        "wagons": WAGONS,
        "routes": [{"line": r["line"], "out": r["out"], **({"freight": True} if "long" in r else {}), "start": r["start"], "every": r["every"], "p": q(r["xy"]),
                    "d": np.diff(np.rint(r["d"] * 10).astype(int), prepend=0).tolist(), "s": [[round(d, 1), n] for d, n in r["calls"]],
                    **({"z": np.rint(r["z"] * 100).astype(int).tolist()} if r["z"].any() else {})} for r in routes],
        "crossings": [{"x": round(float(c["c"][0]), 2), "z": round(-float(c["c"][1]), 2), "ux": round(float(c["u"][0]), 4), "uz": round(-float(c["u"][1]), 4),
                       "half": round(float(c["half"]), 1), "width": round(float(c["width"]), 1), "oneway": c["oneway"], "street": c["street"], "at": c["at"]} for c in cross],
        # Name boards on the platforms; `ux`, `uz` is the way they look.
        "signs": [{"name": s["name"], "x": round(float(s["at"][0]), 2), "y": round(float(s["at"][2]), 2), "z": round(-float(s["at"][1]), 2),
                   "ux": round(float(s["way"][0]), 4), "uz": round(-float(s["way"][1]), 4)} for s in (platforms.signs if platforms else [])],
    }, ensure_ascii=False, separators=(",", ":")))
    for r in routes:
        log(f"  trains: {r['line']} {'out' if r['out'] else 'in'} {r['s'][-1] / 1000:.1f} km, {len(r['d']) / 60:.1f} min, starts {r['start']} every {r['every']}, " + ", ".join(n for _, n in r["calls"]))
    log(f"  trains: {len(cross)} level crossings, {sum(c['street'] for c in cross)} on streets, {path.stat().st_size // 1024} kB")
    return shapely.union_all([shapely.buffer(shapely.linestrings(r["xy"]), 1.5, cap_style="flat") for r in routes if r["line"] in WIRED])
