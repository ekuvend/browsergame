#!/usr/bin/env python3
"""Build world chunks for one region.  Usage: build.py [region]"""
import hashlib
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import shapely

from twb import buildings as bl
from twb import foot as ft
from twb import looks as lk
from twb import cliffs, overview, platforms, trains, trams
from twb import lod2
from twb import props as pr
from twb import roads as rd
from twb import street as st
from twb import surfaces as sf
from twb.chunkio import pack_rings, pack_xy, write_chunk
from twb.config import CHUNK, CRS, E0, N0, OUT, OVERTURE_RELEASE, TERRAIN_CELL, Region, chunk_box
from twb.dem import copernicus_ground, landboard_ground
from twb.paint import KINDS, STREET, Paint, arrow_table, height_on
from twb.sources import THEMES, fetch_overture, load_etak_roads, load_overture
from twb.terrain import Terrain

T0 = time.time()
SDF_PAD = 8.0  # polygons reach this far past the chunk so edges stay exact
Z_SCALE = 50   # height unit 2 cm
Z_BASE = -20.0

CREDIT = {
    "landboard": "Elevation, 3D buildings, road widths and markings (topographic data, orthophoto) 2026: Republic of Estonia Land and Spatial Development Board",
    "copernicus": "Elevation: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and "
                  "Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved",
}


def log(msg):
    print(f"[{time.time() - T0:6.1f}s] {msg}", flush=True)


def zq(v):
    return np.clip(np.rint((np.asarray(v, float) - Z_BASE) * Z_SCALE), 0, 65535).astype("u2")


def floor_level(terrain, geom):
    """Ground floor of a house on a slope: near its highest side, where the street door is."""
    return float(np.percentile(terrain.sample(*shapely.get_coordinates(shapely.segmentize(geom, 3.0)).T), 85))


def along(way, xy):
    """Height of the finished road at points on its centre line."""
    line = shapely.linestrings(way.xy)
    s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(way.xy, axis=0).T))])
    return np.interp(shapely.line_locate_point(line, shapely.points(xy)), s, way.z)


def paint_look(way):
    """How much paint shows through the snow, percent. Salted roads show most."""
    return {"trunk": 95, "primary": 95, "secondary": 90, "tertiary": 65}.get(way.cls, 40)


