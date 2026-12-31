//! What each menu offers. Only commands that apply to the target are in it. The menu itself
//! is a small window of its own, so it can reach beyond the one it belongs to.

use crate::kit::{rect, Kit, Pic, Press, Side};
use crate::look::fade;
use crate::explorer::layout::LOOKS;
use crate::words::t;
use egui::{Key, Rect, Vec2};

#[derive(Clone, Debug)]
pub struct Item {
  pub id: &'static str,
  pub word: &'static str,
  pub icon: &'static str,
  pub key: &'static str,
  pub checked: bool,
}

/// `None` among the items is a line between two groups.
#[derive(Clone, Debug, Default)]
pub struct Menu {
  pub strip: Vec<Item>,
  pub items: Vec<Option<Item>>,
}

/// The picture for a command, where it does not simply have the command's name.
pub fn icon_of(id: &'static str) -> &'static str {
  match id {
    "newTab" => "openTab",
    "remove" => "trash",
    "openWindow" | "newWindow" => "window",
    "copyPath" => "link",
    "addFavorite" => "star",
    "dropFavorite" => "unstar",
    "properties" => "info",
    "showHidden" => "eye",
    "showExtensions" => "extension",
    "showWindows" => "show",
    "hideWindows" => "hide",
    "copyHere" => "copy",
    "moveHere" => "move",
    "closeTab" => "cancel",
    other => other,
  }
}

fn key_of(id: &str) -> &'static str {
  match id {
    "openTab" => "Ctrl+Enter",
    "properties" => "Alt+Enter",
    "copyPath" => "Ctrl+Shift+C",
    "newFolder" => "Ctrl+Shift+N",
    "refresh" => "F5",
    "selectAll" => "Ctrl+A",
    "undo" => "Ctrl+Z",
    "redo" => "Ctrl+Y",
    "showHidden" => "Ctrl+H",
    "open" => "Enter",
    "newTab" => "Ctrl+T",
    "closeTab" => "Ctrl+W",
    "newWindow" => "Ctrl+N",
    "settings" => "Ctrl+,",
    _ => LOOKS.iter().find(|(own, _, _, _)| *own == id).map_or("", |(_, _, _, keys)| keys),
  }
}

fn item(id: &'static str) -> Item {
  Item { id, word: id, icon: icon_of(id), key: key_of(id), checked: false }
}

/// The key would do this to the selection, not to what the menu is about.
fn plain(id: &'static str) -> Item {
  Item { key: "", ..item(id) }
}

/// Groups of commands with a line between those that are not empty.
fn groups<const N: usize>(groups: [Vec<Option<Item>>; N]) -> Vec<Option<Item>> {
  let mut out: Vec<Option<Item>> = Vec::new();
  for group in groups {
    let group: Vec<Item> = group.into_iter().flatten().collect();
    if group.is_empty() {
      continue;
    }
    if !out.is_empty() {
      out.push(None);
    }
    out.extend(group.into_iter().map(Some));
  }
  out
}

fn when(yes: bool, item: Item) -> Option<Item> {
  yes.then_some(item)
}

fn favorite_item(favorite: bool) -> Item {
  item(if favorite { "dropFavorite" } else { "addFavorite" })
}

/// What a menu for chosen files needs to know about them.
#[derive(Clone, Copy, Default)]
pub struct Chosen {
  pub count: usize,
  /// The only one is a folder.
  pub folder: bool,
  pub favorite: bool,
  pub searching: bool,
  pub can_paste: bool,
}

pub fn for_items(c: Chosen) -> Menu {
  let single = c.count == 1;
  let folder = single && c.folder;
  let strip = [("cut", true), ("copy", true), ("paste", folder && c.can_paste), ("rename", single), ("remove", true)];
  Menu {
    strip: strip.into_iter().filter(|(_, fits)| *fits).map(|(id, _)| item(id)).collect(),
    items: groups([
      vec![
        Some(item("open")),
        when(folder, item("openTab")),
        when(folder, item("openWindow")),
        when(single && !folder && cfg!(windows), item("openWith")),
        when(c.searching && single, item("goTo")),
        when(single, item("reveal")),
        when(folder, item("terminal")),
      ],
      vec![Some(item("copyPath")), when(folder, favorite_item(c.favorite))],
      vec![Some(item("properties"))],
    ]),
  }
}

