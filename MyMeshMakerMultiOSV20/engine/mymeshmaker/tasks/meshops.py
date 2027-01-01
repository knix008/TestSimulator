"""What can be done to a finished mesh without any model: remeshing, UVs,
size and origin, printability, splitting, colours, bases, reliefs.

Meshes are glTF style: Y up, front +Z. Everything runs on the CPU.
"""

import io

import numpy as np

GREY = np.array([0.72, 0.72, 0.72])


# glTF keeps colour factors and vertex colours in linear light, pictures in
# sRGB. Everything here works in sRGB, as the eye sees it.
def to_srgb(c):
    c = np.clip(np.asarray(c, np.float64), 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def factor_of(rgb):
    """A baseColorFactor (0..255, linear) from an sRGB colour (0..1)."""
    c = np.clip(np.asarray(rgb, np.float64)[:3], 0, 1)
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    return [int(round(x * 255)) for x in lin] + [255]


# ── Loading and colour ────────────────────────────────────
def load_mesh(data):
    """One trimesh from GLB bytes, parts joined with their placements and
    colours. Raises ValueError without triangles."""
    import trimesh

    try:
        scene = trimesh.load(io.BytesIO(data), file_type="glb", process=False)
    except Exception as e:  # noqa: BLE001 — whatever a broken file trips over
        raise ValueError(f"This file is not a readable GLB model ({e}).") from e
    parts = [g for g in (scene.dump() if isinstance(scene, trimesh.Scene) else [scene]) if isinstance(g, trimesh.Trimesh) and len(g.faces)]
    if not parts:
        raise ValueError("The model has no surface to work on.")
    return parts[0] if len(parts) == 1 else parts


def as_list(mesh):
    return mesh if isinstance(mesh, list) else [mesh]


def joined(mesh):
    """The bare geometry of all parts, vertices at the same place welded."""
    import trimesh

    parts = as_list(mesh)
    v, f, base = [], [], 0
    for p in parts:
        v.append(np.asarray(p.vertices, np.float64))
        f.append(np.asarray(p.faces, np.int64) + base)
        base += len(p.vertices)
    out = trimesh.Trimesh(np.concatenate(v), np.concatenate(f), process=False)
    out.merge_vertices(merge_tex=True, merge_norm=True)
    out.update_faces(out.nondegenerate_faces())
    out.remove_unreferenced_vertices()
    return out


def _texture_of(mesh):
    material = getattr(mesh.visual, "material", None)
    img = getattr(material, "baseColorTexture", None)
    if img is None:
        img = getattr(material, "image", None)
    factor = getattr(material, "baseColorFactor", None)
    if factor is None:
        factor = getattr(material, "main_color", None) if img is None else None
    rgb = np.ones(3) if factor is None else np.asarray(factor, np.float64)[:3]
    if rgb.max() > 1.0:
        rgb = rgb / 255.0
    return img, to_srgb(rgb)


def _bilinear(img, uv):
    arr = np.asarray(img.convert("RGB"), np.float32) / 255.0
    h, w = arr.shape[:2]
    x = np.mod(uv[:, 0], 1.0) * w - 0.5
    y = (1.0 - np.mod(uv[:, 1], 1.0)) * h - 0.5
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = (x - x0)[:, None], (y - y0)[:, None]
    at = lambda yy, xx: arr[np.mod(yy, h), np.mod(xx, w)]  # noqa: E731
    return (at(y0, x0) * (1 - fx) + at(y0, x0 + 1) * fx) * (1 - fy) + (at(y0 + 1, x0) * (1 - fx) + at(y0 + 1, x0 + 1) * fx) * fy


def colours_at(mesh, face_index, bary):
    """RGB (0..1) of points given as face + barycentric coordinates."""
    tri = np.asarray(mesh.faces)[face_index]
    kind = getattr(mesh.visual, "kind", None)
    if kind == "texture":
        img, factor = _texture_of(mesh)
        uv = mesh.visual.uv
        if img is not None and uv is not None:
            return _bilinear(img, np.einsum("nij,ni->nj", np.asarray(uv)[tri], bary)) * factor
        return np.tile(factor if img is None else GREY, (len(tri), 1))
    if kind in ("vertex", "face"):
        if kind == "face":
            return np.asarray(mesh.visual.face_colors)[face_index, :3] / 255.0
        return to_srgb(np.einsum("nij,ni->nj", np.asarray(mesh.visual.vertex_colors)[tri][..., :3] / 255.0, bary))
    return np.tile(GREY, (len(tri), 1))


def has_colour(mesh):
    return any(getattr(p.visual, "kind", None) in ("texture", "vertex", "face") for p in as_list(mesh))


def surface_samples(mesh, count, seed=0):
    """Points spread evenly over all parts, with their colours."""
    rng = np.random.default_rng(seed)
    parts = as_list(mesh)
    areas = np.array([p.area for p in parts])
    pts, cols = [], []
    for p, a in zip(parts, areas):
        n = max(100, int(count * a / max(areas.sum(), 1e-12)))
        face_area = np.asarray(p.area_faces)
        if face_area.sum() <= 0:
            continue
        idx = np.sort(rng.choice(len(face_area), n, p=face_area / face_area.sum()))
        r1, r2 = np.sqrt(rng.random(n)), rng.random(n)
        bary = np.stack([1 - r1, r1 * (1 - r2), r1 * r2], 1)
        pts.append(np.einsum("nij,ni->nj", np.asarray(p.vertices)[np.asarray(p.faces)[idx]], bary))
        cols.append(colours_at(p, idx, bary))
    return np.concatenate(pts), np.concatenate(cols)


def creased(mesh, angle=45.0):
    """The mesh with vertices split along edges sharper than `angle`, so that
    boxes stay crisp and round shapes smooth."""
    import trimesh
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    faces = np.asarray(mesh.faces)
    corners = 3 * len(faces)
    soft = np.asarray(mesh.face_adjacency_angles) < np.radians(angle)
    pair, edge = np.asarray(mesh.face_adjacency)[soft], np.asarray(mesh.face_adjacency_edges)[soft]
    a, b = [], []
    for k in (0, 1):
        for side, out in ((0, a), (1, b)):
            out.append(pair[:, side] * 3 + (faces[pair[:, side]] == edge[:, k:k + 1]).argmax(1))
    a, b = np.concatenate(a), np.concatenate(b)
    n, label = connected_components(coo_matrix((np.ones(len(a)), (a, b)), shape=(corners, corners)), directed=False)
    first = np.zeros(n, np.int64)
    first[label] = faces.ravel()
    return trimesh.Trimesh(np.asarray(mesh.vertices)[first], label.reshape(-1, 3), process=False)


def bake_from(source, target, size=2048):
    """`target` (bare geometry) unwrapped anew and coloured like `source` at
    the nearest place on its surface."""
    import torch
    import trimesh
    import xatlas
    from PIL import Image
    from scipy.ndimage import distance_transform_edt
    from scipy.spatial import cKDTree

    from ..raster_image import interpolate, rasterize_image

    target = creased(target)
    vmap, faces, uv = xatlas.parametrize(np.asarray(target.vertices, np.float32), np.asarray(target.faces, np.uint32))
    faces = faces.astype(np.int64)
    pos = np.asarray(target.vertices, np.float64)[vmap]
    normals = np.asarray(target.vertex_normals)[vmap]
    if not has_colour(source):
        return trimesh.Trimesh(pos, faces, vertex_normals=normals, process=False, visual=trimesh.visual.TextureVisuals(
            uv=uv, material=trimesh.visual.material.PBRMaterial(
                baseColorFactor=[184, 184, 184, 255], metallicFactor=0.0, roughnessFactor=0.9)))
    tri = torch.from_numpy(faces)
    clip = torch.from_numpy(np.stack([uv[:, 0] * 2 - 1, (1 - uv[:, 1]) * 2 - 1, np.zeros(len(uv)), np.ones(len(uv))], 1)).float()
    fi, bary = rasterize_image(clip, tri, None, size, size)
    covered = (fi > 0).numpy()
    texels = interpolate(torch.from_numpy(pos).float()[None], fi, bary, tri)[0].numpy()[covered]
    pts, cols = surface_samples(source, int(min(3_000_000, max(400_000, covered.sum() * 1.5))))
    dist, near = cKDTree(pts).query(texels, k=3, workers=-1)
    w = 1.0 / (dist + 1e-9) ** 2
    tex = np.zeros((size, size, 3), np.float32)
    tex[covered] = (cols[near] * w[..., None]).sum(1) / w.sum(1)[:, None]
    _, (yy, xx) = distance_transform_edt(~covered, return_indices=True)
    img = Image.fromarray((np.clip(tex[yy, xx], 0, 1) * 255 + 0.5).astype(np.uint8), "RGB")
    material = trimesh.visual.material.PBRMaterial(baseColorTexture=img, metallicFactor=0.0, roughnessFactor=0.9)
    return trimesh.Trimesh(pos, faces, vertex_normals=normals, process=False,
                           visual=trimesh.visual.TextureVisuals(uv=uv, material=material))


# ── Remesh ────────────────────────────────────────────────
def simplify(mesh, faces):
    import fast_simplification
    import trimesh

    if len(mesh.faces) <= faces:
        return mesh.copy()
    v, f = fast_simplification.simplify(
        np.asarray(mesh.vertices, np.float32), np.asarray(mesh.faces, np.int32), 1 - faces / len(mesh.faces))
    out = trimesh.Trimesh(v, f, process=True)
    return out


def quads(mesh, count):
    """(vertices, quads (n, 4)): a field-aligned quad mesh of about `count`
    faces. Quads that had to stay triangles repeat their last corner."""
    import pynanoinstantmeshes

    # Its last step cuts every face in four to be all quads.
    v, f = pynanoinstantmeshes.remesh(
        np.asarray(mesh.vertices, np.float32), np.asarray(mesh.faces, np.uint32), max(16, int(count) // 4), align_to_boundaries=True, smooth_iter=2)
    f = np.asarray(f, np.int64)
    if len(f) == 0:
        raise ValueError("The quad mesh came out empty; try a higher face count.")
    if f.shape[1] == 3:
        f = np.concatenate([f, f[:, 2:]], 1)
    return np.asarray(v, np.float64), f


def quad_triangles(q):
    tri = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
    return tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])]


