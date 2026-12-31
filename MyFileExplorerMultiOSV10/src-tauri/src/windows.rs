//! The explorer windows, their dialogs, and the one menu window they share.

use crate::app::{explorers, label_of, owner_of, st, tell, Anchor, Menu, Popup, TITLE};
use crate::placement::{area_for, beside, center, is_reachable, keep_inside, menu_at, menu_at_tray, Rect};
use crate::settings::{self, Slot, MAX_WINDOWS, MIN_SIZE};
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, DragDropEvent, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

pub const MENU: &str = "menu";
/// windows.json is written once things have been still this long.
const SAVE_DELAY: Duration = Duration::from_millis(400);
/// Focus can flicker while a menu appears; it only closes on losing focus after this.
const MENU_GRACE: Duration = Duration::from_millis(120);

/// WebView2 switches, equal for every window or the second one cannot be created. All pages
/// come from one place, so one renderer serves them; nothing animates, so no GPU is needed.
#[cfg(windows)]
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --process-per-site --renderer-process-limit=1 --disable-gpu";

fn builder<'a>(app: &'a AppHandle, label: &str, page: &str) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
  let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(format!("src/{page}").into()))
    .title(TITLE)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .skip_taskbar(true)
    .visible(false);
  let (dir, isolated) = {
    let s = st(app);
    (s.dir.clone(), s.isolated)
  };
  if isolated {
    builder = builder.data_directory(dir.join("webview"));
  }
  #[cfg(windows)]
  {
    // MYFILEEXPLORER_DEBUG_PORT lets the tests drive the real windows.
    let port = std::env::var("MYFILEEXPLORER_DEBUG_PORT").ok().and_then(|p| p.trim().parse::<u16>().ok()).filter(|_| isolated);
    builder = builder.additional_browser_args(&match port {
      Some(port) => format!("{BROWSER_ARGS} --remote-debugging-port={port}"),
      None => BROWSER_ARGS.to_string(),
    });
  }
  builder
}

// ---------------------------------------------------------------------------------------
// Geometry

fn work_areas(app: &AppHandle) -> Vec<Rect> {
  let primary = app.primary_monitor().ok().flatten();
  let mut areas: Vec<Rect> = Vec::new();
  for monitor in primary.into_iter().chain(app.available_monitors().unwrap_or_default()) {
    let area = monitor.work_area();
    let rect = Rect::new(area.position.x.into(), area.position.y.into(), area.size.width.into(), area.size.height.into());
    if !areas.contains(&rect) {
      areas.push(rect);
    }
  }
  areas
}

fn bounds(win: &WebviewWindow) -> Option<Rect> {
  let (at, size) = (win.outer_position().ok()?, win.outer_size().ok()?);
  Some(Rect::new(at.x.into(), at.y.into(), size.width.into(), size.height.into()))
}

fn scale_of(win: &WebviewWindow) -> f64 {
  win.scale_factor().unwrap_or(1.0)
}

fn scale_at(app: &AppHandle, rect: &Rect) -> f64 {
  app.monitor_from_point(rect.x + rect.width / 2.0, rect.y + rect.height / 2.0).ok().flatten().map_or(1.0, |m| m.scale_factor())
}

/// Position first: crossing to a display with another scale would change a size set before.
fn set_bounds(win: &WebviewWindow, rect: &Rect, scale: f64) {
  let _ = win.set_position(PhysicalPosition::new(rect.x.round() as i32, rect.y.round() as i32));
  let _ = win.set_size(LogicalSize::new(rect.width / scale, rect.height / scale));
}

// ---------------------------------------------------------------------------------------
// Explorer windows

