//! Pictures of products: light is followed from the eye through the model until it meets a lamp.
//! One call gives one look at some rows of the picture, so that several workers share the work and
//! the picture grows clearer with every round.
use serde::Deserialize;

type V = [f32; 3];
const PI: f32 = std::f32::consts::PI;

fn add(a: V, b: V) -> V {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn mul(a: V, k: f32) -> V {
    [a[0] * k, a[1] * k, a[2] * k]
}
fn by(a: V, b: V) -> V {
    [a[0] * b[0], a[1] * b[1], a[2] * b[2]]
}
fn dot(a: V, b: V) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V, b: V) -> V {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn unit(a: V) -> V {
    let l = dot(a, a).sqrt();
    if l > 0.0 {
        mul(a, 1.0 / l)
    } else {
        [0.0, 0.0, 1.0]
    }
}
fn mix(a: V, b: V, t: f32) -> V {
    add(mul(a, 1.0 - t), mul(b, t))
}
/// Two directions square to `n` and to each other.
fn around(n: V) -> (V, V) {
    let s = if n[2] >= 0.0 { 1.0 } else { -1.0 };
    let a = -1.0 / (s + n[2]);
    let b = n[0] * n[1] * a;
    ([1.0 + s * n[0] * n[0] * a, s * b, -s * n[0]], [b, s + n[1] * n[1] * a, -n[1]])
}
fn linear(c: V) -> V {
    c.map(|v| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) })
}

/// Chance that is the same every time for the same pixel and round. The rounds of a pixel fill each
/// choice evenly (Sobol points in Owen's shuffled order), so noise goes away sooner than by dice.
struct Dice {
    seed: u32,
    round: u32,
    choice: u32,
}
fn stir(mut v: u32) -> u32 {
    v = (v ^ (v >> 16)).wrapping_mul(0x7feb_352d);
    v = (v ^ (v >> 15)).wrapping_mul(0x846c_a68b);
    v ^ (v >> 16)
}
/// Shuffles every branch of the binary places by those above it; `v` has its bits turned round.
fn shuffle(mut v: u32, seed: u32) -> u32 {
    v ^= v.wrapping_mul(0x3d20_adea);
    v = v.wrapping_add(seed);
    v = v.wrapping_mul((seed >> 16) | 1);
    v ^= v.wrapping_mul(0x0552_6c56);
    v ^ v.wrapping_mul(0x53a2_2864)
}
fn part(turned: u32) -> f32 {
    (turned.reverse_bits() >> 8) as f32 / (1u32 << 24) as f32
}
impl Dice {
    fn new(pixel: u32, round: u32) -> Self {
        Dice { seed: stir(pixel.wrapping_add(0x9E37_79B9)), round: round.reverse_bits(), choice: 0 }
    }
    fn place(&mut self) -> (u32, u32) {
        self.choice += 1;
        let seed = stir(self.seed ^ self.choice.wrapping_mul(0x9E37_79B9));
        (shuffle(self.round, seed), seed)
    }
    fn next(&mut self) -> f32 {
        let (turned, seed) = self.place();
        // The first Sobol direction is the number with its bits turned round.
        part(shuffle(turned.reverse_bits(), stir(seed ^ 1)))
    }
    fn two(&mut self) -> (f32, f32) {
        let (turned, seed) = self.place();
        let i = turned.reverse_bits();
        // The second direction, kept the other way round as well.
        let (mut y, mut d, mut k) = (0u32, 1u32, i);
        while k != 0 {
            if k & 1 != 0 {
                y ^= d;
            }
            k >>= 1;
            d ^= d << 1;
        }
        (part(shuffle(i, stir(seed ^ 1))), part(shuffle(y, stir(seed ^ 2))))
    }
}

