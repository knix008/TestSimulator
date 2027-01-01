//! Process inks (cyan, magenta, yellow, black): what a screen colour becomes in print, and the colour profile a
//! print file carries. The measurements (inks → colour) are those of the printing condition CGATS TR 001
//! (assets/cmyk.icc, public domain), or those of a profile a printing house hands out ([`super::icc`]); the way back is
//! worked out here.

use std::cell::RefCell;
use std::sync::{Arc, LazyLock};

static MEASURED: &[u8] = include_bytes!("../../assets/cmyk.icc");

/// The registered name of the printing condition.
pub const CONDITION: &str = "CGATS TR 001";

/// More ink than this (all four together) does not dry.
const MOST: f64 = 3.0;

pub type Lab = [f64; 3];
type Inks = [f64; 4];

/// The table inks → colour of the profile.
pub struct Table {
    pub curves: [Vec<f64>; 4],
    pub grid: [usize; 4],
    pub nodes: Vec<Lab>,
}

/// A printing condition at work: how its inks look, and the inks a screen colour becomes.
pub struct Press {
    pub table: Table,
    /// More ink than this (all four together) does not dry.
    most: f64,
    /// The darkest the press prints: black on the screen becomes this.
    darkest: f64,
    /// Screen colour → inks, at the corners of a grid.
    inks: Vec<[f32; 4]>,
    /// Its registered name, when it has one, and what it is called.
    pub condition: Option<String>,
    pub name: String,
    /// The profile the file carries.
    pub profile: Option<Vec<u8>>,
    /// Its version.
    pub major: u8,
}

/// The table inks → colour of the own profile, as it stands there.
static TAG: LazyLock<&'static [u8]> = LazyLock::new(|| {
    let d = MEASURED;
    let long = |at: usize| u32::from_be_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]]) as usize;
    (0..long(128)).map(|i| 132 + 12 * i).find(|&i| &d[i..i + 4] == b"A2B0").map(|i| &d[long(i + 4)..long(i + 4) + long(i + 8)]).expect("table")
});

static OWN: LazyLock<Arc<Press>> = LazyLock::new(|| Arc::new(Press::new(own_table(), MOST, Some(CONDITION.into()), "Coated paper, web offset press".into(), None, 2)));

thread_local! {
    static NOW: RefCell<Option<Arc<Press>>> = const { RefCell::new(None) };
}

/// The printing condition in use.
pub fn press() -> Arc<Press> {
    NOW.with(|n| n.borrow().clone()).unwrap_or_else(|| OWN.clone())
}

/// Does `work` with a printing house's condition.
pub fn with_press<T>(press: Option<Arc<Press>>, work: impl FnOnce() -> T) -> T {
    /// Puts the one before back, whatever happens.
    struct Back(Option<Arc<Press>>);
    impl Drop for Back {
        fn drop(&mut self) {
            let was = self.0.take();
            NOW.with(|n| *n.borrow_mut() = was);
        }
    }
    let _back = Back(NOW.with(|n| n.replace(press)));
    work()
}

fn own_table() -> Table {
    let d = *TAG;
    let short = |at: usize| f64::from(u16::from_be_bytes([d[at], d[at + 1]]));
    let at = 0;
    let (grid, n) = (d[at + 10] as usize, short(at + 48) as usize);
    let curves = [0, 1, 2, 3].map(|c| (0..n).map(|i| short(at + 52 + (c * n + i) * 2) / 65535.0).collect());
    let from = at + 52 + 4 * n * 2;
    let nodes = (0..grid.pow(4))
        .map(|i| {
            let p = from + i * 6;
            [short(p) * 100.0 / 65280.0, short(p + 2) / 256.0 - 128.0, short(p + 4) / 256.0 - 128.0]
        })
        .collect();
    Table { curves, grid: [grid; 4], nodes }
}

