#!/usr/bin/env python3
"""Build public/cars/<id>.glb.  Usage: build.py [e36]"""
import json
import struct
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import cabin  # noqa: E402
import e36  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "public" / "cars"


def occlusion(groups, points, normals, rays=40, reach=.9):
    """Sky light share per point, traced against the whole car and the road."""
    import embreex.rtcore_scene as rs
    from embreex.mesh_construction import TriangleMesh
    tris = np.concatenate(groups).astype("f4")
    scene = rs.EmbreeScene()
    TriangleMesh(scene, tris)
    rng = np.random.default_rng(1)
    acc = np.zeros(len(points))
    for _ in range(rays):
        d = rng.normal(size=(len(points), 3))
        d /= np.linalg.norm(d, axis=1)[:, None]
        d = normals + d * .999
        d /= np.linalg.norm(d, axis=1)[:, None] + 1e-9
        o = points + normals * 2e-3 + d * 1e-3
        hit = scene.run(o.astype("f4"), d.astype("f4"), dists=np.full(len(o), reach, "f4"), query="OCCLUDED")
        acc += np.asarray(hit) != 0
    return acc / rays


def index(p, n, c):
    key = np.concatenate([np.round(p, 5), np.round(n, 2), np.round(c[:, None], 2)], 1)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    t = inv.reshape(-1, 3)
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
    return p[first], n[first], c[first], t


def soft_occlusion(groups, p, n, rays=160):
    """One answer per point and side, then evened out along the edges: corners
    that guess on their own make a smooth panel look like crumpled paper."""
    key = np.column_stack([np.round(p * 1e4), np.round(n * 4)]).astype("i8")
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel()
    ao = occlusion(groups, p[first], n[first], rays)
    tri = inv.reshape(-1, 3)
    a = np.concatenate([tri[:, 0], tri[:, 1], tri[:, 2], tri[:, 1], tri[:, 2], tri[:, 0]])
    b = np.concatenate([tri[:, 1], tri[:, 2], tri[:, 0], tri[:, 0], tri[:, 1], tri[:, 2]])
    # Short edges count most, or a long sliver smears the shade across a panel.
    w = 1 / (np.linalg.norm(p[first][a] - p[first][b], axis=1) + .004)
    total = np.bincount(a, w, len(first))
    for _ in range(3):
        ao = .4 * ao + .6 * np.bincount(a, w * ao[b], len(first)) / np.maximum(total, 1e-9)
    return ao[inv]


class Glb:
    def __init__(self):
        self.bin = bytearray()
        self.j = {"asset": {"version": "2.0", "generator": "tallinn-winter-beater tools/car"}, "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "meshes": [],
                  "materials": [], "accessors": [], "bufferViews": [], "buffers": []}
        self.mats = {}

    def view(self, a, target, comp, kind, norm=False, bounds=False):
        while len(self.bin) % 4:
            self.bin.append(0)
        off = len(self.bin)
        self.bin += a.tobytes()
        stride = a.strides[0] if target == 34962 else None
        v = {"buffer": 0, "byteOffset": off, "byteLength": a.nbytes, "target": target}
        if stride:
            v["byteStride"] = stride
        self.j["bufferViews"].append(v)
        acc = {"bufferView": len(self.j["bufferViews"]) - 1, "componentType": comp, "count": a.size if target == 34963 else len(a), "type": kind}
        if norm:
            acc["normalized"] = True
        if bounds:
            acc["min"], acc["max"] = a.min(0).tolist(), a.max(0).tolist()
        self.j["accessors"].append(acc)
        return len(self.j["accessors"]) - 1

    def material(self, name):
        if name not in self.mats:
            self.mats[name] = len(self.mats)
            self.j["materials"].append({"name": name})
        return self.mats[name]

    def node(self, name, faces, scene, at=(0, 0, 0), only_out=()):
        prims, count = [], 0
        for mat, (p, n) in sorted(faces.items()):
            p, n = p.reshape(-1, 3), n.reshape(-1, 3)
            ao = soft_occlusion(scene, p, n) if scene is not None else np.ones(len(p))
            p, n, ao, t = index(p, n, ao)
            count += len(t)
            # Two bytes each: gentle curves show bands with one.
            nq = np.zeros((len(n), 4), "<i2")
            nq[:, :3] = np.round(n * 32767)
            col = np.full((len(n), 4), 255, "u1")
            col[:, :3] = np.round(np.clip(ao, 0, 1) * 255)[:, None]
            idx = t.astype("u2" if len(p) < 65536 else "u4").ravel()
            prims.append({"attributes": {"POSITION": self.view(p.astype("f4"), 34962, 5126, "VEC3", bounds=True), "NORMAL": self.view(nq, 34962, 5122, "VEC3", True),
                                         "COLOR_0": self.view(col, 34962, 5121, "VEC4", True)},
                          "indices": self.view(idx, 34963, 5123 if idx.dtype == np.uint16 else 5125, "SCALAR"), "material": self.material(mat)})
        self.j["meshes"].append({"name": name, "primitives": prims})
        self.j["nodes"].append({"name": name, "mesh": len(self.j["meshes"]) - 1, "translation": list(at)})
        self.j["scenes"][0]["nodes"].append(len(self.j["nodes"]) - 1)
        print(f"  {name}: {count} triangles, {len(prims)} materials")

    def mark(self, name, pose, extras=None):
        """A named place without a shape, for what the game draws itself."""
        self.j["nodes"].append({"name": name, **pose, **({"extras": extras} if extras else {})})
        self.j["scenes"][0]["nodes"].append(len(self.j["nodes"]) - 1)

    def save(self, path):
        while len(self.bin) % 4:
            self.bin.append(0)
        self.j["buffers"] = [{"byteLength": len(self.bin)}]
        js = json.dumps(self.j, separators=(",", ":")).encode()
        js += b" " * (-len(js) % 4)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(js) + len(self.bin)) + struct.pack("<I4s", len(js), b"JSON") + js
                         + struct.pack("<I4s", len(self.bin), b"BIN\0") + bytes(self.bin))
        print(f"{path}: {path.stat().st_size / 1024:.0f} KB")


