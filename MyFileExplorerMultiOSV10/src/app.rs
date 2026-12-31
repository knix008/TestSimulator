//! The program while it runs: every window, what they share, and the clock. All of this
//! belongs to one thread; whatever may touch a disk happens on others, which answer with a
//! closure to be run here.

use crate::dialogs::{self, Kind, Reply, Want};
use crate::explorer::{Control, Page, Shared};
use crate::files::undo::History;
use crate::files::volumes::Status;
use crate::indexing::Indexing;
use crate::instance::First;
use crate::look::Look;
use crate::menus::{self, corner, Menu};
use crate::pane::{Pane, CLEAR};
use crate::placement::{area_for, beside, center, is_reachable, keep_inside, menu_at, menu_at_tray, Rect};
use crate::settings::{self, Settings, Slot, MAX_WINDOWS, MIN_SIZE};
use crate::system::Clipboard;
use crate::{autostart, system, tray, words, Msg, Post, NAME, TITLE};
use egui::Vec2;
use serde_json::json;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::Ordering::Relaxed;
use std::sync::Arc;
use std::time::{Duration, Instant};
use winit::application::ApplicationHandler;
use winit::dpi::{PhysicalPosition, PhysicalSize};
use winit::event::WindowEvent;
use winit::event_loop::{ActiveEventLoop, ControlFlow};
use winit::window::{Window, WindowAttributes, WindowId, WindowLevel};

/// windows.json is written once things have been still this long.
const SAVE_DELAY: Duration = Duration::from_millis(400);
/// Focus can flicker while a menu appears; it only closes on losing focus after this.
const MENU_GRACE: Duration = Duration::from_millis(120);
const DRIVE_CHECK: Duration = Duration::from_secs(4);
/// Every so many checks the free space is read again too.
const SPACE_EVERY: u32 = 5;
const UNWATCHED_REFRESH: Duration = Duration::from_secs(8);
const DRAG_LOOK: Duration = Duration::from_millis(40);
const PROGRESS: Duration = Duration::from_millis(150);

pub struct Explorer {
  pub id: u64,
  pub pane: Pane,
  pub page: Page,
  /// To be maximized when it first comes up; before that the system would show it.
  maximize: bool,
  /// Files from another program are held over the window, or were just let go.
  pub hovering: bool,
  pub incoming: Vec<PathBuf>,
  refresh_at: Instant,
  /// The picture behind it, and the window size it was made for.
  pub wall: (String, (u32, u32)),
}

