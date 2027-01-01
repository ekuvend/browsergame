"""BMW 3 Series saloon, E36 generation (1990-1998), built from its published sizes.

4433 x 1698 x 1393 mm, wheelbase 2700. No maker's badges: those are trade marks.
Own work, not traced from any model.
"""
import numpy as np
import shapely

from shape import (Shop, box, curve, front, grow, mirror_x, outline, poly_sdf, ring, side, smax, smin, table, top, union)
import manifold3d as m3

F, R = -1.35, 1.35           # axles
WHEEL, ARCH, HUB = 0.314, 0.352, 0.316
TRACK = 0.708                # half

TUB = outline([
    (-2.055, .185, .03), (-2.105, .27, .04), (-2.122, .36, .05), (-2.122, .505, .012), (-2.078, .526, .01),
    (-2.020, .678, .02), (-1.985, .712, .05), (-1.68, .786, .35), (-1.20, .868, .3), (-.76, .922, .2),
    (.2, .935, .3), (1.0, .955, .3), (1.62, .985, .2), (2.05, .992, .2), (2.232, .982, .025), (2.258, .93, .03),
    (2.268, .612, .008), (2.300, .598, .012), (2.318, .50, .06), (2.312, .36, .05), (2.24, .235, .05), (1.75, .20, .1), (1.0, .185, .1), (-1.0, .185, .1)])
CABIN = outline([(-.90, .70), (-.77, .905, .02), (-.045, 1.338, .13), (.40, 1.394, .5), (.90, 1.380, .3), (1.10, 1.326, .13),
                 (1.575, .985, .03), (1.66, .70)])
PLAN = outline([(0, -2.16), (.40, -2.16, .32), (.755, -2.045, .30), (.862, -1.36, .5), (.866, .4, .5), (.858, 1.5, .5), (.80, 2.30, .24), (.45, 2.36, .25), (0, 2.36)])
PLAN = np.vstack([PLAN, mirror_x(PLAN)[1:-1]])

tub_side, cabin_side, plan = table(TUB), table(CABIN), table(PLAN)
width = curve((.18, .772), (.26, .800), (.38, .822), (.50, .836), (.62, .845), (.74, .8465), (.815, .842), (.86, .828), (.90, .806), (.95, .772), (1.0, .72))
glass_width = curve((.80, .800), (.90, .764), (1.0, .732), (1.12, .690), (1.24, .641), (1.32, .604), (1.40, .56))
taper = curve((-2.1, .945), (-1.6, .982), (-1.0, .998), (0, 1), (1.0, 1), (1.7, .985), (2.3, .945))


def body(x, y, z):
    ax = np.abs(x)
    q = x * x
    ends = np.where(z < 0, -.13 * q * np.clip((-z - .9) / 1.1, 0, 1), .09 * q * np.clip((z - 1.0) / 1.2, 0, 1))
    # Two folds run from the kidneys to the windscreen corners.
    fold = .20 + .36 * np.clip((z + 2.0) / 1.2, 0, 1)
    dome = .011 * np.clip((fold - ax) / .035 + .5, 0, 1) * np.clip((-.72 - z) / .1, 0, 1) * np.clip((y - .69) / .03, 0, 1)
    s = tub_side(z + ends, y - dome + .055 * q * np.clip((y - .6) / .3, 0, 1))
    arch = sum(np.exp(-((np.hypot(z - c, y - HUB) - ARCH - .012) / .022) ** 2) for c in (F, R)) * (y > .2)
    crease = .006 * np.exp(-((y - .800) / .018) ** 2) - .004 * np.exp(-((y - .69) / .06) ** 2)
    w = ax - (width(y) * taper(z) + .009 * arch + crease)
    tub = smax(smax(s, w * .97, .075), plan(x, z), .05)
    zc = z - np.where(z < .4, .17 * q, -.13 * q)
    c = cabin_side(zc, y + .075 * q)
    cw = (ax - glass_width(y) * (1 - .022 * (z - .3) ** 2)) * .92
    return smin(tub, smax(c, cw, .085), .018)