/// Builds a window for a slot that is already in the list. Not for the main thread once the
/// program runs: building waits for that thread.
pub fn open_slot(app: &AppHandle, slot: &Slot, show: bool) -> tauri::Result<()> {
  let label = label_of(slot);
  let layer = st(app).settings.layer.clone();
  let win = builder(app, &label, "index.html")
    .inner_size(slot.width, slot.height)
    .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
    .resizable(true)
    .center()
    .build()?;
  if let (Some(x), Some(y)) = (slot.x, slot.y) {
    let areas = work_areas(app);
    let mut rect = Rect::new(x.into(), y.into(), slot.width, slot.height);
    let scale = scale_at(app, &rect);
    (rect.width, rect.height) = (slot.width * scale, slot.height * scale);
    // The display it stood on may be gone; then it stays centred.
    if is_reachable(&rect, &areas) {
      set_bounds(&win, &rect, scale);
    }
  }
  if slot.maximized {
    let _ = win.maximize();
  }
  apply_layer(&win, &layer);
  let (handle, own) = (app.clone(), label.clone());
  win.on_window_event(move |event| on_event(&handle, &own, event));
  if show {
    show_when_ready(app, label);
  }
  Ok(())
}

/// The page asks to be shown once it is drawn. One that never does is shown anyway.
fn show_when_ready(app: &AppHandle, label: String) {
  let app = app.clone();
  std::thread::spawn(move || {
    std::thread::sleep(Duration::from_secs(3));
    if let Some(win) = app.get_webview_window(&label).filter(|win| !win.is_visible().unwrap_or(true)) {
      // Hidden again by the reader meanwhile? Then the page did report, and is left alone.
      if !PAGES_READY.lock().is_ok_and(|ready| ready.contains(&label)) {
        reveal(&win);
      }
    }
  });
}

static PAGES_READY: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// Remembers that a page has drawn itself. True the first time.
pub fn page_ready(label: &str) -> bool {
  let Ok(mut ready) = PAGES_READY.lock() else { return true };
  let first = !ready.iter().any(|l| l == label);
  if first {
    ready.push(label.to_string());
  }
  first
}

pub fn apply_layer(win: &WebviewWindow, layer: &str) {
  let _ = win.set_always_on_bottom(false);
  let _ = win.set_always_on_top(layer == "top");
  if layer == "bottom" {
    let _ = win.set_always_on_bottom(true);
  }
}

pub fn reveal(win: &WebviewWindow) {
  if win.is_minimized().unwrap_or(false) {
    let _ = win.unminimize();
  }
  // A window kept at the bottom comes up while it is used; losing focus sends it back.
  let _ = win.set_always_on_bottom(false);
  let _ = win.show();
  let _ = win.set_focus();
}

fn on_event(app: &AppHandle, label: &str, event: &WindowEvent) {
  match event {
    WindowEvent::CloseRequested { api, .. } => {
      if !st(app).quitting {
        api.prevent_close();
        close_window(app, label);
      }
    }
    WindowEvent::Focused(focused) => {
      let bottom = {
        let mut s = st(app);
        if *focused {
          s.active = Some(label.to_string());
        }
        s.settings.layer == "bottom"
      };
      if let Some(win) = app.get_webview_window(label).filter(|_| bottom) {
        let _ = win.set_always_on_bottom(!focused);
      }
      tell(app, label, "focus", focused);
    }
    WindowEvent::Moved(_) => save_soon(app),
    WindowEvent::Resized(_) => {
      if let Some(win) = app.get_webview_window(label) {
        tell(app, label, "maximized", win.is_maximized().unwrap_or(false));
      }
      save_soon(app);
    }
    WindowEvent::DragDrop(event) => {
      let Some(win) = app.get_webview_window(label) else { return };
      let scale = scale_of(&win);
      let payload = match event {
        DragDropEvent::Enter { position, .. } | DragDropEvent::Over { position } => json!({ "phase": "over", "x": position.x / scale, "y": position.y / scale }),
        DragDropEvent::Drop { paths, position } => json!({ "phase": "drop", "x": position.x / scale, "y": position.y / scale, "paths": paths }),
        _ => json!({ "phase": "leave" }),
      };
      tell(app, label, "drop-files", payload);
    }
    WindowEvent::Destroyed => {
      let mut s = st(app);
      let watcher = s.watchers.remove(label);
      if let Some(search) = s.searches.remove(label) {
        search.store(true, std::sync::atomic::Ordering::Relaxed);
      }
      if s.active.as_deref() == Some(label) {
        s.active = None;
      }
      drop(s);
      drop(watcher);
    }
    _ => {}
  }
}

