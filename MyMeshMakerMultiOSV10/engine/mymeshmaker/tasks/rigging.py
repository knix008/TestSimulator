"""A skeleton inside a finished model, and motion for it.

  guess()    where the joints are, read off the model's outline: two-legged
             (arms away from the body: A or T pose) or four-legged. The app
             shows them as markers; the user may move them before rigging.
  weights()  how much each bone moves each vertex: heat from the nearest bones
             spread over the surface, at most four bones per vertex.
  CLIPS      motions written as limb directions, so one clip fits a model
             whatever pose it was made in.
  write()    the GLB with skin, bones and animations.

Models stand on Y, face +Z; their own left is +X.
"""

import json
import struct

import numpy as np

from . import meshops

SIDES = (("Left", 1.0), ("Right", -1.0))

BIPED = [("Hips", None), ("Spine", "Hips"), ("Chest", "Spine"), ("Neck", "Chest"), ("Head", "Neck"), ("HeadTop", "Head")]
for _s, _ in SIDES:
    BIPED += [(f"{_s}Shoulder", "Chest"), (f"{_s}UpperArm", f"{_s}Shoulder"), (f"{_s}LowerArm", f"{_s}UpperArm"),
              (f"{_s}Hand", f"{_s}LowerArm"), (f"{_s}HandEnd", f"{_s}Hand"),
              (f"{_s}UpperLeg", "Hips"), (f"{_s}LowerLeg", f"{_s}UpperLeg"), (f"{_s}Foot", f"{_s}LowerLeg"), (f"{_s}Toes", f"{_s}Foot")]
QUADRUPED = [("Hips", None), ("Spine", "Hips"), ("Chest", "Spine"), ("Neck", "Chest"), ("Head", "Neck"), ("HeadTop", "Head"),
             ("Tail", "Hips"), ("TailEnd", "Tail")]
for _s, _ in SIDES:
    for _e, _p in (("Front", "Chest"), ("Hind", "Hips")):
        QUADRUPED += [(f"{_s}{_e}UpperLeg", _p), (f"{_s}{_e}LowerLeg", f"{_s}{_e}UpperLeg"), (f"{_s}{_e}Foot", f"{_s}{_e}LowerLeg")]
SKELETONS = {"biped": BIPED, "quadruped": QUADRUPED}
# The markers the user moves; the other joints follow from them.
MARKERS = {
    "biped": ["Head", "Neck", "Hips"] + [f"{s}{p}" for s, _ in SIDES for p in ("UpperArm", "LowerArm", "Hand", "UpperLeg", "LowerLeg", "Foot")],
    "quadruped": ["Head", "Neck", "Chest", "Hips", "Tail"] + [f"{s}{e}{p}" for s, _ in SIDES for e in ("Front", "Hind") for p in ("UpperLeg", "LowerLeg", "Foot")],
}


class CannotRig(ValueError):
    pass


# ── Finding the joints ────────────────────────────────────
class Outline:
    """The model's front (or side) silhouette as a grid of filled cells."""

    def __init__(self, pts, across, cells=128):
        self.lo, self.hi = pts.min(0), pts.max(0)
        self.h = float(self.hi[1] - self.lo[1])
        self.cells, self.across = cells, across
        self.step = self.h / cells
        self.x0 = self.lo[across] - self.step
        w = int(np.ceil((self.hi[across] - self.lo[across]) / self.step)) + 3
        self.grid = np.zeros((cells + 1, w), bool)
        iy = np.clip(((pts[:, 1] - self.lo[1]) / self.step).astype(int), 0, cells)
        ix = ((pts[:, across] - self.x0) / self.step).astype(int)
        self.grid[iy, ix] = True
        from scipy import ndimage

        self.grid = ndimage.binary_closing(self.grid, iterations=1, border_value=0) | self.grid

    def runs(self, share):
        """[(from, to)] of the filled stretches at a height (0 foot … 1 top)."""
        row = self.grid[int(np.clip(round(share * self.cells), 0, self.cells))]
        edge = np.flatnonzero(np.diff(np.concatenate([[0], row.astype(np.int8), [0]])))
        return [(self.x0 + a * self.step, self.x0 + b * self.step) for a, b in edge.reshape(-1, 2)]

    def middle(self, share, centre):
        runs = self.runs(share)
        if not runs:
            return None
        return min(runs, key=lambda r: 0 if r[0] <= centre <= r[1] else min(abs(r[0] - centre), abs(r[1] - centre)))


def _core(pts, at, radius, axes=(0, 1, 2)):
    """The middle of the body's cross-section around a point: joints belong
    inside the limb, not on its skin."""
    d = np.linalg.norm(pts[:, list(axes)] - np.asarray(at)[list(axes)], axis=1)
    near = pts[d < radius]
    if len(near) < 8:
        near = pts[np.argsort(d)[:32]]
    return (near.min(0) + near.max(0)) / 2


