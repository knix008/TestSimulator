//! What the explorer windows and the dialogs ask for, done. Whatever reads or changes the disk
//! runs on a thread of its own; what comes after it is the closure passed along.

use crate::app::{only_look, Anchor, App, Explorer};
use crate::dialogs::{Details, Draft, Facts, Kind, Reply, Want};
use crate::explorer::layout::LOOKS;
use crate::explorer::view::{thumb_key, Image};
use crate::explorer::{About, Act, Folder, Page, Part, Tab, Watching, MOST_TABS};
use crate::files::listing::{self, ListOptions};
use crate::files::ops::{self, Conflict, Progress, Report, Transfer};
use crate::files::undo::{self, Step};
use crate::files::{fail, from_io, places, thumbs, FileError};
use crate::format::{count, folder_of, name_of};
use crate::jobs::Job;
use crate::menus;
use crate::pane::Pane;
use crate::settings::Settings;
use crate::words::{error_text, fill, t};
use crate::{autostart, system};
use egui::{ColorImage, Event, Key, Modifiers, PointerButton, Pos2, RawInput, TextureOptions};
use notify::Watcher;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering::Relaxed;
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::{Duration, Instant};

const THUMBS_AT_ONCE: usize = 3;
/// More files than this are not opened at once by mistake.
const MOST_OPENED: usize = 12;
const MOST_LINES: usize = 100;
/// Changes in a folder are gathered until it is quiet for this long, but no longer than the other.
const QUIET: Duration = Duration::from_millis(180);
const GATHER: Duration = Duration::from_millis(1000);

fn paths_of(list: &[String]) -> Vec<PathBuf> {
  list.iter().map(PathBuf::from).collect()
}

fn texts_of(list: &[PathBuf]) -> Vec<String> {
  list.iter().map(|path| listing::text(path)).collect()
}

// ---------------------------------------------------------------------------------------
// Keyboard. Letters go by their place on the keyboard, so they work with Korean input on.

fn shortcut(key: Key, mods: Modifiers) -> Option<Act> {
  let run = |id| Some(Act::Run(id));
  match (key, mods.command, mods.alt, mods.shift) {
    (Key::C, true, false, false) => run("copy"),
    (Key::X, true, false, false) => run("cut"),
    (Key::V, true, false, false) => run("paste"),
    (Key::A, true, false, false) => run("selectAll"),
    (Key::Z, true, false, false) => run("undo"),
    (Key::Y, true, false, false) | (Key::Z, true, false, true) => run("redo"),
    (Key::H, true, false, false) => run("showHidden"),
    (Key::Num1 | Key::Num2 | Key::Num3 | Key::Num4 | Key::Num5 | Key::Num6 | Key::Num7 | Key::Num8, true, false, true) => {
      LOOKS.iter().find(|(_, _, _, keys)| keys.ends_with(key.name())).and_then(|(id, _, _, _)| run(id))
    }
    (Key::T, true, false, false) => run("newTab"),
    (Key::W, true, false, false) => run("closeTab"),
    (Key::N, true, false, false) => run("newWindow"),
    (Key::Comma, true, false, false) => run("settings"),
    (Key::N, true, false, true) => run("newFolder"),
    (Key::C, true, false, true) => run("copyPath"),
    (Key::Enter, true, false, false) => run("openTab"),
    (Key::Enter, false, true, false) => run("properties"),
    (Key::Enter, false, false, false) => run("open"),
    (Key::F2, false, false, false) => run("rename"),
    (Key::F5, false, false, false) => run("refresh"),
    (Key::Delete, false, false, false) => run("remove"),
    (Key::Delete, false, false, true) => run("removeForGood"),
    (Key::F, true, false, false) => run("search"),
    (Key::L, true, false, false) => run("address"),
    (Key::Tab, true, false, false) => run("nextTab"),
    (Key::Tab, true, false, true) => run("lastTab"),
    (Key::Escape, false, false, false) => run("escape"),
    (Key::ArrowLeft, false, true, false) => Some(Act::Travel(-1)),
    (Key::ArrowRight, false, true, false) => Some(Act::Travel(1)),
    (Key::ArrowUp, false, true, false) | (Key::Backspace, false, false, false) => Some(Act::Up),
    _ => None,
  }
}

/// Takes the keys that belong to the window as a whole out of what egui is about to get.
pub fn keys(pane: &Pane, input: &mut RawInput, page: &mut Page, acts: &mut Vec<Act>) {
  let typing = pane.typing;
  // A button reached with Tab keeps the keys that press and leave it.
  let on_button = !typing && pane.ctx().memory(|m| m.focused()).is_some();
  input.events.retain(|event| match event {
    Event::PointerButton { button: button @ (PointerButton::Extra1 | PointerButton::Extra2), pressed, .. } => {
      if !pressed {
        acts.push(Act::Travel(if *button == PointerButton::Extra1 { -1 } else { 1 }));
      }
      false
    }
    _ if typing => true,
    Event::Key { key, physical_key, pressed, modifiers, .. } => {
      let key = physical_key.unwrap_or(*key);
      let plain_tab = key == Key::Tab && !modifiers.command && !modifiers.alt;
      if plain_tab || on_button && matches!(key, Key::Enter | Key::Space | Key::Escape) && modifiers.is_none() {
        return true;
      }
      if *pressed {
        match shortcut(key, *modifiers) {
          Some(act) => acts.push(act),
          None => {
            if page.view.key(key, *modifiers) {
              pane.ctx().memory_mut(|m| m.focused().into_iter().for_each(|id| m.surrender_focus(id)));
            }
          }
        }
      }
      false
    }
    Event::Text(text) => {
      if !(on_button && text == " ") {
        page.view.letters(text);
      }
      false
    }
    _ => true,
  });
}

impl App {
  /// The window, which will be drawn anew.
  pub fn edit(&mut self, id: u64) -> Option<&mut Explorer> {
    let own = self.find(id)?;
    own.pane.dirty = true;
    Some(own)
  }

  fn toast(&mut self, id: u64, text: String) {
    if let Some(own) = self.edit(id) {
      own.page.toast(text, false);
    }
  }

  fn complain(&mut self, id: u64, error: &FileError) {
    let text = error_text(error);
    if let Some(own) = self.edit(id) {
      own.page.toast(text, true);
    }
    self.reload(id, Vec::new());
  }