#[derive(Deserialize, Clone, Copy)]
pub struct Stuff {
    /// How many triangles of the list are its own.
    pub count: usize,
    #[serde(default)]
    pub metal: f32,
    #[serde(default)]
    pub rough: f32,
    /// 0 lets nothing through, 1 is clear glass.
    #[serde(default)]
    pub clear: f32,
}
#[derive(Deserialize)]
pub struct Look {
    pub w: usize,
    pub h: usize,
    pub eye: V,
    pub x: V,
    pub y: V,
    /// From the picture towards the eye.
    pub z: V,
    /// Half the height of the picture at a distance of 1, or in millimetres when `flat`.
    pub half: f32,
    #[serde(default)]
    pub flat: bool,
    /// Where it is sharp, and how wide the lens is open.
    #[serde(default)]
    pub focus: f32,
    #[serde(default)]
    pub open: f32,
    pub stuff: Vec<Stuff>,
    /// Height of the floor.
    #[serde(default)]
    pub floor: Option<f32>,
    /// How much the floor mirrors.
    #[serde(default)]
    pub shine: f32,
    /// Colours of the backdrop above and below, 0 to 1 as they are seen.
    pub back: [V; 2],
    #[serde(default)]
    pub empty: bool,
    /// studio, day or soft.
    #[serde(default)]
    pub place: String,
    /// Where the lamp stands: around and up, in degrees.
    #[serde(default)]
    pub lamp: [f32; 2],
    /// Strength of the lamp and of all light.
    #[serde(default = "one")]
    pub power: f32,
    #[serde(default = "one")]
    pub light: f32,
}
fn one() -> f32 {
    1.0
}

struct Corner3 {
    a: V,
    e1: V,
    e2: V,
}
struct Skin {
    n: [V; 3],
    color: V,
    of: u32,
}
#[derive(Clone, Copy)]
struct Node {
    low: V,
    high: V,
    /// A leaf holds `n` triangles from `at`; others have their halves at `at` and `at + 1`.
    at: u32,
    n: u32,
}
struct Hit {
    t: f32,
    i: usize,
    u: f32,
    v: f32,
}

pub struct Render {
    look: Look,
    tris: Vec<Corner3>,
    skins: Vec<Skin>,
    nodes: Vec<Node>,
    /// Direction to the lamp, the cosine of its half width and what it sends.
    lamp: V,
    edge: f32,
    glow: V,
    /// What an empty floor receives.
    full: V,
    tiny: f32,
}

const NONE: V = [f32::INFINITY; 3];
fn widen(low: &mut V, high: &mut V, p: V) {
    for k in 0..3 {
        low[k] = low[k].min(p[k]);
        high[k] = high[k].max(p[k]);
    }
}
fn skin_area(low: V, high: V) -> f32 {
    let d = sub(high, low);
    if d[0] < 0.0 {
        0.0
    } else {
        d[0] * d[1] + d[1] * d[2] + d[2] * d[0]
    }
}