def guess_biped(pts):
    front = Outline(pts, 0)
    lo, h = front.lo, front.h
    feet = pts[pts[:, 1] < lo[1] + 0.06 * h]
    cx = float((feet[:, 0].min() + feet[:, 0].max()) / 2)
    y = lambda s: lo[1] + s * h  # noqa: E731
    # Crotch: the highest place where the middle is still open.
    crotch = 0.0
    for s in np.linspace(0.05, 0.6, 56):
        if not any(a <= cx <= b for a, b in front.runs(s)):
            crotch = s
    if crotch < 0.12:
        crotch = 0.42                                      # a robe, or legs held together
    # Neck: the narrowest waistline between chest and head — with something
    # wider above it, and not so high that it is a plume or a hat's stem.
    band = np.linspace(max(crotch + 0.18, 0.45), 0.84, 40)
    width = np.array([(lambda r: r[1] - r[0] if r else 9e9)(front.middle(s, cx)) for s in band])
    above = np.array([max((b - a for a, b in front.runs(t)), default=0) for t in np.linspace(0, 1, 101)])
    head = np.array([above[int(s * 100) + 1:].max(initial=0) for s in band])
    width = np.where(head > width * 1.05, width, 9e9)
    neck = float(band[int(np.argmin(width))]) if width.min() < 9e9 else 0.82
    # The trunk: the narrowest stretch between legs and neck. At one fixed
    # height, the hanging arms of a chubby figure would count as its trunk.
    trunk = [r for r in (front.middle(s, cx) for s in np.linspace(crotch + 0.03, max(neck - 0.08, crotch + 0.05), 24)) if r]
    torso = min(trunk, key=lambda r: r[1] - r[0]) if trunk else (cx - 0.1 * h, cx + 0.1 * h)
    j = {}
    hips = crotch + 0.05
    j["Hips"] = np.array([cx, y(hips), 0.0])
    j["Neck"] = np.array([cx, y(neck), 0.0])
    j["Head"] = np.array([cx, y(neck + (1 - neck) * 0.22), 0.0])
    body = pts[np.abs(pts[:, 0] - cx) < 0.25 * h]
    for name in ("Hips", "Neck", "Head"):
        j[name][2] = _core(body, j[name], 0.06 * h, (1,))[2]
    shoulder = neck - 0.045
    for side, sign in SIDES:
        half = pts[(pts[:, 0] - cx) * sign > 0]
        arm = half[(half[:, 1] > y(crotch * 0.7))]
        reach = np.abs(arm[:, 0] - cx).max() if len(arm) else 0
        tip = arm[np.abs(arm[:, 0] - cx) > reach - 0.03 * h].mean(0) if len(arm) else np.array([cx, y(0.5), 0])
        half_torso = abs((torso[1] if sign > 0 else torso[0]) - cx)
        if reach < half_torso * 1.25 + 0.02 * h:
            raise CannotRig("The arms are too close to the body to tell them apart: use a model in an A or T pose.")
        up = np.array([cx + sign * min(half_torso, 0.13 * h) * 0.9, y(shoulder), 0.0])
        up = np.array([up[0], up[1], _core(half, up, 0.05 * h, (0, 1))[2]])
        wrist = up + (tip - up) * 0.84
        elbow = up + (tip - up) * 0.45
        j[f"{side}UpperArm"] = up
        j[f"{side}LowerArm"] = _core(half, elbow, 0.06 * h, (0, 1)) * [0, 1, 1] + elbow * [1, 0, 0]
        j[f"{side}Hand"] = _core(half, wrist, 0.05 * h, (0, 1)) * [0, 1, 1] + wrist * [1, 0, 0]
        sole = feet[(feet[:, 0] - cx) * sign > 0]
        fx = float((sole[:, 0].min() + sole[:, 0].max()) / 2) if len(sole) else cx + sign * 0.08 * h
        shin = half[(half[:, 1] > y(0.05)) & (half[:, 1] < y(0.1)) & (np.abs(half[:, 0] - fx) < 0.1 * h)]
        ankle = np.array([fx, y(0.055), float(np.median(shin[:, 2])) if len(shin) else 0.0])
        top = np.array([cx + (fx - cx) * 0.8, y(crotch + 0.02), j["Hips"][2]])
        knee = (ankle + top) / 2
        zone = half[np.abs(half[:, 0] - knee[0]) < 0.09 * h]
        j[f"{side}UpperLeg"], j[f"{side}Foot"] = top, ankle
        j[f"{side}LowerLeg"] = np.array([knee[0], knee[1], _core(zone, knee, 0.03 * h, (1,))[2] if len(zone) else knee[2]])
    return j


def guess_quadruped(pts):
    side = Outline(pts, 2)
    lo, hi, h = side.lo, side.hi, side.h
    cx = float((lo[0] + hi[0]) / 2)
    feet = pts[pts[:, 1] < lo[1] + 0.08 * h]
    mid = float(np.median([feet[:, 2].min(), feet[:, 2].max()]))
    if feet[:, 2].max() - feet[:, 2].min() < 0.25 * h:
        raise CannotRig("Four separate legs were not found.")
    j = {}
    # The belly: the highest open place between the front and hind legs.
    belly = 0.1
    for s in np.linspace(0.05, 0.8, 60):
        if any(a <= mid <= b for a, b in side.runs(s)):
            break
        belly = s
    trunk = pts[(np.abs(pts[:, 2] - mid) < 0.08 * h)]
    back = float(trunk[:, 1].max()) if len(trunk) else hi[1]
    under = lo[1] + belly * h
    spine_y = under + (back - under) * 0.62
    ends = {}
    for sgn, sg in SIDES:
        for end, front in (("Front", True), ("Hind", False)):
            sole = feet[((feet[:, 0] - cx) * sg > 0) & ((feet[:, 2] > mid) == front)]
            if len(sole) < 3:
                raise CannotRig("Four separate legs were not found.")
            c = (sole.min(0) + sole.max(0)) / 2
            foot = np.array([c[0], lo[1] + 0.05 * h, c[2]])
            ends.setdefault(end, []).append(c[2])
            top = np.array([cx + (c[0] - cx) * 0.8, under + (back - under) * 0.25, c[2]])
            j[f"{sgn}{end}UpperLeg"], j[f"{sgn}{end}Foot"] = top, foot
            j[f"{sgn}{end}LowerLeg"] = (top + foot) / 2 + [0, 0, 0.02 * h * (1 if front else -1)]
    zf, zh = float(np.mean(ends["Front"])), float(np.mean(ends["Hind"]))
    j["Hips"], j["Chest"] = np.array([cx, spine_y, zh]), np.array([cx, spine_y, zf])
    tip = pts[pts[:, 2] > hi[2] - 0.12 * h].mean(0)
    head = np.array([cx, tip[1], tip[2] - 0.12 * h])
    high = pts[(pts[:, 2] > zf) & (pts[:, 1] > spine_y)]
    if len(high):
        head[1] = max(head[1], float(np.percentile(high[:, 1], 70)))
    j["Head"] = head
    j["Neck"] = j["Chest"] * 0.45 + head * 0.55
    rear = pts[pts[:, 2] < lo[2] + 0.08 * h].mean(0)
    j["Tail"] = np.array([cx, spine_y, zh - max(0.04 * h, (zh - rear[2]) * 0.35)])
    j["TailEnd"] = np.array([cx, rear[1], min(rear[2], j["Tail"][2] - 0.05 * h)])
    return j


