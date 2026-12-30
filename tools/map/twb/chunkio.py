"""TWB chunk container: gzip( magic, u32 header size, JSON header, arrays ).

The header maps a section name to [dtype, byte offset, element count]. Readers
skip names they do not know, so sections can be added without a version bump.
"""
import gzip
import json

import numpy as np

MAGIC = b"TWB1"
DTYPES = {"u1": "Uint8Array", "u2": "Uint16Array", "i2": "Int16Array", "u4": "Uint32Array", "f4": "Float32Array"}
XY_SCALE = 64  # 1/64 m in int16: +-512 m around the chunk corner


def write_chunk(path, sections, meta):
    offset, table, blobs = 0, {}, []
    for name, arr in sections.items():
        arr = np.ascontiguousarray(arr)
        code = arr.dtype.str[1:]
        assert code in DTYPES, (name, arr.dtype)
        raw = arr.astype(arr.dtype.newbyteorder("<")).tobytes()
        table[name] = [code, offset, int(arr.size)]
        raw += b"\0" * (-len(raw) % 4)
        blobs.append(raw)
        offset += len(raw)
    head = json.dumps({**meta, "sections": table}, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    data = MAGIC + len(head).to_bytes(4, "little") + head + b"".join(blobs)
    path.write_bytes(gzip.compress(data, 9, mtime=0))
    return path.stat().st_size


def pack_xy(coords, cx, cz, chunk):
    """Pipeline metres to chunk-local game metres (x east, z south), int16."""
    c = np.asarray(coords, float).reshape(-1, 2)
    x = (c[:, 0] - cx * chunk) * XY_SCALE
    z = (-c[:, 1] - cz * chunk) * XY_SCALE
    return np.clip(np.rint(np.column_stack([x, z])), -32768, 32767).astype("i2").ravel()


def pack_rings(rings, cx, cz, chunk):
    """(flat xy, ring sizes)"""
    if not rings:
        return np.zeros(0, "i2"), np.zeros(0, "u2")
    return (np.concatenate([pack_xy(r, cx, cz, chunk) for r in rings]),
            np.array([len(r) for r in rings], "u2"))
