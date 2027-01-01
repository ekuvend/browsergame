"""Cabin of an E36, left-hand drive: dash, stack, tunnel, seats, doors.

Shapes follow photographs of real cars, by eye: the arched hood over the dials,
the stack that turns to the driver, sports seats with cross ribs and a loose
thigh pad, the three-spoke wheel. Sizes are fitted to our own shell. No badges.
"""
import manifold3d as m3
import numpy as np

from shape import box, curve, front, outline, ring, smax, smin, table, top, union

DRIVER = -.36
WHEEL_AT = (DRIVER, .86, -.165)


class Frame:
    """A face to mount things on: x right, y up, z out of it. Angles in degrees."""

    def __init__(self, at, yaw=0.0, lean=0.0):
        a, b = np.radians(yaw), np.radians(-lean)
        ry = np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])
        rx = np.array([[1, 0, 0], [0, np.cos(b), -np.sin(b)], [0, np.sin(b), np.cos(b)]])
        self.m, self.at, self.yaw, self.lean = ry @ rx, np.array(at, float), a, b

    def put(self, solid, x=0.0, y=0.0, z=0.0):
        return solid.translate([x, y, z]).transform(np.column_stack([self.m, self.at]))

    def field(self, f):
        """A field given in the frame, for points of the car."""
        def g(x, y, z):
            p = np.stack([np.asarray(x) - self.at[0], np.asarray(y) - self.at[1], np.asarray(z) - self.at[2]])
            return f(*np.tensordot(self.m.T, p, 1))
        return g

    def point(self, x, y, z):
        return self.m @ np.array([x, y, z]) + self.at

    def node(self, x=0.0, y=0.0, z=0.0):
        """Position and quaternion for the glTF scene."""
        sy, cy, sx, cx = np.sin(self.yaw / 2), np.cos(self.yaw / 2), np.sin(self.lean / 2), np.cos(self.lean / 2)
        return {"translation": self.point(x, y, z).tolist(), "rotation": [cy * sx, sy * cx, -sy * sx, cy * cx]}


STACK = Frame((.006, .765, -.232), -9, 17)
POD = Frame((-.637, .838, -.262), 11, 10)
DIALS = Frame((DRIVER, .893, -.306), 0, 10)
FACIA = (0.0, -.036, .196, .232)          # x, y, width, height on the stack
SHIFT = Frame((0, .541, -.035))


def rbox(cx, cy, cz, hx, hy, hz, r):
    def f(x, y, z):
        q = np.abs(x - cx) - hx + r, np.abs(y - cy) - hy + r, np.abs(z - cz) - hz + r
        return np.sqrt(sum(np.maximum(k, 0) ** 2 for k in q)) + np.minimum(np.maximum(np.maximum(q[0], q[1]), q[2]), 0) - r
    return f


def capsule(a, b, ra, rb=None):
    a, b = np.array(a, float), np.array(b, float)
    rb = ra if rb is None else rb
    d = b - a

    def f(x, y, z):
        px, py, pz = x - a[0], y - a[1], z - a[2]
        t = np.clip((px * d[0] + py * d[1] + pz * d[2]) / (d @ d), 0, 1)
        return np.sqrt((px - t * d[0]) ** 2 + (py - t * d[1]) ** 2 + (pz - t * d[2]) ** 2) - ra - (rb - ra) * t
    return f


def plate(w, h, d, r=.003, edge=.0012):
    """A key: rounded corners, softened rim. Its back lies on z = 0."""
    o = lambda g: m3.CrossSection.square([w - 2 * r - 2 * g, h - 2 * r - 2 * g], True).offset(r, m3.JoinType.Round, 2, 20)
    return o(0).extrude(d - edge) + m3.Manifold.hull(o(0).extrude(1e-4).translate([0, 0, d - edge - 1e-4]) + o(edge).extrude(1e-4).translate([0, 0, d - 1e-4]))


