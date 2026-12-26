//! Pictures that are really three-dimensional: small scenes of solids, lit and photographed here.
//! `cargo xtask art` makes the icon of the camera program and the room behind its window.
use crate::util;
use anyhow::Result;
use image::{Rgb, RgbImage, Rgba, RgbaImage};
use std::ops::{Add, Mul, Neg, Sub};

#[derive(Clone, Copy, Debug)]
struct V(f32, f32, f32);
impl Add for V { type Output = V; fn add(self, o: V) -> V { V(self.0 + o.0, self.1 + o.1, self.2 + o.2) } }
impl Sub for V { type Output = V; fn sub(self, o: V) -> V { V(self.0 - o.0, self.1 - o.1, self.2 - o.2) } }
impl Neg for V { type Output = V; fn neg(self) -> V { V(-self.0, -self.1, -self.2) } }
impl Mul<f32> for V { type Output = V; fn mul(self, k: f32) -> V { V(self.0 * k, self.1 * k, self.2 * k) } }
impl Mul<V> for V { type Output = V; fn mul(self, o: V) -> V { V(self.0 * o.0, self.1 * o.1, self.2 * o.2) } }
impl V {
    fn dot(self, o: V) -> f32 { self.0 * o.0 + self.1 * o.1 + self.2 * o.2 }
    fn cross(self, o: V) -> V { V(self.1 * o.2 - self.2 * o.1, self.2 * o.0 - self.0 * o.2, self.0 * o.1 - self.1 * o.0) }
    fn len(self) -> f32 { self.dot(self).sqrt() }
    fn unit(self) -> V { self * (1.0 / self.len().max(1e-9)) }
    fn mix(self, o: V, t: f32) -> V { self * (1.0 - t) + o * t }
}
fn step(a: f32, b: f32, x: f32) -> f32 { let t = ((x - a) / (b - a)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) }

/// A surface: its colour, how much it mirrors, how sharp its highlight is, and light of its own.
#[derive(Clone, Copy)]
struct Skin { colour: V, mirror: f32, gloss: f32, glow: f32 }
const fn skin(colour: V, mirror: f32, gloss: f32) -> Skin { Skin { colour, mirror, gloss, glow: 0.0 } }

// Solids, as distances: rounded box, cylinder along z, ball, capsule.
fn block(p: V, half: V, r: f32) -> f32 {
    let q = V(p.0.abs() - half.0 + r, p.1.abs() - half.1 + r, p.2.abs() - half.2 + r);
    V(q.0.max(0.0), q.1.max(0.0), q.2.max(0.0)).len() + q.0.max(q.1).max(q.2).min(0.0) - r
}
fn tube(p: V, radius: f32, half: f32, r: f32) -> f32 {
    let (a, b) = ((p.0 * p.0 + p.1 * p.1).sqrt() - radius + r, p.2.abs() - half + r);
    a.max(b).min(0.0) + (a.max(0.0).powi(2) + b.max(0.0).powi(2)).sqrt() - r
}
fn rod(p: V, a: V, b: V, r: f32) -> f32 {
    let (pa, ba) = (p - a, b - a);
    (pa - ba * (pa.dot(ba) / ba.dot(ba)).clamp(0.0, 1.0)).len() - r
}

