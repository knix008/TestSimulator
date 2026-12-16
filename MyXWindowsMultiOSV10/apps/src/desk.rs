//! Everyday programs: calendar, stopwatch, notes, paint.
use crate::draw::{Face, Pix};
use crate::theme::mix;
use crate::ui::{App, In, Look, Out};
use crate::when;
use std::time::{Duration, Instant};

fn all() -> Out {
    Out { all: true, ..Default::default() }
}

pub struct Calendar {
    korean: bool,
    /// Months since year 0.
    month: i64,
    today: i64,
}

impl Calendar {
    pub fn new(korean: bool) -> Self {
        let today = (when::local_now() / 86400) as i64;
        let (y, m, _) = when::date(today);
        Calendar { korean, month: y * 12 + m - 1, today }
    }
    fn draw(&self, p: &mut Pix) {
        let ((w, h), t) = (p.size(), p.t);
        let (y, m) = (self.month.div_euclid(12), self.month.rem_euclid(12) + 1);
        p.clear(t.surface);
        let head = h * 0.16;
        p.rect(0.0, 0.0, w, head, t.accent);
        let names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
        let title = if self.korean { format!("{y}년 {m}월") } else { format!("{} {y}", names[m as usize - 1]) };
        let s = head * 0.42;
        p.centred(&title, Face::Bold, s, w / 2.0, head * 0.64, t.accent_text);
        for (x, d) in [(head * 0.6, -1.0), (w - head * 0.6, 1.0)] {
            let a = head * 0.14;
            p.line(&[(x - d * a * 0.5, head / 2.0 - a), (x + d * a * 0.5, head / 2.0), (x - d * a * 0.5, head / 2.0 + a)], head * 0.05, t.accent_text);
        }
        let (cw, ch) = (w / 7.0, (h - head) / 7.0);
        let week = if self.korean { ["일", "월", "화", "수", "목", "금", "토"] } else { ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] };
        let size = (ch * 0.42).min(cw * 0.4);
        let (red, blue) = (if t.dark { 0xff7a70 } else { 0xd23f31 }, if t.dark { 0x82a9ff } else { 0x2456c8 });
        let tone = |c: usize| if c == 0 { red } else if c == 6 { blue } else { t.text };
        for (c, n) in week.iter().enumerate() {
            p.centred(n, Face::Bold, size * 0.85, (c as f32 + 0.5) * cw, head + ch * 0.62, tone(c));
        }
        let first = when::days(y, m, 1);
        let start = first - when::weekday(first) as i64;
        for i in 0..42 {
            let day = start + i;
            let (_, dm, d) = when::date(day);
            let (c, r) = ((i % 7) as usize, (i / 7) as f32);
            let (x, cy) = ((c as f32 + 0.5) * cw, head + (r + 1.5) * ch);
            let here = dm == m;
            if day == self.today {
                let k = cw.min(ch) * 0.43;
                p.oval(x, cy, k, k, t.accent);
            }
            let colour = if day == self.today { t.accent_text } else if here { tone(c) } else { mix(t.surface, t.muted, 0.5) };
            p.centred(&d.to_string(), if day == self.today { Face::Bold } else { Face::Text }, size, x, cy + size * 0.34, colour);
        }
    }
}

