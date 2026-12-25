//! Members against their strength: concrete after KDS 14 20 (strain compatibility), steel after
//! KDS 14 31 (yielding, buckling, turning over, both together), wood by its reduced stresses.
use crate::structure::*;
use std::collections::HashMap;
use std::f64::consts::PI;

/// Forces in a cut: push (positive), shears along y and z, twist, moments about y and z. N, N mm
pub type Cut = [f64; 6];

/// Use of a member: 1 is all of its strength.
#[derive(Clone, Copy, Debug, Default)]
pub struct Use {
    pub ratio: f64,
    pub by: &'static str,
    /// Steel bars it needs, mm²: along it, and ties for each mm of length (mm²/mm)
    pub steel: f64,
    pub ties: f64,
}
impl Use {
    pub fn worst(&mut self, o: Use) -> bool {
        self.steel = self.steel.max(o.steel);
        self.ties = self.ties.max(o.ties);
        let more = o.ratio > self.ratio;
        if more {
            (self.ratio, self.by) = (o.ratio, o.by);
        }
        more
    }
    fn at_least(mut self, ratio: f64, by: &'static str) -> Use {
        if ratio > self.ratio {
            (self.ratio, self.by) = (ratio, by);
        }
        self
    }
}

// ───────────── concrete

const CRUSH: f64 = 0.0033;
/// Depth of the even stress block, KDS 14 20 20 for fc up to 40, falling after it.
fn block(fc: f64) -> f64 {
    if fc <= 40. { 0.8 } else { (0.8 - (fc - 40.) * 0.002).max(0.7) }
}
/// The most bars a section may have and still give way slowly (0.005 of strain).
pub fn most(fc: f64, fy: f64) -> f64 {
    0.85 * block(fc) * fc / fy * CRUSH / (CRUSH + 0.005)
}
/// Bars for a moment on a width of 1 mm (N mm/mm), mm²/mm; none if the section is too shallow.
pub fn bend(m: f64, depth: f64, fc: f64, fy: f64) -> Option<f64> {
    let k = 2. * m / (0.85 * 0.85 * fc * depth * depth);
    let rho = if k < 1. { 0.85 * fc / fy * (1. - (1. - k).sqrt()) } else { return None };
    (rho <= most(fc, fy)).then_some(rho * depth)
}
/// What the section can bear with the most bars, N mm/mm.
pub fn bend_most(depth: f64, fc: f64, fy: f64) -> f64 {
    let r = most(fc, fy);
    0.85 * r * depth * depth * fy * (1. - 0.59 * r * fy / fc)
}

pub fn beam(s: &Section, c: &Cut, b: &Basis) -> Use {
    let (w, d) = (s.w, (s.h - 65.).max(s.h * 0.8));
    let m = c[4].abs();
    let mut u = Use { ratio: m / (bend_most(d, b.fc, b.fy) * w), by: "bend", ..Default::default() };
    u.steel = (bend(m / w, d, b.fc, b.fy).unwrap_or(most(b.fc, b.fy) * d) * w).max(if m > 0. { (1.4 / b.fy).max(0.25 * b.fc.sqrt() / b.fy) * w * d } else { 0. }.min(1.33 * m / (0.85 * b.fy * 0.9 * d)));
    let v = c[2].abs();
    let own = b.fc.sqrt() / 6. * w * d;
    u.ties = ((v / 0.75 - own).max(0.) / (b.fy.min(500.) * d)).max(if v > 0.375 * own { 0.35 * w / b.fy.min(500.) } else { 0. });
    u.at_least(v / (0.75 * (own + 0.2 * (1. - b.fc / 250.) * b.fc * w * d)), "shear")
}

/// Push against moment for a section with bars: (push, moment) with their reduction, rising in moment
/// and push from pure pull to pure push.
type Curve = Vec<(f64, f64)>;
const SHARES: [f64; 7] = [0.01, 0.015, 0.02, 0.03, 0.04, 0.06, 0.08];
const WALL: [f64; 6] = [0.0025, 0.005, 0.01, 0.015, 0.02, 0.03];