impl Table {
    /// The colour the inks give.
    pub fn lab(&self, inks: Inks) -> Lab {
        let (mut low, mut part) = ([0usize; 4], [0.0f64; 4]);
        for c in 0..4 {
            let t = &self.curves[c];
            let x = inks[c].clamp(0.0, 1.0) * (t.len() - 1) as f64;
            let i = (x as usize).min(t.len() - 2);
            let y = (t[i] + (t[i + 1] - t[i]) * (x - i as f64)) * (self.grid[c] - 1) as f64;
            low[c] = (y as usize).min(self.grid[c] - 2);
            part[c] = y - low[c] as f64;
        }
        let mut out = [0.0; 3];
        for k in 0..16usize {
            let (mut w, mut at) = (1.0, 0);
            for c in 0..4 {
                let up = k >> c & 1;
                w *= if up == 1 { part[c] } else { 1.0 - part[c] };
                at = at * self.grid[c] + low[c] + up;
            }
            if w > 0.0 {
                let n = &self.nodes[at];
                (0..3).for_each(|i| out[i] += w * n[i]);
            }
        }
        out
    }

    /// Inks that come nearest to the colour, with black in the place of dark mixtures.
    fn inks(&self, lab: Lab, start: Inks, most: f64) -> Inks {
        let chroma = lab[1].hypot(lab[2]);
        let black = ((62.0 - lab[0]) / 62.0).max(0.0).powf(1.4) * (1.0 - chroma / 70.0).max(0.0);
        let off = |x: Inks| -> [f64; 5] {
            let l = self.lab(x);
            let sum: f64 = x.iter().sum();
            [l[0] - lab[0], l[1] - lab[1], l[2] - lab[2], 2.5 * (x[3] - black), 120.0 * (sum - most).max(0.0)]
        };
        let cost = |r: &[f64; 5]| r.iter().map(|v| v * v).sum::<f64>();
        let mut x = start;
        let mut r = off(x);
        let mut damp = 1.0;
        for _ in 0..40 {
            // One damped step of least squares; inks at their limit stay there.
            let mut jac = [[0.0; 4]; 5];
            for c in 0..4 {
                let mut y = x;
                let h = if x[c] > 0.5 { -0.004 } else { 0.004 };
                y[c] += h;
                let s = off(y);
                (0..5).for_each(|i| jac[i][c] = (s[i] - r[i]) / h);
            }
            let grad: [f64; 4] = [0, 1, 2, 3].map(|c| (0..5).map(|i| jac[i][c] * r[i]).sum());
            let held: [bool; 4] = [0, 1, 2, 3].map(|c| x[c] <= 0.0 && grad[c] > 0.0 || x[c] >= 1.0 && grad[c] < 0.0);
            let mut a = [[0.0; 5]; 4];
            for p in 0..4 {
                for q in 0..4 {
                    a[p][q] = if held[p] || held[q] { 0.0 } else { (0..5).map(|i| jac[i][p] * jac[i][q]).sum() };
                }
                a[p][p] = a[p][p] * (1.0 + damp * 0.01) + damp + 1e-6;
                a[p][4] = if held[p] { 0.0 } else { -grad[p] };
            }
            let step = solve(a);
            let y: Inks = [0, 1, 2, 3].map(|c| (x[c] + step[c]).clamp(0.0, 1.0));
            let s = off(y);
            if cost(&s) < cost(&r) {
                let gain = cost(&r) - cost(&s);
                (x, r) = (y, s);
                damp *= 0.3;
                if gain < 1e-5 {
                    break;
                }
            } else {
                damp *= 6.0;
                if damp > 1e7 {
                    break;
                }
            }
        }
        x
    }
}

/// Four equations with four unknowns.
fn solve(mut a: [[f64; 5]; 4]) -> [f64; 4] {
    for i in 0..4 {
        let p = (i..4).max_by(|p, q| a[*p][i].abs().total_cmp(&a[*q][i].abs())).unwrap_or(i);
        a.swap(i, p);
        for k in 0..4 {
            if k != i && a[i][i].abs() > 1e-12 {
                let f = a[k][i] / a[i][i];
                for j in i..5 {
                    a[k][j] -= f * a[i][j];
                }
            }
        }
    }
    [0, 1, 2, 3].map(|i| if a[i][i].abs() > 1e-12 { a[i][4] / a[i][i] } else { 0.0 })
}

const WHITE: [f64; 3] = [0.9642, 1.0, 0.8249];

