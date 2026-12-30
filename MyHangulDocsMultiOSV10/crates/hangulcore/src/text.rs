//! One paragraph set in lines: which font each letter takes, how wide it is, where lines end.
//! A paragraph's units and its glyphs correspond one to one, so a caret position is an index into both.
use crate::font;
use crate::model::*;
use std::collections::HashMap;
use std::rc::Rc;

#[derive(Clone, Copy, Debug, Default)]
pub struct Glyph {
    pub c: char,
    pub font: u16,
    /// The place in the line and the width that belongs to the unit.
    pub x: f32,
    pub w: f32,
    pub size: f32,
    pub ratio: f32,
    /// Moves the letter below the base line.
    pub dy: f32,
    pub cs: u32,
}
/// What a control shows inside the line.
#[derive(Clone, Debug)]
pub enum Inline {
    /// Letters: note marks, numbers, dates; laid from x = 0.
    Text(Vec<Glyph>),
    /// An object of its own size: width, height, share of the height above the base line, left and top margin.
    Object { w: i32, h: i32, base: f32, dx: i32, dy: i32 },
    /// Letters on top of each other in a frame.
    Overlap(Vec<Glyph>, u8, f32),
    /// The word and the small letters above or below.
    Ruby(Vec<Glyph>, Vec<Glyph>, bool),
}
#[derive(Clone, Debug, Default)]
pub struct Row {
    pub from: usize,
    pub to: usize,
    /// The place of the row in the paragraph and the room it has.
    pub x: i32,
    pub w: i32,
    pub y: i32,
    pub h: i32,
    /// The height the letters ask for, and the base line below the row's top.
    pub th: i32,
    pub base: i32,
    pub gap: i32,
    pub hyphen: bool,
    /// Width of the letters.
    pub used: f32,
}
#[derive(Clone, Debug, Default)]
pub struct ParaLay {
    pub rows: Vec<Row>,
    pub glyphs: Vec<Glyph>,
    pub inline: HashMap<usize, Inline>,
    pub head: Option<(Vec<Glyph>, f32)>,
    /// Tabs with a leader: unit, line kind.
    pub leaders: Vec<(usize, u8)>,
    /// The end below the last row, its gap included.
    pub h: i32,
    pub para: std::sync::Arc<Para>,
}

/// Numbers and other text that depend on the place in the document.
#[derive(Default)]
pub struct Counted {
    /// By paragraph: the number or bullet in front of it.
    pub heads: HashMap<u64, Head>,
    /// By paragraph and control.
    pub autos: HashMap<(u64, usize), String>,
    /// By paragraph: a sum of all counted text inside it.
    pub sums: HashMap<u64, u64>,
}
#[derive(Clone, Debug, Default, Hash)]
pub struct Head {
    pub text: String,
    pub cs: u32,
    pub attr: u32,
    pub adjust: i32,
    pub distance: i32,
}

pub struct Setter<'a> {
    pub info: &'a DocInfo,
    pub counted: &'a Counted,
    /// Distance of the tabs nobody has set.
    pub tab: i32,
    pub page: (u32, u32),
    /// Width, height and base line of an object that stands in the line, with its caption.
    /// Each line stays one row.
    pub tight: bool,
    /// Where rows began in the file the document came from.
    pub lines: Option<&'a crate::hwp::Segs>,
    pub size: &'a dyn Fn(&std::sync::Arc<Para>, usize) -> (i32, i32, f32),
}

fn hangul(c: char) -> bool {
    matches!(lang_of(c), 0 | 2 | 3) || matches!(c as u32, 0x3000..=0x303F | 0xFF00..=0xFFEF)
}
/// Letters that must not begin a line.
fn no_start(c: char) -> bool {
    ")]}>,.!?:;%'\"、。，．！？：；）］｝〕〉》」』】’”…‥·℃°′″¢％ゝゞ々ーぁぃぅぇぉっゃゅょァィゥェォッャュョ".contains(c) && c != '\'' && c != '"' && c != '>' && c != '·'
}
/// Letters that must not end a line.
fn no_end(c: char) -> bool {
    "([{<（［｛〔〈《「『【‘“$￦₩￥£#".contains(c) && c != '<' && c != '#'
}

