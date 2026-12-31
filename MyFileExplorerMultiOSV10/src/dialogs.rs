//! Every dialog: settings, about, properties, and the questions the explorer asks. Each is
//! laid out from top to bottom and then says how high it became.

use crate::explorer::Shared;
use crate::files::listing::Entry;
use crate::files::ops::Conflict;
use crate::format::{count, date, folder_of, name_of, size};
use crate::kit::{rect, Kit, Pic, Press, Side};
use crate::look::{fade, hex, CUSTOM};
use crate::menus::{check_box, corner};
use crate::settings::Settings;
use crate::themes::THEMES;
use crate::words::{fill, t};
use egui::{Color32, Id, Key, Pos2, Rect, Sense, Vec2};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

pub const RADIUS: f32 = 16.0;
const HEAD: f32 = 42.0;
const FOOT: f32 = 50.0;
const PAD: f32 = 16.0;
const MOST_LINES: usize = 100;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Reply {
  Cancel,
  Yes,
  Conflict(Conflict),
}

pub struct Details {
  pub entry: Entry,
  pub created: u64,
  pub accessed: u64,
  pub read_only: bool,
  pub target: Option<String>,
  pub mode: Option<String>,
}

/// How far looking the properties up has come.
pub struct Facts {
  pub paths: Vec<String>,
  /// None while it is being read; an error's words, and whether it is a whole drive.
  pub details: Option<Result<Box<Details>, (String, bool)>>,
  /// Bytes, files and folders.
  pub sum: Option<(u64, u64, u64)>,
  pub cancel: Arc<AtomicBool>,
}

pub struct Draft {
  pub before: Settings,
  pub now: Settings,
  page: &'static str,
  pub trouble: String,
}

pub enum Kind {
  Settings(Box<Draft>),
  About,
  Properties(Facts),
  Confirm { text: String, yes: &'static str, danger: bool },
  Conflict { names: Vec<String>, dest: String },
  Message { title: String, lines: Vec<String> },
}

pub enum Want {
  Answer(Reply),
  Move,
  /// The look of the draft on every window, for now.
  Preview,
  Save,
  Defaults,
  PickFolder,
  PickWallpaper,
  Rebuild,
  OpenConfig,
}

impl Kind {
  pub fn settings(now: Settings) -> Kind {
    Kind::Settings(Box::new(Draft { before: now.clone(), now, page: "general", trouble: String::new() }))
  }

  pub fn name(&self) -> &'static str {
    match self {
      Kind::Settings(_) => "settings",
      Kind::About => "about",
      Kind::Properties(_) => "properties",
      Kind::Confirm { .. } => "confirm",
      Kind::Conflict { .. } => "conflict",
      Kind::Message { .. } => "message",
    }
  }

  /// These stand beside the window; the others ask something and open over its middle.
  pub fn stands_beside(&self) -> bool {
    matches!(self, Kind::Settings(_) | Kind::About | Kind::Properties(_))
  }

  /// One settings and one about window for the whole program; one of each other per window.
  pub fn is_single(&self) -> bool {
    matches!(self, Kind::Settings(_) | Kind::About)
  }

  pub fn width(&self) -> f32 {
    if matches!(self, Kind::Settings(_)) { 580.0 } else { 420.0 }
  }
}

pub struct State {
  pub kind: Kind,
  /// How far long lists are scrolled.
  scroll: f64,
  pub dir: String,
  /// The first pass gives the keyboard to the main button.
  fresh: bool,
}

/// A button at the foot: command, icon, words, how it stands out.
struct Foot {
  id: &'static str,
  icon: &'static str,
  word: &'static str,
  primary: bool,
  bad: bool,
}

const fn foot(id: &'static str, icon: &'static str, word: &'static str) -> Foot {
  Foot { id, icon, word, primary: false, bad: false }
}

impl State {
  pub fn new(kind: Kind, dir: String) -> State {
    State { kind, scroll: 0.0, dir, fresh: true }
  }

