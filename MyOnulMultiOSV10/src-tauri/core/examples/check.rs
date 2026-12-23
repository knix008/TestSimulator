//! `cargo xtask check-sites [ko|en]`: asks every site for every area it covers, with the
//! program's own readers, and says which answered. A site that changed its pages shows 0.

use onul_core::catalog::catalog;
use onul_core::{Options, Reader};

fn main() {
  let language = std::env::args().nth(1).filter(|word| word == "en").unwrap_or_else(|| "ko".into());
  let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| time.as_millis() as i64);
  let reader = Reader::default();
  let started = std::time::Instant::now();
  let answers: Vec<_> = std::thread::scope(|scope| {
    let running: Vec<_> = catalog()
      .areas
      .iter()
      .filter(|area| area.id != "date")
      .map(|area| {
        let sites = catalog().sites.iter().filter(|site| site.areas.contains_key(&area.id)).map(|site| site.id.clone()).collect();
        let options = Options { sites, per_site: 10, language: language.clone(), city: "seoul".into(), ..Options::default() };
        let reader = &reader;
        scope.spawn(move || (area.id.as_str(), reader.load(&area.id, &options, now, &|_| {})))
      })
      .collect();
    running.into_iter().map(|thread| thread.join().unwrap()).collect()
  });
  let mut silent = 0;
  for (area, entry) in answers {
    let (ok, text) = match entry["sites"].as_array() {
      Some(sites) => {
        let missing = sites.iter().filter(|site| site["count"].as_u64() == Some(0)).count();
        silent += missing;
        let said = |site: &serde_json::Value| format!("{}:{}", site["id"].as_str().unwrap_or(""), site["error"].as_str().map_or_else(|| site["count"].to_string(), str::to_string));
        (missing == 0, sites.iter().map(said).collect::<Vec<_>>().join(" "))
      }
      None => {
        let rows = entry["data"]["rows"].as_array().map_or(usize::from(entry["data"].is_object()), Vec::len);
        silent += usize::from(rows == 0);
        (rows > 0, entry["error"].as_str().map_or_else(|| format!("{rows} rows"), str::to_string))
      }
    };
    println!("{} {area:<14} {text}", if ok { "OK  " } else { "FAIL" });
  }
  println!("\n{} ({:.1} s)", if silent == 0 { "Every site answered".into() } else { format!("{silent} gave nothing") }, started.elapsed().as_secs_f32());
  std::process::exit(i32::from(silent > 0));
}