def guess(mesh, kind="biped"):
    """The markers of a model: {joint: [x, y, z]}."""
    pts, _ = meshops.surface_samples(meshops.joined(mesh), 120000)
    found = guess_biped(pts) if kind == "biped" else guess_quadruped(pts)
    return {k: [float(x) for x in v] for k, v in found.items()}


def complete(markers, kind, bounds):
    """All joints from the markers: (names, parents, positions)."""
    j = {k: np.asarray(v, np.float64) for k, v in markers.items()}
    missing = [m for m in MARKERS[kind] if m not in j]
    if missing:
        raise ValueError(f"Joints are missing: {', '.join(missing)}")
    top = bounds[1][1]
    if kind == "biped":
        j["Spine"] = j["Hips"] * 0.68 + j["Neck"] * 0.32
        j["Chest"] = j["Hips"] * 0.36 + j["Neck"] * 0.64
        j["HeadTop"] = np.array([j["Head"][0], top, j["Head"][2]])
        for s, _ in SIDES:
            j[f"{s}Shoulder"] = j["Neck"] * 0.7 + j[f"{s}UpperArm"] * 0.3
            j[f"{s}Shoulder"][1] = j[f"{s}UpperArm"][1]
            j[f"{s}HandEnd"] = j[f"{s}Hand"] + (j[f"{s}Hand"] - j[f"{s}LowerArm"]) * 0.45
            f = j[f"{s}Foot"]
            j[f"{s}Toes"] = np.array([f[0], bounds[0][1] + 0.15 * (f[1] - bounds[0][1]), f[2] + 0.09 * (top - bounds[0][1])])
    else:
        j["Spine"] = (j["Hips"] + j["Chest"]) / 2
        j["HeadTop"] = j["Head"] + (j["Head"] - j["Neck"]) * 0.7
        j.setdefault("TailEnd", j["Tail"] + [0, 0, -0.15 * (top - bounds[0][1])])
    names = [n for n, _ in SKELETONS[kind]]
    parents = [names.index(p) if p else -1 for _, p in SKELETONS[kind]]
    return names, parents, np.array([j[n] for n in names])


# ── Skin weights ──────────────────────────────────────────
def _segment_distance(p, a, b):
    ab = b - a
    t = np.clip(((p - a) @ ab) / max(ab @ ab, 1e-12), 0, 1)
    return np.linalg.norm(p - (a + t[:, None] * ab), axis=1)


def bones_of(names, parents):
    """[(joint that moves it, from, to)] — a bone hangs on its upper joint."""
    out = []
    for i, p in enumerate(parents):
        if p >= 0:
            out.append((p, p, i))
    return out


def weights(mesh, names, parents, joints):
    """(joint indices (n, 4), weights (n, 4)) for each vertex of a bare mesh."""
    import scipy.sparse as sp
    from scipy.sparse.linalg import factorized
    from scipy.spatial import cKDTree

    work = meshops.simplify(mesh, 24000)
    v = np.asarray(work.vertices)
    n = len(v)
    bones = bones_of(names, parents)
    dist = np.stack([_segment_distance(v, joints[a], joints[b]) for _, a, b in bones], 1)
    # The trunk is thick: its skin lies far from the spine, often nearer to the
    # top of a leg, which must not drag the belly along.
    four = "LeftFrontFoot" in names
    trunk = [names[m] in ("Hips", "Spine", "Chest") and names[b] in ("Spine", "Chest", "Neck") for m, _, b in bones]
    dist[:, trunk] *= 0.35 if four else 0.8
    near = dist.argmin(1)
    size = np.ptp(v, axis=0).max()
    e = np.asarray(work.edges_unique)
    length = np.linalg.norm(v[e[:, 0]] - v[e[:, 1]], axis=1)
    w = 1.0 / np.maximum(length, 1e-6 * size)
    lap = sp.coo_matrix((np.concatenate([w, w]), (np.concatenate([e[:, 0], e[:, 1]]), np.concatenate([e[:, 1], e[:, 0]]))), (n, n)).tocsr()
    deg = np.asarray(lap.sum(1)).ravel()
    mean_edge = max(length.mean(), 1e-9)
    heat = mean_edge / np.maximum(dist.min(1), 0.004 * size) ** 2 * 1.0
    solve = factorized((sp.diags(deg + heat + 1e-9) - lap).tocsc())
    per_joint = np.zeros((n, len(names)))
    for b, (mover, _, _) in enumerate(bones):
        src = (near == b) * heat
        if src.any():
            per_joint[:, mover] += solve(src)
    per_joint = np.maximum(per_joint, 0)
    d, idx = cKDTree(v).query(np.asarray(mesh.vertices), k=4, workers=-1)
    k = 1 / (d + 1e-9)
    full = (per_joint[idx] * k[..., None]).sum(1) / k.sum(1)[:, None]
    order = np.argsort(-full, 1)[:, :4]
    top = np.take_along_axis(full, order, 1)
    top[top < 0.02 * top[:, :1]] = 0
    total = top.sum(1, keepdims=True)
    bad = total[:, 0] <= 0
    top[bad, 0], total[bad] = 1, 1
    return order.astype(np.uint16), (top / total).astype(np.float32)


