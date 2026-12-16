//! A terminal: the letters of a shell (here or over SSH) in a window, with scroll-back, colours and copying.
use crate::theme::mix;
use crate::draw::{Face, Pix, Rgb};
use crate::ui::{App, In, Look, Mods, Out, Waker};
use crate::Failed;
use std::io::{Read, Write};
use std::num::NonZeroU16;
use std::sync::mpsc::{channel, Receiver, Sender};
use vt100::{Color, MouseProtocolEncoding, MouseProtocolMode};

const SIZE: f32 = 16.0;
const PAD: u16 = 6;
/// The paper of the picture on the icon.
const BACK: Rgb = 0x11151f;
const START: (u16, u16) = (90, 28);

/// The two directions of a shell, and how it learns the window's size in letters (columns, rows).
pub struct Pipe {
    pub read: Box<dyn Read + Send>,
    pub write: Box<dyn Write + Send>,
    pub resize: Box<dyn FnMut(u16, u16) + Send>,
}

/// A shell of this computer.
pub struct Shell {
    pub program: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

/// Starts a shell of this computer in a terminal of its own.
pub fn local(shell: &Shell) -> Result<Pipe, Failed> {
    use portable_pty::{native_pty_system, CommandBuilder, PtySize};
    let size = |c: u16, r: u16| PtySize { rows: r, cols: c, pixel_width: 0, pixel_height: 0 };
    let pair = native_pty_system().openpty(size(START.0, START.1))?;
    let mut cmd = CommandBuilder::new(&shell.program);
    cmd.args(&shell.args);
    cmd.env("TERM", "xterm-256color");
    shell.env.iter().for_each(|(k, v)| cmd.env(k, v));
    if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        cmd.cwd(home);
    }
    let mut child = pair.slave.spawn_command(cmd)?;
    drop(pair.slave);
    let (read, write) = (pair.master.try_clone_reader()?, pair.master.take_writer()?);
    let mut killer = child.clone_killer();
    let master = std::sync::Arc::new(std::sync::Mutex::new(Some(pair.master)));
    // On Windows the reading end stays open after the shell has ended: closing the terminal ends it.
    let keep = master.clone();
    std::thread::Builder::new().name("shell".into()).spawn(move || {
        let _ = child.wait();
        drop(keep.lock().unwrap_or_else(|p| p.into_inner()).take());
    })?;
    struct Ends<W>(W, Box<dyn portable_pty::ChildKiller + Send + Sync>);
    impl<W: Write> Write for Ends<W> {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.0.write(b)
        }
        fn flush(&mut self) -> std::io::Result<()> {
            self.0.flush()
        }
    }
    impl<W> Drop for Ends<W> {
        fn drop(&mut self) {
            let _ = self.1.kill();
        }
    }
    let write = Box::new(Ends(write, std::mem::replace(&mut killer, Box::new(NoKill))));
    Ok(Pipe {
        read,
        write,
        resize: Box::new(move |c, r| {
            if let Some(m) = master.lock().unwrap_or_else(|p| p.into_inner()).as_ref() {
                let _ = m.resize(size(c, r));
            }
        }),
    })
}

#[derive(Debug)]
struct NoKill;
impl portable_pty::ChildKiller for NoKill {
    fn kill(&mut self) -> std::io::Result<()> {
        Ok(())
    }
    fn clone_killer(&self) -> Box<dyn portable_pty::ChildKiller + Send + Sync> {
        Box::new(NoKill)
    }
}

/// What the parser does not do itself: answers to questions, the title.
#[derive(Default)]
struct Asks {
    answers: Vec<u8>,
    title: Option<String>,
}

