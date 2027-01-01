//! A small backtracking regular-expression engine with what macro code's regular expressions have:
//! groups, alternatives, lazy repeats, look-ahead, back references, `\b \d \w \s`, ignore case and
//! multi-line. A step limit keeps a hopeless pattern from running for ever.

#[derive(Debug, Clone)]
enum Node {
    Char(char),
    Any,
    Set(bool, Vec<Item>),
    Start,
    End,
    Word(bool),
    Group(Box<Node>, Option<usize>),
    Back(usize),
    Look(Box<Node>, bool),
    Seq(Vec<Node>),
    Alt(Vec<Node>),
    Repeat(Box<Node>, usize, usize, bool),
}

#[derive(Debug, Clone)]
enum Item {
    Range(char, char),
    Digit(bool),
    WordChar(bool),
    Space(bool),
}

pub struct Regex {
    node: Node,
    pub groups: usize,
    ignore_case: bool,
    multi_line: bool,
}

/// Where a match and its groups are (character positions).
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub start: usize,
    pub end: usize,
    pub groups: Vec<Option<(usize, usize)>>,
}

const STEPS: usize = 5_000_000;

struct Parser {
    p: Vec<char>,
    at: usize,
    groups: usize,
}

impl Parser {
    fn peek(&self) -> Option<char> {
        self.p.get(self.at).copied()
    }
    fn eat(&mut self, c: char) -> bool {
        let yes = self.peek() == Some(c);
        if yes {
            self.at += 1;
        }
        yes
    }
    fn alt(&mut self) -> Option<Node> {
        let mut list = vec![self.seq()?];
        while self.eat('|') {
            list.push(self.seq()?);
        }
        Some(if list.len() == 1 { list.remove(0) } else { Node::Alt(list) })
    }
    fn seq(&mut self) -> Option<Node> {
        let mut list = Vec::new();
        while let Some(c) = self.peek() {
            if c == '|' || c == ')' {
                break;
            }
            let atom = self.atom()?;
            list.push(self.repeat(atom)?);
        }
        Some(Node::Seq(list))
    }
    fn repeat(&mut self, atom: Node) -> Option<Node> {
        let (low, high) = match self.peek() {
            Some('*') => (0, usize::MAX),
            Some('+') => (1, usize::MAX),
            Some('?') => (0, 1),
            Some('{') => {
                // {2}, {2,}, {2,5}; anything else is an ordinary brace.
                let end = (self.at..self.p.len()).find(|&i| self.p[i] == '}');
                let body: Option<String> = end.map(|e| self.p[self.at + 1..e].iter().collect());
                let parsed = body.and_then(|b| {
                    let (a, z) = match b.split_once(',') {
                        Some((a, "")) => (a.to_string(), None),
                        Some((a, z)) => (a.to_string(), Some(z.to_string())),
                        None => (b.clone(), Some(b)),
                    };
                    Some((a.trim().parse().ok()?, match z {
                        Some(z) => z.trim().parse().ok()?,
                        None => usize::MAX,
                    }))
                });
                match parsed {
                    Some(r) => {
                        self.at = end? ;
                        r
                    }
                    None => return Some(atom),
                }
            }
            _ => return Some(atom),
        };
        self.at += 1;
        let lazy = self.eat('?');
        if low > high || matches!(atom, Node::Start | Node::Word(_)) {
            return None;
        }
        Some(Node::Repeat(Box::new(atom), low, high, lazy))
    }
    fn atom(&mut self) -> Option<Node> {
        let c = self.peek()?;
        self.at += 1;
        Some(match c {
            '.' => Node::Any,
            '^' => Node::Start,
            '$' => Node::End,
            '(' => {
                let node = if self.eat('?') {
                    let kind = self.peek()?;
                    self.at += 1;
                    let inner = self.alt()?;
                    match kind {
                        ':' => Node::Group(Box::new(inner), None),
                        '=' => Node::Look(Box::new(inner), true),
                        '!' => Node::Look(Box::new(inner), false),
                        _ => return None,
                    }
                } else {
                    self.groups += 1;
                    let n = self.groups;
                    Node::Group(Box::new(self.alt()?), Some(n))
                };
                if !self.eat(')') {
                    return None;
                }
                node
            }
            '*' | '+' | '?' => return None,
            '[' => {
                let not = self.eat('^');
                let mut items = Vec::new();
                loop {
                    let c = self.peek()?;
                    self.at += 1;
                    if c == ']' {
                        break;
                    }
                    let low = if c == '\\' {
                        match self.escape()? {
                            Node::Char(c) => c,
                            Node::Set(false, list) => {
                                items.extend(list);
                                continue;
                            }
                            Node::Word(true) => '\u{8}',
                            _ => return None,
                        }
                    } else {
                        c
                    };
                    if self.peek() == Some('-') && self.p.get(self.at + 1).is_some_and(|c| *c != ']') {
                        self.at += 1;
                        let mut high = self.peek()?;
                        self.at += 1;
                        if high == '\\' {
                            match self.escape()? {
                                Node::Char(c) => high = c,
                                _ => return None,
                            }
                        }
                        if high < low {
                            return None;
                        }
                        items.push(Item::Range(low, high));
                    } else {
                        items.push(Item::Range(low, low));
                    }
                }
                Node::Set(not, items)
            }
            '\\' => self.escape()?,
            c => Node::Char(c),
        })
    }
    fn escape(&mut self) -> Option<Node> {
        let c = self.peek()?;
        self.at += 1;
        let hex = |p: &mut Parser, n: usize| -> Option<Node> {
            let s: String = p.p.get(p.at..p.at + n)?.iter().collect();
            p.at += n;
            Some(Node::Char(char::from_u32(u32::from_str_radix(&s, 16).ok()?)?))
        };
        Some(match c {
            'd' => Node::Set(false, vec![Item::Digit(true)]),
            'D' => Node::Set(false, vec![Item::Digit(false)]),
            'w' => Node::Set(false, vec![Item::WordChar(true)]),
            'W' => Node::Set(false, vec![Item::WordChar(false)]),
            's' => Node::Set(false, vec![Item::Space(true)]),
            'S' => Node::Set(false, vec![Item::Space(false)]),
            'b' => Node::Word(true),
            'B' => Node::Word(false),
            'n' => Node::Char('\n'),
            'r' => Node::Char('\r'),
            't' => Node::Char('\t'),
            'f' => Node::Char('\u{c}'),
            'v' => Node::Char('\u{b}'),
            'x' => hex(self, 2)?,
            'u' => hex(self, 4)?,
            '0' => Node::Char('\0'),
            c if c.is_ascii_digit() => {
                let mut n = c as usize - '0' as usize;
                while let Some(d) = self.peek().filter(char::is_ascii_digit) {
                    let next = n * 10 + d as usize - '0' as usize;
                    if next > self.groups {
                        break;
                    }
                    n = next;
                    self.at += 1;
                }
                Node::Back(n)
            }
            c => Node::Char(c),
        })
    }
}

