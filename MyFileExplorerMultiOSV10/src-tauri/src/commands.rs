//! Everything the pages can ask for. Whatever may touch a disk is `async` and runs on a
//! worker thread, so a sleeping drive or a slow network never freezes a window.

use crate::app::{explorers, save_settings, st, tell, tell_all, State};
use crate::files::listing::{self, Entry, ListOptions, Listing};
use crate::files::ops::{self, Conflict, Measure, Progress, Report, Transfer};
use crate::files::places::{self, Drive};
use crate::files::undo::{self, Step};
use crate::files::volumes::Status;
use crate::files::{fail, thumbs, FileError, Outcome};
use crate::settings::{self, Settings};
use crate::{autostart, indexing, windows};
use notify::Watcher;
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewWindow};

type Done<T> = Result<T, FileError>;

async fn worker<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Done<T> {
  tauri::async_runtime::spawn_blocking(work).await.map_err(|e| other(e.to_string()))
}

fn other(detail: String) -> FileError {
  FileError { detail, ..fail("other", Path::new("")) }
}

// ---------------------------------------------------------------------------------------
// Start and settings

#[tauri::command]
pub fn boot(app: AppHandle, window: WebviewWindow) -> Value {
  let mut s = st(&app);
  let open = s.open_first.take();
  json!({
    "settings": s.settings,
    "slot": s.slot(window.label()).cloned(),
    "open": open,
    "os": std::env::consts::OS,
    "version": env!("CARGO_PKG_VERSION"),
    "home": app.path().home_dir().ok(),
    "canUndo": s.history.can_undo(),
    "canRedo": s.history.can_redo(),
    "cut": s.cut,
    "maximized": window.is_maximized().unwrap_or(false),
  })
}

/// The page has drawn itself. A window started hidden stays so.
#[tauri::command]
pub fn page_ready(app: AppHandle, window: WebviewWindow) {
  if windows::page_ready(window.label()) && !crate::started_hidden(&app) {
    windows::reveal(&window);
  }
}

#[tauri::command]
pub async fn update_settings(app: AppHandle, patch: Value) -> Done<Settings> {
  let before = st(&app).settings.clone();
  let mut next = before.clone().with(&patch);
  let mut trouble = None;
  if next.start_at_login != before.start_at_login {
    let (handle, on) = (app.clone(), next.start_at_login);
    if let Err(detail) = worker(move || autostart::set(&handle, on)).await? {
      next.start_at_login = before.start_at_login;
      trouble = Some(FileError { detail, ..fail("autostart", Path::new("")) });
    }
  }
  st(&app).settings = next.clone();
  if next.layer != before.layer {
    explorers(&app).iter().for_each(|win| windows::apply_layer(win, &next.layer));
  }
  #[cfg(target_os = "linux")]
  if next.language != before.language {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || drop(crate::tray::create(&handle)));
  }
  tell_all(&app, "settings", next.clone());
  save_settings(&app).map_err(|e| crate::files::from_io(&e, &st(&app).settings_file()))?;
  trouble.map_or(Ok(next), Err)
}

#[tauri::command]
pub fn default_settings(app: AppHandle) -> Settings {
  // Favourites and the start entry are the reader's own work, not a preference to reset.
  let own = st(&app).settings.clone();
  Settings { favorites: own.favorites, start_folder: own.start_folder, language: own.language, start_at_login: own.start_at_login, ..Settings::default() }
}

#[tauri::command]
pub fn save_slot(app: AppHandle, window: WebviewWindow, patch: Value) {
  {
    let mut s = st(&app);
    let Some(slot) = s.slot(window.label()) else { return };
    *slot = slot.clone().with(&patch);
    if let Some(folder) = slot.tabs.get(slot.active).cloned() {
      s.last_folder = Some(folder);
    }
  }
  windows::save_soon(&app);
}