/// Closing one of several windows ends that window. The last one is only put away: the
/// program lives in the tray and ends from there.
pub fn close_window(app: &AppHandle, label: &str) {
  let last = st(app).slots.len() <= 1;
  if last {
    save_now(app);
    if let Some(win) = app.get_webview_window(label) {
      let _ = win.hide();
    }
    return;
  }
  let popups: Vec<String> = {
    let mut s = st(app);
    s.slots.retain(|slot| label_of(slot) != label);
    s.popups.iter().filter(|(_, popup)| popup.owner == label).map(|(l, _)| l.clone()).collect()
  };
  for label in popups.iter().map(String::as_str).chain([label]) {
    if let Some(win) = app.get_webview_window(label) {
      let _ = win.destroy();
    }
  }
  save_now(app);
}

/// Another window, a step down and right of the one it was asked from.
pub fn new_window(app: &AppHandle, folder: Option<String>) -> bool {
  let near = active(app).and_then(|label| app.get_webview_window(&label));
  let place = near.as_ref().and_then(|win| Some((bounds(win)?, scale_of(win))));
  let slot = {
    let mut s = st(app);
    if s.slots.len() >= MAX_WINDOWS {
      return false;
    }
    let highest = s.slots.iter().filter_map(|slot| slot.id[1..].parse::<u64>().ok()).max().unwrap_or(0);
    // Never a label used before in this run: a destroyed window gives its label back late.
    let number = highest.max(s.serial) + 1;
    s.serial = number;
    let mut slot = Slot::new(format!("w{number}"));
    slot.tabs.extend(folder.or_else(|| s.last_folder.clone()));
    if let Some((rect, scale)) = place {
      let step = 34.0 * scale;
      (slot.x, slot.y) = (Some((rect.x + step) as i32), Some((rect.y + step) as i32));
    }
    s.slots.push(slot.clone());
    slot
  };
  if open_slot(app, &slot, true).is_err() {
    st(app).slots.retain(|other| other.id != slot.id);
    return false;
  }
  save_soon(app);
  true
}

/// The window a tray command goes to: the one used last, or the first.
pub fn active(app: &AppHandle) -> Option<String> {
  let s = st(app);
  s.active.clone().or_else(|| s.slots.first().map(label_of))
}

pub fn show_all(app: &AppHandle) {
  let front = active(app);
  let windows = explorers(app);
  for win in windows.iter().filter(|win| Some(win.label()) != front.as_deref()).chain(windows.iter().filter(|win| Some(win.label()) == front.as_deref())) {
    reveal(win);
  }
}

pub fn hide_all(app: &AppHandle) {
  save_now(app);
  for win in explorers(app) {
    let _ = win.hide();
  }
}

pub fn save_soon(app: &AppHandle) {
  let waiting = st(app).save_due.replace(Instant::now() + SAVE_DELAY).is_some();
  if waiting {
    return;
  }
  let app = app.clone();
  std::thread::spawn(move || loop {
    let Some(due) = st(&app).save_due else { return };
    let now = Instant::now();
    if now < due {
      std::thread::sleep(due - now);
      continue;
    }
    return save_now(&app);
  });
}

pub fn save_now(app: &AppHandle) {
  let places: Vec<(String, bool, Option<Rect>, f64)> = explorers(app)
    .iter()
    // A window not shown yet or put away minimized has no place worth remembering.
    .filter(|win| !win.is_minimized().unwrap_or(false))
    .map(|win| {
      let maximized = win.is_maximized().unwrap_or(false);
      (win.label().to_string(), maximized, bounds(win).filter(|_| !maximized), scale_of(win))
    })
    .collect();
  let mut s = st(app);
  s.save_due = None;
  for (label, maximized, rect, scale) in places {
    let Some(slot) = s.slot(&label) else { continue };
    slot.maximized = maximized;
    // A maximized window keeps the rectangle it will return to.
    if let Some(rect) = rect {
      (slot.x, slot.y) = (Some(rect.x as i32), Some(rect.y as i32));
      slot.width = (rect.width / scale).round().max(MIN_SIZE.0);
      slot.height = (rect.height / scale).round().max(MIN_SIZE.1);
    }
  }
  if let Err(error) = settings::write_slots(&s.windows_file(), &s.slots, s.last_folder.as_deref()) {
    eprintln!("MyFileExplorer: windows.json: {error}");
  }
}

