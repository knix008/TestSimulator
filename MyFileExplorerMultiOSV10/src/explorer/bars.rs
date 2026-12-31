//! Everything around the files: title and tabs, address and search, commands, places and
//! drives, running work, and the line at the foot.

use super::layout::{Mode, LEAST, MOST, STEP};
use super::view::View;
use super::{tab_name, About, Act, Control, Drop, Page, Shared};
use crate::format::{count, name_of, size};
use crate::kit::{rect, Kit, Pic, Press, Side};
use crate::look::fade;
use crate::menus::corner;
use crate::words::{fill, t};
use egui::{Color32, CursorIcon, Event, Id, PointerButton, Pos2, Rect, Sense, Vec2};
use std::sync::atomic::Ordering::Relaxed;
use std::time::{Duration, Instant};
use winit::window::ResizeDirection;

const TITLE: f32 = 42.0;
const PLACE: f32 = 36.0;
const TOOLS_HEIGHT: f32 = 38.0;
const SIDEBAR: f32 = 172.0;
const FOOT: f32 = 26.0;
const JOB: f32 = 34.0;
const GAP: f32 = 6.0;
const TAB: f32 = 150.0;
const DOUBLE: Duration = Duration::from_millis(500);
/// Below this width the command bar moves closer together, so that every button stays.
const NARROW: f32 = 740.0;
pub const RADIUS: f32 = 18.0;

