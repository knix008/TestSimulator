//! Looking things up: the load of this computer, colours, letters, and what the display can do.
use crate::desk::inside;
use crate::draw::{Face, Pix};
use crate::theme::mix;
use crate::ui::{App, In, Look, Out};
use std::time::Duration;

fn all() -> Out {
    Out { all: true, ..Default::default() }
}

// ---------------------------------------------------------------- load

/// (busy, all) time of the processors so far, and the used share of the memory (0 to 1).
#[cfg(windows)]
fn load() -> (u64, u64, f32) {
    #[repr(C)]
    struct Memory {
        length: u32,
        load: u32,
        rest: [u64; 7],
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemTimes(idle: *mut u64, kernel: *mut u64, user: *mut u64) -> i32;
        fn GlobalMemoryStatusEx(m: *mut Memory) -> i32;
    }
    let (mut idle, mut kernel, mut user) = (0u64, 0u64, 0u64);
    let mut m = Memory { length: size_of::<Memory>() as u32, load: 0, rest: [0; 7] };
    // SAFETY: both only fill what is given to them; a FILETIME is two 32 bit halves, low one first.
    unsafe {
        GetSystemTimes(&mut idle, &mut kernel, &mut user);
        GlobalMemoryStatusEx(&mut m);
    }
    let _ = m.rest;
    // The kernel's time contains the idle time.
    ((kernel + user).saturating_sub(idle), kernel + user, m.load as f32 / 100.0)
}
#[cfg(target_os = "linux")]
fn load() -> (u64, u64, f32) {
    let stat = std::fs::read_to_string("/proc/stat").unwrap_or_default();
    let v: Vec<u64> = stat.lines().next().unwrap_or("").split_whitespace().skip(1).take(8).filter_map(|n| n.parse().ok()).collect();
    let (sum, idle) = (v.iter().sum::<u64>(), v.get(3).unwrap_or(&0) + v.get(4).unwrap_or(&0));
    let info = std::fs::read_to_string("/proc/meminfo").unwrap_or_default();
    let get = |k: &str| info.lines().find(|l| l.starts_with(k)).and_then(|l| l.split_whitespace().nth(1)?.parse::<f32>().ok());
    let used = get("MemTotal:").zip(get("MemAvailable:")).map_or(0.0, |(t, a)| 1.0 - a / t);
    (sum.saturating_sub(idle), sum, used)
}
#[cfg(not(any(windows, target_os = "linux")))]
fn load() -> (u64, u64, f32) {
    extern "C" {
        fn getloadavg(v: *mut f64, n: i32) -> i32;
    }
    static SEEN: std::sync::Mutex<(u64, u64)> = std::sync::Mutex::new((0, 0));
    let mut v = [0f64; 1];
    // SAFETY: fills at most the one number given.
    unsafe { getloadavg(v.as_mut_ptr(), 1) };
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get()) as f64;
    let mut s = SEEN.lock().unwrap_or_else(|e| e.into_inner());
    // Waiting programs for each processor, as steps of a counter like the other systems have.
    *s = (s.0 + ((v[0] / cores).min(1.0) * 1000.0) as u64, s.1 + 1000);
    (s.0, s.1, 0.0)
}

pub struct Load {
    korean: bool,
    last: (u64, u64),
    cpu: Vec<f32>,
    memory: Vec<f32>,
}

