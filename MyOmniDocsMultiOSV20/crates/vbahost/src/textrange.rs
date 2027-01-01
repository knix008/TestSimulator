//! The text of a drawn object by character positions. A paragraph counts its characters and one for
//! its end (except the last).

use slidecore::model::{Para, Run as TextRun, TextBody};
use std::ops::Range;

/// How a text is counted: `Paragraphs`, `Words`…
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Unit {
    Char,
    Word,
    Sentence,
    Para,
    Run,
}

pub fn text_len(b: &TextBody) -> usize {
    b.paragraphs.iter().map(|p| p.plain().chars().count() + 1).sum::<usize>().saturating_sub(1)
}

/// The text from `from` to `to`: paragraphs end with a carriage return, line breaks are Chr(11).
pub fn text_of(b: &TextBody, from: usize, to: usize) -> String {
    let all: Vec<char> = b.paragraphs.iter().map(|p| p.plain().replace('\n', "\u{b}")).collect::<Vec<_>>().join("\r").chars().collect();
    let to = to.min(all.len());
    all[from.min(to)..to].iter().collect()
}

/// The paragraph a position is in and the position in it.
fn locate(b: &TextBody, at: usize) -> (usize, usize) {
    let mut left = at;
    for (i, p) in b.paragraphs.iter().enumerate() {
        let n = p.plain().chars().count();
        if left <= n {
            return (i, left);
        }
        left -= n + 1;
    }
    let last = b.paragraphs.len().saturating_sub(1);
    (last, b.paragraphs.last().map_or(0, |p| p.plain().chars().count()))
}

/// Cuts a paragraph's runs at a position; gives the index of the run that starts there.
fn cut(p: &mut Para, at: usize) -> usize {
    let mut left = at;
    for i in 0..p.runs.len() {
        let n = p.runs[i].text.chars().count();
        if left == 0 {
            return i;
        }
        if left < n {
            let mut second = p.runs[i].clone();
            second.text = p.runs[i].text.chars().skip(left).collect();
            p.runs[i].text = p.runs[i].text.chars().take(left).collect();
            p.runs.insert(i + 1, second);
            return i + 1;
        }
        left -= n;
    }
    p.runs.len()
}

/// Joins neighbours that look the same and drops empty ones (one stays in an empty paragraph).
fn join_runs(p: &mut Para) {
    let mut i = 1;
    while i < p.runs.len() {
        let like = TextRun { text: p.runs[i].text.clone(), ..p.runs[i - 1].clone() };
        if like == p.runs[i] || p.runs[i].text.is_empty() {
            let t = p.runs.remove(i).text;
            p.runs[i - 1].text.push_str(&t);
        } else if p.runs[i - 1].text.is_empty() {
            p.runs.remove(i - 1);
        } else {
            i += 1;
        }
    }
}

pub fn format_text(b: &mut TextBody, from: usize, to: usize, f: &mut dyn FnMut(&mut TextRun)) {
    if b.paragraphs.is_empty() {
        return;
    }
    let whole = from == 0 && to >= text_len(b);
    let (p1, a) = locate(b, from);
    let (p2, z) = locate(b, to);
    for i in p1..=p2 {
        let p = &mut b.paragraphs[i];
        if whole {
            p.runs.iter_mut().for_each(&mut *f);
            continue;
        }
        let end = if i == p2 { z } else { p.plain().chars().count() };
        let last = cut(p, end);
        let start = if i == p1 { a } else { 0 };
        let before = p.runs.len();
        let first = cut(p, start);
        let last = last + (p.runs.len() - before);
        for r in &mut p.runs[first..last.max(first)] {
            f(r);
        }
        join_runs(p);
    }
}

/// The runs a stretch touches; for an empty one the run at that place.
pub fn runs_in(b: &TextBody, from: usize, to: usize) -> Vec<&TextRun> {
    let mut out = Vec::new();
    let mut at = 0;
    for p in &b.paragraphs {
        for r in &p.runs {
            let n = r.text.chars().count();
            if (at < to && at + n > from) || (from >= to && at <= from && from <= at + n && out.is_empty()) {
                out.push(r);
            }
            at += n;
        }
        at += 1;
    }
    if out.is_empty() {
        out.extend(b.paragraphs.iter().flat_map(|p| p.runs.last()).next());
    }
    out
}

