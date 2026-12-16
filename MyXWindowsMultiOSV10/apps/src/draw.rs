//! Drawing with smooth edges, and text in the fonts of this computer.
use ab_glyph::{Font, FontVec, PxScale, ScaleFont};
use crate::theme::{mix, Palette};
use std::collections::HashMap;
use std::sync::OnceLock;
use tiny_skia::{Color, FillRule, LineCap, Paint, PathBuilder, Pixmap, Rect, Stroke, Transform};

pub type Rgb = u32;

struct Fonts {
    /// Text, bold text, monospace, bold monospace; each with the ones that stand in for missing letters.
    sets: [Vec<FontVec>; 4],
    /// The little pictures of shell prompts. Other fonts have quite different things at their numbers.
    icons: Option<FontVec>,
}

/// Numbers that each font fills as it likes.
fn own_use(ch: char) -> bool {
    matches!(ch as u32, 0xe000..=0xf8ff | 0xf0000..=0x10ffff)
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Face {
    Text = 0,
    Bold = 1,
    Mono = 2,
    MonoBold = 3,
}

fn fonts() -> &'static Fonts {
    static FONTS: OnceLock<Fonts> = OnceLock::new();
    FONTS.get_or_init(|| {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        let find = |names: &[&str], bold: bool| -> Vec<FontVec> {
            let weight = if bold { fontdb::Weight::BOLD } else { fontdb::Weight::NORMAL };
            names
                .iter()
                .filter_map(|n| db.query(&fontdb::Query { families: &[fontdb::Family::Name(n)], weight, ..Default::default() }))
                .filter_map(|id| db.with_face_data(id, |data, index| FontVec::try_from_vec_and_index(data.to_vec(), index).ok()).flatten())
                .collect()
        };
        let text = ["Segoe UI", "Malgun Gothic", "Segoe UI Symbol", "Noto Sans", "Noto Sans CJK KR", "Apple SD Gothic Neo", "DejaVu Sans"];
        let mono = ["Cascadia Mono", "Consolas", "Menlo", "DejaVu Sans Mono", "D2Coding", "Malgun Gothic", "Segoe UI Symbol", "Noto Sans CJK KR", "Apple SD Gothic Neo"];
        let named = |part: &str| db.faces().filter(|f| f.weight == fontdb::Weight::NORMAL && f.style == fontdb::Style::Normal).find(|f| f.families.iter().any(|n| n.0.contains(part))).map(|f| f.id);
        let icons = ["Nerd Font Mono", "Nerd Font", "NFM", "Powerline"].iter().find_map(|n| named(n)).and_then(|id| db.with_face_data(id, |data, index| FontVec::try_from_vec_and_index(data.to_vec(), index).ok()).flatten());
        Fonts { sets: [find(&text, false), find(&text, true), find(&mono, false), find(&mono, true)], icons }
    })
}

/// A picture to draw on: what the window shows.
pub struct Pix {
    pub map: Pixmap,
    letters: HashMap<(char, Face, u32), Letter>,
    /// The colours to draw with.
    pub t: Palette,
}

struct Letter {
    x: i32,
    y: i32,
    w: usize,
    cover: Vec<u8>,
    advance: f32,
}

fn paint(c: Rgb, a: u8) -> Paint<'static> {
    let mut p = Paint { anti_alias: true, ..Default::default() };
    p.set_color(Color::from_rgba8((c >> 16) as u8, (c >> 8) as u8, c as u8, a));
    p
}