#[tauri::command]
pub async fn pick_folder(app: AppHandle, window: WebviewWindow, start: Option<String>) -> Option<PathBuf> {
  use tauri_plugin_dialog::DialogExt;
  let mut dialog = app.dialog().file().set_parent(&window);
  if let Some(dir) = start.filter(|dir| !dir.is_empty()) {
    dialog = dialog.set_directory(dir);
  }
  dialog.blocking_pick_folder()?.into_path().ok()
}

/// Copies the chosen picture, reduced to screen size, into the settings folder.
#[tauri::command]
pub async fn pick_wallpaper(app: AppHandle, window: WebviewWindow) -> Done<Option<String>> {
  use tauri_plugin_dialog::DialogExt;
  let picked = app.dialog().file().set_parent(&window).add_filter("Images", &["png", "jpg", "jpeg", "gif", "webp", "bmp"]).blocking_pick_file();
  let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
  let dir = st(&app).dir.clone();
  worker(move || {
    let picture = thumbs::load(&path).ok_or_else(|| fail("badPicture", &path))?;
    let picture = if picture.width().max(picture.height()) > 2560 { picture.thumbnail(2560, 2560) } else { picture };
    let (bytes, mime) = thumbs::encode(&picture);
    let ext = if mime == "image/png" { "png" } else { "jpg" };
    let name = format!("wallpaper-{}.{ext}", listing::millis(std::time::SystemTime::now()));
    std::fs::write(dir.join(&name), bytes).map_err(|e| crate::files::from_io(&e, &dir))?;
    Ok(Some(name))
  })
  .await?
}

