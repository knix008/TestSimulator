//! Copying, moving, renaming and deleting.
//!
//! Three rules hold everywhere: nothing is overwritten unless the reader chose "replace"; a file
//! is written beside its target and renamed into place, so a failed or cancelled copy never
//! leaves half a file or destroys the old one; and a source is deleted only after its copy is complete.

use super::names::{check_name, free_path, taken};
use super::{fail, from_io, FileError, Outcome};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Conflict {
  Replace,
  KeepBoth,
  Skip,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Transfer {
  Copy,
  Move,
}

/// Shared between the worker and whoever draws the progress bar.
#[derive(Default)]
pub struct Progress {
  pub cancel: AtomicBool,
  pub total: AtomicU64,
  pub done: AtomicU64,
  pub current: Mutex<String>,
}

impl Progress {
  pub fn cancelled(&self) -> bool {
    self.cancel.load(Ordering::Relaxed)
  }

  fn add(&self, bytes: u64) {
    self.done.fetch_add(bytes, Ordering::Relaxed);
  }

  fn expect(&self, bytes: u64) {
    self.total.fetch_add(bytes, Ordering::Relaxed);
  }

  pub fn name(&self, path: &Path) {
    if let Ok(mut current) = self.current.lock() {
      *current = path.file_name().unwrap_or(path.as_os_str()).to_string_lossy().into_owned();
    }
  }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
  /// Where each finished item is now.
  pub finished: Vec<PathBuf>,
  pub skipped: usize,
  pub errors: Vec<FileError>,
  pub cancelled: bool,
  /// For undo: what came from where, and what was not there before.
  #[serde(skip)]
  pub moved: Vec<(PathBuf, PathBuf)>,
  #[serde(skip)]
  pub created: Vec<PathBuf>,
}

/// The names in `dest` that copying or moving `sources` there would run into.
pub fn conflicts(kind: Transfer, sources: &[PathBuf], dest: &Path) -> Vec<String> {
  sources
    .iter()
    .filter(|source| !(same_folder(source, dest) || kind == Transfer::Move && source.parent() == Some(dest)))
    .filter_map(|source| source.file_name())
    .filter(|name| taken(&dest.join(name)))
    .map(|name| name.to_string_lossy().into_owned())
    .collect()
}

fn same_folder(source: &Path, dest: &Path) -> bool {
  source.parent().is_some_and(|parent| same_place(parent, dest))
}

/// One place on disk under two spellings (letter case, links on the way).
fn same_place(a: &Path, b: &Path) -> bool {
  a == b || matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(a), Ok(b)) if a == b)
}

pub fn transfer(kind: Transfer, sources: &[PathBuf], dest: &Path, conflict: Conflict, progress: &Progress) -> Report {
  let mut report = Report::default();
  if !dest.is_dir() {
    report.errors.push(fail("notFolder", dest));
    return report;
  }
  if kind == Transfer::Copy {
    // Counted first, so the bar knows where the end is.
    for source in sources.iter().filter(|source| source.file_name().is_some()) {
      if progress.cancelled() {
        break;
      }
      progress.expect(measure(source, &progress.cancel).bytes);
    }
  }
  for source in sources {
    if progress.cancelled() {
      report.cancelled = true;
      break;
    }
    if let Err(error) = transfer_one(kind, source, dest, conflict, progress, &mut report) {
      if error.code == "cancelled" {
        report.cancelled = true;
        break;
      }
      report.errors.push(error);
    }
  }
  report
}

