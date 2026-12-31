//! Where windows go, in plain numbers. Every rectangle is in physical pixels.

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Rect {
  pub x: f64,
  pub y: f64,
  pub width: f64,
  pub height: f64,
}

impl Rect {
  pub fn new(x: f64, y: f64, width: f64, height: f64) -> Self {
    Rect { x, y, width, height }
  }

  fn right(&self) -> f64 {
    self.x + self.width
  }

  fn bottom(&self) -> f64 {
    self.y + self.height
  }

  fn overlap(&self, other: &Rect) -> f64 {
    let width = self.right().min(other.right()) - self.x.max(other.x);
    let height = self.bottom().min(other.bottom()) - self.y.max(other.y);
    if width > 0.0 && height > 0.0 { width * height } else { 0.0 }
  }
}

/// Enough of the title row is on a display that the window can be grabbed.
pub fn is_reachable(window: &Rect, areas: &[Rect]) -> bool {
  let title = Rect { width: window.width.min(140.0), height: window.height.min(40.0), ..*window };
  areas.iter().any(|area| title.overlap(area) >= 600.0)
}

/// The display a rectangle is mostly on, or else the nearest one.
pub fn area_for(areas: &[Rect], rect: &Rect) -> Rect {
  let far = |a: &Rect| {
    let (cx, cy) = (rect.x + rect.width / 2.0, rect.y + rect.height / 2.0);
    let dx = (a.x - cx).max(cx - a.right()).max(0.0);
    let dy = (a.y - cy).max(cy - a.bottom()).max(0.0);
    dx * dx + dy * dy
  };
  areas
    .iter()
    .max_by(|a, b| a.overlap(rect).total_cmp(&b.overlap(rect)).then_with(|| far(b).total_cmp(&far(a))))
    .copied()
    .unwrap_or(Rect::new(0.0, 0.0, 1920.0, 1040.0))
}

pub fn center(width: f64, height: f64, area: &Rect) -> Rect {
  keep_inside(Rect::new(area.x + (area.width - width) / 2.0, area.y + (area.height - height) / 2.0, width, height), area)
}

/// Slides a rectangle back onto the display without changing its size.
pub fn keep_inside(rect: Rect, area: &Rect) -> Rect {
  let x = rect.x.min(area.right() - rect.width).max(area.x);
  let y = rect.y.min(area.bottom() - rect.height).max(area.y);
  Rect { x: x.round(), y: y.round(), ..rect }
}

/// Beside its owner so both stay visible: right, left, below, above, or at the far edge.
pub fn beside(owner: &Rect, width: f64, height: f64, gap: f64, area: &Rect) -> Rect {
  let middle_x = owner.x + (owner.width - width) / 2.0;
  let spots = [
    (owner.right() + gap, owner.y),
    (owner.x - width - gap, owner.y),
    (middle_x, owner.bottom() + gap),
    (middle_x, owner.y - height - gap),
  ];
  for (index, (x, y)) in spots.into_iter().enumerate() {
    // Level with the owner's top where that fits, otherwise slid along its side.
    let spot = keep_inside(Rect::new(x, y, width, height), area);
    let clear = if index < 2 { spot.x == x.round() } else { spot.y == y.round() };
    if clear {
      return spot;
    }
  }
  let on_left = owner.x + owner.width / 2.0 <= area.x + area.width / 2.0;
  keep_inside(Rect::new(if on_left { area.right() - width } else { area.x }, owner.y, width, height), area)
}

/// A menu at a point: down and right of it, flipped up where there is no room below.
pub fn menu_at(x: f64, y: f64, width: f64, height: f64, area: &Rect) -> Rect {
  let y = if y + height > area.bottom() && y - height >= area.y { y - height } else { y };
  keep_inside(Rect::new(x, y, width, height), area)
}

/// The tray's menu, against the icon on whichever side of the screen the bar is.
pub fn menu_at_tray(icon: &Rect, width: f64, height: f64, area: &Rect) -> Rect {
  let above = icon.y + icon.height / 2.0 > area.y + area.height / 2.0;
  let y = if above { icon.y.min(area.bottom()) - height } else { icon.bottom().max(area.y) };
  keep_inside(Rect::new(icon.x, y, width, height), area)
}

#[cfg(test)]
mod tests {
  use super::*;

  const AREA: Rect = Rect { x: 0.0, y: 0.0, width: 1920.0, height: 1040.0 };
  const LEFT: Rect = Rect { x: -1600.0, y: 0.0, width: 1600.0, height: 900.0 };

  #[test]
  fn a_window_off_every_display_is_noticed() {
    assert!(is_reachable(&Rect::new(-1500.0, 10.0, 800.0, 500.0), &[AREA, LEFT]));
    assert!(!is_reachable(&Rect::new(-1500.0, 10.0, 800.0, 500.0), &[AREA]));
    assert!(!is_reachable(&Rect::new(100.0, -300.0, 800.0, 500.0), &[AREA]));
    assert!(!is_reachable(&Rect::new(1915.0, 100.0, 800.0, 500.0), &[AREA]));
  }

  #[test]
  fn the_right_display_is_chosen() {
    assert_eq!(area_for(&[AREA, LEFT], &Rect::new(-700.0, 0.0, 800.0, 500.0)), LEFT);
    assert_eq!(area_for(&[LEFT, AREA], &Rect::new(3000.0, 200.0, 1.0, 1.0)), AREA);
    assert_eq!(area_for(&[], &Rect::default()).width, 1920.0);
  }

  #[test]
  fn a_dialog_stands_beside_its_window() {
    let place = |x: f64, width: f64| beside(&Rect::new(x, 100.0, width, 500.0), 500.0, 600.0, 12.0, &AREA);
    assert_eq!(place(100.0, 800.0), Rect::new(912.0, 100.0, 500.0, 600.0));
    assert_eq!(place(1100.0, 800.0), Rect::new(588.0, 100.0, 500.0, 600.0));
    // No room on any side: the far edge, still whole on the display.
    assert_eq!(place(300.0, 1400.0).x, 0.0);
    let low = beside(&Rect::new(100.0, 900.0, 800.0, 500.0), 500.0, 600.0, 12.0, &AREA);
    assert_eq!((low.x, low.y), (912.0, 440.0));
  }

  #[test]
  fn menus_stay_on_the_display() {
    assert_eq!(menu_at(100.0, 100.0, 200.0, 300.0, &AREA), Rect::new(100.0, 100.0, 200.0, 300.0));
    assert_eq!(menu_at(1900.0, 1000.0, 200.0, 300.0, &AREA), Rect::new(1720.0, 700.0, 200.0, 300.0));
    assert_eq!(menu_at_tray(&Rect::new(1800.0, 1045.0, 24.0, 24.0), 200.0, 300.0, &AREA), Rect::new(1720.0, 740.0, 200.0, 300.0));
    let below_bar = Rect::new(0.0, 25.0, 1920.0, 1055.0);
    assert_eq!(menu_at_tray(&Rect::new(900.0, 0.0, 24.0, 24.0), 200.0, 300.0, &below_bar), Rect::new(900.0, 25.0, 200.0, 300.0));
  }
}
