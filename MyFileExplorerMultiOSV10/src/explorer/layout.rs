//! The ways files are laid out, and where each item then stands. Nothing here draws.

use egui::Vec2;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Mode {
  /// Pictures with the name below, as large as one likes.
  Icons,
  /// Small pictures with the name beside, line by line.
  Small,
  /// The same from top to bottom, then on to the next column.
  List,
  #[default]
  Details,
  Tiles,
  Content,
}

/// The size of icons in percent: the least, the most, and one press of a button.
pub const LEAST: u32 = 50;
pub const MOST: u32 = 250;
pub const STEP: u32 = 10;
/// How wide an icon is at 100%.
const FULL: f32 = 96.0;

/// Every command that picks a way, the size of icons it brings along, and its keys.
pub const LOOKS: [(&str, Mode, Option<u32>, &str); 8] = [
  ("viewHuge", Mode::Icons, Some(MOST), "Ctrl+Shift+1"),
  ("viewLarge", Mode::Icons, Some(100), "Ctrl+Shift+2"),
  ("viewMedium", Mode::Icons, Some(LEAST), "Ctrl+Shift+3"),
  ("viewSmall", Mode::Small, None, "Ctrl+Shift+4"),
  ("viewList", Mode::List, None, "Ctrl+Shift+5"),
  ("viewDetails", Mode::Details, None, "Ctrl+Shift+6"),
  ("viewTiles", Mode::Tiles, None, "Ctrl+Shift+7"),
  ("viewContent", Mode::Content, None, "Ctrl+Shift+8"),
];

/// From the largest icons to the fullest lines, as the wheel goes through them.
const ORDER: [Mode; 6] = [Mode::Icons, Mode::Small, Mode::List, Mode::Details, Mode::Tiles, Mode::Content];

impl Mode {
  /// As it is written to windows.json.
  pub fn key(self) -> &'static str {
    match self {
      Mode::Icons => "icons",
      Mode::Small => "small",
      Mode::List => "columns",
      Mode::Details => "details",
      Mode::Tiles => "tiles",
      Mode::Content => "content",
    }
  }

  /// Earlier versions knew "grid" for icons and "list" for details.
  pub fn read(key: &str) -> Option<Mode> {
    match key {
      "grid" => Some(Mode::Icons),
      "list" => Some(Mode::Details),
      _ => ORDER.into_iter().find(|mode| mode.key() == key),
    }
  }

  /// The command that leads here, or nearly so when icons have a size in between.
  pub fn look(self, percent: u32) -> &'static str {
    match self {
      Mode::Icons if percent >= 175 => "viewHuge",
      Mode::Icons if percent >= 75 => "viewLarge",
      Mode::Icons => "viewMedium",
      _ => LOOKS.iter().find(|(_, mode, _, _)| *mode == self).map_or("viewDetails", |(id, _, _, _)| id),
    }
  }

  /// One step larger or smaller; past the smallest icons come the other ways.
  pub fn zoomed(self, percent: u32, larger: bool) -> (Mode, u32) {
    let at = ORDER.iter().position(|mode| *mode == self).unwrap_or(0);
    match (self, larger) {
      (Mode::Icons, true) => (self, (percent + STEP).min(MOST)),
      (Mode::Icons, false) if percent > LEAST => (self, (percent - STEP).max(LEAST)),
      (Mode::Small, true) => (Mode::Icons, LEAST),
      (_, true) => (ORDER[at - 1], percent),
      (_, false) => (ORDER[(at + 1).min(ORDER.len() - 1)], percent),
    }
  }
}

pub fn icon_side(percent: u32) -> f32 {
  (FULL * percent as f32 / 100.0).round()
}

/// About how wide a name is, in parts of the letters' size, without laying it out.
pub fn name_width(name: &str) -> f32 {
  name.chars().map(|c| if c as u32 >= 0x1100 { 0.95 } else { 0.56 }).sum()
}

/// What the places of items depend on.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Shape {
  pub mode: Mode,
  pub percent: u32,
  pub font: f32,
  pub compact: bool,
  /// Room for a check box beside each item.
  pub checks: bool,
  /// The widest name, as `name_width` has it.
  pub longest: f32,
}

/// Items in lines of `per`. Lines follow each other downwards, or to the right when `across`.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Grid {
  pub per: usize,
  pub width: f32,
  pub height: f32,
  pub across: bool,
}

impl Shape {
  /// The room a check box takes from the lines it stands in; over an icon it takes none.
  pub fn gutter(&self) -> f32 {
    if self.checks && self.mode != Mode::Icons { 22.0 } else { 0.0 }
  }

  pub fn grid(&self, room: Vec2) -> Grid {
    let (font, tight) = (self.font, self.compact);
    let part = (font / 13.0).max(1.0);
    let wide = room.x.max(1.0);
    let row = font + if tight { 8.0 } else { 15.0 };
    let short = (self.longest * font + 46.0).clamp(130.0 * part, 236.0 * part) + self.gutter();
    let filled = |least: f32, height: f32| {
      let columns = (wide / least).floor().max(1.0);
      Grid { per: columns as usize, width: (wide / columns).floor(), height: height.round(), across: false }
    };
    match self.mode {
      Mode::Icons => {
        let side = icon_side(self.percent);
        let least = if tight { (side + 14.0).max(68.0 + font * 2.0) } else { (side + 30.0).max(78.0 + font * 2.6) };
        filled(least, side + font * 2.7 + if tight { 10.0 } else { 22.0 })
      }
      Mode::Small => filled(short, row),
      Mode::List => Grid { per: (room.y / row.round()).floor().max(1.0) as usize, width: short.min(wide).round(), height: row.round(), across: true },
      Mode::Details => Grid { per: 1, width: wide, height: row, across: false },
      Mode::Tiles => filled(226.0 * part + self.gutter(), (font * 4.2).max(48.0) + if tight { 8.0 } else { 18.0 }),
      Mode::Content => Grid { per: 1, width: wide, height: (font * 2.8 + if tight { 8.0 } else { 20.0 }).round(), across: false },
    }
  }
}