fn transfer_one(kind: Transfer, source: &Path, dest: &Path, conflict: Conflict, progress: &Progress, report: &mut Report) -> Outcome<()> {
  let meta = source.symlink_metadata().map_err(|e| from_io(&e, source))?;
  let Some(name) = source.file_name() else { return Err(fail("root", source)) };
  let is_dir = meta.is_dir();
  if is_dir && inside(dest, source) {
    return Err(fail("intoItself", source));
  }
  let mut target = dest.join(name);
  if same_folder(source, dest) {
    if kind == Transfer::Move {
      report.skipped += 1;
      return Ok(());
    }
    target = free_path(dest, &name.to_string_lossy(), is_dir);
  }
  let existed = taken(&target);
  if existed {
    match conflict {
      Conflict::Skip => {
        report.skipped += 1;
        return Ok(());
      }
      Conflict::KeepBoth => target = free_path(dest, &name.to_string_lossy(), is_dir),
      // Replacing the folder that holds the source would delete the source with it.
      Conflict::Replace if inside(source, &target) => return Err(fail("intoItself", source)),
      Conflict::Replace => {}
    }
  }
  let fresh = !taken(&target);
  let result = match kind {
    Transfer::Copy => copy_tree(source, &target, progress, report),
    Transfer::Move => move_to(source, &target, progress, report),
  };
  match result {
    Ok(true) => {
      report.finished.push(target.clone());
      if fresh && kind == Transfer::Move {
        report.moved.push((source.to_path_buf(), target));
      } else if fresh {
        report.created.push(target);
      }
      Ok(())
    }
    // Some of a folder could not be copied. The errors are in the report; what did arrive stays.
    Ok(false) => {
      if fresh && kind == Transfer::Copy {
        report.created.push(target);
      }
      Ok(())
    }
    Err(error) => {
      // A cancelled copy takes back the folder it had begun; a cancelled move keeps both halves.
      if fresh && kind == Transfer::Copy && error.code == "cancelled" {
        let _ = delete_tree(&target);
      }
      Err(error)
    }
  }
}

/// True when `path` is `folder` or lies below it.
fn inside(path: &Path, folder: &Path) -> bool {
  match (fs::canonicalize(path), fs::canonicalize(folder)) {
    (Ok(path), Ok(folder)) => path.starts_with(folder),
    _ => path.starts_with(folder),
  }
}

/// Moves to an exact place. On one disk it is a rename; otherwise a copy, then a delete.
/// True when nothing was left behind.
pub fn move_to(source: &Path, target: &Path, progress: &Progress, report: &mut Report) -> Outcome<bool> {
  progress.name(source);
  if !taken(target) {
    match fs::rename(source, target) {
      Ok(()) => return Ok(true),
      Err(e) if e.kind() == io::ErrorKind::CrossesDevices => {}
      Err(e) => return Err(from_io(&e, source)),
    }
    progress.expect(measure(source, &progress.cancel).bytes);
  } else if !source.is_dir() && target.is_file() {
    match fs::rename(source, target) {
      Ok(()) => return Ok(true),
      Err(e) if e.kind() == io::ErrorKind::CrossesDevices => {}
      Err(e) => return Err(from_io(&e, target)),
    }
  }
  let meta = source.symlink_metadata().map_err(|e| from_io(&e, source))?;
  if meta.is_dir() {
    if taken(target) && !target.is_dir() {
      return Err(fail("exists", target));
    }
    if !taken(target) {
      fs::create_dir(target).map_err(|e| from_io(&e, target))?;
    }
    let mut whole = true;
    for child in children(source)? {
      let Some(name) = child.file_name() else { continue };
      match move_to(&child, &target.join(name), progress, report) {
        Ok(done) => whole &= done,
        Err(error) if error.code == "cancelled" => return Err(error),
        Err(error) => {
          report.errors.push(error);
          whole = false;
        }
      }
    }
    if whole {
      copy_stamp(source, target);
      fs::remove_dir(source).map_err(|e| from_io(&e, source))?;
    }
    return Ok(whole);
  }
  if copy_tree(source, target, progress, report)? {
    delete_tree(source).map_err(|e| from_io(&e, source))?;
    return Ok(true);
  }
  Ok(false)
}

/// Copies one thing to an exact place; a folder that is already there is merged into.
/// True when all of it arrived.
fn copy_tree(source: &Path, target: &Path, progress: &Progress, report: &mut Report) -> Outcome<bool> {
  if progress.cancelled() {
    return Err(fail("cancelled", source));
  }
  progress.name(source);
  let meta = source.symlink_metadata().map_err(|e| from_io(&e, source))?;
  if meta.file_type().is_symlink() {
    if taken(target) {
      return Err(fail("exists", target));
    }
    return copy_link(source, target).map(|()| true).map_err(|e| from_io(&e, source));
  }
  if !meta.is_dir() {
    if target.is_dir() {
      return Err(fail("exists", target));
    }
    return copy_file(source, target, meta.len(), progress).map(|()| true);
  }
  if taken(target) && !target.is_dir() {
    return Err(fail("exists", target));
  }
  let list = children(source)?;
  if !taken(target) {
    fs::create_dir(target).map_err(|e| from_io(&e, target))?;
  }
  let mut whole = true;
  for child in list {
    let Some(name) = child.file_name() else { continue };
    match copy_tree(&child, &target.join(name), progress, report) {
      Ok(done) => whole &= done,
      Err(error) if error.code == "cancelled" => return Err(error),
      Err(error) => {
        report.errors.push(error);
        whole = false;
      }
    }
  }
  copy_stamp(source, target);
  Ok(whole)
}

