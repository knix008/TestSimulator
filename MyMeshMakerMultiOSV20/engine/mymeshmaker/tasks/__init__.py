"""Everything the engine does besides picture → 3D with a loaded model.

A task takes the files sent with it and options, and fills job.files:
`result.glb` (what the viewer shows), pictures, OBJ with quads, a report.

  run(kind, ctx)      does one
  describe()          what there is, with options, for the app
"""

import io
import json
import os
import shutil

from .. import gpumem

# Stages of the progress bar per kind: (name, from, to).
_POST = [("work", 0.05, 0.95), ("export", 0.95, 1.0)]
STAGES = {
    "image": [("download", 0.0, 0.02), ("picture", 0.02, 1.0)],
    "text3d": [("download", 0.0, 0.02), ("picture", 0.02, 0.3), ("loading", 0.3, 0.33), ("background", 0.33, 0.36), ("model", 0.36, 0.8),
               ("mesh", 0.8, 0.85), ("remesh", 0.85, 0.88), ("uv", 0.88, 0.91), ("bake", 0.91, 0.98), ("export", 0.98, 1.0)],
    "views3d": [("download", 0.0, 0.02), ("frames", 0.02, 0.12), ("background", 0.12, 0.35), ("cameras", 0.35, 0.55), ("mesh", 0.55, 0.75),
                ("bake", 0.75, 0.97), ("export", 0.97, 1.0)],
    "retexture": [("download", 0.0, 0.02), ("picture", 0.02, 0.2), ("model", 0.2, 0.97), ("export", 0.97, 1.0)],
}


class Context:
    """What a task gets to work with."""

    def __init__(self, job, service):
        self.job, self.service = job, service
        self.home, self.log = service.home, service.log
        self.inputs, self.options = job.inputs, job.raw_options
        self.files = job.files
        self._dir = None

    @property
    def gpu(self):
        return self.service.base_state.get("gpu", "")

    @property
    def dir(self):
        if self._dir is None:
            from .external import workdir

            self._dir = workdir(self.home)
        return self._dir

    def stage(self, name):
        self.job.enter(name)

    def step(self, f):
        self.job.within(f)

    def cancelled(self):
        return self.job.cancel_requested

    def download(self, done, total):
        if self.job.stage != "download":
            self.job.enter("download")
        self.job.download = {"done": int(done), "size": int(total)}
        self.job.within(done / max(total, 1))

    def free_up(self):
        """Gives back the graphics memory the engine itself holds."""
        self.service.release_model()

    def data(self, i=0):
        if len(self.inputs) <= i:
            raise ValueError("A file is missing for this.")
        with open(self.inputs[i]["path"], "rb") as f:
            return f.read()

    def opt(self, key, default=None, low=None, high=None):
        """An option as the default's type, kept within its limits."""
        v = self.options.get(key, default)
        if isinstance(default, bool):
            return str(v).lower() not in ("0", "false", "no", "off", "", "none")
        if isinstance(default, (int, float)):
            try:
                v = type(default)(float(v))
            except (TypeError, ValueError):
                v = default
            if v != v:
                v = default
            if low is not None:
                v = max(low, v)
            return v if high is None else min(high, v)
        return v

    def pick(self, key, choices):
        v = str(self.options.get(key, choices[0]))
        return v if v in choices else choices[0]

    def finish(self, parts):
        from . import meshops

        self.stage("export")
        self.files["result.glb"] = parts if isinstance(parts, bytes) else meshops.to_glb(parts)
        if not isinstance(parts, bytes):
            self.job.stats = meshops.stats(parts)

    def close(self):
        if self._dir:
            shutil.rmtree(self._dir, ignore_errors=True)


# ── Words ─────────────────────────────────────────────────
STYLES = {
    "none": "", "realistic": "photorealistic, detailed real materials", "cartoon": "stylized cartoon character art, smooth shapes, vivid colours",
    "low-poly": "low poly style, flat shaded facets, simple shapes", "clay": "handmade clay model, soft matte surface",
    "voxel": "voxel art made of small cubes", "anime": "anime figure, cel shaded", "sculpture": "carved marble sculpture, monochrome stone",
    "toy": "glossy vinyl designer toy", "metal": "forged metal, worn edges", "wood": "carved wooden figure, visible grain",
}
POSES = {
    "none": "", "a-pose": "full body standing in an A-pose, arms held 45 degrees away from the body, legs slightly apart, facing the viewer",
    "t-pose": "full body standing in a T-pose, arms stretched straight out to the sides, legs slightly apart, facing the viewer",
}


