//! What stands between a point and the sky: the solids of the building in a tree of boxes.
use crate::build;
use crate::mesh::*;
use crate::model::*;

struct Node {
    lo: V3,
    hi: V3,
    /// Triangles `from..to`, or the two nodes below.
    from: u32,
    to: u32,
    kids: Option<(u32, u32)>,
}

pub struct Shade {
    tris: Vec<([V3; 3], Id)>,
    nodes: Vec<Node>,
}

impl Shade {
    /// Everything that throws a shadow; glass of windows and what stands inside does not count.
    pub fn new(d: &Doc) -> Shade {
        let tris: Vec<([V3; 3], Id)> = build::all(d)
            .into_iter()
            .filter(|(i, _)| !matches!(d.elems[i].cat.as_str(), "window" | "door" | "room" | "area" | "note" | "asset" | "duct" | "pipe" | "tray" | "ceiling" | "rebar" | "fabric" | "conduit" | "inline" | "wire" | "mline" | "decal" | "skylight" | "parking" | "railing" | "foundation" | "strip" | "mat" | "joint"))
            .flat_map(|(i, m)| m.all().map(move |t| (*t, i)).collect::<Vec<_>>())
            .collect();
        let mut s = Shade { tris, nodes: vec![] };
        let n = s.tris.len();
        if n > 0 {
            s.split(0, n);
        }
        s
    }

    fn split(&mut self, from: usize, to: usize) -> u32 {
        let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
        for p in self.tris[from..to].iter().flat_map(|t| t.0.iter()) {
            for k in 0..3 {
                (lo[k], hi[k]) = (lo[k].min(p[k]), hi[k].max(p[k]));
            }
        }
        let me = self.nodes.len();
        self.nodes.push(Node { lo, hi, from: from as u32, to: to as u32, kids: None });
        if to - from > 6 {
            let k = (0..3).max_by(|a, b| (hi[*a] - lo[*a]).total_cmp(&(hi[*b] - lo[*b]))).unwrap();
            let mid = (from + to) / 2;
            let key = |t: &([V3; 3], Id)| t.0[0][k] + t.0[1][k] + t.0[2][k];
            self.tris[from..to].select_nth_unstable_by(mid - from, |a, b| key(a).total_cmp(&key(b)));
            let a = self.split(from, mid);
            let b = self.split(mid, to);
            self.nodes[me].kids = Some((a, b));
        }
        me as u32
    }

    /// Is something in the way from `p` towards `s`? `but` does not count.
    pub fn blocked(&self, p: V3, s: V3, but: Id) -> bool {
        if self.nodes.is_empty() {
            return false;
        }
        let turn = s.map(|v| 1.0 / if v.abs() < 1e-12 { 1e-12 } else { v });
        let mut left = [0u32; 64];
        let mut n = 1;
        while n > 0 {
            n -= 1;
            let b = &self.nodes[left[n] as usize];
            let (mut t0, mut t1) = (0.0_f64, f64::MAX);
            for k in 0..3 {
                let (x, y) = ((b.lo[k] - 1.0 - p[k]) * turn[k], (b.hi[k] + 1.0 - p[k]) * turn[k]);
                (t0, t1) = (t0.max(x.min(y)), t1.min(x.max(y)));
            }
            if t0 > t1 {
                continue;
            }
            match b.kids {
                Some((x, y)) => {
                    left[n] = x;
                    left[n + 1] = y;
                    n += 2;
                }
                None => {
                    if self.tris[b.from as usize..b.to as usize].iter().any(|(t, i)| *i != but && hit(t, p, s)) {
                        return true;
                    }
                }
            }
        }
        false
    }
}

fn hit(t: &[V3; 3], p: V3, s: V3) -> bool {
    let (e1, e2) = (sub(t[1], t[0]), sub(t[2], t[0]));
    let q = cross(s, e2);
    let det = dot(e1, q);
    if det.abs() < 1e-9 {
        return false;
    }
    let v = sub(p, t[0]);
    let a = dot(v, q) / det;
    let r = cross(v, e1);
    let b = dot(s, r) / det;
    a >= 0.0 && b >= 0.0 && a + b <= 1.0 && dot(e2, r) / det > 1.0
}
