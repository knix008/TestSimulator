//! MyFileExplorer: a file explorer that sits on the desktop as a widget. One process owns the
//! tray icon, every window, and all work on files; the pages in `src/` only draw and ask.

mod app;
mod autostart;
mod commands;
mod files;
mod indexing;
mod placement;
mod settings;
mod tray;
mod windows;

use app::{st, tell, State};
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, RunEvent};

/// Started with the system and told to stay in the tray.
pub(crate) fn started_hidden(app: &AppHandle) -> bool {
  // Only the windows opened at start; one opened later was asked for.
  st(app).serial == 0 && std::env::args().any(|arg| arg == autostart::LOGIN_FLAG) && st(app).settings.start_hidden
}

fn folder_in(args: &[String], cwd: &Path) -> Option<String> {
  args.iter().skip(1).filter(|arg| !arg.starts_with("--")).map(|arg| cwd.join(arg)).find(|path| path.is_dir()).map(|path| path.to_string_lossy().into_owned())
}

pub fn run() {
  // Wayland lets no program place its own windows, so menus and dialogs would land anywhere.
  // The X11 layer every desktop ships does.
  #[cfg(target_os = "linux")]
  if std::env::var_os("GDK_BACKEND").is_none() && std::env::var_os("DISPLAY").is_some() {
    std::env::set_var("GDK_BACKEND", "x11");
  }
  let isolated = std::env::var_os("MYFILEEXPLORER_CONFIG_DIR").is_some_and(|dir| !dir.is_empty());
  let mut builder = tauri::Builder::default();
  if !isolated {
    // A second start brings the running copy forward, with the folder it was given.
    builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
      windows::show_all(app);
      if let (Some(folder), Some(label)) = (folder_in(&args, Path::new(&cwd)), windows::active(app)) {
        tell(app, &label, "open-folder", folder);
      }
    }));
  }
  let built = builder
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_opener::init())
    .manage(Mutex::new(State::default()))
    .manage(std::sync::Arc::new(files::volumes::Volumes::default()))
    .manage(commands::Clipboard::default())
    .manage(commands::Thumbs::default())
    .invoke_handler(tauri::generate_handler![
      commands::boot,
      commands::page_ready,
      commands::update_settings,
      commands::default_settings,
      commands::save_slot,
      commands::pick_folder,
      commands::pick_wallpaper,
      commands::wallpaper,
      commands::list_dir,
      commands::resolve_path,
      commands::places,
      commands::drive_key,
      commands::thumbnail,
      commands::details,
      commands::measure,
      commands::start_search,
      commands::stop_search,
      commands::index_status,
      commands::rebuild_index,
      commands::watch_dir,
      commands::open_path,
      commands::open_with,
      commands::reveal_path,
      commands::open_terminal,
      commands::cancel_job,
      commands::create,
      commands::rename,
      commands::conflicts,
      commands::same_disk,
      commands::transfer,
      commands::has_trash,
      commands::remove,
      commands::step_back,
      commands::clipboard_put,
      commands::clipboard_take,
      commands::clipboard_spent,
      commands::copy_text,
      commands::drag_out,
      commands::window_control,
      commands::start_resize,
      commands::new_window,
      commands::quit,
      commands::show_menu,
      commands::menu_spec,
      commands::menu_fit,
      commands::menu_pick,
      commands::open_popup,
      commands::popup_spec,
      commands::popup_fit,
      commands::popup_answer,
    ])
    .setup(|app| {
      let app = app.handle().clone();
      start(&app);
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("MyFileExplorer could not start");
  built.run(|app, event| {
    if let RunEvent::ExitRequested { api, code, .. } = event {
      // Having no window open is not the end: the tray icon stays.
      if code.is_none() && !st(app).quitting {
        api.prevent_exit();
      }
    }
  });
}

fn start(app: &AppHandle) {
  #[cfg(target_os = "macos")]
  let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
  let (dir, isolated) = app::config_dir(app);
  if let Err(error) = std::fs::create_dir_all(&dir) {
    eprintln!("MyFileExplorer: {}: {error}", dir.display());
  }
  let slots = {
    let mut s = st(app);
    s.dir = dir;
    s.isolated = isolated;
    s.settings = settings::read_settings(&s.settings_file());
    (s.slots, s.last_folder) = settings::read_slots(&s.windows_file());
    let args: Vec<String> = std::env::args().collect();
    s.open_first = std::env::current_dir().ok().and_then(|cwd| folder_in(&args, &cwd));
    s.slots.clone()
  };
  forget_old_wallpapers(app);
  autostart::sync(app);
  if let Err(error) = tray::create(app) {
    eprintln!("MyFileExplorer: tray icon: {error}");
  }
  #[cfg(windows)]
  tray::promote(app);
  let show = !started_hidden(app);
  for slot in &slots {
    if let Err(error) = windows::open_slot(app, slot, show) {
      eprintln!("MyFileExplorer: window: {error}");
    }
  }
  windows::prepare_menu(app);
  indexing::start(app);
}

/// Pictures tried on in Settings and then not kept.
fn forget_old_wallpapers(app: &AppHandle) {
  let (dir, own) = {
    let s = st(app);
    (s.dir.clone(), s.settings.wallpaper.clone())
  };
  for item in std::fs::read_dir(dir).into_iter().flatten().flatten() {
    let name = item.file_name().to_string_lossy().into_owned();
    if name != own && settings::is_wallpaper(&name) {
      let _ = std::fs::remove_file(item.path());
    }
  }
}