def quad_obj(v, q):
    lines = [f"v {x:.6f} {y:.6f} {z:.6f}" for x, y, z in v]
    lines += ["f " + " ".join(str(i + 1) for i in (row if row[2] != row[3] else row[:3])) for row in q]
    return ("\n".join(lines) + "\n").encode()


def remesh(mesh, faces=30000, topology="triangle", size=2048):
    """(the new textured mesh, OBJ with the real quads or None)."""
    import trimesh

    bare = joined(mesh)
    if topology == "quad":
        v, q = quads(bare, faces)
        shape = trimesh.Trimesh(v, quad_triangles(q), process=False)
        # The solver may turn the surface inside out.
        if bare.volume * shape.volume < 0:
            shape.invert()
            q = q[:, ::-1]
        return bake_from(mesh, shape, size), quad_obj(v, q)
    return bake_from(mesh, simplify(bare, faces), size), None


# ── Size and origin ───────────────────────────────────────
def place(mesh, size=0.0, axis="height", origin="keep"):
    """Scales so the height or longest side is `size` (0: unchanged) and moves
    the origin to the bottom centre or the centre. Returns the parts."""
    parts = [p.copy() for p in as_list(mesh)]
    lo = np.min([p.bounds[0] for p in parts], 0)
    hi = np.max([p.bounds[1] for p in parts], 0)
    span = hi - lo
    scale = 1.0
    if size > 0:
        scale = size / max(span[1] if axis == "height" else span.max(), 1e-9)
    mid = (lo + hi) / 2
    move = {"bottom": -np.array([mid[0], lo[1], mid[2]]), "center": -mid}.get(origin, np.zeros(3))
    m = np.eye(4)
    m[:3, :3] *= scale
    m[:3, 3] = move * scale
    for p in parts:
        p.apply_transform(m)
    return parts


