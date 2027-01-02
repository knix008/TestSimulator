//! Heights from picture tiles: which tiles a region needs, what their colours mean, and the grid
//! they make together. A missing tile is made good by a coarser one above it.
use crate::geo::Region;
use crate::import::Own;
use crate::raster::Grid;
use crate::R;
use std::collections::HashMap;

/// How a tile writes heights into colours.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Code {
    Terrarium,
    Mapbox,
    Gsi,
}
impl Code {
    pub fn named(n: &str) -> R<Code> {
        Ok(match n {
            "terrarium" => Code::Terrarium,
            "mapbox" => Code::Mapbox,
            "gsi" => Code::Gsi,
            _ => return Err("unknown height encoding".into()),
        })
    }
    fn height(self, [r, g, b, a]: [u8; 4]) -> f32 {
        let (r, g, b) = (f64::from(r), f64::from(g), f64::from(b));
        if a == 0 {
            return f32::NAN;
        }
        (match self {
            Code::Terrarium => r * 256.0 + g + b / 256.0 - 32768.0,
            Code::Mapbox => (r * 65536.0 + g * 256.0 + b) * 0.1 - 10000.0,
            Code::Gsi => {
                let x = r * 65536.0 + g * 256.0 + b;
                if x == 8_388_608.0 { f64::NAN } else if x < 8_388_608.0 { x * 0.01 } else { (x - 16_777_216.0) * 0.01 }
            }
        }) as f32
    }
}

pub fn decode(code: Code, bytes: &[u8]) -> R<(usize, Vec<f32>)> {
    let p = image::load_from_memory(bytes).map_err(|_| "the height tile cannot be read")?.to_rgba8();
    if p.width() != p.height() || p.width() == 0 {
        return Err("the height tile is not square".into());
    }
    Ok((p.width() as usize, p.pixels().map(|p| code.height(p.0)).collect()))
}

/// Metres on the ground for one pixel of zoom `z`.
fn pixel(r: &Region, z: u32, size: usize) -> f64 {
    r.scale()[0] / (size as f64 * f64::from(1u32 << z))
}

/// The tiles of zoom `z` under a region: x0, y0, x1, y1 (both ends belong to it). x may lie beyond the
/// edge of the map, where it goes on from the other side.
pub fn span(r: &Region, z: u32) -> [i64; 4] {
    let n = f64::from(1u32 << z);
    let b = r.bounds();
    let y = |v: f64| ((v * n).floor() as i64).clamp(0, n as i64 - 1);
    // An edge that lies just on a line between tiles needs no more.
    [(b[0] * n + 1e-9).floor() as i64, y(b[1] + 1e-12), (b[2] * n - 1e-9).floor() as i64, y(b[3] - 1e-12)]
}

/// The zoom whose pixels are as fine as the grid wants them, within `most` tiles.
pub fn zoom(r: &Region, spacing: f64, size: usize, max: u32, most: i64) -> u32 {
    let mut z = (0..=max).find(|z| pixel(r, *z, size) <= spacing * 1.01).unwrap_or(max);
    while z > 0 {
        let [a, b, c, d] = span(r, z);
        if (c - a + 1) * (d - b + 1) <= most {
            break;
        }
        z -= 1;
    }
    z
}

/// Tiles on their way to becoming a grid.
pub struct Mosaic {
    pub region: Region,
    pub z: u32,
    size: usize,
    /// The first tile, and how many pixels there are.
    x0: i64,
    y0: i64,
    w: usize,
    h: usize,
    v: Vec<f32>,
    /// The zoom each pixel came from, plus one; 0: nothing yet.
    from: Vec<u8>,
}

impl Mosaic {
    pub fn new(region: Region, z: u32, size: usize) -> R<Mosaic> {
        let [x0, y0, x1, y1] = span(&region, z);
        let (w, h) = ((x1 - x0 + 1) as usize * size, (y1 - y0 + 1) as usize * size);
        if w * h > 80_000_000 {
            return Err("the area needs too many tiles".into());
        }
        Ok(Mosaic { region, z, size, x0, y0, w, h, v: vec![f32::NAN; w * h], from: vec![0; w * h] })
    }