type Answer = Box<dyn FnOnce(&mut App, Reply) + Send>;
type Pick = Box<dyn FnOnce(&mut App, &'static str) + Send>;

pub struct Dialog {
  pub id: u64,
  pub owner: u64,
  pub pane: Pane,
  pub state: dialogs::State,
  then: Option<Answer>,
}

pub struct MenuWindow {
  pub pane: Pane,
  menu: Menu,
  size: Vec2,
  at: Option<usize>,
  since: Instant,
  then: Option<Pick>,
}

#[derive(Clone, Copy)]
pub enum Anchor {
  Point(f64, f64),
  Tray(Rect),
}

/// Windows can only be made where the event loop is at hand, so they wait in a queue.
enum Opening {
  Explorer { slot: Slot, show: bool, folder: Option<String> },
  Dialog { owner: u64, kind: Box<Kind>, then: Answer },
  Menu { menu: Menu, anchor: Anchor, then: Pick },
}

pub struct App {
  pub post: Post,
  pub dir: PathBuf,
  /// A test: nothing outside of its own folder is touched.
  pub isolated: bool,
  /// A test nobody should see.
  pub unseen: bool,
  pub shared: Shared,
  pub explorers: Vec<Explorer>,
  pub dialogs: Vec<Dialog>,
  pub menu: Option<MenuWindow>,
  opening: VecDeque<Opening>,
  pub history: History,
  pub indexing: Arc<Indexing>,
  pub clipboard: Arc<Clipboard>,
  /// The folder looked at last, in any window. A new window opens there.
  last_folder: Option<String>,
  /// The window used last; tray commands go to it.
  active: Option<u64>,
  save_due: Option<Instant>,
  drives_due: Instant,
  drive_key: String,
  drive_checks: u32,
  areas: Vec<(Rect, f64)>,
  tray: Option<tray_icon::TrayIcon>,
  first: Option<First>,
  folder: Option<String>,
  serial: u64,
  started: bool,
  quitting: Option<Instant>,
  over: bool,
  /// Tests waiting for an answer.
  pub requests: Vec<crate::remote::Request>,
}

impl App {
  pub fn new(post: Post, dir: PathBuf, isolated: bool, folder: Option<String>, first: Option<First>) -> App {
    let settings = settings::read_settings(&dir.join("settings.json"));
    words::set_language(&settings.language);
    let shared = Shared {
      look: Look::new(&settings),
      home: system::home(),
      cut: Default::default(),
      can_paste: false,
      can_undo: false,
      can_redo: false,
      folders: Vec::new(),
      drives: Vec::new(),
      index: Vec::new(),
      jobs: Vec::new(),
      settings,
    };
    App {
      post,
      isolated,
      unseen: isolated && std::env::var_os("MYFILEEXPLORER_UNSEEN").is_some(),
      explorers: Vec::new(),
      dialogs: Vec::new(),
      menu: None,
      opening: VecDeque::new(),
      history: History::default(),
      indexing: Arc::new(Indexing::new(shared.settings.index, isolated)),
      clipboard: Arc::new(Clipboard::new(isolated)),
      last_folder: None,
      active: None,
      save_due: None,
      drives_due: Instant::now(),
      drive_key: String::new(),
      drive_checks: 0,
      areas: Vec::new(),
      tray: None,
      first,
      folder,
      serial: 0,
      started: false,
      quitting: None,
      over: false,
      requests: Vec::new(),
      shared,
      dir,
    }
  }

  fn start(&mut self) {
    // The saved lists of names can be made again, so they are neither backed up nor carried
    // along with a roaming profile.
    let cache = if self.isolated { self.dir.clone() } else { dirs::cache_dir().unwrap_or_else(std::env::temp_dir).join(NAME) };
    self.indexing.start(cache.join("index"), self.post.clone());
    self.forget_old_wallpapers();
    self.shared.settings.start_at_login = autostart::sync(self.isolated);
    if !self.unseen {
      tray::listen(self.post.clone());
      self.make_tray();
      #[cfg(windows)]
      if !self.isolated {
        tray::promote(self.dir.join("tray-shown"), self.post.clone());
      }
    }
    let hidden = self.shared.settings.start_hidden && std::env::args().any(|arg| arg == autostart::LOGIN_FLAG);
    let (slots, last) = settings::read_slots(&self.dir.join("windows.json"));
    self.last_folder = last;
    self.serial = slots.iter().map(Slot::number).max().unwrap_or(0);
    let mut folder = self.folder.take();
    for slot in slots {
      self.opening.push_back(Opening::Explorer { slot, show: !hidden, folder: folder.take() });
    }
    if let Some(first) = &mut self.first {
      first.listen(self.post.clone());
    }
    crate::remote::listen(self);
    self.look_at_drives();
    self.check_clipboard();
  }

  pub fn make_tray(&mut self) {
    self.tray = None;
    match tray::create() {
      Ok(icon) => self.tray = Some(icon),
      Err(error) => eprintln!("MyFileExplorer: tray icon: {error}"),
    }
  }

  /// Pictures tried on in Settings and then not kept.
  fn forget_old_wallpapers(&self) {
    for item in std::fs::read_dir(&self.dir).into_iter().flatten().flatten() {
      let name = item.file_name().to_string_lossy().into_owned();
      if name != self.shared.settings.wallpaper && settings::is_wallpaper(&name) {
        let _ = std::fs::remove_file(item.path());
      }
    }
  }

  /// Does something on a thread of its own, and then something with the result here.
  pub fn work<T: Send + 'static>(&self, job: impl FnOnce() -> T + Send + 'static, then: impl FnOnce(&mut App, T) + Send + 'static) {
    let post = self.post.clone();
    std::thread::spawn(move || {
      let result = job();
      post.send(move |app| then(app, result));
    });
  }

  pub fn next(&mut self) -> u64 {
    self.serial += 1;
    self.serial
  }

  pub fn find(&mut self, id: u64) -> Option<&mut Explorer> {
    self.explorers.iter_mut().find(|explorer| explorer.id == id)
  }

  /// The window a tray command goes to: the one used last, or the first.
  pub fn active(&self) -> Option<u64> {
    self.active.filter(|id| self.explorers.iter().any(|own| own.id == *id)).or(self.explorers.first().map(|own| own.id))
  }

  pub fn redraw_all(&mut self) {
    self.explorers.iter_mut().for_each(|own| own.pane.dirty = true);
    self.dialogs.iter_mut().for_each(|own| own.pane.dirty = true);
  }

  pub fn index_changed(&mut self, status: Vec<Status>) {
    self.shared.index = status;
    self.redraw_all();
  }

  // ---- Settings

  pub fn set_settings(&mut self, next: Settings, keep: bool) {
    let before = std::mem::replace(&mut self.shared.settings, next);
    let now = self.shared.settings.clone();
    self.shared.look = Look::new(&now);
    words::set_language(&now.language);
    self.indexing.on.store(now.index, Relaxed);
    if now.layer != before.layer {
      self.explorers.iter().for_each(|own| set_layer(&own.pane.win, &now.layer, own.pane.focused));
    }
    let ids: Vec<u64> = self.explorers.iter().map(|own| own.id).collect();
    for id in ids {
      self.dress(id);
      if now.show_hidden != before.show_hidden || now.folders_first != before.folders_first {
        self.refresh(id);
      }
    }
    if keep {
      if let Err(error) = settings::write_json(&self.dir.join("settings.json"), &now) {
        eprintln!("MyFileExplorer: settings.json: {error}");
        let words = words::error_text(&crate::files::from_io(&error, &self.dir.join("settings.json")));
        self.toast_active(words);
      }
    }
    self.redraw_all();
  }

  fn toast_active(&mut self, words: String) {
    if let Some(own) = self.active().and_then(|id| self.find(id)) {
      own.page.toast(words, true);
      own.pane.dirty = true;
    }
  }

  // ---- Explorer windows

  fn attributes(&self) -> WindowAttributes {
    let attributes = Window::default_attributes().with_title(TITLE).with_decorations(false).with_transparent(CLEAR).with_visible(false);
    #[cfg(windows)]
    let attributes = {
      use winit::platform::windows::WindowAttributesExtWindows;
      attributes.with_skip_taskbar(true).with_undecorated_shadow(false).with_class_name(NAME)
    };
    #[cfg(target_os = "linux")]
    let attributes = {
      use winit::platform::x11::{WindowAttributesExtX11, WindowType};
      WindowAttributesExtX11::with_name(attributes, NAME, NAME).with_x11_window_type(vec![WindowType::Utility, WindowType::Normal])
    };
    attributes
  }

  pub fn areas(&self) -> Vec<Rect> {
    self.area_list()
  }

  fn area_list(&self) -> Vec<Rect> {
    self.areas.iter().map(|(area, _)| *area).collect()
  }

  fn scale_at(&self, rect: &Rect) -> f64 {
    let area = area_for(&self.area_list(), rect);
    self.areas.iter().find(|(own, _)| *own == area).map_or(1.0, |(_, scale)| *scale)
  }

  fn open_explorer(&mut self, el: &ActiveEventLoop, slot: Slot, show: bool, folder: Option<String>) -> Result<(), String> {
    let areas = self.area_list();
    let mut place = Rect::new(slot.x.unwrap_or(0).into(), slot.y.unwrap_or(0).into(), slot.width, slot.height);
    let known = slot.x.is_some() && slot.y.is_some();
    let scale = if known { self.scale_at(&place) } else { self.areas.first().map_or(1.0, |(_, scale)| *scale) };
    (place.width, place.height) = (slot.width * scale, slot.height * scale);
    // The display it stood on may be gone; then it opens in the middle.
    if !known || !is_reachable(&place, &areas) {
      place = center(place.width, place.height, areas.first().unwrap_or(&Rect::new(0.0, 0.0, 1280.0, 800.0)));
    }
    let attributes = self
      .attributes()
      .with_inner_size(PhysicalSize::new(place.width.round() as u32, place.height.round() as u32))
      .with_min_inner_size(winit::dpi::LogicalSize::new(MIN_SIZE.0, MIN_SIZE.1))
      .with_position(PhysicalPosition::new(place.x as i32, place.y as i32));
    let pane = Pane::new(el, &self.post.0, attributes, self.unseen)?;
    let id = slot.number();
    let maximize = slot.maximized;
    let home = if self.shared.settings.start_folder.is_empty() { self.shared.home.clone() } else { self.shared.settings.start_folder.clone() };
    let mut page = Page::new(slot, folder, &home);
    page.maximized = false;
    self.explorers.push(Explorer { id, pane, page, maximize, hovering: false, incoming: Vec::new(), refresh_at: Instant::now() + UNWATCHED_REFRESH, wall: Default::default() });
    self.dress(id);
    self.load_first(id);
    if show {
      self.reveal(id);
    }
    Ok(())
  }

  /// Brings a window up. One kept at the bottom stays up while it is used.
  pub fn reveal(&mut self, id: u64) {
    let layer = self.shared.settings.layer.clone();
    let unseen = self.unseen;
    let Some(own) = self.find(id) else { return };
    set_layer(&own.pane.win, &layer, true);
    own.pane.show();
    if std::mem::take(&mut own.maximize) && !unseen {
      own.pane.win.set_maximized(true);
    }
    self.active = Some(id);
  }

  pub fn show_all(&mut self) {
    let front = self.active();
    let ids: Vec<u64> = self.explorers.iter().map(|own| own.id).filter(|id| Some(*id) != front).chain(front).collect();
    ids.into_iter().for_each(|id| self.reveal(id));
  }

  pub fn hide_all(&mut self) {
    self.save_now();
    self.explorers.iter_mut().for_each(|own| own.pane.hide());
  }

  pub fn started_again(&mut self, folder: Option<String>) {
    self.show_all();
    if let (Some(id), Some(folder)) = (self.active(), folder) {
      self.open_tab(id, Some(folder), true);
    }
  }

  /// Another window, a step down and right of the one it was asked from.
  pub fn new_window(&mut self, folder: Option<String>) -> bool {
    if self.explorers.len() >= MAX_WINDOWS {
      return false;
    }
    let mut slot = Slot::new(format!("w{}", self.next()));
    slot.tabs.extend(folder.or_else(|| self.last_folder.clone()));
    if let Some(near) = self.active().and_then(|id| self.find(id)) {
      if let Some(place) = bounds(&near.pane.win) {
        let step = 34.0 * near.pane.win.scale_factor();
        (slot.x, slot.y) = (Some((place.x + step) as i32), Some((place.y + step) as i32));
      }
    }
    self.opening.push_back(Opening::Explorer { slot, show: true, folder: None });
    self.save_soon();
    true
  }

  /// Closing one of several windows ends that window. The last one is only put away: the
  /// program lives in the tray and ends from there.
  pub fn close_window(&mut self, id: u64) {
    if self.explorers.len() <= 1 {
      self.save_now();
      if let Some(own) = self.find(id) {
        own.pane.hide();
      }
      return;
    }
    let owned: Vec<u64> = self.dialogs.iter().filter(|dialog| dialog.owner == id).map(|dialog| dialog.id).collect();
    owned.into_iter().for_each(|dialog| self.answer(dialog, Reply::Cancel));
    self.explorers.retain(|own| own.id != id);
    self.save_now();
  }

  pub fn control(&mut self, id: u64, control: Control) {
    let unseen = self.unseen;
    if control == Control::Close {
      return self.close_window(id);
    }
    let Some(own) = self.find(id).filter(|_| !unseen) else { return };
    match control {
      Control::Move => {
        let _ = own.pane.win.drag_window();
        own.pane.pointer_taken();
      }
      Control::Minimize => own.pane.win.set_minimized(true),
      _ => own.pane.win.set_maximized(!own.pane.win.is_maximized()),
    }
  }

  // ---- What is remembered

  pub fn save_soon(&mut self) {
    self.save_due = Some(Instant::now() + SAVE_DELAY);
  }

  /// What a window shows is worth keeping from now on.
  pub fn keep(&mut self, id: u64) {
    let Some(own) = self.find(id) else { return };
    let page = &mut own.page;
    page.slot.tabs = page.tabs.iter().map(|tab| tab.path.clone()).collect();
    page.slot.active = page.active;
    (page.slot.view, page.slot.icon_size) = (page.view.mode.key().into(), page.view.percent);
    self.last_folder = Some(page.here().to_string());
    self.save_soon();
  }

  pub fn save_now(&mut self) {
    self.save_due = None;
    for own in &mut self.explorers {
      let win = &own.pane.win;
      // A window put away minimized has no place worth remembering.
      if win.is_minimized() == Some(true) || own.maximize {
        continue;
      }
      let slot = &mut own.page.slot;
      slot.maximized = win.is_maximized();
      // A maximized window keeps the rectangle it will return to.
      if let Some(place) = bounds(win).filter(|_| !win.is_maximized()) {
        let scale = win.scale_factor();
        (slot.x, slot.y) = (Some(place.x as i32), Some(place.y as i32));
        slot.width = (place.width / scale).round().max(MIN_SIZE.0);
        slot.height = (place.height / scale).round().max(MIN_SIZE.1);
      }
    }
    let slots: Vec<Slot> = self.explorers.iter().map(|own| own.page.slot.clone()).collect();
    if slots.is_empty() {
      return;
    }
    if let Err(error) = settings::write_slots(&self.dir.join("windows.json"), &slots, self.last_folder.as_deref()) {
      eprintln!("MyFileExplorer: windows.json: {error}");
    }
  }

  pub fn quit(&mut self) {
    if self.quitting.is_some() {
      return;
    }
    self.save_now();
    // Running copies stop at the next block and clean up after themselves.
    self.quitting = Some(Instant::now() + Duration::from_secs(5));
    self.shared.jobs.iter().for_each(|job| job.progress.cancel.store(true, Relaxed));
    self.explorers.iter_mut().for_each(|own| own.page.search.stop());
    self.indexing.ending.store(true, Relaxed);
    self.explorers.iter_mut().for_each(|own| own.pane.hide());
    self.tray = None;
  }

  // ---- Drives

  /// Also after files were copied or deleted: the free space has changed.
  pub fn look_at_drives(&mut self) {
    use crate::files::places;
    self.work(|| (places::drive_key(), system::known_folders(), places::drives()), |app, (key, folders, drives)| {
      app.drive_key = key;
      if app.shared.folders != folders || app.shared.drives != drives {
        (app.shared.folders, app.shared.drives) = (folders, drives);
        app.redraw_all();
      }
    });
  }

  // ---- Dialogs

  pub fn ask(&mut self, owner: u64, kind: Kind, then: impl FnOnce(&mut App, Reply) + Send + 'static) {
    let open = self.dialogs.iter().find(|own| own.state.kind.name() == kind.name() && (own.owner == owner || kind.is_single()));
    if let Some(own) = open {
      own.pane.win.focus_window();
      return;
    }
    self.opening.push_back(Opening::Dialog { owner, kind: Box::new(kind), then: Box::new(then) });
  }

  fn open_dialog(&mut self, el: &ActiveEventLoop, owner: u64, kind: Kind, then: Answer) -> Result<(), String> {
    let top = self.shared.settings.layer == "top";
    let level = if top { WindowLevel::AlwaysOnTop } else { WindowLevel::Normal };
    let mut attributes = self.attributes().with_resizable(false).with_window_level(level);
    let own = self.explorers.iter().find(|own| own.id == owner);
    let from = own.and_then(|own| Some((bounds(&own.pane.win)?, own.pane.win.scale_factor())));
    let (from, scale) = from.unwrap_or_else(|| self.areas.first().copied().unwrap_or((Rect::new(0.0, 0.0, 1280.0, 800.0), 1.0)));
    if let Some(own) = own {
      attributes = owned_by(attributes, &own.pane.win);
    }
    let width = kind.width();
    // On the owner's display, so that it is measured at the scale it will have.
    attributes = attributes.with_position(PhysicalPosition::new(from.x as i32, from.y as i32)).with_inner_size(PhysicalSize::new((width as f64 * scale).ceil() as u32, 200));
    let mut pane = Pane::new(el, &self.post.0, attributes, self.unseen)?;
    let besides = kind.stands_beside();
    let mut state = dialogs::State::new(kind, self.dir.to_string_lossy().into_owned());
    let mut height = 0.0;
    let look = &self.shared.look;
    for _ in 0..2 {
      let input = pane.begin();
      pane.draw(input, look, look.solid, 0.0, Some(Vec2::new(width, 2000.0)), |kit| height = state.draw(kit, &self.shared, &mut Vec::new()));
    }
    let area = area_for(&self.area_list(), &from);
    let (width, height) = ((width as f64 * scale).ceil(), (height as f64 * scale).ceil());
    let place = if besides { beside(&from, width, height, 12.0 * scale, &area) } else { keep_inside(center(width, height, &from), &area) };
    set_bounds(&pane.win, &place);
    pane.show();
    let id = self.next();
    self.dialogs.push(Dialog { id, owner, pane, state, then: Some(then) });
    self.look_up(id);
    Ok(())
  }

  pub fn answer(&mut self, id: u64, reply: Reply) {
    let Some(at) = self.dialogs.iter().position(|own| own.id == id) else { return };
    let mut dialog = self.dialogs.remove(at);
    let focused = dialog.pane.focused;
    let then = dialog.then.take();
    let owner = dialog.owner;
    drop(dialog);
    if let Some(own) = self.find(owner).filter(|own| focused && own.pane.shown) {
      own.pane.win.focus_window();
    }
    if let Some(then) = then {
      then(self, reply);
    }
  }

  pub fn dialog(&mut self, id: u64) -> Option<&mut Dialog> {
    self.dialogs.iter_mut().find(|own| own.id == id)
  }

  // ---- Menus

  pub fn choose(&mut self, menu: Menu, anchor: Anchor, then: impl FnOnce(&mut App, &'static str) + Send + 'static) {
    self.menu = None;
    self.opening.retain(|one| !matches!(one, Opening::Menu { .. }));
    self.opening.push_back(Opening::Menu { menu, anchor, then: Box::new(then) });
  }

  pub fn anchor(&mut self, id: u64, pos: egui::Pos2) -> Anchor {
    let Some(own) = self.find(id) else { return Anchor::Point(0.0, 0.0) };
    let (scale, at) = (own.pane.win.scale_factor(), own.pane.win.inner_position().unwrap_or_default());
    Anchor::Point(at.x as f64 + pos.x as f64 * scale, at.y as f64 + pos.y as f64 * scale)
  }

  pub fn tray_menu(&mut self, icon: Rect) {
    self.choose(menus::for_tray(), Anchor::Tray(icon), |app, id| app.tray_command(id));
  }

  pub fn tray_command(&mut self, id: &'static str) {
    match id {
      "showWindows" => self.show_all(),
      "hideWindows" => self.hide_all(),
      "newWindow" => drop(self.new_window(None)),
      "exit" => self.quit(),
      _ => {
        if let Some(own) = self.active() {
          self.reveal(own);
          self.run(own, id, None);
        }
      }
    }
  }

  fn open_menu(&mut self, el: &ActiveEventLoop, menu: Menu, anchor: Anchor, then: Pick) -> Result<(), String> {
    let near = match anchor {
      Anchor::Point(x, y) => Rect::new(x, y, 1.0, 1.0),
      Anchor::Tray(icon) => icon,
    };
    let area = area_for(&self.area_list(), &near);
    let scale = self.scale_at(&near);
    let attributes = self
      .attributes()
      .with_resizable(false)
      .with_window_level(WindowLevel::AlwaysOnTop)
      .with_position(PhysicalPosition::new(near.x.clamp(area.x, area.x + area.width - 1.0) as i32, near.y.clamp(area.y, area.y + area.height - 1.0) as i32))
      .with_inner_size(PhysicalSize::new(200, 200));
    let mut pane = Pane::new(el, &self.post.0, attributes, self.unseen)?;
    let mut size = Vec2::ZERO;
    let input = pane.begin();
    pane.draw(input, &self.shared.look, self.shared.look.solid, 0.0, Some(Vec2::new(900.0, 1200.0)), |kit| size = menu.size(kit));
    let (width, height) = ((size.x as f64 * scale).ceil(), (size.y as f64 * scale).ceil());
    let place = match anchor {
      Anchor::Point(x, y) => menu_at(x, y, width, height, &area),
      Anchor::Tray(icon) => menu_at_tray(&icon, width, height, &area),
    };
    set_bounds(&pane.win, &place);
    pane.show();
    self.menu = Some(MenuWindow { pane, menu, size, at: None, since: Instant::now(), then: Some(then) });
    Ok(())
  }

  pub fn pick(&mut self, id: &'static str) {
    if let Some(then) = self.menu.take().and_then(|menu| menu.then) {
      then(self, id);
    }
  }

  // ---- Drawing

  fn paint(&mut self, window: WindowId) {
    if let Some(at) = self.explorers.iter().position(|own| own.pane.win.id() == window) {
      self.paint_explorer(at);
    } else if let Some(at) = self.dialogs.iter().position(|own| own.pane.win.id() == window) {
      self.paint_dialog(at);
    } else {
      self.paint_menu();
    }
  }

  fn paint_explorer(&mut self, at: usize) {
    let shared = &self.shared;
    let Explorer { id, pane, page, .. } = &mut self.explorers[at];
    let id = *id;
    let mut input = pane.begin();
    let mut acts = Vec::new();
    crate::commands::keys(pane, &mut input, page, &mut acts);
    let look = &shared.look;
    let radius = if page.maximized { 0.0 } else { corner(crate::explorer::RADIUS) };
    let ground = if CLEAR { look.ground } else { look.solid };
    pane.draw(input, look, ground, radius, None, |kit| page.draw(kit, shared, &mut acts));
    pane.dirty |= !acts.is_empty();
    page.wakes().for_each(|at| pane.wake_at(at));
    if let Some(first) = shared.jobs.iter().filter(|job| job.owner == page.slot.number()).map(|job| job.shown_from).min() {
      pane.wake_at(first.max(Instant::now() + PROGRESS));
    }
    pane.present();
    self.make_thumbs(id);
    acts.into_iter().for_each(|act| self.perform(id, act));
  }

  fn paint_dialog(&mut self, at: usize) {
    let Dialog { id, pane, state, .. } = &mut self.dialogs[at];
    let id = *id;
    let input = pane.begin();
    let mut wants = Vec::new();
    let mut height = 0.0;
    let look = &self.shared.look;
    pane.draw(input, look, look.solid, corner(dialogs::RADIUS), None, |kit| height = state.draw(kit, &self.shared, &mut wants));
    pane.dirty |= !wants.is_empty();
    let scale = pane.win.scale_factor();
    let size = pane.win.inner_size();
    let wanted = ((state.kind.width() as f64 * scale).ceil() as u32, (height as f64 * scale).ceil() as u32);
    if wanted != (size.width, size.height) {
      if let Some(own) = bounds(&pane.win) {
        let place = Rect::new(own.x, own.y, wanted.0.into(), wanted.1.into());
        set_bounds(&pane.win, &keep_inside(place, &area_for(&self.areas.iter().map(|(area, _)| *area).collect::<Vec<_>>(), &own)));
        pane.dirty = true;
      }
    }
    pane.present();
    for want in wants {
      self.want(id, want);
    }
  }

  fn paint_menu(&mut self) {
    let Some(own) = &mut self.menu else { return };
    let input = own.pane.begin();
    let mut picked = None;
    let look = &self.shared.look;
    let escape = input.events.iter().any(|event| matches!(event, egui::Event::Key { key: egui::Key::Escape, pressed: true, .. }));
    let MenuWindow { pane, menu, size, at, .. } = own;
    pane.draw(input, look, look.solid, corner(12.0), None, |kit| picked = menu.draw(kit, *size, at).or(picked));
    pane.present();
    if escape {
      self.menu = None;
    } else if let Some(id) = picked {
      self.pick(id);
    }
  }

  // ---- The clock

  fn settle(&mut self, el: &ActiveEventLoop) {
    if !self.opening.is_empty() {
      self.areas = system::displays(el);
    }
    while let Some(opening) = self.opening.pop_front() {
      if self.quitting.is_some() {
        break;
      }
      let made = match opening {
        Opening::Explorer { slot, show, folder } => self.open_explorer(el, slot, show, folder),
        Opening::Dialog { owner, kind, then } => self.open_dialog(el, owner, *kind, then),
        Opening::Menu { menu, anchor, then } => self.open_menu(el, menu, anchor, then),
      };
      if let Err(error) = made {
        eprintln!("MyFileExplorer: window: {error}");
      }
    }
    self.files_from_outside();
    let next = self.tick();
    // What nobody sees is not asked for by the system, so it is drawn right here.
    for _ in 0..4 {
      let mut windows: Vec<WindowId> = Vec::new();
      let panes = self.explorers.iter_mut().map(|own| &mut own.pane).chain(self.dialogs.iter_mut().map(|own| &mut own.pane)).chain(self.menu.iter_mut().map(|own| &mut own.pane));
      for pane in panes {
        if pane.refresh() {
          windows.push(pane.win.id());
        }
      }
      if windows.is_empty() {
        break;
      }
      windows.into_iter().for_each(|window| self.paint(window));
    }
    crate::remote::answer_all(self);
    if self.over {
      el.exit();
      return;
    }
    let busy = !self.opening.is_empty() || self.unseen && self.explorers.iter().any(|own| own.pane.dirty && own.pane.shown);
    let next = if busy { Some(Instant::now()) } else { next };
    el.set_control_flow(next.map_or(ControlFlow::Wait, ControlFlow::WaitUntil));
  }

  /// Does what is due, and says when to look again.
  fn tick(&mut self) -> Option<Instant> {
    let now = Instant::now();
    if let Some(until) = self.quitting {
      if (self.shared.jobs.is_empty() || now >= until) && !self.over {
        self.quitting = Some(now + Duration::from_secs(600));
        self.shared.jobs.clear();
        let indexing = self.indexing.clone();
        self.work(move || indexing.volumes.save(), |app, ()| app.over = true);
      }
      return Some(now + Duration::from_millis(30));
    }
    if self.save_due.is_some_and(|due| due <= now) {
      self.save_now();
    }
    let mut next: Vec<Instant> = self.save_due.into_iter().collect();
    if self.explorers.iter().any(|own| own.pane.shown) {
      if self.drives_due <= now {
        self.drives_due = now + DRIVE_CHECK;
        self.drive_checks += 1;
        let (known, always) = (self.drive_key.clone(), self.drive_checks % SPACE_EVERY == 0);
        self.work(crate::files::places::drive_key, move |app, key| {
          if always || key != known {
            app.look_at_drives();
          }
        });
      }
      next.push(self.drives_due);
    }
    let ids: Vec<u64> = self.explorers.iter().map(|own| own.id).collect();
    for id in ids {
      let Some(own) = self.find(id) else { continue };
      if own.page.slow_now() {
        own.page.note = words::t("loading").to_string();
        own.pane.dirty = true;
      }
      if own.pane.wake.is_some_and(|at| at <= now) {
        own.pane.wake = None;
        own.pane.dirty = true;
      }
      if own.hovering {
        next.push(now + DRAG_LOOK);
        let at = own.pointer();
        if own.page.hover != at {
          own.page.hover = at;
          own.pane.dirty = true;
        }
      }
      next.extend(own.pane.wake.into_iter().chain(own.page.wakes().filter(|at| *at > now)));
      let stale = !own.page.watched && own.pane.shown;
      let search = own.page.search.due.is_some_and(|due| due <= now);
      if stale && own.refresh_at <= now {
        own.refresh_at = now + UNWATCHED_REFRESH;
        self.reload(id, Vec::new());
      } else if stale {
        next.push(own.refresh_at);
      }
      if search {
        self.begin_search(id);
      }
    }
    for pane in self.dialogs.iter_mut().map(|own| &mut own.pane).chain(self.menu.iter_mut().map(|own| &mut own.pane)) {
      if pane.wake.is_some_and(|at| at <= now) {
        pane.wake = None;
        pane.dirty = true;
      }
      next.extend(pane.wake);
    }
    next.into_iter().min()
  }

  fn explorer_event(&mut self, at: usize, event: WindowEvent) {
    let bottom = self.shared.settings.layer == "bottom";
    let own = &mut self.explorers[at];
    let id = own.id;
    match event {
      WindowEvent::CloseRequested => self.close_window(id),
      WindowEvent::Focused(focused) => {
        if bottom {
          set_layer(&own.pane.win, "bottom", focused);
        }
        own.pane.dirty = true;
        if focused {
          let watched = own.page.watched;
          self.active = Some(id);
          self.check_clipboard();
          if !watched {
            self.reload(id, Vec::new());
          }
        }
      }
      WindowEvent::Moved(_) => self.save_soon(),
      WindowEvent::Resized(size) => {
        own.page.maximized = own.pane.win.is_maximized();
        own.page.show_active_tab();
        own.pane.dirty = true;
        if size.width > 0 {
          self.dress(id);
        }
        self.save_soon();
      }
      WindowEvent::HoveredFile(_) => own.hovering = true,
      WindowEvent::HoveredFileCancelled => {
        own.hovering = false;
        own.page.hover = None;
        own.pane.dirty = true;
      }
      WindowEvent::DroppedFile(path) => own.incoming.push(path),
      _ => {}
    }
  }
}

impl Explorer {
  /// The pointer in this window's own measure, also while files are carried over it.
  pub fn pointer(&self) -> Option<egui::Pos2> {
    let (x, y) = system::pointer()?;
    let (scale, at) = (self.pane.win.scale_factor(), self.pane.win.inner_position().ok()?);
    Some(egui::Pos2::new(((x - at.x as f64) / scale) as f32, ((y - at.y as f64) / scale) as f32))
  }
}

pub fn bounds(win: &Window) -> Option<Rect> {
  let (at, size) = (win.outer_position().ok()?, win.inner_size());
  Some(Rect::new(at.x.into(), at.y.into(), size.width.into(), size.height.into()))
}

/// Position first: crossing to a display with another scale would change a size set before.
fn set_bounds(win: &Window, rect: &Rect) {
  win.set_outer_position(PhysicalPosition::new(rect.x.round() as i32, rect.y.round() as i32));
  let _ = win.request_inner_size(PhysicalSize::new(rect.width.round() as u32, rect.height.round() as u32));
}

/// A window kept at the bottom comes up while it is used; losing focus sends it back.
fn set_layer(win: &Window, layer: &str, used: bool) {
  win.set_window_level(match layer {
    "top" => WindowLevel::AlwaysOnTop,
    "bottom" if !used => WindowLevel::AlwaysOnBottom,
    _ => WindowLevel::Normal,
  });
}

/// A dialog stays in front of the window it belongs to.
#[cfg(windows)]
fn owned_by(attributes: WindowAttributes, owner: &Window) -> WindowAttributes {
  use winit::platform::windows::WindowAttributesExtWindows;
  use winit::raw_window_handle::{HasWindowHandle, RawWindowHandle};
  match owner.window_handle().map(|handle| handle.as_raw()) {
    Ok(RawWindowHandle::Win32(handle)) => attributes.with_owner_window(handle.hwnd.get() as _),
    _ => attributes,
  }
}

#[cfg(not(windows))]
fn owned_by(attributes: WindowAttributes, _owner: &Window) -> WindowAttributes {
  attributes.with_window_level(WindowLevel::AlwaysOnTop)
}

impl ApplicationHandler<Msg> for App {
  fn resumed(&mut self, _el: &ActiveEventLoop) {
    if !std::mem::replace(&mut self.started, true) {
      self.start();
    }
  }

  fn user_event(&mut self, _el: &ActiveEventLoop, event: Msg) {
    match event {
      Msg::Do(act) => act(self),
      Msg::Access(event) => {
        let panes = self.explorers.iter_mut().map(|own| &mut own.pane).chain(self.dialogs.iter_mut().map(|own| &mut own.pane)).chain(self.menu.iter_mut().map(|own| &mut own.pane));
        for pane in panes {
          if pane.win.id() == event.window_id {
            return pane.access(event.window_event);
          }
        }
      }
    }
  }

  fn window_event(&mut self, _el: &ActiveEventLoop, window: WindowId, event: WindowEvent) {
    if self.quitting.is_some() {
      return;
    }
    if matches!(event, WindowEvent::RedrawRequested) {
      return self.paint(window);
    }
    if let Some(at) = self.explorers.iter().position(|own| own.pane.win.id() == window) {
      self.explorers[at].pane.event(&event);
      self.explorer_event(at, event);
    } else if let Some(at) = self.dialogs.iter().position(|own| own.pane.win.id() == window) {
      self.dialogs[at].pane.event(&event);
      if matches!(event, WindowEvent::CloseRequested) {
        self.want(self.dialogs[at].id, Want::Answer(Reply::Cancel));
      }
    } else if let Some(own) = self.menu.as_mut().filter(|own| own.pane.win.id() == window) {
      own.pane.event(&event);
      let left = matches!(event, WindowEvent::Focused(false)) && own.since.elapsed() > MENU_GRACE;
      if left || matches!(event, WindowEvent::CloseRequested) {
        self.menu = None;
      }
    }
  }

  fn about_to_wait(&mut self, el: &ActiveEventLoop) {
    self.settle(el);
  }

  fn exiting(&mut self, _el: &ActiveEventLoop) {
    self.menu = None;
    self.dialogs.clear();
    self.explorers.clear();
    self.first = None;
  }
}

/// The part of the settings that is shown while it is being chosen.
pub fn only_look(from: &Settings, onto: &Settings) -> Settings {
  let keys = json!({
    "language": from.language, "theme": from.theme, "customTheme": from.custom_theme, "transparency": from.transparency,
    "wallpaper": from.wallpaper, "wallpaperOpacity": from.wallpaper_opacity, "fontSize": from.font_size,
  });
  onto.clone().with(&keys)
}