impl Render {
    /// 21 numbers for a triangle: three corners, their three normals and the colour.
    pub fn new(look: Look, n: &[f32]) -> Result<Self, String> {
        let many = look.stuff.iter().map(|s| s.count).sum::<usize>();
        if n.len() != many * 21 {
            return Err(format!("{} numbers for {many} triangles", n.len()));
        }
        if look.w * look.h == 0 || look.w * look.h > 64_000_000 {
            return Err("the size of the picture".into());
        }
        let (mut tris, mut skins, mut boxes) = (Vec::with_capacity(many), Vec::with_capacity(many), Vec::with_capacity(many));
        let (mut low, mut high) = (NONE, NONE.map(|v| -v));
        let mut of = 0;
        let mut left = look.stuff.first().map_or(0, |s| s.count);
        for c in n.chunks_exact(21) {
            while left == 0 {
                of += 1;
                left = look.stuff[of].count;
            }
            left -= 1;
            let p = |i: usize| [c[i], c[i + 1], c[i + 2]];
            let (a, b, d) = (p(0), p(3), p(6));
            let (e1, e2) = (sub(b, a), sub(d, a));
            if !c.iter().all(|v| v.is_finite()) || dot(cross(e1, e2), cross(e1, e2)) <= 0.0 {
                continue;
            }
            let (mut l, mut h) = (a, a);
            widen(&mut l, &mut h, b);
            widen(&mut l, &mut h, d);
            widen(&mut low, &mut high, l);
            widen(&mut low, &mut high, h);
            boxes.push((l, h));
            tris.push(Corner3 { a, e1, e2 });
            skins.push(Skin { n: [p(9), p(12), p(15)], color: linear(p(18)), of: of as u32 });
        }
        let far = sub(look.eye, if low[0].is_finite() { low } else { [0.0; 3] });
        let tiny = 1e-5 * (dot(far, far).sqrt() + 1.0);
        let mut order: Vec<u32> = (0..tris.len() as u32).collect();
        let mut nodes = vec![];
        if !tris.is_empty() {
            nodes.push(Node { low, high, at: 0, n: tris.len() as u32 });
            split(&mut nodes, 0, &mut order, &boxes, 0);
        }
        let mut old: Vec<Option<(Corner3, Skin)>> = tris.into_iter().zip(skins).map(Some).collect();
        let (tris, skins) = order.iter().map(|&i| old[i as usize].take().expect("each once")).unzip();
        let (turn, up) = (look.lamp[0].to_radians(), look.lamp[1].to_radians());
        let lamp = [turn.cos() * up.cos(), turn.sin() * up.cos(), up.sin()];
        // How wide the lamp looks and what falls on a face straight before it.
        let (wide, falls, tint): (f32, f32, V) = match look.place.as_str() {
            "day" => (1.5, 3.2, [1.0, 0.95, 0.86]),
            "soft" => (28.0, 1.0, [1.0; 3]),
            _ => (13.0, 2.3, [1.0, 0.985, 0.96]),
        };
        let edge = wide.to_radians().cos();
        let glow = mul(tint, falls * look.power / (PI * (1.0 - edge * edge)));
        let mut r = Render { look, tris, skins, nodes, lamp, edge, glow, full: [1.0; 3], tiny };
        // The light on an empty floor: the sky added up over the half sphere, and the lamp.
        let mut sum = [0.0; 3];
        for i in 0..64 {
            for j in 0..16 {
                let (f, u) = ((i as f32 + 0.5) / 64.0 * 2.0 * PI, (j as f32 + 0.5) / 16.0);
                let s = u.sqrt();
                sum = add(sum, r.sky([f.cos() * s, f.sin() * s, (1.0 - u).sqrt()]));
            }
        }
        r.full = add(mul(sum, PI / 1024.0), mul(tint, falls * r.look.power * lamp[2].max(0.0))).map(|v| v.max(1e-3));
        Ok(r)
    }
    /// The most triangles that are tried together.
    pub fn most(&self) -> usize {
        self.nodes.iter().map(|n| n.n as usize).max().unwrap_or(0)
    }
    pub fn size(&self) -> (usize, usize) {
        (self.look.w, self.look.h)
    }

    /// What comes from around, without the lamp.
    fn sky(&self, d: V) -> V {
        let up = d[2];
        match self.look.place.as_str() {
            "day" => {
                if up < 0.0 {
                    [0.32, 0.31, 0.29]
                } else {
                    mix([0.86, 0.93, 1.0], [0.24, 0.46, 0.95], up.powf(0.5))
                }
            }
            "soft" => [0.9; 3],
            _ => {
                // A dim room with lit panels: they draw the bright bands on shiny faces.
                let mut c = mul([1.0, 1.0, 1.03], 0.2 + 0.25 * (up * 0.5 + 0.5));
                let side = |a: V, half: f32, soft: f32| {
                    let k = dot(d, unit(a));
                    ((k - half) / soft).clamp(0.0, 1.0)
                };
                let f = d[1].atan2(d[0]) - self.look.lamp[0].to_radians();
                let turn = |deg: f32, wide: f32| {
                    let mut g = (f - deg.to_radians()).rem_euclid(2.0 * PI);
                    if g > PI {
                        g -= 2.0 * PI;
                    }
                    (1.0 - ((g.abs() - wide) / 0.06).max(0.0)).clamp(0.0, 1.0)
                };
                let tall = ((up + 0.05) / 0.06).clamp(0.0, 1.0) * ((0.86 - up) / 0.06).clamp(0.0, 1.0);
                let panels = 2.4 * turn(105.0, 0.22) + 1.7 * turn(-95.0, 0.3) + 1.1 * turn(180.0, 0.16);
                c = add(c, mul([1.0, 1.0, 1.0], panels * tall));
                add(c, mul([1.0; 3], 1.9 * side([0.0, 0.0, 1.0], 0.9, 0.02)))
            }
        }
    }

