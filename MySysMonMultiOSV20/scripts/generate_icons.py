"""Generate the MySysMon application icon and the tray menu glyphs.

The application icon is one rounded tile, lit from the upper left so the
background itself has depth. A gauge sits in the middle: a white track, an arc
that runs from green to amber, a needle, and a pulse line under it - the same
pieces the window draws for a reading. The canvas edge stays transparent.
"""

from __future__ import annotations

import math
import struct
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets"
SIZE = 512


def _light_dir() -> tuple[float, float, float]:
    lx, ly, lz = -0.55, -0.62, 0.56
    length = math.sqrt(lx * lx + ly * ly + lz * lz)
    return lx / length, ly / length, lz / length


def _shade(nx: float, ny: float, nz: float, base: tuple[int, int, int], light: tuple[float, float, float]) -> tuple[int, int, int, int]:
    lx, ly, lz = light
    diff = max(0.0, nx * lx + ny * ly + nz * lz)
    # Ambient is low so the top-left key light reads clearly.
    ambient = 0.18
    intensity = ambient + diff * 0.95
    spec = max(0.0, nx * lx + ny * ly + nz * lz) ** 28
    r = min(255, int(base[0] * intensity + 255 * spec))
    g = min(255, int(base[1] * intensity + 245 * spec))
    b = min(255, int(base[2] * intensity + 220 * spec))
    return r, g, b, 255


def add_glow(img: Image.Image, cx: int, cy: int, radius: int) -> None:
    """Soft upper-left shine, kept inside the canvas and off the outer edge."""
    glow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(glow)
    gx = cx - int(radius * 0.38)
    gy = cy - int(radius * 0.42)
    gr = int(radius * 0.42)
    draw.ellipse((gx - gr, gy - gr, gx + gr, gy + gr), fill=(255, 252, 235, 210))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=max(2, radius // 10)))
    img.alpha_composite(glow)


def _clear_margin(img: Image.Image, pad: int) -> None:
    px = img.load()
    w, h = img.size
    for y in range(h):
        for x in range(w):
            if x < pad or y < pad or x >= w - pad or y >= h - pad:
                px[x, y] = (0, 0, 0, 0)


def _tile_mask(margin: int, radius: int) -> Image.Image:
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (margin, margin, SIZE - margin - 1, SIZE - margin - 1),
        radius=radius,
        fill=255,
    )
    return mask


