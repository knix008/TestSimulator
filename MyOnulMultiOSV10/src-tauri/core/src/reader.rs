//! Fills a card: reads the chosen sites, a limited number of pages at once, and makes one
//! list of what they answer.

use crate::catalog::{catalog, Coverage};
use crate::fetch::{self, Fault};
use crate::parse::{self, deal, Headline};
use crate::info;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{mpsc, Condvar, Mutex};
use std::time::{Duration, Instant};

/// Pages read at once, in all and from one host. Some sites refuse a burst.
pub const MAX_AT_ONCE: usize = 8;
pub const MAX_PER_HOST: usize = 2;
/// Older than this is no longer today's news. A headline without a time stays.
pub const MAX_AGE: i64 = 36 * 3_600_000;
/// "Too many requests" is asked again once, this much later.
const RETRY_WAIT: Duration = Duration::from_millis(1500);
/// A card being filled is handed over again at most this often.
const PART_WAIT: Duration = Duration::from_millis(400);

/// The reader's choices for one area.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
  pub sites: Vec<String>,
  pub per_site: usize,
  pub order: String,
  pub language: String,
  pub city: String,
}

/// Lets a limited number of jobs run at once, fewer still for one host.
struct Gate {
  running: Mutex<(usize, HashMap<String, usize>)>,
  freed: Condvar,
}

struct Pass<'a>(&'a Gate, String);

impl Gate {
  fn enter(&self, host: &str) -> Pass<'_> {
    let mut running = self.running.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    while running.0 >= MAX_AT_ONCE || running.1.get(host).copied().unwrap_or(0) >= MAX_PER_HOST {
      running = self.freed.wait(running).unwrap_or_else(|poisoned| poisoned.into_inner());
    }
    running.0 += 1;
    *running.1.entry(host.to_string()).or_default() += 1;
    Pass(self, host.to_string())
  }
}

impl Drop for Pass<'_> {
  fn drop(&mut self) {
    let mut running = self.0.running.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    running.0 -= 1;
    if let Some(count) = running.1.get_mut(&self.1) {
      *count -= 1;
    }
    drop(running);
    self.0.freed.notify_all();
  }
}

type Fetch = dyn Fn(&str, &str) -> Result<String, Fault> + Send + Sync;

pub struct Reader {
  fetch: Box<Fetch>,
  gate: Gate,
  retry_wait: Duration,
}

impl Default for Reader {
  fn default() -> Self {
    Self::with(Box::new(fetch::fetch), RETRY_WAIT)
  }
}

fn code(fault: &Fault) -> String {
  match fault {
    Fault::Offline => "OFFLINE".into(),
    Fault::Status(status) => format!("HTTP {status}"),
    Fault::Failed(_) => "FAILED".into(),
  }
}

impl Reader {
  pub fn with(fetch: Box<Fetch>, retry_wait: Duration) -> Self {
    Self { fetch, gate: Gate { running: Mutex::default(), freed: Condvar::new() }, retry_wait }
  }

  /// Reads one page and makes `make` of it, while holding a place at the gate: that also
  /// limits how many pages are in memory at once.
  fn page<T>(&self, url: &str, language: &str, make: impl FnOnce(String) -> T) -> Result<T, Fault> {
    let host = url.split('/').nth(2).unwrap_or_default();
    let _pass = self.gate.enter(host);
    let text = match (self.fetch)(url, language) {
      Err(Fault::Status(429)) => {
        std::thread::sleep(self.retry_wait);
        (self.fetch)(url, language)
      }
      answer => answer,
    }?;
    Ok(make(text))
  }

  fn site(&self, id: &str, coverage: &Coverage, options: &Options, now: i64) -> Result<Vec<Headline>, Fault> {
    let urls = coverage.addresses(&options.language);
    let pages: Vec<Result<Vec<Headline>, Fault>> = self.each(&urls, |url| self.page(url, &options.language, |text| parse::read(&coverage.read, &text, url, now)));
    let (read, failed): (Vec<_>, Vec<_>) = pages.into_iter().partition(Result::is_ok);
    if read.is_empty() {
      return Err(failed.into_iter().find_map(Result::err).unwrap_or(Fault::Failed("no address".into())));
    }
    let mut items = deal(read.into_iter().flatten().collect());
    items.retain(|item| item.time.is_none_or(|time| now - time <= MAX_AGE));
    items.truncate(options.per_site.clamp(1, 50));
    for item in &mut items {
      item.site = id.to_string();
    }
    Ok(items)
  }