/// Kinds of commands, each set apart by a line: (command, icon, shortcut).
type Tool = (&'static str, &'static str, &'static str);
pub const TOOLS: &[&[Tool]] = &[
  &[("undo", "undo", "Ctrl+Z"), ("redo", "redo", "Ctrl+Y")],
  &[("newFolder", "newFolder", "Ctrl+Shift+N"), ("newFile", "newFile", "")],
  &[("cut", "cut", "Ctrl+X"), ("copy", "copy", "Ctrl+C"), ("paste", "paste", "Ctrl+V")],
  &[("rename", "rename", "F2"), ("remove", "trash", "Delete"), ("copyPath", "link", "Ctrl+Shift+C"), ("properties", "info", "Alt+Enter")],
  &[("selectAll", "selectAll", "Ctrl+A"), ("showHidden", "eye", "Ctrl+H"), ("favorite", "star", ""), ("terminal", "terminal", "")],
  &[("viewDetails", "viewDetails", "Ctrl+Shift+6"), ("viewLarge", "viewLarge", "Ctrl+Shift+2"), ("viewMedium", "viewMedium", "Ctrl+Shift+3"), ("viewSmall", "viewSmall", "Ctrl+Shift+4"), ("view", "view", "")],
  &[("settings", "settings", "Ctrl+,"), ("about", "about", "")],
];

impl Page {
  pub(super) fn bars(&mut self, kit: &mut Kit, shared: &Shared, acts: &mut Vec<Act>) {
    let screen = kit.ui.ctx().content_rect();
    if let Some(wallpaper) = &self.wallpaper {
      let picture = wallpaper.resolution_vec2();
      // As large as it takes to cover the window, and cut off evenly on both sides.
      let part = (screen.width() / picture.x).max(screen.height() / picture.y);
      let seen = screen.size() / (picture * part);
      let uv = Rect::from_center_size(Pos2::new(0.5, 0.5), seen);
      kit.ui.painter().image(wallpaper.id(), screen, uv, fade(Color32::WHITE, shared.settings.wallpaper_opacity as f32 / 100.0));
    }
    let root = if self.maximized { screen } else { screen.shrink(1.0) };
    let right = root.max.x;
    let jobs: Vec<_> = shared.jobs.iter().filter(|job| job.is_shown(self.slot_id())).collect();
    let mut y = root.min.y;
    self.title(kit, Rect::from_min_max(root.min, Pos2::new(right, y + TITLE)), shared, acts);
    y += TITLE;
    self.place(kit, Rect::from_min_max(Pos2::new(root.min.x, y), Pos2::new(right, y + PLACE)), acts);
    y += PLACE;
    kit.line(rect(root.min.x, y, root.width(), 1.0));
    self.tools(kit, Rect::from_min_max(Pos2::new(root.min.x, y), Pos2::new(right, y + TOOLS_HEIGHT)), shared, acts);
    y += TOOLS_HEIGHT;
    let foot = Rect::from_min_max(Pos2::new(root.min.x, root.max.y - FOOT), root.max);
    let bottom = foot.min.y - jobs.len() as f32 * JOB;
    kit.line(rect(root.min.x, y, root.width(), 1.0));
    kit.line(rect(root.min.x, bottom - 1.0, root.width(), 1.0));
    let mut body = Rect::from_min_max(Pos2::new(root.min.x, y + 1.0), Pos2::new(right, bottom - 1.0));
    if self.slot.sidebar {
      let side = Rect::from_min_max(body.min, Pos2::new(body.min.x + SIDEBAR, body.max.y));
      self.sidebar(kit, side, shared, acts);
      body.min.x = side.max.x;
    }
    self.files = body;
    let order = if self.search.is_active() { self.search.order.clone() } else { Some((self.slot.sort.clone(), self.slot.descending)) };
    let order = order.as_ref().map(|(sort, descending)| (sort.as_str(), *descending));
    self.view.draw(kit, body, shared, order, &self.note, &mut self.drops, acts);
    for (i, job) in jobs.iter().enumerate() {
      let at = rect(root.min.x, bottom + i as f32 * JOB, root.width(), JOB);
      let done = job.progress.done.load(Relaxed);
      let total = job.progress.total.load(Relaxed);
      let name = job.progress.current.lock().map(|name| name.clone()).unwrap_or_default();
      let stop = rect(at.max.x - 36.0, at.min.y + 3.0, 28.0, 28.0);
      let bar = rect(stop.min.x - 130.0, at.center().y - 3.0, 120.0, 6.0);
      let sizes = if total > 0 { format!("{} / {}", size(done), size(total)) } else { String::new() };
      let muted = kit.font(13.0, kit.look.muted);
      let wide = kit.width(&sizes, muted);
      kit.text(rect(bar.min.x - 10.0 - wide, at.min.y, wide, JOB), Side::Left, &sizes, muted);
      kit.text(Rect::from_min_max(Pos2::new(at.min.x + 14.0, at.min.y), Pos2::new(bar.min.x - 20.0 - wide, at.max.y)), Side::Left, &format!("{} {name}", job.title), kit.font(13.0, kit.look.text));
      kit.note(format!("job:{}", job.id), at, &*job.title);
      kit.fill(bar, 3.0, kit.look.strong);
      let part = if total > 0 { (done as f32 / total as f32).min(1.0) } else { 1.0 };
      kit.fill(rect(bar.min.x, bar.min.y, bar.width() * part, 6.0), 3.0, fade(kit.look.accent, if total > 0 { 1.0 } else { 0.45 }));
      if kit.tool(&format!("job-stop:{}", job.id), stop, Pic::Line("close"), t("cancel"), Press::default()) {
        acts.push(Act::CancelJob(job.id));
      }
      kit.line(rect(at.min.x, at.max.y - 1.0, at.width(), 1.0));
    }
    self.foot(kit, foot, shared, acts);
    self.mark_target(kit);
    self.toast_box(kit, screen);
    self.view.ghost(kit, screen);
    if !self.maximized {
      kit.frame(screen, corner(RADIUS), 1.0, kit.look.line);
      edges(kit, screen, acts);
    }
  }

  fn slot_id(&self) -> u64 {
    self.slot.number()
  }

  // ---- Title and tabs

  fn title(&mut self, kit: &mut Kit, bar: Rect, shared: &Shared, acts: &mut Vec<Act>) {
    let ground = kit.ui.interact(bar, Id::unique("title"), Sense::CLICK | Sense::DRAG);
    let top = bar.min.y + 7.0;
    let right = bar.max.x - 8.0;
    let button = |x: f32| rect(x, top, 28.0, 28.0);
    kit.pic(Pic::Logo, rect(bar.min.x + 12.0, bar.center().y - 9.0, 18.0, 18.0), 1.0);

    let window = right - 88.0;
    let max = if self.maximized { ("restore", "restore") } else { ("max", "maximize") };
    for (x, icon, word, control) in [(0.0, "min", "minimize", Control::Minimize), (30.0, max.0, max.1, Control::Maximize), (60.0, "close", "close", Control::Close)] {
      if kit.tool(&format!("tool:{word}"), button(window + x), Pic::Line(icon), t(word), Press::default()) {
        acts.push(Act::Control(control));
      }
    }
    kit.line(rect(window - 7.0, bar.center().y - 9.0, 1.0, 18.0));
    let program = window - 13.0 - 28.0;
    let menu = button(program);
    if kit.tool("tool:menu", menu, Pic::Line("dots"), t("menu"), Press::default()) {
      acts.push(Act::Menu(About::Program, Pos2::new(menu.min.x, menu.max.y + 2.0)));
    }

    let font = kit.strong(13.0, kit.look.text);
    let wide = kit.width(crate::TITLE, font).ceil() + 1.0;
    let name = rect(bar.min.x + 36.0, bar.min.y, wide, bar.height());
    let cut = kit.text(name, Side::Left, crate::TITLE, font);
    kit.note("title", name, crate::TITLE).cut = cut;
    let left = name.max.x + 12.0;
    let room = program - GAP - 12.0 - GAP - left - GAP - 28.0;
    // In a narrow window one tab still fits whole between the buttons that move them.
    let longest = TAB.min((room - 60.0).max(70.0));
    let many = self.tabs.len() > 1;
    let widths: Vec<f32> = self.tabs.iter().map(|tab| {
      let name = kit.width(&tab_name(&tab.path, &shared.home), kit.strong(13.0, kit.look.text));
      (name.ceil() + if many { 38.0 } else { 20.0 }).min(longest)
    }).collect();
    let content = widths.iter().sum::<f32>() + 3.0 * (widths.len() as f32 - 1.0);
    let crowded = content > room;
    let shown = if crowded { room - 60.0 } else { content }.max(0.0);
    let strip = rect(left, top, shown, 28.0);
    let most = (content - shown).max(0.0);
    if crowded && kit.ui.rect_contains_pointer(strip) {
      let wheel = kit.ui.input(|i| i.smooth_scroll_delta());
      self.tab_scroll -= wheel.x + wheel.y;
    }
    if std::mem::take(&mut self.show_active) {
      let start = widths[..self.active].iter().map(|w| w + 3.0).sum::<f32>();
      self.tab_scroll = self.tab_scroll.min(start).max(start + widths[self.active] - shown);
    }
    self.tab_scroll = self.tab_scroll.clamp(0.0, most);
    let mut x = left - self.tab_scroll;
    kit.clip(strip, |kit| {
      for (i, width) in widths.iter().enumerate() {
        let at = rect(x, top, *width, 28.0);
        x += width + 3.0;
        if at.intersects(strip) {
          self.one_tab(kit, i, at, strip, many, shared, acts);
        }
      }
    });
    let more = left + shown + GAP;
    if kit.tool("tool:newTab", button(more), Pic::Line("plus"), t("newTab"), Press::default()) {
      acts.push(Act::OpenTab(None));
    }
    if crowded {
      for (x, icon, word, step, end) in [(30.0, "back", "tabsLeft", -160.0, self.tab_scroll < 1.0), (60.0, "forward", "tabsRight", 160.0, self.tab_scroll >= most - 1.0)] {
        if kit.tool(&format!("tool:{word}"), button(more + x), Pic::Line(icon), t(word), Press { off: end, ..Press::default() }) {
          self.tab_scroll += step;
        }
      }
    }

    // The rest of the bar is the handle of the window.
    for event in kit.ui.input(|i| i.events.clone()) {
      if let Event::PointerButton { pos, button, pressed, .. } = event {
        if !bar.contains(pos) || !(ground.hovered() || ground.is_pointer_button_down_on()) {
          continue;
        }
        if button == PointerButton::Primary && pressed {
          let double = self.title_press.replace(Instant::now()).is_some_and(|at| at.elapsed() < DOUBLE);
          if double {
            self.title_press = None;
          }
          acts.push(Act::Control(if double { Control::Maximize } else { Control::Move }));
        }
        if button == PointerButton::Secondary && !pressed {
          acts.push(Act::Menu(About::Program, pos));
        }
      }
    }
  }

  fn one_tab(&mut self, kit: &mut Kit, i: usize, at: Rect, strip: Rect, many: bool, shared: &Shared, acts: &mut Vec<Act>) {
    let path = self.tabs[i].path.clone();
    let name = tab_name(&path, &shared.home);
    let active = i == self.active;
    let response = kit.press(&format!("tab:{i}"), at, &name, Press { hint: &path, off: false, on: Some(active) });
    let hovered = kit.ui.rect_contains_pointer(at);
    if active || hovered {
      kit.fill(at, 8.0, if active { kit.look.strong } else { kit.look.surface });
    }
    let color = if active || hovered { kit.look.text } else { kit.look.muted };
    let end = if many { 28.0 } else { 10.0 };
    kit.text(Rect::from_min_max(Pos2::new(at.min.x + 10.0, at.min.y), Pos2::new(at.max.x - end + 1.0, at.max.y)), Side::Left, &name, kit.strong(13.0, color));
    self.drops.push(Drop { at: at.intersect(strip), path });
    let mut closing = false;
    if many {
      let close = rect(at.max.x - 24.0, at.center().y - 9.0, 18.0, 18.0);
      let response = kit.press(&format!("tab-close:{i}"), close, t("closeTab"), Press { hint: t("closeTab"), ..Press::default() });
      closing = kit.ui.rect_contains_pointer(close);
      if response.hovered() {
        kit.fill(close, 5.0, kit.look.strong);
      }
      kit.tinted("close", close.shrink(3.5), fade(color, if response.hovered() { 1.0 } else { 0.6 }));
      if response.clicked() {
        acts.push(Act::CloseTab(i));
      }
    }
    if closing {
      return;
    }
    let pressed = |button| kit.ui.input(|input| input.pointer.button_pressed(button));
    if response.has_focus() && response.clicked() && !active || response.hovered() && pressed(PointerButton::Primary) && !active {
      acts.push(Act::ShowTab(i));
    } else if response.hovered() && pressed(PointerButton::Middle) {
      acts.push(Act::CloseTab(i));
    } else if response.secondary_clicked() {
      acts.push(Act::Menu(About::Tab(i), pointer(kit)));
    }
  }

  // ---- Address and search

  fn place(&mut self, kit: &mut Kit, bar: Rect, acts: &mut Vec<Act>) {
    let top = bar.min.y + 1.0;
    let mut x = bar.min.x + 8.0;
    if kit.tool("tool:sidebar", rect(x, top, 28.0, 28.0), Pic::Line("sidebar"), t("sidebar"), Press::default()) {
      acts.push(Act::Sidebar);
    }
    x += 28.0 + GAP;
    kit.line(rect(x, top + 5.0, 1.0, 18.0));
    x += 1.0 + GAP;
    let tab = self.tab();
    let top_folder = self.folder.as_ref().is_some_and(|folder| folder.path == tab.path && folder.parent.is_none());
    let moves = [("back", tab.before.is_empty(), Act::Travel(-1)), ("forward", tab.after.is_empty(), Act::Travel(1)), ("up", top_folder, Act::Up), ("refresh", false, Act::Run("refresh"))];
    for (word, off, act) in moves {
      if kit.tool(&format!("tool:{word}"), rect(x, top, 28.0, 28.0), Pic::Line(word), t(word), Press { off, ..Press::default() }) {
        acts.push(act);
      }
      x += 30.0;
    }
    x += GAP - 2.0;
    let rest = bar.max.x - 8.0 - x - GAP;
    let search = 190.0_f32.min(rest - 60.0).max(104.0);
    self.address(kit, rect(x, top, rest - search, 28.0), acts);
    self.search_box(kit, rect(bar.max.x - 8.0 - search, top, search, 28.0), acts);
  }

  fn address(&mut self, kit: &mut Kit, at: Rect, acts: &mut Vec<Act>) {
    kit.fill(at, 8.0, kit.look.surface);
    let font = kit.font(13.0, kit.look.text);
    if let Some((text, fresh)) = &mut self.address {
      kit.frame(at, 8.0, 1.0, kit.look.accent);
      let focus = std::mem::take(fresh).then(|| (0, text.chars().count()));
      let typed = kit.field("address", at.shrink2(Vec2::new(8.0, 1.0)), text, "", font, focus);
      if typed.enter {
        acts.push(Act::Address(text.clone()));
      }
      if typed.enter || typed.escape || typed.left {
        self.address = None;
      }
      return;
    }
    kit.frame(at, 8.0, 1.0, kit.look.line);
    let inner = at.shrink2(Vec2::new(4.0, 1.0));
    let ground = kit.ui.interact(inner, Id::unique("crumbs"), Sense::CLICK).on_hover_cursor(CursorIcon::Text);
    let own = [crate::files::listing::Crumb { name: self.here().to_string(), path: self.here().to_string() }];
    let known = self.folder.as_ref().filter(|folder| folder.path == own[0].path);
    let crumbs = known.map_or(&own[..], |folder| &folder.crumbs);
    let (whole, drops) = (own[0].path.as_str(), &mut self.drops);
    let last = crumbs.len() - 1;
    let more = kit.width("…", font) + 10.0 + 14.0;
    let widths: Vec<f32> = crumbs.iter().enumerate().map(|(i, crumb)| kit.width(&crumb.name, crumb_font(kit, i == last)) + if i == last { 11.0 } else { 24.0 }).collect();
    // The far end matters most: what does not fit is left out from the front.
    let mut first = 0;
    while first < last && widths[first..].iter().sum::<f32>() + if first > 0 { more } else { 0.0 } > inner.width() {
      first += 1;
    }
    let mut x = inner.min.x;
    let mut edit = ground.clicked();
    kit.clip(inner, |kit| {
      if first > 0 {
        let place = rect(x, inner.min.y, more - 14.0, inner.height());
        let response = kit.press("crumb:more", place, "…", Press { hint: whole, ..Press::default() });
        if response.hovered() {
          kit.fill(place, 6.0, kit.look.strong);
        }
        edit |= response.clicked();
        kit.text(place, Side::Middle, "…", font);
        kit.text(rect(place.max.x, inner.min.y, 14.0, inner.height()), Side::Middle, "›", kit.font(13.0, kit.look.muted));
        x += more;
      }
      for (i, crumb) in crumbs.iter().enumerate().skip(first) {
        let width = if i == last { widths[i].min(inner.max.x - x) } else { widths[i] - 14.0 };
        let place = rect(x, inner.min.y, width.max(0.0), inner.height());
        let response = kit.press(&format!("crumb:{i}"), place, &crumb.name, Press { hint: &crumb.path, ..Press::default() });
        if response.hovered() {
          kit.fill(place, 6.0, kit.look.strong);
        }
        if response.clicked() {
          acts.push(Act::Go(crumb.path.clone()));
        }
        let font = crumb_font(kit, i == last);
        let cut = kit.text(place.shrink2(Vec2::new(5.0, 0.0)), Side::Left, &crumb.name, font);
        if let Some(node) = kit.nodes.last_mut() {
          node.cut = cut;
        }
        drops.push(Drop { at: place, path: crumb.path.clone() });
        if i != last {
          kit.text(rect(place.max.x, inner.min.y, 14.0, inner.height()), Side::Middle, "›", kit.font(13.0, kit.look.muted));
        }
        x += widths[i];
      }
    });
    kit.note("crumb:last", at, crumbs[last].name.clone());
    if edit {
      self.edit_address();
    }
  }

  fn search_box(&mut self, kit: &mut Kit, at: Rect, acts: &mut Vec<Act>) {
    kit.fill(at, 8.0, kit.look.surface);
    let wide = self.slot.everywhere;
    let button = |x: f32| rect(x, at.min.y + 1.0, 26.0, 26.0);
    let scope = button(at.min.x + 1.0);
    let words = t(if wide { "scopeAll" } else { "scopeHere" });
    let response = kit.press("scope", scope, words, Press { hint: words, off: false, on: Some(wide) });
    if response.hovered() {
      kit.fill(scope, 7.0, kit.look.strong);
    }
    if response.clicked() {
      acts.push(Act::Scope);
    }
    kit.tinted(if wide { "all" } else { "here" }, scope.shrink(5.0), if wide { kit.look.accent } else { kit.look.muted });
    let empty = self.query.is_empty();
    let clear = button(at.max.x - 27.0);
    if !empty {
      let response = kit.press("clear", clear, t("clearSearch"), Press { hint: t("clearSearch"), ..Press::default() });
      if response.hovered() {
        kit.fill(clear, 7.0, kit.look.strong);
      }
      kit.tinted("close", clear.shrink(6.5), kit.look.text);
      if response.clicked() {
        acts.push(Act::EndSearch);
      }
    }
    let field = Rect::from_min_max(Pos2::new(scope.max.x + 2.0, at.min.y + 1.0), Pos2::new(if empty { at.max.x - 6.0 } else { clear.min.x }, at.max.y - 1.0));
    let focus = std::mem::take(&mut self.focus_search).then(|| (0, self.query.chars().count()));
    let typed = kit.field("search", field, &mut self.query, t(if wide { "searchAll" } else { "searchHere" }), kit.font(13.0, kit.look.text), focus);
    let own = kit.nodes.last().is_some_and(|node| node.on);
    kit.frame(at, 8.0, 1.0, if own { kit.look.accent } else { kit.look.line });
    if typed.escape {
      acts.push(Act::EndSearch);
    } else {
      if typed.changed {
        acts.push(Act::Search(false));
      }
      if typed.enter || typed.down {
        if typed.enter {
          acts.push(Act::Search(true));
        }
        kit.ui.memory_mut(|m| m.surrender_focus(Id::unique("search")));
        if self.view.focus.is_none() {
          self.view.pick(0, false, false);
        }
      }
    }
  }

  // ---- Commands

  fn tools(&mut self, kit: &mut Kit, bar: Rect, shared: &Shared, acts: &mut Vec<Act>) {
    let narrow = kit.ui.ctx().content_rect().width() < NARROW;
    let (side, inner, gap) = if narrow { (23.0, 0.0, 2.0) } else { (28.0, 2.0, GAP) };
    let top = bar.min.y + 5.0;
    let mut x = bar.min.x + 8.0;
    let chosen = self.view.selected.len();
    let target = self.target();
    let favorite = shared.is_favorite(&target);
    let states = ToolState { chosen, entries: self.view.entries.len(), searching: self.search.is_active(), favorite, look: self.view.mode.look(self.view.percent) };
    let wide = |group: &[Tool]| group.len() as f32 * (side + inner) - inner;
    // The view, and the program itself, stand at the right.
    let right = TOOLS.len() - 2;
    for (i, group) in TOOLS.iter().enumerate() {
      if i == right {
        x = bar.max.x - 8.0 - wide(TOOLS[right]) - gap * 2.0 - 1.0 - wide(TOOLS[right + 1]);
      } else if i > 0 {
        kit.line(rect(x + gap, bar.min.y + 10.0, 1.0, 18.0));
        x += gap * 2.0 + 1.0;
      }
      for (id, icon, keys) in *group {
        let word = t(if *id == "favorite" { if favorite { "dropFavorite" } else { "addFavorite" } } else { id });
        let hint = if keys.is_empty() { word.to_string() } else { format!("{word} ({keys})") };
        let (off, on) = states.of(id, shared);
        if kit.tool(&format!("cmd:{id}"), rect(x, top, side, 28.0), Pic::Color(icon), word, Press { hint: &hint, off, on }) {
          acts.push(if *id == "view" { Act::Menu(About::View, Pos2::new(x, top + 32.0)) } else { Act::Run(id) });
        }
        x += side + inner;
      }
      x -= inner;
    }
  }

  /// The one chosen folder, or the open one.
  pub fn target(&self) -> String {
    let mut chosen = self.view.chosen();
    match (self.view.selected.len(), chosen.next()) {
      (1, Some(entry)) if entry.dir => entry.path.clone(),
      _ => self.here().to_string(),
    }
  }

  // ---- Places and drives

  fn sidebar(&mut self, kit: &mut Kit, side: Rect, shared: &Shared, acts: &mut Vec<Act>) {
    kit.line(rect(side.max.x - 1.0, side.min.y, 1.0, side.height()));
    let area = Rect::from_min_max(side.min, Pos2::new(side.max.x - 1.0, side.max.y));
    let groups = [
      ("favorites", shared.settings.favorites.iter().map(|path| ("folder", name_of(path), path.as_str())).collect::<Vec<_>>()),
      ("places", shared.folders.iter().map(|(name, path)| (*name, t(name).to_string(), path.as_str())).collect()),
    ];
    let rows: usize = groups.iter().map(|(_, rows)| rows.len()).sum();
    let titles = groups.iter().filter(|(_, rows)| !rows.is_empty()).count() + (!shared.drives.is_empty()) as usize;
    let drives: f32 = shared.drives.iter().map(|drive| if drive.total > 0 { 56.0 } else { 34.0 }).sum();
    let content = 12.0 + titles as f32 * 25.0 + rows as f32 * 28.0 + drives;
    kit.scroll("side", area, content as f64, false, &mut self.side_scroll);
    let bar = if content > area.height() { 10.0 } else { 0.0 };
    let (left, width) = (area.min.x + 6.0, area.width() - 12.0 - (bar - 4.0_f32).max(0.0));
    let mut y = area.min.y + 6.0 - self.side_scroll as f32;
    let here = self.here().to_string();
    kit.clip(area, |kit| {
      for (title, rows) in groups {
        if rows.is_empty() {
          continue;
        }
        y = side_title(kit, left, y, width, title);
        for (icon, name, path) in rows {
          let at = rect(left, y, width, 28.0);
          self.side_row(kit, at, area, icon, &name, path, false, path == here, path, acts);
          y += 28.0;
        }
      }
      if shared.drives.is_empty() {
        return;
      }
      y = side_title(kit, left, y, width, "drives");
      for drive in &shared.drives {
        let letter = drive.path.trim_end_matches(['/', '\\']);
        let letter = if letter.is_empty() { "/" } else { letter };
        let word = match drive.kind {
          "removable" => "driveRemovable",
          "network" => "driveNetwork",
          "optical" => "driveOptical",
          _ => "driveFixed",
        };
        let label = if drive.label.is_empty() { t(word) } else { &drive.label };
        let name = if label == letter { letter.to_string() } else { format!("{label} ({letter})") };
        let height = if drive.total > 0 { 56.0 } else { 34.0 };
        let at = rect(left, y, width, height);
        y += height;
        if drive.total == 0 {
          self.side_row(kit, at, area, drive.kind, &name, &drive.path, true, drive.path == here, &drive.path, acts);
          continue;
        }
        let used = (1.0 - drive.free as f32 / drive.total as f32).clamp(0.0, 1.0);
        let percent = format!("{}%", (used * 100.0).round());
        let hint = fill("driveSpace", &[("used", &percent), ("free", &size(drive.free)), ("total", &size(drive.total))]);
        self.side_row(kit, at, area, drive.kind, &name, &drive.path, true, drive.path == here, &hint, acts);
        let small = kit.font(11.0, kit.look.muted);
        let (from, to) = (at.min.x + 34.0, at.max.x - 8.0);
        let line = at.min.y + 23.0;
        let wide = kit.width(&percent, small).max(26.0);
        kit.text(rect(to - wide, line, wide, 14.0), Side::Right, &percent, small);
        let bar = rect(from, line + 5.0, to - from - wide - 6.0, 4.0);
        kit.fill(bar, 2.0, kit.look.strong);
        kit.fill(rect(bar.min.x, bar.min.y, bar.width() * used, 4.0), 2.0, if used > 0.92 { kit.look.danger } else { kit.look.accent });
        let space = format!("{} / {}", size(drive.free), size(drive.total));
        let place = rect(from, line + 14.0, to - from, 14.0);
        let cut = kit.text(place, Side::Left, &space, small);
        kit.note(format!("percent:{}", drive.path), rect(to - wide, line, wide, 14.0), percent);
        kit.note(format!("space:{}", drive.path), place, space).cut = cut;
      }
    });
  }

  #[allow(clippy::too_many_arguments)]
  fn side_row(&mut self, kit: &mut Kit, at: Rect, area: Rect, icon: &'static str, name: &str, path: &str, drive: bool, current: bool, hint: &str, acts: &mut Vec<Act>) {
    let seen = at.intersect(area);
    if !seen.is_positive() {
      return;
    }
    // The same folder can be a favourite and a place; each needs a name of its own.
    let key = format!("{}:{}:{path}", if drive { "drive" } else { "place" }, icon);
    let response = kit.press(&key, seen, name, Press { hint, off: false, on: Some(current) });
    if current || response.hovered() {
      kit.fill(at, 8.0, if current { kit.look.strong } else { kit.look.surface });
    }
    let line = if drive && at.height() > 40.0 { 24.0 } else { at.height() };
    kit.pic(Pic::Color(icon), rect(at.min.x + 8.0, at.min.y + (line - 18.0) / 2.0 + if line < at.height() { 1.0 } else { 0.0 }, 18.0, 18.0), 1.0);
    let font = if current { kit.strong(13.0, kit.look.text) } else { kit.font(13.0, kit.look.text) };
    kit.text(Rect::from_min_max(Pos2::new(at.min.x + 34.0, at.min.y), Pos2::new(at.max.x - 8.0, at.min.y + line)), Side::Left, name, font);
    self.drops.push(Drop { at: seen, path: path.to_string() });
    if response.clicked() {
      let fresh = kit.ui.input(|i| i.modifiers.command);
      acts.push(if fresh { Act::OpenTab(Some(path.to_string())) } else { Act::Go(path.to_string()) });
    } else if response.middle_clicked() {
      acts.push(Act::OpenTab(Some(path.to_string())));
    } else if response.secondary_clicked() {
      acts.push(Act::Menu(About::Place { path: path.to_string(), drive }, pointer(kit)));
    }
  }

  // ---- Foot

  pub fn status(&self) -> String {
    let mut parts = Vec::new();
    if self.search.is_active() {
      let (found, shown) = (count(self.search.found()), count(self.search.shown()));
      let key = if self.search.is_busy() { "searching" } else if self.search.found() > self.search.shown() { "foundMost" } else { "found" };
      parts.push(fill(key, &[("n", &found), ("shown", &shown)]));
    } else if let Some(folder) = &self.folder {
      parts.push(if folder.count == 1 { t("items1").to_string() } else { fill("items", &[("n", &count(folder.count))]) });
      if folder.concealed > 0 {
        parts.push(fill("concealed", &[("n", &count(folder.concealed))]));
      }
    }
    let chosen = self.view.selected.len();
    if chosen > 0 {
      let (mut bytes, mut files) = (0, false);
      for entry in self.view.chosen() {
        bytes += entry.size;
        files |= !entry.dir;
      }
      parts.push(fill("chosen", &[("n", &count(chosen))]) + &if files { format!(" ({})", size(bytes)) } else { String::new() });
    }
    parts.join("  ·  ")
  }

  fn foot(&mut self, kit: &mut Kit, bar: Rect, shared: &Shared, acts: &mut Vec<Act>) {
    let font = kit.font(12.0, kit.look.muted);
    let mut right = bar.max.x - 34.0;
    let zoomed = self.view.mode == Mode::Icons;
    if zoomed {
      right = self.zoom(kit, bar, right, acts) - 16.0;
    }
    // The drives beside the files say it too, so in a narrow window the size of icons comes first.
    let told = zoomed && bar.width() < NARROW;
    let free = if told { None } else { shared.drive(self.here()).filter(|drive| drive.total > 0).map(|drive| fill("free", &[("size", &size(drive.free))])) };
    if let Some(free) = free {
      let wide = kit.width(&free, font);
      let place = rect(right - wide, bar.min.y, wide, FOOT);
      kit.text(place, Side::Left, &free, font);
      kit.note("free", place, free);
      right -= wide + 14.0;
    }
    let building: Vec<_> = shared.index.iter().filter(|disk| disk.state == "building").map(|disk| disk.count).collect();
    if !building.is_empty() {
      let words = fill("indexing", &[("n", &count(building.iter().sum()))]);
      let font = kit.font(12.0, kit.look.accent);
      let wide = kit.width(&words, font).min((right - bar.min.x) / 2.0);
      kit.text(rect(right - wide, bar.min.y, wide, FOOT), Side::Left, &words, font);
      right -= wide + 14.0;
    }
    let status = self.status();
    let place = Rect::from_min_max(Pos2::new(bar.min.x + 14.0, bar.min.y), Pos2::new(right, bar.max.y));
    kit.text(place, Side::Left, &status, font);
    kit.note("status", place, status);
  }

  /// How large icons are: less, a slider, more, and the size in percent. Returns its left edge.
  fn zoom(&mut self, kit: &mut Kit, bar: Rect, right: f32, acts: &mut Vec<Act>) -> f32 {
    const BUTTON: f32 = 22.0;
    const TRACK: f32 = 96.0;
    const WORDS: f32 = 38.0;
    let top = bar.center().y - BUTTON / 2.0;
    let more = rect(right - WORDS - 4.0 - BUTTON, top, BUTTON, BUTTON);
    let track = rect(more.min.x - 12.0 - TRACK, bar.center().y - 2.0, TRACK, 4.0);
    let less = rect(track.min.x - 12.0 - BUTTON, top, BUTTON, BUTTON);
    let mut now = self.view.percent;
    let mut changed = kit.slider("zoom", t("iconSize"), track, (LEAST, MOST, STEP), &mut now);
    if kit.tool("zoom:less", less, Pic::Line("min"), t("smallerIcons"), Press { off: now <= LEAST, ..Press::default() }) {
      (now, changed) = (now.saturating_sub(STEP).max(LEAST), true);
    }
    if kit.tool("zoom:more", more, Pic::Line("plus"), t("largerIcons"), Press { off: now >= MOST, ..Press::default() }) {
      (now, changed) = ((now + STEP).min(MOST), true);
    }
    let words = format!("{now}%");
    let place = rect(right - WORDS, bar.min.y, WORDS, FOOT);
    let cut = kit.text(place, Side::Right, &words, kit.font(12.0, kit.look.text));
    kit.note("zoom:percent", place, words).cut = cut;
    if changed {
      self.view.show(Mode::Icons, Some(now));
      acts.push(Act::Keep);
    }
    less.min.x
  }

  fn mark_target(&mut self, kit: &mut Kit) {
    let held = self.view.is_dragging().then(|| kit.ui.input(|i| i.pointer.latest_pos())).flatten();
    let Some(pos) = held.or(self.hover) else { return };
    if self.target_at(pos).is_none() {
      return;
    }
    let spot = self.drops.iter().find(|drop| drop.at.contains(pos));
    let (at, name) = spot.map_or((self.files, "files".to_string()), |drop| (drop.at, drop.path.clone()));
    kit.frame(at, 7.0, 2.0, kit.look.accent);
    kit.note("target", at, name);
  }

  fn toast_box(&self, kit: &mut Kit, screen: Rect) {
    let Some((text, bad, _)) = &self.toast else { return };
    let galley = kit.layout(text, kit.font(13.0, kit.look.text), screen.width() - 70.0, 0, Side::Left);
    let size = galley.size() + Vec2::new(28.0, 14.0);
    let at = rect(screen.center().x - size.x / 2.0, screen.max.y - 36.0 - size.y, size.x, size.y);
    let shadow = egui::Shadow { offset: [0, 6], blur: 18, spread: 0, color: Color32::from_black_alpha(72) };
    kit.shape(shadow.as_shape(at, 12.0));
    kit.fill(at, 12.0, kit.look.solid[1]);
    kit.frame(at, 12.0, 1.0, if *bad { kit.look.danger } else { kit.look.line });
    kit.ui.painter().galley(at.min + Vec2::new(14.0, 7.0), galley, kit.look.text);
    kit.note("toast", at, text).on = *bad;
  }
}

/// A crumb's letters: the open folder's are strong.
fn crumb_font(kit: &Kit, last: bool) -> crate::kit::Font {
  if last { kit.strong(13.0, kit.look.text) } else { kit.font(13.0, kit.look.text) }
}

fn pointer(kit: &Kit) -> Pos2 {
  kit.ui.input(|i| i.pointer.latest_pos()).unwrap_or_default()
}

fn side_title(kit: &mut Kit, x: f32, y: f32, width: f32, word: &'static str) -> f32 {
  kit.text(rect(x + 8.0, y + 6.0, width - 16.0, 16.0), Side::Left, t(word), kit.strong(11.0, kit.look.muted));
  y + 25.0
}

/// What can be pressed, and what is switched on.
struct ToolState {
  chosen: usize,
  entries: usize,
  searching: bool,
  favorite: bool,
  look: &'static str,
}

impl ToolState {
  fn of(&self, id: &str, shared: &Shared) -> (bool, Option<bool>) {
    let off = match id {
      "undo" => !shared.can_undo,
      "redo" => !shared.can_redo,
      "cut" | "copy" | "remove" => self.chosen == 0,
      "paste" => !shared.can_paste || self.searching,
      "rename" => self.chosen != 1,
      "selectAll" => self.entries == 0,
      _ => false,
    };
    let on = match id {
      "showHidden" => Some(shared.settings.show_hidden),
      "favorite" => Some(self.favorite),
      "viewDetails" | "viewLarge" | "viewMedium" | "viewSmall" => Some(self.look == id),
      _ => None,
    };
    (off, on)
  }
}

/// Where the window is made larger and smaller, and the mark at its lower right corner.
fn edges(kit: &mut Kit, w: Rect, acts: &mut Vec<Act>) {
  use ResizeDirection::*;
  const SIDE: f32 = 4.0;
  const CORNER: f32 = 14.0;
  let long = w.shrink(CORNER);
  let spots = [
    (North, Rect::from_min_max(Pos2::new(long.min.x, w.min.y), Pos2::new(long.max.x, w.min.y + SIDE)), CursorIcon::ResizeVertical),
    (South, Rect::from_min_max(Pos2::new(long.min.x, w.max.y - SIDE), Pos2::new(long.max.x, w.max.y)), CursorIcon::ResizeVertical),
    (East, Rect::from_min_max(Pos2::new(w.max.x - SIDE, long.min.y), Pos2::new(w.max.x, long.max.y)), CursorIcon::ResizeHorizontal),
    (West, Rect::from_min_max(Pos2::new(w.min.x, long.min.y), Pos2::new(w.min.x + SIDE, long.max.y)), CursorIcon::ResizeHorizontal),
    (NorthEast, rect(w.max.x - CORNER, w.min.y, CORNER, CORNER), CursorIcon::ResizeNeSw),
    (NorthWest, rect(w.min.x, w.min.y, CORNER, CORNER), CursorIcon::ResizeNwSe),
    (SouthWest, rect(w.min.x, w.max.y - CORNER, CORNER, CORNER), CursorIcon::ResizeNeSw),
    // Clear of the rounded corner, which would hide part of it.
    (SouthEast, rect(w.max.x - 27.0, w.max.y - 27.0, 24.0, 24.0), CursorIcon::ResizeNwSe),
  ];
  for (direction, at, cursor) in spots {
    let mut response = kit.ui.interact(at, Id::unique(("edge", direction as u8)), Sense::DRAG).on_hover_cursor(cursor);
    if direction == SouthEast {
      response = response.on_hover_text(t("resize"));
      let color = if response.hovered() { kit.look.accent } else { kit.look.muted };
      let unit = 15.0 / 13.0;
      for (x, y) in [(11.0, 1.0), (6.0, 6.0), (11.0, 6.0), (1.0, 11.0), (6.0, 11.0), (11.0, 11.0)] {
        let middle = at.min + Vec2::new(4.0 + (x + 0.5) * unit, 4.0 + (y + 0.5) * unit);
        kit.ui.painter().circle_filled(middle, 1.3 * unit, color);
      }
      kit.note("grip", rect(at.min.x + 4.0, at.min.y + 4.0, 15.0, 15.0), "");
    }
    if response.is_pointer_button_down_on() && kit.ui.input(|i| i.pointer.primary_pressed()) {
      acts.push(Act::Resize(direction));
    }
  }
}

impl View {
  /// Which of the chosen commands make sense is decided by the bar above; this only counts.
  pub fn is_empty(&self) -> bool {
    self.entries.is_empty()
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::{kit, words};

  #[test]
  fn every_command_button_has_a_name_and_an_icon_of_its_own() {
    let tools: Vec<_> = TOOLS.iter().copied().flatten().collect();
    assert!(tools.iter().all(|(id, icon, _)| kit::body(Pic::Color(icon)).is_some() && (words::has(id) || *id == "favorite")));
    let icons: std::collections::HashSet<_> = tools.iter().map(|(_, icon, _)| icon).collect();
    assert_eq!(icons.len(), tools.len());
  }
}
