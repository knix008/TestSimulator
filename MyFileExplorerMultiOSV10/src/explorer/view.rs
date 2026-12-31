//! The file area: only what is in sight is drawn, laid out in one of several ways, with selection,
//! renaming in place, and dragging. It knows nothing about tabs or commands.

use super::layout::{icon_side, name_width, Grid, Mode, Shape, LEAST, MOST};
use super::{Act, Drop, Shared};
use crate::files::listing::Entry;
use crate::format::{count, date, folder_of, size, stem};
use crate::kit::{rect, Kit, Pic, Press, Side, WHOLE};
use crate::look::fade;
use crate::menus::check_box;
use crate::words::{fill, t};
use egui::{Color32, CursorIcon, Event, Id, Key, Modifiers, MouseWheelUnit, PointerButton, Pos2, Rect, Sense, Stroke, TextureHandle, Vec2, WidgetInfo};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

const DRAG_START: f32 = 5.0;
const HEAD: f32 = 26.0;
/// Between the edge of the area and the items; the scroll bar has its own place at the right.
const PAD: f32 = 6.0;
const BAR: f32 = 10.0;
const TYPING: Duration = Duration::from_millis(900);
/// Bytes of pictures kept beyond those in sight, and how many names of pictures.
const THUMB_ROOM: usize = 16 << 20;
const THUMBS_KNOWN: usize = 2000;
/// Pictures are made in these sizes, so that a small change of the icons makes no new ones.
const THUMB_SIZES: [u32; 7] = [64, 96, 128, 192, 256, 384, 512];
/// A turn of the wheel over a touch pad, in points, that counts as one step.
const NOTCH: f32 = 40.0;

#[derive(Default)]
enum Hold {
  #[default]
  None,
  Item {
    at: usize,
    from: Pos2,
    held: bool,
    plain: bool,
    moving: bool,
  },
  /// A rectangle drawn over empty space selects what it touches. `spot` scrolls along.
  Band { spot: (f64, f64), from: Pos2, before: HashSet<String>, moving: bool },
}

pub struct Rename {
  pub path: String,
  text: String,
  dir: bool,
  fresh: bool,
}

/// A picture's own image and the size it was made for; none while it is being made, or when
/// it cannot be. `edge` is the size asked for last.
struct Thumb {
  edge: u32,
  image: Option<Image>,
}

pub struct View {
  pub entries: Vec<Entry>,
  /// Found all over the place, so that each needs its folder shown.
  pub located: bool,
  pub mode: Mode,
  /// The size of icons, in percent.
  pub percent: u32,
  pub selected: HashSet<String>,
  pub focus: Option<usize>,
  anchor: Option<usize>,
  scroll: f64,
  measure: Grid,
  shape: Shape,
  /// The item that stays where it is while the layout changes, and the scrolling it led to.
  keeper: Option<(usize, f64)>,
  /// The widest name.
  longest: f32,
  notch: f32,
  /// Where the items are, without the headings and the scroll bar.
  area: Rect2,
  typed: Option<(String, Instant)>,
  hold: Hold,
  pub rename: Option<Rename>,
  /// Where the name is being typed.
  rename_at: Rect2,
  thumbs: HashMap<String, Thumb>,
  /// Pictures in sight that have no image yet, or too small a one, and the pixels it needs.
  pub wishes: Vec<(Entry, u32)>,
}

impl Default for View {
  fn default() -> Self {
    View {
      entries: Vec::new(),
      located: false,
      mode: Mode::Details,
      percent: 100,
      selected: HashSet::new(),
      focus: None,
      anchor: None,
      scroll: 0.0,
      measure: Grid::default(),
      shape: Shape::default(),
      keeper: None,
      longest: 0.0,
      notch: 0.0,
      area: Rect2::default(),
      typed: None,
      hold: Hold::None,
      rename: None,
      rename_at: Rect2::default(),
      thumbs: HashMap::new(),
      wishes: Vec::new(),
    }
  }
}

pub struct Image {
  pub texture: TextureHandle,
  /// The size it was made for, in pixels.
  pub made: u32,
  /// Nothing shows through it.
  pub solid: bool,
}

/// A rectangle that starts out empty.
#[derive(Clone, Copy)]
struct Rect2(Rect);

impl Default for Rect2 {
  fn default() -> Self {
    Rect2(Rect::ZERO)
  }
}

pub fn thumb_key(entry: &Entry) -> String {
  format!("{}|{}", entry.path, entry.modified)
}

#[derive(Clone, Copy, PartialEq)]
pub enum Column {
  Name,
  Folder,
  Modified,
  Kind,
  Size,
}

impl Column {
  pub fn key(self) -> &'static str {
    match self {
      Column::Name => "name",
      Column::Folder => "folder",
      Column::Modified => "modified",
      Column::Kind => "kind",
      Column::Size => "size",
    }
  }
}

/// Which columns there is room for, and where: (column, left, width).
pub fn columns(area: f32, located: bool, font: f32) -> Vec<(Column, f32, f32)> {
  use Column::*;
  let part = (font / 13.0).max(1.0);
  let (dates, kinds, sizes) = (128.0 * part, 146.0 * part, 82.0 * part);
  let wide: &[(Column, f32)] = match (located, area / part) {
    (_, w) if w <= 340.0 => &[(Name, 0.0), (Size, sizes)],
    (false, w) if w <= 560.0 => &[(Name, 0.0), (Modified, dates), (Size, sizes)],
    (true, w) if w <= 560.0 => &[(Name, 0.0), (Folder, 0.0), (Size, sizes)],
    (false, _) => &[(Name, 0.0), (Modified, dates), (Kind, kinds), (Size, sizes)],
    (true, _) => &[(Name, 0.0), (Folder, 0.0), (Modified, dates), (Size, sizes)],
  };
  let rest = (area - PAD * 2.0 - BAR - wide.iter().map(|(_, w)| w).sum::<f32>()).max(0.0);
  let folder = wide.iter().any(|(column, _)| *column == Folder);
  let mut x = 0.0;
  let place = |(column, width): &(Column, f32)| {
    let width = match column {
      Name if folder => rest / 1.9,
      Name => rest,
      Folder => rest * 0.9 / 1.9,
      _ => *width,
    };
    let left = x;
    x += width;
    (*column, left, width)
  };
  wide.iter().map(place).collect()
}

