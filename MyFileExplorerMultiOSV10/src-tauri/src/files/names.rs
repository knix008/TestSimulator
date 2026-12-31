//! File names: ordering, matching, checking, and finding a free one.

use super::{fail, Outcome};
use std::cmp::Ordering;
use std::path::{Path, PathBuf};
use unicode_normalization::UnicodeNormalization;

/// The form names are compared in. macOS stores Korean as separate letters (NFD); everybody
/// types it composed (NFC), so both sides go through this.
pub fn fold(name: &str) -> String {
  if name.is_ascii() {
    return name.to_ascii_lowercase();
  }
  name.nfc().collect::<String>().to_lowercase()
}

/// Orders two folded names the way people read them: "file2" before "file10".
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
  let (a, b) = (a.as_bytes(), b.as_bytes());
  let (mut i, mut j) = (0, 0);
  while i < a.len() && j < b.len() {
    if a[i].is_ascii_digit() && b[j].is_ascii_digit() {
      let (na, ni) = digits(a, i);
      let (nb, nj) = digits(b, j);
      let order = na.len().cmp(&nb.len()).then_with(|| na.cmp(nb));
      if order != Ordering::Equal {
        return order;
      }
      (i, j) = (ni, nj);
    } else {
      if a[i] != b[j] {
        return a[i].cmp(&b[j]);
      }
      i += 1;
      j += 1;
    }
  }
  (a.len() - i).cmp(&(b.len() - j)).then_with(|| a.cmp(b))
}

/// The digits starting at `at` without their leading zeros, and where they end.
fn digits(text: &[u8], at: usize) -> (&[u8], usize) {
  let end = text[at..].iter().position(|c| !c.is_ascii_digit()).map_or(text.len(), |n| at + n);
  let start = text[at..end].iter().position(|c| *c != b'0').map_or(end, |n| at + n);
  (&text[start..end], end)
}

/// A search text, ready to be compared with millions of names. Words may come in any order and
/// all must be there; "quoted words" stay together; `*` and `?` match against the whole name.
pub struct Matcher(Vec<Term>);

enum Term {
  /// Lower case ASCII, looked for byte by byte without copying the name.
  Ascii(Vec<u8>),
  /// `*.ext`, the most common pattern.
  Ending(Vec<u8>),
  Text(String),
  Wild(Vec<char>),
}

impl Matcher {
  pub fn new(query: &str) -> Self {
    let query = fold(query);
    // Every second piece was inside quotes.
    let words = query.split('"').enumerate().flat_map(|(i, part)| if i % 2 == 1 { vec![part] } else { part.split_whitespace().collect() });
    Matcher(words.filter(|word| !word.trim().is_empty()).map(Term::new).collect())
  }

  pub fn is_empty(&self) -> bool {
    self.0.is_empty()
  }

  pub fn matches(&self, name: &str) -> bool {
    let mut folded = None;
    let ascii = name.is_ascii();
    self.0.iter().all(|term| match term {
      Term::Ascii(word) => contains(name.as_bytes(), word),
      Term::Ending(word) => name.len() >= word.len() && name.as_bytes()[name.len() - word.len()..].eq_ignore_ascii_case(word),
      Term::Text(_) if ascii => false,
      Term::Text(word) => folded.get_or_insert_with(|| fold(name)).contains(word.as_str()),
      Term::Wild(pattern) => wildcard(pattern, &folded.get_or_insert_with(|| fold(name)).chars().collect::<Vec<_>>()),
    })
  }

  /// How well a matching name fits: 0 is the name itself, 1 starts with it, 2 has it somewhere.
  pub fn rank(&self, name: &str) -> u8 {
    let begins = |name: &[u8], word: &[u8]| name.len() >= word.len() && name[..word.len()].eq_ignore_ascii_case(word);
    let whole = |rest: &str| self.0.len() == 1 && (rest.is_empty() || rest.starts_with('.') && !rest[1..].contains('.'));
    match self.0.first() {
      Some(Term::Ascii(word)) if begins(name.as_bytes(), word) => 1 - whole(&name[word.len()..]) as u8,
      Some(Term::Text(word)) => match fold(name).strip_prefix(word.as_str()) {
        Some(rest) => 1 - whole(rest) as u8,
        None => 2,
      },
      _ => 2,
    }
  }

  /// Bytes that every matching name contains, for skipping quickly over all the others.
  pub fn anchor(&self) -> Option<Anchor> {
    let pieces = self.0.iter().flat_map(|term| match term {
      Term::Ascii(word) | Term::Ending(word) => vec![word.clone()],
      Term::Text(word) => literal(word),
      Term::Wild(pattern) => pattern.split(|c| matches!(c, '*' | '?')).flat_map(|part| literal(&part.iter().collect::<String>())).collect(),
    });
    pieces.filter(|piece| !piece.is_empty()).max_by_key(Vec::len).map(Anchor::new)
  }
}

