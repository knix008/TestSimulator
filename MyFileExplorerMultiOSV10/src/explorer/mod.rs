//! One explorer window: its tabs, what is open in them, its search, and how all that is
//! drawn. Whatever reaches beyond the window is asked for with an `Act`.

mod bars;
pub mod layout;
mod search;
pub mod view;

use crate::files::listing::{Crumb, Entry};
use crate::files::places::Drive;
use crate::files::volumes::Status;
use crate::format::name_of;
use crate::jobs::Job;
use crate::kit::Kit;
use crate::look::Look;
use crate::settings::{Settings, Slot};
use egui::{Modifiers, Pos2, Rect, TextureHandle};
use std::collections::HashSet;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use winit::window::ResizeDirection;

pub use bars::RADIUS;
pub use search::{Part, Search};
use view::View;

pub const MOST_TABS: usize = 30;
const TOAST: Duration = Duration::from_millis(2200);
const BAD_TOAST: Duration = Duration::from_millis(5000);
const SLOW: Duration = Duration::from_millis(250);

/// What every window knows alike.
pub struct Shared {
  pub settings: Settings,
  pub look: Look,
  pub home: String,
  pub cut: HashSet<String>,
  pub can_paste: bool,
  pub can_undo: bool,
  pub can_redo: bool,
  /// (home, desktop, ... ; path), in the order they are shown.
  pub folders: Vec<(&'static str, String)>,
  pub drives: Vec<Drive>,
  pub index: Vec<Status>,
  pub jobs: Vec<Job>,
}

impl Shared {
  pub fn drive(&self, path: &str) -> Option<&Drive> {
    let path = path.to_lowercase();
    self.drives.iter().filter(|drive| path.starts_with(&drive.path.to_lowercase())).max_by_key(|drive| drive.path.len())
  }

