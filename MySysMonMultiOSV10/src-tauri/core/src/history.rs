//! A fixed ring of past samples. Every window and every web client asks for
//! "what came after sequence N", so a page that was closed for a while, or
//! polls more slowly than the sampler runs, still gets every point.

use serde_json::{json, Map, Value};
use std::collections::VecDeque;

/// Ten minutes at one sample a second.
pub const HISTORY_LEN: usize = 600;

/// The series kept for charts, in the order a point stores them.
pub const SERIES: [&str; 14] = [
  "cpu",
  "memory",
  "swap",
  "disk",
  "diskRead",
  "diskWrite",
  "diskIo",
  "netRx",
  "netTx",
  "network",
  "processes",
  "temperature",
  "battery",
  "load",
];

pub const SERIES_COUNT: usize = SERIES.len();

/// Index of a series name in `SERIES`.
pub fn series_index(name: &str) -> Option<usize> {
  SERIES.iter().position(|entry| *entry == name)
}

#[derive(Clone, Debug)]
pub struct Point {
  pub seq: u64,
  pub time: u64,
  /// NaN means "not measured on this machine" and is sent as null.
  pub values: [f64; SERIES_COUNT],
}

#[derive(Debug)]
pub struct History {
  points: VecDeque<Point>,
  capacity: usize,
}

impl Default for History {
  fn default() -> Self {
    Self::new(HISTORY_LEN)
  }
}

impl History {
  pub fn new(capacity: usize) -> Self {
    let capacity = capacity.max(1);
    Self { points: VecDeque::with_capacity(capacity), capacity }
  }

  pub fn push(&mut self, point: Point) {
    if self.points.len() == self.capacity {
      self.points.pop_front();
    }
    self.points.push_back(point);
  }

  pub fn len(&self) -> usize {
    self.points.len()
  }

  pub fn is_empty(&self) -> bool {
    self.points.is_empty()
  }

  pub fn last_seq(&self) -> u64 {
    self.points.back().map(|point| point.seq).unwrap_or(0)
  }

  /// Points newer than `since`, column by column: `{ seq: [...], time: [...], cpu: [...], ... }`.
  pub fn since(&self, since: u64) -> Value {
    let newer: Vec<&Point> = self.points.iter().filter(|point| point.seq > since).collect();
    let mut out = Map::new();
    out.insert("seq".into(), json!(newer.iter().map(|point| point.seq).collect::<Vec<_>>()));
    out.insert("time".into(), json!(newer.iter().map(|point| point.time).collect::<Vec<_>>()));
    for (index, name) in SERIES.iter().enumerate() {
      let column: Vec<Value> = newer.iter().map(|point| number(point.values[index])).collect();
      out.insert((*name).into(), Value::Array(column));
    }
    Value::Object(out)
  }

  /// Largest finite value of one series, for scaling a rate gauge.
  pub fn peak(&self, name: &str) -> f64 {
    let Some(index) = series_index(name) else { return 0.0 };
    self.points.iter().map(|point| point.values[index]).filter(|value| value.is_finite()).fold(0.0, f64::max)
  }
}

/// A finite number rounded to two places, or null.
pub fn number(value: f64) -> Value {
  if value.is_finite() {
    json!((value * 100.0).round() / 100.0)
  } else {
    Value::Null
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn point(seq: u64, cpu: f64) -> Point {
    let mut values = [f64::NAN; SERIES_COUNT];
    values[0] = cpu;
    Point { seq, time: seq * 1000, values }
  }

  #[test]
  fn keeps_only_the_newest_points() {
    let mut history = History::new(3);
    for seq in 1..=5 {
      history.push(point(seq, seq as f64));
    }
    assert_eq!(history.len(), 3);
    let all = history.since(0);
    assert_eq!(all["seq"], json!([3, 4, 5]));
    assert_eq!(all["cpu"], json!([3.0, 4.0, 5.0]));
  }

  #[test]
  fn since_returns_only_what_is_new() {
    let mut history = History::new(10);
    for seq in 1..=4 {
      history.push(point(seq, 10.0));
    }
    let newer = history.since(2);
    assert_eq!(newer["seq"], json!([3, 4]));
    assert_eq!(history.since(4)["seq"], json!([]));
  }

  #[test]
  fn unmeasured_values_are_null() {
    let mut history = History::new(2);
    history.push(point(1, 5.0));
    let out = history.since(0);
    assert_eq!(out["battery"], json!([null]));
    assert_eq!(out["cpu"], json!([5.0]));
  }

  #[test]
  fn peak_ignores_missing_values() {
    let mut history = History::new(4);
    history.push(point(1, 3.0));
    history.push(point(2, f64::NAN));
    history.push(point(3, 7.5));
    assert_eq!(history.peak("cpu"), 7.5);
    assert_eq!(history.peak("battery"), 0.0);
    assert_eq!(history.peak("nope"), 0.0);
  }

  #[test]
  fn every_series_has_a_column() {
    let history = History::new(1);
    let out = history.since(0);
    for name in SERIES {
      assert!(out.get(name).is_some(), "{name}");
    }
  }
}