  /// Returns the height it needs.
  pub fn draw(&mut self, kit: &mut Kit, shared: &Shared, wants: &mut Vec<Want>) -> f32 {
    let width = self.kind.width();
    let (icon, title) = match &self.kind {
      Kind::Settings(_) => ("settings", "settings"),
      Kind::About => ("about", "about"),
      Kind::Properties(_) => ("info", "properties"),
      Kind::Confirm { danger, .. } => (if *danger { "warning" } else { "trash" }, "confirm"),
      Kind::Conflict { .. } => ("warning", "conflict"),
      Kind::Message { .. } => ("warning", "message"),
    };
    self.head(kit, width, icon, t(title), wants);
    let area = rect(PAD, HEAD + 14.0, width - PAD * 2.0, 0.0);
    let mut y = area.min.y;
    let dir = self.dir.clone();
    match &mut self.kind {
      Kind::Settings(draft) => y = draft.draw(kit, area, shared, wants),
      Kind::About => y = about(kit, area, &dir),
      Kind::Properties(facts) => y = facts.draw(kit, area),
      Kind::Confirm { text, .. } => {
        kit.note("words", area, text.clone());
        y += kit.words(area.min, area.width(), text, kit.font(13.0, kit.look.text));
      }
      Kind::Conflict { names, dest } => {
        let dest = name_of(dest);
        let text = if names.len() == 1 { fill("conflictText1", &[("dest", &dest), ("name", &names[0])]) } else { fill("conflictText", &[("dest", &dest), ("n", &count(names.len()))]) };
        kit.note("words", area, text.clone());
        y += kit.words(area.min, area.width(), &text, kit.font(13.0, kit.look.text));
        if names.len() > 1 {
          y = lines(kit, rect(PAD, y + 10.0, area.width(), 0.0), names, &mut self.scroll);
        }
        y += 12.0;
        for (id, icon, value) in [("keepBoth", "both", Conflict::KeepBoth), ("replace", "replace", Conflict::Replace), ("skip", "skip", Conflict::Skip)] {
          if choice(kit, rect(PAD, y, area.width(), 50.0), id, icon) {
            wants.push(Want::Answer(Reply::Conflict(value)));
          }
          y += 56.0;
        }
        y -= 6.0;
      }
      Kind::Message { title, lines: list } => {
        kit.note("words", area, title.clone());
        y += kit.words(area.min, area.width(), title, kit.font(13.0, kit.look.text));
        y = lines(kit, rect(PAD, y + 10.0, area.width(), 0.0), list, &mut self.scroll);
      }
    }
    let ok = Foot { primary: true, ..foot("ok", "ok", "ok") };
    let cancel = foot("cancel", "cancel", "cancel");
    let buttons = match &self.kind {
      Kind::Settings(_) => vec![foot("defaults", "defaults", "defaults"), ok, cancel],
      Kind::About => vec![foot("openFolder", "open", "openFolder"), ok],
      Kind::Properties(_) | Kind::Message { .. } => vec![ok],
      Kind::Confirm { yes, danger, .. } => vec![Foot { primary: true, bad: *danger, ..foot("ok", "trash", yes) }, cancel],
      Kind::Conflict { .. } => vec![Foot { primary: true, ..cancel }],
    };
    y += 14.0;
    kit.line(rect(0.0, y, width, 1.0));
    self.foot(kit, y, width, &buttons, wants);
    let height = y + FOOT;
    kit.frame(rect(0.0, 0.0, width, height), corner(RADIUS), 1.0, kit.look.line);
    self.keys(kit, &buttons, wants);
    height
  }

  fn head(&mut self, kit: &mut Kit, width: f32, icon: &'static str, title: &str, wants: &mut Vec<Want>) {
    let bar = rect(0.0, 0.0, width, HEAD);
    let ground = kit.ui.interact(bar, Id::unique("head"), Sense::CLICK | Sense::DRAG);
    if ground.is_pointer_button_down_on() && kit.ui.input(|i| i.pointer.primary_pressed()) {
      wants.push(Want::Move);
    }
    kit.pic(Pic::Color(icon), rect(14.0, 12.0, 18.0, 18.0), 1.0);
    kit.text(rect(41.0, 0.0, width - 90.0, HEAD), Side::Left, title, kit.strong(13.0, kit.look.text));
    kit.note("title", bar, title);
    if kit.tool("tool:close", rect(width - 36.0, 7.0, 28.0, 28.0), Pic::Line("close"), t("close"), Press::default()) {
      wants.push(Want::Answer(Reply::Cancel));
    }
    kit.line(rect(0.0, HEAD - 1.0, width, 1.0));
  }

  fn foot(&mut self, kit: &mut Kit, y: f32, width: f32, buttons: &[Foot], wants: &mut Vec<Want>) {
    let mut right = width - PAD;
    for button in buttons.iter().rev() {
      let own = push_width(kit, t(button.word), button.primary);
      let left = if button.id == "defaults" { PAD } else { right - own };
      let at = rect(left, y + 10.0, own, 30.0);
      right = left - 8.0;
      if self.fresh && button.primary {
        kit.ui.memory_mut(|m| m.request_focus(Id::unique(format!("push:{}", button.id).as_str())));
      }
      if push(kit, button.id, at, button.icon, t(button.word), button.primary, button.bad) {
        wants.push(want_of(button.id));
      }
    }
    self.fresh = false;
  }