/// `bars`: (distance from the pressed face, share of all bars)
fn curve(w: f64, h: f64, all: f64, bars: &[(f64, f64)], b: &Basis) -> Curve {
    let (beta, yield_at) = (block(b.fc), b.fy / 200_000.);
    let mut out: Curve = vec![(-0.85 * all * b.fy, 0.)];
    for i in 1..=48 {
        let c = h * (i as f64 / 24.).powf(1.5).max(0.02);
        let a = (beta * c).min(h);
        let (mut n, mut m) = (0.85 * b.fc * a * w, 0.85 * b.fc * a * w * (h / 2. - a / 2.));
        let mut far = 0_f64;
        for (y, share) in bars {
            let e = CRUSH * (c - y) / c;
            far = far.max(-e);
            let f = (e * 200_000.).clamp(-b.fy, b.fy) - if *y < a { 0.85 * b.fc } else { 0. };
            n += f * share * all;
            m += f * share * all * (h / 2. - y);
        }
        let phi = 0.65 + 0.2 * ((far - yield_at) / (0.005_f64.max(2.5 * yield_at) - yield_at)).clamp(0., 1.);
        out.push((phi * n, phi * m));
    }
    let most = 0.8 * 0.65 * (0.85 * b.fc * (w * h - all) + b.fy * all);
    out.sort_by(|x, y| x.0.total_cmp(&y.0));
    let m = most_at(&out, most);
    out.retain(|p| p.0 < most);
    out.push((most, m));
    out.push((most, 0.));
    out
}
fn most_at(c: &Curve, n: f64) -> f64 {
    match c.iter().position(|p| p.0 >= n) {
        Some(0) => 0.,
        None => 0.,
        Some(i) => { let (p, q) = (c[i - 1], c[i]); p.1 + (q.1 - p.1) * (n - p.0) / (q.0 - p.0).max(1e-9) }
    }
}
/// How far out a point lies: 1 where the ray from the origin through it meets the curve.
fn along(c: &Curve, n: f64, m: f64) -> f64 {
    let (lo, hi) = (c[0].0, c[c.len() - 1].0);
    let push = if n >= 0. { n / hi } else { n / lo };
    if m.abs() < 1. {
        return push;
    }
    let side = |p: (f64, f64)| n * p.1 - m * p.0;
    for w in c.windows(2) {
        let (a, b) = (side(w[0]), side(w[1]));
        if (a <= 0.) != (b <= 0.) {
            let x = w[0].1 + (w[1].1 - w[0].1) * a / (a - b);
            if x > 0. {
                return m / x;
            }
        }
    }
    push.max(99.)
}

/// The first of rising shares of bars that is enough, or the last.
fn least(n: usize, test: &mut impl FnMut(usize) -> f64) -> usize {
    let (mut a, mut z) = (0, n - 1);
    while a < z {
        let i = (a + z) / 2;
        if test(i) <= 1. { z = i } else { a = i + 1 }
    }
    a
}

/// Curves of the sections seen so far.
#[derive(Default)]
pub struct Curves {
    known: HashMap<(i64, i64, usize, bool), Curve>,
}
impl Curves {
    fn get(&mut self, w: f64, h: f64, i: usize, wall: bool, b: &Basis) -> &Curve {
        self.known.entry((w as i64, h as i64, i, wall)).or_insert_with(|| {
            if wall {
                let bars: Vec<(f64, f64)> = (0..20).map(|k| ((k as f64 + 0.5) / 20. * h, 0.05)).collect();
                curve(w, h, WALL[i] * w * h, &bars, b)
            } else {
                // Twelve bars round the edge.
                let c = 60_f64.min(h * 0.2);
                let at = |k: f64| c + (h - 2. * c) * k;
                curve(w, h, SHARES[i] * w * h, &[(at(0.), 4. / 12.), (at(1. / 3.), 2. / 12.), (at(2. / 3.), 2. / 12.), (at(1.), 4. / 12.)], b)
            }
        })
    }