# ── Motion ────────────────────────────────────────────────
def rot(axis, deg):
    a = np.radians(deg)
    c, s = np.cos(a), np.sin(a)
    return {"x": np.array([[1, 0, 0], [0, c, -s], [0, s, c]]), "y": np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]),
            "z": np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])}[axis]


def turn(pitch=0, yaw=0, roll=0):
    """Pitch > 0 leans forward (+Z), yaw > 0 turns to the model's left, roll
    > 0 leans to its right."""
    return rot("y", yaw) @ rot("x", pitch) @ rot("z", roll)


def aim(side, forward=0, out=0):
    """A limb direction: hanging down, swung `out` sideways, then forward."""
    v = np.array([side * np.sin(np.radians(out)), -np.cos(np.radians(out)), 0.0])
    return rot("x", -forward) @ v


def between(a, b):
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    v, c = np.cross(a, b), float(a @ b)
    if c < -0.9999:
        w = np.cross(a, [1, 0, 0] if abs(a[0]) < 0.9 else [0, 1, 0])
        w /= np.linalg.norm(w)
        return 2 * np.outer(w, w) - np.eye(3)
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / (1 + c)


S = lambda t, f=1.0, p=0.0: np.sin(2 * np.pi * (f * t + p))  # noqa: E731


def ease(t, *keys):
    """Smooth steps through (time, value) keys."""
    ts, vs = zip(*keys)
    i = int(np.clip(np.searchsorted(ts, t) - 1, 0, len(ts) - 2))
    u = np.clip((t - ts[i]) / max(ts[i + 1] - ts[i], 1e-9), 0, 1)
    return vs[i] + (vs[i + 1] - vs[i]) * u * u * (3 - 2 * u)


def stand(**kw):
    """The neutral pose; clips change parts of it. Arms are (forward, out,
    elbow bend, forearm out), legs (forward, out, knee bend, foot pitch)."""
    p = {"hips": (0, 0, 0), "spine": (0, 0, 0), "chest": (0, 0, 0), "head": (0, 0, 0),
         "armL": (4, 9, 12, 0), "armR": (4, 9, 12, 0), "legL": (0, 3, 2, 0), "legR": (0, 3, 2, 0), "move": (0, 0, 0), "lift": 0.0}
    p.update(kw)
    return p


def _idle(t):
    b = S(t)
    return stand(chest=(1.5 * b, 0, 0), head=(-1.0 * b, 2 * S(t, 1, 0.2), 0), armL=(4 + b, 9 + b, 14, 0), armR=(4 + b, 9 + b, 14, 0), legL=(1, 4, 3, 0), legR=(1, 4, 3, 0))


def _gait(t, stride, knee, arm, elbow, lean, bounce=0.0, twist=6.0, lift=0.0):
    def leg(p):
        swing = S(t, 1, p)
        return (stride * swing + knee * 0.25 * max(0, S(t, 1, p + 0.25)), 2, 4 + knee * max(0.0, S(t, 1, p + 0.22)), 0)

    s = S(t)
    return stand(hips=(lean * 0.4, twist * s, 0), chest=(lean * 0.6, -twist * 1.8 * s, 0), head=(-lean * 0.6, twist * 0.8 * s, 0),
                 legL=leg(0), legR=leg(0.5), armL=(-arm * s, 8, elbow + arm * 0.3 * max(0, -s), 0), armR=(arm * s, 8, elbow + arm * 0.3 * max(0, s), 0),
                 lift=lift * max(0.0, abs(S(t, 1, 0.12)) - 0.5) + bounce * 0)


def _jump(t):
    crouch = ease(t, (0, 0), (0.25, 1), (0.38, 0), (0.68, 0), (0.8, 0.8), (1, 0))
    air = np.sin(np.pi * np.clip((t - 0.36) / 0.34, 0, 1))
    arms = ease(t, (0, 0), (0.25, -45), (0.42, 150), (0.7, 60), (1, 0))
    leg = (42 * crouch - 8 * air, 4, 84 * crouch + 22 * air, 0)
    return stand(hips=(18 * crouch, 0, 0), chest=(14 * crouch, 0, 0), legL=leg, legR=leg, armL=(arms, 12, 20, 0), armR=(arms, 12, 20, 0), lift=0.28 * air)


def _wave(t):
    up = ease(t, (0, 0), (0.18, 1), (0.82, 1), (1, 0))
    return stand(chest=(0, 0, 3 * up), head=(0, -6 * up, 4 * up),
                 armR=(4 + 10 * up, 9 + 96 * up, 12, up * (62 + 24 * S(t, 4))), armL=(4, 9, 12, 0))


def _clap(t):
    c = 0.5 + 0.5 * S(t, 4)
    arm = (48, 14 + 20 * c, 62, -(26 - 10 * c))
    return stand(armL=arm, armR=arm, head=(4, 0, 3 * S(t)), chest=(2 * S(t, 2), 0, 0))