    fn meet(&self, o: V, d: V, far: f32) -> Option<Hit> {
        let mut best: Option<Hit> = None;
        let mut far = far;
        self.walk(o, d, &mut far, |i, t, u, v, far| {
            *far = t;
            best = Some(Hit { t, i, u, v });
            false
        });
        best
    }
    /// Every triangle on the way is told until `stop` says so.
    fn walk(&self, o: V, d: V, far: &mut f32, mut on: impl FnMut(usize, f32, f32, f32, &mut f32) -> bool) {
        if self.nodes.is_empty() {
            return;
        }
        let inv = d.map(|v| 1.0 / if v.abs() < 1e-12 { 1e-12f32.copysign(v) } else { v });
        let gate = |n: &Node, far: f32| {
            let (mut a, mut b) = (0.0f32, far);
            for k in 0..3 {
                let (p, q) = if inv[k] < 0.0 { (n.high[k], n.low[k]) } else { (n.low[k], n.high[k]) };
                let (p, q) = ((p - o[k]) * inv[k], (q - o[k]) * inv[k] * 1.000_001);
                a = if p > a { p } else { a };
                b = if q < b { q } else { b };
            }
            if a <= b {
                a
            } else {
                f32::INFINITY
            }
        };
        let mut heap = [(0u32, 0.0f32); 64];
        let mut top = 0;
        let first = gate(&self.nodes[0], *far);
        if first.is_finite() {
            heap[0] = (0, first);
            top = 1;
        }
        while top > 0 {
            top -= 1;
            let (at, t) = heap[top];
            if t > *far {
                continue;
            }
            let n = &self.nodes[at as usize];
            if n.n > 0 {
                for i in n.at as usize..(n.at + n.n) as usize {
                    let c = &self.tris[i];
                    let p = cross(d, c.e2);
                    let det = dot(c.e1, p);
                    if det == 0.0 {
                        continue;
                    }
                    let k = 1.0 / det;
                    let s = sub(o, c.a);
                    let u = dot(s, p) * k;
                    if !(-1e-6..=1.000_001).contains(&u) {
                        continue;
                    }
                    let q = cross(s, c.e1);
                    let v = dot(d, q) * k;
                    if v < -1e-6 || u + v > 1.000_001 {
                        continue;
                    }
                    let t = dot(c.e2, q) * k;
                    if t > 0.0 && t < *far && on(i, t, u, v, far) {
                        return;
                    }
                }
            } else {
                let (a, b) = (gate(&self.nodes[n.at as usize], *far), gate(&self.nodes[n.at as usize + 1], *far));
                let (near, late) = if a <= b { ((n.at, a), (n.at + 1, b)) } else { ((n.at + 1, b), (n.at, a)) };
                for x in [late, near] {
                    if x.1.is_finite() && top < 64 {
                        heap[top] = x;
                        top += 1;
                    }
                }
            }
        }
    }
    /// What is left of the light on its way to a lamp: glass lets some through.
    fn passes(&self, o: V, d: V) -> V {
        let mut left = [1.0; 3];
        let mut far = f32::INFINITY;
        self.walk(o, d, &mut far, |i, _, _, _, _| {
            let s = &self.skins[i];
            let clear = self.look.stuff[s.of as usize].clear;
            left = if clear > 0.0 { by(left, mul(s.color.map(f32::sqrt), clear * 0.95)) } else { [0.0; 3] };
            bright(left) < 1e-3
        });
        left
    }