# Side view outlines (z, y)
GLASS_F = outline([(-.495, .948, .02), (.045, 1.268, .06), (.22, 1.292, .1), (.405, 1.298, .01), (.405, .962, .01)])
GLASS_R = outline([(.482, .964, .01), (.482, 1.298, .01), (.78, 1.290, .1), (.985, 1.258, .07), (1.232, 1.078, .035), (1.222, 1.030, .03), (1.120, .976, .03)])
DLO = shapely.union_all([grow(GLASS_F, .02), grow(GLASS_R, .02), shapely.box(.39, .945, .50, 1.316)])
DOOR_F = outline([(-.615, .262, .04), (-.640, .62, .1), (-.605, .925, .05), (.02, 1.315, .1), (.20, 1.338, .1), (.444, 1.342, .01), (.444, .262, .03)])
DOOR_R = outline([(.444, .262, .03), (.444, 1.342, .01), (.80, 1.334, .1), (1.00, 1.294, .08), (1.262, 1.085, .06), (1.200, .93, .08), (1.150, .74, .12), (.985, .55, .16), (.935, .262, .04)])
# Front view outlines (x, y), right half
LAMP = outline([(.212, .545, .014), (.212, .676, .014), (.622, .668, .014), (.640, .541, .014)])
BLINK = outline([(.650, .541, .008), (.632, .667, .008), (.90, .646, .01), (.90, .562, .01)])
KIDNEY = outline([(.009, .552, .022), (.009, .672, .026), (.158, .678, .034), (.186, .625, .05), (.158, .552, .034)])
TAIL = outline([(.472, .712, .014), (.472, .902, .018), (.90, .886, .01), (.90, .700, .01)])
SCREEN = outline([(-.665, .945, .05), (-.545, 1.292, .06), (.545, 1.292, .06), (.665, .945, .05)])
BACKLIGHT = outline([(-.640, 1.020, .06), (-.535, 1.282, .06), (.535, 1.282, .06), (.640, 1.020, .06)])


BOWLS = ((.318, .058), (.520, .060))       # twin lamps: x, radius


def nose_at(x, y):
    """z of the front skin at a point of the front view."""
    z = np.linspace(-2.2, -1.4, 1600)
    return z[np.argmax(body(np.full_like(z, x), np.full_like(z, y), z) < 0)]


def both(f):
    a = f()
    return a + a.mirror([1, 0, 0])