def _cheer(t):
    b = abs(S(t, 2))
    arm = (150 + 14 * b, 24, 24 * (1 - b), 0)
    leg = (14 * (1 - b), 7, 28 * (1 - b), 0)
    return stand(armL=arm, armR=arm, legL=leg, legR=leg, head=(-12, 0, 0), chest=(-5, 0, 0), lift=0.06 * max(0, b - 0.45))


def _bow(t):
    d = ease(t, (0, 0), (0.35, 1), (0.6, 1), (1, 0))
    return stand(hips=(34 * d, 0, 0), chest=(20 * d, 0, 0), head=(14 * d, 0, 0), legL=(34 * d * 0, 3, 2, 0), armL=(20 * d, 6, 8, 0), armR=(20 * d, 6, 8, 0))


def _punch(t):
    def one(p):
        return ease((t + p) % 1.0, (0, 0), (0.12, 1), (0.3, 0), (1, 0))

    r, q = one(0), one(0.5)
    guard = lambda k: (58 + 32 * k, 12 - 8 * k, 112 * (1 - k) + 4, -18 * (1 - k))  # noqa: E731
    return stand(hips=(4, -14 * r + 14 * q, 0), chest=(8, 22 * r - 26 * q, 0), head=(0, -6 * r + 8 * q, 0),
                 armR=guard(r), armL=guard(q), legL=(16, 7, 22, 0), legR=(-16, 7, 18, 0))


def _kick(t):
    k = ease(t, (0, 0), (0.2, -0.25), (0.42, 1), (0.55, 0.9), (1, 0))
    b = ease(t, (0, 0), (0.28, 1), (0.42, 0), (0.6, 0.6), (1, 0))
    return stand(hips=(-10 * max(k, 0), 0, 0), chest=(6 * k, 14 * k, 0), legR=(92 * k + 22 * b, 3, 72 * b, 0), legL=(4, 3, 10, 0),
                 armL=(40 * k, 26, 60, 0), armR=(-30 * k, 26, 50, 0))


def _dance(t):
    s, d = S(t, 2), S(t, 1)
    knee = 12 + 12 * abs(s)
    return stand(hips=(0, 10 * d, 7 * s), chest=(4, -16 * d, -8 * s), head=(0, 8 * d, 5 * s),
                 legL=(knee * 0.5, 9, knee, 0), legR=(knee * 0.5, 9, knee, 0),
                 armL=(52 + 34 * s, 28, 74, 0), armR=(52 - 34 * s, 28, 74, 0), move=(0.035 * d, 0, 0))


def _disco(t):
    up = 0.5 + 0.5 * S(t, 1)
    hit = 6 * abs(S(t, 4))
    return stand(hips=(0, 0, 8 * S(t, 2)), chest=(0, 16 * (up - 0.5), -6 * S(t, 2)), head=(0, 20 * (up - 0.5), 0),
                 armR=(20 * up, 20 + 122 * up, 8, 0), armL=(14, 26, 96, -40), legL=(10, 11, 12 + hit, 0), legR=(4, 11, 10 + hit, 0))


def _squat(t):
    d = 0.5 - 0.5 * np.cos(2 * np.pi * t)
    leg = (88 * d, 9, 102 * d + 2, 0)
    return stand(hips=(26 * d, 0, 0), chest=(8 * d, 0, 0), head=(-16 * d, 0, 0), legL=leg, legR=leg, armL=(84 * d, 9, 8, 0), armR=(84 * d, 9, 8, 0))


def _jack(t):
    o = 0.5 - 0.5 * np.cos(4 * np.pi * t)
    return stand(armL=(4, 12 + 150 * o, 8, 0), armR=(4, 12 + 150 * o, 8, 0), legL=(2, 3 + 21 * o, 6, 0), legR=(2, 3 + 21 * o, 6, 0), lift=0.05 * abs(S(t, 2)))


def _sit(t):
    b = S(t)
    leg = (88, 7, 90, 0)
    return stand(legL=leg, legR=leg, chest=(2 + b, 0, 0), head=(0, 4 * b, 0), armL=(34, 9, 46, 0), armR=(34, 9, 46, 0))


def _salute(t):
    u = ease(t, (0, 0), (0.22, 1), (0.8, 1), (1, 0))
    return stand(armR=(4 + 30 * u, 9 + 78 * u, 12 + 6 * u, 128 * u), armL=(0, 5, 4, 0), head=(-2 * u, 0, 0), chest=(-3 * u, 0, 0), legL=(0, 1, 0, 0), legR=(0, 1, 0, 0))


def _look(t):
    y = ease(t, (0, 0), (0.2, 55), (0.42, 55), (0.68, -55), (0.88, -55), (1, 0))
    return stand(head=(2, y * 0.75, 0), chest=(0, y * 0.35, 0), hips=(0, y * 0.12, 0))


def _shrug(t):
    u = ease(t, (0, 0), (0.25, 1), (0.65, 1), (1, 0))
    arm = (16 * u + 4, 9 + 20 * u, 12 + 66 * u, 42 * u)
    return stand(armL=arm, armR=arm, head=(4 * u, 0, 13 * u), chest=(-2 * u, 0, 0))


def _point(t):
    u = ease(t, (0, 0), (0.25, 1), (0.75, 1), (1, 0))
    return stand(armR=(4 + 84 * u, 8, 12 * (1 - u), 0), chest=(4 * u, 12 * u, 0), head=(0, -6 * u, 0), legL=(14 * u, 4, 12 * u + 2, 0), legR=(-10 * u, 4, 4, 0))


