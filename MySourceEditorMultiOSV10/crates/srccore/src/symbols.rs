//! Symbols of a source file (Source Insight's "symbol window"): functions, methods, prototypes, classes, structs,
//! unions, enums and their members, interfaces, traits, namespaces, modules, macros, typedefs, variables, constants,
//! fields, properties … with their line range, container (parent), signature, base classes and the names each
//! function calls (the call graph). Not a compiler: fast rules over the token stream that hold for real code.
use crate::lang::{Family, Language};
use crate::lexer::{lex, Kind, Lexed, Tok};
use regex::Regex;
use serde::Serialize;
use std::collections::HashSet;
use std::sync::OnceLock;

#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Symbol {
    pub name: String,
    pub kind: &'static str,
    pub line: u32,
    pub col: u32,
    pub end_line: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
    pub depth: u16,
    pub signature: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub bases: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub calls: Vec<String>,
}

pub const KINDS: &[&str] = &[
    "function", "method", "prototype", "class", "struct", "union", "enum", "enumerator", "interface", "trait", "impl", "extension",
    "namespace", "module", "package", "macro", "typedef", "variable", "constant", "field", "property", "heading", "section", "key",
    "selector", "label", "target", "table", "view", "index", "procedure", "trigger", "stage", "element",
];

/// Kinds that have a body other symbols (or calls) live in.
pub fn is_callable(kind: &str) -> bool {
    matches!(kind, "function" | "method" | "procedure" | "trigger" | "macro")
}
pub fn is_type(kind: &str) -> bool {
    matches!(kind, "class" | "struct" | "union" | "enum" | "interface" | "trait" | "impl" | "extension" | "typedef")
}

const CONTROL: &[&str] = &[
    "if", "else", "for", "foreach", "while", "do", "switch", "case", "catch", "return", "sizeof", "typeof", "alignof", "decltype", "new",
    "delete", "throw", "using", "lock", "fixed", "synchronized", "when", "elif", "try", "await", "yield", "assert", "static_assert", "defined",
    "goto", "__attribute__", "__declspec", "nameof", "checked", "unchecked", "match", "loop", "in", "is", "as", "and", "or", "not", "guard",
    "defer", "with", "select", "go", "default", "except", "finally", "import", "require", "include", "super", "this", "self",
    "echo", "until", "unless", "__asm__", "asm", "_Pragma", "__pragma", "noexcept", "alignas", "_Alignas", "_Static_assert", "__typeof__",
    "offsetof", "va_arg", "elseif", "foreach", "list", "array", "isset", "unset", "empty", "exit", "die", "eval", "typeid", "co_await", "co_return",
    "co_yield", "requires", "constexpr", "consteval", "static_cast", "dynamic_cast", "const_cast", "reinterpret_cast", "instanceof", "void",
];

const QUALIFIERS: &[&str] = &[
    "const", "volatile", "override", "final", "mutable", "noexcept", "throw", "throws", "try", "where", "async", "sealed", "abstract",
    "__attribute__", "requires", "&", "&&", "*", "volatile", "restrict", "__THROW", "THROWS",
];

fn collapse(s: &str, max: usize) -> String {
    let mut out = String::with_capacity(s.len().min(max + 8));
    let mut space = false;
    for ch in s.chars() {
        if ch.is_whitespace() {
            space = !out.is_empty();
            continue;
        }
        if space {
            out.push(' ');
            space = false;
        }
        out.push(ch);
        if out.len() >= max {
            out.push('…');
            break;
        }
    }
    out
}

fn is_upper_macro(s: &str) -> bool {
    s.len() > 1 && s.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_') && s.bytes().any(|b| b.is_ascii_uppercase())
}