#[derive(Clone, Copy, Default)]
pub struct Space {
  pub can_paste: bool,
  pub can_undo: bool,
  pub can_redo: bool,
  pub show_hidden: bool,
  pub favorite: bool,
  pub empty: bool,
  /// The command for the way files are shown.
  pub look: &'static str,
}

/// Every way of showing files, the one in use marked.
fn looks(now: &str) -> impl Iterator<Item = Item> + '_ {
  LOOKS.iter().map(move |(id, _, _, _)| Item { checked: *id == now, ..item(id) })
}

/// For the empty area of an open folder.
pub fn for_folder(s: Space) -> Menu {
  Menu {
    strip: looks(s.look).collect(),
    items: groups([
      vec![Some(item("newFolder")), Some(item("newFile")), when(s.can_paste, Item { key: "Ctrl+V", ..item("paste") }), when(s.can_undo, item("undo")), when(s.can_redo, item("redo"))],
      vec![when(!s.empty, item("selectAll")), Some(Item { checked: s.show_hidden, ..item("showHidden") }), Some(item("refresh"))],
      vec![Some(item("terminal")), Some(plain("copyPath")), Some(favorite_item(s.favorite))],
      vec![Some(plain("properties"))],
    ]),
  }
}

/// How files are shown, and what of them.
#[derive(Clone, Copy, Default)]
pub struct Looks {
  pub now: &'static str,
  pub compact: bool,
  pub checkboxes: bool,
  pub sidebar: bool,
  pub extensions: bool,
  pub hidden: bool,
}

/// Medium and small icons have buttons of their own beside it.
pub fn for_view(l: Looks) -> Menu {
  let ways = looks(l.now).filter(|item| !["viewMedium", "viewSmall"].contains(&item.id));
  let switches = [("compact", l.compact), ("checkboxes", l.checkboxes), ("sidebar", l.sidebar), ("showExtensions", l.extensions), ("showHidden", l.hidden)];
  Menu { strip: Vec::new(), items: groups([ways.map(Some).collect(), switches.into_iter().map(|(id, checked)| Some(Item { checked, ..item(id) })).collect()]) }
}

pub fn for_place(favorite: bool, drive: bool) -> Menu {
  Menu {
    strip: Vec::new(),
    items: groups([
      vec![Some(plain("open")), Some(plain("openTab")), Some(item("openWindow")), Some(item("terminal"))],
      vec![when(!drive, favorite_item(favorite)), Some(plain("copyPath"))],
      vec![Some(plain("properties"))],
    ]),
  }
}

pub fn for_tab(many: bool) -> Menu {
  Menu { strip: Vec::new(), items: groups([vec![Some(item("newTab")), Some(item("openWindow")), Some(plain("copyPath"))], vec![when(many, item("closeTab"))]]) }
}

/// Settings and about have buttons of their own beside it.
pub fn for_program() -> Menu {
  Menu { strip: Vec::new(), items: groups([vec![Some(item("newTab")), Some(item("newWindow"))], vec![Some(item("hideWindows")), Some(item("exit"))]]) }
}

pub fn for_tray() -> Menu {
  Menu { strip: Vec::new(), items: groups([vec![Some(item("showWindows")), Some(item("hideWindows")), Some(plain("newWindow"))], vec![Some(plain("settings")), Some(item("about"))], vec![Some(item("exit"))]]) }
}

pub fn for_drop() -> Menu {
  Menu { strip: Vec::new(), items: groups([vec![Some(item("copyHere")), Some(item("moveHere"))], vec![Some(item("cancel"))]]) }
}

// ---------------------------------------------------------------------------------------
// The window's content

const PAD: f32 = 6.0;
const ROW: f32 = 30.0;
const LINE: f32 = 9.0;
const STRIP: f32 = 32.0;

impl Menu {
  pub fn all(&self) -> impl Iterator<Item = &Item> {
    self.strip.iter().chain(self.items.iter().flatten())
  }