#[tauri::command]
pub async fn wallpaper(app: AppHandle, name: String) -> Option<String> {
  use base64::Engine;
  let path = st(&app).dir.join(&name);
  if !settings::is_wallpaper(&name) {
    return None;
  }
  let bytes = worker(move || std::fs::read(path)).await.ok()?.ok()?;
  let mime = if name.ends_with("png") { "png" } else { "jpeg" };
  Some(format!("data:image/{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

// ---------------------------------------------------------------------------------------
// Looking

#[tauri::command]
pub async fn list_dir(path: PathBuf, options: ListOptions) -> Done<Listing> {
  worker(move || listing::list(&path, &options)).await?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resolved {
  path: PathBuf,
  dir: bool,
}

#[tauri::command]
pub async fn resolve_path(app: AppHandle, input: String, base: PathBuf) -> Done<Resolved> {
  let home = app.path().home_dir().ok();
  worker(move || {
    let path = listing::resolve(&input, &base, home.as_deref());
    match std::fs::metadata(&path) {
      Ok(meta) => Ok(Resolved { dir: meta.is_dir(), path }),
      Err(e) => Err(crate::files::from_io(&e, &path)),
    }
  })
  .await?
}

#[derive(Serialize)]
pub struct Places {
  /// (home, desktop, ... ; path), in the order they are shown.
  folders: Vec<(&'static str, PathBuf)>,
  drives: Vec<Drive>,
}

#[tauri::command]
pub async fn places(app: AppHandle) -> Done<Places> {
  let known = app.path();
  let folders = [
    ("home", known.home_dir()),
    ("desktop", known.desktop_dir()),
    ("downloads", known.download_dir()),
    ("documents", known.document_dir()),
    ("pictures", known.picture_dir()),
    ("music", known.audio_dir()),
    ("videos", known.video_dir()),
  ];
  let folders: Vec<_> = folders.into_iter().filter_map(|(name, path)| Some((name, path.ok()?))).collect();
  worker(move || Places { folders: folders.into_iter().filter(|(_, path)| path.is_dir()).collect(), drives: places::drives() }).await
}

#[tauri::command]
pub async fn drive_key() -> Done<String> {
  worker(places::drive_key).await
}

#[derive(Default)]
pub struct Thumbs {
  cache: Mutex<thumbs::Cache>,
}

/// Decoding uses a lot of memory for a moment, so only a few run at once.
static DECODERS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);

#[tauri::command]
pub async fn thumbnail(app: AppHandle, path: PathBuf, modified: u64, edge: u32) -> Option<String> {
  let edge = edge.clamp(32, 512);
  let cached = |app: &AppHandle| app.state::<Thumbs>().cache.lock().ok()?.get(&path, modified, edge);
  if let Some(url) = cached(&app) {
    return Some(url).filter(|url| !url.is_empty());
  }
  let _turn = DECODERS.acquire().await.ok()?;
  let source = path.clone();
  let url = worker(move || thumbs::thumbnail(&source, edge)).await.ok()?;
  if let Ok(mut cache) = app.state::<Thumbs>().cache.lock() {
    // A picture that cannot be read is remembered too, as empty.
    cache.put(&path, modified, edge, url.clone().unwrap_or_default());
  }
  url
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Details {
  entry: Entry,
  created: u64,
  accessed: u64,
  read_only: bool,
  target: Option<PathBuf>,
  mode: Option<String>,
}

#[tauri::command]
pub async fn details(path: PathBuf) -> Done<Details> {
  worker(move || {
    let own = path.symlink_metadata().map_err(|e| crate::files::from_io(&e, &path))?;
    let target = std::fs::read_link(&path).ok();
    let time = |t: std::io::Result<std::time::SystemTime>| t.map_or(0, listing::millis);
    let (created, accessed, read_only) = (time(own.created()), time(own.accessed()), own.permissions().readonly());
    #[cfg(unix)]
    let mode = Some(format!("{:03o}", std::os::unix::fs::PermissionsExt::mode(&own.permissions()) & 0o777));
    #[cfg(not(unix))]
    let mode = None;
    let entry = listing::read_entry(&path, Some(own)).ok_or_else(|| fail("root", &path))?;
    Ok(Details { entry, created, accessed, read_only, target, mode })
  })
  .await?
}

/// Adds up sizes for the properties window; `cancel_job` stops it when that window closes.
#[tauri::command]
pub async fn measure(app: AppHandle, job: String, paths: Vec<PathBuf>) -> Done<Measure> {
  let work = Job::begin(&app, &job);
  let progress = work.progress.clone();
  worker(move || {
    paths.iter().fold(Measure::default(), |sum, path| {
      let one = ops::measure(path, &progress.cancel);
      Measure { bytes: sum.bytes + one.bytes, files: sum.files + one.files, folders: sum.folders + one.folders }
    })
  })
  .await
}

/// `folder` None searches every disk. The search goes on until stopped, so that the list on
/// screen follows the disk.
#[tauri::command]
pub fn start_search(app: AppHandle, window: WebviewWindow, id: u64, folder: Option<PathBuf>, query: String, hidden: bool) {
  let label = window.label().to_string();
  let cancel = Arc::new(AtomicBool::new(false));
  if let Some(old) = st(&app).searches.insert(label.clone(), cancel.clone()) {
    old.store(true, Ordering::Relaxed);
  }
  indexing::search(&app, label, id, folder, query, hidden, cancel);
}

#[tauri::command]
pub fn index_status(app: AppHandle) -> Vec<Status> {
  indexing::volumes(&app).status()
}

#[tauri::command]
pub fn rebuild_index() {
  indexing::rebuild();
}

#[tauri::command]
pub fn stop_search(app: AppHandle, window: WebviewWindow) {
  if let Some(old) = st(&app).searches.remove(window.label()) {
    old.store(true, Ordering::Relaxed);
  }
}

/// Tells the window when something in its folder changes. False means the folder is not
/// watched and the page should look again by itself.
#[tauri::command]
pub async fn watch_dir(app: AppHandle, window: WebviewWindow, path: PathBuf) -> Done<bool> {
  let label = window.label().to_string();
  if st(&app).watchers.get(&label).is_some_and(|(watched, _)| *watched == path) {
    return Ok(true);
  }
  worker(move || {
    let old = st(&app).watchers.remove(&label);
    drop(old);
    if !places::can_watch(&path) {
      return false;
    }
    let (sender, changes) = channel();
    let watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
      // Being read is not a change; on Linux our own listing would report itself forever.
      if !matches!(event, Ok(notify::Event { kind: notify::EventKind::Access(_), .. })) {
        let _ = sender.send(());
      }
    });
    let Ok(mut watcher) = watcher else { return false };
    if watcher.watch(&path, notify::RecursiveMode::NonRecursive).is_err() {
      return false;
    }
    st(&app).watchers.insert(label.clone(), (path.clone(), watcher));
    std::thread::spawn(move || {
      // Ends when the watcher, and with it the sender, is dropped.
      while changes.recv().is_ok() {
        let since = Instant::now();
        while since.elapsed() < Duration::from_millis(1000) {
          match changes.recv_timeout(Duration::from_millis(180)) {
            Ok(()) => {}
            Err(RecvTimeoutError::Timeout) => break,
            Err(RecvTimeoutError::Disconnected) => return,
          }
        }
        tell(&app, &label, "changed", &path);
      }
    });
    true
  })
  .await
}

// ---------------------------------------------------------------------------------------
// Opening

#[tauri::command]
pub async fn open_path(path: PathBuf) -> Done<()> {
  worker(move || {
    if !path.exists() {
      return Err(fail("notFound", &path));
    }
    open::that_detached(&path).map_err(|e| crate::files::from_io(&e, &path))
  })
  .await?
}

/// The system's "choose a program" window. Only Windows has one to call.
#[tauri::command]
pub async fn open_with(path: PathBuf) -> Done<()> {
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    let command = format!("shell32.dll,OpenAs_RunDLL {}", path.display());
    return std::process::Command::new("rundll32.exe").raw_arg(command).spawn().map(|_| ()).map_err(|e| crate::files::from_io(&e, &path));
  }
  #[cfg(not(windows))]
  Err(fail("other", &path))
}

/// Shows the item in the system's own file manager.
#[tauri::command]
pub async fn reveal_path(app: AppHandle, path: PathBuf) -> Done<()> {
  use tauri_plugin_opener::OpenerExt;
  worker(move || app.opener().reveal_item_in_dir(&path).map_err(|e| FileError { detail: e.to_string(), ..fail("other", &path) })).await?
}

/// The folder is passed as the working directory, never as text a shell would read.
#[tauri::command]
pub async fn open_terminal(dir: PathBuf) -> Done<()> {
  use std::process::Command;
  let choices: &[(&str, &[&str])] = match std::env::consts::OS {
    "windows" => &[("wt.exe", &["-d", "."]), ("powershell.exe", &[])],
    "macos" => &[("open", &["-a", "Terminal", "."])],
    _ => &[("x-terminal-emulator", &[]), ("gnome-terminal", &[]), ("konsole", &[]), ("xfce4-terminal", &[]), ("xterm", &[])],
  };
  let mut last = None;
  for (program, args) in choices {
    let mut command = Command::new(program);
    command.args(*args).current_dir(&dir);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x10); // its own console
    match command.spawn() {
      Ok(_) => return Ok(()),
      Err(e) => last = Some(crate::files::from_io(&e, &dir)),
    }
  }
  Err(last.unwrap_or_else(|| fail("other", &dir)))
}

// ---------------------------------------------------------------------------------------
// Changing

/// A running operation: listed so it can be cancelled, taken off the list however it ends.
struct Job {
  app: AppHandle,
  id: String,
  progress: Arc<Progress>,
}

impl Job {
  fn begin(app: &AppHandle, id: &str) -> Job {
    let progress = Arc::new(Progress::default());
    st(app).jobs.insert(id.to_string(), progress.clone());
    Job { app: app.clone(), id: id.to_string(), progress }
  }
}

impl Drop for Job {
  fn drop(&mut self) {
    st(&self.app).jobs.remove(&self.id);
  }
}

/// Runs a file operation on a worker and reports its progress to the window meanwhile.
async fn run_job(app: &AppHandle, window: &WebviewWindow, id: &str, work: impl FnOnce(&Progress) -> Report + Send + 'static) -> Done<Report> {
  let job = Job::begin(app, id);
  let progress = job.progress.clone();
  let mut running = tauri::async_runtime::spawn_blocking(move || work(&progress));
  loop {
    match tokio::time::timeout(Duration::from_millis(150), &mut running).await {
      Ok(report) => return report.map_err(|e| other(e.to_string())),
      Err(_) => {
        let p = &job.progress;
        let current = p.current.lock().map(|name| name.clone()).unwrap_or_default();
        tell(app, window.label(), "job", json!({ "id": id, "done": p.done.load(Ordering::Relaxed), "total": p.total.load(Ordering::Relaxed), "current": current }));
      }
    }
  }
}

fn remember(app: &AppHandle, step: Step) {
  indexing::volumes(app).touch(step.paths());
  st(app).history.push(step);
  tell_history(app);
}

fn tell_history(app: &AppHandle) {
  let can = {
    let s = st(app);
    json!({ "undo": s.history.can_undo(), "redo": s.history.can_redo() })
  };
  tell_all(app, "history", can);
}

#[tauri::command]
pub fn cancel_job(app: AppHandle, job: String) {
  if let Some(progress) = st(&app).jobs.get(&job) {
    progress.cancel.store(true, Ordering::Relaxed);
  }
}

#[tauri::command]
pub async fn create(app: AppHandle, dir: PathBuf, name: String, folder: bool) -> Outcome<PathBuf> {
  let path = worker(move || ops::create(&dir, &name, folder)).await??;
  remember(&app, Step::Created(vec![path.clone()]));
  Ok(path)
}

#[tauri::command]
pub async fn rename(app: AppHandle, path: PathBuf, name: String) -> Outcome<PathBuf> {
  let was = path.clone();
  let now = worker(move || ops::rename(&path, &name)).await??;
  if was != now {
    remember(&app, Step::Moved(vec![(was, now.clone())]));
  }
  Ok(now)
}

#[tauri::command]
pub async fn conflicts(kind: Transfer, sources: Vec<PathBuf>, dest: PathBuf) -> Done<Vec<String>> {
  worker(move || ops::conflicts(kind, &sources, &dest)).await
}

/// What dropping these here should do unless told otherwise: move on one disk, copy across.
#[tauri::command]
pub async fn same_disk(sources: Vec<PathBuf>, dest: PathBuf) -> Done<bool> {
  worker(move || sources.iter().all(|source| places::same_disk(source, &dest))).await
}

#[tauri::command]
pub async fn transfer(app: AppHandle, window: WebviewWindow, job: String, kind: Transfer, sources: Vec<PathBuf>, dest: PathBuf, conflict: Conflict) -> Done<Report> {
  let report = run_job(&app, &window, &job, move |progress| ops::transfer(kind, &sources, &dest, conflict, progress)).await?;
  remember(&app, if kind == Transfer::Move { Step::Moved(report.moved.clone()) } else { Step::Created(report.created.clone()) });
  Ok(report)
}

/// Whether all of these would go to a trash they can come back from.
#[tauri::command]
pub async fn has_trash(paths: Vec<PathBuf>) -> Done<bool> {
  worker(move || paths.iter().all(|path| places::has_trash(path))).await
}

#[tauri::command]
pub async fn remove(app: AppHandle, window: WebviewWindow, job: String, paths: Vec<PathBuf>, permanent: bool) -> Done<Report> {
  // Checked again here: the system would delete for good without a word.
  if !permanent {
    if let Some(path) = paths.iter().find(|path| !places::has_trash(path)) {
      return Err(fail("noTrash", path));
    }
  }
  let since = undo::now();
  let report = run_job(&app, &window, &job, move |progress| if permanent { ops::delete(&paths, progress) } else { ops::trash(&paths, progress) }).await?;
  if permanent {
    indexing::volumes(&app).touch(report.finished.iter().map(PathBuf::as_path));
  } else {
    remember(&app, Step::Trashed(report.finished.clone(), since));
  }
  Ok(report)
}

#[tauri::command]
pub async fn step_back(app: AppHandle, window: WebviewWindow, job: String, redo: bool) -> Done<Option<Report>> {
  let step = st(&app).history.take(redo);
  tell_history(&app);
  let Some(step) = step else { return Ok(None) };
  let touched = step.clone();
  let back = std::sync::Arc::new(Mutex::new(None));
  let slot = back.clone();
  let report = run_job(&app, &window, &job, move |progress| {
    let (report, step) = undo::revert(step, progress);
    *slot.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(step);
    report
  })
  .await?;
  if let Some(step) = back.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).take() {
    st(&app).history.put(!redo, step);
  }
  tell_history(&app);
  indexing::volumes(&app).touch(touched.paths());
  Ok(Some(report))
}