# ── Printability ──────────────────────────────────────────
def edge_report(mesh):
    """(open edges, non-manifold edges, holes) of a welded mesh."""
    import networkx as nx

    edges = np.sort(np.asarray(mesh.edges), 1)
    unique, count = np.unique(edges, axis=0, return_counts=True)
    border = unique[count == 1]
    holes = nx.number_connected_components(nx.from_edgelist(border.tolist())) if len(border) else 0
    return int((count == 1).sum()), int((count > 2).sum()), holes


def wall_thickness(mesh, samples=1500, seed=0):
    """Distances from surface points straight through to the other side, in
    the mesh's units (median of nothing: an empty array)."""
    import torch

    small = simplify(mesh, 30000)
    pts, idx = _even(small, samples, seed)
    n = np.asarray(small.face_normals)[idx]
    size = float(small.extents.max())
    o = torch.from_numpy(pts - n * size * 1e-4).float()
    d = torch.from_numpy(-n.copy()).float()
    tri = torch.from_numpy(np.asarray(small.vertices)[np.asarray(small.faces)]).float()
    e1, e2 = tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]
    out = []
    for a in range(0, len(o), 100):
        oo, dd = o[a:a + 100, None], d[a:a + 100, None]
        h = torch.linalg.cross(dd.expand(-1, len(tri), -1), e2[None].expand(len(oo), -1, -1))
        det = (e1[None] * h).sum(-1)
        inv = 1 / torch.where(det.abs() < 1e-12, torch.full_like(det, float("inf")), det)
        s = oo - tri[None, :, 0]
        u = (s * h).sum(-1) * inv
        q = torch.linalg.cross(s, e1[None].expand(len(oo), -1, -1))
        v = (dd * q).sum(-1) * inv
        t = (e2[None] * q).sum(-1) * inv
        t = torch.where((det.abs() > 1e-12) & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > size * 1e-4), t, torch.full_like(t, float("inf")))
        out.append(t.min(1).values)
    t = torch.cat(out).numpy()
    return t[np.isfinite(t)]


def _even(mesh, count, seed):
    import trimesh

    pts, idx = trimesh.sample.sample_surface(mesh, count, seed=seed)
    return np.asarray(pts), np.asarray(idx)


MIN_WALL = {"fdm": 1.0, "sla": 0.8, "color": 2.0}