pub fn kind_text(entry: &Entry) -> String {
  let kind = t(&format!("kind-{}", entry.kind)).to_string();
  if entry.ext.is_empty() || entry.kind == "folder" { kind } else { format!("{} · {kind}", entry.ext.to_uppercase()) }
}

impl View {
  // ---- What is shown

  /// `keep` leaves the scroll position and whatever is still there selected.
  pub fn set(&mut self, entries: Vec<Entry>, keep: bool, located: bool) {
    let focused = self.focus.and_then(|at| self.entries.get(at)).map(|entry| entry.path.clone());
    self.longest = entries.iter().map(|entry| name_width(&entry.name)).fold(0.0, f32::max);
    self.entries = entries;
    self.located = located;
    self.keeper = None;
    if keep {
      if !self.selected.is_empty() {
        let there: HashSet<&str> = self.entries.iter().map(|entry| entry.path.as_str()).collect();
        self.selected.retain(|path| there.contains(path.as_str()));
      }
      let last = self.entries.len().checked_sub(1);
      self.focus = focused.and_then(|path| self.find(&path)).or(self.focus.and_then(|at| Some(at.min(last?))));
      self.anchor = self.focus;
    } else {
      self.selected.clear();
      (self.focus, self.anchor) = (None, None);
      self.scroll = 0.0;
      self.hold = Hold::None;
    }
  }

  fn find(&self, path: &str) -> Option<usize> {
    self.entries.iter().position(|entry| entry.path == path)
  }

  pub fn chosen(&self) -> impl Iterator<Item = &Entry> {
    self.entries.iter().filter(|entry| self.selected.contains(&entry.path))
  }

  pub fn chosen_paths(&self) -> Vec<String> {
    if self.selected.is_empty() {
      return Vec::new();
    }
    self.chosen().map(|entry| entry.path.clone()).collect()
  }

  pub fn clear(&mut self) {
    self.selected.clear();
  }

  pub fn select_all(&mut self) {
    self.selected = self.entries.iter().map(|entry| entry.path.clone()).collect();
  }

  pub fn pick(&mut self, at: usize, toggle: bool, range: bool) {
    let Some(entry) = self.entries.get(at) else { return };
    match self.anchor.filter(|_| range) {
      Some(anchor) => {
        if !toggle {
          self.selected.clear();
        }
        let (from, to) = (at.min(anchor), at.max(anchor).min(self.entries.len() - 1));
        self.selected.extend(self.entries[from..=to].iter().map(|entry| entry.path.clone()));
      }
      None => {
        if !toggle {
          self.selected.clear();
        }
        if !(toggle && self.selected.remove(&entry.path)) {
          self.selected.insert(entry.path.clone());
        }
        self.anchor = Some(at);
      }
    }
    self.focus = Some(at);
  }

  /// Selects these and brings the first into sight. False when none is here.
  pub fn reveal(&mut self, paths: &[String]) -> bool {
    let wanted: HashSet<&str> = paths.iter().map(String::as_str).collect();
    let found: Vec<usize> = (0..self.entries.len()).filter(|at| wanted.contains(self.entries[*at].path.as_str())).collect();
    let Some(first) = found.first().copied() else { return false };
    self.selected = found.iter().map(|at| self.entries[*at].path.clone()).collect();
    (self.focus, self.anchor) = (Some(first), Some(first));
    self.scroll_to(first);
    true
  }

  fn scroll_to(&mut self, at: usize) {
    let (step, sight) = (self.measure.step(), self.sight());
    if step <= 0.0 {
      return;
    }
    let start = (at / self.measure.per.max(1)) as f64 * step;
    if start < self.scroll {
      self.scroll = start;
    } else if start + step > self.scroll + sight {
      self.scroll = (start + step - sight).min(start);
    }
  }

  /// How much of the lines is seen at once.
  fn sight(&self) -> f64 {
    let size = self.area.0.size();
    if self.measure.across { (size.x - PAD) as f64 } else { size.y as f64 }
  }

  /// Another way of showing the same.
  pub fn show(&mut self, mode: Mode, percent: Option<u32>) {
    self.mode = mode;
    self.percent = percent.unwrap_or(self.percent).clamp(LEAST, MOST);
  }

  pub fn start_rename(&mut self, path: &str) {
    let Some(at) = self.find(path) else { return };
    self.scroll_to(at);
    let entry = &self.entries[at];
    self.rename = Some(Rename { path: entry.path.clone(), text: entry.name.clone(), dir: entry.dir, fresh: true });
  }

  pub fn is_dragging(&self) -> bool {
    matches!(self.hold, Hold::Item { moving: true, .. })
  }

  /// Something else took the pointer.
  pub fn let_go(&mut self) {
    self.hold = Hold::None;
  }

  /// From here on an image of this size is on its way; an earlier one stands in for it.
  pub fn await_thumb(&mut self, key: &str, edge: u32) {
    match self.thumbs.get_mut(key) {
      Some(own) => own.edge = edge,
      None => drop(self.thumbs.insert(key.to_string(), Thumb { edge, image: None })),
    }
  }