def _throw(t):
    a = ease(t, (0, 4), (0.35, -40), (0.55, 165), (0.68, 60), (1, 4))
    y = ease(t, (0, 0), (0.35, -30), (0.62, 28), (1, 0))
    return stand(chest=(ease(t, (0, 0), (0.35, -8), (0.65, 18), (1, 0)), y, 0), hips=(0, y * 0.5, 0), head=(0, -y * 0.8, 0),
                 armR=(a, 16, ease(t, (0, 12), (0.35, 90), (0.58, 10), (1, 12)), 0), armL=(ease(t, (0, 4), (0.35, 70), (0.65, -10), (1, 4)), 14, 24, 0),
                 legL=(ease(t, (0, 0), (0.4, 26), (1, 0)), 4, 10, 0), legR=(-8, 4, 8, 0))


def _stretch(t):
    u = ease(t, (0, 0), (0.3, 1), (0.7, 1), (1, 0))
    return stand(armL=(4 + 168 * u, 10, 12 * (1 - u), 0), armR=(4 + 168 * u, 10, 12 * (1 - u), 0), chest=(-9 * u, 0, 9 * u * S(t, 1.5)), head=(-14 * u, 0, 0))


def _zombie(t):
    g = _gait(t, 14, 16, 0, 0, 6, twist=8)
    g.update(armL=(80 + 6 * S(t, 1, 0.1), 7, 14, 0), armR=(74 + 6 * S(t, 1, 0.6), 7, 20, 0), head=(6, 10 * S(t), 13), chest=(12, -8 * S(t), 5 * S(t)))
    return g


def _victory(t):
    u = ease(t, (0, 0), (0.2, 1), (0.8, 1), (1, 0))
    p = 14 * S(t, 4) * u
    return stand(armR=(4 + 146 * u, 14, 12 + 32 * u + p, 0), armL=(14, 9 + 24 * u, 12 + 82 * u, -24 * u), chest=(-6 * u, 8 * u, 0), head=(-8 * u, 0, 0), legL=(4, 9, 6, 0), legR=(-4, 9, 6, 0))


def _spin(t):
    return stand(hips=(0, 360 * ease(t, (0, 0), (1, 1)), 0), armL=(6, 24 + 52 * np.sin(np.pi * t), 12, 0), armR=(6, 24 + 52 * np.sin(np.pi * t), 12, 0),
                 legR=(16 * np.sin(np.pi * t), 5, 46 * np.sin(np.pi * t), 0))


# id: (name ko, name en, seconds, loops, pose at 0..1)
CLIPS = {
    "idle": ("가만히 서기", "Idle", 3.0, True, _idle),
    "walk": ("걷기", "Walk", 1.1, True, lambda t: _gait(t, 25, 48, 24, 14, 3)),
    "run": ("달리기", "Run", 0.68, True, lambda t: _gait(t, 42, 92, 46, 82, 13, lift=0.05)),
    "march": ("행진", "March", 1.0, True, lambda t: _gait(t, 34, 84, 40, 16, 0, twist=2)),
    "sneak": ("살금살금 걷기", "Sneak", 1.8, True, lambda t: {**_gait(t, 24, 62, 12, 74, 30), "head": (-18, 8 * S(t), 0)}),
    "zombie": ("좀비 걸음", "Zombie walk", 1.9, True, _zombie),
    "jump": ("점프", "Jump", 1.3, False, _jump),
    "wave": ("손 흔들기", "Wave", 2.4, False, _wave),
    "clap": ("박수", "Clap", 1.6, True, _clap),
    "cheer": ("환호", "Cheer", 1.4, True, _cheer),
    "bow": ("인사", "Bow", 2.4, False, _bow),
    "punch": ("주먹 지르기", "Punch", 1.5, True, _punch),
    "kick": ("발차기", "Kick", 1.2, False, _kick),
    "dance": ("춤", "Dance", 1.6, True, _dance),
    "disco": ("디스코", "Disco", 1.8, True, _disco),
    "squat": ("스쿼트", "Squat", 2.0, True, _squat),
    "jumping-jack": ("팔 벌려 뛰기", "Jumping jack", 1.6, True, _jack),
    "sit": ("앉아 있기", "Sit", 3.0, True, _sit),
    "salute": ("경례", "Salute", 2.2, False, _salute),
    "look-around": ("둘러보기", "Look around", 3.4, True, _look),
    "shrug": ("어깨 으쓱", "Shrug", 1.8, False, _shrug),
    "point": ("가리키기", "Point", 2.0, False, _point),
    "throw": ("던지기", "Throw", 1.5, False, _throw),
    "stretch": ("기지개", "Stretch", 3.0, False, _stretch),
    "victory": ("승리", "Victory", 2.2, False, _victory),
    "spin": ("한 바퀴 돌기", "Spin", 1.4, False, _spin),
}


def _four(t, stride, knee, phases, nod=4.0, bounce=0.0, lean=0.0, tail=10.0):
    legs = {n: (stride * S(t, 1, p), knee * max(0.0, S(t, 1, p + 0.22))) for n, p in phases.items()}
    return {"legs": legs, "spine": (lean, 0, 0), "neck": (nod * S(t, 2), 0, 0), "tail": tail * S(t, 1), "lift": bounce * abs(S(t, 1))}


