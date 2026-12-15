//! Where each window stood and how big it was, kept in `windows.json` in the settings folder: a window
//! opens again with the size and at the place the user left it (and maximized, when it was).
//!
//! The size is the page's, in logical pixels; the place is the window's top-left in screen pixels. A
//! place that is on no screen any more (a monitor was unplugged) is not used: the window is centred.
//! While a window is maximized, minimized or fullscreen its ordinary size stays as it was kept.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{PhysicalPosition, WebviewWindow};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub x: i32,
    pub y: i32,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub maximized: bool,
}

/// A screen's working area in its own pixels, with its scale.
#[derive(Debug, Clone, Copy)]
pub struct Screen {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
}

static FILE_LOCK: Mutex<()> = Mutex::new(());
/// Windows with a change waiting to be written, and the ones whose changes do not count for now.
static WAITING: Mutex<Option<HashSet<String>>> = Mutex::new(None);
static PAUSED: AtomicBool = AtomicBool::new(false);
/// The main window was shown: before that its size is being prepared, not chosen.
static SHOWN: AtomicBool = AtomicBool::new(false);

fn path() -> PathBuf {
    crate::files::config_dir().join("windows.json")
}

fn read_all() -> BTreeMap<String, Place> {
    std::fs::read_to_string(path()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn load(label: &str) -> Option<Place> {
    let _g = FILE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    read_all().get(label).copied().filter(|p| p.width.is_finite() && p.height.is_finite() && p.width >= 200.0 && p.height >= 150.0)
}

fn store(label: &str, place: Place) {
    let _g = FILE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let mut all = read_all();
    if all.insert(label.to_string(), place) == Some(place) {
        return;
    }
    let dir = crate::files::config_dir();
    let _ = std::fs::create_dir_all(&dir);
    let tmp = dir.join("windows.json.tmp");
    if std::fs::write(&tmp, serde_json::to_string_pretty(&all).unwrap_or_default()).is_ok() {
        let _ = std::fs::rename(&tmp, path());
    }
}

/// The kept size no bigger than the screen it is on, and the kept place if enough of the title row
/// (120 × 30 pixels) is on a screen to take hold of it.
pub fn fit(place: Place, screens: &[Screen]) -> (f64, f64, Option<(i32, i32)>) {
    // The screen that shows most of the title row, when the window reaches over two.
    let wide = |s: &Screen| (place.x + (place.width * s.scale) as i32).min(s.x + s.width as i32) - place.x.max(s.x);
    let on = screens.iter().filter(|s| wide(s) >= 120 && place.y >= s.y - 10 && place.y + 30 <= s.y + s.height as i32).max_by_key(|s| wide(s));
    let (width, height) = match on.or(screens.first()) {
        Some(s) => (place.width.min(f64::from(s.width) / s.scale), place.height.min(f64::from(s.height) / s.scale)),
        None => (place.width, place.height),
    };
    (width, height, on.map(|_| (place.x, place.y)))
}

fn screens(window: &WebviewWindow) -> Vec<Screen> {
    let one = |m: &tauri::Monitor| {
        let area = m.work_area();
        Screen { x: area.position.x, y: area.position.y, width: area.size.width, height: area.size.height, scale: m.scale_factor() }
    };
    let mut list: Vec<Screen> = window.primary_monitor().ok().flatten().iter().map(one).collect();
    list.extend(window.available_monitors().unwrap_or_default().iter().map(one));
    list
}

/// Gives a window that is not shown yet the size and place it had. False: nothing was kept.
pub fn restore(window: &WebviewWindow) -> bool {
    let Some(place) = load(window.label()) else { return false };
    let (width, height, at) = fit(place, &screens(window));
    // The place first: the size is in the pixels of the screen the window is on.
    if let Some((x, y)) = at {
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
    let _ = window.set_size(tauri::LogicalSize::new(width, height));
    if at.is_none() {
        let _ = window.center();
    }
    true
}

/// The main window was shown: the first time, maximized when it was left so (a hidden window maximized first
/// would lose its ordinary size). From now on its changes are kept.
pub fn after_show(window: &WebviewWindow) {
    if SHOWN.swap(true, Ordering::SeqCst) {
        return;
    }
    match load(window.label()) {
        Some(place) if place.maximized => {
            let _ = window.maximize();
        }
        Some(_) => {}
        // The first start: its ordinary size is known before anyone maximizes it.
        None => keep(window),
    }
}

/// Stops keeping changes while a window has a size that is not the user's choice (the small meeting view).
#[allow(dead_code)]
pub fn pause(on: bool) {
    PAUSED.store(on, Ordering::SeqCst);
}

/// Keeps how the window stands now. Read on the window's own thread in one go: between two questions from
/// another thread the window may be maximized, and the wrong size would be kept as the ordinary one.
pub fn keep(window: &WebviewWindow) {
    let held = window.clone();
    let _ = window.run_on_main_thread(move || keep_now(&held));
}

fn keep_now(window: &WebviewWindow) {
    if PAUSED.load(Ordering::SeqCst) || (window.label() == "main" && !SHOWN.load(Ordering::SeqCst)) {
        return;
    }
    if window.is_minimized().unwrap_or(true) || window.is_fullscreen().unwrap_or(true) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    if maximized {
        if let Some(place) = load(window.label()) {
            store(window.label(), Place { maximized, ..place });
            return;
        }
    }
    let (Ok(at), Ok(size), Ok(scale)) = (window.outer_position(), window.inner_size(), window.scale_factor()) else { return };
    let size = size.to_logical::<f64>(scale);
    store(window.label(), Place { x: at.x, y: at.y, width: size.width.round(), height: size.height.round(), maximized });
}

/// A window was moved or sized: kept once it has been still for a moment.
pub fn changed(window: &WebviewWindow) {
    let label = window.label().to_string();
    if !WAITING.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashSet::new).insert(label.clone()) {
        return;
    }
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(400));
        if let Some(w) = WAITING.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
            w.remove(&label);
        }
        keep(&window);
    });
}

