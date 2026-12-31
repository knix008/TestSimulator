//! Decides which disks are indexed, tells the windows how far that is, and answers searches:
//! from the index where there is one, by walking the folders where there is not.

use crate::explorer::Part;
use crate::files::volumes::{self, Status, Volumes};
use crate::files::{places, search as walk};
use crate::Post;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::Arc;
use std::time::Duration;

const TICK: Duration = Duration::from_millis(500);
/// Drives are looked at this many ticks apart.
const DRIVES_EVERY: u32 = 8;

#[derive(Default)]
pub struct Indexing {
  pub volumes: Volumes,
  /// What the setting says.
  pub on: AtomicBool,
  pub ending: AtomicBool,
  rebuild: AtomicBool,
  isolated: bool,
}

/// A test names its own folders and never touches a real disk.
fn test_roots() -> Vec<PathBuf> {
  std::env::var_os("MYFILEEXPLORER_INDEX_ROOTS").map(|list| std::env::split_paths(&list).filter(|path| !path.as_os_str().is_empty()).collect()).unwrap_or_default()
}

fn disks(kind: impl Fn(&str) -> bool) -> Vec<PathBuf> {
  places::drives().into_iter().filter(|drive| kind(drive.kind)).map(|drive| drive.path.into()).collect()
}

/// The saved lists of names, and only files this program wrote. False while one of them
/// cannot go, because a keeper that was told to stop still has it open.
fn forget(dir: &Path) -> bool {
  let own = |path: &Path| path.extension().is_some_and(|ext| ext == "idx" || ext == "part");
  std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|item| own(&item.path())).all(|item| std::fs::remove_file(item.path()).is_ok())
}

impl Indexing {
  pub fn new(on: bool, isolated: bool) -> Self {
    Indexing { on: on.into(), isolated, ..Indexing::default() }
  }

  pub fn rebuild(&self) {
    self.rebuild.store(true, Relaxed);
  }

  /// Every fixed disk.
  fn wanted(&self) -> Vec<PathBuf> {
    match (self.on.load(Relaxed), self.isolated) {
      (false, _) => Vec::new(),
      (true, true) => test_roots(),
      (true, false) => disks(|kind| kind == "fixed"),
    }
  }

  pub fn start(self: &Arc<Self>, dir: PathBuf, post: Post) {
    let own = self.clone();
    std::thread::spawn(move || {
      let mut on = None;
      let mut told: Vec<Status> = Vec::new();
      let mut tick = 0;
      let mut leftover = false;
      while !own.ending.load(Relaxed) {
        if own.rebuild.swap(false, Relaxed) {
          own.volumes.stop();
          // The old list must be gone, or it would be loaded again.
          for _ in 0..40 {
            if forget(&dir) {
              break;
            }
            std::thread::sleep(Duration::from_millis(250));
          }
          on = None;
        }
        let setting = own.on.load(Relaxed);
        if on != Some(setting) || tick % DRIVES_EVERY == 0 {
          own.volumes.start(&own.wanted(), &dir);
          leftover |= !setting && on != Some(false);
          on = Some(setting);
        }
        if leftover {
          leftover = !forget(&dir) && !setting;
        }
        let status = own.volumes.status();
        if status != told {
          told = status.clone();
          post.send(move |app| app.index_changed(status));
        }
        tick = tick.wrapping_add(1);
        std::thread::sleep(TICK);
      }
    });
  }

  /// Runs until cancelled on a thread of its own. `folder` None means every disk.
  pub fn search(self: &Arc<Self>, folder: Option<PathBuf>, query: String, hidden: bool, cancel: Arc<AtomicBool>, tell: impl Fn(Part) + Send + Sync + 'static) {
    let own = self.clone();
    std::thread::spawn(move || {
      let send = |part| {
        if !cancel.load(Relaxed) {
          tell(part);
        }
      };
      let walk = |roots: &[PathBuf]| {
        walk::search(roots, &query, hidden, &cancel, |entries| send(Part::Walk { entries, done: false }));
        send(Part::Walk { entries: Vec::new(), done: true });
      };
      let index = || {
        volumes::search(&own.volumes, folder.as_deref(), &query, hidden, &cancel, |hits| {
          send(Part::Index { entries: hits.restart.then_some(hits.entries), total: hits.total, done: hits.done });
        })
      };
      match &folder {
        Some(folder) => {
          if !index() {
            walk(std::slice::from_ref(folder));
          }
        }
        None => {
          let known: Vec<PathBuf> = own.volumes.status().into_iter().filter(|v| v.state != "away").map(|v| v.root.into()).collect();
          // Network drives are left out: walking one can take hours and burden others.
          let all = if own.isolated { test_roots() } else { disks(|kind| kind != "network") };
          let rest: Vec<PathBuf> = all.into_iter().filter(|root| !known.contains(root)).collect();
          std::thread::scope(|scope| {
            if !rest.is_empty() {
              scope.spawn(|| walk(&rest));
            }
            if !index() && rest.is_empty() {
              send(Part::Walk { entries: Vec::new(), done: true });
            }
          });
        }
      }
    });
  }
}