/// The parts of a folded word that are written the same way in the name itself: ASCII, where
/// the letter case is dealt with, and scripts without letter case such as Hangul.
fn literal(word: &str) -> Vec<Vec<u8>> {
  let fixed = |c: char| c.to_lowercase().eq(c.to_uppercase());
  let mut parts = vec![String::new()];
  let mut ascii = true;
  for c in word.chars() {
    if !c.is_ascii() && !fixed(c) || c.is_ascii() != ascii {
      parts.push(String::new());
    }
    ascii = c.is_ascii();
    if ascii || fixed(c) {
      parts.last_mut().expect("never empty").push(c);
    }
  }
  parts.into_iter().map(String::into_bytes).collect()
}

/// Finds a piece of text in a great many names lying one after another.
pub enum Anchor {
  Exact(memchr::memmem::Finder<'static>),
  /// The whole piece in lower case, and where in it its least common letter is.
  Ascii(Vec<u8>, usize),
}

impl Anchor {
  fn new(piece: Vec<u8>) -> Self {
    if !piece.is_ascii() {
      return Anchor::Exact(memchr::memmem::Finder::new(&piece).into_owned());
    }
    // Letters and signs of file names, the most common first.
    const COMMON: &[u8] = b"etaoinsrcldmpu_.0-1hgbf2ykw3v5x4867j9zq ";
    let rare = |c: &u8| COMMON.iter().position(|common| common == c).unwrap_or(COMMON.len());
    let at = (0..piece.len()).max_by_key(|i| rare(&piece[*i])).unwrap_or(0);
    Anchor::Ascii(piece, at)
  }

  /// The first place at or after `from`.
  pub fn find(&self, text: &[u8], mut from: usize) -> Option<usize> {
    match self {
      Anchor::Exact(finder) => finder.find(text.get(from..)?).map(|at| from + at),
      Anchor::Ascii(piece, rare) => {
        let (low, high) = (piece[*rare], piece[*rare].to_ascii_uppercase());
        from += rare;
        loop {
          let at = from + memchr::memchr2(low, high, text.get(from..)?)?;
          let start = at - rare;
          if text.get(start..start + piece.len())?.eq_ignore_ascii_case(piece) {
            return Some(start);
          }
          from = at + 1;
        }
      }
    }
  }
}

/// Whether a name is written as `fold` expects. Names from another system may not be.
pub fn is_composed(name: &str) -> bool {
  name.is_ascii() || unicode_normalization::is_nfc(name)
}

impl Term {
  fn new(word: &str) -> Term {
    match word.strip_prefix('*') {
      Some(rest) if rest.is_ascii() && !rest.is_empty() && !rest.contains(['*', '?']) => Term::Ending(rest.into()),
      _ if word.contains(['*', '?']) => Term::Wild(word.chars().collect()),
      _ if word.is_ascii() => Term::Ascii(word.into()),
      _ => Term::Text(word.into()),
    }
  }
}

/// `word` is lower case already.
fn contains(name: &[u8], word: &[u8]) -> bool {
  let first = word[0];
  name.len() >= word.len()
    && name[..=name.len() - word.len()].iter().enumerate().any(|(i, c)| c.to_ascii_lowercase() == first && name[i..i + word.len()].eq_ignore_ascii_case(word))
}

fn wildcard(pattern: &[char], name: &[char]) -> bool {
  let (mut p, mut n) = (0, 0);
  let mut star: Option<(usize, usize)> = None;
  while n < name.len() {
    if p < pattern.len() && pattern[p] == '*' {
      star = Some((p, n));
      p += 1;
    } else if p < pattern.len() && (pattern[p] == '?' || pattern[p] == name[n]) {
      p += 1;
      n += 1;
    } else if let Some((sp, sn)) = star {
      p = sp + 1;
      n = sn + 1;
      star = Some((sp, sn + 1));
    } else {
      return false;
    }
  }
  pattern[p..].iter().all(|c| *c == '*')
}

/// Refuses a name this system cannot store, before anything is touched.
pub fn check_name(name: &str) -> Outcome<()> {
  let bad = || Err(fail("badName", Path::new(name)));
  if name.trim().is_empty() || name == "." || name == ".." || name.contains(['/', '\0']) || name.len() > 255 * 3 {
    return bad();
  }
  if cfg!(windows) {
    if name.chars().any(|c| (c as u32) < 32 || "<>:\"\\|?*".contains(c)) || name.ends_with(['.', ' ']) || name.encode_utf16().count() > 255 {
      return bad();
    }
    let stem = name.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
    let numbered = stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && matches!(stem.as_bytes()[3], b'1'..=b'9');
    if numbered || matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") {
      return bad();
    }
  }
  Ok(())
}

/// True when something is there, even a link that leads nowhere.
pub fn taken(path: &Path) -> bool {
  path.symlink_metadata().is_ok()
}

