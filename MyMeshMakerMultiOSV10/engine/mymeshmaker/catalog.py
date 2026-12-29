"""Programs and weights fetched on demand, pinned: exact release, exact
commit, size and SHA-256. Nothing here is installed until a feature needs it.
"""

import json
import os
import platform

from .fetch import Asset, find_file, hf

with open(os.path.join(os.path.dirname(__file__), "catalog.json"), encoding="utf-8") as _f:
    DATA = json.load(_f)

# engine/runtimes: programs built for this app (scripts/build-trellis.mjs).
BUNDLES = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "runtimes")


def platform_key(system=None, machine=None, gpu=None):
    system = (system or platform.system()).lower()
    machine = (machine or platform.machine()).lower()
    arm = machine in ("arm64", "aarch64")
    if system == "darwin":
        return "mac-arm" if arm else "mac-intel"
    name = "win" if system == "windows" else "linux"
    if arm:
        return f"{name}-arm"
    return f"{name}-{'cuda' if gpu else 'cpu'}"


class Runtime:
    """A prebuilt program: where it lives and the archives it comes in."""

    def __init__(self, home, name, key):
        spec = DATA["runtimes"][name]
        self.name, self.key = name, key
        self.version = spec["version"]
        self.archives = spec["builds"].get(key)
        self.dir = os.path.join(home, "runtimes", f"{name}-{self.version}-{key}")
        self.program = spec["program"] + (".exe" if key.startswith("win") else "")
        self.min_driver = spec.get("minDriver", 0)
        # A program that comes with the app; only its libraries are downloaded.
        self.bundle = os.path.join(BUNDLES, spec["bundled"]) if spec.get("bundled") else ""

    @property
    def available(self):
        return bool(self.archives) and (not self.bundle or os.path.exists(os.path.join(self.bundle, self.program)))

    def path(self):
        return find_file(self.dir, self.program) if os.path.isdir(self.dir) else ""

    def assets(self, home):
        base = DATA["runtimes"][self.name]["base"]
        return [Asset(a.get("url") or f"{base}/{a['name']}", os.path.join(home, "downloads", a["name"]), a["sha256"], a["size"])
                for a in self.archives or []]


def weight_set(home, name):
    """The files of one weight set, all under models/<folder>."""
    spec = DATA["weights"][name]
    root = os.path.join(home, "models", spec["folder"])
    return [Asset(hf(f["repo"], f["commit"], f["file"]), os.path.join(root, f.get("as") or os.path.basename(f["file"])),
                  f["sha256"], f["size"]) for f in spec["files"]]


def weight_dir(home, name):
    return os.path.join(home, "models", DATA["weights"][name]["folder"])


def installed(assets):
    return all(os.path.exists(a.dest) for a in assets)


def total_size(assets):
    return sum(a.size for a in assets)