impl Setter<'_> {
    /// A letter with the look `cs`.
    pub fn glyph(&self, c: char, id: u32) -> Glyph {
        let cs = self.info.cs(id);
        let l = lang_of(c);
        let mut size = cs.size as f32 * cs.rel[l] as f32 / 100.0;
        let mut dy = -(cs.offset[l] as f32) * -1.0 * cs.size as f32 / 100.0;
        if cs.sup() == 1 {
            size *= 0.6;
            dy -= cs.size as f32 * 0.33;
        } else if cs.sub() == 1 {
            size *= 0.6;
            dy += cs.size as f32 * 0.1;
        }
        let ratio = cs.ratio[l] as f32 / 100.0;
        let gap = cs.spacing[l] as f32 / 100.0;
        let name = self.info.font_name(l, cs.fonts[l]);
        let shown = match c { HYPHEN => '-', NBSP | FWSP => ' ', c => c };
        let pick = |c| font::choose(name, cs.bold() == 1, cs.italic() == 1, c).unwrap_or((0, 0.5, 0.5));
        let mut shown = shown;
        let mut got = pick(shown);
        // A letter of the private area: its own font, or the sign it stands for.
        if let Some(c) = (shown >= '\u{E000}').then(|| font::symbol(shown)).flatten().filter(|_| got.0 == font::MISSING || shown < '\u{F100}') {
            let was = shown;
            shown = c;
            got = pick(c);
            // Lines of boxes are half as wide as their stand-ins.
            if ('\u{F0806}'..='\u{F0831}').contains(&was) { got.2 = 0.5 }
        }
        let (font, own, mut adv) = got;
        // A letter from a font that stands in is stretched to the width of the right one.
        let fit = if own > 0.0 { (adv / own).clamp(0.6, 1.4) } else { 1.0 };
        if shown == ' ' && cs.font_space() == 0 || c == FWSP {
            adv = 0.5;
        }
        Glyph { c: if shown == ' ' { ' ' } else { shown }, font: font as u16, x: 0.0, w: size * ratio * adv * (1.0 + gap), size, ratio: ratio * fit, dy, cs: id }
    }
    fn run(&self, s: &str, id: u32) -> (Vec<Glyph>, f32) {
        let mut x = 0.0;
        let v = s.chars().map(|c| {
            let g = Glyph { x, ..self.glyph(c, id) };
            x += g.w;
            g
        }).collect();
        (v, x)
    }
    fn small(&self, mut v: Vec<Glyph>, k: f32, dy: f32) -> (Vec<Glyph>, f32) {
        for g in &mut v {
            g.x *= k;
            g.w *= k;
            g.size *= k;
            g.dy += dy;
        }
        let w = v.last().map_or(0.0, |g| g.x + g.w);
        (v, w)
    }

    fn control(&self, p: &std::sync::Arc<Para>, n: usize, cs: u32) -> (f32, Option<Inline>) {
        let text = |s: &str, sup: bool| {
            let (v, w) = self.run(s, cs);
            if sup {
                let size = self.info.cs(cs).size as f32;
                let (v, w) = self.small(v, 0.6, -size * 0.33);
                return (w, Some(Inline::Text(v)));
            }
            (w, Some(Inline::Text(v)))
        };
        let auto = || self.counted.autos.get(&(p.rev, n)).map_or("", |s| s);
        match &p.ctrls[n] {
            c if c.common().is_some_and(|o| o.inline() == 1) => {
                let m = c.common().unwrap().margin.map(|v| v as i32);
                let (w, h, base) = (self.size)(p, n);
                ((w + m[0] + m[1]) as f32, Some(Inline::Object { w: w + m[0] + m[1], h: h + m[2] + m[3], base, dx: m[0], dy: m[2] }))
            }
            Ctrl::Note { .. } => text(auto(), true),
            Ctrl::AutoNum { kind: 0, fmt, .. } => text(&number(self.page.0, *fmt as u32), false),
            Ctrl::AutoNum { kind: 6, fmt, .. } => text(&number(self.page.1, *fmt as u32), false),
            Ctrl::AutoNum { sup, .. } => text(auto(), *sup),
            Ctrl::Overlap { text: s, frame, size, .. } => {
                let (v, _) = self.run(s, cs);
                let em = self.info.cs(cs).size as f32;
                let k = if *frame > 0 { (100 + (*size as i32).min(0) * 5).clamp(40, 90) as f32 / 100.0 } else { 1.0 };
                let (v, w) = self.small(v, k, if *frame > 0 { -em * 0.06 } else { 0.0 });
                (em.max(w), Some(Inline::Overlap(v, *frame, em)))
            }
            Ctrl::Ruby { base, note, pos, ratio, .. } => {
                let (a, wa) = self.run(base, cs);
                let k = if *ratio == 0 { 0.5 } else { *ratio as f32 / 100.0 };
                let (b, _) = self.run(note, cs);
                let size = self.info.cs(cs).size as f32;
                let (mut b, wb) = self.small(b, k, if *pos == 0 { -size * 0.9 } else { size * k * 0.95 });
                let w = wa.max(wb);
                b.iter_mut().for_each(|g| g.x += (w - wb) / 2.0);
                let mut a = a;
                a.iter_mut().for_each(|g| g.x += (w - wa) / 2.0);
                (w, Some(Inline::Ruby(a, b, *pos == 0)))
            }
            _ => (0.0, None),
        }
    }

    /// Sets the paragraph from unit `from` on. `room(y, height)` gives the place for a row at y or below: (y, x, width).
    pub fn set(&self, p: &std::sync::Arc<Para>, width: i32, from: usize, room: Option<&dyn Fn(i32, i32) -> (i32, i32, i32)>) -> ParaLay {
        let ps = self.info.ps(p.ps);
        let mut lay = ParaLay { para: p.clone(), ..Default::default() };
        let mut n = 0;
        let mut heights: Vec<(f32, f32)> = Vec::with_capacity(p.text.len());
        for (i, u) in p.text.iter().enumerate() {
            let mut g = if u.c == OBJ || u.c == TAB || u.c == LINE { Glyph { c: u.c, cs: u.cs, size: self.info.cs(u.cs).size as f32, ratio: 1.0, ..Default::default() } } else { self.glyph(u.c, u.cs) };
            let mut tall = self.info.cs(u.cs).size as f32;
            let mut base = 0.85;
            if u.c == OBJ {
                if n < p.ctrls.len() {
                    let (w, what) = self.control(p, n, u.cs);
                    g.w = w;
                    match &what {
                        Some(Inline::Object { h, base: b, .. }) => (tall, base) = (*h as f32, *b),
                        Some(Inline::Ruby(_, b, _)) => {
                            tall += b.first().map_or(0.0, |g| g.size);
                            base = 0.88;
                        }
                        None => tall = 0.0,
                        _ => {}
                    }
                    if let Some(w) = what {
                        lay.inline.insert(i, w);
                    }
                }
                n += 1;
            }
            // How the letters of a row stand to each other: base line, top, middle or bottom.
            heights.push(match ps.valign() { 1 => (0.0, tall), 2 => (tall / 2.0, tall / 2.0), 3 => (tall, 0.0), _ => (tall * base, tall * (1.0 - base)) });
            lay.glyphs.push(g);
        }
        // The number or the bullet stands in front of the first letter.
        let mut lead = 0.0;
        let mut head_size = 0.0f32;
        if let (0, Some(h)) = (from, self.counted.heads.get(&p.rev)) {
            let id = if h.cs == NO_COLOR || h.cs as usize >= self.info.chars.len() { p.cs_at(0) } else { h.cs };
            let (v, w) = self.run(&h.text, id);
            let gap = if h.attr >> 4 & 1 == 0 { self.info.cs(id).size as f32 * h.distance as f32 / 100.0 } else { h.distance as f32 };
            lead = w + gap + h.adjust as f32;
            // Its size counts for the first row.
            let s = v.iter().map(|g| g.size).fold(0.0, f32::max);
            if let Some(h) = heights.first_mut() {
                *h = (h.0.max(s * 0.85), h.1.max(s * 0.15));
            }
            head_size = s;
            lay.head = Some((v, lead));
        }
        let (left, right, indent) = (ps.left / 2, ps.right / 2, ps.indent / 2);
        let end = p.text.len();
        let mut at = from;
        let mut y = 0;
        let mut stored = self.lines.and_then(|l| l.get(&p.rev)).map_or(&[][..], |v| &v[..]);
        while stored.first().is_some_and(|k| (k[0] as usize) < from) {
            stored = &stored[1..];
        }
        loop {
            let first = at == 0;
            let own = if first { indent.max(0) } else { (-indent).max(0) } + if first { lead as i32 } else if ps.indent == 0 && lay.head.is_some() && ps.left == 0 { 0 } else { 0 };
            // The row may have to go lower, or be narrower, next to an object.
            let guess = heights.get(at).map_or(self.info.cs(p.end_cs).size as f32, |h| h.0 + h.1).max(100.0) as i32;
            let (mut ry, mut rx, mut rw) = room.map_or((y, 0, width), |f| f(y, guess));
            let mut row = Row { from: at, ..Default::default() };
            let mut known = stored;
            for _ in 0..3 {
                known = stored;
                // The margins of the paragraph lie under an object beside the text; they do not add to it.
                let a = if rx > 0 { rx.max(left) } else { left };
                let b = if rx + rw < width { (rx + rw).min(width - right) } else { width - right };
                let x = a + own;
                let avail = (b - a - own).max(400);
                row = Row { from: at, x, w: avail, ..Default::default() };
                let whole = (self.tight || ps.one_line() == 1).then(|| p.text[at..].iter().position(|u| u.c == LINE).map_or(end, |k| at + k + 1));
                self.fill(p, ps, &mut lay, &mut row, avail as f32, (x - rx) as f32, end, whole);
                // A row of the file it came from, when it stood in the same width.
                if whole.is_none() && known.first().is_some_and(|k| k[0] as usize == at && (k[7] - avail - if first { indent.max(0) } else { (-indent).max(0) }).abs() < 60 || k[0] as usize == at && (k[7] - avail).abs() < 60) {
                    let to = known.get(1).map_or(end, |k| k[0] as usize).min(end);
                    if to != row.to && to > at {
                        let was = row.clone();
                        row = Row { from: at, x, w: avail, ..Default::default() };
                        self.fill(p, ps, &mut lay, &mut row, avail as f32, (x - rx) as f32, end, Some(to));
                        if row.to != to || row.used > avail as f32 * 1.2 || to < was.to && row.used < avail as f32 * 0.75 {
                            row = was;
                            known = &[];
                            self.fill(p, ps, &mut lay, &mut row, avail as f32, (x - rx) as f32, end, None);
                        }
                    }
                } else {
                    known = &[];
                }
                self.measure(p, ps, &heights, &mut row, end, if first { head_size } else { 0.0 });
                let Some(f) = room else { break };
                let (a, b, c) = f(ry, row.h);
                if (a, b, c) == (ry, rx, rw) {
                    break;
                }
                (ry, rx, rw) = (a, b, c);
            }
            row.y = ry;
            y = ry + row.h + row.gap;
            let hard = row.to > row.from && p.text[row.to - 1].c == LINE;
            if ps.valign() > 0 {
                self.stand(p, ps.valign(), &mut lay, &mut row);
            }
            self.align(p, ps, &mut lay, &row, row.to >= end || hard);
            at = row.to;
            stored = known.get(1..).unwrap_or(&[]);
            lay.rows.push(row);
            if at >= end && !hard {
                break;
            }
        }
        lay.h = y;
        lay
    }

    /// Takes as many units as fit.
    fn fill(&self, p: &Para, ps: &ParaShape, lay: &mut ParaLay, row: &mut Row, avail: f32, inset: f32, end: usize, upto: Option<usize>) {
        let squeeze = ps.squeeze() as f32 / 100.0;
        let mut x = 0.0f32;
        let mut spaces = 0.0f32;
        let mut good: Option<(usize, bool)> = None;
        let mut i = row.from;
        let mut inked = 0.0f32;
        lay.leaders.retain(|l| l.0 < row.from);
        while i < upto.unwrap_or(end) {
            let c = p.text[i].c;
            if c == LINE {
                lay.glyphs[i].x = x;
                row.to = i + 1;
                row.used = inked;
                return;
            }
            if c == TAB {
                let (w, leader) = self.tab(p, ps, lay, i, x, avail, inset, end);
                lay.glyphs[i].w = w;
                if leader > 0 {
                    lay.leaders.push((i, leader));
                }
            }
            let w = lay.glyphs[i].w;
            let blank = c == ' ';
            // Spaces may hang over the end; the space between letters after the last one does not count.
            let trail = if c == OBJ || c == TAB { 0.0 } else { let g = &lay.glyphs[i]; let l = lang_of(c); (self.info.cs(g.cs).spacing[l] as f32 / 100.0 * g.size * g.ratio).max(0.0) };
            // One space may hang over the edge; more of them begin the next row.
            if upto.is_none() && blank && x > avail && i > row.from && p.text[i - 1].c == ' ' {
                row.to = i;
                row.used = inked;
                return;
            }
            if upto.is_none() && !blank && x + w - trail - spaces * squeeze > avail + 0.5 && i > row.from {
                let (to, hyphen) = match good {
                    Some((g, h)) if g > row.from => (g, h),
                    _ => (i, false),
                };
                row.to = to;
                row.hyphen = hyphen;
                row.used = lay.glyphs[row.from..to].iter().rev().skip_while(|g| g.c == ' ').map(|g| g.w).sum();
                return;
            }
            lay.glyphs[i].x = x;
            x += w;
            if blank { spaces += w } else { inked = x }
            i += 1;
            if i < end && self.may_break(p, ps, i) {
                good = Some((i, false));
            }
        }
        row.to = i;
        row.used = inked;
    }

    fn may_break(&self, p: &Para, ps: &ParaShape, i: usize) -> bool {
        let (a, b) = (p.text[i - 1].c, p.text[i].c);
        if a == ' ' || a == TAB || a == HYPHEN {
            return b != ' ';
        }
        if b == ' ' || b == TAB || b == LINE || a == NBSP || b == NBSP || a == FWSP || b == FWSP {
            return b == TAB;
        }
        let seen = |n: usize, before: bool| p.ctrl_at(n).is_some_and(|c| c.common().is_some_and(|o| o.inline() == 1) || !before && false);
        if a == OBJ || b == OBJ {
            return a == OBJ && seen(i - 1, true) || b == OBJ && seen(i, false);
        }
        if no_start(b) || no_end(a) {
            return false;
        }
        let (ha, hb) = (hangul(a), hangul(b));
        if ha || hb {
            // Hanja and Japanese always break between letters; Hangul when the paragraph says so.
            let word = |c: char| lang_of(c) == 0 || !hangul(c);
            return ps.hangul_break() == 1 || !(word(a) && word(b));
        }
        if a == '-' && b.is_alphabetic() {
            return true;
        }
        ps.latin_break() == 2
    }

    /// The width of a tab at x and its leader.
    fn tab(&self, p: &Para, ps: &ParaShape, lay: &ParaLay, i: usize, x: f32, avail: f32, inset: f32, end: usize) -> (f32, u8) {
        let def = self.info.tabs.get(ps.tab as usize);
        let here = x + inset;
        let edge = inset + avail;
        let mut stops: Vec<(f32, u8, u8)> = def.map_or(vec![], |d| d.tabs.iter().map(|t| (t.at as f32 / 2.0, t.kind, t.leader)).collect());
        if let Some(d) = def {
            if d.attr & 1 == 1 && ps.indent < 0 {
                stops.push(((ps.left - ps.indent) as f32 / 2.0, 0, 0));
            }
            if d.attr & 2 == 2 {
                stops.push((edge, 1, 0));
            }
        }
        stops.sort_by(|a, b| a.0.total_cmp(&b.0));
        let step = (self.tab / 2).max(100) as f32;
        let mut next = stops.iter().find(|s| s.0 > here + 1.0).copied().unwrap_or((((here + 1.0) / step).floor() * step + step, 0, 0));
        // A stop outside the row stands at its edge.
        if next.1 == 1 && next.0 > edge {
            next.0 = edge;
        }
        // Letters after the tab, up to the next tab, stand against the stop.
        let after = || {
            let (mut w, mut dot) = (0.0, None);
            for k in i + 1..end {
                let c = p.text[k].c;
                if c == TAB || c == LINE {
                    break;
                }
                if c == '.' && dot.is_none() {
                    dot = Some(w);
                }
                w += lay.glyphs[k].w;
            }
            (w, dot.unwrap_or(w))
        };
        let room = next.0 - here;
        let w = match next.1 {
            1 => room - after().0,
            2 => room - after().0 / 2.0,
            3 => room - after().1,
            _ => room,
        };
        (w.max(0.0), next.2)
    }

    /// Height, base line and the gap to the next row.
    fn measure(&self, p: &Para, ps: &ParaShape, heights: &[(f32, f32)], row: &mut Row, end: usize, head: f32) {
        let (mut up, mut down, mut letters) = (0.0f32, 0.0f32, head);
        for i in row.from..row.to {
            up = up.max(heights[i].0);
            down = down.max(heights[i].1);
            if p.text[i].c != OBJ {
                letters = letters.max(self.info.cs(p.text[i].cs).size as f32);
            }
        }
        let of = |s: f32| match ps.valign() { 1 => (0.0, s), 2 => (s / 2.0, s / 2.0), 3 => (s, 0.0), _ => (s * 0.85, s * 0.15) };
        if up == 0.0 && down == 0.0 || row.from == end {
            let s = self.info.cs(p.cs_at(row.from.min(end))).size as f32;
            (up, down) = of(s);
            letters = s;
        }
        if row.to == end {
            // The end of the paragraph is a letter as well.
            let s = self.info.cs(p.end_cs).size as f32;
            let (a, b) = of(s);
            (up, down) = (up.max(a), down.max(b));
            letters = if letters == 0.0 { s.max(self.info.cs(p.cs_at(row.from)).size as f32) } else { letters.max(s) };
        }
        if letters == 0.0 {
            letters = self.info.cs(p.cs_at(row.from)).size as f32;
        }
        let h = up + down;
        row.h = h.round() as i32;
        row.th = letters.round() as i32;
        row.base = up.round() as i32;
        let v = ps.spacing as f32;
        row.gap = match ps.spacing_kind() {
            // Sizes and gaps come in steps of four.
            0 => (((letters / 4.0).floor() * (v - 100.0) / 100.0 + 0.5).floor() * 4.0) as i32,
            1 => (v / 2.0 - h).round() as i32,
            2 => (v / 2.0) as i32,
            _ => (v / 2.0 - h).round().max(0.0) as i32,
        };
    }

    /// Letters and objects of a row at the same top, middle or bottom instead of on one base line.
    fn stand(&self, p: &Para, how: u32, lay: &mut ParaLay, row: &mut Row) {
        let size = row.th as f32;
        // From the common line to the base line of letters of a size.
        let k = match how { 1 => 0.85, 2 => 0.35, _ => -0.15 };
        let line = row.base as f32;
        row.base = (line + size * k).round() as i32;
        for i in row.from..row.to {
            match lay.inline.get_mut(&i) {
                Some(Inline::Object { h, base, dy, .. }) => {
                    let top = line - *h as f32 * match how { 1 => 0.0, 2 => 0.5, _ => 1.0 };
                    *dy += (top - (row.base as f32 - *h as f32 * *base)).round() as i32;
                }
                Some(_) => {}
                None => lay.glyphs[i].dy += (self.info.cs(p.text[i].cs).size as f32 - size) * k,
            }
        }
    }

    /// Puts the letters of a row in their places.
    fn align(&self, p: &Para, ps: &ParaShape, lay: &mut ParaLay, row: &Row, last: bool) {
        let mut stop = row.to;
        while stop > row.from && matches!(p.text[stop - 1].c, ' ' | LINE) {
            stop -= 1;
        }
        let mut start = row.from;
        for i in row.from..stop {
            if p.text[i].c == TAB {
                start = i + 1;
            }
        }
        let used = lay.glyphs[row.from..stop].iter().map(|g| g.w).sum::<f32>();
        let rest = row.w as f32 - used;
        let (mut shift, mut each, mut on): (f32, f32, &dyn Fn(char) -> bool) = (0.0, 0.0, &|_| true);
        let blanks = p.text[start..stop].iter().filter(|u| u.c == ' ').count();
        let letters = p.text[start..stop].iter().filter(|u| u.c != ' ').count();
        let space = |c: char| c == ' ';
        match ps.align() {
            0 if !last || rest < 0.0 => {
                if blanks > 0 {
                    each = rest / blanks as f32;
                    on = &space;
                } else if letters > 1 && rest > 0.0 {
                    each = rest / (letters - 1) as f32;
                }
            }
            2 => shift = rest,
            3 => shift = rest / 2.0,
            4 if stop - start > 1 => each = rest / (stop - start - 1) as f32,
            5 if blanks > 0 && !last => {
                each = rest / blanks as f32;
                on = &space;
            }
            _ => {}
        }
        // A row of the file set in another font: the letters move closer.
        if rest < -1.0 && stop - row.from > 1 {
            let wide: f32 = lay.glyphs[start..stop].iter().filter(|g| g.c == ' ').map(|g| g.w).sum();
            shift = 0.0;
            if wide * 0.45 > -rest {
                each = rest / blanks as f32;
                on = &space;
            } else if stop - start > 1 {
                each = rest / (stop - start) as f32;
                on = &|_| true;
            }
        }
        if start > row.from && ps.align() != 0 && ps.align() != 4 {
            shift = 0.0;
        }
        let mut x = shift;
        for i in row.from..row.to {
            let g = &mut lay.glyphs[i];
            g.x = x;
            if each != 0.0 && i >= start && i < stop && on(p.text[i].c) && (i + 1 < stop || blanks > 0) {
                g.w += each;
            }
            x += g.w;
        }
    }
}

impl ParaLay {
    /// The x of a caret in front of unit `i` of row `r`.
    pub fn caret_x(&self, r: usize, i: usize) -> f32 {
        let row = &self.rows[r];
        if i < row.to && i < self.glyphs.len() {
            return self.glyphs[i.max(row.from)].x;
        }
        self.glyphs[row.from..row.to].last().map_or(0.0, |g| if g.c == LINE { g.x } else { g.x + g.w })
    }
    pub fn row_of(&self, i: usize, at_end: bool) -> usize {
        let n = self.rows.iter().rposition(|r| r.from <= i).unwrap_or(0);
        if at_end && n > 0 && self.rows[n].from == i { n - 1 } else { n }
    }
    /// The unit nearest to x.
    pub fn unit_at(&self, r: usize, x: f32) -> usize {
        let row = &self.rows[r];
        for i in row.from..row.to {
            let g = &self.glyphs[i];
            if g.c == LINE || x < g.x + g.w / 2.0 {
                return i;
            }
        }
        row.to
    }
}
pub type Lay = Rc<ParaLay>;