def knob(r, h, n=36, taper=.88, grip=0):
    k = m3.Manifold.cylinder(h, r, r * taper, n) ^ m3.Manifold.sphere(1, n).scale([r * 1.25, r * 1.25, h * 1.06])
    if grip:
        k -= union([m3.Manifold.cylinder(h * 2, r * .07, r * .07, 8).translate([r * np.cos(a), r * np.sin(a), h * .2]) for a in np.linspace(0, 2 * np.pi, grip, False)])
    return k


def vent(w, h, n, split=0, depth=.030):
    """(hole, frame and blades). Blades tip forward, a thumb wheel sits beside or between them."""
    hole = plate(w, h, .08, .006).translate([0, 0, -depth])
    rim = plate(w + .007, h + .007, .0035, .008, .0015) - plate(w - .001, h - .001, .02, .006).translate([0, 0, -.008])
    blade = m3.Manifold.cylinder(w - .002, 1, 1, 14).rotate([0, 90, 0]).translate([-(w - .002) / 2, 0, 0]).scale([1, .0019, .0095]).rotate([14, 0, 0])
    step = h / n
    parts = [rim] + [blade.translate([0, (i - (n - 1) / 2) * step, -.0075]) for i in range(n)]
    for i in range(split):
        x = (i + 1) * w / (split + 1) - w / 2
        parts.append(box(.0035, h, .016, x, 0, -.011))
        parts.append(box(.013, .006, .012, x, 0, -.002))
    fins = union([box(.0016, h, .012, -w / 2 + (k + .5) * w / max(3, round(w / .013)), 0, -.022) for k in range(max(3, round(w / .013)))])
    return hole, union(parts), fins


# ---- dash --------------------------------------------------------------------
# Side view (z, y), from the windscreen round the knee roll
ROLL = outline([(-.76, .58), (-.76, .888, .03), (-.60, .906, .12), (-.40, .922, .12), (-.305, .912, .045), (-.284, .874, .012), (-.303, .864, .006),
                (-.310, .806, .006), (-.286, .797, .012), (-.262, .745, .06), (-.272, .640, .05), (-.330, .575, .05), (-.50, .55)])
HOOD = [(-.222, .74), (-.217, .895, .055), (-.165, .973, .07), (-.06, .995, .09), (.06, .995, .09), (.165, .973, .07), (.217, .895, .055), (.222, .74)]
WELL = [(-.196, .826, .012), (-.196, .893, .050), (-.150, .955, .065), (-.055, .975, .085), (.055, .975, .085), (.150, .955, .065), (.196, .893, .050), (.196, .826, .012)]
FACE = [(-.116, -.30), (-.116, .155, .045), (-.085, .186, .05), (.085, .186, .05), (.116, .155, .045), (.116, -.30)]
DISH = [(-.104, -.157, .012), (-.104, .148, .036), (-.078, .172, .040), (.078, .172, .040), (.104, .148, .036), (.104, -.157, .012)]
GLOVE = (.415, .700, .232, .068)


