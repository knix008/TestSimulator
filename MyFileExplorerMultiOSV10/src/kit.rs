//! The drawing tools every window uses: icons, text in its place, buttons, text boxes and
//! scroll bars. Everything has a rectangle worked out beforehand; nothing flows by itself.

use crate::icons;
use crate::look::{bold, fade, Look};
use egui::text::{CCursor, CCursorRange, LayoutJob, TextWrapping};
use egui::{Color32, ColorImage, CornerRadius, CursorIcon, FontFamily, FontId, Galley, Id, Pos2, Rect, Response, Sense, Shape, Stroke, StrokeKind, TextureHandle, TextureId, TextureOptions, Vec2, WidgetInfo};
use resvg::tiny_skia::{Pixmap, Transform};
use resvg::usvg;
use std::collections::HashMap;
use std::sync::Arc;

pub const WHOLE: Rect = Rect { min: Pos2::ZERO, max: Pos2 { x: 1.0, y: 1.0 } };
const LOGO: &[u8] = include_bytes!("../assets/icon.png");

pub fn rect(x: f32, y: f32, width: f32, height: f32) -> Rect {
  Rect::from_min_size(Pos2::new(x, y), Vec2::new(width, height))
}

// ---------------------------------------------------------------------------------------
// Pictures

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Pic {
  /// Drawn in the colour of the text.
  Line(&'static str),
  Color(&'static str),
  Logo,
}

/// Icons already drawn, for one window at its scale.
#[derive(Default)]
pub struct Art {
  drawn: HashMap<(Pic, u32, bool), (TextureHandle, u32)>,
  pass: u32,
}

/// Icons above this many pixels are kept only while they are on screen.
const LARGE: u32 = 64;

impl Art {
  fn get(&mut self, ctx: &egui::Context, pic: Pic, pixels: u32, grey: bool) -> TextureId {
    let pass = self.pass;
    let (texture, used) = self.drawn.entry((pic, pixels, grey)).or_insert_with(|| {
      let mut image = picture(pic, pixels).unwrap_or_else(|| ColorImage::filled([1, 1], Color32::TRANSPARENT));
      if grey {
        let pale = image.pixels().iter().map(|p| {
          let light = (p.r() as f32 * 0.2126 + p.g() as f32 * 0.7152 + p.b() as f32 * 0.0722).round() as u8;
          Color32::from_rgba_premultiplied(light, light, light, p.a())
        });
        image = ColorImage::new(image.resolution(), pale.collect());
      }
      (ctx.load_texture("icon", image, TextureOptions::LINEAR), pass)
    });
    *used = pass;
    texture.id()
  }

  /// Everything has been drawn once more: large icons that were not among it are let go.
  pub fn tidy(&mut self) {
    let pass = self.pass;
    self.drawn.retain(|(_, pixels, _), (_, used)| *pixels <= LARGE || *used == pass);
    self.pass = pass.wrapping_add(1);
  }

  pub fn clear(&mut self) {
    self.drawn.clear();
  }
}

pub fn body(pic: Pic) -> Option<&'static str> {
  let find = |list: &'static [(&str, &str)], name: &str| list.iter().find(|(own, _)| *own == name).map(|(_, body)| *body);
  match pic {
    Pic::Line(name) => find(icons::LINE, name),
    Pic::Color(name) => find(icons::COLOR, name),
    Pic::Logo => None,
  }
}

/// `pixels` wide and high, on nothing.
fn picture(pic: Pic, pixels: u32) -> Option<ColorImage> {
  let side = pixels.max(1);
  if pic == Pic::Logo {
    let logo = image::load_from_memory(LOGO).ok()?.resize_exact(side, side, image::imageops::FilterType::Lanczos3).to_rgba8();
    return Some(ColorImage::from_rgba_unmultiplied([side as usize; 2], &logo));
  }
  let style = if matches!(pic, Pic::Line(_)) { r##"stroke="#fff" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round""## } else { "" };
  let text = format!(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" {style}>{}</svg>"##, body(pic)?);
  let tree = usvg::Tree::from_str(&text, &usvg::Options::default(), &usvg::Resolvers::default()).ok()?;
  let mut pixmap = Pixmap::new(side, side)?;
  let scale = side as f32 / tree.size().width();
  resvg::render(&tree, Transform::from_scale(scale, scale), &mut pixmap.as_mut());
  Some(ColorImage::from_rgba_premultiplied([side as usize; 2], pixmap.data()))
}

// ---------------------------------------------------------------------------------------
// The kit

/// Something on screen that a test can look for.
#[derive(Clone, Debug, serde::Serialize)]
pub struct Node {
  pub name: String,
  pub text: String,
  /// Left, top, width, height.
  pub at: [f32; 4],
  pub on: bool,
  pub off: bool,
  /// Its text did not fit.
  pub cut: bool,
}

#[derive(Clone, Copy)]
pub struct Font {
  pub size: f32,
  pub color: Color32,
  pub bold: bool,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Side {
  Left,
  Middle,
  Right,
}

pub struct Kit<'a> {
  pub ui: &'a mut egui::Ui,
  pub look: &'a Look,
  pub art: &'a mut Art,
  pub nodes: &'a mut Vec<Node>,
  /// A text box has the keyboard.
  pub typing: &'a mut bool,
  /// Someone reads the window through the system's accessibility services.
  pub read_out: bool,
}

/// How a button is drawn and what it says about itself.
#[derive(Clone, Copy, Default)]
pub struct Press<'a> {
  pub hint: &'a str,
  pub off: bool,
  /// None for a button that is not a switch.
  pub on: Option<bool>,
}

pub struct Typed {
  pub changed: bool,
  pub enter: bool,
  pub escape: bool,
  pub down: bool,
  /// It had the keyboard and has lost it, for whatever reason.
  pub left: bool,
}

impl Kit<'_> {
  pub fn font(&self, size: f32, color: Color32) -> Font {
    Font { size, color, bold: false }
  }

  pub fn strong(&self, size: f32, color: Color32) -> Font {
    Font { size, color, bold: true }
  }

  pub fn note(&mut self, name: impl Into<String>, at: Rect, text: impl Into<String>) -> &mut Node {
    let node = Node { name: name.into(), text: text.into(), at: [at.min.x, at.min.y, at.width(), at.height()], on: false, off: false, cut: false };
    self.nodes.push(node);
    self.nodes.last_mut().expect("just pushed")
  }

  // ---- Shapes

  pub fn fill(&self, at: Rect, radius: impl Into<CornerRadius>, color: Color32) {
    self.ui.painter().rect_filled(at, radius, color);
  }

  pub fn frame(&self, at: Rect, radius: impl Into<CornerRadius>, width: f32, color: Color32) {
    self.ui.painter().rect_stroke(at, radius, Stroke::new(width, color), StrokeKind::Inside);
  }

  /// A surface with a thin edge, as under text boxes.
  pub fn panel(&self, at: Rect, radius: f32) {
    self.fill(at, radius, self.look.surface);
    self.frame(at, radius, 1.0, self.look.line);
  }

  pub fn line(&self, at: Rect) {
    self.fill(at, 0.0, self.look.line);
  }

  pub fn shape(&self, shape: impl Into<Shape>) {
    self.ui.painter().add(shape);
  }

  /// Everything drawn by `draw` stays within `at`.
  pub fn clip<T>(&mut self, at: Rect, draw: impl FnOnce(&mut Self) -> T) -> T {
    let before = self.ui.clip_rect();
    self.ui.set_clip_rect(before.intersect(at));
    let out = draw(self);
    self.ui.set_clip_rect(before);
    out
  }

  pub fn pic(&mut self, pic: Pic, at: Rect, opacity: f32) {
    self.pic_as(pic, at, opacity, false);
  }

  fn pic_as(&mut self, pic: Pic, at: Rect, opacity: f32, grey: bool) {
    let scale = self.ui.ctx().pixels_per_point();
    let pixels = (at.width() * scale).round() as u32;
    let id = self.art.get(self.ui.ctx(), pic, pixels, grey);
    // On whole pixels, or a thin line smears over two.
    let min = Pos2::new((at.min.x * scale).round() / scale, (at.min.y * scale).round() / scale);
    let at = Rect::from_min_size(min, Vec2::splat(pixels as f32 / scale));
    self.ui.painter().image(id, at, WHOLE, fade(Color32::WHITE, opacity));
  }

  pub fn tinted(&mut self, name: &'static str, at: Rect, color: Color32) {
    let scale = self.ui.ctx().pixels_per_point();
    let pixels = (at.width() * scale).round() as u32;
    let id = self.art.get(self.ui.ctx(), Pic::Line(name), pixels, false);
    let min = Pos2::new((at.min.x * scale).round() / scale, (at.min.y * scale).round() / scale);
    self.ui.painter().image(id, Rect::from_min_size(min, Vec2::splat(pixels as f32 / scale)), WHOLE, color);
  }

  // ---- Text

  /// `rows` 0 for as many as it takes.
  pub fn layout(&self, text: &str, font: Font, width: f32, rows: usize, side: Side) -> Arc<Galley> {
    let family = if font.bold { bold() } else { FontFamily::Proportional };
    let mut job = LayoutJob::simple(text.to_string(), FontId::new(font.size, family), font.color, width);
    if rows > 0 {
      job.wrap = TextWrapping { max_width: width, max_rows: rows, break_anywhere: rows == 1, overflow_character: Some('…') };
    }
    job.halign = match side {
      Side::Left => egui::Align::Min,
      Side::Middle => egui::Align::Center,
      Side::Right => egui::Align::Max,
    };
    self.ui.painter().layout_job(job)
  }

  pub fn width(&self, text: &str, font: Font) -> f32 {
    self.layout(text, font, f32::INFINITY, 0, Side::Left).size().x
  }

  /// One line in the middle of `at`, cut short with "…" where it does not fit. True when cut.
  pub fn text(&self, at: Rect, side: Side, text: &str, font: Font) -> bool {
    if at.width() < 1.0 || text.is_empty() {
      return false;
    }
    let galley = self.layout(text, font, at.width() + 0.5, 1, Side::Left);
    let size = galley.size();
    let x = match side {
      Side::Left => at.min.x,
      Side::Middle => at.center().x - size.x / 2.0,
      Side::Right => at.max.x - size.x,
    };
    let cut = galley.elided;
    self.ui.painter().galley(Pos2::new(x, at.center().y - size.y / 2.0), galley, font.color);
    cut
  }

  /// Wrapped lines from the top left; returns their height.
  pub fn words(&self, at: Pos2, width: f32, text: &str, font: Font) -> f32 {
    let galley = self.layout(text, font, width, 0, Side::Left);
    let height = galley.size().y;
    self.ui.painter().galley(at, galley, font.color);
    height
  }

  // ---- Buttons

  /// The part of a button that is not seen: pressing, the pointer, focus, and its name for
  /// screen readers and tests.
  pub fn press(&mut self, name: &str, at: Rect, words: &str, opts: Press) -> Response {
    let sense = if opts.off { Sense::hover() } else { Sense::click() };
    let response = self.ui.interact(at, Id::unique(name), sense);
    let kind = egui::accesskit::Role::Button;
    let on = opts.on;
    response.widget_info(|| match on {
      Some(on) => WidgetInfo::selected(kind, !opts.off, on, words),
      None => WidgetInfo::labeled(kind, !opts.off, words),
    });
    let node = self.note(name, at, words);
    (node.on, node.off) = (on.unwrap_or(false), opts.off);
    if response.has_focus() {
      self.frame(at, 8.0, 2.0, self.look.accent);
    }
    let response = if opts.off { response } else { response.on_hover_cursor(CursorIcon::PointingHand) };
    if opts.hint.is_empty() { response } else { response.on_hover_text(opts.hint) }
  }

  /// A square button with a picture.
  pub fn tool(&mut self, name: &str, at: Rect, pic: Pic, words: &str, opts: Press) -> bool {
    let hint = if opts.hint.is_empty() { words } else { opts.hint };
    let response = self.press(name, at, words, Press { hint, ..opts });
    let danger = name == "tool:close";
    let hover = response.hovered() && !opts.off;
    if hover && danger {
      self.fill(at, 8.0, crate::look::hex("#e5484d"));
    } else if hover || opts.on == Some(true) {
      self.fill(at, 8.0, self.look.strong);
    }
    if opts.on == Some(true) {
      let foot = Rect::from_min_max(Pos2::new(at.min.x + 5.0, at.max.y - 2.0), Pos2::new(at.max.x - 5.0, at.max.y));
      self.fill(foot, 1.0, self.look.accent);
    }
    let opacity = if opts.off { 0.35 } else { 1.0 };
    match pic {
      Pic::Line(line) => {
        let color = if hover && danger { Color32::WHITE } else { fade(self.look.text, opacity) };
        self.tinted(line, Rect::from_center_size(at.center(), Vec2::splat(16.0)), color);
      }
      _ => self.pic_as(pic, Rect::from_center_size(at.center(), Vec2::splat(18.0)), opacity, opts.off),
    }
    response.clicked()
  }

  // ---- Sliders

  /// Moved by the pointer or the arrow keys, in steps of `step`. True when it was.
  pub fn slider(&mut self, name: &str, words: &str, track: Rect, (low, high, step): (u32, u32, u32), own: &mut u32) -> bool {
    let grip = track.expand2(Vec2::new(8.0, 12.0));
    let id = Id::unique(("slider", name));
    let response = self.ui.interact(grip, id, Sense::click_and_drag()).on_hover_cursor(CursorIcon::PointingHand);
    let before = *own;
    let steps = ((high - low) / step) as f32;
    if let Some(pos) = response.interact_pointer_pos().filter(|_| response.is_pointer_button_down_on()) {
      let part = ((pos.x - track.min.x) / track.width()).clamp(0.0, 1.0);
      *own = low + (part * steps).round() as u32 * step;
    }
    if response.has_focus() {
      self.ui.memory_mut(|m| m.set_focus_lock_filter(id, egui::EventFilter { horizontal_arrows: true, ..Default::default() }));
      let moved = self.ui.input(|i| i.num_presses(egui::Key::ArrowRight) as i64 - i.num_presses(egui::Key::ArrowLeft) as i64);
      *own = (*own as i64 + moved * step as i64).clamp(low as i64, high as i64) as u32;
      self.frame(grip, 8.0, 2.0, self.look.accent);
    }
    let value = *own;
    response.widget_info(|| WidgetInfo::slider(true, value as f64, words));
    let part = (value - low) as f32 / (high - low) as f32;
    self.fill(track, 2.0, self.look.strong);
    self.fill(rect(track.min.x, track.min.y, track.width() * part, track.height()), 2.0, self.look.accent);
    self.ui.painter().circle_filled(Pos2::new(track.min.x + track.width() * part, track.center().y), 7.0, self.look.accent);
    self.note(name, grip, value.to_string());
    value != before
  }

  // ---- Text boxes

  pub fn field(&mut self, name: &str, at: Rect, text: &mut String, hint: &str, font: Font, focus: Option<(usize, usize)>) -> Typed {
    let id = Id::unique(name);
    if let Some((from, to)) = focus {
      let mut state = egui::TextEdit::load_state(self.ui.ctx(), id).unwrap_or_default();
      state.cursor.set_char_range(Some(CCursorRange::two(CCursor::new(from), CCursor::new(to))));
      state.store(self.ui.ctx(), id);
      self.ui.memory_mut(|m| m.request_focus(id));
    }
    // Escape takes the keyboard away before anything is drawn, so what was so last time counts too.
    let kept = Id::unique((name, "had"));
    let had = self.ui.memory(|m| m.has_focus(id)) || focus.is_some() || self.ui.data(|d| d.get_temp(kept)).unwrap_or(false);
    let height = self.ui.fonts_mut(|f| f.row_height(&FontId::proportional(font.size)));
    let top = ((at.height() - height) / 2.0).max(0.0);
    let look = self.look;
    let edit = egui::TextEdit::singleline(text)
      .id(id)
      .frame(egui::Frame::NONE)
      .margin(egui::Margin { left: 0, right: 0, top: 0, bottom: 0 })
      .font(FontId::proportional(font.size))
      .text_color(font.color)
      .hint_text(egui::RichText::new(hint).color(look.muted).size(font.size))
      .desired_width(at.width());
    let place = Rect::from_min_size(Pos2::new(at.min.x, at.min.y + top), Vec2::new(at.width(), height));
    let response = self.clip(at, |kit| kit.ui.put(place, edit));
    let words = text.clone();
    let node = self.note(name, at, words);
    let has = response.has_focus();
    node.on = has;
    self.ui.data_mut(|d| d.insert_temp(kept, has));
    *self.typing |= has;
    let key = |key| had && self.ui.input(|i| i.key_pressed(key));
    Typed { changed: response.changed(), enter: key(egui::Key::Enter), escape: key(egui::Key::Escape), down: key(egui::Key::ArrowDown), left: response.lost_focus() }
  }

  // ---- Scrolling

  /// A bar at the right edge, or at the lower one when things go `across`, and the wheel over
  /// `area`. `at` is how far along one is.
  pub fn scroll(&mut self, name: &str, area: Rect, content: f64, across: bool, at: &mut f64) {
    let sight = if across { area.width() } else { area.height() };
    let most = (content - sight as f64).max(0.0);
    if self.ui.rect_contains_pointer(area) {
      let wheel = self.ui.input(|i| if i.modifiers.command { 0.0 } else { i.smooth_scroll_delta().y + if across { i.smooth_scroll_delta().x } else { 0.0 } });
      *at -= wheel as f64;
    }
    if most > 0.5 {
      let track = Rect::from_min_max(if across { Pos2::new(area.min.x, area.max.y - 10.0) } else { Pos2::new(area.max.x - 10.0, area.min.y) }, area.max);
      let start = if across { track.min.x } else { track.min.y };
      let length = (sight as f64 / content * sight as f64).max(28.0) as f32;
      let room = sight - length;
      let response = self.ui.interact(track, Id::unique((name, "bar")), Sense::CLICK | Sense::DRAG);
      let held = Id::unique((name, "held"));
      if let Some(pointer) = response.interact_pointer_pos().filter(|_| response.is_pointer_button_down_on()) {
        let pointer = if across { pointer.x } else { pointer.y };
        let top = start + (*at / most) as f32 * room;
        if self.ui.input(|i| i.pointer.any_pressed()) {
          // Beside the thumb: it jumps there and is held by its middle.
          let inside = pointer >= top && pointer <= top + length;
          self.ui.data_mut(|d| d.insert_temp(held, if inside { pointer - top } else { length / 2.0 }));
        }
        let grip = self.ui.data_mut(|d| d.get_temp(held)).unwrap_or(length / 2.0);
        *at = ((pointer - grip - start) / room.max(1.0)) as f64 * most;
      }
      *at = at.clamp(0.0, most);
      let top = start + (*at / most) as f32 * room;
      let thumb = if across { rect(top + 2.0, track.min.y + 2.0, length - 4.0, 6.0) } else { rect(track.min.x + 2.0, top + 2.0, 6.0, length - 4.0) };
      let color = if response.hovered() || response.is_pointer_button_down_on() { self.look.muted } else { self.look.strong };
      self.fill(thumb, 3.0, color);
    }
    *at = at.clamp(0.0, most);
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn every_picture_can_be_drawn() {
    let all = icons::LINE.iter().map(|(n, _)| Pic::Line(n)).chain(icons::COLOR.iter().map(|(n, _)| Pic::Color(n))).chain([Pic::Logo]);
    for pic in all {
      let image = picture(pic, 18).unwrap_or_else(|| panic!("{:?}", body(pic)));
      let inked = image.pixels().iter().filter(|p| p.a() > 60).count();
      assert!(image.resolution() == [18, 18] && inked >= 6, "{:?}: {inked} pixels", body(pic));
    }
  }
}
