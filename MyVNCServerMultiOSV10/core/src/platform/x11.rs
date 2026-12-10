//! Linux and BSD desktops on X11 (and XWayland sessions that allow it): GetImage capture, monitors
//! from RandR, XTest for the keyboard and mouse, XFixes for the pointer's shape.

use super::keysym as ks;
use super::{Capturer, DisplayInfo, Input, Screen};
use crate::encode::cursor::CursorShape;
use crate::frame::Frame;
use std::process::Command;
use x11rb::connection::Connection;
use x11rb::protocol::randr::ConnectionExt as _;
use x11rb::protocol::xfixes::ConnectionExt as _;
use x11rb::protocol::xproto::{self, ConnectionExt as _, ImageFormat};
use x11rb::protocol::xtest::ConnectionExt as _;
use x11rb::rust_connection::RustConnection;

pub const NAME: &str = "X11";

pub fn init() {}

fn connect() -> Option<(RustConnection, xproto::Window)> {
    let (conn, screen) = x11rb::connect(None).ok()?;
    let root = conn.setup().roots.get(screen)?.root;
    Some((conn, root))
}

fn root_size(conn: &RustConnection, root: xproto::Window) -> Option<(u32, u32)> {
    let g = conn.get_geometry(root).ok()?.reply().ok()?;
    Some((g.width as u32, g.height as u32))
}

pub fn displays() -> Vec<DisplayInfo> {
    let Some((conn, root)) = connect() else { return Vec::new() };
    let mut list = Vec::new();
    if let Some(reply) = conn.randr_get_monitors(root, true).ok().and_then(|c| c.reply().ok()) {
        for m in reply.monitors {
            let name = conn.get_atom_name(m.name).ok().and_then(|c| c.reply().ok()).map(|r| String::from_utf8_lossy(&r.name).into_owned()).unwrap_or_default();
            list.push(DisplayInfo { index: list.len(), name, x: m.x as i32, y: m.y as i32, width: m.width as u32, height: m.height as u32, primary: m.primary });
        }
    }
    if list.is_empty() {
        if let Some((w, h)) = root_size(&conn, root) {
            list.push(DisplayInfo { index: 0, name: "Screen".into(), x: 0, y: 0, width: w, height: h, primary: true });
        }
    }
    list
}

fn area(conn: &RustConnection, root: xproto::Window, display: &str, part: Option<(u32, u32, u32, u32)>) -> Result<(i32, i32, u32, u32), String> {
    let (w, h) = root_size(conn, root).ok_or("cannot read the X screen size")?;
    let (x, y, w, h) = if display == "all" || display.is_empty() {
        (0, 0, w, h)
    } else {
        let index: usize = display.parse().map_err(|_| format!("unknown display {display}"))?;
        let d = displays().into_iter().nth(index).ok_or_else(|| format!("display {index} does not exist"))?;
        (d.x, d.y, d.width, d.height)
    };
    Ok(match part {
        Some((px, py, pw, ph)) => {
            let px = px.min(w - 1);
            let py = py.min(h - 1);
            (x + px as i32, y + py as i32, pw.clamp(1, w - px), ph.clamp(1, h - py))
        }
        None => (x, y, w, h),
    })
}

pub struct X11Capturer {
    conn: RustConnection,
    root: xproto::Window,
    display: String,
    part: Option<(u32, u32, u32, u32)>,
}

impl Capturer for X11Capturer {
    fn capture(&mut self) -> Result<Frame, String> {
        let (x, y, w, h) = area(&self.conn, self.root, &self.display, self.part)?;
        let reply = self.conn.get_image(ImageFormat::Z_PIXMAP, self.root, x as i16, y as i16, w as u16, h as u16, !0).map_err(|e| e.to_string())?.reply().map_err(|e| e.to_string())?;
        let bpp = self.conn.setup().pixmap_formats.iter().find(|f| f.depth == reply.depth).map(|f| f.bits_per_pixel).unwrap_or(32);
        let msb = self.conn.setup().image_byte_order == xproto::ImageOrder::MSB_FIRST;
        let mut frame = Frame::new(w, h);
        match bpp {
            32 => {
                let row = (w * 4) as usize;
                for yy in 0..h as usize {
                    let src = &reply.data[yy * row..yy * row + row];
                    let dst = &mut frame.data[yy * row..yy * row + row];
                    if msb {
                        for (d, s) in dst.chunks_exact_mut(4).zip(src.chunks_exact(4)) {
                            d.copy_from_slice(&[s[3], s[2], s[1], 255]);
                        }
                    } else {
                        dst.copy_from_slice(src);
                    }
                }
            }
            16 => {
                let row = (w as usize * 2).div_ceil(4) * 4;
                for yy in 0..h {
                    for xx in 0..w {
                        let i = yy as usize * row + xx as usize * 2;
                        let v = if msb { u16::from_be_bytes([reply.data[i], reply.data[i + 1]]) } else { u16::from_le_bytes([reply.data[i], reply.data[i + 1]]) } as u32;
                        let r = ((v >> 11) & 31) * 255 / 31;
                        let g = ((v >> 5) & 63) * 255 / 63;
                        let b = (v & 31) * 255 / 31;
                        frame.set_pixel(xx, yy, (r << 16) | (g << 8) | b);
                    }
                }
            }
            other => return Err(format!("{other}-bit X screens are not supported")),
        }
        Ok(frame)
    }
}