impl Pix {
    pub fn new(w: u32, h: u32) -> Pix {
        Pix { map: Pixmap::new(w.max(1), h.max(1)).expect("a picture's size"), letters: HashMap::new(), t: Palette::default() }
    }
    pub fn resize(&mut self, w: u32, h: u32) {
        self.map = Pixmap::new(w.max(1), h.max(1)).expect("a picture's size");
    }
    pub fn size(&self) -> (f32, f32) {
        (self.map.width() as f32, self.map.height() as f32)
    }
    pub fn clear(&mut self, c: Rgb) {
        self.map.fill(Color::from_rgba8((c >> 16) as u8, (c >> 8) as u8, c as u8, 255));
    }
    /// A rectangle on whole pixels.
    pub fn rect(&mut self, x: f32, y: f32, w: f32, h: f32, c: Rgb) {
        // Edges between pixels can stop tiny-skia.
        if let Some(r) = Rect::from_ltrb(x.round(), y.round(), (x + w).round(), (y + h).round()) {
            self.map.fill_rect(r, &paint(c, 255), Transform::identity(), None);
        }
    }
    pub fn round(&mut self, x: f32, y: f32, w: f32, h: f32, r: f32, c: Rgb) {
        let r = r.min(w / 2.0).min(h / 2.0).max(0.0);
        let k = r * 0.5523;
        let mut p = PathBuilder::new();
        p.move_to(x + r, y);
        p.line_to(x + w - r, y);
        p.cubic_to(x + w - r + k, y, x + w, y + r - k, x + w, y + r);
        p.line_to(x + w, y + h - r);
        p.cubic_to(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h);
        p.line_to(x + r, y + h);
        p.cubic_to(x + r - k, y + h, x, y + h - r + k, x, y + h - r);
        p.line_to(x, y + r);
        p.cubic_to(x, y + r - k, x + r - k, y, x + r, y);
        p.close();
        if let Some(p) = p.finish() {
            self.map.fill_path(&p, &paint(c, 255), FillRule::Winding, Transform::identity(), None);
        }
    }
    pub fn poly(&mut self, pts: &[(f32, f32)], c: Rgb) {
        let mut p = PathBuilder::new();
        for (i, (x, y)) in pts.iter().enumerate() {
            if i == 0 { p.move_to(*x, *y) } else { p.line_to(*x, *y) }
        }
        p.close();
        if let Some(p) = p.finish() {
            self.map.fill_path(&p, &paint(c, 255), FillRule::Winding, Transform::identity(), None);
        }
    }
    /// The outline of a rectangle.
    pub fn frame(&mut self, x: f32, y: f32, w: f32, h: f32, width: f32, c: Rgb) {
        self.line(&[(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)], width, c);
    }
    /// A button; `main` is the one in the theme's colour.
    pub fn button(&mut self, (x, y, w, h): (f32, f32, f32, f32), label: &str, main: bool, usable: bool) {
        let t = self.t;
        let (back, mut text) = if main { (t.accent, t.accent_text) } else { (t.surface, t.text) };
        if !usable {
            text = mix(back, text, 0.4);
        }
        self.round(x, y, w, h, 7.0, if main { t.accent } else { t.border });
        self.round(x + 1.0, y + 1.0, w - 2.0, h - 2.0, 6.0, back);
        let size = (h * 0.48).min(16.0);
        self.centred(label, Face::Bold, size, x + w / 2.0, y + h / 2.0 + size * 0.35, text);
    }
    pub fn copy(&self) -> Pix {
        Pix { map: self.map.clone(), letters: HashMap::new(), t: self.t }
    }
    /// Puts another picture here, its top at row `y`.
    pub fn blit(&mut self, o: &Pix, y: u32) {
        let (w, ow) = (self.map.width() as usize * 4, o.map.width() as usize * 4);
        let n = w.min(ow);
        for (to, from) in self.map.data_mut().chunks_exact_mut(w).skip(y as usize).zip(o.map.data().chunks_exact(ow)) {
            to[..n].copy_from_slice(&from[..n]);
        }
    }
    pub fn oval(&mut self, cx: f32, cy: f32, rx: f32, ry: f32, c: Rgb) {
        let Some(r) = Rect::from_xywh(cx - rx, cy - ry, rx * 2.0, ry * 2.0) else { return };
        if let Some(p) = PathBuilder::from_oval(r) {
            self.map.fill_path(&p, &paint(c, 255), FillRule::Winding, Transform::identity(), None);
        }
    }
    pub fn ring(&mut self, cx: f32, cy: f32, rx: f32, ry: f32, width: f32, c: Rgb) {
        let Some(r) = Rect::from_xywh(cx - rx, cy - ry, rx * 2.0, ry * 2.0) else { return };
        if let Some(p) = PathBuilder::from_oval(r) {
            self.map.stroke_path(&p, &paint(c, 255), &Stroke { width, ..Default::default() }, Transform::identity(), None);
        }
    }
    pub fn line(&mut self, pts: &[(f32, f32)], width: f32, c: Rgb) {
        let mut p = PathBuilder::new();
        for (i, (x, y)) in pts.iter().enumerate() {
            if i == 0 { p.move_to(*x, *y) } else { p.line_to(*x, *y) }
        }
        if let Some(p) = p.finish() {
            self.map.stroke_path(&p, &paint(c, 255), &Stroke { width, line_cap: LineCap::Round, ..Default::default() }, Transform::identity(), None);
        }
    }

