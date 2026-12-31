//! One search at a time per window. The index keeps answering until told to stop, so the
//! list follows the disk: what the index found replaces its earlier list, what a walk through
//! the folders finds is added.

use crate::files::listing::{self, Entry, ListOptions};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// The index answers faster than anyone types; this only joins the letters of one key press.
const TYPING_PAUSE: Duration = Duration::from_millis(15);

/// A piece of an answer.
pub enum Part {
  /// `entries` None: the list stays as it is.
  Index { entries: Option<Vec<Entry>>, total: usize, done: bool },
  Walk { entries: Vec<Entry>, done: bool },
}

#[derive(Default)]
pub struct Search {
  pub id: u64,
  pub query: String,
  /// None means best match first, as they came.
  pub order: Option<(String, bool)>,
  /// When to begin with what has been typed.
  pub due: Option<Instant>,
  index: Vec<Entry>,
  walk: Vec<Entry>,
  total: usize,
  index_busy: bool,
  walk_busy: bool,
  asked: bool,
  drawn: bool,
  cancel: Option<Arc<AtomicBool>>,
}

impl Search {
  pub fn is_active(&self) -> bool {
    !self.query.is_empty()
  }

  pub fn set(&mut self, query: &str, now: bool) {
    self.query = query.trim().to_string();
    self.due = Some(Instant::now() + if now { Duration::ZERO } else { TYPING_PAUSE });
  }

  fn cancel(&mut self) {
    if let Some(cancel) = self.cancel.take() {
      cancel.store(true, Relaxed);
    }
  }

  fn reset(&mut self) {
    self.id += 1;
    self.due = None;
    (self.index, self.walk, self.total) = (Vec::new(), Vec::new(), 0);
    (self.index_busy, self.walk_busy, self.asked, self.drawn) = (false, false, false, false);
  }

  /// A new search begins: its number, and the flag that ends it.
  pub fn begin(&mut self) -> (u64, Arc<AtomicBool>) {
    self.cancel();
    let cancel = Arc::new(AtomicBool::new(false));
    self.reset();
    (self.asked, self.cancel) = (true, Some(cancel.clone()));
    (self.id, cancel)
  }

  pub fn stop(&mut self) {
    self.cancel();
    self.reset();
    self.query.clear();
    self.order = None;
  }

  /// Takes a piece in. The list to show now, if there is a new one, and whether it is the
  /// first of this search.
  pub fn receive(&mut self, part: Part, folders_first: bool) -> (Option<Vec<Entry>>, bool) {
    self.asked = false;
    let fresh = match part {
      Part::Index { entries, total, done } => {
        self.index_busy = !done;
        self.total = total;
        let fresh = entries.is_some();
        self.index = entries.unwrap_or(std::mem::take(&mut self.index));
        fresh
      }
      Part::Walk { entries, done } => {
        self.walk_busy = !done;
        self.walk.extend(entries);
        true
      }
    };
    let first = !std::mem::replace(&mut self.drawn, true);
    ((fresh || first).then(|| self.sorted(folders_first)), first)
  }

  pub fn sorted(&self, folders_first: bool) -> Vec<Entry> {
    let mut all: Vec<Entry> = self.index.iter().chain(&self.walk).cloned().collect();
    if let Some((sort, descending)) = &self.order {
      listing::sort(&mut all, &ListOptions { hidden: true, sort: listing::sort_key(sort), descending: *descending, folders_first });
    }
    all
  }

  pub fn is_busy(&self) -> bool {
    self.asked || self.index_busy || self.walk_busy
  }

  pub fn shown(&self) -> usize {
    self.index.len() + self.walk.len()
  }

  /// How many there are, which can be more than are sent.
  pub fn found(&self) -> usize {
    self.total + self.walk.len()
  }

  /// Lists that came from walking folders do not follow the disk by themselves.
  pub fn is_still(&self) -> bool {
    !self.walk.is_empty()
  }
}

impl Drop for Search {
  fn drop(&mut self) {
    self.cancel();
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn entries(names: &[&str]) -> (tempfile::TempDir, Vec<Entry>) {
    let dir = tempfile::tempdir().unwrap();
    names.iter().for_each(|name| std::fs::write(dir.path().join(name), "").unwrap());
    let list = listing::list(dir.path(), &ListOptions::default()).unwrap().entries;
    (dir, list)
  }

  #[test]
  fn the_index_replaces_and_a_walk_adds() {
    let (_dir, all) = entries(&["b10", "b2", "c"]);
    let mut search = Search::default();
    search.set(" b ", true);
    let (id, cancel) = search.begin();
    assert!(search.is_active() && search.is_busy() && search.query == "b");
    let part = |entries: &[Entry]| Part::Index { entries: Some(entries.to_vec()), total: 900, done: true };
    assert!(search.receive(part(&all), false).1);
    let (list, first) = search.receive(part(&all[..1]), false);
    assert_eq!((list.unwrap().len(), first, search.found(), search.shown()), (1, false, 900, 1));
    assert!(search.receive(Part::Index { entries: None, total: 1, done: true }, false).0.is_none(), "nothing new to draw");
    search.order = Some(("name".into(), true));
    let (list, _) = search.receive(Part::Walk { entries: all[1..].to_vec(), done: false }, false);
    assert_eq!(list.unwrap().iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), ["c", "b10", "b2"]);
    assert!(search.is_busy() && search.is_still());
    search.stop();
    assert!(cancel.load(Relaxed) && search.id > id && !search.is_active());
  }
}
