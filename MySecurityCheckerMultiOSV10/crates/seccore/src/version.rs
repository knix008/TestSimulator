//! Comparing versions the way each package world does.
use std::cmp::Ordering::{self, *};

/// Debian's order (dpkg), also right for most others that mix numbers and letters: "~" comes before the end.
pub fn debian(a: &str, b: &str) -> Ordering {
    let split = |v: &str| -> (u64, String, String) {
        let (epoch, rest) = v.split_once(':').map(|(e, r)| (e.parse().unwrap_or(0), r)).unwrap_or((0, v));
        let (up, rev) = rest.rsplit_once('-').unwrap_or((rest, "0"));
        (epoch, up.to_string(), rev.to_string())
    };
    let (a, b) = (split(a), split(b));
    a.0.cmp(&b.0).then_with(|| parts(&a.1, &b.1)).then_with(|| parts(&a.2, &b.2))
}
fn parts(a: &str, b: &str) -> Ordering {
    let rank = |c: Option<&u8>| match c { None => 0i32, Some(b'~') => -1, Some(c) if c.is_ascii_digit() => 0, Some(c) if c.is_ascii_alphabetic() => i32::from(*c), Some(c) => i32::from(*c) + 256 };
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let (mut i, mut j) = (0, 0);
    while i < a.len() || j < b.len() {
        while a.get(i).is_some_and(|c| !c.is_ascii_digit()) || b.get(j).is_some_and(|c| !c.is_ascii_digit()) {
            let (x, y) = (rank(a.get(i)), rank(b.get(j)));
            if x != y {
                return x.cmp(&y);
            }
            i += 1;
            j += 1;
        }
        let number = |s: &[u8], at: &mut usize| {
            while s.get(*at) == Some(&b'0') { *at += 1; }
            let from = *at;
            while s.get(*at).is_some_and(|c| c.is_ascii_digit()) { *at += 1; }
            s[from.min(s.len())..(*at).min(s.len())].to_vec()
        };
        let (x, y) = (number(a, &mut i), number(b, &mut j));
        let o = x.len().cmp(&y.len()).then_with(|| x.cmp(&y));
        if o != Equal {
            return o;
        }
    }
    Equal
}

/// Semantic versions and their relatives (npm, crates, Go, NuGet, PyPI, Maven, RubyGems, Composer):
/// numbers first, then a pre-release comes before the release it leads to.
pub fn general(a: &str, b: &str) -> Ordering {
    let (a, b) = (tokens(a), tokens(b));
    for i in 0..a.len().max(b.len()) {
        // A missing part is a zero before a number and the finished release before a word.
        let o = match (a.get(i), b.get(i)) {
            (Some(x), Some(y)) => compare(x, y),
            (Some(x), None) => compare(x, &Token::Number(0)),
            (None, Some(y)) => compare(&Token::Number(0), y),
            (None, None) => Equal,
        };
        if o != Equal {
            return o;
        }
    }
    Equal
}
#[derive(Debug, PartialEq)]
enum Token {
    Number(u128),
    Word(i32, String),
}
fn compare(a: &Token, b: &Token) -> Ordering {
    match (a, b) {
        (Token::Number(x), Token::Number(y)) => x.cmp(y),
        (Token::Word(x, s), Token::Word(y, t)) => x.cmp(y).then_with(|| s.cmp(t)),
        (Token::Word(w, _), Token::Number(_)) => w.cmp(&0),
        (Token::Number(_), Token::Word(w, _)) => 0.cmp(w),
    }
}
fn tokens(v: &str) -> Vec<Token> {
    let v = v.trim().trim_start_matches(['v', 'V', '=']);
    let v = v.split('+').next().unwrap_or(v);
    let mut out = Vec::new();
    let mut word = String::new();
    let flush = |w: &mut String, out: &mut Vec<Token>| {
        if w.is_empty() { return }
        let lower = std::mem::take(w).to_ascii_lowercase();
        out.push(if lower.bytes().all(|c| c.is_ascii_digit()) {
            Token::Number(lower.parse().unwrap_or(u128::MAX))
        } else {
            // Below 0: before the release; above: after it.
            let rank = match lower.as_str() { "dev" => -60, "a" | "alpha" => -50, "b" | "beta" => -40, "m" | "milestone" => -35, "c" | "rc" | "cr" | "pre" | "preview" => -30, "snapshot" => -20, "final" | "ga" | "release" | "jre" | "android" => 0, "sp" | "post" | "p" | "patch" => 10, _ => -45 };
            Token::Word(rank, if rank == 0 { String::new() } else { lower })
        });
    };
    for c in v.chars() {
        if !c.is_ascii_alphanumeric() {
            flush(&mut word, &mut out);
        } else {
            if word.chars().last().is_some_and(|l| l.is_ascii_digit() != c.is_ascii_digit()) {
                flush(&mut word, &mut out);
            }
            word.push(c);
        }
    }
    flush(&mut word, &mut out);
    out
}

