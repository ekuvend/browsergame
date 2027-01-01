"""A diesel engine and three kinds of wagon of no maker, for fleet.py.

`src/traffic/Trains.ts` knows the lengths, buffers to buffers. All sizes are our own, near those of the broad gauge.
"""
import manifold3d as m3
import numpy as np
import shapely

from shape import Shop, box, front, mirror_x, outline, side, smax, smin

LONG = {"engine": 15.0, "tank": 13.0, "hopper": 13.0, "box": 13.0}
DECK = 1.25     # top of the frame over the rails, m


def rounded(x, y, z, hx, y0, y1, hz, r):
    """Distance to a box with round edges."""
    q = [np.abs(x) - hx + r, np.abs(y - (y0 + y1) / 2) - (y1 - y0) / 2 + r, np.abs(z) - hz + r]
    far = np.sqrt(sum(np.maximum(k, 0) ** 2 for k in q))
    return far + np.minimum(np.maximum(np.maximum(q[0], q[1]), q[2]), 0) - r


class Wagon:
    W, ride, r, wb = 3.1, .30, .48, 9.0

    def __init__(self, kind):
        self.kind, self.L = kind, LONG[kind] - 1.1
        self.H = {"engine": 4.5, "tank": 4.3, "hopper": 4.1, "box": 4.25}[kind]

    def body(self, x, y, z):
        h = self.L / 2
        if self.kind == "tank":
            # A lying drum with domed ends.
            hang = np.hypot(x, y - 2.78) - 1.48
            return smax(hang, np.abs(z) + .16 * (x * x + (y - 2.78) ** 2) - h + .02, .10)
        if self.kind == "hopper":
            # Upright sides above, a funnel below the frame line; open at the top.
            wide = np.abs(x) - 1.52 + .55 * np.clip(1.95 - y, 0, 9)
            long = np.abs(z) - h + .15 + .95 * np.clip(2.5 - y, 0, 9)
            return smax(smax(wide, long, .05), np.abs(y - 2.55) - 1.45, .04)
        if self.kind == "box":
            wide = np.abs(x) - 1.50 + .10 * np.clip(y - 3.5, 0, 9) ** 1.5
            return smax(smax(wide, np.abs(z) - h + .08, .05), smax(y - 4.18 + .16 * x * x, DECK - y, .05), .10)
        # The engine: a long low hood with a cab toward one end.
        hood = rounded(x, y, z, .98, DECK, 3.45, h - .55, .16)
        cab = rounded(x, y, z - 2.3, 1.48, DECK, 4.28, 1.25, .14)
        cab = np.maximum(cab, y - 4.28 + .10 * x * x)
        return smin(hood, cab, .03)

    def solid(self, step, tol):
        c, s, parts = self, Shop(), []
        h, near = c.L / 2, step < .05
        step *= 2.0
        ext = (-1.7, 1.7, .5, 4.5, -h - .1, h + .1)
        vol = s.sample(c.body, ext, step)
        skin = lambda d, kind: s.field((lambda x, y, z: c.body(x, y, z) - d), ext, step, kind, tol, vol=vol - d)
        shell, proud, sunk = skin(0, "paint"), skin(.014, "paint"), skin(-.05, "matt")

        def dress(prism, kind):
            parts.append((s.tag(proud, kind, s.source[proud.original_id()][1]) ^ prism) - sunk)
        rod = lambda a, b, t: self.rod(a, b, t, 10 if near else 5)
        both = lambda f: [f(sx, e) for sx in (-1, 1) for e in (-1, 1)]

        if c.kind == "hopper":
            # Hollow, with its load a hand below the rim.
            inner = box(2.84, 4, 2 * h - .5, 0, 5.72, 0)
            shell = shell - s.tag(inner, "matt")
            heap = lambda x, y, z: np.maximum(np.maximum(np.maximum(np.abs(x) - 1.45, np.abs(z) - h + .22), 3.5 - y), y - 3.78 - .10 * np.cos(x * 1.3) - .05 * np.sin(1.9 * z + 1))
            load = s.field(heap, (-1.5, 1.5, 3.4, 4.1, -h, h), step, "snow", tol * 2)
            parts.append(load ^ s.tag(box(2.84, 2, 2 * h - .5, 0, 4.72, 0), "snow"))
            posts = np.linspace(-h + .25, h - .25, 9)
            parts += [s.tag(box(.09, 2.05, .12, sx * 1.555, 2.95, z), "paint") for sx in (-1, 1) for z in posts]
            parts += [s.tag(box(.12, .12, 2 * h - .2, sx * 1.55, 3.95, 0), "paint") for sx in (-1, 1)]
        parts.append(shell)
        if c.kind == "box":
            for sx in (-1, 1):
                for z in np.linspace(-h + .2, h - .2, 12):
                    if abs(z) > 1.7:
                        parts.append(s.tag(box(.07, 2.5, .10, sx * 1.51, 2.62, z), "paint"))
                door = shapely.box(-1.55, 1.4, 1.55, 3.62)
                dress(side(door.difference(shapely.buffer(door, -.05)), *((.8, 3) if sx > 0 else (-3, -.8))), "matt")
                parts.append(s.tag(box(.08, .10, 6.2, sx * 1.53, 3.72, 0), "matt"))
        if c.kind == "tank":
            # Bands, manhole, walkway and ladder.
            for z in (-3.6, 0, 3.6):
                parts.append(s.tag(m3.Manifold.cylinder(.10, 1.505, 1.505, 40 if near else 16, True).translate([0, 2.78, z]), "matt"))
            parts.append(s.tag(m3.Manifold.cylinder(.34, .42, .42, 20, True).rotate([90, 0, 0]).translate([0, 4.24, 0]), "paint"))
            parts.append(s.tag(box(.95, .05, 2.3, 0, 4.24, 1.5), "matt"))
            # A ladder up each side.
            for sx in (-1, 1):
                for z in (.68, 1.08):
                    parts += [s.tag(rod((sx * 1.54, 1.2, z), (sx * 1.54, 3.1, z), .022), "matt"), s.tag(rod((sx * 1.54, 3.1, z), (sx * .9, 4.24, z), .022), "matt")]
                if near:
                    parts += [s.tag(box(.03, .03, .4, sx * 1.54, y, .88), "matt") for y in np.arange(1.45, 3.1, .3)]
            parts += [s.tag(box(.36, .55, .5, sx * 1.15, 1.45, e * (h - 1.6)), "matt") for sx in (-1, 1) for e in (-1, 1)]
        if c.kind == "engine":
            glass = lambda g, a, b: dress(front(g, a, b), "cabin")
            for a, b in ((.2, 2.0), (2.6, 4.4)):
                for sx in (-1, 1):
                    glass(shapely.box(min(sx * 1.05, sx * 1.36), 2.75, max(sx * 1.05, sx * 1.36), 3.82), a, b)
                glass(shapely.box(-.85, 3.55, .85, 3.92), a, b)
            for a, b in ((-3, -1.2), (1.2, 3)):
                for z0, z1 in ((1.35, 2.15), (2.45, 3.25)):
                    dress(side(shapely.box(z0, 2.75, z1, 3.75), a, b), "cabin")
            # Grilles along the hood.
            for a, b in ((-1.3, -.8), (.8, 1.3)):
                for z0 in np.arange(-h + .9, .6, 1.15):
                    dress(side(shapely.union_all([shapely.box(z0 + .08, y, z0 + .88, y + .13) for y in (1.85, 2.15, 2.45, 2.75)]), a, b), "matt")
            # Lamps, two low at each end and one high.
            for e in (-1, 1):
                z = (e * (h - 1.2), e * (h + .3))
                disc = lambda x, y, r: shapely.Point(x, y).buffer(r, 8 if near else 3)
                dress(front(shapely.union_all([disc(-.62, 1.75, .13), disc(.62, 1.75, .13)]), min(z), max(z)), "lamp" if e < 0 else "tail")
                dress(front(disc(0, 3.12, .16), min(z), max(z)), "lamp")
                # Warning stripes.
                dress(front(shapely.union_all([shapely.Polygon([(x, 1.32), (x + .16, 1.32), (x + .34, 1.55), (x + .18, 1.55)]) for x in np.arange(-.9, .7, .34)]), min(z), max(z)), "plate")
            # Platforms round the hood with their rails, steps, exhaust.
            for sx in (-1, 1):
                if near:
                    for y in (1.85, 2.3):
                        parts.append(s.tag(rod((sx * 1.46, y, -h + .1), (sx * 1.46, y, .95), .02), "plate"))
                    parts += [s.tag(rod((sx * 1.46, DECK, z), (sx * 1.46, 2.3, z), .02), "plate") for z in np.linspace(-h + .1, .95, 6)]
                for e in (-1, 1):
                    parts += [s.tag(box(.45, .05, .5, sx * 1.25, y, e * (h - .12)), "matt") for y in (.55, .88)]
                    parts.append(s.tag(box(.45, .75, .04, sx * 1.25, .88, e * (h - .38)), "matt"))
            parts.append(s.tag(box(.30, .35, .55, 0, 3.55, -1.3), "matt"))
        # Frame, buffers and coupler, hoses; two bogies.
        beam = 2.9 if c.kind in ("box", "engine") else 2.2
        parts.append(s.tag(box(beam, .30, 2 * h - .02, 0, DECK - .15, 0), "matt"))
        for e in (-1, 1):
            parts.append(s.tag(box(2.9, .42, .16, 0, DECK - .2, e * (h - .06)), "matt"))
            parts.append(s.tag(box(.26, .30, .62, 0, DECK - .2, e * (h + .28)), "matt"))
            a = e * (h - 2.05)
            for sx in (-1, 1):
                parts.append(s.tag(side(outline([(a - 1.35, .42, .05), (a - 1.35, .72, .08), (a - .5, .95, .1), (a + .5, .95, .1), (a + 1.35, .72, .08), (a + 1.35, .42, .05), (a + .5, .32, .1), (a - .5, .32, .1)]), *sorted((sx * .92, sx * 1.10))), "matt"))
                for dz in (-.925, .925):
                    wheel = m3.Manifold.cylinder(.13, c.r, c.r, 28 if near else 12, True).rotate([0, 90, 0]).translate([sx * .80, c.r, a + dz])
                    parts.append(s.tag(wheel, "rim"))
            parts.append(s.tag(box(1.7, .25, .5, 0, .62, a), "matt"))
        # Snow that came along.
        if c.kind != "hopper":
            def drift(x, y, z):
                t = .06 + .025 * np.sin(1.3 * x + 1.3) * np.cos(1.1 * z) + .012 * np.sin(3 * z + 4 * x)
                return np.maximum(np.maximum(c.body(x * 1.05, y - t, z * 1.004), -.02 - c.body(x, y, z)), {"tank": 3.95, "box": 3.9, "engine": 3.3}[c.kind] - y)
            parts.append(s.field(drift, (-1.7, 1.7, 3.2, 4.5, -h - .1, h + .1), step, "snow", tol * 1.6) - skin(-.004, "snow"))
        return s, parts

    @staticmethod
    def rod(a, b, t, n):
        a, b = np.array(a, float), np.array(b, float)
        d = b - a
        l = float(np.linalg.norm(d))
        yaw, tip = np.degrees(np.arctan2(d[0], d[2])), np.degrees(np.arccos(np.clip(d[1] / l, -1, 1)))
        return m3.Manifold.cylinder(l, t, t, n).rotate([-90, 0, 0]).rotate([float(tip), 0, 0]).rotate([0, float(yaw), 0]).translate(list(map(float, a)))