/// Keeps the moves and sizes of a window from now on.
pub fn follow(window: &WebviewWindow) {
    let held = window.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_)) {
            changed(&held);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const ONE: Screen = Screen { x: 0, y: 0, width: 1920, height: 1040, scale: 1.0 };
    const LEFT: Screen = Screen { x: -2560, y: 0, width: 2560, height: 1400, scale: 2.0 };

    fn at(x: i32, y: i32, width: f64, height: f64) -> Place {
        Place { x, y, width, height, maximized: false }
    }

    #[test]
    fn a_window_comes_back_where_it_was() {
        assert_eq!(fit(at(100, 50, 1200.0, 800.0), &[ONE]), (1200.0, 800.0, Some((100, 50))));
        // On the second screen, left of the first.
        assert_eq!(fit(at(-2000, 10, 1000.0, 650.0), &[ONE, LEFT]), (1000.0, 650.0, Some((-2000, 10))));
    }

    #[test]
    fn a_screen_that_is_gone_or_smaller_never_loses_the_window() {
        assert_eq!(fit(at(-2000, 10, 1000.0, 650.0), &[ONE]), (1000.0, 650.0, None));
        assert_eq!(fit(at(100, 2000, 1000.0, 650.0), &[ONE]).2, None);
        assert_eq!(fit(at(1850, 10, 1000.0, 650.0), &[ONE]).2, None);
        assert_eq!(fit(at(0, 0, 3000.0, 2000.0), &[ONE]), (1920.0, 1040.0, Some((0, 0))));
        // A screen at 200 %: half as many logical pixels.
        assert_eq!(fit(at(-2500, 0, 3000.0, 2000.0), &[ONE, LEFT]), (1280.0, 700.0, Some((-2500, 0))));
    }

    #[test]
    fn the_file_reads_back() {
        let all = BTreeMap::from([("main".to_string(), Place { maximized: true, ..at(3, 4, 1000.5, 700.0) })]);
        let text = serde_json::to_string(&all).unwrap();
        assert_eq!(serde_json::from_str::<BTreeMap<String, Place>>(&text).unwrap(), all);
    }
}
