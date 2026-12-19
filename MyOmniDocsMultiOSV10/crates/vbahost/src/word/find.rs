//! Find and replace: plain text with codes (`^p`, `^t`, `^#`…) and wildcard patterns
//! (`<[A-Z]*>`, `[0-9]{2,}`, `(a)(b)` with `\2 \1`).

use super::story::{CELL, NOTE, PAGE, PICTURE};
use vba::run::error::{RtError, Run};

#[derive(Debug, Clone, PartialEq)]
enum Item {
    Char(char),
    Any,
    Digit,
    Letter,
    /// Any white space, as much as there is.
    White,
    Set(bool, Vec<(char, char)>),
    /// Any text, as short as possible.
    Star,
    WordStart,
    WordEnd,
    Open(usize),
    Close(usize),
    Back(usize),
}

#[derive(Debug, Clone)]
pub struct Pattern {
    /// What to find, and how often: at least, at most.
    items: Vec<(Item, usize, usize)>,
    case: bool,
    whole: bool,
}

pub struct Found {
    pub from: usize,
    pub to: usize,
    pub groups: Vec<(usize, usize)>,
}

fn bad() -> RtError {
    RtError::say(5560, "The pattern to find is not valid.", "찾을 내용의 패턴이 올바르지 않습니다.")
}

/// The character of a `^` code; None: not one that stands for a single character.
fn code(c: char, rest: &mut std::iter::Peekable<std::str::Chars>) -> Option<char> {
    Some(match c {
        'p' => '\r',
        't' => '\t',
        'l' | 'n' => '\u{b}',
        'm' | 'b' => PAGE,
        'g' => PICTURE,
        'f' | 'e' => NOTE,
        's' => '\u{a0}',
        '~' => '\u{2011}',
        '-' => '\u{ad}',
        '+' => '—',
        '=' => '–',
        '^' => '^',
        'u' | '0'..='9' => {
            let mut n = c.to_digit(10).unwrap_or(0);
            while let Some(d) = rest.peek().and_then(|c| c.to_digit(10)).filter(|_| n < 100_000) {
                n = n * 10 + d;
                rest.next();
            }
            match n {
                13 => '\r',
                n => char::from_u32(n)?,
            }
        }
        _ => return None,
    })
}

