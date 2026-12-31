//! One window on the screen: what reaches it, what egui makes of that, and the pixels.

use crate::kit::{Art, Kit, Node};
use crate::look::{fonts, Look};
use crate::raster::{Ground, Raster};
use crate::Msg;
use egui::{ClippedPrimitive, Event, Pos2, RawInput, Rect, Vec2, ViewportId};
use egui_winit::State;
use std::num::NonZeroU32;
use std::rc::Rc;
use std::time::{Duration, Instant};
use winit::event::WindowEvent;
use winit::event_loop::{ActiveEventLoop, EventLoopProxy};
use winit::window::{Window, WindowAttributes};

/// Windows here show what is behind them. On macOS the drawing layer cannot, so there they
/// are solid and square.
pub const CLEAR: bool = !cfg!(target_os = "macos");

type Surface = softbuffer::Surface<Rc<Window>, Rc<Window>>;

pub struct Pane {
  // Before the window it draws on, so that it goes first.
  surface: Option<Surface>,
  pub win: Rc<Window>,
  state: State,
  raster: Raster,
  art: Art,
  shapes: Vec<ClippedPrimitive>,
  ground: Ground,
  scale: f32,
  look: Option<Look>,
  pub nodes: Vec<Node>,
  pub typing: bool,
  pub dirty: bool,
  pub wake: Option<Instant>,
  /// Shown, or in a test: would be.
  pub shown: bool,
  /// Tests that nobody should see happen in windows that never come up.
  unseen: bool,
  pub focused: bool,
  read_out: bool,
}

impl Pane {
  pub fn new(el: &ActiveEventLoop, proxy: &EventLoopProxy<Msg>, attributes: WindowAttributes, unseen: bool) -> Result<Pane, String> {
    let win = Rc::new(el.create_window(attributes.with_visible(false)).map_err(|e| e.to_string())?);
    let ctx = egui::Context::default();
    ctx.set_fonts(fonts());
    ctx.options_mut(|options| {
      options.zoom_with_keyboard = false;
      options.max_passes = std::num::NonZeroUsize::MIN;
      options.input_options.max_double_click_delay = 0.5;
    });
    let mut state = State::new(ctx, ViewportId::ROOT, &*win, Some(win.scale_factor() as f32), None, Some(2048));
    if !unseen {
      state.init_accesskit(el, &win, proxy.clone());
    }
    let surface = if unseen {
      None
    } else {
      let context = softbuffer::Context::new(win.clone()).map_err(|e| e.to_string())?;
      Some(softbuffer::Surface::new(&context, win.clone()).map_err(|e| e.to_string())?)
    };
    let scale = win.scale_factor() as f32;
    let blank = egui::Color32::TRANSPARENT;
    Ok(Pane {
      surface,
      win,
      state,
      raster: Raster::default(),
      art: Art::default(),
      shapes: Vec::new(),
      ground: Ground { top: blank, bottom: blank, radius: 0.0 },
      scale,
      look: None,
      nodes: Vec::new(),
      typing: false,
      dirty: true,
      wake: None,
      shown: false,
      unseen,
      focused: false,
      read_out: false,
    })
  }

  pub fn ctx(&self) -> &egui::Context {
    self.state.egui_ctx()
  }

  pub fn show(&mut self) {
    self.shown = true;
    self.dirty = true;
    if self.unseen {
      self.focused = true;
      return;
    }
    if self.win.is_minimized() == Some(true) {
      self.win.set_minimized(false);
    }
    self.win.set_visible(true);
    self.win.focus_window();
  }

  pub fn hide(&mut self) {
    self.shown = false;
    self.win.set_visible(false);
  }

  /// Takes note of what happened to the window.
  pub fn event(&mut self, event: &WindowEvent) {
    match event {
      // Drawing answers this one; to egui it is nothing new.
      WindowEvent::RedrawRequested => return,
      WindowEvent::Focused(on) => self.focused = *on,
      WindowEvent::ScaleFactorChanged { .. } => self.art.clear(),
      _ => {}
    }
    let win = self.win.clone();
    if self.state.on_window_event(&win, event).repaint {
      self.dirty = true;
    }
  }

  pub fn access(&mut self, event: egui_winit::accesskit_winit::WindowEvent) {
    match event {
      egui_winit::accesskit_winit::WindowEvent::InitialTreeRequested => {
        self.read_out = true;
        self.ctx().enable_accesskit();
      }
      egui_winit::accesskit_winit::WindowEvent::ActionRequested(request) => self.state.on_accesskit_action_request(request),
      egui_winit::accesskit_winit::WindowEvent::AccessibilityDeactivated => {
        self.read_out = false;
        self.ctx().disable_accesskit();
      }
    }
    self.dirty = true;
  }

