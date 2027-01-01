#!/usr/bin/env python3
"""Everyday cars for the street sides: public/cars/fleet.glb.

Five body types of no maker, from a few numbers each, a town bus, a tram and a train in three parts each, a diesel and wagons, in two levels of detail.
One mesh per level. Vertex alpha says what a face is made of, see KIND.
"""
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import fast_simplification
import manifold3d as m3
import numpy as np
import shapely

sys.path.insert(0, str(Path(__file__).parent))
import e36  # noqa: E402
from bus import Bus  # noqa: E402
from freight import LONG, Wagon  # noqa: E402
from train import Train  # noqa: E402
from tram import Tram  # noqa: E402
from build import OUT, Glb, index, soft_occlusion  # noqa: E402
from shape import Shop, box, creased, front, gradient, mirror_x, outline, side, smax, smin, table, top, union  # noqa: E402

#        kind -> (alpha, linear colour)
KIND = {"matt": (0, (.012, .012, .013)), "tyre": (1, (.014, .014, .015)), "snow": (64, (.80, .85, .92)), "glass": (128, (.010, .014, .016)), "cabin": (130, (.012, .016, .018)),
        "lamp": (192, (.62, .66, .70)), "tail": (193, (.30, .012, .010)), "rim": (194, (.32, .33, .34)), "sign": (195, (.10, .05, .01)), "plate": (2, (.72, .73, .72)), "paint": (255, (1, 1, 1))}

# length, width, height, wheelbase, ride, wheel, belt, bonnet front, cowl z, roof start, roof end, tail base, rear overhang, pillars, tumblehome
CARS = {
    "saloon": dict(L=4.55, W=1.74, H=1.43, wb=2.68, ride=.19, r=.315, belt=.94, nose=.72, cowl=-.86, r0=-.10, r1=1.00, tail=1.62, pil=(.42, 1.12)),
    "hatch": dict(L=4.05, W=1.70, H=1.45, wb=2.51, ride=.19, r=.305, belt=.95, nose=.75, cowl=-.80, r0=-.05, r1=1.42, tail=1.86, pil=(.40, 1.16)),
    "estate": dict(L=4.62, W=1.75, H=1.46, wb=2.68, ride=.19, r=.315, belt=.94, nose=.73, cowl=-.86, r0=-.10, r1=1.72, tail=2.16, pil=(.42, 1.20)),
    "suv": dict(L=4.50, W=1.82, H=1.70, wb=2.66, ride=.27, r=.352, belt=1.10, nose=.92, cowl=-.88, r0=-.20, r1=1.62, tail=2.02, pil=(.40, 1.18)),
    "van": dict(L=4.95, W=1.90, H=1.95, wb=3.00, ride=.22, r=.325, belt=1.14, nose=.92, cowl=-1.62, r0=-.72, r1=2.02, tail=2.22, pil=(-.02,), blind=True),
}


# Triangles per material
BUDGET = {"near": {"paint": 3600, "glass": 420, "matt": 700, "snow": 900, "tyre": 900, "rim": 900, "lamp": 160, "tail": 160, "plate": 24, "sign": 60},
          "far": {"paint": 420, "glass": 90, "matt": 60, "snow": 150, "tyre": 190, "rim": 90, "lamp": 16, "tail": 16, "plate": 4, "sign": 12}}
MORE = {"bus": {"near": {"paint": 1700, "cabin": 700, "glass": 60, "matt": 900, "snow": 600}, "far": {"paint": 300, "cabin": 200, "glass": 20, "matt": 130}}}
MORE |= {f"tram{p}": {"near": {"paint": 1500, "cabin": 600, "matt": 1100, "snow": 450, "rim": 800}, "far": {"paint": 260, "cabin": 160, "glass": 40, "matt": 170, "rim": 30}} for p in ("front", "mid", "rear")}

MORE |= {f"train{p}": {"near": {"paint": 1700, "cabin": 900, "glass": 90, "matt": 1500, "snow": 450, "rim": 900}, "far": {"paint": 300, "cabin": 260, "glass": 40, "matt": 320, "rim": 60}} for p in ("front", "mid", "rear")}
MORE |= {n: {"near": {"paint": 1900, "glass": 160, "matt": 1900, "snow": 420, "rim": 1400, "plate": 420}, "far": {"paint": 300, "glass": 50, "matt": 330, "snow": 90, "rim": 60, "plate": 40}} for n in LONG}
MORE["engine"]["near"] |= {"cabin": 700, "matt": 4200, "lamp": 300, "tail": 200}


