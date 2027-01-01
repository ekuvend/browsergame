#!/usr/bin/env python3
"""Measure road paint of one region in the national orthophoto.  Usage: measure.py [region [lines|crossings|arrows]]

Writes data/<region>-paint.json.gz, which build.py reads. Run it again only when
new photos come out or the road data changes. Needs the photos in the cache (1.3 GB).
"""
import gzip
import json
import sys
import time

import numpy as np
import shapely

from twb import ortho
from twb import roads as rd
from twb.config import OVERTURE_RELEASE, ROOT, Region
from twb.sources import load_etak_roads, load_overture, tags_of

MAIN = ("trunk", "primary", "secondary", "tertiary")
STREET = (*MAIN, "unclassified", "residential", "living_street")


def world(line, s, t):
    s, t = np.atleast_1d(np.asarray(s, float)), np.atleast_1d(np.asarray(t, float))
    p, n = ortho.frame(line, s)
    return (p + n * t[:, None]).round(2).tolist()


def heading(line, s, sign):
    """Radians, counter-clockwise from east, in the travel direction."""
    _, n = ortho.frame(line, np.array([s]))
    return round(float(np.arctan2(n[0, 0] * sign, -n[0, 1] * sign)), 3)


def main(name, only=None):
    t0 = time.time()
    region = Region.load(name)
    wide, near = region.bounds(margin=300), region.near(0)
    missing = ortho.check_sheets(region.bounds())
    if missing:
        print("no photo for sheets (sea, or not downloaded yet):", *missing)
    seg = load_overture("segment", wide, region.id, near).rename(columns={"class": "class_"})
    ways, _ = rd.load_ways(seg)
    rd.surveyed_widths(ways, *load_etak_roads(wide)[:2])
    streets = [w for w in ways if w.cls in STREET and w.line.length > 8 and not w.cut]
    half = lambda w: abs(w.width) / 2
    out = {"overture": OVERTURE_RELEASE, "lines": [], "zebras": [], "stops": [], "arrows": []}

    path = ROOT / f"tools/map/data/{region.id}-paint.json.gz"
    if only:  # redo one part, keep the rest
        out.update({k: v for k, v in json.loads(gzip.decompress(path.read_bytes())).items()
                    if k not in {"lines": ["lines"], "arrows": ["arrows"]}.get(only, ["zebras", "stops"])})
    do = lambda part: only in (None, part)

    long = [w for w in streets if w.line.length > 20]
    for w, found in zip(long, ortho.run(ortho.lines_of, [(shapely.to_wkb(w.line), half(w)) for w in long if do("lines")])):
        for ks, kt, dash, gap, power, a, b in found:
            s = np.arange(a, b + 0.1, 4.0) if b - a > 4 else np.array([a, b])
            s = np.append(s[s < b - 1], b)
            out["lines"].append([world(w.line, s, np.interp(s, ks, kt)), dash, gap, power])
    print(f"{time.time() - t0:.0f}s lines {len(out['lines'])}", flush=True)

    infra = load_overture("infrastructure", wide, region.id, near)
    tree = shapely.STRtree([w.line for w in streets])
    points, tags = [], []
    for r in infra[infra["class"].isin(["crossing", "traffic_signals", "stop"])].itertuples():
        if r.geom.geom_type == "Point":
            points.append(r.geom)
            tags.append(tags_of(r.source_tags))
    i, _ = tree.query_nearest(points, max_distance=1.0, return_distance=True, all_matches=False)
    i = i if do("crossings") else i[:, :0]
    jobs = [(shapely.to_wkb(streets[b].line), half(streets[b]), float(streets[b].line.project(points[a])),
             streets[b].oneway) for a, b in zip(*i)]
    for (a, b), (zebra, stops) in zip(zip(*i), ortho.run(ortho.zebra_of, jobs)):
        line = streets[b].line
        if zebra and tags[a].get("highway") == "crossing":
            out["zebras"].append([*world(line, zebra[0], 0)[0], zebra[1], zebra[2]])
        for s, sign, score in stops:
            out["stops"].append([*world(line, s, 0)[0], heading(line, s, sign), score])
    print(f"{time.time() - t0:.0f}s zebras {len(out['zebras'])}, stop lines {len(out['stops'])}", flush=True)

    big = [w for w in long if w.cls in MAIN and do("arrows")]
    jobs = [(shapely.to_wkb(w.line), half(w) + 0.5, w.oneway) for w in big]
    for w, found in zip(big, ortho.run(ortho.arrows_of, jobs)):
        for s, t, sign, k, score, size in found:
            out["arrows"].append([*world(w.line, s, t)[0], heading(w.line, s, sign), k, score, size])
    print(f"{time.time() - t0:.0f}s arrows {len(out['arrows'])}", flush=True)
    path.parent.mkdir(exist_ok=True)
    path.write_bytes(gzip.compress(json.dumps(out, separators=(",", ":")).encode(), mtime=0))
    print(path, path.stat().st_size // 1024, "kB")


if __name__ == "__main__":
    main(*(sys.argv[1:] or ["kesklinn"]))