    /// One look at the rows `from..to`: red, green, blue and how much the picture covers.
    pub fn rows(&self, from: usize, to: usize, round: u32) -> Vec<f32> {
        let l = &self.look;
        let to = to.min(l.h);
        let mut out = Vec::with_capacity(l.w * to.saturating_sub(from) * 4);
        for j in from..to {
            for i in 0..l.w {
                let mut dice = Dice::new((j * l.w + i) as u32, round);
                let (di, dj) = dice.two();
                let wide = l.w as f32 / l.h as f32;
                let a = ((i as f32 + di) / l.w as f32 * 2.0 - 1.0) * wide * l.half;
                let b = (1.0 - (j as f32 + dj) / l.h as f32 * 2.0) * l.half;
                let shift = add(mul(l.x, a), mul(l.y, b));
                let (mut o, mut d) = if l.flat { (add(l.eye, shift), mul(l.z, -1.0)) } else { (l.eye, unit(sub(shift, l.z))) };
                if l.open > 0.0 && !l.flat && l.focus > 0.0 {
                    let sharp = add(o, mul(d, l.focus / -dot(d, l.z)));
                    let (u, f) = dice.two();
                    let (r, f) = (u.sqrt() * l.open, f * 2.0 * PI);
                    o = add(o, add(mul(l.x, r * f.cos()), mul(l.y, r * f.sin())));
                    d = unit(sub(sharp, o));
                }
                let back = mix(linear(l.back[0]), linear(l.back[1]), (j as f32 + 0.5) / l.h as f32);
                out.extend(self.follow(o, d, back, &mut dice));
            }
        }
        out
    }