class Car:
    def __init__(self, L, W, H, wb, ride, r, belt, nose, cowl, r0, r1, tail, pil, blind=False):
        self.__dict__.update(locals())
        f, b = -L / 2 + .03, L / 2 + .03
        self.f, self.b, deck = f, b, belt + (.04 if tail < 1.7 else .0)
        self.tub = table(outline([(f + .07, ride, .04), (f, ride + .12, .06), (f, .50, .05), (f + .09, nose - .04, .07), (f + .22, nose + .02, .1), (cowl - .25, belt - .07, .4),
                                  (cowl, belt - .02, .2), (0, belt, .4), (b - .5, deck, .2), (b - .07, deck - .02, .07), (b - .03, .62, .1), (b, .48, .06), (b - .02, ride + .12, .06), (b - .10, ride + .02, .05)]), .004)
        self.outl = outline([(cowl - .15, belt - .25), (cowl, belt - .03, .03), (r0, H - .065, .18), ((r0 + r1) / 2, H, .7), (r1, H - .055, .16), (tail, belt - .01, .06), (tail + .05, belt - .25)])
        self.cab = table(self.outl, .004)
        half = W / 2
        p = outline([(0, f - .05), (half * .52, f - .05, .3), (half * .92, f + .09, .32), (half * 1.02, -wb / 2 + .1, .6), (half * 1.02, wb / 2, .6), (half * .95, b - .02, .22), (half * .55, b + .05, .25), (0, b + .05)])
        self.plan = table(np.vstack([p, mirror_x(p)[1:-1]]), .004)
        self.k = W / 1.698
        self.lean = .45 if blind else 1.0

    def body(self, x, y, z):
        c = self
        ax, q = np.abs(x), x * x
        s = c.tub(z + np.where(z < 0, -.11 * q, .09 * q) * np.clip((np.abs(z) - .9) / 1.1, 0, 1), y + .05 * q * np.clip((y - .6) / .3, 0, 1))
        hub = c.r + .004
        arch = sum(np.exp(-((np.hypot(z - a, y - hub) - c.r - .05) / .028) ** 2) for a in (-c.wb / 2, c.wb / 2)) * (y > c.ride)
        w = ax - (e36.width(y * .93 / c.belt) * e36.taper(z) * c.k + .012 * arch)
        tub = smax(smax(s, w * .97, .08), c.plan(x, z), .06)
        zc = z - np.where(z < .4, .15 * q, -.10 * q)
        up = .93 + np.clip(y - c.belt, -.2, 9) * .46 / (c.H - c.belt)
        g = .745 + (e36.glass_width(up) - .745) * c.lean + (1 - c.lean) * .05
        cw = (ax - g * c.k * (1 - .012 * (z - .4) ** 2)) * .94
        return smin(tub, smax(c.cab(zc, y + .06 * q), cw, .10), .03)

    def solid(self, step, tol):
        c, s, parts = self, Shop(), []
        ext = (-c.W / 2 - .06, c.W / 2 + .06, c.ride - .05, c.H + .05, c.f - .08, c.b + .08)
        vol = s.sample(c.body, ext, step)
        skin = lambda d, m: s.field((lambda x, y, z: c.body(x, y, z) - d), ext, step, m, tol, vol=vol - d)
        ax = (-c.wb / 2, c.wb / 2)
        wells = union([m3.Manifold.cylinder(.34, c.r + .035, c.r + .035, 28).rotate([0, 90, 0]).translate([sx, c.r, a]) for a in ax for sx in (c.W / 2 - .30, -c.W / 2 - .04)])
        shell = skin(0, "paint") - s.tag(wells, "matt")
        parts.append(shell)
        proud, sunk = skin(.004, "paint"), skin(-.03, "matt")
        def dress(prism, kind):
            m = s.tag(proud, kind, s.source[proud.original_id()][1])
            parts.append((m ^ prism) - sunk - s.tag(wells, "matt"))
        # Windows follow the roof line; pillars stay painted.
        high = shapely.Polygon(c.outl).intersection(shapely.box(-9, c.belt + .025, 9, 9)).buffer(-.07, join_style=1).buffer(.012)
        for q in c.pil:
            high = high.difference(shapely.box(q - .035, 0, q + .035, 9))
        if c.blind:
            high = high.intersection(shapely.box(-9, 0, c.pil[0], 9))
        for g in getattr(high, "geoms", [high]):
            if g.area > .02:
                dress(side(g.simplify(.006), .3, 1.2) + side(g.simplify(.006), -1.2, -.3), "glass")
        lo, hi = .66 * c.k, (.545 + .09 * (1 - c.lean)) * c.k
        y0, y1 = c.belt + .035, c.H - .115
        pane = outline([(-lo, y0, .06), (-hi, y1, .07), (hi, y1, .07), (lo, y0, .06)])
        dress(front(pane, -3, min(c.r0 + .12, .2)), "glass")
        if not c.blind:
            dress(front(pane * [.96, 1] + [0, .03 if c.tail < 1.7 else 0], c.r1 - .1, 3), "glass")
        h, n = c.W / 2, c.nose
        two = lambda p, a, b: front(p, a, b) + front(mirror_x(p), a, b)
        dress(two(outline([(h * .50, n - .155, .03), (h * .48, n - .035, .02), (h * .98, n - .02, .03), (h * .96, n - .135, .04)]), c.f - .2, c.f + .55), "lamp")
        dress(front(outline([(-h * .46, n - .14, .02), (-h * .46, n - .055, .02), (h * .46, n - .055, .02), (h * .46, n - .14, .02)]), c.f - .2, c.f + .4), "matt")
        dress(front(outline([(-h * .60, c.ride + .07, .03), (-h * .55, c.ride + .17, .03), (h * .55, c.ride + .17, .03), (h * .60, c.ride + .07, .03)]), c.f - .2, c.f + .4), "matt")
        tall = c.tail > 1.7
        t0, t1 = (.74, c.belt + .06) if tall else (.72, c.belt - .02)
        dress(two(outline([(h * (.78 if tall else .55), t0, .03), (h * (.78 if tall else .55), t1, .03), (h * 1.02, t1, .02), (h * 1.02, t0, .02)]), c.b - .32, c.b + .2), "tail")
        dress(front(shapely.box(-.27, .43, .27, .54), c.f - .2, c.f + .3), "plate")
        dress(front(shapely.box(-.27, .60 if tall else .72, .27, .71 if tall else .83), c.b - .3, c.b + .2), "plate")
        strip = side(shapely.box(-9, .46 * c.belt / .94, 9, .505 * c.belt / .94), -2, 2)
        dress(strip - box(9, 1, .9, 0, .5, ax[0]) - box(9, 1, .9, 0, .5, ax[1]), "matt")
        sill = side(shapely.box(-c.wb / 2 + .4, 0, c.wb / 2 - .4, c.ride + .045), -2, 2)
        dress(sill, "matt")
        for sx in (-1, 1):
            parts.append(s.tag(box(.16, .11, .07, sx * (h + .045), c.belt + .075, c.cowl + .42), "paint"))
            for a in ax:
                at = lambda m: m.rotate([0, 90 * sx, 0]).translate([sx * (h - .115), c.r, a])
                seg = 28 if step < .04 else 12
                parts.append(s.tag(at(m3.Manifold.cylinder(.2, c.r, c.r, seg, True) - m3.Manifold.cylinder(.1, c.r * .66, c.r * .66, seg).translate([0, 0, .075])), "tyre", crease=40))
                if step < .04:
                    disc = m3.Manifold.cylinder(.02, c.r * .67, c.r * .67, seg).translate([0, 0, .066])
                    disc -= union([m3.Manifold.cylinder(.1, .032, .032, 8).translate([c.r * .45, 0, .02]).rotate([0, 0, k]) for k in range(0, 360, 45)])
                    parts.append(s.tag(at(disc + m3.Manifold.cylinder(.02, .06, .05, 12).translate([0, 0, .08])), "rim"))
                else:
                    parts.append(s.tag(at(m3.Manifold.cylinder(.01, c.r * .66, c.r * .66, seg).translate([0, 0, .078])), "rim"))
        # Fresh snow: the body, lifted. Steep sides then get none by themselves.
        def drift(x, y, z):
            t = .085 + .022 * np.sin(5.1 * x + 1.3) * np.cos(3.7 * z) + .012 * np.sin(13 * z + 7 * x)
            return np.maximum(np.maximum(c.body(x * 1.05, y - t, z * 1.01), -.02 - c.body(x, y, z)), c.nose - .03 - y)
        parts.append(s.field(drift, ext[:3] + (c.H + .16,) + ext[4:], step * 1.2, "snow", tol * 1.6) - skin(-.004, "snow"))
        return s, parts