pub fn compare_in(ecosystem: &str, a: &str, b: &str) -> Ordering {
    let e = ecosystem.split(':').next().unwrap_or("");
    if ["Debian", "Ubuntu", "Alpine", "Rocky Linux", "AlmaLinux", "Red Hat", "openSUSE", "SUSE", "Wolfi", "Chainguard"].contains(&e) { debian(a, b) } else { general(a, b) }
}

/// Whether an OSV entry's `affected` item covers this version.
pub fn affected(item: &serde_json::Value, ecosystem: &str, version: &str) -> bool {
    if item["versions"].as_array().is_some_and(|l| l.iter().any(|v| v == version)) {
        return true;
    }
    for r in item["ranges"].as_array().into_iter().flatten() {
        if r["type"] == "GIT" {
            continue;
        }
        let mut events: Vec<(&str, &str)> = r["events"].as_array().into_iter().flatten().filter_map(|e| e.as_object()?.iter().next().and_then(|(k, v)| Some((k.as_str(), v.as_str()?)))).collect();
        events.sort_by(|a, b| if a.1 == "0" { Less } else if b.1 == "0" { Greater } else { compare_in(ecosystem, a.1, b.1) });
        let mut inside = false;
        for (kind, at) in events {
            let o = if at == "0" { Greater } else { compare_in(ecosystem, version, at) };
            match kind {
                "introduced" if o != Less => inside = true,
                "fixed" | "limit" if o != Less => inside = false,
                "last_affected" if o == Greater => inside = false,
                _ => {}
            }
        }
        if inside {
            return true;
        }
    }
    false
}

/// The nearest fixed version above this one.
pub fn fixed(entry: &serde_json::Value, ecosystem: &str, package: &str, version: &str) -> Option<String> {
    let mut all: Vec<&str> = entry["affected"].as_array().into_iter().flatten().filter(|a| a["package"]["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(package))).flat_map(|a| a["ranges"].as_array().into_iter().flatten()).filter(|r| r["type"] != "GIT").flat_map(|r| r["events"].as_array().into_iter().flatten()).filter_map(|e| e["fixed"].as_str()).filter(|f| compare_in(ecosystem, f, version) == Greater).collect();
    all.sort_by(|a, b| compare_in(ecosystem, a, b));
    all.first().map(|s| s.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn order() {
        for (a, b) in [("1.2.3", "1.2.10"), ("1.0.0-alpha.1", "1.0.0-alpha.2"), ("1.0.0-rc.1", "1.0.0"), ("2.0.0a1", "2.0.0b1"), ("1.0.dev1", "1.0"), ("1.0", "1.0.post1"), ("4.17.20", "4.17.21"), ("2.0-M1", "2.0"), ("5.3.0.RELEASE", "5.3.1"), ("v0.9.9", "v0.10.0")] {
            assert_eq!(general(a, b), Less, "{a} < {b}");
            assert_eq!(general(b, a), Greater, "{b} > {a}");
        }
        for (a, b) in [("1.0", "1.0.0"), ("v1.2", "1.2"), ("1.0.0+build5", "1.0.0"), ("1.0.Final", "1.0")] {
            assert_eq!(general(a, b), Equal, "{a} = {b}");
        }
        for (a, b) in [("1.0~rc1-1", "1.0-1"), ("1:0.1-1", "2:0.1-1"), ("9.1-1", "1:0.5-1"), ("1.2.3-1ubuntu1", "1.2.3-1ubuntu2"), ("2.31-13+deb11u5", "2.31-13+deb11u10")] {
            assert_eq!(debian(a, b), Less, "{a} < {b}");
        }
    }

    #[test]
    fn ranges() {
        let item = json!({ "ranges": [{ "type": "SEMVER", "events": [{ "introduced": "0" }, { "fixed": "1.2.0" }, { "introduced": "2.0.0" }, { "fixed": "2.1.3" }] }] });
        for (v, want) in [("1.1.9", true), ("1.2.0", false), ("1.9.0", false), ("2.0.0", true), ("2.1.3", false), ("3.0.0", false)] {
            assert_eq!(affected(&item, "npm", v), want, "{v}");
        }
        let last = json!({ "ranges": [{ "type": "ECOSYSTEM", "events": [{ "introduced": "1.0" }, { "last_affected": "1.5" }] }], "versions": ["0.9"] });
        for (v, want) in [("0.9", true), ("0.8", false), ("1.5", true), ("1.5.1", false)] {
            assert_eq!(affected(&last, "PyPI", v), want, "{v}");
        }
        let entry = json!({ "affected": [{ "package": { "name": "x" }, "ranges": item["ranges"] }] });
        assert_eq!(fixed(&entry, "npm", "x", "2.0.5").as_deref(), Some("2.1.3"));
        assert_eq!(fixed(&entry, "npm", "x", "1.0.0").as_deref(), Some("1.2.0"));
    }
}
