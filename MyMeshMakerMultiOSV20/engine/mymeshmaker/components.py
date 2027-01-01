"""What the engine has downloaded, piece by piece: listed with its size on the
disk, downloaded ahead of its first use, downloaded again, removed.

Every piece also arrives by itself when something first needs it (Service.
ensure_model, tasks/external.ensure, tasks/views.ensure); this module only
gives the settings window a hand on the same pieces. One at a time, in order.

Weights that sit in the Hugging Face cache of the computer are shared with
other programs: their size is told apart and they stay unless asked for.
"""

import os
import queue
import shutil
import threading
import traceback

from . import catalog, fetch
from .tasks import external, views

# id → (program it runs with, weight set)
EXTRAS = {
    "image": ("sd-cpp", "flux2-klein"),
    "trellis2": ("trellis-cpp", "trellis2-512"),
    "trellis2-1024": ("trellis-cpp", "trellis2-1024"),
    "trellis2-encoder": ("trellis-cpp", "trellis2-encoder"),
    "views": ("", "da3-base"),
}
FEATURES = ["image", "views", "trellis2-1024", "trellis2-encoder"]
# What makes up the common part, beside the models.
BASE_FOLDERS = ("venv", "python", "uv-cache", "u2net", "bin")


def tree_size(*paths):
    """Bytes on the disk; a file with several names (uv links its cache into
    the environment) counts once."""
    total, seen = 0, set()
    stack = [p for p in paths if p]
    while stack:
        p = stack.pop()
        try:
            if os.path.islink(p):
                continue
            if os.path.isdir(p):
                stack.extend(os.path.join(p, n) for n in os.listdir(p))
                continue
            st = os.stat(p)
        except OSError:
            continue
        if st.st_nlink > 1:
            if (st.st_dev, st.st_ino) in seen:
                continue
            seen.add((st.st_dev, st.st_ino))
        total += st.st_size
    return total


def hub_folder(repo):
    """Where the Hugging Face cache of this computer keeps `repo`."""
    try:
        from huggingface_hub.constants import HF_HUB_CACHE
    except ImportError:
        return ""
    return os.path.join(HF_HUB_CACHE, "models--" + repo.replace("/", "--")) if repo else ""


def delete(path):
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path)
    elif os.path.lexists(path):
        os.remove(path)