_WALK = {"LeftHind": 0.0, "LeftFront": 0.25, "RightHind": 0.5, "RightFront": 0.75}
_TROT = {"LeftHind": 0.0, "RightFront": 0.0, "RightHind": 0.5, "LeftFront": 0.5}
_STILL = {k: 0.0 for k in _WALK}
CLIPS4 = {
    "idle": ("가만히 서기", "Idle", 3.0, True, lambda t: {**_four(t, 0, 0, _STILL, 1.5, tail=7)}),
    "walk": ("걷기", "Walk", 1.3, True, lambda t: _four(t, 20, 34, _WALK)),
    "trot": ("속보", "Trot", 0.8, True, lambda t: _four(t, 28, 52, _TROT, 5, 0.03)),
    "gallop": ("질주", "Gallop", 0.55, True, lambda t: _four(t, 40, 62, {"LeftHind": 0.0, "RightHind": 0.1, "LeftFront": 0.45, "RightFront": 0.55}, 8, 0.07, 5 * S(t))),
    "nod": ("고개 끄덕이기", "Nod", 1.6, True, lambda t: {**_four(t, 0, 0, _STILL), "neck": (16 * S(t), 0, 0)}),
    "look-around": ("둘러보기", "Look around", 3.2, True, lambda t: {**_four(t, 0, 0, _STILL, 0), "neck": (0, 42 * S(t), 0)}),
    "wag": ("꼬리 흔들기", "Wag tail", 0.8, True, lambda t: {**_four(t, 0, 0, _STILL, 1), "tail": 38 * S(t, 2)}),
}


def clips_json():
    pick = lambda table: [{"id": k, "name": {"ko": v[0], "en": v[1]}, "seconds": v[2], "loop": v[3]} for k, v in table.items()]  # noqa: E731
    return {"biped": pick(CLIPS), "quadruped": pick(CLIPS4)}


def _pose_biped(p, names, joints, height):
    """(global rotation per joint, hips offset without ground contact)."""
    at = {n: i for i, n in enumerate(names)}
    g = np.tile(np.eye(3), (len(names), 1, 1))
    hips = turn(*p["hips"])
    spine = hips @ turn(*[x * 0.4 for x in p["chest"]]) @ turn(*p["spine"])
    chest = hips @ turn(*p["spine"]) @ turn(*p["chest"])
    head = chest @ turn(*p["head"])
    for n, m in (("Hips", hips), ("Spine", spine), ("Chest", chest), ("Neck", chest @ turn(*[x * 0.4 for x in p["head"]])), ("Head", head), ("HeadTop", head)):
        g[at[n]] = m
    for s, sign in SIDES:
        rest = lambda a, b: joints[at[s + b]] - joints[at[s + a]]  # noqa: E731, B023
        f, o, bend, fore = p[f"arm{s[0]}"]
        g[at[s + "Shoulder"]] = chest
        g[at[s + "UpperArm"]] = chest @ between(rest("UpperArm", "LowerArm"), aim(sign, f, o))
        lower = chest @ between(rest("LowerArm", "Hand"), aim(sign, f + bend, o + fore))
        g[at[s + "LowerArm"]] = g[at[s + "Hand"]] = g[at[s + "HandEnd"]] = lower
        f, o, bend, foot = p[f"leg{s[0]}"]
        # Legs hang from the hips' heading, not their lean.
        head_only = rot("y", p["hips"][1])
        g[at[s + "UpperLeg"]] = head_only @ between(rest("UpperLeg", "LowerLeg"), aim(sign, f, o))
        g[at[s + "LowerLeg"]] = head_only @ between(rest("LowerLeg", "Foot"), aim(sign, f - bend, o))
        g[at[s + "Foot"]] = g[at[s + "Toes"]] = head_only @ rot("x", foot + max(0.0, (bend - f) * 0.45))
    return g, np.array(p["move"]) * height


def _pose_quadruped(p, names, joints, height):
    at = {n: i for i, n in enumerate(names)}
    body = turn(*p["spine"])
    g = np.tile(body, (len(names), 1, 1))
    neck = body @ turn(*p["neck"])
    g[at["Neck"]], g[at["Head"]], g[at["HeadTop"]] = neck, neck, neck
    g[at["Tail"]] = g[at["TailEnd"]] = body @ rot("y", p["tail"])
    for leg, (swing, bend) in p["legs"].items():
        front = leg.endswith("Front")
        g[at[leg + "UpperLeg"]] = rot("x", -swing)
        g[at[leg + "LowerLeg"]] = g[at[leg + "Foot"]] = rot("x", -swing + (bend if not front else -bend) * (1 if not front else -1))
    return g, np.zeros(3)


def forward(g, parents, joints, root):
    pos = np.zeros_like(joints)
    for i, p in enumerate(parents):
        pos[i] = root if p < 0 else pos[p] + g[p] @ (joints[i] - joints[p])
    return pos


def quaternion(m):
    from scipy.spatial.transform import Rotation

    return Rotation.from_matrix(m).as_quat()


def animate(clip, kind, names, parents, joints, height, fps=30, speed=1.0):
    """{times, rotations (frames, joints, 4), hips (frames, 3)}."""
    table, pose = (CLIPS, _pose_biped) if kind == "biped" else (CLIPS4, _pose_quadruped)
    if clip not in table:
        raise ValueError(f"Unknown motion: {clip}")
    _, _, seconds, _, fn = table[clip]
    seconds = seconds / max(0.1, speed)
    n = max(8, int(round(seconds * fps))) + 1
    feet = [i for i, x in enumerate(names) if x.endswith(("Foot", "Toes"))]
    floor = joints[feet][:, 1]
    quats, roots = [], []
    for t in np.linspace(0, 1, n):
        p = fn(float(t))
        g, move = pose(p, names, joints, height)
        root = joints[0] + move
        pos = forward(g, parents, joints, root)
        # Whichever foot is lowest carries the body.
        root = root - [0, (pos[feet][:, 1] - floor).min(), 0] + [0, p["lift"] * height, 0]
        local = [g[i] if q < 0 else g[q].T @ g[i] for i, q in enumerate(parents)]
        quats.append(quaternion(np.array(local)))
        roots.append(root)
    quats = np.array(quats)
    for i in range(1, n):                                 # the short way round
        flip = (quats[i] * quats[i - 1]).sum(-1) < 0
        quats[i][flip] *= -1
    return {"id": clip, "times": np.linspace(0, seconds, n), "rotations": quats, "root": np.array(roots)}