def object_prompt(text, style="none", pose="none"):
    """The user's words as a picture a 3D model can be made from: one whole
    object, plain background, even light."""
    parts = [text.strip().rstrip(".")]
    parts += [x for x in (STYLES.get(style, ""), POSES.get(pose, "")) if x]
    parts.append("a single complete object centred in the frame, nothing cut off, three-quarter front view slightly from above, "
                 "plain white background, soft even studio lighting, no shadow, no text")
    if pose != "none":
        parts[-1] = "a single character centred in the frame, nothing cut off, straight front view, plain white background, soft even studio lighting, no text"
    return ". ".join(parts)


def _picture(ctx, prompt, references=(), count=1, aspect="1:1"):
    from . import external

    ctx.stage("picture")
    files = external.make_images(
        ctx.home, prompt, os.path.join(ctx.dir, "pictures"), ctx.gpu, ctx.log, count=count, aspect=aspect,
        seed=ctx.opt("seed", -1), steps=ctx.opt("steps", 4, 1, 12), references=references, free_up=ctx.free_up,
        step=ctx.step, cancelled=ctx.cancelled, download=ctx.download)
    out = []
    for f in files:
        with open(f, "rb") as h:
            out.append(h.read())
    return out


def _as_png(ctx, i, name, side=1024):
    """An input picture as an upright PNG file of a sensible size."""
    from ..pipeline import open_input_image

    img = open_input_image(ctx.data(i))
    img.thumbnail((side, side))
    path = os.path.join(ctx.dir, name)
    img.save(path)
    return path


def _cut_out(ctx, path):
    """The picture with its background transparent (as it came, if it was)."""
    import rembg
    from PIL import Image

    img = Image.open(path).convert("RGBA")
    if img.getextrema()[3][0] < 250:
        return img
    return rembg.remove(img, session=ctx.service.background_session())


# ── The tasks ─────────────────────────────────────────────
def image(ctx):
    """Text (and up to four reference pictures) → pictures."""
    text = str(ctx.opt("prompt", "") or "").strip()[:800]
    if not text:
        raise ValueError("Say what the picture should show.")
    style, pose = ctx.pick("style", list(STYLES)), ctx.pick("pose", list(POSES))
    prompt = object_prompt(text, style, pose) if ctx.opt("forObject", True) and not ctx.inputs else ". ".join(x for x in (text, STYLES[style], POSES[pose]) if x)
    refs = [_as_png(ctx, i, f"reference_{i}.png") for i in range(min(4, len(ctx.inputs)))]
    pictures = _picture(ctx, prompt, refs, ctx.opt("count", 1, 1, 4), str(ctx.opt("aspect", "1:1")))
    for i, data in enumerate(pictures):
        ctx.files[f"image-{i + 1}.png"] = data
    ctx.job.stats = {"images": len(pictures)}


def text3d(ctx):
    """Text → a picture → 3D with the model chosen in the app."""
    text = str(ctx.opt("prompt", "") or "").strip()[:800]
    if not text:
        raise ValueError("Say what to make.")
    data = _picture(ctx, object_prompt(text, ctx.pick("style", list(STYLES)), ctx.pick("pose", list(POSES))))[0]
    ctx.files["image-1.png"] = data
    ctx.service.convert_picture(ctx.job, data)


