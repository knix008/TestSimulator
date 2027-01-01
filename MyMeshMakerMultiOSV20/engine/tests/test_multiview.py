"""Video and photos → 3D: exact cameras, masks that agree, the ground, thin
parts — on made-up views whose truth is known (no model needed)."""

import unittest

import numpy as np

try:
    import cv2  # noqa: F401
    import torch  # noqa: F401
    import skimage  # noqa: F401
    HAVE = True
except ImportError:
    HAVE = False

if HAVE:
    from mymeshmaker import bundle, multiview as mv


def cameras(n, distance=3.0, height=25.0, around=360.0):
    """Extrinsics (N, 3, 4) of cameras in a ring, looking at the origin."""
    out = []
    for i in range(n):
        a, h = np.radians(i * around / n), np.radians(height + 8 * np.sin(i))
        eye = distance * np.array([np.sin(a) * np.cos(h), np.sin(h), np.cos(a) * np.cos(h)])
        z = -eye / distance
        x = np.cross(z, [0, 1, 0])
        x /= np.linalg.norm(x)
        r = np.stack([x, np.cross(z, x), z])
        out.append(np.c_[r, -r @ eye])
    return np.stack(out)


def lens(n, f, size):
    return np.tile(np.array([[f, 0, size / 2], [0, f, size / 2], [0, 0, 1]], np.float32), (n, 1, 1))


def scene(n=16, size=200, f=260.0):
    """Exact depth maps of a ball (radius .5) with a thin upright post beside
    it, on a table at y = −0.5."""
    ext = cameras(n)
    v, u = np.mgrid[:size, :size] + 0.5
    ray = np.stack([(u - size / 2) / f, (v - size / 2) / f, np.ones_like(u)], -1)
    depth, alpha = [], []
    for e in ext:
        d = ray @ e[:, :3]                                 # world direction per unit depth
        eye = -e[:, :3].T @ e[:, 3]
        best = np.full((size, size), 60.0)
        thing = np.zeros((size, size), bool)
        with np.errstate(all="ignore"):
            t = (-0.5 - eye[1]) / d[..., 1]
            best = np.where((t > 0) & (t < best), t, best)
            b, a, c = d @ eye, (d ** 2).sum(-1), eye @ eye - 0.25
            t = (-b - np.sqrt(b * b - a * c)) / a
            hit = np.isfinite(t) & (t > 0) & (t < best)
            best, thing = np.where(hit, t, best), thing | hit
            o, g = eye[[0, 2]] - [0.75, 0.0], d[..., [0, 2]]
            b, a, c = g @ o, (g ** 2).sum(-1), o @ o - 0.05 ** 2
            t = (-b - np.sqrt(b * b - a * c)) / a
            y = eye[1] + t * d[..., 1]
            hit = np.isfinite(t) & (t > 0) & (t < best) & (y > -0.5) & (y < 0.4)
            best, thing = np.where(hit, t, best), thing | hit
        depth.append(best)
        alpha.append(thing)
    return {"depth": np.stack(depth).astype(np.float32), "alpha": np.stack(alpha).astype(np.float32),
            "conf": np.ones((n, size, size), np.float32), "ext": ext.astype(np.float32), "k": lens(n, f, size)}