def dash(s):
    roll, hood, well, face, dish = (table(outline(p) if p is not ROLL else p, .0015) for p in (ROLL, HOOD, WELL, FACE, DISH))
    pod = POD.field(rbox(0, -.005, -.07, .066, .108, .075, .040))
    duct = POD.field(rbox(0, .0, .012, .050, .092, .012, .016))

    def stack(u, v, w):
        return smax(face(u, v), np.maximum(w, -.30 - w), .016)
    stack = STACK.field(stack)
    bay = STACK.field(lambda u, v, w: np.maximum(np.maximum(dish(u, v), -.0065 - w), w - .06))

    def f(x, y, z):
        ax = np.abs(x)
        # The ends curve forward to the doors.
        d = smax(roll(z + .35 * np.clip(ax - .46, 0, 1) ** 2, y + .03 * x * x), ax - .712, .035)
        # Shallow fold along the edge of the top pad.
        d += .0022 * np.exp(-((z + .345 + .35 * np.clip(ax - .46, 0, 1) ** 2) / .005) ** 2) * (y > .88)
        u = x - DRIVER
        # The hood falls away to the windscreen and its lip leans over the dials.
        h = smax(hood(u * (1 + .10 * np.clip(-.26 - z, 0, 1)), y + .16 * np.clip(-.27 - z, 0, 1)), z + .236 - .16 * (y - .93), .020)
        h = np.maximum(h, -.70 - z)
        d = smin(d, h, .030)
        d = smin(d, pod(x, y, z), .030)
        d = smin(d, stack(x, y, z), .034)
        d = smax(d, -np.maximum(well(u, y), DIALS.at[2] - .004 - .17 * (y - .893) - z), .006)
        d = smax(d, -duct(x, y, z), .006)
        return smax(d, -bay(x, y, z), .006)
    solid = s.field(f, (-.76, .76, .34, 1.03, -.82, -.08), .0075, "interior", 2.5e-4, longest=.045)

    cut, hard, dark, metal = [], [], [], []
    # Seams: the lid of the airbag and the glove box.
    gx, gy, gw, gh = GLOVE
    cut.append(top(ring(outline([(.225, -.565), (.575, -.545), (.575, -.395), (.225, -.395)], .02), .0026), .902, 1.0))
    cut.append(front(ring(outline([(gx - gw, gy - gh), (gx - gw, gy + gh), (gx + gw, gy + gh), (gx + gw, gy - gh)], .022), .0034), -.300, -.20))

    def add(frame, x, y, made):
        hole, blades, fins = made
        cut.append(frame.put(hole, x, y, -.0065 if frame is STACK else 0))
        hard.append(frame.put(blades, x, y, -.0065 if frame is STACK else 0))
        dark.append(frame.put(fins, x, y, -.0065 if frame is STACK else 0))
    for k in (-1, 1):
        add(STACK, k * .0475, .123, vent(.086, .066, 6))
    # Corner vent, then the light switch under it.
    add(POD, 0, .034, vent(.078, .088, 8))
    hard.append(POD.put(m3.Manifold.cylinder(.004, .029, .027, 40), 0, -.052, -.001))
    hard.append(POD.put(knob(.0185, .019, grip=18), 0, -.052, .002))
    metal.append(POD.put(box(.0022, .012, .0015, 0, .008, .0), 0, -.052, .0205))
    # Passenger side: vent, a long strip, vent.
    strip = Frame((.41, .835, -.3065), 0, -6)
    bar = plate(.535, .050, .007, .006)
    for x, w, k in ((-.190, .135, 1), (.213, .095, 0)):
        hole, blades, fins = vent(w, .040, 4, k)
        bar -= hole.translate([x, 0, .002])
        cut.append(strip.put(hole, x, 0, .002))
        hard.append(strip.put(blades, x, 0, .007))
        dark.append(strip.put(fins, x, 0, .002))
    hard.append(strip.put(bar))
    # Glove box latch, screws of the column cover.
    hard.append(Frame((GLOVE[0], .752, -.262), 0, 4).put(plate(.088, .020, .009, .006)))
    cut.append(DIALS.put(plate(.372, .112, .01, .004), 0, 0, -.006))

    # Column cover with two stalks.
    col = Frame((DRIVER, .838, -.27), 0, 24)
    out = [s.tag(solid - union(cut), "interior", f), s.tag(union(hard), "hard", crease=42), s.tag(union(dark), "gap"), s.tag(union(metal), "print")]
    shroud = col.field(rbox(0, -.012, .02, .047, .043, .062, .020))
    out.append(s.field(shroud, (-.42, -.30, .76, .92, -.37, -.17), .006, "hard", 3e-4))
    stalks = []
    for k in (-1, 1):
        stalks.append(capsule(col.point(k * .03, .004, .055), col.point(k * .150, .020, .064), .0055, .0070))
        stalks.append(capsule(col.point(k * .150, .020, .064), col.point(k * .176, .023, .066), .0092, .0082))
    stalk = lambda x, y, z: np.minimum.reduce([q(x, y, z) for q in stalks])
    out.append(s.field(stalk, (-.56, -.16, .81, .90, -.28, -.16), .004, "hard", 2e-4))
    # Behind the faces of radio and heating: knobs that stand proud of the print.
    fx, fy, fw, fh = FACIA
    knobs = [STACK.put(knob(.0105, .013, 28, grip=14), fx + dx, fy + fh / 2 - .034, -.006) for dx in (-.083, .083)]
    knobs += [STACK.put(knob(.0165, .016, 36, grip=20), fx + dx, fy - .060, -.006) for dx in (-.062, 0, .062)]
    marks = [STACK.put(box(.0018, .011, .001, 0, .008, 0), fx + dx, fy - .060, .0102) for dx in (-.062, 0, .062)]
    out += [s.tag(union(knobs), "hard", crease=42), s.tag(union(marks), "print")]
    return out