    /// A tile of this zoom or a coarser one; finer pixels that are there already stay.
    pub fn tile(&mut self, z: u32, x: i64, y: i64, n: usize, data: &[f32]) {
        if z > self.z || data.len() != n * n {
            return;
        }
        let k = 1i64 << (self.z - z);
        let (size, mark) = (self.size as i64, z as u8 + 1);
        // Where the tile lies among our pixels; the same tile may be there twice across the date line.
        let world = 1i64 << self.z;
        for turn in -1..=1 {
            let (px, py) = ((x * k + turn * world - self.x0) * size, (y * k - self.y0) * size);
            let (ax, bx) = (px.max(0), (px + k * size).min(self.w as i64));
            let (ay, by) = (py.max(0), (py + k * size).min(self.h as i64));
            let f = n as f64 / (k * size) as f64;
            for j in ay..by {
                for i in ax..bx {
                    let at = j as usize * self.w + i as usize;
                    if self.from[at] >= mark {
                        continue;
                    }
                    let h = if f == 1.0 {
                        data[(j - py) as usize * n + (i - px) as usize]
                    } else {
                        crate::raster::sample(data, n, n, ((i - px) as f64 + 0.5) * f - 0.5, ((j - py) as f64 + 0.5) * f - 0.5) as f32
                    };
                    if h.is_finite() {
                        self.v[at] = h;
                        self.from[at] = mark;
                    }
                }
            }
        }
    }

    /// A smooth curve through the sixteen pixels around; fewer where some are missing.
    fn smooth(&self, u: f64, v: f64) -> f32 {
        let (u, v) = (u - 0.5, v - 0.5);
        let (i, j) = (u.floor(), v.floor());
        let (a, b) = ((u - i) as f32, (v - j) as f32);
        let w = |t: f32| [((-0.5 * t + 1.0) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1.0, ((-1.5 * t + 2.0) * t + 0.5) * t, (0.5 * t - 0.5) * t * t];
        let (wa, wb) = (w(a), w(b));
        let g = |di: i64, dj: i64| self.v[(j as i64 + dj).clamp(0, self.h as i64 - 1) as usize * self.w + (i as i64 + di).clamp(0, self.w as i64 - 1) as usize];
        let mut sum = 0.0;
        for (dj, y) in wb.iter().enumerate() {
            for (di, x) in wa.iter().enumerate() {
                sum += x * y * g(di as i64 - 1, dj as i64 - 1);
            }
        }
        if sum.is_finite() {
            return sum;
        }
        let (mut s, mut t) = (0.0, 0.0);
        for (di, dj, k) in [(0, 0, (1.0 - a) * (1.0 - b)), (1, 0, a * (1.0 - b)), (0, 1, (1.0 - a) * b), (1, 1, a * b)] {
            let h = g(di, dj);
            if h.is_finite() {
                s += h * (k + 1e-6);
                t += k + 1e-6;
            }
        }
        if t > 0.0 { s / t } else { f32::NAN }
    }

    /// The grid, with the user's own heights over it where there are some. Answers the share of
    /// points that had no height and were made up from their neighbours, and that of points mended.
    pub fn grid(&self, nx: usize, ny: usize, own: &[Own]) -> R<(Grid, f64, f64)> {
        let b = self.region.bounds();
        let n = f64::from(1u32 << self.z) * self.size as f64;
        let (ox, oy) = (self.x0 as f64 * self.size as f64, self.y0 as f64 * self.size as f64);
        let mut z = Vec::with_capacity(nx * ny);
        for j in 0..ny {
            let y = b[1] + (b[3] - b[1]) * j as f64 / (ny - 1) as f64;
            for i in 0..nx {
                let x = b[0] + (b[2] - b[0]) * i as f64 / (nx - 1) as f64;
                z.push(self.smooth(x * n - ox, y * n - oy));
            }
        }
        let mut g = Grid { region: self.region, nx, ny, z };
        let wrong = mend(&mut g);
        over(&mut g, own);
        let holes = (fill(&mut g.z, nx, ny) - wrong).max(0.0);
        Ok((g, holes, wrong))
    }
}

/// Heights from the user's files, over what is there.
pub fn over(g: &mut Grid, own: &[Own]) {
    for o in own {
        for j in 0..g.ny {
            for i in 0..g.nx {
                let [x, y] = g.xy(i, j);
                let [lon, lat] = g.region.to_lonlat(x, y);
                if let Some(h) = o.at(lon, lat) {
                    g.z[j * g.nx + i] = h;
                }
            }
        }
    }
}

/// Takes out what no land can be: walls and trenches of a few metres' width and hundreds of metres'
/// height, as the seams of the services' data have them (one runs along 127° E). A point is one if
/// the ground on both sides of it, sixty metres away, lies six times as far below (or above) it.
/// Answers the share of points that were emptied.
pub fn mend(g: &mut Grid) -> f64 {
    let [cx, cy] = g.cell();
    let cell = cx.max(cy);
    let r = ((60.0 / cell).ceil() as i64).max(3);
    let most = (r as f64 * cell * 6.0) as f32;
    let (nx, ny) = (g.nx as i64, g.ny as i64);
    let z = g.z.clone();
    let at = |i: i64, j: i64| if i < 0 || j < 0 || i >= nx || j >= ny { f32::NAN } else { z[(j * nx + i) as usize] };
    // How far a point stands out from both sides; NaN never does.
    let out = |i: i64, j: i64| {
        let h = at(i, j);
        [[1, 0], [0, 1], [1, 1], [1, -1]].iter().map(|[a, b]| {
            let (p, q) = (h - at(i - a * r, j - b * r), h - at(i + a * r, j + b * r));
            if p * q > 0.0 { p.abs().min(q.abs()) } else { 0.0 }
        }).fold(0.0, f32::max)
    };
    let mut bad = vec![false; z.len()];
    let mut open: Vec<(i64, i64)> = vec![];
    for j in 0..ny {
        for i in 0..nx {
            if out(i, j) > most {
                bad[(j * nx + i) as usize] = true;
                open.push((i, j));
            }
        }
    }
    // What hangs on it and still stands out goes with it.
    while let Some((i, j)) = open.pop() {
        for (a, b) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
            let (x, y) = (i + a, j + b);
            if x >= 0 && y >= 0 && x < nx && y < ny && !bad[(y * nx + x) as usize] && out(x, y) > most / 9.0 {
                bad[(y * nx + x) as usize] = true;
                open.push((x, y));
            }
        }
    }
    let mut n = 0;
    for (z, b) in g.z.iter_mut().zip(&bad) {
        if *b {
            *z = f32::NAN;
            n += 1;
        }
    }
    n as f64 / z.len() as f64
}