  /// Runs `job` for every entry side by side and returns the answers in order.
  fn each<T: Sync, R: Send>(&self, list: &[T], job: impl Fn(&T) -> R + Sync) -> Vec<R> {
    if let [only] = list {
      return vec![job(only)];
    }
    std::thread::scope(|scope| {
      let job = &job;
      let running: Vec<_> = list.iter().map(|entry| scope.spawn(move || job(entry))).collect();
      running.into_iter().map(|thread| thread.join().expect("a reader does not panic")).collect()
    })
  }

  fn news(&self, area: &str, options: &Options, now: i64, on_part: &dyn Fn(&Value)) -> Value {
    let chosen: Vec<(&str, &Coverage)> = options.sites.iter().filter_map(|id| catalog().site(id)).filter_map(|site| Some((site.id.as_str(), site.areas.get(area)?))).collect();
    let mut answers: Vec<Option<Result<Vec<Headline>, String>>> = chosen.iter().map(|_| None).collect();
    let make = |answers: &[Option<Result<Vec<Headline>, String>>]| {
      let lists = answers.iter().map(|answer| answer.as_ref().and_then(|answer| answer.as_ref().ok()).cloned().unwrap_or_default()).collect();
      let sites: Vec<Value> = answers
        .iter()
        .zip(&chosen)
        .filter_map(|(answer, (id, _))| match answer.as_ref()? {
          Ok(items) => Some(json!({ "id": id, "ok": true, "count": items.len() })),
          Err(error) => Some(json!({ "id": id, "ok": false, "count": 0, "error": error })),
        })
        .collect();
      json!({ "kind": "news", "time": now, "items": merge(lists, &options.order), "sites": sites })
    };
    // One slow site must not keep the others waiting: what has arrived is handed over on the way.
    std::thread::scope(|scope| {
      let (send, arrived) = mpsc::channel();
      for (index, (id, coverage)) in chosen.iter().enumerate() {
        let send = send.clone();
        scope.spawn(move || send.send((index, self.site(id, coverage, options, now).map_err(|fault| code(&fault)))));
      }
      drop(send);
      let mut handed = Instant::now();
      for (index, answer) in arrived {
        answers[index] = Some(answer);
        if handed.elapsed() >= PART_WAIT && answers.iter().any(Option::is_none) {
          handed = Instant::now();
          on_part(&make(&answers));
        }
      }
    });
    let mut entry = make(&answers);
    let errors: Vec<&String> = answers.iter().flatten().filter_map(|answer| answer.as_ref().err()).collect();
    if !chosen.is_empty() && errors.len() == chosen.len() {
      entry["error"] = json!(if errors.iter().all(|error| *error == "OFFLINE") { "OFFLINE" } else { "FAILED" });
    }
    entry
  }

  fn info(&self, area: &str, options: &Options, now: i64) -> Value {
    let urls = info::addresses(area, &options.language, &options.city, now);
    let pages = self.each(&urls, |url| self.page(url, &options.language, |text| text));
    let mut texts = Vec::new();
    let mut fault = None;
    for (index, page) in pages.into_iter().enumerate() {
      match page {
        Ok(text) => texts.push(text),
        Err(error) if info::is_optional(area, index) => {
          fault = Some(error);
          texts.push(String::new());
        }
        Err(error) => return json!({ "kind": "info", "time": now, "data": null, "error": code(&error) }),
      }
    }
    if let (Some(fault), true) = (&fault, texts.iter().all(String::is_empty)) {
      return json!({ "kind": "info", "time": now, "data": null, "error": code(fault) });
    }
    match info::read(area, &texts, &options.language, now) {
      Some(data) => json!({ "kind": "info", "time": now, "data": data }),
      None => json!({ "kind": "info", "time": now, "data": null, "error": "FAILED" }),
    }
  }

  /// The content of one card. `on_part` sees a news card while it fills.
  pub fn load(&self, area: &str, options: &Options, now: i64, on_part: &dyn Fn(&Value)) -> Value {
    if catalog().is_news(area) {
      self.news(area, options, now, on_part)
    } else {
      self.info(area, options, now)
    }
  }
}

