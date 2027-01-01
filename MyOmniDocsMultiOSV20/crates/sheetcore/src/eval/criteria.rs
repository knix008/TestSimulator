//! COUNTIF-style criteria (">=10", "<>a", "a*", 5, TRUE) and wildcard matching.

use super::{compare, V};
use crate::numfmt;
use std::cmp::Ordering;

#[derive(Debug, Clone)]
pub enum Criteria {
    Num(Ordering, bool, f64),
    Text(Ordering, bool, String),
    Bool(bool, bool),
    Err(crate::value::ErrKind, bool),
    /// "=" (blank cells) or "<>" (non-blank).
    Blank(bool),
}

impl Criteria {
    pub fn parse(v: &V) -> Criteria {
        match v {
            V::Num(n) => Criteria::Num(Ordering::Equal, false, *n),
            V::Bool(b) => Criteria::Bool(*b, false),
            V::Empty => Criteria::Num(Ordering::Equal, false, 0.0),
            V::Err(e) => Criteria::Err(*e, false),
            V::Str(s) => Self::parse_text(s),
            V::Arr(a) => Criteria::parse(a.data.first().unwrap_or(&V::Empty)),
            _ => Criteria::Blank(false),
        }
    }

    fn parse_text(s: &str) -> Criteria {
        // (ordering, negate): ">=" is "not less".
        let (ord, neg, rest) = if let Some(r) = s.strip_prefix(">=") {
            (Ordering::Less, true, r)
        } else if let Some(r) = s.strip_prefix("<=") {
            (Ordering::Greater, true, r)
        } else if let Some(r) = s.strip_prefix("<>") {
            (Ordering::Equal, true, r)
        } else if let Some(r) = s.strip_prefix('>') {
            (Ordering::Greater, false, r)
        } else if let Some(r) = s.strip_prefix('<') {
            (Ordering::Less, false, r)
        } else if let Some(r) = s.strip_prefix('=') {
            (Ordering::Equal, false, r)
        } else {
            (Ordering::Equal, false, s)
        };
        let has_op = rest.len() != s.len();
        if rest.is_empty() && has_op {
            return Criteria::Blank(neg);
        }
        if let Some((n, _)) = numfmt::parse_number_text(rest, 2000) {
            return Criteria::Num(ord, neg, n);
        }
        match rest.to_ascii_uppercase().as_str() {
            "TRUE" => return Criteria::Bool(true, neg),
            "FALSE" => return Criteria::Bool(false, neg),
            _ => {}
        }
        if let Some(e) = crate::value::ErrKind::parse(rest) {
            return Criteria::Err(e, neg);
        }
        Criteria::Text(ord, neg, rest.to_string())
    }

    pub fn matches(&self, v: &V) -> bool {
        match self {
            Criteria::Blank(neg) => {
                let blank = matches!(v, V::Empty) || matches!(v, V::Str(s) if s.is_empty());
                blank != *neg
            }
            Criteria::Num(ord, neg, n) => {
                let x = match v {
                    V::Num(x) => Some(*x),
                    // Text that reads as the number matches "=" criteria.
                    V::Str(s) if *ord == Ordering::Equal => numfmt::parse_number_text(s, 2000).map(|p| p.0),
                    _ => None,
                };
                match x {
                    Some(x) => {
                        let c = x.partial_cmp(n).unwrap_or(Ordering::Equal);
                        let eq = if *ord == Ordering::Equal { (x - n).abs() < 1e-12 * n.abs().max(1.0) } else { c == *ord };
                        eq != *neg
                    }
                    None => *neg && *ord == Ordering::Equal,
                }
            }
            Criteria::Bool(b, neg) => match v {
                V::Bool(x) => (x == b) != *neg,
                _ => *neg,
            },
            Criteria::Err(e, neg) => match v {
                V::Err(x) => (x == e) != *neg,
                _ => *neg,
            },
            Criteria::Text(ord, neg, pat) => {
                if *ord == Ordering::Equal {
                    let text = match v {
                        V::Str(s) => s.clone(),
                        V::Empty => String::new(),
                        V::Num(_) | V::Bool(_) => return *neg && !(pat.is_empty()),
                        _ => return *neg,
                    };
                    wildcard(pat, &text) != *neg
                } else {
                    match v {
                        V::Str(s) => {
                            let c = compare(&V::Str(s.clone()), &V::Str(pat.clone()));
                            (c == *ord) != *neg
                        }
                        _ => false,
                    }
                }
            }
        }
    }
}

/// Case-insensitive match with `*`, `?` and `~` escapes.
pub fn wildcard(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.to_lowercase().chars().collect();
    let t: Vec<char> = text.to_lowercase().chars().collect();
    // Tokens: (char, is_wild_star, is_wild_q)
    let mut toks: Vec<(char, u8)> = Vec::new();
    let mut i = 0;
    while i < p.len() {
        match p[i] {
            '~' if i + 1 < p.len() => {
                toks.push((p[i + 1], 0));
                i += 2;
                continue;
            }
            '*' => toks.push(('*', 1)),
            '?' => toks.push(('?', 2)),
            c => toks.push((c, 0)),
        }
        i += 1;
    }
    let (mut ti, mut pi) = (0usize, 0usize);
    let mut star: Option<usize> = None;
    let mut mark = 0;
    while ti < t.len() {
        if pi < toks.len() && (toks[pi].1 == 2 || (toks[pi].1 == 0 && toks[pi].0 == t[ti])) {
            ti += 1;
            pi += 1;
        } else if pi < toks.len() && toks[pi].1 == 1 {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    while pi < toks.len() && toks[pi].1 == 1 {
        pi += 1;
    }
    pi == toks.len()
}

/// Whether a text has wildcard characters.
pub fn has_wildcards(s: &str) -> bool {
    s.contains(['*', '?', '~'])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn crit() {
        let c = Criteria::parse(&V::str(">=10"));
        assert!(c.matches(&V::Num(10.0)) && !c.matches(&V::Num(9.0)) && !c.matches(&V::str("x")));
        let c = Criteria::parse(&V::str("<>a"));
        assert!(c.matches(&V::str("b")) && !c.matches(&V::str("A")) && c.matches(&V::Num(1.0)));
        let c = Criteria::parse(&V::str("ap*"));
        assert!(c.matches(&V::str("Apple")) && !c.matches(&V::str("banana")));
        let c = Criteria::parse(&V::str("?b"));
        assert!(c.matches(&V::str("ab")) && !c.matches(&V::str("abb")));
        let c = Criteria::parse(&V::str("="));
        assert!(c.matches(&V::Empty) && !c.matches(&V::Num(0.0)));
        let c = Criteria::parse(&V::str("<>"));
        assert!(!c.matches(&V::Empty) && c.matches(&V::Num(0.0)));
        assert!(Criteria::parse(&V::Num(5.0)).matches(&V::str("5")));
        assert!(wildcard("a~*b", "a*b") && !wildcard("a~*b", "axb"));
    }
}