  pub fn size(&self, kit: &Kit) -> Vec2 {
    let words = kit.font(13.0, kit.look.text);
    let keys = kit.font(12.0, kit.look.muted);
    let widest = self.items.iter().flatten().map(|item| {
      let key = if item.key.is_empty() { 0.0 } else { 28.0 + kit.width(item.key, keys) };
      let check = if item.checked { 20.0 } else { 0.0 };
      8.0 + 17.0 + 10.0 + kit.width(t(item.word), words) + check + key + 10.0
    });
    let strip = if self.strip.is_empty() { 0.0 } else { self.strip.len() as f32 * 36.0 - 2.0 };
    let width = widest.fold(strip.max(188.0), f32::max);
    let rows: f32 = self.items.iter().map(|item| if item.is_some() { ROW } else { LINE }).sum();
    let head = if self.strip.is_empty() { 0.0 } else { STRIP + LINE };
    Vec2::new((width + PAD * 2.0).ceil(), head + rows + PAD * 2.0)
  }

  /// `at` is the command the keyboard is on. Returns the command that was picked.
  pub fn draw(&self, kit: &mut Kit, size: Vec2, at: &mut Option<usize>) -> Option<&'static str> {
    kit.frame(Rect::from_min_size(Default::default(), size), corner(12.0), 1.0, kit.look.line);
    let lit = fade(kit.look.accent, 0.24);
    let mut picked = None;
    let mut y = PAD;
    let step = kit.ui.input(|i| i.key_pressed(Key::ArrowDown) as i32 + i.key_pressed(Key::ArrowRight) as i32 - i.key_pressed(Key::ArrowUp) as i32 - i.key_pressed(Key::ArrowLeft) as i32);
    let count = self.all().count() as i32;
    if step != 0 && count > 0 {
      let next = at.map_or(if step > 0 { 0 } else { count - 1 }, |at| (at as i32 + step).rem_euclid(count));
      *at = Some(next as usize);
    }
    let enter = kit.ui.input(|i| i.key_pressed(Key::Enter) || i.key_pressed(Key::Space));
    if kit.ui.input(|i| i.pointer.is_moving()) {
      *at = None;
    }
    let mut index = 0;
    let mut offer = |kit: &mut Kit, item: &Item, place: Rect, hint: bool| {
      let words = t(item.word);
      let response = kit.press(&format!("menu:{}", item.id), place, words, Press { hint: if hint { words } else { "" }, off: false, on: item.checked.then_some(true) });
      let own = *at == Some(index);
      if response.hovered() || own {
        kit.fill(place, 8.0, lit);
      }
      if response.clicked() || own && enter {
        picked = Some(item.id);
      }
      index += 1;
    };
    if !self.strip.is_empty() {
      for (i, item) in self.strip.iter().enumerate() {
        let place = rect(PAD + i as f32 * 36.0, y, 34.0, STRIP);
        if item.checked {
          kit.fill(place, 8.0, kit.look.strong);
          kit.fill(rect(place.min.x + 6.0, place.max.y - 2.0, place.width() - 12.0, 2.0), 1.0, kit.look.accent);
        }
        offer(kit, item, place, true);
        kit.pic(Pic::Color(item.icon), Rect::from_center_size(place.center(), Vec2::splat(19.0)), 1.0);
      }
      y += STRIP;
      kit.line(rect(PAD + 6.0, y + 4.0, size.x - PAD * 2.0 - 12.0, 1.0));
      y += LINE;
    }
    for item in &self.items {
      let Some(item) = item else {
        kit.line(rect(PAD + 6.0, y + 4.0, size.x - PAD * 2.0 - 12.0, 1.0));
        y += LINE;
        continue;
      };
      let place = rect(PAD, y, size.x - PAD * 2.0, ROW);
      offer(kit, item, place, false);
      kit.pic(Pic::Color(item.icon), rect(place.min.x + 8.0, y + (ROW - 17.0) / 2.0, 17.0, 17.0), 1.0);
      let inner = Rect::from_min_max(egui::Pos2::new(place.min.x + 35.0, y), egui::Pos2::new(place.max.x - 10.0, y + ROW));
      let words = kit.font(13.0, kit.look.text);
      kit.text(inner, Side::Left, t(item.word), words);
      let mut right = inner;
      if !item.key.is_empty() {
        let keys = kit.font(12.0, kit.look.muted);
        kit.text(right, Side::Right, item.key, keys);
        right.max.x -= kit.width(item.key, keys) + 8.0;
      }
      if item.checked {
        let mark = Rect::from_center_size(egui::Pos2::new(right.max.x - 7.0, y + ROW / 2.0), Vec2::splat(14.0));
        check_mark(kit, mark, kit.look.accent);
      }
      y += ROW;
    }
    picked
  }
}

