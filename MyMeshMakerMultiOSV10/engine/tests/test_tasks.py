"""The parts around the tasks: downloads, the graphics-memory gate, the
catalog, running a program, and the server's uploads and tasks."""

import hashlib
import http.server
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from mymeshmaker import catalog, fetch, gpumem, tasks  # noqa: E402
from mymeshmaker.logbuf import LogBuffer  # noqa: E402
from mymeshmaker.pipeline import Cancelled, Job  # noqa: E402
from mymeshmaker.tasks import external  # noqa: E402


class Files(http.server.BaseHTTPRequestHandler):
    """Serves DATA with ranges; `cut` drops the first connection half-way."""

    DATA = os.urandom(3_000_000)
    cut = False
    ranges = []

    def log_message(self, *a):
        pass

    def do_GET(self):
        start = 0
        asked = self.headers.get("Range")
        Files.ranges.append(asked)
        if asked:
            start = int(asked.split("=")[1].split("-")[0])
        body = self.DATA[start:]
        self.send_response(206 if asked else 200)
        self.send_header("Content-Length", str(len(body)))
        if asked:
            self.send_header("Content-Range", f"bytes {start}-{len(self.DATA) - 1}/{len(self.DATA)}")
        self.end_headers()
        if Files.cut:
            Files.cut = False
            self.wfile.write(body[: len(body) // 2])
            self.wfile.flush()
            self.connection.close()
            return
        try:
            self.wfile.write(body)
        except OSError:
            pass


class FetchTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Files)
        threading.Thread(target=self.web.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.web.server_address[1]}/x"
        self.sha = hashlib.sha256(Files.DATA).hexdigest()
        Files.ranges = []

    def tearDown(self):
        self.web.shutdown()
        self.web.server_close()
        shutil.rmtree(self.dir, ignore_errors=True)

    def asset(self, sha=None):
        return fetch.Asset(self.url, os.path.join(self.dir, "a", "x.bin"), sha or self.sha, len(Files.DATA))

    def test_a_dropped_download_goes_on_where_it_stopped(self):
        Files.cut = True
        seen = []
        a = self.asset()
        fetch.fetch_all([a], lambda d, t: seen.append((d, t)))
        with open(a.dest, "rb") as f:
            self.assertEqual(f.read(), Files.DATA)
        self.assertTrue(any(Files.ranges))
        self.assertEqual(seen[-1], (len(Files.DATA), len(Files.DATA)))
        n = len(Files.ranges)
        fetch.fetch_all([a])                               # already there
        self.assertEqual(len(Files.ranges), n)

    def test_wrong_content_is_refused_and_not_kept(self):
        a = self.asset("0" * 64)
        with self.assertRaises(Exception):
            fetch.fetch_all([a])
        self.assertFalse(os.path.exists(a.dest))

    def test_cancel(self):
        with self.assertRaises(fetch.Cancelled):
            fetch.fetch_all([self.asset()], cancelled=lambda: True)

    def test_unpack_refuses_paths_outside(self):
        import zipfile

        p = os.path.join(self.dir, "evil.zip")
        with zipfile.ZipFile(p, "w") as z:
            z.writestr("../evil.txt", "x")
        try:
            fetch.unpack(p, os.path.join(self.dir, "out"))
        except Exception:  # noqa: BLE001 — refusing is fine too
            pass
        self.assertFalse(os.path.exists(os.path.join(self.dir, "evil.txt")))


class MemoryTest(unittest.TestCase):
    LEVELS = [("fine", 6.0), ("light", 3.0)]
    gpu = staticmethod(lambda free: {"total": 8.0, "free": free, "name": "x", "kind": "cuda"})

    def test_the_best_setting_that_fits(self):
        self.assertEqual(gpumem.plan(self.LEVELS, self.gpu(7.0))[0], "fine")
        self.assertEqual(gpumem.plan(self.LEVELS, self.gpu(6.3), settle=0)[0], "light")     # the reserve counts

    def test_too_little_memory_never_starts(self):
        with self.assertRaises(gpumem.NotEnoughMemory) as e:
            gpumem.plan(self.LEVELS, self.gpu(2.0), settle=0)
        self.assertIn("2.0 GB free", str(e.exception))
        self.assertEqual(gpumem.plan(self.LEVELS, self.gpu(2.0), allow_cpu=True, settle=0)[0], "cpu")

    def test_the_engine_gives_its_memory_back_first(self):
        real, state = gpumem.read, {"free": 2.0}
        gpumem.read = lambda: self.gpu(state["free"])
        try:
            self.assertEqual(gpumem.plan(self.LEVELS, free_up=lambda: state.update(free=7.5), settle=0.1)[0], "fine")
        finally:
            gpumem.read = real

    def test_a_program_is_stopped_before_the_card_is_full(self):
        import subprocess

        p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
        try:
            w = gpumem.Watch(p, every=0.01, reader=lambda: self.gpu(0.1))
            p.wait(10)
            w.thread.join(5)
            self.assertTrue(w.tripped)
        finally:
            p.kill()

    def test_a_model_goes_to_the_cpu_when_the_card_is_busy(self):
        try:
            import torch  # noqa: F401
        except ImportError:
            self.skipTest("no torch")
        from mymeshmaker import models
        from mymeshmaker.pipeline import Engine

        real = gpumem.read
        try:
            eng = Engine("", LogBuffer())
            spec = models.get("triposr")
            gpumem.read = lambda: self.gpu(1.0)
            self.assertEqual(eng.device_with_room(spec, "cuda"), "cpu")
            gpumem.read = lambda: self.gpu(7.9)
            self.assertEqual(eng.device_with_room(spec, "cuda"), "cuda")
            self.assertEqual(eng.device_with_room(spec, "cpu"), "cpu")
        finally:
            gpumem.read = real


class CatalogTest(unittest.TestCase):
    def test_platforms(self):
        self.assertEqual(catalog.platform_key("Windows", "AMD64", gpu="x"), "win-cuda")
        self.assertEqual(catalog.platform_key("Linux", "x86_64", gpu=""), "linux-cpu")
        self.assertEqual(catalog.platform_key("Darwin", "arm64"), "mac-arm")

    def test_everything_is_pinned(self):
        for name, rt in catalog.DATA["runtimes"].items():
            for key, archives in rt["builds"].items():
                for a in archives:
                    self.assertEqual(len(a["sha256"]), 64, f"{name} {key}")
        for name in catalog.DATA["weights"]:
            for a in catalog.weight_set("H", name):
                self.assertRegex(a.url, r"/resolve/[0-9a-f]{40}/")
                self.assertGreater(a.size, 0)


class RunTest(unittest.TestCase):
    def run_py(self, code, **kw):
        return external.run([sys.executable, "-c", code], LogBuffer(), "test", watch=False, **kw)

    def test_lines_and_failure(self):
        seen = []
        self.run_py("print('a\\r| 1/4 |\\rb')", on_line=seen.append)
        self.assertEqual(seen, ["a", "| 1/4 |", "b"])
        with self.assertRaises(external.Failed) as e:
            self.run_py("import sys; print('error: no such picture'); sys.exit(3)")
        self.assertIn("no such picture", str(e.exception))

    def test_cancel_stops_the_program(self):
        t = time.time()

        def stop(_line):
            raise Cancelled()

        with self.assertRaises(Cancelled):
            self.run_py("import time; print('x', flush=True); time.sleep(20)", on_line=stop)
        with self.assertRaises(fetch.Cancelled):
            self.run_py("import time; time.sleep(20)", cancelled=lambda: True)
        self.assertLess(time.time() - t, 10)


class ServerTasksTest(unittest.TestCase):
    def setUp(self):
        from mymeshmaker.server import Service

        self.home = tempfile.mkdtemp()
        self.service = Service(self.home, "uv", LogBuffer(), autostart=False)

    def tearDown(self):
        shutil.rmtree(self.home, ignore_errors=True)

    def test_upload_then_task(self):
        uid = self.service.upload("..\\..\\a.GLB", io.BytesIO(b"12345"), 5)
        path = self.service.uploads[uid]["path"]
        self.assertTrue(path.startswith(self.home) and path.endswith(".glb"))
        job = self.service.submit_task("remesh", [uid], {"faces": 5})
        self.assertEqual((job.kind, job.inputs[0]["size"]), ("remesh", 5))
        for bad in (("format-c", [uid]), ("remesh", ["../x"])):
            with self.assertRaises(ValueError):
                self.service.submit_task(*bad, {})

    def test_a_cut_off_upload_leaves_nothing(self):
        with self.assertRaises(ValueError):
            self.service.upload("a.mp4", io.BytesIO(b"123"), 10)
        self.assertEqual(os.listdir(os.path.join(self.home, "work", "uploads")), [])

    def test_old_uploads_go(self):
        from mymeshmaker import server

        for _ in range(server.KEEP_UPLOADS + 3):
            self.service.upload("a.png", io.BytesIO(b"1"), 1)
        self.assertEqual(len(self.service.uploads), server.KEEP_UPLOADS)
        self.assertEqual(len(os.listdir(os.path.join(self.home, "work", "uploads"))), server.KEEP_UPLOADS)

    def test_options_are_clamped(self):
        job = Job("j", b"", {"faces": "9e9", "on": "false", "bad": "x", "kind": "evil", "nan": "nan"})
        ctx = tasks.Context(job, self.service)
        self.assertEqual(ctx.opt("faces", 100, 1, 5000), 5000)
        self.assertEqual(ctx.opt("bad", 7, 1, 9), 7)
        self.assertEqual(ctx.opt("nan", 2.0, 1, 9), 2.0)
        self.assertFalse(ctx.opt("on", True))
        self.assertEqual(ctx.pick("kind", ["a", "b"]), "a")

    def test_every_task_has_a_whole_progress_bar(self):
        for kind in tasks.TASKS:
            spans = sorted(v for k, v in tasks.stages(kind).items() if k not in ("queued", "done"))
            self.assertEqual(spans[-1][1], 1.0, kind)
            self.assertTrue(all(a <= b for a, b in spans), kind)
        self.assertTrue(json.dumps(tasks.describe(self.home, "")))

    def test_prompts_ask_for_one_whole_object(self):
        p = tasks.object_prompt("a cat.", "clay", "t-pose")
        self.assertTrue(p.startswith("a cat. handmade clay"))
        self.assertIn("T-pose", p)
        self.assertIn("plain white background", p)


if __name__ == "__main__":
    unittest.main()
