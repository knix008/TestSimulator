//! Numbers, dates and paths as they are shown.

use chrono::{Local, TimeZone};

const UNITS: [&str; 6] = ["B", "KB", "MB", "GB", "TB", "PB"];

pub fn size(bytes: u64) -> String {
  let mut value = bytes as f64;
  let mut unit = 0;
  while value >= 1024.0 && unit < UNITS.len() - 1 {
    value /= 1024.0;
    unit += 1;
  }
  // 999.96 would otherwise round to a four digit number with a decimal.
  let digits = if unit == 0 || value >= 99.95 { 0 } else { 1 };
  format!("{value:.digits$} {}", UNITS[unit])
}

/// With a comma after every three digits.
pub fn count(number: usize) -> String {
  let digits = number.to_string();
  let mut out = String::with_capacity(digits.len() + digits.len() / 3);
  for (i, digit) in digits.chars().enumerate() {
    if i > 0 && (digits.len() - i) % 3 == 0 {
      out.push(',');
    }
    out.push(digit);
  }
  out
}

/// Milliseconds since 1970 as local time; nothing when the system did not say.
pub fn date(millis: u64) -> String {
  if millis == 0 {
    return String::new();
  }
  Local.timestamp_millis_opt(millis as i64).single().map_or_else(String::new, |at| at.format("%Y-%m-%d %H:%M").to_string())
}

/// Everything before the extension: what a rename selects first.
pub fn stem(name: &str, dir: bool) -> &str {
  match name.rfind('.') {
    Some(dot) if dot > 0 && !dir => &name[..dot],
    _ => name,
  }
}

pub fn folder_of(path: &str) -> String {
  let Some(cut) = path.rfind(['/', '\\']) else { return String::new() };
  let parent = &path[..cut];
  // "C:" is not a folder and "" is not the root.
  if parent.is_empty() || parent.ends_with(':') { path[..=cut].to_string() } else { parent.to_string() }
}

pub fn name_of(path: &str) -> String {
  let trimmed = path.trim_end_matches(['/', '\\']);
  let name = trimmed.rfind(['/', '\\']).map_or(trimmed, |cut| &trimmed[cut + 1..]);
  if name.is_empty() { path } else { name }.to_string()
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn sizes_are_short_and_never_show_four_digits_with_a_decimal() {
    let shown: Vec<_> = [0, 1023, 1024, 1536, 102_349, 1_048_576, 5_000_000_000_000].map(size).into();
    assert_eq!(shown, ["0 B", "1023 B", "1.0 KB", "1.5 KB", "100 KB", "1.0 MB", "4.5 TB"]);
    assert_eq!([0, 999, 1000, 20_000, 7_512_345].map(count), ["0", "999", "1,000", "20,000", "7,512,345"]);
  }

  #[test]
  fn dates_are_written_year_first_with_two_digits_each() {
    let shown = date(1_767_323_040_000);
    assert!(shown.len() == 16 && shown.starts_with("2026-01-0") && shown.as_bytes()[13] == b':', "{shown}");
    assert_eq!(date(0), "");
  }

  #[test]
  fn paths_of_both_kinds_of_system_are_taken_apart() {
    assert_eq!(["C:\\a\\b.txt", "C:\\a", "/home/x", "/home"].map(folder_of), ["C:\\a", "C:\\", "/home", "/"]);
    assert_eq!(["C:\\a\\b.txt", "C:\\", "/home/x/", "/"].map(name_of), ["b.txt", "C:", "x", "/"]);
    assert_eq!((stem("a.tar.gz", false), stem(".profile", false), stem("v1.2", true)), ("a.tar", ".profile", "v1.2"));
  }
}