def printability(mesh, height_mm=100.0, process="fdm"):
    """What a slicer would trip over, at the given printed height."""
    bare = joined(mesh)
    scale = height_mm / max(float(bare.extents[1]), 1e-9)
    open_edges, bad_edges, holes = edge_report(bare)
    walls = wall_thickness(bare) * scale
    limit = MIN_WALL.get(process, 1.0)
    thin = float((walls < limit).mean()) if len(walls) else 0.0
    parts = len(bare.split(only_watertight=False))
    # Overhangs: faces looking down more steeply than 45°, off the bed.
    down = np.asarray(bare.face_normals)[:, 1] < -np.cos(np.radians(45))
    lifted = np.asarray(bare.triangles_center)[:, 1] > bare.bounds[0][1] + 0.01 * bare.extents[1]
    area = np.asarray(bare.area_faces)
    report = {
        "watertight": bool(bare.is_watertight), "openEdges": open_edges, "nonManifoldEdges": bad_edges, "holes": holes,
        "parts": parts, "sizeMm": [round(float(x) * scale, 1) for x in bare.extents],
        "volumeCm3": round(abs(float(bare.volume)) * scale ** 3 / 1000, 2),
        "minWallMm": limit, "thinShare": round(thin, 3), "thinnestMm": round(float(np.percentile(walls, 1)), 2) if len(walls) else None,
        "overhangShare": round(float(area[down & lifted].sum() / max(area.sum(), 1e-12)), 3),
    }
    report["ok"] = report["watertight"] and bad_edges == 0 and thin < 0.02
    return report


def solid(mesh, resolution=200):
    """The volume the surface encloses, as one watertight mesh: rasterised to
    voxels, the outside flooded, the rest filled. Works however broken the
    surface is; detail finer than a voxel is lost."""
    import trimesh
    from scipy import ndimage
    from skimage.measure import marching_cubes

    bare = mesh if isinstance(mesh, trimesh.Trimesh) else joined(mesh)
    lo, span = bare.bounds[0], float(bare.extents.max())
    step = span / resolution
    n = max(200_000, int(bare.area / step ** 2 * 8))
    pts, _ = _even(bare, min(n, 12_000_000), 0)
    dims = np.ceil(bare.extents / step).astype(int) + 7
    grid = np.zeros(dims, bool)
    ij = np.floor((pts - lo) / step).astype(int) + 3
    grid[tuple(ij.T)] = True
    closed = ndimage.binary_dilation(grid, iterations=1)
    outside, _ = ndimage.label(~closed)
    filled = ndimage.binary_erosion(outside != outside[0, 0, 0], iterations=1) | grid
    # Distance to the wall instead of 0/1: smooth, not stepped.
    field = ndimage.distance_transform_edt(~filled) - ndimage.distance_transform_edt(filled)
    field = ndimage.gaussian_filter(field, 0.8)
    v, f, _, _ = marching_cubes(field, 0.0)
    out = trimesh.Trimesh((v - 3 + 0.5) * step + lo, f, process=True)
    if out.volume < 0:
        out.invert()
    return out


def cap_holes(mesh):
    """Every border loop closed with a fan round its middle, facing the way
    its neighbours do."""
    import trimesh

    v, f = np.asarray(mesh.vertices), np.asarray(mesh.faces)
    half = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    _, inv, count = np.unique(np.sort(half, 1), axis=0, return_inverse=True, return_counts=True)
    follow = {}
    for a, b in half[count[inv.ravel()] == 1]:
        follow.setdefault(int(b), []).append(int(a))       # against the neighbour's direction
    points, faces = [], []
    while follow:
        start = next(iter(follow))
        loop, at = [start], start
        while at in follow:
            nxt = follow[at].pop()
            if not follow[at]:
                del follow[at]
            if nxt == start:
                break
            loop.append(nxt)
            at = nxt
        if len(loop) < 3:
            continue
        if len(loop) == 3:
            faces.append(loop)
            continue
        c = len(v) + len(points)
        points.append(v[loop].mean(0))
        faces += [[loop[i], loop[(i + 1) % len(loop)], c] for i in range(len(loop))]
    if not faces:
        return mesh
    return trimesh.Trimesh(np.concatenate([v, points]) if points else v, np.concatenate([f, faces]), process=True)


def repair(mesh, resolution=200, size=2048):
    """(repaired textured mesh, how: "kept" | "closed" | "solid")."""
    import trimesh

    bare = joined(mesh)
    if bare.is_watertight and edge_report(bare)[1] == 0 and bare.volume > 0:
        return as_list(mesh), "kept"
    light = bare.copy()
    trimesh.repair.fix_normals(light)
    light = cap_holes(light)
    if light.volume < 0:
        light.invert()
    if light.is_watertight and edge_report(light)[1] == 0 and light.volume > 0.5 * abs(bare.convex_hull.volume) * 0.05:
        return [bake_from(mesh, light, size)], "closed"
    full = solid(light, resolution)
    return [bake_from(mesh, simplify(full, max(20000, min(150000, len(bare.faces)))), size)], "solid"


# ── Splitting ─────────────────────────────────────────────
def _manifold(mesh):
    import manifold3d as m3

    return m3.Manifold(m3.Mesh(np.asarray(mesh.vertices, np.float32), np.asarray(mesh.faces, np.uint32)))


def _from_manifold(man):
    import trimesh

    m = man.to_mesh()
    return trimesh.Trimesh(np.asarray(m.vert_properties)[:, :3], np.asarray(m.tri_verts), process=True)