  pub fn put_thumb(&mut self, key: String, image: Image) {
    let edge = image.made;
    match self.thumbs.get_mut(&key) {
      // A larger one was asked for meanwhile, and is there already.
      Some(own) if own.edge > edge && own.image.is_some() => {}
      Some(own) => own.image = Some(image),
      None => drop(self.thumbs.insert(key, Thumb { edge, image: Some(image) })),
    }
  }

  // ---- Keyboard

  /// Moving about with the keyboard. True when the key was used.
  pub fn key(&mut self, key: Key, mods: Modifiers) -> bool {
    let Some(last) = self.entries.len().checked_sub(1).filter(|_| !mods.alt) else { return false };
    let per = self.measure.per.max(1) as i64;
    let page = ((self.sight() / self.measure.step().max(1.0)) as i64 - if self.measure.across { 0 } else { 1 }).max(1) * per;
    let (down, right) = if self.measure.across { (1, per) } else { (per, 1) };
    let sideways = !matches!(self.mode, Mode::Details | Mode::Content);
    let step = match key {
      Key::ArrowDown => down,
      Key::ArrowUp => -down,
      Key::PageDown => page,
      Key::PageUp => -page,
      Key::Home => i64::MIN / 4,
      Key::End => i64::MAX / 4,
      Key::ArrowRight if sideways => right,
      Key::ArrowLeft if sideways => -right,
      _ => return false,
    };
    let next = self.focus.map_or(if step == i64::MAX / 4 { last } else { 0 }, |at| (at as i64 + step).clamp(0, last as i64) as usize);
    if mods.command && !mods.shift {
      self.focus = Some(next);
    } else {
      self.pick(next, false, mods.shift);
    }
    self.scroll_to(next);
    true
  }

  /// Letters go to the next name that starts with them; a space alone selects.
  pub fn letters(&mut self, text: &str) {
    let earlier = self.typed.take().filter(|(_, at)| at.elapsed() < TYPING).map(|(text, _)| text);
    if let (" ", None, Some(focus)) = (text, &earlier, self.focus) {
      return self.pick(focus, true, false);
    }
    let text = earlier.unwrap_or_default() + &text.to_lowercase();
    let first = text.chars().next();
    // One letter pressed again and again steps through the names that start with it.
    let repeated = text.chars().all(|c| Some(c) == first);
    let wanted: String = if repeated { first.into_iter().collect() } else { text.clone() };
    self.typed = Some((text, Instant::now()));
    let start = self.focus.map_or(0, |at| if repeated { at + 1 } else { at });
    let count = self.entries.len();
    let hit = (0..count).map(|step| (start + step) % count).find(|at| self.entries[*at].name.to_lowercase().starts_with(&wanted));
    if let Some(at) = hit {
      self.pick(at, false, false);
      self.scroll_to(at);
    }
  }

  // ---- Drawing

  pub fn draw(&mut self, kit: &mut Kit, area: Rect, shared: &Shared, order: Option<(&str, bool)>, note: &str, drops: &mut Vec<Drop>, acts: &mut Vec<Act>) {
    let font = kit.look.font;
    let places = columns(area.width(), self.located, font);
    self.head(kit, area, &places, order, acts);
    let whole = Rect::from_min_max(Pos2::new(area.min.x, area.min.y + HEAD), area.max);
    let inner = Rect::from_min_max(Pos2::new(area.min.x + PAD, whole.min.y), Pos2::new(area.max.x - BAR - PAD, whole.max.y));
    let shape = Shape { mode: self.mode, percent: self.percent, font, compact: shared.settings.compact, checks: shared.settings.checkboxes, longest: self.longest };
    let room = if self.mode == Mode::List { Vec2::new(area.width() - PAD, whole.height() - BAR) } else { inner.size() };
    let grid = shape.grid(room);
    self.lay_out(shape, grid, if grid.across { room.x } else { room.y } as f64);
    let clip = if grid.across { Rect::from_min_max(whole.min, Pos2::new(area.max.x, whole.max.y - BAR)) } else { Rect::from_min_max(whole.min, Pos2::new(area.max.x - BAR, whole.max.y)) };
    self.area = Rect2(clip);
    let response = kit.ui.interact(clip, Id::unique("files"), Sense::CLICK | Sense::DRAG);
    kit.note("files", clip, self.mode.key());
    let length = grid.length(self.entries.len()) + if grid.across { PAD as f64 } else { 0.0 };
    kit.scroll("files", whole, length, grid.across, &mut self.scroll);
    self.pointer(kit, &response, shared, acts);

    let from = (self.scroll / grid.step()) as usize * grid.per;
    let to = (((self.scroll + self.sight()) / grid.step()).ceil() as usize * grid.per).min(self.entries.len());
    let hover = kit.ui.input(|i| i.pointer.hover_pos()).filter(|_| response.hovered() && matches!(self.hold, Hold::None)).and_then(|pos| self.at(pos));
    self.wishes.clear();
    let mut renamed = false;
    kit.clip(clip, |kit| {
      for at in from..to {
        let place = self.place(at);
        let entry = &self.entries[at];
        renamed |= self.rename.as_ref().is_some_and(|rename| rename.path == entry.path);
        if self.selected.contains(&entry.path) {
          kit.fill(place, 7.0, fade(kit.look.accent, 0.26));
        } else if hover == Some(at) {
          kit.fill(place, 7.0, kit.look.surface);
        }
        if self.focus == Some(at) && kit.ui.memory(|m| m.focused()).is_none() {
          kit.frame(place, 7.0, 1.0, fade(kit.look.accent, 0.8));
        }
        if entry.dir {
          drops.push(Drop { at: place.intersect(clip), path: entry.path.clone() });
        }
        let faint = entry.hidden || shared.cut.contains(&entry.path);
        let mut inner = place;
        inner.min.x += shape.gutter();
        let cut = match self.mode {
          Mode::Icons => self.icon(kit, at, place, faint, shared, acts),
          Mode::Small | Mode::List => self.short(kit, at, inner, faint, shared, acts),
          Mode::Details => self.row(kit, at, place, &places, faint, shared, acts),
          Mode::Tiles => self.tile(kit, at, inner, faint, shared, acts),
          Mode::Content => self.content(kit, at, inner, faint, shared, acts),
        };
        let chosen = self.selected.contains(&self.entries[at].path);
        if shape.checks && (chosen || hover == Some(at)) {
          let mark = self.check_at(place);
          check_box(kit, mark, chosen);
          kit.note(format!("check:{}", self.entries[at].name), mark, "").on = chosen;
        }
        let entry = &self.entries[at];
        let node = kit.note(format!("row:{}", entry.name), place, entry.path.clone());
        (node.on, node.off, node.cut) = (self.selected.contains(&entry.path), faint, cut);
        if kit.read_out {
          let (chosen, name) = (node_on(kit), entry.name.clone());
          kit.ui.interact(place, Id::unique(("row", at)), Sense::hover()).widget_info(|| WidgetInfo::selected(egui::accesskit::Role::ListBoxOption, true, chosen, &name));
        }
      }
      if let Hold::Band { spot, moving: true, .. } = &self.hold {
        if let Some(pos) = kit.ui.input(|i| i.pointer.latest_pos()) {
          let mark = Rect::from_two_pos(self.seen_at(*spot), pos.clamp(clip.min, clip.max));
          kit.fill(mark, 3.0, fade(kit.look.accent, 0.18));
          kit.frame(mark, 3.0, 1.0, kit.look.accent);
        }
      }
    });
    if !renamed {
      self.finish_rename(true, acts);
    }
    self.forget_thumbs(from.min(to), to);
    if !note.is_empty() {
      let width = area.width() - 40.0;
      let galley = kit.layout(note, kit.font(font, kit.look.muted), width, 0, Side::Middle);
      kit.note("note", area, note);
      kit.ui.painter().galley(Pos2::new(area.center().x, area.min.y + area.height() * 0.4), galley, kit.look.muted);
    }
  }