    pub fn column(&mut self, s: &Section, c: &Cut, l: f64, b: &Basis) -> Use {
        // A round one as a square of the same area.
        let (w, h) = if s.shape == Shape::Round { (s.w * 0.886, s.w * 0.886) } else { (s.w, s.h) };
        let n = c[0];
        // It bends out between its ends (KDS 14 20 20): more moment, and a least one.
        let grow = |i: f64, side: f64, m: f64| { let pc = PI * PI * 0.4 * s.e * i / (l * l); let k = if n > 0. { 1. / (1. - n / (0.75 * pc)).max(0.05) } else { 1. }; let least = n.max(0.) * (15. + 0.03 * side); (m.abs() * if l / (0.3 * side) > 22. { k } else { 1. }).max(if m.abs() > 1. { least } else { 0. }) };
        let (my, mz) = (grow(s.iy, h, c[4]), grow(s.iz, w, c[5]));
        let mut test = |i: usize| {
            let (y, push) = { let k = self.get(w, h, i, false, b); (along(k, n, my), along(k, n, 0.)) };
            let z = along(self.get(h, w, i, false, b), n, mz);
            // Both ways together: the load contour, on what the push has not used.
            y.max(z).max(((y - push).max(0.).powf(1.15) + (z - push).max(0.).powf(1.15)).powf(1. / 1.15) + push)
        };
        let ratio = test(4);
        let share = SHARES[least(SHARES.len(), &mut test)];
        let mut u = Use { ratio, by: if n > 0. && my.max(mz) < n * 20. { "axial" } else { "combined" }, steel: share * w * h, ties: 0. };
        for (v, w, h) in [(c[2].abs(), w, h), (c[1].abs(), h, w)] {
            let d = h * 0.85;
            let own = (b.fc.sqrt() / 6. * (1. + n / (14. * w * h)).clamp(0., 2.)) * w * d;
            u.ties = u.ties.max((v / 0.75 - own).max(0.) / (b.fy.min(500.) * d));
            u = u.at_least(v / (0.75 * (own + 0.2 * (1. - b.fc / 250.) * b.fc * w * d)), "shear");
        }
        u
    }

    /// A stretch of wall: push, shear in its plane (`c[2]`) and moment (`c[4]`).
    pub fn wall(&mut self, mat: Mat, t: f64, len: f64, height: f64, c: &Cut, b: &Basis) -> Use {
        let n = c[0];
        if mat == Mat::Wood {
            // Studs of 38 mm every 400 mm; they do not bend out along the boards,
            // which are nailed to both sides and take 14 N for each mm of the wall.
            let area = len * t * 38. / 400.;
            let e = PI * PI * 6000. / 12. / (height / t).powi(2);
            let (fc, cc) = (17., 0.8);
            let k = (1. + e / fc) / 2. / cc;
            let stress = fc * (k - (k * k - e / fc / cc).max(0.).sqrt());
            let push = (n / area + 6. * c[4].abs() / (area * len.max(1.))).max(0.);
            return Use { ratio: push / (0.9 * 0.8 * stress), by: "axial", ..Default::default() }.at_least(c[2].abs() / len / 14., "shear");
        }
        // Slender walls bear less (KDS 14 20 72).
        let slim = 1. - (0.8 * height / 32. / t).powi(2);
        let push = if slim <= 0. { 9.99 } else { n.max(0.) / (0.55 * 0.65 * b.fc * len * t * slim) };
        let mut test = |i: usize| along(self.get(t, len, i, true, b), n, c[4].abs());
        let ratio = test(4);
        let share = WALL[least(WALL.len(), &mut test)];
        let v = c[2].abs();
        let own = b.fc.sqrt() / 6. * t * len;
        Use { ratio, by: "combined", steel: share * t * len, ties: ((v / 0.75 - own).max(0.) / (b.fy.min(500.) * 0.8 * len)).max(0.0025 * t) }.at_least(push, "axial").at_least(v / (0.75 * 0.83 * b.fc.sqrt() * t * len), "shear")
    }
}

// ───────────── steel