pub fn quit(app: &AppHandle) {
  if st(app).quitting {
    return;
  }
  save_now(app);
  {
    let mut s = st(app);
    s.quitting = true;
    s.searches.values().for_each(|search| search.store(true, std::sync::atomic::Ordering::Relaxed));
    // Running copies stop at the next block and clean up after themselves.
    for job in s.jobs.values() {
      job.cancel.store(true, std::sync::atomic::Ordering::Relaxed);
    }
  }
  let app = app.clone();
  std::thread::spawn(move || {
    let until = Instant::now() + Duration::from_secs(5);
    while !st(&app).jobs.is_empty() && Instant::now() < until {
      std::thread::sleep(Duration::from_millis(30));
    }
    crate::indexing::volumes(&app).save();
    app.exit(0);
  });
}

// ---------------------------------------------------------------------------------------
// Dialogs

/// These stand beside the window; the others ask something and open over its middle.
fn stands_beside(kind: &str) -> bool {
  matches!(kind, "settings" | "about" | "properties")
}

/// Opens a dialog and waits for its answer. Null means it was closed without one.
pub async fn ask(app: &AppHandle, window: &WebviewWindow, kind: String, spec: Value) -> Value {
  let owner = owner_of(app, window.label());
  let open = {
    let s = st(app);
    // One settings and one about window for the whole program; one of each other per window.
    s.popups.iter().find(|(_, p)| p.kind == kind && (p.owner == owner || matches!(kind.as_str(), "settings" | "about"))).map(|(l, _)| l.clone())
  };
  if let Some(win) = open.and_then(|label| app.get_webview_window(&label)) {
    let _ = win.set_focus();
    return Value::Null;
  }
  let (sender, receiver) = tokio::sync::oneshot::channel();
  let (label, top) = {
    let mut s = st(app);
    let label = format!("popup-{}", s.next());
    s.popups.insert(label.clone(), Popup { kind, owner, spec, answer: Some(sender) });
    (label, s.settings.layer == "top")
  };
  let built = builder(app, &label, "popup.html")
    .inner_size(420.0, 200.0)
    .resizable(false)
    .minimizable(false)
    .maximizable(false)
    .always_on_top(top)
    .parent(window)
    .and_then(|builder| builder.build());
  match built {
    Ok(win) => {
      let (app, own) = (app.clone(), label);
      win.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
          // Dropping the sender answers whoever is waiting.
          let popup = st(&app).popups.remove(&own);
          drop(popup);
        }
      });
    }
    Err(error) => {
      eprintln!("MyFileExplorer: dialog: {error}");
      st(app).popups.remove(&label);
    }
  }
  receiver.await.unwrap_or(Value::Null)
}

/// The page has measured itself: size the window to it, and show it the first time.
pub fn fit_popup(app: &AppHandle, win: &WebviewWindow, width: f64, height: f64) {
  let Some((kind, owner)) = st(app).popups.get(win.label()).map(|p| (p.kind.clone(), p.owner.clone())) else { return };
  let areas = work_areas(app);
  if win.is_visible().unwrap_or(false) {
    let Some(at) = bounds(win) else { return };
    let scale = scale_of(win);
    let rect = Rect::new(at.x, at.y, (width * scale).ceil(), (height * scale).ceil());
    set_bounds(win, &keep_inside(rect, &area_for(&areas, &at)), scale);
    return;
  }
  let owner = app.get_webview_window(&owner).and_then(|w| Some((bounds(&w)?, scale_of(&w))));
  let (from, scale) = owner.unwrap_or_else(|| (area_for(&areas, &Rect::default()), scale_of(win)));
  let area = area_for(&areas, &from);
  let (width, height) = ((width * scale).ceil(), (height * scale).ceil());
  let rect = if stands_beside(&kind) {
    beside(&from, width, height, 12.0 * scale, &area)
  } else {
    keep_inside(center(width, height, &from), &area)
  };
  set_bounds(win, &rect, scale);
  let _ = win.show();
  let _ = win.set_focus();
}

