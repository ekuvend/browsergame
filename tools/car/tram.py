"""A low-floor town tram of no maker in three parts, for fleet.py: front, middle, rear.

One-way tram, as in Tallinn: one cab, doors on the right. `src/traffic/Trams.ts` knows the lengths.
"""
import manifold3d as m3
import numpy as np
import shapely

from shape import Shop, box, front, mirror_x, outline, side, smax

GAP = .45


class Tram:
    W, H, wb, ride, r = 2.3, 3.45, 4.7, .16, .30

    def __init__(self, part):
        self.part, self.L = part, 7.6 if part == "mid" else 9.2
        self.doors = {"front": (-2.75, 2.1), "mid": (-1.5, 1.7), "rear": (-2.1, 2.3)}[part]

    def nose(self, x, y, z):
        """Distance outside the raked end that looks to -z."""
        up = np.clip(y - 1.15, 0, 9)
        return -self.L / 2 + .07 * x * x + .075 * up ** 1.7 + .05 * np.clip(.75 - y, 0, 9) - z

    def body(self, x, y, z):
        h = self.L / 2
        cab = -1 if self.part == "front" else 1 if self.part == "rear" else 0
        flat = np.abs(z) - h if not cab else -cab * z - h
        ends = flat if not cab else smax(flat, self.nose(x, y, z if cab < 0 else -z), .05)
        slim = .06 * np.clip((-z if cab < 0 else z) - h + 2.2, 0, 9) ** 1.6 if cab else 0
        wide = np.abs(x) - self.W / 2 + .05 * np.clip(y - 1.2, 0, 9) ** 1.3 + slim
        high = smax(y - 3.2 + .05 * x * x, self.ride - y, .05)
        return smax(smax(wide, ends, .16), high, .12)

    def solid(self, step, tol):
        c, s, parts = self, Shop(), []
        h, cab = c.L / 2, {"front": -1, "rear": 1}.get(c.part, 0)
        ext = (-1.24, 1.24, c.ride - .08, 3.34, -h - .1, h + .1)
        step *= 1.7
        vol = s.sample(c.body, ext, step)
        skin = lambda d, m: s.field((lambda x, y, z: c.body(x, y, z) - d), ext, step, m, tol, vol=vol - d)
        # The dark skirt is the same skin below a level cut, so neither shows through the other.
        low = box(6, .9, 30, 0, -.05, 0)
        parts += [skin(0, "paint") - s.tag(low, "paint"), skin(0, "matt") ^ s.tag(low, "matt")]
        proud, sunk = skin(.006, "paint"), skin(-.03, "matt")

        def dress(prism, kind):
            m = s.tag(proud, kind, s.source[proud.original_id()][1])
            parts.append((m ^ prism) - sunk)

        lo, hi = (-h + (1.75 if cab < 0 else .28)), (h - (1.5 if cab > 0 else .28))
        band = shapely.box(lo, 1.02, hi, 2.55)
        doors = shapely.union_all([shapely.box(d - .68, .34, d + .68, 2.55) for d in c.doors])
        posts = lambda at: shapely.union_all([shapely.box(p - .025, 0, p + .025, 4) for p in at])
        left = band.difference(posts(np.arange(lo + 1.5, hi - .5, 1.55)))
        right = band.difference(shapely.buffer(doors, .08, join_style=2)).difference(posts((c.doors[0] + 1.9,)))
        leaves = shapely.union_all([shapely.box(d + a, .44, d + a + .56, 2.47) for d in c.doors for a in (-.60, .04)])
        for g, a, b, kind in ((left, -3, -.5, "cabin"), (right, .5, 3, "cabin"), (leaves, .5, 3, "cabin"), (doors.difference(leaves), .5, 3, "matt")):
            for p in getattr(g, "geoms", [g]):
                if p.area > .02:
                    dress(side(p, a, b), kind)
        # Dark skirt and a dark line under the roof tie the three parts together.
        dress(side(shapely.box(-h + .2, 2.72, h - .2, 2.80), -3, 3), "matt")
        two = lambda p, a, b: front(p, a, b) + front(mirror_x(p), a, b)
        if cab < 0:
            dress(front(outline([(-.98, 1.08, .14), (-.84, 2.62, .12), (.84, 2.62, .12), (.98, 1.08, .14)]), -9, -h + 1.1), "glass")
            dress(side(shapely.Polygon([(-h + .55, 1.12), (-h + 1.05, 2.45), (-h + 1.55, 2.45), (-h + 1.55, 1.12)]), -3, 3), "glass")
            dress(front(shapely.box(-.72, 2.72, .72, 2.96), -9, -h + 1.2), "sign")
            dress(two(outline([(.56, .70, .04), (.54, .86, .05), (.95, .93, .05), (.97, .74, .04)]), -9, -h + .7), "lamp")
            dress(front(shapely.box(-.14, 2.64, .14, 2.69), -9, -h + 1.2), "lamp")
        if cab > 0:
            dress(front(outline([(-.84, 1.30, .1), (-.78, 2.50, .1), (.78, 2.50, .1), (.84, 1.30, .1)]), h - 1.1, 9), "cabin")
            dress(front(shapely.box(-.28, 2.66, .28, 2.88), h - 1.2, 9), "sign")
            dress(two(outline([(.70, .70, .03), (.70, 1.12, .03), (.92, 1.12, .03), (.94, .70, .03)]), h - .7, 9), "tail")
        # Bellows to the neighbours.
        for e in ((1,) if cab < 0 else (-1,) if cab > 0 else ()):
            for k in range(4):
                parts.append(s.tag(box(2.02 if k % 2 else 1.92, 2.5, GAP / 4 + .004, 0, 1.68, e * (h + GAP / 8 + k * GAP / 4)), "matt"))
        # Wheels show only as dark discs low in the skirt.
        if cab:
            for a in (-h + 2.3, h - 2.3):
                for sx in (-1, 1):
                    for dz in (-.85, .85):
                        parts.append(s.tag(m3.Manifold.cylinder(.12, c.r, c.r, 14 if step > .1 else 24, True).rotate([0, 90, 0]).translate([sx * .86, c.r, a + dz]), "rim"))
        # Boxes on the roof; the middle one carries the pantograph up to the wire at 5.6 m.
        if c.part == "mid":
            parts.append(s.tag(box(1.5, .26, 2.0, 0, 3.27, 2.2), "matt"))
            arm = lambda y0, z0, y1, z1, x, t: m3.Manifold.cylinder(float(np.hypot(y1 - y0, z1 - z0)), t, t, 6).rotate([-float(np.degrees(np.arctan2(y1 - y0, z1 - z0))), 0, 0]).translate([x, y0, z0])
            parts.append(s.tag(box(1.1, .10, 1.2, 0, 3.24, -1.0), "matt"))
            parts.append(s.tag(arm(3.28, -.6, 4.35, .75, 0, .045), "matt"))
            for x in (-.28, .28):
                parts.append(s.tag(arm(4.35, .75, 5.48, -.55, x, .025), "matt"))
            for z in (-.72, -.42):
                parts.append(s.tag(box(1.55, .045, .05, 0, 5.53, z), "matt"))
        else:
            parts.append(s.tag(box(1.5, .26, 3.0, 0, 3.27, -.6 * cab + .5), "matt"))

        def drift(x, y, z):
            t = .07 + .02 * np.sin(2.1 * x + 1.3) * np.cos(1.7 * z) + .012 * np.sin(5 * z + 4 * x)
            return np.maximum(np.maximum(c.body(x * 1.03, y - t, z * 1.004), -.02 - c.body(x, y, z)), 3.05 - y)
        parts.append(s.field(drift, ext[:2] + (2.9, 3.4) + ext[4:], step, "snow", tol * 1.6) - skin(-.004, "snow"))
        return s, parts