struct World {
    /// What is left of the light in a shadow.
    dusk: f32,
    /// Light where nothing is; None: the picture is empty there.
    beyond: Option<V>,
    solids: Box<dyn Fn(V) -> (f32, usize) + Sync>,
    skins: Box<dyn Fn(usize, V) -> Skin + Sync>,
    sun: V,
    far: f32,
}
impl World {
    fn at(&self, p: V) -> f32 { (self.solids)(p).0 }
    fn hit(&self, from: V, to: V) -> Option<(V, usize)> {
        let mut t = 0.0;
        for _ in 0..260 {
            let p = from + to * t;
            let (d, m) = (self.solids)(p);
            if d < 0.0006 * (1.0 + t * 0.25) { return Some((p, m)) }
            t += d * 0.85;
            if t > self.far { return None }
        }
        None
    }
    fn normal(&self, p: V) -> V {
        let e = 0.0009;
        V(self.at(p + V(e, 0.0, 0.0)) - self.at(p - V(e, 0.0, 0.0)), self.at(p + V(0.0, e, 0.0)) - self.at(p - V(0.0, e, 0.0)), self.at(p + V(0.0, 0.0, e)) - self.at(p - V(0.0, 0.0, e))).unit()
    }
    /// How much of the sun arrives: 0 to 1, soft at the edges.
    fn sunny(&self, p: V, k: f32) -> f32 {
        let (mut t, mut s) = (0.02, 1.0f32);
        for _ in 0..70 {
            let d = self.at(p + self.sun * t);
            s = s.min(k * d / t);
            if s < 0.004 || t > 9.0 { break }
            t += d.clamp(0.012, 0.22);
        }
        step(0.0, 1.0, s)
    }
    /// How open the place is: corners and seams are darker.
    fn open(&self, p: V, n: V) -> f32 {
        let (mut o, mut k) = (0.0, 1.0);
        for i in 1..=6 { let h = 0.035 * (i * i) as f32 * 0.55; o += (h - self.at(p + n * h)).max(0.0) * k; k *= 0.62 }
        (1.0 - 1.9 * o).clamp(0.08, 1.0)
    }
    fn sky(d: V) -> V {
        let up = V(0.96, 0.98, 1.0).mix(V(0.42, 0.5, 0.62), step(0.65, -0.6, d.1));
        // A large soft lamp at the upper left: what shiny things mirror.
        up + V(1.0, 1.0, 1.0) * (step(0.80, 0.93, d.dot(V(-0.5, 0.72, 0.48).unit())) * 1.5)
    }
    fn light(&self, from: V, to: V, depth: u32) -> Option<V> {
        let (p, m) = self.hit(from, to)?;
        let (n, s) = (self.normal(p), (self.skins)(m, p));
        let (sun, open) = (n.dot(self.sun).max(0.0), self.open(p, n));
        let shade = if sun > 0.0 { self.dusk + (1.0 - self.dusk) * self.sunny(p + n * 0.004, 7.0) } else { 0.0 };
        let fill = V(0.36, 0.42, 0.52) * (0.62 + 0.38 * n.1) + V(0.16, 0.15, 0.14) * n.dot(V(0.7, -0.1, 0.6).unit()).max(0.0);
        let mut c = s.colour * (V(1.0, 0.965, 0.9) * (sun * shade * 0.98) + fill * open) + s.colour * s.glow;
        let half = (self.sun - to).unit();
        c = c + V(1.0, 1.0, 1.0) * (n.dot(half).max(0.0).powf(s.gloss) * shade * (0.12 + s.mirror) * 0.9);
        let edge = (1.0 - (-to).dot(n).max(0.0)).powi(5);
        let mirror = s.mirror + (1.0 - s.mirror) * edge * (0.18 + s.mirror);
        if mirror > 0.02 {
            let r = to - n * (2.0 * to.dot(n));
            let seen = if depth > 0 { self.light(p + n * 0.006, r, depth - 1) } else { None }.unwrap_or_else(|| World::sky(r));
            c = c.mix(seen, (mirror * (0.45 + 0.55 * open)).min(0.9));
        }
        Some(c)
    }
}