pub fn steel(s: &Section, c: &Cut, l: f64, free: f64, b: &Basis) -> Use {
    let (fy, e) = (b.fs, s.e);
    let n = c[0];
    let push = if n > 0. {
        let slim = (l / (s.iy / s.a).sqrt()).max(l / (s.iz / s.a).sqrt());
        let fe = PI * PI * e / (slim * slim).max(1.);
        let f = if fy / fe <= 2.25 { 0.658_f64.powf(fy / fe) * fy } else { 0.877 * fe };
        n / (0.9 * f * s.a)
    } else {
        -n / (0.9 * fy * s.a)
    };
    // Whole plastic moments, less for thin flanges and for turning over between its braces.
    let (zy, zz, web) = match s.shape {
        Shape::H => { let (f, t) = plates(s.w, s.h); (s.w * f * (s.h - f) + t * (s.h - 2. * f).powi(2) / 4., f * s.w * s.w / 2. + (s.h - 2. * f) * t * t / 4., s.h * t) }
        Shape::Round => { let (r, q) = (s.w / 2., s.w * 0.45); let z = 4. / 3. * (r.powi(3) - q.powi(3)); (z, z, s.a / 2.) }
        Shape::Box => (s.w * s.h * s.h / 4., s.h * s.w * s.w / 4., s.a),
    };
    let (sy, sz) = (s.iy / (s.h / 2.), s.iz / (s.w / 2.));
    let mut my = fy * zy;
    let mut mz = (fy * zz).min(1.6 * fy * sz);
    if s.shape == Shape::H {
        let (f, _) = plates(s.w, s.h);
        let thin = s.w / 2. / f;
        let (p, r) = (0.38 * (e / fy).sqrt(), (e / fy).sqrt());
        let part = ((thin - p) / (r - p)).clamp(0., 1.);
        (my, mz) = (my - (my - 0.7 * fy * sy) * part, mz - (mz - 0.7 * fy * sz) * part);
        let h0 = s.h - f;
        let cw = s.iz * h0 * h0 / 4.;
        let rts = ((s.iz * cw).sqrt() / sy).sqrt();
        let ry = (s.iz / s.a).sqrt();
        let lp = 1.76 * ry * (e / fy).sqrt();
        let q = s.j / (sy * h0);
        let lr = 1.95 * rts * e / (0.7 * fy) * (q + (q * q + 6.76 * (0.7 * fy / e).powi(2)).sqrt()).sqrt();
        if free > lr {
            let k = (free / rts).powi(2);
            my = my.min(PI * PI * e / k * (1. + 0.078 * q * k).sqrt() * sy);
        } else if free > lp {
            my = my.min(fy * zy - (fy * zy - 0.7 * fy * sy) * (free - lp) / (lr - lp));
        }
    }
    let bend = c[4].abs() / (0.9 * my) + c[5].abs() / (0.9 * mz);
    let both = if push >= 0.2 { push + 8. / 9. * bend } else { push / 2. + bend };
    let by = if bend < 0.1 * push { if n > 0. { "buckle" } else { "axial" } } else if push < 0.1 * bend { "bend" } else { "combined" };
    Use { ratio: both, by, ..Default::default() }.at_least(c[2].hypot(c[1]) / (0.9 * 0.6 * fy * web), "shear")
}

// ───────────── wood

/// Glued beams of 24 N/mm² bending strength; reductions for duration and moisture, and for buckling.
pub fn wood(s: &Section, c: &Cut, l: f64) -> Use {
    let (fb, fc, ft, fv, emin) = (24., 24., 16.5, 2.7, 9100.);
    let red = 0.8 * 0.8;
    let (wy, wz) = (s.iy / (s.h / 2.), s.iz / (s.w / 2.));
    let size = (300. / s.h.max(150.)).powf(0.1).min(1.1);
    let m = c[4].abs() / wy / (0.85 / 0.8 * red * fb * size) + c[5].abs() / wz / (0.85 / 0.8 * red * fb);
    let n = c[0];
    let push = if n > 0. {
        let slim = l / s.w.min(s.h);
        let r = 0.822 * emin / (slim * slim) / fc;
        let k = (1. + r) / 1.8;
        n / s.a / (0.9 / 0.8 * red * fc * (k - (k * k - r / 0.9).max(0.).sqrt()))
    } else {
        -n / s.a / (red * ft)
    };
    Use { ratio: if n > 0. { push * push + m } else { push + m }.max(push), by: if m < 0.1 * push { "axial" } else if push < 0.1 * m { "bend" } else { "combined" }, ..Default::default() }.at_least(1.5 * c[2].hypot(c[1]) / s.a / (0.75 / 0.8 * red * fv), "shear")
}