def faces(shop, parts, car):
    out = []
    for s in parts:
        for kind, (p, n) in shop.faces(s).items():
            if kind in ("glass", "cabin", "lamp", "tail", "plate", "sign", "matt") and len(p):
                # Overlays: only their outer skin shows.
                c = p.mean(1)
                f = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
                f /= np.linalg.norm(f, axis=1)[:, None] + 1e-12
                d = car.body(*c.T)
                keep = ((gradient(car.body, c) * f).sum(1) > .6) & (d > -.012) if kind != "matt" else np.ones(len(p), bool)
                p, n = p[keep], n[keep]
            if kind == "snow" and isinstance(car, Wagon):
                # Nobody sees it from below.
                p = p[np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])[:, 1] > 0]
            if len(p):
                out.append((kind, p))
    return out


def thin(p, share, car, soft):
    """Fewer triangles by quadric error; normals come from the true shape again."""
    v, inv = np.unique(np.round(p.reshape(-1, 3), 5), axis=0, return_inverse=True)
    t = inv.reshape(-1, 3)
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
    if share < 1 and len(t) > 40:
        v, t = fast_simplification.simplify(v.astype("f4"), t.astype("i4"), target_reduction=1 - share, agg=5)
    q = v[t].astype(float)
    nf = np.cross(q[:, 1] - q[:, 0], q[:, 2] - q[:, 0])
    size = np.linalg.norm(nf, axis=1)
    q, nf = q[size > 1e-9], nf[size > 1e-9] / size[size > 1e-9, None]
    n = creased(q, nf, size[size > 1e-9], 40)
    if soft:
        g = gradient(car.body, q.reshape(-1, 3)).reshape(-1, 3, 3)
        n = np.where((g * nf[:, None]).sum(2, keepdims=True) > .6, g, n)
    return q, n


