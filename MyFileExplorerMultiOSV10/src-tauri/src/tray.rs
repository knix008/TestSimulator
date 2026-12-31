//! The tray icon. On Windows and macOS a click shows the windows and a right click opens the
//! program's own menu. Linux trays report no clicks and show only a menu of their own kind,
//! so there the same commands are in a system menu.

use crate::app::{tell, TITLE};
use crate::windows;
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager};

const ID: &str = "myfileexplorer";

pub fn create(app: &AppHandle) -> tauri::Result<()> {
  drop(app.remove_tray_by_id(ID));
  let mut builder = TrayIconBuilder::with_id(ID).tooltip(TITLE);
  if let Some(icon) = app.default_window_icon() {
    builder = builder.icon(icon.clone());
  }
  build(app, builder)
}

#[cfg(not(target_os = "linux"))]
fn build(app: &AppHandle, builder: TrayIconBuilder<tauri::Wry>) -> tauri::Result<()> {
  use crate::app::Anchor;
  use crate::placement::Rect;
  use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
  builder
    .show_menu_on_left_click(false)
    .on_tray_icon_event(|tray, event| {
      let TrayIconEvent::Click { rect, button, button_state: MouseButtonState::Up, .. } = event else { return };
      let app = tray.app_handle().clone();
      if button == MouseButton::Left {
        windows::show_all(&app);
        return;
      }
      let (at, size) = (rect.position.to_physical::<f64>(1.0), rect.size.to_physical::<f64>(1.0));
      let icon = Rect::new(at.x, at.y, size.width, size.height);
      tauri::async_runtime::spawn(async move {
        let spec = serde_json::json!({ "tray": true });
        if let Some(command) = windows::choose(&app, spec, Anchor::Tray(icon)).await {
          run(&app, &command);
        }
      });
    })
    .build(app)?;
  Ok(())
}

#[cfg(target_os = "linux")]
fn build(app: &AppHandle, builder: TrayIconBuilder<tauri::Wry>) -> tauri::Result<()> {
  use tauri::menu::{MenuBuilder, MenuItemBuilder};
  let korean = crate::app::st(app).settings.language == "ko";
  let item = |id: &str, ko: &str, en: &str| MenuItemBuilder::with_id(id, if korean { ko } else { en }).build(app);
  let menu = MenuBuilder::new(app)
    .item(&item("show", "창 보이기", "Show windows")?)
    .item(&item("hide", "창 숨기기", "Hide windows")?)
    .item(&item("new-window", "새 창", "New window")?)
    .separator()
    .item(&item("settings", "설정", "Settings")?)
    .item(&item("about", "프로그램 정보", "About")?)
    .separator()
    .item(&item("exit", "종료", "Exit")?)
    .build()?;
  builder.menu(&menu).on_menu_event(|app, event| run(app, event.id().as_ref())).build(app)?;
  Ok(())
}

pub fn run(app: &AppHandle, command: &str) {
  match command {
    "show" => windows::show_all(app),
    "hide" => windows::hide_all(app),
    "exit" => windows::quit(app),
    // Building a window waits for the main thread, which may be this one.
    "new-window" => {
      let app = app.clone();
      std::thread::spawn(move || windows::new_window(&app, None));
    }
    "settings" | "about" => {
      let Some(label) = windows::active(app) else { return };
      if let Some(win) = app.get_webview_window(&label) {
        windows::reveal(&win);
        tell(app, &label, "command", command);
      }
    }
    _ => {}
  }
}

/// Windows puts new tray icons in the overflow. The tray is the only way back to a hidden
/// window, so the icon asks once to be shown, as in Settings > Taskbar. A reader who hides
/// it again is left alone.
#[cfg(windows)]
pub fn promote(app: &AppHandle) {
  use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
  let (marker, isolated) = {
    let s = crate::app::st(app);
    (s.dir.join("tray-shown"), s.isolated)
  };
  if isolated || cfg!(debug_assertions) || marker.exists() {
    return;
  }
  let Ok(exe) = std::env::current_exe().map(|e| e.to_string_lossy().to_lowercase()) else { return };
  let app = app.clone();
  std::thread::spawn(move || {
    // The system writes the icon's entry a moment after it first appears.
    for _ in 0..8 {
      std::thread::sleep(std::time::Duration::from_millis(700));
      let Ok(root) = winreg::RegKey::predef(HKEY_CURRENT_USER).open_subkey("Control Panel\\NotifyIconSettings") else { return };
      for name in root.enum_keys().flatten() {
        let Ok(item) = root.open_subkey_with_flags(&name, KEY_READ | KEY_SET_VALUE) else { continue };
        let path: String = item.get_value("ExecutablePath").unwrap_or_default();
        if path.to_lowercase() != exe {
          continue;
        }
        if item.get_value::<u32, _>("IsPromoted").unwrap_or(0) != 1 && item.set_value("IsPromoted", &1u32).is_ok() {
          let handle = app.clone();
          let _ = app.run_on_main_thread(move || drop(create(&handle)));
        }
        let _ = std::fs::write(&marker, "");
        return;
      }
    }
  });
}
