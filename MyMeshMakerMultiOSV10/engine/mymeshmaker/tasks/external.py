"""The two programs the engine runs beside itself: stable-diffusion.cpp
(pictures from text, with FLUX.2 klein) and trellis.cpp (3D from pictures and
textures for existing meshes, with TRELLIS.2).

Each run is one process: it holds the graphics memory only while it works.
Before it starts the free memory is read and a setting that fits is chosen;
while it works the memory is watched (gpumem.py).
"""

import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from collections import deque

from .. import catalog, fetch, gpumem
from ..installer import no_window

# (setting, GB of free graphics memory it needs), best first.
# Measured peaks: pictures 3.4 GB, TRELLIS.2 at 512 2.8 GB; with room to spare.
IMAGE_LEVELS = [("fast", 4.0), ("offload", 3.0)]
MESH_LEVELS = {512: [("512", 3.5)], 1024: [("1024", 10.5), ("512", 3.5)]}
SHOWN = re.compile(r"(\d+)\s*/\s*(\d+)")


def mesh_runtime(gpu):
    """Which trellis.cpp to use here: the newer one that comes with the app
    (Windows, a recent NVIDIA driver) or the published build."""
    rt = catalog.Runtime("", "trellis-cpp-new", catalog.platform_key(gpu=gpu))
    return rt.name if rt.available and gpumem.driver() >= rt.min_driver else "trellis-cpp"


def ensure(home, runtime_name, sets, gpu, log, progress=None, cancelled=lambda: False):
    """Installs what is missing. Returns (program path, [weight folders])."""
    with fetch.exclusive(cancelled):
        return _ensure(home, runtime_name, sets, gpu, log, progress, cancelled)


def _ensure(home, runtime_name, sets, gpu, log, progress, cancelled):
    rt = catalog.Runtime(home, runtime_name, catalog.platform_key(gpu=gpu))
    if not rt.available:
        raise RuntimeError(f"{runtime_name} has no build for this computer ({rt.key}). "
                           "Use an engine on another computer (Settings → Engine).")
    assets = [] if rt.path() else rt.assets(home)
    for s in sets:
        assets += catalog.weight_set(home, s)
    todo = [a for a in assets if not os.path.exists(a.dest)]
    if todo:
        log.info(f"Downloading {len(todo)} file(s), {catalog.total_size(todo) / 1e9:.1f} GB (once): "
                 + ", ".join(os.path.basename(a.dest) for a in todo))
        fetch.fetch_all(assets, progress, cancelled)
    if not rt.path():
        staging = rt.dir + ".parts"
        shutil.rmtree(staging, ignore_errors=True)
        for i, a in enumerate(rt.assets(home)):
            fetch.unpack(a.dest, os.path.join(staging, str(i)))
            shutil.copytree(os.path.join(staging, str(i)), os.path.join(staging, "all"), dirs_exist_ok=True)
        if rt.bundle:
            # Our own program with the published libraries, which it looks for
            # beside itself.
            flat = os.path.join(staging, "flat")
            shutil.copytree(rt.bundle, flat)
            for folder, _, names in os.walk(os.path.join(staging, "all")):
                for n in names:
                    if n.lower().endswith(".dll"):
                        shutil.move(os.path.join(folder, n), os.path.join(flat, n))
            shutil.rmtree(os.path.join(staging, "all"))
            os.replace(flat, os.path.join(staging, "all"))
        shutil.rmtree(rt.dir, ignore_errors=True)
        os.replace(os.path.join(staging, "all"), rt.dir)
        shutil.rmtree(staging, ignore_errors=True)
        for a in rt.assets(home):
            os.remove(a.dest)                             # unpacked; no need to keep both
        if not rt.path():
            raise RuntimeError(f"{runtime_name}: {rt.program} was not in the download.")
        if os.name != "nt":
            os.chmod(rt.path(), 0o755)
    return rt.path(), [catalog.weight_dir(home, s) for s in sets]


def is_installed(home, runtime_name, sets, gpu):
    rt = catalog.Runtime(home, runtime_name, catalog.platform_key(gpu=gpu))
    return bool(rt.available and rt.path()) and all(catalog.installed(catalog.weight_set(home, s)) for s in sets)