// ---------------------------------------------------------------------------------------
// Clipboard and dragging out

/// Kept open: on Linux what was copied is gone once its owner lets go of the clipboard.
#[derive(Default)]
pub struct Clipboard(Mutex<Option<arboard::Clipboard>>);

fn with_clipboard<T>(app: &AppHandle, act: impl Fn(&mut arboard::Clipboard) -> Result<T, arboard::Error>) -> Done<T> {
  let state = app.state::<Clipboard>();
  let mut held = state.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  if held.is_none() {
    *held = Some(arboard::Clipboard::new().map_err(|e| other(e.to_string()))?);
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
      result => return result.map_err(|e| FileError { detail: e.to_string(), ..fail("clipboard", Path::new("")) }),
    }
  }
}

/// Tests get a clipboard of their own, so that they never replace what the user has copied.
fn test_clip(app: &AppHandle, act: impl FnOnce(&mut Vec<PathBuf>)) -> bool {
  let mut s = st(app);
  if s.isolated {
    act(&mut s.test_clip);
  }
  s.isolated
}

fn set_cut(app: &AppHandle, paths: Vec<PathBuf>) {
  st(app).cut = paths.clone();
  tell_all(app, "cut", paths);
}

#[tauri::command]
pub async fn clipboard_put(app: AppHandle, paths: Vec<PathBuf>, cut: bool) -> Done<()> {
  if !test_clip(&app, |held| *held = paths.clone()) {
    let (handle, list) = (app.clone(), paths.clone());
    worker(move || with_clipboard(&handle, |clipboard| clipboard.set().file_list(&list))).await??;
  }
  set_cut(&app, if cut { paths } else { Vec::new() });
  Ok(())
}