def views3d(ctx):
    """A video, or several photos of one object, → 3D."""
    import numpy as np
    import torch

    from .. import multiview as mv
    from ..pipeline import open_input_image, pick_device
    from . import views

    if not views.is_installed(ctx.home):
        ctx.stage("download")
        views.ensure(ctx.home, ctx.log, ctx.download, ctx.cancelled)
    ctx.stage("frames")
    want = ctx.opt("frames", 24, 6, 60)
    device = pick_device(ctx.service._torch_pref())
    if device != "cpu":
        now = gpumem.read()
        if now and views.most_views(now["free"]) < want:
            ctx.free_up()
            now = gpumem.read()
        if now:
            room = views.most_views(now["free"])
            if room < 8:
                ctx.log.warn(f"GPU memory: only {now['free']:.1f} GB free — the video is converted on the CPU (slower).")
                device = "cpu"
            else:
                if room < want:
                    ctx.log.warn(f"GPU memory: {now['free']:.1f} GB free is enough for {room} views; {want} were asked for.")
                want = min(want, room)
                ctx.log.info(f"GPU memory: {now['free']:.1f} of {now['total']:.1f} GB free, about "
                             f"{views.BASE_GB + views.PER_VIEW_GB * want:.1f} GB needed for {want} views.")
    if len(ctx.inputs) == 1 and mv.is_video_name(ctx.inputs[0]["name"]):
        frames, info = mv.read_video(ctx.inputs[0]["path"], want, ctx.opt("start", 0.0, 0), ctx.opt("end", 0.0, 0) or None, ctx.step)
        ctx.log.info(f"{info['seconds']} s of video at {info['fps']} frames/s; the {len(frames)} sharpest frames are used.")
    else:
        frames = [mv.shrink(np.asarray(open_input_image(ctx.data(i)).convert("RGB"))) for i in range(min(want, len(ctx.inputs)))]
        if len(frames) < mv.MIN_VIEWS:
            raise ValueError(f"At least {mv.MIN_VIEWS} photos from different sides are needed.")
        frames = mv.same_size(frames)
    ctx.files["input.png"] = mv.contact_sheet(frames)
    ctx.stage("background")
    masks = []
    session = ctx.service.background_session()
    import rembg
    from PIL import Image

    for i, f in enumerate(frames):
        masks.append(mv.clean_mask(np.asarray(rembg.remove(Image.fromarray(f), session=session, only_mask=True), np.float32) / 255))
        ctx.step((i + 1) / len(frames))
    seen = [i for i, m in enumerate(masks) if m.mean() > 0.002]
    if len(seen) < mv.MIN_VIEWS:
        raise ValueError("No clear object was found in the pictures. Film one object that stands out from its background.")
    frames, masks = [frames[i] for i in seen], [masks[i] for i in seen]
    ctx.stage("cameras")
    still = {"on": True, "off": False}.get(str(ctx.opt("turntable", "auto")), None)
    if still is None:
        still = mv.background_is_still(frames, masks)
    if still:
        ctx.log.info("The background does not move: treated as an object on a turntable.")
    if device == "cuda":
        torch.cuda.reset_peak_memory_stats()
    eyes = views.Eyes(ctx.home, device)
    try:
        seen_views = mv.look(eyes.predict, frames, masks, still, ctx.step, log=ctx.log.info)
    finally:
        eyes.close()
    ctx.stage("mesh")
    seen_views = mv.align(mv.agree(seen_views, device), device)
    verts, faces, radius = mv.fuse(seen_views, ctx.opt("resolution", 256, 96, 384), device, tick=ctx.step, floor=not still)
    mesh = mv.largest_surface(verts, faces, max_faces=ctx.opt("faces", 100000, 1000, 500000))
    ctx.stage("bake")
    out, share = mv.bake_views(mesh, seen_views, radius, ctx.opt("textureSize", 2048, 512, 4096), device, ctx.step)
    mv.normalise(out, seen_views["ext"])
    if device == "cuda":
        ctx.job.peak_memory = int(torch.cuda.max_memory_allocated())
        torch.cuda.empty_cache()
    ctx.job.device = device
    ctx.log.info(f"{share * 100:.0f} % of the surface was seen by at least one view; the rest took its neighbours' colours.")
    ctx.finish([out])
    ctx.job.stats.update(views=len(frames), seen=round(share, 3), turntable=bool(still))