impl App for Calendar {
    fn look(&self) -> Look {
        Look { title: if self.korean { "달력" } else { "Calendar" }.into(), class: "Calendar", size: (340, 340), min: (200, 200), step: None, tick: Some(Duration::from_secs(30)) }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        let by = match e {
            In::Resize => 0,
            In::Tick => {
                let now = (when::local_now() / 86400) as i64;
                if std::mem::replace(&mut self.today, now) == now {
                    return Out::default();
                }
                0
            }
            In::Button { n: 4, down: true, .. } => -1,
            In::Button { n: 5, down: true, .. } => 1,
            In::Button { n: 1, down: true, x, y, .. } if (y as f32) < pix.size().1 * 0.16 => {
                let f = x as f32 / pix.size().0;
                if f < 0.25 { -1 } else if f > 0.75 { 1 } else { return self.home(pix) }
            }
            In::Key { sym: 0xff51 | 0xff55, .. } => -1,
            In::Key { sym: 0xff53 | 0xff56, .. } => 1,
            In::Key { sym: 0xff52, .. } => -12,
            In::Key { sym: 0xff54, .. } => 12,
            In::Key { sym: 0xff50, .. } => return self.home(pix),
            _ => return Out::default(),
        };
        self.month = (self.month + by).clamp(12, 9999 * 12);
        self.draw(pix);
        all()
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        p.round(0.0, n * 0.06, n, n * 0.94, n * 0.12, 0xffffff);
        p.round(0.0, n * 0.06, n, n * 0.3, n * 0.12, 0xd23f31);
        p.rect(0.0, n * 0.24, n, n * 0.12, 0xd23f31);
        for i in 0..9 {
            p.rect(n * (0.16 + (i % 3) as f32 * 0.26), n * (0.46 + (i / 3) as f32 * 0.17), n * 0.16, n * 0.1, if i == 4 { 0x3b6cf0 } else { 0x8d9ab8 });
        }
    }
}

impl Calendar {
    fn home(&mut self, pix: &mut Pix) -> Out {
        let (y, m, _) = when::date(self.today);
        self.month = y * 12 + m - 1;
        self.draw(pix);
        all()
    }
}

// ---------------------------------------------------------------- stopwatch

pub struct Watch {
    korean: bool,
    kept: Duration,
    since: Option<Instant>,
    laps: Vec<Duration>,
}

impl Watch {
    pub fn new(korean: bool) -> Self {
        Watch { korean, kept: Duration::ZERO, since: None, laps: vec![] }
    }
    fn time(&self) -> Duration {
        self.kept + self.since.map_or(Duration::ZERO, |s| s.elapsed())
    }
    fn say(d: Duration) -> String {
        let c = d.as_millis() / 10;
        let (h, rest) = (c / 360_000, c % 360_000);
        let s = format!("{:02}:{:02}.{:02}", rest / 6000, rest / 100 % 60, rest % 100);
        if h > 0 { format!("{h}:{s}") } else { s }
    }
    fn place(p: &Pix, i: usize) -> (f32, f32, f32, f32) {
        let (w, h) = p.size();
        let (g, bh) = (10.0, (h * 0.15).clamp(26.0, 44.0));
        let bw = ((w - g * 4.0) / 3.0).floor();
        (g + i as f32 * (bw + g), h * 0.3, bw, bh)
    }
    fn press(&mut self, i: usize) {
        match i {
            0 => match self.since.take() {
                Some(s) => self.kept += s.elapsed(),
                None => self.since = Some(Instant::now()),
            },
            1 if self.since.is_some() => self.laps.push(self.time()),
            2 => *self = Watch::new(self.korean),
            _ => {}
        }
    }
    fn draw(&self, p: &mut Pix) {
        let ((w, h), t) = (p.size(), p.t);
        p.clear(t.bg);
        let size = (h * 0.2).min(w * 0.17);
        // Every digit in a place of its own: the number stands still while it runs.
        let s = Self::say(self.time());
        let step = p.width("0", Face::Mono, size);
        let x0 = w / 2.0 - step * s.len() as f32 / 2.0;
        for (i, c) in s.chars().enumerate() {
            p.glyph(c, Face::MonoBold, size, x0 + i as f32 * step, h * 0.2, if self.since.is_some() { t.accent } else { t.text });
        }
        let names = match (self.korean, self.since.is_some()) {
            (true, on) => [if on { "멈춤" } else { "시작" }, "구간", "처음"],
            (false, on) => [if on { "Stop" } else { "Start" }, "Lap", "Reset"],
        };
        for (i, n) in names.iter().enumerate() {
            p.button(Self::place(p, i), n, i == 0, i != 1 || self.since.is_some());
        }
        let (_, by, _, bh) = Self::place(p, 0);
        let row = 22.0;
        let room = ((h - by - bh - 18.0) / row).max(0.0) as usize;
        for (i, at) in self.laps.iter().enumerate().rev().take(room).enumerate().map(|(k, (i, l))| (k, (i, *l))).map(|(k, v)| (v, by + bh + 26.0 + k as f32 * row)) {
            let before = if i.0 > 0 { self.laps[i.0 - 1] } else { Duration::ZERO };
            p.text(&format!("{}", i.0 + 1), Face::Bold, 14.0, 14.0, at, t.muted);
            p.text(&format!("+{}", Self::say(i.1 - before)), Face::Mono, 14.0, w * 0.2, at, t.accent);
            p.text(&Self::say(i.1), Face::Mono, 14.0, w * 0.6, at, t.text);
        }
    }
}