    fn letter(&mut self, ch: char, face: Face, size: f32) -> &Letter {
        self.letters.entry((ch, face, size.to_bits())).or_insert_with(|| {
            let set = &fonts().sets[face as usize];
            let found = if own_use(ch) { fonts().icons.as_ref().filter(|f| f.glyph_id(ch).0 != 0) } else { set.iter().find(|f| f.glyph_id(ch).0 != 0).or(set.first()) };
            let Some(f) = found else {
                return Letter { x: 0, y: 0, w: 0, cover: vec![], advance: size / 2.0 };
            };
            let scale = f.pt_to_px_scale(size * 0.75).unwrap_or(PxScale::from(size));
            let id = f.glyph_id(ch);
            let advance = f.as_scaled(scale).h_advance(id);
            let Some(o) = f.outline_glyph(id.with_scale(scale)) else { return Letter { x: 0, y: 0, w: 0, cover: vec![], advance } };
            let b = o.px_bounds();
            let w = b.width().ceil() as usize + 1;
            let mut cover = vec![0u8; w * (b.height().ceil() as usize + 1)];
            o.draw(|x, y, v| {
                if let Some(p) = cover.get_mut(y as usize * w + x as usize) {
                    *p = (v * 255.0).min(255.0) as u8;
                }
            });
            Letter { x: b.min.x.floor() as i32, y: b.min.y.floor() as i32, w, cover, advance }
        })
    }

    /// One letter with its left end at `x` and its base line at `y`; returns how far the next one is.
    pub fn glyph(&mut self, ch: char, face: Face, size: f32, x: f32, y: f32, c: Rgb) -> f32 {
        let (mw, mh) = (self.map.width() as i32, self.map.height() as i32);
        self.letter(ch, face, size);
        let l = &self.letters[&(ch, face, size.to_bits())];
        let (x0, y0) = (x.round() as i32 + l.x, y.round() as i32 + l.y);
        let rgb = [(c >> 16) as u8, (c >> 8) as u8, c as u8];
        let data = self.map.data_mut();
        for (i, a) in l.cover.iter().enumerate().filter(|(_, a)| **a > 0) {
            let (px, py) = (x0 + (i % l.w) as i32, y0 + (i / l.w) as i32);
            if px < 0 || py < 0 || px >= mw || py >= mh {
                continue;
            }
            let at = (py * mw + px) as usize * 4;
            for k in 0..3 {
                let d = data[at + k] as u32;
                data[at + k] = ((d * (255 - *a as u32) + rgb[k] as u32 * *a as u32 + 127) / 255) as u8;
            }
        }
        l.advance
    }
    pub fn width(&mut self, s: &str, face: Face, size: f32) -> f32 {
        s.chars().map(|ch| self.letter(ch, face, size).advance).sum()
    }
    pub fn text(&mut self, s: &str, face: Face, size: f32, mut x: f32, y: f32, c: Rgb) -> f32 {
        for ch in s.chars() {
            x += self.glyph(ch, face, size, x, y, c);
        }
        x
    }
    /// Text with its middle at `cx`.
    pub fn centred(&mut self, s: &str, face: Face, size: f32, cx: f32, y: f32, c: Rgb) {
        let w = self.width(s, face, size);
        self.text(s, face, size, cx - w / 2.0, y, c);
    }

    /// Rows `y..y+h` as the server wants them: 4 bytes a pixel, blue first.
    pub fn bgrx(&self, y: u32, h: u32) -> Vec<u8> {
        let w = self.map.width() as usize * 4;
        let mut v = self.map.data()[y as usize * w..(y + h) as usize * w].to_vec();
        v.chunks_exact_mut(4).for_each(|p| p.swap(0, 2));
        v
    }
}
