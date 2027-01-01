"""A 12 m low-floor town bus of no maker, for fleet.py."""
import manifold3d as m3
import numpy as np
import shapely

from shape import Shop, box, front, mirror_x, outline, side, smax, union

DOORS = (-4.72, -.25, 3.55)   # middles along the bus, right side only


class Bus:
    L, W, H, wb, ride, r, belt = 12.0, 2.55, 3.05, 5.9, .30, .48, 1.12
    f, b = -6.0, 6.0

    def body(self, x, y, z):
        q = x * x
        ends = smax(-6.0 + .05 * q + .09 * np.clip(y - 1.1, 0, 9) ** 1.5 - z, z - 6.0 + .03 * q, .05)
        wide = np.abs(x) - 1.275 + .035 * np.clip(y - 1.1, 0, 9)
        high = smax(y - 3.0 + .045 * q, self.ride - y, .05)
        return smax(smax(wide, ends, .22), high, .12)

    def solid(self, step, tol):
        c, s, parts = self, Shop(), []
        ext = (-1.36, 1.36, c.ride - .08, 3.14, -6.1, 6.1)
        step *= 1.9
        vol = s.sample(c.body, ext, step)
        skin = lambda d, m: s.field((lambda x, y, z: c.body(x, y, z) - d), ext, step, m, tol, vol=vol - d)
        ax, h = (-c.wb / 2, c.wb / 2), c.W / 2
        wells = union([m3.Manifold.cylinder(.42, c.r + .07, c.r + .07, 24).rotate([0, 90, 0]).translate([sx, c.r, a])
                       for a in ax for sx in (h - .38, -h - .04)])
        parts.append(skin(0, "paint") - s.tag(wells, "matt"))
        proud, sunk = skin(.006, "paint"), skin(-.03, "matt")

        def dress(prism, kind):
            m = s.tag(proud, kind, s.source[proud.original_id()][1])
            parts.append((m ^ prism) - sunk - s.tag(wells, "matt"))

        band = shapely.box(-5.55, 1.16, 5.5, 2.50)
        doors = shapely.union_all([shapely.box(d - .62, .40, d + .62, 2.50) for d in DOORS])
        posts = lambda at: shapely.union_all([shapely.box(p - .03, 0, p + .03, 4) for p in at])
        left = band.difference(posts(np.arange(-4.3, 5.4, 1.42)))
        right = band.difference(shapely.buffer(doors, .09, join_style=2)).difference(posts((-3.3, -1.85, 1.75, 4.9)))
        # A door is two leaves with a dark frame.
        leaves = shapely.union_all([shapely.box(d + a, .50, d + a + .50, 2.42) for d in DOORS for a in (-.55, .05)])
        for g, lo, hi, kind in ((left, -3, -.6, "cabin"), (right, .6, 3, "cabin"), (leaves, .6, 3, "cabin"), (doors.difference(leaves), .6, 3, "matt")):
            for p in getattr(g, "geoms", [g]):
                if p.area > .01:
                    dress(side(p, lo, hi), kind)
        two = lambda p, a, b: front(p, a, b) + front(mirror_x(p), a, b)
        dress(front(outline([(-1.13, 1.00, .12), (-1.08, 2.52, .10), (1.08, 2.52, .10), (1.13, 1.00, .12)]), -7, -5.5), "glass")
        dress(front(shapely.box(-.85, 2.60, .85, 2.83), -7, -5.2), "sign")
        dress(side(shapely.box(-3.9, 2.56, -2.9, 2.74), .6, 3), "sign")
        dress(front(shapely.box(-.95, 1.55, .95, 2.45), 5.5, 7), "cabin")
        dress(front(shapely.box(-.30, 2.56, .30, 2.76), 5.5, 7), "sign")
        dress(front(shapely.box(-.80, .62, .80, 1.20), 5.5, 7), "matt")
        dress(two(outline([(.72, .62, .05), (.70, .84, .06), (1.14, .88, .06), (1.16, .64, .05)]), -7, -5.3), "lamp")
        dress(two(outline([(.98, .70, .02), (.98, 1.36, .02), (1.18, 1.36, .02), (1.18, .70, .02)]), 5.4, 7), "tail")
        dress(front(shapely.box(-.27, .42, .27, .54), -7, -5.4), "plate")
        dress(front(shapely.box(-.27, 1.28, .27, 1.40), 5.4, 7), "plate")
        dress(side(shapely.box(-5.8, 0, 5.8, .36), -3, 3), "matt")
        far = step > .1
        for sx in (-1, 1):
            arm = box(.12, .34, .16, sx * (h + .12), 2.20, -5.95) + box(.20, .05, .05, sx * (h + .0), 2.40, -5.93)
            parts.append(s.tag(arm, "matt"))
            for a in ax:
                seg = 14 if far else 28
                at = lambda m: m.rotate([0, 90 * sx, 0]).translate([sx * (h - .18), c.r, a])
                parts.append(s.tag(at(m3.Manifold.cylinder(.28, c.r, c.r, seg, True) - m3.Manifold.cylinder(.2, c.r * .62, c.r * .62, seg).translate([0, 0, .10])), "tyre", crease=40))
                # Front rims bulge, rear rims are dished.
                hub = m3.Manifold.cylinder(.05, c.r * .30, c.r * .24, seg).translate([0, 0, .10 if a < 0 else .05])
                parts.append(s.tag(at(m3.Manifold.cylinder(.02, c.r * .63, c.r * .63, seg).translate([0, 0, .105 if a < 0 else .07]) + hub), "rim"))
        # Roof: a long box for the heating, then snow over it all.
        pod = box(1.7, .22, 3.2, 0, 3.05, -1.6)
        parts.append(s.tag(pod, "paint"))

        def drift(x, y, z):
            t = .09 + .02 * np.sin(2.1 * x + 1.3) * np.cos(1.7 * z) + .012 * np.sin(5 * z + 4 * x)
            lift = np.maximum(c.body(x * 1.03, y - t, z * 1.004), -.02 - c.body(x, y, z))
            return np.maximum(lift, 2.8 - y)
        parts.append(s.field(drift, ext[:2] + (2.7, 3.25) + ext[4:], step, "snow", tol * 1.6) - skin(-.004, "snow") - s.tag(pod, "snow"))
        return s, parts