pub fn paras_in(b: &TextBody, from: usize, to: usize) -> Range<usize> {
    if b.paragraphs.is_empty() {
        return 0..0;
    }
    let first = locate(b, from).0;
    // A range that ends with a paragraph's mark stays in that paragraph.
    let last = locate(b, if to > from { to - 1 } else { to }).0;
    first..last.max(first) + 1
}

/// Replaces a stretch of text; the new text looks like what was there.
pub fn set_text(b: &mut TextBody, from: usize, to: usize, text: &str) {
    if b.paragraphs.is_empty() {
        b.paragraphs.push(Para::default());
    }
    let (p1, a) = locate(b, from);
    let (p2, z) = locate(b, to);
    let mut like = {
        let p = &b.paragraphs[p1];
        let mut left = a;
        let mut found = None;
        for r in &p.runs {
            found = Some(r.clone());
            let n = r.text.chars().count();
            if left < n || (left == n && from == to) {
                break;
            }
            left = left.saturating_sub(n);
        }
        found.or_else(|| b.paragraphs.iter().flat_map(|p| p.runs.first()).next().cloned()).unwrap_or_default()
    };
    like.link = None;
    let tail: Vec<TextRun> = {
        let p = &mut b.paragraphs[p2];
        let i = cut(p, z);
        p.runs.split_off(i)
    };
    b.paragraphs.drain(p1 + 1..=p2);
    let p = &mut b.paragraphs[p1];
    let i = cut(p, a);
    p.runs.truncate(i);
    let t = text.replace("\r\n", "\r").replace('\n', "\r").replace('\u{b}', "\n");
    let mut parts = t.split('\r');
    let shape = Para { runs: Vec::new(), ..p.clone() };
    let first = parts.next().unwrap_or("");
    p.runs.push(TextRun { text: first.into(), ..like.clone() });
    let mut at = p1;
    for part in parts {
        join_runs(&mut b.paragraphs[at]);
        at += 1;
        b.paragraphs.insert(at, Para { runs: vec![TextRun { text: part.into(), ..like.clone() }], ..shape.clone() });
    }
    b.paragraphs[at].runs.extend(tail);
    join_runs(&mut b.paragraphs[at]);
}

/// The pieces of a text: (from, to) of each word, paragraph…
pub fn pieces(b: &TextBody, from: usize, to: usize, unit: Unit) -> Vec<(usize, usize)> {
    let to = to.min(text_len(b));
    let t: Vec<char> = text_of(b, from, to).chars().collect();
    match unit {
        Unit::Char => (0..t.len()).map(|i| (from + i, from + i + 1)).collect(),
        Unit::Para => {
            let mut out = Vec::new();
            let mut start = 0;
            for (i, c) in t.iter().enumerate() {
                if *c == '\r' {
                    out.push((from + start, from + i + 1));
                    start = i + 1;
                }
            }
            out.push((from + start, from + t.len()));
            out
        }
        Unit::Word => words(&t).into_iter().map(|(a, z)| (from + a, from + z)).collect(),
        Unit::Sentence => sentences(&t).into_iter().map(|(a, z)| (from + a, from + z)).collect(),
        Unit::Run => {
            let mut out = Vec::new();
            let mut at = 0;
            for p in &b.paragraphs {
                for r in &p.runs {
                    let n = r.text.chars().count();
                    let (a, z) = (at.max(from), (at + n).min(to));
                    if a < z {
                        out.push((a, z));
                    }
                    at += n;
                }
                at += 1;
            }
            out
        }
    }
}

