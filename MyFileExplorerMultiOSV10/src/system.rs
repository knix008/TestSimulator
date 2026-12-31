//! What the operating system does for us: other programs, displays, known folders, and the
//! clipboard.

use crate::files::{fail, from_io, FileError};
use crate::placement::Rect;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use winit::event_loop::ActiveEventLoop;

type Done<T> = Result<T, FileError>;

// ---------------------------------------------------------------------------------------
// Other programs

pub fn open(path: &Path) -> Done<()> {
  if !path.exists() {
    return Err(fail("notFound", path));
  }
  open::that_detached(path).map_err(|e| from_io(&e, path))
}

/// The system's "choose a program" window. Only Windows has one to call.
pub fn open_with(path: &Path) -> Done<()> {
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    let command = format!("shell32.dll,OpenAs_RunDLL {}", path.display());
    std::process::Command::new("rundll32.exe").raw_arg(command).spawn().map(drop).map_err(|e| from_io(&e, path))
  }
  #[cfg(not(windows))]
  Err(fail("other", path))
}

/// Shows the item in the system's own file manager.
pub fn reveal(path: &Path) -> Done<()> {
  use std::process::Command;
  if path.symlink_metadata().is_err() {
    return Err(fail("notFound", path));
  }
  #[cfg(windows)]
  let started = {
    use std::os::windows::process::CommandExt;
    // Its own way of quoting: only the path, not the whole argument. No file name holds a quote.
    Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", path.display())).spawn()
  };
  #[cfg(target_os = "macos")]
  let started = Command::new("open").arg("-R").arg(path).spawn();
  #[cfg(target_os = "linux")]
  let started = {
    let address: String = path.to_string_lossy().bytes().map(|b| if b.is_ascii_alphanumeric() || b"/-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
    let asked = Command::new("dbus-send")
      .args(["--session", "--print-reply", "--dest=org.freedesktop.FileManager1", "/org/freedesktop/FileManager1", "org.freedesktop.FileManager1.ShowItems"])
      .args([format!("array:string:file://{address}"), "string:".into()])
      .output();
    // Without such a file manager at least the folder opens.
    match asked {
      Ok(out) if out.status.success() => Ok(()),
      _ => open::that_detached(path.parent().unwrap_or(path)),
    }
  };
  started.map(drop).map_err(|e| from_io(&e, path))
}

/// The folder is passed as the working directory, never as text a shell would read.
pub fn terminal(dir: &Path) -> Done<()> {
  use std::process::Command;
  let choices: &[(&str, &[&str])] = match std::env::consts::OS {
    "windows" => &[("wt.exe", &["-d", "."]), ("powershell.exe", &[])],
    "macos" => &[("open", &["-a", "Terminal", "."])],
    _ => &[("x-terminal-emulator", &[]), ("gnome-terminal", &[]), ("konsole", &[]), ("xfce4-terminal", &[]), ("xterm", &[])],
  };
  let mut last = None;
  for (program, args) in choices {
    let mut command = Command::new(program);
    command.args(*args).current_dir(dir);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x10); // its own console
    match command.spawn() {
      Ok(_) => return Ok(()),
      Err(e) => last = Some(from_io(&e, dir)),
    }
  }
  Err(last.unwrap_or_else(|| fail("other", dir)))
}

// ---------------------------------------------------------------------------------------
// Displays

#[cfg(windows)]
fn work_area(monitor: &winit::monitor::MonitorHandle) -> Option<Rect> {
  use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
  use winit::platform::windows::MonitorHandleExtWindows;
  let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
  // SAFETY: the handle comes from the system, and `info` says how large it is.
  let known = unsafe { GetMonitorInfoW(monitor.hmonitor() as _, &mut info) } != 0;
  let area = info.rcWork;
  known.then(|| Rect::new(area.left.into(), area.top.into(), (area.right - area.left).into(), (area.bottom - area.top).into()))
}

#[cfg(not(windows))]
fn work_area(_monitor: &winit::monitor::MonitorHandle) -> Option<Rect> {
  None
}