/// A screen colour (sRGB, 0–1) as the eye sees it on white paper.
fn lab_of(rgb: [f64; 3]) -> Lab {
    let l = rgb.map(|v| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) });
    let m = [[0.4361, 0.3851, 0.1431], [0.2225, 0.7169, 0.0606], [0.0139, 0.0971, 0.7141]];
    lab_of_xyz(m.map(|r| r[0] * l[0] + r[1] * l[1] + r[2] * l[2]))
}

/// The same from the light itself.
pub fn lab_of_xyz(x: [f64; 3]) -> Lab {
    let f = [0, 1, 2].map(|i| {
        let t = x[i] / WHITE[i];
        if t > 0.008856 { t.cbrt() } else { 7.787 * t + 16.0 / 116.0 }
    });
    [116.0 * f[1] - 16.0, 500.0 * (f[0] - f[1]), 200.0 * (f[1] - f[2])]
}

fn rgb_of(lab: Lab) -> [f64; 3] {
    let y = (lab[0] + 16.0) / 116.0;
    let x = [y + lab[1] / 500.0, y, y - lab[2] / 200.0];
    let x = [0, 1, 2].map(|i| WHITE[i] * if x[i] > 0.2069 { x[i].powi(3) } else { (x[i] - 16.0 / 116.0) / 7.787 });
    let m = [[3.1339, -1.6169, -0.4906], [-0.9788, 1.9161, 0.0335], [0.0719, -0.2290, 1.4052]];
    m.map(|r| {
        let v = (r[0] * x[0] + r[1] * x[1] + r[2] * x[2]).clamp(0.0, 1.0);
        if v <= 0.0031308 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }
    })
}

/// Where the search begins: each ink takes the place of the light it swallows.
fn guess(rgb: [f64; 3]) -> Inks {
    let k = (1.0 - rgb.iter().fold(0.0, |a: f64, b| a.max(*b))) * 0.5;
    [1.0 - rgb[0] - k, 1.0 - rgb[1] - k, 1.0 - rgb[2] - k, k].map(|v| v.clamp(0.02, 0.98))
}

const STEPS: usize = 17;

impl Press {
    /// The condition a printing house's profile describes.
    pub fn of(data: &[u8]) -> Result<Press, String> {
        let p = super::icc::read(data)?;
        Ok(Press::new(p.table, p.most, super::icc::registered(&p.name), p.name, Some(data.to_vec()), p.major))
    }

    fn new(table: Table, most: f64, condition: Option<String>, name: String, profile: Option<Vec<u8>>, major: u8) -> Press {
        let darkest = table.lab(table.inks([0.0; 3], [0.6, 0.6, 0.6, 1.0], most))[0];
        let inks = corners(&table, most, darkest);
        Press { table, most, darkest, inks, condition, name, profile, major }
    }
}

fn corners(table: &Table, most: f64, darkest: f64) -> Vec<[f32; 4]> {
    let at = |i: usize| i as f64 / (STEPS - 1) as f64;
    (0..STEPS.pow(3))
        .map(|i| {
            let rgb = [at(i / STEPS / STEPS), at(i / STEPS % STEPS), at(i % STEPS)];
            if i + 1 == STEPS.pow(3) {
                return [0.0; 4];
            }
            let mut l = lab_of(rgb);
            l[0] = darkest + l[0] * (1.0 - darkest / 100.0);
            table.inks(l, guess(rgb), most).map(|v| v as f32)
        })
        .collect()
}

/// What inks (each 0–1) look like on the screen, in the printing condition in use.
pub fn screen(inks: [f64; 4]) -> [f64; 3] {
    rgb_of(press().table.lab(inks))
}

/// A screen colour in inks, each 0–1.
pub fn cmyk(rgb: [f32; 3]) -> [f32; 4] {
    mix(&press().inks, rgb)
}

