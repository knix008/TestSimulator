"""Cameras made exact: the network's cameras are a degree or two off, which
wipes out handles and spouts. Points seen in several pictures (SIFT) tie the
cameras together; bundle adjustment then moves cameras and points until every
point falls where it was seen.

Camera: x = R·X + t, pixel = f·x/z + centre, one focal length for all."""

import numpy as np


def rotation(v):
    """Rotation matrices from rotation vectors (N, 3)."""
    v = np.asarray(v, np.float64).reshape(-1, 3)
    a = np.linalg.norm(v, axis=1)
    s = np.where(a > 1e-9, np.sin(a) / np.maximum(a, 1e-9), 1.0)
    c = np.where(a > 1e-9, (1 - np.cos(a)) / np.maximum(a, 1e-9) ** 2, 0.5)
    k = skew(v)
    return np.eye(3) + s[:, None, None] * k + c[:, None, None] * (k @ k)


def skew(v):
    o = np.zeros(len(v))
    return np.stack([np.stack([o, -v[:, 2], v[:, 1]], 1), np.stack([v[:, 2], o, -v[:, 0]], 1), np.stack([-v[:, 1], v[:, 0], o], 1)], 1)


# ── Points seen in several pictures ───────────────────────
def features(frames, masks, only_object, count=4000):
    import cv2

    sift = cv2.SIFT_create(count, contrastThreshold=0.015)
    out = []
    for f, m in zip(frames, masks):
        where = None
        if only_object:
            where = (np.asarray(m) > 0.5).astype(np.uint8) * 255
        points, words = sift.detectAndCompute(cv2.cvtColor(f, cv2.COLOR_RGB2GRAY), where)
        words = np.zeros((0, 128), np.float32) if words is None else words
        words = np.sqrt(words / np.maximum(words.sum(1, keepdims=True), 1e-6)).astype(np.float32)
        out.append((np.array([p.pt for p in points], np.float64).reshape(-1, 2), words))
    return out


def neighbours(rot, each=6, widest=60.0):
    """Pairs of cameras that look the same way, more or less."""
    look = rot[:, 2]
    angle = np.degrees(np.arccos(np.clip(look @ look.T, -1, 1)))
    pairs = set()
    for i in range(len(rot)):
        for j in np.argsort(angle[i])[1:each + 1]:
            if angle[i, j] < widest:
                pairs.add((min(i, int(j)), max(i, int(j))))
    return sorted(pairs)


def matches(a, b, ratio=0.8):
    """Index pairs that fit both ways and lie on one two-view geometry."""
    import cv2

    if min(len(a[0]), len(b[0])) < 30:
        return np.zeros((0, 2), int)
    fwd = cv2.BFMatcher(cv2.NORM_L2).knnMatch(a[1], b[1], 2)
    back = cv2.BFMatcher(cv2.NORM_L2).match(b[1], a[1])
    home = {m.queryIdx: m.trainIdx for m in back}
    got = np.array([(m.queryIdx, m.trainIdx) for m, n in fwd if m.distance < ratio * n.distance and home.get(m.trainIdx) == m.queryIdx], int).reshape(-1, 2)
    if len(got) < 20:
        return got[:0]
    _, ok = cv2.findFundamentalMat(a[0][got[:, 0]], b[0][got[:, 1]], cv2.USAC_MAGSAC, 1.5, 0.999, 5000)
    if ok is None or ok.sum() < 20:
        return got[:0]
    return got[ok.ravel() > 0]


def tracks(found, pairs, links):
    """Observations (camera, point, x, y): matches chained over the pictures.
    A chain that meets one picture twice is wrong and left out."""
    start = np.cumsum([0] + [len(f[0]) for f in found])
    parent = np.arange(start[-1])

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for (i, j), link in zip(pairs, links):
        for p, q in link:
            a, b = root(start[i] + p), root(start[j] + q)
            if a != b:
                parent[a] = b
    groups = {}
    for (i, j), link in zip(pairs, links):
        for node in np.concatenate([start[i] + link[:, 0], start[j] + link[:, 1]]):
            groups.setdefault(root(node), set()).add(int(node))
    cam, pt, xy = [], [], []
    n = 0
    for nodes in groups.values():
        cams = [int(np.searchsorted(start, k, "right") - 1) for k in nodes]
        if len(cams) < 2 or len(set(cams)) != len(cams):
            continue
        for c, k in zip(cams, nodes):
            cam.append(c)
            pt.append(n)
            xy.append(found[c][0][k - start[c]])
        n += 1
    return np.array(cam, int), np.array(pt, int), np.array(xy, np.float64).reshape(-1, 2), n