    fn follow(&self, mut o: V, mut d: V, back: V, dice: &mut Dice) -> [f32; 4] {
        let l = &self.look;
        let mut got = [0.0f32; 3];
        let mut keep = [1.0f32; 3];
        // How likely the last turn was, when the lamp was asked there too.
        let mut chance: Option<f32> = None;
        // Still the straight look of the eye, or the mirror of it in the floor.
        let mut first = true;
        let mut mirror = false;
        let mut shade = false;
        for turn in 0..10 {
            let hit = self.meet(o, d, f32::INFINITY);
            let floor = l.floor.filter(|z| d[2] < -1e-6 && o[2] > *z).map(|z| (z - o[2]) / d[2]).filter(|t| hit.as_ref().is_none_or(|h| *t < h.t));
            if floor.is_none() && hit.is_none() {
                if first || mirror {
                    if first && l.empty {
                        return [0.0; 4];
                    }
                    got = add(got, by(keep, if l.empty { [1.0; 3] } else { back }));
                    break;
                }
                let mut c = mul(self.sky(d), l.light);
                let k = dot(d, self.lamp);
                if k > self.edge {
                    let wide = 1.0 / (2.0 * PI * (1.0 - self.edge));
                    let share = match chance {
                        None => 1.0,
                        Some(p) if p < 0.0 => 0.0,
                        Some(p) => p / (p + wide),
                    };
                    c = add(c, mul(self.glow, share * l.light));
                }
                got = add(got, soften(by(keep, c), turn));
                break;
            }
            if let Some(t) = floor {
                let p = add(o, mul(d, t));
                let seen = first;
                first = false;
                shade |= seen && l.empty;
                if seen && !l.empty && l.shine > 0.0 {
                    let k = l.shine * (0.25 + 0.75 * (1.0 + d[2]).powi(3));
                    if dice.next() < k {
                        mirror = true;
                        chance = None;
                        o = [p[0], p[1], p[2] + self.tiny];
                        d = [d[0], d[1], -d[2]];
                        continue;
                    }
                }
                mirror = false;
                // Bright as the backdrop where nothing takes light away.
                let c = if shade && seen { [1.0; 3] } else { back };
                keep = by(keep, by(c, self.full.map(|v| PI / (v * l.light))));
                o = [p[0], p[1], p[2] + self.tiny];
                let up = [0.0, 0.0, 1.0];
                self.ask_lamp(o, up, dice, |w| ([w[2].max(0.0) / PI; 3], w[2].max(0.0) / PI), keep, turn, &mut got);
                d = cosine(up, dice);
                chance = Some(d[2] / PI);
                continue;
            }
            let h = hit.expect("one of the two");
            mirror = false;
            let c = &self.tris[h.i];
            let s = &self.skins[h.i];
            let stuff = &l.stuff[s.of as usize];
            let p = add(o, mul(d, h.t));
            let flat = unit(cross(c.e1, c.e2));
            let mut n = unit(add(add(mul(s.n[0], 1.0 - h.u - h.v), mul(s.n[1], h.u)), mul(s.n[2], h.v)));
            let v = mul(d, -1.0);
            let mut side = if dot(flat, n) < 0.0 { mul(flat, -1.0) } else { flat };
            let inside = dot(side, v) < 0.0;
            if inside {
                side = mul(side, -1.0);
                n = mul(n, -1.0);
            }
            // A bent normal must not look away from the eye.
            let nv = dot(n, v);
            if nv < 0.02 {
                n = unit(add(n, mul(v, 0.02 - nv)));
            }
            if stuff.clear > 0.0 && dice.next() < stuff.clear {
                first = false;
                let nv = dot(n, v).clamp(0.0, 1.0);
                let k: f32 = if inside { 1.5 } else { 1.0 / 1.5 };
                let deep = 1.0 - k * k * (1.0 - nv * nv);
                let mirrored = if deep <= 0.0 {
                    1.0
                } else {
                    let m = deep.sqrt();
                    let (i, t) = if inside { (1.5, 1.0) } else { (1.0, 1.5) };
                    let (a, b) = ((i * nv - t * m) / (i * nv + t * m), (t * nv - i * m) / (t * nv + i * m));
                    (a * a + b * b) / 2.0
                };
                if dice.next() < mirrored {
                    d = unit(sub(mul(n, 2.0 * nv), v));
                    o = add(p, mul(side, self.tiny));
                } else {
                    d = unit(add(mul(d, k), mul(n, k * nv - deep.sqrt())));
                    o = sub(p, mul(side, self.tiny));
                    keep = by(keep, s.color.map(f32::sqrt));
                }
                // The lamp was already asked through the glass.
                chance = chance.map(|_| -1.0);
                continue;
            }
            first = false;
            let m = Finish { color: s.color, metal: stuff.metal, a: (stuff.rough * stuff.rough).clamp(0.0016, 1.0), n, v };
            o = add(p, mul(side, self.tiny));
            self.ask_lamp(o, side, dice, |w| m.sends(w), keep, turn, &mut got);
            let w = m.pick(dice);
            if dot(w, side) <= 0.0 {
                break;
            }
            let (f, q) = m.sends(w);
            if q <= 0.0 {
                break;
            }
            keep = by(keep, mul(f, 1.0 / q));
            d = w;
            chance = Some(q);
            if turn > 1 {
                let on = keep[0].max(keep[1]).max(keep[2]).min(0.9);
                if dice.next() >= on {
                    break;
                }
                keep = mul(keep, 1.0 / on);
            }
        }
        if shade {
            return [0.0, 0.0, 0.0, 1.0 - bright(got)];
        }
        [got[0], got[1], got[2], 1.0]
    }

    #[allow(clippy::too_many_arguments)]
    fn ask_lamp(&self, o: V, side: V, dice: &mut Dice, sends: impl Fn(V) -> (V, f32), keep: V, turn: usize, got: &mut V) {
        let (a, b) = around(self.lamp);
        let (u, f) = dice.two();
        let k = 1.0 - u * (1.0 - self.edge);
        let (s, f) = ((1.0 - k * k).max(0.0).sqrt(), f * 2.0 * PI);
        let w = add(mul(self.lamp, k), add(mul(a, s * f.cos()), mul(b, s * f.sin())));
        if dot(w, side) <= 0.0 || self.look.floor.is_some() && w[2] <= 0.0 {
            return;
        }
        let (f, q) = sends(w);
        if bright(f) <= 0.0 {
            return;
        }
        let left = self.passes(o, w);
        if bright(left) <= 0.0 {
            return;
        }
        let p = 1.0 / (2.0 * PI * (1.0 - self.edge));
        let c = by(by(keep, by(f, left)), mul(self.glow, self.look.light / (p + q)));
        *got = add(*got, soften(c, turn));
    }
}

