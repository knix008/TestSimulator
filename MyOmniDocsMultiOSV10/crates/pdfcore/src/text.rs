//! Text extraction with positions, built on the interpreter's glyph callbacks.

use hayro::hayro_interpret::font::GlyphRun;
use hayro::hayro_interpret::hayro_cmap::{BfString, WritingMode};
use hayro::hayro_interpret::util::TransformExt;
use hayro::hayro_interpret::{
    interpret_page, BlendMode, ClipPath, Context, Device, DrawMode, DrawProps, Image, ImageDrawProps,
    InterpreterCache, RenderContent, SoftMask,
};
use hayro::hayro_syntax::page::Page;
use hayro::kurbo::{BezPath, Point, Rect};
use serde_json::{json, Value};

/// One glyph in view space.
#[derive(Clone, Debug)]
pub struct Glyph {
    pub text: String,
    /// Baseline origin.
    pub ox: f64,
    pub oy: f64,
    /// Unit baseline direction.
    pub dx: f64,
    pub dy: f64,
    pub size: f64,
    /// Advance along the baseline.
    pub adv: f64,
    pub vertical: bool,
}

/// A character with its box in view space (x, y, w, h).
#[derive(Clone, Debug)]
pub struct Ch {
    pub c: char,
    pub rect: [f64; 4],
}

/// A run of text on one line.
#[derive(Clone, Debug)]
pub struct Item {
    pub chars: Vec<Ch>,
    pub size: f64,
    pub vertical: bool,
    /// First glyph's baseline origin and the baseline direction, for merging and line grouping.
    pub ox: f64,
    pub oy: f64,
    pub dx: f64,
    pub dy: f64,
}

impl Item {
    pub fn text(&self) -> String {
        self.chars.iter().map(|c| c.c).collect()
    }
    pub fn bbox(&self) -> [f64; 4] {
        union(self.chars.iter().map(|c| c.rect))
    }
    pub fn to_json(&self) -> Value {
        let b = self.bbox();
        json!({
            "str": self.text(), "x": r2(b[0]), "y": r2(b[1]), "w": r2(b[2]), "h": r2(b[3]),
            "size": r2(self.size), "dir": if self.vertical { "ttb" } else if crate::shape::from_right(&self.text()) { "rtl" } else { "ltr" },
        })
    }
}

pub fn r2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

pub fn union(it: impl Iterator<Item = [f64; 4]>) -> [f64; 4] {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for r in it {
        x0 = x0.min(r[0]);
        y0 = y0.min(r[1]);
        x1 = x1.max(r[0] + r[2]);
        y1 = y1.max(r[1] + r[3]);
    }
    if x0 > x1 { [0.0; 4] } else { [x0, y0, x1 - x0, y1 - y0] }
}

/// Letters drawn again in (nearly) the same place — outlined, bold by a second drawing, with a glow or
/// a shadow — are one letter of text. Finds the earlier one.
#[derive(Default)]
pub struct Seen(std::collections::HashMap<(u64, i64, i64), usize>);

impl Seen {
    /// The letter `text` of `size` at (x, y): the number of the same one drawn there before, else it is kept as `n`.
    pub fn twin(&mut self, text: &str, size: f64, x: f64, y: f64, n: usize) -> Option<usize> {
        use std::hash::{Hash, Hasher};
        let mut h = std::hash::DefaultHasher::new();
        (text, (size * 4.0).round() as i64).hash(&mut h);
        let key = h.finish();
        let cell = (size * 0.1).max(0.02);
        let (cx, cy) = ((x / cell).floor() as i64, (y / cell).floor() as i64);
        for dx in -1..=1 {
            for dy in -1..=1 {
                if let Some(i) = self.0.get(&(key, cx + dx, cy + dy)) {
                    return Some(*i);
                }
            }
        }
        self.0.insert((key, cx, cy), n);
        None
    }
}

struct TextDevice {
    glyphs: Vec<Glyph>,
    seen: Seen,
}