impl Pattern {
    pub fn new(text: &str, wild: bool, case: bool, whole: bool) -> Run<Pattern> {
        let mut items: Vec<(Item, usize, usize)> = Vec::new();
        let mut it = text.chars().peekable();
        let mut groups = 0;
        let mut open: Vec<usize> = Vec::new();
        while let Some(c) = it.next() {
            let one = if c == '^' {
                let Some(k) = it.next() else { return Err(bad()) };
                match (k, code(k, &mut it)) {
                    (_, Some(ch)) => Item::Char(ch),
                    ('?', _) => Item::Any,
                    ('#', _) => Item::Digit,
                    ('$', _) => Item::Letter,
                    ('w', _) => Item::White,
                    _ => return Err(bad()),
                }
            } else if !wild {
                Item::Char(if c == '\n' { '\r' } else { c })
            } else {
                match c {
                    '?' => Item::Any,
                    '*' => Item::Star,
                    '<' => Item::WordStart,
                    '>' => Item::WordEnd,
                    '(' => {
                        groups += 1;
                        open.push(groups);
                        Item::Open(groups)
                    }
                    ')' => Item::Close(open.pop().ok_or_else(bad)?),
                    '\\' => match it.next().ok_or_else(bad)? {
                        d @ '1'..='9' => Item::Back(d as usize - '0' as usize),
                        c => Item::Char(c),
                    },
                    '[' => {
                        let not = it.next_if_eq(&'!').is_some();
                        let mut set = Vec::new();
                        loop {
                            let mut a = it.next().ok_or_else(bad)?;
                            if a == ']' && !set.is_empty() {
                                break;
                            }
                            if a == '\\' {
                                a = it.next().ok_or_else(bad)?;
                            } else if a == '^' {
                                let k = it.next().ok_or_else(bad)?;
                                a = code(k, &mut it).ok_or_else(bad)?;
                            }
                            if it.next_if_eq(&'-').is_some() {
                                match it.peek() {
                                    Some(']') | None => set.extend([(a, a), ('-', '-')]),
                                    Some(_) => {
                                        let z = it.next().ok_or_else(bad)?;
                                        if z < a {
                                            return Err(bad());
                                        }
                                        set.push((a, z));
                                    }
                                }
                            } else {
                                set.push((a, a));
                            }
                        }
                        Item::Set(not, set)
                    }
                    '@' => {
                        let last = items.last_mut().ok_or_else(bad)?;
                        last.2 = usize::MAX;
                        continue;
                    }
                    '{' => {
                        let inner: String = it.by_ref().take_while(|c| *c != '}').collect();
                        let last = items.last_mut().ok_or_else(bad)?;
                        let num = |s: &str| s.trim().parse::<usize>().map_err(|_| bad());
                        (last.1, last.2) = match inner.split_once([',', ';']) {
                            None => (num(&inner)?, num(&inner)?),
                            Some((a, "")) => (num(a)?, usize::MAX),
                            Some((a, b)) => (if a.trim().is_empty() { 1 } else { num(a)? }, num(b)?),
                        };
                        if last.1 == 0 || last.2 < last.1 {
                            return Err(bad());
                        }
                        continue;
                    }
                    c => Item::Char(c),
                }
            };
            items.push((one, 1, 1));
        }
        if !open.is_empty() {
            return Err(bad());
        }
        Ok(Pattern { items, case: case || wild, whole: whole && !wild })
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    /// The first place from `from` that ends by `to`.
    pub fn find(&self, t: &[char], from: usize, to: usize) -> Option<Found> {
        (from..to.min(t.len())).find_map(|s| self.at(t, s, to))
    }
    /// The last place that begins at or after `from`.
    pub fn find_back(&self, t: &[char], from: usize, to: usize) -> Option<Found> {
        (from..to.min(t.len())).rev().find_map(|s| self.at(t, s, to))
    }

    fn at(&self, t: &[char], s: usize, to: usize) -> Option<Found> {
        let mut groups = vec![(0, 0); 10];
        let mut steps = 200_000;
        let e = self.go(&t[..to.min(t.len())], 0, 0, s, &mut groups, &mut steps)?;
        if e == s || (self.whole && (letter(s.checked_sub(1).and_then(|i| t.get(i))) || letter(t.get(e)))) {
            return None;
        }
        Some(Found { from: s, to: e, groups })
    }

    fn same(&self, a: char, b: char) -> bool {
        a == b || (b == '\r' && a == CELL) || (!self.case && a.to_lowercase().eq(b.to_lowercase()))
    }

    fn go(&self, t: &[char], i: usize, done: usize, p: usize, g: &mut Vec<(usize, usize)>, steps: &mut usize) -> Option<usize> {
        *steps = steps.checked_sub(1)?;
        let Some((item, min, max)) = self.items.get(i) else { return Some(p) };
        match item {
            Item::WordStart => (letter(t.get(p)) && !letter(p.checked_sub(1).and_then(|i| t.get(i)))).then(|| self.go(t, i + 1, 0, p, g, steps)).flatten(),
            Item::WordEnd => (!letter(t.get(p)) && letter(p.checked_sub(1).and_then(|i| t.get(i)))).then(|| self.go(t, i + 1, 0, p, g, steps)).flatten(),
            Item::Open(n) => {
                let was = g[(*n).min(9)];
                g[(*n).min(9)].0 = p;
                let r = self.go(t, i + 1, 0, p, g, steps);
                if r.is_none() {
                    g[(*n).min(9)] = was;
                }
                r
            }
            Item::Close(n) => {
                let was = g[(*n).min(9)];
                g[(*n).min(9)].1 = p;
                let r = self.go(t, i + 1, 0, p, g, steps);
                if r.is_none() {
                    g[(*n).min(9)] = was;
                }
                r
            }
            Item::Back(n) => {
                let (a, b) = g[(*n).min(9)];
                let n = b.saturating_sub(a);
                (p + n <= t.len() && t[a..a + n] == t[p..p + n]).then(|| self.go(t, i + 1, 0, p + n, g, steps)).flatten()
            }
            Item::Star => {
                // Within a paragraph's reach first; a pattern may run over its end.
                let mut e = p;
                loop {
                    if let Some(r) = self.go(t, i + 1, 0, e, g, steps) {
                        return Some(r);
                    }
                    if e >= t.len() || *steps == 0 {
                        return None;
                    }
                    e += 1;
                }
            }
            Item::White => {
                let mut e = p;
                while e < t.len() && t[e].is_whitespace() && t[e] != '\r' {
                    e += 1;
                }
                (e > p).then(|| self.go(t, i + 1, 0, e, g, steps)).flatten()
            }
            one => {
                // A run of the same item: as short as possible, but the last one takes all there is.
                let ok = |c: char| match one {
                    Item::Char(x) => self.same(c, *x),
                    Item::Any => c != '\r' && c != CELL,
                    Item::Digit => c.is_numeric(),
                    Item::Letter => c.is_alphabetic(),
                    Item::Set(not, set) => set.iter().any(|(a, b)| (*a..=*b).contains(&c)) != *not,
                    _ => false,
                };
                let mut e = p;
                let mut n = done;
                while n < *min {
                    if e >= t.len() || !ok(t[e]) {
                        return None;
                    }
                    e += 1;
                    n += 1;
                }
                let mut ends = vec![e];
                while n < *max && e < t.len() && ok(t[e]) {
                    e += 1;
                    n += 1;
                    ends.push(e);
                }
                ends.into_iter().rev().find_map(|e| self.go(t, i + 1, 0, e, g, steps))
            }
        }
    }
}

fn letter(c: Option<&char>) -> bool {
    c.is_some_and(|c| c.is_alphanumeric() || *c == '_')
}

/// The replacement for one place found. `same_case`: follow the capitals of what was found.
pub fn replacement(text: &str, t: &[char], f: &Found, wild: bool, same_case: bool) -> Run<String> {
    let mut out = String::new();
    let mut it = text.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '^' => {
                let k = it.next().ok_or_else(bad)?;
                match (k, code(k, &mut it)) {
                    (_, Some(ch)) => out.push(ch),
                    ('&', _) => out.extend(&t[f.from..f.to]),
                    _ => return Err(bad()),
                }
            }
            '\\' if wild => match it.next() {
                Some(d @ '1'..='9') => {
                    let (a, b) = f.groups[d as usize - '0' as usize];
                    out.extend(&t[a..b.max(a)]);
                }
                Some(c) => out.push(c),
                None => out.push('\\'),
            },
            '\n' => out.push('\r'),
            c => out.push(c),
        }
    }
    if same_case {
        let was: Vec<char> = t[f.from..f.to].iter().copied().filter(|c| c.is_alphabetic()).collect();
        let lower = text.chars().all(|c| !c.is_uppercase());
        if lower && was.len() > 1 && was.iter().all(|c| c.is_uppercase()) {
            return Ok(out.to_uppercase());
        }
        if lower && was.first().is_some_and(|c| c.is_uppercase()) && t[f.from].is_alphabetic() {
            let mut c = out.chars();
            return Ok(c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default());
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(p: &str, t: &str, wild: bool) -> Vec<String> {
        let t: Vec<char> = t.chars().collect();
        let p = Pattern::new(p, wild, false, false).unwrap();
        let (mut at, mut out) = (0, Vec::new());
        while let Some(f) = p.find(&t, at, t.len()) {
            out.push(t[f.from..f.to].iter().collect());
            at = f.to;
        }
        out
    }

    #[test]
    fn patterns() {
        assert_eq!(all("cat", "Cat concat", false), ["Cat", "cat"]);
        assert_eq!(all("<[A-Z]*>", "One two Three", true), ["One", "Three"]);
        assert_eq!(all("[0-9]{2,}", "1 22 333", true), ["22", "333"]);
        assert_eq!(all("^#^#", "a12b", false), ["12"]);
        assert_eq!(all("lo@t", "lot loot lt", true), ["lot", "loot"]);
        assert_eq!(all("^p", "a\rb\r", false).len(), 2);
        assert_eq!(all("\\[*\\]", "x [a] y [bc]", true), ["[a]", "[bc]"]);
        let t: Vec<char> = "John Smith".chars().collect();
        let f = Pattern::new("(<*>) (<*>)", true, false, false).unwrap().find(&t, 0, 10).unwrap();
        assert_eq!(replacement("\\2, \\1^t", &t, &f, true, false).unwrap(), "Smith, John\t");
        let t: Vec<char> = "HELLO Hello".chars().collect();
        let f = Pattern::new("hello", false, false, true).unwrap();
        let (a, b) = (f.find(&t, 0, 11).unwrap(), f.find(&t, 5, 11).unwrap());
        assert_eq!((replacement("bye", &t, &a, false, true).unwrap(), replacement("bye", &t, &b, false, true).unwrap()), ("BYE".into(), "Bye".into()));
        assert!(Pattern::new("[a", true, false, false).is_err());
    }
}
