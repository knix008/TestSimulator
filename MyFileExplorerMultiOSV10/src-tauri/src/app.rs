//! What the program remembers while it runs, and the small helpers every module uses.
//!
//! Locking rule: the state is never held while a window is built, shown, moved or destroyed.
//! Those calls can report back through a window event that takes the same lock.

use crate::files::ops::Progress;
use crate::files::undo::History;
use crate::placement::Rect;
use crate::settings::{self, Settings, Slot};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;
use tauri::{AppHandle, Emitter, EventTarget, Manager, WebviewWindow};
use tokio::sync::oneshot::Sender;

pub const NAME: &str = "MyFileExplorer";
pub const TITLE: &str = "MyFileExplorer V1.0";

pub struct Popup {
  pub kind: String,
  pub owner: String,
  pub spec: Value,
  pub answer: Option<Sender<Value>>,
}

pub enum Anchor {
  Point(f64, f64),
  /// Beside the tray icon. Linux shows a menu of its own there.
  #[cfg_attr(target_os = "linux", allow(dead_code))]
  Tray(Rect),
}

pub struct Menu {
  pub spec: Value,
  pub anchor: Anchor,
  pub answer: Sender<Option<String>>,
  pub shown: Option<Instant>,
}

#[derive(Default)]
pub struct State {
  /// Settings folder. Tests give their own, and then nothing outside it is touched.
  pub dir: PathBuf,
  pub isolated: bool,
  pub settings: Settings,
  pub slots: Vec<Slot>,
  /// The folder looked at last, in any window. A new window opens there.
  pub last_folder: Option<String>,
  /// The window used last; tray commands go to it.
  pub active: Option<String>,
  pub save_due: Option<Instant>,
  pub popups: HashMap<String, Popup>,
  pub menu: Option<Menu>,
  pub jobs: HashMap<String, Arc<Progress>>,
  pub searches: HashMap<String, Arc<AtomicBool>>,
  pub watchers: HashMap<String, (PathBuf, notify::RecommendedWatcher)>,
  pub history: History,
  /// What "cut" put on the clipboard; pasting exactly this moves instead of copying.
  pub cut: Vec<PathBuf>,
  /// Stands in for the system's clipboard in a test.
  pub test_clip: Vec<PathBuf>,
  /// Folder given on the command line, for the first window that asks.
  pub open_first: Option<String>,
  pub quitting: bool,
  pub serial: u64,
}

impl State {
  pub fn settings_file(&self) -> PathBuf {
    self.dir.join("settings.json")
  }

  pub fn windows_file(&self) -> PathBuf {
    self.dir.join("windows.json")
  }

  pub fn next(&mut self) -> u64 {
    self.serial += 1;
    self.serial
  }

  pub fn slot(&mut self, label: &str) -> Option<&mut Slot> {
    let id = label.strip_prefix("win-")?;
    self.slots.iter_mut().find(|slot| slot.id == id)
  }
}

pub fn label_of(slot: &Slot) -> String {
  format!("win-{}", slot.id)
}

pub fn st(app: &AppHandle) -> MutexGuard<'_, State> {
  app.state::<Mutex<State>>().inner().lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// To one window only. The page listens on its own window, so no other hears it.
pub fn tell(app: &AppHandle, label: &str, event: &str, payload: impl Serialize + Clone) {
  let _ = app.emit_to(EventTarget::webview_window(label), event, payload);
}

pub fn tell_all(app: &AppHandle, event: &str, payload: impl Serialize + Clone) {
  for label in app.webview_windows().keys() {
    tell(app, label, event, payload.clone());
  }
}

pub fn explorers(app: &AppHandle) -> Vec<WebviewWindow> {
  let labels: Vec<String> = st(app).slots.iter().map(label_of).collect();
  labels.iter().filter_map(|label| app.get_webview_window(label)).collect()
}

/// The explorer window a call came from: itself, or the owner of the dialog.
pub fn owner_of(app: &AppHandle, label: &str) -> String {
  st(app).popups.get(label).map_or_else(|| label.to_string(), |popup| popup.owner.clone())
}

pub fn save_settings(app: &AppHandle) -> std::io::Result<()> {
  let (file, settings) = {
    let s = st(app);
    (s.settings_file(), s.settings.clone())
  };
  settings::write_json(&file, &settings)
}

/// %APPDATA%\MyFileExplorer, ~/.config/MyFileExplorer, ~/Library/Application Support/MyFileExplorer.
pub fn config_dir(app: &AppHandle) -> (PathBuf, bool) {
  match std::env::var_os("MYFILEEXPLORER_CONFIG_DIR").filter(|dir| !dir.is_empty()) {
    Some(dir) => (PathBuf::from(dir), true),
    None => (app.path().config_dir().unwrap_or_else(|_| std::env::temp_dir()).join(NAME), false),
  }
}
