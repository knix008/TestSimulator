//! The operating system side: screen capture, keyboard and mouse input, the pointer's shape,
//! locking the session, the wallpaper. Windows (GDI, SendInput), macOS (Core Graphics),
//! Linux/BSD (X11 with XTest, RandR and XFixes), and a test picture for computers without a screen.

pub mod keysym;
pub mod test;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
use self::windows as os;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use self::macos as os;

#[cfg(all(unix, not(target_os = "macos")))]
mod x11;
#[cfg(all(unix, not(target_os = "macos")))]
use self::x11 as os;

use crate::config::Config;
use crate::encode::cursor::CursorShape;
use crate::frame::Frame;
use serde::Serialize;

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    pub index: usize,
    pub name: String,
    /// Position and size in pixels on the whole desktop.
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
}

pub trait Capturer: Send {
    /// The whole captured area, B, G, R, X.
    fn capture(&mut self) -> Result<Frame, String>;
}

pub trait Input: Send {
    fn key(&mut self, keysym: u32, down: bool);
    /// A key by its XT scan code (layout-independent), with the keysym as a fallback.
    fn scancode(&mut self, keysym: u32, _code: u32, down: bool) {
        self.key(keysym, down);
    }
    /// Pointer at desktop position (x, y) in the system's units, `buttons` as in RFB (bit 0 = left …).
    fn pointer(&mut self, x: f64, y: f64, buttons: u8);
    /// Lets go of every key and button still held (a client left mid-press).
    fn release_all(&mut self) {}
}

/// What a session shows: the capturer and where its picture sits on the desktop.
pub struct Screen {
    pub capturer: Box<dyn Capturer>,
    /// Top-left of the picture in desktop units, and desktop units per picture pixel.
    pub origin: (f64, f64),
    pub scale: f64,
    pub name: String,
    pub test: bool,
}

impl Screen {
    pub fn to_desktop(&self, x: u16, y: u16) -> (f64, f64) {
        (self.origin.0 + x as f64 * self.scale, self.origin.1 + y as f64 * self.scale)
    }
    pub fn from_desktop(&self, x: f64, y: f64) -> (i32, i32) {
        (((x - self.origin.0) / self.scale).round() as i32, ((y - self.origin.1) / self.scale).round() as i32)
    }
}

/// Makes the process see real pixels on scaled displays (Windows); call once at start.
pub fn init() {
    os::init();
}

pub fn displays() -> Vec<DisplayInfo> {
    os::displays()
}

/// The screen for the settings: one display, all of them, the region, or the test picture.
pub fn open_screen(cfg: &Config, part: Option<(u32, u32, u32, u32)>) -> Screen {
    if cfg.capture == "test" {
        return test::screen(part);
    }
    match os::open(&cfg.display, part.or(if cfg.region.enabled && cfg.region.width > 0 && cfg.region.height > 0 { Some((cfg.region.x, cfg.region.y, cfg.region.width, cfg.region.height)) } else { None })) {
        Ok(screen) => screen,
        Err(_) => test::screen(part),
    }
}

/// Keyboard and mouse for the real desktop (or the test picture's recorder).
pub fn new_input(cfg: &Config) -> Box<dyn Input> {
    if cfg.capture == "test" {
        return Box::new(test::TestInput);
    }
    os::input().unwrap_or_else(|| Box::new(test::TestInput))
}

/// The pointer's shape when it changed since `last` (an id the system gives each shape).
pub fn cursor_shape(test_mode: bool, last: u64) -> Option<(u64, CursorShape)> {
    if test_mode {
        return if last == 1 { None } else { Some((1, CursorShape::arrow())) };
    }
    os::cursor_shape(last)
}

/// The pointer's position in desktop units.
pub fn cursor_position(test_mode: bool) -> Option<(f64, f64)> {
    if test_mode {
        return test::pointer();
    }
    os::cursor_position()
}

/// Milliseconds since the local user last used the keyboard or mouse (None = unknown).
pub fn local_idle_ms() -> Option<u64> {
    os::local_idle_ms()
}

pub fn block_local_input(on: bool) -> bool {
    os::block_local_input(on)
}

pub fn lock_session() -> Result<(), String> {
    os::lock_session()
}

pub fn log_off() -> Result<(), String> {
    os::log_off()
}

/// Hides the desktop picture while clients are connected (true) or puts it back (false).
pub fn hide_wallpaper(hide: bool) {
    os::hide_wallpaper(hide)
}

/// Service mode: capture and input follow the desktop that has the keyboard (Windows only).
pub fn set_follow_input_desktop(on: bool) {
    #[cfg(windows)]
    os::set_follow_input_desktop(on);
    #[cfg(not(windows))]
    let _ = on;
}

pub fn backend_name() -> &'static str {
    os::NAME
}