struct P<'a, 'l> {
    lx: &'l Lexed<'a>,
    lang: &'static Language,
    syms: Vec<Symbol>,
    /// Matching bracket of each `(`, `[`, `{` (and back), usize::MAX when unmatched.
    pair: Vec<usize>,
    /// Statements end at a line break too (JavaScript without semicolons, Go, Kotlin, Swift, Scala, Groovy).
    newline_ends: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Ctx {
    File,
    Container,
    Enum,
    Function,
}

impl<'a, 'l> P<'a, 'l> {
    fn t(&self, i: usize) -> &'a str {
        match self.lx.toks.get(i) {
            Some(t) => self.lx.text(t),
            None => "",
        }
    }
    fn tok(&self, i: usize) -> &Tok {
        &self.lx.toks[i]
    }
    fn is(&self, i: usize, s: &str) -> bool {
        i < self.lx.toks.len() && self.t(i) == s && self.tok(i).kind != Kind::Str
    }
    fn ident(&self, i: usize) -> bool {
        i < self.lx.toks.len() && self.tok(i).kind == Kind::Ident
    }
    fn n(&self) -> usize {
        self.lx.toks.len()
    }
    fn word(&self, i: usize, w: &str) -> bool {
        self.ident(i) && if self.lang.syntax.nocase { self.t(i).eq_ignore_ascii_case(w) } else { self.t(i) == w }
    }
    fn src_between(&self, a: usize, b: usize) -> &'a str {
        if a >= b || a >= self.n() {
            return "";
        }
        let s = self.tok(a).start as usize;
        let e = self.tok(b - 1).end as usize;
        &self.lx.src[s..e]
    }

    fn push(&mut self, name: &str, kind: &'static str, at: usize, parent: Option<&str>, depth: u16, signature: String) -> usize {
        let t = *self.tok(at);
        self.syms.push(Symbol {
            name: name.to_string(),
            kind,
            line: t.line,
            col: t.col,
            end_line: 0,
            parent: parent.filter(|p| !p.is_empty()).map(str::to_string),
            depth,
            signature,
            bases: vec![],
            calls: vec![],
        });
        self.syms.len() - 1
    }

    fn match_pairs(&mut self) {
        let n = self.n();
        self.pair = vec![usize::MAX; n];
        let mut stack: Vec<usize> = Vec::new();
        for i in 0..n {
            let t = self.tok(i);
            if t.kind != Kind::Punct {
                continue;
            }
            match self.t(i) {
                "(" | "[" | "{" => stack.push(i),
                ")" | "]" | "}" => {
                    let want = match self.t(i) {
                        ")" => "(",
                        "]" => "[",
                        _ => "{",
                    };
                    // pop to the nearest opener of this kind (unbalanced code recovers)
                    if let Some(pos) = stack.iter().rposition(|&o| self.t(o) == want) {
                        let o = stack[pos];
                        stack.truncate(pos);
                        self.pair[o] = i;
                        self.pair[i] = o;
                    }
                }
                _ => {}
            }
        }
    }

    // ───────── C-like

    fn container_kind(&self, w: &str) -> Option<&'static str> {
        let id = self.lang.id;
        let k = match w {
            "struct" if !matches!(id, "java" | "javascript" | "typescript" | "kotlin" | "scala" | "groovy" | "dart" | "php" | "go") => "struct",
            "union" if matches!(id, "c" | "cpp" | "objc" | "rust") => "union",
            "enum" if id != "go" && id != "javascript" => "enum",
            "class" if id != "c" && id != "go" && id != "rust" => "class",
            "namespace" if matches!(id, "cpp" | "csharp" | "typescript" | "php" | "objc") => "namespace",
            "interface" if matches!(id, "csharp" | "java" | "typescript" | "kotlin" | "php" | "groovy" | "go") => "interface",
            "record" if matches!(id, "csharp" | "java") => "class",
            "trait" if matches!(id, "rust" | "scala" | "php" | "groovy") => "trait",
            "impl" if id == "rust" => "impl",
            "mod" if id == "rust" => "module",
            "module" if id == "typescript" => "namespace",
            "object" if matches!(id, "kotlin" | "scala") => "class",
            "protocol" if id == "swift" => "interface",
            "extension" if matches!(id, "swift" | "dart") => "extension",
            "mixin" if id == "dart" => "class",
            "actor" if id == "swift" => "class",
            _ => return None,
        };
        Some(k)
    }

    fn fn_keyword(&self, w: &str) -> bool {
        matches!(
            (self.lang.id, w),
            ("rust", "fn") | ("javascript" | "typescript" | "php", "function") | ("go", "func") | ("kotlin", "fun") | ("swift", "func") | ("scala" | "groovy", "def")
        )
    }

    /// Skips `<…>` (generic arguments) starting at `i` (which is `<`); returns the index after `>`.
    fn skip_angles(&self, mut i: usize, end: usize) -> usize {
        let mut depth = 0i32;
        while i < end {
            match self.t(i) {
                "<" => depth += 1,
                ">" => {
                    depth -= 1;
                    if depth <= 0 {
                        return i + 1;
                    }
                }
                ">>" => depth -= 2,
                "(" | "[" | "{" => {
                    if self.pair[i] != usize::MAX && self.pair[i] < end {
                        i = self.pair[i];
                    }
                }
                ";" => return i,
                _ => {}
            }
            i += 1;
        }
        end
    }

    /// Base types after `:` / `extends` / `implements` / `with` (until `{` or the end).
    fn bases(&self, mut i: usize, end: usize) -> Vec<String> {
        let mut out = Vec::new();
        let mut cur = String::new();
        let skip = ["public", "private", "protected", "virtual", "extends", "implements", "with", "where", "internal", "open", "final"];
        while i < end {
            let w = self.t(i);
            if w == "{" || w == "where" && self.lang.id != "csharp" {
                break;
            }
            if w == "<" {
                i = self.skip_angles(i, end);
                continue;
            }
            if w == "(" {
                if self.pair[i] != usize::MAX {
                    i = self.pair[i] + 1;
                    continue;
                }
            }
            if w == "," || skip.contains(&w) || w == ":" {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            } else if self.ident(i) || w == "." || w == "::" {
                if self.ident(i) && !cur.is_empty() && !cur.ends_with('.') && !cur.ends_with("::") {
                    out.push(std::mem::take(&mut cur));
                }
                cur.push_str(w);
            }
            i += 1;
        }
        if !cur.is_empty() {
            out.push(cur);
        }
        out.retain(|b| !b.is_empty() && b != "where");
        out
    }

    /// A function definition or prototype in the statement [s, e): the `(` of its parameters and its name parts.
    fn function_paren(&self, s: usize, e: usize, ctx: Ctx, container: Option<&str>) -> Option<(usize, usize)> {
        let mut i = s;
        let lang = self.lang.id;
        // skip a leading template<…>
        while i < e {
            if self.is(i, "template") && self.is(i + 1, "<") {
                i = self.skip_angles(i + 1, e);
                continue;
            }
            if self.is(i, "[") && self.is(i + 1, "[") && self.pair[i] != usize::MAX {
                i = self.pair[i] + 1;
                continue;
            }
            if self.is(i, "@") && self.ident(i + 1) {
                // annotations: @Override, @Get("/x")
                i += 2;
                if self.is(i, "(") && self.pair[i] != usize::MAX {
                    i = self.pair[i] + 1;
                }
                continue;
            }
            if self.is(i, "[") && matches!(lang, "csharp") && self.pair[i] != usize::MAX {
                i = self.pair[i] + 1;
                continue;
            }
            break;
        }
        let first = i;
        while i < e {
            let w = self.t(i);
            if w == "=" && !self.is(i + 1, "=") && !(i.saturating_sub(3)..i).any(|k| k >= s && self.t(k) == "operator") {
                return None;
            }
            if w == "=>" {
                return None;
            }
            if w == "(" && self.tok(i).kind == Kind::Punct {
                let close = self.pair[i];
                if close == usize::MAX || close >= e {
                    return None;
                }
                let name_at = i.checked_sub(1)?;
                let mut name_ok = name_at >= first && self.ident(name_at) && !CONTROL.contains(&self.t(name_at));
                // operator overloads: operator+=, operator()
                let mut op_at = None;
                for k in (first..i).rev().take(4) {
                    if self.t(k) == "operator" {
                        op_at = Some(k);
                        break;
                    }
                }
                if op_at.is_some() {
                    name_ok = true;
                }
                if name_ok {
                    let before = op_at.unwrap_or(name_at);
                    let before = if before > first && self.t(before - 1) == "~" { before - 1 } else { before };
                    // the type before the name (C, C++, C#, Java, Dart need one, except constructors and methods in a class)
                    let mut qual_start = before;
                    while qual_start >= first + 2 && self.t(qual_start - 1) == "::" && (self.ident(qual_start - 2) || self.t(qual_start - 2) == ">") {
                        if self.t(qual_start - 2) == ">" {
                            // Stack<T>:: — back over the template arguments
                            let mut d = 0i32;
                            let mut k = qual_start - 2;
                            loop {
                                match self.t(k) {
                                    ">" => d += 1,
                                    "<" => d -= 1,
                                    _ => {}
                                }
                                if d == 0 || k <= first {
                                    break;
                                }
                                k -= 1;
                            }
                            if k > first && self.ident(k - 1) {
                                qual_start = k - 1;
                                continue;
                            }
                            break;
                        }
                        qual_start -= 2;
                    }
                    let has_type = qual_start > first;
                    let needs_type = matches!(lang, "c" | "cpp" | "objc" | "csharp" | "java" | "dart");
                    let in_class = ctx == Ctx::Container;
                    let ctor = container.is_some_and(|c| c == self.t(name_at)) || (before > first && self.t(before) == "~");
                    let ok_shape = if needs_type { has_type || in_class || ctor || self.t(qual_start).contains("::") || qual_start != before } else { in_class || has_type && lang != "javascript" && lang != "typescript" };
                    if ok_shape && self.after_params_ok(close + 1, e) {
                        return Some((i, qual_start));
                    }
                }
                i = close + 1;
                continue;
            }
            if w == "<" && i > first && self.ident(i - 1) {
                i = self.skip_angles(i, e);
                continue;
            }
            if (w == "{" || w == "[") && self.pair[i] != usize::MAX && self.pair[i] < e {
                i = self.pair[i] + 1;
                continue;
            }
            i += 1;
        }
        None
    }

    fn after_params_ok(&self, mut j: usize, e: usize) -> bool {
        while j < e {
            let w = self.t(j);
            if matches!(w, "{" | ";" | ":" | "->" | "=>" | "=" | "throws") {
                return true;
            }
            if w == "(" || w == "[" {
                // noexcept(…), throw(…), __attribute__((…)), [[attr]]
                let prev = if j > 0 { self.t(j - 1) } else { "" };
                if w == "[" || matches!(prev, "noexcept" | "throw" | "__attribute__" | "alignas" | "requires") || is_upper_macro(prev) {
                    if self.pair[j] == usize::MAX {
                        return false;
                    }
                    j = self.pair[j] + 1;
                    continue;
                }
                return false;
            }
            if QUALIFIERS.contains(&w) || (self.ident(j) && is_upper_macro(w)) {
                j += 1;
                continue;
            }
            return false;
        }
        true
    }

    /// The statement [s, e) declares variables or fields: their name tokens.
    fn declarators(&self, s: usize, e: usize) -> Vec<usize> {
        let lang = self.lang.id;
        let mut out = Vec::new();
        if s >= e {
            return out;
        }
        let first = self.t(s);
        let skip_words = ["return", "using", "import", "package", "friend", "goto", "break", "continue", "export", "from", "throw", "delete", "use", "include", "require", "namespace", "typedef", "pub", "else", "case", "default", "module", "@"];
        // keyword declarations: var/let/const/val/static
        let kw = ["var", "let", "const", "val", "static", "readonly", "final", "lateinit", "private", "public", "protected", "internal", "global", "local"];
        let mut i = s;
        if matches!(lang, "javascript" | "typescript") && first == "export" {
            i += 1;
            if self.is(i, "default") {
                return out;
            }
        }
        if matches!(lang, "rust") && self.t(i) == "pub" {
            i += 1;
            if self.is(i, "(") && self.pair[i] != usize::MAX {
                i = self.pair[i] + 1;
            }
        }
        if i < e && skip_words.contains(&self.t(i)) {
            return out;
        }
        let has_kw = i < e && kw.contains(&self.t(i));
        let keyword_lang = matches!(lang, "javascript" | "typescript" | "kotlin" | "swift" | "scala" | "go" | "rust" | "php" | "groovy" | "dart");
        // split at top-level commas (before any `=` of that declarator)
        let mut seg_start = i;
        let mut j = i;
        let mut segs: Vec<(usize, usize)> = Vec::new();
        while j < e {
            let w = self.t(j);
            if matches!(w, "(" | "[" | "{") && self.pair[j] != usize::MAX && self.pair[j] < e {
                j = self.pair[j] + 1;
                continue;
            }
            if w == "<" && j > s && self.ident(j - 1) && lang != "javascript" {
                let k = self.skip_angles(j, e);
                if k < e {
                    j = k;
                    continue;
                }
            }
            if w == "," {
                segs.push((seg_start, j));
                seg_start = j + 1;
            }
            j += 1;
        }
        segs.push((seg_start, e));
        for (k, &(a, b)) in segs.iter().enumerate() {
            // up to `=` or `:` (a type annotation / bit field)
            let mut end = b;
            for x in a..b {
                let w = self.t(x);
                if w == "=" || (w == ":" && (keyword_lang || k > 0 || lang == "c" || lang == "cpp")) || w == ":=" {
                    end = x;
                    break;
                }
            }
            // strip [N] array sizes
            while end > a && self.t(end - 1) == "]" && self.pair[end - 1] != usize::MAX {
                end = self.pair[end - 1];
            }
            if end <= a {
                continue;
            }
            let name = end - 1;
            if !self.ident(name) || CONTROL.contains(&self.t(name)) || kw.contains(&self.t(name)) {
                continue;
            }
            // the first declarator needs a type or a keyword in front of the name
            if k == 0 {
                let tokens_before = name - a;
                if keyword_lang {
                    if !(has_kw || (lang == "go" && tokens_before >= 1) || tokens_before >= 1 && matches!(lang, "dart" | "groovy")) {
                        // TypeScript class fields `x: number;` and `x = 1;` in classes
                        if !(matches!(lang, "typescript" | "javascript" | "kotlin" | "swift" | "dart" | "rust" | "scala") && tokens_before == 0 && b > end) {
                            continue;
                        }
                    }
                } else if tokens_before == 0 {
                    continue;
                }
                if self.t(a) == "(" {
                    continue;
                }
            }
            out.push(name);
        }
        out
    }

    fn signature(&self, s: usize, e: usize) -> String {
        collapse(self.src_between(s, e), 240)
    }

    fn calls_in(&self, from: usize, to: usize) -> Vec<String> {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        let mut i = from;
        while i + 1 < to {
            if self.ident(i) && self.is(i + 1, "(") {
                let w = self.t(i);
                let prev = if i > 0 { self.t(i - 1) } else { "" };
                if !CONTROL.contains(&w) && !self.fn_keyword(prev) && prev != "def" && prev != "function" && prev != "fn" && seen.insert(w) {
                    out.push(w.to_string());
                    if out.len() >= 400 {
                        break;
                    }
                }
            }
            // Rust macros: name!(…)
            if self.lang.id == "rust" && self.ident(i) && self.is(i + 1, "!") && self.is(i + 2, "(") {
                let w = self.t(i);
                if seen.insert(w) {
                    out.push(format!("{w}!"));
                }
            }
            i += 1;
        }
        out
    }

    fn set_end(&mut self, idx: usize, close: usize) {
        if let Some(t) = self.lx.toks.get(close) {
            self.syms[idx].end_line = t.line;
        }
    }

    /// The statements of a block [from, to) (file, class body, namespace …).
    fn block(&mut self, from: usize, to: usize, ctx: Ctx, parent: Option<String>, depth: u16) {
        let mut ctx = ctx;
        let mut i = from;
        let mut stmt = from;
        let mut enum_mode = ctx == Ctx::Enum;
        while i < to {
            let tk = *self.tok(i);
            let w = self.t(i);
            // preprocessor lines: #define
            if tk.kind == Kind::Pre {
                if ctx != Ctx::Function {
                    self.preproc(i, parent.as_deref(), depth);
                }
                i += 1;
                stmt = i;
                continue;
            }
            // statements end at a line break in some languages
            if self.newline_ends && tk.first && i > stmt && w != "{" && !self.continues(i - 1) && !matches!(w, "." | "?." | "?" | ":" | "=>" | "->" | "&&" | "||" | "+" | "-" | "*" | "/" | ")" | "]" | "," | "where" | "extends" | "implements" | "throws") {
                self.statement(stmt, i, ctx, parent.as_deref(), depth);
                stmt = i;
            }
            if enum_mode && w == "{" && self.pair[i] != usize::MAX && self.pair[i] < to {
                i = self.pair[i] + 1;
                continue;
            }
            // C++ access labels end the statement before them
            if i == stmt && matches!(self.lang.id, "cpp" | "objc") && matches!(w, "public" | "private" | "protected" | "signals" | "slots" | "Q_SLOTS" | "Q_SIGNALS") {
                let mut k = i + 1;
                if self.is(k, "slots") || self.is(k, "Q_SLOTS") {
                    k += 1;
                }
                if self.is(k, ":") {
                    i = k + 1;
                    stmt = i;
                    continue;
                }
            }
            if enum_mode && (w == "," || w == ";" || w == "}") {
                // C, C#, Java, TypeScript, Rust enum members
                self.enumerator(stmt, i, parent.as_deref(), depth);
                stmt = i + 1;
                if w == ";" && matches!(self.lang.id, "java") {
                    enum_mode = false;
                    ctx = Ctx::Container;
                }
                i += 1;
                continue;
            }
            if enum_mode && self.lang.id == "swift" && w == "case" {
                let mut k = i + 1;
                while k < to && !self.tok(k).first || k == i + 1 {
                    if self.ident(k) {
                        self.push(self.t(k), "enumerator", k, parent.as_deref(), depth, collapse(self.lx.line_text(self.tok(k).line), 160));
                    }
                    k += 1;
                    if k < to && self.t(k) == "(" && self.pair[k] != usize::MAX {
                        k = self.pair[k] + 1;
                    }
                    while k < to && self.t(k) != "," && !self.tok(k).first {
                        k += 1;
                    }
                    if k < to && self.t(k) == "," {
                        k += 1;
                    } else {
                        break;
                    }
                }
                i = k.max(i + 1);
                stmt = i;
                continue;
            }
            if w == ";" && tk.kind == Kind::Punct {
                self.statement(stmt, i, ctx, parent.as_deref(), depth);
                i += 1;
                stmt = i;
                continue;
            }
            if w == "(" && tk.kind == Kind::Punct && self.pair[i] != usize::MAX && self.pair[i] < to {
                // Go: var ( … ), const ( … ), type ( … )
                if self.lang.id == "go" && i == stmt + 1 && matches!(self.t(stmt), "var" | "const" | "type") {
                    self.go_group(stmt, i, parent.as_deref(), depth);
                    i = self.pair[i] + 1;
                    stmt = i;
                    continue;
                }
                i = self.pair[i] + 1;
                continue;
            }
            if w == "[" && tk.kind == Kind::Punct && self.pair[i] != usize::MAX && self.pair[i] < to {
                i = self.pair[i] + 1;
                continue;
            }
            if w == "{" && tk.kind == Kind::Punct {
                let close = if self.pair[i] != usize::MAX && self.pair[i] <= to { self.pair[i] } else { to };
                let before = self.syms.len();
                let head = stmt;
                self.brace(stmt, i, close, ctx, parent.as_deref(), depth);
                i = close + 1;
                stmt = i;
                // `typedef struct { … } Name;` names the anonymous struct; `typedef struct tag { … } Name;` adds a typedef
                if ctx != Ctx::Function && i < to && self.ident(i) && (self.is(i + 1, ";") || self.is(i + 1, ",")) && head < self.n() && self.t(head) == "typedef" {
                    let name = self.t(i).to_string();
                    match (before..self.syms.len()).find(|&k| self.syms[k].depth == depth) {
                        Some(k) if self.syms[k].name.is_empty() => {
                            for m in k + 1..self.syms.len() {
                                if self.syms[m].parent.is_none() && self.syms[m].depth > depth {
                                    self.syms[m].parent = Some(name.clone());
                                }
                            }
                            self.syms[k].name = name;
                        }
                        _ => {
                            let sig = self.signature(head, i + 1);
                            self.push(&name, "typedef", i, parent.as_deref(), depth, sig);
                        }
                    }
                    while i < to && !self.is(i, ";") {
                        i += 1;
                    }
                    i += 1;
                    stmt = i;
                }
                continue;
            }
            if ctx == Ctx::Function {
                i += 1;
                continue;
            }
            i += 1;
        }
        if stmt < to {
            if enum_mode {
                self.enumerator(stmt, to, parent.as_deref(), depth);
            } else {
                self.statement(stmt, to, ctx, parent.as_deref(), depth);
            }
        }
    }

    /// The token at `i` leaves the statement open (an operator at the end of a line).
    fn continues(&self, i: usize) -> bool {
        let w = self.t(i);
        self.tok(i).kind == Kind::Punct && matches!(w, "=" | "," | "(" | "[" | "+" | "-" | "*" | "/" | "&&" | "||" | "&" | "|" | "." | "?" | ":" | "=>" | "->" | "<" | "!" | "%" | "^" | "~" | "@")
            || matches!(w, "extends" | "implements" | "with" | "throws" | "new" | "return" | "async" | "export" | "public" | "private" | "protected" | "static" | "abstract" | "override" | "open" | "internal" | "data" | "sealed" | "suspend" | "inline" | "pub" | "unsafe" | "default")
    }

    fn enumerator(&mut self, s: usize, e: usize, parent: Option<&str>, depth: u16) {
        let mut k = s;
        while k < e && (self.is(k, "@") || self.is(k, "#") || self.is(k, "[")) {
            if self.is(k, "[") && self.pair[k] != usize::MAX {
                k = self.pair[k] + 1;
            } else {
                k += 2;
            }
        }
        if k < e && self.ident(k) && !matches!(self.t(k), "case") {
            self.push(self.t(k), "enumerator", k, parent, depth, collapse(self.src_between(k, e), 160));
        }
    }

    fn preproc(&mut self, i: usize, parent: Option<&str>, depth: u16) {
        let text = self.t(i);
        let body = text.trim_start_matches('#').trim_start();
        if let Some(rest) = body.strip_prefix("define") {
            let rest = rest.trim_start();
            let name: String = rest.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
            if !name.is_empty() {
                let col_shift = text.len() - rest.len();
                let idx = self.push(&name, "macro", i, parent, depth, collapse(text, 240));
                self.syms[idx].col += col_shift as u32;
                self.syms[idx].end_line = self.tok(i).line + text.matches('\n').count() as u32;
            }
        }
    }

    fn go_group(&mut self, kw: usize, open: usize, parent: Option<&str>, depth: u16) {
        let kind = match self.t(kw) {
            "const" => "constant",
            "type" => "typedef",
            _ => "variable",
        };
        let close = self.pair[open];
        let mut k = open + 1;
        while k < close {
            if self.tok(k).first && self.ident(k) {
                let mut kind = kind;
                if kind == "typedef" {
                    if self.is(k + 1, "struct") {
                        kind = "struct";
                    } else if self.is(k + 1, "interface") {
                        kind = "interface";
                    }
                }
                let line = self.tok(k).line;
                self.push(self.t(k), kind, k, parent, depth, collapse(self.lx.line_text(line), 160));
            }
            if matches!(self.t(k), "(" | "{" | "[") && self.pair[k] != usize::MAX && self.pair[k] < close {
                k = self.pair[k];
            }
            k += 1;
        }
    }

    /// A statement [s, e) that ended with `;` (or a line break): prototypes, variables, typedefs, forward declarations.
    fn statement(&mut self, s: usize, e: usize, ctx: Ctx, parent: Option<&str>, depth: u16) {
        if s >= e || ctx == Ctx::Function {
            return;
        }
        let lang = self.lang.id;
        let mut s = s;
        // attributes: #[derive(..)] (Rust), [Attr] (C#), @Annotation (Java)
        loop {
            if self.is(s, "#") && self.is(s + 1, "[") && self.pair[s + 1] != usize::MAX {
                s = self.pair[s + 1] + 1;
            } else if self.is(s, "#") && self.is(s + 1, "!") && self.is(s + 2, "[") && self.pair[s + 2] != usize::MAX {
                s = self.pair[s + 2] + 1;
            } else if lang == "csharp" && self.is(s, "[") && self.pair[s] != usize::MAX && self.pair[s] < e {
                s = self.pair[s] + 1;
            } else {
                break;
            }
            if s >= e {
                return;
            }
        }
        let first = self.t(s);
        let sig = self.signature(s, e);
        // typedef … Name;  (also typedef int (*Fn)(int);)
        if first == "typedef" {
            let mut name = None;
            for k in s..e {
                if self.is(k, "(") && self.is(k + 1, "*") && self.ident(k + 2) {
                    name = Some(k + 2);
                    break;
                }
            }
            let name = name.or_else(|| (s..e).rev().find(|&k| self.ident(k) && !matches!(self.t(k), "const")));
            if let Some(k) = name {
                self.push(self.t(k), "typedef", k, parent, depth, sig);
            }
            return;
        }
        // using X = …; (C++, C#) · type X = … (TypeScript, Rust, Kotlin, Swift typealias, Scala)
        if (first == "using" && self.ident(s + 1) && self.is(s + 2, "=")) || ((first == "type" || first == "typealias") && self.ident(s + 1) && matches!(lang, "typescript" | "rust" | "kotlin" | "swift" | "scala" | "go")) {
            let kind = if lang == "go" { if self.is(s + 2, "struct") { "struct" } else if self.is(s + 2, "interface") { "interface" } else { "typedef" } } else { "typedef" };
            self.push(self.t(s + 1), kind, s + 1, parent, depth, sig);
            return;
        }
        if matches!(lang, "typescript" | "javascript") && first == "export" && matches!(self.t(s + 1), "type") && self.ident(s + 2) {
            self.push(self.t(s + 2), "typedef", s + 2, parent, depth, sig);
            return;
        }
        // Rust: mod x; struct X; struct X(u32); const X: T = …; static X; macro_rules! (handled at `{`)
        if lang == "rust" {
            let mut k = s;
            if self.is(k, "pub") {
                k += 1;
                if self.is(k, "(") && self.pair[k] != usize::MAX {
                    k = self.pair[k] + 1;
                }
            }
            match self.t(k) {
                "mod" if self.ident(k + 1) => {
                    self.push(self.t(k + 1), "module", k + 1, parent, depth, sig);
                    return;
                }
                "struct" | "union" if self.ident(k + 1) => {
                    self.push(self.t(k + 1), "struct", k + 1, parent, depth, sig);
                    return;
                }
                "const" | "static" if self.ident(k + 1) || self.is(k + 1, "mut") => {
                    let at = if self.is(k + 1, "mut") { k + 2 } else { k + 1 };
                    self.push(self.t(at), if self.t(k) == "const" { "constant" } else { "variable" }, at, parent, depth, sig);
                    return;
                }
                "fn" if self.ident(k + 1) => {
                    // a trait method without a body
                    self.push(self.t(k + 1), "prototype", k + 1, parent, depth, sig);
                    return;
                }
                "use" | "extern" | "impl" => return,
                _ => {}
            }
        }
        // keyword functions without a body: TypeScript overloads, Kotlin abstract funs
        if let Some(k) = (s..e.min(s + 6)).find(|&k| self.fn_keyword(self.t(k))) {
            if self.ident(k + 1) {
                self.push(self.t(k + 1), "prototype", k + 1, parent, depth, sig);
                return;
            }
        }
        // container keywords in a statement: forward declarations (C) or bodiless types (Rust unit structs …)
        if self.statement_has_container(s, e) && matches!(lang, "c" | "cpp" | "objc" | "csharp" | "java") {
            return;
        }
        // Kotlin/Scala classes without a body: class Foo(val x: Int)
        if matches!(lang, "kotlin" | "scala" | "swift" | "dart" | "typescript" | "javascript" | "php" | "groovy") {
            if let Some((kind, name_at)) = self.container_head(s, e) {
                let idx = self.push(self.t(name_at), kind, name_at, parent, depth, sig);
                self.syms[idx].bases = self.bases_of(name_at + 1, e);
                return;
            }
        }
        // PHP: namespace X; ·  package x (Go, Java, Kotlin, Scala)
        if first == "namespace" && lang == "php" {
            let name = self.src_between(s + 1, e).trim().to_string();
            if !name.is_empty() {
                self.push(&name, "namespace", s + 1, parent, depth, sig);
            }
            return;
        }
        if first == "package" && matches!(lang, "go" | "java" | "kotlin" | "scala" | "groovy" | "dart") {
            let name: String = self.src_between(s + 1, e).split_whitespace().collect();
            if !name.is_empty() {
                self.push(&name, "package", s + 1, parent, depth, sig);
            }
            return;
        }
        // C#: public decimal Total => items.Sum();
        if ctx == Ctx::Container {
            if let Some(arrow) = (s..e).find(|&k| self.is(k, "=>")) {
                if arrow > s + 1 && self.ident(arrow - 1) && !(s..arrow).any(|k| self.is(k, "(") || self.is(k, "=")) {
                    self.push(self.t(arrow - 1), "property", arrow - 1, parent, depth, sig);
                    return;
                }
            }
        }
        // prototypes: int f(int);  virtual void g() = 0;  abstract void h();  public X(int a);
        let container = parent.map(|p| p.rsplit("::").next().unwrap_or(p).rsplit('.').next().unwrap_or(p));
        if let Some((paren, name_start)) = self.function_paren(s, e, ctx, container) {
            if !matches!(lang, "javascript" | "go") {
                let (name, par) = self.qualified(name_start, paren);
                let expr_body = (paren..e).any(|k| self.t(k) == "=>");
                let kind = if expr_body { if ctx == Ctx::Container || par.is_some() { "method" } else { "function" } } else { "prototype" };
                let p = par.as_deref().or(parent);
                let idx = self.push(&name, kind, paren - 1, p, depth, sig);
                if expr_body {
                    self.syms[idx].end_line = self.tok(e - 1).line;
                    let calls = self.calls_in(paren, e);
                    self.syms[idx].calls = calls;
                }
                return;
            }
        }
        // JavaScript/TypeScript: const f = () => …;  (one line)
        if matches!(lang, "javascript" | "typescript") {
            if let Some(eq) = (s..e).find(|&k| self.is(k, "=")) {
                if eq > s && self.ident(eq - 1) && ((eq + 1..e).any(|k| self.is(k, "=>")) || self.is(eq + 1, "function") || (self.is(eq + 1, "async") && self.is(eq + 2, "function"))) {
                    let kind = if ctx == Ctx::Container { "method" } else { "function" };
                    let idx = self.push(self.t(eq - 1), kind, eq - 1, parent, depth, sig);
                    self.syms[idx].end_line = self.tok(e - 1).line;
                    let calls = self.calls_in(eq, e);
                    self.syms[idx].calls = calls;
                    return;
                }
            }
        }
        // variables, fields, constants
        let names = self.declarators(s, e);
        let is_const = (s..e).any(|k| matches!(self.t(k), "const" | "constexpr" | "final" | "readonly" | "val" | "let" | "define") && !(lang == "javascript" || lang == "typescript") || (self.t(k) == "const" && matches!(lang, "javascript" | "typescript")));
        for k in names {
            let name = self.t(k);
            let kind = if ctx == Ctx::Container {
                if lang == "csharp" && (s..e).any(|x| self.t(x) == "const") { "constant" } else { "field" }
            } else if is_const && (is_upper_macro(name) || !matches!(lang, "javascript" | "typescript" | "kotlin" | "swift" | "scala")) && !(matches!(lang, "c" | "cpp" | "objc") && (s..e).any(|x| self.t(x) == "*")) {
                "constant"
            } else {
                "variable"
            };
            self.push(name, kind, k, parent, depth, sig.clone());
        }
    }

    fn statement_has_container(&self, s: usize, e: usize) -> bool {
        let mut k = s;
        while k < e {
            if self.is(k, "template") && self.is(k + 1, "<") {
                k = self.skip_angles(k + 1, e);
                continue;
            }
            if self.ident(k) && self.container_kind(self.t(k)).is_some() {
                return true;
            }
            if self.is(k, "(") || self.is(k, "=") {
                return false;
            }
            k += 1;
        }
        false
    }

    /// `class Name …` in [s, e): the container's kind and the name token.
    fn container_head(&self, s: usize, e: usize) -> Option<(&'static str, usize)> {
        let lang = self.lang.id;
        let mut k = s;
        while k < e {
            if self.is(k, "template") && self.is(k + 1, "<") {
                k = self.skip_angles(k + 1, e);
                continue;
            }
            if self.is(k, "[") && self.pair[k] != usize::MAX && self.pair[k] < e && (lang == "csharp" || self.is(k + 1, "[")) {
                k = self.pair[k] + 1;
                continue;
            }
            if self.is(k, "@") && self.ident(k + 1) && lang != "objc" {
                k += 2;
                if self.is(k, "(") && self.pair[k] != usize::MAX {
                    k = self.pair[k] + 1;
                }
                continue;
            }
            if self.is(k, "#") && self.is(k + 1, "[") && self.pair[k + 1] != usize::MAX {
                k = self.pair[k + 1] + 1;
                continue;
            }
            let w = self.t(k);
            if w == "(" || w == "=" && lang != "rust" {
                return None;
            }
            if let Some(mut kind) = self.container_kind(w) {
                // enum class / enum struct (C++), data class, sealed class …
                let mut n = k + 1;
                if kind == "enum" && matches!(self.t(n), "class" | "struct") {
                    n += 1;
                }
                if kind == "class" && k > s && self.t(k - 1) == "enum" {
                    kind = "enum";
                }
                if kind == "impl" {
                    return Some(("impl", n));
                }
                // the name: the last identifier before `:` `{` `<` `(` `extends` …
                let mut name = None;
                while n < e {
                    let x = self.t(n);
                    if matches!(x, ":" | "{" | "<" | "(" | "extends" | "implements" | "where" | "with" | ";" | "=" | "final" | "sealed") {
                        break;
                    }
                    if self.ident(n) {
                        if name.is_none() || kind != "namespace" {
                            name = Some(n);
                        }
                    } else if self.tok(n).kind == Kind::Str && kind == "namespace" {
                        name = Some(n);
                        break;
                    }
                    if matches!(x, "." | "::") && kind != "namespace" && kind != "extension" {
                        // A.B nested names stay whole for namespaces
                    }
                    n += 1;
                }
                return name.map(|nm| (kind, nm));
            }
            k += 1;
        }
        None
    }

    fn bases_of(&self, from: usize, to: usize) -> Vec<String> {
        let mut k = from;
        // skip generic parameters and Kotlin primary constructors
        while k < to && !matches!(self.t(k), ":" | "extends" | "implements" | "with" | "<" | "(" | "{") {
            k += 1;
        }
        loop {
            if k < to && self.is(k, "<") {
                k = self.skip_angles(k, to);
                continue;
            }
            if k < to && self.is(k, "(") && self.pair[k] != usize::MAX && !matches!(self.lang.id, "python") {
                k = self.pair[k] + 1;
                continue;
            }
            break;
        }
        if k < to && matches!(self.t(k), ":" | "extends" | "implements" | "with") {
            return self.bases(k + 1, to);
        }
        Vec::new()
    }

    /// `A::B::name` from tokens [start, paren): (name, Some("A::B")).
    fn qualified(&self, start: usize, paren: usize) -> (String, Option<String>) {
        let full: String = (start..paren).map(|k| self.t(k)).collect::<Vec<_>>().concat();
        let full = full.trim().to_string();
        // template arguments are not part of the qualifier: app::Stack<T>::pop → app::Stack
        let full = if full.contains('<') && !full.contains("operator") {
            let mut out = String::new();
            let mut d = 0;
            for c in full.chars() {
                match c {
                    '<' => d += 1,
                    '>' => d -= 1,
                    _ if d == 0 => out.push(c),
                    _ => {}
                }
            }
            out
        } else {
            full
        };
        if let Some(op) = full.find("operator") {
            let (q, name) = full.split_at(op);
            let q = q.trim_end_matches("::");
            return (name.to_string(), (!q.is_empty()).then(|| q.to_string()));
        }
        match full.rfind("::") {
            Some(p) => (full[p + 2..].to_string(), Some(full[..p].to_string())),
            None => (full, None),
        }
    }

    /// A `{` at `open` after the statement [s, open): a container, a function body, a property, an initializer.
    fn brace(&mut self, s: usize, open: usize, close: usize, ctx: Ctx, parent: Option<&str>, depth: u16) {
        let lang = self.lang.id;
        let sig = self.signature(s, open);
        if ctx == Ctx::Function {
            // nested named functions and classes (JavaScript, TypeScript, Rust, Go, Kotlin, Swift, Scala)
            if matches!(lang, "javascript" | "typescript" | "rust" | "kotlin" | "swift" | "scala" | "groovy" | "dart" | "php") {
                if let Some(k) = (s..open).find(|&k| self.fn_keyword(self.t(k)) && self.ident(k + 1)) {
                    let idx = self.push(self.t(k + 1), "function", k + 1, parent, depth, sig);
                    self.set_end(idx, close);
                    let name = self.t(k + 1).to_string();
                    self.function_body(idx, open, close, &name, depth);
                    return;
                }
                if let Some((kind, name_at)) = self.container_head(s, open) {
                    if lang != "rust" || kind != "impl" {
                        let name = self.t(name_at).to_string();
                        let idx = self.push(&name, kind, name_at, parent, depth, sig);
                        self.set_end(idx, close);
                        self.block(open + 1, close, Ctx::Container, Some(name), depth + 1);
                        return;
                    }
                }
            }
            self.block(open + 1, close, Ctx::Function, parent.map(str::to_string), depth);
            return;
        }
        if s >= open {
            // a bare block: Java/C# static initializers, C scopes — not part of the outline
            return;
        }
        let first = self.t(s);
        // extern "C" { … } — the declarations inside belong to this scope
        if first == "extern" && (open == s + 2 && self.tok(s + 1).kind == Kind::Str) {
            self.block(open + 1, close, ctx, parent.map(str::to_string), depth);
            return;
        }
        // Rust macro_rules! name { … }
        if lang == "rust" && first == "macro_rules" && self.is(s + 1, "!") && self.ident(s + 2) {
            let idx = self.push(self.t(s + 2), "macro", s + 2, parent, depth, sig);
            self.set_end(idx, close);
            return;
        }
        // Go: func (r *T) Name(…) … {   and   type Name struct {
        if lang == "go" {
            if first == "func" {
                let mut k = s + 1;
                let mut recv = None;
                if self.is(k, "(") && self.pair[k] != usize::MAX {
                    let c = self.pair[k];
                    recv = (k + 1..c).rev().find(|&x| self.ident(x)).map(|x| self.t(x).to_string());
                    k = c + 1;
                }
                if self.ident(k) {
                    let kind = if recv.is_some() { "method" } else { "function" };
                    let idx = self.push(self.t(k), kind, k, recv.as_deref().or(parent), depth, sig);
                    self.set_end(idx, close);
                    let name = self.t(k).to_string();
                    self.function_body(idx, open, close, &name, depth);
                }
                return;
            }
            if first == "type" && self.ident(s + 1) {
                let kind = match self.t(s + 2) {
                    "struct" => "struct",
                    "interface" => "interface",
                    _ => "typedef",
                };
                let name = self.t(s + 1).to_string();
                let idx = self.push(&name, kind, s + 1, parent, depth, sig);
                self.set_end(idx, close);
                self.go_members(open, close, &name, depth + 1);
                return;
            }
        }
        // keyword functions: fn, function, fun, func, def
        if let Some(k) = (s..open).find(|&k| self.fn_keyword(self.t(k))) {
            let mut n = k + 1;
            if self.is(n, "*") {
                n += 1; // function*
            }
            // Kotlin extension functions: fun String.ext()
            let mut ext_parent = None;
            if lang == "kotlin" {
                if self.is(n, "<") {
                    n = self.skip_angles(n, open);
                }
                while self.ident(n) && self.is(n + 1, ".") && self.ident(n + 2) {
                    ext_parent = Some(self.t(n).to_string());
                    n += 2;
                }
            }
            if self.ident(n) || (lang == "swift" && matches!(self.t(k), "init" | "deinit")) {
                let name = self.t(n).to_string();
                let kind = if ctx == Ctx::Container || ext_parent.is_some() { "method" } else { "function" };
                let idx = self.push(&name, kind, n, ext_parent.as_deref().or(parent), depth, sig);
                self.set_end(idx, close);
                self.function_body(idx, open, close, &name, depth);
                return;
            }
        }
        // Swift initializers: init(…) { }
        if lang == "swift" && ctx == Ctx::Container && (s..open).any(|k| matches!(self.t(k), "init" | "deinit")) {
            let k = (s..open).find(|&k| matches!(self.t(k), "init" | "deinit")).unwrap();
            let idx = self.push(self.t(k), "method", k, parent, depth, sig);
            self.set_end(idx, close);
            let name = self.t(k).to_string();
            self.function_body(idx, open, close, &name, depth);
            return;
        }
        // containers
        if let Some((kind, name_at)) = self.container_head(s, open) {
            let (name, bases) = if kind == "impl" {
                self.rust_impl(name_at, open)
            } else {
                let name = if self.tok(name_at).kind == Kind::Str {
                    self.t(name_at).trim_matches(['"', '\'']).to_string()
                } else if kind == "namespace" {
                    self.src_between(name_at, open).split_whitespace().collect::<String>()
                } else {
                    self.t(name_at).to_string()
                };
                (name, self.bases_of(name_at + 1, open))
            };
            let full_parent = parent.map(str::to_string);
            let idx = self.push(&name, kind, name_at, full_parent.as_deref(), depth, sig);
            self.syms[idx].bases = bases;
            self.set_end(idx, close);
            let inner = if kind == "enum" { Ctx::Enum } else if matches!(kind, "namespace" | "module") { Ctx::File } else { Ctx::Container };
            let inner_parent = match &full_parent {
                Some(p) if kind == "namespace" => format!("{p}::{name}"),
                _ => name.clone(),
            };
            // Rust enums with data: variants are the enumerators
            self.block(open + 1, close, inner, Some(inner_parent), depth + 1);
            return;
        }
        // C++ anonymous namespaces and C anonymous structs: `struct {` / `namespace {`
        if (first == "struct" || first == "union" || first == "enum") && open == s + 1 || (first == "typedef" && (s + 1..open).any(|k| matches!(self.t(k), "struct" | "union" | "enum"))) && !(s + 1..open).any(|k| self.ident(k) && !matches!(self.t(k), "struct" | "union" | "enum")) {
            let kind = if (s..open).any(|k| self.t(k) == "enum") { "enum" } else if (s..open).any(|k| self.t(k) == "union") { "union" } else { "struct" };
            // named later: `} Name;`
            let idx = self.push("", kind, s, parent, depth, sig);
            self.set_end(idx, close);
            let inner = if kind == "enum" { Ctx::Enum } else { Ctx::Container };
            self.block(open + 1, close, inner, None, depth + 1);
            return;
        }
        if first == "namespace" && open == s + 1 {
            self.block(open + 1, close, ctx, parent.map(str::to_string), depth);
            return;
        }
        // function definitions
        let container = parent.map(|p| p.rsplit("::").next().unwrap_or(p).rsplit('.').next().unwrap_or(p));
        if !matches!(lang, "go" | "rust") {
            if let Some((paren, name_start)) = self.function_paren(s, open, ctx, container) {
                let (name, qual) = self.qualified(name_start, paren);
                let kind = if ctx == Ctx::Container || qual.is_some() { "method" } else { "function" };
                let p = qual.as_deref().or(parent);
                let idx = self.push(&name, kind, paren - 1, p, depth, sig);
                self.set_end(idx, close);
                self.function_body(idx, open, close, &name, depth);
                return;
            }
        }
        // JavaScript/TypeScript: name = (…) => {   ·   name = function (…) {   ·   name: function (…) {
        if matches!(lang, "javascript" | "typescript" | "dart") {
            if let Some(eq) = (s..open).find(|&k| self.is(k, "=") || self.is(k, ":")) {
                let arrow = (eq..open).any(|k| self.is(k, "=>")) || self.is(eq + 1, "function") || (self.is(eq + 1, "async") && (self.is(eq + 2, "function") || self.is(eq + 2, "(")));
                if eq > s && self.ident(eq - 1) && arrow && (self.t(eq) == "=" || ctx == Ctx::Container) {
                    let kind = if ctx == Ctx::Container { "method" } else { "function" };
                    let name = self.t(eq - 1).to_string();
                    let idx = self.push(&name, kind, eq - 1, parent, depth, sig);
                    self.set_end(idx, close);
                    self.function_body(idx, open, close, &name, depth);
                    return;
                }
                if eq > s && self.ident(eq - 1) && self.t(eq) == "=" && ctx == Ctx::File {
                    // const config = { … }
                    let kw = matches!(self.t(s), "const" | "let" | "var" | "export");
                    if kw {
                        let k = eq - 1;
                        let kind = if self.t(s) == "const" || (self.t(s) == "export" && self.t(s + 1) == "const") { "constant" } else { "variable" };
                        let idx = self.push(self.t(k), kind, k, parent, depth, sig);
                        self.set_end(idx, close);
                    }
                    return;
                }
            }
        }
        // C# properties: public int Count { get; set; }   ·   Swift/Kotlin computed properties
        if ctx == Ctx::Container && open >= s + 2 && self.ident(open - 1) && !(s..open).any(|k| matches!(self.t(k), "(" | "=")) {
            let idx = self.push(self.t(open - 1), "property", open - 1, parent, depth, sig);
            self.set_end(idx, close);
            return;
        }
        if ctx == Ctx::Container && lang == "csharp" && self.is(open - 1, "]") && (s..open).any(|k| self.t(k) == "this") {
            let k = (s..open).find(|&k| self.t(k) == "this").unwrap();
            let idx = self.push("this[]", "property", k, parent, depth, sig);
            self.set_end(idx, close);
            return;
        }
        // variables initialised with braces: int a[] = { … };  static const struct x y = { … };
        if (s..open).any(|k| self.is(k, "=")) && ctx != Ctx::Function {
            let eq = (s..open).find(|&k| self.is(k, "=")).unwrap();
            for k in self.declarators(s, eq) {
                let kind = if ctx == Ctx::Container { "field" } else if (s..eq).any(|x| matches!(self.t(x), "const" | "constexpr")) { "constant" } else { "variable" };
                let idx = self.push(self.t(k), kind, k, parent, depth, sig.clone());
                self.set_end(idx, close);
            }
        }
    }

    fn rust_impl(&self, mut k: usize, open: usize) -> (String, Vec<String>) {
        if self.is(k, "<") {
            k = self.skip_angles(k, open);
        }
        let mut parts: Vec<String> = vec![String::new()];
        while k < open {
            let w = self.t(k);
            if w == "<" {
                k = self.skip_angles(k, open);
                continue;
            }
            if w == "for" {
                parts.push(String::new());
            } else if w == "where" {
                break;
            } else if self.ident(k) || w == "::" || w == "&" {
                parts.last_mut().unwrap().push_str(w);
            }
            k += 1;
        }
        let tail = |s: &str| s.rsplit("::").next().unwrap_or(s).trim_start_matches('&').to_string();
        if parts.len() >= 2 {
            (tail(&parts[1]), vec![tail(&parts[0])])
        } else {
            (tail(&parts[0]), vec![])
        }
    }

    fn go_members(&mut self, open: usize, close: usize, parent: &str, depth: u16) {
        let mut k = open + 1;
        while k < close {
            if self.tok(k).first && self.ident(k) {
                let line = self.tok(k).line;
                let kind = if self.is(k + 1, "(") { "method" } else { "field" };
                // embedded types (a single identifier on the line) are bases
                let single = self.lx.toks.get(k + 1).is_none_or(|t| t.line != line);
                if single {
                    if let Some(sym) = self.syms.iter_mut().rev().find(|s| s.name == parent) {
                        sym.bases.push(self.lx.text(&self.lx.toks[k]).to_string());
                    }
                } else {
                    self.push(self.t(k), kind, k, Some(parent), depth, collapse(self.lx.line_text(line), 160));
                }
            }
            if matches!(self.t(k), "(" | "{" | "[") && self.pair[k] != usize::MAX && self.pair[k] < close {
                k = self.pair[k];
            }
            k += 1;
        }
    }

    fn function_body(&mut self, idx: usize, open: usize, close: usize, name: &str, depth: u16) {
        let calls = self.calls_in(open + 1, close);
        self.syms[idx].calls = calls;
        // nested definitions (JavaScript closures, Rust inner fns, local classes in Kotlin …)
        if matches!(self.lang.id, "javascript" | "typescript" | "rust" | "kotlin" | "swift" | "scala" | "groovy" | "dart" | "php") {
            self.block(open + 1, close, Ctx::Function, Some(name.to_string()), depth + 1);
        }
    }
}

