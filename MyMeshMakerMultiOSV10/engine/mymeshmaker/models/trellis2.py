"""TRELLIS.2 (Microsoft, MIT) through trellis.cpp: a finely detailed mesh with
PBR textures from one picture. It runs as a program of its own (tasks/
external.py), so nothing stays loaded: `load` only returns a stand-in."""

import io
import os
import shutil

from . import ModelSpec, option


class Outside:
    """Stands where a loaded PyTorch model would."""

    def to(self, _device):
        return self


def crisp_edge(image):
    """The cut-out with a crisp edge: the half-transparent rim still holds the
    old background's colour, which would end up on fur and thin parts."""
    import numpy as np
    from PIL import Image
    from scipy import ndimage

    a = np.array(image.convert("RGBA"))
    alpha = a[..., 3] / 255.0
    core = ndimage.binary_erosion(alpha > 0.9, iterations=2)
    if not core.any() or alpha.min() > 0.9:
        return image
    far, (y, x) = ndimage.distance_transform_edt(~core, return_indices=True)
    # Solid things too thin to have a core (a wire, a leg) keep their colour.
    rim = ~core & ((far <= 4) | (alpha < 0.9))
    out = a.copy()
    out[rim, :3] = a[y[rim], x[rim], :3]
    out[..., 3] = (np.clip((alpha - 0.5) / 0.4, 0, 1) * 255).astype(np.uint8)
    return Image.fromarray(out)


class Trellis2(ModelSpec):
    id = "trellis2"
    name = "TRELLIS.2"
    gpu_gb = 3.5
    external = True
    summary = {
        "ko": "가장 정교한 메시와 PBR 텍스처(색 · 금속성 · 거칠기). NVIDIA GPU가 필요하다. Microsoft.",
        "en": "The finest mesh, with PBR textures (colour, metalness, roughness). Needs an NVIDIA GPU. Microsoft.",
    }
    license = "MIT (DINOv3: DINOv3 License)"
    license_url = "https://github.com/microsoft/TRELLIS.2/blob/main/LICENSE"
    page = "https://huggingface.co/microsoft/TRELLIS.2-4B"
    size_label = "7 GB"
    textured = True
    # It stands things upright by itself; straightening would lean the ones
    # that are not symmetrical (a knight by 20 degrees).
    common_defaults = {"straighten": False}
    faces_front = True
    options = [
        option("resolution3d", "select", 512, choices=[{"value": 512}, {"value": 1024}]),
        option("faceLimit", "number", 60000, min=1000, max=300000, step=1000, integer=True),
        option("textureResolution", "select", 2048, choices=[{"value": 1024}, {"value": 2048}, {"value": 4096}]),
        option("steps", "number", 12, min=4, max=30, step=1, integer=True),
        option("texture", "bool", True),
        option("metal", "select", "correct", choices=[{"value": "correct"}, {"value": "keep"}, {"value": "none"}]),
        option("matchBrightness", "bool", True),
        option("seed", "number", 42, min=0, max=2147483647, step=1, integer=True),
    ]

    def __init__(self):
        self.service = None                  # set by the server: how to free the GPU

    def sets(self, resolution=512):
        return ["trellis2-512"] + (["trellis2-1024"] if int(resolution) >= 1024 else [])

    def is_installed(self, home, gpu):
        from ..tasks import external

        return external.is_installed(home, external.mesh_runtime(gpu), self.sets(), gpu)

    def install(self, home, gpu, log, progress, cancelled):
        from ..tasks import external

        external.ensure(home, external.mesh_runtime(gpu), self.sets(), gpu, log, progress, cancelled)

    def load(self, home, weights_dir, log):
        return Outside()

    def run(self, model, image, options, device, engine):
        from ..tasks import external, meshops

        job = engine._job
        engine.stage("model")
        work = external.workdir(engine.home)
        try:
            picture = os.path.join(work, "input.png")
            crisp_edge(image).save(picture)

            def download(done, total):
                job.download = {"done": int(done), "size": int(total)}

            glb = external.make_mesh(
                engine.home, [(picture, 0, 0)], os.path.join(work, "out.glb"), engine.gpu_name, engine.log, resolution=options["resolution3d"],
                texture=options["texture"], faces=options["faceLimit"], atlas=options["textureResolution"], seed=options["seed"],
                steps=options["steps"], step=engine.within, cancelled=lambda: job.cancel_requested, download=download)
            mesh = meshops.load_mesh(io.BytesIO(glb).getvalue())
            mesh = mesh if not isinstance(mesh, list) else max(mesh, key=lambda m: len(m.faces))
            if meshops.set_metal(mesh, options["metal"]):
                engine.log.info("The model called the whole surface metal; it was made matt (option: metal).")
            if options["matchBrightness"] and options["texture"]:
                gamma = meshops.match_brightness(mesh, image)
                if gamma > 1:
                    engine.log.info(f"The colours were darker than the picture; they were lifted (gamma {gamma:.2f}, option: matchBrightness).")
            return mesh
        finally:
            shutil.rmtree(work, ignore_errors=True)
