"""Terrain height grid with the road network pressed into it."""
import numpy as np
import shapely
from scipy.spatial import cKDTree

from .config import CHUNK, SEA_BED, SEA_LEVEL, TERRAIN_CELL
from .dem import water_level

N = int(CHUNK / TERRAIN_CELL)
FLAT = 3.0   # flat shoulder past the kerb; wider than half a cell diagonal
FADE = 10.0  # shoulder to natural ground
PIECE = 1_000_000  # grid points worked on at once, so that a whole town fits in memory


class Terrain:
    def __init__(self, region, dem, ways, water, log=print):
        c = TERRAIN_CELL
        x0, y0, x1, y1 = region.bounds(margin=c)
        self.x0, self.y1 = x0, y1
        xs, ys = np.arange(x0, x1 + c / 2, c), np.arange(y1, y0 - c / 2, -c)
        gx, gy = np.meshgrid(xs, ys)
        flat = np.column_stack([gx.ravel(), gy.ravel()])
        whole = np.concatenate([dem.sample(*p.T) for p in np.array_split(flat, len(flat) // PIECE + 1)])
        # Only the chunks of the region, and one more all round for normals and seams.
        need = {(cx + i, cz + j) for cx, cz in region.chunks() for i in (-1, 0, 1) for j in (-1, 0, 1)}
        xz = np.array(sorted(need))
        low = xz.min(0)
        table = np.zeros(xz.max(0) - low + 1, bool)
        table[tuple((xz - low).T)] = True
        at = np.floor(flat * [1, -1] / CHUNK).astype(int) - low
        used = np.nonzero(((at >= 0) & (at < table.shape)).all(1))[0]
        used = used[table[tuple(at[used].T)]]
        flat, h = flat[used], whole[used]

        edge = None
        lips = {n for w in ways if w.deck for n in (w.nodes[0], w.nodes[-1])}  # where bridges begin
        for cut in (False, True):  # cuts last: they win over what is above
            sel = [w for w in ways if not w.deck and w.cut == cut]
            if sel:
                h, edge = self._press(flat, h, sel, edge if cut else None, lips)

        self._under_decks(flat, h, [w for w in ways if w.deck])

        self.levels = []
        for poly, sea in water:
            shapely.prepare(poly)
            level = SEA_LEVEL if sea else water_level(poly, dem)
            self.levels.append(level)
            bx0, by0, bx1, by1 = poly.bounds  # points run from north to south
            a, b = np.searchsorted(-flat[:, 1], [-by1 - 0.01, -by0 + 0.01])
            k = a + np.nonzero((flat[a:b, 0] >= bx0) & (flat[a:b, 0] <= bx1))[0]
            k = k[shapely.contains_xy(poly, flat[k])]
            h[k] = SEA_BED if sea else level
        whole[used] = h
        self.h = whole.reshape(gx.shape)
        self.ledges = None  # walls, see cliffs.py
        log(f"  terrain: {self.h.shape}, {self.h.min():.1f}..{self.h.max():.1f} m")

    @staticmethod
    def _under_decks(flat, h, decks):
        """Keeps the ground just below decks that lie on it, so no snow pokes through."""
        if not decks:
            return
        tree = cKDTree(flat)
        for w in decks:
            s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(w.xy, axis=0).T))])
            # Stop short of both ends: there the ground has to meet the deck.
            t = np.arange(min(4.0, s[-1] / 2), max(s[-1] - 4.0, s[-1] / 2) + 0.1, 1.5)
            p = np.column_stack([np.interp(t, s, w.xy[:, 0]), np.interp(t, s, w.xy[:, 1])])
            for z, near in zip(np.interp(t, s, w.z) - 0.12, tree.query_ball_point(p, w.width / 2 + 2.9)):
                v = h[near]
                h[near] = np.where((v > z) & (v < z + 2.0), z, v)

    @staticmethod
    def _press(flat, h, ways, upper, lips):
        """`upper`: distance to the kerb of the roads pressed before. A cut
        only takes ground that is nearer to it than to those roads."""
        sharp = upper is not None
        P, Z, W = [], [], []
        for w in ways:
            s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(w.xy, axis=0).T))])
            t = np.linspace(0, s[-1], max(2, int(s[-1] / 2) + 1))
            P.append(np.column_stack([np.interp(t, s, w.xy[:, 0]), np.interp(t, s, w.xy[:, 1])]))
            Z.append(np.interp(t, s, w.z))
            half = np.full(len(t), w.width / 2)
            # No round cap past a bridge head: it would fill the road below.
            for node, away in ((w.nodes[0], t), (w.nodes[-1], s[-1] - t)):
                if node in lips:
                    half = np.minimum(half, np.maximum(away, 1.0))
            W.append(half)
        P, Z, W = np.concatenate(P), np.concatenate(Z), np.concatenate(W)
        shoulder, fade = (FLAT, 1.5) if sharp else (FLAT, FADE)
        tree, out, edge = cKDTree(P), np.empty(len(flat)), np.empty(len(flat))
        for a in range(0, len(flat), PIECE):
            k = slice(a, a + PIECE)
            out[k], edge[k] = Terrain._press_some(flat[k], h[k], tree, Z, W, shoulder, fade, upper[k] if sharp else None)
        return out, edge

    @staticmethod
    def _press_some(flat, h, tree, Z, W, shoulder, fade, upper):
        d, i = tree.query(flat, k=16, distance_upper_bound=W.max() + shoulder + fade, workers=-1)
        ok = np.isfinite(d)
        i = np.where(ok, i, 0)
        over = np.where(ok, d - W[i] - shoulder, np.inf)
        edge = over.min(1) + shoulder
        a = np.clip(1 - over / fade, 0, 1)
        a = a * a * (3 - 2 * a)
        w = a / (np.where(ok, d, 1.0) + 0.5) ** 2
        s = w.sum(1)
        road = np.where(s > 0, (w * Z[i]).sum(1) / np.maximum(s, 1e-12), 0)
        k = a.max(1)
        if upper is not None:
            k = np.where(upper < edge, 0, k)
        return h * (1 - k) + road * k, edge

    def sample(self, x, y):
        from scipy.ndimage import map_coordinates
        z = map_coordinates(self.h, [(self.y1 - np.asarray(y, float)) / TERRAIN_CELL,
                                     (np.asarray(x, float) - self.x0) / TERRAIN_CELL],
                            order=1, mode="nearest")
        return z if self.ledges is None else self.ledges.sample(x, y, z)

    def along(self, rings):
        """Ground at every ring point, raised where the ground bulges above the
        straight line to the next point. Windows are placed from this."""
        c = np.concatenate(rings)
        n = np.array([len(r) for r in rings])
        start = np.repeat(np.cumsum(n) - n, n)
        nxt = np.arange(len(c)) + 1
        nxt = np.where(nxt - start >= np.repeat(n, n), start, nxt)
        g = self.sample(*c.T)
        far = np.nonzero(np.hypot(*(c[nxt] - c).T) > 3)[0]
        t = np.linspace(0, 1, 9)[1:-1]
        a, b = c[far], c[nxt[far]]
        p = a[:, None] * (1 - t[:, None]) + b[:, None] * t[:, None]
        bulge = (self.sample(p[..., 0], p[..., 1]) - g[far, None] * (1 - t) - g[nxt[far], None] * t).max(1)
        up = np.zeros(len(c))
        np.maximum.at(up, far, bulge)
        np.maximum.at(up, nxt[far], bulge)
        return g + up

    def chunk(self, region, cx, cz):
        """(N+3)^2 heights, row = south, one extra ring for normals."""
        r, c = (cz - region.cz[0]) * N, (cx - region.cx[0]) * N
        return self.h[r:r + N + 3, c:c + N + 3]

    def lowered(self, region, cx, cz):
        """Where walls let the ground go on at foot level: index into `chunk`, height there."""
        if self.ledges is None:
            return np.zeros(0, int), np.zeros(0)
        r, c = (cz - region.cz[0]) * N, (cx - region.cx[0]) * N
        h, low = self.h[r:r + N + 3, c:c + N + 3].ravel(), self.ledges.low[r:r + N + 3, c:c + N + 3].ravel()
        at = np.nonzero(low != h)[0]
        return at, low[at]