impl Load {
    pub fn new(korean: bool) -> Self {
        let (b, a, m) = load();
        Load { korean, last: (b, a), cpu: vec![], memory: vec![m] }
    }
    fn measure(&mut self) {
        let (b, a, m) = load();
        let all = a.saturating_sub(self.last.1);
        self.cpu.push(if all > 0 { (b.saturating_sub(self.last.0) as f32 / all as f32).min(1.0) } else { 0.0 });
        self.memory.push(m);
        self.last = (b, a);
        for v in [&mut self.cpu, &mut self.memory] {
            if v.len() > 2000 {
                v.drain(..1000);
            }
        }
    }
    fn draw(&self, p: &mut Pix) {
        let ((w, h), t) = (p.size(), p.t);
        p.clear(t.bg);
        let names = if self.korean { ["프로세서", "메모리"] } else { ["Processor", "Memory"] };
        let green = if t.dark { 0x4fd08a } else { 0x1e9e58 };
        let known = self.memory.iter().any(|m| *m > 0.0);
        let parts = if known { 2 } else { 1 };
        let ph = (h - 8.0) / parts as f32;
        for (i, (list, c)) in [(&self.cpu, t.accent), (&self.memory, green)].into_iter().enumerate().take(parts) {
            let top = 8.0 + i as f32 * ph;
            let now = list.last().copied().unwrap_or(0.0);
            p.text(names[i], Face::Bold, 14.0, 10.0, top + 15.0, t.text);
            let s = format!("{:.0} %", now * 100.0);
            let sw = p.width(&s, Face::Bold, 14.0);
            p.text(&s, Face::Bold, 14.0, w - 10.0 - sw, top + 15.0, c);
            let (x, y, gw, gh) = (8.0, top + 22.0, w - 16.0, (ph - 30.0).max(4.0));
            p.rect(x, y, gw, gh, t.surface);
            for q in 1..4 {
                p.rect(x, (y + gh * q as f32 / 4.0).round(), gw, 1.0, t.border);
            }
            let step = 3.0;
            let fit = (gw / step) as usize + 1;
            let seen = &list[list.len().saturating_sub(fit)..];
            let pts: Vec<(f32, f32)> = seen.iter().rev().enumerate().map(|(k, v)| (x + gw - k as f32 * step, y + gh - 1.0 - v * (gh - 2.0))).filter(|q| q.0 >= x).collect();
            if let (Some(a), Some(b)) = (pts.first(), pts.last()) {
                let mut area = pts.clone();
                area.extend([(b.0, y + gh), (a.0, y + gh)]);
                p.poly(&area, mix(t.surface, c, 0.28));
            }
            p.line(&pts, 2.0, c);
        }
    }
}

impl App for Load {
    fn look(&self) -> Look {
        Look { title: if self.korean { "시스템 부하" } else { "System load" }.into(), class: "Load", size: (360, 280), min: (160, 120), step: None, tick: Some(Duration::from_millis(1000)) }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        match e {
            In::Resize => {}
            In::Tick => self.measure(),
            _ => return Out::default(),
        }
        self.draw(pix);
        all()
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        p.round(0.0, n * 0.08, n, n * 0.84, n * 0.1, 0x1c2333);
        p.line(&[(n * 0.1, n * 0.7), (n * 0.3, n * 0.45), (n * 0.45, n * 0.6), (n * 0.65, n * 0.25), (n * 0.9, n * 0.5)], n * 0.09, 0x4fd08a);
    }
}

// ---------------------------------------------------------------- colours

const TABLE: (usize, usize) = (24, 13);

pub struct Colours {
    korean: bool,
    at: (usize, usize),
    copied: bool,
}

fn hsl(h: f32, s: f32, l: f32) -> u32 {
    let a = s * l.min(1.0 - l);
    [0.0, 8.0, 4.0].iter().fold(0, |c, n| {
        let k = (n + h * 12.0) % 12.0;
        c << 8 | ((l - a * (k - 3.0).min(9.0 - k).clamp(-1.0, 1.0)) * 255.0).round() as u32
    })
}

impl Colours {
    pub fn new(korean: bool) -> Self {
        Colours { korean, at: (14, 6), copied: false }
    }
    /// The last column is grey.
    fn colour((c, r): (usize, usize)) -> u32 {
        let l = 0.95 - r as f32 / (TABLE.1 - 1) as f32 * 0.88;
        if c == TABLE.0 - 1 { hsl(0.0, 0.0, 1.0 - r as f32 / (TABLE.1 - 1) as f32) } else { hsl(c as f32 / (TABLE.0 - 1) as f32, 0.85, l) }
    }
    fn cell(p: &Pix) -> (f32, f32) {
        let (w, h) = p.size();
        ((w - 16.0) / TABLE.0 as f32, (h - 24.0 - 62.0) / TABLE.1 as f32)
    }
    fn draw(&self, p: &mut Pix) {
        let ((w, h), t) = (p.size(), p.t);
        p.clear(t.bg);
        let (cw, ch) = Self::cell(p);
        for r in 0..TABLE.1 {
            for c in 0..TABLE.0 {
                let (x, y) = ((8.0 + c as f32 * cw).round(), (8.0 + r as f32 * ch).round());
                p.rect(x, y, (8.0 + (c + 1) as f32 * cw).round() - x, (8.0 + (r + 1) as f32 * ch).round() - y, Self::colour((c, r)));
            }
        }
        let (x, y) = (8.0 + self.at.0 as f32 * cw, 8.0 + self.at.1 as f32 * ch);
        p.frame(x - 1.0, y - 1.0, cw + 2.0, ch + 2.0, 3.0, 0x000000);
        p.frame(x, y, cw, ch, 1.5, 0xffffff);
        let c = Self::colour(self.at);
        p.round(8.0, h - 62.0, 92.0, 52.0, 8.0, c);
        p.text(&format!("#{c:06X}"), Face::MonoBold, 20.0, 112.0, h - 38.0, t.text);
        p.text(&format!("rgb({}, {}, {})", c >> 16, c >> 8 & 255, c & 255), Face::Mono, 14.0, 112.0, h - 16.0, t.muted);
        let s = match (self.korean, self.copied) {
            (true, true) => "복사했습니다",
            (true, false) => "누르면 복사",
            (false, true) => "Copied",
            (false, false) => "A click copies it",
        };
        let sw = p.width(s, Face::Text, 13.0);
        if w > 300.0 + sw {
            p.text(s, Face::Text, 13.0, w - 10.0 - sw, h - 16.0, if self.copied { t.accent } else { t.muted });
        }
    }
}