# ---- tunnel ------------------------------------------------------------------
TUNNEL = outline([(-.40, .24), (-.40, .640, .04), (-.205, .600, .07), (-.140, .548, .05), (.075, .543, .03), (.115, .556, .03), (.40, .560, .03), (.47, .575, .04), (.66, .565, .04), (.68, .24)])


def tunnel(s):
    prof = table(TUNNEL, .0015)
    out = []

    def f(x, y, z):
        ax = np.abs(x)
        d = smax(prof(z, y), ax - (.104 - .010 * np.clip((y - .48) / .08, 0, 1)), .022)
        d = smax(d, -rbox(0, .552, -.035, .066, .013, .088, .014)(x, y, z), .005)   # plate of the lever
        d = smax(d, -rbox(-.045, .560, .245, .034, .028, .105, .012)(x, y, z), .005)   # tray
        d = smax(d, -rbox(.040, .565, .235, .027, .030, .150, .012)(x, y, z), .006)   # slot of the hand brake
        return d
    lid = top(ring(outline([(-.072, .505), (.072, .505), (.072, .625), (-.072, .625)], .012), .0028), .562, .65)
    out.append(s.tag(s.field(f, (-.12, .12, .24, .66, -.42, .70), .0075, "interior", 2.5e-4, longest=.045) - lid, "interior", f))
    keys, prints = [], []
    for k in (-1, 1):
        for z in (-.098, -.064):
            keys.append(plate(.020, .027, .007, .003).rotate([-90, 0, 0]).translate([k * .050, .5395, z]))
            prints.append(box(.006, .0006, .0016, k * .050, .5470, z - .007))
    keys.append(plate(.036, .016, .006, .003).rotate([-90, 0, 0]).translate([0, .5395, .034]))
    out.append(s.tag(union(keys), "hard"))
    out.append(s.tag(union(prints), "print"))
    out.append(s.tag(box(.016, .0008, .008, 0, .5458, .034), "red"))

    # Gaiter: a soft square cone in folds.
    def gaiter(x, y, z):
        t = np.clip((y - .538) / .074, 0, 1)
        q = ((np.abs(x) ** 3 + np.abs(z + .035 + .012 * t) ** 3) ** (1 / 3))
        a = np.arctan2(z + .035, x)
        r = .046 * (1 - t) ** 1.25 + .0125 + .0045 * np.sin(t * 19) * (1 - t) + .0022 * np.sin(a * 4 + t * 5) * (1 - t)
        return np.maximum(smax(q - r, y - .612, .006) * .75, .530 - y)
    out.append(s.field(gaiter, (-.07, .07, .525, .62, -.11, .04), .004, "hide", 2e-4))

    def gear(x, y, z):
        u, v, w = x / .0225, (y - .646) / .034, (z + .050) / .0235
        k = (np.power(np.abs(u) ** 2.4 + np.abs(w) ** 2.4 + 1e-9, 1 / 2.4))
        body = np.maximum((np.power(k ** 2.6 + np.abs(v) ** 2.6 + 1e-9, 1 / 2.6) - 1) * .022, y - .6765)
        return smin(body, capsule((0, .600, -.046), (0, .630, -.049), .0105, .013)(x, y, z), .010)
    out.append(s.field(gear, (-.03, .03, .59, .69, -.08, -.02), .003, "hide", 1.5e-4))
    out.append(s.tag(m3.Manifold.cylinder(.0016, .0135, .0130, 32).rotate([-90, 0, 0]).translate([0, .6762, -.050]), "hard"))

    # Hand brake, half in its slot.
    a, b = (.040, .556, .385), (.040, .610, .175)
    grip = capsule((.040, .574, .315), b, .0150, .0165)
    lever = lambda x, y, z: smin(capsule(a, b, .0095)(x, y, z), grip(x, y, z), .006)
    out.append(s.field(lever, (.015, .065, .53, .64, .14, .41), .004, "hide", 2e-4))
    tip = np.array(b) + np.array([0, .0045, -.0175])
    out.append(s.tag(m3.Manifold.cylinder(.012, .0062, .0055, 20).rotate([14.5, 180, 0]).translate(tip.tolist()), "chrome2"))

    def sock(x, y, z):
        t = np.clip((.40 - z) / .11, 0, 1)
        r = .027 - .010 * t + .002 * np.sin(t * 24)
        cy = .555 + .020 * t
        return np.maximum(np.hypot(x - .040, (y - cy) * .8) - r, np.maximum(z - .40, .285 - z)) * .8
    out.append(s.field(sock, (.005, .075, .52, .61, .27, .41), .004, "hide", 2e-4))
    return out