impl vt100::Callbacks for Asks {
    fn set_window_title(&mut self, _: &mut vt100::Screen, title: &[u8]) {
        self.title = Some(String::from_utf8_lossy(title).into_owned());
    }
    fn unhandled_csi(&mut self, screen: &mut vt100::Screen, i1: Option<u8>, _: Option<u8>, params: &[&[u16]], c: char) {
        let first = params.first().and_then(|p| p.first()).copied().unwrap_or(0);
        match (i1, c, first) {
            (None, 'n', 5) => self.answers.extend(b"\x1b[0n"),
            (None, 'n', 6) => {
                let (r, c) = screen.cursor_position();
                self.answers.extend(format!("\x1b[{};{}R", r + 1, c + 1).bytes());
            }
            (None, 'c', 0) => self.answers.extend(b"\x1b[?62;22c"),
            (Some(b'>'), 'c', 0) => self.answers.extend(b"\x1b[>0;10;1c"),
            _ => {}
        }
    }
}

type Cell = (String, bool, Rgb, Rgb, bool, bool);

pub struct Terminal {
    title: String,
    parser: vt100::Parser<Asks>,
    data: Receiver<Option<Vec<u8>>>,
    write: Box<dyn Write + Send>,
    resize: Box<dyn FnMut(u16, u16) + Send>,
    grid: (u16, u16),
    /// What each row shows, to send only the ones that change.
    shown: Vec<Vec<Cell>>,
    focus: bool,
    ended: bool,
    from: Option<(i32, u16)>,
    select: Option<((i32, u16), (i32, u16))>,
    letter: (f32, f32),
}

pub struct Reader(Box<dyn Read + Send>, Sender<Option<Vec<u8>>>);
impl Reader {
    pub fn run(mut self, wake: Waker) -> Result<(), Failed> {
        let mut buf = vec![0u8; 1 << 16];
        loop {
            let n = self.0.read(&mut buf).unwrap_or(0);
            self.1.send((n > 0).then(|| buf[..n].to_vec()))?;
            if !wake.wake() || n == 0 {
                return Ok(());
            }
        }
    }
}

const BASIC: [Rgb; 16] = [
    0x1b2130, 0xe0524a, 0x4fb86a, 0xd9a43a, 0x4c82f0, 0xb565d9, 0x35b3c4, 0xc9d0de, 0x66708a, 0xff7a70, 0x7ae08f, 0xffcf66, 0x82a9ff, 0xd992f7, 0x6ddbe8, 0xffffff,
];

/// The same colours for light paper: dark enough to be read on it.
const BASIC_LIGHT: [Rgb; 16] = [
    0x1d2433, 0xc0392b, 0x1e8449, 0x8f6200, 0x2456c8, 0x8e3fb5, 0x0e7c8c, 0x5c6577, 0x7a8499, 0xd9483b, 0x24924f, 0xa87400, 0x3a6cf0, 0xa44fd0, 0x138a9b, 0x2b3346,
];

/// `light`: letters on light paper.
fn indexed(i: u8, light: bool) -> Rgb {
    match i {
        0..=15 if light => BASIC_LIGHT[i as usize],
        0..=15 => BASIC[i as usize],
        16..=231 => {
            let i = i as u32 - 16;
            let v = |n: u32| if n == 0 { 0 } else { 55 + n * 40 };
            v(i / 36) << 16 | v(i / 6 % 6) << 8 | v(i % 6)
        }
        _ => (8 + (i as u32 - 232) * 10) * 0x010101,
    }
}

fn nz(n: u16) -> NonZeroU16 {
    NonZeroU16::new(n.max(1)).unwrap()
}

impl Terminal {
    pub fn new(pipe: Pipe, title: &str) -> (Terminal, Reader) {
        let (tx, data) = channel();
        let mut p = Pix::new(1, 1);
        let letter = (p.width("M", Face::Mono, SIZE).round().max(1.0), (SIZE * 1.3).round());
        let t = Terminal {
            title: title.into(),
            parser: vt100::Parser::new_with_callbacks(nz(START.1), nz(START.0), 10_000, Asks::default()),
            data,
            write: pipe.write,
            resize: pipe.resize,
            grid: START,
            shown: vec![],
            focus: true,
            ended: false,
            from: None,
            select: None,
            letter,
        };
        (t, Reader(pipe.read, tx))
    }

    fn send(&mut self, b: &[u8]) {
        let _ = self.write.write_all(b).and_then(|_| self.write.flush());
    }