def build(step=.012):
    s = Shop()
    ext = (-.93, .93, .15, 1.43, -2.2, 2.4)
    vol = s.sample(body, ext, step)
    made = {}

    def skin(d, m, _=None):
        """The body grown by d. Kept, since the same depth is used often."""
        if d not in made:
            made[d] = s.field((lambda x, y, z: body(x, y, z) - d) if d else body, ext, step, m, vol=vol - d)
        return s.tag(made[d], m, s.source[made[d].original_id()][1])
    shell = skin(0, "paint")
    out8 = skin(.008, "trim")                         # rub strips and seals stand proud
    hollow = s.field(lambda x, y, z: smax(smax(body(x, y, z) + .035, .34 - y, .04), np.maximum(-.66 - z, z - 1.50), .04), ext, step * 2, "interior")

    cut = []
    # Panel gaps, 5 mm wide and 12 mm deep
    deep = skin(-.012, "gap")
    gaps = [both(lambda: side(ring(p, .0055), .3, 1)) for p in (DOOR_F, DOOR_R)]
    hood = outline([(-.60, -2.3), (-.715, -1.75, .1), (-.752, -.80, .05), (-.5, -.735, .2), (0, -.715, .3), (.5, -.735, .2), (.752, -.80, .05), (.715, -1.75, .1), (.60, -2.3)])
    gaps.append(top(ring(hood, .006), .70, 1.0))
    boot = outline([(-.655, 1.655, .06), (.655, 1.655, .06), (.655, 2.5), (-.655, 2.5)])
    gaps.append(top(ring(boot, .006), .915, 1.05))
    gaps.append(front(ring(outline([(-.462, .605), (-.462, .915), (.462, .915), (.462, .605)]), .006), 2.1, 2.4))
    gaps.append(box(1.9, .006, .75, 0, .526, -1.95) + box(1.9, .006, .75, 0, .604, 2.10))
    fuel = outline([(1.44, .72, .03), (1.44, .86, .03), (1.60, .86, .03), (1.60, .72, .03)])
    gaps.append(side(ring(fuel, .004), .5, 1))
    gap = s.tag(union(gaps), "gap") - deep
    cut.append(gap)

    # Wheel wells
    wells = [m3.Manifold.cylinder(.46, ARCH, ARCH, 56).rotate([0, 90, 0]).translate([.50, HUB, c]) for c in (F, R)]
    wells = s.tag(union(wells + [w.mirror([1, 0, 0]) for w in wells]), "gap")
    cut.append(wells)

    # Windows go right through; the glass keeps only its outer face
    side_glass = both(lambda: side(GLASS_F, .4, 1) + side(GLASS_R, .4, 1))
    screens = front(SCREEN, -1.0, .15) + front(BACKLIGHT, .95, 1.8)
    panes = side_glass + screens
    seal = (both(lambda: side(DLO, .4, 1)) + front(grow(SCREEN, .016), -1.0, .12) + front(grow(BACKLIGHT, .016), .98, 1.8))
    inner = skin(-.006, "glass")
    glass = inner ^ panes
    seals = (skin(.0025, "trim") ^ seal) - panes - skin(-.03, "gap", step * 1.4)

    # Lamps
    lampz = -1.72
    pocket = skin(-.05, "gap", step * 1.4)
    lamps = both(lambda: front(LAMP, -2.3, lampz))
    blinkers = both(lambda: front(BLINK, -2.3, -1.80))
    kidneys = both(lambda: front(KIDNEY, -2.3, -1.9))
    tails = both(lambda: front(TAIL, 2.10, 2.5))
    intake = front(outline([(-.40, .235, .03), (-.43, .345, .02), (.43, .345, .02), (.40, .235, .03)]), -2.3, -1.95)
    fogs = both(lambda: front(outline([(.52, .265, .02), (.52, .355, .02), (.72, .355, .02), (.70, .265, .02)]), -2.3, -1.7))
    plate_bay = front(outline([(-.285, .690, .015), (-.285, .835, .015), (.285, .835, .015), (.285, .690, .015)]), 2.1, 2.5)
    holes = kidneys + intake + fogs
    gaps_nose = box(1.26, .005, .6, 0, .6985, -1.95)
    cut += [s.tag(gaps_nose, "gap") - deep, s.tag(lamps, "housing") - skin(-.075, "housing", step * 1.4), s.tag(holes, "gap") - pocket, s.tag(blinkers + tails, "gap") - skin(-.02, "gap", step * 1.4), s.tag(plate_bay, "paint") - skin(-.014, "paint")]

    shell = shell - hollow - union(cut) - s.tag(panes, "trim") - (s.tag(seal, "trim") - skin(-.03, "gap", step * 1.4))
    # The floor of the car is not painted
    under = m3.Manifold.cube([3, .042, 5], True).translate([0, .182, 0])
    shell = (shell - s.tag(under, "gap")).simplify(7e-4)

    parts = [shell, seals]
    clear = skin(-.002, "lens")
    parts += [clear ^ lamps, skin(-.002, "amber") ^ blinkers]
    red, white = both(lambda: front(outline([(.40, .5), (.40, .822), (1, .812), (1, .5)]), 2.0, 2.5)), both(lambda: front(shapely.box(.475, .828, .612, .95), 2.0, 2.5))
    amber = both(lambda: front(shapely.box(.618, .826, 1, .95), 2.0, 2.5))
    tl = lambda m, r: (skin(-.002, m) ^ tails ^ r) - skin(-.018, "gap", step * 1.4)
    parts += [tl("tail", red), tl("reverse", white), tl("amber", amber)]

    # Rub strip round the whole car, off the arches
    band = shapely.box(-3, .452, 3, .500)
    strip = side(band, -1, 1) - box(3, .3, .92, 0, .5, F) - box(3, .3, .92, 0, .5, R)
    parts.append((out8 ^ strip) - skin(-.01, "gap", step * 1.4))
    sill = side(outline([(-.99, .19), (-.99, .235), (.99, .235), (.99, .19)]), -1, 1)
    parts.append((skin(.006, "trim") ^ sill) - skin(-.01, "gap", step * 1.4))

    # Kidneys: chrome frame and black slats
    frame = both(lambda: front(ring(KIDNEY, .009), -2.3, -1.9))
    parts.append((skin(.005, "chrome") ^ frame) - skin(-.03, "gap", step * 1.4))
    slats = union([box(.006, .14, .02, sx * (.03 + .0165 * i), .62, -2.045) for i in range(10) for sx in (-1, 1)])
    parts.append(s.tag(slats ^ both(lambda: front(KIDNEY, -2.3, -1.9)), "trim"))
    mesh = union([box(.86, .008, .02, 0, .25 + .02 * i, -2.06) for i in range(5)])
    parts.append(s.tag(mesh ^ intake, "trim"))
    # Twin round lamps: a deep bright bowl each, with a bulb cap in the middle
    bowl = lambda r: m3.CrossSection.even_odd(np.array([(.001, .052), (r * .5, .046), (r * .82, .030), (r, .004), (r + .005, .0), (r + .007, .006), (r + .007, .058), (.001, .058)])).revolve(40)
    for x, r in BOWLS:
        z = nose_at(x + r * .5, .608) + .016
        for sx in (-1, 1):
            put = lambda m: m.translate([sx * x, .608, z])
            parts.append(s.tag(put(bowl(r)), "headlight", crease=50))
            parts.append(s.tag(put(m3.Manifold.sphere(.017, 20).scale([1, 1, .7]).translate([0, 0, .030])), "bulb", crease=60))
            parts.append(s.tag(put(m3.Manifold.cylinder(.006, r + .012, r + .012, 40).translate([0, 0, .001]) - m3.Manifold.cylinder(.03, r + .004, r + .004, 40).translate([0, 0, -.01])), "chrome2"))
    parts.append(s.tag(union([m3.Manifold.cylinder(.03, .036, .036, 24).translate([sx * .615, .31, -2.045]) for sx in (-1, 1)]), "lens"))

    # Mirrors, handles, aerial, exhaust, plates
    def mirror(x, y, z):
        u, v, w = (x - .865) / .095, (y - .985) / .062, (z + .455) / .055
        shell_ = (np.power(np.abs(u) ** 3 + np.abs(v) ** 3 + np.abs(w) ** 2.6 + 1e-9, 1 / 3) - 1) * .06
        return np.maximum(shell_, z + .425)
    mir = s.field(mirror, (.74, .98, .9, 1.07, -.54, -.40), .006, "paint")
    face = s.tag(box(.155, .092, .004, .865, .985, -.4235), "chrome")
    foot = s.tag(box(.09, .03, .05, .765, .955, -.47), "trim")
    parts += [p for a in (mir, face, foot) for p in (a, _mirrored(s, a))]
    grip = both(lambda: side(outline([(.215, .800, .01), (.215, .828, .01), (.395, .832, .01), (.395, .804, .01)]), .5, 1) + side(outline([(.905, .812, .01), (.905, .840, .01), (1.085, .844, .01), (1.085, .816, .01)]), .5, 1))
    parts.append((skin(.012, "trim") ^ grip) - skin(-.01, "gap", step * 1.4))
    # The wipers move, so the game draws them.
    # Bar of the fixed quarter light in the rear door
    bar = both(lambda: side(outline([(.985, .96), (.985, 1.30), (1.005, 1.30), (1.005, .96)]) , .4, 1) ^ side(GLASS_R, .4, 1))
    parts.append((skin(.001, "trim") ^ bar) - skin(-.02, "gap", step * 1.4))
    parts.append(s.tag(m3.Manifold.cylinder(.16, .022, .022, 20).translate([-.46, .232, 2.115]) - m3.Manifold.cylinder(.3, .018, .018, 20).translate([-.46, .232, 2.14]), "chrome"))
    parts.append(s.tag(box(.52, .112, .008, 0, .762, 2.262) + box(.52, .112, .012, 0, .415, -2.128), "plate"))
    lip = (skin(.006, "chrome2") ^ front(shapely.box(-.44, .855, .44, .885), 2.1, 2.4)) - skin(-.01, "gap", step * 1.4)
    parts.append(lip)
    return s, parts, (inner ^ panes), [cabin_parts(s)]