#[derive(Serialize)]
pub struct Pasted {
  paths: Vec<PathBuf>,
  cut: bool,
}

#[tauri::command]
pub async fn clipboard_take(app: AppHandle) -> Done<Pasted> {
  let mut paths = Vec::new();
  if !test_clip(&app, |held| paths = held.clone()) {
    let handle = app.clone();
    // No files on the clipboard is an empty answer, not an error.
    paths = worker(move || with_clipboard(&handle, |clipboard| clipboard.get().file_list())).await?.unwrap_or_default();
  }
  let cut = !paths.is_empty() && st(&app).cut == paths;
  Ok(Pasted { paths, cut })
}

/// After a cut has been pasted there is nothing left to move.
#[tauri::command]
pub async fn clipboard_spent(app: AppHandle) -> Done<()> {
  set_cut(&app, Vec::new());
  if test_clip(&app, Vec::clear) {
    return Ok(());
  }
  worker(move || with_clipboard(&app, |clipboard| clipboard.clear())).await?
}

#[tauri::command]
pub async fn copy_text(app: AppHandle, text: String) -> Done<()> {
  if test_clip(&app, |held| *held = vec![text.clone().into()]) {
    return Ok(());
  }
  worker(move || with_clipboard(&app, |clipboard| clipboard.set_text(text.as_str()))).await??;
  Ok(())
}

