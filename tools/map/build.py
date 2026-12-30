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
from twb import lod2
from twb import props as pr
from twb import roads as rd
from twb import surfaces as sf
from twb.chunkio import pack_rings, pack_xy, write_chunk
from twb.config import CHUNK, CRS, E0, N0, OUT, OVERTURE_RELEASE, TERRAIN_CELL, Region, chunk_box
from twb.dem import copernicus_ground, landboard_ground
from twb.sources import THEMES, fetch_overture, load_overture
from twb.terrain import Terrain

T0 = time.time()
SDF_PAD = 8.0  # polygons reach this far past the chunk so edges stay exact
Z_SCALE = 50   # height unit 2 cm
Z_BASE = -20.0

CREDIT = {
    "landboard": "Elevation data 2026: Republic of Estonia Land and Spatial Development Board",
    "copernicus": "Elevation: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and "
                  "Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved",
}


def log(msg):
    print(f"[{time.time() - T0:6.1f}s] {msg}", flush=True)


def zq(v):
    return np.clip(np.rint((np.asarray(v, float) - Z_BASE) * Z_SCALE), 0, 65535).astype("u2")


def main(name):
    region = Region.load(name)
    wide = region.bounds(margin=300)
    log(f"region {region.id}")
    data = {}
    with ThreadPoolExecutor() as ex:
        list(ex.map(lambda k: fetch_overture(k, wide, region.id), THEMES))
    for k in THEMES:
        data[k] = load_overture(k, wide, region.id).rename(columns={"class": "class_"})
        log(f"  {k}: {len(data[k])}")

    blds = bl.load_buildings(data["building"], data["building_part"])
    water = sf.water_bodies(data["water"])
    woods = [r.geom for r in data["land"].itertuples()
             if r.class_ in ("wood", "forest") and r.geom.geom_type.endswith("Polygon")]
    if region.elevation == "landboard":
        dem = landboard_ground(wide, log)
    else:
        dem = copernicus_ground(wide, [(b["geom"], b["h"] - b["base"]) for b in blds], woods, water, log)

    for town in region.lod2:
        blds = lod2.merge(lod2.load_cached(town, region.bounds(margin=50)), blds, dem.sample, log)

    ways, paths = rd.load_ways(data["segment"])
    bl.indoor_tunnels(blds, ways)
    rd.fit_widths(ways, paths, [b["geom"] for b in blds if b["base"] < 3])
    ways = rd.split_over_cuts(ways)
    rd.solve_profiles(ways, dem, log)
    rd.finish_decks(ways)
    blds, phantoms = bl.drop_phantoms(bl.clear_cuts(blds, ways), ways)
    blds = bl.open_passages(blds, ways, dem.sample)
    log(f"ways {len(ways)}, buildings {len(blds)}, dropped {phantoms} that stood on a street")

    terrain = Terrain(region, dem, ways, water, log)
    tiles = list(region.chunks())
    boxes = np.array([shapely.box(*chunk_box(cx, cz, SDF_PAD)) for cx, cz in tiles])
    road = sf.carriageway(ways, rd.junctions(ways), boxes)
    pave = sf.paved(data["infrastructure"], data["land_use"], paths, boxes)
    log("surfaces")
    walls = np.array([b["geom"] for b in blds if b["base"] < 3])
    own = [shapely.box(*chunk_box(cx, cz)) for cx, cz in tiles]
    cut = shapely.area(shapely.intersection(road, own))
    bt = shapely.STRtree(walls)
    i, j = bt.query(road, predicate="intersects")
    inside = shapely.area(shapely.intersection(shapely.intersection(road[i], np.array(own)[i]), walls[j])).sum()
    log(f"  audit: road {cut.sum() / 1e6:.2f} km2, {inside / cut.sum():.2%} of it under building walls")
    props = pr.load_props(data["land"], data["infrastructure"], road, rd.deck_bands(ways), water, region.bounds())
    barriers = pr.load_barriers(data["infrastructure"], road,
                                rd.deck_bands(ways, terrain.sample, 3.0), paths)
    log(f"props {len(props)}, barriers {len(barriers)}")

    layers = {"road": road, "pave": pave,
              "sea": sf.clip_all([g for g, s in water if s], boxes),
              "ice": sf.clip_all([g for g, s in water if not s], boxes)}
    seg = data["segment"]
    seg = seg[(seg.subtype == "rail") & seg.class_.isin(("standard_gauge", "tram", "unknown", "narrow_gauge"))]
    rails, rail_kind = seg.geom.values, (seg.class_ == "tram").values.astype(int)
    rail_tree = shapely.STRtree(rails)

    # Things that belong to exactly one chunk go by centre.
    at = lambda x, y: (int(np.floor(x / CHUNK)), int(np.floor(-y / CHUNK)))
    bin_b, bin_p, bin_d = {}, {}, {}
    for b in blds:
        c = b["geom"].representative_point()
        bin_b.setdefault(at(c.x, c.y), []).append(b)
    for p in props:
        bin_p.setdefault(at(p[0], p[1]), []).append(p)
    for w in ways:
        if w.deck:
            c = w.line.interpolate(0.5, normalized=True)
            bin_d.setdefault(at(c.x, c.y), []).append(w)
    way_lines = np.array([w.line for w in ways if w.cls != "rail"])
    way_list = [w for w in ways if w.cls != "rail"]
    way_tree = shapely.STRtree(way_lines)
    bar_lines = np.array([shapely.linestrings(c) for _, c in barriers])
    bar_tree = shapely.STRtree(bar_lines)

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
        for k, tiled in layers.items():
            S[f"{k}_xy"], S[f"{k}_n"] = pack_rings(sf.rings_of(tiled[t]), cx, cz, CHUNK)

        lines, kinds = [], []
        for i in rail_tree.query(boxes[t], predicate="intersects"):
            for g in shapely.get_parts(rails[i].intersection(boxes[t])):
                if g.geom_type == "LineString":
                    lines.append(shapely.get_coordinates(g))
                    kinds.append(rail_kind[i])
        S["rail_xy"], S["rail_n"] = pack_rings(lines, cx, cz, CHUNK)
        S["rail_kind"] = np.array(kinds, "u1")

        here = bin_b.get((cx, cz), [])
        solid = [b for b in here if b.get("faces")]
        lows = [min(b["z0"], float(terrain.sample(*shapely.get_coordinates(b["geom"]).T).min())) - 0.6 for b in solid]
        xy, z, S["lod_n"], S["lod_faces"], S["lod_kind"] = lod2.pack(solid, lows)
        S["lod_xy"] = pack_xy(np.concatenate(xy), cx, cz, CHUNK) if xy else np.zeros(0, "i2")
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
        S["bld_rings"] = np.array(per, "u1")
        S["bld_attr"] = np.array(attr, "u2")  # wall bottom, top, roof height, roof|kind<<8

        ps = np.array(bin_p.get((cx, cz), [])).reshape(-1, 4)
        S["prop_xy"] = pack_xy(ps[:, :2], cx, cz, CHUNK)
        S["prop_z"] = zq(terrain.sample(ps[:, 0], ps[:, 1]))
        S["prop_kind"] = ps[:, 2].astype("u1")
        S["prop_scale"] = (ps[:, 3] * 100).astype("u1")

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
        S["deck_kind"] = np.array([int(w.cls == "rail") for w in ds], "u1")

        lines, attr = [], []
        for i in way_tree.query(box, predicate="intersects"):
            w = way_list[i]
            for g in shapely.get_parts(w.line.intersection(box)):
                if g.geom_type == "LineString" and g.length > 0.3:
                    lines.append(shapely.get_coordinates(g))
                    n = names.setdefault(w.name, len(names) + 1) if w.name else 0
                    attr += [n, rd.CLASSES.index(w.cls), int(w.width * 100), int(w.oneway)]
        S["way_xy"], S["way_n"] = pack_rings(lines, cx, cz, CHUNK)
        S["way_attr"] = np.array(attr, "u2")  # name index (0 = none), class, width cm, one-way

        f = out / f"{cx}_{cz}.bin"
        total += write_chunk(f, S, {"cx": cx, "cz": cz})
        digest.update(f.read_bytes())
        chunks.append([cx, cz])

    manifest = {
        "format": 1,
        "version": digest.hexdigest()[:12],
        "crs": f"EPSG:{CRS}", "origin": [E0, N0],
        "chunkSize": CHUNK, "terrainCell": TERRAIN_CELL,
        "heightBase": Z_BASE, "heightScale": Z_SCALE,
        "regions": [{"id": region.id, "title": region.title, "cx": region.cx, "cz": region.cz}],
        "roadClasses": rd.CLASSES, "buildingKinds": bl.KINDS, "roofShapes": bl.ROOFS,
        "propKinds": pr.PROPS,
        "barrierKinds": [[k, *pr.BARRIERS[k]] for k in pr.BARRIER_KINDS],
        "sources": {"overture": OVERTURE_RELEASE, "elevation": region.elevation, "lod2": region.lod2},
        "attribution": ["© OpenStreetMap contributors, Overture Maps Foundation (ODbL)", CREDIT[region.elevation],
                        *(["Building 3D model data 2026: Republic of Estonia Land and Spatial Development Board"] if region.lod2 else [])],
        "names": [""] + list(names),
        "chunks": chunks,
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")))
    log(f"{len(chunks)} chunks, {total / 1e6:.1f} MB, version {manifest['version']}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "kesklinn")