def _mirrored(s, a):
    mat, f, c = s.source[a.original_id()]
    return s.tag(a.mirror([1, 0, 0]), mat, None if f is None else (lambda x, y, z: f(-x, y, z)), c)


def rounded(cx, cy, cz, hx, hy, hz, r, tilt=0.0):
    ct, st = np.cos(tilt), np.sin(tilt)

    def f(x, y, z):
        y, z = y - cy, z - cz
        y, z = y * ct + z * st, z * ct - y * st
        qx, qy, qz = np.abs(x - cx) - hx + r, np.abs(y) - hy + r, np.abs(z) - hz + r
        return np.sqrt(np.maximum(qx, 0) ** 2 + np.maximum(qy, 0) ** 2 + np.maximum(qz, 0) ** 2) + np.minimum(np.maximum(np.maximum(qx, qy), qz), 0) - r
    return f


def cabin_parts(s):
    def seat(x0):
        b = [rounded(x0, .50, .28, .255, .085, .26, .07, .12), rounded(x0, .80, .60, .245, .33, .075, .07, -.30), rounded(x0, 1.16, .725, .13, .085, .05, .045, -.2)]
        return lambda x, y, z: smin(smin(b[0](x, y, z), b[1](x, y, z), .05), b[2](x, y, z), .01)
    out = []
    for x0 in (-.36, .36):
        out.append(s.field(seat(x0), (x0 - .3, x0 + .3, .38, 1.28, 0, .85), .022, "seat", 1.5e-3))
    bench = lambda x, y, z: smin(rounded(0, .52, 1.08, .62, .09, .26, .07, .1)(x, y, z), rounded(0, .80, 1.34, .62, .27, .08, .07, -.35)(x, y, z), .04)
    out.append(s.field(bench, (-.65, .65, .4, 1.1, .75, 1.6), .025, "seat", 1.5e-3))
    # Soft-edged mouldings: a top pad, a hood over the dials, a lower roll with the
    # glove box, and a centre stack that leans to the driver.
    pad = [rounded(0, .865, -.50, .705, .062, .225, .05, .05), rounded(0, .735, -.50, .70, .125, .185, .05), rounded(-.36, .922, -.335, .205, .068, .088, .028)]
    lean = np.radians(8)

    def dash(x, y, z):
        d = smin(pad[0](x, y, z), pad[1](x, y, z), .018)
        # A step under the top pad runs the whole width; the glove box has a thin seam.
        d = smax(d, -rounded(.43, .815, -.300, .262, .010, .030, .006)(x, y, z), .006)
        lid = np.maximum(np.abs(x - .44) - .215, np.abs(y - .705) - .070)
        d = smax(d, -np.maximum(np.abs(lid) - .0035, np.abs(z + .310) - .012), .003)
        d = smin(d, pad[2](x, y, z), .025)
        return smax(d, -rounded(-.36, .918, -.245, .172, .054, .046, .006)(x, y, z), .004)  # the dials sit in here

    def stack(x, y, z):
        u, w = x * np.cos(lean) - z * np.sin(lean), x * np.sin(lean) + z * np.cos(lean)
        d = rounded(.065, .745, -.325, .140, .190, .062, .022)(u, y, w)
        return smin(d, rounded(0, .46, .10, .105, .12, .56, .05)(x, y, z), .05)
    out.append(s.field(dash, (-.71, .71, .58, 1.0, -.74, -.24), .012, "interior", 6e-4))
    out.append(s.field(stack, (-.2, .24, .32, .95, -.47, .68), .012, "interior", 6e-4))
    holes_ = union([box(.10, .045, .01, sx + dx, .865, -.262) for sx, dx in ((.02, -.056), (.02, .056))] + [box(.115, .05, .012, sx * .60, .845, -.268) for sx in (-1, 1)])
    out.append(s.tag(holes_, "gap"))
    out.append(s.tag(union([box(.095, .004, .014, .02 + dx, .853 + .012 * i, -.260) for i in range(3) for dx in (-.056, .056)]), "trim"))
    out.append(s.tag(box(.19, .055, .012, .02, .785, -.262), "gap"))
    out.append(s.tag(union([m3.Manifold.cylinder(.014, .011, .010, 16).translate([.02 + dx, .785, -.262]) for dx in (-.08, .08)] + [m3.Manifold.cylinder(.014, .019, .017, 20).translate([.02 + dx, .705, -.262]) for dx in (-.075, 0, .075)]), "chrome2"))
    # Long coupe doors: a soft panel, an arm rest with a pocket under it.
    for k in (-1, 1):
        panel = [rounded(k * .735, .62, .10, .020, .285, .74, .016), rounded(k * .700, .665, .05, .040, .032, .36, .026, -.10), rounded(k * .708, .43, .05, .028, .060, .40, .020)]
        out.append(s.field(lambda x, y, z, q=panel: smin(smin(q[0](x, y, z), q[1](x, y, z), .03), q[2](x, y, z), .012),
                           (*sorted((k * .655, k * .76)), .32, .92, -.65, .86), .014, "interior", 6e-4))
        out.append(s.tag(box(.008, .022, .085, k * .712, .775, -.18), "chrome2"))
    out.append(s.tag(m3.Manifold.cylinder(.11, .012, .009, 10).rotate([-90, 0, 0]).translate([0, .55, -.05]) + m3.Manifold.sphere(.026, 14).translate([0, .67, -.05]), "interior", crease=60))
    return union(out)


