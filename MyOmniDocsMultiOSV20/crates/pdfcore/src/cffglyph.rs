//! Glyphs of fonts with CFF outlines as TrueType ones. The common Korean fonts of Linux and macOS are of
//! that kind: with their glyphs turned, such a font is cut down and embedded as every other one is
//! (sfnt.rs `subset`), instead of being put into each file whole (16 MB).

use ttf_parser::{Face, GlyphId, OutlineBuilder};

/// How far (font units of 1/1000 em) a curve may lie from the one it replaces.
const CLOSE: f64 = 0.35;

#[derive(Default)]
struct Points {
    /// Closed contours of points: x, y, on the curve.
    contours: Vec<Vec<(i16, i16, bool)>>,
    at: (f64, f64),
    tolerance: f64,
}

fn round(v: f64) -> i16 {
    v.round().clamp(-32768.0, 32767.0) as i16
}

impl Points {
    fn put(&mut self, x: f64, y: f64, on: bool) {
        if let Some(c) = self.contours.last_mut() {
            c.push((round(x), round(y), on));
        }
    }
}

impl OutlineBuilder for Points {
    fn move_to(&mut self, x: f32, y: f32) {
        self.contours.push(Vec::new());
        self.at = (x.into(), y.into());
        self.put(x.into(), y.into(), true);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.at = (x.into(), y.into());
        self.put(x.into(), y.into(), true);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        self.put(x1.into(), y1.into(), false);
        self.line_to(x, y);
    }
    /// A cubic curve as as many quadratic ones as bring it close enough.
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let p = [self.at, (x1.into(), y1.into()), (x2.into(), y2.into()), (f64::from(x), f64::from(y))];
        let third = |f: fn(&(f64, f64)) -> f64| f(&p[3]) - 3.0 * f(&p[2]) + 3.0 * f(&p[1]) - f(&p[0]);
        let off = third(|q| q.0).hypot(third(|q| q.1)) * 3f64.sqrt() / 36.0;
        let n = (off / self.tolerance).cbrt().ceil().clamp(1.0, 16.0) as usize;
        let point = |t: f64, f: fn(&(f64, f64)) -> f64| {
            let u = 1.0 - t;
            u * u * u * f(&p[0]) + 3.0 * u * u * t * f(&p[1]) + 3.0 * u * t * t * f(&p[2]) + t * t * t * f(&p[3])
        };
        let slope = |t: f64, f: fn(&(f64, f64)) -> f64| {
            let u = 1.0 - t;
            3.0 * (u * u * (f(&p[1]) - f(&p[0])) + 2.0 * u * t * (f(&p[2]) - f(&p[1])) + t * t * (f(&p[3]) - f(&p[2])))
        };
        let h = 1.0 / n as f64;
        for i in 0..n {
            let (a, b) = (i as f64 * h, (i + 1) as f64 * h);
            // The control point that fits the ends and the slopes there best.
            let control = |f: fn(&(f64, f64)) -> f64| (point(a, f) + point(b, f)) / 2.0 + (slope(a, f) - slope(b, f)) * h / 4.0;
            self.put(control(|q| q.0), control(|q| q.1), false);
            self.put(point(b, |q| q.0), point(b, |q| q.1), true);
        }
        self.at = p[3];
    }
    fn close(&mut self) {
        if let Some(c) = self.contours.last_mut() {
            if c.len() > 1 && c.first() == c.last() {
                c.pop();
            }
        }
    }
}

/// A glyph's TrueType description (empty for one without an outline), with how many points and contours it has.
pub struct Glyph {
    pub data: Vec<u8>,
    pub x_min: i16,
    pub points: usize,
    pub contours: usize,
}

pub fn glyph(face: &Face, gid: u16) -> Glyph {
    let mut out = Points { tolerance: CLOSE * f64::from(face.units_per_em()) / 1000.0, ..Default::default() };
    let _ = face.outline_glyph(GlyphId(gid), &mut out);
    let contours: Vec<_> = out.contours.into_iter().filter(|c| c.len() > 2).collect();
    let all: Vec<(i16, i16, bool)> = contours.iter().flatten().copied().collect();
    if all.is_empty() {
        return Glyph { data: Vec::new(), x_min: 0, points: 0, contours: 0 };
    }
    let span = |f: fn(&(i16, i16, bool)) -> i16| (all.iter().map(f).min().unwrap_or(0), all.iter().map(f).max().unwrap_or(0));
    let ((x_min, x_max), (y_min, y_max)) = (span(|p| p.0), span(|p| p.1));
    let mut data = Vec::with_capacity(all.len() * 4 + 16);
    for v in [contours.len() as i16, x_min, y_min, x_max, y_max] {
        data.extend_from_slice(&v.to_be_bytes());
    }
    let mut end = 0usize;
    for c in &contours {
        end += c.len();
        data.extend_from_slice(&((end - 1) as u16).to_be_bytes());
    }
    data.extend_from_slice(&[0, 0]); // no instructions
    let (mut flags, mut xs, mut ys) = (Vec::new(), Vec::new(), Vec::new());
    let mut last = (0i32, 0i32);
    for &(x, y, on) in &all {
        let mut flag = u8::from(on);
        let mut step = |d: i32, short: u8, same: u8, to: &mut Vec<u8>| match d {
            0 => flag |= same,
            -255..=255 => {
                flag |= short | if d > 0 { same } else { 0 };
                to.push(d.unsigned_abs() as u8);
            }
            _ => to.extend_from_slice(&(d as i16).to_be_bytes()),
        };
        step(i32::from(x) - last.0, 0x02, 0x10, &mut xs);
        step(i32::from(y) - last.1, 0x04, 0x20, &mut ys);
        last = (x.into(), y.into());
        flags.push(flag);
    }
    data.extend(flags);
    data.extend(xs);
    data.extend(ys);
    Glyph { data, x_min, points: all.len(), contours: contours.len() }
}
