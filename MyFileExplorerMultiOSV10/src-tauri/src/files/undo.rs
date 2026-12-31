//! Taking back the last file operations. Nothing here deletes for good: a copy that is undone
//! goes to the trash, and an old place that has been taken meanwhile is left alone.

use super::names::taken;
use super::ops::{self, Progress, Report};
use super::fail;
use std::path::{Path, PathBuf};

const DEPTH: usize = 50;

#[derive(Clone, Debug, PartialEq)]
pub enum Step {
  /// (where it was, where it went)
  Moved(Vec<(PathBuf, PathBuf)>),
  Created(Vec<PathBuf>),
  /// Original places, and the second the deletion began.
  Trashed(Vec<PathBuf>, i64),
}

impl Step {
  /// Every place this touched.
  pub fn paths(&self) -> Vec<&Path> {
    match self {
      Step::Moved(pairs) => pairs.iter().flat_map(|(was, now)| [was.as_path(), now.as_path()]).collect(),
      Step::Created(paths) | Step::Trashed(paths, _) => paths.iter().map(PathBuf::as_path).collect(),
    }
  }
}

#[derive(Default)]
pub struct History(Vec<Step>);

impl History {
  pub fn push(&mut self, step: Step) {
    let empty = match &step {
      Step::Moved(list) => list.is_empty(),
      Step::Created(list) => list.is_empty(),
      Step::Trashed(list, _) => list.is_empty() || !can_restore(),
    };
    if empty {
      return;
    }
    if self.0.len() == DEPTH {
      self.0.remove(0);
    }
    self.0.push(step);
  }

  pub fn pop(&mut self) -> Option<Step> {
    self.0.pop()
  }

  pub fn is_empty(&self) -> bool {
    self.0.is_empty()
  }
}

/// macOS offers no way to ask the trash for something back.
pub const fn can_restore() -> bool {
  cfg!(not(target_os = "macos"))
}

pub fn revert(step: Step, progress: &Progress) -> Report {
  match step {
    Step::Created(paths) => ops::trash(&paths, progress),
    Step::Trashed(paths, since) => restore(&paths, since),
    Step::Moved(pairs) => {
      let mut report = Report::default();
      for (was, now) in pairs.into_iter().rev() {
        let result = if taken(&was) && !was.to_string_lossy().eq_ignore_ascii_case(&now.to_string_lossy()) {
          Err(fail("exists", &was))
        } else if taken(&was) {
          // Only the letter case changed; the plain rename handles that.
          ops::rename(&now, &was.file_name().unwrap_or_default().to_string_lossy()).map(|_| true)
        } else {
          ops::move_to(&now, &was, progress, &mut report)
        };
        match result {
          Ok(_) => report.finished.push(was),
          Err(error) => report.errors.push(error),
        }
      }
      report
    }
  }
}

#[cfg(not(target_os = "macos"))]
fn restore(paths: &[PathBuf], since: i64) -> Report {
  let mut report = Report::default();
  let listed = match trash::os_limited::list() {
    Ok(listed) => listed,
    Err(e) => {
      report.errors = paths.iter().map(|path| super::FileError { detail: e.to_string(), ..fail("trash", path) }).collect();
      return report;
    }
  };
  for path in paths {
    if taken(path) {
      report.errors.push(fail("exists", path));
      continue;
    }
    // The same name may have been thrown away before; ours is the newest.
    let item = listed.iter().filter(|item| item.time_deleted >= since - 2 && item.original_path() == *path).max_by_key(|item| item.time_deleted);
    match item.map(|item| trash::os_limited::restore_all([item.clone()])) {
      Some(Ok(())) => report.finished.push(path.clone()),
      Some(Err(e)) => report.errors.push(super::FileError { detail: e.to_string(), ..fail("trash", path) }),
      None => report.errors.push(fail("notInTrash", path)),
    }
  }
  report
}

#[cfg(target_os = "macos")]
fn restore(paths: &[PathBuf], _since: i64) -> Report {
  Report { errors: paths.iter().map(|path| fail("notInTrash", path)).collect(), ..Default::default() }
}

pub fn now() -> i64 {
  (super::listing::millis(std::time::SystemTime::now()) / 1000) as i64
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::fs;

  #[test]
  fn a_move_goes_back_unless_the_place_was_taken() {
    let dir = tempfile::tempdir().unwrap();
    let (was, now) = (dir.path().join("was.txt"), dir.path().join("now.txt"));
    fs::write(&now, "x").unwrap();
    let report = revert(Step::Moved(vec![(was.clone(), now.clone())]), &Progress::default());
    assert_eq!((report.finished, fs::read_to_string(&was).unwrap()), (vec![was.clone()], "x".into()));
    fs::write(&now, "y").unwrap();
    let report = revert(Step::Moved(vec![(was.clone(), now.clone())]), &Progress::default());
    assert_eq!((report.errors[0].code, fs::read_to_string(&was).unwrap(), fs::read_to_string(&now).unwrap()), ("exists", "x".into(), "y".into()));
  }

  #[test]
  fn history_forgets_empty_and_very_old_steps() {
    let mut history = History::default();
    history.push(Step::Created(vec![]));
    assert!(history.is_empty());
    for i in 0..60 {
      history.push(Step::Created(vec![PathBuf::from(i.to_string())]));
    }
    assert_eq!(history.pop(), Some(Step::Created(vec![PathBuf::from("59")])));
    assert_eq!(history.0.len(), 49);
  }

  /// Uses the real trash with one tiny file of its own, and takes it back out.
  #[cfg(not(target_os = "macos"))]
  #[test]
  fn a_trashed_file_comes_back() {
    let dir = tempfile::Builder::new().prefix("mfe-trash-").tempdir().unwrap();
    let path = fs::canonicalize(dir.path()).unwrap().join("back again.txt");
    let path = PathBuf::from(path.to_string_lossy().trim_start_matches(r"\\?\"));
    fs::write(&path, "still here").unwrap();
    let since = now();
    let report = ops::trash(std::slice::from_ref(&path), &Progress::default());
    assert!(report.errors.is_empty() && !path.exists(), "{report:?}");
    let report = revert(Step::Trashed(vec![path.clone()], since), &Progress::default());
    assert!(report.errors.is_empty(), "{report:?}");
    assert_eq!(fs::read_to_string(&path).unwrap(), "still here");
  }
}