  pub fn inject(&mut self, event: Event) {
    self.state.egui_input_mut().events.push(event);
    self.dirty = true;
  }

  /// The system took the pointer over, to move the window or to carry files, and kept the
  /// release for itself.
  pub fn pointer_taken(&mut self) {
    let pos = self.ctx().input(|i| i.pointer.latest_pos()).unwrap_or_default();
    self.inject(Event::PointerButton { pos, button: egui::PointerButton::Primary, pressed: false, modifiers: Default::default() });
    self.inject(Event::PointerGone);
  }

  /// Asks for a drawing at a later time, unless one comes sooner.
  pub fn wake_at(&mut self, at: Instant) {
    self.wake = Some(self.wake.map_or(at, |own| own.min(at)));
  }

  pub fn begin(&mut self) -> RawInput {
    let mut input = self.state.take_egui_input(&self.win);
    input.focused |= self.unseen;
    input
  }

  /// Draws one pass. `size` is given while a window finds out how big it has to be.
  pub fn draw(&mut self, mut input: RawInput, look: &Look, ground: [egui::Color32; 2], radius: f32, size: Option<Vec2>, mut content: impl FnMut(&mut Kit)) {
    self.dirty = false;
    self.wake = None;
    if self.look.as_ref() != Some(look) {
      look.dress(self.state.egui_ctx());
      self.look = Some(look.clone());
    }
    if let Some(size) = size {
      input.screen_rect = Some(Rect::from_min_size(Pos2::ZERO, size));
    }
    // What a click or a key changed may show only in the next pass.
    let again = input.events.iter().any(|event| matches!(event, Event::PointerButton { .. } | Event::Key { .. } | Event::Text(_) | Event::Ime(_) | Event::Paste(_) | Event::Cut));
    self.nodes.clear();
    let mut typing = false;
    let read_out = self.read_out;
    let (art, nodes) = (&mut self.art, &mut self.nodes);
    let ctx = self.state.egui_ctx().clone();
    let mut out = ctx.run_ui(input, |ui| content(&mut Kit { ui, look, art, nodes, typing: &mut typing, read_out }));
    self.typing = typing;
    self.state.set_clipboard_shortcuts(typing);
    self.state.handle_platform_output(&self.win, out.platform_output);
    self.scale = out.pixels_per_point;
    self.shapes = ctx.tessellate(out.shapes, out.pixels_per_point);
    self.raster.update(&out.textures_delta);
    self.raster.free(&out.textures_delta);
    out.textures_delta.clear();
    self.ground = Ground { top: ground[0], bottom: ground[1], radius: radius * self.scale };
    let delay = out.viewport_output.get(&ViewportId::ROOT).map_or(Duration::MAX, |view| view.repaint_delay);
    if again || delay.is_zero() {
      self.dirty = true;
    } else if delay < Duration::from_secs(3600) {
      self.wake_at(Instant::now() + delay);
    }
  }

  fn size(&self) -> (usize, usize) {
    let size = self.win.inner_size();
    (size.width as usize, size.height as usize)
  }

  /// Puts what was drawn last on the screen.
  pub fn present(&mut self) {
    let (width, height) = self.size();
    let (Some(w), Some(h), Some(surface)) = (NonZeroU32::new(width as u32), NonZeroU32::new(height as u32), &mut self.surface) else { return };
    if surface.resize(w, h).is_err() {
      return;
    }
    let Ok(mut pixels) = surface.buffer_mut() else { return };
    self.raster.paint(&mut pixels, width, self.scale, self.ground, &self.shapes);
    self.win.pre_present_notify();
    let _ = pixels.present();
  }

  /// The same as a picture.
  pub fn picture(&self) -> image::RgbaImage {
    let (width, height) = self.size();
    let mut pixels = vec![0u32; width * height];
    if width > 0 {
      self.raster.paint(&mut pixels, width, self.scale, self.ground, &self.shapes);
    }
    let bytes = pixels.iter().flat_map(|pixel| {
      let [a, r, g, b] = pixel.to_be_bytes();
      egui::Color32::from_rgba_premultiplied(r, g, b, a).to_srgba_unmultiplied()
    });
    image::RgbaImage::from_raw(width as u32, height as u32, bytes.collect()).unwrap_or_default()
  }

  /// Seen by nobody, a window is told nothing, so it is drawn at once instead of on request.
  pub fn refresh(&mut self) -> bool {
    if self.dirty && self.shown && !self.unseen {
      self.win.request_redraw();
    }
    self.dirty && self.shown && self.unseen
  }
}
