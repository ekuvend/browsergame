"""Car bodies as signed distance fields, cut and dressed with exact solids.

Frame: x right, y up from the ground, z to the rear. z = 0 half way between
the axles. Metres. A body is the smooth meeting of its side view, its plan and
its cross section, so every edge is rounded as pressed steel is.
"""
from concurrent.futures import ThreadPoolExecutor

import manifold3d as m3
import numpy as np
import shapely
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter, map_coordinates
from skimage.measure import marching_cubes


def smax(a, b, r):
    h = np.maximum(r - np.abs(a - b), 0) / r
    return np.maximum(a, b) + h * h * r * 0.25


def smin(a, b, r):
    return -smax(-a, -b, r)


def curve(*pts):
    """Monotone smooth curve through points, flat beyond the ends."""
    p = np.array(pts, float)
    u = np.linspace(p[0, 0], p[-1, 0], 4000)
    t = PchipInterpolator(p[:, 0], p[:, 1])(u)
    return lambda v: np.interp(v, u, t)


def outline(points, r=0.0):
    """Closed polygon with rounded corners: r for all, or a third number per point."""
    out, n = [], len(points)
    for i, p in enumerate(points):
        c = np.array(p[:2], float)
        a, b = (np.array(points[(i + k) % n][:2], float) - c for k in (-1, 1))
        rr = p[2] if len(p) > 2 else r
        la, lb = np.hypot(*a), np.hypot(*b)
        k = min(rr, la * 0.49, lb * 0.49)
        if k < 1e-4:
            out.append(c)
            continue
        s, e = c + a / la * k, c + b / lb * k
        for t in np.linspace(0, 1, 7):
            out.append((1 - t) ** 2 * s + 2 * t * (1 - t) * c + t * t * e)
    return np.array(out)


def poly_sdf(poly):
    v = np.asarray(poly)
    w = np.roll(v, 1, 0)

    def f(x, y):
        d = np.full(np.shape(x), 1e9)
        s = np.zeros(np.shape(x), bool)
        for (ax, ay), (bx, by) in zip(v, w):
            ex, ey, px, py = bx - ax, by - ay, x - ax, y - ay
            t = np.clip((px * ex + py * ey) / (ex * ex + ey * ey), 0, 1)
            d = np.minimum(d, (px - t * ex) ** 2 + (py - t * ey) ** 2)
            if ey:
                s ^= ((ay > y) != (by > y)) & (px < ex * py / ey)
        return np.sqrt(d) * np.where(s, -1, 1)
    return f


def table(poly, step=.002, margin=.6, soft=3.2):
    """The same field from a lookup table: fast, and soft enough to hide the corners of the outline."""
    v = np.asarray(poly)
    lo, hi = v.min(0) - margin, v.max(0) + margin
    ax = [np.arange(lo[k], hi[k], step) for k in (0, 1)]
    f = poly_sdf(v)
    with ThreadPoolExecutor(4) as pool:
        t = np.concatenate(list(pool.map(lambda x: f(*np.meshgrid(x, ax[1], indexing="ij")), np.array_split(ax[0], 24))))
    t = gaussian_filter(t, soft, mode="nearest")

    def g(x, y):
        c = np.stack([(np.asarray(x) - lo[0]) / step, (np.asarray(y) - lo[1]) / step])
        return map_coordinates(t, c, order=1, mode="nearest")
    return g


def gradient(f, p, h=6e-3):
    g = np.empty_like(p)
    for k in range(3):
        e = np.zeros(3)
        e[k] = h
        g[:, k] = f(*(p + e).T) - f(*(p - e).T)
    return g / np.maximum(np.linalg.norm(g, axis=1), 1e-12)[:, None]