def main(name):
    region = Region.load(name)
    wide, near = region.bounds(margin=300), region.near(300)
    log(f"region {region.id}, {sum(1 for _ in region.chunks())} chunks")
    data = {}
    with ThreadPoolExecutor() as ex:
        list(ex.map(lambda k: fetch_overture(k, wide, region.id), THEMES))
    for k in THEMES:
        data[k] = load_overture(k, wide, region.id, near).rename(columns={"class": "class_"})
        log(f"  {k}: {len(data[k])}")

    blds = bl.load_buildings(data["building"], data["building_part"])
    water = sf.water_bodies(data["water"])
    woods = [r.geom for r in data["land"].itertuples()
             if r.class_ in ("wood", "forest") and r.geom.geom_type.endswith("Polygon")]
    ways, paths = rd.load_ways(data["segment"])
    through = np.array([w.line for w in ways] + [g for g, _ in water])
    if region.elevation == "landboard":
        dem = landboard_ground(wide, near, log, through)
    else:
        dem = copernicus_ground(wide, [(b["geom"], b["h"] - b["base"]) for b in blds], woods, water, log)

    for town in region.lod2:
        measured = lod2.load_cached(town, region.bounds(margin=50))
        measured = [b for b in measured if near.intersects(b["geom"])]
        blds = lod2.merge(measured, blds, dem.sample, log)

    lk.finish(blds, region.id, log)

    if region.elevation == "landboard":
        n = rd.surveyed_widths(ways, *load_etak_roads(wide)[:2])
        log(f"  surveyed width for {n} of {len(ways)} ways")
    bl.indoor_tunnels(blds, ways)
    rd.fit_widths(ways, paths, [b["geom"] for b in blds if b["base"] < 3])
    ways = rd.split_over_cuts(ways)
    rd.solve_profiles(ways, dem, log)
    rd.finish_decks(ways)
    blds, phantoms = bl.drop_phantoms(bl.clear_cuts(blds, ways), ways)
    blds = bl.open_passages(blds, ways, dem.sample)
    log(f"ways {len(ways)}, buildings {len(blds)}, dropped {phantoms} that stood on a street")

    terrain = Terrain(region, dem, ways, water, log)
    if region.elevation == "landboard":
        # No walls through houses, streets or along water.
        keep = [shapely.buffer(b["geom"], 1.0) for b in blds if b["base"] < 3]
        keep += [shapely.buffer(w.line, w.width / 2 + 0.3, cap_style="flat") for w in ways if not w.deck]
        keep += [shapely.buffer(g, 3.0) for g, _ in water]
        terrain.ledges = cliffs.Ledges(terrain, cliffs.faces(wide, near, log, through), np.array(keep), log)
    feet = ft.footbridges(data["segment"], ways, terrain.sample, log)
    decks = [w for w in ways if w.deck] + feet
    piers = ft.piers(decks, ways, water, terrain.sample, log)
    tiles = list(region.chunks())
    boxes = np.array([shapely.box(*chunk_box(cx, cz, SDF_PAD)) for cx, cz in tiles])
    road = sf.carriageway(ways, rd.junctions(ways), boxes)
    pave = sf.paved(data["infrastructure"], data["land_use"], paths, boxes)
    walls = shapely.make_valid(np.array([b["geom"] for b in blds if b["base"] < 3]))
    lots = np.array([shapely.make_valid(r.geom) for r in data["infrastructure"].itertuples()
                     if r.class_ == "parking" and r.geom.geom_type.endswith("Polygon")])
    walk = st.sidewalks(ways, paths, walls, lots, road, boxes)
    pave = shapely.union(shapely.make_valid(pave), shapely.make_valid(walk))
    banks = st.bank_heights(ways, walls)
    ramps = st.ramps(data["infrastructure"], ways, paths)
    ramp_tree = shapely.STRtree(shapely.points(ramps[:, :2]))
    log(f"surfaces, sidewalks {shapely.area(shapely.intersection(walk, [shapely.box(*chunk_box(*t)) for t in tiles])).sum() / 1e6:.2f} km2, {len(ramps)} kerb ramps")
    paint = Paint(region, ways, data["infrastructure"], log)
    signals = st.Signals(data["infrastructure"], ways, paint, road, walls, log)
    own = [shapely.box(*chunk_box(cx, cz)) for cx, cz in tiles]
    cut = shapely.area(shapely.intersection(road, own))
    bt = shapely.STRtree(walls)
    i, j = bt.query(road, predicate="intersects")
    inside = shapely.area(shapely.intersection(shapely.intersection(road[i], np.array(own)[i]), walls[j])).sum()
    log(f"  audit: road {cut.sum() / 1e6:.2f} km2, {inside / cut.sum():.2%} of it under building walls")
    props = pr.load_props(data["land"], data["infrastructure"], road, rd.deck_bands(decks), water, region.bounds(),
                          ways, signals.poles)
    barriers = pr.load_barriers(data["infrastructure"], road,
                                rd.deck_bands(decks, terrain.sample, 3.0), paths)
    plats = platforms.Platforms(data["infrastructure"], data["segment"], ways, terrain.sample, near, log)
    props = plats.settle(props, {pr.PROPS.index("tree"), pr.PROPS.index("conifer")})
    log(f"props {len(props)}, barriers {len(barriers)}")

    layers = {"road": road, "pave": pave, "walk": walk,
              "sea": sf.clip_all([g for g, s in water if s], boxes),
              "ice": sf.clip_all([g for g, s in water if not s], boxes)}
    seg = data["segment"]
    seg = seg[(seg.subtype == "rail") & seg.class_.isin(("standard_gauge", "tram", "unknown", "narrow_gauge"))]
    seg = seg[[rd.laid(r) for r in seg.itertuples()]]
    rails, rail_kind = seg.geom.values, (seg.class_ == "tram").values.astype(int)
    wired = trains.write(OUT / "trains.json", data["segment"], data["infrastructure"], ways, decks, near, log, plats)
    rail_tree = shapely.STRtree(rails)

    # Things that belong to exactly one chunk go by centre.
    at = lambda x, y: (int(np.floor(x / CHUNK)), int(np.floor(-y / CHUNK)))
    bin_b, bin_p, bin_d, bin_c = {}, {}, {}, {}
    for b in blds:
        c = b["geom"].representative_point()
        bin_b.setdefault(at(c.x, c.y), []).append(b)
    for p in props:
        bin_p.setdefault(at(p[0], p[1]), []).append(p)
    for w in decks:
        c = w.line.interpolate(0.5, normalized=True)
        bin_d.setdefault(at(c.x, c.y), []).append(w)
    for p in piers:
        bin_c.setdefault(at(p[0], p[1]), []).append(p)
    way_lines = np.array([w.line for w in ways if w.cls != "rail"])
    way_list = [w for w in ways if w.cls != "rail"]
    way_tree = shapely.STRtree(way_lines)
    street = [i for i, w in enumerate(way_list) if not w.deck and w.cls not in ("track", "pedestrian", "unknown")]
    street_tree = shapely.STRtree(way_lines[street])
    lane_paths = np.array(paint.lane_paths())
    lane_tree = shapely.STRtree(lane_paths)
    bin_m, bin_a = {}, {}
    for mark in paint.lines:
        bin_m.setdefault(at(*mark[0].mean(0)), []).append(mark)
    for a in paint.arrows:
        bin_a.setdefault(at(a[0], a[1]), []).append(a)
    bar_lines = np.array([shapely.linestrings(c) for _, c in barriers])
    bar_tree = shapely.STRtree(bar_lines)

    bin_t, bin_w, bin_f = {}, {}, {}
    for q in plats.tops:
        bin_t.setdefault(at(*q[:, :2].mean(0)), []).append(q)
    for w in plats.walls:
        bin_w.setdefault(at((w[0] + w[2]) / 2, (w[1] + w[3]) / 2), []).append(w)
    for f in plats.posts:
        bin_f.setdefault(at(f[0], f[1]), []).append(f)

    out = OUT / "chunks"
    out.mkdir(parents=True, exist_ok=True)
    names, chunks, total = {}, [], 0
    digest = hashlib.sha256()
    for t, (cx, cz) in enumerate(tiles):
        box = shapely.box(*chunk_box(cx, cz))
        h = terrain.chunk(region, cx, cz)
        if h.max() <= -2.9 and (cx, cz) not in bin_b and (cx, cz) not in bin_d:
            continue  # open sea
        S = {"height": zq(h).ravel()}
        if terrain.ledges:
            at_low, z_low = terrain.lowered(region, cx, cz)
            if len(at_low):
                S["low_at"], S["low_z"] = at_low.astype("u2"), zq(z_low)
            for k, p in zip(("cap", "face", "shut"), terrain.ledges.chunk(cx - region.cx[0], cz - region.cz[0])):
                if len(p):
                    S[f"{k}_xy"], S[f"{k}_z"] = pack_xy(p[:, :2], cx, cz, CHUNK), zq(p[:, 2])
        for k, tiled in layers.items():
            S[f"{k}_xy"], S[f"{k}_n"] = pack_rings(sf.rings_of(tiled[t]), cx, cz, CHUNK)

        lines, kinds = [], []
        for i in rail_tree.query(boxes[t], predicate="intersects"):
            for g in shapely.get_parts(rails[i].intersection(boxes[t])):
                if g.geom_type == "LineString":
                    lines.append(shapely.get_coordinates(g))
                    under = not rail_kind[i] and g.intersection(wired).length > 0.6 * g.length
                    kinds.append(2 if under else rail_kind[i])
        S["rail_xy"], S["rail_n"] = pack_rings(lines, cx, cz, CHUNK)
        S["rail_kind"] = np.array(kinds, "u1")

        here = bin_b.get((cx, cz), [])
        solid = [b for b in here if b.get("faces")]
        lows = [min(b["z0"], float(terrain.sample(*shapely.get_coordinates(b["geom"]).T).min())) - 0.6 for b in solid]
        xy, z, S["lod_n"], S["lod_faces"], S["lod_kind"] = lod2.pack(solid, lows)
        S["lod_xy"] = pack_xy(np.concatenate(xy), cx, cz, CHUNK) if xy else np.zeros(0, "i2")
        S["lod_g"] = zq(terrain.along(xy)) if xy else np.zeros(0, "u2")
        S["lod_look"] = lk.pack(solid)
        S["lod_floor"] = zq([floor_level(terrain, b["geom"]) for b in solid])
        S["lod_z"] = zq(np.concatenate(z)) if z else np.zeros(0, "u2")

        rings, per, attr = [], [], []
        for b in here:
            if b.get("faces"):
                continue
            g = shapely.orient_polygons(b["geom"])
            rs = [shapely.get_coordinates(q)[:-1] for q in (g.exterior, *g.interiors)]
            z = terrain.sample(*rs[0].T)
            rings += rs
            per.append(len(rs))
            ground = float(z.mean())
            lo = float(z.min()) - 0.6 if b["base"] <= 0.1 else ground + b["base"]
            attr += [*zq([lo, ground + b["h"], b["rh"] + Z_BASE]), b["roof"] | b["kind"] << 8]
        S["bld_xy"], S["bld_n"] = pack_rings(rings, cx, cz, CHUNK)
        S["bld_g"] = zq(terrain.along(rings)) if rings else np.zeros(0, "u2")
        S["bld_floor"] = zq([floor_level(terrain, b["geom"]) for b in here if not b.get("faces")])
        S["bld_look"] = lk.pack([b for b in here if not b.get("faces")])
        S["bld_rings"] = np.array(per, "u1")
        S["bld_attr"] = np.array(attr, "u2")  # wall bottom, top, roof height, roof|kind<<8

        ps = np.array(bin_p.get((cx, cz), [])).reshape(-1, 5)
        S["prop_xy"] = pack_xy(ps[:, :2], cx, cz, CHUNK)
        S["prop_z"] = zq(plats.lift(ps[:, 0], ps[:, 1], terrain.sample(ps[:, 0], ps[:, 1])))
        S["prop_kind"] = ps[:, 2].astype("u1")
        S["prop_scale"] = np.rint(ps[:, 3] * 100).astype("u1")
        S["prop_yaw"] = np.rint(ps[:, 4] / (2 * np.pi) * 256).astype(int).astype("u1")

        if (cx, cz) in bin_t:
            q = np.array(bin_t[cx, cz])
            S["plat_xy"], S["plat_z"] = pack_xy(q[:, :, :2], cx, cz, CHUNK), zq(q[:, :, 2]).ravel()
        if (cx, cz) in bin_w:
            w = np.array(bin_w[cx, cz])
            S["rim_xy"], S["rim_z"] = pack_xy(w[:, :4], cx, cz, CHUNK), zq(w[:, 4:8]).ravel()
            S["rim_on"] = w[:, 8].astype("u1")    # 1 = a track beside it
        if (cx, cz) in bin_f:
            w = np.array(bin_f[cx, cz])
            S["post_xy"], S["post_z"], S["post_kind"] = pack_xy(w[:, :2], cx, cz, CHUNK), zq(w[:, 2]), w[:, 3].astype("u1")
            S["post_yaw"] = np.rint(w[:, 4] / (2 * np.pi) * 256).astype(int).astype("u1")
        walks = [shapely.get_coordinates(g) for l in plats.walks for g in shapely.get_parts(shapely.linestrings(l).intersection(box))
                 if g.geom_type == "LineString" and g.length > 6]
        if walks:
            S["stroll_xy"], S["stroll_n"] = pack_rings(walks, cx, cz, CHUNK)

        lines, kinds, zs = [], [], []
        for i in bar_tree.query(box, predicate="intersects"):
            for g in shapely.get_parts(bar_lines[i].intersection(box)):
                if g.geom_type == "LineString" and g.length > 0.3:
                    c = shapely.get_coordinates(shapely.segmentize(g, 6.0))
                    lines.append(c)
                    kinds.append(barriers[i][0])
                    zs.append(terrain.sample(*c.T))
        S["bar_xy"], S["bar_n"] = pack_rings(lines, cx, cz, CHUNK)
        S["bar_kind"] = np.array(kinds, "u1")
        S["bar_z"] = zq(np.concatenate(zs)) if zs else np.zeros(0, "u2")

        ds = bin_d.get((cx, cz), [])
        S["deck_xy"], S["deck_n"] = pack_rings([w.xy for w in ds], cx, cz, CHUNK)
        S["deck_z"] = zq(np.concatenate([w.z for w in ds])) if ds else np.zeros(0, "u2")
        S["deck_parapet"] = np.concatenate([w.parapet for w in ds]) if ds else np.zeros(0, "u1")
        S["deck_w"] = np.array([w.width * 100 for w in ds], "u2")
        S["deck_kind"] = np.array([{"rail": 1, "foot": 2}.get(w.cls, 0) for w in ds], "u1")
        cs = np.array(bin_c.get((cx, cz), [])).reshape(-1, 4)
        S["pier_xy"] = pack_xy(cs[:, :2], cx, cz, CHUNK)
        S["pier_z"] = zq(cs[:, 2])
        S["pier_r"] = np.rint(cs[:, 3] * 100).astype("u1")

        lines, attr, per_way, zs = [], [], [], []
        for i in way_tree.query(box, predicate="intersects"):
            w = way_list[i]
            for g in shapely.get_parts(w.line.intersection(box)):
                if g.geom_type == "LineString" and g.length > 0.3:
                    c = shapely.get_coordinates(shapely.segmentize(g, 12.0) if w.deck or w.cut else g)
                    lines.append(c)
                    zs.append(along(w, c))
                    n = names.setdefault(w.name, len(names) + 1) if w.name else 0
                    attr += [n, rd.CLASSES.index(w.cls), int(w.width * 100), int(w.oneway) | int(w.deck) << 1]
                    per_way.append(round(banks[id(w)] * 100))
        S["way_xy"], S["way_n"] = pack_rings(lines, cx, cz, CHUNK)
        S["way_attr"] = np.array(attr, "u2")  # name index (0 = none), class, width cm, 1 = one-way + 2 = bridge deck
        S["way_z"] = zq(np.concatenate(zs)) if zs else np.zeros(0, "u2")

        S["way_bank"] = np.array(per_way, "u1")  # snow bank beside it, cm

        near = boxes[t]  # reaches past the chunk, like the polygons
        lines = [shapely.get_coordinates(g) for i in lane_tree.query(near, predicate="intersects")
                 for g in shapely.get_parts(lane_paths[i].intersection(near)) if g.geom_type == "LineString"]
        S["lane_xy"], S["lane_n"] = pack_rings(lines, cx, cz, CHUNK)
        lines, tops = [], []
        for i in street_tree.query(near, predicate="intersects"):
            for g in shapely.get_parts(shapely.intersection(way_lines[street[i]], near)):
                if g.geom_type == "LineString" and g.length > 0.1:
                    w = way_list[street[i]]
                    lines.append(shapely.get_coordinates(g))
                    tops += [int(w.width * 100), round(banks[id(w)] * 100), int(w.cls in STREET)]
        S["edge_xy"], S["edge_n"] = pack_rings(lines, cx, cz, CHUNK)
        S["edge_attr"] = np.array(tops, "u2")  # width cm, bank cm, 1 = street with kerbs
        r = ramps[ramp_tree.query(shapely.buffer(near, 4), predicate="intersects")]
        S["ramp_xy"] = pack_xy(r[:, :2], cx, cz, CHUNK)
        S["ramp_r"] = np.rint(r[:, 2:] * 10).astype("u1").ravel()  # kerb and bank radius, dm

        marks = bin_m.get((cx, cz), [])
        S["mark_xy"], S["mark_n"] = pack_rings([m[0] for m in marks], cx, cz, CHUNK)
        S["mark_z"] = zq(np.concatenate([height_on(m[5], m[0], terrain) for m in marks])) if marks else np.zeros(0, "u2")
        S["mark_attr"] = np.array([[KINDS.index(k), round(w * 100), round(d * 100), round(g * 100),
                                    paint_look(way), int(way.deck)] for _, k, w, d, g, way in marks], "u2").ravel()
        arr = bin_a.get((cx, cz), [])
        S["arrow_xy"] = pack_xy(np.array([a[:2] for a in arr]).reshape(-1, 2), cx, cz, CHUNK)
        S["arrow_z"] = zq(np.array([height_on(a[5], [a[:2]], terrain)[0] for a in arr])) if arr else np.zeros(0, "u2")
        S["arrow_attr"] = np.array([[a[3], a[4], int(a[2] / (2 * np.pi) * 65536) % 65536, int(a[5].deck)]
                                    for a in arr], "u2").ravel()

        f = out / f"{cx}_{cz}.bin"
        total += write_chunk(f, S, {"cx": cx, "cz": cz})
        digest.update(f.read_bytes())
        chunks.append([cx, cz])

    overview.write(OUT / "overview.json", region, ways, woods, log)
    trams.write(OUT / "trams.json", data["segment"], data["infrastructure"], [w for w in decks if w.cls != "foot"], log)
    manifest = {
        "format": 1,
        "version": digest.hexdigest()[:12],
        "crs": f"EPSG:{CRS}", "origin": [E0, N0],
        "chunkSize": CHUNK, "terrainCell": TERRAIN_CELL,
        "heightBase": Z_BASE, "heightScale": Z_SCALE,
        "regions": [{"id": region.id, "title": region.title, "cx": region.cx, "cz": region.cz}],
        "roadClasses": rd.CLASSES, "buildingKinds": bl.KINDS, "roofShapes": bl.ROOFS, "wallKinds": lk.MATERIALS, "roofing": lk.ROOFING,
        "propKinds": pr.PROPS,
        "markKinds": KINDS, "arrowShapes": arrow_table(),
        "platformPosts": platforms.POSTS,
        "barrierKinds": [[k, *pr.BARRIERS[k]] for k in pr.BARRIER_KINDS],
        "sources": {"overture": OVERTURE_RELEASE, "elevation": region.elevation, "lod2": region.lod2},
        "attribution": ["© OpenStreetMap contributors, Overture Maps Foundation (ODbL)", CREDIT[region.elevation]],
        "names": [""] + list(names),
        "chunks": chunks,
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")))
    log(f"{len(chunks)} chunks, {total / 1e6:.1f} MB, version {manifest['version']}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "tallinn")