pub fn answer(app: &AppHandle, win: &WebviewWindow, value: Value) {
  let (sender, owner) = {
    let mut s = st(app);
    let Some(popup) = s.popups.get_mut(win.label()) else { return };
    (popup.answer.take(), popup.owner.clone())
  };
  let _ = win.destroy();
  if let Some(owner) = app.get_webview_window(&owner) {
    let _ = owner.set_focus();
  }
  if let Some(sender) = sender {
    let _ = sender.send(value);
  }
}

// ---------------------------------------------------------------------------------------
// Menu

/// The menu window is built once, hidden, so a right click only has to fill and show it.
pub fn prepare_menu(app: &AppHandle) {
  let handle = app.clone();
  let built = builder(app, MENU, "menu.html")
    .inner_size(220.0, 200.0)
    .resizable(false)
    .minimizable(false)
    .maximizable(false)
    .always_on_top(true)
    .on_page_load(|win, payload| {
      if payload.event() == PageLoadEvent::Finished {
        tell(win.app_handle(), MENU, "menu", Value::Null);
      }
    })
    .build();
  match built {
    Ok(win) => win.on_window_event(move |event| match event {
      WindowEvent::Focused(false) => {
        let settled = st(&handle).menu.as_ref().is_some_and(|menu| menu.shown.is_some_and(|at| at.elapsed() > MENU_GRACE));
        if settled {
          close_menu(&handle, None);
        }
      }
      WindowEvent::CloseRequested { api, .. } => {
        api.prevent_close();
        close_menu(&handle, None);
      }
      _ => {}
    }),
    Err(error) => eprintln!("MyFileExplorer: menu: {error}"),
  }
}

pub async fn choose(app: &AppHandle, spec: Value, anchor: Anchor) -> Option<String> {
  let (answer, receiver) = tokio::sync::oneshot::channel();
  close_menu(app, None);
  st(app).menu = Some(Menu { spec, anchor, answer, shown: None });
  tell(app, MENU, "menu", Value::Null);
  receiver.await.ok().flatten()
}

pub fn point_in(win: &WebviewWindow, x: f64, y: f64) -> Anchor {
  let scale = scale_of(win);
  let at = win.inner_position().unwrap_or_default();
  Anchor::Point(at.x as f64 + x * scale, at.y as f64 + y * scale)
}

pub fn fit_menu(app: &AppHandle, win: &WebviewWindow, width: f64, height: f64) {
  let near = match &st(app).menu {
    Some(Menu { anchor: Anchor::Point(x, y), .. }) => Rect::new(*x, *y, 1.0, 1.0),
    Some(Menu { anchor: Anchor::Tray(icon), .. }) => *icon,
    None => return,
  };
  let area = area_for(&work_areas(app), &near);
  let scale = scale_at(app, &near);
  let (width, height) = ((width * scale).ceil(), (height * scale).ceil());
  let tray = matches!(st(app).menu, Some(Menu { anchor: Anchor::Tray(_), .. }));
  let rect = if tray { menu_at_tray(&near, width, height, &area) } else { menu_at(near.x, near.y, width, height, &area) };
  set_bounds(win, &rect, scale);
  if let Some(menu) = &mut st(app).menu {
    menu.shown = Some(Instant::now());
  }
  let _ = win.show();
  let _ = win.set_focus();
}

pub fn close_menu(app: &AppHandle, picked: Option<String>) {
  let Some(menu) = st(app).menu.take() else { return };
  if let Some(win) = app.get_webview_window(MENU) {
    let _ = win.hide();
  }
  let _ = menu.answer.send(picked);
}