def make(job):
    """Finished vertices and triangles of one body in one level of detail."""
    name, level = job
    t0, car = time.time(), all_cars()[name]
    step, tol = {"near": (.034, .0035), "far": (.085, .022)}[level]
    fs = faces(*car.solid(step, tol), car)
    count = {k: sum(len(p) for q, p in fs if q == k) for k in KIND}
    budget = BUDGET[level] | MORE.get(name, {}).get(level, {})
    fs = [(k, *thin(p, min(1, budget.get(k, 200) / count[k]), car, k in ("paint", "glass", "cabin", "lamp", "tail", "sign"))) for k, p in fs]
    tris = np.concatenate([p for _, p, _ in fs])
    ground = np.array([[[-9, 0, -9], [-9, 0, 9], [9, 0, 9]], [[-9, 0, -9], [9, 0, 9], [9, 0, -9]]], float)
    P, N, C, T, base = [], [], [], [], 0
    for kind, p, n in fs:
        p, n = p.reshape(-1, 3), n.reshape(-1, 3)
        p, n, ao, t = index(p, n, soft_occlusion([tris, ground], p, n, 64))
        a, rgb = KIND[kind]
        c = np.empty((len(p), 4), "u1")
        # Square root keeps dark tones apart in 8 bits; the shader squares it.
        c[:, :3] = np.round(np.sqrt(np.clip(np.outer(ao, rgb), 0, 1)) * 255)
        c[:, 3] = a
        P.append(p); N.append(n); C.append(c); T.append(t + base)
        base += len(p)
    p, n, c, t = map(np.concatenate, (P, N, C, T))
    nq = np.zeros((len(n), 4), "i1")
    nq[:, :3] = np.round(n * 127)
    print(f"{name}_{level}: {len(t)} triangles, {time.time() - t0:.0f} s", flush=True)
    assert len(p) < 65536
    return p.astype("f4"), nq, c, t.astype("u2").ravel(), {k: getattr(car, k) for k in ("L", "W", "H")}


def all_cars():
    return {name: Car(**spec) for name, spec in CARS.items()} | {"bus": Bus()} | {f"tram{p}": Tram(p) for p in ("front", "mid", "rear")} | {f"train{p}": Train(p) for p in ("front", "mid", "rear")} | {n: Wagon(n) for n in LONG}


def main(out, *names):
    jobs, g = [(n, lv) for n in all_cars() if not names or n in names for lv in ("near", "far")], Glb()
    with ProcessPoolExecutor(3) as ex:
        for (name, level), (p, n, c, t, size) in zip(jobs, ex.map(make, jobs)):
            prim = {"attributes": {"POSITION": g.view(p, 34962, 5126, "VEC3", bounds=True), "NORMAL": g.view(n, 34962, 5120, "VEC3", True), "COLOR_0": g.view(c, 34962, 5121, "VEC4", True)},
                    "indices": g.view(t, 34963, 5123, "SCALAR"), "material": g.material("car")}
            g.j["meshes"].append({"name": f"{name}_{level}", "primitives": [prim]})
            g.j["nodes"].append({"name": f"{name}_{level}", "mesh": len(g.j["meshes"]) - 1, "extras": size})
            g.j["scenes"][0]["nodes"].append(len(g.j["nodes"]) - 1)
    g.save(out)


if __name__ == "__main__":
    # Names after the file make only those, for a quick look.
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else OUT / "fleet.glb", *sys.argv[2:])