  fn head(&mut self, kit: &mut Kit, area: Rect, places: &[(Column, f32, f32)], order: Option<(&str, bool)>, acts: &mut Vec<Act>) {
    for (column, left, width) in places {
      let key = column.key();
      let place = rect(area.min.x + PAD + left, area.min.y + 2.0, *width, 22.0);
      let sorted = order.filter(|(sort, _)| *sort == key);
      let response = kit.press(&format!("head:{key}"), place, t(key), Press { on: Some(sorted.is_some()), ..Press::default() });
      if response.hovered() {
        kit.fill(place, 6.0, kit.look.surface);
      }
      let font = kit.font(12.0, if response.hovered() { kit.look.text } else { kit.look.muted });
      let words = place.shrink2(Vec2::new(8.0, 0.0));
      let arrow = if sorted.is_some() { 14.0 } else { 0.0 };
      let wide = kit.width(t(key), font).min(words.width() - arrow);
      let start = if *column == Column::Size { words.max.x - wide - arrow } else { words.min.x };
      kit.text(rect(start, place.min.y, wide.max(0.0), 22.0), Side::Left, t(key), font);
      if let Some((_, descending)) = sorted {
        kit.tinted(if descending { "sortDown" } else { "sortUp" }, rect(start + wide + 2.0, place.min.y + 5.0, 12.0, 12.0), font.color);
      }
      if response.clicked() {
        acts.push(Act::Sort(key));
      }
    }
  }

  /// Takes a new layout up. What was in sight stays in sight, above all the item in use.
  fn lay_out(&mut self, shape: Shape, grid: Grid, sight: f64) {
    let (step, per) = (self.measure.step(), self.measure.per);
    if self.shape != shape && step > 0.0 {
      let end = self.scroll + self.sight();
      let start_of = |at: usize| (at / per) as f64 * step;
      let used = self.focus.filter(|at| start_of(*at) < end - 1.0 && start_of(*at) + step > self.scroll + 1.0);
      if self.scroll > 0.0 {
        let kept = self.keeper.filter(|(_, scroll)| *scroll == self.scroll).map(|(at, _)| at);
        let at = kept.or(used).unwrap_or((self.scroll / step).ceil() as usize * per);
        let length = grid.length(self.entries.len()) + if grid.across { PAD as f64 } else { 0.0 };
        self.scroll = ((at / grid.per) as f64 * grid.step()).min((length - sight).max(0.0));
        self.keeper = Some((at, self.scroll));
      }
      if let Some(at) = used {
        let start = (at / grid.per) as f64 * grid.step();
        self.scroll = self.scroll.clamp((start + grid.step() - sight).clamp(0.0, start), start);
        self.keeper = Some((self.keeper.map_or(at, |(at, _)| at), self.scroll));
      }
    }
    (self.shape, self.measure) = (shape, grid);
  }

  /// Where a point of the whole content is on screen.
  fn seen_at(&self, (x, y): (f64, f64)) -> Pos2 {
    let (x, y) = if self.measure.across { (x - self.scroll, y) } else { (x, y - self.scroll) };
    Pos2::new(self.area.0.min.x + PAD + x as f32, self.area.0.min.y + y as f32)
  }