def missing_bytes(home, runtime_name, sets, gpu):
    rt = catalog.Runtime(home, runtime_name, catalog.platform_key(gpu=gpu))
    assets = ([] if rt.path() else rt.assets(home)) + [a for s in sets for a in catalog.weight_set(home, s)]
    return sum(a.size for a in assets if not os.path.exists(a.dest))


class Failed(RuntimeError):
    pass


def run(cmd, log, src, on_line=None, cancelled=lambda: False, watch=True, timeout=3600):
    """Runs a program to its end, its output into the log. Returns the watch
    (memory use) or None. Raises Failed, gpumem.NotEnoughMemory, Cancelled."""
    log.debug("$ " + " ".join(f'"{c}"' if " " in str(c) else str(c) for c in cmd), src=src)
    env = dict(os.environ)
    if os.name != "nt":
        env["LD_LIBRARY_PATH"] = os.path.dirname(cmd[0]) + os.pathsep + env.get("LD_LIBRARY_PATH", "")
    proc = subprocess.Popen([str(c) for c in cmd], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                            cwd=os.path.dirname(cmd[0]), env=env, **no_window())
    guard = gpumem.Watch(proc, log=log) if watch else None
    tail = deque(maxlen=12)
    stopped = threading.Event()

    def killer():
        end = time.time() + timeout
        while proc.poll() is None:
            if cancelled() or time.time() > end:
                stopped.set()
                proc.kill()
                return
            time.sleep(0.3)

    threading.Thread(target=killer, daemon=True).start()
    buf = b""
    try:
        while True:
            block = proc.stdout.read1(4096)
            if not block:
                break
            buf += block
            *lines, buf = re.split(rb"[\r\n]+", buf)          # progress bars use \r
            for raw in lines:
                line = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", raw.decode("utf-8", "replace")).strip()
                if not line:
                    continue
                tail.append(line)
                if on_line:
                    on_line(line)
                if not SHOWN.search(line) or "|" not in line:
                    log.debug(line, src=src)
    except BaseException:                                 # a cancel raised by on_line
        proc.kill()
        proc.wait()
        proc.stdout.close()
        raise
    code = proc.wait()
    proc.stdout.close()
    if stopped.is_set():
        if cancelled():
            raise fetch.Cancelled()
        raise Failed(f"{src} took longer than {timeout // 60} minutes and was stopped.")
    if guard:
        guard.thread.join(2)
        if guard.tripped:
            raise gpumem.NotEnoughMemory(
                "The graphics memory filled up during the conversion, so it was stopped. "
                "Close other programs that use the GPU, or choose a lower resolution.", 0, 0)
    if code != 0:
        said = next((x for x in reversed(tail) if re.search(r"error|fail|cannot|unable|not found", x, re.I)), tail[-1] if tail else "")
        raise Failed(f"{src} stopped with code {code}: {said}")
    return guard


# ── Pictures ──────────────────────────────────────────────
SIZES = {"1:1": (1024, 1024), "3:4": (896, 1152), "4:3": (1152, 896), "9:16": (768, 1344), "16:9": (1344, 768), "2:3": (832, 1216), "3:2": (1216, 832)}


def make_images(home, prompt, out_dir, gpu, log, count=1, aspect="1:1", seed=-1, steps=4, references=(), size=None,
                free_up=None, step=lambda f: None, cancelled=lambda: False, download=None):
    """`count` PNG paths."""
    program, (folder,) = ensure(home, "sd-cpp", ["flux2-klein"], gpu, log, download, cancelled)
    level, _ = gpumem.plan(IMAGE_LEVELS, free_up=free_up, allow_cpu=True, log=log, what="Making a picture")
    w, h = size or SIZES.get(aspect, SIZES["1:1"])
    if level in ("offload", "cpu") and size is None:
        w, h = w * 3 // 4 // 64 * 64, h * 3 // 4 // 64 * 64
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, "picture_%02d.png" if count > 1 else "picture.png")
    cmd = [program, "--diffusion-model", os.path.join(folder, "flux-2-klein-4b-Q4_0.gguf"),
           "--llm", os.path.join(folder, "Qwen3-4B-Q4_K_M.gguf"), "--vae", os.path.join(folder, "flux2-vae.safetensors"),
           "-p", prompt, "--cfg-scale", "1.0", "--steps", str(steps), "-W", str(w), "-H", str(h), "-b", str(count),
           "-s", str(seed), "-o", out, "--disable-image-metadata", "--vae-tiling", "--offload-to-cpu"]
    for r in references:
        cmd += ["-r", r]
    if level == "cpu":
        cmd += ["--backend", "cpu"]
    else:
        # Its own budget: never more than the free memory less the reserve.
        cmd += ["--max-vram", str(-round(gpumem.RESERVE_GB, 1))]
    total = max(1, count * steps)
    seen = [0, 0]

    def on_line(line):
        m = SHOWN.search(line)
        if m and int(m.group(2)) == steps:
            now = int(m.group(1))
            if now < seen[1]:
                seen[0] += steps
            seen[1] = now
            step(min(1.0, (seen[0] + now) / total))

    guard = run(cmd, log, "sd.cpp", on_line, cancelled, watch=level != "cpu")
    if guard:
        log.info(f"The picture took {guard.used:.1f} GB of graphics memory at its peak.")
    files = sorted(os.path.join(out_dir, f) for f in os.listdir(out_dir) if f.startswith("picture") and f.endswith(".png"))
    if not files:
        raise Failed("No picture was written.")
    return files