  fn keys(&self, kit: &Kit, buttons: &[Foot], wants: &mut Vec<Want>) {
    let editing = *kit.typing;
    let pressed = |key| kit.ui.input(|i| i.key_pressed(key));
    if pressed(Key::Escape) && !editing && wants.is_empty() {
      wants.push(Want::Answer(Reply::Cancel));
    }
    // A focused button takes Enter for itself.
    if pressed(Key::Enter) && !editing && kit.ui.memory(|m| m.focused()).is_none() && wants.is_empty() {
      wants.extend(buttons.iter().find(|button| button.primary).map(|button| want_of(button.id)));
    }
  }
}

fn want_of(id: &str) -> Want {
  match id {
    "ok" => Want::Answer(Reply::Yes),
    "defaults" => Want::Defaults,
    "openFolder" => Want::OpenConfig,
    _ => Want::Answer(Reply::Cancel),
  }
}

// ---------------------------------------------------------------------------------------
// Parts

fn push_width(kit: &Kit, words: &str, primary: bool) -> f32 {
  let font = if primary { kit.strong(13.0, kit.look.text) } else { kit.font(13.0, kit.look.text) };
  (kit.width(words, font) + 46.0).ceil().max(84.0)
}

fn push(kit: &mut Kit, id: &str, at: Rect, icon: &'static str, words: &str, primary: bool, bad: bool) -> bool {
  let response = kit.press(&format!("push:{id}"), at, words, Press::default());
  kit.fill(at, 9.0, if response.hovered() { kit.look.strong } else { kit.look.surface });
  match (primary, bad) {
    (true, true) => kit.frame(at, 9.0, 2.0, kit.look.danger),
    (true, false) => kit.frame(at, 9.0, 2.0, kit.look.accent),
    _ => kit.frame(at, 9.0, 1.0, kit.look.line),
  }
  let font = if primary { kit.strong(13.0, kit.look.text) } else { kit.font(13.0, kit.look.text) };
  let wide = kit.width(words, font);
  let left = at.center().x - (wide + 23.0) / 2.0;
  kit.pic(Pic::Color(icon), rect(left, at.center().y - 8.0, 16.0, 16.0), 1.0);
  let cut = kit.text(rect(left + 23.0, at.min.y, (at.max.x - left - 25.0).min(wide + 1.0), at.height()), Side::Left, words, font);
  if let Some(node) = kit.nodes.last_mut() {
    node.cut = cut;
  }
  response.clicked()
}

fn choice(kit: &mut Kit, at: Rect, id: &'static str, icon: &'static str) -> bool {
  let response = kit.press(&format!("choice:{id}"), at, t(id), Press::default());
  kit.fill(at, 10.0, if response.hovered() { kit.look.strong } else { kit.look.surface });
  kit.frame(at, 10.0, 1.0, kit.look.line);
  kit.pic(Pic::Color(icon), rect(at.min.x + 12.0, at.center().y - 12.0, 24.0, 24.0), 1.0);
  let words = Rect::from_min_max(Pos2::new(at.min.x + 48.0, at.min.y), Pos2::new(at.max.x - 12.0, at.max.y));
  kit.text(rect(words.min.x, at.min.y + 6.0, words.width(), 19.0), Side::Left, t(id), kit.strong(13.0, kit.look.text));
  kit.text(rect(words.min.x, at.min.y + 25.0, words.width(), 18.0), Side::Left, t(&format!("{id}Hint")), kit.font(12.0, kit.look.muted));
  response.clicked()
}

/// A box with one line for each text, that scrolls when it is long. Returns where it ends.
fn lines(kit: &mut Kit, at: Rect, list: &[String], scroll: &mut f64) -> f32 {
  let shown = &list[..list.len().min(MOST_LINES)];
  let font = kit.font(13.0, kit.look.text);
  let width = at.width() - 30.0;
  let galleys: Vec<_> = shown.iter().map(|text| kit.layout(text, font, width, 0, Side::Left)).collect();
  let content: f32 = galleys.iter().map(|galley| galley.size().y + 4.0).sum::<f32>() + 16.0;
  let frame = rect(at.min.x, at.min.y, at.width(), content.min(150.0));
  kit.panel(frame, 9.0);
  kit.scroll("lines", frame.shrink2(Vec2::new(1.0, 4.0)), content as f64 - 8.0, false, scroll);
  kit.clip(frame.shrink(2.0), |kit| {
    let mut y = frame.min.y + 9.0 - *scroll as f32;
    for galley in galleys {
      let height = galley.size().y + 4.0;
      if y + height > frame.min.y && y < frame.max.y {
        kit.ui.painter().galley(Pos2::new(frame.min.x + 11.0, y), galley, font.color);
      }
      y += height;
    }
  });
  kit.note("lines", frame, shown.join("\n"));
  frame.max.y
}

