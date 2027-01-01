"""A low-floor electric train of no maker, for fleet.py: cab car, middle car, cab car at the rear.

`src/traffic/Trains.ts` knows the lengths. Width and height are our own, not those of a real train.
"""
import manifold3d as m3
import numpy as np
import shapely

from shape import Shop, box, front, mirror_x, outline, side, smax

GAP = .5


class Train:
    W, H, wb, ride, r = 3.2, 4.3, 9.0, .28, .43

    def __init__(self, part):
        self.part, self.L = part, (16.5 if part == "mid" else 20.5) - GAP
        self.doors = {"front": (-1.6, 5.4), "mid": (-3.6, 3.6), "rear": (1.6, -5.4)}[part]

    def nose(self, x, y, z):
        """Distance outside the long raked end that looks to -z."""
        up = np.clip(y - 1.25, 0, 9)
        return -self.L / 2 + .11 * x * x + .22 * up ** 1.55 + .10 * np.clip(.95 - y, 0, 9) - z

    def body(self, x, y, z):
        h = self.L / 2
        cab = -1 if self.part == "front" else 1 if self.part == "rear" else 0
        flat = np.abs(z) - h if not cab else -cab * z - h
        ends = flat if not cab else smax(flat, self.nose(x, y, z if cab < 0 else -z), .08)
        slim = .05 * np.clip((-z if cab < 0 else z) - h + 3.0, 0, 9) ** 1.7 if cab else 0
        wide = np.abs(x) - self.W / 2 + .045 * np.clip(y - 1.9, 0, 9) ** 1.5 + .05 * np.clip(.9 - y, 0, 9) + slim
        high = smax(y - 3.85 + .07 * x * x, self.ride - y, .06)
        return smax(smax(wide, ends, .22), high, .16)

    def solid(self, step, tol):
        c, s, parts = self, Shop(), []
        h, cab = c.L / 2, {"front": -1, "rear": 1}.get(c.part, 0)
        ext = (-1.72, 1.72, c.ride - .1, 4.02, -h - .12, h + .12)
        step *= 2.4
        vol = s.sample(c.body, ext, step)
        skin = lambda d, m: s.field((lambda x, y, z: c.body(x, y, z) - d), ext, step, m, tol, vol=vol - d)
        low = box(6, 1.5, 50, 0, 0, 0)
        parts += [skin(0, "paint") - s.tag(low, "paint"), skin(0, "matt") ^ s.tag(low, "matt")]
        proud, over, sunk = skin(.008, "paint"), skin(.018, "paint"), skin(-.04, "matt")

        def dress(prism, kind, on=proud):
            m = s.tag(on, kind, s.source[on.original_id()][1])
            parts.append((m ^ prism) - sunk)

        lo, hi = (-h + (3.1 if cab < 0 else .35)), (h - (3.1 if cab > 0 else .35))
        doors = shapely.union_all([shapely.box(d - .72, .78, d + .72, 2.95) for d in c.doors])
        posts = shapely.union_all([shapely.box(p - .05, 0, p + .05, 5) for p in np.arange(lo + 1.75, hi - .6, 1.75)])
        belt = shapely.box(lo - (.5 if cab < 0 else 0), 1.72, hi + (.5 if cab > 0 else 0), 2.86)
        glass = shapely.box(lo + .1, 1.84, hi - .1, 2.74).difference(posts).difference(shapely.buffer(doors, .12, join_style=2))
        leaves = shapely.union_all([shapely.box(d + a, 1.45, d + a + .52, 2.80) for d in c.doors for a in (-.58, .06)])
        # Both sides have doors: platforms lie left and right. Windows sit in one dark band.
        for a, b in ((-3, -.7), (.7, 3)):
            for g, kind in ((glass, "cabin"), (belt.difference(shapely.buffer(doors, .05, join_style=2)), "matt"), (leaves, "cabin"), (shapely.buffer(doors, .05, join_style=2).difference(doors), "matt")):
                for p in getattr(g, "geoms", [g]):
                    if p.area > .02:
                        dress(side(p, a, b), kind, over if kind == "cabin" else proud)
        two = lambda p, a, b: front(p, a, b) + front(mirror_x(p), a, b)
        if cab:
            end = (lambda a, b: (-h + a, -h + b)) if cab < 0 else (lambda a, b: (h - b, h - a))
            dress(front(outline([(-1.20, 1.72, .2), (-.92, 3.42, .2), (.92, 3.42, .2), (1.20, 1.72, .2)]), *end(-1, 2.6)), "glass")
            dress(front(shapely.box(-.62, 3.50, .62, 3.70), *end(-1, 3.2)), "sign")
            dress(two(outline([(.78, 1.16, .05), (.74, 1.36, .06), (1.24, 1.46, .06), (1.26, 1.22, .05)]), *end(-1, 1.2)), "lamp" if cab < 0 else "tail")
            if cab < 0:
                dress(front(shapely.box(-.16, 3.76, .16, 3.84), *end(-1, 3.4)), "lamp")
            # Coupler hatch and the plough below it.
            dress(front(outline([(-.42, .62, .08), (-.42, 1.06, .08), (.42, 1.06, .08), (.42, .62, .08)]), *end(-1, 1.0)), "matt")
        # Bellows to the next car.
        for e in ((1,) if cab < 0 else (-1,) if cab > 0 else (-1, 1)):
            for k in range(3):
                parts.append(s.tag(box(2.6 if k % 2 else 2.45, 2.9, GAP / 6 + .004, 0, 2.25, e * (h + GAP / 12 + k * GAP / 6)), "matt"))
        # Wheels: a bogie under the cab, and one under each joint, drawn by the car behind it.
        bogies = [cab * (h - 3.1)] if cab else []
        bogies += [-h - GAP / 2] if c.part != "front" else []
        for a in bogies:
            parts.append(s.tag(box(2.1, .30, 3.4, 0, .55, a), "matt"))
            for sx in (-1, 1):
                for dz in (-1.3, 1.3):
                    parts.append(s.tag(m3.Manifold.cylinder(.13, c.r, c.r, 16 if step > .15 else 28, True).rotate([0, 90, 0]).translate([sx * .80, c.r, a + dz]), "rim"))
        # Roof: boxes everywhere, the pantograph on the front car. The wire hangs 5.6 m above the rail.
        parts.append(s.tag(box(2.0, .34, 4.6, 0, 3.96, 2.2 if cab <= 0 else -2.2), "matt"))
        if c.part == "mid":
            parts.append(s.tag(box(1.8, .28, 3.2, 0, 3.94, -4.2), "matt"))
        if cab < 0:
            arm = lambda y0, z0, y1, z1, x, t: m3.Manifold.cylinder(float(np.hypot(y1 - y0, z1 - z0)), t, t, 6).rotate([-float(np.degrees(np.arctan2(y1 - y0, z1 - z0))), 0, 0]).translate([x, y0, z0])
            parts += [s.tag(box(1.2, .12, 1.4, 0, 3.94, 7.6), "matt"), s.tag(arm(4.0, 8.1, 4.75, 6.7, 0, .05), "matt")]
            parts += [s.tag(arm(4.75, 6.7, 5.50, 8.0, x, .028), "matt") for x in (-.3, .3)]
            parts += [s.tag(box(1.75, .05, .06, 0, 5.55, z), "matt") for z in (7.86, 8.18)]

        def drift(x, y, z):
            t = .07 + .02 * np.sin(1.7 * x + 1.3) * np.cos(1.1 * z) + .012 * np.sin(3 * z + 4 * x)
            return np.maximum(np.maximum(c.body(x * 1.03, y - t, z * 1.003), -.02 - c.body(x, y, z)), 3.62 - y)
        parts.append(s.field(drift, ext[:2] + (3.5, 4.08) + ext[4:], step, "snow", tol * 1.6) - skin(-.004, "snow"))
        return s, parts