impl App for Colours {
    fn look(&self) -> Look {
        Look { title: if self.korean { "색상표" } else { "Colours" }.into(), class: "Colours", size: (520, 360), min: (280, 200), step: None, tick: None }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        let mut copy = None;
        match e {
            In::Resize => {}
            In::Button { n: 1, down: true, x, y, .. } | In::Move { x, y, held: true } => {
                let (cw, ch) = Self::cell(pix);
                let (c, r) = ((x as f32 - 8.0) / cw, (y as f32 - 8.0) / ch);
                if c < 0.0 || r < 0.0 || c >= TABLE.0 as f32 || r >= TABLE.1 as f32 {
                    return Out::default();
                }
                self.at = (c as usize, r as usize);
                self.copied = matches!(e, In::Button { .. });
            }
            In::Key { sym: s @ 0xff51..=0xff54, .. } => {
                let (c, r) = self.at;
                self.at = match s {
                    0xff51 => (c.saturating_sub(1), r),
                    0xff52 => (c, r.saturating_sub(1)),
                    0xff53 => ((c + 1).min(TABLE.0 - 1), r),
                    _ => (c, (r + 1).min(TABLE.1 - 1)),
                };
                self.copied = false;
            }
            In::Key { sym: 0xff0d, .. } => self.copied = true,
            In::Key { ch: Some('c'), mods, .. } if mods.ctrl => self.copied = true,
            _ => return Out::default(),
        }
        if self.copied {
            copy = Some((format!("#{:06X}", Self::colour(self.at)), true));
        }
        self.draw(pix);
        Out { copy, ..all() }
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        for i in 0..16 {
            let c = hsl((i % 4) as f32 / 4.0, 0.8, 0.75 - (i / 4) as f32 * 0.14);
            p.rect((i % 4) as f32 * n / 4.0, (i / 4) as f32 * n / 4.0, n / 4.0, n / 4.0, c);
        }
    }
}

// ---------------------------------------------------------------- letters

/// Parts of Unicode worth looking at: the first and the last letter, and their names.
const BLOCKS: [(u32, u32, &str, &str); 12] = [
    (0x21, 0x7e, "기본 글자", "Basic letters"),
    (0xa1, 0x17f, "유럽 글자", "European letters"),
    (0x370, 0x3ff, "그리스 글자", "Greek"),
    (0x400, 0x4ff, "키릴 글자", "Cyrillic"),
    (0x2010, 0x2044, "문장 부호", "Punctuation"),
    (0x20a0, 0x20bf, "돈 단위", "Currency"),
    (0x2190, 0x21ff, "화살표", "Arrows"),
    (0x2200, 0x22ff, "수학 기호", "Mathematics"),
    (0x2500, 0x25ff, "선과 도형", "Lines and shapes"),
    (0x2600, 0x26ff, "여러 기호", "Symbols"),
    (0x3131, 0x318e, "한글 낱자", "Hangul letters"),
    (0xac00, 0xd7a3, "한글", "Hangul"),
];
const ACROSS: usize = 16;
const DOWN: usize = 10;

pub struct Letters {
    korean: bool,
    block: usize,
    page: usize,
    pick: char,
    copied: bool,
}