    /// The row of the whole history that the top of the window shows; rows are counted from the live screen.
    fn back(&self) -> i32 {
        self.parser.screen().scrollback() as i32
    }

    fn cell_at(&self, x: i16, y: i16) -> (u16, u16) {
        let c = ((x as f32 - PAD as f32) / self.letter.0).clamp(0.0, self.grid.0 as f32 - 1.0) as u16;
        let r = ((y as f32 - PAD as f32) / self.letter.1).clamp(0.0, self.grid.1 as f32 - 1.0) as u16;
        (r, c)
    }

    fn selected(&self, r: i32, c: u16) -> bool {
        self.select.is_some_and(|(a, b)| {
            let (a, b) = if a <= b { (a, b) } else { (b, a) };
            (r, c) >= a && (r, c) <= b
        })
    }

    fn text(&mut self) -> String {
        let Some((a, b)) = self.select else { return String::new() };
        let (a, b) = if a <= b { (a, b) } else { (b, a) };
        let back = self.back();
        let mut s = String::new();
        for r in a.0..=b.0 {
            // Brings the row into view to read it.
            let want = (-r).max(0);
            self.parser.screen_mut().set_scrollback(want as usize);
            let row = (r + self.back()).clamp(0, self.grid.1 as i32 - 1) as u16;
            let (from, to) = (if r == a.0 { a.1 } else { 0 }, if r == b.0 { b.1 } else { self.grid.0 - 1 });
            let mut line = String::new();
            for c in from..=to {
                match self.parser.screen().cell(row, c) {
                    Some(x) if x.is_wide_continuation() => {}
                    Some(x) if x.has_contents() => line.push_str(x.contents()),
                    _ => line.push(' '),
                }
            }
            let joined = self.parser.screen().row_wrapped(row) && r != b.0;
            s.push_str(if joined { &line } else { line.trim_end() });
            if !joined && r != b.0 {
                s.push('\n');
            }
        }
        self.parser.screen_mut().set_scrollback(back as usize);
        s
    }

    /// Draws the rows that differ from what is shown.
    fn paint(&mut self, p: &mut Pix) -> Out {
        let (lw, lh) = self.letter;
        let (cols, rows) = self.grid;
        let t = p.t;
        let (paper, ink) = (t.surface, t.text);
        let fresh = self.shown.len() != rows as usize;
        if fresh {
            p.clear(paper);
            self.shown = vec![vec![]; rows as usize];
        }
        let mut out = Out { all: fresh, title: self.parser.callbacks_mut().title.take().filter(|t| !t.to_lowercase().ends_with(".exe")), ..Default::default() };
        let back = self.back();
        for r in 0..rows {
            let screen = self.parser.screen();
            let cursor = (back == 0 && !screen.hide_cursor() && !self.ended && screen.cursor_position().0 == r).then(|| screen.cursor_position().1);
            let line: Vec<Cell> = (0..cols)
                .map(|c| {
                    let Some(x) = screen.cell(r, c) else { return (String::new(), false, ink, paper, false, false) };
                    // On a colour of its own a letter keeps the colours made for dark paper.
                    let light = !t.dark && x.bgcolor() == Color::Default && !x.inverse();
                    let pick = |c: Color, letter: bool| match c {
                        Color::Default if letter => ink,
                        Color::Default => paper,
                        Color::Idx(i) if letter => indexed(if x.bold() && i < 8 { i + 8 } else { i }, light),
                        Color::Idx(i) => indexed(i, false),
                        Color::Rgb(r, g, b) => u32::from_be_bytes([0, r, g, b]),
                    };
                    let (mut f, mut b) = (pick(x.fgcolor(), true), pick(x.bgcolor(), false));
                    if x.dim() {
                        f = mix(f, b, 0.45);
                    }
                    if x.inverse() {
                        std::mem::swap(&mut f, &mut b);
                    }
                    if self.selected(r as i32 - back, c) {
                        b = mix(paper, t.accent, 0.35);
                        f = ink;
                    }
                    if cursor == Some(c) {
                        (f, b) = if self.focus { (t.accent_text, t.accent) } else { (f, mix(paper, t.muted, 0.5)) };
                    }
                    (x.contents().to_string(), x.is_wide_continuation(), f, b, x.bold(), x.underline())
                })
                .collect();
            if self.shown[r as usize] == line {
                continue;
            }
            let y = PAD as f32 + r as f32 * lh;
            p.rect(0.0, y, p.size().0, lh, paper);
            for (c, (_, _, _, b, ..)) in line.iter().enumerate().filter(|(_, c)| c.3 != paper) {
                p.rect(PAD as f32 + c as f32 * lw, y, lw, lh, *b);
            }
            for (c, (s, rest, f, _, bold, under)) in line.iter().enumerate() {
                let x = PAD as f32 + c as f32 * lw;
                if *under {
                    p.rect(x, y + lh - 3.0, lw, 1.0, *f);
                }
                if *rest {
                    continue;
                }
                for ch in s.chars().filter(|c| *c != ' ') {
                    if !lines(p, ch, x, y, lw, lh, *f) {
                        p.glyph(ch, if *bold { Face::MonoBold } else { Face::Mono }, SIZE, x, y + lh * 0.76, *f);
                    }
                }
            }
            self.shown[r as usize] = line;
            out.rows.push((y as u32, lh as u32));
        }
        out
    }

