"""Depth Anything 3 for multiview.py: its code (from GitHub, one commit), its
Base weights (Apache 2.0) and the call that turns pictures into depth and
cameras."""

import os
import sys
import types

import numpy as np

from .. import catalog, fetch, gpumem

COMMIT = "3d835ec1a5802d64a8b8b15f817a1ab54809bfe4"
SOURCE = f"https://codeload.github.com/ByteDance-Seed/Depth-Anything-3/zip/{COMMIT}"
SIDE = 504
# GB for the cameras and depth of n views (measured: 25 square views 4.4 GB).
BASE_GB, PER_VIEW_GB = 0.9, 0.15


def source_dir(home):
    return os.path.join(home, "models", "da3-base", f"src-{COMMIT[:10]}")


def is_installed(home):
    return os.path.isdir(source_dir(home)) and catalog.installed(catalog.weight_set(home, "da3-base"))


def ensure(home, log, progress=None, cancelled=lambda: False):
    with fetch.exclusive(cancelled):
        _ensure(home, log, progress, cancelled)


def _ensure(home, log, progress, cancelled):
    fetch.fetch_all(catalog.weight_set(home, "da3-base"), progress, cancelled)
    if not os.path.isdir(source_dir(home)):
        archive = fetch.Asset(SOURCE, os.path.join(home, "downloads", f"da3-{COMMIT[:10]}.zip"))
        log.info("Downloading the Depth Anything 3 code …")
        fetch.fetch_all([archive], None, cancelled)
        fetch.unpack(archive.dest, source_dir(home))
        os.remove(archive.dest)


def _import(home):
    root = source_dir(home)
    top = next(d for d in os.listdir(root) if os.path.isdir(os.path.join(root, d)))
    src = os.path.join(root, top, "src")
    if src not in sys.path:
        sys.path.insert(0, src)
    # Its exporters pull in video and splat libraries nothing here uses.
    name = "depth_anything_3.utils.export"
    if name not in sys.modules:
        stub = types.ModuleType(name)
        stub.export = lambda *a, **k: None
        sys.modules[name] = stub
    from depth_anything_3.api import DepthAnything3

    return DepthAnything3


def most_views(free_gb):
    return max(0, int((free_gb - gpumem.RESERVE_GB - BASE_GB) / PER_VIEW_GB))


class Eyes:
    """The loaded model, for one job."""

    def __init__(self, home, device):
        cls = _import(home)
        self.device = device
        self.model = cls.from_pretrained(catalog.weight_dir(home, "da3-base")).to(device).eval()

    def predict(self, images, ext=None, k=None):
        import torch
        from PIL import Image

        with torch.inference_mode():
            # Cameras from the rays, not the camera head: measured on a clip
            # with known cameras, the head turns single views 8–38° wrong.
            p = self.model.inference([Image.fromarray(i) for i in images], extrinsics=ext, intrinsics=k, process_res=SIDE,
                                     use_ray_pose=ext is None)
        return p.depth, p.conf, np.asarray(p.extrinsics), np.asarray(p.intrinsics)

    def close(self):
        import gc

        import torch

        self.model = None
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