impl App for Watch {
    fn look(&self) -> Look {
        Look { title: if self.korean { "스톱워치" } else { "Stopwatch" }.into(), class: "Stopwatch", size: (320, 300), min: (220, 160), step: None, tick: Some(Duration::from_millis(50)) }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        match e {
            In::Resize => {}
            In::Tick if self.since.is_some() => {}
            In::Button { n: 1, down: true, x, y, .. } => match (0..3).find(|i| inside(Self::place(pix, *i), x, y)) {
                Some(i) => self.press(i),
                None => return Out::default(),
            },
            In::Key { sym: 0x20 | 0xff0d, .. } => self.press(0),
            In::Key { sym: 0x6c, .. } => self.press(1),
            In::Key { sym: 0xff1b | 0x72, .. } => self.press(2),
            _ => return Out::default(),
        }
        self.draw(pix);
        all()
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        p.rect(n * 0.42, 0.0, n * 0.16, n * 0.2, 0x46526e);
        p.oval(n * 0.5, n * 0.57, n * 0.43, n * 0.43, 0x46526e);
        p.oval(n * 0.5, n * 0.57, n * 0.35, n * 0.35, 0xffffff);
        p.line(&[(n * 0.5, n * 0.57), (n * 0.66, n * 0.38)], n * 0.08, 0xe0342c);
    }
}

pub fn inside((x, y, w, h): (f32, f32, f32, f32), px: i16, py: i16) -> bool {
    (x..x + w).contains(&(px as f32)) && (y..y + h).contains(&(py as f32))
}

// ---------------------------------------------------------------- notes

const PAD: f32 = 10.0;
const SIZE: f32 = 16.0;
const ROW: f32 = 23.0;
const FOOT: f32 = 26.0;

pub struct Notes {
    korean: bool,
    text: Vec<char>,
    caret: usize,
    /// The other end of the selected text.
    anchor: usize,
    /// First row shown, and the column that up and down keep to.
    top: usize,
    undo: Vec<(Vec<char>, usize)>,
}

