"""Is there room on the GPU for this? Asked before every conversion.

Running a graphics card out of memory is not only a failed job: on Windows it
can take the display driver, and once the whole computer, down. So nothing
heavy starts until the free memory has been read (from the driver, which sees
the other programs too), and programs the engine runs beside itself are
watched and stopped before the card is full.

  plan(needs, …)  picks the best setting that fits, or says why none does
  watch(proc, …)  stops a child process when free memory falls below the floor
"""

import functools
import subprocess
import threading
import time

GB = 1024 ** 3
# Kept free for the desktop and the display driver.
RESERVE_GB = 0.6
# A running child is stopped when less than this is left.
FLOOR_GB = 0.25


class NotEnoughMemory(RuntimeError):
    """No setting fits. `need` and `free` are GB."""

    def __init__(self, message, need=0.0, free=0.0):
        super().__init__(message)
        self.need, self.free = need, free


def _smi():
    from .installer import no_window

    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.total,memory.free,name", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=10, **no_window())
        if out.returncode != 0:
            return None
        total, free, name = [p.strip() for p in out.stdout.strip().splitlines()[0].split(",", 2)]
        return {"total": float(total) / 1024, "free": float(free) / 1024, "name": name, "kind": "cuda"}
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        return None


@functools.lru_cache(maxsize=1)
def driver():
    """The NVIDIA driver's major version, 0 without one."""
    from .installer import no_window

    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=driver_version", "--format=csv,noheader"],
                             capture_output=True, text=True, timeout=10, **no_window())
        return int(out.stdout.strip().split(".")[0]) if out.returncode == 0 else 0
    except (OSError, ValueError, subprocess.SubprocessError):
        return 0


def _mps():
    try:
        import torch

        if not torch.backends.mps.is_available():
            return None
        total = torch.mps.recommended_max_memory() / GB
        used = torch.mps.driver_allocated_memory() / GB
        return {"total": total, "free": max(0.0, total - used), "name": "Apple GPU", "kind": "mps"}
    except Exception:  # noqa: BLE001 — no torch yet, or an older one
        return None


def read():
    """{total, free (GB), name, kind} of the GPU, or None without one."""
    return _smi() or _mps()


def fits(need_gb, free_gb, reserve=RESERVE_GB):
    return free_gb >= need_gb + reserve


def plan(levels, gpu=None, free_up=None, allow_cpu=False, log=None, what="This conversion", settle=3.0):
    """The first of `levels` that fits. levels: [(name, GB needed)], best first.

    When the best does not fit, `free_up()` is called once (the engine unloads
    its own models) and the memory is read again. Returns (name, reading);
    ("cpu", reading) when nothing fits but the CPU may be used. Raises
    NotEnoughMemory otherwise."""
    look = (lambda: gpu) if gpu is not None else read
    now = look()
    if now is None:
        if allow_cpu:
            return "cpu", None
        raise NotEnoughMemory(f"{what} needs a GPU, and none was found.", levels[-1][1], 0)
    if not fits(levels[0][1], now["free"]) and free_up is not None:
        free_up()
        # The driver takes a moment to give memory back.
        end = time.time() + settle
        while True:
            now = look()
            if fits(levels[0][1], now["free"]) or time.time() >= end:
                break
            time.sleep(0.4)
    for i, (name, need) in enumerate(levels):
        if fits(need, now["free"]):
            if log:
                log.info(f"GPU memory: {now['free']:.1f} of {now['total']:.1f} GB free, {need:.1f} GB needed"
                         + (f" — the lighter setting “{name}” is used." if i else " — enough."))
            return name, now
    least = levels[-1][1]
    if allow_cpu:
        if log:
            log.warn(f"GPU memory: {now['free']:.1f} GB free, at least {least + RESERVE_GB:.1f} GB needed — using the CPU (slower).")
        return "cpu", now
    raise NotEnoughMemory(
        f"Not enough GPU memory: {now['free']:.1f} GB free, {least + RESERVE_GB:.1f} GB needed. "
        "Close other programs that use the GPU and try again.", least + RESERVE_GB, now["free"])


class Watch:
    """Watches the card while a child runs. `lowest` is the least memory that
    was free, `tripped` whether the child was stopped for it."""

    def __init__(self, proc, floor=FLOOR_GB, every=0.7, reader=read, log=None):
        self.proc, self.floor, self.every, self.reader, self.log = proc, floor, every, reader, log
        self.lowest = None
        self.first = None
        self.tripped = False
        self.thread = threading.Thread(target=self._run, name="gpu-watch", daemon=True)
        self.thread.start()

    def _run(self):
        low = 0
        while self.proc.poll() is None:
            now = self.reader()
            if now:
                free = now["free"]
                self.first = free if self.first is None else self.first
                self.lowest = free if self.lowest is None else min(self.lowest, free)
                # Two readings in a row: a single dip may already be over.
                low = low + 1 if free < self.floor else 0
                if low >= 2:
                    self.tripped = True
                    if self.log:
                        self.log.error(f"GPU memory almost full ({free:.2f} GB left): the conversion is stopped before the driver fails.")
                    self.proc.kill()
                    return
            time.sleep(self.every)

    @property
    def used(self):
        """GB the child took at its peak."""
        return 0.0 if self.first is None else max(0.0, self.first - self.lowest)