/// A panel of wood, or a folded steel deck, that spans one way and rests on two supports.
/// `load`: at the limit, `keep` and `come`: in use, what stays and what comes and goes (N/mm²).
/// Returns the use, and how far it goes down (mm).
pub fn panel(mat: &str, t: f64, span: f64, load: f64, keep: f64, come: f64) -> Option<(Use, f64)> {
    let (m, v) = (load * span * span / 8., load * span / 2.);
    let sag = |ei: f64, q: f64| 5. * q * span.powi(4) / 384. / ei;
    match mat {
        "wood" => {
            // Layered timber panels: four fifths of the layers lie along the span.
            let red = 0.8 * 0.8;
            let w = 0.8 * t * t / 6.;
            let ei = 9500. * 0.8 * t.powi(3) / 12.;
            // What lies on wood for good bends it once more over the years.
            Some((Use { ratio: m / (0.85 / 0.8 * red * 24. * w), by: "bend", ..Default::default() }.at_least(1.5 * v / t / (0.75 / 0.8 * red * 1.6), "shear"), sag(ei, 2. * keep + come)))
        }
        "steel" => {
            // Folded sheet, 1.2 mm: ribs every 300 mm with flanges of 120 mm that work for nine tenths.
            let s = 1.2;
            let i = s * (2. * 0.9 * 120. * (t / 2.) * (t / 2.) + 2. * t.powi(3) / 12.) / 300.;
            Some((Use { ratio: m / (0.9 * 235. * i / (t / 2.)), by: "bend", ..Default::default() }.at_least(v / (0.9 * 0.6 * 235. * 2. * t * s / 300. * (90. / (t / s)).min(1.)), "shear"), sag(205_000. * i, keep + come)))
        }
        _ => None,
    }
}