    fn mouse(&mut self, n: u8, x: i16, y: i16, down: bool, moving: bool, m: Mods) -> bool {
        let s = self.parser.screen();
        let wanted = match s.mouse_protocol_mode() {
            MouseProtocolMode::None => false,
            MouseProtocolMode::Press => down && !moving,
            MouseProtocolMode::PressRelease => !moving,
            MouseProtocolMode::ButtonMotion => !moving || self.from.is_some(),
            MouseProtocolMode::AnyMotion => true,
        };
        // Shift keeps the mouse for selecting.
        if !wanted || m.shift {
            return false;
        }
        let sgr = s.mouse_protocol_encoding() == MouseProtocolEncoding::Sgr;
        let (r, c) = self.cell_at(x, y);
        let code = match n { 1..=3 => n - 1, 4..=7 => 60 + n, _ => 3 } + if moving { 32 } else { 0 } + if m.alt { 8 } else { 0 } + if m.ctrl { 16 } else { 0 };
        let b = if sgr {
            format!("\x1b[<{code};{};{}{}", c + 1, r + 1, if down { 'M' } else { 'm' }).into_bytes()
        } else {
            let code = if down { code } else { 3 };
            vec![0x1b, b'[', b'M', 32 + code, 33 + c.min(222) as u8, 33 + r.min(222) as u8]
        };
        self.send(&b);
        true
    }
}

/// Lines and blocks are drawn to the edges of their cell, so that frames have no gaps.
fn lines(p: &mut Pix, ch: char, x: f32, y: f32, w: f32, h: f32, c: Rgb) -> bool {
    let (mx, my) = (x + (w / 2.0).floor(), y + (h / 2.0).floor());
    // left, right, up, down
    let arms = match ch {
        '─' | '━' => [1, 1, 0, 0],
        '│' | '┃' => [0, 0, 1, 1],
        '┌' | '╭' => [0, 1, 0, 1],
        '┐' | '╮' => [1, 0, 0, 1],
        '└' | '╰' => [0, 1, 1, 0],
        '┘' | '╯' => [1, 0, 1, 0],
        '├' => [0, 1, 1, 1],
        '┤' => [1, 0, 1, 1],
        '┬' => [1, 1, 0, 1],
        '┴' => [1, 1, 1, 0],
        '┼' => [1, 1, 1, 1],
        '█' => {
            p.rect(x, y, w, h, c);
            return true;
        }
        '▀' => {
            p.rect(x, y, w, my - y, c);
            return true;
        }
        '▄' => {
            p.rect(x, my, w, y + h - my, c);
            return true;
        }
        _ => return false,
    };
    if arms[0] == 1 { p.rect(x, my, mx - x + 1.0, 1.0, c) }
    if arms[1] == 1 { p.rect(mx, my, x + w - mx, 1.0, c) }
    if arms[2] == 1 { p.rect(mx, y, 1.0, my - y + 1.0, c) }
    if arms[3] == 1 { p.rect(mx, my, 1.0, y + h - my, c) }
    true
}