def retexture(ctx):
    """New materials for a model, from words or a picture."""
    from . import external, meshops

    parts = meshops.load_mesh(ctx.data(0))
    if len(ctx.inputs) > 1:
        look = _as_png(ctx, 1, "look.png")
    else:
        text = str(ctx.opt("prompt", "") or "").strip()[:800]
        if not text:
            raise ValueError("Describe the new look, or add a picture of it.")
        data = _picture(ctx, object_prompt(text, ctx.pick("style", list(STYLES))))[0]
        ctx.files["image-1.png"] = data
        look = os.path.join(ctx.dir, "look.png")
        with open(look, "wb") as f:
            f.write(data)
    ctx.stage("model")
    shape = os.path.join(ctx.dir, "shape.glb")
    bare = meshops.joined(parts)
    with open(shape, "wb") as f:
        f.write(bare.export(file_type="glb"))
    glb = external.make_mesh(ctx.home, [(look, 0, 0)], os.path.join(ctx.dir, "out.glb"), ctx.gpu, ctx.log, onto=shape,
                             atlas=ctx.opt("textureSize", 2048, 1024, 4096), seed=ctx.opt("seed", 42), free_up=ctx.free_up, step=ctx.step,
                             cancelled=ctx.cancelled, download=ctx.download)
    mesh = meshops.load_mesh(glb)
    meshops.set_metal(mesh)
    meshops.match_brightness(mesh, _cut_out(ctx, look))
    ctx.finish(mesh)


def remesh(ctx):
    from . import meshops

    ctx.stage("work")
    out, obj = meshops.remesh(meshops.load_mesh(ctx.data()), ctx.opt("faces", 30000, 100, 300000),
                              ctx.pick("topology", ["triangle", "quad"]), ctx.opt("textureSize", 2048, 512, 4096))
    if obj:
        ctx.files["result-quads.obj"] = obj
    ctx.finish([out])


def unwrap(ctx):
    from . import meshops

    ctx.stage("work")
    mesh = meshops.load_mesh(ctx.data())
    ctx.finish([meshops.bake_from(mesh, meshops.joined(mesh), ctx.opt("textureSize", 2048, 512, 4096))])


def resize(ctx):
    from . import meshops

    ctx.stage("work")
    ctx.finish(meshops.place(meshops.load_mesh(ctx.data()), ctx.opt("size", 0.0, 0, 1e6), ctx.pick("axis", ["height", "longest"]),
                             ctx.pick("origin", ["bottom", "center", "keep"])))


def print_check(ctx):
    from . import meshops

    ctx.stage("work")
    report = meshops.printability(meshops.load_mesh(ctx.data()), ctx.opt("heightMm", 100.0, 1, 1000), ctx.pick("process", ["fdm", "sla", "color"]))
    ctx.files["report.json"] = json.dumps(report).encode()
    ctx.job.stats = report


def print_repair(ctx):
    from . import meshops

    ctx.stage("work")
    parts, how = meshops.repair(meshops.load_mesh(ctx.data()), ctx.opt("resolution", 200, 64, 320), ctx.opt("textureSize", 2048, 512, 4096))
    ctx.finish(parts)
    ctx.job.stats["repair"] = how


def split(ctx):
    from . import meshops

    ctx.stage("work")
    mesh = meshops.load_mesh(ctx.data())
    n = ctx.opt("parts", 2, 1, 10)
    how = ctx.pick("mode", ["blocks", "loose", "colors"])
    if how == "loose":
        parts = meshops.split_loose(mesh, n)
    elif how == "colors":
        parts = meshops.few_colours(mesh, n)
    else:
        parts = meshops.split_blocks(mesh, max(2, n), ctx.opt("connectors", True))
    gap = ctx.opt("spread", 0.0, 0, 1)
    if gap:
        import numpy as np

        lo = np.min([p.bounds[0] for p in parts], 0)
        hi = np.max([p.bounds[1] for p in parts], 0)
        mid = (lo + hi) / 2
        for p in parts:
            p.apply_translation(((p.bounds[0] + p.bounds[1]) / 2 - mid) * gap)
    ctx.finish(parts)


def colors(ctx):
    from . import meshops

    ctx.stage("work")
    ctx.finish(meshops.few_colours(meshops.load_mesh(ctx.data()), ctx.opt("colors", 4, 1, 16), ctx.opt("faces", 60000, 1000, 300000)))


def base(ctx):
    from . import meshops

    ctx.stage("work")
    ctx.finish(meshops.add_base(meshops.load_mesh(ctx.data()), ctx.pick("style", list(meshops.BASES)), ctx.opt("height", 0.06, 0.01, 0.5),
                                ctx.opt("margin", 0.12, 0, 1)))