impl Notes {
    pub fn new(korean: bool) -> Self {
        Notes { korean, text: vec![], caret: 0, anchor: 0, top: 0, undo: vec![] }
    }
    /// The rows as they are folded to the width: where each starts and ends.
    fn rows(&self, p: &mut Pix) -> Vec<(usize, usize)> {
        let room = p.size().0 - PAD * 2.0;
        let (mut rows, mut start, mut x) = (vec![], 0, 0.0);
        for (i, c) in self.text.iter().enumerate() {
            if *c == '\n' {
                rows.push((start, i));
                (start, x) = (i + 1, 0.0);
                continue;
            }
            let cw = p.width(c.encode_utf8(&mut [0; 4]), Face::Text, SIZE);
            if x + cw > room && i > start {
                rows.push((start, i));
                (start, x) = (i, 0.0);
            }
            x += cw;
        }
        rows.push((start, self.text.len()));
        rows
    }
    fn row_of(rows: &[(usize, usize)], at: usize) -> usize {
        rows.iter().rposition(|r| r.0 <= at).unwrap_or(0)
    }
    fn x_of(&self, p: &mut Pix, from: usize, to: usize) -> f32 {
        let s: String = self.text[from..to].iter().collect();
        p.width(&s, Face::Text, SIZE)
    }
    fn at_x(&self, p: &mut Pix, row: (usize, usize), want: f32) -> usize {
        let mut x = 0.0;
        for i in row.0..row.1 {
            let cw = p.width(self.text[i].encode_utf8(&mut [0; 4]), Face::Text, SIZE);
            if x + cw / 2.0 > want {
                return i;
            }
            x += cw;
        }
        row.1
    }
    fn chosen(&self) -> (usize, usize) {
        (self.caret.min(self.anchor), self.caret.max(self.anchor))
    }
    fn put(&mut self, s: &str) {
        let (a, b) = self.chosen();
        if self.undo.len() > 200 {
            self.undo.remove(0);
        }
        self.undo.push((self.text.clone(), self.caret));
        let new: Vec<char> = s.chars().filter(|c| *c == '\n' || !c.is_control()).collect();
        self.caret = a + new.len();
        self.anchor = self.caret;
        self.text.splice(a..b, new);
    }
    fn visible(p: &Pix) -> usize {
        (((p.size().1 - FOOT - PAD * 2.0) / ROW) as usize).max(1)
    }
    fn draw(&mut self, p: &mut Pix) {
        let ((w, h), t) = (p.size(), p.t);
        let rows = self.rows(p);
        let (seen, cr) = (Self::visible(p), Self::row_of(&rows, self.caret));
        self.top = self.top.min(rows.len().saturating_sub(1));
        p.clear(t.surface);
        let (a, b) = self.chosen();
        for (k, r) in rows.iter().enumerate().skip(self.top).take(seen) {
            let y = PAD + (k - self.top) as f32 * ROW;
            let (from, to) = (a.max(r.0), b.min(r.1));
            if a < b && from <= to && (from < to || (a <= r.0 && b > r.1)) {
                let x = self.x_of(p, r.0, from);
                let wide = self.x_of(p, from, to).max(6.0);
                p.rect(PAD + x, y, wide, ROW, mix(t.surface, t.accent, 0.3));
            }
            let s: String = self.text[r.0..r.1].iter().collect();
            p.text(&s, Face::Text, SIZE, PAD, y + ROW * 0.74, t.text);
            if k == cr {
                let x = self.x_of(p, r.0, self.caret);
                p.rect((PAD + x).round(), y + 2.0, 2.0, ROW - 4.0, t.accent);
            }
        }
        if self.text.is_empty() {
            p.text(if self.korean { "여기에 적으세요" } else { "Write here" }, Face::Text, SIZE, PAD + 6.0, PAD + ROW * 0.74, mix(t.surface, t.muted, 0.6));
        }
        p.rect(0.0, h - FOOT, w, FOOT, t.bg);
        let count = self.text.iter().filter(|c| **c != '\n').count();
        let s = if self.korean { format!("{count}자 · 닫으면 사라집니다. Ctrl+A, Ctrl+C로 복사해 두세요") } else { format!("{count} letters · Closing forgets them: copy with Ctrl+A, Ctrl+C") };
        p.text(&s, Face::Text, 13.0, PAD, h - FOOT * 0.32, t.muted);
    }
    /// Keeps the caret in view.
    fn follow(&mut self, p: &mut Pix) {
        let rows = self.rows(p);
        let (cr, seen) = (Self::row_of(&rows, self.caret), Self::visible(p));
        self.top = self.top.clamp((cr + 1).saturating_sub(seen), cr);
    }
}