/// The bytes a key sends.
fn key_bytes(sym: u32, ch: Option<char>, m: Mods, app_cursor: bool) -> Vec<u8> {
    let n = 1 + m.shift as u8 + 2 * m.alt as u8 + 4 * m.ctrl as u8;
    let arrow = |c: char| if n > 1 { format!("\x1b[1;{n}{c}") } else if app_cursor { format!("\x1bO{c}") } else { format!("\x1b[{c}") };
    let tilde = |k: u8| if n > 1 { format!("\x1b[{k};{n}~") } else { format!("\x1b[{k}~") };
    let s = match sym {
        0xff0d | 0xff8d => "\r".into(),
        0xff08 => if m.ctrl { "\x08".into() } else { "\x7f".into() },
        0xff09 => if m.shift { "\x1b[Z".into() } else { "\t".into() },
        0xfe20 => "\x1b[Z".into(),
        0xff1b => "\x1b".into(),
        0xff52 | 0xff97 => arrow('A'),
        0xff54 | 0xff99 => arrow('B'),
        0xff53 | 0xff98 => arrow('C'),
        0xff51 | 0xff96 => arrow('D'),
        0xff50 | 0xff95 => arrow('H'),
        0xff57 | 0xff9c => arrow('F'),
        0xff63 | 0xff9e => tilde(2),
        0xffff | 0xff9f => tilde(3),
        0xff55 | 0xff9a => tilde(5),
        0xff56 | 0xff9b => tilde(6),
        0xffbe..=0xffc1 => {
            let c = (b'P' + (sym - 0xffbe) as u8) as char;
            if n > 1 { format!("\x1b[1;{n}{c}") } else { format!("\x1bO{c}") }
        }
        0xffc2..=0xffc9 => tilde([15, 17, 18, 19, 20, 21, 23, 24][(sym - 0xffc2) as usize]),
        _ => {
            let Some(c) = ch else { return vec![] };
            let mut v = if m.alt { vec![0x1b] } else { vec![] };
            match c {
                '@'..='~' | ' ' if m.ctrl => v.push(c as u8 & 0x1f),
                '/' if m.ctrl => v.push(0x1f),
                '2' if m.ctrl => v.push(0),
                _ => v.extend(c.to_string().bytes()),
            }
            return v;
        }
    };
    if m.alt && s.len() == 1 { format!("\x1b{s}").into_bytes() } else { s.into_bytes() }
}

