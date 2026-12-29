"""Downloads that survive an interruption: files are fetched into `*.part`,
continued where they stopped, checked against their SHA-256 and only then
given their real name. Several files at a time.
"""

import hashlib
import os
import shutil
import threading
import time
import urllib.error
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import contextmanager

# Held while pieces are downloaded, unpacked or removed (components.py).
_busy = threading.RLock()
CHUNK = 1 << 20
TRIES = 6


class Cancelled(Exception):
    pass


@contextmanager
def exclusive(cancelled=lambda: False):
    """One download (or removal) of pieces at a time; can be given up while waiting."""
    while not _busy.acquire(timeout=0.3):
        if cancelled():
            raise Cancelled()
    try:
        yield
    finally:
        _busy.release()


class Asset:
    """One file: where it comes from, where it goes, what it must be."""

    def __init__(self, url, dest, sha256="", size=0):
        self.url, self.dest, self.sha256, self.size = url, dest, sha256.lower(), size


def hf(repo, commit, name):
    return f"https://huggingface.co/{repo}/resolve/{commit}/{name}"


def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            block = f.read(CHUNK * 4)
            if not block:
                return h.hexdigest()
            h.update(block)


def _one(asset, on_bytes, cancelled):
    if os.path.exists(asset.dest):
        return
    os.makedirs(os.path.dirname(asset.dest), exist_ok=True)
    part = asset.dest + ".part"
    fails = 0
    while True:
        have = os.path.getsize(part) if os.path.exists(part) else 0
        if asset.size and have >= asset.size:
            break
        req = urllib.request.Request(asset.url, headers={"User-Agent": "MyMeshMaker"})
        if have:
            req.add_header("Range", f"bytes={have}-")
        try:
            with urllib.request.urlopen(req, timeout=60) as res:
                if have and res.status != 206:         # the server starts over
                    on_bytes(-have)
                    have = 0
                expected = have + int(res.headers.get("Content-Length") or 0)
                with open(part, "ab" if have else "wb") as f:
                    while True:
                        if cancelled():
                            raise Cancelled()
                        block = res.read(CHUNK)
                        if not block:
                            break
                        f.write(block)
                        on_bytes(len(block))
            if os.path.getsize(part) >= expected:
                break
            raise OSError("the connection closed early")
        except urllib.error.HTTPError as e:
            if e.code == 416:                          # nothing left to send
                break
            if e.code in (401, 403, 404):
                raise RuntimeError(f"{asset.url}: HTTP {e.code}") from e
            fails += 1
            if fails >= TRIES:
                raise
        except (OSError, urllib.error.URLError):
            fails += 1
            if fails >= TRIES:
                raise
        time.sleep(min(20, 2 ** fails))
    if asset.sha256 and digest(part) != asset.sha256:
        os.remove(part)
        raise RuntimeError(f"{os.path.basename(asset.dest)}: the download is damaged (checksum mismatch); try again.")
    os.replace(part, asset.dest)


def fetch_all(assets, progress=None, cancelled=lambda: False, workers=3):
    """Downloads what is missing. progress(done_bytes, total_bytes)."""
    todo = [a for a in assets if not os.path.exists(a.dest)]
    if not todo:
        return 0
    total = sum(a.size for a in todo)
    need = total * 1.02
    root = os.path.dirname(todo[0].dest)
    os.makedirs(root, exist_ok=True)
    if need and shutil.disk_usage(root).free < need:
        raise RuntimeError(f"Not enough disk space: {need / 1e9:.1f} GB is needed in {root}.")
    lock = threading.Lock()
    done = [sum(os.path.getsize(a.dest + ".part") for a in todo if os.path.exists(a.dest + ".part"))]
    stop = threading.Event()

    def add(n):
        with lock:
            done[0] += n
            if progress:
                progress(done[0], total)

    with ThreadPoolExecutor(workers) as pool:
        jobs = [pool.submit(_one, a, add, lambda: stop.is_set() or cancelled()) for a in todo]
        try:
            for j in as_completed(jobs):
                j.result()
        except BaseException:
            stop.set()
            raise
    return len(todo)


def unpack(archive, target):
    """Unpacks a zip or tar.gz into `target` (refusing paths that leave it)."""
    tmp = target + ".new"
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp)
    if archive.endswith(".zip"):
        root = os.path.realpath(tmp)
        with zipfile.ZipFile(archive) as z:
            for n in z.namelist():
                if not os.path.realpath(os.path.join(tmp, n)).startswith(root):
                    raise RuntimeError(f"Unsafe path in {os.path.basename(archive)}: {n}")
            z.extractall(tmp)
    else:
        import tarfile

        with tarfile.open(archive) as t:
            t.extractall(tmp, filter="data")
    shutil.rmtree(target, ignore_errors=True)
    os.replace(tmp, target)


def find_file(root, name):
    for base, _dirs, files in os.walk(root):
        if name in files:
            return os.path.join(base, name)
    return ""
