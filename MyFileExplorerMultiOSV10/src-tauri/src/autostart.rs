//! "Start with the system": a Run entry on Windows, a LaunchAgent on macOS, an autostart
//! .desktop file on Linux. The system's own record is the truth, because the reader can also
//! switch it off there (Task Manager, Login Items).

use crate::app::{st, NAME};
use auto_launch::{AutoLaunch, AutoLaunchBuilder, WindowsEnableMode};
use tauri::AppHandle;

/// Tells a start with the system from one by hand.
pub const LOGIN_FLAG: &str = "--login";

fn launcher(app: &AppHandle) -> Result<AutoLaunch, String> {
  let isolated = st(app).isolated;
  // A test or a development build must never repoint the installed copy's entry at itself.
  let name = match () {
    _ if isolated => format!("{NAME}-test-{}", std::process::id()),
    _ if cfg!(debug_assertions) => format!("{NAME}-dev"),
    _ => NAME.to_string(),
  };
  // An AppImage runs from a mount that is gone after it ends; the file itself is in $APPIMAGE.
  let exe = match std::env::var_os("APPIMAGE").filter(|_| cfg!(target_os = "linux")) {
    Some(image) => image.into(),
    None => std::env::current_exe().map_err(|e| e.to_string())?,
  };
  AutoLaunchBuilder::new()
    .set_app_name(&name)
    .set_app_path(&exe.to_string_lossy())
    .set_args(&[LOGIN_FLAG])
    .set_windows_enable_mode(WindowsEnableMode::CurrentUser)
    .build()
    .map_err(|e| e.to_string())
}

pub fn is_on(app: &AppHandle) -> bool {
  launcher(app).and_then(|l| l.is_enabled().map_err(|e| e.to_string())).unwrap_or(false)
}

pub fn set(app: &AppHandle, on: bool) -> Result<(), String> {
  let launcher = launcher(app)?;
  if on {
    return launcher.enable().map_err(|e| e.to_string());
  }
  match launcher.is_enabled() {
    Ok(true) => launcher.disable().map_err(|e| e.to_string()),
    _ => Ok(()),
  }
}

/// At start: take over what the system says, and point the entry at this copy if it moved.
pub fn sync(app: &AppHandle) {
  let on = is_on(app);
  if on && !cfg!(debug_assertions) {
    let _ = set(app, true);
  }
  st(app).settings.start_at_login = on;
}
