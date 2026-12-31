"""Renders the application icon as a small 3D scene: a thick glossy tile with a sunken face,
and an open gold folder standing in front of it, turned so that its depth shows. The light
comes from the upper left; shadows and shading are computed, not painted.

Writes assets/icon.png (512), icon.ico (16..256), icon.icns and drag.png. Needs Pillow and
NumPy, takes about a minute: python scripts/generate_icons.py [size of a quick preview]
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

OUT = Path(__file__).resolve().parents[1] / "assets"
SIZE = 512
SCALE = 3  # rays per pixel along each side
HALF = 1.0  # the picture reaches from -HALF to HALF; x right, y up, z towards the viewer

LIGHT = np.array([-0.50, 0.74, 0.86], np.float32)
LIGHT /= np.linalg.norm(LIGHT)
VIEW = np.array([0, 0, 1], np.float32)


def turn(yaw, pitch, roll=0.0):
    y, p, r = np.radians([yaw, pitch, roll])
    around_y = np.array([[np.cos(y), 0, np.sin(y)], [0, 1, 0], [-np.sin(y), 0, np.cos(y)]])
    around_x = np.array([[1, 0, 0], [0, np.cos(p), -np.sin(p)], [0, np.sin(p), np.cos(p)]])
    around_z = np.array([[np.cos(r), -np.sin(r), 0], [np.sin(r), np.cos(r), 0], [0, 0, 1]])
    return (around_x @ around_y @ around_z).astype(np.float32)


class Frame:
    """A place in the scene with its own axes."""

    def __init__(self, at, axes, parent=None, size=1.0):
        self.at, self.axes, self.parent, self.size = np.array(at, np.float32), axes, parent, size

    def local(self, p):
        if self.parent:
            p = self.parent.local(p)
        return (p - self.at) @ self.axes / self.size


def slab(p, center, half, corner, edge):
    """Distance to a flat box with round corners (seen from the front) and round edges."""
    qx = np.abs(p[:, 0] - center[0]) - (half[0] - corner)
    qy = np.abs(p[:, 1] - center[1]) - (half[1] - corner)
    flat = np.minimum(np.maximum(qx, qy), 0) + np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) - corner + edge
    deep = np.abs(p[:, 2] - center[2]) - half[2] + edge
    return np.minimum(np.maximum(flat, deep), 0) + np.hypot(np.maximum(flat, 0), np.maximum(deep, 0)) - edge


def melt(a, b, k):
    """The nearer of two shapes, with the crease between them filled."""
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * 0.25


def carve(a, b, k):
    return -melt(-a, b, k)


TILE = Frame((0, 0.015, -0.30), turn(-7, 9))
FOLDER = Frame((0.02, -0.02, 0.34), turn(-27, 17), size=1.14)
FRONT = Frame((0, -0.40, 0.12), turn(0, 13), FOLDER)  # hinged at the bottom, leaning open


def tile(p):
    q = TILE.local(p)
    body = slab(q, (0, 0, 0), (0.86, 0.86, 0.17), 0.36, 0.085)
    return carve(body, slab(q, (0, 0, 0.24), (0.745, 0.745, 0.15), 0.27, 0.07), 0.05)


def back(p):
    q = FOLDER.local(p)
    board = slab(q, (0, -0.05, -0.05), (0.56, 0.36, 0.045), 0.08, 0.035)
    return melt(board, slab(q, (-0.31, 0.27, -0.05), (0.25, 0.14, 0.045), 0.08, 0.035), 0.05)


def paper(p):
    q = FOLDER.local(p)
    return np.minimum(slab(q, (0.0, 0.0, 0.015), (0.485, 0.335, 0.014), 0.04, 0.012), slab(q, (0.02, -0.05, 0.065), (0.485, 0.335, 0.014), 0.04, 0.012))


def front(p):
    return slab(FRONT.local(p), (0, 0.27, 0), (0.60, 0.29, 0.055), 0.09, 0.045)


ROWS = ((0.40, 0.29), (0.27, 0.21), (0.14, 0.12))


def dots(p):
    q = FRONT.local(p)
    return np.minimum.reduce([slab(q, (-0.41, y, 0.05), (0.052, 0.052, 0.045), 0.052, 0.035) for y, _ in ROWS])


def bars(p):
    q = FRONT.local(p)
    return np.minimum.reduce([slab(q, (-0.27 + w, y, 0.05), (w, 0.036, 0.04), 0.036, 0.03) for y, w in ROWS])


PARTS = (tile, back, paper, front, dots, bars)


def distances(p):
    return np.stack([part(p) for part in PARTS])


def nearest(p):
    return distances(p).min(axis=0)


def march(starts, way, reach, steps=110):
    """How far each ray gets. `soft` is how narrowly it missed things, for soft shadows."""
    far = np.zeros(len(starts), np.float32)
    soft = np.ones(len(starts), np.float32)
    hit = np.zeros(len(starts), bool)
    live = np.arange(len(starts))
    for _ in range(steps):
        if not len(live):
            break
        d = nearest(starts[live] + far[live, None] * way)
        soft[live] = np.minimum(soft[live], np.clip(0.5 + 7 * d / np.maximum(far[live], 0.05), 0, 1))
        struck = d < 0.0006
        hit[live[struck]] = True
        far[live] += np.maximum(d, 0.0006) * 0.92
        live = live[~struck & (far[live] < reach)]
    return far, hit, soft


def normals(p):
    e = 0.0015
    signs = np.array([[1, -1, -1], [-1, -1, 1], [-1, 1, -1], [1, 1, 1]], np.float32)
    n = sum(s * nearest(p + s * e)[:, None] for s in signs)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)


def blend(a, b, t):
    return np.array(a, np.float32) * (1 - t[:, None]) + np.array(b, np.float32) * t[:, None]


def paint(p, part):
    """The colour of each point before light, in linear terms, and how much it shines."""
    down = np.clip(0.5 - p[:, 1] * 0.6, 0, 1)
    color = blend((0.16, 0.50, 1.0), (0.015, 0.10, 0.52), np.clip(down + p[:, 0] * 0.16, 0, 1))
    shine = np.full(len(p), 0.55, np.float32)
    for index, (top, low, gloss) in {
        1: ((0.93, 0.43, 0.03), (0.72, 0.26, 0.01), 0.30),
        2: ((0.97, 0.98, 1.0), (0.86, 0.91, 1.0), 0.10),
        3: ((1.0, 0.70, 0.11), (1.0, 0.47, 0.02), 0.50),
        4: ((0.03, 0.22, 0.86), (0.02, 0.14, 0.66), 0.75),
        5: ((0.40, 0.15, 0.01), (0.32, 0.11, 0.01), 0.35),
    }.items():
        mine = part == index
        color[mine] = blend(top, low, down[mine])
        shine[mine] = gloss
    return color, shine[:, None]


def render(size):
    n = size * SCALE
    line = (np.arange(n, dtype=np.float32) + 0.5) / n * 2 * HALF - HALF
    x, y = np.meshgrid(line, -line)
    starts = np.stack([x.ravel(), y.ravel(), np.full(n * n, 1.5, np.float32)], axis=1)
    far, hit, _ = march(starts, -VIEW, 3.2)
    p = starts[hit] - far[hit, None] * VIEW
    normal = normals(p)
    part = distances(p).argmin(axis=0)
    color, shine = paint(p, part)

    lit = np.clip(normal @ LIGHT, 0, 1)
    _, _, soft = march(p + normal * 0.012, LIGHT, 1.7, 60)
    shadow = np.where(lit > 0, soft * soft * (3 - 2 * soft), 0)
    open_sky = np.ones(len(p), np.float32)
    for step, weight in ((0.03, 5.0), (0.08, 2.4), (0.17, 1.2)):
        open_sky -= weight * np.maximum(step - nearest(p + normal * step), 0)
    open_sky = np.clip(open_sky, 0.25, 1)

    half = LIGHT + VIEW
    half /= np.linalg.norm(half)
    facing = np.clip(normal @ half, 0, 1)
    spark = (facing**90 * 0.9 + facing**14 * 0.16) * shadow
    rim = (1 - np.clip(normal[:, 2], 0, 1)) ** 3 * np.clip(0.4 + normal[:, 1], 0, 1)
    sky = 0.40 + 0.22 * normal[:, 1] + 0.10 * normal[:, 2]
    light = (sky * open_sky)[:, None] * np.array([0.92, 0.98, 1.10], np.float32) + (lit * shadow)[:, None] * np.array([1.12, 1.06, 0.98], np.float32) * 0.95
    out = color * light + shine * (spark + 0.45 * rim * open_sky)[:, None]
    out = np.clip(out, 0, None)
    out = np.where(out > 0.8, 0.8 + 0.2 * (1 - np.exp(-(out - 0.8) / 0.2)), out) ** (1 / 2.2)

    # Averaged with the coverage counted in, so that the rim takes no colour from outside.
    flat = np.zeros((n * n, 4), np.float32)
    flat[hit, :3], flat[hit, 3] = out, 1
    small = flat.reshape(size, SCALE, size, SCALE, 4).mean(axis=(1, 3))
    small[..., :3] /= np.maximum(small[..., 3:], 1e-6)
    image = Image.fromarray((np.clip(small, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")

    ground = Image.new("RGBA", image.size, (4, 16, 44, 0))
    fallen = Image.new("L", image.size, 0)
    fallen.paste(image.getchannel("A").point(lambda v: v * 95 // 255), (0, size // 50))
    ground.putalpha(fallen.filter(ImageFilter.GaussianBlur(size / 46)))
    ground.alpha_composite(image)
    return ground


def main() -> None:
    if len(sys.argv) > 1:
        render(int(sys.argv[1])).save(sys.argv[2])
        return
    OUT.mkdir(exist_ok=True)
    icon = render(SIZE)
    icon.save(OUT / "icon.png")
    icon.save(OUT / "icon.ico", sizes=[(n, n) for n in (16, 20, 24, 32, 40, 48, 64, 128, 256)])
    icon.save(OUT / "icon.icns")
    icon.resize((48, 48), Image.LANCZOS).save(OUT / "drag.png")  # under the pointer while dragging out
    print("assets/icon.png, icon.ico, icon.icns, drag.png")


if __name__ == "__main__":
    main()