// ───────── Python

fn parse_indent(p: &mut P) {
    let n = p.n();
    // (indent, symbol, is_class, body indent)
    let mut stack: Vec<(u16, usize, bool, Option<u16>)> = Vec::new();
    let mut last_line = 1;
    let mut i = 0;
    while i < n {
        let tk = *p.tok(i);
        if tk.first {
            while let Some(&(ind, sym, _, _)) = stack.last() {
                if tk.indent <= ind {
                    p.syms[sym].end_line = last_line;
                    stack.pop();
                } else {
                    break;
                }
            }
            if let Some(top) = stack.last_mut() {
                if top.3.is_none() {
                    top.3 = Some(tk.indent);
                }
            }
            let mut k = i;
            if p.is(k, "async") && p.is(k + 1, "def") {
                k += 1;
            }
            let w = p.t(k);
            if (w == "def" || w == "class") && p.ident(k + 1) {
                let is_class = w == "class";
                let in_class = stack.last().is_some_and(|t| t.2);
                let kind = if is_class { "class" } else if in_class { "method" } else { "function" };
                let parent = stack.last().map(|t| p.syms[t.1].name.clone());
                let line = tk.line;
                let sig = collapse(p.lx.line_text(line).trim().trim_end_matches(':'), 240);
                let idx = p.push(p.t(k + 1), kind, k + 1, parent.as_deref(), stack.len() as u16, sig);
                if is_class && p.is(k + 2, "(") && p.pair[k + 2] != usize::MAX {
                    let close = p.pair[k + 2];
                    let mut bases = Vec::new();
                    let mut cur = String::new();
                    for x in k + 3..close {
                        let s = p.t(x);
                        if s == "," {
                            bases.push(std::mem::take(&mut cur));
                        } else if s == "=" {
                            cur.clear(); // metaclass=…
                            cur.push('\u{0}');
                        } else if !cur.starts_with('\u{0}') && (p.ident(x) || s == ".") {
                            cur.push_str(s);
                        }
                    }
                    bases.push(cur);
                    p.syms[idx].bases = bases.into_iter().filter(|b| !b.is_empty() && !b.starts_with('\u{0}') && b != "object").collect();
                }
                stack.push((tk.indent, idx, is_class, None));
            } else if p.ident(k) && p.is(k + 1, "=") && !p.is(k + 2, "=") {
                let top = stack.last().copied();
                match top {
                    None => {
                        let name = p.t(k);
                        let kind = if is_upper_macro(name) { "constant" } else { "variable" };
                        let line = tk.line;
                        p.push(name, kind, k, None, 0, collapse(p.lx.line_text(line), 160));
                    }
                    Some((_, sym, true, body)) if body == Some(tk.indent) => {
                        let parent = p.syms[sym].name.clone();
                        let line = tk.line;
                        p.push(p.t(k), "field", k, Some(&parent), stack.len() as u16, collapse(p.lx.line_text(line), 160));
                    }
                    _ => {}
                }
            } else if p.ident(k) && p.is(k + 1, ":") && !p.is(k + 2, "=") {
                // annotated class fields: name: int = 0
                if let Some(&(_, sym, true, body)) = stack.last() {
                    if body == Some(tk.indent) {
                        let parent = p.syms[sym].name.clone();
                        let line = tk.line;
                        p.push(p.t(k), "field", k, Some(&parent), stack.len() as u16, collapse(p.lx.line_text(line), 160));
                    }
                }
            }
        }
        // calls inside the innermost function
        if p.ident(i) && p.is(i + 1, "(") {
            let w = p.t(i);
            let prev = if i > 0 { p.t(i - 1) } else { "" };
            if prev != "def" && prev != "class" && !CONTROL.contains(&w) {
                if let Some(&(_, sym, false, _)) = stack.iter().rev().find(|t| !t.2) {
                    if !p.syms[sym].calls.iter().any(|c| c == w) && p.syms[sym].calls.len() < 400 {
                        p.syms[sym].calls.push(w.to_string());
                    }
                }
            }
        }
        last_line = tk.line;
        i += 1;
    }
    for (_, sym, _, _) in stack {
        p.syms[sym].end_line = last_line;
    }
}

