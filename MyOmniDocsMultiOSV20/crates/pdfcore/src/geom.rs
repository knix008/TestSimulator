//! Page geometry: user space (PDF, y up) <-> view space (top-left origin, y down, rotation applied).

use crate::obj::Model;

#[derive(Clone, Copy, Debug)]
pub struct View {
    /// Crop box intersected with the media box, in user space.
    pub bx: [f64; 4],
    pub rot: i32,
}

impl View {
    pub fn of(m: &Model, page: u32) -> View {
        let d = m.dict(page);
        let media = d.and_then(|d| m.rect(d.get("MediaBox"))).unwrap_or([0.0, 0.0, 612.0, 792.0]);
        let crop = d.and_then(|d| m.rect(d.get("CropBox"))).unwrap_or(media);
        let mut bx = [crop[0].max(media[0]), crop[1].max(media[1]), crop[2].min(media[2]), crop[3].min(media[3])];
        if bx[2] - bx[0] < 1e-3 || bx[3] - bx[1] < 1e-3 {
            bx = media;
        }
        let rot = d.and_then(|d| m.rnum(d.get("Rotate"))).unwrap_or(0.0) as i32;
        View { bx, rot: rot.rem_euclid(360) / 90 * 90 }
    }
    pub fn base(&self) -> (f64, f64) {
        (self.bx[2] - self.bx[0], self.bx[3] - self.bx[1])
    }
    /// Width and height as shown (after rotation).
    pub fn size(&self) -> (f64, f64) {
        let (w, h) = self.base();
        if self.rot == 90 || self.rot == 270 { (h, w) } else { (w, h) }
    }
    pub fn to_view(self, x: f64, y: f64) -> (f64, f64) {
        let (w, h) = self.base();
        let (ux, uy) = (x - self.bx[0], self.bx[3] - y);
        match self.rot {
            90 => (h - uy, ux),
            180 => (w - ux, h - uy),
            270 => (uy, w - ux),
            _ => (ux, uy),
        }
    }
    pub fn to_user(self, vx: f64, vy: f64) -> (f64, f64) {
        let (w, h) = self.base();
        let (ux, uy) = match self.rot {
            90 => (vy, h - vx),
            180 => (w - vx, h - vy),
            270 => (w - vy, vx),
            _ => (vx, vy),
        };
        (ux + self.bx[0], self.bx[3] - uy)
    }
    /// View rect [x,y,w,h] -> user rect [x0,y0,x1,y1].
    pub fn rect_to_user(&self, r: [f64; 4]) -> [f64; 4] {
        let (a, b) = self.to_user(r[0], r[1]);
        let (c, d) = self.to_user(r[0] + r[2], r[1] + r[3]);
        [a.min(c), b.min(d), a.max(c), b.max(d)]
    }
    /// User rect [x0,y0,x1,y1] -> view rect [x,y,w,h].
    pub fn rect_to_view(&self, r: [f64; 4]) -> [f64; 4] {
        let (a, b) = self.to_view(r[0], r[1]);
        let (c, d) = self.to_view(r[2], r[3]);
        [a.min(c), b.min(d), (a - c).abs(), (b - d).abs()]
    }
    /// Matrix mapping a y-up space aligned with the view (origin at the view's bottom-left) into user space.
    pub fn up_matrix(&self) -> [f64; 6] {
        let (_, vh) = self.size();
        let (ox, oy) = self.to_user(0.0, vh);
        let (ax, ay) = self.to_user(1.0, vh);
        let (bx, by) = self.to_user(0.0, vh - 1.0);
        [ax - ox, ay - oy, bx - ox, by - oy, ox, oy]
    }
    /// The rotation part of [`Self::up_matrix`], for appearance streams.
    pub fn rot_matrix(&self) -> [f64; 6] {
        let m = self.up_matrix();
        [m[0], m[1], m[2], m[3], 0.0, 0.0]
    }
}