fn bright(c: V) -> f32 {
    (c[0] + c[1] + c[2]) / 3.0
}
/// Rare very bright paths would stay as white specks.
fn soften(c: V, turn: usize) -> V {
    let most = if turn == 0 { 60.0 } else { 8.0 };
    let b = c[0].max(c[1]).max(c[2]);
    if !b.is_finite() {
        [0.0; 3]
    } else if b > most {
        mul(c, most / b)
    } else {
        c
    }
}
fn cosine(n: V, dice: &mut Dice) -> V {
    let (u, f) = dice.two();
    let f = f * 2.0 * PI;
    let (a, b) = around(n);
    let r = u.sqrt();
    unit(add(mul(n, (1.0 - u).sqrt()), add(mul(a, r * f.cos()), mul(b, r * f.sin()))))
}

/// A face as light finds it: colour below, a mirroring skin above; metal is all skin.
struct Finish {
    color: V,
    metal: f32,
    a: f32,
    n: V,
    v: V,
}
impl Finish {
    fn skin(&self, k: f32) -> V {
        let base = mix([0.04; 3], self.color, self.metal);
        let r = (1.0 - k).clamp(0.0, 1.0).powi(5);
        base.map(|b| b + (1.0 - b) * r)
    }
    fn share(&self) -> f32 {
        let f = bright(self.skin(dot(self.n, self.v)));
        if self.metal >= 1.0 {
            1.0
        } else {
            (f / (f + bright(self.color) * (1.0 - self.metal) + 1e-3)).clamp(0.15, 0.95)
        }
    }
    /// What goes on towards `w` (with the cosine), and how likely `pick` takes that way.
    fn sends(&self, w: V) -> (V, f32) {
        let (nl, nv) = (dot(self.n, w), dot(self.n, self.v).max(1e-4));
        if nl <= 0.0 {
            return ([0.0; 3], 0.0);
        }
        let h = unit(add(w, self.v));
        let (nh, vh) = (dot(self.n, h).clamp(0.0, 1.0), dot(self.v, h).clamp(0.0, 1.0));
        let a2 = self.a * self.a;
        // 1 - nh² loses all its places near a mirror: the cross product keeps them.
        let x = cross(self.n, h);
        let q = nh * nh * a2 + dot(x, x);
        let many = a2 / (PI * q * q).max(1e-20);
        let hide = |c: f32| 2.0 * c / (c + (a2 + (1.0 - a2) * c * c).sqrt());
        let (gl, gv) = (hide(nl), hide(nv));
        let f = self.skin(vh);
        let s = self.share();
        let gloss = mul(f, many * gl * gv / (4.0 * nv));
        let below = by(self.color, f.map(|v| (1.0 - v) * (1.0 - self.metal) * nl / PI));
        (add(gloss, below), s * many * gv / (4.0 * nv) + (1.0 - s) * nl / PI)
    }
    fn pick(&self, dice: &mut Dice) -> V {
        if dice.next() >= self.share() {
            return cosine(self.n, dice);
        }
        // Only the small mirrors the eye can see are picked.
        let (x, y) = around(self.n);
        let v = unit([self.a * dot(self.v, x), self.a * dot(self.v, y), dot(self.v, self.n)]);
        let (p, q) = around(v);
        let (u, f) = dice.two();
        let (r, f) = (u.sqrt(), f * 2.0 * PI);
        let (a, mut b) = (r * f.cos(), r * f.sin());
        let s = 0.5 * (1.0 + v[2]);
        b = (1.0 - s) * (1.0 - a * a).max(0.0).sqrt() + s * b;
        let h = add(add(mul(p, a), mul(q, b)), mul(v, (1.0 - a * a - b * b).max(0.0).sqrt()));
        let h = unit([self.a * h[0], self.a * h[1], h[2].max(1e-6)]);
        let h = add(add(mul(x, h[0]), mul(y, h[1])), mul(self.n, h[2]));
        unit(sub(mul(h, 2.0 * dot(self.v, h)), self.v))
    }
}

