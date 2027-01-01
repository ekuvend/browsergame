"""Shared constants. The world frame here must match src/config/world.ts."""
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import shapely

ROOT = Path(__file__).resolve().parents[3]
CACHE = ROOT / "tools/map/.cache"
OUT = ROOT / "public/world"

# World origin in L-EST97 (EPSG:3301), next to Raekoja plats.
# Pipeline frame: x = E - E0, y = N - N0. Game frame: x = x, z = -y, up = y.
CRS = 3301
E0, N0 = 542300.0, 6589000.0

CHUNK = 256.0
TERRAIN_CELL = 4.0
OVERTURE_RELEASE = "2026-12-16.0"

SEA_LEVEL = 0.0
SEA_BED = -3.0

# Carriageway width in metres when the source has none: (two-way, one-way).
ROAD_WIDTH = {
    "trunk": (14.0, 10.0),
    "primary": (12.0, 8.5),
    "secondary": (9.5, 7.0),
    "tertiary": (8.0, 6.0),
    "unclassified": (7.0, 5.0),
    "residential": (6.5, 5.0),
    "living_street": (5.5, 4.5),
    "service": (5.0, 4.0),
    "pedestrian": (5.0, 5.0),
    "track": (3.2, 3.2),
    "unknown": (4.0, 4.0),
}
LINK_WIDTH = 5.0
SERVICE_WIDTH = {"parking_aisle": 5.5, "driveway": 3.5, "alley": 3.5}
PATH_WIDTH = {"footway": 2.2, "cycleway": 2.5, "path": 1.8, "steps": 2.0}

# Vertical clearance between a road and the deck surface above it.
CLEARANCE = 5.6
# A gap this large in measured ground is believed as it is.
TRUE_GAP = 4.0


@dataclass
class Region:
    id: str
    title: str
    cx: tuple   # inclusive chunk bounds
    cz: tuple
    elevation: str = "landboard"  # or "copernicus", for places outside Estonia

    lod2: tuple = ()  # municipalities with measured buildings
    only: frozenset = None  # chunks of an area that is not a box

    @staticmethod
    def load(name):
        """A region is a box of chunks, or the land of a municipality, or both together."""
        d = json.loads((ROOT / f"tools/map/regions/{name}.json").read_text())
        only = None
        if "town" in d:
            from .sources import town_area
            area = shapely.buffer(town_area(d["town"], d["id"]), d.get("margin", 0))
            x0, y0, x1, y1 = (int(np.floor(v / CHUNK)) for v in area.bounds)
            shapely.prepare(area)
            only = {(x, -y - 1) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)
                    if area.intersects(shapely.box(*chunk_box(x, -y - 1)))}
        if "cx" in d:
            only = (only or set()) | {(x, z) for x in range(d["cx"][0], d["cx"][1] + 1)
                                      for z in range(d["cz"][0], d["cz"][1] + 1)}
        xs, zs = zip(*only)
        return Region(d["id"], d["title"], (min(xs), max(xs)), (min(zs), max(zs)),
                      d.get("elevation", "landboard"), tuple(d.get("lod2", ())), frozenset(only))

    def bounds(self, margin=0.0):
        """(minx, miny, maxx, maxy) in the pipeline frame."""
        return (
            self.cx[0] * CHUNK - margin,
            -(self.cz[1] + 1) * CHUNK - margin,
            (self.cx[1] + 1) * CHUNK + margin,
            -self.cz[0] * CHUNK + margin,
        )

    def chunks(self):
        for cz in range(self.cz[0], self.cz[1] + 1):
            for cx in range(self.cx[0], self.cx[1] + 1):
                if self.only is None or (cx, cz) in self.only:
                    yield cx, cz

    def near(self, pad):
        """Everything within about `pad` metres of the chunks, as a prepared shape."""
        g = shapely.union_all([shapely.box(*chunk_box(*t, pad)) for t in self.chunks()])
        shapely.prepare(g)
        return g


def chunk_box(cx, cz, pad=0.0):
    x0, y1 = cx * CHUNK, -cz * CHUNK
    return (x0 - pad, y1 - CHUNK - pad, x0 + CHUNK + pad, y1 + pad)