pub fn open(display: &str, part: Option<(u32, u32, u32, u32)>) -> Result<Screen, String> {
    let (conn, root) = connect().ok_or("no X display (is DISPLAY set?)")?;
    let rect = area(&conn, root, display, part)?;
    Ok(Screen { capturer: Box::new(X11Capturer { conn, root, display: display.to_string(), part }), origin: (rect.0 as f64, rect.1 as f64), scale: 1.0, name: std::env::var("DISPLAY").unwrap_or_default(), test: false })
}

pub struct X11Input {
    conn: RustConnection,
    root: xproto::Window,
    min: u8,
    per: usize,
    map: Vec<u32>,
    buttons: u8,
    shift: bool,
    held: Vec<u8>,
    spare: Option<u8>,
}

impl X11Input {
    fn load_map(&mut self) {
        let setup = self.conn.setup();
        let (min, max) = (setup.min_keycode, setup.max_keycode);
        if let Some(r) = self.conn.get_keyboard_mapping(min, max - min + 1).ok().and_then(|c| c.reply().ok()) {
            self.min = min;
            self.per = r.keysyms_per_keycode as usize;
            self.map = r.keysyms;
        }
    }
    /// (keycode, needs shift)
    fn find(&self, keysym: u32) -> Option<(u8, bool)> {
        if self.per == 0 {
            return None;
        }
        for (i, syms) in self.map.chunks(self.per).enumerate() {
            for (col, s) in syms.iter().enumerate().take(2) {
                if *s == keysym {
                    return Some((self.min + i as u8, col == 1));
                }
            }
        }
        None
    }
    /// Binds `keysym` to an unused key code (characters the layout lacks).
    fn bind(&mut self, keysym: u32) -> Option<u8> {
        if self.spare.is_none() && self.per > 0 {
            let count = self.map.len() / self.per;
            self.spare = (0..count).rev().find(|i| self.map[i * self.per..(i + 1) * self.per].iter().all(|s| *s == 0)).map(|i| self.min + i as u8);
        }
        let code = self.spare?;
        let mut syms = vec![keysym; self.per.max(1)];
        syms.truncate(self.per.max(1));
        self.conn.change_keyboard_mapping(1, code, self.per.max(1) as u8, &syms).ok()?;
        let _ = self.conn.sync();
        self.load_map();
        Some(code)
    }
    fn fake(&self, kind: u8, detail: u8, x: i16, y: i16) {
        let _ = self.conn.xtest_fake_input(kind, detail, 0, self.root, x, y, 0);
    }
}

impl Input for X11Input {
    fn key(&mut self, keysym: u32, down: bool) {
        if matches!(keysym, ks::SHIFT_L | ks::SHIFT_R) {
            self.shift = down;
        }
        let found = self.find(keysym).or_else(|| ks::to_char(keysym).and_then(|c| self.find(0x0100_0000 + c as u32))).or_else(|| if down { self.bind(keysym).map(|c| (c, false)) } else { None });
        let Some((code, needs_shift)) = found else { return };
        let kind = if down { xproto::KEY_PRESS_EVENT } else { xproto::KEY_RELEASE_EVENT };
        let shift_code = self.find(ks::SHIFT_L).map(|c| c.0);
        let wrap = down && needs_shift && !self.shift && !ks::is_modifier(keysym);
        if wrap {
            if let Some(s) = shift_code {
                self.fake(xproto::KEY_PRESS_EVENT, s, 0, 0);
            }
        }
        self.fake(kind, code, 0, 0);
        if wrap {
            if let Some(s) = shift_code {
                self.fake(xproto::KEY_RELEASE_EVENT, s, 0, 0);
            }
        }
        let _ = self.conn.flush();
        if down {
            self.held.push(code);
        } else {
            self.held.retain(|c| *c != code);
        }
    }

