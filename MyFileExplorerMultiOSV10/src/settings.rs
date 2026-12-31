//! settings.json (what the reader chose, shared by every window) and windows.json (each
//! window's place, tabs and view). A field that makes no sense falls back alone; it never
//! takes the rest of the file with it.

use crate::explorer::layout::{self, Mode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::path::Path;

pub const MAX_WINDOWS: usize = 8;
const MAX_TABS: usize = 30;
const MAX_FAVORITES: usize = 40;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
  pub language: String,
  pub theme: String,
  pub custom_theme: CustomTheme,
  pub transparency: u32,
  /// The picture's file name in the settings folder; empty means none.
  pub wallpaper: String,
  pub wallpaper_opacity: u32,
  pub font_size: u32,
  pub start_at_login: bool,
  pub start_hidden: bool,
  /// normal, top or bottom.
  pub layer: String,
  pub show_hidden: bool,
  pub show_extensions: bool,
  /// Less space between files.
  pub compact: bool,
  /// A box on each file to choose it with.
  pub checkboxes: bool,
  pub folders_first: bool,
  pub single_click: bool,
  pub confirm_trash: bool,
  /// Keep the names on every fixed disk in memory, for searching them at once.
  pub index: bool,
  /// Where a new tab opens; empty means the home folder.
  pub start_folder: String,
  pub favorites: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct CustomTheme {
  pub mode: String,
  pub bg: String,
  pub text: String,
  pub accent: String,
}

impl Default for Settings {
  fn default() -> Self {
    Settings {
      language: system_language(),
      theme: "dark-ink".into(),
      custom_theme: CustomTheme { mode: "dark".into(), bg: "#16283a".into(), text: "#eef6ff".into(), accent: "#5cc8ff".into() },
      transparency: 20,
      wallpaper: String::new(),
      wallpaper_opacity: 35,
      font_size: 13,
      start_at_login: false,
      start_hidden: false,
      layer: "normal".into(),
      show_hidden: false,
      show_extensions: true,
      compact: false,
      checkboxes: false,
      folders_first: true,
      single_click: false,
      confirm_trash: true,
      index: true,
      start_folder: String::new(),
      favorites: Vec::new(),
    }
  }
}

fn system_language() -> String {
  let korean = sys_locale::get_locale().is_some_and(|l| l.to_ascii_lowercase().starts_with("ko"));
  if korean { "ko" } else { "en" }.into()
}

/// Reads one field at a time, keeping the fallback's value for anything missing or odd.
struct Fields<'a>(&'a Map<String, Value>);

impl Fields<'_> {
  fn flag(&self, key: &str, own: &mut bool) {
    if let Some(value) = self.0.get(key).and_then(Value::as_bool) {
      *own = value;
    }
  }
  fn number(&self, key: &str, own: &mut u32, low: u32, high: u32) {
    if let Some(value) = self.0.get(key).and_then(Value::as_f64).filter(|n| n.is_finite()) {
      *own = value.round().clamp(low as f64, high as f64) as u32;
    }
  }
  fn text(&self, key: &str, own: &mut String, good: impl Fn(&str) -> bool) {
    if let Some(value) = self.0.get(key).and_then(Value::as_str).filter(|v| good(v)) {
      *own = value.to_string();
    }
  }
}

/// Only names this program gives its own copies, so the setting can never point elsewhere.
pub fn is_wallpaper(name: &str) -> bool {
  let inner = name.strip_prefix("wallpaper-").and_then(|n| n.strip_suffix(".jpg").or_else(|| n.strip_suffix(".png")));
  inner.is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
}

fn is_color(value: &str) -> bool {
  value.len() == 7 && value.starts_with('#') && value[1..].chars().all(|c| c.is_ascii_hexdigit())
}