impl App for Notes {
    fn look(&self) -> Look {
        Look { title: if self.korean { "메모장" } else { "Notes" }.into(), class: "Notes", size: (480, 340), min: (220, 140), step: None, tick: None }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        let mut copy = None;
        match e {
            In::Resize => {}
            In::Paste(s) => self.put(&s.replace("\r\n", "\n")),
            In::Button { n: 4 | 5, down: false, .. } => return Out::default(),
            In::Button { n: n @ (4 | 5), .. } => {
                let last = self.rows(pix).len().saturating_sub(1);
                self.top = if n == 4 { self.top.saturating_sub(3) } else { (self.top + 3).min(last) };
                self.draw(pix);
                return all();
            }
            In::Button { n: 2, down: true, .. } => return Out { paste: Some(false), ..Default::default() },
            In::Button { n: 1, x, y, down: true, .. } | In::Move { x, y, held: true } => {
                let rows = self.rows(pix);
                let r = (self.top + ((y as f32 - PAD) / ROW).max(0.0) as usize).min(rows.len() - 1);
                self.caret = self.at_x(pix, rows[r], x as f32 - PAD);
                if matches!(e, In::Button { .. }) {
                    self.anchor = self.caret;
                }
            }
            In::Key { sym, ch, mods } => {
                let (a, b) = self.chosen();
                let n = self.text.len();
                if mods.ctrl {
                    match ch.map(|c| c.to_ascii_lowercase()) {
                        Some('a') => (self.anchor, self.caret) = (0, n),
                        Some(k @ ('c' | 'x')) if a < b => {
                            copy = Some((self.text[a..b].iter().collect::<String>(), true));
                            if k == 'x' {
                                self.put("");
                            }
                        }
                        Some('v') => return Out { paste: Some(true), ..Default::default() },
                        Some('z') => {
                            if let Some((t, c)) = self.undo.pop() {
                                (self.text, self.caret, self.anchor) = (t, c, c);
                            }
                        }
                        _ if matches!(sym, 0xff50 | 0xff57) => {
                            self.caret = if sym == 0xff50 { 0 } else { n };
                            self.anchor = if mods.shift { self.anchor } else { self.caret };
                        }
                        _ => return Out::default(),
                    }
                } else {
                    match sym {
                        0xff0d | 0xff8d => self.put("\n"),
                        0xff09 => self.put("    "),
                        0xff08 | 0xffff => {
                            if a == b {
                                self.anchor = if sym == 0xff08 { self.caret.saturating_sub(1) } else { (self.caret + 1).min(n) };
                            }
                            if self.anchor != self.caret {
                                self.put("");
                            }
                        }
                        0xff50..=0xff57 => {
                            let rows = self.rows(pix);
                            let r = Self::row_of(&rows, self.caret);
                            let page = Self::visible(pix);
                            self.caret = match sym {
                                0xff50 => rows[r].0,
                                0xff57 => rows[r].1,
                                0xff51 => self.caret.saturating_sub(1),
                                0xff53 => (self.caret + 1).min(n),
                                _ => {
                                    let to = match sym {
                                        0xff52 => r.saturating_sub(1),
                                        0xff54 => r + 1,
                                        0xff55 => r.saturating_sub(page),
                                        _ => r + page,
                                    };
                                    let x = self.x_of(pix, rows[r].0, self.caret);
                                    self.at_x(pix, rows[to.min(rows.len() - 1)], x)
                                }
                            };
                            if !mods.shift {
                                self.anchor = self.caret;
                            }
                        }
                        _ => match ch {
                            Some(c) if !mods.alt => self.put(c.encode_utf8(&mut [0; 4])),
                            _ => return Out::default(),
                        },
                    }
                }
            }
            _ => return Out::default(),
        }
        self.follow(pix);
        self.draw(pix);
        Out { copy, ..all() }
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        p.round(n * 0.1, 0.0, n * 0.8, n, n * 0.08, 0xffd970);
        for i in 0..4 {
            p.rect(n * 0.24, n * (0.22 + i as f32 * 0.17), n * if i == 3 { 0.3 } else { 0.52 }, n * 0.07, 0x7a5a10);
        }
    }
}

// ---------------------------------------------------------------- paint

const INKS: [u32; 12] = [0x1d2433, 0x8d97ad, 0xe0342c, 0xf07a2a, 0xf2c11d, 0x1e9e58, 0x18a7b5, 0x3b6cf0, 0x8a3fe0, 0xe0559d, 0x8a5a33, 0xffffff];
const WIDTHS: [f32; 4] = [2.0, 5.0, 11.0, 24.0];
const BAR: f32 = 44.0;

pub struct Paint {
    korean: bool,
    ink: usize,
    width: usize,
    sheet: Pix,
    before: Vec<Pix>,
    last: Option<(f32, f32)>,
}

