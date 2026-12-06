//! MySysMon's sampler, shared by the desktop program and the web server.
//!
//! One thread reads the machine at a fixed interval. Readers never wait for a
//! pass: they get the newest snapshot and the history points they have not
//! seen yet (`snapshot(since)`), so any number of windows or browsers cost
//! the same single pass.

pub mod battery;
pub mod history;
pub mod sampler;

pub use history::{History, HISTORY_LEN, SERIES};
pub use sampler::Sampler;

use serde_json::Value;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

pub const MIN_INTERVAL_MS: u64 = 500;
pub const MAX_INTERVAL_MS: u64 = 60_000;
pub const DEFAULT_INTERVAL_MS: u64 = 2_000;
/// Nobody has looked for this long: sample no faster than `IDLE_INTERVAL`.
pub const IDLE_AFTER: Duration = Duration::from_secs(20);
pub const IDLE_INTERVAL: Duration = Duration::from_secs(5);

type Listener = Box<dyn Fn(&Value) + Send + 'static>;

struct State {
  sampler: Sampler,
  interval: Duration,
  last_read: Instant,
  stop: bool,
  wake: bool,
}

/// A running sampler. Cloning shares the same thread.
#[derive(Clone)]
pub struct Monitor {
  inner: Arc<(Mutex<State>, Condvar)>,
  listeners: Arc<Mutex<Vec<Listener>>>,
}

pub fn clamp_interval(ms: u64) -> u64 {
  ms.clamp(MIN_INTERVAL_MS, MAX_INTERVAL_MS)
}

/// How long the thread waits before the next pass.
pub fn next_wait(interval: Duration, idle_for: Duration) -> Duration {
  if idle_for >= IDLE_AFTER {
    interval.max(IDLE_INTERVAL)
  } else {
    interval
  }
}

impl Monitor {
  /// Start the thread. The first pass runs at once so a window has numbers to draw.
  pub fn start(interval_ms: u64) -> Monitor {
    let state = State {
      sampler: Sampler::new(),
      interval: Duration::from_millis(clamp_interval(interval_ms)),
      last_read: Instant::now(),
      stop: false,
      wake: false,
    };
    let monitor = Monitor { inner: Arc::new((Mutex::new(state), Condvar::new())), listeners: Arc::new(Mutex::new(Vec::new())) };
    let worker = monitor.clone();
    thread::Builder::new()
      .name("sysmon-sampler".into())
      .spawn(move || worker.run())
      .expect("sampler thread");
    monitor
  }

  fn run(&self) {
    let (lock, signal) = &*self.inner;
    loop {
      let latest = {
        let mut state = lock.lock().unwrap_or_else(|poison| poison.into_inner());
        if state.stop {
          return;
        }
        state.sampler.sample().clone()
      };
      // Listeners run without the lock, so one of them may read the monitor.
      for listener in self.listeners.lock().unwrap_or_else(|poison| poison.into_inner()).iter() {
        listener(&latest);
      }
      let mut state = lock.lock().unwrap_or_else(|poison| poison.into_inner());
      let wait = next_wait(state.interval, state.last_read.elapsed());
      let deadline = Instant::now() + wait;
      while !state.stop && !state.wake {
        let now = Instant::now();
        if now >= deadline {
          break;
        }
        state = signal.wait_timeout(state, deadline - now).unwrap_or_else(|poison| poison.into_inner()).0;
      }
      state.wake = false;
    }
  }

  fn state(&self) -> std::sync::MutexGuard<'_, State> {
    self.inner.0.lock().unwrap_or_else(|poison| poison.into_inner())
  }

  /// Called after every pass with the new snapshot (without history).
  pub fn on_sample(&self, listener: impl Fn(&Value) + Send + 'static) {
    self.listeners.lock().unwrap_or_else(|poison| poison.into_inner()).push(Box::new(listener));
  }

  pub fn set_interval(&self, ms: u64) -> u64 {
    let ms = clamp_interval(ms);
    let mut state = self.state();
    if state.interval != Duration::from_millis(ms) {
      state.interval = Duration::from_millis(ms);
      state.wake = true;
      self.inner.1.notify_all();
    }
    ms
  }

  pub fn interval_ms(&self) -> u64 {
    self.state().interval.as_millis() as u64
  }

  /// The newest snapshot with the history after `since`. A reader coming back
  /// from idle wakes the thread so its next poll is fresh.
  pub fn snapshot(&self, since: u64) -> Value {
    let mut state = self.state();
    let was_idle = state.last_read.elapsed() >= IDLE_AFTER;
    state.last_read = Instant::now();
    if was_idle {
      state.wake = true;
      self.inner.1.notify_all();
    }
    let mut out = state.sampler.snapshot(since);
    out["intervalMs"] = Value::from(state.interval.as_millis() as u64);
    out
  }

  pub fn processes(&self, sort: &str, limit: usize, filter: &str) -> Value {
    let mut state = self.state();
    state.last_read = Instant::now();
    state.sampler.processes(sort, limit, filter)
  }

  pub fn info(&self) -> Value {
    self.state().sampler.info().clone()
  }

  pub fn stop(&self) {
    let mut state = self.state();
    state.stop = true;
    self.inner.1.notify_all();
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn interval_is_clamped() {
    assert_eq!(clamp_interval(10), MIN_INTERVAL_MS);
    assert_eq!(clamp_interval(2_000), 2_000);
    assert_eq!(clamp_interval(10_000_000), MAX_INTERVAL_MS);
  }

  #[test]
  fn idle_readers_slow_the_sampler() {
    let second = Duration::from_secs(1);
    assert_eq!(next_wait(second, Duration::from_secs(1)), second);
    assert_eq!(next_wait(second, IDLE_AFTER), IDLE_INTERVAL);
    assert_eq!(next_wait(Duration::from_secs(30), IDLE_AFTER), Duration::from_secs(30));
  }

  #[test]
  fn monitor_samples_and_answers() {
    let monitor = Monitor::start(500);
    let seen = Arc::new(Mutex::new(0u32));
    let count = seen.clone();
    monitor.on_sample(move |_| *count.lock().unwrap() += 1);
    let started = Instant::now();
    while monitor.snapshot(0)["seq"].as_u64().unwrap_or(0) < 2 {
      assert!(started.elapsed() < Duration::from_secs(10), "no second pass");
      thread::sleep(Duration::from_millis(50));
    }
    let snap = monitor.snapshot(0);
    assert_eq!(snap["intervalMs"], Value::from(500u64));
    assert!(snap["history"]["seq"].as_array().unwrap().len() >= 2);
    assert_eq!(monitor.set_interval(1), MIN_INTERVAL_MS);
    assert!(monitor.processes("cpu", 3, "")["list"].as_array().unwrap().len() <= 3);
    assert!(*seen.lock().unwrap() >= 1);
    monitor.stop();
  }
}
