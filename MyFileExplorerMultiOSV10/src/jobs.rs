//! Long file work: a bar with a stop button, shown only when it takes a moment.

use crate::files::ops::Progress;
use std::sync::Arc;
use std::time::{Duration, Instant};

const QUIET: Duration = Duration::from_millis(400);

pub struct Job {
  pub id: u64,
  /// The window that shows it.
  pub owner: u64,
  pub title: String,
  pub progress: Arc<Progress>,
  pub shown_from: Instant,
}

impl Job {
  pub fn new(id: u64, owner: u64, title: String) -> Job {
    Job { id, owner, title, progress: Arc::new(Progress::default()), shown_from: Instant::now() + QUIET }
  }

  pub fn is_shown(&self, owner: u64) -> bool {
    self.owner == owner && self.shown_from <= Instant::now()
  }
}