# ---- seats -------------------------------------------------------------------
BACK = outline([(-.222, -.02, .05), (-.262, .16, .1), (-.268, .36, .1), (-.235, .515, .07), (-.150, .575, .05), (-.128, .635, .05), (-.118, .755, .05),
                (.118, .755, .05), (.128, .635, .05), (.150, .575, .05), (.235, .515, .07), (.268, .36, .1), (.262, .16, .1), (.222, -.02, .05)])
SQUAB = outline([(-.262, -.24, .05), (-.258, .165, .05), (-.215, .185, .03), (.215, .185, .03), (.258, .165, .05), (.262, -.24, .05)])
THIGH = outline([(-.188, .160, .02), (-.180, .262, .045), (.180, .262, .045), (.188, .160, .02)])


def ribs(t, period, deep):
    """Soft rolls with a sewn valley between them."""
    return -deep * np.exp(-((np.mod(t / period, 1) - .5) / .13) ** 2)


def seat(s, x0):
    """Sports seat. v runs along the cushion to the front, or up the back."""
    back, squab, thigh = table(BACK, .0015), table(SQUAB, .0015), table(THIGH, .0015)
    bolster = curve((0, 0), (.125, 0), (.150, .012), (.195, .052), (.225, .060), (.27, .030))
    tilt = np.radians(19)

    def cushion(x, y, z):
        u, v, w = x - x0, .29 - z, y - .535 - .10 * (.29 - z)
        au = np.abs(u)
        mid = np.clip((.135 - au) / .012, 0, 1)
        top = .046 + bolster(au) * (.75 + .25 * np.clip((v + .2) / .3, 0, 1)) + ribs(v + .01, .046, .0085) * mid * np.clip((.055 - v) / .012, 0, 1) - .004 * np.exp(-((au - .139) / .004) ** 2)
        d = smax(squab(u, v), np.maximum(w - top, -.075 - w), .036)
        # The loose pad under the thighs.
        t = smax(thigh(u, v), np.maximum(w - .047 + 1.1 * np.clip(v - .215, 0, 1) ** 1.5, -.045 - w), .026)
        return np.minimum(d, t) * .9

    def rest(x, y, z):
        y_, z_ = y - .545, z - .505
        v, w = y_ * np.cos(tilt) + z_ * np.sin(tilt), -(z_ * np.cos(tilt) - y_ * np.sin(tilt))
        u = x - x0
        au = np.abs(u)
        low = np.clip((.52 - v) / .10, 0, 1)
        mid = np.clip((.130 - au) / .012, 0, 1) * np.clip((.50 - v) / .03, 0, 1)
        fr = .030 + bolster(au * 1.02) * 1.05 * low + .020 * np.exp(-((v - .17) / .10) ** 2) + ribs(v - .004, .050, .0085) * mid * np.clip((.335 - v) / .012, 0, 1)
        fr += .018 * np.clip((v - .60) / .06, 0, 1) - .004 * np.exp(-((au - .134) / .004) ** 2) * low - .010 * np.exp(-((v - .592) / .012) ** 2)
        # A rounded shell behind, with the seam of its map pocket.
        th = .088 - .030 * np.clip((v - .45) / .2, 0, 1) - .55 * u * u - .10 * (v - .30) ** 2
        pocket = np.abs(smax(au - .185 + .05 * np.clip(.2 - v, 0, 1), np.abs(v - .20) - .145, .03))
        th -= .0035 * np.exp(-(pocket / .004) ** 2)
        return smax(back(u, v), np.maximum(w - fr, -th - w), .034) * .9
    out = [s.field(cushion, (x0 - .28, x0 + .28, .42, .74, .0, .56), .0085, "seat", 3e-4, longest=.045), s.field(rest, (x0 - .28, x0 + .28, .48, 1.30, .36, .90), .0085, "seat", 3e-4, longest=.022)]
    # Side cover, rails, buckle.
    k = -1 if x0 < 0 else 1
    out.append(s.field(lambda x, y, z: smax(rbox(x0 + k * .262, .475, .30, .018, .045, .225, .016)(x, y, z), y - .512 - .05 * (.3 - z), .01), (x0 + k * .262 - .03, x0 + k * .262 + .03, .42, .54, .06, .54), .007, "hard", 3e-4))
    out.append(s.tag(union([box(.035, .14, .42, x0 + q * .18, .40, .30) for q in (-1, 1)]), "gap"))
    hinge = Frame((x0 - k * .258, .560, .44), 0, 0)
    out.append(s.tag(hinge.put(plate(.026, .060, .020, .005).rotate([-20, 0, 0])), "hard"))
    out.append(s.tag(hinge.put(plate(.017, .010, .004, .002).rotate([-20, 0, 0]), 0, .018, .026) + hinge.put(box(.018, .006, .014, 0, .034, .0).rotate([-20, 0, 0])), "red"))
    return out