/// Gives every hole the mean of its rim, ring by ring. Answers the share that was missing.
pub fn fill(z: &mut [f32], nx: usize, ny: usize) -> f64 {
    let all = z.len() as f64;
    let mut open: Vec<usize> = (0..z.len()).filter(|i| !z[*i].is_finite()).collect();
    let share = open.len() as f64 / all;
    if open.len() == z.len() {
        z.fill(0.0);
        return share;
    }
    while !open.is_empty() {
        let found: Vec<(usize, f32)> = open
            .iter()
            .filter_map(|&at| {
                let (i, j) = (at % nx, at / nx);
                let (mut s, mut n) = (0.0, 0.0);
                for y in j.saturating_sub(1)..=(j + 1).min(ny - 1) {
                    for x in i.saturating_sub(1)..=(i + 1).min(nx - 1) {
                        let h = z[y * nx + x];
                        if h.is_finite() {
                            s += h;
                            n += 1.0;
                        }
                    }
                }
                (n > 0.0).then(|| (at, s / n))
            })
            .collect();
        for (at, h) in &found {
            z[*at] = *h;
        }
        open.retain(|i| !z[*i].is_finite());
    }
    share
}

/// Heights as a picture tile, for the tests' own server.
pub fn encode_terrarium(size: u32, height: impl Fn(u32, u32) -> f64) -> Vec<u8> {
    let p = image::RgbImage::from_fn(size, size, |x, y| {
        let v = ((height(x, y) + 32768.0) * 256.0).round() as u32;
        image::Rgb([(v >> 16) as u8, (v >> 8) as u8, v as u8])
    });
    let mut out = std::io::Cursor::new(vec![]);
    p.write_to(&mut out, image::ImageFormat::Png).expect("a picture in memory");
    out.into_inner()
}

/// A picture tile, for the same server.
pub fn encode_picture(size: u32, colour: impl Fn(u32, u32) -> [u8; 4]) -> Vec<u8> {
    let p = image::RgbaImage::from_fn(size, size, |x, y| image::Rgba(colour(x, y)));
    let mut out = std::io::Cursor::new(vec![]);
    p.write_to(&mut out, image::ImageFormat::Png).expect("a picture in memory");
    out.into_inner()
}

/// How many cells a grid gets on each side: `n` on the longer one.
pub fn sides(r: &Region, n: usize) -> (usize, usize) {
    let k = r.w.max(r.h);
    let f = |v: f64| ((n - 1) as f64 * v / k).round().max(8.0) as usize + 1;
    (f(r.w), f(r.h))
}

