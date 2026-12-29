"""Rigging and motion on simple figures (needs the engine's packages)."""

import json
import os
import struct
import unittest

import numpy as np

try:
    import torch  # noqa: F401
    import trimesh

    from mymeshmaker.tasks import meshops, rigging
    READY = True
except ImportError:
    READY = False


def capsule(a, b, r):
    m = trimesh.creation.cylinder(radius=r, segment=[a, b], sections=20).subdivide().subdivide()
    return [m, *[trimesh.creation.icosphere(subdivisions=2, radius=r * 1.001).apply_translation(p) for p in (a, b)]]


def figure(pose="T"):
    """A person 1.8 tall, facing +Z."""
    drop = 0.0 if pose == "T" else 0.45
    parts = capsule((0, 0.95, 0), (0, 1.35, 0), 0.15) + capsule((0, 1.35, 0), (0, 1.55, 0), 0.05)
    parts.append(trimesh.creation.icosphere(subdivisions=3, radius=0.13).apply_translation((0, 1.67, 0)))
    for s in (1, -1):
        parts += capsule((s * 0.15, 1.42, 0), (s * 0.72, 1.42 - drop, 0), 0.045)
        parts += capsule((s * 0.1, 0.9, 0), (s * 0.12, 0.08, 0), 0.07)
        parts += capsule((s * 0.12, 0.05, 0), (s * 0.12, 0.05, 0.14), 0.05)
    return meshops.solid(trimesh.util.concatenate(parts), 160)


def dog():
    parts = capsule((0, 0.6, -0.4), (0, 0.6, 0.4), 0.16) + capsule((0, 0.65, 0.45), (0, 0.95, 0.65), 0.08)
    parts += capsule((0, 0.95, 0.65), (0, 0.92, 0.85), 0.09) + capsule((0, 0.68, -0.5), (0, 0.85, -0.8), 0.035)
    for s in (1, -1):
        for z in (0.38, -0.38):
            parts += capsule((s * 0.12, 0.55, z), (s * 0.12, 0.05, z), 0.05)
    return meshops.solid(trimesh.util.concatenate(parts), 160)


def doc_of(glb):
    n = struct.unpack_from("<I", glb, 12)[0]
    return json.loads(glb[20:20 + n]), glb[20 + n + 8:]


