#!/usr/bin/env python3
"""A town dog of no breed: public/folk/dog.glb.

Frame: x left, y up from the ground, looks along +z, as the people do. Metres, 57 cm at the shoulder.
COLOR_0 tells the shader what moves and what it is made of: r = leg (0 or 1, soft at the top), g = fore (1) or hind (0),
b = tail (128..255) or head (0..127 from the neck up), a = 255 coat, 128 eye and nose, 64 collar.
"""
import sys
from pathlib import Path

import fast_simplification
import numpy as np

sys.path.insert(0, str(Path(__file__).parents[1] / "car"))
from build import Glb, index, soft_occlusion  # noqa: E402
from shape import Shop, gradient, smin  # noqa: E402

OUT = Path(__file__).parents[2] / "public" / "folk" / "dog.glb"


def cone(a, b, ra, rb, flat=1.0):
    """Round cone from a to b; `flat` < 1 makes it narrower sideways."""
    a, b = np.array(a, float), np.array(b, float)
    d = b - a

    def f(x, y, z):
        t = np.clip(((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / (d @ d), 0, 1)
        r = ra + (rb - ra) * t
        return np.sqrt(((x - a[0] - t * d[0]) / flat) ** 2 + (y - a[1] - t * d[1]) ** 2 + (z - a[2] - t * d[2]) ** 2) - r
    return f


def egg(c, r):
    c, r = np.array(c, float), np.array(r, float)

    def f(x, y, z):
        k = np.sqrt(((x - c[0]) / r[0]) ** 2 + ((y - c[1]) / r[1]) ** 2 + ((z - c[2]) / r[2]) ** 2)
        return (k - 1) * r.min()
    return f


# Each part: fields that melt into one another. |x| mirrors the legs, ears and eyes.
TRUNK = [(egg((0, .445, .15), (.098, .150, .175)), .0), (egg((0, .472, -.04), (.084, .108, .20)), .10), (egg((0, .482, -.21), (.088, .108, .125)), .10)]
HEAD = [(cone((0, .50, .24), (0, .665, .375), .088, .064, .86), .07), (egg((0, .712, .425), (.063, .060, .078)), .05), (cone((0, .692, .47), (0, .676, .572), .043, .031, .86), .035)]
EAR = (egg((.066, .706, .400), (.014, .058, .038)), .008)
FORE = [(cone((.070, .43, .195), (.072, .30, .165), .062, .036, .75), .05), (cone((.072, .30, .165), (.070, .11, .185), .034, .021), .03),
        (cone((.070, .11, .185), (.070, .035, .195), .021, .021), .02), (egg((.070, .022, .215), (.027, .023, .043)), .02)]
HIND = [(cone((.058, .44, -.225), (.072, .295, -.165), .088, .050, .72), .06), (cone((.072, .295, -.165), (.070, .165, -.290), .044, .023, .85), .04),
        (cone((.070, .165, -.290), (.068, .035, -.262), .021, .019), .02), (egg((.068, .022, -.240), (.026, .023, .041)), .02)]
TAIL = [(cone((0, .535, -.305), (0, .505, -.43), .030, .030), .04), (cone((0, .505, -.43), (0, .445, -.555), .030, .012), .03)]


def melt(parts, x, y, z, start=None):
    d = start
    for f, r in parts:
        e = f(x, y, z)
        d = e if d is None else smin(d, e, r) if r else np.minimum(d, e)
    return d


def body(x, y, z):
    s = np.abs(x)
    d = melt(HEAD, x, y, z, melt(TRUNK, x, y, z))
    d = melt(TAIL, x, y, z, melt(HIND, s, y, z, melt(FORE, s, y, z, d)))
    d = smin(d, EAR[0](s, y, z), EAR[1])
    # Coat: a little unrest, more on the back and the tail.
    return d - .0025 * np.sin(61 * z + 9 * np.sin(23 * y)) * np.sin(47 * y + 31 * x) * np.clip((y - .2) * 4, 0, 1)


def thin(tri, n):
    v, inv = np.unique(np.round(tri.reshape(-1, 3), 6), axis=0, return_inverse=True)
    t = inv.reshape(-1, 3)
    if len(t) > n:
        v, t = fast_simplification.simplify(v.astype("f4"), t.astype("i4"), target_reduction=1 - n / len(t), agg=3)
    return v[t].astype(float)


def facing(q, f):
    """Corner normals from the field, or the flat one where a corner was moved too far."""
    flat = np.cross(q[:, 1] - q[:, 0], q[:, 2] - q[:, 0])
    flat /= np.linalg.norm(flat, axis=1)[:, None] + 1e-12
    g = gradient(f, q.reshape(-1, 3), 3e-3).reshape(-1, 3, 3)
    return np.where((g * flat[:, None]).sum(2, keepdims=True) > .2, g, flat[:, None])


def make(triangles, fine):
    s, box = Shop(), (-.13, .13, -.005, .80, -.60, .63)
    fields = [(body, 255, .0085 if fine else .012, triangles)]
    nose = egg((0, .690, .598), (.017, .013, .012))
    eye = egg((.036, .724, .482), (.0095, .0095, .0095))
    fields.append((lambda x, y, z: np.minimum(nose(x, y, z), eye(np.abs(x), y, z)), 128, .004, 130 if fine else 40))
    ring = cone((0, .575, .288), (0, .593, .303), .0845, .0825, .88)
    fields.append((lambda x, y, z: np.maximum(ring(x, y, z), np.abs((y - .584) * .76 + (z - .2955) * .65) - .011), 64, .006, 220 if fine else 60))
    soup = []
    for f, a, step, n in fields:
        b = box if a == 255 else (-.05, .05, .66, .75, .45, .63) if a == 128 else (-.1, .1, .47, .70, .18, .41)
        solid = s.field(f, b, step, "coat", 1e-4)
        tri = np.concatenate([p for p, _ in s.faces(solid).values()])
        q = thin(tri, n)
        soup.append((q, facing(q, f), a))
    tris = np.concatenate([q for q, _, _ in soup])
    P, N, C, T, base = [], [], [], [], 0
    for q, n, a in soup:
        p, n, ao, t = index(q.reshape(-1, 3), n.reshape(-1, 3), soft_occlusion([tris], q.reshape(-1, 3), n.reshape(-1, 3), 64))
        x, y, z = p.T
        ax = np.abs(x)
        trunk, fore, hind = melt(HEAD, x, y, z, melt(TRUNK, x, y, z)), melt(FORE, ax, y, z), melt(HIND, ax, y, z)
        # Share of a leg: all of it below the belly, soft where it grows out of the trunk.
        leg = np.clip(.5 + (trunk - np.minimum(fore, hind)) / .07, 0, 1) * np.clip((.50 - y) / .16, 0, 1)
        leg[y < .33] = 1
        tail = np.clip((-.30 - z) / .05, 0, 1) * (y > .40)
        head = np.clip((z - .24) / .13, 0, 1) * np.clip((y - .52) / .12, 0, 1)
        if a != 255:
            leg, tail = leg * 0, tail * 0
        c = np.empty((len(p), 4), "u1")
        c[:, 0], c[:, 1] = np.round(leg * (1 - (tail > 0)) * 255), (fore < hind) * 255
        c[:, 2] = np.where(tail > 0, 128 + np.round(tail * 127), np.round(head * 127))
        c[:, 3] = a
        # Shade sits in the length of the normal.
        P.append(p); N.append(n * (.35 + .65 * np.clip(ao, 0, 1))[:, None]); C.append(c); T.append(t + base)
        base += len(p)
    p, n, c, t = map(np.concatenate, (P, N, C, T))
    nq = np.zeros((len(n), 4), "i1")
    nq[:, :3] = np.round(n * 127)
    print(f"dog: {len(t)} triangles, {len(p)} corners", flush=True)
    return p.astype("f4"), nq, c, t.astype("u2").ravel()


if __name__ == "__main__":
    g = Glb()
    for name, n, fine in (("near", 3000, True), ("far", 420, False)):
        p, nq, c, t = make(n, fine)
        prim = {"attributes": {"POSITION": g.view(p, 34962, 5126, "VEC3", bounds=True), "NORMAL": g.view(nq, 34962, 5120, "VEC3", True), "COLOR_0": g.view(c, 34962, 5121, "VEC4", True)},
                "indices": g.view(t, 34963, 5123, "SCALAR"), "material": g.material("dog")}
        g.j["meshes"].append({"name": name, "primitives": [prim]})
        g.j["nodes"].append({"name": name, "mesh": len(g.j["meshes"]) - 1})
        g.j["scenes"][0]["nodes"].append(len(g.j["nodes"]) - 1)
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else OUT
    out.parent.mkdir(parents=True, exist_ok=True)
    g.save(out)