# ── 3D ────────────────────────────────────────────────────
MESH_STAGES = [("birefnet", 0.03), ("dino", 0.06), ("sparse", 0.1), ("ss", 0.1), ("shape", 0.3), ("tex", 0.55), ("remesh", 0.78),
               ("decimat", 0.84), ("unwrap", 0.88), ("bake", 0.94)]


def make_mesh(home, views, out, gpu, log, resolution=512, texture=True, faces=0, atlas=2048, seed=42, steps=12, onto=None,
              free_up=None, step=lambda f: None, cancelled=lambda: False, download=None):
    """GLB bytes. views: [(png path, azimuth, elevation)], the first the
    front; `onto`: a mesh file to texture instead of making a shape."""
    sets = ["trellis2-512"] + (["trellis2-1024"] if resolution >= 1024 else []) + (["trellis2-encoder"] if onto else [])
    level, _ = gpumem.plan(MESH_LEVELS[1024 if resolution >= 1024 else 512], free_up=free_up, log=log, what="TRELLIS.2")
    runtime = mesh_runtime(gpu)
    new = runtime != "trellis-cpp"
    if onto and not new:
        raise Failed("A new texture for a finished model needs Windows and an NVIDIA driver 580 or newer.")
    program, folders = ensure(home, runtime, sets, gpu, log, download, cancelled)
    res = int(level)
    cmd = [program, "--models", folders[0], "--res", str(res), "--seed", str(seed), "--steps", str(steps), "--webp", "off",
           "--atlas", str(atlas), "--require-gpu", "-o", out]
    if faces and new:
        cmd += ["--faces", str(max(1000, int(faces)))]
    if not texture:
        cmd += ["--no-texture"]
    if onto:
        cmd += ["--texture-mesh", onto, "--image", views[0][0]]
    elif len(views) == 1:
        cmd += ["--image", views[0][0]]
    else:
        for path, az, el in views[:12]:
            cmd += ["--view", f"{path}:{az:.0f}:{el:.0f}"]
    best = [0.0]

    def on_line(line):
        low = line.lower()
        for word, at in MESH_STAGES:
            if word in low and at > best[0]:
                best[0] = at
                step(at)
                break

    guard = run(cmd, log, "trellis.cpp", on_line, cancelled, timeout=5400)
    if guard:
        log.info(f"TRELLIS.2 at {res} took {guard.used:.1f} GB of graphics memory at its peak ({guard.lowest or 0:.1f} GB were left).")
    if not os.path.exists(out):
        raise Failed("No 3D model was written.")
    with open(out, "rb") as f:
        glb = f.read()
    if faces and not new:
        # The published build cannot aim at a face count.
        from . import meshops

        mesh = meshops.load_mesh(glb)
        if sum(len(p.faces) for p in meshops.as_list(mesh)) > faces * 1.2:
            glb = meshops.to_glb(meshops.remesh(mesh, faces, size=atlas)[0])
    return glb


def workdir(home):
    root = os.path.join(home, "work")
    os.makedirs(root, exist_ok=True)
    return tempfile.mkdtemp(dir=root)