/// Round corners need a window that can be clear there.
pub fn corner(radius: f32) -> f32 {
  if crate::pane::CLEAR { radius } else { 0.0 }
}

pub fn check_mark(kit: &Kit, at: Rect, color: egui::Color32) {
  let point = |x: f32, y: f32| egui::Pos2::new(at.min.x + at.width() * x, at.min.y + at.height() * y);
  kit.shape(egui::Shape::line(vec![point(0.2, 0.52), point(0.42, 0.74), point(0.8, 0.28)], egui::Stroke::new(1.8, color)));
}

/// A box, with a mark in it when `on`.
pub fn check_box(kit: &Kit, at: Rect, on: bool) {
  if on {
    kit.fill(at, 4.0, kit.look.accent);
    check_mark(kit, at.shrink(1.0), kit.look.ink);
  } else {
    kit.fill(at, 4.0, kit.look.solid[1]);
    kit.frame(at, 4.0, 1.0, kit.look.muted);
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::{kit, words};

  fn every() -> Vec<(&'static str, Menu)> {
    let folder = Chosen { count: 1, folder: true, searching: true, can_paste: true, favorite: false };
    vec![
      ("one folder", for_items(folder)),
      ("one file", for_items(Chosen { folder: false, ..folder })),
      ("several items", for_items(Chosen { count: 2, folder: false, searching: false, ..folder })),
      ("empty space", for_folder(Space { can_paste: true, can_undo: true, can_redo: true, show_hidden: true, favorite: false, empty: false, look: "viewTiles" })),
      ("the view", for_view(Looks { now: "viewLarge", compact: true, checkboxes: true, sidebar: true, extensions: true, hidden: true })),
      ("a place", for_place(true, false)),
      ("a drive", for_place(false, true)),
      ("a tab", for_tab(true)),
      ("the program", for_program()),
      ("the tray", for_tray()),
      ("a drop", for_drop()),
    ]
  }

  fn ids(menu: &Menu) -> Vec<&'static str> {
    menu.all().map(|item| item.id).collect()
  }

  #[test]
  fn every_command_has_words_and_an_icon_of_its_own() {
    for (name, menu) in every() {
      let mut icons: Vec<_> = menu.all().map(|item| item.icon).collect();
      assert!(icons.iter().all(|icon| kit::body(Pic::Color(icon)).is_some()), "{name}: no such icon in {icons:?}");
      let count = icons.len();
      icons.sort_unstable();
      icons.dedup();
      assert_eq!(icons.len(), count, "{name}: the same icon twice");
      assert!(menu.all().all(|item| words::has(item.word)), "{name}: no words");
      assert!(menu.items.first().is_some_and(Option::is_some) && menu.items.last().is_some_and(Option::is_some), "{name}: a line at the edge");
      assert!(!menu.items.windows(2).any(|two| two[0].is_none() && two[1].is_none()), "{name}: two lines");
    }
  }

  #[test]
  fn menus_offer_only_what_fits_their_target() {
    let all: std::collections::HashMap<_, _> = every().into_iter().map(|(name, menu)| (name, ids(&menu))).collect();
    assert!(!all["one file"].contains(&"openTab") && !all["one file"].contains(&"paste"));
    assert!(all["one folder"].contains(&"paste") && !all["one folder"].contains(&"openWith"));
    assert_eq!(all["one file"].contains(&"openWith"), cfg!(windows));
    assert!(!all["several items"].contains(&"rename"));
    assert!(!all["a drive"].iter().any(|id| id.contains("Favorite")));
    assert_eq!(all["the program"], ["newTab", "newWindow", "hideWindows", "exit"]);
    let bare = ids(&for_folder(Space { empty: true, ..Space::default() }));
    assert!(!["paste", "undo", "redo", "selectAll"].iter().any(|id| bare.contains(id)));
  }
}