/// Words with the spaces after them; a punctuation mark and a paragraph's end are words too.
pub fn words(t: &[char]) -> Vec<(usize, usize)> {
    let mark = |c: char| matches!(c, '\r' | '\u{b}' | '\u{7}' | '\u{c}');
    let letter = |c: char| c.is_alphanumeric() || matches!(c, '_' | '\'' | '’');
    let mut out = Vec::new();
    let mut i = 0;
    while i < t.len() {
        let start = i;
        if mark(t[i]) {
            i += 1;
            out.push((start, i));
            continue;
        }
        if letter(t[i]) {
            while i < t.len() && letter(t[i]) {
                i += 1;
            }
        } else {
            while i < t.len() && !letter(t[i]) && !t[i].is_whitespace() {
                i += 1;
            }
        }
        while i < t.len() && t[i].is_whitespace() && !mark(t[i]) {
            i += 1;
        }
        out.push((start, i));
    }
    out
}

pub fn sentences(t: &[char]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < t.len() {
        let mark = t[i] == '\r';
        let end = matches!(t[i], '.' | '!' | '?' | '。') && t.get(i + 1).is_none_or(|c| c.is_whitespace());
        i += 1;
        if end {
            while i < t.len() && t[i].is_whitespace() {
                i += 1;
                if t[i - 1] == '\r' {
                    break;
                }
            }
        }
        if end || mark {
            out.push((start, i));
            start = i;
        }
    }
    if start < t.len() {
        out.push((start, t.len()));
    }
    out
}

/// Finds `what` in the text from `from`.
pub fn find_text(all: &[char], what: &str, from: usize, case: bool, whole: bool) -> Option<usize> {
    let w: Vec<char> = what.chars().collect();
    if w.is_empty() || all.len() < w.len() {
        return None;
    }
    let eq = |a: char, b: char| a == b || (!case && a.to_lowercase().eq(b.to_lowercase()));
    let letter = |i: Option<&char>| i.is_some_and(|c| c.is_alphanumeric());
    (from..=all.len() - w.len()).find(|&i| all[i..i + w.len()].iter().zip(&w).all(|(a, b)| eq(*a, *b)) && (!whole || (!(i > 0 && letter(all.get(i - 1))) && !letter(all.get(i + w.len())))))
}

/// 1 sentence, 2 lower, 3 upper, 4 title, 5 the other case.
pub fn change_case(t: &str, kind: i64) -> String {
    match kind {
        2 => t.to_lowercase(),
        3 => t.to_uppercase(),
        5 => t.chars().flat_map(|c| if c.is_uppercase() { c.to_lowercase().collect::<Vec<_>>() } else { c.to_uppercase().collect() }).collect(),
        k => {
            let mut up = true;
            t.chars()
                .flat_map(|c| {
                    let r: Vec<char> = if up && c.is_alphabetic() { c.to_uppercase().collect() } else { c.to_lowercase().collect() };
                    up = if k == 4 { !(c.is_alphanumeric() || c == '\'') } else { (up && !c.is_alphanumeric()) || matches!(c, '.' | '!' | '?' | '\r') };
                    r
                })
                .collect()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(t: &str) -> TextBody {
        TextBody { paragraphs: t.split('\r').map(|p| Para { runs: vec![TextRun { text: p.into(), ..Default::default() }], ..Default::default() }).collect(), ..Default::default() }
    }

    #[test]
    fn texts_are_replaced_and_formatted_in_place() {
        let mut b = body("Hello world\rSecond line");
        assert_eq!(text_len(&b), 23);
        format_text(&mut b, 6, 11, &mut |r| r.bold = true);
        assert_eq!(b.paragraphs[0].runs.len(), 2);
        set_text(&mut b, 6, 11, "there");
        assert!(b.paragraphs[0].runs[1].bold && b.paragraphs[0].runs[1].text == "there");
        set_text(&mut b, 8, 14, "X\rY");
        assert_eq!(text_of(&b, 0, 99), "Hello thX\rYcond line");
        assert_eq!(pieces(&b, 0, 99, Unit::Para), vec![(0, 10), (10, 20)]);
        assert_eq!(pieces(&body("One two. Three!"), 0, 99, Unit::Sentence).len(), 2);
        assert_eq!(pieces(&body("One two."), 0, 99, Unit::Word).len(), 3);
        set_text(&mut b, 0, 99, "");
        assert_eq!((b.paragraphs.len(), text_len(&b)), (1, 0));
        assert_eq!(change_case("hello world. again", 1), "Hello world. Again");
        assert_eq!(change_case("hello world", 4), "Hello World");
    }
}
