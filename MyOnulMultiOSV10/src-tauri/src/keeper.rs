//! Keeps the cards filled while nobody looks. A window hidden for a while gives its web view
//! back; what its cards showed stays here, is read again when it is due, and is handed over
//! when the window returns. Each entry goes by the page's own key: the area and the choices
//! it was read with.

use chrono::{Local, TimeZone};
use onul_core::{keep_old, Options};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;

/// A card that could not be read is tried again this much later. Same as RETRY_MS in app.js.
const RETRY_MS: i64 = 3 * 60_000;
/// Older content is not worth showing at the next start.
const KEEP_MS: i64 = 24 * 3_600_000;

/// One card a window shows.
#[derive(Clone, Debug, Deserialize)]
pub struct Card {
  pub area: String,
  pub key: String,
  pub options: Options,
}

#[derive(Default)]
pub struct Keeper {
  /// The cards of each window, by its slot.
  cards: HashMap<String, Vec<Card>>,
  entries: HashMap<String, Value>,
  /// When each key was last asked for, whether or not it could be read.
  tried: HashMap<String, i64>,
  minutes: i64,
}

fn day(time: i64) -> Option<chrono::NaiveDate> {
  Local.timestamp_millis_opt(time).single().map(|time| time.date_naive())
}

impl Keeper {
  /// What a window shows now, and how often it wants it read.
  pub fn keep(&mut self, slot: &str, cards: Vec<Card>, minutes: i64) {
    self.cards.insert(slot.to_string(), cards);
    self.minutes = minutes.clamp(1, 24 * 60);
    let wanted = |key: &String| self.cards.values().flatten().any(|card| card.key == *key);
    self.entries.retain(|key, _| wanted(key));
    self.tried.retain(|key, _| wanted(key));
  }

  pub fn forget(&mut self, slot: &str) {
    self.cards.remove(slot);
  }

  /// Stores a reading and returns what the card shows now: an old one if this one failed.
  pub fn store(&mut self, key: &str, entry: Value, now: i64) -> Value {
    let entry = keep_old(self.entries.get(key), entry);
    self.entries.insert(key.to_string(), entry.clone());
    self.tried.insert(key.to_string(), now);
    entry
  }

  pub fn kept(&self, keys: &[String]) -> Value {
    Value::Object(keys.iter().filter_map(|key| Some((key.clone(), self.entries.get(key)?.clone()))).collect())
  }

  /// The cards of the given windows that it is time to read, each key once.
  pub fn due(&self, slots: &[String], now: i64) -> Vec<Card> {
    let mut list: Vec<Card> = Vec::new();
    for card in slots.iter().filter_map(|slot| self.cards.get(slot)).flatten() {
      let failed = self.entries.get(&card.key).is_none_or(|entry| entry.get("error").is_some());
      let wait = if failed { RETRY_MS.min(self.minutes * 60_000) } else { self.minutes * 60_000 };
      let ready = self.tried.get(&card.key).is_none_or(|tried| now - tried >= wait || day(*tried) != day(now));
      if ready && !list.iter().any(|other| other.key == card.key) {
        list.push(card.clone());
      }
    }
    list
  }

  /// For cache.json: the good entries, so the next start has something to show at once.
  pub fn save(&self) -> Value {
    let good: Map<String, Value> = self.entries.iter().filter(|(_, entry)| entry.get("error").is_none()).map(|(key, entry)| (key.clone(), entry.clone())).collect();
    json!({ "entries": good })
  }

  pub fn load(&mut self, saved: &Value, now: i64) {
    for (key, entry) in saved.get("entries").and_then(Value::as_object).into_iter().flatten() {
      let time = entry.get("time").and_then(Value::as_i64).unwrap_or(0);
      if now - time < KEEP_MS {
        self.entries.insert(key.clone(), entry.clone());
        self.tried.insert(key.clone(), time);
      }
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  const MINUTE: i64 = 60_000;

  fn card(key: &str) -> Card {
    Card { area: "top".into(), key: key.into(), options: Options::default() }
  }

  fn good(time: i64) -> Value {
    json!({ "kind": "news", "time": time, "items": [{ "title": "a" }], "sites": [] })
  }

  fn keys(cards: Vec<Card>) -> Vec<String> {
    cards.into_iter().map(|card| card.key).collect()
  }

  /// Noon, so that adding an hour does not change the day.
  fn noon() -> i64 {
    Local.with_ymd_and_hms(2026, 12, 23, 12, 0, 0).unwrap().timestamp_millis()
  }

  #[test]
  fn cards_are_due_at_the_interval_sooner_after_a_failure_and_on_a_new_day() {
    let now = noon();
    let all = ["main".to_string(), "w1".to_string()];
    let mut keeper = Keeper::default();
    keeper.keep("main", vec![card("a"), card("b")], 30);
    keeper.keep("w1", vec![card("b"), card("c")], 30);
    assert_eq!(keys(keeper.due(&all, now)), ["a", "b", "c"]);
    assert_eq!(keys(keeper.due(&all[1..], now)), ["b", "c"]);
    keeper.store("a", good(now), now);
    keeper.store("b", good(now), now);
    keeper.store("c", json!({ "kind": "news", "items": [], "error": "OFFLINE" }), now);
    assert!(keeper.due(&all, now + 2 * MINUTE).is_empty());
    assert_eq!(keys(keeper.due(&all, now + 3 * MINUTE)), ["c"]);
    assert_eq!(keys(keeper.due(&all, now + 30 * MINUTE)), ["a", "b", "c"]);
    let late = Local.with_ymd_and_hms(2026, 12, 23, 23, 59, 0).unwrap().timestamp_millis();
    keeper.store("a", good(late), late);
    assert!(keys(keeper.due(&all, late + 2 * MINUTE)).contains(&"a".to_string()));
  }

  #[test]
  fn a_failure_keeps_the_old_content_and_waits_before_trying_again() {
    let now = noon();
    let mut keeper = Keeper::default();
    keeper.keep("main", vec![card("a")], 30);
    keeper.store("a", good(now), now);
    let shown = keeper.store("a", json!({ "kind": "news", "items": [], "sites": [], "error": "OFFLINE" }), now + 30 * MINUTE);
    assert_eq!((shown["time"].as_i64(), shown["error"].as_str(), shown["items"].as_array().unwrap().len()), (Some(now), Some("OFFLINE"), 1));
    assert!(keeper.due(&["main".into()], now + 31 * MINUTE).is_empty());
    assert_eq!(keeper.due(&["main".into()], now + 33 * MINUTE).len(), 1);
  }

  #[test]
  fn what_no_window_shows_is_dropped_and_the_rest_comes_back_at_the_next_start() {
    let now = noon();
    let mut keeper = Keeper::default();
    keeper.keep("main", vec![card("a"), card("b")], 30);
    keeper.store("a", good(now), now);
    keeper.store("b", json!({ "items": [], "error": "FAILED" }), now);
    let saved = keeper.save();
    assert_eq!(saved["entries"].as_object().unwrap().keys().collect::<Vec<_>>(), ["a"]);
    keeper.keep("main", vec![card("b")], 30);
    assert_eq!(keeper.kept(&["a".into()]), json!({}));
    let mut next = Keeper::default();
    next.load(&saved, now + MINUTE);
    assert_eq!(next.kept(&["a".into(), "x".into()]), json!({ "a": good(now) }));
    let mut stale = Keeper::default();
    stale.load(&saved, now + 25 * 60 * MINUTE);
    assert_eq!(stale.kept(&["a".into()]), json!({}));
  }
}
