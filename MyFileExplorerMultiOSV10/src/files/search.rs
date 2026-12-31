//! Looking for names by reading the folders themselves. Only for disks without an index.

use super::listing::{read_entry, Entry};
use super::names::Matcher;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

pub const MAX_HITS: usize = 5000;
const BATCH: usize = 200;
const PAUSE: Duration = Duration::from_millis(120);

struct Walk<'a> {
  matcher: Matcher,
  hidden: bool,
  cancel: &'a AtomicBool,
  roots: &'a [PathBuf],
  /// Folders still to read, and how many are waiting or being read.
  queue: Mutex<(VecDeque<PathBuf>, usize)>,
  more: Condvar,
  count: AtomicUsize,
}

/// Several threads walk breadth first, so near matches arrive before deep ones. `found` gets
/// them in batches, on the calling thread. Links are listed but not entered: they can lead back
/// up. True when it stopped at the limit.
pub fn search(roots: &[PathBuf], query: &str, hidden: bool, cancel: &AtomicBool, mut found: impl FnMut(Vec<Entry>)) -> bool {
  let matcher = Matcher::new(query);
  if matcher.is_empty() || roots.is_empty() {
    return false;
  }
  let queue = Mutex::new((roots.iter().cloned().collect(), roots.len()));
  let walk = Walk { matcher, hidden, cancel, roots, queue, more: Condvar::new(), count: AtomicUsize::new(0) };
  let threads = std::thread::available_parallelism().map_or(4, usize::from).clamp(2, 8);
  std::thread::scope(|scope| {
    let (sender, hits) = sync_channel(4096);
    for _ in 0..threads {
      let (walk, sender) = (&walk, sender.clone());
      scope.spawn(move || walk.work(&sender));
    }
    drop(sender);
    let mut batch = Vec::new();
    let mut sent = Instant::now();
    loop {
      let hit = hits.recv_timeout(PAUSE);
      let over = matches!(hit, Err(std::sync::mpsc::RecvTimeoutError::Disconnected));
      batch.extend(hit);
      if !batch.is_empty() && !cancel.load(Relaxed) && (over || batch.len() >= BATCH || sent.elapsed() > PAUSE) {
        found(std::mem::take(&mut batch));
        sent = Instant::now();
      }
      if over {
        break;
      }
    }
  });
  walk.count.load(Relaxed) >= MAX_HITS
}

impl Walk<'_> {
  fn over(&self) -> bool {
    self.cancel.load(Relaxed) || self.count.load(Relaxed) >= MAX_HITS
  }

  fn work(&self, hits: &SyncSender<Entry>) {
    while let Some(dir) = self.next() {
      let mut folders = Vec::new();
      // A folder that cannot be read is passed over, as in any search.
      for item in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
        if self.over() {
          break;
        }
        let enter = item.file_type().is_ok_and(|kind| kind.is_dir());
        let hit = self.matcher.matches(&item.file_name().to_string_lossy());
        if !hit && !enter {
          continue;
        }
        let Some(entry) = read_entry(&item.path(), item.metadata().ok()) else { continue };
        if entry.hidden && !self.hidden {
          continue;
        }
        if enter && self.enters(&item.path()) {
          folders.push(item.path());
        }
        if hit && self.count.fetch_add(1, Relaxed) < MAX_HITS {
          let _ = hits.send(entry);
        }
      }
      if let Ok(mut queue) = self.queue.lock() {
        queue.1 += folders.len();
        queue.0.extend(folders);
        queue.1 -= 1;
      }
      self.more.notify_all();
    }
  }

  fn next(&self) -> Option<PathBuf> {
    let mut queue = self.queue.lock().ok()?;
    loop {
      if queue.1 == 0 || self.over() {
        self.more.notify_all();
        return None;
      }
      match queue.0.pop_front() {
        Some(dir) => return Some(dir),
        None => queue = self.more.wait_timeout(queue, PAUSE).ok()?.0,
      }
    }
  }

  /// Not a place that is searched on its own, nor one of the system's trees without files.
  fn enters(&self, path: &Path) -> bool {
    let system: &[&str] = match std::env::consts::OS {
      "linux" => &["/proc", "/sys", "/dev", "/run"],
      "macos" => &["/dev", "/System/Volumes", "/Volumes"],
      _ => &[],
    };
    !system.iter().any(|skip| path == Path::new(skip)) && !self.roots.iter().any(|root| root == path)
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::fs;

  fn run(roots: &[PathBuf], query: &str) -> Vec<String> {
    let mut hits = Vec::new();
    search(roots, query, false, &AtomicBool::new(false), |batch| hits.extend(batch.into_iter().map(|e| e.name)));
    hits.sort();
    hits
  }

  #[test]
  fn finds_files_and_folders_at_any_depth() {
    let dir = tempfile::tempdir().unwrap();
    let root = [dir.path().to_path_buf()];
    fs::create_dir_all(dir.path().join("a/report old/c")).unwrap();
    fs::write(dir.path().join("a/report old/c/Report.txt"), "").unwrap();
    fs::write(dir.path().join("other.txt"), "").unwrap();
    assert_eq!(run(&root, "report"), ["Report.txt", "report old"]);
    assert_eq!(run(&root, "*.txt"), ["Report.txt", "other.txt"]);
    assert!(run(&root, "  ").is_empty());
    // A root inside another root is not searched twice.
    assert_eq!(run(&[root[0].clone(), dir.path().join("a")], "*.txt"), ["Report.txt", "other.txt"]);
  }

  #[test]
  fn stops_when_told_to_and_at_the_limit() {
    let dir = tempfile::tempdir().unwrap();
    let root = [dir.path().to_path_buf()];
    for i in 0..MAX_HITS + 20 {
      fs::write(dir.path().join(format!("x{i}")), "").unwrap();
    }
    let mut hits = 0;
    search(&root, "x", false, &AtomicBool::new(true), |batch| hits += batch.len());
    assert_eq!(hits, 0);
    assert!(search(&root, "x", false, &AtomicBool::new(false), |batch| hits += batch.len()));
    assert_eq!(hits, MAX_HITS);
    assert!(!search(&root, "x11", false, &AtomicBool::new(false), |_| {}));
  }
}