def relief(ctx):
    """A picture as a raised plate, a curved lamp shade, a magnet, a key ring."""
    from ..pipeline import open_input_image
    from . import meshops

    ctx.stage("work")
    img = open_input_image(ctx.data())
    img.thumbnail((1536, 1536))
    kind = ctx.pick("product", ["plate", "keychain", "magnet", "lamp"])
    if kind in ("keychain", "magnet") and img.getextrema()[3][0] == 255:
        import rembg

        img = rembg.remove(img, session=ctx.service.background_session())
    ctx.step(0.3)
    heights, mask = meshops.height_map(img, invert=ctx.opt("invert", kind == "lamp"))
    width = ctx.opt("widthMm", {"plate": 100.0, "keychain": 50.0, "magnet": 50.0, "lamp": 120.0}[kind], 20, 250)
    depth, plate = ctx.opt("depthMm", 3.0, 0.2, 60) / width, ctx.opt("baseMm", 0.8 if kind == "lamp" else 2.0, 0.4, 20) / width
    ctx.finish([meshops.relief(img, 1.0, depth, plate, heights, mask, engrave=ctx.opt("engrave", False), side=ctx.opt("detail", 360, 80, 700),
                               bend=ctx.opt("bend", 180.0 if kind == "lamp" else 0.0, -300, 300), ring=kind == "keychain")])
    ctx.job.stats["widthMm"] = width


def markers(ctx):
    """Where the joints would go, for the user to look at and correct."""
    from . import meshops, rigging

    ctx.stage("work")
    kind = ctx.pick("skeleton", ["biped", "quadruped"])
    found = rigging.guess(meshops.load_mesh(ctx.data()), kind)
    ctx.files["markers.json"] = json.dumps({"skeleton": kind, "markers": found}).encode()
    ctx.job.stats = {"skeleton": kind, "markers": found}


def rig(ctx):
    from . import meshops, rigging

    ctx.stage("work")
    kind = ctx.pick("skeleton", ["biped", "quadruped"])
    table = rigging.CLIPS if kind == "biped" else rigging.CLIPS4
    clips = [c for c in str(ctx.opt("clips", "idle") or "").split(",") if c in table][:10]
    given = ctx.options.get("markers")
    mesh = meshops.load_mesh(ctx.data())
    glb, used, joints = rigging.rig(mesh, kind, json.loads(given) if isinstance(given, str) and given else given or None, clips, ctx.opt("speed", 1.0, 0.25, 3), ctx.step)
    ctx.finish(glb)
    ctx.job.stats = {**meshops.stats(mesh), "joints": joints, "clips": clips, "markers": used}


TASKS = {
    "image": image, "text3d": text3d, "views3d": views3d, "retexture": retexture, "remesh": remesh, "unwrap": unwrap, "resize": resize,
    "print-check": print_check, "print-repair": print_repair, "split": split, "colors": colors, "base": base, "relief": relief,
    "markers": markers, "rig": rig,
}
# Tasks that use the graphics card hard run one at a time with conversions;
# the others only need the processor, but share the queue too.
HEAVY = ("image", "text3d", "views3d", "retexture")


def stages(kind):
    return {**{n: (a, b) for n, a, b in STAGES.get(kind, _POST)}, "queued": (0.0, 0.0), "done": (1.0, 1.0)}


def run(kind, job, service):
    ctx = Context(job, service)
    try:
        TASKS[kind](ctx)
    finally:
        ctx.close()


def describe(home, gpu):
    from . import external, rigging, views

    flux = (home, "sd-cpp", ["flux2-klein"], gpu)
    trellis = (home, external.mesh_runtime(gpu), ["trellis2-512", "trellis2-encoder"], gpu)
    need = lambda a: {"installed": external.is_installed(*a), "download": external.missing_bytes(*a)}  # noqa: E731
    return {
        "tasks": sorted(TASKS), "styles": list(STYLES), "poses": list(POSES), "aspects": list(external.SIZES), "clips": rigging.clips_json(),
        "markers": rigging.MARKERS, "tools": {"image": need(flux), "trellis2": need(trellis), "views": {"installed": views.is_installed(home), "download": 542_000_000}},
    }


def picture_bytes(img):
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()