/// Two sites carry the same story under the same headline: brackets, marks and spaces aside.
fn story_key(title: &str) -> String {
  let mut depth = 0i32;
  let bare: String = title
    .to_lowercase()
    .chars()
    .filter(|c| {
      match c {
        '[' | '(' => depth += 1,
        ']' | ')' => depth = (depth - 1).max(0),
        _ => {}
      }
      depth == 0 && c.is_alphanumeric()
    })
    .collect();
  if bare.is_empty() { title.trim().to_string() } else { bare }
}

/// One list from many. "mixed" deals one headline from each site in turn, so no site crowds
/// out the others; "latest" is newest first, with untimed headlines last. The same story
/// twice is shown once, from the site that came first.
pub fn merge(lists: Vec<Vec<Headline>>, order: &str) -> Vec<Headline> {
  let mut seen = HashSet::new();
  let mut items: Vec<Headline> = deal(lists).into_iter().filter(|item| seen.insert(story_key(&item.title))).collect();
  if order == "latest" {
    items.sort_by_key(|item| std::cmp::Reverse(item.time.unwrap_or(i64::MIN)));
  }
  items
}

/// A failed reading keeps what the card showed before, marked as old.
pub fn keep_old(before: Option<&Value>, after: Value) -> Value {
  let had = before.filter(|before| before["items"].as_array().is_some_and(|items| !items.is_empty()) || before["data"].is_object());
  let (Some(before), Some(error)) = (had, after.get("error")) else { return after };
  let mut kept = before.clone();
  kept["error"] = error.clone();
  if let Some(sites) = after.get("sites") {
    kept["sites"] = sites.clone();
  }
  kept
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::sync::atomic::{AtomicUsize, Ordering};
  use std::sync::Arc;

  const NOW: i64 = 1_798_000_000_000;

  fn feed(name: &str, count: usize) -> String {
    (1..=count).map(|n| format!("<item><title>{name} headline {n}</title><link>https://{name}.kr/{n}</link></item>")).collect()
  }

  fn options(sites: &[&str]) -> Options {
    Options { sites: sites.iter().map(|id| id.to_string()).collect(), per_site: 5, language: "ko".into(), ..Options::default() }
  }

  fn reader(fetch: impl Fn(&str) -> Result<String, Fault> + Send + Sync + 'static) -> Reader {
    Reader::with(Box::new(move |url, _| fetch(url)), Duration::ZERO)
  }

  fn titled(title: &str, time: Option<i64>) -> Headline {
    Headline { title: title.into(), time, ..Headline::default() }
  }

  #[test]
  fn headlines_are_dealt_or_sorted_and_no_story_comes_twice() {
    let lists = || vec![vec![titled("A1", Some(10)), titled("Same story!", Some(40))], vec![titled("[속보] same  story", Some(30)), titled("B2", None)]];
    let titles = |order| merge(lists(), order).into_iter().map(|item| item.title).collect::<Vec<_>>();
    assert_eq!(titles("mixed"), ["A1", "[속보] same  story", "B2"]);
    assert_eq!(titles("latest"), ["[속보] same  story", "A1", "B2"]);
    assert_ne!(story_key("[1]"), story_key("[2]"));
  }

  #[test]
  fn a_site_gives_its_share_old_news_is_left_out_and_a_failure_is_named() {
    let old = "<item><title>Old</title><link>https://hani.kr/old</link><pubDate>Mon, 21 Dec 2020 08:00:00 +0900</pubDate></item>";
    let news = reader(move |url| match url.split('/').nth(2).unwrap() {
      "www.yna.co.kr" => Ok(feed("yna", 12)),
      "www.hani.co.kr" => Ok(format!("{old}{}", feed("hani", 3))),
      "news.sbs.co.kr" => Err(Fault::Status(500)),
      _ => Err(Fault::Offline),
    });
    let entry = news.load("politics", &options(&["yna", "hani", "sbs", "khan", "zdnet", "nobody"]), NOW, &|_| {});
    assert_eq!(entry["sites"], json!([{ "id": "yna", "ok": true, "count": 5 }, { "id": "hani", "ok": true, "count": 3 }, { "id": "sbs", "ok": false, "count": 0, "error": "HTTP 500" }, { "id": "khan", "ok": false, "count": 0, "error": "OFFLINE" }]));
    assert_eq!((entry["items"][0]["site"].as_str(), entry["items"][1]["site"].as_str(), entry["items"].as_array().unwrap().len()), (Some("yna"), Some("hani"), 8));
    assert!(entry.get("error").is_none());
    let error = |sites: &[&str]| news.load("politics", &options(sites), NOW, &|_| {}).get("error").cloned();
    assert_eq!((error(&["khan"]), error(&["khan", "sbs"]), error(&[])), (Some(json!("OFFLINE")), Some(json!("FAILED")), None));
  }

  #[test]
  fn a_refused_burst_is_asked_again_once() {
    let asked = Arc::new(AtomicUsize::new(0));
    let count = asked.clone();
    let news = reader(move |_| if count.fetch_add(1, Ordering::SeqCst) == 0 { Err(Fault::Status(429)) } else { Ok(feed("google", 2)) });
    assert_eq!(news.load("tech", &options(&["google"]), NOW, &|_| {})["items"].as_array().unwrap().len(), 2);
    assert_eq!(asked.load(Ordering::SeqCst), 2);
  }

  #[test]
  fn few_pages_are_read_at_once_and_a_slow_site_keeps_nobody_waiting() {
    let (running, most) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
    let (r, m) = (running.clone(), most.clone());
    let news = reader(move |url| {
      m.fetch_max(r.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
      std::thread::sleep(Duration::from_millis(if url.contains("hani") { 900 } else if url.contains("sbs") { 450 } else { 20 }));
      r.fetch_sub(1, Ordering::SeqCst);
      Ok(feed(url.split('/').nth(2).unwrap(), 2))
    });
    let parts = Mutex::new(Vec::new());
    let sites = ["naver", "google", "yna", "sbs", "jtbc", "chosun", "donga", "hani", "khan", "mk", "hankyung"];
    let entry = news.load("politics", &options(&sites), NOW, &|part| parts.lock().unwrap().push(part["sites"].as_array().unwrap().len()));
    assert!(most.load(Ordering::SeqCst) <= MAX_AT_ONCE);
    assert_eq!(*parts.lock().unwrap(), [10]);
    assert_eq!(entry["sites"].as_array().unwrap().len(), 11);
    let gate = &news.gate;
    let first = gate.enter("a");
    let _second = gate.enter("a");
    std::thread::scope(|scope| {
      let third = scope.spawn(|| drop(gate.enter("a")));
      std::thread::sleep(Duration::from_millis(30));
      assert!(!third.is_finished(), "a third page of one host waits");
      drop(first);
    });
  }

  #[test]
  fn information_cards_fail_whole_or_in_part() {
    let some = reader(|url| if url.contains("%5EKS11") { Ok(r#"{"chart":{"result":[{"meta":{"regularMarketPrice":5}}]}}"#.into()) } else { Err(Fault::Offline) });
    assert_eq!(some.load("markets", &options(&[]), NOW, &|_| {})["data"]["rows"].as_array().unwrap().len(), 1);
    assert_eq!(some.load("weather", &options(&[]), NOW, &|_| {})["error"], "OFFLINE");
    let none = reader(|_| Err(Fault::Status(503)));
    assert_eq!(none.load("markets", &options(&[]), NOW, &|_| {})["error"], "HTTP 503");
    assert_eq!(reader(|_| Ok("<html>".into())).load("history", &options(&[]), NOW, &|_| {})["error"], "FAILED");
  }

  #[test]
  fn a_failed_reading_keeps_what_was_there() {
    let before = json!({ "kind": "news", "time": 1, "items": [{}], "sites": [] });
    let failed = json!({ "kind": "news", "time": 2, "items": [], "sites": [{ "id": "a" }], "error": "OFFLINE" });
    assert_eq!(keep_old(Some(&before), failed.clone()), json!({ "kind": "news", "time": 1, "items": [{}], "sites": [{ "id": "a" }], "error": "OFFLINE" }));
    assert_eq!(keep_old(None, failed.clone()), failed);
    let good = json!({ "kind": "news", "time": 2, "items": [], "sites": [] });
    assert_eq!(keep_old(Some(&before), good.clone()), good);
  }
}
