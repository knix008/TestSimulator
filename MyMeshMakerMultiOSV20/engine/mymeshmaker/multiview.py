"""A video, or several photos, of one object → a textured mesh.

  1. Frames: decoded with OpenCV; the clip is cut into as many equal stretches
     as frames are wanted and the sharpest frame of each is taken, so motion
     blur is avoided and the views stay evenly spread.
  2. Masks: the background is removed from every frame.
  3. Cameras and depth: Depth Anything 3 looks at all views together and gives
     each one a depth map and a camera. A second look, at crops around the
     object with the first look's cameras, spends the resolution on the object.
  4. Fusion: the depth maps are averaged in a signed distance volume. What the
     masks say is background is carved away; what no camera saw stays solid,
     so the underside is closed rather than open.
  5. Texture: every texel takes the colour of the views that see it, the ones
     looking straight at the surface counting most.

Everything is PyTorch and runs on CUDA, MPS or the CPU. Cameras are OpenCV
style, world to camera: x right, y down, z forward.
"""

import io
import os

import numpy as np

from .raster_image import interpolate, rasterize_image

VIDEO_EXTENSIONS = (".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi")
MIN_VIEWS = 3
WORK_SIDE = 1280          # frames are scaled down to this before anything else
SEEN = 0.02               # depth agreement for "this view sees it", in object radii


