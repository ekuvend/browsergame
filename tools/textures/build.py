"""Packs free photo textures and sky photos into what the game loads.

    python3 -I tools/textures/build.py ENVIROPACKS MAVRODIEV OUT

ENVIROPACKS: unpacked npm package aframe-enviropacks 0.10.0
MAVRODIEV:   unpacked npm package com.mavrodiev.asset-library 1.4.0
Everything taken from them is CC0 (Poly Haven, ambientCG); see CREDITS.md.

surfaces.webp  grey, one row of four squares per material: normal x, normal z,
               brightness against the mean of the material, height.
sky_*.webp     upper half of a sky, radiance = SKY_MAX * (v / 255) ** 2.2
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 512
SKY_MAX = 8.0


def grey(path, size=SIZE):
    return np.asarray(Image.open(path).convert('RGB').resize((size, size), Image.LANCZOS), np.float32) / 255


def integrate(nx, ny):
    """Height whose slope the normals describe; the tile repeats, so a Fourier transform does it."""
    h, w = nx.shape
    fx, fy = np.meshgrid(np.fft.fftfreq(w) * 2 * np.pi, np.fft.fftfreq(h) * 2 * np.pi)
    k = fx ** 2 + fy ** 2
    k[0, 0] = 1
    near = k / (k + (2 * np.pi * 4 / w) ** 2)   # swells wider than a quarter tile would show the repeat
    z = np.fft.ifft2(near * (1j * fx * np.fft.fft2(nx) + 1j * fy * np.fft.fft2(ny)) / k).real
    lo, hi = np.percentile(z, [1, 99])
    return np.clip((z - lo) / (hi - lo), 0, 1)


def surfaces(env, mav, out):
    poly, amb, a = mav / 'Textures/PolyHaven', mav / 'Textures/ambientCG', env / 'asset'
    # colour, normal, does green point up the picture?
    rows = [
        ('snow', a / 'Snow003_2K-JPG/Snow003_2K_Color.jpg', a / 'Snow003_2K-JPG/Snow003_2K_Normal.jpg', True),
        ('crust', poly / 'snow_02/snow_02_diff_1k.jpg', poly / 'snow_02/snow_02_nor_gl_1k.jpg', True),
        ('asphalt', poly / 'clean_asphalt/clean_asphalt_diff_1k.jpg', poly / 'clean_asphalt/clean_asphalt_nor_gl_1k.jpg', True),
        ('pavers', poly / 'concrete_pavement_02/concrete_pavement_02_diff_1k.jpg', poly / 'concrete_pavement_02/concrete_pavement_02_nor_gl_1k.jpg', True),
        ('brick', amb / 'Bricks051/Bricks051_1K-JPG_Color.jpg', amb / 'Bricks051/Bricks051_1K-JPG_NormalGL.jpg', True),
        ('plaster', poly / 'plaster_grey_04/plaster_grey_04_diff_1k.jpg', poly / 'plaster_grey_04/plaster_grey_04_nor_gl_1k.jpg', True),
        ('concrete', amb / 'Concrete034/Concrete034_1K-JPG_Color.jpg', amb / 'Concrete034/Concrete034_1K-JPG_NormalGL.jpg', True),
        ('stone', amb / 'Bricks060/Bricks060_1K-JPG_Color.jpg', amb / 'Bricks060/Bricks060_1K-JPG_NormalGL.jpg', True),
        ('bark', a / 'bark_brown_02_2k_jpg/bark_brown_02_diff_2k.jpg', a / 'bark_brown_02_2k_jpg/bark_brown_02_nor_2k.jpg', False),
        ('boards', a / 'brown_planks_04_2k_jpg/brown_planks_04_diff_2k.jpg', a / 'brown_planks_04_2k_jpg/brown_planks_04_nor_2k.jpg', False),
        ('soil', poly / 'forrest_ground_01/forrest_ground_01_diff_1k.jpg', poly / 'forrest_ground_01/forrest_ground_01_nor_gl_1k.jpg', True),
        ('rock', poly / 'rock_face_03/rock_face_03_diff_1k.jpg', poly / 'rock_face_03/rock_face_03_nor_gl_1k.jpg', True),
    ]
    sheet = np.zeros((SIZE * len(rows), SIZE * 4), np.uint8)
    for i, (name, colour, normal, up) in enumerate(rows):
        c, n = grey(colour) ** 2.2, grey(normal) * 2 - 1
        nx, ny = n[..., 0] - n[..., 0].mean(), (n[..., 1] - n[..., 1].mean()) * (1 if up else -1)
        # Along the picture: x to the right, z down.
        nz = -ny
        light = c @ np.float32([.2126, .7152, .0722])
        height = integrate(nx, nz)
        # Slopes below ground are dark in the photo; which way is up must agree with that.
        light = light / light.mean()
        for k, v in enumerate((nx * .5 + .5, nz * .5 + .5, light * .5, height)):
            sheet[i * SIZE:(i + 1) * SIZE, k * SIZE:(k + 1) * SIZE] = np.clip(v * 255 + .5, 0, 255)
        print(f'{i:2} {name:9} tilt {np.abs(nx).mean():.3f} {np.abs(nz).mean():.3f}  light {light.std():.3f}  '
              f'height~light {np.corrcoef(height.ravel(), light.ravel())[0, 1]:.2f}')
    Image.fromarray(sheet).save(out / 'surfaces.webp', quality=84, method=6)


def read_hdr(path):
    b = path.read_bytes()
    i = b.index(b'\n\n') + 2
    j = b.index(b'\n', i)
    _, h, _, w = b[i:j].split()
    h, w, p = int(h), int(w), j + 1
    px, d = np.zeros((h, w, 4), np.uint8), np.frombuffer(b, np.uint8)
    for y in range(h):
        p += 4
        for c in range(4):
            x = 0
            while x < w:
                n = int(d[p])
                p += 1
                if n > 128:
                    px[y, x:x + n - 128, c] = d[p]
                    p, x = p + 1, x + n - 128
                else:
                    px[y, x:x + n, c] = d[p:p + n]
                    p, x = p + n, x + n
    e = px[..., 3].astype(np.float32)
    return px[..., :3] * np.exp2(e - 136)[..., None] * (e > 0)[..., None]


def sky(path, out, sun, lift, mean, holes=()):
    """`sun`: where it stands in the photo; it lands in the middle of the picture. `lift`: height in
    the photo for a height in the game, which steps over the trees on the horizon. `holes`: columns
    with a lamp post or a roof, filled from both sides."""
    a = read_hdr(path)
    h, w, _ = a.shape
    rows = h // 2
    up = (rows - np.arange(rows) - .5) / rows * 90
    y = np.clip((90 - lift(up)) / 180 * h - .5, 0, h - 1.001)
    i, f = y.astype(int), (y % 1)[:, None, None]
    top = a[i] * (1 - f) + a[i + 1] * f
    top = np.roll(top, int(round(w / 2 - sun / 360 * w)), 1)
    for x0, x1 in holes:
        x = np.arange(x0, x1)
        t = ((x - x0) / (x1 - x0))[None, :, None]
        t = t * t * (3 - 2 * t)
        top[:, x0:x1] = top[:, (2 * x0 - x) % w] * (1 - t) + top[:, (2 * x1 - x) % w] * t
    # Close to the horizon one row of the photo fills many: smear it sideways, or it shows as streaks.
    f = np.fft.rfft(top, axis=1)
    wide = np.clip(1 - up / 13, 0, 1)[:, None] * 40
    top = np.fft.irfft(f * np.exp(-.5 * (wide * np.fft.rfftfreq(w) * 2 * np.pi) ** 2)[..., None], w, 1).astype(np.float32)
    weight = np.cos(np.radians(up))[:, None, None]
    middle = np.minimum(top, np.percentile(top, 99))
    top = top * mean / ((middle * weight).sum(0).mean() / weight.sum())
    for name, lo, hi in (('0-5', 0, 5), ('20-30', 20, 30), ('60-90', 60, 90)):
        m = (up >= lo) & (up < hi)
        q = top[m].mean(0)
        print(out.name, name, 'sunward', q[w // 2 - w // 16:w // 2 + w // 16].mean(0).round(3), 'away', np.r_[q[:w // 8], q[-w // 8:]].mean(0).round(3))
    v = np.clip(top / SKY_MAX, 0, 1) ** (1 / 2.2)
    # Lossless: a lossy file turns the smooth parts into blocks.
    Image.fromarray((v * 255 + .5).clip(0, 255).astype(np.uint8)).save(out, lossless=True, quality=100, method=6)


if __name__ == '__main__':
    env, mav, out = map(Path, sys.argv[1:4])
    out.mkdir(parents=True, exist_ok=True)
    surfaces(env, mav, out)
    hdr = env / 'asset/hdris'
    sky(hdr / 'winter_lake_01_2k.hdr', out / 'sky_day.webp', 216.9, lambda e: np.where(e < 11.6, 9.3 + (e / 11.6) ** 3 * 2.3, e), .44)
    sky(hdr / 'the_sky_is_on_fire_2k.hdr', out / 'sky_dusk.webp', 239.6, lambda e: np.where(e < 30, 12.5 + e / 30 * 17.5, e), .36, [(40, 190), (1760, 1910)])