/// Hands the pointer's drag over to the system once it leaves the window.
#[tauri::command]
pub fn drag_out(app: AppHandle, window: WebviewWindow, paths: Vec<PathBuf>) {
  let win = window.clone();
  let _ = window.run_on_main_thread(move || {
    let image = drag::Image::Raw(include_bytes!("../../assets/drag.png").to_vec());
    let (handle, label) = (app.clone(), win.label().to_string());
    let ended = move |_result, _at| tell(&handle, &label, "drag-ended", ());
    #[cfg(target_os = "linux")]
    let started = win.gtk_window().map_err(|e| e.to_string()).and_then(|win| drag::start_drag(&win, drag::DragItem::Files(paths), image, ended, Default::default()).map_err(|e| e.to_string()));
    #[cfg(not(target_os = "linux"))]
    let started = drag::start_drag(&win, drag::DragItem::Files(paths), image, ended, Default::default()).map_err(|e| e.to_string());
    if let Err(error) = started {
      eprintln!("MyFileExplorer: drag: {error}");
      tell(&app, win.label(), "drag-ended", ());
    }
  });
}

// ---------------------------------------------------------------------------------------
// Windows, dialogs, menu

#[tauri::command]
pub fn window_control(app: AppHandle, window: WebviewWindow, action: String) {
  let _ = match action.as_str() {
    "move" => window.start_dragging(),
    "minimize" => window.minimize(),
    "maximize" if window.is_maximized().unwrap_or(false) => window.unmaximize(),
    "maximize" => window.maximize(),
    "close" => {
      windows::close_window(&app, window.label());
      Ok(())
    }
    _ => Ok(()),
  };
}

