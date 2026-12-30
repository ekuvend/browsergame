#!/usr/bin/env python3
"""Draw built chunks to a PNG.  Usage: preview.py out.png [cx0 cz0 cx1 cz1] [px per metre]"""
import gzip
import json
import sys

import numpy as np
from PIL import Image, ImageDraw

from twb.config import OUT


def read_chunk(path):
    raw = gzip.decompress(path.read_bytes())
    assert raw[:4] == b"TWB1"
    n = int.from_bytes(raw[4:8], "little")
    head = json.loads(raw[8:8 + n])
    get = lambda k: np.frombuffer(raw, "<" + head["sections"][k][0], head["sections"][k][2],
                                  8 + n + head["sections"][k][1])
    return {k: get(k) for k in head["sections"]}


def split(xy, sizes):
    pts, i = xy.reshape(-1, 2) / 64, 0
    for s in sizes:
        yield pts[i:i + s]
        i += s


def main():
    m = json.loads((OUT / "manifest.json").read_text())
    r = m["regions"][0]
    x0, z0, x1, z1 = map(int, sys.argv[2:6]) if len(sys.argv) > 5 else (r["cx"][0], r["cz"][0], r["cx"][1], r["cz"][1])
    k = float(sys.argv[6]) if len(sys.argv) > 6 else 0.3
    size = int(m["chunkSize"] * k)
    img = Image.new("RGB", ((x1 - x0 + 1) * size, (z1 - z0 + 1) * size), (40, 60, 80))
    for cx, cz in m["chunks"]:
        if not (x0 <= cx <= x1 and z0 <= cz <= z1):
            continue
        c = read_chunk(OUT / f"chunks/{cx}_{cz}.bin")
        n = int(m["chunkSize"] / m["terrainCell"]) + 3
        h = c["height"].reshape(n, n)[1:-1, 1:-1] / m["heightScale"] + m["heightBase"]
        g = np.clip(120 + h * 2.2, 0, 255).astype("u1")
        tile = Image.fromarray(np.stack([g, g, np.minimum(g, 235) + 20], -1)).resize((size, size), Image.BILINEAR)
        d = ImageDraw.Draw(tile)
        def layer(name, color):
            mask = Image.new("1", (size, size))
            for ring in split(c[name + "_xy"], c[name + "_n"]):  # even-odd fill
                one = Image.new("1", (size, size))
                ImageDraw.Draw(one).polygon([tuple(p * k) for p in ring], fill=1)
                mask = Image.fromarray(np.asarray(mask) ^ np.asarray(one))
            tile.paste(color, mask=mask)
        layer("sea", (50, 80, 110)); layer("ice", (150, 200, 230)); layer("pave", (165, 160, 150)); layer("road", (60, 60, 66))
        rings = list(split(c["bld_xy"], c["bld_n"]))
        i = 0
        for cnt in c["bld_rings"]:
            d.polygon([tuple(p * k) for p in rings[i]], fill=(190, 110, 80)); i += cnt
        for ln in split(c["deck_xy"], c["deck_n"]):
            d.line([tuple(p * k) for p in ln], fill=(240, 60, 200), width=max(2, int(8 * k)))
        for ln in split(c["rail_xy"], c["rail_n"]):
            d.line([tuple(p * k) for p in ln], fill=(220, 40, 40))
        for ln in split(c["bar_xy"], c["bar_n"]):
            d.line([tuple(p * k) for p in ln], fill=(230, 200, 40))
        for p, q in zip(c["prop_xy"].reshape(-1, 2) / 64, c["prop_kind"]):
            col = [(40, 130, 60), (10, 90, 50), (255, 240, 120), (255, 0, 0), (0, 120, 255)][q]
            d.point(tuple(p * k), fill=col)
        img.paste(tile, ((cx - x0) * size, (cz - z0) * size))
    img.save(sys.argv[1])
    print(img.size)


if __name__ == "__main__":
    main()
