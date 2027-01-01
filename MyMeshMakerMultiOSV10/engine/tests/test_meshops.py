"""The mesh tools on real geometry (needs the engine's Python packages)."""

import io
import unittest

import numpy as np

try:
    import torch  # noqa: F401
    import trimesh
    import xatlas  # noqa: F401
    from PIL import Image

    from mymeshmaker.tasks import meshops as ops
    READY = True
except ImportError:
    READY = False


def ball(colour=True):
    m = trimesh.creation.icosphere(subdivisions=4, radius=0.5)
    if colour:   # left half red, right half blue
        c = np.where(m.vertices[:, :1] < 0, [[220, 30, 30, 255]], [[30, 30, 220, 255]]).astype(np.uint8)
        m.visual = trimesh.visual.ColorVisuals(m, vertex_colors=c)
    return m


def tone(mesh, x):
    pts, cols = ops.surface_samples(mesh, 4000)
    return cols[(pts[:, 0] * np.sign(x)) > 0.2].mean(0)


@unittest.skipUnless(READY, "engine packages are not installed")
class MeshOps(unittest.TestCase):
    def test_glb_round_trip_keeps_shape_and_colour(self):
        m = ops.load_mesh(ops.to_glb(ball()))
        self.assertGreater(tone(m, -1)[0], 0.7)
        self.assertGreater(tone(m, 1)[2], 0.7)

    def test_triangle_remesh_hits_the_count_and_keeps_colours(self):
        out, obj = ops.remesh(ball(), faces=1000, size=512)
        self.assertIsNone(obj)
        self.assertLessEqual(len(out.faces), 1010)
        self.assertGreater(tone(out, -1)[0], 0.7)
        self.assertGreater(tone(out, 1)[2], 0.7)

    def test_quad_remesh_gives_real_quads(self):
        out, obj = ops.remesh(ball(), faces=1500, topology="quad", size=512)
        rows = [r for r in obj.decode().splitlines() if r.startswith("f ")]
        four = sum(len(r.split()) == 5 for r in rows)
        self.assertGreater(four / len(rows), 0.9)
        self.assertTrue(500 < len(rows) < 4500, len(rows))
        self.assertGreater(ops.joined(out).volume, 0.4)
        self.assertGreater(tone(out, 1)[2], 0.7)

    def test_place(self):
        m = ops.place(ball(), size=2.0, axis="height", origin="bottom")[0]
        self.assertAlmostEqual(m.extents[1], 2.0, places=4)
        self.assertAlmostEqual(m.bounds[0][1], 0.0, places=5)

    def test_printability_of_good_and_broken(self):
        good = ops.printability(ball(), 50)
        self.assertTrue(good["watertight"] and good["ok"], good)
        self.assertAlmostEqual(good["sizeMm"][1], 50, places=0)
        broken = ball()
        broken.update_faces(np.arange(len(broken.faces)) > 40)
        bad = ops.printability(broken, 50)
        self.assertFalse(bad["ok"])
        self.assertGreaterEqual(bad["holes"], 1)

    def test_thin_walls_are_found(self):
        plate = trimesh.creation.box((1, 1, 0.005)).subdivide().subdivide()
        self.assertGreater(ops.printability(plate, 100, "fdm")["thinShare"], 0.8)

    def test_repair_closes_a_hole(self):
        broken = ball()
        broken.update_faces(np.arange(len(broken.faces)) > 40)
        parts, how = ops.repair(broken, 100, 512)
        self.assertIn(how, ("closed", "solid"))
        self.assertTrue(ops.joined(parts).is_watertight)
        self.assertAlmostEqual(ops.joined(parts).volume, ball().volume, delta=0.05)

    def test_solid_from_soup(self):
        a, b = trimesh.creation.box((1, 1, 1)), trimesh.creation.box((1, 1, 1))
        b.apply_translation((0.5, 0.5, 0.5))
        soup = trimesh.util.concatenate([a, b])
        s = ops.solid(soup, 80)
        self.assertTrue(s.is_watertight)
        self.assertAlmostEqual(s.volume, 2 - 0.125, delta=0.12)

    def test_split_in_blocks_with_pegs(self):
        bar = trimesh.creation.box((3, 1, 1)).subdivide().subdivide()
        parts = ops.split_blocks(bar, 3, connectors=True)
        self.assertEqual(len(parts), 3)
        solidity = [ops.joined(p) for p in parts]
        self.assertTrue(all(s.is_watertight for s in solidity))
        self.assertAlmostEqual(sum(s.volume for s in solidity), 3.0, delta=0.05)
        # The pegs reach past the cut.
        self.assertGreater(max(p.extents[0] for p in parts), 1.05)
        plain = ops.split_blocks(bar, 3, connectors=False)
        self.assertAlmostEqual(plain[0].extents[0], 1.0, places=2)

    def test_split_loose(self):
        a, b = ball(), ball()
        b.apply_translation((2, 0, 0))
        self.assertEqual(len(ops.split_loose(trimesh.util.concatenate([a, b]))), 2)

    def test_few_colours(self):
        parts = ops.few_colours(ball(), 2)
        self.assertEqual(len(parts), 2)
        tones = sorted(p.visual.material.name for p in parts)
        self.assertNotEqual(tones[0], tones[1])
        self.assertEqual(sum(len(p.faces) for p in parts), 5120)

    def test_material_colours_survive_the_tools(self):
        # A plain material's factor is linear light; its colour must come out
        # the same, not darker, and in one flat colour per part.
        blue = np.array([59, 130, 246]) / 255
        box = trimesh.creation.box((1, 1, 1))
        box.visual = trimesh.visual.TextureVisuals(uv=np.zeros((len(box.vertices), 2)), material=trimesh.visual.material.PBRMaterial(
            baseColorFactor=ops.factor_of(blue), metallicFactor=0.0))
        m = ops.load_mesh(ops.to_glb(box))
        for name, out in (("remesh", ops.remesh(m, faces=1000, size=512)[0]), ("colours", ops.few_colours(m, 2)[0]), ("loaded", m)):
            seen = ops.surface_samples(ops.load_mesh(ops.to_glb(out)), 2000)[1]
            self.assertLess(np.abs(seen - blue).max(), 0.03, name)

    def test_boxes_stay_crisp_and_balls_smooth(self):
        box = ops.creased(trimesh.creation.box((1, 1, 1)))
        self.assertEqual(len(box.vertices), 24)
        self.assertTrue(ops.joined(box).is_watertight)
        ball_ = trimesh.creation.icosphere(subdivisions=3)
        self.assertEqual(len(ops.creased(ball_).vertices), len(ball_.vertices))

    def test_every_base_is_solid_and_below(self):
        for style in ops.BASES:
            with self.subTest(style):
                base = ops.add_base(ball(), style)[-1]
                b = ops.joined(base)
                self.assertTrue(b.is_watertight)
                self.assertGreater(b.volume, 0)
                self.assertLess(b.bounds[0][1], 0)

    def test_relief_and_key_ring_are_printable(self):
        img = Image.new("RGBA", (120, 90), (0, 0, 0, 0))
        for x in range(20, 100):
            for y in range(20, 80):
                img.putpixel((x, y), (x * 2, y * 2, 90, 255))
        for ring in (False, True):
            m = ops.relief(img, ring=ring, side=120)
            b = ops.joined(m)
            self.assertTrue(b.is_watertight, f"ring={ring}")
            self.assertGreater(b.volume, 0)
            if ring:   # the eye is a hole through the plate
                self.assertEqual(b.euler_number, 0)
        curved = ops.relief(img.convert("RGB"), bend=120, side=80)
        self.assertGreater(curved.extents[2], 0.1)

    def test_all_metal_is_made_matt_and_metal_parts_stay(self):
        def textured(share):
            grid = np.zeros((64, 64, 3), np.uint8)
            grid[:, : int(64 * share)] = 255
            m = trimesh.creation.box()
            uv = np.random.default_rng(1).random((len(m.vertices), 2))
            m.visual = trimesh.visual.TextureVisuals(uv=uv, material=trimesh.visual.material.PBRMaterial(
                metallicRoughnessTexture=Image.fromarray(grid), metallicFactor=1.0))
            return m

        for share, mode, changed in ((1, "correct", True), (1, "keep", False), (0.5, "correct", False), (0.5, "none", True)):
            with self.subTest(share=share, mode=mode):
                m = textured(share)
                before = ops.metal_share(m)
                self.assertEqual(ops.set_metal(m, mode), changed)
                self.assertEqual(ops.metal_share(m), 0 if changed else before)

    def test_dark_textures_are_lifted_to_the_picture_and_bright_ones_stay(self):
        def painted(level):
            m = trimesh.creation.box()
            grid = np.full((32, 32, 3), level, np.uint8)
            grid[:8], grid[8:12] = 0, 255                       # black and white parts
            uv = np.random.default_rng(1).random((len(m.vertices), 2))
            m.visual = trimesh.visual.TextureVisuals(uv=uv, material=trimesh.visual.material.PBRMaterial(baseColorTexture=Image.fromarray(grid)))
            return m

        picture = np.zeros((40, 40, 4), np.uint8)
        picture[10:30, 10:30] = (150, 150, 150, 255)
        picture = Image.fromarray(picture)
        dark = painted(70)
        self.assertGreater(ops.match_brightness(dark, picture), 1.1)
        out = np.asarray(dark.visual.material.baseColorTexture)
        self.assertGreater(out[20, 20, 0], 80)
        self.assertEqual((out[0, 0, 0], out[9, 0, 0]), (0, 255))
        bright = painted(230)
        self.assertEqual(ops.match_brightness(bright, picture), 1.0)
        self.assertEqual(np.asarray(bright.visual.material.baseColorTexture)[20, 20, 0], 230)
        # Nothing to compare with: no transparent background, or no texture.
        self.assertEqual(ops.match_brightness(painted(70), picture.convert("RGB")), 1.0)
        self.assertEqual(ops.match_brightness(trimesh.creation.box(), picture), 1.0)

    def test_cut_out_edge_loses_the_background_colour(self):
        from mymeshmaker.models.trellis2 import crisp_edge

        a = np.zeros((60, 60, 4), np.uint8)
        a[..., :3] = 255                           # a white background
        a[15:45, 15:45] = (200, 40, 20, 255)
        a[13:15, 15:45, 3] = 160                   # its half-transparent rim
        a[30, 45:58] = (10, 10, 200, 255)          # a wire
        out = np.asarray(crisp_edge(Image.fromarray(a)))
        self.assertEqual(out[14, 30, :3].tolist(), [200, 40, 20])
        self.assertLess(out[14, 30, 3], 160)
        self.assertEqual(out[30, 56].tolist(), [10, 10, 200, 255])
        self.assertEqual(out[2, 2, 3], 0)

    def test_export_reads_back(self):
        scene = trimesh.load(io.BytesIO(ops.to_glb(ops.few_colours(ball(), 2))), file_type="glb")
        self.assertEqual(len(scene.geometry), 2)


if __name__ == "__main__":
    unittest.main()