impl<'a> Device<'a> for TextDevice {
    fn draw_path(&mut self, _: &BezPath, _: DrawProps<'a>, _: &DrawMode) {}
    fn push_clip_path(&mut self, _: &ClipPath) {}
    fn push_transparency_group(&mut self, _: f32, _: Option<SoftMask<'a>>, _: BlendMode, _: bool, _: bool) {}
    fn draw_image(&mut self, _: Image<'a, '_>, _: ImageDrawProps<'a>) {}
    fn pop_clip(&mut self) {}
    fn pop_transparency_group(&mut self) {}
    fn draw_glyph_run(&mut self, run: &GlyphRun<'_, 'a>, props: DrawProps<'a>, _: &DrawMode) {
        let vertical = run.writing_mode() == WritingMode::Vertical;
        for g in run.glyphs() {
            let text = match g.as_unicode() {
                Some(BfString::Char(c)) => c.to_string(),
                Some(BfString::String(s)) => s,
                None => continue,
            };
            if text.chars().all(|c| c == '\0') {
                continue;
            }
            let m = props.transform * g.transform();
            let o = m * Point::new(0.0, 0.0);
            let up = m * Point::new(0.0, 1000.0) - o;
            let base = m * Point::new(1000.0, 0.0) - o;
            let size = up.hypot();
            let blen = base.hypot();
            if size < 1e-6 || blen < 1e-6 {
                continue;
            }
            let adv_units = match &**g {
                hayro::hayro_interpret::font::Glyph::Outline(o) => o.advance_width(),
                hayro::hayro_interpret::font::Glyph::Type3(t) => t.advance_width(),
            }
            .filter(|w| *w > 0.0)
            .unwrap_or(500.0) as f64;
            let (dx, dy) = (base.x / blen, base.y / blen);
            let (gx, gy, adv) = if vertical {
                // Vertical glyphs advance down the page by one em.
                (o.x, o.y, size)
            } else {
                (o.x, o.y, adv_units / 1000.0 * blen)
            };
            if self.seen.twin(&text, size, gx, gy, self.glyphs.len()).is_some() {
                continue;
            }
            self.glyphs.push(Glyph { text, ox: gx, oy: gy, dx, dy, size, adv, vertical });
        }
    }
}

/// Collect the glyphs of a page in view space (points, top-left origin, rotation applied).
pub fn page_glyphs(page: &Page<'_>) -> Vec<Glyph> {
    let cache = InterpreterCache::new();
    let settings = crate::substitute::settings(RenderContent::PAGE);
    let (w, h) = page.render_dimensions();
    let transform = page.initial_transform(true).to_kurbo();
    let bbox = Rect::new(-1e5, -1e5, w as f64 + 1e5, h as f64 + 1e5);
    let mut ctx = Context::new(transform, bbox, &cache, page.xref(), settings);
    let mut dev = TextDevice { glyphs: Vec::new(), seen: Seen::default() };
    interpret_page(page, &mut ctx, &mut dev);
    dev.glyphs
}

fn glyph_rect(g: &Glyph) -> [f64; 4] {
    if g.vertical {
        return [g.ox, g.oy - g.size, g.size, g.size];
    }
    // Box from 0.2 em below to 0.8 em above the baseline, along the baseline direction.
    let (nx, ny) = (g.dy, -g.dx); // "up" in view space (y down)
    let pts = [
        (g.ox - nx * 0.2 * g.size, g.oy - ny * 0.2 * g.size),
        (g.ox + nx * 0.8 * g.size, g.oy + ny * 0.8 * g.size),
    ];
    let (ex, ey) = (g.dx * g.adv, g.dy * g.adv);
    let mut x0 = f64::MAX;
    let mut y0 = f64::MAX;
    let mut x1 = f64::MIN;
    let mut y1 = f64::MIN;
    for (px, py) in pts {
        for (qx, qy) in [(px, py), (px + ex, py + ey)] {
            x0 = x0.min(qx);
            y0 = y0.min(qy);
            x1 = x1.max(qx);
            y1 = y1.max(qy);
        }
    }
    [x0, y0, x1 - x0, y1 - y0]
}

/// Merge glyphs into runs of text in drawing order, inserting spaces at visible gaps.
pub fn items(glyphs: &[Glyph]) -> Vec<Item> {
    let mut out: Vec<Item> = Vec::new();
    let mut end = (0.0f64, 0.0f64); // where the last glyph ended
    let mut began = (0.0f64, 0.0f64);
    for g in glyphs {
        let rect = glyph_rect(g);
        let mut new_item = true;
        let mut space = false;
        if let Some(cur) = out.last() {
            let same_dir = cur.vertical == g.vertical && (cur.dx * g.dx + cur.dy * g.dy) > 0.99;
            let size_ok = (cur.size - g.size).abs() <= cur.size.max(g.size) * 0.4;
            if same_dir && size_ok {
                let (vx, vy) = (g.ox - end.0, g.oy - end.1);
                let (along, across) = if g.vertical {
                    (vy, vx)
                } else {
                    (vx * g.dx + vy * g.dy, -vx * g.dy + vy * g.dx)
                };
                let s = g.size.max(cur.size);
                // Letters drawn one to the left of the other: the gap is on their other side.
                let runs_left = !g.vertical && cur.chars.last().is_some_and(|c| crate::shape::rtl(c.c)) | g.text.chars().any(crate::shape::rtl);
                let back = (began.0 - g.ox) * g.dx + (began.1 - g.oy) * g.dy - g.adv;
                let along = if runs_left && along < -s * 0.05 && back > -s * 0.6 { back } else { along };
                if across.abs() < s * 0.5 && along > -s * 0.6 && along < s * 3.0 {
                    new_item = false;
                    let starts_blank = g.text.starts_with(char::is_whitespace);
                    let ends_blank = cur.chars.last().is_some_and(|c| c.c.is_whitespace());
                    space = along > s * 0.18 && !starts_blank && !ends_blank;
                }
            }
        }
        if new_item {
            out.push(Item {
                chars: Vec::new(),
                size: g.size,
                vertical: g.vertical,
                ox: g.ox,
                oy: g.oy,
                dx: g.dx,
                dy: g.dy,
            });
        }
        let cur = out.last_mut().expect("item");
        if space {
            let last = cur.chars.last().map(|c| c.rect).unwrap_or(rect);
            let gap = if g.vertical {
                [last[0], last[1] + last[3], last[2], (rect[1] - last[1] - last[3]).max(0.0)]
            } else {
                let (from, to) = if rect[0] < last[0] { (rect[0] + rect[2], last[0]) } else { (last[0] + last[2], rect[0]) };
                [from, last[1], (to - from).max(0.0), last[3]]
            };
            cur.chars.push(Ch { c: ' ', rect: gap });
        }
        // Ligatures and multi-char mappings share the glyph box.
        let n = g.text.chars().count().max(1) as f64;
        for (i, c) in g.text.chars().enumerate() {
            let r = if g.vertical {
                [rect[0], rect[1] + rect[3] * i as f64 / n, rect[2], rect[3] / n]
            } else {
                let i = if crate::shape::rtl(c) { n - 1.0 - i as f64 } else { i as f64 };
                [rect[0] + rect[2] * i / n, rect[1], rect[2] / n, rect[3]]
            };
            cur.chars.push(Ch { c, rect: r });
        }
        began = (g.ox, g.oy);
        end = if g.vertical { (g.ox, g.oy + g.adv) } else { (g.ox + g.dx * g.adv, g.oy + g.dy * g.adv) };
    }
    join_from_right(&mut out);
    for it in out.iter_mut().filter(|i| !i.vertical && i.dx > 0.99) {
        read_from_right(&mut it.chars);
    }
    for it in &mut out {
        while it.chars.last().is_some_and(|c| c.c.is_whitespace()) {
            it.chars.pop();
        }
    }
    out.retain(|i| !i.chars.is_empty());
    out
}

/// Whether two items sit on the same line: same direction and `b` starts on `a`'s baseline.
fn same_line(a: &Item, b: &Item) -> bool {
    if a.vertical != b.vertical || (a.dx * b.dx + a.dy * b.dy) < 0.99 {
        return false;
    }
    let (vx, vy) = (b.ox - a.ox, b.oy - a.oy);
    let across = if a.vertical { vx } else { -vx * a.dy + vy * a.dx };
    across.abs() < a.size.min(b.size) * 0.5
}

/// A page's text as one string, with a map from each char to (item, char) indices (None for inserted separators).
pub fn page_string(items: &[Item]) -> (String, Vec<Option<(usize, usize)>>) {
    let mut s = String::new();
    let mut map = Vec::new();
    for (i, it) in items.iter().enumerate() {
        if i > 0 {
            let sep = if same_line(&items[i - 1], it) { ' ' } else { '\n' };
            s.push(sep);
            map.push(None);
        }
        for (j, c) in it.chars.iter().enumerate() {
            s.push(c.c);
            map.push(Some((i, j)));
        }
    }
    (s, map)
}

fn fold(c: char, match_case: bool) -> char {
    if match_case {
        return c;
    }
    let mut l = c.to_lowercase();
    match (l.next(), l.next()) {
        (Some(x), None) => x,
        _ => c,
    }
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// The places of `re` in a page, like [`search_page`]: `^` and `$` are the ends of a line.
pub fn search_pattern(items: &[Item], re: &regex_lite::Regex) -> Vec<(Vec<[f64; 4]>, String)> {
    let (s, map) = page_string(items);
    let raw: Vec<char> = s.chars().collect();
    // Letters are counted along with the matches, which come in order.
    let (mut byte, mut at) = (0, 0);
    let mut to_char = |b: usize| {
        at += s[byte..b].chars().count();
        byte = b;
        at
    };
    re.find_iter(&s)
        .filter(|m| !m.as_str().trim().is_empty())
        .map(|m| {
            let (from, to) = (to_char(m.start()), to_char(m.end()));
            place(items, &raw, &map, from, to)
        })
        .collect()
}

/// One rectangle for each item touched by the letters `from..to`, and the words round them.
fn place(items: &[Item], raw: &[char], map: &[Option<(usize, usize)>], from: usize, to: usize) -> (Vec<[f64; 4]>, String) {
    let mut rects: Vec<(usize, [f64; 4])> = Vec::new();
    for &(ii, ci) in map[from..to].iter().flatten() {
        let r = items[ii].chars[ci].rect;
        match rects.last_mut() {
            Some((last, acc)) if *last == ii => *acc = union([*acc, r].into_iter()),
            _ => rects.push((ii, r)),
        }
    }
    let snippet: String = raw[from.saturating_sub(30)..(to + 30).min(raw.len())].iter().map(|&c| if c == '\n' { ' ' } else { c }).collect();
    (rects.into_iter().map(|(_, r)| r.map(r2)).collect(), snippet.trim().to_string())
}

/// Find `query` in a page; returns (rects, snippet) per match.
pub fn search_page(items: &[Item], query: &str, match_case: bool, whole_word: bool) -> Vec<(Vec<[f64; 4]>, String)> {
    let (s, map) = page_string(items);
    let raw: Vec<char> = s.chars().collect();
    let hay: Vec<char> = s.chars().map(|c| if c.is_whitespace() { ' ' } else { fold(c, match_case) }).collect();
    let needle: Vec<char> = query
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .map(|c| fold(c, match_case))
        .collect();
    let mut out = Vec::new();
    if needle.is_empty() || needle.len() > hay.len() {
        return out;
    }
    let mut i = 0;
    while i + needle.len() <= hay.len() {
        if hay[i..i + needle.len()] == needle[..] {
            let ok = !whole_word
                || ((i == 0 || !is_word(hay[i - 1]))
                    && (i + needle.len() == hay.len() || !is_word(hay[i + needle.len()])));
            if ok {
                out.push(place(items, &raw, &map, i, i + needle.len()));
                i += needle.len();
                continue;
            }
        }
        i += 1;
    }
    out
}

/// Pieces of a line with letters that run to the left, drawn one to the left of the other: one text.
fn join_from_right(items: &mut Vec<Item>) {
    let level = |i: &Item| !i.vertical && i.dx > 0.99;
    let leftward = |i: &Item| i.chars.iter().any(|c| crate::shape::rtl(c.c) && c.c.is_alphabetic());
    let mut k = 1;
    while k < items.len() {
        let (a, b) = (&items[k - 1], &items[k]);
        let s = a.size.max(b.size);
        let join = level(a) && level(b) && (leftward(a) || leftward(b)) && (a.oy - b.oy).abs() < s * 0.5 && (a.size - b.size).abs() <= s * 0.4;
        let (ra, rb) = (union(a.chars.iter().map(|c| c.rect)), union(b.chars.iter().map(|c| c.rect)));
        let gap = if rb[0] < ra[0] { ra[0] - rb[0] - rb[2] } else { rb[0] - ra[0] - ra[2] };
        if !join || gap > s || gap < -s * 0.6 {
            k += 1;
            continue;
        }
        let mut b = items.remove(k);
        let a = &mut items[k - 1];
        if gap > s * 0.18 {
            let from = if rb[0] < ra[0] { rb[0] + rb[2] } else { ra[0] + ra[2] };
            a.chars.push(Ch { c: ' ', rect: [from, ra[1], gap, ra[3]] });
        }
        a.ox = a.ox.min(b.ox);
        a.chars.append(&mut b.chars);
    }
}

/// A line with letters that run to the left, in the order it is read in, however it was drawn.
fn read_from_right(chars: &mut Vec<Ch>) {
    if !chars.iter().any(|c| crate::shape::rtl(c.c) && c.c.is_alphabetic()) {
        return;
    }
    let mid = |c: &Ch| c.rect[0] + c.rect[2] / 2.0;
    // Gaps taken for spaces where something else stands.
    let mut k = 0;
    while k < chars.len() {
        let r = chars[k].rect;
        let taken = chars[k].c == ' ' && chars.iter().enumerate().any(|(i, o)| i != k && !crate::shape::mark(o.c) && mid(o) > r[0] - 0.01 && mid(o) < r[0] + r[2] + 0.01);
        if taken {
            chars.remove(k);
        } else {
            k += 1;
        }
    }
    let mut groups: Vec<Vec<Ch>> = Vec::new();
    for c in chars.drain(..) {
        match groups.last_mut().filter(|_| crate::shape::mark(c.c)) {
            Some(g) => g.push(c),
            None => groups.push(vec![c]),
        }
    }
    groups.sort_by(|a, b| mid(&a[0]).total_cmp(&mid(&b[0])));
    let order = crate::shape::read_order(groups.len(), |k| Some(groups[k][0].c)).unwrap_or_else(|| (0..groups.len()).collect());
    for k in order {
        chars.append(&mut groups[k]);
    }
}