impl Paint {
    pub fn new(korean: bool) -> Self {
        Paint { korean, ink: 7, width: 1, sheet: Self::blank(1, 1), before: vec![], last: None }
    }
    fn blank(w: u32, h: u32) -> Pix {
        let mut p = Pix::new(w, h);
        p.clear(0xffffff);
        p
    }
    /// Where the colours (0..12), the widths (12..16), back (16) and empty (17) are.
    fn place(p: &Pix, i: usize) -> (f32, f32, f32, f32) {
        let step = ((p.size().0 - 8.0) / 18.0).min(34.0);
        (6.0 + i as f32 * step + if i >= 16 { 4.0 } else if i >= 12 { 2.0 } else { 0.0 }, (BAR - step) / 2.0, step - 3.0, step - 3.0)
    }
    fn dot(&mut self, to: (f32, f32)) {
        let (w, c) = (WIDTHS[self.width], INKS[self.ink]);
        match self.last {
            Some(from) if from != to => self.sheet.line(&[from, to], w, c),
            _ => self.sheet.oval(to.0, to.1, w / 2.0, w / 2.0, c),
        }
        self.last = Some(to);
    }
    fn keep(&mut self) {
        if self.before.len() == 12 {
            self.before.remove(0);
        }
        self.before.push(self.sheet.copy());
    }
    fn bar(&self, p: &mut Pix) {
        let t = p.t;
        p.rect(0.0, 0.0, p.size().0, BAR, t.bg);
        p.rect(0.0, BAR - 1.0, p.size().0, 1.0, t.border);
        for i in 0..18 {
            let (x, y, w, h) = Self::place(p, i);
            let on = i == self.ink || i == 12 + self.width;
            if i < 12 {
                p.round(x, y, w, h, 5.0, if on { t.text } else { t.border });
                let k = if on { 3.0 } else { 1.0 };
                p.round(x + k, y + k, w - k * 2.0, h - k * 2.0, 4.0, INKS[i]);
                continue;
            }
            p.round(x, y, w, h, 5.0, if on { t.accent } else { t.surface });
            let (cx, cy, c) = (x + w / 2.0, y + h / 2.0, if on { t.accent_text } else { t.text });
            match i {
                16 => p.line(&[(cx + w * 0.25, cy + h * 0.2), (cx + w * 0.2, cy - h * 0.1), (cx - w * 0.25, cy - h * 0.1), (cx - w * 0.08, cy - h * 0.28), (cx - w * 0.25, cy - h * 0.1), (cx - w * 0.08, cy + h * 0.08)], 2.0, c),
                17 => {
                    p.line(&[(cx - w * 0.2, cy - h * 0.2), (cx + w * 0.2, cy + h * 0.2)], 2.5, c);
                    p.line(&[(cx + w * 0.2, cy - h * 0.2), (cx - w * 0.2, cy + h * 0.2)], 2.5, c);
                }
                _ => {
                    let r = (WIDTHS[i - 12] / 2.0).min(w * 0.4).max(0.5);
                    p.oval(cx, cy, r, r, c);
                }
            }
        }
    }
}

impl App for Paint {
    fn look(&self) -> Look {
        Look { title: if self.korean { "그림판" } else { "Paint" }.into(), class: "Paint", size: (640, 460), min: (360, 200), step: None, tick: None }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        match e {
            In::Resize => {
                let (w, h) = (pix.map.width(), pix.map.height().saturating_sub(BAR as u32).max(1));
                if w > self.sheet.map.width() || h > self.sheet.map.height() {
                    // The sheet only grows: what is drawn stays when the window gets smaller.
                    let mut s = Self::blank(w.max(self.sheet.map.width()), h.max(self.sheet.map.height()));
                    s.blit(&self.sheet, 0);
                    self.sheet = s;
                }
            }
            In::Button { n: 1, x, y, down: true, .. } if (y as f32) < BAR => match (0..18).find(|i| inside(Self::place(pix, *i), x, y)) {
                Some(i @ 0..=11) => self.ink = i,
                Some(i @ 12..=15) => self.width = i - 12,
                Some(16) => self.back(),
                Some(_) => {
                    self.keep();
                    self.sheet.clear(0xffffff);
                }
                None => return Out::default(),
            },
            In::Button { n: 1, x, y, down: true, .. } => {
                self.keep();
                self.dot((x as f32, y as f32 - BAR));
            }
            In::Move { x, y, held: true } if self.last.is_some() => {
                let was = self.last.map_or(y as f32, |l| l.1 + BAR);
                self.dot((x as f32, y as f32 - BAR));
                pix.blit(&self.sheet, BAR as u32);
                let (a, b, w) = (was.min(y as f32), was.max(y as f32), WIDTHS[self.width]);
                let from = (a - w).max(BAR) as u32;
                return Out { rows: vec![(from, ((b + w + 2.0).max(0.0) as u32).saturating_sub(from))], ..Default::default() };
            }
            In::Button { n: 1, down: false, .. } => {
                self.last = None;
                return Out::default();
            }
            In::Key { ch: Some('z' | 'Z'), mods, .. } if mods.ctrl => self.back(),
            _ => return Out::default(),
        }
        pix.clear(0xffffff);
        pix.blit(&self.sheet, BAR as u32);
        self.bar(pix);
        all()
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        p.oval(n * 0.5, n * 0.52, n * 0.5, n * 0.42, 0xd9a066);
        for (x, y, c) in [(0.28, 0.4, 0xe0342c), (0.5, 0.27, 0xf2c11d), (0.73, 0.4, 0x1e9e58), (0.3, 0.66, 0x3b6cf0)] {
            p.oval(n * x, n * y, n * 0.1, n * 0.1, c);
        }
        p.oval(n * 0.68, n * 0.68, n * 0.12, n * 0.1, 0xffffff);
    }
}