fn children(dir: &Path) -> Outcome<Vec<PathBuf>> {
  let mut list = Vec::new();
  for item in fs::read_dir(dir).map_err(|e| from_io(&e, dir))? {
    list.push(item.map_err(|e| from_io(&e, dir))?.path());
  }
  Ok(list)
}

/// The target keeps the source's dates and, away from Windows, its permissions.
fn copy_stamp(source: &Path, target: &Path) {
  let Ok(meta) = fs::metadata(source) else { return };
  #[cfg(unix)]
  let _ = fs::set_permissions(target, meta.permissions());
  let _ = filetime::set_file_mtime(target, filetime::FileTime::from_last_modification_time(&meta));
}

#[cfg(unix)]
fn copy_link(source: &Path, target: &Path) -> io::Result<()> {
  std::os::unix::fs::symlink(fs::read_link(source)?, target)
}

#[cfg(windows)]
fn copy_link(source: &Path, target: &Path) -> io::Result<()> {
  use std::os::windows::fs::{symlink_dir, symlink_file};
  let to = fs::read_link(source)?;
  if source.is_dir() { symlink_dir(to, target) } else { symlink_file(to, target) }
}

fn copy_file(source: &Path, target: &Path, size: u64, progress: &Progress) -> Outcome<()> {
  static SERIAL: AtomicU64 = AtomicU64::new(0);
  let before = progress.done.load(Ordering::Relaxed);
  let part = target.with_file_name(format!(".mfe-{}-{}.part", std::process::id(), SERIAL.fetch_add(1, Ordering::Relaxed)));
  let result = copy_bytes(source, &part, progress).and_then(|()| {
    copy_stamp(source, &part);
    fs::rename(&part, target)
  });
  if let Err(error) = result {
    remove_part(&part);
    if progress.cancelled() {
      return Err(fail("cancelled", source));
    }
    let mut error = from_io(&error, source);
    // A full disk is the target's trouble, everything else is named by its source.
    if error.code == "noSpace" {
      error.path = target.to_string_lossy().into_owned();
    }
    return Err(error);
  }
  // Systems that copy in one step report nothing on the way.
  progress.done.store(before + size, Ordering::Relaxed);
  Ok(())
}

/// A copy of a read-only file is read-only too, which would keep it from being cleaned up.
fn remove_part(part: &Path) {
  if fs::remove_file(part).is_err() && taken(part) {
    if let Ok(meta) = fs::metadata(part) {
      let mut permissions = meta.permissions();
      #[allow(clippy::permissions_set_readonly_false)]
      permissions.set_readonly(false);
      let _ = fs::set_permissions(part, permissions);
    }
    let _ = fs::remove_file(part);
  }
}

/// The system's own copy keeps attributes and extra streams, such as the mark on downloads.
#[cfg(windows)]
fn copy_bytes(source: &Path, target: &Path, progress: &Progress) -> io::Result<()> {
  use std::ffi::c_void;
  use windows_sys::Win32::Foundation::HANDLE;
  use windows_sys::Win32::Storage::FileSystem::{CopyFileExW, COPY_FILE_FAIL_IF_EXISTS};

  struct Watch<'a> {
    progress: &'a Progress,
    before: u64,
  }
  unsafe extern "system" fn step(_size: i64, moved: i64, _: i64, _: i64, _: u32, _: u32, _: HANDLE, _: HANDLE, data: *const c_void) -> u32 {
    let watch = unsafe { &*(data as *const Watch) };
    watch.progress.done.store(watch.before + moved as u64, Ordering::Relaxed);
    watch.progress.cancelled() as u32 // PROGRESS_CONTINUE or PROGRESS_CANCEL
  }

  let watch = Watch { progress, before: progress.done.load(Ordering::Relaxed) };
  let (from, to) = (super::places::wide(source), super::places::wide(target));
  // SAFETY: both strings end in NUL and `watch` outlives the call, which runs `step` on this thread.
  let ok = unsafe { CopyFileExW(from.as_ptr(), to.as_ptr(), Some(step), &watch as *const Watch as *const c_void, std::ptr::null_mut(), COPY_FILE_FAIL_IF_EXISTS) };
  if ok == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}