  /// Something that either works or is complained about.
  fn attempt<T: Send + 'static>(&mut self, id: u64, job: impl FnOnce() -> Result<T, FileError> + Send + 'static, then: impl FnOnce(&mut App, T) + Send + 'static) {
    self.work(job, move |app, result| match result {
      Ok(value) => then(app, value),
      Err(error) => app.complain(id, &error),
    });
  }

  pub fn perform(&mut self, id: u64, act: Act) {
    match act {
      Act::Run(command) => self.run(id, command, None),
      Act::Go(path) => self.go(id, path, Vec::new()),
      Act::OpenTab(path) => self.open_tab(id, path, true),
      Act::ShowTab(at) => self.show_tab(id, at),
      Act::CloseTab(at) => self.close_tab(id, at),
      Act::Travel(step) => self.travel(id, step),
      Act::Up => self.go_up(id),
      Act::Menu(about, pos) => self.menu_about(id, about, pos),
      Act::FileMenu { on_item, pos } => self.file_menu(id, on_item, pos),
      Act::Sort(key) => self.sort_by(id, key),
      Act::Rename(path, name) => self.attempt(id, move || ops::rename(Path::new(&path), &name).map(|now| (PathBuf::from(path), now)), move |app, (was, now)| {
        if was != now {
          app.remember(Step::Moved(vec![(was, now.clone())]));
        }
        app.after_change(id, vec![listing::text(&now)]);
      }),
      Act::Address(input) => {
        let Some(base) = self.find(id).map(|own| PathBuf::from(own.page.here())) else { return };
        let home = PathBuf::from(&self.shared.home);
        let look = move || {
          let path = listing::resolve(&input, &base, Some(&home));
          std::fs::metadata(&path).map(|meta| (listing::text(&path), meta.is_dir())).map_err(|e| from_io(&e, &path))
        };
        self.attempt(id, look, move |app, (path, dir)| if dir { app.go(id, path, Vec::new()) } else { app.go(id, folder_of(&path), vec![path]) });
      }
      Act::Search(now) => self.start_search(id, now),
      Act::EndSearch => self.end_search(id, false, false),
      Act::Scope => {
        if let Some(own) = self.edit(id) {
          own.page.slot.everywhere = !own.page.slot.everywhere;
          own.page.focus_search();
        }
        self.save_soon();
        self.start_search(id, true);
      }
      Act::Sidebar => self.run(id, "sidebar", None),
      Act::Keep => {
        self.edit(id);
        self.keep(id);
      }
      Act::CancelJob(job) => self.shared.jobs.iter().filter(|own| own.id == job).for_each(|own| own.progress.cancel.store(true, Relaxed)),
      Act::DragOut(paths) => self.drag_out(id, paths),
      Act::DropInside { pos, paths, mods } => self.drop_inside(id, pos, paths, mods),
      Act::Control(control) => self.control(id, control),
      Act::Resize(direction) => {
        let unseen = self.unseen;
        if let Some(own) = self.find(id).filter(|_| !unseen) {
          let _ = own.pane.win.drag_resize_window(direction);
          own.pane.pointer_taken();
        }
      }
    }
  }

  // ---- Tabs and where they are

  fn new_tab_folder(&self) -> String {
    if self.shared.settings.start_folder.is_empty() { self.shared.home.clone() } else { self.shared.settings.start_folder.clone() }
  }

  pub fn open_tab(&mut self, id: u64, path: Option<String>, front: bool) {
    let path = path.unwrap_or_else(|| self.new_tab_folder());
    let Some(own) = self.edit(id).filter(|own| own.page.tabs.len() < MOST_TABS) else { return };
    let at = own.page.active + 1;
    own.page.tabs.insert(at, Tab::new(path));
    if front {
      self.show_tab(id, at);
    } else {
      self.keep(id);
    }
  }

  fn show_tab(&mut self, id: u64, at: usize) {
    let Some(own) = self.edit(id) else { return };
    own.page.active = at.min(own.page.tabs.len() - 1);
    own.page.show_active_tab();
    self.end_search(id, true, false);
    self.load(id, false, Vec::new(), |_, _| {});
    self.keep(id);
  }

  fn close_tab(&mut self, id: u64, at: usize) {
    let Some(own) = self.edit(id) else { return };
    let page = &mut own.page;
    if page.tabs.len() == 1 {
      return self.close_window(id);
    }
    if at >= page.tabs.len() {
      return;
    }
    page.tabs.remove(at);
    let was = page.active;
    if at < was || was >= page.tabs.len() {
      page.active = was.saturating_sub(1);
    }
    let next = page.active;
    if at == was {
      self.show_tab(id, next);
    } else {
      self.keep(id);
    }
  }

  pub fn go(&mut self, id: u64, path: String, select: Vec<String>) {
    self.end_search(id, true, false);
    let Some(own) = self.edit(id) else { return };
    let tab = own.page.tab_mut();
    if path != tab.path {
      tab.after.clear();
      tab.before.push(std::mem::replace(&mut tab.path, path));
    }
    self.load(id, false, select, |_, _| {});
    self.keep(id);
  }

  fn travel(&mut self, id: u64, step: i32) {
    let Some(own) = self.edit(id) else { return };
    let tab = own.page.tab_mut();
    let (from, to) = if step < 0 { (&mut tab.before, &mut tab.after) } else { (&mut tab.after, &mut tab.before) };
    let Some(next) = from.pop() else { return };
    let was = std::mem::replace(&mut tab.path, next);
    to.push(was.clone());
    self.end_search(id, true, false);
    self.load(id, false, vec![was], |_, _| {});
    self.keep(id);
  }

  fn go_up(&mut self, id: u64) {
    let Some(own) = self.find(id) else { return };
    let here = own.page.here().to_string();
    let parent = match own.page.folder.as_ref().filter(|folder| folder.path == here) {
      Some(folder) => folder.parent.clone(),
      None => Some(folder_of(&here)).filter(|parent| *parent != here && !parent.is_empty()),
    };
    if let Some(parent) = parent {
      self.go(id, parent, vec![here]);
    }
  }

  /// Reads the open folder. `keep` leaves the scroll position and the selection alone.
  /// `then` learns whether it could be read, unless a newer reading has begun meanwhile.
  fn load(&mut self, id: u64, keep: bool, select: Vec<String>, then: impl FnOnce(&mut App, bool) + Send + 'static) {
    let (hidden, folders_first) = (self.shared.settings.show_hidden, self.shared.settings.folders_first);
    let Some(own) = self.edit(id) else { return };
    let page = &mut own.page;
    page.loading += 1;
    if !keep {
      page.reading_since_now();
    }
    let mine = page.loading;
    let path = PathBuf::from(page.here());
    let options = ListOptions { hidden, sort: listing::sort_key(&page.slot.sort), descending: page.slot.descending, folders_first };
    self.work(move || listing::list(&path, &options), move |app, result| {
      let Some(own) = app.edit(id).filter(|own| own.page.loading == mine) else { return };
      let page = &mut own.page;
      page.slow = None;
      let searching = page.search.is_active();
      let fine = result.is_ok();
      let (entries, note) = match result {
        Ok(list) => {
          page.folder = Some(Folder { path: list.path, parent: list.parent, crumbs: list.crumbs, count: list.entries.len(), concealed: list.concealed });
          let note = if list.entries.is_empty() { t("emptyFolder").to_string() } else { String::new() };
          (list.entries, note)
        }
        Err(error) => {
          page.folder = None;
          (Vec::new(), error_text(&error))
        }
      };
      if searching {
        page.aside = entries;
      } else {
        page.view.set(entries, keep && fine, false);
        page.note = note;
        page.view.reveal(&select);
      }
      if !keep {
        app.watch(id);
      }
      then(app, fine);
    });
  }

  /// The folder used last may have been removed since: then the nearest one still there.
  pub fn load_first(&mut self, id: u64) {
    if let Some(was) = self.find(id).map(|own| own.page.here().to_string()) {
      self.climb(id, was);
    }
  }

  fn climb(&mut self, id: u64, was: String) {
    self.load(id, false, Vec::new(), move |app, fine| {
      let Some(own) = app.edit(id).filter(|_| !fine) else { return };
      let here = own.page.here().to_string();
      let parent = folder_of(&here);
      if parent != here && !parent.is_empty() {
        own.page.tab_mut().path = parent;
        app.climb(id, was);
      } else if here != was {
        // The whole disk is away, perhaps only for now: say so, and keep the place.
        own.page.tab_mut().path = was;
        app.load(id, false, Vec::new(), |_, _| {});
      }
    });
  }

  /// Reads the folder again, leaving everything as it is.
  pub fn reload(&mut self, id: u64, select: Vec<String>) {
    self.load(id, true, select, |_, _| {});
  }

  /// The same, and the search too.
  pub fn refresh(&mut self, id: u64) {
    if self.find(id).is_some_and(|own| own.page.search.is_active()) {
      self.start_search(id, true);
    }
    self.reload(id, Vec::new());
  }

  /// Has the system tell when something in the open folder changes.
  fn watch(&mut self, id: u64) {
    let Some(own) = self.find(id) else { return };
    let path = PathBuf::from(own.page.here());
    if own.page.watching.as_ref().is_some_and(|watching| watching.path == path) {
      return;
    }
    let old = own.page.watching.take();
    let post = self.post.clone();
    let seen = path.clone();
    let begin = move || {
      drop(old);
      if !places::can_watch(&seen) {
        return None;
      }
      let (sender, changes) = channel();
      let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        // Being read is not a change; on Linux our own listing would report itself forever.
        if !matches!(event, Ok(notify::Event { kind: notify::EventKind::Access(_), .. })) {
          let _ = sender.send(());
        }
      })
      .ok()?;
      watcher.watch(&seen, notify::RecursiveMode::NonRecursive).ok()?;
      std::thread::spawn(move || {
        // Ends when the watcher, and with it the sender, is dropped.
        while changes.recv().is_ok() {
          let since = Instant::now();
          while since.elapsed() < GATHER {
            match changes.recv_timeout(QUIET) {
              Ok(()) => {}
              Err(RecvTimeoutError::Timeout) => break,
              Err(RecvTimeoutError::Disconnected) => return,
            }
          }
          let path = seen.clone();
          post.send(move |app| app.folder_changed(id, &path));
        }
      });
      Some(watcher)
    };
    self.work(begin, move |app, watcher| {
      // Another folder may have been opened meanwhile; then this one is simply dropped.
      if let Some(own) = app.find(id).filter(|own| Path::new(own.page.here()) == path) {
        own.page.watched = watcher.is_some();
        own.page.watching = watcher.map(|_watcher| Watching { path, _watcher });
      }
    });
  }

  fn folder_changed(&mut self, id: u64, path: &Path) {
    // A name being typed is not disturbed; finishing it reads the folder anyway.
    if self.find(id).is_some_and(|own| Path::new(own.page.here()) == path && own.page.view.rename.is_none()) {
      self.reload(id, Vec::new());
    }
  }

  // ---- Pictures

  pub fn make_thumbs(&mut self, id: u64) {
    loop {
      let Some(own) = self.find(id).filter(|own| own.page.thumbs_running < THUMBS_AT_ONCE && !own.page.view.wishes.is_empty()) else { return };
      let (entry, edge) = own.page.view.wishes.remove(0);
      own.page.thumbs_running += 1;
      let key = thumb_key(&entry);
      // Until it is there, and if it cannot be read, the icon stands for it.
      own.page.view.await_thumb(&key, edge);
      self.work(move || thumbs::thumbnail(Path::new(&entry.path), edge), move |app, picture| {
        let Some(own) = app.edit(id) else { return };
        own.page.thumbs_running -= 1;
        if let Some(picture) = picture {
          let texture = own.pane.ctx().load_texture(&key, color_image(&picture), TextureOptions::LINEAR);
          let solid = picture.pixels().all(|pixel| pixel.0[3] == 255);
          own.page.view.put_thumb(key, Image { texture, made: edge, solid });
        }
      });
    }
  }

  /// The picture behind the window, no larger than the window needs.
  pub fn dress(&mut self, id: u64) {
    let name = self.shared.settings.wallpaper.clone();
    let path = self.dir.join(&name);
    let Some(own) = self.edit(id) else { return };
    let size = own.pane.win.inner_size();
    // In steps, so that resizing does not read it anew all the time.
    let step = |side: u32| side.next_multiple_of(320).max(320);
    let wanted = if name.is_empty() { Default::default() } else { (name, (step(size.width), step(size.height))) };
    if own.wall == wanted {
      return;
    }
    own.wall = wanted.clone();
    if wanted.0.is_empty() {
      own.page.wallpaper = None;
      return;
    }
    let (width, height) = wanted.1;
    let read = move || {
      let picture = thumbs::load(&path)?;
      let part = (width as f32 / picture.width() as f32).max(height as f32 / picture.height() as f32);
      let picture = if part < 1.0 { picture.thumbnail((picture.width() as f32 * part).ceil() as u32, (picture.height() as f32 * part).ceil() as u32) } else { picture };
      Some(color_image(&picture.into_rgba8()))
    };
    self.work(read, move |app, picture| {
      if let Some(own) = app.edit(id).filter(|own| own.wall == wanted) {
        own.page.wallpaper = picture.map(|picture| own.pane.ctx().load_texture("wallpaper", picture, TextureOptions::LINEAR));
      }
    });
  }

  // ---- Order and search

  fn sort_by(&mut self, id: u64, key: &str) {
    let folders_first = self.shared.settings.folders_first;
    let Some(own) = self.edit(id) else { return };
    let page = &mut own.page;
    let turned = |now: Option<(&str, bool)>| match now {
      Some((sort, descending)) if sort == key => !descending,
      _ => matches!(key, "size" | "modified"),
    };
    if page.search.is_active() {
      if key != "folder" {
        let descending = turned(page.search.order.as_ref().map(|(sort, down)| (sort.as_str(), *down)));
        page.search.order = Some((key.to_string(), descending));
        page.view.set(page.search.sorted(folders_first), true, true);
      }
      return;
    }
    page.slot.descending = turned(Some((&page.slot.sort, page.slot.descending)));
    page.slot.sort = key.to_string();
    self.save_soon();
    self.reload(id, Vec::new());
  }

  fn start_search(&mut self, id: u64, now: bool) {
    let Some(own) = self.edit(id) else { return };
    let page = &mut own.page;
    if page.query.trim().is_empty() {
      return self.end_search(id, false, true);
    }
    if !page.search.is_active() {
      page.search.order = None;
    }
    page.search.set(&page.query, now);
  }

  pub fn begin_search(&mut self, id: u64) {
    let hidden = self.shared.settings.show_hidden;
    let post = self.post.clone();
    let Some(own) = self.edit(id) else { return };
    let page = &mut own.page;
    let (search, cancel) = page.search.begin();
    let folder = (!page.slot.everywhere).then(|| PathBuf::from(page.here()));
    let query = page.search.query.clone();
    self.indexing.search(folder, query, hidden, cancel, move |part| post.send(move |app| app.found(id, search, part)));
  }

  fn found(&mut self, id: u64, search: u64, part: Part) {
    let folders_first = self.shared.settings.folders_first;
    let Some(own) = self.edit(id).filter(|own| own.page.search.id == search) else { return };
    let page = &mut own.page;
    let (list, first) = page.search.receive(part, folders_first);
    if let Some(list) = list {
      if !page.view.located && page.aside.is_empty() {
        page.aside = std::mem::take(&mut page.view.entries);
      }
      page.view.set(list, !first, true);
    }
    page.note = if page.search.shown() > 0 { "" } else { t(if page.search.is_busy() { "loading" } else { "noHits" }) }.to_string();
  }

  /// `quiet` when something else is about to be shown anyway.
  fn end_search(&mut self, id: u64, quiet: bool, keep_text: bool) {
    let Some(own) = self.edit(id) else { return };
    let page = &mut own.page;
    if !keep_text {
      page.query.clear();
    }
    let was = page.search.is_active();
    page.search.stop();
    let aside = std::mem::take(&mut page.aside);
    if !was || quiet {
      return;
    }
    if page.view.located {
      page.note = if aside.is_empty() && page.folder.is_some() { t("emptyFolder").to_string() } else { String::new() };
      page.view.set(aside, false, false);
    }
    self.reload(id, Vec::new());
  }

  // ---- Changing files

  fn remember(&mut self, step: Step) {
    self.indexing.volumes.touch(step.paths());
    self.history.push(step);
    self.history_changed();
  }

  fn history_changed(&mut self) {
    (self.shared.can_undo, self.shared.can_redo) = (self.history.can_undo(), self.history.can_redo());
    self.redraw_all();
  }

  /// Runs file work beside everything else, with a bar in the window that can stop it.
  fn job(&mut self, id: u64, title: &str, work: impl FnOnce(&Progress) -> Report + Send + 'static, then: impl FnOnce(&mut App, Report) + Send + 'static) {
    let job = Job::new(self.next(), id, title.to_string());
    let (number, progress) = (job.id, job.progress.clone());
    self.shared.jobs.push(job);
    self.edit(id);
    self.work(move || work(&progress), move |app, report| {
      app.shared.jobs.retain(|job| job.id != number);
      app.edit(id);
      then(app, report);
    });
  }

  /// Shows the folder as it is now, with the new things selected.
  fn after_change(&mut self, id: u64, paths: Vec<String>) {
    if self.find(id).is_some_and(|own| own.page.search.is_active() && own.page.search.is_still()) {
      self.start_search(id, true);
    }
    let select = paths.clone();
    self.load(id, true, select, move |app, _| {
      if let Some(own) = app.edit(id).filter(|own| own.page.search.is_active()) {
        own.page.view.reveal(&paths);
      }
    });
    self.look_at_drives();
  }

  fn report(&mut self, id: u64, report: &Report, word: &str) {
    if !report.finished.is_empty() {
      self.toast(id, fill(word, &[("n", &count(report.finished.len()))]));
    } else if report.cancelled {
      self.toast(id, t("cancelled").to_string());
    }
    if !report.errors.is_empty() {
      let title = fill("someFailed", &[("n", &count(report.errors.len()))]);
      self.ask(id, Kind::Message { title, lines: report.errors.iter().take(MOST_LINES).map(error_text).collect() }, |_, _| {});
    }
  }

  fn transfer(&mut self, id: u64, kind: Transfer, sources: Vec<PathBuf>, dest: String, then: impl FnOnce(&mut App, &Report) + Send + 'static) {
    if sources.is_empty() {
      return;
    }
    let (list, into) = (sources.clone(), PathBuf::from(&dest));
    self.work(move || ops::conflicts(kind, &list, &into), move |app, names| {
      if names.is_empty() {
        return app.transfer_now(id, kind, sources, dest, Conflict::KeepBoth, then);
      }
      app.ask(id, Kind::Conflict { names, dest: dest.clone() }, move |app, reply| {
        if let Reply::Conflict(conflict) = reply {
          app.transfer_now(id, kind, sources, dest, conflict, then);
        }
      });
    });
  }

  fn transfer_now(&mut self, id: u64, kind: Transfer, sources: Vec<PathBuf>, dest: String, conflict: Conflict, then: impl FnOnce(&mut App, &Report) + Send + 'static) {
    let moving = kind == Transfer::Move;
    let into = PathBuf::from(dest);
    self.job(id, t(if moving { "moving" } else { "copying" }), move |progress| ops::transfer(kind, &sources, &into, conflict, progress), move |app, mut report| {
      app.remember(if moving { Step::Moved(std::mem::take(&mut report.moved)) } else { Step::Created(std::mem::take(&mut report.created)) });
      app.report(id, &report, if moving { "moved" } else { "copied" });
      then(app, &report);
      app.after_change(id, texts_of(&report.finished));
    });
  }

  fn remove(&mut self, id: u64, paths: Vec<String>, permanent: bool) {
    if paths.is_empty() {
      return;
    }
    let list = paths_of(&paths);
    self.work(move || permanent || list.iter().all(|path| places::has_trash(path)), move |app, trash| {
      let no_trash = !trash;
      let for_good = permanent || no_trash;
      if !for_good && !app.shared.settings.confirm_trash {
        return app.remove_now(id, paths_of(&paths), false);
      }
      let key = match (for_good, paths.len() > 1) {
        (true, true) => "askDeleteMany",
        (true, false) => "askDelete",
        (false, true) => "askTrashMany",
        (false, false) => "askTrash",
      };
      let question = fill(key, &[("name", &name_of(&paths[0])), ("n", &count(paths.len()))]);
      let text = if no_trash { format!("{} {question}", t("noTrashHere")) } else { question };
      app.ask(id, Kind::Confirm { text, yes: if for_good { "deleteButton" } else { "trashButton" }, danger: for_good }, move |app, reply| {
        if reply == Reply::Yes {
          app.remove_now(id, paths_of(&paths), for_good);
        }
      });
    });
  }

  fn remove_now(&mut self, id: u64, paths: Vec<PathBuf>, for_good: bool) {
    let since = undo::now();
    self.job(id, t("deleting"), move |progress| if for_good { ops::delete(&paths, progress) } else { ops::trash(&paths, progress) }, move |app, report| {
      if for_good {
        app.indexing.volumes.touch(report.finished.iter().map(PathBuf::as_path));
      } else {
        app.remember(Step::Trashed(report.finished.clone(), since));
      }
      app.report(id, &report, if for_good { "deleted" } else { "trashed" });
      app.after_change(id, Vec::new());
    });
  }

  fn create(&mut self, id: u64, dir: String, folder: bool) {
    let name = t(if folder { "newFolderName" } else { "newFileName" }).to_string();
    let into = PathBuf::from(&dir);
    self.attempt(id, move || ops::create(&into, &name, folder), move |app, made| {
      app.remember(Step::Created(vec![made.clone()]));
      let Some(own) = app.find(id).filter(|own| own.page.here() == dir) else { return };
      if own.page.search.is_active() {
        app.end_search(id, true, false);
      }
      let made = listing::text(&made);
      app.load(id, true, vec![made.clone()], move |app, _| {
        if let Some(own) = app.edit(id) {
          own.page.view.start_rename(&made);
        }
      });
    });
  }

  fn step_back(&mut self, id: u64, redo: bool) {
    let step = self.history.take(redo);
    self.history_changed();
    let Some(step) = step else { return };
    let touched = step.clone();
    let (sender, back) = channel();
    let work = move |progress: &Progress| {
      let (report, step) = undo::revert(step, progress);
      let _ = sender.send(step);
      report
    };
    self.job(id, t(if redo { "redoing" } else { "undoing" }), work, move |app, report| {
      if let Ok(step) = back.recv() {
        app.history.put(!redo, step);
      }
      app.history_changed();
      app.indexing.volumes.touch(touched.paths());
      app.report(id, &report, if redo { "redone" } else { "undone" });
      app.after_change(id, texts_of(&report.finished));
    });
  }

  // ---- Clipboard

  /// Asked for whenever it may have changed: here, or while another program was used.
  pub fn check_clipboard(&mut self) {
    self.look_at_clipboard(|_| {});
  }

  fn look_at_clipboard(&mut self, then: impl FnOnce(&mut App) + Send + 'static) {
    let clipboard = self.clipboard.clone();
    self.work(move || !clipboard.take().is_empty(), move |app, held| {
      if std::mem::replace(&mut app.shared.can_paste, held) != held {
        app.redraw_all();
      }
      then(app);
    });
  }

  fn clip(&mut self, id: u64, paths: Vec<String>, cut: bool) {
    if paths.is_empty() {
      return;
    }
    let (clipboard, list) = (self.clipboard.clone(), paths_of(&paths));
    self.attempt(id, move || clipboard.put(&list), move |app, ()| {
      app.toast(id, fill("onClipboard", &[("n", &count(paths.len()))]));
      app.shared.cut = if cut { paths.into_iter().collect() } else { Default::default() };
      app.redraw_all();
      app.check_clipboard();
    });
  }

  fn paste(&mut self, id: u64, dest: String) {
    let clipboard = self.clipboard.clone();
    self.work(move || clipboard.take(), move |app, paths| {
      if paths.is_empty() {
        return app.toast(id, t("nothingToPaste").to_string());
      }
      let texts = texts_of(&paths);
      let cut = texts.len() == app.shared.cut.len() && texts.iter().all(|path| app.shared.cut.contains(path));
      app.transfer(id, if cut { Transfer::Move } else { Transfer::Copy }, paths, dest, move |app, report| {
        if cut && !report.finished.is_empty() {
          // After a cut has been pasted there is nothing left to move.
          app.shared.cut.clear();
          let clipboard = app.clipboard.clone();
          app.work(move || clipboard.clear(), |app, ()| app.check_clipboard());
        }
      });
    });
  }

  fn copy_path(&mut self, id: u64, paths: Vec<String>) {
    let text = paths.join(if cfg!(windows) { "\r\n" } else { "\n" });
    let clipboard = self.clipboard.clone();
    self.attempt(id, move || clipboard.put_text(&text), move |app, ()| {
      app.toast(id, t("pathCopied").to_string());
      app.check_clipboard();
    });
  }

  // ---- Commands

  fn change(&mut self, patch: serde_json::Value) {
    self.set_settings(self.shared.settings.clone().with(&patch), true);
  }

  /// `about` is what a menu on a tab, a place or the empty area was for.
  pub fn run(&mut self, id: u64, command: &str, about: Option<String>) {
    let Some(own) = self.edit(id) else { return };
    let here = own.page.here().to_string();
    let target = about.clone().unwrap_or_else(|| own.page.target());
    let paths = about.clone().map_or_else(|| own.page.view.chosen_paths(), |path| vec![path]);
    let first = paths.first().cloned();
    let or_here = |paths: Vec<String>| if paths.is_empty() { vec![here.clone()] } else { paths };
    match command {
      "open" => match about {
        Some(path) => self.go(id, path, Vec::new()),
        None => self.open(id),
      },
      "openTab" => match about {
        Some(path) => self.open_tab(id, Some(path), true),
        None => {
          let folders: Vec<String> = own.page.view.chosen().filter(|entry| entry.dir).map(|entry| entry.path.clone()).collect();
          folders.into_iter().for_each(|path| self.open_tab(id, Some(path), true));
        }
      },
      "openWindow" | "newWindow" => {
        if !self.new_window((command == "openWindow").then_some(target)) {
          self.toast(id, t("tooManyWindows").to_string());
        }
      }
      "openWith" | "reveal" => {
        let act = if command == "reveal" { system::reveal } else { system::open_with };
        if let Some(path) = first {
          self.attempt(id, move || act(Path::new(&path)), |_, ()| {});
        }
      }
      "terminal" => self.attempt(id, move || system::terminal(Path::new(&target)), |_, ()| {}),
      "goTo" => {
        if let Some(path) = first {
          self.go(id, folder_of(&path), paths);
        }
      }
      "cut" | "copy" => self.clip(id, paths, command == "cut"),
      "paste" => self.paste(id, target),
      "rename" => {
        if let Some(path) = first.filter(|_| paths.len() == 1) {
          own.page.view.start_rename(&path);
        }
      }
      "remove" | "removeForGood" => self.remove(id, paths, command == "removeForGood"),
      "copyPath" => self.copy_path(id, or_here(paths)),
      "favorite" | "addFavorite" | "dropFavorite" => {
        let mut favorites = self.shared.settings.favorites.clone();
        let known = favorites.iter().position(|own| *own == target);
        match known {
          Some(at) if command != "addFavorite" => drop(favorites.remove(at)),
          None if command != "dropFavorite" => favorites.push(target),
          _ => return,
        }
        self.change(json!({ "favorites": favorites }));
      }
      "properties" => {
        let facts = Facts { paths: or_here(paths), details: None, sum: None, cancel: Default::default() };
        self.ask(id, Kind::Properties(facts), |_, _| {});
      }
      "newFolder" | "newFile" => self.create(id, about.unwrap_or(here), command == "newFolder"),
      "selectAll" => own.page.view.select_all(),
      "showHidden" => self.change(json!({ "showHidden": !self.shared.settings.show_hidden })),
      "refresh" => self.refresh(id),
      "undo" | "redo" => self.step_back(id, command == "redo"),
      "showExtensions" => self.change(json!({ "showExtensions": !self.shared.settings.show_extensions })),
      "compact" => self.change(json!({ "compact": !self.shared.settings.compact })),
      "checkboxes" => self.change(json!({ "checkboxes": !self.shared.settings.checkboxes })),
      "sidebar" => {
        own.page.slot.sidebar = !own.page.slot.sidebar;
        self.save_soon();
      }
      "newTab" => self.open_tab(id, None, true),
      "closeTab" => {
        let at = own.page.active;
        self.close_tab(id, at);
      }
      "nextTab" | "lastTab" => {
        let (many, at) = (own.page.tabs.len(), own.page.active);
        self.show_tab(id, (at + if command == "nextTab" { 1 } else { many - 1 }) % many);
      }
      "search" => own.page.focus_search(),
      "address" => own.page.edit_address(),
      "escape" => {
        if own.page.search.is_active() {
          self.end_search(id, false, false);
        } else {
          own.page.view.clear();
        }
      }
      "settings" => {
        // It may have been switched in the system's own settings.
        self.shared.settings.start_at_login = autostart::is_on(self.isolated);
        self.ask(id, Kind::settings(self.shared.settings.clone()), |_, _| {});
      }
      _ if command.starts_with("view") => {
        if let Some((_, mode, percent, _)) = LOOKS.iter().find(|(look, _, _, _)| *look == command) {
          own.page.view.show(*mode, *percent);
          self.keep(id);
        }
      }
      "about" => self.ask(id, Kind::About, |_, _| {}),
      "hideWindows" => self.close_window(id),
      "exit" => self.quit(),
      _ => {}
    }
  }

  fn open(&mut self, id: u64) {
    let Some(own) = self.find(id) else { return };
    let chosen: Vec<(String, bool)> = own.page.view.chosen().take(MOST_OPENED).map(|entry| (entry.path.clone(), entry.dir)).collect();
    if let [(path, true)] = chosen.as_slice() {
      return self.go(id, path.clone(), Vec::new());
    }
    // Several folders open as tabs behind the one in front.
    for (path, dir) in chosen {
      if dir {
        self.open_tab(id, Some(path), false);
      } else {
        self.attempt(id, move || system::open(Path::new(&path)), |_, ()| {});
      }
    }
  }

  // ---- Menus

  fn menu_about(&mut self, id: u64, about: About, pos: Pos2) {
    let anchor = self.anchor(id, pos);
    let Some(own) = self.find(id) else { return };
    let many = own.page.tabs.len() > 1;
    let (own_look, sidebar) = (own.page.view.mode.look(own.page.view.percent), own.page.slot.sidebar);
    match about {
      About::View => {
        let settings = &self.shared.settings;
        let looks = menus::Looks {
          now: own_look,
          compact: settings.compact,
          checkboxes: settings.checkboxes,
          sidebar,
          extensions: settings.show_extensions,
          hidden: settings.show_hidden,
        };
        self.choose(menus::for_view(looks), anchor, move |app, picked| app.run(id, picked, None));
      }
      About::Program => self.choose(menus::for_program(), anchor, move |app, picked| app.run(id, picked, None)),
      About::Tab(at) => {
        let path = own.page.tabs[at].path.clone();
        self.choose(menus::for_tab(many), anchor, move |app, picked| if picked == "closeTab" { app.close_tab(id, at) } else { app.run(id, picked, Some(path)) });
      }
      About::Place { path, drive } => {
        let favorite = self.shared.is_favorite(&path);
        self.choose(menus::for_place(favorite, drive), anchor, move |app, picked| app.run(id, picked, Some(path)));
      }
    }
  }

  fn file_menu(&mut self, id: u64, on_item: bool, pos: Pos2) {
    let anchor = self.anchor(id, pos);
    self.look_at_clipboard(move |app| {
      let shared = &app.shared;
      let Some(own) = app.explorers.iter().find(|own| own.id == id) else { return };
      let page = &own.page;
      let searching = page.search.is_active();
      let here = page.here().to_string();
      if on_item {
        let Some(first) = page.view.chosen().next() else { return };
        let menu = menus::for_items(menus::Chosen { count: page.view.selected.len(), folder: first.dir, favorite: shared.is_favorite(&first.path), searching, can_paste: shared.can_paste });
        return app.choose(menu, anchor, move |app, picked| app.run(id, picked, None));
      }
      let space = menus::Space {
        can_paste: shared.can_paste && !searching,
        can_undo: shared.can_undo,
        can_redo: shared.can_redo,
        show_hidden: shared.settings.show_hidden,
        favorite: shared.is_favorite(&here),
        empty: page.view.is_empty(),
        look: page.view.mode.look(page.view.percent),
      };
      app.choose(menus::for_folder(space), anchor, move |app, picked| app.run(id, picked, Some(here)));
    });
  }

  // ---- Dragging

  fn drop_inside(&mut self, id: u64, pos: Pos2, paths: Vec<String>, mods: Modifiers) {
    let Some(dest) = self.edit(id).and_then(|own| own.page.target_at(pos)) else { return };
    if paths.contains(&dest) {
      return;
    }
    let (list, into) = (paths_of(&paths), PathBuf::from(&dest));
    // Move on one disk, copy across, unless told otherwise.
    self.work(move || !mods.command && (mods.shift || list.iter().all(|path| places::same_disk(path, &into))), move |app, moving| {
      if moving && paths.iter().all(|path| folder_of(path) == dest) {
        return;
      }
      app.transfer(id, if moving { Transfer::Move } else { Transfer::Copy }, paths_of(&paths), dest, |_, _| {});
    });
  }

  /// What was dropped here from other programs.
  pub fn files_from_outside(&mut self) {
    let ids: Vec<u64> = self.explorers.iter().filter(|own| !own.incoming.is_empty()).map(|own| own.id).collect();
    for id in ids {
      let unseen = self.unseen;
      let Some(own) = self.edit(id) else { continue };
      own.hovering = false;
      let paths = std::mem::take(&mut own.incoming);
      let hover = own.page.hover.take();
      let pos = if unseen { hover } else { own.pointer() };
      let here = (!own.page.search.is_active()).then(|| own.page.here().to_string());
      let target = pos.map_or(here, |pos| own.page.target_at(pos));
      let Some(dest) = target else { continue };
      let anchor: Anchor = self.anchor(id, pos.unwrap_or(Pos2::new(120.0, 120.0)));
      self.choose(menus::for_drop(), anchor, move |app, picked| {
        let kind = match picked {
          "copyHere" => Transfer::Copy,
          "moveHere" => Transfer::Move,
          _ => return,
        };
        app.transfer(id, kind, paths, dest, |_, _| {});
      });
    }
  }

  /// Hands what is being dragged over to the system once it leaves the window.
  #[cfg(any(windows, target_os = "macos"))]
  fn drag_out(&mut self, id: u64, paths: Vec<String>) {
    let (unseen, post) = (self.unseen, self.post.clone());
    let Some(own) = self.edit(id).filter(|_| !unseen) else { return };
    let image = drag::Image::Raw(include_bytes!("../assets/drag.png").to_vec());
    let ended = move |_, _| post.send(move |app| app.reload(id, Vec::new()));
    if let Err(error) = drag::start_drag(&*own.pane.win, drag::DragItem::Files(paths_of(&paths)), image, ended, drag::Options::default()) {
      eprintln!("MyFileExplorer: drag: {error}");
    }
    own.pane.pointer_taken();
  }

  #[cfg(not(any(windows, target_os = "macos")))]
  fn drag_out(&mut self, _id: u64, _paths: Vec<String>) {}

  // ---- Dialogs

  fn draft(&mut self, dialog: u64) -> Option<&mut Draft> {
    let own = self.dialog(dialog)?;
    own.pane.dirty = true;
    match &mut own.state.kind {
      Kind::Settings(draft) => Some(draft),
      _ => None,
    }
  }

  fn facts(&mut self, dialog: u64) -> Option<&mut Facts> {
    let own = self.dialog(dialog)?;
    own.pane.dirty = true;
    match &mut own.state.kind {
      Kind::Properties(facts) => Some(facts),
      _ => None,
    }
  }

  pub fn want(&mut self, dialog: u64, want: Want) {
    match want {
      Want::Answer(reply) => {
        if let Some(facts) = self.facts(dialog) {
          facts.cancel.store(true, Relaxed);
        }
        if self.draft(dialog).is_none() {
          return self.answer(dialog, reply);
        }
        if reply == Reply::Yes {
          return self.save_draft(dialog);
        }
        if let Some(before) = self.draft(dialog).map(|draft| draft.before.clone()) {
          self.set_settings(only_look(&before, &self.shared.settings), false);
        }
        self.answer(dialog, reply);
      }
      Want::Move => {
        let unseen = self.unseen;
        if let Some(own) = self.dialog(dialog).filter(|_| !unseen) {
          let _ = own.pane.win.drag_window();
          own.pane.pointer_taken();
        }
      }
      Want::Preview => {
        if let Some(now) = self.draft(dialog).map(|draft| draft.now.clone()) {
          self.set_settings(only_look(&now, &self.shared.settings), false);
        }
      }
      Want::Save => self.save_draft(dialog),
      Want::Defaults => {
        if let Some(draft) = self.draft(dialog) {
          let now = &draft.now;
          draft.now = Settings { favorites: now.favorites.clone(), start_folder: now.start_folder.clone(), language: now.language.clone(), start_at_login: now.start_at_login, ..Settings::default() };
        }
        self.want(dialog, Want::Preview);
      }
      Want::PickFolder => {
        let Some(start) = self.draft(dialog).map(|draft| draft.now.start_folder.clone()) else { return };
        let mut picker = self.picker(dialog);
        if !start.is_empty() {
          picker = picker.set_directory(start);
        }
        self.work(move || picker.pick_folder(), move |app, picked| {
          if let (Some(draft), Some(path)) = (app.draft(dialog), picked) {
            draft.now.start_folder = listing::text(&path);
          }
        });
      }
      Want::PickWallpaper => {
        let picker = self.picker(dialog).add_filter("Images", &["png", "jpg", "jpeg", "gif", "webp", "bmp"]);
        let dir = self.dir.clone();
        self.work(move || picker.pick_file().map(|path| take_wallpaper(&path, &dir)), move |app, picked| {
          let Some(draft) = app.draft(dialog) else { return };
          match picked {
            Some(Ok(name)) => {
              draft.now.wallpaper = name;
              app.want(dialog, Want::Preview);
            }
            Some(Err(error)) => draft.trouble = error_text(&error),
            None => {}
          }
        });
      }
      Want::Rebuild => self.indexing.rebuild(),
      Want::OpenConfig => {
        let (dir, id) = (self.dir.clone(), self.active().unwrap_or(0));
        self.attempt(id, move || system::open(&dir), |_, ()| {});
      }
    }
  }

  fn picker(&mut self, dialog: u64) -> rfd::FileDialog {
    let picker = rfd::FileDialog::new();
    match self.dialog(dialog) {
      Some(own) => picker.set_parent(&*own.pane.win),
      None => picker,
    }
  }

  fn save_draft(&mut self, dialog: u64) {
    let favorites = self.shared.settings.favorites.clone();
    let isolated = self.isolated;
    let Some(draft) = self.draft(dialog) else { return };
    let now = Settings { favorites, ..draft.now.clone() };
    let (login, before) = (now.start_at_login, draft.before.start_at_login);
    let finish = move |app: &mut App, result: Result<(), String>| match result {
      Ok(()) => {
        app.set_settings(now, true);
        app.answer(dialog, Reply::Yes);
      }
      Err(error) => {
        if let Some(draft) = app.draft(dialog) {
          draft.trouble = error;
        }
      }
    };
    if login == before {
      return finish(self, Ok(()));
    }
    self.work(move || autostart::set(isolated, login), finish);
  }

  /// Fills the properties window in: what is known at once, and what has to be added up.
  pub fn look_up(&mut self, dialog: u64) {
    let Some((paths, cancel)) = self.facts(dialog).map(|facts| (paths_of(&facts.paths), facts.cancel.clone())) else { return };
    if let [path] = paths.as_slice() {
      let path = path.clone();
      self.work(move || details(&path), move |app, result| {
        if let Some(facts) = app.facts(dialog) {
          facts.details = Some(result.map(Box::new).map_err(|error| (error_text(&error), error.code == "root")));
        }
      });
    }
    let sum = move || {
      paths.iter().fold((0, 0, 0), |sum, path| {
        let one = ops::measure(path, &cancel);
        (sum.0 + one.bytes, sum.1 + one.files, sum.2 + one.folders)
      })
    };
    self.work(sum, move |app, sum| {
      if let Some(facts) = app.facts(dialog) {
        facts.sum = Some(sum);
      }
    });
  }
}