impl Paint {
    fn back(&mut self) {
        if let Some(b) = self.before.pop() {
            self.sheet.blit(&b, 0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ui::Mods;
    fn key(a: &mut dyn App, p: &mut Pix, sym: u32, ch: Option<char>, ctrl: bool, shift: bool) -> Out {
        a.on(In::Key { sym, ch, mods: Mods { ctrl, shift, alt: false } }, p, &|| (0, 0))
    }
    #[test]
    fn notes_are_written_chosen_and_undone() {
        let (mut n, mut p) = (Notes::new(true), Pix::new(400, 300));
        for c in "가나 ab".chars() {
            key(&mut n, &mut p, 0, Some(c), false, false);
        }
        key(&mut n, &mut p, 0xff0d, None, false, false);
        n.on(In::Paste("x\r\ny".into()), &mut p, &|| (0, 0));
        assert_eq!(n.text.iter().collect::<String>(), "가나 ab\nx\ny");
        key(&mut n, &mut p, 0xff52, None, false, true);
        let cut = key(&mut n, &mut p, 0x78, Some('x'), true, false);
        assert_eq!(cut.copy, Some(("\ny".into(), true)));
        assert_eq!(n.text.iter().collect::<String>(), "가나 ab\nx");
        key(&mut n, &mut p, 0x7a, Some('z'), true, false);
        assert_eq!(n.text.iter().collect::<String>(), "가나 ab\nx\ny");
        key(&mut n, &mut p, 0x61, Some('a'), true, false);
        key(&mut n, &mut p, 0xff08, None, false, false);
        assert!(n.text.is_empty());
        // Long lines are folded, and the caret stays in view.
        n.on(In::Paste("긴 글 ".repeat(400)), &mut p, &|| (0, 0));
        assert!(n.top > 0 && n.rows(&mut p).len() > 10);
    }
    #[test]
    fn paint_draws_keeps_and_goes_back() {
        let (mut a, mut p) = (Paint::new(false), Pix::new(400, 300));
        a.on(In::Resize, &mut p, &|| (0, 0));
        let at = |p: &Pix| p.map.pixel(100, 150).unwrap().blue();
        a.on(In::Button { n: 1, x: 80, y: 150, down: true, mods: Mods::default() }, &mut p, &|| (0, 0));
        a.on(In::Move { x: 120, y: 150, held: true }, &mut p, &|| (0, 0));
        a.on(In::Button { n: 1, x: 120, y: 150, down: false, mods: Mods::default() }, &mut p, &|| (0, 0));
        assert_eq!((at(&p), p.map.pixel(100, 150).unwrap().red()), (0xf0, 0x3b));
        key(&mut a, &mut p, 0x7a, Some('z'), true, false);
        assert_eq!(p.map.pixel(100, 150).unwrap().red(), 255);
    }
    #[test]
    fn the_stopwatch_counts() {
        assert_eq!(Watch::say(Duration::from_millis(61_230)), "01:01.23");
        assert_eq!(Watch::say(Duration::from_secs(3600)), "1:00:00.00");
        let mut w = Watch::new(false);
        w.press(0);
        w.press(1);
        w.press(0);
        assert!(w.since.is_none() && w.laps.len() == 1);
    }
}
