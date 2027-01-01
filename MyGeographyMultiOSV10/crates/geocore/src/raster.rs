//! A grid of heights over a region. Row 0 is the north edge, column 0 the west edge; the outer
//! columns and rows lie on the edges themselves.
use crate::geo::Region;

#[derive(Clone, Debug)]
pub struct Grid {
    pub region: Region,
    pub nx: usize,
    pub ny: usize,
    pub z: Vec<f32>,
}

impl Grid {
    pub fn cell(&self) -> [f64; 2] {
        [self.region.w / (self.nx - 1) as f64, self.region.h / (self.ny - 1) as f64]
    }
    /// Column and row, with fractions, of metres east and north of the middle.
    pub fn place(&self, x: f64, y: f64) -> [f64; 2] {
        let [cx, cy] = self.cell();
        [(x + self.region.w / 2.0) / cx, (self.region.h / 2.0 - y) / cy]
    }
    pub fn xy(&self, i: usize, j: usize) -> [f64; 2] {
        let [cx, cy] = self.cell();
        [i as f64 * cx - self.region.w / 2.0, self.region.h / 2.0 - j as f64 * cy]
    }
    pub fn inside(&self, x: f64, y: f64) -> bool {
        x.abs() <= self.region.w / 2.0 + 1e-6 && y.abs() <= self.region.h / 2.0 + 1e-6
    }
    /// The height at a place in metres from the middle; outside, that of the nearest edge.
    pub fn at(&self, x: f64, y: f64) -> f64 {
        let [u, v] = self.place(x, y);
        sample(&self.z, self.nx, self.ny, u, v)
    }
    pub fn range(&self) -> [f32; 2] {
        self.z.iter().fold([f32::MAX, f32::MIN], |[a, b], z| [a.min(*z), b.max(*z)])
    }
    /// The rise to the east and to the north, per metre, at a point of the grid.
    pub fn slope(&self, i: usize, j: usize) -> [f32; 2] {
        let [cx, cy] = self.cell();
        let g = |i: usize, j: usize| self.z[j * self.nx + i];
        let (a, b) = (i.saturating_sub(1), (i + 1).min(self.nx - 1));
        let (n, s) = (j.saturating_sub(1), (j + 1).min(self.ny - 1));
        [(g(b, j) - g(a, j)) / ((b - a) as f32 * cx as f32), (g(i, n) - g(i, s)) / ((s - n) as f32 * cy as f32)]
    }
}

/// Between four values of a grid.
pub fn sample(z: &[f32], nx: usize, ny: usize, u: f64, v: f64) -> f64 {
    let (u, v) = (u.clamp(0.0, (nx - 1) as f64), v.clamp(0.0, (ny - 1) as f64));
    let (i, j) = ((u as usize).min(nx.saturating_sub(2)), (v as usize).min(ny.saturating_sub(2)));
    let (a, b) = (u - i as f64, v - j as f64);
    let g = |i: usize, j: usize| f64::from(z[j.min(ny - 1) * nx + i.min(nx - 1)]);
    (g(i, j) * (1.0 - a) + g(i + 1, j) * a) * (1.0 - b) + (g(i, j + 1) * (1.0 - a) + g(i + 1, j + 1) * a) * b
}
