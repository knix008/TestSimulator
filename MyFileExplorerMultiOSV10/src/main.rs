//! MyFileExplorer: a file explorer that sits on the desktop as a widget. One process owns the
//! tray icon, every window, and all work on files. It draws its windows itself, with neither a
//! web page nor a graphics driver, so that it stays small.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod autostart;
mod commands;
mod dialogs;
mod explorer;
mod files;
mod format;
mod icons;
mod indexing;
mod instance;
mod jobs;
mod kit;
mod look;
mod menus;
mod pane;
mod placement;
mod raster;
mod remote;
mod settings;
mod system;
mod themes;
mod tray;
mod words;

use app::App;
use std::path::{Path, PathBuf};
use winit::event_loop::{ControlFlow, EventLoop, EventLoopProxy};

pub const NAME: &str = "MyFileExplorer";
pub const TITLE: &str = concat!("MyFileExplorer V", env!("CARGO_PKG_VERSION"));

/// What other threads tell the one that owns the windows.
pub enum Msg {
  Do(Box<dyn FnOnce(&mut App) + Send>),
  Access(egui_winit::accesskit_winit::Event),
}

impl From<egui_winit::accesskit_winit::Event> for Msg {
  fn from(event: egui_winit::accesskit_winit::Event) -> Msg {
    Msg::Access(event)
  }
}

#[derive(Clone)]
pub struct Post(pub EventLoopProxy<Msg>);

impl Post {
  pub fn send(&self, act: impl FnOnce(&mut App) + Send + 'static) {
    // Fails only when the program is already ending.
    let _ = self.0.send_event(Msg::Do(Box::new(act)));
  }
}

/// %APPDATA%\MyFileExplorer, ~/.config/MyFileExplorer, ~/Library/Application Support/MyFileExplorer.
/// Tests name their own, and then nothing outside it is touched.
fn config_dir() -> (PathBuf, bool) {
  match std::env::var_os("MYFILEEXPLORER_CONFIG_DIR").filter(|dir| !dir.is_empty()) {
    Some(dir) => (dir.into(), true),
    None => (dirs::config_dir().unwrap_or_else(std::env::temp_dir).join(NAME), false),
  }
}

fn folder_in(args: impl Iterator<Item = String>, cwd: &Path) -> Option<String> {
  args.skip(1).filter(|arg| !arg.starts_with("--")).map(|arg| cwd.join(arg)).find(|path| path.is_dir()).map(|path| path.to_string_lossy().into_owned())
}

fn main() {
  let (dir, isolated) = config_dir();
  if let Err(error) = std::fs::create_dir_all(&dir) {
    eprintln!("MyFileExplorer: {}: {error}", dir.display());
  }
  if std::env::args().any(|arg| arg == instance::QUIT) {
    return instance::quit(&dir);
  }
  let folder = std::env::current_dir().ok().and_then(|cwd| folder_in(std::env::args(), &cwd));
  let first = if isolated {
    None
  } else {
    match instance::claim(&dir, folder.as_deref()) {
      Some(first) => Some(first),
      None => return,
    }
  };
  let mut builder = EventLoop::<Msg>::with_user_event();
  // Wayland lets no program place its own windows, so menus and dialogs would land anywhere.
  // The X11 layer every desktop ships does.
  #[cfg(target_os = "linux")]
  if std::env::var_os("DISPLAY").is_some() {
    winit::platform::x11::EventLoopBuilderExtX11::with_x11(&mut builder);
  }
  #[cfg(target_os = "macos")]
  winit::platform::macos::EventLoopBuilderExtMacOS::with_activation_policy(&mut builder, winit::platform::macos::ActivationPolicy::Accessory);
  let events = builder.build().expect("MyFileExplorer could not reach the display");
  events.set_control_flow(ControlFlow::Wait);
  let mut app = App::new(Post(events.create_proxy()), dir, isolated, folder, first);
  if let Err(error) = events.run_app(&mut app) {
    eprintln!("MyFileExplorer: {error}");
  }
}