def bench(s):
    def f(x, y, z):
        ax = np.abs(x)
        well = np.clip((.52 - np.abs(ax - .32) / .26) * 2, 0, 1)   # two hollows to sit in
        v = y - .56
        c = rbox(0, .50, 1.06, .655, .100, .265, .055)(x, y - .07 * (1.06 - z) + .018 * well, z)
        zc = 1.335 + .36 * (y - .80)
        b = rbox(0, .80, 0, .640, .300, .085, .055)(x, y, (z - zc) - .022 * well) * .93
        seam = .005 * (np.exp(-((ax - .045) / .004) ** 2) + np.exp(-((ax - .545) / .004) ** 2) + np.exp(-((y - .60 - .10 * np.round((y - .60) / .10)) / .006) ** 2) * (np.abs(ax - .30) < .22) * (z < zc) * (v > .05))
        return smin(c, b, .020) + seam
    return [s.field(f, (-.67, .67, .38, 1.13, .75, 1.56), .012, "seat", 5e-4, longest=.045)]


# ---- doors, floor, roof ------------------------------------------------------
REST = outline([(-.52, .735, .05), (-.44, .760, .05), (-.25, .720, .12), (.02, .668, .1), (.42, .664, .04), (.42, .612, .03), (.0, .604, .06), (-.30, .585, .1), (-.50, .600, .06)])
INSERT = outline([(-.44, .475, .04), (-.50, .60, .06), (-.46, .738, .05), (.66, .768, .04), (.66, .475, .04)])