impl Letters {
    pub fn new(korean: bool) -> Self {
        Letters { korean, block: 0, page: 0, pick: if korean { '가' } else { 'A' }, copied: false }
    }
    fn pages(&self) -> usize {
        let b = BLOCKS[self.block];
        ((b.1 - b.0) as usize + 1).div_ceil(ACROSS * DOWN)
    }
    fn at(&self, i: usize) -> Option<char> {
        let b = BLOCKS[self.block];
        let c = b.0 + (self.page * ACROSS * DOWN + i) as u32;
        (c <= b.1).then(|| char::from_u32(c)).flatten()
    }
    fn cell(p: &Pix) -> (f32, f32) {
        let (w, h) = p.size();
        ((w - 16.0) / ACROSS as f32, (h - 44.0 - 74.0) / DOWN as f32)
    }
    fn turn(&mut self, by: i32) {
        let to = self.page as i32 + by;
        if to < 0 {
            self.block = (self.block + BLOCKS.len() - 1) % BLOCKS.len();
            self.page = self.pages() - 1;
        } else if to as usize >= self.pages() {
            self.block = (self.block + 1) % BLOCKS.len();
            self.page = 0;
        } else {
            self.page = to as usize;
        }
    }
    fn arrows(p: &Pix) -> [(f32, f32, f32, f32); 2] {
        [(8.0, 7.0, 34.0, 28.0), (p.size().0 - 42.0, 7.0, 34.0, 28.0)]
    }
    fn draw(&self, p: &mut Pix) {
        let ((w, h), t) = (p.size(), p.t);
        p.clear(t.bg);
        let b = BLOCKS[self.block];
        p.centred(&format!("{}  {} / {}", if self.korean { b.2 } else { b.3 }, self.page + 1, self.pages()), Face::Bold, 16.0, w / 2.0, 27.0, t.text);
        for (q, s) in Self::arrows(p).into_iter().zip(["‹", "›"]) {
            p.button(q, s, false, true);
        }
        let (cw, ch) = Self::cell(p);
        let size = ch.min(cw) * 0.62;
        for i in 0..ACROSS * DOWN {
            let Some(c) = self.at(i) else { break };
            let (x, y) = (8.0 + (i % ACROSS) as f32 * cw, 42.0 + (i / ACROSS) as f32 * ch);
            let on = c == self.pick;
            p.round(x + 1.0, y + 1.0, cw - 2.0, ch - 2.0, 4.0, if on { t.accent } else { t.surface });
            p.centred(c.encode_utf8(&mut [0; 4]), Face::Text, size, x + cw / 2.0, y + ch / 2.0 + size * 0.36, if on { t.accent_text } else { t.text });
        }
        let s = self.pick.encode_utf8(&mut [0; 4]).to_string();
        p.round(8.0, h - 68.0, 60.0, 60.0, 8.0, t.surface);
        p.centred(&s, Face::Text, 42.0, 38.0, h - 24.0, t.text);
        let code: String = s.bytes().map(|b| format!("{b:02X} ")).collect();
        p.text(&format!("U+{:04X}   UTF-8 {code}", self.pick as u32), Face::Mono, 15.0, 82.0, h - 42.0, t.text);
        let note = match (self.korean, self.copied) {
            (true, true) => "복사했습니다",
            (true, false) => "글자를 누르면 복사됩니다",
            (false, true) => "Copied",
            (false, false) => "A click on a letter copies it",
        };
        p.text(note, Face::Text, 13.0, 82.0, h - 18.0, if self.copied { t.accent } else { t.muted });
    }
}

impl App for Letters {
    fn look(&self) -> Look {
        Look { title: if self.korean { "글자표" } else { "Letters" }.into(), class: "Letters", size: (560, 460), min: (360, 300), step: None, tick: None }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        self.copied = false;
        let mut copy = None;
        match e {
            In::Resize => {}
            In::Button { n: 4, down: true, .. } | In::Key { sym: 0xff51 | 0xff55, .. } => self.turn(-1),
            In::Button { n: 5, down: true, .. } | In::Key { sym: 0xff53 | 0xff56, .. } => self.turn(1),
            In::Button { n: 1, down: true, x, y, .. } => {
                if let Some(i) = Self::arrows(pix).iter().position(|q| inside(*q, x, y)) {
                    self.turn(if i == 0 { -1 } else { 1 });
                } else {
                    let (cw, ch) = Self::cell(pix);
                    let (c, r) = ((x as f32 - 8.0) / cw, (y as f32 - 42.0) / ch);
                    if c < 0.0 || r < 0.0 || c >= ACROSS as f32 || r >= DOWN as f32 {
                        return Out::default();
                    }
                    let Some(l) = self.at(r as usize * ACROSS + c as usize) else { return Out::default() };
                    (self.pick, self.copied) = (l, true);
                    copy = Some((l.to_string(), true));
                }
            }
            _ => return Out::default(),
        }
        self.draw(pix);
        Out { copy, ..all() }
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        p.round(0.0, 0.0, n, n, n * 0.14, 0x8a3fe0);
        p.centred("가", Face::Bold, n * 0.72, n / 2.0, n * 0.76, 0xffffff);
    }
}