/// Words on the left, what they stand for on the right. Returns where the row ends.
fn fact(kit: &mut Kit, area: Rect, y: f32, word: &str, value: &str, path: bool) -> f32 {
  kit.words(Pos2::new(area.min.x, y), 96.0, t(word), kit.font(13.0, kit.look.muted));
  let at = Pos2::new(area.min.x + 108.0, y);
  let width = area.max.x - at.x;
  let font = kit.font(13.0, kit.look.text);
  let height = if path {
    let line = rect(at.x, y, width, 18.0);
    if kit.text(line, Side::Left, value, font) {
      kit.ui.interact(line, Id::unique(("fact", word)), Sense::hover()).on_hover_text(value);
    }
    18.0
  } else {
    kit.words(at, width, value, font).max(18.0)
  };
  kit.note(format!("fact:{word}"), rect(at.x, y, width, height), value);
  y + height + 8.0
}

fn subject(kit: &mut Kit, area: Rect, icon: &'static str, name: &str) -> f32 {
  let galley = kit.layout(name, kit.strong(13.0, kit.look.text), area.width() - 46.0, 0, Side::Left);
  let height = galley.size().y.max(34.0);
  kit.pic(Pic::Color(icon), rect(area.min.x, area.min.y + (height - 34.0) / 2.0, 34.0, 34.0), 1.0);
  kit.note("subject", area, name);
  let y = area.min.y + (height - galley.size().y) / 2.0;
  kit.ui.painter().galley(Pos2::new(area.min.x + 46.0, y), galley, kit.look.text);
  area.min.y + height + 14.0
}

fn about(kit: &mut Kit, area: Rect, dir: &str) -> f32 {
  let version = env!("CARGO_PKG_VERSION");
  let short = version.rsplit_once('.').map_or(version, |(short, _)| short);
  let words = kit.layout(t("description"), kit.font(13.0, kit.look.muted), area.width() - 80.0, 0, Side::Left);
  let height = (words.size().y + 28.0).max(64.0);
  kit.pic(Pic::Logo, rect(area.min.x, area.min.y + (height - 64.0) / 2.0, 64.0, 64.0), 1.0);
  let top = area.min.y + (height - words.size().y - 28.0) / 2.0;
  kit.text(rect(area.min.x + 80.0, top, area.width() - 80.0, 24.0), Side::Left, &format!("MyFileExplorer V{short}"), kit.strong(17.0, kit.look.text));
  kit.ui.painter().galley(Pos2::new(area.min.x + 80.0, top + 28.0), words, kit.look.muted);
  let mut y = area.min.y + height + 16.0;
  y = fact(kit, area, y, "version", version, false);
  y = fact(kit, area, y, "developer", "SHKWON", false);
  fact(kit, area, y, "configFolder", dir, true) - 8.0
}