fn mix(t: &[[f32; 4]], rgb: [f32; 3]) -> [f32; 4] {
    let (mut low, mut part) = ([0usize; 3], [0f32; 3]);
    for c in 0..3 {
        let x = rgb[c].clamp(0.0, 1.0) * (STEPS - 1) as f32;
        low[c] = (x as usize).min(STEPS - 2);
        part[c] = x - low[c] as f32;
    }
    const STRIDE: [usize; 3] = [STEPS * STEPS, STEPS, 1];
    let mut at = low[0] * STRIDE[0] + low[1] * STRIDE[1] + low[2];
    // Along the edges of the cell, the longest way first: greys stay on their own line.
    let mut order = [0, 1, 2];
    order.sort_by(|a, b| part[*b].total_cmp(&part[*a]));
    let mut out = t[at].map(|v| v * (1.0 - part[order[0]]));
    for k in 0..3 {
        at += STRIDE[order[k]];
        let w = part[order[k]] - if k < 2 { part[order[k + 1]] } else { 0.0 };
        (0..4).for_each(|c| out[c] += w * t[at][c]);
    }
    out
}

/// The same for a drawing: greys (text above all) are printed with black alone.
pub fn solid(rgb: [f32; 3]) -> Result<[f32; 4], f32> {
    let (lo, hi) = rgb.iter().fold((1f32, 0f32), |a, v| (a.0.min(*v), a.1.max(*v)));
    if hi - lo < 0.003 { Err((lo + hi) / 2.0) } else { Ok(cmyk(rgb)) }
}

/// Pixels of three bytes in inks, four bytes each. `greys`: without colour only black is used.
pub fn pixels(rgb: &[u8], greys: bool) -> Vec<u8> {
    let press = press();
    let mut out = Vec::with_capacity(rgb.len() / 3 * 4);
    let (mut last, mut inks) = ([255u8; 3], [0u8; 4]);
    for p in rgb.chunks_exact(3) {
        if p != last {
            last = [p[0], p[1], p[2]];
            inks = if greys && p[0] == p[1] && p[1] == p[2] { [0, 0, 0, 255 - p[0]] } else { mix(&press.inks, last.map(|v| f32::from(v) / 255.0)).map(|v| (v * 255.0).round() as u8) };
        }
        out.extend_from_slice(&inks);
    }
    out
}

/// The profile of the printing condition, whole: inks → colour as measured, colour → inks, and what can be
/// printed at all.
pub static PROFILE: LazyLock<Vec<u8>> = LazyLock::new(profile);