  pub fn is_favorite(&self, path: &str) -> bool {
    self.settings.favorites.iter().any(|own| own == path)
  }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Control {
  Move,
  Minimize,
  Maximize,
  Close,
}

/// What a menu is about.
#[derive(Clone, Debug)]
pub enum About {
  Program,
  View,
  Tab(usize),
  Place { path: String, drive: bool },
}

#[derive(Debug)]
pub enum Act {
  /// A command for what is selected, or for the open folder.
  Run(&'static str),
  Go(String),
  OpenTab(Option<String>),
  ShowTab(usize),
  CloseTab(usize),
  Travel(i32),
  Up,
  Menu(About, Pos2),
  FileMenu { on_item: bool, pos: Pos2 },
  Sort(&'static str),
  Rename(String, String),
  Address(String),
  /// Letters were typed into the search box; `true` when it should start at once.
  Search(bool),
  EndSearch,
  Scope,
  Sidebar,
  /// How files are shown was changed, and is worth remembering.
  Keep,
  CancelJob(u64),
  DragOut(Vec<String>),
  DropInside { pos: Pos2, paths: Vec<String>, mods: Modifiers },
  Control(Control),
  Resize(ResizeDirection),
}

/// A folder that files can be dropped on, where it is on screen.
pub struct Drop {
  pub at: Rect,
  pub path: String,
}

#[derive(Clone, Default)]
pub struct Tab {
  pub path: String,
  pub before: Vec<String>,
  pub after: Vec<String>,
}

impl Tab {
  pub fn new(path: String) -> Tab {
    Tab { path, ..Tab::default() }
  }
}

/// The open folder as it was read last, without its entries: those are in the view.
pub struct Folder {
  pub path: String,
  pub parent: Option<String>,
  pub crumbs: Vec<Crumb>,
  pub count: usize,
  pub concealed: usize,
}

pub struct Watching {
  pub path: PathBuf,
  /// Reports go on until this is dropped.
  pub _watcher: notify::RecommendedWatcher,
}

pub struct Page {
  pub slot: Slot,
  pub tabs: Vec<Tab>,
  pub active: usize,
  pub folder: Option<Folder>,
  /// Which reading of a folder is the newest one asked for.
  pub loading: u64,
  pub slow: Option<Instant>,
  pub watching: Option<Watching>,
  /// The system says when something changes in the folder.
  pub watched: bool,
  pub view: View,
  /// The folder's entries while found ones are shown.
  pub aside: Vec<Entry>,
  pub note: String,
  pub search: Search,
  pub query: String,
  focus_search: bool,
  /// What is being typed instead of the path, and whether typing just began.
  address: Option<(String, bool)>,
  toast: Option<(String, bool, Instant)>,
  pub drops: Vec<Drop>,
  files: Rect,
  /// Where files that came from outside are held over the window.
  pub hover: Option<Pos2>,
  pub maximized: bool,
  pub thumbs_running: usize,
  pub wallpaper: Option<TextureHandle>,
  tab_scroll: f32,
  show_active: bool,
  side_scroll: f64,
  title_press: Option<Instant>,
}

impl Page {
  pub fn new(slot: Slot, open: Option<String>, home: &str) -> Page {
    let mut tabs: Vec<Tab> = slot.tabs.iter().cloned().map(Tab::new).collect();
    let mut active = slot.active;
    if let Some(open) = open {
      tabs.push(Tab::new(open));
      active = tabs.len() - 1;
    }
    if tabs.is_empty() {
      tabs.push(Tab::new(home.to_string()));
    }
    let mut view = View::default();
    view.show(layout::Mode::read(&slot.view).unwrap_or_default(), Some(slot.icon_size));
    Page {
      maximized: slot.maximized,
      active: active.min(tabs.len() - 1),
      slot,
      tabs,
      folder: None,
      loading: 0,
      slow: None,
      watching: None,
      watched: true,
      view,
      aside: Vec::new(),
      note: String::new(),
      search: Search::default(),
      query: String::new(),
      focus_search: false,
      address: None,
      toast: None,
      drops: Vec::new(),
      files: Rect::ZERO,
      hover: None,
      thumbs_running: 0,
      wallpaper: None,
      tab_scroll: 0.0,
      show_active: true,
      side_scroll: 0.0,
      title_press: None,
    }
  }

  pub fn tab(&self) -> &Tab {
    &self.tabs[self.active]
  }

  pub fn tab_mut(&mut self) -> &mut Tab {
    &mut self.tabs[self.active]
  }

  pub fn here(&self) -> &str {
    &self.tab().path
  }

  pub fn show_active_tab(&mut self) {
    self.show_active = true;
  }

  pub fn toast(&mut self, text: String, bad: bool) {
    self.toast = Some((text, bad, Instant::now() + if bad { BAD_TOAST } else { TOAST }));
  }

  pub fn edit_address(&mut self) {
    self.address = Some((self.here().to_string(), true));
  }

  pub fn focus_search(&mut self) {
    self.focus_search = true;
  }

  /// The folder a drop at this point goes into.
  pub fn target_at(&self, pos: Pos2) -> Option<String> {
    let spot = self.drops.iter().find(|drop| drop.at.contains(pos)).map(|drop| drop.path.clone());
    spot.or_else(|| (self.files.contains(pos) && !self.search.is_active()).then(|| self.here().to_string()))
  }

  pub fn draw(&mut self, kit: &mut Kit, shared: &Shared, acts: &mut Vec<Act>) {
    self.drops.clear();
    let now = Instant::now();
    if self.toast.as_ref().is_some_and(|(_, _, until)| *until <= now) {
      self.toast = None;
    }
    self.bars(kit, shared, acts);
    kit.art.tidy();
  }

  /// When something here changes by itself.
  pub fn wakes(&self) -> impl Iterator<Item = Instant> {
    let toast = self.toast.as_ref().map(|(_, _, until)| *until);
    toast.into_iter().chain(self.slow).chain(self.search.due)
  }

  /// Reading the folder takes long enough to say so. True once.
  pub fn slow_now(&mut self) -> bool {
    let over = self.slow.is_some_and(|at| at <= Instant::now());
    if over {
      self.slow = None;
    }
    over
  }

  pub fn reading_since_now(&mut self) {
    self.slow = Some(Instant::now() + SLOW);
  }
}

pub fn tab_name(path: &str, home: &str) -> String {
  if path == home { crate::words::t("home").to_string() } else { name_of(path) }
}