/// The tiles for a labels or building layer: their zoom and numbers.
pub fn tiles(r: &Region, z: u32) -> Vec<[i64; 2]> {
    let [a, b, c, d] = span(r, z);
    let n = 1i64 << z;
    let mut l: HashMap<[i64; 2], ()> = HashMap::new();
    let mut out = vec![];
    for y in b..=d {
        for x in a..=c {
            let t = [x.rem_euclid(n), y];
            if l.insert(t, ()).is_none() {
                out.push(t);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seams_of_the_data_are_mended_and_cliffs_stay() {
        let n = 200;
        // Rolling hills, a cliff of 800 m in two steps, a peak, and a wall with a trench beside it.
        let land = |k: usize| { let (i, j) = ((k % n) as f64, (k / n) as f64); 300.0 + 80.0 * (i / 17.0).sin() * (j / 23.0).cos() + if i > 150.0 { 800.0 } else { 0.0 } + (600.0 - 12.0 * (i - 60.0).hypot(j - 60.0)).max(0.0) };
        let mut g = Grid { region: Region { lon: 127.0, lat: 37.5, w: 1990.0, h: 1990.0 }, nx: n, ny: n, z: (0..n * n).map(|k| land(k) as f32).collect() };
        assert_eq!(mend(&mut g), 0.0);
        for j in 30..n {
            for (i, h) in [(100, 200.0), (101, 660.0), (102, -5200.0), (103, 650.0)] { g.z[j * n + i] = (land(j * n + i) + h) as f32; }
        }
        assert!(mend(&mut g) > 0.01);
        fill(&mut g.z, n, n);
        for j in 30..n {
            for i in 95..110 { assert!((f64::from(g.z[j * n + i]) - land(j * n + i)).abs() < 40.0, "{i} {j}: {}", g.z[j * n + i]); }
        }
    }
    #[test]
    fn colours_mean_heights() {
        assert_eq!(Code::Terrarium.height([128, 0, 0, 255]), 0.0);
        assert!((Code::Terrarium.height([134, 200, 128, 255]) - 1736.5).abs() < 1e-3);
        assert!((Code::Mapbox.height([1, 134, 160, 255]) - 0.0).abs() < 1e-3);
        assert_eq!(Code::Gsi.height([0, 0, 100, 255]), 1.0);
        assert_eq!(Code::Gsi.height([255, 255, 156, 255]), -1.0);
        assert!(Code::Gsi.height([128, 0, 0, 255]).is_nan());
        assert!(Code::Terrarium.height([1, 2, 3, 0]).is_nan());
    }

    /// Heights that are a plane in the map's square come back exactly, whatever the zoom.
    fn plane(z: u32, x: i64, y: i64, n: usize) -> Vec<f32> {
        let w = f64::from(1u32 << z) * n as f64;
        (0..n * n).map(|k| ((((x * n as i64) as f64 + (k % n) as f64 + 0.5) / w - 0.87) * 1e6 + (((y * n as i64) as f64 + (k / n) as f64 + 0.5) / w - 0.38) * 5e5) as f32).collect()
    }
    fn near(g: &Grid) {
        let b = g.region.bounds();
        for j in 0..g.ny {
            for i in 0..g.nx {
                let x = b[0] + (b[2] - b[0]) * i as f64 / (g.nx - 1) as f64;
                let y = b[1] + (b[3] - b[1]) * j as f64 / (g.ny - 1) as f64;
                let want = (x - 0.87) * 1e6 + (y - 0.38) * 5e5;
                assert!((f64::from(g.z[j * g.nx + i]) - want).abs() < 0.3, "{i} {j}: {} {want}", g.z[j * g.nx + i]);
            }
        }
    }
    #[test]
    fn tiles_join_without_seams() {
        let r = Region { lon: 128.0, lat: 38.0, w: 9000.0, h: 7000.0 };
        let z = zoom(&r, 9000.0 / 256.0, 256, 15, 400);
        assert_eq!(z, 12);
        let mut m = Mosaic::new(r, z, 256).unwrap();
        // The outermost pixels are held, so give the tiles around it as well.
        for [x, y] in tiles(&r, z) {
            m.tile(z, x, y, 256, &plane(z, x, y, 256));
        }
        let (g, holes, _) = m.grid(65, 51, &[]).unwrap();
        assert_eq!(holes, 0.0);
        near(&g);
    }
    #[test]
    fn a_coarser_tile_stands_in() {
        let r = Region { lon: 128.0, lat: 38.0, w: 3000.0, h: 3000.0 };
        let mut m = Mosaic::new(r, 13, 256).unwrap();
        let t = tiles(&r, 13);
        m.tile(13, t[0][0], t[0][1], 256, &plane(13, t[0][0], t[0][1], 256));
        for [x, y] in tiles(&r, 9) {
            m.tile(9, x, y, 256, &plane(9, x, y, 256));
        }
        let (g, holes, _) = m.grid(33, 33, &[]).unwrap();
        assert_eq!(holes, 0.0);
        near(&g);
    }
    #[test]
    fn holes_are_filled_from_their_rim() {
        let mut z = vec![10.0; 100];
        for i in [44, 45, 54, 55] {
            z[i] = f32::NAN;
        }
        assert_eq!(fill(&mut z, 10, 10), 0.04);
        assert!(z.iter().all(|h| (h - 10.0).abs() < 1e-5));
        let mut none = vec![f32::NAN; 9];
        assert_eq!(fill(&mut none, 3, 3), 1.0);
        assert!(none.iter().all(|h| *h == 0.0));
    }
}
