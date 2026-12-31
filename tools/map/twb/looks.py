"""What houses are made of: walls, floors and roofs.

Wall material, wall colour and floor count come from the map where somebody
wrote them down, roof colour from the orthophoto. A house without a known wall
takes the material of a similar house close by.
"""
import re
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

MATERIALS = ["", "plaster", "wood", "brick", "metal", "concrete", "glass", "stone", "monument"]
ALIAS = {"cement_block": "concrete", "timber_framing": "wood", "marble": "stone", "masonry": "stone", "clay": "plaster"}
ROOFING = ["", "roof_tiles", "metal", "tar_paper", "glass"]
# Old works of stone that have no rows of windows.
MONUMENT = re.compile(r"(Linnahall|Kiek in de Kök|Neitsitorn|Pikk Hermann|Landskrone|Tallitorn|Paks Margareeta|.+ torn|.+ värav|.+värav)$")
REACH = 160.0


def roof_file(region):
    return Path(__file__).parent.parent / "data" / f"{region}-roofs.npz"


def _rgb(v):
    m = isinstance(v, str) and re.fullmatch(r"#([0-9a-fA-F]{6})", v)
    return tuple(bytes.fromhex(m[1])) if m else None


def look_of(r, parent=None):
    """Look of one map feature. A part without its own data borrows from the whole."""
    def get(k):
        for q in (r, parent):
            v = getattr(q, k, None) if q is not None else None
            if v is not None and v == v:
                return v
        return None
    mat = ALIAS.get(get("facade_material"), get("facade_material"))
    names = getattr(r if parent is None else parent, "names", None)
    name = names.get("primary") if isinstance(names, dict) else None
    if name and MONUMENT.match(name) and get("class_") not in ("commercial", "apartments", "hotel"):
        mat = "monument"
    roof = get("roof_material")
    floors = getattr(r, "num_floors", None)
    return dict(mat=MATERIALS.index(mat) if mat in MATERIALS else 0,
                roofing=ROOFING.index(roof) if roof in ROOFING else 0,
                floors=int(floors) if floors is not None and floors == floors and 0 < floors < 60 else 0,
                wall=_rgb(get("facade_color")), roof=_rgb(get("roof_color")))


EMPTY = dict(mat=0, roofing=0, floors=0, wall=None, roof=None)


def share(target, source):
    """Fills what `target` does not know yet."""
    return {k: target.get(k) or source.get(k) for k in EMPTY}


def finish(blds, region, log=print):
    """Roof colours from the photo and wall materials from the neighbours."""
    at = np.array([[p.x, p.y] for p in (b["geom"].centroid for b in blds)])
    n = 0
    if roof_file(region).exists():
        roofs = np.load(roof_file(region))["roofs"]
        d, i = cKDTree(np.column_stack([roofs["x"], roofs["y"]])).query(at, distance_upper_bound=3.0)
        for b, k, ok in zip(blds, i, np.isfinite(d)):
            if ok and b.get("faces"):
                # Map colours are guesses of the eye, often pure red.
                b["look"] = dict(b["look"], roof=tuple(int(v) for v in roofs["rgb"][k]))
                n += 1

    mat = np.array([b["look"]["mat"] for b in blds])
    kind = np.array([b["kind"] for b in blds])
    high = np.array([b["h"] for b in blds])
    tell = (mat > 0) & (mat < 8)
    guessed = 0
    for k in (0, 1, 2, 3, 6):  # sheds, halls and churches have a look of their own
        same = np.nonzero(tell & ((kind == k) | (k < 3) & (kind < 3)))[0]
        want = np.nonzero((mat == 0) & (kind == k))[0]
        if not len(same) or not len(want):
            continue
        d, i = cKDTree(at[same]).query(at[want], k=12, distance_upper_bound=REACH)
        for b, dist, near in zip(want, d, i):
            near = same[near[np.isfinite(dist)]]
            near = near[np.abs(high[near] - high[b]) < 3.5][:5]
            if len(near):
                # The same neighbour for every build, but not the same for a whole street.
                pick = near[int(abs(at[b] @ (12.9898, 78.233)) * 10) % len(near)]
                blds[b]["look"] = dict(blds[b]["look"], mat=int(mat[pick]))
                guessed += 1
    log(f"  looks: {tell.sum()} walls known, {guessed} after a neighbour, {n} roofs from the photo, "
        f"{sum(b['look']['floors'] > 0 for b in blds)} floor counts, {(mat == 8).sum()} monuments")


def pack(blds):
    """Nine bytes per building: material | wall colour known << 4 | roof colour known << 5,
    floors, roofing, wall rgb, roof rgb."""
    out = np.zeros((len(blds), 9), "u1")
    for o, b in zip(out, blds):
        k = b["look"]
        o[0] = k["mat"] | bool(k["wall"]) << 4 | bool(k["roof"]) << 5
        o[1], o[2] = k["floors"], k["roofing"]
        o[3:6], o[6:9] = k["wall"] or 0, k["roof"] or 0
    return out.ravel()