def steering_wheel(s):
    """Around the origin, axis z."""
    prof = m3.CrossSection.circle(.0155, 12).translate([.182, 0])
    w = prof.revolve(40)
    w += m3.Manifold.cylinder(.05, .075, .065, 24).translate([0, 0, -.045])
    for a in (0, 90, 180, 270):
        w += box(.115, .034, .016, .125, 0, -.012).rotate([0, 0, a + 0])
    return s.tag(w, "interior", crease=60)


def wheel(s, steel=False):
    """Outer face to +x, axis through the origin."""
    W = .205 / 2
    tyre = np.array([(.196, -W + .012), (.205, -W + .002), (.25, -W - .004), (.285, -W + .002), (.303, -W + .014), (.3125, -W + .032), (.314, 0),
                     (.3125, W - .032), (.303, W - .014), (.285, W - .002), (.25, W + .004), (.205, W - .002), (.196, W - .012)])
    t = m3.CrossSection.even_odd(tyre).revolve(64)
    for off in (-.052, -.018, .018, .052):        # rain grooves
        t -= m3.CrossSection.even_odd(np.array([(.306, off - .004), (.306, off + .004), (.33, off + .004), (.33, off - .004)])[::-1]).revolve(64)
    blocks = [box(.016, .0045, .040, .313, 0, sz * .078).rotate([0, 0, a]) for a in np.arange(0, 360, 6) for sz in (-1, 1)]
    t -= union(blocks)
    barrel = np.array([(.176, -W + .02), (.200, -W + .008), (.200, W - .008), (.193, W - .004), (.184, W - .012), (.180, W - .05), (.176, W - .06)])
    rim = m3.CrossSection.even_odd(barrel).revolve(56)
    hub = m3.CrossSection.even_odd(np.array([(0, .02), (.062, .02), (.066, .055), (.055, .066), (0, .070)])).revolve(40)
    spokes = []
    if steel:
        dish = m3.CrossSection.even_odd(np.array([(0, .030), (.09, .030), (.14, .055), (.183, .035), (.183, .045), (.14, .068), (.09, .046), (.05, .060), (0, .062)])).revolve(48)
        for a in range(0, 360, 30):
            dish -= m3.Manifold.cylinder(.2, .013, .013, 14).translate([.155, 0, 0]).rotate([0, 0, a])
        rim += dish
    else:
        p = outline([(.045, -.026), (.045, .026), (.12, .0165, .05), (.186, .024), (.186, -.024), (.12, -.0165, .05)])
        for a in np.arange(0, 360, 360 / 7):
            sp = m3.CrossSection.even_odd(p).extrude(.022).translate([0, 0, .052]).warp_batch(lambda v: v + np.column_stack([np.zeros((len(v), 2)), .022 * np.clip((v[:, 0] - .05) / .13, 0, 1) ** 2]))
            spokes.append(sp.rotate([0, 0, a]))
        rim = rim + hub + union(spokes)
        rim -= union([m3.Manifold.cylinder(.03, .009, .009, 12).translate([.043, 0, .056]).rotate([0, 0, a]) for a in range(0, 360, 72)])
    disc = m3.Manifold.cylinder(.022, .143, .143, 40).translate([0, 0, -.02]) + m3.Manifold.cylinder(.08, .075, .075, 24).translate([0, 0, -.06])
    turn = lambda m: m.rotate([0, 90, 0])
    return [s.tag(turn(t), "tyre", crease=40), s.tag(turn(rim), "steel" if steel else "rim", crease=40), s.tag(turn(disc), "disc")]


