"""components.py against a small download server: what is listed, downloaded,
downloaded again, given up and removed — and what is left alone."""

import hashlib
import os
import shutil
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

from mymeshmaker import catalog, components, fetch
from mymeshmaker.logbuf import LogBuffer
from mymeshmaker.installer import MODEL_STEPS, Installer
from mymeshmaker.server import Service
from mymeshmaker.tasks import views

FILES = {"flux.bin": b"f" * 5000, "shape.bin": b"s" * 7000, "more.bin": b"m" * 3000, "enc.bin": b"e" * 2000, "da3.bin": b"d" * 1000}


class Files(BaseHTTPRequestHandler):
    served = []
    slow = threading.Event()

    def do_GET(self):
        name = self.path.rsplit("/", 1)[-1]
        self.served.append(name)
        data = FILES[name]
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        half = len(data) // 2
        self.wfile.write(data[:half])
        if self.slow.is_set():
            time.sleep(0.6)
        self.wfile.write(data[half:])

    def log_message(self, *_):
        pass


def weights(folder, name):
    return {"folder": folder, "files": [{"repo": "x/y", "commit": "c", "file": name, "size": len(FILES[name]),
                                         "sha256": hashlib.sha256(FILES[name]).hexdigest()}]}


class ComponentsTest(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.home, True)
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Files)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        Files.served.clear()
        Files.slow.clear()
        data = {"runtimes": {"sd-cpp": {"version": "1", "program": "sd", "base": "", "builds": {}},
                             "trellis-cpp": {"version": "1", "program": "tr", "base": "", "builds": {}},
                             "trellis-cpp-new": {"version": "1", "program": "tr", "base": "", "builds": {}}},
                "weights": {"flux2-klein": weights("flux", "flux.bin"), "trellis2-512": weights("t2", "shape.bin"),
                            "trellis2-1024": weights("t2", "more.bin"), "trellis2-encoder": weights("t2", "enc.bin"),
                            "da3-base": weights("da3-base", "da3.bin")}}
        port = httpd.server_address[1]
        self.hub = os.path.join(self.home, "hub")
        for p in (mock.patch.object(catalog, "DATA", data),
                  mock.patch.object(catalog, "hf", lambda repo, commit, name: f"http://127.0.0.1:{port}/{name}"),
                  mock.patch.object(components, "hub_folder", lambda repo: os.path.join(self.hub, repo.replace("/", "--")))):
            p.start()
            self.addCleanup(p.stop)
        self.svc = Service(self.home, "uv", LogBuffer(), autostart=False)
        self.svc.state = "ready"
        self.svc.installer = Installer(self.home, "uv", self.svc.log)
        self.svc._refresh_model_status()
        self.c = self.svc.components

    def item(self, cid):
        return next(i for i in self.c.describe()["items"] if i["id"] == cid)

    def wait(self):
        end = time.time() + 10
        while self.c.waiting and time.time() < end:
            time.sleep(0.02)
        self.assertEqual(self.c.waiting, {})

    def do(self, *a):
        self.assertTrue(self.c.ask(*a))
        self.wait()

    def test_download_again_and_remove(self):
        self.assertEqual((self.item("trellis2-1024")["status"], self.item("trellis2-1024")["download"]), ("unavailable", None))
        with mock.patch.object(catalog.Runtime, "available", True):
            self.assertEqual(self.item("trellis2-1024")["download"], 3000)
            self.do("trellis2-1024", "install")
            self.do("trellis2-encoder", "install")
            it = self.item("trellis2-1024")
            self.assertEqual((it["status"], it["size"], it["download"]), ("installed", 3000, 0))
            self.do("trellis2-1024", "install")                      # nothing to do
            self.assertEqual(Files.served.count("more.bin"), 1)
            self.do("trellis2-1024", "reinstall")
            self.assertEqual(Files.served.count("more.bin"), 2)
            self.do("trellis2-1024", "remove")
            self.assertEqual((self.item("trellis2-1024")["status"], self.item("trellis2-1024")["size"]), ("not-installed", 0))
            # Its neighbour in the same folder stays.
            self.assertEqual(self.item("trellis2-encoder")["status"], "installed")
            self.do("trellis2-encoder", "remove")
            self.assertFalse(os.path.exists(os.path.join(self.home, "models", "t2")))

    def test_a_download_can_be_given_up_and_goes_on_later(self):
        Files.slow.set()
        with mock.patch.object(views, "is_installed", lambda home: catalog.installed(catalog.weight_set(home, "da3-base"))), \
                mock.patch.object(catalog.Runtime, "available", True), mock.patch.object(fetch, "CHUNK", 500):
            self.c.ask("trellis2-1024", "install")
            self.c.ask("trellis2-encoder", "install")
            self.assertFalse(self.c.ask("trellis2-1024", "install"))      # already asked for
            time.sleep(0.3)
            self.assertTrue(self.c.cancel("trellis2-encoder"))            # still waiting
            self.assertTrue(self.c.cancel("trellis2-1024"))               # under way
            self.wait()
            self.assertFalse(self.svc.installer.cancelled)
            it = self.item("trellis2-1024")
            self.assertEqual((it["status"], it["error"], it.get("partial")), ("not-installed", "", True))
            self.assertNotIn("enc.bin", Files.served)
            Files.slow.clear()
            self.do("trellis2-1024", "install")
            self.assertEqual(self.item("trellis2-1024")["status"], "installed")

    def installed_model(self, model="triposr"):
        state = self.svc.installer.current_state()
        state["models"][model] = {"done": list(MODEL_STEPS)}
        self.svc.installer.write_state(state)
        os.makedirs(os.path.join(self.home, "models", model, "src"))
        spec = self.svc.models.get(model)
        shared = components.hub_folder(spec.repo)
        os.makedirs(shared)
        with open(os.path.join(shared, "w.bin"), "wb") as f:
            f.write(b"w" * 900)
        self.svc.model_status[model]["status"] = "unknown"
        self.svc._refresh_model_status()
        return shared

    def test_a_model_goes_but_shared_weights_stay_unless_asked(self):
        shared = self.installed_model()
        self.assertEqual((self.item("triposr")["status"], self.item("triposr")["shared"]), ("installed", 900))
        self.do("triposr", "remove")
        self.assertEqual(self.item("triposr")["status"], "not-installed")
        self.assertFalse(os.path.exists(os.path.join(self.home, "models", "triposr")))
        self.assertTrue(os.path.exists(shared))
        # A restart does not bring it back by itself.
        self.assertIn("triposr", Service(self.home, "uv", LogBuffer(), autostart=False).removed)
        self.do("triposr", "remove", True)
        self.assertFalse(os.path.exists(shared))

    def test_not_while_a_conversion_runs(self):
        self.svc.jobs["j"] = mock.Mock(state="running")
        self.assertTrue(self.c.describe()["busy"])
        for action in ("remove", "reinstall"):
            with self.assertRaises(ValueError):
                self.c.ask("image", action)
        for wrong in (("nope", "install"), ("base", "remove"), ("image", "explode")):
            with self.assertRaises(ValueError):
                self.c.ask(*wrong)

    def test_a_failure_is_told_and_can_be_tried_again(self):
        with mock.patch.object(catalog.Runtime, "available", True), \
                mock.patch.dict(catalog.DATA["weights"]["trellis2-1024"]["files"][0], {"sha256": "0" * 64}):
            self.do("trellis2-1024", "install")
            self.assertIn("checksum", self.item("trellis2-1024")["error"])
        with mock.patch.object(catalog.Runtime, "available", True):
            self.do("trellis2-1024", "install")
            self.assertEqual((self.item("trellis2-1024")["status"], self.item("trellis2-1024")["error"]), ("installed", ""))

    def test_a_file_with_two_names_counts_once(self):
        a = os.path.join(self.home, "a.bin")
        with open(a, "wb") as f:
            f.write(b"x" * 1000)
        try:
            os.link(a, os.path.join(self.home, "b.bin"))
        except OSError:
            self.skipTest("no hard links here")
        self.assertEqual(components.tree_size(self.home), 1000)


if __name__ == "__main__":
    unittest.main()