fn color_image(picture: &image::RgbaImage) -> ColorImage {
  ColorImage::from_rgba_unmultiplied([picture.width() as usize, picture.height() as usize], picture.as_raw())
}

/// Copies the chosen picture, reduced to screen size, into the settings folder.
fn take_wallpaper(path: &Path, dir: &Path) -> Result<String, FileError> {
  let picture = thumbs::load(path).ok_or_else(|| fail("badPicture", path))?;
  let picture = if picture.width().max(picture.height()) > 2560 { picture.thumbnail(2560, 2560) } else { picture };
  let (bytes, ext) = thumbs::encode(&picture);
  let name = format!("wallpaper-{}.{ext}", listing::millis(std::time::SystemTime::now()));
  std::fs::write(dir.join(&name), bytes).map_err(|e| from_io(&e, dir))?;
  Ok(name)
}

fn details(path: &Path) -> Result<Details, FileError> {
  let own = path.symlink_metadata().map_err(|e| from_io(&e, path))?;
  let target = std::fs::read_link(path).ok().map(|target| listing::text(&target));
  let time = |t: std::io::Result<std::time::SystemTime>| t.map_or(0, listing::millis);
  let (created, accessed, read_only) = (time(own.created()), time(own.accessed()), own.permissions().readonly());
  #[cfg(unix)]
  let mode = Some(format!("{:03o}", std::os::unix::fs::PermissionsExt::mode(&own.permissions()) & 0o777));
  #[cfg(not(unix))]
  let mode = None;
  let entry = listing::read_entry(path, Some(own)).ok_or_else(|| fail("root", path))?;
  Ok(Details { entry, created, accessed, read_only, target, mode })
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn shortcuts_tell_their_modifiers_apart() {
    let of = |key, mods| match shortcut(key, mods) {
      Some(Act::Run(id)) => id,
      Some(Act::Travel(-1)) => "back",
      Some(Act::Up) => "up",
      _ => "",
    };
    let both = Modifiers::COMMAND | Modifiers::SHIFT;
    assert_eq!([of(Key::N, Modifiers::COMMAND), of(Key::N, both), of(Key::N, Modifiers::NONE)], ["newWindow", "newFolder", ""]);
    assert_eq!([of(Key::Delete, Modifiers::NONE), of(Key::Delete, Modifiers::SHIFT)], ["remove", "removeForGood"]);
    assert_eq!([of(Key::Enter, Modifiers::NONE), of(Key::Enter, Modifiers::COMMAND), of(Key::Enter, Modifiers::ALT)], ["open", "openTab", "properties"]);
    assert_eq!([of(Key::Backspace, Modifiers::NONE), of(Key::ArrowLeft, Modifiers::ALT)], ["up", "back"]);
  }
}