def snow(s):
    """What the owner did not brush off: roof, bonnet, boot and the ledge of the windscreen."""
    rng = np.random.default_rng(36)
    ph = rng.uniform(0, 6.28, (14, 1))
    k = rng.normal(0, 1, (14, 2)) * np.linspace(2, 16, 14)[:, None]

    def lumps(x, z):
        return sum(np.sin(k[i, 0] * x + k[i, 1] * z + ph[i]) / (1 + i * .5) for i in range(14)) / 3.2
    # The bonnet is bare: the engine melts it.
    zones = [
        (outline([(-.47, .16, .15), (-.44, .98, .2), (.47, 1.0, .2), (.42, .20, .15)]), .040, 1.2, 1.5),
        (outline([(-.56, 1.70, .1), (-.50, 2.06, .1), (.10, 1.98, .1), (.55, 2.10, .1), (.58, 1.70, .1)]), .026, .9, 1.1),
    ]
    out = []
    for poly, h, y0, y1 in zones:
        edge = poly_sdf(poly)

        def f(x, y, z, edge=edge, h=h, y0=y0):
            e = edge(x, z) + .035 * lumps(x * 1.3, z * 1.3)
            t = h * np.sqrt(np.clip(-e / .09, 0, 1)) * (.8 + .35 * lumps(x, z))
            return np.maximum(np.maximum(body(x, y, z) - np.where(e < 0, t, -.02), y0 - y), e - .03)
        a = poly.min(0) - .05, poly.max(0) + .05
        out.append(s.field(f, (a[0][0], a[1][0], y0, y1, a[0][1], a[1][1]), .015, "snow", 1.2e-3) - s.field(lambda x, y, z: body(x, y, z) + .004, (-.93, .93, .15, 1.43, -2.2, 2.4), .02, "snow"))
    return union(out)