def join(shop, solids):
    out = {}
    for s in solids:
        for k, (p, n) in shop.faces(s).items():
            out.setdefault(k, []).append((p, n))
    return {k: (np.concatenate([a for a, _ in v]), np.concatenate([b for _, b in v])) for k, v in out.items()}


def outer_only(faces, field):
    """A pane is one sheet: keep the faces that look out of the body."""
    from shape import gradient
    p, n = faces["glass"]
    c = p.mean(1)
    f = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    f /= np.linalg.norm(f, axis=1)[:, None]
    keep = ((gradient(field, c) * f).sum(1) > .8) & (np.abs(field(*c.T) + .006) < .004)
    return {"glass": (p[keep], n[keep])}


def line_cabin(faces, field):
    """The hollow of the shell is one surface: roof and posts in light cloth, carpet on the floor."""
    p, n = faces.pop("interior")
    # Walls of the window cuts that lie deeper than the rubber are lining too.
    q, m = faces["trim"]
    c = q.mean(1)
    k = (c[:, 1] > .85) & (c[:, 2] > -1.1) & (c[:, 2] < 1.9) & (field(*c.T) < -.013)
    faces["trim"] = q[~k], m[~k]
    p, n = np.concatenate([p, q[k]]), np.concatenate([n, m[k]])
    c, up = p.mean(1), n.mean(1)[:, 1]
    # The line between dark and light follows the sill of the side windows.
    roof, floor = c[:, 1] > np.interp(c[:, 2], (-.62, .9, 1.2), (.965, .985, 1.04)), (c[:, 1] < .40) & (up > .3)
    for name, k in (("liner", roof), ("carpet", floor), ("interior", ~(roof | floor))):
        q = faces.get(name, (p[:0], n[:0]))
        faces[name] = (np.concatenate([q[0], p[k]]), np.concatenate([q[1], n[k]]))
    return faces


def main(name):
    t0 = time.time()
    car = {"e36": e36}[name]
    shop, parts, glass, solids = car.build()
    print(f"solids {time.time() - t0:.0f} s")
    body = line_cabin(join(shop, parts), car.body)
    inside = join(shop, solids)
    glazing = outer_only(shop.faces(glass), car.body)
    ground = np.array([[[-6, 0, -6], [-6, 0, 6], [6, 0, 6]], [[-6, 0, -6], [6, 0, 6], [6, 0, -6]]], float)
    solid = [p for k, (p, _) in {**body}.items()] + [p for p, _ in inside.values()]
    g = Glb()
    g.node("body", body, solid + [ground])
    g.node("cabin", inside, solid)
    g.node("glass", glazing, None)
    g.node("snow", join(shop, [car.snow(shop)]), None)
    w = join(shop, car.wheel(shop))
    g.node("wheel", w, [p for p, _ in w.values()])
    rim = join(shop, cabin.steering_wheel(shop))
    g.node("steering", rim, [p for p, _ in rim.values()], at=cabin.WHEEL_AT)
    x, y, w, h = cabin.FACIA
    g.mark("facia", cabin.STACK.node(x, y, -.0058), {"size": [w, h]})
    g.mark("dials", cabin.DIALS.node(0, 0, .0035), {"size": [.364, .104]})
    g.save(OUT / f"{name}.glb")
    print(f"{time.time() - t0:.0f} s")


if __name__ == "__main__":
    main(*(sys.argv[1:] or ["e36"]))