def split_blocks(mesh, parts=2, connectors=True, clearance=0.02):
    """Cut across the longest side into `parts` pieces with pegs and sockets.
    `clearance` is the socket's extra radius as a share of the peg's."""
    import manifold3d as m3
    import trimesh

    bare = joined(mesh)
    if not bare.is_watertight or bare.volume <= 0:
        bare = solid(bare)
    man = _manifold(bare)
    if man.status() != m3.Error.NoError or man.is_empty():
        man = _manifold(solid(bare))
    axis = int(np.argmax(bare.extents))
    lo, hi = bare.bounds[0][axis], bare.bounds[1][axis]
    normal = np.zeros(3)
    normal[axis] = 1.0
    rest, pieces = man, []
    for i in range(1, parts):
        at = lo + (hi - lo) * i / parts
        upper, lower = rest.split_by_plane(tuple(normal), float(at))
        if upper.is_empty() or lower.is_empty():
            continue
        if connectors:
            section = _from_manifold(rest).section(plane_origin=normal * at, plane_normal=normal)
            for c, r in _peg_spots(section, axis):
                depth = min(r * 1.6, (hi - lo) / parts * 0.3)
                turn = trimesh.geometry.align_vectors([0, 0, 1], normal)
                turn[:3, 3] = c

                def peg(radius, half, turn=turn):
                    return _manifold(trimesh.creation.cylinder(radius=radius, height=2 * half, sections=32, transform=turn))

                lower = lower + (peg(r, depth) ^ _halfspace(normal, at - depth, hi - lo, bare))
                upper = upper - peg(r * (1 + clearance) + 1e-6, depth * 1.05)
        pieces.append(lower)
        rest = upper
    pieces.append(rest)
    out = [_from_manifold(p) for p in pieces if not p.is_empty()]
    return [bake_from(mesh, p, 1024) for p in out]


def _halfspace(normal, at, span, bare):
    """A block covering everything above `at` along the axis."""
    import trimesh

    big = float(bare.extents.max()) * 4
    box = trimesh.creation.box((big, big, big))
    centre = np.asarray(bare.centroid) * (1 - np.abs(normal)) + normal * (at + big / 2)
    box.apply_translation(centre)
    return _manifold(box)


def _peg_spots(section, axis):
    """Up to two round pegs well inside the cut: (centre, radius)."""
    from shapely.geometry import Point
    from shapely.ops import polylabel

    if section is None:
        return []
    flat, back = section.to_2D() if hasattr(section, "to_2D") else section.to_planar()
    spots = []
    for poly in sorted(flat.polygons_full, key=lambda p: -p.area)[:3]:
        for _ in range(2):
            if poly.is_empty or poly.geom_type != "Polygon":
                break
            at = polylabel(poly, tolerance=max(poly.length * 1e-3, 1e-6))
            room = poly.exterior.distance(at)
            if room * 2 < 0.04 * poly.length / np.pi:
                break
            r = room * 0.45
            spots.append(((back @ [at.x, at.y, 0, 1])[:3], float(r)))
            poly = poly.difference(Point(at.x, at.y).buffer(room * 1.3))
            if poly.geom_type == "MultiPolygon":
                poly = max(poly.geoms, key=lambda g: g.area)
        if len(spots) >= 2:
            break
    return spots[:2]


def split_loose(mesh, most=10):
    """The separate pieces of the model (the smallest joined to `most`)."""
    import trimesh

    bare = joined(mesh)
    labels = trimesh.graph.connected_component_labels(bare.face_adjacency, node_count=len(bare.faces))
    size = np.bincount(labels)
    order = np.argsort(-size)
    out = []
    for i, k in enumerate(order[:most]):
        pick = labels == k if i < most - 1 else np.isin(labels, order[i:])
        out.append(bake_from(mesh, bare.submesh([np.nonzero(pick)[0]], append=True), 1024))
    return out


# ── A few colours ─────────────────────────────────────────
def _lab(rgb):
    from skimage.color import rgb2lab

    return rgb2lab(np.clip(rgb, 0, 1).reshape(1, -1, 3))[0]