impl Facts {
  fn draw(&self, kit: &mut Kit, area: Rect) -> f32 {
    let exact = |bytes: u64| if bytes < 1024 { format!("{bytes} {}", t("bytes")) } else { format!("{} ({} {})", size(bytes), count(bytes as usize), t("bytes")) };
    let own = match &self.details {
      Some(Ok(details)) => Some(details),
      _ => None,
    };
    let mut y = match (&self.details, self.paths.len()) {
      (Some(Ok(details)), _) => subject(kit, area, details.entry.kind, &details.entry.name),
      // A whole drive has no entry of its own.
      (Some(Err((_, true))), _) => subject(kit, area, "fixed", &self.paths[0]),
      (Some(Err((words, false))), _) => subject(kit, area, "warning", words),
      (None, 1) => subject(kit, area, "file", &name_of(&self.paths[0])),
      (None, n) => subject(kit, area, "copy", &fill("manyItems", &[("n", &count(n))])),
    };
    let file = own.filter(|details| !details.entry.dir);
    if let Some(details) = own {
      y = fact(kit, area, y, "kind", &crate::explorer::view::kind_text(&details.entry), false);
    }
    if own.is_some() || self.paths.len() > 1 {
      y = fact(kit, area, y, "location", &folder_of(&self.paths[0]), true);
    }
    if let Some(target) = own.and_then(|details| details.target.as_ref()) {
      y = fact(kit, area, y, "linkTo", target, true);
    }
    let total = file.map(|details| exact(details.entry.size)).or(self.sum.map(|(bytes, _, _)| exact(bytes)));
    y = fact(kit, area, y, "size", total.as_deref().unwrap_or("…"), false);
    if file.is_none() {
      let contents = self.sum.map(|(_, files, folders)| {
        // An opened folder does not count itself.
        let folders = if own.is_some() { folders.saturating_sub(1) } else { folders };
        fill("contentsText", &[("files", &count(files as usize)), ("folders", &count(folders as usize))])
      });
      y = fact(kit, area, y, "contents", contents.as_deref().unwrap_or("…"), false);
    }
    if let Some(details) = own {
      for (word, at) in [("modified", details.entry.modified), ("created", details.created), ("accessed", details.accessed)] {
        if at > 0 {
          y = fact(kit, area, y, word, &date(at), false);
        }
      }
      let marks: Vec<_> = [(details.read_only, "readOnly"), (details.entry.hidden, "hidden")].into_iter().filter(|(on, _)| *on).map(|(_, word)| t(word)).collect();
      if !marks.is_empty() {
        y = fact(kit, area, y, "attributes", &marks.join(", "), false);
      }
      if let Some(mode) = &details.mode {
        y = fact(kit, area, y, "mode", mode, false);
      }
    }
    y - 8.0
  }
}

// ---------------------------------------------------------------------------------------
// Settings. What changes the look is shown at once and taken back on Cancel.

pub const PAGES: [(&str, &str); 4] = [("general", "general"), ("look", "look"), ("files", "folder"), ("searchTab", "search")];
const WORDS: f32 = 132.0;
const ROW: f32 = 32.0;
const NEXT: f32 = 10.0;

struct Form<'a, 'b, 'c> {
  kit: &'a mut Kit<'c>,
  wants: &'b mut Vec<Want>,
  area: Rect,
  y: f32,
}