@unittest.skipUnless(HAVE, "needs the engine's Python packages")
class CameraTest(unittest.TestCase):
    def test_adjustment_finds_the_true_cameras(self):
        rng = np.random.default_rng(3)
        n, m, f, centre = 12, 400, 900.0, np.array([360.0, 360.0])
        ext = cameras(n)
        rot, t = ext[:, :, :3], ext[:, :, 3]
        points = rng.uniform(-0.8, 0.8, (m, 3))
        cam, pt = (a.ravel() for a in np.meshgrid(np.arange(n), np.arange(m), indexing="ij"))
        seen = rng.random(len(cam)) < 0.4
        cam, pt = cam[seen], pt[seen]
        pt = np.unique(pt, return_inverse=True)[1]
        points = points[np.unique(np.arange(m)[np.isin(np.arange(m), pt)])]
        xy = bundle.errors(rot, t, f, centre, points, cam, pt, np.zeros((len(cam), 2)))[0]
        off = bundle.rotation(rng.normal(0, 0.02, (n, 3)))
        off[0] = np.eye(3)
        rot0, t0 = off @ rot, t + rng.normal(0, 0.02, t.shape)
        first = bundle.triangulate(rot0, t0, f * 1.04, centre, cam, pt, xy, len(points))
        r2, t2, f2, p2 = bundle.adjust(rot0, t0, f * 1.04, centre, first, cam, pt, xy, 5.0, rounds=40)
        left = np.linalg.norm(bundle.errors(r2, t2, f2, centre, p2, cam, pt, xy)[0], axis=1)
        self.assertLess(np.median(left), 0.05)
        self.assertAlmostEqual(f2 / f, 1, delta=0.01)
        turn = r2 @ np.transpose(rot, (0, 2, 1))
        turn = turn @ turn[0].T
        angle = np.degrees(np.arccos(np.clip((np.einsum("nii->n", turn) - 1) / 2, -1, 1)))
        self.assertLess(angle.max(), 0.3)

    def test_too_little_in_common_keeps_the_estimate(self):
        blank = [np.full((200, 200, 3), 128, np.uint8)] * 5
        self.assertIsNone(bundle.refine(blank, [np.ones((200, 200))] * 5, cameras(5), lens(5, 250, 200)))

    def test_window_holds_the_object_and_stays_centred(self):
        m = np.zeros((400, 600), bool)
        m[180:240, 280:330] = True
        x, y, w, h = mv.closer([m])
        self.assertEqual((x + w / 2, y + h / 2), (300, 200))
        self.assertEqual(w, 300)
        m[0:20, 0:20] = True
        self.assertEqual(mv.closer([m]), (0, 0, 600, 400))


@unittest.skipUnless(HAVE, "needs the engine's Python packages")
class FusionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.views = scene()

    def test_a_mask_that_lost_a_part_gets_it_back(self):
        broken = {**self.views, "alpha": self.views["alpha"].copy()}
        size = broken["alpha"].shape[1]
        broken["alpha"][3, :, : size // 2] = 0
        fixed = mv.agree(broken)["alpha"]
        self.assertGreater(np.mean(fixed[3] == self.views["alpha"][3]), 0.97)

    def test_smooth_depth_errors_are_evened_out(self):
        rng = np.random.default_rng(1)
        off = self.views["depth"] * (1 + rng.normal(0, 0.015, (len(self.views["depth"]), 1, 1))).astype(np.float32)
        inside = self.views["alpha"] > 0.5
        spread = lambda d: np.std([np.median((a / b)[m]) for a, b, m in zip(d, self.views["depth"], inside)])  # noqa: E731
        self.assertLess(spread(mv.align({**self.views, "depth": off})["depth"]), 0.6 * spread(off))

    def test_the_ground_is_found_and_ends_the_shape(self):
        centre, radius = mv.object_box(self.views, "cpu")
        normal, offset = mv.ground(self.views, np.asarray(centre), radius)
        self.assertGreater(normal[1], 0.99)
        self.assertAlmostEqual(offset, -0.5, delta=0.03)
        with_floor = mv.fuse(self.views, 96, floor=True)[0]
        without = mv.fuse(self.views, 96)[0]
        self.assertGreater(with_floor[:, 1].min(), -0.56)
        self.assertGreater(with_floor[:, 1].min(), without[:, 1].min())

    def test_a_thin_post_survives_depths_that_disagree(self):
        rng = np.random.default_rng(2)
        off = self.views["depth"] + rng.normal(0, 0.04, (len(self.views["depth"]), 1, 1)).astype(np.float32)
        verts = mv.fuse({**self.views, "depth": off}, 128, floor=True)[0]
        post = verts[np.hypot(verts[:, 0] - 0.75, verts[:, 2]) < 0.12]
        levels = np.histogram(post[:, 1], bins=8, range=(-0.45, 0.35))[0]
        self.assertTrue((levels > 0).all(), levels)


if __name__ == "__main__":
    unittest.main()
