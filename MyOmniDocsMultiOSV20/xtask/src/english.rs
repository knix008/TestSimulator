//! Test output is in English, whatever language the app under test runs in: the app's Korean labels in a
//! failure's reason become the English ones of the same key (src/i18n), other Korean text (a check's own
//! data) a short note. results.json keeps the words as they were.
use std::collections::HashMap;
use std::sync::OnceLock;

fn hangul(c: char) -> bool {
    matches!(c as u32, 0x1100..=0x11ff | 0x3130..=0x318f | 0xac00..=0xd7a3)
}

/// The 'key': 'value' pairs of a dictionary file (plain string values).
fn pairs(source: &str) -> HashMap<String, String> {
    let mut strings: Vec<(usize, usize, String)> = Vec::new();
    let mut it = source.char_indices().peekable();
    while let Some((start, ch)) = it.next() {
        if ch == '/' && it.peek().is_some_and(|p| p.1 == '/') {
            for (_, c) in it.by_ref() {
                if c == '\n' {
                    break;
                }
            }
            continue;
        }
        if !matches!(ch, '\'' | '"' | '`') {
            continue;
        }
        let mut text = String::new();
        while let Some((at, c)) = it.next() {
            if c == '\\' {
                match it.next() {
                    Some((_, 'n')) => text.push('\n'),
                    Some((_, other)) => text.push(other),
                    None => break,
                }
            } else if c == ch {
                strings.push((start, at + 1, text));
                break;
            } else {
                text.push(c);
            }
        }
    }
    strings.windows(2).filter(|w| source[w[0].1..w[1].0].trim() == ":").map(|w| (w[0].2.clone(), w[1].2.clone())).collect()
}

/// Korean label → English label, the longest first.
fn labels() -> &'static Vec<(String, String)> {
    static LABELS: OnceLock<Vec<(String, String)>> = OnceLock::new();
    LABELS.get_or_init(|| {
        let dir = crate::util::root().join("src").join("i18n");
        let (mut ko, mut en) = (HashMap::new(), HashMap::new());
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(source) = std::fs::read_to_string(entry.path()) else { continue };
            if name.starts_with("ko") {
                ko.extend(pairs(&source));
            } else if name.starts_with("en") {
                en.extend(pairs(&source));
            }
        }
        let mut all: Vec<(String, String)> = ko.into_iter().filter(|(_, k)| k.chars().filter(|c| hangul(*c)).count() >= 2 && !k.contains('{')).filter_map(|(key, k)| en.get(&key).filter(|e| !e.chars().any(hangul)).map(|e| (k, e.clone()))).collect();
        all.sort_by(|a, b| b.0.len().cmp(&a.0.len()).then_with(|| a.cmp(b)));
        all.dedup_by(|a, b| a.0 == b.0);
        all
    })
}

fn swap(text: &str, labels: &[(String, String)]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    'next: while let Some(ch) = rest.chars().next() {
        // (A label begins a word: the same letters inside another word are not it.)
        if hangul(ch) && !out.chars().next_back().is_some_and(hangul) {
            for (ko, en) in labels {
                if let Some(after) = rest.strip_prefix(ko.as_str()) {
                    if !after.chars().next().is_some_and(hangul) {
                        out.push_str(en);
                        rest = after;
                        continue 'next;
                    }
                }
            }
        }
        out.push(ch);
        rest = &rest[ch.len_utf8()..];
    }
    // What is left is a check's own Korean text.
    let mut clean = String::with_capacity(out.len());
    let mut chars = out.chars().peekable();
    while let Some(ch) = chars.next() {
        if !hangul(ch) {
            clean.push(ch);
            continue;
        }
        while let Some(next) = chars.peek() {
            let more = hangul(*next) || (*next == ' ' && { let mut ahead = chars.clone(); ahead.next(); ahead.next().is_some_and(hangul) });
            if !more {
                break;
            }
            chars.next();
        }
        clean.push_str("[Korean text]");
    }
    clean
}

pub fn english(text: &str) -> String {
    if text.chars().any(hangul) { swap(text, labels()) } else { text.to_string() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn korean_labels_become_english_ones() {
        let ko = pairs("export default { // 'a': 'b'\n  'cmd.cut': '잘라내기', \"x\": `it\\'s`, fn: (n) => 'no' };");
        assert_eq!(ko.get("cmd.cut").map(String::as_str), Some("잘라내기"));
        assert_eq!(ko.get("x").map(String::as_str), Some("it's"));
        assert_eq!(ko.len(), 2);
        let labels = vec![("셀 나누기…".to_string(), "Split cells…".to_string()), ("셀".to_string(), "Cell".to_string())];
        assert_eq!(swap("twice: 셀 나누기…, 셀", &labels), "twice: Split cells…, Cell");
        assert_eq!(swap("got \"가나 다라 x\"", &labels), "got \"[Korean text] x\"");
    }

    #[test]
    fn the_dictionaries_are_read() {
        assert!(labels().len() > 1000, "{}", labels().len());
        assert_eq!(english("잘라내기"), "Cut");
    }
}