  /// The point of the whole content that is seen here.
  fn spot_at(&self, pos: Pos2) -> (f64, f64) {
    let (x, y) = ((pos.x - self.area.0.min.x - PAD) as f64, (pos.y - self.area.0.min.y) as f64);
    if self.measure.across { (x + self.scroll, y) } else { (x, y + self.scroll) }
  }

  fn place(&self, at: usize) -> Rect {
    Rect::from_min_size(self.seen_at(self.measure.spot(at)), Vec2::new(self.measure.width, self.measure.height))
  }

  fn at(&self, pos: Pos2) -> Option<usize> {
    if !self.area.0.contains(pos) {
      return None;
    }
    let (x, y) = self.spot_at(pos);
    self.measure.at(x, y).filter(|at| *at < self.entries.len())
  }

  fn check_at(&self, place: Rect) -> Rect {
    if self.mode == Mode::Icons { rect(place.min.x + 5.0, place.min.y + 5.0, 16.0, 16.0) } else { rect(place.min.x + 5.0, place.center().y - 8.0, 16.0, 16.0) }
  }

  /// The item whose check box is here.
  fn check_under(&self, pos: Pos2) -> Option<usize> {
    self.at(pos).filter(|at| self.shape.checks && self.check_at(self.place(*at)).expand(4.0).contains(pos))
  }

  /// Images beyond what is in sight are kept only as far as there is room for them.
  fn forget_thumbs(&mut self, from: usize, to: usize) {
    let bytes: usize = self.thumbs.values().filter_map(|own| own.image.as_ref()).map(|image| image.texture.resolution().iter().product::<usize>() * 4).sum();
    if bytes > THUMB_ROOM || self.thumbs.len() > THUMBS_KNOWN {
      let seen: HashSet<String> = self.entries[from..to].iter().map(thumb_key).collect();
      self.thumbs.retain(|key, _| seen.contains(key));
    }
  }

  fn label(entry: &Entry, shared: &Shared) -> String {
    if shared.settings.show_extensions { entry.name.clone() } else { stem(&entry.name, entry.dir).to_string() }
  }

  /// The name on one line, or the box to change it in. True when it did not fit.
  fn name(&mut self, kit: &mut Kit, at: usize, line: Rect, strong: bool, faint: bool, shared: &Shared, acts: &mut Vec<Act>) -> bool {
    let look = kit.look;
    let entry = &self.entries[at];
    if self.rename.as_ref().is_some_and(|rename| rename.path == entry.path) {
      let half = (look.font / 2.0 + 5.5).max(12.0);
      self.rename_box(kit, Rect::from_min_max(Pos2::new(line.min.x - 6.0, line.center().y - half), Pos2::new(line.max.x + 6.0, line.center().y + half)), acts);
      return false;
    }
    let color = fade(look.text, if faint { 0.5 } else { 1.0 });
    let cut = kit.text(line, Side::Left, &Self::label(entry, shared), if strong { kit.strong(look.font, color) } else { kit.font(look.font, color) });
    if cut && kit.ui.rect_contains_pointer(line) {
      hint(kit, at, line, &entry.name);
    }
    cut
  }

  /// The image of a picture, or the icon for its kind.
  fn picture(&mut self, kit: &mut Kit, at: usize, frame: Rect, faint: bool) {
    let entry = &self.entries[at];
    if entry.kind == "image" {
      let scale = kit.ui.ctx().pixels_per_point();
      let needed = (frame.width() * scale).round() as u32;
      let edge = THUMB_SIZES.into_iter().find(|size| *size >= needed).unwrap_or(THUMB_SIZES[THUMB_SIZES.len() - 1]);
      let own = self.thumbs.get(&thumb_key(entry));
      if own.is_none_or(|own| own.edge < edge) {
        self.wishes.push((entry.clone(), edge));
      }
      if let Some(image) = own.and_then(|own| own.image.as_ref()) {
        let size = image.texture.resolution_vec2();
        // A picture smaller than it could be is not blown up. Any other has a sharper one coming.
        let whole = if size.max_elem() + 1.0 < image.made as f32 { 1.0 / scale } else { f32::INFINITY };
        let at = Rect::from_center_size(frame.center(), size * (frame.width() / size.x).min(frame.height() / size.y).min(whole));
        if image.solid && frame.width() >= 40.0 {
          let shadow = egui::Shadow { offset: [0, 2], blur: 6, spread: 0, color: Color32::from_black_alpha(72) };
          kit.shape(shadow.as_shape(at, 5.0));
        }
        let alpha = if faint { 0.5 } else { 1.0 };
        kit.shape(egui::epaint::RectShape::filled(at, 5.0, fade(Color32::WHITE, alpha)).with_texture(image.texture.id(), WHOLE));
        return;
      }
    }
    icon_of(kit, entry, frame, faint);
  }

  fn row(&mut self, kit: &mut Kit, at: usize, place: Rect, places: &[(Column, f32, f32)], faint: bool, shared: &Shared, acts: &mut Vec<Act>) -> bool {
    let muted = kit.font(kit.look.font, kit.look.muted);
    let gutter = self.shape.gutter();
    let mut cut = false;
    for (column, left, width) in places {
      let mut cell = rect(place.min.x + left, place.min.y, *width, place.height()).shrink2(Vec2::new(8.0, 0.0));
      let entry = &self.entries[at];
      match column {
        Column::Name => {
          cell.min.x += gutter;
          icon_of(kit, entry, rect(cell.min.x, cell.center().y - 9.0, 18.0, 18.0), faint);
          cut = self.name(kit, at, Rect::from_min_max(Pos2::new(cell.min.x + 26.0, cell.min.y), cell.max), false, faint, shared, acts);
        }
        Column::Folder => {
          let folder = folder_of(&entry.path);
          if kit.text(cell, Side::Left, &folder, muted) && kit.ui.rect_contains_pointer(cell) {
            hint(kit, at, cell, &folder);
          }
        }
        Column::Modified => drop(kit.text(cell, Side::Left, &date(entry.modified), muted)),
        Column::Kind => drop(kit.text(cell, Side::Left, &kind_text(entry), muted)),
        Column::Size if !entry.dir => drop(kit.text(cell, Side::Right, &size(entry.size), muted)),
        Column::Size => {}
      }
    }
    cut
  }