/// An empty box has no corners: it must not widen the other.
fn join(sum: &mut (usize, V, V), b: &(usize, V, V)) {
    if b.0 > 0 {
        sum.0 += b.0;
        widen(&mut sum.1, &mut sum.2, b.1);
        widen(&mut sum.1, &mut sum.2, b.2);
    }
}
/// Halves a box where the fewest triangles are met on average.
fn split(nodes: &mut Vec<Node>, at: usize, order: &mut [u32], boxes: &[(V, V)], depth: usize) {
    let Node { at: from, n, .. } = nodes[at];
    if n <= 2 || depth > 58 {
        return;
    }
    const MANY: usize = 16;
    let own = &mut order[from as usize..(from + n) as usize];
    let mid = |i: u32, k: usize| (boxes[i as usize].0[k] + boxes[i as usize].1[k]) * 0.5;
    let (mut low, mut high) = (NONE, NONE.map(|v| -v));
    for &i in own.iter() {
        widen(&mut low, &mut high, [mid(i, 0), mid(i, 1), mid(i, 2)]);
    }
    let mut best = (f32::INFINITY, 0, 0);
    for k in 0..3 {
        let wide = high[k] - low[k];
        if wide <= 0.0 {
            continue;
        }
        let mut bins = [(0usize, NONE, NONE.map(|v| -v)); MANY];
        for &i in own.iter() {
            let b = &mut bins[(((mid(i, k) - low[k]) / wide * MANY as f32) as usize).min(MANY - 1)];
            b.0 += 1;
            widen(&mut b.1, &mut b.2, boxes[i as usize].0);
            widen(&mut b.1, &mut b.2, boxes[i as usize].1);
        }
        let mut right = [0.0f32; MANY];
        let mut sum = (0usize, NONE, NONE.map(|v| -v));
        for i in (1..MANY).rev() {
            join(&mut sum, &bins[i]);
            right[i] = if sum.0 == 0 { f32::INFINITY } else { sum.0 as f32 * skin_area(sum.1, sum.2) };
        }
        let mut sum = (0usize, NONE, NONE.map(|v| -v));
        for i in 0..MANY - 1 {
            join(&mut sum, &bins[i]);
            if sum.0 > 0 {
                let cost = sum.0 as f32 * skin_area(sum.1, sum.2) + right[i + 1];
                if cost < best.0 {
                    best = (cost, k, i);
                }
            }
        }
    }
    let (cost, k, bin) = best;
    let node = nodes[at];
    if !cost.is_finite() || n <= 8 && cost >= n as f32 * skin_area(node.low, node.high) {
        return;
    }
    let wide = high[k] - low[k];
    let mut cut = 0;
    for i in 0..own.len() {
        if (((mid(own[i], k) - low[k]) / wide * MANY as f32) as usize).min(MANY - 1) <= bin {
            own.swap(i, cut);
            cut += 1;
        }
    }
    if cut == 0 || cut == own.len() {
        return;
    }
    let around = |l: &[u32]| {
        let (mut low, mut high) = (NONE, NONE.map(|v| -v));
        for &i in l {
            widen(&mut low, &mut high, boxes[i as usize].0);
            widen(&mut low, &mut high, boxes[i as usize].1);
        }
        (low, high)
    };
    let (a, b) = (around(&own[..cut]), around(&own[cut..]));
    let next = nodes.len();
    nodes.push(Node { low: a.0, high: a.1, at: from, n: cut as u32 });
    nodes.push(Node { low: b.0, high: b.1, at: from + cut as u32, n: n - cut as u32 });
    nodes[at].at = next as u32;
    nodes[at].n = 0;
    split(nodes, next, order, boxes, depth + 1);
    split(nodes, next + 1, order, boxes, depth + 1);
}

/// The question of a page: length of the settings (u32), the settings, then the numbers (f32).
pub fn read(b: &[u8]) -> Result<Render, String> {
    let short = || "the question is cut off".to_string();
    let len = u32::from_le_bytes(b.get(..4).ok_or_else(short)?.try_into().expect("four")) as usize;
    let look: Look = serde_json::from_slice(b.get(4..4usize.saturating_add(len)).ok_or_else(short)?).map_err(|e| e.to_string())?;
    let n: Vec<f32> = b[4 + len..].chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
    Render::new(look, &n)
}