# ── Writing the GLB ───────────────────────────────────────
def _read_glb(data):
    size = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20:20 + size])
    return doc, bytearray(data[20 + size + 8:])


def write(parts, names, parents, joints, skin, clips):
    """GLB bytes. skin: [(joints (n, 4), weights (n, 4))] per part, in the
    parts' own vertex order."""
    doc, blob = _read_glb(meshops.to_glb(parts))

    def view(arr, kind, comp, target=None, minmax=False):
        while len(blob) % 4:
            blob.append(0)
        raw = np.ascontiguousarray(arr).tobytes()
        doc["bufferViews"].append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(raw), **({"target": target} if target else {})})
        blob.extend(raw)
        acc = {"bufferView": len(doc["bufferViews"]) - 1, "componentType": comp, "count": len(arr), "type": kind}
        if minmax:
            flat = np.asarray(arr).reshape(len(arr), -1)
            acc["min"], acc["max"] = [float(x) for x in flat.min(0)], [float(x) for x in flat.max(0)]
        doc["accessors"].append(acc)
        return len(doc["accessors"]) - 1

    first = len(doc["nodes"])
    for i, (n, p) in enumerate(zip(names, parents)):
        at = joints[i] - (joints[p] if p >= 0 else 0)
        node = {"name": n, "translation": [float(x) for x in at]}
        kids = [first + k for k, q in enumerate(parents) if q == i]
        if kids:
            node["children"] = kids
        doc["nodes"].append(node)
    inverse = np.tile(np.eye(4, dtype=np.float32), (len(names), 1, 1))
    inverse[:, 3, :3] = -joints                            # column-major
    doc["skins"] = [{"joints": list(range(first, first + len(names))), "skeleton": first, "inverseBindMatrices": view(inverse.astype(np.float32), "MAT4", 5126)}]
    sets = list(skin)
    by_count = {}
    for i, part in enumerate(meshops.as_list(parts)):
        by_count.setdefault(len(part.vertices), []).append(i)
    used = set()
    for mi, m in enumerate(doc["meshes"]):
        for prim in m["primitives"]:
            count = doc["accessors"][prim["attributes"]["POSITION"]]["count"]
            pick = mi if mi < len(sets) and len(sets[mi][0]) == count and mi not in used else next(i for i in by_count[count] if i not in used)
            used.add(pick)
            j, w = sets[pick]
            prim["attributes"]["JOINTS_0"] = view(j.astype(np.uint16), "VEC4", 5123, 34962)
            prim["attributes"]["WEIGHTS_0"] = view(w.astype(np.float32), "VEC4", 5126, 34962)
    roots = doc["scenes"][doc.get("scene", 0)]["nodes"]
    for i, node in enumerate(doc["nodes"][:first]):
        if "mesh" in node:
            node["skin"] = 0
    roots.append(first)
    doc["animations"] = []
    for c in clips:
        time = view(c["times"].astype(np.float32), "SCALAR", 5126, minmax=True)
        samplers, channels = [], []
        for i in range(len(names)):
            q = c["rotations"][:, i].astype(np.float32)
            if np.allclose(q, q[0], atol=1e-6) and np.allclose(np.abs(q[0]), [0, 0, 0, 1], atol=1e-6):
                continue
            samplers.append({"input": time, "output": view(q, "VEC4", 5126), "interpolation": "LINEAR"})
            channels.append({"sampler": len(samplers) - 1, "target": {"node": first + i, "path": "rotation"}})
        samplers.append({"input": time, "output": view(c["root"].astype(np.float32), "VEC3", 5126), "interpolation": "LINEAR"})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": first, "path": "translation"}})
        doc["animations"].append({"name": c["id"], "samplers": samplers, "channels": channels})
    if not doc["animations"]:
        del doc["animations"]
    while len(blob) % 4:
        blob.append(0)
    doc["buffers"][0]["byteLength"] = len(blob)
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    return (struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob)) + struct.pack("<I4s", len(text), b"JSON") + text
            + struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob))


def rig(mesh, kind="biped", markers=None, clips=("idle",), speed=1.0, tick=None):
    """(GLB bytes, the markers used, number of joints)."""
    parts = meshops.as_list(mesh)
    bare = meshops.joined(mesh)
    markers = markers or guess(mesh, kind)
    names, parents, joints = complete(markers, kind, bare.bounds)
    if tick:
        tick(0.3)
    skin = []
    j, w = weights(bare, names, parents, joints)
    from scipy.spatial import cKDTree

    tree = cKDTree(np.asarray(bare.vertices))
    for p in parts:
        _, at = tree.query(np.asarray(p.vertices))
        skin.append((j[at], w[at]))
    if tick:
        tick(0.7)
    height = float(bare.extents[1])
    moves = [animate(c, kind, names, parents, joints, height, speed=speed) for c in clips]
    return write(parts, names, parents, joints, skin, moves), markers, len(names)