impl Settings {
  /// These settings with `patch` laid over them.
  pub fn with(mut self, patch: &Value) -> Self {
    let Some(map) = patch.as_object() else { return self };
    let read = Fields(map);
    read.text("language", &mut self.language, |v| matches!(v, "ko" | "en"));
    read.text("theme", &mut self.theme, |v| !v.is_empty() && v.len() < 40 && v.chars().all(|c| c.is_ascii_lowercase() || c == '-'));
    read.number("transparency", &mut self.transparency, 0, 100);
    read.text("wallpaper", &mut self.wallpaper, |v| v.is_empty() || is_wallpaper(v));
    read.number("wallpaperOpacity", &mut self.wallpaper_opacity, 0, 100);
    read.number("fontSize", &mut self.font_size, 11, 20);
    read.flag("startAtLogin", &mut self.start_at_login);
    read.flag("startHidden", &mut self.start_hidden);
    read.text("layer", &mut self.layer, |v| matches!(v, "normal" | "top" | "bottom"));
    read.flag("showHidden", &mut self.show_hidden);
    read.flag("showExtensions", &mut self.show_extensions);
    read.flag("compact", &mut self.compact);
    read.flag("checkboxes", &mut self.checkboxes);
    read.flag("foldersFirst", &mut self.folders_first);
    read.flag("singleClick", &mut self.single_click);
    read.flag("confirmTrash", &mut self.confirm_trash);
    read.flag("index", &mut self.index);
    read.text("startFolder", &mut self.start_folder, |v| v.is_empty() || Path::new(v).is_absolute());
    if let Some(custom) = map.get("customTheme").and_then(Value::as_object) {
      let read = Fields(custom);
      read.text("mode", &mut self.custom_theme.mode, |v| matches!(v, "light" | "dark"));
      read.text("bg", &mut self.custom_theme.bg, is_color);
      read.text("text", &mut self.custom_theme.text, is_color);
      read.text("accent", &mut self.custom_theme.accent, is_color);
    }
    if let Some(list) = map.get("favorites").and_then(Value::as_array) {
      self.favorites = paths(list, MAX_FAVORITES, true);
    }
    self
  }
}

fn paths(list: &[Value], most: usize, once: bool) -> Vec<String> {
  let mut out: Vec<String> = Vec::new();
  for path in list.iter().filter_map(Value::as_str).filter(|p| Path::new(p).is_absolute()) {
    if out.len() < most && !(once && out.iter().any(|p| p == path)) {
      out.push(path.to_string());
    }
  }
  out
}

/// One explorer window. x and y are physical pixels, because displays may differ in scale;
/// width and height are logical, so the window looks equally big on each.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Slot {
  pub id: String,
  pub x: Option<i32>,
  pub y: Option<i32>,
  pub width: f64,
  pub height: f64,
  pub maximized: bool,
  pub tabs: Vec<String>,
  pub active: usize,
  /// A way of showing files, see explorer/layout.rs.
  pub view: String,
  /// In percent.
  pub icon_size: u32,
  pub sort: String,
  pub descending: bool,
  pub sidebar: bool,
  /// Searches go over all disks instead of the open folder.
  pub everywhere: bool,
}

pub const DEFAULT_SIZE: (f64, f64) = (860.0, 620.0);
/// Every button of both bars still fits; xtask/src/desktop.rs measures it.
pub const MIN_SIZE: (f64, f64) = (460.0, 320.0);

impl Slot {
  pub fn new(id: String) -> Self {
    Slot {
      id,
      x: None,
      y: None,
      width: DEFAULT_SIZE.0,
      height: DEFAULT_SIZE.1,
      maximized: false,
      tabs: Vec::new(),
      active: 0,
      view: Mode::default().key().into(),
      icon_size: 100,
      sort: "name".into(),
      descending: false,
      sidebar: true,
      everywhere: false,
    }
  }

  pub fn number(&self) -> u64 {
    self.id.trim_start_matches('w').parse().unwrap_or(0)
  }

  pub fn with(mut self, patch: &Value) -> Self {
    let Some(map) = patch.as_object() else { return self };
    let read = Fields(map);
    let whole = |key: &str| map.get(key).and_then(Value::as_i64).and_then(|n| i32::try_from(n).ok());
    let size = |key: &str, least: f64| map.get(key).and_then(Value::as_f64).filter(|n| n.is_finite()).map(|n| n.round().clamp(least, 20_000.0));
    if let (Some(x), Some(y)) = (whole("x"), whole("y")) {
      (self.x, self.y) = (Some(x), Some(y));
    }
    if let (Some(width), Some(height)) = (size("width", MIN_SIZE.0), size("height", MIN_SIZE.1)) {
      (self.width, self.height) = (width, height);
    }
    read.flag("maximized", &mut self.maximized);
    if let Some(list) = map.get("tabs").and_then(Value::as_array) {
      self.tabs = paths(list, MAX_TABS, false);
    }
    if let Some(active) = map.get("active").and_then(Value::as_u64) {
      self.active = active as usize;
    }
    self.active = self.active.min(self.tabs.len().saturating_sub(1));
    if let Some(mode) = map.get("view").and_then(Value::as_str).and_then(Mode::read) {
      self.view = mode.key().into();
    }
    read.number("iconSize", &mut self.icon_size, layout::LEAST, layout::MOST);
    read.text("sort", &mut self.sort, |v| matches!(v, "name" | "size" | "kind" | "modified"));
    read.flag("descending", &mut self.descending);
    read.flag("sidebar", &mut self.sidebar);
    read.flag("everywhere", &mut self.everywhere);
    self
  }
}