class Shop:
    """Keeps track of which solid a face came from, so it gets its material and normals back."""

    def __init__(self):
        self.source = {}

    def tag(self, solid, material, field=None, crease=35):
        s = solid.as_original()
        self.source[s.original_id()] = (material, field, crease)
        return s

    def grid(self, box, step):
        lo, hi = np.array(box[::2], float) - 2.5 * step, np.array(box[1::2], float) + 2.5 * step
        n = np.ceil((hi - lo) / step).astype(int) + 1
        return lo, [lo[k] + step * np.arange(n[k]) for k in range(3)]

    def sample(self, f, box, step):
        """Field values on a grid, a slab per thread."""
        _, ax = self.grid(box, step)
        slabs = [ax[0][i:i + 12] for i in range(0, len(ax[0]), 12)]
        with ThreadPoolExecutor(4) as pool:
            return np.concatenate(list(pool.map(lambda x: f(*np.meshgrid(x, ax[1], ax[2], indexing="ij")), slabs)))

    def field(self, f, box, step, material, tol=4e-4, vol=None, longest=None):
        """Solid from a distance field. `box` = x0, x1, y0, y1, z0, z1. Edges over `longest` are split, so shade has corners to live on."""
        lo, _ = self.grid(box, step)
        if vol is None:
            vol = self.sample(f, box, step)
        v, t, _, _ = marching_cubes(vol, 0, spacing=(step,) * 3)
        v += lo
        for _ in range(1):
            v -= gradient(f, v) * np.clip(f(*v.T), -step, step)[:, None] * 0.9
        mesh = m3.Mesh(v.astype("f4"), t.astype("u4"))
        mesh.merge()
        s = m3.Manifold(mesh)
        if s.is_empty():
            s = m3.Manifold(m3.Mesh(v.astype("f4"), t[:, ::-1].astype("u4")))
        if s.is_empty():
            raise RuntimeError(f"{material}: {s.status()}")
        if s.volume() < 0:
            s = m3.Manifold(m3.Mesh(v.astype("f4"), t[:, ::-1].astype("u4")))
        s = s.simplify(tol)
        return self.tag(s.refine_to_length(longest) if longest else s, material, f)

    def faces(self, solid):
        """(material, positions, normals) per material, not indexed yet."""
        mesh = solid.to_mesh()
        v, t = mesh.vert_properties[:, :3].astype(float), mesh.tri_verts
        out = {}
        # Faces made by an untagged cutter belong to what was cut.
        known = [self.source[o] for o in mesh.run_original_id if o in self.source]
        if not known or solid.is_empty():
            return out
        for a, b, oid in zip(mesh.run_index[:-1], mesh.run_index[1:], mesh.run_original_id):
            if a == b:
                continue
            mat, f, crease = self.source.get(oid, (known[0][0], None, 35))
            tri = v[t[a // 3:b // 3]]
            nf = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
            size = np.linalg.norm(nf, axis=1)
            keep = size > 1e-10
            tri, nf = tri[keep], nf[keep] / size[keep, None]
            if not len(tri):
                continue
            if f is not None:
                g = gradient(f, tri.reshape(-1, 3)).reshape(-1, 3, 3)
                g *= np.sign((g * nf[:, None]).sum(2, keepdims=True).sum(1, keepdims=True))
                nv = np.where((g * nf[:, None]).sum(2, keepdims=True) > 0.55, g, nf[:, None])
            else:
                nv = creased(tri, nf, size[keep], crease)
            out.setdefault(mat, []).append((tri, nv))
        return {k: (np.concatenate([p for p, _ in q]), np.concatenate([n for _, n in q])) for k, q in out.items()}


def creased(tri, nf, area, angle):
    """Vertex normals averaged over faces that meet at less than `angle`."""
    p = tri.reshape(-1, 3)
    _, inv = np.unique(np.round(p, 5), axis=0, return_inverse=True)
    inv = inv.ravel()
    order = np.argsort(inv, kind="stable")
    face = np.repeat(np.arange(len(tri)), 3)
    out = np.empty_like(p)
    lim = np.cos(np.radians(angle))
    cuts = np.flatnonzero(np.diff(inv[order])) + 1
    for grp in np.split(order, cuts):
        fs = face[grp]
        n = nf[fs]
        w = (n @ n.T > lim) * area[fs]
        s = w @ n
        out[grp] = s / np.maximum(np.linalg.norm(s, axis=1), 1e-12)[:, None]
    return out.reshape(-1, 3, 3)


# Prisms. Each takes a 2D outline and pushes it along one axis.
def _cs(poly):
    if isinstance(poly, (shapely.Polygon, shapely.MultiPolygon)):
        parts = getattr(poly, "geoms", [poly])
        return m3.CrossSection.even_odd([np.array(r.coords)[:-1] for g in parts for r in (g.exterior, *g.interiors)])
    return m3.CrossSection.even_odd([np.asarray(poly, "f8")])


def side(poly, x0, x1):
    """(z, y) outline seen from the side, solid from x0 to x1."""
    return _oriented(poly, x1 - x0, [[0, 0, 1, x0], [0, 1, 0, 0], [1, 0, 0, 0]])


def front(poly, z0, z1):
    """(x, y) outline seen from the front, solid from z0 to z1."""
    return _oriented(poly, z1 - z0, [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, z0]])


def top(poly, y0, y1):
    """(x, z) outline seen from above, solid from y0 to y1."""
    return _oriented(poly, y1 - y0, [[1, 0, 0, 0], [0, 0, 1, y0], [0, 1, 0, 0]])


def _oriented(poly, h, mat):
    return m3.Manifold(_cs(poly).extrude(h).to_mesh()).transform(np.array(mat, float))


def ring(poly, w):
    """Thin closed band along an outline, for panel gaps and seals."""
    p = shapely.Polygon(poly)
    return p.buffer(w / 2, join_style=1).difference(p.buffer(-w / 2, join_style=1))


def grow(poly, d):
    return shapely.Polygon(poly).buffer(d, join_style=1, quad_segs=3)


def mirror_x(poly):
    return np.array([(-x, y) for x, y in poly])[::-1]


def union(parts):
    return m3.Manifold.batch_boolean(list(parts), m3.OpType.Add)


def box(w, h, d, x, y, z):
    return m3.Manifold.cube([w, h, d], True).translate([x, y, z])