// ---------------------------------------------------------------- the display

pub struct Info {
    korean: bool,
    facts: Vec<(String, String)>,
}

impl Info {
    pub fn new(korean: bool) -> Self {
        Info { korean, facts: vec![] }
    }
}

impl App for Info {
    fn look(&self) -> Look {
        Look { title: if self.korean { "디스플레이 정보" } else { "Display facts" }.into(), class: "Display facts", size: (480, 420), min: (300, 200), step: None, tick: None }
    }
    fn facts(&mut self, f: &crate::ui::Facts) {
        let n = |k: &str, e: &str| if self.korean { k.to_string() } else { e.to_string() };
        self.facts = vec![
            (n("디스플레이", "Display"), format!("127.0.0.1:{}", f.display)),
            (n("서버", "Server"), format!("{} ({})", f.vendor, f.release)),
            (n("프로토콜", "Protocol"), f.protocol.clone()),
            (n("화면 크기", "Screen"), format!("{} × {}", f.size.0, f.size.1)),
            (n("색 깊이", "Colours"), format!("{}", f.depth)),
            (n("가장 긴 요청", "Longest request"), format!("{} KB", f.longest / 1024)),
            (format!("{} {}", n("확장", "Extensions"), f.extensions.len()), f.extensions.join(", ")),
        ];
    }
    fn on(&mut self, e: In, p: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        if let In::Key { ch: Some('c'), mods, .. } = &e {
            if mods.ctrl {
                return Out { copy: Some((self.facts.iter().map(|(a, b)| format!("{a}: {b}\n")).collect(), true)), ..Default::default() };
            }
        }
        if !matches!(e, In::Resize) {
            return Out::default();
        }
        let ((w, _), t) = (p.size(), p.t);
        p.clear(t.surface);
        let x = 150.0;
        let mut y = 30.0;
        for (a, b) in &self.facts {
            p.text(a, Face::Bold, 14.0, 16.0, y, t.muted);
            let mut line = String::new();
            for word in b.split_inclusive(' ') {
                if !line.is_empty() && p.width(&line, Face::Text, 15.0) + p.width(word, Face::Text, 15.0) > w - x - 14.0 {
                    p.text(&line, Face::Text, 15.0, x, y, t.text);
                    line.clear();
                    y += 21.0;
                }
                line.push_str(word);
            }
            p.text(&line, Face::Text, 15.0, x, y, t.text);
            y += 32.0;
        }
        all()
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        p.round(0.0, n * 0.08, n, n * 0.66, n * 0.08, 0x46526e);
        p.rect(n * 0.08, n * 0.16, n * 0.84, n * 0.5, 0xdfe7fa);
        p.rect(n * 0.44, n * 0.74, n * 0.12, n * 0.14, 0x46526e);
        p.rect(n * 0.26, n * 0.86, n * 0.48, n * 0.1, 0x46526e);
        p.oval(n * 0.5, n * 0.26, n * 0.05, n * 0.05, 0x3b6cf0);
        p.rect(n * 0.46, n * 0.35, n * 0.08, n * 0.24, 0x3b6cf0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn colours_and_letters() {
        assert_eq!((hsl(0.0, 1.0, 0.5), hsl(1.0 / 3.0, 1.0, 0.5), hsl(2.0 / 3.0, 1.0, 0.5)), (0xff0000, 0x00ff00, 0x0000ff));
        let mut l = Letters::new(true);
        l.turn(-1);
        assert_eq!((l.block, l.page), (11, l.pages() - 1));
        assert!((0..ACROSS * DOWN).filter_map(|i| l.at(i)).last() == Some('힣'));
        l.turn(1);
        assert_eq!((l.block, l.page), (0, 0));
    }
    #[test]
    fn the_load_is_a_share() {
        let mut l = Load::new(false);
        std::thread::sleep(Duration::from_millis(120));
        l.measure();
        assert!((0.0..=1.0).contains(&l.cpu[0]), "{:?}", l.cpu);
        assert!((0.0..1.0).contains(&l.memory[1]), "{:?}", l.memory);
    }
}