def strongest(cam, pt, xy, n, cameras, most=150):
    """Enough observations for exact cameras, not all: the longest chains
    until every camera has `most` of them."""
    length = np.bincount(pt, minlength=n)
    order = np.lexsort((np.random.default_rng(0).random(n), -length))
    by_point = np.argsort(pt, kind="stable")
    first = np.concatenate([[0], np.cumsum(length)])
    held, keep = np.zeros(cameras, int), np.zeros(n, bool)
    for p in order:
        mine = cam[by_point[first[p]:first[p + 1]]]
        if (held[mine] < most).any():
            keep[p] = True
            held[mine] += 1
    ok = keep[pt]
    ids, sub = np.unique(pt[ok], return_inverse=True)
    return cam[ok], sub, xy[ok], len(ids)


# ── Adjustment ────────────────────────────────────────────
def triangulate(rot, t, f, centre, cam, pt, xy, n):
    """The points nearest to all their viewing rays."""
    d = np.concatenate([(xy - centre) / f, np.ones((len(xy), 1))], 1)
    d = np.einsum("nji,nj->ni", rot[cam], d)
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    eye = -np.einsum("nji,nj->ni", rot, t)[cam]
    m = np.eye(3) - d[:, :, None] * d[:, None, :]
    a, b = np.zeros((n, 3, 3)), np.zeros((n, 3))
    np.add.at(a, pt, m)
    np.add.at(b, pt, np.einsum("nij,nj->ni", m, eye))
    return np.linalg.solve(a + np.eye(3) * 1e-9, b[..., None])[..., 0]


def errors(rot, t, f, centre, points, cam, pt, xy):
    x = np.einsum("nij,nj->ni", rot[cam], points[pt]) + t[cam]
    z = np.where(x[:, 2] > 1e-6, x[:, 2], 1e-6)
    return f * x[:, :2] / z[:, None] + centre - xy, x, z


def adjust(rot, t, f, centre, points, cam, pt, xy, soft, rounds=20):
    """Levenberg–Marquardt with the points eliminated (Schur). `soft`: errors
    beyond this many pixels count less and less (Huber)."""
    n, m = len(rot), len(points)
    damp = 1e-3

    def cost(r):
        e = np.linalg.norm(r, axis=1)
        return np.where(e < soft, e * e, 2 * soft * e - soft * soft).sum()

    r, x, z = errors(rot, t, f, centre, points, cam, pt, xy)
    now = cost(r)
    for _ in range(rounds):
        w = np.minimum(1.0, soft / np.maximum(np.linalg.norm(r, axis=1), 1e-9))
        dx = np.zeros((len(cam), 2, 3))                  # pixel by camera-space point
        dx[:, 0, 0] = dx[:, 1, 1] = f / z
        dx[:, 0, 2], dx[:, 1, 2] = -f * x[:, 0] / z ** 2, -f * x[:, 1] / z ** 2
        jc = np.concatenate([-dx @ skew(x - t[cam]), dx], 2)     # turn (left), shift
        jf = (x[:, :2] / z[:, None])[..., None] * f               # log focal
        jp = dx @ rot[cam]
        size = 6 * n + 1
        h, g = np.zeros((size, size)), np.zeros(size)
        blocks = np.zeros((n, 6, 6))
        np.add.at(blocks, cam, np.einsum("nki,nkj,n->nij", jc, jc, w))
        for i in range(n):
            h[6 * i:6 * i + 6, 6 * i:6 * i + 6] = blocks[i]
        gc, side = np.zeros((n, 6)), np.zeros((n, 6))
        np.add.at(gc, cam, np.einsum("nki,nk,n->ni", jc, r, w))
        np.add.at(side, cam, np.einsum("nki,nkj,n->ni", jc, jf, w))
        g[:-1], h[:-1, -1], h[-1, :-1] = gc.ravel(), side.ravel(), side.ravel()
        h[-1, -1], g[-1] = np.einsum("nki,nki,n->", jf, jf, w), np.einsum("nki,nk,n->", jf, r, w)
        v, gp = np.zeros((m, 3, 3)), np.zeros((m, 3))
        np.add.at(v, pt, np.einsum("nki,nkj,n->nij", jp, jp, w))
        np.add.at(gp, pt, np.einsum("nki,nk,n->ni", jp, r, w))
        # Camera × point couplings, each point's as one tall matrix.
        full = np.zeros((m, size, 3), np.float32) if m * size < 4_000_000 else None
        cross = np.einsum("nki,nkj,n->nij", jc, jp, w)
        focal = np.zeros((m, 3))
        np.add.at(focal, pt, np.einsum("nki,nkj,n->nj", jf, jp, w))
        better = False
        for _try in range(6):
            vi = np.linalg.inv(v + np.eye(3) * (damp * np.einsum("nii->n", v)[:, None, None] / 3 + 1e-9))
            a, b = h.copy(), g.copy()
            step = 4_000_000 // size + 1 if full is None else m
            for lo in range(0, m, step):
                here = (pt >= lo) & (pt < lo + step)
                c = np.zeros((min(step, m - lo), size, 3))
                rows = cam[here][:, None] * 6 + np.arange(6)
                c[(pt[here] - lo)[:, None], rows] = cross[here]
                c[:, -1] = focal[lo:lo + step]
                cv = c @ vi[lo:lo + step]
                a -= np.tensordot(cv, c, ([0, 2], [0, 2]))
                b -= np.einsum("mij,mj->i", cv, gp[lo:lo + step])
            a[np.diag_indices(size)] += damp * np.diag(h) + 1e-6
            a[:6] = a[:, :6] = 0                         # the first camera stays
            a[np.arange(6), np.arange(6)] = 1
            b[:6] = 0
            try:
                dc = -np.linalg.solve(a, b)
            except np.linalg.LinAlgError:
                damp *= 10
                continue
            back = np.einsum("nij,ni->nj", cross, dc[:-1].reshape(n, 6)[cam])
            rhs = gp + focal * dc[-1]
            np.add.at(rhs, pt, back)
            new_points = points - np.einsum("mij,mj->mi", vi, rhs)
            turn = dc[:-1].reshape(n, 6)
            new_rot = rotation(turn[:, :3]) @ rot
            new_t, new_f = t + turn[:, 3:], f * float(np.exp(np.clip(dc[-1], -0.2, 0.2)))
            r2, x2, z2 = errors(new_rot, new_t, new_f, centre, new_points, cam, pt, xy)
            then = cost(r2)
            if np.isfinite(then) and then < now:
                gain = (now - then) / max(now, 1e-9)
                rot, t, f, points, r, x, z, now, better = new_rot, new_t, new_f, new_points, r2, x2, z2, then, True
                damp = max(damp / 5, 1e-8)
                break
            damp *= 5
        if not better or gain < 1e-5:
            break
    return rot, t, f, points