impl App for Terminal {
    fn look(&self) -> Look {
        let (lw, lh) = (self.letter.0 as u16, self.letter.1 as u16);
        let pad = PAD * 2;
        Look {
            title: self.title.clone(),
            class: "Terminal",
            size: (START.0 * lw + pad, START.1 * lh + pad),
            min: (20 * lw + pad, 4 * lh + pad),
            step: Some(((lw, lh), (pad, pad))),
            tick: None,
        }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        match e {
            In::Resize => {
                let (w, h) = pix.size();
                let cols = (((w - PAD as f32 * 2.0) / self.letter.0) as u16).max(2);
                let rows = (((h - PAD as f32 * 2.0) / self.letter.1) as u16).max(1);
                if (cols, rows) != self.grid {
                    self.grid = (cols, rows);
                    self.parser.set_size(nz(rows), nz(cols));
                    self.select = None;
                    (self.resize)(cols, rows);
                }
                self.shown.clear();
            }
            In::Wake => {
                while let Ok(d) = self.data.try_recv() {
                    match d {
                        Some(b) => self.parser.process(&b),
                        None => return Out { quit: true, ..Default::default() },
                    }
                }
                let a = std::mem::take(&mut self.parser.callbacks_mut().answers);
                if !a.is_empty() {
                    self.send(&a);
                }
            }
            In::Key { sym, ch, mods } => {
                let upper = ch.map(|c| c.to_ascii_uppercase());
                if mods.ctrl && mods.shift && upper == Some('C') {
                    let t = self.text();
                    return Out { copy: (!t.is_empty()).then_some((t, true)), ..Default::default() };
                }
                if (mods.ctrl && mods.shift && upper == Some('V')) || (mods.shift && matches!(sym, 0xff63 | 0xff9e)) {
                    return Out { paste: Some(true), ..Default::default() };
                }
                if mods.shift && matches!(sym, 0xff55 | 0xff56 | 0xff9a | 0xff9b) && !self.parser.screen().alternate_screen() {
                    let page = self.grid.1 as usize - 1;
                    let at = self.parser.screen().scrollback();
                    self.parser.screen_mut().set_scrollback(if matches!(sym, 0xff55 | 0xff9a) { at + page } else { at.saturating_sub(page) });
                    return self.paint(pix);
                }
                let b = key_bytes(sym, ch, mods, self.parser.screen().application_cursor());
                if b.is_empty() {
                    return Out::default();
                }
                self.send(&b);
                self.select = None;
                self.parser.screen_mut().set_scrollback(0);
            }
            In::Paste(t) => {
                let t = t.replace("\r\n", "\r").replace('\n', "\r");
                if self.parser.screen().bracketed_paste() {
                    let t = t.replace("\x1b[201~", "");
                    self.send(format!("\x1b[200~{t}\x1b[201~").as_bytes());
                } else {
                    self.send(t.as_bytes());
                }
                self.parser.screen_mut().set_scrollback(0);
            }
            In::Button { n, x, y, down, mods } => {
                if self.mouse(n, x, y, down, false, mods) {
                    self.from = (down && n < 4).then_some((0, 0));
                    return Out::default();
                }
                let (r, c) = self.cell_at(x, y);
                match n {
                    1 if down => {
                        self.from = Some((r as i32 - self.back(), c));
                        self.select = None;
                    }
                    1 => {
                        self.from = None;
                        let t = self.text();
                        let copy = (!t.is_empty()).then_some((t, false));
                        return Out { copy, ..self.paint(pix) };
                    }
                    2 if down => return Out { paste: Some(false), ..Default::default() },
                    3 if down => return Out { paste: Some(true), ..Default::default() },
                    4 | 5 if down => {
                        if self.parser.screen().alternate_screen() {
                            let b = key_bytes(if n == 4 { 0xff52 } else { 0xff54 }, None, Mods::default(), self.parser.screen().application_cursor());
                            self.send(&b.repeat(3));
                        } else {
                            let at = self.parser.screen().scrollback();
                            self.parser.screen_mut().set_scrollback(if n == 4 { at + 3 } else { at.saturating_sub(3) });
                        }
                    }
                    _ => return Out::default(),
                }
            }
            In::Move { x, y, held } => {
                if self.mouse(if held { 1 } else { 0 }, x, y, true, true, Mods::default()) || !held {
                    return Out::default();
                }
                let Some(from) = self.from else { return Out::default() };
                let (r, c) = self.cell_at(x, y);
                self.select = Some((from, (r as i32 - self.back(), c)));
            }
            In::Focus(on) => self.focus = on,
            In::Tick => return Out::default(),
        }
        self.paint(pix)
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        p.round(0.0, n * 0.06, n, n * 0.88, n * 0.14, BACK);
        p.round(0.0, n * 0.06, n, n * 0.2, n * 0.1, 0x3b6cf0);
        p.line(&[(n * 0.2, n * 0.42), (n * 0.4, n * 0.57), (n * 0.2, n * 0.72)], n * 0.08, 0x7ae08f);
        p.line(&[(n * 0.48, n * 0.74), (n * 0.76, n * 0.74)], n * 0.08, 0xffffff);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Default)]
    struct Sink(Arc<Mutex<Vec<u8>>>);
    impl Write for Sink {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend(b);
            Ok(b.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn keys_as_terminals_send_them() {
        let m = Mods::default();
        let ctrl = Mods { ctrl: true, ..m };
        assert_eq!(key_bytes(0xff52, None, m, false), b"\x1b[A");
        assert_eq!(key_bytes(0xff52, None, m, true), b"\x1bOA");
        assert_eq!(key_bytes(0xff53, None, ctrl, false), b"\x1b[1;5C");
        assert_eq!(key_bytes(0x63, Some('c'), ctrl, false), b"\x03");
        assert_eq!(key_bytes(0xffc2, None, m, false), b"\x1b[15~");
        assert_eq!(key_bytes(0x0100_ac00, Some('가'), m, false), "가".as_bytes());
    }

    #[test]
    fn shows_answers_scrolls_and_copies() {
        let out = Sink::default();
        let (mut t, r) = Terminal::new(Pipe { read: Box::new(std::io::empty()), write: Box::new(out.clone()), resize: Box::new(|_, _| {}) }, "t");
        let mut p = Pix::new(START.0 as u32 * t.letter.0 as u32 + 12, START.1 as u32 * t.letter.1 as u32 + 12);
        let at = || (0, 0);
        assert!(t.on(In::Resize, &mut p, &at).all);
        r.1.send(Some("첫 줄 abc\r\n\x1b[31mred\x1b[0m\x1b[6n\x1b]0;제목\x07".as_bytes().to_vec())).unwrap();
        let o = t.on(In::Wake, &mut p, &at);
        assert_eq!(o.title.as_deref(), Some("제목"));
        assert_eq!(o.rows.len(), 2, "only the changed rows are sent");
        assert_eq!(*out.0.lock().unwrap(), b"\x1b[2;4R");
        let y = PAD as i16 + 2;
        let x = |c: i16| PAD as i16 + c * t.letter.0 as i16 + 1;
        let (a, b) = (x(0), x(8));
        t.on(In::Button { n: 1, x: a, y, down: true, mods: Mods::default() }, &mut p, &at);
        t.on(In::Move { x: b, y, held: true }, &mut p, &at);
        assert_eq!(t.text(), "첫 줄 abc");
        for i in 0..100 {
            r.1.send(Some(format!("{i}\r\n").into_bytes())).unwrap();
        }
        t.on(In::Wake, &mut p, &at);
        t.on(In::Button { n: 4, x: a, y, down: true, mods: Mods::default() }, &mut p, &at);
        assert_eq!(t.back(), 3);
        r.1.send(None).unwrap();
        assert!(t.on(In::Wake, &mut p, &at).quit);
    }

    #[cfg(windows)]
    #[test]
    fn a_shell_of_this_computer_answers() {
        let mut p = local(&Shell { program: "cmd.exe".into(), args: vec!["/q".into(), "/k".into(), "echo MARK%OS%".into()], env: vec![] }).unwrap();
        let (tx, rx) = channel();
        std::thread::spawn(move || {
            let mut b = [0; 4096];
            while let Ok(n) = p.read.read(&mut b) {
                if n == 0 || tx.send(b[..n].to_vec()).is_err() {
                    break;
                }
            }
            let _ = tx.send(vec![]);
        });
        let mut all = Vec::new();
        let mut write = Some(p.write);
        let mut ended = false;
        while let Ok(b) = rx.recv_timeout(std::time::Duration::from_secs(20)) {
            if b.is_empty() {
                ended = true;
                break;
            }
            // The terminal of Windows asks where the cursor is, and waits for the answer.
            if b.windows(4).any(|w| w == b"\x1b[6n") {
                write.as_mut().unwrap().write_all(b"\x1b[1;1R").unwrap();
            }
            all.extend(b);
            if String::from_utf8_lossy(&all).contains("MARKWindows_NT") {
                write.take();
            }
        }
        assert!(String::from_utf8_lossy(&all).contains("MARKWindows_NT"));
        assert!(ended, "the shell ends with its window");
    }
}