fn profile() -> Vec<u8> {
    const N: usize = 25;
    let long = |v: usize| (v as u32).to_be_bytes();
    let xyz = |v: [f64; 3]| [b"XYZ \0\0\0\0".to_vec(), v.iter().flat_map(|v| ((v * 65536.0).round() as i32).to_be_bytes()).collect()].concat();
    let label = format!("Coated paper, web press ({CONDITION})\0");
    let mut desc = [b"desc\0\0\0\0".as_slice(), &long(label.len()), label.as_bytes()].concat();
    desc.extend_from_slice(&[0; 4 + 4 + 2 + 1 + 67]);
    let table = |out: u8, data: Vec<u8>| {
        let mut t = b"mft2\0\0\0\0".to_vec();
        t.extend_from_slice(&[3, out, N as u8, 0]);
        for i in 0..9 {
            t.extend_from_slice(&long(if i % 4 == 0 { 65536 } else { 0 }));
        }
        t.extend_from_slice(&[0, 2, 0, 2]);
        (0..3).for_each(|_| t.extend_from_slice(&[0, 0, 255, 255]));
        t.extend_from_slice(&data);
        (0..out).for_each(|_| t.extend_from_slice(&[0, 0, 255, 255]));
        t
    };
    let (table_of, darkest) = (&OWN.table, OWN.darkest);
    let (mut back, mut gamut) = (Vec::with_capacity(N.pow(3) * 8), Vec::with_capacity(N.pow(3) * 2));
    for i in 0..N.pow(3) {
        let at = |k: usize| k as f64 / (N - 1) as f64 * 65535.0;
        let lab = [at(i / N / N) * 100.0 / 65280.0, at(i / N % N) / 256.0 - 128.0, at(i % N) / 256.0 - 128.0];
        let l = [(darkest + lab[0] * (1.0 - darkest / 100.0)).min(100.0), lab[1], lab[2]];
        let inks = if i / N / N == N - 1 && lab[1].hypot(lab[2]) < 1.0 { [0.0; 4] } else { table_of.inks(l, guess(rgb_of(lab)), OWN.most) };
        back.extend(inks.iter().flat_map(|v| ((v * 65535.0).round() as u16).to_be_bytes()));
        let got = table_of.lab(inks);
        let far = (0..3).map(|k| (got[k] - l[k]).powi(2)).sum::<f64>().sqrt();
        gamut.extend_from_slice(&(if far > 3.0 { 65535u16 } else { 0 }).to_be_bytes());
    }
    let parts: Vec<Vec<u8>> = vec![desc, b"text\0\0\0\0Public domain, use freely\0".to_vec(), xyz(WHITE), TAG.to_vec(), table(4, back), table(1, gamut)];
    let tags: [(&[u8; 4], usize); 10] =
        [(b"desc", 0), (b"cprt", 1), (b"wtpt", 2), (b"A2B0", 3), (b"A2B1", 3), (b"A2B2", 3), (b"B2A0", 4), (b"B2A1", 4), (b"B2A2", 4), (b"gamt", 5)];
    let base = 128 + 4 + 12 * tags.len();
    let mut body: Vec<u8> = Vec::new();
    let mut spots = Vec::new();
    for p in &parts {
        spots.push(base + body.len());
        body.extend_from_slice(p);
        body.resize(body.len().next_multiple_of(4), 0);
    }
    let mut h = long(base + body.len()).to_vec();
    h.extend_from_slice(b"\0\0\0\0\x02\x10\0\0prtrCMYKLab ");
    h.extend_from_slice(&[0x07, 0xea, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0]);
    h.extend_from_slice(b"acsp");
    h.resize(68, 0);
    WHITE.iter().for_each(|v| h.extend_from_slice(&((v * 65536.0).round() as i32).to_be_bytes()));
    h.resize(128, 0);
    h.extend_from_slice(&long(tags.len()));
    for (sig, p) in tags {
        h.extend_from_slice(sig);
        h.extend_from_slice(&long(spots[p]));
        h.extend_from_slice(&long(parts[p].len()));
    }
    h.extend_from_slice(&body);
    h
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_come_back_from_the_inks() {
        assert_eq!(cmyk([1.0; 3]), [0.0; 4]);
        // What a press can print comes out as it went in.
        for rgb in [[0.5, 0.5, 0.5], [0.8, 0.7, 0.6], [0.6, 0.2, 0.2], [0.2, 0.35, 0.5], [0.25, 0.25, 0.25], [0.95, 0.9, 0.5], [0.3, 0.5, 0.3]] {
            let k = cmyk(rgb);
            let (a, b) = (press().table.lab(k.map(f64::from)), lab_of(rgb.map(f64::from)));
            let d = (0..3).map(|i| (a[i] - b[i]).powi(2)).sum::<f64>().sqrt();
            assert!(d < 4.5, "{rgb:?} → {k:?}: {d}");
            assert!(k.iter().sum::<f32>() < 3.05);
        }
        let black = cmyk([0.0; 3]);
        assert!(black[3] > 0.8 && black.iter().sum::<f32>() < 3.05, "{black:?}");
        // Bright screen colours are out of reach: the nearest ones of the same kind.
        let red = cmyk([1.0, 0.0, 0.0]);
        assert!(red[1] > 0.85 && red[2] > 0.85 && red[0] < 0.1 && red[3] < 0.1, "{red:?}");
        assert_eq!(solid([0.0; 3]), Err(0.0));
        assert_eq!(pixels(&[0, 0, 0, 255, 255, 255, 90, 90, 90], true), [0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 165]);
    }

    #[test]
    fn the_profile_is_well_formed() {
        let p = &*PROFILE;
        assert_eq!(u32::from_be_bytes([p[0], p[1], p[2], p[3]]) as usize, p.len());
        assert_eq!((&p[12..24], &p[36..40]), (b"prtrCMYKLab ".as_slice(), b"acsp".as_slice()));
        for i in 0..10 {
            let t = &p[132 + 12 * i..];
            let n = |k: usize| u32::from_be_bytes([t[k], t[k + 1], t[k + 2], t[k + 3]]) as usize;
            assert!(n(4) + n(8) <= p.len() && n(4) % 4 == 0);
        }
    }
}