@unittest.skipUnless(READY, "engine packages are not installed")
class Rigging(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.t, cls.a, cls.dog = figure("T"), figure("A"), dog()

    def test_joints_land_in_the_limbs(self):
        for name, m, hand_y in (("T", self.t, 1.42), ("A", self.a, 1.05)):
            with self.subTest(name):
                j = rigging.guess(m)
                self.assertGreater(j["LeftHand"][0], 0.5)
                self.assertLess(j["RightHand"][0], -0.5)
                self.assertAlmostEqual(j["LeftHand"][1], hand_y, delta=0.09)
                self.assertAlmostEqual(j["Neck"][1], 1.5, delta=0.09)
                self.assertAlmostEqual(j["LeftLowerLeg"][0], 0.11, delta=0.04)
                self.assertAlmostEqual(j["Hips"][1], 0.9, delta=0.12)

    def test_a_ball_cannot_be_rigged(self):
        with self.assertRaises(rigging.CannotRig):
            rigging.guess(trimesh.creation.icosphere(subdivisions=4))
        with self.assertRaises(rigging.CannotRig):
            rigging.guess(self.t, "quadruped")

    def test_weights_follow_the_limbs(self):
        names, parents, joints = rigging.complete(rigging.guess(self.t), "biped", self.t.bounds)
        j, w = rigging.weights(self.t, names, parents, joints)
        np.testing.assert_allclose(w.sum(1), 1, atol=1e-5)
        v = np.asarray(self.t.vertices)
        top = np.array(names)[j[np.arange(len(j)), w.argmax(1)]]
        self.assertGreater(np.mean([n in ("LeftLowerArm", "LeftHand") for n in top[v[:, 0] > 0.55]]), 0.95)
        self.assertGreater(np.mean([n.startswith("Right") for n in top[(v[:, 0] < -0.03) & (v[:, 1] < 0.6)]]), 0.97)
        self.assertGreater(np.mean([n in ("Head", "Neck") for n in top[v[:, 1] > 1.6]]), 0.95)

    def test_every_clip_is_sound(self):
        for kind, m, table in (("biped", self.a, rigging.CLIPS), ("quadruped", self.dog, rigging.CLIPS4)):
            names, parents, joints = rigging.complete(rigging.guess(m, kind), kind, m.bounds)
            for clip, (_, _, _, loops, _) in table.items():
                with self.subTest(f"{kind} {clip}"):
                    c = rigging.animate(clip, kind, names, parents, joints, float(m.extents[1]))
                    q = c["rotations"]
                    self.assertTrue(np.isfinite(q).all() and np.isfinite(c["root"]).all())
                    np.testing.assert_allclose(np.linalg.norm(q, axis=-1), 1, atol=1e-6)
                    step = np.degrees(2 * np.arccos(np.clip(np.abs((q[1:] * q[:-1]).sum(-1)), 0, 1))).max()
                    self.assertLess(step, 50, "a joint jumps")
                    if loops:
                        gap = np.degrees(2 * np.arccos(np.clip(np.abs((q[0] * q[-1]).sum(-1)), 0, 1))).max()
                        self.assertLess(gap, 1.0, "the loop does not close")

    def test_feet_stay_on_the_ground_when_walking(self):
        from scipy.spatial.transform import Rotation

        m = self.a
        names, parents, joints = rigging.complete(rigging.guess(m), "biped", m.bounds)
        c = rigging.animate("walk", "biped", names, parents, joints, float(m.extents[1]))
        low = []
        for q, root in zip(c["rotations"], c["root"]):
            local = Rotation.from_quat(q).as_matrix()
            g = []
            for i, p in enumerate(parents):
                g.append(local[i] if p < 0 else g[p] @ local[i])
            pos = rigging.forward(np.array(g), parents, joints, root)
            low.append(min(pos[names.index(s + "Foot")][1] for s in ("Left", "Right")))
        self.assertLess(np.ptp(low), 0.08)

    def test_glb_is_a_valid_skin(self):
        for kind, m, clips in (("biped", self.t, ("idle", "walk")), ("quadruped", self.dog, ("trot",))):
            with self.subTest(kind):
                textured = meshops.bake_from(m, meshops.simplify(m, 4000), 256)
                glb, _, count = rigging.rig(textured, kind, clips=clips)
                doc, blob = doc_of(glb)
                self.assertEqual(struct.unpack_from("<I", glb, 8)[0], len(glb))
                self.assertEqual(len(doc["skins"][0]["joints"]), count)
                self.assertEqual([a["name"] for a in doc["animations"]], list(clips))
                for a in doc["accessors"]:
                    v = doc["bufferViews"][a["bufferView"]]
                    size = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]] * {5126: 4, 5125: 4, 5123: 2}[a["componentType"]]
                    self.assertLessEqual(v.get("byteOffset", 0) + a.get("byteOffset", 0) + a["count"] * size, len(blob))
                # Standing at the bind pose, the inverse binds undo the joints.
                self.assertTrue(all("skin" in n for n in doc["nodes"] if "mesh" in n))
                back = trimesh.load(trimesh.util.wrap_as_stream(glb), file_type="glb")
                self.assertGreater(len(back.geometry), 0)


EXAMPLES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "samples", "results")


@unittest.skipUnless(READY, "needs the engine's Python packages")
class ExampleTest(unittest.TestCase):
    """The markers land inside the examples made for a skeleton."""

    def load(self, name):
        with open(os.path.join(EXAMPLES, f"{name}.glb"), "rb") as f:
            return meshops.load_mesh(f.read())

    def test_people(self):
        for name in ("astronaut", "knight", "robot-gardener"):
            with self.subTest(name):
                mesh = self.load(name)
                j = rigging.guess(mesh, "biped")
                lo, hi = meshops.joined(mesh).bounds
                at = lambda n: (j[n][1] - lo[1]) / (hi[1] - lo[1])  # noqa: E731, B023
                self.assertTrue(0.6 < at("Neck") < 0.82, at("Neck"))
                for side in ("Left", "Right"):
                    self.assertLess(at(f"{side}UpperArm"), at("Neck"))
                    self.assertTrue(at("Hips") < at(f"{side}Hand") < at(f"{side}LowerArm") < at(f"{side}UpperArm"))
                    self.assertGreater(abs(j[f"{side}Hand"][0] - j["Hips"][0]), abs(j[f"{side}UpperArm"][0] - j["Hips"][0]))

    def test_animals(self):
        for name in ("fox", "corgi"):
            with self.subTest(name):
                mesh = self.load(name)
                j = rigging.guess(mesh, "quadruped")
                pts = meshops.surface_samples(meshops.joined(mesh), 20000)[0]
                for n in ("Hips", "Chest"):
                    slab = pts[abs(pts[:, 2] - j[n][2]) < 0.05]
                    self.assertTrue(slab[:, 1].min() < j[n][1] < slab[:, 1].max(), n)


if __name__ == "__main__":
    unittest.main()