def few_colours(mesh, count=4, faces=60000):
    """One mesh per filament colour, together the coloured model. Colours are
    grouped as the eye sees them; specks take their neighbours' colour."""
    import trimesh
    from scipy.cluster.vq import kmeans2
    from scipy.spatial import cKDTree

    bare = joined(mesh)
    bare = simplify(bare, faces)
    if len(bare.faces) < faces / 4 and any(getattr(p.visual, "kind", None) == "texture" and _texture_of(p)[0] is not None for p in as_list(mesh)):
        # Large faces with a picture on them: cut small enough to follow it.
        edge = 1.5 * np.sqrt(4 / np.sqrt(3) * bare.area / faces)
        bare = trimesh.Trimesh(*trimesh.remesh.subdivide_to_size(bare.vertices, bare.faces, edge, max_iter=20), process=False)
        bare.merge_vertices()
    pts, cols = surface_samples(mesh, 400_000)
    _, near = cKDTree(pts).query(np.asarray(bare.triangles_center), k=8, workers=-1)
    rgb = np.median(cols[near], 1)
    lab = _lab(rgb)
    count = max(1, min(count, len(np.unique(np.round(lab), axis=0))))
    centre, label = kmeans2(lab, count, minit="++", seed=1, iter=30)
    adj = np.asarray(bare.face_adjacency)
    for _ in range(4):
        votes = np.zeros((len(label), count))
        np.add.at(votes, (adj[:, 0], label[adj[:, 1]]), 1)
        np.add.at(votes, (adj[:, 1], label[adj[:, 0]]), 1)
        votes[np.arange(len(label)), label] += 1.1
        label = votes.argmax(1)
    out = []
    for k in range(count):
        pick = np.nonzero(label == k)[0]
        if len(pick) == 0:
            continue
        tone = np.clip(np.median(rgb[pick], 0), 0, 1)
        part = creased(bare.submesh([pick], append=True))
        part.visual = trimesh.visual.TextureVisuals(
            uv=np.zeros((len(part.vertices), 2)),
            material=trimesh.visual.material.PBRMaterial(name="#%02X%02X%02X" % tuple(int(round(c * 255)) for c in tone), baseColorFactor=factor_of(tone), metallicFactor=0.0, roughnessFactor=0.8))
        out.append(part)
    return out


# ── Bases ─────────────────────────────────────────────────
BASES = ("round", "square", "hex", "oval", "stepped", "bevelled")


def add_base(mesh, style="round", height=0.06, margin=0.12, colour=(60, 62, 68)):
    """The model standing on a plinth. `height` is a share of the model's
    height, `margin` how far the plinth reaches past its footprint."""
    import trimesh

    parts = place(mesh, origin="bottom")
    lo = np.min([p.bounds[0] for p in parts], 0)
    hi = np.max([p.bounds[1] for p in parts], 0)
    tall = max((hi[1] - lo[1]) * height, 1e-6)
    pts = np.concatenate([np.asarray(p.vertices) for p in parts])
    foot = pts[pts[:, 1] < lo[1] + 0.2 * (hi[1] - lo[1])][:, [0, 2]]
    reach = np.abs(foot).max(0) * (1 + margin)
    radius = np.linalg.norm(foot, axis=1).max() * (1 + margin)

    def ring(kind, grow):
        if kind == "square":
            x, z = reach * grow
            return np.array([[x, z], [-x, z], [-x, -z], [x, -z]])
        n = 6 if kind == "hex" else 72
        a = np.linspace(0, 2 * np.pi, n, endpoint=False)
        if kind == "oval":
            return np.stack([np.cos(a) * reach[0], np.sin(a) * reach[1]], 1) * grow * np.sqrt(2) * 0.85
        r = radius * grow / (np.cos(np.pi / 6) if kind == "hex" else 1)
        return np.stack([np.cos(a), np.sin(a)], 1) * r

    levels = {
        "stepped": [(1.18, -1.0), (1.18, -0.5), (1.0, -0.5), (1.0, 0.0)],
        "bevelled": [(1.15, -1.0), (1.15, -0.45), (1.0, 0.0)],
    }.get(style, [(1.0, -1.0), (1.0, 0.0)])
    outline = style if style in ("square", "hex", "oval") else "round"
    sink = tall * 0.08                                  # into the feet, so the two are one print
    rows = [np.insert(ring(outline, g), 1, y * tall + (sink if y == 0 else 0), axis=1) for g, y in levels]
    n = len(rows[0])
    v = np.concatenate([*rows, [[0, -tall, 0], [0, sink, 0]]])
    f = []
    for r in range(len(rows) - 1):
        for i in range(n):
            a, b, c, d = r * n + i, r * n + (i + 1) % n, (r + 1) * n + i, (r + 1) * n + (i + 1) % n
            f += [[a, c, b], [b, c, d]]
    top = (len(rows) - 1) * n
    f += [[len(v) - 2, i, (i + 1) % n] for i in range(n)]
    f += [[len(v) - 1, top + (i + 1) % n, top + i] for i in range(n)]
    base = trimesh.Trimesh(v, f, process=False)
    if base.volume < 0:
        base.invert()
    base.unmerge_vertices()
    base.visual = trimesh.visual.TextureVisuals(uv=np.zeros((len(base.vertices), 2)), material=trimesh.visual.material.PBRMaterial(
        name="Base", baseColorFactor=factor_of(np.array(colour) / 255), metallicFactor=0.0, roughnessFactor=0.7))
    return parts + [base]


# ── Pictures as objects ───────────────────────────────────
def height_map(image, invert=False, blur=1.0):
    """0..1 heights from a picture's brightness; and its opaque mask."""
    from PIL import ImageFilter

    rgba = image.convert("RGBA")
    grey = rgba.convert("L").filter(ImageFilter.GaussianBlur(blur))
    h = np.asarray(grey, np.float32) / 255.0
    mask = np.asarray(rgba)[..., 3] > 127
    if mask.any():
        lo, hi = np.percentile(h[mask], [1, 99])
        h = np.clip((h - lo) / max(hi - lo, 1e-6), 0, 1)
    return (1 - h if invert else h), mask