// ───────── keyword languages: def … end, Sub … End Sub, procedure …

fn statement_start(p: &P, i: usize) -> bool {
    p.tok(i).first || (i > 0 && matches!(p.t(i - 1), ";" | "=" | "(" | ","))
}

fn parse_keyword(p: &mut P) {
    let id = p.lang.id;
    let n = p.n();
    let end_counting = matches!(id, "ruby" | "lua" | "julia" | "elixir");
    // (symbol or usize::MAX for a plain block, VB block word)
    let mut stack: Vec<(usize, String)> = Vec::new();
    let mut implementation = false;
    let parent_of = |stack: &Vec<(usize, String)>, syms: &Vec<Symbol>| stack.iter().rev().find(|(s, _)| *s != usize::MAX).map(|(s, _)| syms[*s].name.clone());
    let mut i = 0;
    while i < n {
        let tk = *p.tok(i);
        let w = p.t(i);
        let line = tk.line;
        let lx = p.lx;
        let sig = || collapse(lx.line_text(line).trim(), 240);
        let depth = stack.iter().filter(|(s, _)| *s != usize::MAX).count() as u16;
        let mut handled_opener = false;
        match id {
            "ruby" | "julia" | "elixir" | "lua" => {
                let starts = statement_start(p, i);
                let sym_kw = match (id, w) {
                    ("ruby", "def") | ("julia", "function") | ("julia", "macro") | ("elixir", "def") | ("elixir", "defp") | ("elixir", "defmacro") | ("elixir", "defmacrop") | ("lua", "function") => Some(if w == "macro" || w.starts_with("defmacro") { "macro" } else { "function" }),
                    ("ruby", "class") | ("julia", "struct") | ("elixir", "defprotocol") => Some("class"),
                    ("ruby", "module") | ("julia", "module") | ("elixir", "defmodule") | ("elixir", "defimpl") => Some("module"),
                    _ => None,
                };
                if let Some(kind) = sym_kw.filter(|_| starts || (id == "lua" && w == "function") || (id == "julia" && w == "struct" && i > 0 && p.t(i - 1) == "mutable")) {
                    // the name: Ruby `def self.x`, `def x=`, Lua `function a.b:c`, Elixir `defmodule A.B do`
                    let mut k = i + 1;
                    let mut name = String::new();
                    let mut qual = String::new();
                    if id == "ruby" && p.is(k, "<") && p.is(k + 1, "<") {
                        // class << self
                        stack.push((usize::MAX, "class".into()));
                        i += 1;
                        continue;
                    }
                    while k < n && p.tok(k).line == line {
                        let x = p.t(k);
                        if x == "(" || x == "do" || x == "<" && id == "ruby" || x == "," || (x == "=" && id != "ruby") || x == ";" {
                            break;
                        }
                        if x == "." || x == ":" {
                            qual.push_str(&name);
                            qual.push_str(x);
                            name.clear();
                        } else {
                            name.push_str(x);
                        }
                        k += 1;
                        if id != "ruby" && !matches!(p.t(k), "." | ":") && !(name.is_empty()) {
                            break;
                        }
                    }
                    let qual = qual.trim_end_matches(['.', ':']).to_string();
                    if kind == "module" && !qual.is_empty() {
                        name = format!("{qual}.{name}");
                    }
                    let in_type = stack.iter().rev().find(|(s, _)| *s != usize::MAX).is_some_and(|(s, _)| p.syms[*s].kind == "class" || (id == "ruby" && p.syms[*s].kind == "module"));
                    let kind = if kind == "function" && (in_type || (!qual.is_empty() && qual != "self")) { "method" } else { kind };
                    let parent = if !qual.is_empty() && qual != "self" && kind != "module" { Some(qual.clone()) } else { parent_of(&stack, &p.syms) };
                    if name.is_empty() {
                        // anonymous Lua function: still a block
                        if end_counting {
                            stack.push((usize::MAX, w.into()));
                        }
                    } else {
                        let idx = p.push(&name, kind, i + 1, parent.as_deref(), depth, sig());
                        if id == "ruby" && kind == "class" && p.is(k, "<") {
                            p.syms[idx].bases = vec![p.t(k + 1).to_string()];
                        }
                        if end_counting {
                            stack.push((idx, w.into()));
                        }
                    }
                    handled_opener = true;
                    // Elixir one-liners `def x, do: 1` have no end
                    if id == "elixir" && (k..n).take_while(|&x| p.tok(x).line == line).any(|x| p.t(x) == "do" && p.is(x + 1, ":")) {
                        stack.pop();
                    }
                    // Lua: `M.f = function()` named by what is assigned
                }
                if id == "lua" && w == "function" && !handled_opener {
                    stack.push((usize::MAX, w.into()));
                    handled_opener = true;
                }
                if !handled_opener && end_counting {
                    let opener = match id {
                        "ruby" => starts && matches!(w, "if" | "unless" | "while" | "until" | "case" | "begin" | "for") || w == "do",
                        "lua" => matches!(w, "if" | "do") || w == "repeat",
                        "julia" => starts && matches!(w, "if" | "for" | "while" | "try" | "begin" | "let" | "quote" | "abstract" | "primitive") || w == "do",
                        "elixir" => w == "do" && !p.is(i + 1, ":") || w == "fn",
                        _ => false,
                    };
                    // Julia `mutable struct` and Elixir `def … do`: the do/struct counts once
                    let dup = (id == "elixir" && w == "do" && stack.last().is_some_and(|(s, _)| *s != usize::MAX && p.syms[*s].line == line)) || (id == "julia" && w == "struct" && i > 0 && p.t(i - 1) == "mutable");
                    if opener && !dup {
                        stack.push((usize::MAX, w.into()));
                    }
                    let closer = (w == "end" && p.ident(i)) || (id == "lua" && w == "until");
                    if closer {
                        if let Some((sym, _)) = stack.pop() {
                            if sym != usize::MAX {
                                p.syms[sym].end_line = line;
                            }
                        }
                    }
                }
                // Lua: `M.name = function(` and `local name = function(`
                if id == "lua" && p.is(i, "=") && p.is(i + 1, "function") && i > 0 && p.ident(i - 1) {
                    let parent = if i >= 3 && p.is(i - 2, ".") { Some(p.t(i - 3).to_string()) } else { None };
                    let idx = p.push(p.t(i - 1), if parent.is_some() { "method" } else { "function" }, i - 1, parent.as_deref(), depth, sig());
                    stack.push((idx, "function".into()));
                    i += 2;
                    continue;
                }
                // Ruby constants and calls
                if id == "ruby" && starts && p.ident(i) && is_upper_macro(w) && p.is(i + 1, "=") && !p.is(i + 2, "=") {
                    let parent = parent_of(&stack, &p.syms);
                    p.push(w, "constant", i, parent.as_deref(), depth, sig());
                }
            }
            "perl" => {
                if w == "sub" && p.ident(i + 1) {
                    let parent = stack.last().map(|(s, _)| p.syms[*s].name.clone());
                    p.push(p.t(i + 1), "function", i + 1, parent.as_deref(), 1, sig());
                } else if w == "package" && p.ident(i + 1) {
                    let mut name = String::new();
                    let mut k = i + 1;
                    while k < n && (p.ident(k) || p.t(k) == "::") && p.tok(k).line == line {
                        name.push_str(p.t(k));
                        k += 1;
                    }
                    let idx = p.push(&name, "package", i + 1, None, 0, sig());
                    stack.clear();
                    stack.push((idx, "package".into()));
                }
            }
            "r" => {
                if p.ident(i) && (p.is(i + 1, "<-") || p.is(i + 1, "=")) && p.is(i + 2, "function") && tk.first {
                    p.push(w, "function", i, None, 0, sig());
                } else if matches!(w, "setClass" | "setRefClass" | "R6Class") && p.is(i + 1, "(") && p.lx.toks.get(i + 2).is_some_and(|t| t.kind == Kind::Str) {
                    let name = p.t(i + 2).trim_matches(['"', '\'']).to_string();
                    p.push(&name, "class", i + 2, None, 0, sig());
                }
            }
            "matlab" => {
                if w == "function" && statement_start(p, i) {
                    let toks: Vec<usize> = (i + 1..n).take_while(|&k| p.tok(k).line == line).collect();
                    let eq = toks.iter().position(|&k| p.is(k, "="));
                    let name_at = match eq { Some(e) => toks.get(e + 1).copied(), None => toks.first().copied() };
                    if let Some(k) = name_at.filter(|&k| p.ident(k)) {
                        let parent = stack.last().map(|(s, _)| p.syms[*s].name.clone());
                        p.push(p.t(k), if parent.is_some() { "method" } else { "function" }, k, parent.as_deref(), stack.len() as u16, sig());
                    }
                } else if w == "classdef" {
                    let k = (i + 1..n).take_while(|&k| p.tok(k).line == line).filter(|&k| p.ident(k)).find(|&k| !p.is(k - 1, "("));
                    if let Some(k) = k {
                        let idx = p.push(p.t(k), "class", k, None, 0, sig());
                        stack.push((idx, "classdef".into()));
                    }
                }
            }
            "pascal" => {
                if p.word(i, "implementation") {
                    implementation = true;
                }
                if (p.word(i, "procedure") || p.word(i, "function") || p.word(i, "constructor") || p.word(i, "destructor")) && p.ident(i + 1) && !(i > 0 && (p.is(i - 1, "=") || p.is(i - 1, ":"))) {
                    let mut k = i + 1;
                    let mut qual = None;
                    while p.ident(k) && p.is(k + 1, ".") && p.ident(k + 2) {
                        qual = Some(p.t(k).to_string());
                        k += 2;
                    }
                    let in_type = stack.last().is_some();
                    let kind = if !implementation && in_type { "prototype" } else if qual.is_some() { "method" } else if p.word(i, "procedure") { "procedure" } else { "function" };
                    let parent = qual.or_else(|| stack.last().map(|(s, _)| p.syms[*s].name.clone()));
                    p.push(p.t(k), kind, k, parent.as_deref(), if parent.is_some() { 1 } else { 0 }, sig());
                } else if p.ident(i) && p.is(i + 1, "=") && (p.word(i + 2, "class") || p.word(i + 2, "record") || p.word(i + 2, "interface") || p.word(i + 2, "object") || (p.word(i + 2, "packed") && p.word(i + 3, "record"))) && !p.is(i + 3, ";") && !p.word(i + 3, "of") {
                    let kw = if p.word(i + 2, "packed") { "record" } else { p.t(i + 2) };
                    let kind = match kw.to_ascii_lowercase().as_str() {
                        "record" => "struct",
                        "interface" => "interface",
                        _ => "class",
                    };
                    let idx = p.push(w, kind, i, None, 0, sig());
                    if p.is(i + 3, "(") && p.pair[i + 3] != usize::MAX {
                        let c = p.pair[i + 3];
                        p.syms[idx].bases = (i + 4..c).filter(|&k| p.ident(k)).map(|k| p.t(k).to_string()).collect();
                    }
                    stack.clear();
                    stack.push((idx, "type".into()));
                } else if p.word(i, "end") && p.is(i + 1, ";") {
                    if let Some((sym, _)) = stack.last() {
                        if p.syms[*sym].end_line == 0 && !implementation {
                            let sym = *sym;
                            p.syms[sym].end_line = line;
                            stack.clear();
                        }
                    }
                } else if (p.word(i, "program") || p.word(i, "unit") || p.word(i, "library")) && tk.first && p.ident(i + 1) {
                    p.push(p.t(i + 1), "module", i + 1, None, 0, sig());
                }
            }
            "vb" => {
                if tk.first {
                    let mut k = i;
                    let mods = ["public", "private", "protected", "friend", "shared", "static", "overrides", "overridable", "overloads", "mustoverride", "notoverridable", "partial", "shadows", "readonly", "writeonly", "default", "async", "iterator", "global", "mustinherit", "notinheritable", "widening", "narrowing", "dim"];
                    while k < n && p.ident(k) && mods.contains(&p.t(k).to_ascii_lowercase().as_str()) {
                        k += 1;
                    }
                    let kw = p.t(k).to_ascii_lowercase();
                    if kw == "end" {
                        let what = p.t(k + 1).to_ascii_lowercase();
                        if let Some(pos) = stack.iter().rposition(|(_, b)| *b == what) {
                            let (sym, _) = stack[pos].clone();
                            stack.truncate(pos);
                            if sym != usize::MAX {
                                p.syms[sym].end_line = line;
                            }
                        }
                    } else {
                        let kind = match kw.as_str() {
                            "sub" | "function" => Some(if stack.iter().any(|(s, _)| *s != usize::MAX && is_type(p.syms[*s].kind)) { "method" } else { "function" }),
                            "property" => Some("property"),
                            "class" | "module" if kw == "class" => Some("class"),
                            "module" => Some("module"),
                            "structure" | "type" => Some("struct"),
                            "enum" => Some("enum"),
                            "interface" => Some("interface"),
                            "namespace" => Some("namespace"),
                            "event" => Some("field"),
                            "const" => Some("constant"),
                            "declare" => Some("prototype"),
                            "delegate" => Some("typedef"),
                            _ => None,
                        };
                        if let Some(kind) = kind {
                            let mut nk = k + 1;
                            if matches!(kw.as_str(), "property") && matches!(p.t(nk).to_ascii_lowercase().as_str(), "get" | "let" | "set") {
                                nk += 1;
                            }
                            if matches!(kw.as_str(), "declare" | "delegate") && matches!(p.t(nk).to_ascii_lowercase().as_str(), "sub" | "function" | "ptrsafe" | "ansi" | "unicode" | "auto") {
                                nk += 1;
                                if matches!(p.t(nk).to_ascii_lowercase().as_str(), "sub" | "function") {
                                    nk += 1;
                                }
                            }
                            if p.ident(nk) {
                                let parent = parent_of(&stack, &p.syms);
                                let idx = p.push(p.t(nk), kind, nk, parent.as_deref(), depth, sig());
                                // a one-line Property/Const/Declare has no End
                                let block_kw = if kw == "type" { "type".to_string() } else { kw.clone() };
                                                let has_end = matches!(kw.as_str(), "sub" | "function" | "property" | "class" | "module" | "structure" | "type" | "enum" | "interface" | "namespace");
                                if has_end {
                                    stack.push((idx, block_kw));
                                } else {
                                    p.syms[idx].end_line = line;
                                }
                                if kind == "enum" {
                                    // members: one per line until End Enum
                                    let mut m = nk + 1;
                                    while m < n && !(p.tok(m).first && p.t(m).eq_ignore_ascii_case("end")) {
                                        if p.tok(m).first && p.ident(m) {
                                            let ml = p.tok(m).line;
                                            p.push(p.t(m), "enumerator", m, Some(p.t(nk)), depth + 1, collapse(p.lx.line_text(ml).trim(), 120));
                                        }
                                        m += 1;
                                    }
                                }
                            }
                        }
                    }
                }
            }
            "fortran" => {
                if tk.first {
                    let mut k = i;
                    let prefixes = ["integer", "real", "double", "precision", "logical", "character", "complex", "pure", "elemental", "recursive", "impure", "module"];
                    let lower = |k: usize| p.t(k).to_ascii_lowercase();
                    while k < n && p.tok(k).line == line && prefixes.contains(&lower(k).as_str()) && !(lower(k) == "module" && !matches!(lower(k + 1).as_str(), "subroutine" | "function" | "procedure")) {
                        k += 1;
                        if p.is(k, "(") && p.pair[k] != usize::MAX {
                            k = p.pair[k] + 1;
                        }
                    }
                    let kw = lower(k);
                    let kind = match kw.as_str() {
                        "subroutine" => Some("procedure"),
                        "function" => Some("function"),
                        "program" | "module" | "submodule" => Some("module"),
                        "interface" => Some("interface"),
                        "type" if !p.is(k + 1, "(") => Some("struct"),
                        _ => None,
                    };
                    if let Some(kind) = kind {
                        let mut nk = k + 1;
                        while nk < n && p.tok(nk).line == line && (p.is(nk, ",") || p.is(nk, ":") || p.is(nk, "::") || (p.ident(nk) && matches!(lower(nk).as_str(), "public" | "private" | "abstract" | "extends" | "bind")) ) {
                            if p.is(nk + 1, "(") && p.pair[nk + 1] != usize::MAX {
                                nk = p.pair[nk + 1];
                            }
                            nk += 1;
                        }
                        if p.ident(nk) && p.tok(nk).line == line && lower(nk) != "procedure" {
                            p.push(p.t(nk), kind, nk, None, 0, sig());
                        }
                    }
                }
            }
            "verilog" => {
                let kind = match w {
                    "module" | "macromodule" | "program" => Some("module"),
                    "interface" => Some("interface"),
                    "package" => Some("package"),
                    "class" => Some("class"),
                    "function" => Some("function"),
                    "task" => Some("procedure"),
                    _ => None,
                };
                if let Some(kind) = kind {
                    let mut k = i + 1;
                    loop {
                        if matches!(p.t(k), "automatic" | "static" | "virtual" | "signed" | "unsigned" | "extern" | "pure" | "local" | "protected") {
                            k += 1;
                        } else if p.is(k, "[") && p.pair[k] != usize::MAX {
                            k = p.pair[k] + 1;
                        } else {
                            break;
                        }
                    }
                    // a return type: function int f
                    if p.ident(k) && p.ident(k + 1) {
                        k += 1;
                        if p.is(k, "[") && p.pair[k] != usize::MAX {
                            k = p.pair[k] + 1;
                        }
                    }
                    if p.ident(k) {
                        let in_mod = stack.last().map(|(s, _)| p.syms[*s].name.clone());
                        let is_container = matches!(kind, "module" | "interface" | "package" | "class");
                        let idx = p.push(p.t(k), kind, k, if is_container { None } else { in_mod.as_deref() }, if is_container { 0 } else { 1 }, sig());
                        if is_container {
                            stack.clear();
                            stack.push((idx, w.into()));
                        }
                    }
                }
                if matches!(w, "endmodule" | "endinterface" | "endpackage" | "endclass" | "endprogram") {
                    if let Some((sym, _)) = stack.pop() {
                        p.syms[sym].end_line = line;
                    }
                }
            }
            "vhdl" => {
                let lw = w.to_ascii_lowercase();
                let next_is = |k: usize, s: &str| p.word(k, s);
                match lw.as_str() {
                    "entity" | "package" | "component" if p.ident(i + 1) && !(i > 0 && p.word(i - 1, "end")) && !(p.word(i + 1, "work")) => {
                        let mut k = i + 1;
                        if p.word(k, "body") {
                            k += 1;
                        }
                        let kind = if lw == "package" { "package" } else if lw == "component" { "prototype" } else { "module" };
                        p.push(p.t(k), kind, k, None, 0, sig());
                    }
                    "architecture" if p.ident(i + 1) && next_is(i + 2, "of") => {
                        let parent = p.t(i + 3).to_string();
                        p.push(p.t(i + 1), "module", i + 1, Some(&parent), 1, sig());
                    }
                    "function" | "procedure" if p.ident(i + 1) && !(i > 0 && p.word(i - 1, "end")) => {
                        p.push(p.t(i + 1), if lw == "function" { "function" } else { "procedure" }, i + 1, None, 1, sig());
                    }
                    "process" if i >= 2 && p.is(i - 1, ":") && p.ident(i - 2) => {
                        p.push(p.t(i - 2), "procedure", i - 2, None, 1, sig());
                    }
                    "type" if p.ident(i + 1) && next_is(i + 2, "is") => {
                        p.push(p.t(i + 1), "typedef", i + 1, None, 1, sig());
                    }
                    _ => {}
                }
            }
            "haskell" => {
                if tk.first && tk.indent == 0 {
                    match w {
                        "data" | "newtype" | "type" | "class" | "instance" => {
                            let mut k = i + 1;
                            if p.is(k, "family") {
                                k += 1;
                            }
                            // skip a context: (Eq a) =>
                            if let Some(arrow) = (k..n).take_while(|&x| p.tok(x).line == line).find(|&x| p.is(x, "=>")) {
                                k = arrow + 1;
                            }
                            if p.ident(k) {
                                let kind = match w { "class" => "interface", "instance" => "impl", "type" => "typedef", _ => "struct" };
                                p.push(p.t(k), kind, k, None, 0, sig());
                            }
                        }
                        "module" if p.ident(i + 1) => {
                            let name: String = (i + 1..n).take_while(|&k| p.tok(k).line == line && (p.ident(k) || p.is(k, ".")) && p.t(k) != "where").map(|k| p.t(k)).collect();
                            p.push(&name, "module", i + 1, None, 0, sig());
                        }
                        "import" | "where" | "infixl" | "infixr" | "infix" | "deriving" => {}
                        _ if p.ident(i) => {
                            let name = w;
                            let sig_line = p.is(i + 1, "::");
                            let exists = p.syms.iter().any(|s| s.name == name && s.kind == "function");
                            if sig_line || !exists {
                                if let Some(s) = p.syms.iter_mut().find(|s| s.name == name && s.kind == "function") {
                                    if sig_line {
                                        s.signature = collapse(p.lx.line_text(line), 240);
                                    }
                                } else {
                                    p.push(name, "function", i, None, 0, sig());
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            "erlang" => {
                if tk.first && tk.indent == 0 {
                    if p.is(i, "-") && p.ident(i + 1) && p.is(i + 2, "(") {
                        let what = p.t(i + 1);
                        let kind = match what { "module" => Some("module"), "record" => Some("struct"), "define" => Some("macro"), "type" | "opaque" => Some("typedef"), _ => None };
                        if let Some(kind) = kind {
                            if p.ident(i + 3) {
                                p.push(p.t(i + 3), kind, i + 3, None, 0, sig());
                            }
                        }
                    } else if p.ident(i) && p.is(i + 1, "(") {
                        let last_same = p.syms.last().is_some_and(|s| s.name == w && s.kind == "function");
                        if !last_same {
                            p.push(w, "function", i, None, 0, sig());
                        }
                    }
                }
            }
            _ => {}
        }
        // calls: the innermost function on the stack, or the last function before this line (flat languages)
        if p.ident(i) && p.is(i + 1, "(") && !CONTROL.contains(&w) {
            let owner = stack.iter().rev().map(|(s, _)| *s).find(|&s| s != usize::MAX && is_callable(p.syms[s].kind)).or_else(|| {
                if end_counting || id == "vb" {
                    None
                } else {
                    p.syms.iter().rposition(|s| is_callable(s.kind) && s.line < line)
                }
            });
            if let Some(o) = owner {
                if p.syms[o].name != w && !p.syms[o].calls.iter().any(|c| c == w) && p.syms[o].calls.len() < 400 {
                    p.syms[o].calls.push(w.to_string());
                }
            }
        }
        i += 1;
    }
}

// ───────── shell, SQL, assembly

fn parse_shell(p: &mut P) {
    let id = p.lang.id;
    let n = p.n();
    let mut i = 0;
    while i < n {
        let tk = *p.tok(i);
        let line = tk.line;
        let sig = collapse(p.lx.line_text(line).trim(), 200);
        if id == "batch" {
            if tk.first && p.is(i, ":") && p.ident(i + 1) && p.tok(i + 1).line == line {
                p.push(p.t(i + 1), "label", i + 1, None, 0, sig);
            }
            i += 1;
            continue;
        }
        let w = p.t(i);
        let name_from = |p: &P, k: usize| -> (String, usize) {
            // PowerShell Verb-Noun and bash my-func: joined by '-'
            let mut name = String::new();
            let mut j = k;
            while j < n && p.tok(j).line == line && (p.ident(j) || (p.is(j, "-") && p.ident(j + 1) && p.tok(j + 1).start == p.tok(j).end)) || (j < n && p.is(j, ":") && p.ident(j + 1) && !name.is_empty() && p.tok(j).start == p.tok(j - 1).end) {
                if j > k && p.tok(j).start != p.tok(j - 1).end {
                    break;
                }
                name.push_str(p.t(j));
                j += 1;
            }
            (name, j)
        };
        if tk.first || (i > 0 && p.is(i - 1, ";")) {
            if (w.eq_ignore_ascii_case("function") || w.eq_ignore_ascii_case("filter") || w.eq_ignore_ascii_case("workflow")) && p.ident(i + 1) {
                let (name, _) = name_from(p, i + 1);
                p.push(&name, "function", i + 1, None, 0, sig);
            } else if id == "powershell" && (w.eq_ignore_ascii_case("class") || w.eq_ignore_ascii_case("enum")) && p.ident(i + 1) {
                p.push(p.t(i + 1), if w.eq_ignore_ascii_case("enum") { "enum" } else { "class" }, i + 1, None, 0, sig);
            } else if id == "shell" && p.ident(i) {
                let (name, j) = name_from(p, i);
                if p.is(j, "(") && p.is(j + 1, ")") {
                    p.push(&name, "function", i, None, 0, sig);
                } else if p.is(j, "=") && p.tok(j).start == p.tok(j - 1).end && is_upper_macro(&name) {
                    if !p.syms.iter().any(|s| s.name == name) {
                        p.push(&name, "variable", i, None, 0, sig);
                    }
                }
            }
        }
        i += 1;
    }
    end_by_next(p);
}

fn parse_sql(p: &mut P) {
    let n = p.n();
    let mut i = 0;
    while i < n {
        if p.word(i, "create") || (p.word(i, "alter") && false) {
            let mut k = i + 1;
            let skip = ["or", "replace", "temp", "temporary", "unique", "global", "local", "materialized", "recursive", "definer", "algorithm", "sql", "security", "virtual", "external", "clustered", "nonclustered", "unlogged", "if", "not", "exists", "fulltext", "spatial", "bitmap", "editionable", "noneditionable", "force", "noforce", "constraint", "aggregate"];
            while k < n && (p.ident(k) && skip.contains(&p.t(k).to_ascii_lowercase().as_str()) || p.is(k, "=")) {
                k += 1;
            }
            let what = p.t(k).to_ascii_lowercase();
            let kind = match what.as_str() {
                "table" => Some("table"),
                "view" => Some("view"),
                "index" => Some("index"),
                "procedure" | "proc" => Some("procedure"),
                "function" => Some("function"),
                "trigger" => Some("trigger"),
                "sequence" | "type" | "domain" => Some("typedef"),
                "schema" | "database" => Some("namespace"),
                "package" => Some("package"),
                "event" => Some("procedure"),
                _ => None,
            };
            if let Some(kind) = kind {
                k += 1;
                if what == "package" && p.word(k, "body") {
                    k += 1;
                }
                while k < n && p.ident(k) && ["if", "not", "exists"].contains(&p.t(k).to_ascii_lowercase().as_str()) {
                    k += 1;
                }
                // schema.name, [dbo].[name], `name`, "name"
                let mut name = String::new();
                let mut name_at = k;
                let mut j = k;
                while j < n {
                    let x = p.t(j);
                    if p.ident(j) || p.tok(j).kind == Kind::Str {
                        name = x.trim_matches(['"', '`', '\'']).to_string();
                        name_at = j;
                    } else if p.is(j, "[") && p.ident(j + 1) && p.is(j + 2, "]") {
                        name = p.t(j + 1).to_string();
                        name_at = j + 1;
                        j += 2;
                    } else {
                        break;
                    }
                    j += 1;
                    if !p.is(j, ".") {
                        break;
                    }
                    j += 1;
                }
                if !name.is_empty() {
                    let line = p.tok(i).line;
                    let idx = p.push(&name, kind, name_at, None, 0, collapse(p.lx.line_text(line).trim(), 200));
                    // the columns of a table
                    if kind == "table" && p.is(j, "(") && p.pair[j] != usize::MAX {
                        let close = p.pair[j];
                        p.syms[idx].end_line = p.tok(close).line;
                        let mut seg = j + 1;
                        let mut m = j + 1;
                        while m <= close {
                            if m == close || p.is(m, ",") {
                                if seg < m && (p.ident(seg) || p.tok(seg).kind == Kind::Str) {
                                    let col = p.t(seg).trim_matches(['"', '`', '\'']);
                                    if !["primary", "foreign", "constraint", "unique", "check", "key", "index", "fulltext", "spatial", "exclude", "period"].contains(&col.to_ascii_lowercase().as_str()) {
                                        let ml = p.tok(seg).line;
                                        p.push(col, "field", seg, Some(&name), 1, collapse(p.lx.line_text(ml).trim().trim_end_matches(','), 160));
                                    }
                                }
                                seg = m + 1;
                            } else if p.is(m, "(") && p.pair[m] != usize::MAX && p.pair[m] < close {
                                m = p.pair[m];
                            }
                            m += 1;
                        }
                    }
                }
            }
        }
        i += 1;
    }
    end_by_next(p);
}

fn parse_asm(p: &mut P) {
    let n = p.n();
    for i in 0..n {
        let tk = *p.tok(i);
        if !tk.first {
            continue;
        }
        let line = tk.line;
        let sig = collapse(p.lx.line_text(line).trim(), 160);
        let w = p.t(i);
        if p.ident(i) && p.is(i + 1, ":") && p.tok(i + 1).start == tk.end {
            p.push(w, "label", i, None, 0, sig);
        } else if p.is(i, ".") && p.ident(i + 1) && p.is(i + 2, ":") {
            // local labels .L1:
            let parent = p.syms.iter().rev().find(|s| s.kind == "label" && s.depth == 0).map(|s| s.name.clone());
            let name = format!(".{}", p.t(i + 1));
            p.push(&name, "label", i, parent.as_deref(), 1, sig);
        } else if p.ident(i) && p.ident(i + 1) {
            let kw = p.t(i + 1).to_ascii_lowercase();
            match kw.as_str() {
                "proc" => {
                    p.push(w, "function", i, None, 0, sig);
                }
                "macro" => {
                    p.push(w, "macro", i, None, 0, sig);
                }
                "equ" | "=" => {
                    p.push(w, "constant", i, None, 0, sig);
                }
                "struc" | "struct" => {
                    p.push(w, "struct", i, None, 0, sig);
                }
                "db" | "dw" | "dd" | "dq" | "dt" | "byte" | "word" | "dword" | "qword" | "resb" | "resw" | "resd" | "resq" => {
                    p.push(w, "variable", i, None, 0, sig);
                }
                _ => {}
            }
        } else if p.is(i, "%") && p.word(i + 1, "macro") && p.ident(i + 2) {
            p.push(p.t(i + 2), "macro", i + 2, None, 0, sig);
        } else if p.is(i, "%") && p.word(i + 1, "define") && p.ident(i + 2) {
            p.push(p.t(i + 2), "macro", i + 2, None, 0, sig);
        } else if p.is(i, ".") && matches!(p.t(i + 1), "macro") && p.ident(i + 2) {
            p.push(p.t(i + 2), "macro", i + 2, None, 0, sig);
        }
    }
    // calls: call/jmp/bl targets inside labels
    let mut owner: Option<usize> = None;
    let mut si = 0;
    for i in 0..n {
        let line = p.tok(i).line;
        while si < p.syms.len() && p.syms[si].line <= line {
            if p.syms[si].depth == 0 && matches!(p.syms[si].kind, "label" | "function") {
                owner = Some(si);
            }
            si += 1;
        }
        let w = p.t(i).to_ascii_lowercase();
        if matches!(w.as_str(), "call" | "bl" | "jal" | "bsr" | "jsr" | "callq" | "blx") && p.ident(i + 1) {
            if let Some(o) = owner {
                let target = p.t(i + 1).to_string();
                if !p.syms[o].calls.contains(&target) {
                    p.syms[o].calls.push(target);
                }
            }
        }
    }
    end_by_next(p);
}

// ───────── markup, CSS, data, Markdown, make

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).expect("valid regex"))
}

/// Line and UTF-16 column of a byte offset.
pub fn position(src: &str, starts: &[u32], at: usize) -> (u32, u32) {
    let line = match starts.binary_search(&(at as u32)) {
        Ok(i) => i,
        Err(i) => i - 1,
    };
    let ls = starts[line] as usize;
    let col = src[ls..at.min(src.len())].encode_utf16().count();
    (line as u32 + 1, col as u32)
}

fn push_at(syms: &mut Vec<Symbol>, src: &str, starts: &[u32], at: usize, name: &str, kind: &'static str, parent: Option<String>, depth: u16, sig: String) -> usize {
    let (line, col) = position(src, starts, at);
    syms.push(Symbol { name: name.to_string(), kind, line, col, end_line: 0, parent, depth, signature: sig, ..Default::default() });
    syms.len() - 1
}

fn parse_markup(src: &str, lang: &'static Language) -> Vec<Symbol> {
    static TAG: OnceLock<Regex> = OnceLock::new();
    static ATTR: OnceLock<Regex> = OnceLock::new();
    let tag = re(&TAG, r#"<(/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(/?)>"#);
    let attr = re(&ATTR, r#"\b(id|name|key|class|ref)\s*=\s*["']([^"']+)["']"#);
    let starts = crate::lexer::line_starts(src);
    let mut syms: Vec<Symbol> = Vec::new();
    let html = lang.id == "html";
    let mut depth: i32 = 0;
    let mut stack: Vec<(String, Option<usize>)> = Vec::new();
    let mut skip_until: usize = 0;
    // comments
    let mut masked = src.to_string();
    {
        let bytes = unsafe { masked.as_bytes_mut() };
        let mut i = 0;
        while let Some(p) = src[i..].find("<!--") {
            let s = i + p;
            let e = src[s..].find("-->").map(|x| s + x + 3).unwrap_or(src.len());
            for b in &mut bytes[s..e] {
                if *b != b'\n' {
                    *b = b' ';
                }
            }
            i = e;
            if i >= src.len() {
                break;
            }
        }
    }
    for m in tag.captures_iter(&masked) {
        let whole = m.get(0).unwrap();
        if whole.start() < skip_until {
            continue;
        }
        let closing = !m[1].is_empty();
        let name = m[2].to_string();
        let lname = name.to_ascii_lowercase();
        let self_closing = !m[4].is_empty() || (html && matches!(lname.as_str(), "br" | "img" | "input" | "meta" | "link" | "hr" | "area" | "base" | "col" | "embed" | "source" | "track" | "wbr" | "param"));
        if closing {
            if let Some(pos) = stack.iter().rposition(|(n, _)| n.eq_ignore_ascii_case(&name)) {
                for (_, sym) in stack.drain(pos..) {
                    if let Some(s) = sym {
                        syms[s].end_line = position(src, &starts, whole.end()).0;
                    }
                }
                depth = stack.len() as i32;
            }
            continue;
        }
        let attrs = &m[3];
        let (line_no, _) = position(src, &starts, whole.start());
        let sig = collapse(&src[whole.start()..whole.end().min(whole.start() + 200)], 200);
        let parent = stack.iter().rev().find_map(|(_, s)| s.map(|i| syms[i].name.clone()));
        let mut made = None;
        if html && matches!(lname.as_str(), "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
            let close = format!("</{name}");
            let body_end = masked[whole.end()..].to_ascii_lowercase().find(&close.to_ascii_lowercase()).map(|x| whole.end() + x).unwrap_or(whole.end());
            let text = tag.replace_all(&src[whole.end()..body_end], "");
            let text = collapse(&text, 120);
            if !text.is_empty() {
                let level = lname[1..].parse::<u16>().unwrap_or(1);
                made = Some(push_at(&mut syms, src, &starts, whole.start(), &text, "heading", None, level - 1, sig.clone()));
            }
        } else if let Some(a) = attr.captures_iter(attrs).find(|a| matches!(&a[1], "id" | "name" | "key" | "ref") || (!html && &a[1] == "class")) {
            let label = format!("{}#{}", name, &a[2]);
            made = Some(push_at(&mut syms, src, &starts, whole.start(), &label, if html { "element" } else { "element" }, parent.clone(), depth.max(0) as u16, sig.clone()));
        } else if !html && depth <= 1 {
            made = Some(push_at(&mut syms, src, &starts, whole.start(), &name, "element", parent.clone(), depth.max(0) as u16, sig.clone()));
        } else if html && matches!(lname.as_str(), "script" | "style" | "template" | "form" | "table" | "nav" | "header" | "footer" | "main" | "section" | "article" | "aside") {
            made = Some(push_at(&mut syms, src, &starts, whole.start(), &format!("<{lname}>"), "section", parent.clone(), depth.max(0) as u16, sig.clone()));
        }
        let _ = line_no;
        // embedded scripts and styles are parsed as their language
        if html && (lname == "script" || lname == "style") && !self_closing {
            let close = format!("</{lname}");
            if let Some(off) = masked[whole.end()..].to_ascii_lowercase().find(&close) {
                let body_start = whole.end();
                let body = &src[body_start..body_start + off];
                let inner_lang = if lname == "style" { crate::lang::by_id("css") } else if attrs.contains("typescript") || attrs.contains("lang=\"ts\"") { crate::lang::by_id("typescript") } else { crate::lang::by_id("javascript") };
                if let Some(il) = inner_lang {
                    let (line0, col0) = position(src, &starts, body_start);
                    for mut s in parse(body, il) {
                        if s.line == 1 {
                            s.col += col0;
                        }
                        s.line += line0 - 1;
                        if s.end_line > 0 {
                            s.end_line += line0 - 1;
                        }
                        s.depth += depth.max(0) as u16 + 1;
                        if s.parent.is_none() {
                            s.parent = made.map(|i| syms[i].name.clone());
                        }
                        syms.push(s);
                    }
                }
                if let Some(mi) = made {
                    syms[mi].end_line = position(src, &starts, body_start + off).0;
                }
                skip_until = body_start + off;
                continue;
            }
        }
        if !self_closing {
            stack.push((name, made));
            depth = stack.len() as i32;
        } else if let Some(mi) = made {
            syms[mi].end_line = syms[mi].line;
        }
    }
    syms
}

fn parse_css(p: &mut P) {
    let n = p.n();
    let src = p.lx.src;
    // (close brace token, symbol)
    let mut stack: Vec<(usize, Option<usize>)> = Vec::new();
    let mut stmt = 0;
    let mut i = 0;
    while i < n {
        while let Some(&(close, sym)) = stack.last() {
            if i >= close {
                if let Some(s) = sym {
                    p.syms[s].end_line = p.tok(close).line;
                }
                stack.pop();
            } else {
                break;
            }
        }
        let w = p.t(i);
        if w == "{" && p.tok(i).kind == Kind::Punct {
            let text = collapse(&src[p.tok(stmt.min(i)).start as usize..p.tok(i).start as usize], 160);
            let depth = stack.len() as u16;
            let parent = stack.iter().rev().find_map(|(_, s)| s.map(|x| p.syms[x].name.clone()));
            let close = if p.pair[i] != usize::MAX { p.pair[i] } else { n };
            let mut sym = None;
            if !text.is_empty() && stmt < i {
                let (kind, name) = if let Some(rest) = text.strip_prefix("@mixin") {
                    ("macro", rest.trim().split('(').next().unwrap_or("").trim().to_string())
                } else if let Some(rest) = text.strip_prefix("@function") {
                    ("function", rest.trim().split('(').next().unwrap_or("").trim().to_string())
                } else if let Some(rest) = text.strip_prefix("@keyframes").or_else(|| text.strip_prefix("@-webkit-keyframes")) {
                    ("function", rest.trim().to_string())
                } else if text.starts_with('@') {
                    ("section", text.clone())
                } else if text.starts_with('#') && !text.contains(' ') && !text.contains(',') {
                    ("selector", text.clone())
                } else {
                    ("selector", text.clone())
                };
                if !name.is_empty() && !text.starts_with("@font-face") {
                    let at = stmt;
                    sym = Some(p.push(&name, kind, at, parent.as_deref(), depth, text.clone()));
                }
            }
            stack.push((close, sym));
            i += 1;
            stmt = i;
            continue;
        }
        if (w == ";" || w == "}") && p.tok(i).kind == Kind::Punct {
            // $var: value;  @var: value;  --custom: value;
            if stmt < i {
                let text = &src[p.tok(stmt).start as usize..p.tok(i).start as usize];
                let t = text.trim();
                if let Some(colon) = t.find(':') {
                    let name = t[..colon].trim();
                    if (name.starts_with('$') || name.starts_with("--") || (name.starts_with('@') && !name.contains(' '))) && !name.contains(['(', ' ']) {
                        let parent = stack.iter().rev().find_map(|(_, s)| s.map(|x| p.syms[x].name.clone()));
                        let depth = stack.len() as u16;
                        p.push(name, "variable", stmt, parent.as_deref(), depth, collapse(t, 160));
                    }
                }
            }
            i += 1;
            stmt = i;
            continue;
        }
        i += 1;
    }
    for (close, sym) in stack {
        if let Some(s) = sym {
            p.syms[s].end_line = p.lx.toks.get(close).map(|t| t.line).unwrap_or(p.lx.lines());
        }
    }
}

fn parse_data(src: &str, lang: &'static Language) -> Vec<Symbol> {
    let starts = crate::lexer::line_starts(src);
    let mut syms: Vec<Symbol> = Vec::new();
    match lang.id {
        "json" => {
            let lx = lex(src, lang);
            let mut depth = 0i32;
            let mut stack: Vec<(bool, Option<usize>)> = Vec::new(); // (is object, key symbol of this level)
            let mut last_key: Option<usize> = None;
            for (i, t) in lx.toks.iter().enumerate() {
                let w = lx.text(t);
                match w {
                    "{" | "[" => {
                        stack.push((w == "{", last_key.take()));
                        depth += 1;
                    }
                    "}" | "]" => {
                        if let Some((_, Some(k))) = stack.pop() {
                            syms[k].end_line = t.line;
                        }
                        depth -= 1;
                    }
                    _ if t.kind == Kind::Str && lx.toks.get(i + 1).is_some_and(|x| lx.text(x) == ":") && stack.last().is_some_and(|s| s.0) && depth <= 3 && stack.iter().filter(|s| s.0).count() <= 3 => {
                        let name = w.trim_matches('"');
                        let parent = stack.iter().rev().find_map(|(_, k)| k.map(|k| syms[k].name.clone()));
                        syms.push(Symbol { name: name.to_string(), kind: "key", line: t.line, col: t.col, end_line: t.line, parent, depth: (depth - 1).max(0) as u16, signature: collapse(lx.line_text(t.line).trim(), 160), ..Default::default() });
                        last_key = Some(syms.len() - 1);
                    }
                    "," => last_key = None,
                    _ => {}
                }
            }
        }
        "yaml" => {
            static KEY: OnceLock<Regex> = OnceLock::new();
            let key = re(&KEY, r#"^( *)(?:- )?([^\s#:'"\[{][^:#]*?|"[^"]*"|'[^']*')\s*:(?:\s|$)"#);
            let mut parents: Vec<(usize, usize)> = Vec::new(); // (indent, symbol)
            let mut in_block: Option<usize> = None;
            for (ln, line) in src.lines().enumerate() {
                let indent = line.len() - line.trim_start().len();
                if let Some(bi) = in_block {
                    if line.trim().is_empty() || indent > bi {
                        continue;
                    }
                    in_block = None;
                }
                if line.trim_start().starts_with('#') || line.trim().is_empty() || line.starts_with("---") {
                    continue;
                }
                if let Some(c) = key.captures(line) {
                    let ind = c[1].len();
                    while parents.last().is_some_and(|&(pi, _)| pi >= ind) {
                        let (_, s) = parents.pop().unwrap();
                        syms[s].end_line = ln as u32;
                    }
                    if parents.len() <= 2 {
                        let name = c[2].trim().trim_matches(['"', '\'']);
                        let parent = parents.last().map(|&(_, s)| syms[s].name.clone());
                        let col = line[..c.get(2).unwrap().start()].encode_utf16().count() as u32;
                        syms.push(Symbol { name: name.to_string(), kind: "key", line: ln as u32 + 1, col, end_line: ln as u32 + 1, parent, depth: parents.len() as u16, signature: collapse(line.trim(), 160), ..Default::default() });
                        parents.push((ind, syms.len() - 1));
                    }
                    if line.trim_end().ends_with('|') || line.trim_end().ends_with('>') {
                        in_block = Some(ind);
                    }
                }
            }
            let last = src.lines().count() as u32;
            for (_, s) in parents {
                syms[s].end_line = last;
            }
        }
        _ => {
            // TOML and INI: [section] and key = value
            static SEC: OnceLock<Regex> = OnceLock::new();
            static KV: OnceLock<Regex> = OnceLock::new();
            let sec = re(&SEC, r#"^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:[#;].*)?$"#);
            let kv = re(&KV, r#"^\s*([A-Za-z0-9_.\-"' ]+?)\s*[=:]"#);
            let mut current: Option<usize> = None;
            let mut keys_in_section = 0;
            for (ln, line) in src.lines().enumerate() {
                let tl = line.trim_start();
                if tl.starts_with('#') || tl.starts_with(';') || tl.is_empty() {
                    continue;
                }
                if let Some(c) = sec.captures(line) {
                    if let Some(s) = current {
                        syms[s].end_line = ln as u32;
                    }
                    let col = line[..c.get(1).unwrap().start()].encode_utf16().count() as u32;
                    syms.push(Symbol { name: c[1].to_string(), kind: "section", line: ln as u32 + 1, col, end_line: 0, depth: 0, signature: collapse(line.trim(), 160), ..Default::default() });
                    current = Some(syms.len() - 1);
                    keys_in_section = 0;
                } else if let Some(c) = kv.captures(line) {
                    keys_in_section += 1;
                    if keys_in_section > 200 {
                        continue;
                    }
                    let name = c[1].trim().trim_matches(['"', '\'']);
                    let col = line[..c.get(1).unwrap().start()].encode_utf16().count() as u32;
                    let parent = current.map(|s| syms[s].name.clone());
                    syms.push(Symbol { name: name.to_string(), kind: "key", line: ln as u32 + 1, col, end_line: ln as u32 + 1, depth: if current.is_some() { 1 } else { 0 }, parent, signature: collapse(line.trim(), 160), ..Default::default() });
                }
            }
            if let Some(s) = current {
                syms[s].end_line = starts.len() as u32;
            }
        }
    }
    syms
}

fn parse_markdown(src: &str) -> Vec<Symbol> {
    let mut syms: Vec<Symbol> = Vec::new();
    let mut fence: Option<String> = None;
    let mut prev_text: Option<(usize, String)> = None;
    let lines: Vec<&str> = src.lines().collect();
    let mut stack: Vec<(u16, usize)> = Vec::new();
    let add = |syms: &mut Vec<Symbol>, stack: &mut Vec<(u16, usize)>, level: u16, ln: usize, text: &str, line: &str| {
        while stack.last().is_some_and(|&(l, _)| l >= level) {
            let (_, s) = stack.pop().unwrap();
            syms[s].end_line = ln as u32;
        }
        let parent = stack.last().map(|&(_, s)| syms[s].name.clone());
        syms.push(Symbol { name: text.to_string(), kind: "heading", line: ln as u32 + 1, col: 0, end_line: 0, parent, depth: level - 1, signature: collapse(line, 160), ..Default::default() });
        stack.push((level, syms.len() - 1));
    };
    for (ln, line) in lines.iter().enumerate() {
        let t = line.trim_start();
        if let Some(f) = &fence {
            if t.starts_with(f.as_str()) {
                fence = None;
            }
            continue;
        }
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = Some(t[..3].to_string());
            prev_text = None;
            continue;
        }
        let hashes = t.bytes().take_while(|&b| b == b'#').count();
        if (1..=6).contains(&hashes) && (t.len() == hashes || t.as_bytes()[hashes] == b' ') && line.len() - t.len() < 4 {
            let text = t[hashes..].trim().trim_end_matches('#').trim();
            add(&mut syms, &mut stack, hashes as u16, ln, text, line);
            prev_text = None;
            continue;
        }
        if let Some((pl, ptext)) = &prev_text {
            let under = line.trim();
            if !under.is_empty() && (under.bytes().all(|b| b == b'=') || (under.bytes().all(|b| b == b'-') && under.len() >= 2)) {
                let level = if under.starts_with('=') { 1 } else { 2 };
                add(&mut syms, &mut stack, level, *pl, &ptext.clone(), lines[*pl]);
                prev_text = None;
                continue;
            }
        }
        prev_text = if t.is_empty() || t.starts_with('>') || t.starts_with('-') || t.starts_with('*') || t.starts_with('|') { None } else { Some((ln, t.to_string())) };
    }
    for (_, s) in stack {
        syms[s].end_line = lines.len() as u32;
    }
    syms
}

fn parse_make(src: &str, lang: &'static Language) -> Vec<Symbol> {
    let mut syms: Vec<Symbol> = Vec::new();
    let push = |syms: &mut Vec<Symbol>, ln: usize, col: usize, name: &str, kind: &'static str, line: &str| {
        let col16 = line[..col.min(line.len())].encode_utf16().count() as u32;
        syms.push(Symbol { name: name.to_string(), kind, line: ln as u32 + 1, col: col16, end_line: ln as u32 + 1, signature: collapse(line.trim(), 160), ..Default::default() });
    };
    match lang.id {
        "makefile" => {
            static TARGET: OnceLock<Regex> = OnceLock::new();
            static VAR: OnceLock<Regex> = OnceLock::new();
            let target = re(&TARGET, r"^([A-Za-z0-9_.%/$(){}\-][A-Za-z0-9_.%/$(){} \-]*?)\s*::?(?:[^=]|$)");
            let var = re(&VAR, r"^(?:export\s+|override\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?::=|::=|\?=|\+=|!=|=)");
            for (ln, line) in src.lines().enumerate() {
                if line.starts_with('\t') || line.trim_start().starts_with('#') {
                    continue;
                }
                if let Some(rest) = line.strip_prefix("define ") {
                    push(&mut syms, ln, 7, rest.trim(), "macro", line);
                } else if let Some(c) = var.captures(line) {
                    if !syms.iter().any(|s| s.name == c[1]) {
                        push(&mut syms, ln, c.get(1).unwrap().start(), &c[1], "variable", line);
                    }
                } else if let Some(c) = target.captures(line) {
                    for name in c[1].split_whitespace() {
                        if !name.starts_with('.') || name.contains('/') {
                            push(&mut syms, ln, line.find(name).unwrap_or(0), name, "target", line);
                        }
                    }
                }
            }
        }
        "cmake" => {
            static CALL: OnceLock<Regex> = OnceLock::new();
            let call = re(&CALL, r"(?i)^\s*(function|macro|add_executable|add_library|add_custom_target|project|set|option)\s*\(\s*([A-Za-z0-9_.\-${}]+)");
            for (ln, line) in src.lines().enumerate() {
                if let Some(c) = call.captures(line) {
                    let kind = match c[1].to_ascii_lowercase().as_str() {
                        "function" => "function",
                        "macro" => "macro",
                        "project" => "module",
                        "set" | "option" => "variable",
                        _ => "target",
                    };
                    if kind == "variable" && syms.iter().any(|s| s.name == c[2]) {
                        continue;
                    }
                    push(&mut syms, ln, c.get(2).unwrap().start(), &c[2], kind, line);
                }
            }
        }
        _ => {
            static FROM: OnceLock<Regex> = OnceLock::new();
            static ARG: OnceLock<Regex> = OnceLock::new();
            let from = re(&FROM, r"(?i)^\s*FROM\s+\S+(?:\s+AS\s+(\S+))?");
            let arg = re(&ARG, r"(?i)^\s*(ARG|ENV)\s+([A-Za-z_][A-Za-z0-9_]*)");
            for (ln, line) in src.lines().enumerate() {
                if let Some(c) = from.captures(line) {
                    let name = c.get(1).map(|m| m.as_str().to_string()).unwrap_or_else(|| collapse(line.trim(), 80));
                    let col = c.get(1).map(|m| m.start()).unwrap_or(0);
                    push(&mut syms, ln, col, &name, "stage", line);
                } else if let Some(c) = arg.captures(line) {
                    push(&mut syms, ln, c.get(2).unwrap().start(), &c[2], "variable", line);
                }
            }
        }
    }
    syms
}

fn parse_plain(src: &str, lang: &'static Language) -> Vec<Symbol> {
    let mut syms = Vec::new();
    if lang.id != "diff" {
        return syms;
    }
    let mut file: Option<usize> = None;
    for (ln, line) in src.lines().enumerate() {
        let name = if let Some(rest) = line.strip_prefix("diff --git ") {
            Some(rest.rsplit(' ').next().unwrap_or(rest).trim_start_matches("b/").to_string())
        } else if let Some(rest) = line.strip_prefix("+++ ") {
            if file.is_some_and(|f: usize| syms.get(f).is_some_and(|s: &Symbol| s.line as usize + 4 > ln)) { None } else { Some(rest.split('\t').next().unwrap_or(rest).trim_start_matches("b/").to_string()) }
        } else {
            None
        };
        if let Some(name) = name {
            if let Some(f) = file {
                let s: &mut Symbol = &mut syms[f];
                s.end_line = ln as u32;
            }
            syms.push(Symbol { name, kind: "section", line: ln as u32 + 1, col: 0, end_line: 0, signature: collapse(line, 160), ..Default::default() });
            file = Some(syms.len() - 1);
        } else if line.starts_with("@@") {
            let parent = file.map(|f| syms[f].name.clone());
            let label = line.split("@@").nth(1).map(|x| format!("@@{x}@@")).unwrap_or_else(|| line.to_string());
            syms.push(Symbol { name: label, kind: "label", line: ln as u32 + 1, col: 0, end_line: ln as u32 + 1, parent, depth: 1, signature: collapse(line, 160), ..Default::default() });
        }
    }
    if let Some(f) = file {
        syms[f].end_line = src.lines().count() as u32;
    }
    syms
}

/// Symbols without an end (flat languages) end before the next symbol at their depth or above.
fn end_by_next(p: &mut P) {
    let last = p.lx.lines();
    finish_ends(&mut p.syms, last);
}

pub fn finish_ends(syms: &mut [Symbol], last: u32) {
    let n = syms.len();
    for i in 0..n {
        if syms[i].end_line == 0 {
            let depth = syms[i].depth;
            let next = (i + 1..n).find(|&j| syms[j].depth <= depth && syms[j].line > syms[i].line).map(|j| syms[j].line.saturating_sub(1)).unwrap_or(last);
            syms[i].end_line = next.max(syms[i].line);
        }
    }
}

/// The symbols of a source text in the language.
pub fn parse(src: &str, lang: &'static Language) -> Vec<Symbol> {
    let mut syms = match lang.family {
        Family::Markup => parse_markup(src, lang),
        Family::Data => parse_data(src, lang),
        Family::Markdown => parse_markdown(src),
        Family::Make => parse_make(src, lang),
        Family::Plain => parse_plain(src, lang),
        _ => {
            let lx = lex(src, lang);
            let newline_ends = matches!(lang.id, "javascript" | "typescript" | "go" | "kotlin" | "swift" | "scala" | "groovy");
            let mut p = P { lx: &lx, lang, syms: Vec::new(), pair: Vec::new(), newline_ends };
            p.match_pairs();
            match lang.family {
                Family::CLike => {
                    let n = p.n();
                    p.block(0, n, Ctx::File, None, 0);
                    // Rust: methods of `impl X` belong to X
                }
                Family::Indent => parse_indent(&mut p),
                Family::Keyword => parse_keyword(&mut p),
                Family::Shell => parse_shell(&mut p),
                Family::Sql => parse_sql(&mut p),
                Family::Asm => parse_asm(&mut p),
                Family::Css => parse_css(&mut p),
                _ => {}
            }
            let last = lx.lines();
            finish_ends(&mut p.syms, last);
            p.syms
        }
    };
    syms.retain(|s| !s.name.is_empty());
    let last = crate::lexer::line_starts(src).len() as u32;
    finish_ends(&mut syms, last);
    syms.sort_by_key(|s| (s.line, s.col));
    syms
}

#[cfg(test)]
mod tests;