  /// A small icon and the name.
  fn short(&mut self, kit: &mut Kit, at: usize, place: Rect, faint: bool, shared: &Shared, acts: &mut Vec<Act>) -> bool {
    let cell = place.shrink2(Vec2::new(8.0, 0.0));
    icon_of(kit, &self.entries[at], rect(cell.min.x, cell.center().y - 9.0, 18.0, 18.0), faint);
    self.name(kit, at, Rect::from_min_max(Pos2::new(cell.min.x + 26.0, cell.min.y), cell.max), false, faint, shared, acts)
  }

  /// A picture with the name, the kind and the size beside it.
  fn tile(&mut self, kit: &mut Kit, at: usize, place: Rect, faint: bool, shared: &Shared, acts: &mut Vec<Act>) -> bool {
    let font = kit.look.font;
    self.picture(kit, at, rect(place.min.x + 8.0, place.center().y - 24.0, 48.0, 48.0), faint);
    let entry = &self.entries[at];
    let mut below = vec![if self.located { folder_of(&entry.path) } else { kind_text(entry) }];
    if !entry.dir {
      below.push(size(entry.size));
    }
    let line = (font * 1.4).round();
    let (left, right) = (place.min.x + 66.0, place.max.x - 8.0);
    let mut y = place.center().y - line * (below.len() + 1) as f32 / 2.0;
    let first = rect(left, y, right - left, line);
    for text in below {
      y += line;
      kit.text(rect(left, y, right - left, line), Side::Left, &text, kit.font(font - 1.0, kit.look.muted));
    }
    self.name(kit, at, first, false, faint, shared, acts)
  }

  /// A full line: the name over its kind, and at the right when it was changed over its size.
  fn content(&mut self, kit: &mut Kit, at: usize, place: Rect, faint: bool, shared: &Shared, acts: &mut Vec<Act>) -> bool {
    let font = kit.look.font;
    let part = (font / 13.0).max(1.0);
    let muted = kit.font(font - 1.0, kit.look.muted);
    kit.line(rect(place.min.x + 8.0, place.max.y - 1.0, place.width() - 16.0, 1.0));
    self.picture(kit, at, rect(place.min.x + 8.0, place.center().y - 17.0, 34.0, 34.0), faint);
    let entry = &self.entries[at];
    let line = (font * 1.4).round();
    let (upper, lower) = (place.center().y - line, place.center().y);
    let (left, mut right) = (place.min.x + 52.0, place.max.x - 8.0);
    if place.width() > 380.0 * part {
      let facts = [(upper, "modified", date(entry.modified)), (lower, "size", if entry.dir { String::new() } else { size(entry.size) })];
      let wide = 190.0 * part;
      for (y, word, text) in facts.into_iter().filter(|(_, _, text)| !text.is_empty()) {
        kit.text(rect(right - wide, y, wide, line), Side::Left, &format!("{}: {text}", t(word)), muted);
      }
      right -= wide + 12.0;
    }
    let below = if self.located { folder_of(&entry.path) } else { kind_text(entry) };
    kit.text(rect(left, lower, right - left, line), Side::Left, &below, muted);
    self.name(kit, at, rect(left, upper, right - left, line), true, faint, shared, acts)
  }

  /// A picture as large as chosen, with the name on up to two lines below.
  fn icon(&mut self, kit: &mut Kit, at: usize, place: Rect, faint: bool, shared: &Shared, acts: &mut Vec<Act>) -> bool {
    let top = place.min.y + if self.shape.compact { 4.0 } else { 8.0 };
    let side = icon_side(self.percent);
    // A window can be narrower than the largest icons.
    let drawn = side.min(place.width() - 8.0);
    self.picture(kit, at, Rect::from_center_size(Pos2::new(place.center().x, top + side / 2.0), Vec2::splat(drawn)), faint);
    let entry = &self.entries[at];
    let top = top + side + 4.0;
    let width = place.width() - 12.0;
    if self.rename.as_ref().is_some_and(|rename| rename.path == entry.path) {
      self.rename_box(kit, rect(place.min.x + 4.0, top - 1.0, place.width() - 8.0, (kit.look.font + 11.0).max(24.0)), acts);
      return false;
    }
    let text = Self::label(entry, shared);
    let color = fade(kit.look.text, if faint { 0.5 } else { 1.0 });
    let mut job = egui::text::LayoutJob::simple(text, egui::FontId::proportional(kit.look.font), color, width);
    job.wrap = egui::text::TextWrapping { max_width: width, max_rows: 2, break_anywhere: false, overflow_character: Some('…') };
    job.halign = egui::Align::Center;
    let galley = kit.ui.painter().layout_job(job);
    let cut = galley.elided;
    kit.ui.painter().galley(Pos2::new(place.center().x, top), galley, color);
    if cut && kit.ui.rect_contains_pointer(place) {
      hint(kit, at, place, &entry.name);
    }
    cut
  }