def doors(s):
    rest, insert = table(REST, .002), table(INSERT, .002)
    out = []
    for k in (-1, 1):
        def panel(x, y, z):
            a = k * x
            d = rbox(.737, .605, .10, .022, .292, .745, .014)(a, y, z)
            d = smin(d, rbox(.722, .865, .10, .026, .038, .745, .022)(a, y, z), .02)      # padded sill
            # Arm rest that sweeps up into the pull.
            r = smax(rest(z, y), .672 - a, .022)
            d = smin(d, np.maximum(r, a - .75), .012)
            d = smax(d, -rbox(.690, .700, -.315, .010, .020, .072, .010)(a, y + .22 * (z + .315), z), .006)
            d = smin(d, rbox(.706, .415, -.04, .028, .062, .46, .024)(a, y, z), .012)      # map pocket
            return smax(d, -rbox(.690, .462, -.04, .010, .045, .42, .008)(a, y, z), .004)
        x0, x1 = sorted((k * .645, k * .762))
        solid = s.field(panel, (x0, x1, .31, .915, -.655, .855), .009, "interior", 3e-4, longest=.045)

        def cloth(x, y, z):
            d = smax(insert(z, y), np.abs(k * x - .716) - .006, .005)
            return np.maximum(d, -smin(rest(z, y), np.full_like(z, 1.0), .01) + .003)
        leather = s.field(cloth, (min(k * .700, k * .730), max(k * .700, k * .730), .45, .80, -.52, .68), .006, "seat", 2.5e-4, longest=.045)
        out += [solid, leather]
        mount = Frame((k * .7065, .792, -.335), -90 * k, 0)
        pocket = mount.put(plate(.100, .034, .004, .012))
        out.append(s.tag(pocket, "hard"))
        out.append(s.tag(mount.put(plate(.074, .014, .010, .005), .004 * k, .001, .003), "chrome2"))
        cone = Frame((k * .7105, .415, -.545), -90 * k, 0)
        rings = [m3.Manifold.cylinder(.004, r, r, 36) - m3.Manifold.cylinder(.01, r - .0032, r - .0032, 36).translate([0, 0, -.002]) for r in (.058, .049, .040, .031, .022, .013)]
        out.append(s.tag(cone.put(union(rings), 0, 0, .002), "hard"))
        out.append(s.tag(cone.put(m3.Manifold.cylinder(.002, .060, .060, 36)), "gap"))
        # Lock pin, belt with its guide.
        out.append(s.tag(m3.Manifold.cylinder(.022, .0042, .0034, 14).rotate([-90, 0, 0]).translate([k * .728, .898, .36]), "hard"))
        strap = m3.Manifold.cube([.0016, .62, .046], True).rotate([0, 0, k * 2.5]).translate([k * .672, .83, .520])
        out.append(s.tag(strap, "belt"))
        out.append(s.tag(Frame((k * .682, 1.135, .520), -90 * k, 0).put(plate(.064, .040, .012, .010)), "hard"))
        # Lit strip on the sill: plain ribbed metal.
        out.append(s.tag(box(.050, .004, .80, k * .715, .318, -.04) + union([box(.003, .0055, .78, k * (.698 + .0085 * i), .3185, -.04) for i in range(5)]), "chrome2"))
    return out


def pedals(s):
    out, pads, arms = [], [], []
    for x, y, w, h in ((-.475, .435, .062, .060), (-.370, .435, .068, .060), (-.262, .405, .052, .130)):
        f = Frame((x, y, -.520), 0, 32)
        pads.append(f.put(plate(w, h, .010, .006)))
        pads.append(f.put(union([plate(w * .84, .005, .003, .002).translate([0, (i - 2) * h / 5.6, .010]) for i in range(5)])))
        arms.append(box(.012, .24, .016, x, y + .10, -.560))
    rest = Frame((-.590, .410, -.515), 6, 38)
    pads.append(rest.put(plate(.075, .190, .012, .008)))
    out += [s.tag(union(pads), "hard"), s.tag(union(arms), "gap")]
    # Mats, turned up at the front.
    for k in (-1, 1):
        mat = lambda x, y, z, k=k: rbox(k * .385, .285, -.17, .205, .008, .275, .007)(x, y - 1.9 * np.clip(-.33 - z, 0, 1) ** 1.3, z) * .8
        out.append(s.field(mat, (k * .385 - .22, k * .385 + .22, .27, .42, -.46, .12), .008, "mat", 4e-4))
    return out


