//! The colours of the programs: those of the theme chosen in MyXWindows, for each display its own.
use crate::ui::Waker;
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, OnceLock};

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Palette {
    pub dark: bool,
    pub bg: u32,
    pub surface: u32,
    pub text: u32,
    pub muted: u32,
    pub border: u32,
    pub accent: u32,
    pub accent_text: u32,
    pub hover: u32,
}

impl Default for Palette {
    fn default() -> Self {
        Palette { dark: false, bg: 0xeef2f8, surface: 0xffffff, text: 0x1d2433, muted: 0x667085, border: 0xd9dfea, accent: 0x3a6cf0, accent_text: 0xffffff, hover: 0xe8eefc }
    }
}

/// `f` 0 is `a`, 1 is `b`.
pub fn mix(a: u32, b: u32, f: f32) -> u32 {
    [16, 8, 0].iter().fold(0, |c, s| {
        let (x, y) = ((a >> s & 255) as f32, (b >> s & 255) as f32);
        c | ((x + (y - x) * f).round() as u32) << s
    })
}

#[derive(Default)]
struct Themes {
    of: HashMap<u16, Palette>,
    open: Vec<(u16, Waker)>,
}

fn all() -> MutexGuard<'static, Themes> {
    static ALL: OnceLock<Mutex<Themes>> = OnceLock::new();
    ALL.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner())
}

/// New colours for the programs on a display; open ones change at once.
pub fn set_theme(display: u16, p: Palette) {
    let mut a = all();
    if a.of.insert(display, p) != Some(p) {
        a.open.retain(|(d, w)| *d != display || w.wake());
    }
}

pub(crate) fn theme(display: u16) -> Palette {
    all().of.get(&display).copied().unwrap_or_default()
}

/// The window behind `w` is told when the colours of `display` change.
pub(crate) fn follow(display: u16, w: Waker) {
    all().open.push((display, w));
}
pub(crate) fn forget(w: &Waker) {
    all().open.retain(|(_, o)| !o.same(w));
}