/// Every display without the system's own bars, where the system tells; and its scale.
pub fn displays(el: &ActiveEventLoop) -> Vec<(Rect, f64)> {
  let mut list: Vec<(Rect, f64)> = Vec::new();
  for monitor in el.primary_monitor().into_iter().chain(el.available_monitors()) {
    let whole = || {
      let (at, size) = (monitor.position(), monitor.size());
      Rect::new(at.x.into(), at.y.into(), size.width.into(), size.height.into())
    };
    let area = work_area(&monitor).unwrap_or_else(whole);
    if !list.iter().any(|(own, _)| *own == area) {
      list.push((area, monitor.scale_factor()));
    }
  }
  list
}

/// Where the pointer is, in physical pixels. Only Windows says so while files are dragged.
pub fn pointer() -> Option<(f64, f64)> {
  #[cfg(windows)]
  {
    use windows_sys::Win32::Foundation::POINT;
    let mut at = POINT { x: 0, y: 0 };
    // SAFETY: `at` outlives the call.
    let known = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut at) } != 0;
    known.then_some((at.x.into(), at.y.into()))
  }
  #[cfg(not(windows))]
  None
}

// ---------------------------------------------------------------------------------------
// Known folders

pub fn home() -> String {
  dirs::home_dir().unwrap_or_else(|| if cfg!(windows) { "C:\\".into() } else { "/".into() }).to_string_lossy().into_owned()
}

pub fn known_folders() -> Vec<(&'static str, String)> {
  let all = [
    ("home", dirs::home_dir()),
    ("desktop", dirs::desktop_dir()),
    ("downloads", dirs::download_dir()),
    ("documents", dirs::document_dir()),
    ("pictures", dirs::picture_dir()),
    ("music", dirs::audio_dir()),
    ("videos", dirs::video_dir()),
  ];
  all.into_iter().filter_map(|(name, path)| Some((name, path.filter(|path| path.is_dir())?.to_string_lossy().into_owned()))).collect()
}

// ---------------------------------------------------------------------------------------
// Clipboard

/// Kept open: on Linux what was copied is gone once its owner lets go of the clipboard.
/// Tests get one of their own, so that they never replace what the user has copied.
pub struct Clipboard {
  own: Mutex<Vec<PathBuf>>,
  system: Mutex<Option<arboard::Clipboard>>,
  isolated: bool,
}

impl Clipboard {
  pub fn new(isolated: bool) -> Self {
    Clipboard { own: Mutex::default(), system: Mutex::default(), isolated }
  }

  fn with<T>(&self, act: impl Fn(&mut arboard::Clipboard) -> Result<T, arboard::Error>) -> Done<T> {
    let error = |e: arboard::Error| FileError { detail: e.to_string(), ..fail("clipboard", Path::new("")) };
    let mut held = self.system.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if held.is_none() {
      *held = Some(arboard::Clipboard::new().map_err(error)?);
    }
    let clipboard = held.as_mut().expect("just opened");
    let mut tries = 0;
    loop {
      match act(clipboard) {
        // Clipboard managers hold it for a moment after every change.
        Err(arboard::Error::ClipboardOccupied) if tries < 10 => {
          tries += 1;
          std::thread::sleep(Duration::from_millis(30));
        }
        result => return result.map_err(error),
      }
    }
  }

  fn own(&self, act: impl FnOnce(&mut Vec<PathBuf>)) -> bool {
    if self.isolated {
      act(&mut self.own.lock().unwrap_or_else(|poisoned| poisoned.into_inner()));
    }
    self.isolated
  }

  pub fn put(&self, paths: &[PathBuf]) -> Done<()> {
    if self.own(|held| *held = paths.to_vec()) { Ok(()) } else { self.with(|clipboard| clipboard.set().file_list(paths)) }
  }

  /// No files on the clipboard is an empty answer, not an error.
  pub fn take(&self) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if self.own(|held| paths = held.clone()) { paths } else { self.with(|clipboard| clipboard.get().file_list()).unwrap_or_default() }
  }

  pub fn clear(&self) {
    if !self.own(Vec::clear) {
      let _ = self.with(|clipboard| clipboard.clear());
    }
  }

  pub fn put_text(&self, text: &str) -> Done<()> {
    if self.own(Vec::clear) { Ok(()) } else { self.with(|clipboard| clipboard.set_text(text)) }
  }
}