def roof(s):
    """Sun visors, grab handles and the lamp between them."""
    out = []
    for k in (-1, 1):
        v = Frame((k * .335, 1.282, .125), 0, 0)
        out.append(s.field(v.field(lambda x, y, z: rbox(0, 0, 0, .185, .0085, .070, .008)(x, y - .10 * z + .05 * x * x, z)), (k * .335 - .2, k * .335 + .2, 1.25, 1.31, .04, .21), .006, "liner", 3e-4))
    out.append(s.field(rbox(0, 1.313, .185, .062, .014, .050, .012), (-.07, .07, 1.29, 1.335, .12, .25), .005, "liner", 3e-4))
    out.append(s.tag(box(.072, .003, .046, 0, 1.2992, .190), "lamp"))
    return out


def build(s):
    return dash(s) + tunnel(s) + seat(s, DRIVER) + seat(s, -DRIVER) + bench(s) + doors(s) + pedals(s) + roof(s)


def steering_wheel(s):
    """Three spokes round a soft pad. Axis z, the driver at +z."""
    pad2 = table(outline([(-.094, .036, .012), (-.050, .050, .04), (.050, .050, .04), (.094, .036, .012), (.090, -.016, .03), (.043, -.092, .03), (-.043, -.092, .03), (-.090, -.016, .03)]), .001)

    def rim(x, y, z):
        r, a = np.hypot(x, y), np.arctan2(y, x)
        # Thicker where the thumbs lie.
        swell = .0024 * sum(np.exp(-((np.abs(a - c)) / .16) ** 2) for c in (.42, np.pi - .42))
        return np.hypot(r - .1765, z * .95) - .0152 - swell

    def spokes(x, y, z):
        ax, r = np.abs(x), np.hypot(x, y)
        dish = -.026 + .024 * np.clip((r - .07) / .10, 0, 1) ** 1.6
        h = .037 - .013 * np.clip((ax - .08) / .08, 0, 1)
        flat = np.maximum(np.abs(y - .006 - .10 * np.clip(ax - .09, 0, 1)) - h, ax - .172)
        low = np.maximum(ax - (.041 - .015 * np.clip((-y - .08) / .08, 0, 1)), np.maximum(y, -y - .172))
        # Two slots across the lower arm.
        slots = .0028 * sum(np.exp(-((y + c) / .0022) ** 2) for c in (.112, .124)) * (ax < .024)
        return smax(smin(flat, low, .024), np.abs(z - dish) - .0095, .012) + slots

    def pad(x, y, z):
        face = .010 - 1.1 * x * x - 1.7 * y * y - .0016 * np.exp(-((np.hypot(x, y + .002) - .027) / .0025) ** 2)
        return smax(pad2(x, y), np.maximum(z - face, -.046 - z), .018)
    ext = (-.20, .20, -.20, .20, -.05, .03)
    grip = s.field(rim, ext, .005, "hide", 2e-4)
    arms = s.field(spokes, ext, .005, "hide", 2e-4)
    boss = s.field(pad, (-.105, .105, -.105, .065, -.05, .025), .004, "hide", 1.5e-4)
    # A plain cap where the maker's badge would be.
    cap = s.tag(m3.Manifold.cylinder(.004, .0215, .0205, 40).translate([0, -.002, .0075]), "hide")
    trim = s.tag((m3.Manifold.cylinder(.0044, .0232, .0226, 44) - m3.Manifold.cylinder(.01, .0213, .0213, 44).translate([0, 0, -.002])).translate([0, -.002, .0075]), "chrome2")
    return [grip, arms, boss, cap, trim]