/// macOS clones the file when it can and carries tags and extended attributes along.
#[cfg(target_os = "macos")]
fn copy_bytes(source: &Path, target: &Path, _progress: &Progress) -> io::Result<()> {
  fs::copy(source, target).map(|_| ())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn copy_bytes(source: &Path, target: &Path, progress: &Progress) -> io::Result<()> {
  use std::io::{Read, Write};
  let mut from = fs::File::open(source)?;
  if !from.metadata()?.is_file() {
    return Err(io::Error::new(io::ErrorKind::Unsupported, "not a regular file"));
  }
  let mut to = fs::OpenOptions::new().write(true).create_new(true).open(target)?;
  let mut buffer = vec![0; 1 << 20];
  loop {
    if progress.cancelled() {
      return Err(io::ErrorKind::Interrupted.into());
    }
    let count = from.read(&mut buffer)?;
    if count == 0 {
      return to.sync_data();
    }
    to.write_all(&buffer[..count])?;
    progress.add(count as u64);
  }
}

pub fn rename(path: &Path, name: &str) -> Outcome<PathBuf> {
  check_name(name)?;
  let Some(parent) = path.parent().filter(|_| path.file_name().is_some()) else { return Err(fail("root", path)) };
  let target = parent.join(name);
  if target == path {
    return Ok(target);
  }
  // "a" to "A" finds itself on a disk that ignores case; that is not a conflict.
  if taken(&target) && !(target.to_string_lossy().to_lowercase() == path.to_string_lossy().to_lowercase() && same_place(path, &target)) {
    return Err(fail("exists", &target));
  }
  fs::rename(path, &target).map_err(|e| from_io(&e, path))?;
  Ok(target)
}

/// A new empty folder or file. The name given is a wish: a taken one gets a number.
pub fn create(dir: &Path, name: &str, folder: bool) -> Outcome<PathBuf> {
  check_name(name)?;
  let target = free_path(dir, name, folder);
  let made = if folder { fs::create_dir(&target) } else { fs::File::create_new(&target).map(|_| ()) };
  made.map(|()| target).map_err(|e| from_io(&e, dir))
}

/// Deletes for good. Links are removed, never followed.
pub fn delete(paths: &[PathBuf], progress: &Progress) -> Report {
  each(paths, progress, |path| delete_tree(path).map_err(|e| from_io(&e, path)))
}

/// To the system's trash.
pub fn trash(paths: &[PathBuf], progress: &Progress) -> Report {
  each(paths, progress, |path| {
    if !taken(path) {
      return Err(fail("notFound", path));
    }
    #[allow(unused_mut)]
    let mut context = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    {
      // The other way drives Finder by script, which asks the reader for permission first.
      use trash::macos::{DeleteMethod, TrashContextExtMacos};
      context.set_delete_method(DeleteMethod::NsFileManager);
    }
    context.delete(path).map_err(|e| FileError { detail: e.to_string(), ..fail("trash", path) })
  })
}

fn each(paths: &[PathBuf], progress: &Progress, act: impl Fn(&Path) -> Outcome<()>) -> Report {
  let mut report = Report::default();
  progress.expect(paths.len() as u64);
  for path in paths {
    if progress.cancelled() {
      report.cancelled = true;
      break;
    }
    progress.name(path);
    if path.file_name().is_none() {
      report.errors.push(fail("root", path));
      continue;
    }
    match act(path) {
      Ok(()) => report.finished.push(path.clone()),
      Err(error) => report.errors.push(error),
    }
    progress.add(1);
  }
  report
}

fn delete_tree(path: &Path) -> io::Result<()> {
  let meta = path.symlink_metadata()?;
  #[cfg(windows)]
  {
    use std::os::windows::fs::MetadataExt;
    if meta.file_type().is_symlink() && meta.file_attributes() & 0x10 != 0 {
      return fs::remove_dir(path);
    }
  }
  if meta.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Measure {
  pub bytes: u64,
  pub files: u64,
  pub folders: u64,
}

/// Size and count of a file or a whole folder. Links count as themselves.
pub fn measure(path: &Path, cancel: &AtomicBool) -> Measure {
  let mut sum = Measure::default();
  let mut stack = vec![path.to_path_buf()];
  while let Some(next) = stack.pop() {
    if cancel.load(Ordering::Relaxed) {
      break;
    }
    let Ok(meta) = next.symlink_metadata() else { continue };
    if meta.is_dir() {
      sum.folders += 1;
      if let Ok(reader) = fs::read_dir(&next) {
        stack.extend(reader.flatten().map(|item| item.path()));
      }
    } else {
      sum.files += 1;
      sum.bytes += if meta.is_file() { meta.len() } else { 0 };
    }
  }
  sum
}

#[cfg(test)]
mod tests {
  use super::*;

  struct Lab(tempfile::TempDir);

  impl Lab {
    fn new() -> Self {
      Lab(tempfile::tempdir().unwrap())
    }
    fn at(&self, path: &str) -> PathBuf {
      self.0.path().join(path)
    }
    fn file(&self, path: &str, text: &str) -> PathBuf {
      let path = self.at(path);
      fs::create_dir_all(path.parent().unwrap()).unwrap();
      fs::write(&path, text).unwrap();
      path
    }
    fn dir(&self, path: &str) -> PathBuf {
      let path = self.at(path);
      fs::create_dir_all(&path).unwrap();
      path
    }
    fn read(&self, path: &str) -> String {
      fs::read_to_string(self.at(path)).unwrap_or_else(|_| "<none>".into())
    }
    fn leftovers(&self) -> usize {
      fn count(dir: &Path) -> usize {
        fs::read_dir(dir).unwrap().flatten().map(|i| if i.path().is_dir() { count(&i.path()) } else { i.file_name().to_string_lossy().ends_with(".part") as usize }).sum()
      }
      count(self.0.path())
    }
  }

  fn go(kind: Transfer, sources: &[PathBuf], dest: &Path, conflict: Conflict) -> Report {
    transfer(kind, sources, dest, conflict, &Progress::default())
  }

  #[test]
  fn a_folder_is_copied_whole_with_its_dates() {
    let lab = Lab::new();
    let source = lab.file("src/a/b.txt", "hello").parent().unwrap().to_path_buf();
    lab.dir("src/a/empty");
    let old = filetime::FileTime::from_unix_time(1_500_000_000, 0);
    filetime::set_file_mtime(source.join("b.txt"), old).unwrap();
    let progress = Progress::default();
    let report = transfer(Transfer::Copy, std::slice::from_ref(&source), &lab.dir("dest"), Conflict::Skip, &progress);
    assert!(report.errors.is_empty(), "{report:?}");
    assert_eq!(report.created, [lab.at("dest/a")]);
    assert_eq!((lab.read("dest/a/b.txt"), lab.read("src/a/b.txt")), ("hello".into(), "hello".into()));
    assert!(lab.at("dest/a/empty").is_dir());
    assert_eq!(filetime::FileTime::from_last_modification_time(&fs::metadata(lab.at("dest/a/b.txt")).unwrap()).unix_seconds(), 1_500_000_000);
    assert_eq!((progress.done.into_inner(), progress.total.into_inner()), (5, 5));
  }

  #[test]
  fn each_answer_to_a_conflict_does_what_it_says() {
    let lab = Lab::new();
    let source = [lab.file("src/a.txt", "new")];
    let dest = lab.dir("dest");
    lab.file("dest/a.txt", "old");
    assert_eq!(conflicts(Transfer::Copy, &source, &dest), ["a.txt"]);
    let report = go(Transfer::Copy, &source, &dest, Conflict::Skip);
    assert_eq!((report.skipped, lab.read("dest/a.txt")), (1, "old".into()));
    let report = go(Transfer::Copy, &source, &dest, Conflict::KeepBoth);
    assert_eq!((report.finished, lab.read("dest/a.txt")), (vec![lab.at("dest/a (2).txt")], "old".into()));
    let report = go(Transfer::Copy, &source, &dest, Conflict::Replace);
    assert_eq!((report.created.len(), lab.read("dest/a.txt")), (0, "new".into()));
    assert_eq!(lab.leftovers(), 0);
  }

  #[test]
  fn replacing_a_folder_merges_it() {
    let lab = Lab::new();
    lab.file("src/box/same.txt", "new");
    lab.file("src/box/added.txt", "added");
    lab.file("dest/box/same.txt", "old");
    lab.file("dest/box/kept.txt", "kept");
    let report = go(Transfer::Move, &[lab.at("src/box")], &lab.at("dest"), Conflict::Replace);
    assert!(report.errors.is_empty(), "{report:?}");
    assert_eq!([lab.read("dest/box/same.txt"), lab.read("dest/box/added.txt"), lab.read("dest/box/kept.txt")], ["new", "added", "kept"]);
    assert!(!lab.at("src/box").exists());
    // A merge cannot be taken back by moving the folder, so it is not offered as one.
    assert!(report.moved.is_empty());
  }

  #[test]
  fn a_file_never_replaces_a_folder() {
    let lab = Lab::new();
    let source = [lab.file("src/x", "file")];
    lab.file("dest/x/precious.txt", "precious");
    for kind in [Transfer::Copy, Transfer::Move] {
      let report = go(kind, &source, &lab.at("dest"), Conflict::Replace);
      assert_eq!(report.errors[0].code, "exists");
      assert_eq!((lab.read("dest/x/precious.txt"), lab.read("src/x")), ("precious".into(), "file".into()));
    }
    let report = go(Transfer::Move, &[lab.at("dest/x")], &lab.at("src"), Conflict::Replace);
    assert_eq!((report.errors[0].code, lab.read("src/x")), ("exists", "file".into()));
    assert_eq!(lab.read("dest/x/precious.txt"), "precious");
  }

  #[test]
  fn a_folder_cannot_go_into_itself_or_over_its_parent() {
    let lab = Lab::new();
    lab.file("a/a/deep.txt", "deep");
    for kind in [Transfer::Copy, Transfer::Move] {
      assert_eq!(go(kind, &[lab.at("a")], &lab.at("a/a"), Conflict::Replace).errors[0].code, "intoItself");
      assert_eq!(go(kind, &[lab.at("a")], &lab.at("a"), Conflict::Replace).errors[0].code, "intoItself");
      assert_eq!(go(kind, &[lab.at("a/a")], lab.0.path(), Conflict::Replace).errors[0].code, "intoItself");
    }
    assert_eq!(lab.read("a/a/deep.txt"), "deep");
  }

  #[test]
  fn the_same_folder_duplicates_a_copy_and_ignores_a_move() {
    let lab = Lab::new();
    let source = [lab.file("a.txt", "x")];
    assert!(conflicts(Transfer::Copy, &source, lab.0.path()).is_empty());
    assert_eq!(go(Transfer::Copy, &source, lab.0.path(), Conflict::Replace).finished, [lab.at("a (2).txt")]);
    assert_eq!(go(Transfer::Move, &source, lab.0.path(), Conflict::Replace).skipped, 1);
    assert_eq!(lab.read("a.txt"), "x");
  }

  #[test]
  fn a_cancelled_copy_leaves_nothing_behind() {
    let lab = Lab::new();
    lab.file("src/a/one.txt", "1");
    let dest = lab.dir("dest");
    let progress = Progress::default();
    progress.cancel.store(true, Ordering::Relaxed);
    let report = transfer(Transfer::Copy, &[lab.at("src/a")], &dest, Conflict::Skip, &progress);
    assert!(report.cancelled);
    let mut inner = Report::default();
    assert_eq!(copy_tree(&lab.at("src/a"), &dest.join("a"), &progress, &mut inner).unwrap_err().code, "cancelled");
    assert_eq!(copy_file(&lab.at("src/a/one.txt"), &dest.join("one.txt"), 1, &progress).unwrap_err().code, "cancelled");
    assert_eq!(fs::read_dir(&dest).unwrap().count(), 0);
  }

  #[test]
  fn one_bad_item_does_not_stop_the_rest() {
    let lab = Lab::new();
    let good = lab.file("src/good.txt", "good");
    let report = go(Transfer::Copy, &[lab.at("src/missing"), good], &lab.dir("dest"), Conflict::Skip);
    assert_eq!((report.errors.len(), report.errors[0].code, report.finished.len()), (1, "notFound", 1));
    assert_eq!(go(Transfer::Copy, &[lab.at("src")], &lab.at("nowhere"), Conflict::Skip).errors[0].code, "notFolder");
  }

  #[test]
  fn renaming_never_overwrites() {
    let lab = Lab::new();
    let a = lab.file("a.txt", "a");
    lab.file("b.txt", "b");
    assert_eq!(rename(&a, "b.txt").unwrap_err().code, "exists");
    assert_eq!(rename(&a, "x/y").unwrap_err().code, "badName");
    assert_eq!(rename(&a, "A.TXT").unwrap(), lab.at("A.TXT"));
    assert!(fs::read_dir(lab.0.path()).unwrap().flatten().any(|i| i.file_name() == "A.TXT"));
    assert_eq!(lab.read("b.txt"), "b");
  }

  #[test]
  fn new_things_get_a_free_name() {
    let lab = Lab::new();
    assert_eq!(create(lab.0.path(), "New", true).unwrap(), lab.at("New"));
    assert_eq!(create(lab.0.path(), "New", true).unwrap(), lab.at("New (2)"));
    assert_eq!(create(lab.0.path(), "n.txt", false).unwrap(), lab.at("n.txt"));
    assert_eq!(create(&lab.at("missing"), "n.txt", false).unwrap_err().code, "notFound");
  }

  #[test]
  fn deleting_a_link_keeps_what_it_points_to() {
    let lab = Lab::new();
    lab.file("real/keep.txt", "keep");
    let link = lab.at("link");
    #[cfg(unix)]
    std::os::unix::fs::symlink(lab.at("real"), &link).unwrap();
    // A junction needs no special rights, unlike a symbolic link.
    #[cfg(windows)]
    assert!(std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(&link).arg(lab.at("real")).output().unwrap().status.success());
    let report = delete(std::slice::from_ref(&link), &Progress::default());
    assert!(report.errors.is_empty(), "{report:?}");
    assert!(!taken(&link));
    assert_eq!(lab.read("real/keep.txt"), "keep");
  }

  #[test]
  fn a_drive_root_is_never_deleted_or_moved() {
    let root = PathBuf::from(if cfg!(windows) { "C:\\" } else { "/" });
    // Checked through the same guard without ever handing the root to the system.
    assert_eq!(each(std::slice::from_ref(&root), &Progress::default(), |_| panic!("reached the disk")).errors[0].code, "root");
    let lab = Lab::new();
    assert_eq!(go(Transfer::Move, &[root], lab.0.path(), Conflict::Skip).errors[0].code, "root");
  }

  #[test]
  fn measuring_counts_everything_below() {
    let lab = Lab::new();
    lab.file("a/b/c.txt", "12345");
    lab.file("a/d.txt", "123");
    assert_eq!(measure(&lab.at("a"), &AtomicBool::new(false)), Measure { bytes: 8, files: 2, folders: 2 });
  }

  #[cfg(windows)]
  #[test]
  fn a_copy_keeps_the_mark_on_a_download_and_read_only() {
    let lab = Lab::new();
    let file = lab.file("src/setup.txt", "body");
    let stream = |path: &Path| PathBuf::from(format!("{}:Zone.Identifier", path.display()));
    fs::write(stream(&file), "[ZoneTransfer]\r\nZoneId=3").unwrap();
    let mut permissions = fs::metadata(&file).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&file, permissions).unwrap();
    let report = go(Transfer::Copy, &[file], &lab.dir("dest"), Conflict::Skip);
    assert!(report.errors.is_empty(), "{report:?}");
    let copy = lab.at("dest/setup.txt");
    assert!(fs::read_to_string(stream(&copy)).unwrap().contains("ZoneId=3"));
    assert!(fs::metadata(&copy).unwrap().permissions().readonly());
  }
}