/// The windows to open, at least one and never two with one id, and the folder looked at last.
pub fn read_slots(file: &Path) -> (Vec<Slot>, Option<String>) {
  let stored = read_json(file);
  let mut slots: Vec<Slot> = Vec::new();
  for entry in stored.get("windows").and_then(Value::as_array).into_iter().flatten().take(MAX_WINDOWS) {
    slots.push(Slot::new(format!("w{}", slots.len() + 1)).with(entry));
  }
  let last = stored.get("lastFolder").and_then(Value::as_str).filter(|p| Path::new(p).is_absolute()).map(String::from);
  if slots.is_empty() {
    slots.push(Slot::new("w1".into()));
  }
  for slot in slots.iter_mut().filter(|slot| slot.tabs.is_empty()) {
    slot.tabs.extend(last.clone());
  }
  (slots, last)
}

pub fn write_slots(file: &Path, slots: &[Slot], last: Option<&str>) -> std::io::Result<()> {
  write_json(file, &json!({ "windows": slots, "lastFolder": last }))
}

pub fn read_settings(file: &Path) -> Settings {
  Settings::default().with(&read_json(file))
}

fn read_json(file: &Path) -> Value {
  let Ok(text) = std::fs::read_to_string(file) else { return Value::Null };
  serde_json::from_str(&text).unwrap_or_else(|_| {
    // Kept for whoever edited it by hand; the next save would otherwise erase it.
    let _ = std::fs::copy(file, file.with_extension("json.broken"));
    Value::Null
  })
}

/// Written beside the file and renamed over it, so a crash never leaves half a file.
pub fn write_json(file: &Path, value: &impl Serialize) -> std::io::Result<()> {
  if let Some(dir) = file.parent() {
    std::fs::create_dir_all(dir)?;
  }
  let part = file.with_extension("json.part");
  std::fs::write(&part, serde_json::to_vec_pretty(value)?)?;
  std::fs::rename(&part, file)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn an_odd_field_falls_back_alone() {
    let read = Settings::default().with(&json!({
      "language": "fr", "theme": "light-sky", "transparency": 900, "fontSize": "big", "layer": "top",
      "customTheme": { "bg": "#12345", "accent": "#ABCDEF" }, "favorites": ["relative", 3], "showHidden": true, "wallpaper": "../../secret.png"
    }));
    let own = Settings::default();
    assert_eq!((read.language, read.font_size, read.custom_theme.bg), (own.language, own.font_size, own.custom_theme.bg));
    assert_eq!((read.theme.as_str(), read.transparency, read.layer.as_str(), read.show_hidden), ("light-sky", 100, "top", true));
    assert_eq!(read.custom_theme.accent, "#ABCDEF");
    assert!(read.favorites.is_empty() && read.wallpaper.is_empty());
    assert!(is_wallpaper("wallpaper-17.jpg") && !is_wallpaper("wallpaper-/x.jpg"));
  }

  #[test]
  fn settings_survive_the_disk() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("deep/settings.json");
    let root = if cfg!(windows) { "C:\\" } else { "/" };
    let own = Settings::default().with(&json!({ "language": "ko", "favorites": [root, root], "startAtLogin": true }));
    assert_eq!(own.favorites.len(), 1);
    write_json(&file, &own).unwrap();
    assert_eq!(read_settings(&file), own);
  }

  #[test]
  fn a_broken_file_is_kept_aside() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("settings.json");
    std::fs::write(&file, "{ oops").unwrap();
    assert_eq!(read_settings(&file), Settings::default());
    assert_eq!(std::fs::read_to_string(dir.path().join("settings.json.broken")).unwrap(), "{ oops");
  }

  #[test]
  fn windows_come_back_with_their_tabs() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("windows.json");
    assert_eq!(read_slots(&file).0.len(), 1);
    let root = if cfg!(windows) { "C:\\" } else { "/" };
    let one = Slot::new("w1".into()).with(&json!({ "x": -50, "y": 20, "width": 10, "height": 700, "tabs": [root, "bad", root], "active": 9, "view": "grid", "iconSize": 900, "sort": "??" }));
    assert_eq!((one.width, one.height, one.active, one.tabs.len()), (MIN_SIZE.0, 700.0, 1, 2));
    assert_eq!((one.view.as_str(), one.icon_size, one.sort.as_str()), ("icons", layout::MOST, "name"));
    write_slots(&file, &[one.clone(), Slot::new("w2".into())], Some(root)).unwrap();
    let (read, last) = read_slots(&file);
    assert_eq!((read.len(), &read[0], last.as_deref()), (2, &one, Some(root)));
    assert_eq!(read[1].tabs, [root], "a window without tabs opens on the folder used last");
  }
}