/// "name (2).ext", "name (3).ext"... whichever is free first. A name that is free is kept.
pub fn free_path(dir: &Path, name: &str, is_dir: bool) -> PathBuf {
  let first = dir.join(name);
  if !taken(&first) {
    return first;
  }
  let (stem, ext) = if is_dir { (name, "") } else { split_ext(name) };
  let (stem, start) = numbered(stem);
  (start..).map(|n| dir.join(format!("{stem} ({n}){ext}"))).find(|path| !taken(path)).expect("a free number")
}

/// "report (2)" counts on from 3 instead of becoming "report (2) (2)".
fn numbered(stem: &str) -> (&str, u32) {
  if let Some((base, number)) = stem.strip_suffix(')').and_then(|s| s.rsplit_once(" (")) {
    if let Ok(n) = number.parse::<u32>() {
      if !base.is_empty() && n > 1 && n < 100_000 {
        return (base, n + 1);
      }
    }
  }
  (stem, 2)
}

/// Splits before the last dot; the dot stays with the extension. ".profile" has none.
pub fn split_ext(name: &str) -> (&str, &str) {
  match name.rfind('.') {
    Some(at) if at > 0 && at + 1 < name.len() => name.split_at(at),
    _ => (name, ""),
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn numbers_sort_by_value() {
    let mut names = vec!["file10", "file2", "file1", "file02b", "file", "가10", "가9"];
    names.sort_by(|a, b| natural_cmp(a, b));
    assert_eq!(names, ["file", "file1", "file2", "file02b", "file10", "가9", "가10"]);
    assert_eq!(natural_cmp("a01", "a1"), "a01".cmp("a1"));
    assert_eq!(natural_cmp("x", "x"), Ordering::Equal);
    // Longer than any integer type.
    assert_eq!(natural_cmp("9999999999999999999999998", "9999999999999999999999999"), Ordering::Less);
  }

  #[test]
  fn searching_ignores_case_and_korean_storage_form() {
    let decomposed: String = "보고서.txt".nfd().collect();
    assert_ne!(decomposed, "보고서.txt");
    assert!(Matcher::new("보고").matches(&decomposed));
    assert!(Matcher::new("REPORT").matches("My report.docx"));
    assert!(!Matcher::new("zzz").matches("My report.docx"));
  }

  #[test]
  fn wildcards_match_whole_names() {
    assert!(Matcher::new("*.txt").matches("Notes.TXT"));
    assert!(!Matcher::new("*.txt").matches("notes.txt.bak"));
    assert!(Matcher::new("a?c*").matches("abcdef"));
    assert!(Matcher::new("*a*b*").matches("xxayybzz"));
    assert!(!Matcher::new("a?c").matches("ac"));
    assert!(Matcher::new("*.한글").matches("문서.한글") && !Matcher::new("*").is_empty());
  }

  #[test]
  fn words_match_in_any_order_unless_quoted() {
    assert!(Matcher::new("2026 보고서").matches("보고서 최종 2026.docx"));
    assert!(!Matcher::new("2025 보고서").matches("보고서 최종 2026.docx"));
    assert!(Matcher::new("\"final report\" *.pdf").matches("My Final Report.PDF"));
    assert!(!Matcher::new("\"report final\"").matches("My Final Report.PDF"));
    assert!(Matcher::new(" \" \" ").is_empty());
    let rank = |name| Matcher::new("note").rank(name);
    assert_eq!([rank("Note.txt"), rank("notebook"), rank("my note")], [0, 1, 2]);
  }

  #[test]
  fn impossible_names_are_refused() {
    for name in ["", "  ", ".", "..", "a/b", "a\0b"] {
      assert_eq!(check_name(name).unwrap_err().code, "badName", "{name:?}");
    }
    for name in ["a.txt", ".profile", "한글 이름", "COM10", "console"] {
      assert!(check_name(name).is_ok(), "{name:?}");
    }
    #[cfg(windows)]
    for name in ["a:b", "a\\b", "what?", "NUL", "com1.txt", "end.", "end ", "tab\t"] {
      assert_eq!(check_name(name).unwrap_err().code, "badName", "{name:?}");
    }
  }

  #[test]
  fn a_free_name_counts_on() {
    let dir = tempfile::tempdir().unwrap();
    let make = |name: &str| std::fs::write(dir.path().join(name), "").unwrap();
    let free = |name: &str, is_dir| free_path(dir.path(), name, is_dir).file_name().unwrap().to_string_lossy().into_owned();
    assert_eq!(free("a.txt", false), "a.txt");
    make("a.txt");
    assert_eq!(free("a.txt", false), "a (2).txt");
    make("a (2).txt");
    assert_eq!(free("a.txt", false), "a (3).txt");
    assert_eq!(free("a (2).txt", false), "a (3).txt");
    make("v1.2");
    assert_eq!(free("v1.2", true), "v1.2 (2)");
    make(".env");
    assert_eq!(free(".env", false), ".env (2)");
  }
}
