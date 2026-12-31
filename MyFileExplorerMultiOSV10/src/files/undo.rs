//! Taking back the last file operations, and doing them again. Nothing here deletes for good: a copy that is undone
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

/// Steps that can be taken back, and steps taken back that can be done again. The opposite of
/// a step is a step too, so both ways go through `revert`.
#[derive(Default)]
pub struct History {
  done: Vec<Step>,
  undone: Vec<Step>,
}

impl History {
  /// Something new was done: what had been taken back no longer fits.
  pub fn push(&mut self, step: Step) {
    self.undone.clear();
    self.put(false, step);
  }

  /// `undone` picks the list: true for what can be done again.
  pub fn put(&mut self, undone: bool, step: Step) {
    let empty = match &step {
      Step::Moved(list) => list.is_empty(),
      Step::Created(list) => list.is_empty(),
      Step::Trashed(list, _) => list.is_empty() || !can_restore(),
    };
    if empty {
      return;
    }
    let list = if undone { &mut self.undone } else { &mut self.done };
    if list.len() == DEPTH {
      list.remove(0);
    }
    list.push(step);
  }

  pub fn take(&mut self, undone: bool) -> Option<Step> {
    if undone { &mut self.undone } else { &mut self.done }.pop()
  }

  pub fn can_undo(&self) -> bool {
    !self.done.is_empty()
  }

  pub fn can_redo(&self) -> bool {
    !self.undone.is_empty()
  }
}

/// macOS offers no way to ask the trash for something back.
pub const fn can_restore() -> bool {
  cfg!(not(target_os = "macos"))
}

/// Takes a step back. Also returns the step that takes this back again, for what succeeded.
pub fn revert(step: Step, progress: &Progress) -> (Report, Step) {
  match step {
    Step::Created(paths) => {
      let since = now();
      let report = ops::trash(&paths, progress);
      let back = Step::Trashed(report.finished.clone(), since);
      (report, back)
    }
    Step::Trashed(paths, since) => {
      let report = restore(&paths, since);
      let back = Step::Created(report.finished.clone());
      (report, back)
    }
    Step::Moved(pairs) => {
      let mut report = Report::default();
      let mut back = Vec::new();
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
          Ok(_) => {
            back.push((now, was.clone()));
            report.finished.push(was);
          }
          Err(error) => report.errors.push(error),
        }
      }
      (report, Step::Moved(back))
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
    let (report, back) = revert(Step::Moved(vec![(was.clone(), now.clone())]), &Progress::default());
    assert_eq!((report.finished, fs::read_to_string(&was).unwrap()), (vec![was.clone()], "x".into()));
    let (report, again) = revert(back, &Progress::default());
    assert_eq!((report.finished, was.exists(), &again), (vec![now.clone()], false, &Step::Moved(vec![(was.clone(), now.clone())])), "done again");
    revert(again, &Progress::default());
    fs::write(&now, "y").unwrap();
    let (report, back) = revert(Step::Moved(vec![(was.clone(), now.clone())]), &Progress::default());
    assert_eq!(back, Step::Moved(vec![]));
    assert_eq!((report.errors[0].code, fs::read_to_string(&was).unwrap(), fs::read_to_string(&now).unwrap()), ("exists", "x".into(), "y".into()));
  }

  #[test]
  fn history_forgets_empty_and_very_old_steps() {
    let mut history = History::default();
    history.push(Step::Created(vec![]));
    assert!(!history.can_undo());
    for i in 0..60 {
      history.push(Step::Created(vec![PathBuf::from(i.to_string())]));
    }
    let last = history.take(false).unwrap();
    assert_eq!(last, Step::Created(vec![PathBuf::from("59")]));
    assert_eq!(history.done.len(), 49);
    history.put(true, last);
    assert!(history.can_redo());
    history.push(Step::Created(vec![PathBuf::from("new")]));
    assert!(!history.can_redo() && history.can_undo(), "something new ends doing again");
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
    let (report, back) = revert(Step::Trashed(vec![path.clone()], since), &Progress::default());
    assert!(report.errors.is_empty(), "{report:?}");
    assert_eq!(fs::read_to_string(&path).unwrap(), "still here");
    let (_, again) = revert(back, &Progress::default());
    assert!(!path.exists(), "thrown away again");
    revert(again, &Progress::default());
    assert_eq!(fs::read_to_string(&path).unwrap(), "still here");
  }
}