struct Matcher<'a> {
    text: &'a [char],
    re: &'a Regex,
    steps: usize,
}

type Groups = Vec<Option<(usize, usize)>>;

impl Matcher<'_> {
    fn same(&self, a: char, b: char) -> bool {
        a == b || self.re.ignore_case && a.to_lowercase().eq(b.to_lowercase())
    }
    fn word(&self, i: usize) -> bool {
        self.text.get(i).is_some_and(|c| c.is_ascii_alphanumeric() || *c == '_')
    }
    fn in_set(&self, c: char, items: &[Item]) -> bool {
        let one = |c: char| {
            items.iter().any(|i| match i {
                Item::Range(a, b) => *a <= c && c <= *b,
                Item::Digit(y) => c.is_ascii_digit() == *y,
                Item::WordChar(y) => (c.is_ascii_alphanumeric() || c == '_') == *y,
                Item::Space(y) => c.is_whitespace() == *y,
            })
        };
        one(c) || self.re.ignore_case && (c.to_lowercase().any(one) || c.to_uppercase().any(one))
    }

    /// Matches `node` at `at`, then what `next` wants.
    fn run(&mut self, node: &Node, at: usize, g: &mut Groups, next: &mut dyn FnMut(&mut Self, usize, &mut Groups) -> bool) -> bool {
        self.steps += 1;
        if self.steps > STEPS {
            return false;
        }
        match node {
            Node::Char(c) => self.text.get(at).is_some_and(|t| self.same(*t, *c)) && next(self, at + 1, g),
            Node::Any => self.text.get(at).is_some_and(|c| *c != '\n') && next(self, at + 1, g),
            Node::Set(not, items) => self.text.get(at).is_some_and(|c| self.in_set(*c, items) != *not) && next(self, at + 1, g),
            Node::Start => (at == 0 || self.re.multi_line && self.text[at - 1] == '\n') && next(self, at, g),
            Node::End => (at == self.text.len() || self.re.multi_line && matches!(self.text[at], '\n' | '\r')) && next(self, at, g),
            Node::Word(yes) => ((at > 0 && self.word(at - 1)) != self.word(at)) == *yes && next(self, at, g),
            Node::Group(inner, None) => self.run(inner, at, g, next),
            Node::Group(inner, Some(n)) => {
                let n = *n;
                let old = g[n];
                let ok = self.run(inner, at, g, &mut |m, end, g| {
                    let before = g[n];
                    g[n] = Some((at, end));
                    if next(m, end, g) {
                        return true;
                    }
                    g[n] = before;
                    false
                });
                if !ok {
                    g[n] = old;
                }
                ok
            }
            Node::Back(n) => {
                let Some(Some((a, b))) = g.get(*n).copied() else { return next(self, at, g) };
                let len = b - a;
                at + len <= self.text.len() && (0..len).all(|k| self.same(self.text[a + k], self.text[at + k])) && next(self, at + len, g)
            }
            Node::Look(inner, yes) => {
                let mut copy = g.clone();
                let hit = self.run(inner, at, &mut copy, &mut |_, _, _| true);
                if hit != *yes {
                    return false;
                }
                if *yes {
                    *g = copy;
                }
                next(self, at, g)
            }
            Node::Seq(list) => self.seq(list, at, g, next),
            Node::Alt(list) => list.iter().any(|n| self.run(n, at, g, next)),
            Node::Repeat(inner, low, high, lazy) => self.repeat(inner, *low, *high, *lazy, 0, at, g, next),
        }
    }

    fn seq(&mut self, list: &[Node], at: usize, g: &mut Groups, next: &mut dyn FnMut(&mut Self, usize, &mut Groups) -> bool) -> bool {
        match list.split_first() {
            None => next(self, at, g),
            Some((first, rest)) => self.run(first, at, g, &mut |m, end, g| m.seq(rest, end, g, next)),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn repeat(&mut self, inner: &Node, low: usize, high: usize, lazy: bool, count: usize, at: usize, g: &mut Groups, next: &mut dyn FnMut(&mut Self, usize, &mut Groups) -> bool) -> bool {
        // One character at a time without recursion, so long texts do not use the stack.
        if matches!(inner, Node::Char(_) | Node::Any | Node::Set(..)) {
            let one = |m: &mut Self, i: usize| m.run(inner, i, &mut Vec::new(), &mut |_, _, _| true);
            let mut n = 0;
            while n < low {
                if !one(self, at + n) {
                    return false;
                }
                n += 1;
            }
            if lazy {
                loop {
                    if next(self, at + n, g) {
                        return true;
                    }
                    if n >= high || !one(self, at + n) {
                        return false;
                    }
                    n += 1;
                }
            }
            while n < high && one(self, at + n) {
                n += 1;
            }
            loop {
                if next(self, at + n, g) {
                    return true;
                }
                if n == low {
                    return false;
                }
                n -= 1;
            }
        }
        if count < low {
            return self.run(inner, at, g, &mut |m, end, g| m.repeat(inner, low, high, lazy, count + 1, end, g, next));
        }
        if lazy && next(self, at, g) {
            return true;
        }
        // An empty repeat would never end.
        if count < high && self.run(inner, at, g, &mut |m, end, g| end != at && m.repeat(inner, low, high, lazy, count + 1, end, g, next)) {
            return true;
        }
        !lazy && next(self, at, g)
    }
}

impl Regex {
    pub fn new(pattern: &str, ignore_case: bool, multi_line: bool) -> Option<Regex> {
        let mut p = Parser { p: pattern.chars().collect(), at: 0, groups: 0 };
        let node = p.alt()?;
        (p.at == p.p.len()).then_some(Regex { node, groups: p.groups, ignore_case, multi_line })
    }

    pub fn find(&self, text: &[char], from: usize) -> Option<Found> {
        let mut m = Matcher { text, re: self, steps: 0 };
        for start in from..=text.len() {
            let mut g: Groups = vec![None; self.groups + 1];
            let mut end = None;
            if m.run(&self.node, start, &mut g, &mut |_, e, _| {
                end = Some(e);
                true
            }) {
                return Some(Found { start, end: end?, groups: g[1..].to_vec() });
            }
            if m.steps > STEPS {
                return None;
            }
        }
        None
    }

    pub fn find_all(&self, text: &[char], global: bool) -> Vec<Found> {
        let mut out = Vec::new();
        let mut at = 0;
        while at <= text.len() {
            let Some(f) = self.find(text, at) else { break };
            at = if f.end > f.start { f.end } else { f.end + 1 };
            out.push(f);
            if !global {
                break;
            }
        }
        out
    }

    /// Replaces matches; `$1`, `$&`, `` $` ``, `$'` and `$$` in the replacement stand for parts.
    pub fn replace(&self, text: &str, with: &str, global: bool) -> String {
        let chars: Vec<char> = text.chars().collect();
        let w: Vec<char> = with.chars().collect();
        let mut out = String::new();
        let mut last = 0;
        for f in self.find_all(&chars, global) {
            out.extend(&chars[last..f.start]);
            let mut i = 0;
            while i < w.len() {
                if w[i] == '$' && i + 1 < w.len() {
                    i += 2;
                    match w[i - 1] {
                        '$' => out.push('$'),
                        '&' => out.extend(&chars[f.start..f.end]),
                        '`' => out.extend(&chars[..f.start]),
                        '\'' => out.extend(&chars[f.end..]),
                        d if d.is_ascii_digit() => {
                            let mut n = d as usize - '0' as usize;
                            if let Some(d2) = w.get(i).filter(|c| c.is_ascii_digit()) {
                                let two = n * 10 + *d2 as usize - '0' as usize;
                                if two <= self.groups {
                                    n = two;
                                    i += 1;
                                }
                            }
                            if n >= 1 && n <= self.groups {
                                if let Some((a, b)) = f.groups[n - 1] {
                                    out.extend(&chars[a..b]);
                                }
                            } else {
                                out.push('$');
                                out.push_str(&n.to_string());
                            }
                        }
                        c => {
                            out.push('$');
                            out.push(c);
                        }
                    }
                } else {
                    out.push(w[i]);
                    i += 1;
                }
            }
            last = f.end;
        }
        out.extend(&chars[last..]);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn first(p: &str, t: &str) -> Option<String> {
        let chars: Vec<char> = t.chars().collect();
        Regex::new(p, false, false)?.find(&chars, 0).map(|f| chars[f.start..f.end].iter().collect())
    }

    #[test]
    fn matching() {
        for (p, t, want) in [
            (r"\d+", "ab 123 c", Some("123")),
            (r"(\w+)@(\w+)\.com", "to me@site.com now", Some("me@site.com")),
            (r"<.+?>", "<a><b>", Some("<a>")),
            (r"^\s*$", "", Some("")),
            (r"(a|ab)(c|bcd)(d*)", "abcd", Some("abcd")),
            (r"(\w)\1", "hello", Some("ll")),
            (r"foo(?=bar)", "foobaz foobar", Some("foo")),
            (r"q(?!u)", "quit iraq", Some("q")),
            (r"\bcat\b", "concat cat", Some("cat")),
            (r"[^a-c\s]{2,3}", "abc defg", Some("def")),
            (r"(?:ab)+", "xababy", Some("abab")),
            (r"[가-힣]+", "abc 한글 x", Some("한글")),
            (r"a{2}", "a aa", Some("aa")),
            (r"z", "abc", None),
        ] {
            assert_eq!(first(p, t).as_deref(), want, "{p}");
        }
        assert!(Regex::new("(a", false, false).is_none() && Regex::new("*a", false, false).is_none());
        // A long text and a hopeless pattern both end.
        assert!(first("a*b", &"a".repeat(3000)).is_none());
        assert!(first("(a+)+$", &format!("{}b", "a".repeat(40))).is_none());
    }

    #[test]
    fn replacing() {
        let r = Regex::new(r"(\d+)-(\d+)", false, false).unwrap();
        assert_eq!(r.replace("1-2 3-4", "$2:$1", true), "2:1 4:3");
        assert_eq!(r.replace("1-2 3-4", "<$&>", false), "<1-2> 3-4");
        assert_eq!(Regex::new("A", true, false).unwrap().replace("aAb", "$$", true), "$$b");
        assert_eq!(Regex::new("x*", false, false).unwrap().replace("ab", "-", true), "-a-b-");
    }
}
