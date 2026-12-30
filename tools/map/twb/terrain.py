"""Terrain height grid with the road network pressed into it."""
import numpy as np
import shapely
from scipy.spatial import cKDTree

from .config import CHUNK, SEA_BED, SEA_LEVEL, TERRAIN_CELL
from .dem import water_level

N = int(CHUNK / TERRAIN_CELL)
FLAT = 3.0   # flat shoulder past the kerb; wider than half a cell diagonal
FADE = 10.0  # shoulder to natural ground


class Terrain:
    def __init__(self, region, dem, ways, water, log=print):
        c = TERRAIN_CELL
        x0, y0, x1, y1 = region.bounds(margin=c)
        self.x0, self.y1 = x0, y1
        xs, ys = np.arange(x0, x1 + c / 2, c), np.arange(y1, y0 - c / 2, -c)
        gx, gy = np.meshgrid(xs, ys)
        flat = np.column_stack([gx.ravel(), gy.ravel()])
        h = dem.sample(flat[:, 0], flat[:, 1])

        for cut in (False, True):  # cuts last: they win over what is above
            sel = [w for w in ways if not w.deck and w.cut == cut]
            if sel:
                h = self._press(flat, h, sel, sharp=cut)

        pts = shapely.points(flat)
        self.levels = []
        for poly, sea in water:
            shapely.prepare(poly)
            level = SEA_LEVEL if sea else water_level(poly, dem)
            self.levels.append(level)
            inside = shapely.contains_properly(poly, pts)
            h[inside] = SEA_BED if sea else level
        self.h = h.reshape(gx.shape)
        log(f"  terrain: {self.h.shape}, {self.h.min():.1f}..{self.h.max():.1f} m")

    @staticmethod
    def _press(flat, h, ways, sharp):
        P, Z, W = [], [], []
        for w in ways:
            s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(w.xy, axis=0).T))])
            t = np.linspace(0, s[-1], max(2, int(s[-1] / 2) + 1))
            P.append(np.column_stack([np.interp(t, s, w.xy[:, 0]), np.interp(t, s, w.xy[:, 1])]))
            Z.append(np.interp(t, s, w.z))
            W.append(np.full(len(t), w.width / 2))
        P, Z, W = np.concatenate(P), np.concatenate(Z), np.concatenate(W)
        fade = 3.0 if sharp else FADE
        d, i = cKDTree(P).query(flat, k=16, distance_upper_bound=W.max() + FLAT + fade, workers=-1)
        ok = np.isfinite(d)
        i = np.where(ok, i, 0)
        over = np.where(ok, d - W[i] - FLAT, np.inf)
        a = np.clip(1 - over / fade, 0, 1)
        a = a * a * (3 - 2 * a)
        w = a / (np.where(ok, d, 1.0) + 0.5) ** 2
        s = w.sum(1)
        road = np.where(s > 0, (w * Z[i]).sum(1) / np.maximum(s, 1e-12), 0)
        k = a.max(1)
        return h * (1 - k) + road * k

    def sample(self, x, y):
        from scipy.ndimage import map_coordinates
        return map_coordinates(self.h, [(self.y1 - np.asarray(y, float)) / TERRAIN_CELL,
                                        (np.asarray(x, float) - self.x0) / TERRAIN_CELL],
                               order=1, mode="nearest")

    def chunk(self, region, cx, cz):
        """(N+3)^2 heights, row = south, one extra ring for normals."""
        r, c = (cz - region.cz[0]) * N, (cx - region.cx[0]) * N
        return self.h[r:r + N + 3, c:c + N + 3]