impl Grid {
  /// How far it is from one line to the next.
  pub fn step(&self) -> f64 {
    if self.across { self.width as f64 } else { self.height as f64 }
  }

  pub fn length(&self, count: usize) -> f64 {
    count.div_ceil(self.per.max(1)) as f64 * self.step()
  }

  /// The upper left corner of an item, from that of the first.
  pub fn spot(&self, at: usize) -> (f64, f64) {
    let (line, along) = ((at / self.per.max(1)) as f64, (at % self.per.max(1)) as f64);
    let (width, height) = (self.width as f64, self.height as f64);
    if self.across { (line * width, along * height) } else { (along * width, line * height) }
  }

  pub fn at(&self, x: f64, y: f64) -> Option<usize> {
    if x < 0.0 || y < 0.0 || self.step() <= 0.0 {
      return None;
    }
    let (column, row) = ((x / self.width as f64) as usize, (y / self.height as f64) as usize);
    let (line, along) = if self.across { (column, row) } else { (row, column) };
    (along < self.per).then_some(line * self.per + along)
  }

  /// Every place that a rectangle between two points touches.
  pub fn touched(&self, a: (f64, f64), b: (f64, f64)) -> Vec<usize> {
    if a.0.max(b.0) < 0.0 || a.1.max(b.1) < 0.0 || self.step() <= 0.0 {
      return Vec::new();
    }
    let span = |a: f64, b: f64, side: f32| ((a.min(b).max(0.0) / side as f64) as usize, (a.max(b) / side as f64) as usize);
    let (columns, rows) = (span(a.0, b.0, self.width), span(a.1, b.1, self.height));
    let (lines, along) = if self.across { (columns, rows) } else { (rows, columns) };
    let last = along.1.min(self.per - 1);
    (lines.0..=lines.1).flat_map(|line| (along.0..=last).map(move |along| line * self.per + along)).collect()
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  const ROOM: Vec2 = Vec2::new(600.0, 400.0);

  fn shape(mode: Mode, percent: u32) -> Shape {
    Shape { mode, percent, font: 13.0, compact: false, checks: false, longest: 12.0 }
  }

  #[test]
  fn an_item_is_found_where_it_stands_in_every_way() {
    for (id, mode, percent, _) in LOOKS {
      for (compact, checks) in [(false, false), (true, true)] {
        let grid = Shape { compact, checks, ..shape(mode, percent.unwrap_or(100)) }.grid(ROOM);
        assert!(grid.per >= 1 && (grid.across || grid.per as f32 * grid.width <= ROOM.x), "{id}: {grid:?}");
        for at in [0, 1, 7, 40] {
          let (x, y) = grid.spot(at);
          assert_eq!(grid.at(x + 3.0, y + 3.0), Some(at), "{id}");
          assert_eq!(grid.touched((x + 3.0, y + 3.0), (x + 4.0, y + 4.0)), [at], "{id}");
        }
        assert_eq!(grid.at(-1.0, 5.0), None);
      }
      assert_eq!(mode.look(percent.unwrap_or(100)), id);
    }
  }

  #[test]
  fn larger_icons_and_looser_lines_take_more_room() {
    let area = |shape: Shape| shape.grid(ROOM).width * shape.grid(ROOM).height;
    let sizes: Vec<f32> = [50, 100, 250].into_iter().map(|percent| area(shape(Mode::Icons, percent))).collect();
    assert!(sizes[0] < sizes[1] && sizes[1] < sizes[2], "{sizes:?}");
    for mode in ORDER {
      let tight = Shape { compact: true, ..shape(mode, 100) };
      assert!(tight.grid(ROOM).height < shape(mode, 100).grid(ROOM).height, "{mode:?}");
    }
    let narrow = shape(Mode::Icons, MOST).grid(Vec2::new(200.0, 100.0));
    assert_eq!((narrow.per, narrow.width), (1, 200.0));
  }

  #[test]
  fn the_wheel_goes_through_every_way_and_stops_at_the_ends() {
    let mut now = (Mode::Icons, 70);
    let mut seen = Vec::new();
    for _ in 0..12 {
      now = now.0.zoomed(now.1, false);
      seen.push(now.0);
    }
    seen.dedup();
    assert_eq!(seen, ORDER);
    for _ in 0..40 {
      now = now.0.zoomed(now.1, true);
    }
    assert_eq!(now, (Mode::Icons, MOST));
  }

  #[test]
  fn ways_are_read_back_and_those_of_earlier_versions_too() {
    assert!(ORDER.into_iter().all(|mode| Mode::read(mode.key()) == Some(mode)));
    assert_eq!((Mode::read("grid"), Mode::read("list"), Mode::read("?")), (Some(Mode::Icons), Some(Mode::Details), None));
  }
}