def relief(image, width=1.0, depth=0.06, base=0.03, heights=None, mask=None, engrave=False, bend=0.0, side=320, ring=False):
    """A plate with the picture raised (or cut in), standing upright and
    facing +Z, the picture's colours on it. With a mask (a cut-out picture)
    the plate has the picture's outline; `ring` adds a key ring's eye."""
    import trimesh
    from PIL import Image

    if heights is None:
        heights, own = height_map(image)
        mask = own if mask is None else mask
    h0, w0 = heights.shape
    scale = side / max(h0, w0)
    w, h = max(8, int(w0 * scale)), max(8, int(h0 * scale))
    z = np.asarray(Image.fromarray(heights.astype(np.float32), "F").resize((w, h), Image.BILINEAR))
    keep = np.ones((h, w), bool) if mask is None or mask.all() else np.asarray(
        Image.fromarray((mask * 255).astype(np.uint8)).resize((w, h), Image.BILINEAR)) > 127
    if engrave:
        z = 1 - z
    if ring:
        z, keep = _eye(z, keep)
        h, w = keep.shape
    step = width / max(w, h) if ring else width / w
    # One cell per pixel; a cell is kept when the pixel is in the outline.
    zz = np.pad(z, 1, mode="edge")
    corner = (zz[:-1, :-1] + zz[1:, :-1] + zz[:-1, 1:] + zz[1:, 1:]) / 4
    gy, gx = np.mgrid[0:h + 1, 0:w + 1]
    x = (gx - w / 2) * step
    y = (h / 2 - gy) * step
    front = base + corner * depth
    total = (h + 1) * (w + 1)
    idx = np.arange(total).reshape(h + 1, w + 1)
    ys, xs = np.nonzero(keep)
    a, b, c, d = idx[ys, xs], idx[ys, xs + 1], idx[ys + 1, xs], idx[ys + 1, xs + 1]
    faces = [np.stack([a, c, b], 1), np.stack([b, c, d], 1),
             np.stack([a, b, c], 1) + total, np.stack([b, d, c], 1) + total]
    pad = np.pad(keep, 1)
    for dy, dx, p, q in ((-1, 0, a, b), (1, 0, d, c), (0, -1, c, a), (0, 1, b, d)):
        edge = ~pad[ys + 1 + dy, xs + 1 + dx]
        p, q = p[edge], q[edge]
        faces += [np.stack([p, q, q + total], 1), np.stack([p, q + total, p + total], 1)]
    v = np.concatenate([np.stack([x.ravel(), y.ravel(), front.ravel()], 1),
                        np.stack([x.ravel(), y.ravel(), np.zeros(total)], 1)])
    if bend:
        # Rolled round a vertical axis: the plate's width spans `bend` degrees.
        r = width / np.radians(abs(bend))
        ang = v[:, 0] / r
        rr = r + (v[:, 2] if bend > 0 else -v[:, 2])
        v = np.stack([np.sin(ang) * rr, v[:, 1], (np.cos(ang) * rr - r) * np.sign(bend)], 1)
    uv = np.stack([gx.ravel() / w, 1 - gy.ravel() / h], 1)
    pic = image.convert("RGB")
    if ring:
        pic = _with_eye(image, pic.size, (w, h), side, scale)
    material = trimesh.visual.material.PBRMaterial(baseColorTexture=pic, metallicFactor=0.0, roughnessFactor=0.8)
    out = trimesh.Trimesh(v, np.concatenate(faces), process=False,
                          visual=trimesh.visual.TextureVisuals(uv=np.concatenate([uv, uv]), material=material))
    out.remove_unreferenced_vertices()
    if out.volume < 0:
        out.invert()
    return out