/// Bars in words: "8-D25".
pub fn bars(area: f64, width: f64, whole_ring: bool) -> String {
    const LIST: [(u32, f64); 8] = [(10, 71.3), (13, 126.7), (16, 198.6), (19, 286.5), (22, 387.1), (25, 506.7), (29, 642.4), (32, 794.2)];
    let most = ((width - 80.) / 55.).floor().max(2.) as usize * if whole_ring { 4 } else { 2 };
    for (d, a) in LIST.iter().skip(if whole_ring { 3 } else { 2 }) {
        let mut n = ((area / a).ceil() as usize).max(if whole_ring { 4 } else { 2 });
        if whole_ring {
            n = n.div_ceil(4) * 4;
        }
        if n <= most.max(4) {
            return format!("{n}-D{d}");
        }
    }
    let n = (area / 794.2).ceil() as usize;
    format!("{n}-D32")
}
/// Bars across a width: "D13@150".
pub fn mesh(area: f64) -> String {
    for (d, a) in [(10, 71.3), (13, 126.7), (16, 198.6), (19, 286.5), (22, 387.1), (25, 506.7)] {
        let gap = (a / area.max(1e-6) / 25.).floor() * 25.;
        if gap >= 100. {
            return format!("D{d}@{:.0}", gap.min(300.));
        }
    }
    "D25@100".into()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn basis() -> Basis {
        Basis { fy: 400., ..Basis::of(&crate::model::Doc::default(), 2.5) }
    }
    fn near(a: f64, b: f64, by: f64, what: &str) {
        assert!((a / b - 1.).abs() < by, "{what}: {a} against {b}");
    }

    #[test]
    fn concrete_sections() {
        let b = basis();
        // 300 × 600, 200 kNm: a from C = T by hand gives 1 193 mm² (d = 535).
        let s = section_of(300., 600., "concrete", "", &b);
        let u = beam(&s, &[0., 0., 0., 0., 200e6, 0.], &b);
        let a = u.steel * 400. / (0.85 * 27. * 300.);
        near(0.85 * u.steel * 400. * (535. - a / 2.), 200e6, 1e-3, "moment");
        assert!(u.ratio < 1. && u.ratio > 0.4, "{u:?}");
        // Shear: 300 kN needs ties, 1 200 kN breaks it.
        assert!(beam(&s, &[0., 0., 300e3, 0., 0., 0.], &b).ties > 0.);
        assert!(beam(&s, &[0., 0., 1200e3, 0., 0., 0.], &b).ratio > 1.);
        // A column of 500 × 500 with 4 %: the push alone, 0.8 φ (0.85 fc (Ag - As) + fy As).
        let k = section_of(500., 500., "concrete", "", &b);
        let most = 0.8 * 0.65 * (0.85 * 27. * 240_000. + 400. * 10_000.);
        near(Curves::default().column(&k, &[most * 0.7, 0., 0., 0., 0., 0.], 3000., &b).ratio, 0.7, 0.01, "push");
        // Bars grow with the moment, and a modest push spares some.
        let mut c = Curves::default();
        let need = |c: &mut Curves, n: f64, m: f64| c.column(&k, &[n, 0., 0., 0., m, 0.], 3000., &b);
        assert!(need(&mut c, 500e3, 400e6).steel > need(&mut c, 500e3, 150e6).steel);
        assert!(need(&mut c, 900e3, 250e6).steel < need(&mut c, 0., 250e6).steel);
        // A slender column loses.
        let long = |c: &mut Curves, l: f64| c.column(&k, &[2500e3, 0., 0., 0., 100e6, 0.], l, &b).ratio;
        assert!(long(&mut c, 9000.) > long(&mut c, 3000.) * 1.1);
    }

    #[test]
    fn steel_sections() {
        let b = basis();
        let s = section_of(300., 300., "steel", "h", &b);
        let r = (s.iz / s.a).sqrt();
        // Slender: 0.877 of Euler; stocky: near its yield.
        let l = 200. * r;
        near(steel(&s, &[1000e3, 0., 0., 0., 0., 0.], l, l, &b).ratio, 1000e3 / (0.9 * 0.877 * PI * PI * 210_000. / 40_000. * s.a), 1e-6, "buckling");
        near(steel(&s, &[1000e3, 0., 0., 0., 0., 0.], 10., 10., &b).ratio, 1000e3 / (0.9 * 355. * s.a), 1e-2, "yield");
        assert_eq!(steel(&s, &[1000e3, 0., 0., 0., 0., 0.], l, l, &b).by, "buckle");
        // Braced it bears its plastic moment, free over 12 m much less.
        let g = section_of(200., 500., "steel", "h", &b);
        let m = |free: f64| steel(&g, &[0., 0., 0., 0., 500e6, 0.], 12_000., free, &b).ratio;
        let z = 200. * 25. * 475. + 10. * 450. * 450. / 4.;
        near(m(0.), 500e6 / (0.9 * 355. * z), 1e-3, "plastic");
        assert!(m(12_000.) > m(0.) * 1.4, "{} {}", m(12_000.), m(0.));
    }

    #[test]
    fn walls_wood_and_words() {
        let b = basis();
        let mut c = Curves::default();
        let w = |c: &mut Curves, v: f64, m: f64| c.wall(Mat::Concrete, 200., 5000., 3000., &[2000e3, 0., v, 0., m, 0.], &b);
        assert!(w(&mut c, 500e3, 2e9).ratio < 1. && w(&mut c, 6000e3, 0.).by == "shear" && w(&mut c, 0., 60e9).ratio > 1.);
        assert!(w(&mut c, 0., 8e9).steel > w(&mut c, 0., 1e9).steel);
        let s = section_of(180., 400., "wood", "", &b);
        assert!(wood(&s, &[0., 0., 0., 0., 50e6, 0.], 5000.).ratio < 1. && wood(&s, &[0., 0., 0., 0., 100e6, 0.], 5000.).ratio > 1.);
        assert_eq!((bars(3000., 500., true).as_str(), mesh(0.5).as_str()), ("12-D19", "D10@125"));
    }
}