/// Photographs a world: rows are shared out among the processor's cores. Alpha: nothing there.
fn photograph(w: &World, size: (u32, u32), eye: V, look: V, zoom: f32, fine: u32) -> Vec<[f32; 4]> {
    let forward = (look - eye).unit();
    let right = forward.cross(V(0.0, 1.0, 0.0)).unit();
    let up = right.cross(forward);
    let row = |y: u32| -> Vec<[f32; 4]> {
        (0..size.0).map(|x| {
            let (mut sum, mut n) = (V(0.0, 0.0, 0.0), 0.0);
            for j in 0..fine { for i in 0..fine {
                let (u, v) = ((x as f32 + (i as f32 + 0.5) / fine as f32) / size.0 as f32 - 0.5, 0.5 - (y as f32 + (j as f32 + 0.5) / fine as f32) / size.1 as f32);
                let to = (forward * zoom + right * (u * size.0 as f32 / size.1 as f32) + up * v).unit();
                if let Some(c) = w.light(eye, to, 2).or(w.beyond) { sum = sum + c; n += 1.0 }
            } }
            let c = if n > 0.0 { sum * (1.0 / n) } else { sum };
            // Bright places fade to white softly; then the curve of screens.
            let tone = |v: f32| { let v = v.max(0.0); let v = if v > 0.8 { 0.8 + 0.2 * (1.0 - (-(v - 0.8) / 0.35).exp()) } else { v }; v.powf(1.0 / 1.35) };
            [tone(c.0), tone(c.1), tone(c.2), n / (fine * fine) as f32]
        }).collect()
    };
    let cores = std::thread::available_parallelism().map_or(4, |n| n.get().saturating_sub(2).max(1)) as u32;
    let parts: Vec<Vec<(u32, Vec<[f32; 4]>)>> = std::thread::scope(|s| (0..cores).map(|c| { let row = &row; s.spawn(move || (c..size.1).step_by(cores as usize).map(|y| (y, row(y))).collect()) }).collect::<Vec<_>>().into_iter().map(|j| j.join().unwrap()).collect());
    let mut rows: Vec<_> = parts.into_iter().flatten().collect();
    rows.sort_by_key(|r| r.0);
    rows.into_iter().flat_map(|r| r.1).collect()
}

/// A camera on its arm, coming out of a tile of the family of icons.
fn icon() -> World {
    let forward = V(-0.70, -0.30, 0.65).unit();
    let right = V(0.0, 1.0, 0.0).cross(forward).unit();
    let up = forward.cross(right);
    let middle = V(0.04, 0.17, 0.72);
    // In the camera's own directions: z where it looks.
    let own = move |p: V| { let q = p - middle; V(q.dot(right), q.dot(up), q.dot(forward)) };
    World {
        sun: V(-0.45, 0.78, 0.62).unit(), far: 14.0, dusk: 0.34, beyond: None,
        solids: Box::new(move |p| {
            let q = own(p);
            let mut best = (block(p - V(0.0, 0.0, -0.16), V(1.0, 0.98, 0.16), 0.0).max(tile(p)), 0);
            let mut put = |d: f32, m: usize| if d < best.0 { best = (d, m) };
            put(tube(q - V(0.0, 0.0, -0.04), 0.365, 0.60, 0.07), 1);
            // The hood: a shell above, longer than the body.
            let shell = tube(q - V(0.0, 0.0, 0.08), 0.445, 0.68, 0.02).max(-tube(q - V(0.0, 0.0, 0.08), 0.395, 0.80, 0.0)).max(0.06 - q.1);
            put(shell, 2);
            put(tube(q - V(0.0, 0.0, 0.545), 0.335, 0.035, 0.015), 3);
            put(tube(q - V(0.0, 0.0, 0.60), 0.205, 0.05, 0.02), 4);
            put((q - V(0.0, 0.0, 0.50)).len() - 0.215, 5);
            for i in 0..8 { let a = i as f32 * std::f32::consts::FRAC_PI_4 + 0.39; put((q - V(a.cos() * 0.268, a.sin() * 0.268, 0.578)).len() - 0.026, 6); }
            // Arm and foot.
            let joint = middle - forward * 0.30 - up * 0.40;
            put((p - joint).len() - 0.125, 7);
            put(rod(p, joint, V(joint.0 + 0.03, joint.1 - 0.17, 0.02), 0.078), 7);
            put(tube(V(p.0 - joint.0 - 0.03, p.1 - joint.1 + 0.17, p.2 - 0.03), 0.235, 0.05, 0.025), 7);
            best
        }),
        skins: Box::new(move |m, p| match m {
            0 => skin(V(0.10, 0.74, 0.68).mix(V(0.03, 0.27, 0.62), step(0.9, -1.0, p.1 - p.0 * 0.45)), 0.05, 50.0),
            1 => skin(V(0.86, 0.90, 0.95), 0.06, 60.0),
            2 => skin(V(0.95, 0.97, 1.0), 0.09, 90.0),
            3 => skin(V(0.045, 0.055, 0.085), 0.12, 120.0),
            4 => skin(V(0.42, 0.47, 0.56), 0.35, 90.0),
            5 => { let q = own(p); let r = (q.0 * q.0 + q.1 * q.1).sqrt(); Skin { colour: V(0.02, 0.03, 0.09).mix(V(0.10, 0.36, 0.95), step(0.05, 0.13, r) * step(0.215, 0.15, r)), mirror: 0.20, gloss: 260.0, glow: 0.7 } }
            6 => Skin { colour: V(1.0, 0.34, 0.24), mirror: 0.05, gloss: 60.0, glow: 1.1 },
            _ => skin(V(0.70, 0.76, 0.85), 0.10, 70.0),
        }),
    }
}
/// The rounded outline of the tile, with soft edges towards the front.
fn tile(p: V) -> f32 {
    let r = 0.46;
    let q = (p.0.abs() - 1.0 + r, p.1.abs() - 0.98 + r);
    let flat = (q.0.max(0.0).powi(2) + q.1.max(0.0).powi(2)).sqrt() + q.0.max(q.1).min(0.0) - r;
    let e = 0.075;
    let (a, b) = (flat + e, (p.2 + 0.16).abs() - 0.16 + e);
    a.max(b).min(0.0) + (a.max(0.0).powi(2) + b.max(0.0).powi(2)).sqrt() - e
}