impl Form<'_, '_, '_> {
  /// The words of a row; returns the place for its controls.
  fn row(&mut self, word: &str) -> Rect {
    let font = self.kit.font(13.0, self.kit.look.muted);
    let at = rect(self.area.min.x, self.y, WORDS - 12.0, ROW);
    let cut = self.kit.text(at, Side::Left, t(word), font);
    self.kit.note(format!("word:{word}"), at, t(word)).cut = cut;
    let place = Rect::from_min_max(Pos2::new(self.area.min.x + WORDS, self.y), Pos2::new(self.area.max.x, self.y + ROW));
    self.y += ROW + NEXT;
    place
  }

  /// One of several, side by side. Returns the one pressed.
  fn segments<'v>(&mut self, key: &str, at: Rect, options: &[(&'v str, &str, Option<&'static str>)], own: Option<&str>) -> Option<&'v str> {
    let kit = &mut *self.kit;
    let frame = rect(at.min.x, at.min.y, at.width(), 32.0);
    kit.panel(frame, 10.0);
    let part = (frame.width() - 6.0 - (options.len() as f32 - 1.0) * 2.0) / options.len() as f32;
    let mut picked = None;
    for (i, (value, words, icon)) in options.iter().enumerate() {
      let cell = rect(frame.min.x + 3.0 + i as f32 * (part + 2.0), frame.min.y + 3.0, part, 26.0);
      let on = own == Some(*value);
      let response = kit.press(&format!("set:{key}:{value}"), cell, words, Press { on: Some(on), ..Press::default() });
      let color = if on { kit.look.ink } else if response.hovered() { kit.look.text } else { kit.look.muted };
      if on || response.hovered() {
        kit.fill(cell, 8.0, if on { kit.look.accent } else { kit.look.surface });
      }
      let font = kit.strong(13.0, color);
      let shift = if icon.is_some() { 24.0 } else { 0.0 };
      let wide = kit.width(words, font);
      let left = cell.center().x - (wide + shift) / 2.0;
      if let Some(icon) = icon {
        kit.pic(Pic::Color(icon), rect(left, cell.center().y - 8.5, 17.0, 17.0), 1.0);
      }
      let cut = kit.text(rect(left.max(cell.min.x + 2.0) + shift, cell.min.y, (wide + 1.0).min(cell.width() - 4.0 - shift), 26.0), Side::Left, words, font);
      if let Some(node) = kit.nodes.last_mut() {
        node.cut = cut;
      }
      if response.clicked() {
        picked = Some(*value);
      }
    }
    picked
  }

  fn check(&mut self, key: &str, own: &mut bool) -> bool {
    let kit = &mut *self.kit;
    let font = kit.font(13.0, kit.look.text);
    let wide = kit.width(t(key), font);
    let at = rect(self.area.min.x, self.y, (wide + 28.0).min(self.area.width()), 28.0);
    let response = kit.press(&format!("set:{key}"), at, t(key), Press { on: Some(*own), ..Press::default() });
    let mark = rect(at.min.x + 1.0, at.center().y - 8.0, 16.0, 16.0);
    check_box(kit, mark, *own);
    let cut = kit.text(Rect::from_min_max(Pos2::new(at.min.x + 26.0, at.min.y), Pos2::new(self.area.max.x, at.max.y)), Side::Left, t(key), font);
    if let Some(node) = kit.nodes.last_mut() {
      node.cut = cut;
    }
    self.y += 28.0 + NEXT;
    if response.clicked() {
      *own = !*own;
    }
    response.clicked()
  }

  fn range(&mut self, key: &str, low: u32, high: u32, unit: &str, own: &mut u32) -> bool {
    let at = self.row(key);
    let kit = &mut *self.kit;
    let track = rect(at.min.x + 8.0, at.center().y - 2.0, at.width() - 60.0 - 16.0, 4.0);
    let changed = kit.slider(&format!("set:{key}"), t(key), track, (low, high, 1), own);
    let shown = format!("{own}{unit}");
    kit.text(at, Side::Right, &shown, kit.font(13.0, kit.look.text));
    if let Some(node) = kit.nodes.last_mut() {
      node.text = shown;
    }
    changed
  }

  /// A text in a box, and buttons after it. Returns the button pressed.
  fn boxed(&mut self, word: &str, text: &str, buttons: &[(&'static str, &'static str, &'static str)]) -> Option<&'static str> {
    let at = self.row(word);
    let kit = &mut *self.kit;
    let mut right = at.max.x;
    let mut picked = None;
    for (id, icon, word) in buttons.iter().rev() {
      let own = push_width(kit, t(word), false);
      let place = rect(right - own, at.min.y + 1.0, own, 30.0);
      right = place.min.x - 8.0;
      if push(kit, id, place, icon, t(word), false, false) {
        picked = Some(*id);
      }
    }
    let frame = rect(at.min.x, at.min.y + 1.0, right - at.min.x, 30.0);
    kit.panel(frame, 9.0);
    let inner = frame.shrink2(Vec2::new(10.0, 0.0));
    if kit.text(inner, Side::Left, text, kit.font(13.0, kit.look.text)) {
      kit.ui.interact(inner, Id::unique(("boxed", word)), Sense::hover()).on_hover_text(text);
    }
    kit.note(format!("box:{word}"), frame, text);
    picked
  }

  fn title(&mut self, word: &str) {
    self.kit.text(rect(self.area.min.x, self.y, self.area.width(), 16.0), Side::Left, t(word), self.kit.strong(12.0, self.kit.look.muted));
    self.y += 16.0 + NEXT;
  }

  fn hint(&mut self, text: &str, color: Color32) {
    let font = self.kit.font(13.0, color);
    self.y += self.kit.words(Pos2::new(self.area.min.x, self.y), self.area.width(), text, font) + NEXT;
  }
}

impl Draft {
  fn draw(&mut self, kit: &mut Kit, area: Rect, shared: &Shared, wants: &mut Vec<Want>) -> f32 {
    let part = (area.width() - 12.0) / 4.0;
    for (i, (id, icon)) in PAGES.iter().enumerate() {
      let at = rect(area.min.x + i as f32 * (part + 4.0), area.min.y, part, 30.0);
      let on = self.page == *id;
      let response = kit.press(&format!("page:{id}"), at, t(id), Press { on: Some(on), ..Press::default() });
      if on || response.hovered() {
        kit.fill(at, 8.0, if on { kit.look.strong } else { kit.look.surface });
      }
      if on {
        kit.fill(rect(at.min.x + 8.0, at.max.y - 2.0, at.width() - 16.0, 2.0), 1.0, kit.look.accent);
      }
      let font = kit.strong(13.0, if on || response.hovered() { kit.look.text } else { kit.look.muted });
      let wide = kit.width(t(id), font);
      let left = at.center().x - (wide + 24.0) / 2.0;
      kit.pic(Pic::Color(icon), rect(left, at.center().y - 8.5, 17.0, 17.0), 1.0);
      let cut = kit.text(rect(left + 24.0, at.min.y, (wide + 1.0).min(at.max.x - left - 26.0), 30.0), Side::Left, t(id), font);
      if let Some(node) = kit.nodes.last_mut() {
        node.cut = cut;
      }
      if response.clicked() {
        self.page = id;
        self.trouble.clear();
      }
    }
    let mut form = Form { kit, wants, area, y: area.min.y + 44.0 };
    match self.page {
      "general" => self.general(&mut form),
      "look" => self.look(&mut form),
      "files" => {
        let now = &mut self.now;
        for (key, own) in [("showHidden", &mut now.show_hidden), ("showExtensions", &mut now.show_extensions), ("compact", &mut now.compact), ("checkboxes", &mut now.checkboxes), ("foldersFirst", &mut now.folders_first), ("singleClick", &mut now.single_click), ("confirmTrash", &mut now.confirm_trash)] {
          form.check(key, own);
        }
      }
      _ => self.search(&mut form, shared),
    }
    if !self.trouble.is_empty() {
      let danger = form.kit.look.danger;
      form.hint(&self.trouble, danger);
      form.kit.note("trouble", area, self.trouble.clone());
    }
    form.y - NEXT
  }

  fn general(&mut self, form: &mut Form) {
    let at = form.row("language");
    if let Some(value) = form.segments("language", at, &[("ko", "한국어", Some("flag-ko")), ("en", "English", Some("flag-en"))], Some(&self.now.language)) {
      self.now.language = value.into();
      form.wants.push(Want::Preview);
    }
    let at = form.row("layer");
    let layers = [("normal", t("layerNormal"), None), ("top", t("layerTop"), None), ("bottom", t("layerBottom"), None)];
    if let Some(value) = form.segments("layer", at, &layers, Some(&self.now.layer)) {
      self.now.layer = value.into();
    }
    let own = !self.now.start_folder.is_empty();
    let text = if own { self.now.start_folder.clone() } else { t("home").to_string() };
    let buttons: &[_] = if own { &[("chooseFolder", "folder", "choose"), ("homeFolder", "home", "home")] } else { &[("chooseFolder", "folder", "choose")] };
    match form.boxed("startFolder", &text, buttons) {
      Some("chooseFolder") => form.wants.push(Want::PickFolder),
      Some(_) => self.now.start_folder.clear(),
      None => {}
    }
    form.check("startAtLogin", &mut self.now.start_at_login);
    form.check("startHidden", &mut self.now.start_hidden);
  }

  fn look(&mut self, form: &mut Form) {
    let korean = self.now.language == "ko";
    let mut preview = false;
    for dark in [false, true] {
      form.title(if dark { "dark" } else { "light" });
      let part = (form.area.width() - 20.0) / 5.0;
      let list = THEMES.iter().filter(|theme| theme.dark == dark);
      let mut rows = 0;
      for (i, theme) in list.enumerate() {
        let at = rect(form.area.min.x + (i % 5) as f32 * (part + 5.0), form.y + (i / 5) as f32 * 33.0, part, 28.0);
        rows = i / 5 + 1;
        let kit = &mut *form.kit;
        let on = self.now.theme == theme.id;
        let name = if korean { theme.ko } else { theme.en };
        let response = kit.press(&format!("theme:{}", theme.id), at, name, Press { on: Some(on), ..Press::default() });
        kit.fill(at, 7.0, hex(theme.bg));
        kit.fill(Rect::from_min_max(Pos2::new(at.min.x, at.max.y - 4.0), at.max), egui::CornerRadius { nw: 0, ne: 0, sw: 7, se: 7 }, hex(theme.accent));
        kit.frame(at, 7.0, 1.0, fade(Color32::GRAY, 0.4));
        if on {
          kit.frame(at.expand(2.0), 9.0, 2.0, kit.look.accent);
        }
        let words = Rect::from_min_max(at.min + Vec2::new(5.0, 0.0), at.max - Vec2::new(5.0, 4.0));
        let cut = kit.text(words, Side::Middle, name, kit.strong(11.0, hex(theme.text)));
        if let Some(node) = kit.nodes.last_mut() {
          node.cut = cut;
        }
        if response.clicked() {
          self.now.theme = theme.id.into();
          preview = true;
        }
      }
      form.y += rows as f32 * 33.0 + 5.0;
    }

    let at = form.row("custom");
    let own = self.now.theme == CUSTOM;
    let modes = [("light", t("light"), None), ("dark", t("dark"), None)];
    let place = if own { rect(at.min.x, at.min.y, 150.0, at.height()) } else { at };
    if let Some(mode) = form.segments("custom", place, &modes, own.then_some(&self.now.custom_theme.mode)) {
      self.now.custom_theme.mode = mode.into();
      self.now.theme = CUSTOM.into();
      preview = true;
    }
    if own {
      let mut x = place.max.x + 12.0;
      let custom = &mut self.now.custom_theme;
      for (word, value) in [("background", &mut custom.bg), ("text", &mut custom.text), ("accent", &mut custom.accent)] {
        let mut color = hex(value);
        let kit = &mut *form.kit;
        let spot = rect(x, at.min.y + 3.0, 30.0, 26.0);
        let response = kit.ui.scope_builder(egui::UiBuilder::new().max_rect(spot).id_salt(word), |ui| {
          ui.spacing_mut().interact_size = spot.size();
          egui::color_picker::color_edit_button_srgba(ui, &mut color, egui::color_picker::Alpha::Opaque)
        });
        let font = kit.font(13.0, kit.look.muted);
        let wide = kit.width(t(word), font);
        kit.text(rect(x + 36.0, at.min.y, wide + 1.0, at.height()), Side::Left, t(word), font);
        x += 36.0 + wide + 12.0;
        if response.inner.changed() {
          *value = format!("#{:02x}{:02x}{:02x}", color.r(), color.g(), color.b());
          preview = true;
        }
      }
    }
    preview |= form.range("transparency", 0, 100, "%", &mut self.now.transparency);
    let picture = !self.now.wallpaper.is_empty();
    let buttons: &[_] = if picture { &[("choosePicture", "picture", "choose"), ("clearPicture", "trash", "clear")] } else { &[("choosePicture", "picture", "choose")] };
    match form.boxed("wallpaper", t(if picture { "chosenPicture" } else { "none" }), buttons) {
      Some("choosePicture") => form.wants.push(Want::PickWallpaper),
      Some(_) => {
        self.now.wallpaper.clear();
        preview = true;
      }
      None => {}
    }
    if picture {
      preview |= form.range("wallpaperOpacity", 0, 100, "%", &mut self.now.wallpaper_opacity);
    }
    preview |= form.range("fontSize", 11, 20, "px", &mut self.now.font_size);
    if preview {
      form.wants.push(Want::Preview);
    }
  }

  fn search(&mut self, form: &mut Form, shared: &Shared) {
    form.check("index", &mut self.now.index);
    let muted = form.kit.look.muted;
    form.hint(t("indexNote"), muted);
    let disks = &shared.index;
    let kit = &mut *form.kit;
    let frame = rect(form.area.min.x, form.y, form.area.width(), disks.len().max(1) as f32 * 32.0 + 8.0);
    kit.panel(frame, 10.0);
    if disks.is_empty() {
      kit.text(frame.shrink2(Vec2::new(12.0, 0.0)), Side::Left, t("indexOff"), kit.font(13.0, muted));
    }
    for (i, disk) in disks.iter().enumerate() {
      let at = rect(frame.min.x + 12.0, frame.min.y + 4.0 + i as f32 * 32.0, frame.width() - 24.0, 32.0);
      kit.pic(Pic::Color("fixed"), rect(at.min.x, at.center().y - 9.0, 18.0, 18.0), 1.0);
      let state = rect(at.max.x - 110.0, at.min.y, 110.0, 32.0);
      let color = if disk.state == "ready" { kit.look.accent } else { kit.look.text };
      kit.text(state, Side::Right, t(&format!("state-{}", disk.state)), kit.font(13.0, color));
      let names = fill("indexNames", &[("n", &count(disk.count))]);
      let wide = kit.width(&names, kit.font(13.0, muted));
      kit.text(rect(state.min.x - 10.0 - wide, at.min.y, wide + 1.0, 32.0), Side::Left, &names, kit.font(13.0, muted));
      kit.text(Rect::from_min_max(Pos2::new(at.min.x + 28.0, at.min.y), Pos2::new(state.min.x - 20.0 - wide, at.max.y)), Side::Left, &disk.root, kit.font(13.0, kit.look.text));
      kit.note(format!("disk:{}", disk.root), at, format!("{names} {}", disk.state));
    }
    form.y = frame.max.y + NEXT;
    let wide = push_width(form.kit, t("rebuild"), false);
    if push(form.kit, "rebuild", rect(form.area.min.x, form.y, wide, 30.0), "refresh", t("rebuild"), false, false) {
      form.wants.push(Want::Rebuild);
    }
    form.y += 30.0 + NEXT;
  }
}