  fn rename_box(&mut self, kit: &mut Kit, at: Rect, acts: &mut Vec<Act>) {
    self.rename_at = Rect2(at);
    let Some(rename) = &mut self.rename else { return };
    kit.fill(at, 5.0, kit.look.solid[1]);
    kit.frame(at, 5.0, 1.0, kit.look.accent);
    let part = stem(&rename.text, rename.dir).chars().count();
    let focus = std::mem::take(&mut rename.fresh).then_some((0, part));
    let typed = kit.field("rename", at.shrink2(Vec2::new(6.0, 1.0)), &mut rename.text, "", kit.font(kit.look.font, kit.look.text), focus);
    if typed.escape {
      self.finish_rename(false, acts);
    } else if typed.enter || typed.left {
      self.finish_rename(true, acts);
    }
  }

  fn finish_rename(&mut self, save: bool, acts: &mut Vec<Act>) {
    let Some(rename) = self.rename.take() else { return };
    let name = crate::format::name_of(&rename.path);
    if save && !rename.text.trim().is_empty() && rename.text != name {
      acts.push(Act::Rename(rename.path, rename.text));
    }
  }

  // ---- Pointer

  fn pointer(&mut self, kit: &mut Kit, response: &egui::Response, shared: &Shared, acts: &mut Vec<Act>) {
    let (events, screen) = kit.ui.input(|i| (i.events.clone(), i.content_rect()));
    let over = response.hovered() || response.is_pointer_button_down_on();
    for event in events {
      match event {
        Event::PointerButton { pos, button: PointerButton::Primary, pressed: true, modifiers } if over && self.area.0.contains(pos) => {
          if self.rename.as_ref().is_none_or(|_| !kit.ui.memory(|m| m.has_focus(Id::unique("rename")))) || !(self.rename.is_some() && self.rename_at.0.contains(pos)) {
            self.press(pos, modifiers);
          }
        }
        Event::PointerButton { pos, button: PointerButton::Primary, pressed: false, modifiers } => self.release(pos, modifiers, shared, acts),
        Event::PointerButton { pos, button: PointerButton::Secondary, pressed: false, .. } if over && self.area.0.contains(pos) => {
          let at = self.at(pos);
          match at {
            Some(at) if !self.selected.contains(&self.entries[at].path) => self.pick(at, false, false),
            Some(_) => {}
            None => self.clear(),
          }
          acts.push(Act::FileMenu { on_item: at.is_some(), pos });
        }
        Event::MouseWheel { unit, delta, modifiers, .. } if over && modifiers.command => self.wheel(delta.y / if unit == MouseWheelUnit::Point { NOTCH } else { 1.0 }, acts),
        Event::PointerMoved(pos) => self.moved(pos, screen, acts),
        Event::WindowFocused(false) => self.hold = Hold::None,
        _ => {}
      }
    }
    if response.double_clicked() && !shared.settings.single_click && !kit.ui.input(|i| i.modifiers.command || i.modifiers.shift) {
      if response.interact_pointer_pos().filter(|pos| self.check_under(*pos).is_none()).and_then(|pos| self.at(pos)).is_some() {
        acts.push(Act::Run("open"));
      }
    }
    if let Hold::Band { moving: true, .. } = self.hold {
      if let Some(pos) = kit.ui.input(|i| i.pointer.latest_pos()) {
        let area = self.area.0;
        let (now, start, end) = if self.measure.across { (pos.x, area.min.x, area.max.x) } else { (pos.y, area.min.y, area.max.y) };
        let edge = if now > end - 12.0 { 12.0 } else if now < start + 12.0 { -12.0 } else { 0.0 };
        if edge != 0.0 {
          let most = self.measure.length(self.entries.len()) - self.sight();
          self.scroll = (self.scroll + edge).clamp(0.0, most.max(0.0));
          kit.ui.ctx().request_repaint_after(Duration::from_millis(16));
        }
        self.band(pos);
      }
    }
    if self.is_dragging() {
      kit.ui.set_cursor_icon(CursorIcon::Grabbing);
    }
  }

  /// With Ctrl held, the wheel makes icons larger or smaller, and goes on to the other ways.
  fn wheel(&mut self, turned: f32, acts: &mut Vec<Act>) {
    self.notch += turned;
    while self.notch.abs() >= 0.99 {
      let larger = self.notch > 0.0;
      self.notch -= self.notch.signum();
      let (mode, percent) = self.mode.zoomed(self.percent, larger);
      self.show(mode, Some(percent));
      acts.push(Act::Keep);
    }
  }

  fn press(&mut self, pos: Pos2, mods: Modifiers) {
    if let Some(at) = self.check_under(pos) {
      return self.pick(at, true, false);
    }
    let toggle = mods.command;
    let Some(at) = self.at(pos) else {
      let before = if toggle { self.selected.clone() } else { HashSet::new() };
      if !toggle {
        self.clear();
      }
      self.hold = Hold::Band { spot: self.spot_at(pos), from: pos, before, moving: false };
      return;
    };
    let held = self.selected.contains(&self.entries[at].path);
    // Pressing one of several chosen items may be the start of dragging them all.
    if !held || toggle || mods.shift {
      self.pick(at, toggle, mods.shift);
    }
    self.hold = Hold::Item { at, from: pos, held, plain: !toggle && !mods.shift, moving: false };
  }

  fn moved(&mut self, pos: Pos2, screen: Rect, acts: &mut Vec<Act>) {
    match &mut self.hold {
      Hold::None => {}
      Hold::Item { from, moving, .. } => {
        if !*moving && from.distance(pos) < DRAG_START {
          return;
        }
        if self.selected.is_empty() {
          self.hold = Hold::None;
          return;
        }
        *moving = true;
        // Beyond the window only the system can carry files.
        if !screen.contains(pos) && cfg!(any(windows, target_os = "macos")) {
          self.hold = Hold::None;
          acts.push(Act::DragOut(self.chosen_paths()));
        }
      }
      Hold::Band { from, moving, .. } => *moving |= from.distance(pos) >= DRAG_START,
    }
  }