def _eye(z, keep):
    """A ring joined to the top of the outline, for a key chain."""
    h, w = keep.shape
    r = max(6, int(0.09 * max(h, w)))
    z, keep = np.pad(z, ((2 * r, 2), (2, 2))), np.pad(keep, ((2 * r, 2), (2, 2)))
    ys, xs = np.nonzero(keep)
    top = ys.min()
    cx = int(np.median(xs[ys <= top + max(1, r // 3)]))
    cy = top - int(r * 0.55)
    gy, gx = np.mgrid[0:keep.shape[0], 0:keep.shape[1]]
    dist = np.hypot(gy - cy, gx - cx)
    band = (dist <= r) & ~keep
    keep = (keep | (dist <= r)) & (dist > r * 0.5)
    z = np.where(band, 0.35, z)
    return z, keep


def _with_eye(image, _size, grid, _side, scale):
    from PIL import Image

    w, h = grid
    pad_top = h - 2 - int(round(image.height * scale))
    canvas = Image.new("RGB", (int(w / scale), int(h / scale)), (150, 150, 155))
    rgba = image.convert("RGBA")
    canvas.paste(rgba, (int(2 / scale), int(pad_top / scale)), rgba)
    return canvas


def to_glb(parts):
    """GLB bytes of one mesh or several, each part its own node."""
    import trimesh

    parts = as_list(parts)
    if len(parts) == 1:
        return parts[0].export(file_type="glb", include_normals=True)
    scene = trimesh.Scene()
    for i, p in enumerate(parts):
        scene.add_geometry(p, node_name=f"part-{i + 1}", geom_name=f"part-{i + 1}")
    return scene.export(file_type="glb", include_normals=True)


def metal_share(mesh):
    """How much of the surface (0..1, by face area) the textures call metal."""
    material = getattr(mesh.visual, "material", None)
    picture = getattr(material, "metallicRoughnessTexture", None)
    factor = getattr(material, "metallicFactor", None)
    factor = 1.0 if factor is None else float(factor)
    if picture is None:
        return 0.0
    blue = np.asarray(picture.convert("RGB"))[..., 2]
    h, w = blue.shape
    uv = np.asarray(mesh.visual.uv, np.float64)[mesh.faces].mean(axis=1)
    x = np.clip((uv[:, 0] % 1.0) * w, 0, w - 1).astype(int)
    y = np.clip((1.0 - uv[:, 1] % 1.0) * h, 0, h - 1).astype(int)
    area = np.asarray(mesh.area_faces) + 1e-12
    return float(((blue[y, x] * factor > 128) * area).sum() / area.sum())


# TRELLIS.2 often takes a matt thing — fur, cloth, wood — for bare metal from
# end to end, which shows nearly black without bright surroundings. A thing
# with metal parts comes out partly metal and is left alone.
ALL_METAL = 0.85


def set_metal(mesh, mode="correct"):
    """mode: "correct" (all-metal results become matt), "none" or "keep".
    Changes the mesh; returns whether the metal was taken away."""
    parts = as_list(mesh)
    if mode == "keep" or (mode == "correct" and max(map(metal_share, parts)) < ALL_METAL):
        return False
    from PIL import Image

    for p in parts:
        material = getattr(p.visual, "material", None)
        if not hasattr(material, "metallicFactor"):
            continue
        material.metallicFactor = 0.0
        if material.metallicRoughnessTexture is not None:
            a = np.array(material.metallicRoughnessTexture.convert("RGB"))
            a[..., 2] = 0
            material.metallicRoughnessTexture = Image.fromarray(a)
    return True


# TRELLIS.2's colours often come out darker than the picture they were made
# from, though some are right. The texture is lifted until its mean brightness
# reaches this share of the picture's (a photo also holds highlights, which a
# surface colour must not), and never by much: a stronger gamma turned black
# leather grey and washed out the colours.
PICTURE_SHARE = 0.8
MOST_LIFT = 1.3


def _luma(rgb):
    return np.asarray(rgb, np.float64) @ np.array([0.2126, 0.7152, 0.0722])


def _lift(rgb, gamma):
    """Brighter by a gamma on the brightness alone: the hue and the
    saturation stay, and nothing goes beyond white."""
    y = np.maximum(_luma(rgb), 1 / 255)
    gain = np.minimum(y ** (1 / gamma) / y, 1 / np.maximum(rgb.max(axis=-1), 1 / 255))
    return rgb * np.maximum(gain, 1)[..., None]


def match_brightness(mesh, picture):
    """Lifts a too dark base colour texture towards the picture (RGBA, the
    background cut out) with one gamma for all parts, so black and white stay.
    Never darkens. Changes the mesh; returns the gamma (1.0: left alone)."""
    from PIL import Image

    a = np.asarray(picture.convert("RGBA"), np.float64) / 255.0
    solid = a[..., 3] > 0.9
    parts = [p for p in as_list(mesh) if getattr(getattr(p.visual, "material", None), "baseColorTexture", None) is not None]
    if not parts or solid.mean() < 0.002 or solid.all():
        return 1.0
    target = PICTURE_SHARE * _luma(a[solid][:, :3]).mean()
    seen, area = [], []
    for p in parts:
        uv = np.asarray(p.visual.uv, np.float64)[p.faces].mean(axis=1)
        seen.append(_bilinear(p.visual.material.baseColorTexture, uv)[:, :3])
        area.append(np.asarray(p.area_faces) + 1e-12)
    seen, area = np.clip(np.concatenate(seen), 0, 1), np.concatenate(area)

    def mean(gamma):
        return float((_luma(_lift(seen, gamma)) * area).sum() / area.sum())

    if mean(1.0) >= target * 0.98:
        return 1.0
    low, high = 1.0, MOST_LIFT
    for _ in range(20):
        mid = (low + high) / 2
        low, high = (mid, high) if mean(mid) < target else (low, mid)
    gamma = (low + high) / 2
    for p in parts:
        img = p.visual.material.baseColorTexture
        b = np.array(img.convert("RGBA" if "A" in img.getbands() else "RGB"))
        b[..., :3] = np.round(255 * np.clip(_lift(b[..., :3] / 255.0, gamma), 0, 1)).astype(np.uint8)
        p.visual.material.baseColorTexture = Image.fromarray(b)
    return gamma


def stats(parts):
    parts = as_list(parts)
    return {"vertices": int(sum(len(p.vertices) for p in parts)), "faces": int(sum(len(p.faces) for p in parts)), "parts": len(parts)}