#[tauri::command]
pub fn start_resize(window: WebviewWindow, edge: String) {
  use tauri_runtime::ResizeDirection::*;
  let edge = match edge.as_str() {
    "n" => North,
    "s" => South,
    "e" => East,
    "w" => West,
    "ne" => NorthEast,
    "nw" => NorthWest,
    "sw" => SouthWest,
    _ => SouthEast,
  };
  let _ = window.as_ref().window().start_resize_dragging(edge);
}

#[tauri::command]
pub async fn new_window(app: AppHandle, path: Option<String>) -> bool {
  windows::new_window(&app, path)
}

#[tauri::command]
pub fn quit(app: AppHandle) {
  windows::quit(&app);
}

#[tauri::command]
pub async fn show_menu(app: AppHandle, window: WebviewWindow, spec: Value, x: f64, y: f64) -> Option<String> {
  let anchor = windows::point_in(&window, x, y);
  windows::choose(&app, spec, anchor).await
}

#[tauri::command]
pub fn menu_spec(app: AppHandle) -> Value {
  let s = st(&app);
  s.menu.as_ref().map_or(Value::Null, |menu| json!({ "menu": menu.spec, "settings": s.settings }))
}

#[tauri::command]
pub fn menu_fit(app: AppHandle, window: WebviewWindow, width: f64, height: f64) {
  windows::fit_menu(&app, &window, width, height);
}

#[tauri::command]
pub fn menu_pick(app: AppHandle, id: Option<String>) {
  windows::close_menu(&app, id);
}

#[tauri::command]
pub async fn open_popup(app: AppHandle, window: WebviewWindow, kind: String, spec: Value) -> Value {
  windows::ask(&app, &window, kind, spec).await
}

#[tauri::command]
pub async fn popup_spec(app: AppHandle, window: WebviewWindow) -> Value {
  // The reader may have switched the start entry off in the system meanwhile.
  if st(&app).popups.get(window.label()).is_some_and(|p| p.kind == "settings") {
    let handle = app.clone();
    let on = worker(move || autostart::is_on(&handle)).await.unwrap_or(false);
    st(&app).settings.start_at_login = on;
  }
  let s: &State = &st(&app);
  s.popups.get(window.label()).map_or(Value::Null, |p| {
    json!({ "kind": p.kind, "spec": p.spec, "settings": s.settings, "os": std::env::consts::OS, "version": env!("CARGO_PKG_VERSION"), "dir": s.dir })
  })
}

#[tauri::command]
pub fn popup_fit(app: AppHandle, window: WebviewWindow, width: f64, height: f64) {
  windows::fit_popup(&app, &window, width, height);
}

#[tauri::command]
pub fn popup_answer(app: AppHandle, window: WebviewWindow, value: Value) {
  windows::answer(&app, &window, value);
}
