//! The tray icon. A click shows the windows and a right click opens the program's own menu.

use crate::placement::Rect;
use crate::{Post, TITLE};
use tray_icon::{Icon, MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};

const PICTURE: &[u8] = include_bytes!("../assets/icon.png");

pub fn listen(post: Post) {
  TrayIconEvent::set_event_handler(Some(move |event| {
    let TrayIconEvent::Click { rect, button, button_state: MouseButtonState::Up, .. } = event else { return };
    let icon = Rect::new(rect.position.x, rect.position.y, rect.size.width.into(), rect.size.height.into());
    match button {
      MouseButton::Left => post.send(|app| app.show_all()),
      MouseButton::Right => post.send(move |app| app.tray_menu(icon)),
      MouseButton::Middle => {}
    }
  }));
}

pub fn create() -> Result<TrayIcon, String> {
  let picture = image::load_from_memory(PICTURE).map_err(|e| e.to_string())?.thumbnail(64, 64).to_rgba8();
  let (width, height) = picture.dimensions();
  let icon = Icon::from_rgba(picture.into_raw(), width, height).map_err(|e| e.to_string())?;
  TrayIconBuilder::new().with_id("myfileexplorer").with_tooltip(TITLE).with_icon(icon).build().map_err(|e| e.to_string())
}

/// Windows puts new tray icons in the overflow. The tray is the only way back to a hidden
/// window, so the icon asks once to be shown, as in Settings > Taskbar. A reader who hides
/// it again is left alone.
#[cfg(windows)]
pub fn promote(marker: std::path::PathBuf, post: Post) {
  use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
  if cfg!(debug_assertions) || marker.exists() {
    return;
  }
  let Ok(exe) = std::env::current_exe().map(|e| e.to_string_lossy().to_lowercase()) else { return };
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
          post.send(|app| app.make_tray());
        }
        let _ = std::fs::write(&marker, "");
        return;
      }
    }
  });
}
