//! Flash Fill: learns a text program from a few examples and fills the rest of a column.
//!
//! A program is a concatenation of atoms. Each atom is a constant or a piece of one source
//! column's text (the whole text, a field between separators, a run of letters or digits, an
//! initial, a prefix or suffix) with an optional case change. Learning searches the shortest
//! programs that explain the first example (iterative deepening) and keeps the first one that
//! reproduces every other example.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Case {
    Same,
    Upper,
    Lower,
    Proper,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Class {
    /// Letters.
    Alpha,
    /// Digits.
    Digit,
    /// Letters and digits.
    Word,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Piece {
    Whole,
    /// The idx-th field between separators (negative: from the end).
    Field(char, i32),
    /// Every field from idx onward, joined by the separator.
    Rest(char, i32),
    /// The idx-th run of a character class (negative: from the end).
    Token(Class, i32),
    /// The first character of the idx-th run.
    Initial(Class, i32),
    /// The first / last n characters.
    Prefix(usize),
    Suffix(usize),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Atom {
    Const(String),
    Sub { src: usize, piece: Piece, case: Case },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Program(pub Vec<Atom>);

const SEPS: [char; 12] = [' ', ',', '-', '_', '/', '.', '@', ';', ':', '|', '\t', '\\'];

fn split_class(s: &str, class: Class) -> Vec<(usize, usize)> {
    // Byte ranges of the runs of the class.
    let test = |c: char| match class {
        Class::Alpha => c.is_alphabetic(),
        Class::Digit => c.is_ascii_digit(),
        Class::Word => c.is_alphanumeric(),
    };
    let mut out = Vec::new();
    let mut start = None;
    for (i, c) in s.char_indices() {
        match (test(c), start) {
            (true, None) => start = Some(i),
            (false, Some(st)) => {
                out.push((st, i));
                start = None;
            }
            _ => {}
        }
    }
    if let Some(st) = start {
        out.push((st, s.len()));
    }
    out
}

fn pick<T: Clone>(items: &[T], idx: i32) -> Option<T> {
    let k = items.len() as i32;
    let i = if idx < 0 { k + idx } else { idx };
    if i < 0 || i >= k {
        None
    } else {
        Some(items[i as usize].clone())
    }
}

fn proper(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut start = true;
    for c in s.chars() {
        if c.is_alphabetic() {
            if start {
                out.extend(c.to_uppercase());
            } else {
                out.extend(c.to_lowercase());
            }
            start = false;
        } else {
            out.push(c);
            start = !c.is_alphanumeric();
        }
    }
    out
}

fn apply_case(s: &str, case: Case) -> String {
    match case {
        Case::Same => s.to_string(),
        Case::Upper => s.to_uppercase(),
        Case::Lower => s.to_lowercase(),
        Case::Proper => proper(s),
    }
}

fn piece_text(s: &str, p: &Piece) -> Option<String> {
    match p {
        Piece::Whole => Some(s.to_string()),
        Piece::Field(sep, idx) => {
            if !s.contains(*sep) {
                return None;
            }
            let f: Vec<&str> = s.split(*sep).collect();
            pick(&f, *idx).map(|v| v.to_string())
        }
        Piece::Rest(sep, idx) => {
            if !s.contains(*sep) {
                return None;
            }
            let f: Vec<&str> = s.split(*sep).collect();
            let k = f.len() as i32;
            let i = if *idx < 0 { k + idx } else { *idx };
            if i <= 0 || i >= k {
                return None;
            }
            Some(f[i as usize..].join(&sep.to_string()))
        }
        Piece::Token(class, idx) => pick(&split_class(s, *class), *idx).map(|(a, b)| s[a..b].to_string()),
        Piece::Initial(class, idx) => pick(&split_class(s, *class), *idx).and_then(|(a, _)| s[a..].chars().next()).map(|c| c.to_string()),
        Piece::Prefix(k) => (s.chars().count() >= *k).then(|| s.chars().take(*k).collect()),
        Piece::Suffix(k) => {
            let total = s.chars().count();
            (total >= *k).then(|| s.chars().skip(total - k).collect())
        }
    }
}

impl Program {
    /// Runs the program on one row's source texts.
    pub fn run(&self, sources: &[String]) -> Option<String> {
        let mut out = String::new();
        for a in &self.0 {
            match a {
                Atom::Const(t) => out.push_str(t),
                Atom::Sub { src, piece, case } => {
                    let t = piece_text(sources.get(*src)?, piece)?;
                    if t.is_empty() {
                        return None;
                    }
                    out.push_str(&apply_case(&t, *case));
                }
            }
        }
        Some(out)
    }
}

/// The candidate pieces of one source text, most general first.
fn candidates(s: &str) -> Vec<Piece> {
    let mut out = vec![Piece::Whole];
    for sep in SEPS {
        if s.contains(sep) {
            let k = s.split(sep).count() as i32;
            for i in 0..k.min(8) {
                out.push(Piece::Field(sep, i));
            }
            for i in 1..=k.min(8) {
                out.push(Piece::Field(sep, -i));
            }
            for i in 1..k.min(8) {
                out.push(Piece::Rest(sep, i));
            }
        }
    }
    for class in [Class::Word, Class::Alpha, Class::Digit] {
        let k = split_class(s, class).len() as i32;
        for i in 0..k.min(8) {
            out.push(Piece::Token(class, i));
        }
        for i in 1..=k.min(8) {
            out.push(Piece::Token(class, -i));
        }
    }
    for class in [Class::Word, Class::Alpha] {
        let k = split_class(s, class).len() as i32;
        for i in 0..k.min(8) {
            out.push(Piece::Initial(class, i));
        }
        for i in 1..=k.min(8) {
            out.push(Piece::Initial(class, -i));
        }
    }
    let len = s.chars().count();
    for k in 1..=len.min(12) {
        out.push(Piece::Prefix(k));
        out.push(Piece::Suffix(k));
    }
    out
}

struct Search<'a> {
    examples: &'a [(Vec<String>, String)],
    /// For each position of the first output: atoms that produce a non-empty prefix of the rest, with their lengths.
    at: Vec<Vec<(Atom, usize)>>,
    nodes: usize,
}

impl Search<'_> {
    /// Depth-first search under a cost budget (see [`cost`]).
    fn dfs(&mut self, pos: usize, budget: i32, prog: &mut Vec<Atom>) -> Option<Program> {
        let out = &self.examples[0].1;
        if pos == out.len() {
            let p = Program(prog.clone());
            if self.examples[1..].iter().all(|(src, o)| p.run(src).as_deref() == Some(o.as_str())) {
                return Some(p);
            }
            return None;
        }
        if budget <= 0 || self.nodes > 1_500_000 {
            return None;
        }
        self.nodes += 1;
        let options = self.at[pos].clone();
        for (atom, len) in options {
            let c = cost(&atom);
            if c > budget {
                continue;
            }
            prog.push(atom);
            if let Some(p) = self.dfs(pos + len, budget - c, prog) {
                return Some(p);
            }
            prog.pop();
        }
        // A constant run (never two constants in a row).
        if !matches!(prog.last(), Some(Atom::Const(_))) {
            let rest = &out[pos..];
            let mut ends: Vec<usize> = rest.char_indices().skip(1).map(|(i, _)| pos + i).collect();
            ends.push(out.len());
            for end in ends {
                let atom = Atom::Const(out[pos..end].to_string());
                let c = cost(&atom);
                if c > budget {
                    break;
                }
                prog.push(atom);
                let found = self.dfs(end, budget - c, prog);
                prog.pop();
                if found.is_some() {
                    return found;
                }
            }
        }
        None
    }
}

/// What an atom costs: constants are dear per character, so pieces of the sources win.
fn cost(a: &Atom) -> i32 {
    match a {
        Atom::Const(t) => 1 + 3 * t.chars().count() as i32,
        // Fixed-length pieces generalize badly: only when nothing else fits.
        Atom::Sub { piece: Piece::Prefix(_) | Piece::Suffix(_), .. } => 7,
        Atom::Sub { .. } => 2,
    }
}

/// Learns a program from examples (source texts → wanted output). At least one example.
pub fn learn(examples: &[(Vec<String>, String)]) -> Option<Program> {
    let (src0, out0) = examples.first()?;
    if out0.is_empty() {
        return None;
    }
    let mut at: Vec<Vec<(Atom, usize)>> = vec![Vec::new(); out0.len() + 1];
    let mut seen = std::collections::HashSet::new();
    for (si, s) in src0.iter().enumerate() {
        if s.is_empty() {
            continue;
        }
        for piece in candidates(s) {
            let Some(t) = piece_text(s, &piece) else { continue };
            if t.is_empty() {
                continue;
            }
            for case in [Case::Same, Case::Upper, Case::Lower, Case::Proper] {
                let v = apply_case(&t, case);
                if case != Case::Same && v == t {
                    // The case change does nothing here: the case-preserving atom covers it.
                    continue;
                }
                for (pos, _) in out0.char_indices() {
                    if out0[pos..].starts_with(&v) && seen.insert((pos, si, format!("{piece:?}"), case as u8)) {
                        at[pos].push((Atom::Sub { src: si, piece: piece.clone(), case }, v.len()));
                    }
                }
            }
        }
    }
    // Longer pieces first: they explain more of the output with fewer atoms.
    for v in at.iter_mut() {
        v.sort_by_key(|(_, len)| std::cmp::Reverse(*len));
    }
    let mut search = Search { examples, at, nodes: 0 };
    let most = 1 + 3 * out0.chars().count() as i32;
    for budget in 1..=most.min(200) {
        if let Some(p) = search.dfs(0, budget, &mut Vec::new()) {
            // A program of constants only learned nothing about the sources.
            if p.0.iter().all(|a| matches!(a, Atom::Const(_))) {
                return None;
            }
            return Some(p);
        }
        if search.nodes > 1_500_000 {
            break;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ex(rows: &[(&[&str], &str)]) -> Vec<(Vec<String>, String)> {
        rows.iter().map(|(s, o)| (s.iter().map(|v| v.to_string()).collect(), o.to_string())).collect()
    }
    fn fill(examples: &[(&[&str], &str)], target: &[&str]) -> Option<String> {
        let p = learn(&ex(examples))?;
        p.run(&target.iter().map(|v| v.to_string()).collect::<Vec<_>>())
    }

    #[test]
    fn first_and_last_names() {
        assert_eq!(fill(&[(&["Nancy Davolio"], "Nancy")], &["Andrew Fuller"]).as_deref(), Some("Andrew"));
        assert_eq!(fill(&[(&["Nancy Davolio"], "Davolio")], &["Janet Leverling"]).as_deref(), Some("Leverling"));
        assert_eq!(fill(&[(&["Nancy Davolio"], "Davolio, Nancy")], &["Janet Leverling"]).as_deref(), Some("Leverling, Janet"));
        assert_eq!(fill(&[(&["Nancy Davolio"], "N. Davolio")], &["Janet Leverling"]).as_deref(), Some("J. Leverling"));
    }

    #[test]
    fn case_changes_and_initials() {
        assert_eq!(fill(&[(&["john smith"], "John Smith")], &["mary ann lee"]).as_deref(), Some("Mary Ann Lee"));
        assert_eq!(fill(&[(&["john smith"], "JS")], &["mary lee"]).as_deref(), Some("ML"));
        assert_eq!(fill(&[(&["hello world"], "HELLO")], &["good day"]).as_deref(), Some("GOOD"));
    }

    #[test]
    fn emails_numbers_and_dates() {
        assert_eq!(fill(&[(&["nancy.davolio@example.com"], "nancy")], &["andrew.fuller@example.com"]).as_deref(), Some("andrew"));
        assert_eq!(fill(&[(&["nancy.davolio@example.com"], "example.com")], &["a.b@test.org"]).as_deref(), Some("test.org"));
        assert_eq!(fill(&[(&["Order 1234 shipped"], "1234")], &["Order 98 shipped"]).as_deref(), Some("98"));
        assert_eq!(fill(&[(&["2024-03-15"], "2024")], &["1999-12-31"]).as_deref(), Some("1999"));
        assert_eq!(fill(&[(&["2024-03-15"], "15/03/2024")], &["1999-12-31"]).as_deref(), Some("31/12/1999"));
        assert_eq!(fill(&[(&["(555) 123-4567"], "555-123-4567")], &["(212) 987-6543"]).as_deref(), Some("212-987-6543"));
    }

    #[test]
    fn two_columns_and_several_examples() {
        assert_eq!(fill(&[(&["Nancy", "Davolio"], "Nancy Davolio")], &["Andrew", "Fuller"]).as_deref(), Some("Andrew Fuller"));
        assert_eq!(fill(&[(&["Seoul", "KR"], "KR-Seoul")], &["Busan", "KR"]).as_deref(), Some("KR-Busan"));
        // The first example alone is ambiguous ("an" = first two letters or 2nd field…); two examples settle it.
        let p = learn(&ex(&[(&["ab-cd-ef"], "cd"), (&["x-yyy-z"], "yyy")])).unwrap();
        assert_eq!(p.run(&["1-22-333".to_string()]).as_deref(), Some("22"));
        // No program fits: nothing is learned.
        assert!(learn(&ex(&[(&["abc"], "x1"), (&["abd"], "y2")])).is_none());
    }
}