  fn release(&mut self, pos: Pos2, mods: Modifiers, shared: &Shared, acts: &mut Vec<Act>) {
    if let Hold::Item { at, held, plain, moving, .. } = std::mem::take(&mut self.hold) {
      if moving {
        acts.push(Act::DropInside { pos, paths: self.chosen_paths(), mods });
      } else if plain {
        if held {
          self.pick(at, false, false);
        }
        if shared.settings.single_click {
          acts.push(Act::Run("open"));
        }
      }
    }
  }

  fn band(&mut self, pos: Pos2) {
    let Hold::Band { spot, before, .. } = &self.hold else { return };
    let now = self.spot_at(pos.clamp(self.area.0.min, self.area.0.max));
    let touched = self.measure.touched(*spot, now);
    let mut selected = before.clone();
    selected.extend(touched.into_iter().filter_map(|at| self.entries.get(at)).map(|entry| entry.path.clone()));
    self.selected = selected;
  }

  /// What is carried, beside the pointer.
  pub fn ghost(&self, kit: &mut Kit, screen: Rect) {
    let Some(pos) = kit.ui.input(|i| i.pointer.latest_pos()).filter(|_| self.is_dragging()) else { return };
    let Some(first) = self.chosen().next() else { return };
    let many = self.selected.len();
    let words = if many > 1 { fill("dragging", &[("n", &count(many))]) } else { first.name.clone() };
    let font = kit.font(13.0, kit.look.text);
    let width = (kit.width(&words, font) + 42.0).min(240.0);
    let x = (pos.x + 14.0).min(screen.max.x - width - 4.0);
    let y = (pos.y + 12.0).min(screen.max.y - 34.0);
    let at = rect(x, y, width, 30.0);
    kit.fill(at, 8.0, kit.look.solid[1]);
    kit.frame(at, 8.0, 1.0, kit.look.accent);
    kit.pic(Pic::Color(first.kind), rect(x + 7.0, y + 6.0, 18.0, 18.0), 1.0);
    kit.text(rect(x + 31.0, y, width - 41.0, 30.0), Side::Left, &words, font);
  }
}

fn node_on(kit: &Kit) -> bool {
  kit.nodes.last().is_some_and(|node| node.on)
}

fn hint(kit: &Kit, at: usize, place: Rect, text: &str) {
  kit.ui.interact(place, Id::unique(("hint", at, place.min.x as i32)), Sense::hover()).on_hover_text(text);
}

fn icon_of(kit: &mut Kit, entry: &Entry, at: Rect, faint: bool) {
  kit.pic(Pic::Color(entry.kind), at, if faint { 0.5 } else { 1.0 });
  if entry.link && entry.kind != "shortcut" {
    let part = (at.width() * 0.22 / 12.0).clamp(1.0, 2.6);
    let side = 12.0 * part;
    let mark = rect(at.max.x - side + 5.0, at.max.y - side + 5.0, side, side);
    kit.fill(mark, 3.0 * part, kit.look.solid[1]);
    let point = |x: f32, y: f32| mark.min + Vec2::new(x, y) * part;
    let stroke = Stroke::new(1.3 * part, kit.look.accent);
    kit.shape(egui::Shape::line(vec![point(3.5, 8.5), point(8.5, 3.5)], stroke));
    kit.shape(egui::Shape::line(vec![point(4.8, 3.5), point(8.5, 3.5), point(8.5, 7.2)], stroke));
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn shown(area: f32, located: bool) -> Vec<&'static str> {
    columns(area, located, 13.0).iter().map(|(column, _, _)| column.key()).collect()
  }

  #[test]
  fn columns_give_way_as_the_window_narrows() {
    assert_eq!(shown(700.0, false), ["name", "modified", "kind", "size"]);
    assert_eq!(shown(500.0, false), ["name", "modified", "size"]);
    assert_eq!(shown(300.0, false), ["name", "size"]);
    assert_eq!(shown(700.0, true), ["name", "folder", "modified", "size"]);
    assert_eq!(shown(500.0, true), ["name", "folder", "size"]);
    let last = columns(700.0, true, 13.0).pop().unwrap();
    assert!((last.1 + last.2 - 678.0).abs() < 0.1, "they fill the width up to the scroll bar");
  }

  #[test]
  fn selecting_works_as_everywhere() {
    let dir = tempfile::tempdir().unwrap();
    for name in ["a1", "a2", "b1", "c1"] {
      std::fs::write(dir.path().join(name), "").unwrap();
    }
    let list = || crate::files::listing::list(dir.path(), &Default::default()).unwrap().entries;
    let mut view = View::default();
    let names = |view: &View| view.chosen().map(|entry| entry.name.clone()).collect::<Vec<_>>().join(" ");
    view.set(list(), false, false);
    view.pick(1, false, false);
    view.pick(3, false, true);
    assert_eq!(names(&view), "a2 b1 c1");
    view.pick(2, true, false);
    assert_eq!(names(&view), "a2 c1");
    view.letters("a");
    assert_eq!(names(&view), "a1", "from the one after the last pressed, round to the top");
    view.letters("a");
    assert_eq!(names(&view), "a2", "the same letter steps on");
    view.typed = None;
    view.letters("c");
    std::fs::remove_file(dir.path().join("a1")).unwrap();
    view.set(list(), true, false);
    assert_eq!((names(&view).as_str(), view.focus), ("c1", Some(2)), "kept over a refresh");
    view.key(Key::Home, Modifiers::NONE);
    assert_eq!(names(&view), "a2");
    assert!(!view.reveal(&["nowhere".into()]));
  }
}