/// An entrance hall: glass door, gate with a face terminal, a camera at the wall. In greys: the
/// window lays the colours of its theme over it.
fn hall() -> World {
    World {
        sun: V(-0.42, 0.72, 0.55).unit(), far: 40.0, dusk: 0.12, beyond: Some(V(0.95, 0.95, 0.95)),
        solids: Box::new(|p| {
            let mut best = (p.1, 0);
            let mut put = |d: f32, m: usize| if d < best.0 { best = (d, m) };
            // Wall with a doorway.
            put(block(p - V(0.0, 5.2, -3.2), V(14.0, 5.6, 0.2), 0.01).max(-block(p - V(1.7, 1.1, -3.2), V(0.95, 1.35, 0.6), 0.03)), 1);
            put(block(p - V(1.7, 1.1, -3.12), V(1.05, 1.45, 0.16), 0.03).max(-block(p - V(1.7, 1.1, -3.1), V(0.92, 1.32, 0.9), 0.02)), 2);
            // The leaf stands open.
            let (s, c) = 0.95f32.sin_cos();
            let q = p - V(0.80, 1.18, -2.95);
            let q = V(q.0 * c - q.2 * s, q.1, q.0 * s + q.2 * c);
            put(block(q - V(0.88, 0.0, 0.0), V(0.86, 1.16, 0.045), 0.02), 3);
            put(rod(q, V(1.55, -0.25, 0.12), V(1.55, 0.25, 0.12), 0.03), 2);
            // Terminal beside the door.
            put(block(p - V(3.15, 1.45, -2.93), V(0.21, 0.36, 0.06), 0.05), 4);
            put(block(p - V(3.15, 1.52, -2.87), V(0.16, 0.23, 0.02), 0.015), 5);
            // Camera above.
            put(rod(p, V(-0.35, 3.05, -3.0), V(-0.35, 2.95, -2.6), 0.06), 2);
            put(rod(p, V(-0.42, 2.93, -2.75), V(-0.05, 2.74, -2.15), 0.15), 4);
            put((p - V(0.03, 2.70, -2.02)).len() - 0.115, 5);
            // Gates in front.
            for x in [-4.6f32, -2.7, -0.8] { put(block(p - V(x, 0.52, 0.2), V(0.16, 0.52, 0.95), 0.10), 4); put(block(p - V(x, 1.045, 0.2), V(0.10, 0.02, 0.8), 0.015), 5); }
            for x in [-4.44f32, -2.54] { put(block(p - V(x + 0.42, 0.62, 0.2), V(0.36, 0.34, 0.025), 0.02), 3); put(block(p - V(x + 1.16, 0.62, 0.2), V(0.36, 0.34, 0.025), 0.02), 3); }
            // Bench and plant.
            put(block(p - V(4.6, 0.48, -1.7), V(0.95, 0.09, 0.32), 0.06), 4);
            put(block(p - V(3.95, 0.2, -1.7), V(0.06, 0.22, 0.26), 0.02), 2); put(block(p - V(5.25, 0.2, -1.7), V(0.06, 0.22, 0.26), 0.02), 2);
            put(tube(V(p.0 + 5.3, p.2 + 2.2, p.1 - 0.32), 0.34, 0.32, 0.05), 4);
            for i in 0..11 {
                let (a, h) = (i as f32 * 2.4, 1.25 + 0.16 * (i % 5) as f32);
                let (x, z) = (a.cos() * 0.62, a.sin() * 0.42);
                let knee = V(-5.3 + x * 0.42, h, -2.2 + z * 0.42);
                put(rod(p, V(-5.3, 0.6, -2.2), knee, 0.035).min(rod(p, knee, V(-5.3 + x, h + 0.12, -2.2 + z), 0.085)), 6);
            }
            best
        }),
        skins: Box::new(|m, p| match m {
            0 => { let seam = |v: f32| step(0.0, 0.018, (v.rem_euclid(1.5) - 0.75).abs().min(1.0) - 0.0); skin(V(0.60, 0.61, 0.63) * (0.90 + 0.10 * seam(p.0) * seam(p.2)), 0.16, 40.0) }
            1 => skin(V(0.70, 0.71, 0.73), 0.0, 10.0),
            2 => skin(V(0.36, 0.38, 0.42), 0.15, 60.0),
            3 => skin(V(0.62, 0.66, 0.72), 0.34, 120.0),
            4 => skin(V(0.86, 0.87, 0.90), 0.06, 60.0),
            5 => skin(V(0.10, 0.11, 0.14), 0.22, 140.0),
            _ => skin(V(0.42, 0.44, 0.43), 0.0, 12.0),
        }),
    }
}