    fn scancode(&mut self, keysym: u32, code: u32, down: bool) {
        // XT scan code → evdev code → X key code (+8): exact for the main block of keys.
        let evdev = match code {
            1..=0x58 => Some(code),
            0x9c => Some(96),
            0x9d => Some(97),
            0xb5 => Some(98),
            0xb8 => Some(100),
            0xc7 => Some(102),
            0xc8 => Some(103),
            0xc9 => Some(104),
            0xcb => Some(105),
            0xcd => Some(106),
            0xcf => Some(107),
            0xd0 => Some(108),
            0xd1 => Some(109),
            0xd2 => Some(110),
            0xd3 => Some(111),
            0xdb => Some(125),
            0xdc => Some(126),
            0xdd => Some(127),
            _ => None,
        };
        match evdev {
            Some(e) if e + 8 <= 255 => {
                let x = (e + 8) as u8;
                self.fake(if down { xproto::KEY_PRESS_EVENT } else { xproto::KEY_RELEASE_EVENT }, x, 0, 0);
                let _ = self.conn.flush();
                if down {
                    self.held.push(x);
                } else {
                    self.held.retain(|c| *c != x);
                }
            }
            _ => self.key(keysym, down),
        }
    }

    fn pointer(&mut self, x: f64, y: f64, buttons: u8) {
        self.fake(xproto::MOTION_NOTIFY_EVENT, 0, x as i16, y as i16);
        let changed = buttons ^ self.buttons;
        for bit in 0..8u8 {
            if changed & (1 << bit) != 0 {
                let down = buttons & (1 << bit) != 0;
                self.fake(if down { xproto::BUTTON_PRESS_EVENT } else { xproto::BUTTON_RELEASE_EVENT }, bit + 1, 0, 0);
            }
        }
        let _ = self.conn.flush();
        self.buttons = buttons;
    }

    fn release_all(&mut self) {
        for code in std::mem::take(&mut self.held) {
            self.fake(xproto::KEY_RELEASE_EVENT, code, 0, 0);
        }
        for bit in 0..3u8 {
            if self.buttons & (1 << bit) != 0 {
                self.fake(xproto::BUTTON_RELEASE_EVENT, bit + 1, 0, 0);
            }
        }
        self.buttons = 0;
        let _ = self.conn.flush();
    }
}

pub fn input() -> Option<Box<dyn Input>> {
    let (conn, root) = connect()?;
    conn.xtest_get_version(2, 2).ok()?.reply().ok()?;
    let mut input = X11Input { conn, root, min: 8, per: 0, map: Vec::new(), buttons: 0, shift: false, held: Vec::new(), spare: None };
    input.load_map();
    Some(Box::new(input))
}

pub fn cursor_position() -> Option<(f64, f64)> {
    let (conn, root) = connect()?;
    let p = conn.query_pointer(root).ok()?.reply().ok()?;
    Some((p.root_x as f64, p.root_y as f64))
}

pub fn cursor_shape(last: u64) -> Option<(u64, CursorShape)> {
    let (conn, _root) = connect()?;
    conn.xfixes_query_version(5, 0).ok()?.reply().ok()?;
    let img = conn.xfixes_get_cursor_image().ok()?.reply().ok()?;
    let id = img.cursor_serial as u64 + 2;
    if id == last {
        return None;
    }
    let mut rgba = Vec::with_capacity(img.cursor_image.len() * 4);
    for argb in &img.cursor_image {
        let a = (argb >> 24) & 255;
        // Undo the premultiplication.
        let un = |c: u32| if a == 0 { 0 } else { ((c * 255) / a).min(255) as u8 };
        rgba.extend_from_slice(&[un((argb >> 16) & 255), un((argb >> 8) & 255), un(argb & 255), a as u8]);
    }
    Some((id, CursorShape { width: img.width, height: img.height, hot_x: img.xhot, hot_y: img.yhot, rgba }))
}

pub fn local_idle_ms() -> Option<u64> {
    None
}

pub fn block_local_input(_on: bool) -> bool {
    false
}

fn run(program: &str, args: &[&str]) -> bool {
    Command::new(program).args(args).status().map(|s| s.success()).unwrap_or(false)
}

pub fn lock_session() -> Result<(), String> {
    if run("loginctl", &["lock-session"]) || run("xdg-screensaver", &["lock"]) || run("dm-tool", &["lock"]) {
        Ok(())
    } else {
        Err("no screen locker answered (loginctl, xdg-screensaver, dm-tool)".into())
    }
}

pub fn log_off() -> Result<(), String> {
    let session = std::env::var("XDG_SESSION_ID").unwrap_or_default();
    if (!session.is_empty() && run("loginctl", &["terminate-session", &session])) || run("gnome-session-quit", &["--logout", "--no-prompt"]) {
        Ok(())
    } else {
        Err("could not log off".into())
    }
}

pub fn hide_wallpaper(_hide: bool) {}