def _mix(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return tuple(int(a[i] * (1 - t) + b[i] * t) for i in range(3))


def draw_tile(img: Image.Image, margin: int = 56, radius: int = 104) -> Image.Image:
    """One rounded tile. Upper left is lit, lower right falls away."""
    mask = _tile_mask(margin, radius)
    tile = Image.new("RGBA", img.size, (0, 0, 0, 0))
    px = tile.load()
    mp = mask.load()
    x0, y0 = margin, margin
    x1, y1 = SIZE - margin - 1, SIZE - margin - 1
    span = max(x1 - x0, 1)
    light = (170, 214, 255)
    mid = (52, 118, 220)
    deep = (22, 44, 120)
    rim = 28
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            if mp[x, y] == 0:
                continue
            t = min(1.0, max(0.0, ((x - x0) / span) * 0.42 + ((y - y0) / span) * 0.72))
            color = _mix(light, mid, t * 2) if t < 0.5 else _mix(mid, deep, (t - 0.5) * 2)
            edge = min(x - x0, y - y0, x1 - x, y1 - y)
            if edge < rim:
                toward_light = -(((x - x0) / span) - 0.5 + ((y - y0) / span) - 0.5)
                lift = toward_light * (1 - edge / rim) * 36
                color = tuple(min(255, max(0, int(channel + lift))) for channel in color)
            px[x, y] = (*color, 255)
    sheen = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(sheen).ellipse((margin + 8, margin - 10, margin + 250, margin + 210), fill=(255, 255, 255, 78))
    sheen = sheen.filter(ImageFilter.GaussianBlur(radius=22))
    sheen.putalpha(ImageChops.multiply(sheen.getchannel("A"), mask))
    tile.alpha_composite(sheen)
    img.alpha_composite(tile)
    return mask


def _round_line(draw: ImageDraw.ImageDraw, x0: float, y0: float, x1: float, y1: float, width: int, color: tuple[int, int, int, int]) -> None:
    draw.line((x0, y0, x1, y1), fill=color, width=width)
    radius = width / 2
    draw.ellipse((x0 - radius, y0 - radius, x0 + radius, y0 + radius), fill=color)
    draw.ellipse((x1 - radius, y1 - radius, x1 + radius, y1 + radius), fill=color)


def draw_gauge(img: Image.Image) -> None:
    """A gauge with a needle and a pulse line, inside 120..392 x 130..400."""
    cx, cy, r = 256, 268, 116
    shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).ellipse((cx - r, cy - r + 14, cx + r, cy + r + 14), outline=(8, 20, 60, 110), width=34)
    img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(radius=8)))

    art = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(art)
    box = (cx - r, cy - r, cx + r, cy + r)
    # The track runs 270 degrees, open at the bottom.
    d.arc(box, start=135, end=405, fill=(236, 244, 255, 255), width=30)
    # The reading: green, then yellow, then amber, about two thirds of the way round.
    stops = ((135, 205, (48, 214, 128, 255)), (205, 260, (190, 226, 60, 255)), (260, 318, (255, 184, 40, 255)))
    for start, end, color in stops:
        d.arc((cx - r + 4, cy - r + 4, cx + r - 4, cy + r - 4), start=start, end=end, fill=color, width=22)
    # Tick marks inside the track.
    for index in range(7):
        angle = math.radians(135 + index * 45)
        x0, y0 = cx + math.cos(angle) * (r - 34), cy + math.sin(angle) * (r - 34)
        x1, y1 = cx + math.cos(angle) * (r - 50), cy + math.sin(angle) * (r - 50)
        _round_line(d, x0, y0, x1, y1, 7, (226, 236, 255, 230))
    img.alpha_composite(art)

    needle = Image.new("RGBA", img.size, (0, 0, 0, 0))
    nd = ImageDraw.Draw(needle)
    angle = math.radians(300)
    tip = (cx + math.cos(angle) * (r - 26), cy + math.sin(angle) * (r - 26))
    _round_line(nd, cx, cy, tip[0], tip[1], 14, (255, 92, 92, 255))
    nd.ellipse((cx - 22, cy - 22, cx + 22, cy + 22), fill=(255, 255, 255, 255))
    nd.ellipse((cx - 10, cy - 10, cx + 10, cy + 10), fill=(255, 92, 92, 255))
    img.alpha_composite(needle)

    # A pulse line across the open bottom of the gauge.
    pulse = Image.new("RGBA", img.size, (0, 0, 0, 0))
    pd = ImageDraw.Draw(pulse)
    points = [(166, 360), (214, 360), (232, 330), (254, 392), (276, 344), (292, 360), (346, 360)]
    for a, b in zip(points, points[1:]):
        _round_line(pd, a[0], a[1], b[0], b[1], 12, (120, 240, 200, 255))
    img.alpha_composite(pulse)

    shine = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(shine).ellipse((cx - 96, cy - 104, cx - 26, cy - 54), fill=(255, 255, 255, 120))
    img.alpha_composite(shine.filter(ImageFilter.GaussianBlur(radius=12)))


def make_app_icon() -> Image.Image:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    mask = draw_tile(img)
    draw_gauge(img)
    clipped = Image.new("RGBA", img.size, (0, 0, 0, 0))
    clipped.paste(img, mask=mask)
    _clear_margin(clipped, 8)
    return clipped


def write_icns(path: Path, master: Image.Image) -> None:
    """ICNS container storing PNG images (Apple icon types ic07-ic10)."""
    types = {128: b"ic07", 256: b"ic08", 512: b"ic09", 1024: b"ic10"}
    chunks: list[bytes] = []
    for size, tag in types.items():
        im = master.resize((size, size), Image.Resampling.LANCZOS)
        import io

        buf = io.BytesIO()
        im.save(buf, format="PNG")
        data = buf.getvalue()
        chunks.append(tag + struct.pack(">I", len(data) + 8) + data)
    body = b"".join(chunks)
    path.write_bytes(b"icns" + struct.pack(">I", len(body) + 8) + body)