pub fn run(only: Option<&str>) -> Result<()> {
    let to = util::root().join("frontend/assets");
    if only != Some("hall") { icon_files(&to)? }
    if only != Some("icon") { hall_file(&to)? }
    Ok(())
}
fn byte(v: f32) -> u8 { (v * 255.0).round().clamp(0.0, 255.0) as u8 }
fn icon_files(to: &std::path::Path) -> Result<()> {
    let n = 1024;
    let shot = photograph(&icon(), (n, n), V(0.0, 0.42, 7.0), V(0.0, 0.03, 0.0), 3.12, 3);
    let big = RgbaImage::from_fn(n, n, |x, y| { let c = shot[(y * n + x) as usize]; Rgba([byte(c[0]), byte(c[1]), byte(c[2]), byte(c[3])]) });
    big.save(util::root().join("camera/app/icon-1024.png"))?;
    image::imageops::resize(&big, 256, 256, image::imageops::FilterType::Lanczos3).save(to.join("camera.png"))?;
    println!("  camera.png, camera/app/icon-1024.png");
    Ok(())
}
fn hall_file(to: &std::path::Path) -> Result<()> {
    let (w, h) = (1600, 1000);
    let shot = photograph(&hall(), (w, h), V(0.5, 2.5, 7.6), V(-0.15, 1.12, -2.0), 1.12, 2);
    let room = RgbImage::from_fn(w, h, |x, y| { let c = shot[(y * w + x) as usize]; let g = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]; Rgb([byte(g); 3]) });
    room.write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(std::fs::File::create(to.join("hall.jpg"))?, 82))?;
    println!("  hall.jpg");
    Ok(())
}