# ── 1. Frames ─────────────────────────────────────────────
def sharpness(rgb):
    import cv2

    grey = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    scale = 480 / max(grey.shape)
    if scale < 1:
        grey = cv2.resize(grey, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    return float(cv2.Laplacian(grey, cv2.CV_64F).var())


def shrink(rgb, side=WORK_SIDE):
    import cv2

    scale = side / max(rgb.shape[:2])
    if scale >= 1:
        return np.ascontiguousarray(rgb)
    return cv2.resize(rgb, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)


def read_video(path, count, start=0.0, end=None, tick=None):
    """The sharpest frame of each of `count` equal stretches between `start`
    and `end` (seconds). Returns (frames, info)."""
    import cv2

    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise ValueError("The video could not be opened; its format may not be supported.")
    try:
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        if not np.isfinite(fps) or fps <= 0 or fps > 1000:
            fps = 30.0
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        first = max(0, int(round((start or 0) * fps)))
        last = int(round(end * fps)) if end else (total if total > 0 else None)
        if last is None:
            # Some files (WebM from a browser) do not say how long they are.
            last = 0
            while cap.grab():
                last += 1
            cap.release()
            cap = cv2.VideoCapture(path)
        if total > 0:
            last = min(last, total)
        span = last - first
        if span < MIN_VIEWS:
            raise ValueError("The video is too short: at least a few frames are needed.")
        count = max(MIN_VIEWS, min(count, span))
        # At most eight candidates per stretch: enough to dodge a blurred one.
        step = max(1, span // (count * 8))
        best = [(-1.0, None, 0)] * count
        index = 0
        while index < last:
            if not cap.grab():
                break
            if index >= first and (index - first) % step == 0:
                ok, bgr = cap.retrieve()
                if ok:
                    rgb = shrink(bgr[..., ::-1])
                    slot = min(count - 1, (index - first) * count // span)
                    score = sharpness(rgb)
                    if score > best[slot][0]:
                        best[slot] = (score, rgb, index)
                if tick:
                    tick((index - first) / span)
            index += 1
    finally:
        cap.release()
    frames = [b[1] for b in best if b[1] is not None]
    if len(frames) < MIN_VIEWS:
        raise ValueError("Too few frames could be read from the video.")
    return frames, {"fps": round(float(fps), 2), "frames": span, "seconds": round(span / fps, 2),
                    "picked": [b[2] for b in best if b[1] is not None]}


def same_size(frames):
    """Photos of mixed sizes padded onto one canvas (video frames already
    match), keeping each photo's centre in the middle."""
    h = max(f.shape[0] for f in frames)
    w = max(f.shape[1] for f in frames)
    if all(f.shape[:2] == (h, w) for f in frames):
        return frames
    out = []
    for f in frames:
        pad = np.zeros((h, w, 3), np.uint8)
        y, x = (h - f.shape[0]) // 2, (w - f.shape[1]) // 2
        pad[y:y + f.shape[0], x:x + f.shape[1]] = f
        out.append(pad)
    return out


# ── 2. Masks ──────────────────────────────────────────────
def clean_mask(alpha):
    """The largest blob of a soft mask (0..1), with its pinholes closed."""
    import cv2

    hard = (alpha > 0.5).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(hard, connectivity=8)
    if n <= 1:
        return np.zeros_like(hard, dtype=bool)
    areas = stats[1:, cv2.CC_STAT_AREA]
    keep = np.isin(labels, 1 + np.nonzero(areas >= areas.max() * 0.05)[0])
    return cv2.morphologyEx(keep.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8)) > 0


def background_is_still(frames, masks):
    """True when the camera stood still and the object turned (a turntable):
    then the background says nothing about the motion and must be hidden from
    the camera estimate, or every view gets the same camera."""
    import cv2

    small = [cv2.resize(f, (96, 96), interpolation=cv2.INTER_AREA).astype(np.float32) for f in frames]
    clear = [cv2.resize(m.astype(np.uint8), (96, 96), interpolation=cv2.INTER_NEAREST) == 0 for m in masks]
    outside = np.logical_and.reduce([cv2.erode(c.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0 for c in clear])
    if outside.sum() < 200:
        return False
    stack = np.stack(small)[:, outside]
    return float(np.abs(stack - np.median(stack, 0)).mean()) < 4.0


# ── 3. Crops ──────────────────────────────────────────────
def aim(mask, k, margin=1.12):
    """A virtual camera at the same place, turned to look straight at the
    object: (R, tan) with R from the old camera's axes to the new one's and
    tan the half field of view that holds the object. A plain crop would put
    the optical centre off the picture's middle, where the model does not
    expect it."""
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        h, w = mask.shape
        xs, ys = np.array([0, w]), np.array([0, h])
    inv = np.linalg.inv(k)
    corners = np.array([[x, y, 1.0] for x in (xs.min(), xs.max() + 1) for y in (ys.min(), ys.max() + 1)])
    rays = corners @ inv.T
    z = np.array([(xs.min() + xs.max() + 1) / 2, (ys.min() + ys.max() + 1) / 2, 1.0]) @ inv.T
    z /= np.linalg.norm(z)
    x = np.cross([0.0, 1.0, 0.0], z)
    x /= np.linalg.norm(x)
    rot = np.stack([x, np.cross(z, x), z])
    turned = rays @ rot.T
    return rot, float(np.abs(turned[:, :2] / turned[:, 2:]).max() * margin)


def turned_view(img, k, rot, tan, side, fill, nearest=False):
    """`img` as the virtual camera sees it, `side` pixels square, and that
    camera's intrinsics."""
    import cv2

    f = side / 2 / tan
    k2 = np.array([[f, 0, side / 2], [0, f, side / 2], [0, 0, 1.0]])
    # warpPerspective counts from pixel centres, the intrinsics from corners.
    half = np.array([[1, 0, 0.5], [0, 1, 0.5], [0, 0, 1.0]])
    hom = np.linalg.inv(half) @ k2 @ rot @ np.linalg.inv(k) @ half
    fill = tuple([float(fill)] * 3)
    out = cv2.warpPerspective(img, hom, (side, side), flags=cv2.INTER_NEAREST if nearest else cv2.INTER_AREA if tan > 1 else cv2.INTER_LINEAR,
                              borderMode=cv2.BORDER_CONSTANT, borderValue=fill)
    return out, k2


def frame_intrinsics(k, w, h, size):
    """Intrinsics given at the model's size (height, width) → at the frame's."""
    out = np.asarray(k, np.float64).copy()
    out[:, 0] *= w / size[1]
    out[:, 1] *= h / size[0]
    return out


def closer(masks, margin=1.5, least=0.5):
    """The same centred window for every frame, close round the object: the
    cameras come out better when it is large in the picture (centred, so the
    lens axis stays in the middle). (x, y, width, height) of the window."""
    h, w = masks[0].shape[:2]
    share = least
    for m in masks:
        rows, cols = np.nonzero(m.any(1))[0], np.nonzero(m.any(0))[0]
        if len(rows):
            reach = max(abs(rows[0] - h / 2) / h, abs(rows[-1] + 1 - h / 2) / h, abs(cols[0] - w / 2) / w, abs(cols[-1] + 1 - w / 2) / w)
            share = max(share, reach * 2 * margin)
    share = min(1.0, share)
    cw, ch = int(round(w * share)), int(round(h * share))
    return (w - cw) // 2, (h - ch) // 2, cw, ch


def look(predict, frames, masks, still, stage=lambda f: None, side=1008, log=lambda s: None):
    """Both looks. `predict(images, extrinsics, intrinsics)` → depth, conf,
    extrinsics (N, 3, 4), intrinsics (N, 3, 3) at the depth maps' size.
    Returns the views as a dict of arrays, at the second look's size."""
    import cv2

    h, w = frames[0].shape[:2]
    # On a turntable the still background must not be seen (it says the
    # camera never moved).
    shown = [np.where(m[..., None], f, 128).astype(np.uint8) for f, m in zip(frames, masks)] if still else frames
    x, y, cw, ch = closer(masks)
    first, _, ext, k0 = predict([np.ascontiguousarray(s[y:y + ch, x:x + cw]) for s in shown], None, None)
    stage(0.5)
    k0 = frame_intrinsics(k0, cw, ch, first.shape[1:3])
    k0[:, 0, 2] += x
    k0[:, 1, 2] += y
    from . import bundle

    exact = bundle.refine(frames, masks, ext, k0, still, log)
    if exact:
        ext, k0, used = exact
        frames, shown, masks = ([a for a, u in zip(them, used) if u] for them in (frames, shown, masks))
        ext, k0 = ext[used], k0[used]
    stage(0.7)
    turns = [aim(m, k) for m, k in zip(masks, k0)]
    tan = max(t for _, t in turns)                       # one zoom for all: it must not jump
    images, alphas, exts, ks = [], [], [], []
    for frame, seen, mask, k, (rot, _t), e in zip(frames, shown, masks, k0, turns, np.asarray(ext, np.float64)[:, :3]):
        img, k2 = turned_view(seen, k, rot, tan, side, 128)
        al, _ = turned_view(mask.astype(np.float32), k, rot, tan, side, 0)
        images.append(img)
        alphas.append(al)
        ks.append(k2)
        exts.append(np.vstack([rot @ e, [0, 0, 0, 1]]))
    depth, conf, ext, k = predict(images, np.stack(exts).astype(np.float32), np.stack(ks).astype(np.float32))
    stage(1.0)
    size = depth.shape[1:3]
    return {
        "images": images,
        "alpha": np.stack([cv2.resize(a, (size[1], size[0]), interpolation=cv2.INTER_AREA) for a in alphas]).astype(np.float32),
        "depth": np.asarray(depth, np.float32), "conf": np.asarray(conf, np.float32),
        "ext": np.asarray(ext, np.float32)[:, :3], "k": np.asarray(k, np.float32),
    }


# ── 4. Fusion ─────────────────────────────────────────────
def _project(points, ext, k):
    cam = points @ ext[:, :3].T + ext[:, 3]
    z = cam[:, 2]
    safe = z.clamp(min=1e-6)
    return cam[:, 0] / safe * k[0, 0] + k[0, 2], cam[:, 1] / safe * k[1, 1] + k[1, 2], z


def _depth_edges(depth, limit=0.04):
    import torch.nn.functional as F

    spread = F.max_pool2d(depth[None], 3, 1, 1)[0] + F.max_pool2d(-depth[None], 3, 1, 1)[0]
    return spread > limit * depth


def agree(views, device="cpu", rounds=2, near=0.015):
    """The masks made to agree: background removal often drops a handle in
    one picture and keeps it in the next. Every pixel's place in space (its
    depth) is looked up in the other pictures that see the same place; the
    pixel belongs to the object when most of them say so."""
    import torch

    depth = torch.from_numpy(views["depth"]).to(device)
    alpha = torch.from_numpy(views["alpha"]).to(device)
    ext, k = torch.from_numpy(views["ext"]).to(device), torch.from_numpy(views["k"]).to(device)
    n, h, w = depth.shape
    vv, uu = torch.meshgrid(torch.arange(h, device=device) + 0.5, torch.arange(w, device=device) + 0.5, indexing="ij")
    for _ in range(rounds):
        out = []
        for i in range(n):
            z = depth[i]
            cam = torch.stack([(uu - k[i, 0, 2]) / k[i, 0, 0] * z, (vv - k[i, 1, 2]) / k[i, 1, 1] * z, z], -1).reshape(-1, 3)
            pts = (cam - ext[i, :, 3]) @ ext[i, :, :3]
            yes, seen = torch.zeros(h * w, device=device), torch.zeros(h * w, device=device)
            for j in range(n):
                u, v, d = _project(pts, ext[j], k[j])
                hit = (d > 1e-4) & (u >= 0) & (u < w) & (v >= 0) & (v < h)
                pix = v.long().clamp(0, h - 1) * w + u.long().clamp(0, w - 1)
                hit &= (depth[j].flatten()[pix] - d).abs() < near * d
                seen += hit
                yes += hit * (alpha[j].flatten()[pix] > 0.5)
            share = (yes / seen.clamp(min=1)).view(h, w)
            # Seen by few others: the picture's own mask stands.
            out.append(torch.where(seen.view(h, w) >= 4, (share > 0.5).float(), alpha[i]))
        alpha = torch.stack(out)
    return {**views, "alpha": alpha.cpu().numpy().astype(np.float32)}


def align(views, device="cpu", rounds=6):
    """The depth maps made to agree: each is a few percent off in its own
    smooth way, more than a handle is thick. Every map gets a smooth
    correction (a parabola over the picture) towards the middle of what the
    others say about the same places."""
    import torch

    depth = torch.from_numpy(views["depth"]).to(device)
    alpha = torch.from_numpy(views["alpha"]).to(device) > 0.5
    ext, k = torch.from_numpy(views["ext"]).to(device), torch.from_numpy(views["k"]).to(device)
    _, radius = object_box(views, device)
    n, h, w = depth.shape
    vv, uu = torch.meshgrid(torch.arange(h, device=device) + 0.5, torch.arange(w, device=device) + 0.5, indexing="ij")
    x, y = (uu / w * 2 - 1).flatten(), (vv / h * 2 - 1).flatten()
    shape = torch.stack([torch.ones_like(x), x, y, x * x, x * y, y * y], 1)
    places = []
    for i in range(n):
        idx = torch.nonzero((alpha[i] & ~_depth_edges(depth[i][None])[0]).flatten()).flatten()
        places.append(idx[torch.linspace(0, len(idx) - 1, min(len(idx), 20000), device=device).long()] if len(idx) else idx)
    for turn in range(rounds):
        limit = radius * (0.2 if turn < 2 else 0.1)
        fixed = depth.clone()
        for i in range(n):
            idx = places[i]
            if len(idx) < 200:
                continue
            z = depth[i].flatten()[idx]
            ray = torch.stack([(uu.flatten()[idx] - k[i, 0, 2]) / k[i, 0, 0], (vv.flatten()[idx] - k[i, 1, 2]) / k[i, 1, 1], torch.ones_like(z)], 1)
            pts = (ray * z[:, None] - ext[i, :, 3]) @ ext[i, :, :3]
            gaps = []
            for j in range(n):
                # Only cameras that look the same way: along their rays the
                # difference is a difference in this one's depth, too.
                facing = float(ext[i, 2, :3] @ ext[j, 2, :3])
                if j == i or facing < 0.5:
                    continue
                u, v, d = _project(pts, ext[j], k[j])
                hit = (d > 1e-4) & (u >= 0) & (u < w) & (v >= 0) & (v < h)
                pix = v.long().clamp(0, h - 1) * w + u.long().clamp(0, w - 1)
                gap = depth[j].flatten()[pix] - d
                hit &= alpha[j].flatten()[pix] & (gap.abs() < limit)
                gaps.append(torch.where(hit, gap, torch.nan))
            if not gaps:
                continue
            gaps = torch.stack(gaps)
            want = gaps.nanmedian(0).values
            ok = (~gaps.isnan()).sum(0) >= 2
            if int(ok.sum()) < 200:
                continue
            a, b = shape[idx][ok], want[ok] / z[ok]
            wt = torch.ones_like(b)
            for _ in range(4):                           # strays count less and less
                aw = a * wt[:, None]
                c = torch.linalg.solve(aw.T @ a + torch.eye(6, device=device) * 1e-3 * len(b), aw.T @ b)
                e = (a @ c - b).abs()
                wt = 1 / (1 + (e / e.median().clamp(min=1e-6)) ** 2)
            fixed[i] = depth[i] * (1 + 0.7 * (shape @ c).view(h, w).clamp(-0.1, 0.1))
        depth = fixed
    return {**views, "depth": depth.cpu().numpy().astype(np.float32)}


def object_box(views, device):
    """Centre and half side of the cube the object fills: from the depth
    points inside the masks, without the strays."""
    import torch

    pts = []
    n, h, w = views["depth"].shape
    vv, uu = torch.meshgrid(torch.arange(h) + 0.5, torch.arange(w) + 0.5, indexing="ij")
    for i in range(n):
        d = torch.from_numpy(views["depth"][i])
        m = torch.from_numpy(views["alpha"][i] > 0.9) & (d > 0)
        idx = torch.nonzero(m.flatten()).flatten()
        if len(idx) == 0:
            continue
        idx = idx[:: max(1, len(idx) // 8000)]
        k, e = torch.from_numpy(views["k"][i]), torch.from_numpy(views["ext"][i])
        z = d.flatten()[idx]
        cam = torch.stack([(uu.flatten()[idx] - k[0, 2]) / k[0, 0] * z, (vv.flatten()[idx] - k[1, 2]) / k[1, 1] * z, z], 1)
        pts.append(((cam - e[:, 3]) @ e[:, :3]).numpy())
    if not pts:
        raise ValueError("No object was found in the views: the background removal left nothing.")
    pts = np.concatenate(pts)
    lo, hi = np.percentile(pts, 1, 0), np.percentile(pts, 99, 0)
    return (lo + hi) / 2, float((hi - lo).max() / 2 * 1.2)


def _places(views, i, chosen, most):
    """Points in space of picture i's pixels where `chosen` holds."""
    rows, cols = np.nonzero(chosen)
    if len(rows) > most:
        pick = np.linspace(0, len(rows) - 1, most).astype(int)
        rows, cols = rows[pick], cols[pick]
    z, k, e = views["depth"][i][rows, cols], views["k"][i], views["ext"][i]
    cam = np.stack([(cols + 0.5 - k[0, 2]) / k[0, 0] * z, (rows + 0.5 - k[1, 2]) / k[1, 1] * z, z], 1)
    return (cam - e[:, 3]) @ e[:, :3]


def ground(views, centre, radius):
    """The plane the object stands on, (normal, offset) with normal·p > offset
    above it, or None: no picture sees under the object, so without the plane
    its bottom would run out into a cone."""
    around, thing = [], []
    for i in range(len(views["depth"])):
        inside = views["alpha"][i] > 0.5
        around.append(_places(views, i, ~inside & (views["depth"][i] > 0), 6000))
        thing.append(_places(views, i, views["alpha"][i] > 0.9, 2000))
    around, thing = np.concatenate(around), np.concatenate(thing)
    around = around[np.linalg.norm(around - centre, axis=1) < 1.7 * radius]
    if len(around) < 2000 or len(thing) < 500:
        return None
    rng = np.random.default_rng(0)
    around = around[rng.permutation(len(around))[:20000]]
    best, most = None, 0
    for _ in range(300):
        a, b, c = around[rng.integers(0, len(around), 3)]
        normal = np.cross(b - a, c - a)
        size = np.linalg.norm(normal)
        if size < 1e-3 * radius ** 2:
            continue
        near = np.abs((around - a) @ (normal / size)) < 0.05 * radius
        if near.sum() > most:
            best, most = near, near.sum()
    if best is None or most < 0.5 * len(around):
        return None
    flat = around[best]
    middle = np.median(flat, 0)
    normal = np.linalg.svd(flat - flat.mean(0), full_matrices=False)[2][2]
    offset = float(np.median(flat @ normal))
    if (centre - middle) @ normal < 0:
        normal, offset = -normal, -offset
    # The thing stands on it: nearly all of it above, its foot close by.
    height = thing @ normal - offset
    if np.mean(height > -0.08 * radius) < 0.97 or np.percentile(height, 2) > 0.35 * radius:
        return None
    return normal.astype(np.float32), offset


def fuse(views, resolution=256, device="cpu", carve=0.15, tick=None, floor=False):
    """The views' depth maps → (vertices, faces) by marching cubes."""
    import torch
    import torch.nn.functional as F
    from skimage.measure import marching_cubes

    centre, radius = object_box(views, device)
    n, h, w = views["depth"].shape
    depth = torch.from_numpy(views["depth"]).to(device)
    conf = torch.from_numpy(views["conf"]).to(device)
    alpha = torch.from_numpy(views["alpha"]).to(device)
    ext = torch.from_numpy(views["ext"]).to(device)
    k = torch.from_numpy(views["k"]).to(device)
    good = ~_depth_edges(depth) & (alpha > 0.5)
    # Confidence relative to the view's own median: its scale differs per clip.
    weight = torch.stack([(c / c[a > 0.5].median().clamp(min=1e-6)).clamp(0.05, 3) if bool((a > 0.5).any()) else c * 0
                          for c, a in zip(conf, alpha)])
    r = int(resolution)
    axis = torch.linspace(-1, 1, r, device=device) * radius
    mid = torch.from_numpy(np.asarray(centre, np.float32)).to(device)
    trunc = 4 * 2 * radius / r
    plane = ground(views, np.asarray(centre), radius) if floor else None
    field = torch.empty(r, r, r, device=device)
    yy, zz = torch.meshgrid(axis, axis, indexing="ij")
    slab = max(1, (1 << 22) // (r * r))
    for a in range(0, r, slab):
        xs = axis[a:a + slab]
        pts = torch.stack([
            xs[:, None, None].expand(-1, r, r), yy[None].expand(len(xs), -1, -1), zz[None].expand(len(xs), -1, -1),
        ], -1).reshape(-1, 3) + mid
        total = torch.zeros(len(pts), device=device)
        wsum = torch.zeros_like(total)
        inside = torch.zeros_like(total)
        outside = torch.zeros_like(total)
        solid = torch.zeros_like(total)
        voted = torch.zeros_like(total)
        for i in range(n):
            u, v, z = _project(pts, ext[i], k[i])
            hit = (z > 1e-4) & (u >= 0) & (u < w) & (v >= 0) & (v < h)
            pix = v.long().clamp(0, h - 1) * w + u.long().clamp(0, w - 1)
            al = alpha[i].flatten()[pix]
            inside += hit
            outside += hit * (al < 0.5)
            gap = depth[i].flatten()[pix] - z            # > 0: in front of the surface
            use = hit & good[i].flatten()[pix] & (gap > -trunc)
            wt = weight[i].flatten()[pix] * use
            total += (gap / trunc).clamp(-1, 1) * wt
            wsum += wt
            sure = hit & good[i].flatten()[pix] & (gap > -2.5 * trunc)
            voted += sure
            solid += sure & (gap < 0)
        s = torch.where(wsum > 0, total / wsum.clamp(min=1e-6), torch.full_like(total, -1.0))
        # A thin part (a handle) is seen from both sides, each a little off:
        # averaged, it would vanish. Inside every outline and called solid by
        # a good share of the pictures, it stays.
        thin = (outside < 0.03 * inside) & (solid > 0.3 * voted) & (voted >= 4)
        s = torch.where(thin, s.clamp(max=-0.3), s)
        s = torch.where(outside > carve * inside.clamp(min=1), torch.ones_like(s), s)
        s = torch.where(inside == 0, torch.ones_like(s), s)
        if plane is not None:
            above = pts @ torch.from_numpy(plane[0]).to(device) - plane[1]
            s = torch.maximum(s, (-above / trunc).clamp(-1, 1))
        field[a:a + slab] = s.view(-1, r, r)
        if tick:
            tick(min(1.0, (a + slab) / r))
    field = F.avg_pool3d(F.pad(field[None, None], (1,) * 6, value=1.0), 3, 1)[0, 0]
    field[[0, -1]] = 1
    field[:, [0, -1]] = 1
    field[:, :, [0, -1]] = 1
    vol = field.cpu().numpy()
    if vol.min() >= 0:
        raise ValueError("The views do not agree on a shape: the object may have moved, or was filmed from one side only.")
    verts, faces, _, _ = marching_cubes(vol, 0.0)
    return verts / (r - 1) * 2 * radius - radius + centre, faces, radius


def largest_surface(verts, faces, min_share=0.02, max_faces=100000):
    """The object without floating crumbs, smoothed a little and reduced to at
    most `max_faces`."""
    import fast_simplification
    import trimesh

    mesh = trimesh.Trimesh(verts, faces, process=True)
    parts = mesh.split(only_watertight=False)
    if len(parts) > 1:
        top = max(len(p.faces) for p in parts)
        mesh = trimesh.util.concatenate([p for p in parts if len(p.faces) >= top * min_share])
    trimesh.smoothing.filter_taubin(mesh, iterations=10)
    if len(mesh.faces) > max_faces:
        v, f = fast_simplification.simplify(
            np.asarray(mesh.vertices, np.float32), np.asarray(mesh.faces, np.int32), 1 - max_faces / len(mesh.faces))
        mesh = trimesh.Trimesh(v, f, process=True)
    if mesh.volume < 0:
        mesh.invert()
    return mesh


# ── 5. Texture ────────────────────────────────────────────
def bake_views(mesh, views, radius, size=2048, device="cpu", tick=None):
    """A UV-mapped copy of `mesh` coloured from the views, and the share of
    the surface at least one of them saw."""
    import torch
    import torch.nn.functional as F
    import trimesh
    import xatlas
    from PIL import Image
    from scipy.ndimage import distance_transform_edt

    vmap, faces, uv = xatlas.parametrize(np.asarray(mesh.vertices, np.float32), np.asarray(mesh.faces, np.uint32))
    faces = faces.astype(np.int64)
    pos = torch.from_numpy(np.asarray(mesh.vertices, np.float32)[vmap]).to(device)
    nor = torch.from_numpy(np.asarray(mesh.vertex_normals, np.float32)[vmap].copy()).to(device)
    tri = torch.from_numpy(faces).to(device)
    uvt = torch.from_numpy(uv.astype(np.float32)).to(device)
    one = torch.ones(len(uv), 1, device=device)
    fi, bary = rasterize_image(
        torch.cat([uvt[:, :1] * 2 - 1, (1 - uvt[:, 1:]) * 2 - 1, one * 0, one], 1), tri, None, size, size)
    covered = fi > 0
    tpos = interpolate(pos[None], fi, bary, tri)[0][covered]
    tnor = F.normalize(interpolate(nor[None], fi, bary, tri)[0][covered], dim=1)
    acc = torch.zeros_like(tpos)
    wsum = torch.zeros(len(tpos), device=device)
    n, h, w = views["depth"].shape
    for i in range(n):
        e = torch.from_numpy(views["ext"][i]).to(device)
        k = torch.from_numpy(views["k"][i]).to(device)
        img = torch.from_numpy(views["images"][i]).to(device).float() / 255
        # A shadow map of the mesh from this camera.
        u, v, z = _project(pos, e, k)
        near, far = z.min().clamp(min=1e-4) * 0.9, z.max() * 1.1
        clip = torch.stack([u / w * 2 - 1, v / h * 2 - 1, (z - near) / (far - near) * 1.8 - 0.9, torch.ones_like(z)], 1)
        clip = clip * z.clamp(min=1e-4)[:, None]
        res = 1024
        f2, b2 = rasterize_image(clip, tri, None, res, res)
        zmap = interpolate(z[None, :, None], f2, b2, tri)[0, ..., 0]
        zmap = torch.where(f2 > 0, zmap, torch.full_like(zmap, 1e9))
        u, v, z = _project(tpos, e, k)
        grid = torch.stack([u / w * 2 - 1, v / h * 2 - 1], 1)[None, None]

        def at(t, mode="bilinear", grid=grid):
            return F.grid_sample(t, grid, mode=mode, align_corners=False)[0, :, 0].T

        eye = -(e[:, :3].T @ e[:, 3])
        facing = (F.normalize(eye - tpos, dim=1) * tnor).sum(1).clamp(0, 1)
        shown = (at(zmap[None, None], "nearest")[:, 0] - z).abs() < SEEN * radius
        clear = at(torch.from_numpy(views["alpha"][i]).to(device)[None, None])[:, 0] > 0.95
        inside = (grid[0, 0].abs() < 1).all(1)
        wt = (shown & clear & inside & (facing > 0.2)) * facing ** 8
        acc += at(img.permute(2, 0, 1)[None]) * wt[:, None]
        wsum += wt
        if tick:
            tick((i + 1) / n)
    got = wsum > 1e-7
    if not bool(got.any()):
        raise ValueError("No view sees the reconstructed surface.")
    share = float(got.float().mean())
    texture = torch.zeros(size, size, 3, device=device)
    known = torch.zeros(size, size, dtype=torch.bool, device=device)
    texture[covered] = torch.where(got[:, None], acc / wsum.clamp(min=1e-9)[:, None], torch.zeros_like(acc))
    known[covered] = got
    # Unseen texels: the colour of the nearest seen point on the surface (not
    # in the texture, where the neighbour may be a different part).
    if not bool(got.all()):
        from scipy.spatial import cKDTree

        have, lack = tpos[got].cpu().numpy(), tpos[~got].cpu().numpy()
        cols = (acc[got] / wsum[got][:, None]).cpu().numpy()
        pick = np.linspace(0, len(have) - 1, min(len(have), 200000)).astype(int)
        dist, near = cKDTree(have[pick]).query(lack, k=8, workers=-1)
        wn = 1 / (dist + 1e-6)
        fill = (cols[pick][near] * wn[..., None]).sum(1) / wn.sum(1)[:, None]
        full = texture[covered]
        full[~got] = torch.from_numpy(fill.astype(np.float32)).to(device)
        texture[covered] = full
    tex = texture.cpu().numpy()
    mask = covered.cpu().numpy()
    _, (yy, xx) = distance_transform_edt(~mask, return_indices=True)
    tex = tex[yy, xx]
    material = trimesh.visual.material.PBRMaterial(
        baseColorTexture=Image.fromarray((np.clip(tex, 0, 1) * 255 + 0.5).astype(np.uint8), "RGB"),
        metallicFactor=0.0, roughnessFactor=0.9)
    out = trimesh.Trimesh(pos.cpu().numpy(), faces, process=False,
                          visual=trimesh.visual.TextureVisuals(uv=uv, material=material))
    return out, share


# ── Standing it up ────────────────────────────────────────
def level(ext):
    """The rotation (4 × 4) from the reconstruction's world to glTF's: Y up,
    facing the first camera (+Z), taking the cameras' own idea of up — people
    hold a camera level, and circle an object about its vertical."""
    r = np.asarray(ext, np.float64)[:, :3, :3]
    eyes = -np.einsum("nij,ni->nj", r, np.asarray(ext, np.float64)[:, :3, 3])
    up = -r[:, 1].mean(0)
    up /= np.linalg.norm(up) + 1e-12
    if len(eyes) >= 6:
        # The circle the camera walked: its axis is a better "up" when the
        # path is really a loop (flat, and wide in both directions).
        c = eyes - eyes.mean(0)
        _, s, vt = np.linalg.svd(c, full_matrices=False)
        axis = vt[2] * np.sign(vt[2] @ up or 1.0)
        if s[1] > 0.4 * s[0] and s[2] < 0.25 * s[1] and axis @ up > 0.7:
            up = axis
    front = -r[0, 2]
    front = front - up * (front @ up)
    front /= np.linalg.norm(front) + 1e-12
    right = np.cross(up, front)
    out = np.eye(4)
    out[:3, :3] = np.stack([right, up, front])
    return out


def normalise(mesh, ext):
    """Upright, centred, its longest side 1."""
    mesh.apply_transform(level(ext))
    lo, hi = mesh.bounds
    mesh.apply_translation(-(lo + hi) / 2)
    mesh.apply_scale(1.0 / max(float((hi - lo).max()), 1e-9))
    return mesh


def contact_sheet(images, columns=6, side=160):
    """The chosen frames in one PNG, for the input panel."""
    from PIL import Image

    pick = np.linspace(0, len(images) - 1, min(len(images), columns * 3)).astype(int)
    rows = int(np.ceil(len(pick) / columns))
    sheet = Image.new("RGB", (columns * side, rows * side), (128, 128, 128))
    for n, i in enumerate(pick):
        im = Image.fromarray(images[i])
        im.thumbnail((side, side))
        sheet.paste(im, (n % columns * side + (side - im.width) // 2, n // columns * side + (side - im.height) // 2))
    buf = io.BytesIO()
    sheet.save(buf, "PNG")
    return buf.getvalue()


def is_video_name(name):
    return os.path.splitext(name or "")[1].lower() in VIDEO_EXTENSIONS