class Components:
    def __init__(self, service):
        self.service = service
        self.queue = queue.Queue()
        self.lock = threading.Lock()
        self.waiting = {}                 # id → action, until it is done
        self.active = ""
        self.stop = False
        self.progress = {"done": 0, "size": 0}
        self.errors = {}
        self._sizes = {}
        self._thread = None

    # ── What is there ─────────────────────────────────────
    @property
    def home(self):
        return self.service.home

    def ids(self):
        return ["base"] + [m.id for m in self.service.models.MODELS] + FEATURES

    def _runtime(self, cid):
        program = EXTRAS[cid][0]
        gpu = self.service.base_state.get("gpu", "")
        if program == "trellis-cpp":
            program = external.mesh_runtime(gpu)
        return catalog.Runtime(self.home, program, catalog.platform_key(gpu=gpu)) if program else None

    def _own(self, cid):
        """The files and folders that belong to this piece alone."""
        if cid == "base":
            return [os.path.join(self.home, n) for n in BASE_FOLDERS]
        if cid == "views":
            return [os.path.join(self.home, "models", "da3-base")]
        if cid not in EXTRAS:
            return [os.path.join(self.home, "models", cid)]
        weights = [p for a in catalog.weight_set(self.home, EXTRAS[cid][1]) for p in (a.dest, a.dest + ".part")]
        if cid not in ("image", "trellis2"):
            return weights
        # The program, in every version that was ever here.
        root, name = os.path.join(self.home, "runtimes"), EXTRAS[cid][0]
        old = [os.path.join(root, d) for d in os.listdir(root) if d.startswith(name)] if os.path.isdir(root) else []
        rt = self._runtime(cid)
        return weights + old + [p for a in rt.assets(self.home) for p in (a.dest, a.dest + ".part")]

    def _shared(self, cid):
        spec = self.service.models.get(cid)
        if spec is None or spec.external:
            return []
        return [f for f in dict.fromkeys(hub_folder(r) for r in [spec.repo, *(r for r, _ in spec.extra_files)]) if f]

    def _size(self, cid, paths):
        """Measured once and again after a change; the common part has tens of
        thousands of files, so that happens in the background (None until then)."""
        if cid not in self._sizes:
            self._sizes[cid] = None
            if cid == "base":
                threading.Thread(target=lambda: self._sizes.update({cid: tree_size(*paths)}), daemon=True).start()
            else:
                self._sizes[cid] = tree_size(*paths)
        return self._sizes[cid]

    def _status(self, cid):
        svc = self.service
        if cid == "base":
            return ("installed" if svc.state == "ready" else svc.state), None
        spec = svc.models.get(cid)
        if spec is not None and not spec.external:
            st = svc.model_status[cid]["status"]
            return ("installed" if st in ("ready", "loading", "installed") else st), None
        rt = self._runtime(cid)
        if rt is not None and not rt.available:
            return "unavailable", None
        assets = catalog.weight_set(self.home, EXTRAS[cid][1])
        if cid in ("image", "trellis2") and not rt.path():
            assets = assets + rt.assets(self.home)
        missing = [a for a in assets if not os.path.exists(a.dest)]
        whole = not missing and (views.is_installed(self.home) if cid == "views" else cid not in ("image", "trellis2") or bool(rt.path()))
        return ("installed" if whole else "not-installed"), catalog.total_size(missing)

    def describe(self):
        items = []
        for cid in self.ids():
            spec = self.service.models.get(cid)
            status, download = self._status(cid)
            own, shared = self._size(cid, self._own(cid)), self._size("shared:" + cid, self._shared(cid))
            if status != "installed" and spec is not None and not spec.external:
                shared = 0                           # another program's, as far as we know
            action = self.waiting.get(cid, "")
            item = {
                "id": cid, "group": "base" if cid == "base" else "model" if spec else "feature",
                "name": spec.name if spec else "", "license": spec.license if spec else "", "label": spec.size_label if spec else "",
                "status": status, "size": own, "shared": shared, "download": download,
                "error": self.errors.get(cid, ""), "action": action, "active": cid == self.active,
            }
            if status == "not-installed" and own:
                item["partial"] = True
            if cid == self.active and action != "remove":
                item["progress"] = dict(self.progress)
            items.append(item)
        return {"items": items, "busy": self.service.working(), "ready": self.service.state == "ready"}

    # ── Changing it ───────────────────────────────────────
    def ask(self, cid, action, shared=False):
        """Puts an action in the queue. ValueError when it cannot be."""
        if cid not in self.ids() or cid == "base" or action not in ("install", "reinstall", "remove"):
            raise ValueError(f"No such component or action: {cid} {action}")
        if self.service.state != "ready":
            raise ValueError("The engine is still being installed.")
        if action != "install" and self.service.working():
            raise ValueError("A conversion is running; try again when it is done.")
        spec = self.service.models.get(cid)
        if action != "remove" and spec is not None and self.service.model_status[cid]["status"] == "needs-license":
            raise ValueError(f"{spec.name}: the license has not been accepted")
        with self.lock:
            if cid in self.waiting:
                return False
            self.waiting[cid] = action
            self.errors.pop(cid, None)
            if self._thread is None:
                self._thread = threading.Thread(target=self._work, name="components", daemon=True)
                self._thread.start()
        self.queue.put((cid, action, shared))
        return True

    def cancel(self, cid):
        with self.lock:
            if cid not in self.waiting:
                return False
            if cid == self.active:
                self.stop = True
                self.service.installer.cancelled = True
            else:
                self.waiting.pop(cid)
        return True

    def _work(self):
        while True:
            self.run_one(*self.queue.get())

    def run_one(self, cid, action, shared):
        from .installer import Cancelled

        svc, log = self.service, self.service.log
        with self.lock:
            if cid not in self.waiting:              # taken back while it waited
                return
            self.active, self.stop = cid, False
            self.progress = {"done": 0, "size": 0}
        log.info(f"Component {cid}: {action} …")
        try:
            # The same locks a conversion takes: neither pulls files from
            # under the other, nor downloads what the other is downloading.
            with svc.model_lock, fetch.exclusive(lambda: self.stop):
                if self.stop:
                    raise Cancelled()
                if action != "install" and svc.working():
                    raise RuntimeError("A conversion is running; try again when it is done.")
                spec = svc.models.get(cid)
                inside = spec is not None and not spec.external
                if action == "remove" or (action == "reinstall" and not inside):
                    self._remove(cid, shared)
                if action != "remove":
                    self._install(cid, spec, again=action == "reinstall")
            log.info(f"Component {cid}: {action} done.")
        except (Cancelled, fetch.Cancelled):
            log.warn(f"Component {cid}: {action} cancelled.")
        except Exception as e:  # noqa: BLE001
            self.errors[cid] = str(e).splitlines()[0] if str(e) else e.__class__.__name__
            log.error(f"Component {cid}: {action} failed: {self.errors[cid]}")
            log.debug(traceback.format_exc())
        finally:
            with self.lock:
                self.active = ""
                self.waiting.pop(cid, None)
                if svc.installer is not None:
                    svc.installer.cancelled = False
            self._sizes = {k: v for k, v in self._sizes.items() if k == "base"}
            svc.forget_status(cid)

    def _report(self, done, size):
        self.progress = {"done": int(done), "size": int(size)}

    def _install(self, cid, spec, again):
        svc = self.service
        if spec is not None:
            svc.ensure_model(cid, load=False, again=again and not spec.external)
        elif cid == "views":
            views.ensure(self.home, svc.log, self._report, lambda: self.stop)
        else:
            name, weights = EXTRAS[cid]
            if name == "sd-cpp":
                external.ensure(self.home, name, [weights], svc.base_state.get("gpu", ""), svc.log, self._report, lambda: self.stop)
            else:                                    # an addition to TRELLIS.2: only its weights
                fetch.fetch_all(catalog.weight_set(self.home, weights), self._report, lambda: self.stop)

    def _remove(self, cid, shared):
        svc = self.service
        spec = svc.models.get(cid)
        if spec is not None:
            svc.drop_model(spec)
        for path in self._own(cid) + (self._shared(cid) if shared else []):
            delete(path)
        if cid in EXTRAS:
            folder = catalog.weight_dir(self.home, EXTRAS[cid][1])
            if os.path.isdir(folder) and not os.listdir(folder):
                os.rmdir(folder)