def save_ico(path: Path, master: Image.Image) -> None:
    sizes = [16, 24, 32, 48, 64, 128, 256]
    images = [master.resize((s, s), Image.Resampling.LANCZOS) for s in sizes]
    images[-1].save(path, format="ICO", sizes=[(s, s) for s in sizes], append_images=images[:-1])


def _menu() -> tuple[Image.Image, ImageDraw.ImageDraw]:
    img = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img)


def write_menu_icons() -> None:
    """Filled tray-menu glyphs. Each command uses its own bright colours."""
    folder = OUT / "menu"
    if folder.exists():
        for old in folder.glob("*.png"):
            old.unlink()
    folder.mkdir(parents=True, exist_ok=True)
    icons: dict[str, Image.Image] = {}
    sky = (48, 148, 255, 255)
    paper = (255, 252, 245, 255)
    red = (226, 64, 74, 255)
    green = (32, 176, 96, 255)
    orange = (255, 140, 36, 255)
    blue = (36, 112, 230, 255)
    gold = (244, 176, 40, 255)
    teal = (16, 168, 176, 255)
    white = (255, 255, 255, 255)

    img, draw = _menu()
    draw.rounded_rectangle((4, 5, 28, 27), radius=4, fill=sky)
    draw.rectangle((4, 5, 28, 13), fill=(20, 110, 220, 255))
    draw.rounded_rectangle((8, 16, 20, 23), radius=2, fill=white)
    icons["show"] = img

    # CPU: a chip with pins.
    img, draw = _menu()
    for offset in (9, 14, 19, 24):
        draw.rectangle((offset - 1, 2, offset + 1, 29), fill=(120, 136, 152, 255))
        draw.rectangle((2, offset - 1, 29, offset + 1), fill=(120, 136, 152, 255))
    draw.rounded_rectangle((6, 6, 26, 26), radius=3, fill=blue)
    draw.rounded_rectangle((11, 11, 21, 21), radius=2, fill=sky)
    icons["cpu"] = img

    img, draw = _menu()
    draw.arc((5, 5, 27, 27), start=40, end=310, fill=sky, width=4)
    draw.polygon([(20, 4), (29, 5), (23, 13)], fill=orange)
    icons["refresh"] = img

    # Cores: four small chips in a grid.
    img, draw = _menu()
    for x, y, color in ((3, 3, green), (17, 3, sky), (3, 17, gold), (17, 17, orange)):
        draw.rounded_rectangle((x, y, x + 12, y + 12), radius=3, fill=color)
    icons["cores"] = img

    # Processes: a list with coloured bars.
    img, draw = _menu()
    draw.rounded_rectangle((3, 4, 29, 28), radius=4, fill=paper, outline=blue, width=2)
    for y, width, color in ((9, 18, green), (15, 12, gold), (21, 15, red)):
        draw.rectangle((7, y, 7 + width, y + 3), fill=color)
    icons["process"] = img

    # Disk: a drive with a light.
    img, draw = _menu()
    draw.rounded_rectangle((3, 8, 29, 25), radius=4, fill=(96, 112, 140, 255))
    draw.rounded_rectangle((5, 10, 27, 17), radius=3, fill=(150, 166, 190, 255))
    draw.ellipse((22, 19, 26, 23), fill=green)
    icons["disk"] = img

    # Network: arrows down and up.
    img, draw = _menu()
    draw.rectangle((8, 4, 12, 20), fill=green)
    draw.polygon([(3, 18), (17, 18), (10, 28)], fill=green)
    draw.rectangle((20, 12, 24, 28), fill=sky)
    draw.polygon([(15, 14), (29, 14), (22, 4)], fill=sky)
    icons["network"] = img

    # System: a monitor with a stand.
    img, draw = _menu()
    draw.rounded_rectangle((3, 4, 29, 22), radius=3, fill=blue)
    draw.rectangle((6, 7, 26, 19), fill=sky)
    draw.rectangle((14, 22, 18, 26), fill=(120, 136, 152, 255))
    draw.rounded_rectangle((9, 26, 23, 29), radius=1, fill=(120, 136, 152, 255))
    icons["system"] = img





    img, draw = _menu()
    draw.rectangle((9, 3, 23, 12), fill=paper, outline=sky, width=2)
    draw.rounded_rectangle((4, 10, 28, 20), radius=3, fill=blue)
    draw.rectangle((13, 16, 19, 20), fill=white)
    draw.rectangle((10, 18, 22, 28), fill=paper, outline=sky, width=2)
    icons["print"] = img

    img, draw = _menu()
    draw.rounded_rectangle((10, 8, 28, 28), radius=3, fill=teal)
    draw.rounded_rectangle((4, 4, 22, 24), radius=3, fill=paper, outline=sky, width=2)
    icons["copy"] = img

    img, draw = _menu()
    draw.arc((7, 7, 26, 26), start=200, end=30, fill=orange, width=4)
    draw.polygon([(5, 8), (5, 18), (13, 13)], fill=orange)
    icons["undo"] = img

    img, draw = _menu()
    draw.arc((6, 7, 25, 26), start=150, end=340, fill=orange, width=4)
    draw.polygon([(27, 8), (27, 18), (19, 13)], fill=orange)
    icons["redo"] = img

    img, draw = _menu()
    draw.rounded_rectangle((7, 8, 25, 28), radius=3, fill=paper, outline=blue, width=2)
    draw.rounded_rectangle((11, 3, 21, 11), radius=2, fill=gold)
    draw.rectangle((10, 15, 22, 18), fill=sky)
    draw.rectangle((10, 21, 18, 24), fill=green)
    icons["paste"] = img

    img, draw = _menu()
    nut = []
    for index in range(6):
        angle = math.radians(-90 + index * 60)
        nut.append((16 + 13 * math.cos(angle), 16 + 13 * math.sin(angle)))
    draw.polygon(nut, fill=(255, 186, 48, 255), outline=(214, 130, 20, 255))
    pixels = img.load()
    for y in range(32):
        for x in range(32):
            if (x - 16) ** 2 + (y - 16) ** 2 <= 20:
                pixels[x, y] = (0, 0, 0, 0)
    icons["settings"] = img

    img, draw = _menu()
    draw.ellipse((4, 4, 28, 28), fill=sky)
    draw.ellipse((14, 8, 18, 12), fill=white)
    draw.rounded_rectangle((14, 14, 18, 24), radius=1, fill=white)
    icons["about"] = img

    img, draw = _menu()
    draw.rounded_rectangle((5, 5, 18, 27), radius=2, fill=blue)
    draw.polygon([(14, 12), (28, 16), (14, 20)], fill=red)
    draw.rectangle((8, 15, 18, 18), fill=red)
    icons["exit"] = img

    # New window: a window with a green plus.
    img, draw = _menu()
    draw.rounded_rectangle((2, 4, 21, 20), radius=3, fill=sky)
    draw.line((2, 9, 21, 9), fill=white, width=2)
    draw.ellipse((17, 16, 30, 29), fill=green)
    draw.rectangle((22, 19, 25, 26), fill=white)
    draw.rectangle((20, 21, 27, 24), fill=white)
    icons["window"] = img

    # One window in the list: a purple board with a pulse line.
    img, draw = _menu()
    draw.rounded_rectangle((3, 4, 29, 28), radius=4, fill=(124, 92, 255, 255))
    draw.line((3, 10, 29, 10), fill=white, width=2)
    draw.line((8, 23, 13, 18), fill=gold, width=3)
    draw.line((13, 18, 17, 21), fill=gold, width=3)
    draw.line((17, 21, 24, 14), fill=gold, width=3)
    icons["board"] = img

    for name, picture in icons.items():
        picture.save(folder / f"{name}.png")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    app = make_app_icon()
    app.save(OUT / "icon.png")
    save_ico(OUT / "icon.ico", app)
    write_icns(OUT / "icon.icns", app)
    write_menu_icons()
    print(f"wrote icons in {OUT}")


if __name__ == "__main__":
    main()