def refine(frames, masks, ext, k, only_object=False, log=lambda s: None):
    """(ext (N, 3, 4), k (N, 3, 3), used (N,) bool) with the cameras made
    exact, or None when the pictures do not share enough points. Cameras too
    few points hold on to come back with used = False."""
    ext = np.asarray(ext, np.float64)[:, :3]
    k = np.asarray(k, np.float64)
    n = len(ext)
    h, w = frames[0].shape[:2]
    centre = np.array([w / 2, h / 2])
    rot, t = ext[:, :, :3].copy(), ext[:, :, 3].copy()
    u, _, vt = np.linalg.svd(rot)
    rot = u @ vt
    unit = max(1e-9, float(np.linalg.norm(-np.einsum("nji,nj->ni", rot, t) + rot[0].T @ t[0], axis=1).max()))
    t /= unit
    f = float(np.median((k[:, 0, 0] + k[:, 1, 1]) / 2))
    found = features(frames, masks, only_object)
    pairs = neighbours(rot)
    links = [matches(found[i], found[j]) for i, j in pairs]
    cam, pt, xy, m = tracks(found, pairs, links)
    if m < 50:
        log(f"cameras: only {m} common points; kept as estimated")
        return None
    cam, pt, xy, m = strongest(cam, pt, xy, m, n)
    f0 = f
    for near, soft in ((0.08, 8.0), (0.04, 4.0), (0.012, 2.0), (0.004, 1.0), (0.003, 1.0)):
        points = triangulate(rot, t, f, centre, cam, pt, xy, m)
        r, x, _ = errors(rot, t, f, centre, points, cam, pt, xy)
        e = np.linalg.norm(r, axis=1)
        ok = (e < near * w) & (x[:, 2] > 1e-3)
        ok &= np.bincount(pt[ok], minlength=m)[pt] >= 2
        if ok.sum() < 100:
            log("cameras: the common points do not agree; kept as estimated")
            return None
        ids, sub = np.unique(pt[ok], return_inverse=True)
        rot, t, f, _ = adjust(rot, t, f, centre, points[ids], cam[ok], sub, xy[ok], soft)
    points = triangulate(rot, t, f, centre, cam, pt, xy, m)
    r, x, _ = errors(rot, t, f, centre, points, cam, pt, xy)
    e = np.linalg.norm(r, axis=1)
    ok = (e < 0.003 * w) & (x[:, 2] > 1e-3)
    ok &= np.bincount(pt[ok], minlength=m)[pt] >= 2
    held = np.bincount(cam[ok], minlength=n)
    used = held >= 25
    middle = float(np.median(e[ok])) if ok.any() else np.inf
    if used.mean() < 0.7 or middle > 1.5 or not 0.6 < f / f0 < 1.7:
        log(f"cameras: {int(used.sum())} of {n} could be tied together; kept as estimated")
        return None
    log(f"cameras: {int(ok.sum())} sightings of {len(np.unique(pt[ok]))} common points, {middle:.2f} px off; {int(used.sum())} of {n} pictures used")
    out = np.zeros((n, 3, 3))
    out[:, 0, 0] = out[:, 1, 1] = f
    out[:, 0, 2], out[:, 1, 2], out[:, 2, 2] = centre[0], centre[1], 1
    return np.concatenate([rot, (t * unit)[..., None]], 2), out, used
