//! OpenFormula (the formula language of .ods files) ↔ A1 formulas.

use super::ods::quote_sheet;
use crate::addr::col_name;
use crate::formula::{BinOp, CRef, Expr, RefExpr};
use crate::links::{file_name, split, Link, LinkSheet};
use crate::misc::Calc;
use crate::util::{attr, child, children, xml_escape, Node};
use crate::value::{num_text, Value};
use serde_json::Value as Json;
use std::cell::RefCell;
use std::fmt::Write as _;

/// Functions the standard does not have; programs agree on this prefix for them.
const MS: &str = "COM.MICROSOFT.";
const MS_NAMES: &[&str] = &[
    "AGGREGATE", "ANCHORARRAY", "ARRAYTOTEXT", "BETA.DIST", "BETA.INV", "BINOM.DIST", "BINOM.INV", "BYCOL", "BYROW", "CEILING.MATH", "CEILING.PRECISE",
    "CHISQ.DIST", "CHISQ.DIST.RT", "CHISQ.INV", "CHISQ.INV.RT", "CHISQ.TEST", "CHOOSECOLS", "CHOOSEROWS", "CONCAT", "CONFIDENCE.NORM", "CONFIDENCE.T",
    "COVARIANCE.P", "COVARIANCE.S", "DETECTLANGUAGE", "DROP", "ENCODEURL", "ERF.PRECISE", "ERFC.PRECISE", "EXPAND", "EXPON.DIST", "F.DIST", "F.DIST.RT",
    "F.INV", "F.INV.RT", "F.TEST", "FILTER", "FILTERXML", "FLOOR.MATH", "FLOOR.PRECISE", "FORECAST.ETS", "FORECAST.ETS.CONFINT",
    "FORECAST.ETS.SEASONALITY", "FORECAST.ETS.STAT", "FORECAST.LINEAR", "GAMMA.DIST", "GAMMA.INV", "GAMMALN.PRECISE", "GROUPBY", "HSTACK",
    "HYPGEOM.DIST", "IFS", "IMAGE", "IMPORTCSV", "IMPORTTEXT", "ISO.CEILING", "ISOMITTED", "LAMBDA", "LET", "LOGNORM.DIST", "LOGNORM.INV", "MAKEARRAY",
    "MAP", "MAXIFS", "MINIFS", "MODE.MULT", "MODE.SNGL", "NEGBINOM.DIST", "NETWORKDAYS.INTL", "NORM.DIST", "NORM.INV", "NORM.S.DIST", "NORM.S.INV",
    "PERCENTILE.EXC", "PERCENTILE.INC", "PERCENTOF", "PERCENTRANK.EXC", "PERCENTRANK.INC", "PIVOTBY", "POISSON.DIST", "QUARTILE.EXC", "QUARTILE.INC",
    "RANDARRAY", "RANK.AVG", "RANK.EQ", "REDUCE", "REGEXEXTRACT", "REGEXREPLACE", "REGEXTEST", "SCAN", "SEQUENCE", "SINGLE", "SORT", "SORTBY",
    "STDEV.P", "STDEV.S", "STOCKHISTORY", "SWITCH", "T.DIST", "T.DIST.2T", "T.DIST.RT", "T.INV", "T.INV.2T", "T.TEST", "TAKE", "TEXTAFTER", "TEXTBEFORE",
    "TEXTJOIN", "TEXTSPLIT", "TOCOL", "TOROW", "TRANSLATE", "TRIMRANGE", "UNIQUE", "VALUETOTEXT", "VAR.P", "VAR.S", "VSTACK", "WEBSERVICE", "WEIBULL.DIST",
    "WORKDAY.INTL", "WRAPCOLS", "WRAPROWS", "XLOOKUP", "XMATCH", "Z.TEST",
];
/// The other prefixes in use (ours ↔ theirs).
const OWN_NAMES: &[(&str, &str)] = &[
    ("CHIDIST", "LEGACY.CHIDIST"),
    ("CHIINV", "LEGACY.CHIINV"),
    ("CHITEST", "LEGACY.CHITEST"),
    ("FDIST", "LEGACY.FDIST"),
    ("FINV", "LEGACY.FINV"),
    ("NORMSDIST", "LEGACY.NORMSDIST"),
    ("NORMSINV", "LEGACY.NORMSINV"),
    ("TDIST", "LEGACY.TDIST"),
    ("SKEW.P", "SKEWP"),
    ("BINOM.DIST.RANGE", "B"),
    ("EASTERSUNDAY", "ORG.OPENOFFICE.EASTERSUNDAY"),
    ("WEEKS", "ORG.OPENOFFICE.WEEKS"),
    ("MONTHS", "ORG.OPENOFFICE.MONTHS"),
    ("YEARS", "ORG.OPENOFFICE.YEARS"),
    ("ISLEAPYEAR", "ORG.OPENOFFICE.ISLEAPYEAR"),
    ("DAYSINMONTH", "ORG.OPENOFFICE.DAYSINMONTH"),
    ("DAYSINYEAR", "ORG.OPENOFFICE.DAYSINYEAR"),
    ("WEEKSINYEAR", "ORG.OPENOFFICE.WEEKSINYEAR"),
    ("ROT13", "ORG.OPENOFFICE.ROT13"),
    ("STYLE", "ORG.OPENOFFICE.STYLE"),
    ("CURRENT", "ORG.OPENOFFICE.CURRENT"),
    ("ERRORTYPE", "ORG.OPENOFFICE.ERRORTYPE"),
    ("RAWSUBTRACT", "ORG.LIBREOFFICE.RAWSUBTRACT"),
    ("COLOR", "ORG.LIBREOFFICE.COLOR"),
    ("REGEX", "ORG.LIBREOFFICE.REGEX"),
    ("FOURIER", "ORG.LIBREOFFICE.FOURIER"),
    ("ROUNDSIG", "ORG.LIBREOFFICE.ROUNDSIG"),
    ("WEEKNUM_OOO", "ORG.LIBREOFFICE.WEEKNUM_OOO"),
    ("RAND.NV", "ORG.LIBREOFFICE.RAND.NV"),
    ("RANDBETWEEN.NV", "ORG.LIBREOFFICE.RANDBETWEEN.NV"),
];

thread_local! {
    /// The linked workbooks of the file being written: (name, where it is).
    static TARGETS: RefCell<Vec<(String, String)>> = const { RefCell::new(Vec::new()) };
}

/// Where linked workbooks are, for the formulas written from now on.
pub(super) fn targets(list: &[Link]) {
    TARGETS.with(|t| *t.borrow_mut() = list.iter().map(|l| (l.book.clone(), l.target.clone())).collect());
}

/// `C:\a b\x.xlsx` → `file:///C:/a%20b/x.xlsx`.
fn address(path: &str) -> String {
    let t = path.replace('\\', "/").replace(' ', "%20");
    if t.contains("://") {
        t
    } else if t.get(1..2) == Some(":") {
        format!("file:///{t}")
    } else if t.starts_with('/') {
        format!("file://{t}")
    } else {
        t
    }
}

fn path_of(address: &str) -> String {
    let t = address.strip_prefix("file://").unwrap_or(address).replace("%20", " ");
    match t.strip_prefix('/') {
        Some(d) if d.get(1..2) == Some(":") => d.replace('/', "\\"),
        _ => t,
    }
}

// ───────────────────────── reading

/// One end inside brackets: "$Sheet2.$A$1", "'My sheet'.A1", "'file:///x.ods'#$Sheet1.A1", ".A1" → (sheet, cell).
fn split_of_ref(part: &str) -> (Option<String>, String) {
    let part = part.trim();
    // The cell is after the last '.' that is outside quotes, the file before a '#' there.
    let (mut quoted, mut dot, mut file) = (false, None, None);
    for (i, ch) in part.char_indices() {
        match ch {
            '\'' => quoted = !quoted,
            '.' if !quoted => dot = Some(i),
            '#' if !quoted && file.is_none() && part[..i].ends_with('\'') => file = Some(i),
            _ => {}
        }
    }
    let plain = |s: &str| {
        let s = s.trim_start_matches('$');
        if s.len() >= 2 && s.starts_with('\'') && s.ends_with('\'') {
            s[1..s.len() - 1].replace("''", "'")
        } else {
            s.to_string()
        }
    };
    let Some(i) = dot.filter(|d| file.is_none_or(|f| *d > f)) else { return (None, part.to_string()) };
    let cell = part[i + 1..].to_string();
    match file {
        Some(f) => {
            let path = path_of(&plain(&part[..f]));
            let book = file_name(&path).to_string();
            (Some(format!("{}[{book}]{}", &path[..path.len() - book.len()], plain(&part[f + 1..i]))), cell)
        }
        None => (Some(plain(&part[..i])).filter(|s| !s.is_empty()), cell),
    }
}

/// "[.A1:.B2]" contents → A1 syntax.
pub(super) fn of_ref_to_a1(inner: &str) -> String {
    let mut parts = Vec::new();
    let mut quoted = false;
    let mut start = 0;
    for (i, ch) in inner.char_indices() {
        match ch {
            '\'' => quoted = !quoted,
            ':' if !quoted => {
                parts.push(&inner[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    parts.push(&inner[start..]);
    let (sheet, first) = split_of_ref(parts[0]);
    let second = parts.get(1).map(|p| split_of_ref(p));
    let bare = |s: &str| split(s).map_or(s, |x| x.2).to_string();
    // Ends on two sheets: every sheet from one to the other.
    let last = match (&sheet, &second) {
        (Some(a), Some((Some(b), _))) if !bare(a).eq_ignore_ascii_case(&bare(b)) => Some(bare(b)),
        _ => None,
    };
    let mut out = String::new();
    if let Some(s) = &sheet {
        out.push_str(&match &last {
            Some(l) => quote_sheet(&format!("{s}:{l}")),
            None => quote_sheet(s),
        });
        out.push('!');
    }
    out.push_str(&first);
    if let Some((_, second)) = second.filter(|x| last.is_none() || x.1 != first) {
        out.push(':');
        out.push_str(&second);
    }
    out
}

/// OpenFormula text ("of:=SUM([.A1:.B2];1)") → A1 formula text without "=".
pub fn from_openformula(text: &str) -> String {
    let body = text.trim();
    let body = match body.find(":=") {
        Some(p) if p < 10 && body[..p].chars().all(|c| c.is_ascii_alphanumeric()) => &body[p + 2..],
        _ => body.trim_start_matches('='),
    };
    let mut out = String::with_capacity(body.len());
    let chars: Vec<char> = body.chars().collect();
    let mut i = 0;
    let mut braces = 0;
    // FDIST and FINV of the standard are left-tailed, unlike the older ones of that name.
    let mut left_tail = false;
    while i < chars.len() {
        let c = chars[i];
        match c {
            '"' => {
                out.push(c);
                i += 1;
                while i < chars.len() {
                    out.push(chars[i]);
                    if chars[i] == '"' {
                        if chars.get(i + 1) == Some(&'"') {
                            out.push('"');
                            i += 2;
                            continue;
                        }
                        break;
                    }
                    i += 1;
                }
            }
            '[' => {
                let mut j = i + 1;
                let mut quoted = false;
                while j < chars.len() && (quoted || chars[j] != ']') {
                    if chars[j] == '\'' {
                        quoted = !quoted;
                    }
                    j += 1;
                }
                let inner: String = chars[i + 1..j.min(chars.len())].iter().collect();
                out.push_str(&of_ref_to_a1(&inner));
                i = j;
            }
            '{' => {
                braces += 1;
                out.push(c);
            }
            '}' => {
                braces -= 1;
                out.push(c);
            }
            ';' => out.push(','),
            '|' if braces > 0 => out.push(';'),
            // Intersection.
            '!' => out.push(' '),
            // Error values keep their mark: #REF!, #DIV/0!, #N/A, #NAME? …
            '#' => {
                let mut j = i + 1;
                while chars.get(j).is_some_and(|c| c.is_ascii_alphanumeric() || *c == '/') {
                    j += 1;
                }
                if matches!(chars.get(j), Some('!' | '?')) && j > i + 1 {
                    j += 1;
                }
                out.extend(&chars[i..j]);
                i = j - 1;
            }
            '$' | '\'' if local_name(&chars[i..]).is_some() => {
                let (text, n) = local_name(&chars[i..]).unwrap_or_default();
                out.push_str(&text);
                i += n - 1;
            }
            c if c.is_alphabetic() || c == '_' => {
                let mut j = i;
                while chars.get(j).is_some_and(|c| c.is_alphanumeric() || matches!(c, '_' | '.')) {
                    j += 1;
                }
                let word: String = chars[i..j].iter().collect();
                if chars.get(j) == Some(&'(') {
                    out.push_str(&our_name(&word));
                    left_tail |= word.eq_ignore_ascii_case("FDIST");
                } else {
                    out.push_str(&word);
                }
                i = j - 1;
            }
            _ => out.push(c),
        }
        i += 1;
    }
    if left_tail {
        // FDIST(x; a; b) is cumulative unless told otherwise.
        if let Ok(mut e) = crate::formula::parse(&out) {
            e.walk_mut(&mut |x| {
                if let Expr::Func(n, a) = x {
                    if n == "F.DIST" && a.len() == 3 {
                        a.push(Expr::Bool(true));
                    }
                }
            });
            return crate::formula::print(&e);
        }
    }
    out
}

/// A name that belongs to a sheet (`$'Sheet'.Name` or `$Sheet.Name`) as `'Sheet'!Name`, and how long it was.
fn local_name(chars: &[char]) -> Option<(String, usize)> {
    let mut i = (chars.first() == Some(&'$')) as usize;
    let mut sheet = String::new();
    if chars.get(i) == Some(&'\'') {
        i += 1;
        loop {
            match (chars.get(i)?, chars.get(i + 1)) {
                ('\'', Some('\'')) => i += 1,
                ('\'', _) => break,
                _ => {}
            }
            sheet.push(chars[i]);
            i += 1;
        }
        i += 1;
    } else {
        while chars.get(i).is_some_and(|c| c.is_alphanumeric() || *c == '_') {
            sheet.push(chars[i]);
            i += 1;
        }
    }
    if sheet.is_empty() || chars.get(i) != Some(&'.') {
        return None;
    }
    let from = i + 1;
    i = from;
    while chars.get(i).is_some_and(|c| c.is_alphanumeric() || matches!(c, '_' | '.')) {
        i += 1;
    }
    let name: String = chars[from..i].iter().collect();
    (!name.is_empty()).then(|| (format!("'{}'!{name}", sheet.replace('\'', "''")), i))
}

/// The name a function of a file has here.
fn our_name(word: &str) -> String {
    let up = word.to_ascii_uppercase();
    match up.as_str() {
        "FDIST" => return "F.DIST".into(),
        "FINV" => return "F.INV".into(),
        _ => {}
    }
    if let Some(n) = OWN_NAMES.iter().find(|n| n.1 == up) {
        return n.0.into();
    }
    [MS, "ORG.OPENOFFICE.", "ORG.LIBREOFFICE."].iter().find_map(|p| up.strip_prefix(p)).map_or_else(|| word.to_string(), String::from)
}

// ───────────────────────── writing

fn of_cref(c: &CRef, out: &mut String) {
    if let Some(col) = c.col {
        if c.col_abs {
            out.push('$');
        }
        out.push_str(&col_name(col));
    }
    if let Some(row) = c.row {
        if c.row_abs {
            out.push('$');
        }
        out.push_str(&(row + 1).to_string());
    }
}

fn of_sheet(s: &str, out: &mut String) {
    let sheet = match split(s) {
        Some((dir, book, sheet)) => {
            let known = TARGETS.with(|t| t.borrow().iter().find(|l| l.0.eq_ignore_ascii_case(book)).map(|l| l.1.clone())).filter(|t| !t.is_empty());
            let file = address(&known.unwrap_or_else(|| format!("{dir}{book}")));
            let _ = write!(out, "'{}'#", file.replace('\'', "''"));
            sheet
        }
        None => s,
    };
    out.push('$');
    if sheet.chars().all(|c| c.is_alphanumeric() || c == '_') {
        out.push_str(sheet);
    } else {
        out.push_str(&quote_sheet(sheet));
    }
}

pub(super) fn of_ref(r: &RefExpr, out: &mut String) {
    out.push('[');
    // `Jan:Mar` (the drive letter of a linked file's path is no span).
    let span = r.sheet.as_deref().and_then(|s| s.rsplit_once(':')).filter(|(a, _)| a.contains(']') || !a.contains(['\\', '/']) && r.sheet.as_deref().is_some_and(|s| !s.contains('[')));
    match (span, &r.sheet) {
        (Some((a, _)), _) => of_sheet(a, out),
        (None, Some(s)) => of_sheet(s, out),
        _ => {}
    }
    out.push('.');
    if r.invalid {
        out.push_str("#REF!");
    } else {
        of_cref(&r.a, out);
        if r.b.is_some() || span.is_some() {
            out.push(':');
            if let Some((_, b)) = span {
                of_sheet(b, out);
            }
            out.push('.');
            of_cref(r.b.as_ref().unwrap_or(&r.a), out);
        }
    }
    out.push(']');
}

fn of_args(args: &[Expr], out: &mut String) {
    out.push('(');
    for (i, a) in args.iter().enumerate() {
        if i > 0 {
            out.push(';');
        }
        of_expr(a, out);
    }
    out.push(')');
}

fn of_expr(e: &Expr, out: &mut String) {
    match e {
        Expr::Num(n) => out.push_str(&num_text(*n)),
        Expr::Str(s) => {
            out.push('"');
            out.push_str(&s.replace('"', "\"\""));
            out.push('"');
        }
        Expr::Bool(b) => out.push_str(if *b { "TRUE()" } else { "FALSE()" }),
        Expr::Err(k) => out.push_str(k.text()),
        Expr::Ref(r) => of_ref(r, out),
        // The format has no structured references: the range they stand for.
        Expr::Table(t) => match &t.bound {
            Some(r) => of_ref(r, out),
            None => out.push_str("#REF!"),
        },
        Expr::Spill(r) => {
            out.push_str("COM.MICROSOFT.ANCHORARRAY(");
            of_ref(r, out);
            out.push(')');
        }
        Expr::At(x) => {
            out.push_str("COM.MICROSOFT.SINGLE(");
            of_expr(x, out);
            out.push(')');
        }
        // A name of another sheet: $'Sheet'.Name.
        Expr::Name(n) => match crate::formula::split_name(n) {
            Some((sheet, name)) => {
                let _ = write!(out, "$'{}'.{name}", sheet.replace('\'', "''"));
            }
            None => out.push_str(n),
        },
        Expr::Func(name, args) => {
            match OWN_NAMES.iter().find(|n| n.0 == name) {
                Some(n) => out.push_str(n.1),
                None => {
                    if MS_NAMES.binary_search(&name.as_str()).is_ok() {
                        out.push_str(MS);
                    }
                    out.push_str(name);
                }
            }
            of_args(args, out);
        }
        Expr::Call(callee, args) => {
            of_expr(callee, out);
            of_args(args, out);
        }
        Expr::Neg(x) => {
            out.push('-');
            of_expr(x, out);
        }
        Expr::Plus(x) => {
            out.push('+');
            of_expr(x, out);
        }
        Expr::Percent(x) => {
            of_expr(x, out);
            out.push('%');
        }
        Expr::Bin(op, a, b) => {
            of_expr(a, out);
            out.push_str(match op {
                BinOp::Range => ":",
                BinOp::Union => "~",
                BinOp::Isect => "!",
                _ => op.text(),
            });
            of_expr(b, out);
        }
        Expr::Paren(x) => {
            out.push('(');
            of_expr(x, out);
            out.push(')');
        }
        Expr::Array(rows) => {
            out.push('{');
            for (i, row) in rows.iter().enumerate() {
                if i > 0 {
                    out.push('|');
                }
                for (j, item) in row.iter().enumerate() {
                    if j > 0 {
                        out.push(';');
                    }
                    of_expr(item, out);
                }
            }
            out.push('}');
        }
        Expr::Missing => {}
    }
}

/// A formula expression → "of:=…".
pub fn to_openformula(e: &Expr) -> String {
    let mut out = String::from("of:=");
    of_expr(e, &mut out);
    out
}

// ───────────────────────── linked workbooks and calculation settings

/// A table that keeps what was last read of another file: puts it into the links. False for an ordinary table.
pub(super) fn read_source(t: Node, values: &crate::model::Sheet, links: &mut Vec<Link>) -> bool {
    let outside = attr(t, "name").is_some_and(|n| n.starts_with('\'') && n.contains("'#"));
    let Some(src) = child(t, "table-source").filter(|_| outside) else { return false };
    let target = path_of(attr(src, "href").unwrap_or(""));
    let book = file_name(&target).to_string();
    let cells = values.cells.iter().filter(|(_, c)| !c.value.is_empty()).map(|((r, c), x)| (crate::addr::cell_name(*r, *c), x.value.to_json())).collect();
    let sheet = LinkSheet { name: attr(src, "table-name").unwrap_or("").to_string(), cells };
    match links.iter_mut().find(|l| l.book.eq_ignore_ascii_case(&book)) {
        Some(l) => l.sheets.push(sheet),
        None => links.push(Link { book, target, sheets: vec![sheet], ..Default::default() }),
    }
    true
}

/// The tables of that kind for the links of a workbook.
pub(super) fn sources_xml(links: &[Link]) -> String {
    let mut x = String::new();
    for l in links {
        let file = address(if l.target.is_empty() { &l.book } else { &l.target });
        for s in &l.sheets {
            let name = format!("'{}'#{}", file.replace('\'', "''"), s.name);
            let _ = write!(
                x,
                "<table:table table:name=\"{}\" table:print=\"false\"><table:table-source xmlns:xlink=\"http://www.w3.org/1999/xlink\" xlink:type=\"simple\" \
                 xlink:href=\"{}\" table:table-name=\"{}\" table:mode=\"copy-results-only\"/><table:table-column/>",
                xml_escape(&name),
                xml_escape(&file),
                xml_escape(&s.name)
            );
            source_rows(&mut x, s);
            x.push_str("</table:table>");
        }
    }
    x
}

fn source_rows(x: &mut String, s: &LinkSheet) {
    let mut cells: Vec<((u32, u32), &Json)> = s.cells.iter().filter_map(|(a, v)| Some((crate::addr::parse_cell(a)?, v))).collect();
    cells.sort_by_key(|c| c.0);
    if cells.is_empty() {
        x.push_str("<table:table-row><table:table-cell/></table:table-row>");
    }
    let mut row = 0;
    for line in cells.chunk_by(|a, b| a.0 .0 == b.0 .0) {
        let r = line[0].0 .0;
        if r > row {
            let _ = write!(x, "<table:table-row table:number-rows-repeated=\"{}\"><table:table-cell/></table:table-row>", r - row);
        }
        row = r + 1;
        x.push_str("<table:table-row>");
        let mut col = 0;
        for ((_, c), v) in line {
            if *c > col {
                let _ = write!(x, "<table:table-cell table:number-columns-repeated=\"{}\"/>", c - col);
            }
            col = c + 1;
            let (a, t) = match Value::from_json(v) {
                Value::Num(n) => (format!("office:value-type=\"float\" office:value=\"{n}\""), num_text(n)),
                Value::Bool(b) => (format!("office:value-type=\"boolean\" office:boolean-value=\"{b}\""), b.to_string()),
                Value::Str(s) => ("office:value-type=\"string\"".to_string(), s),
                Value::Err(e) => ("office:value-type=\"string\"".to_string(), e.text().to_string()),
                Value::Empty => ("office:value-type=\"string\"".to_string(), String::new()),
            };
            let _ = write!(x, "<table:table-cell {a}><text:p>{}</text:p></table:table-cell>", xml_escape(&t));
        }
        x.push_str("</table:table-row>");
    }
}

/// `<table:calculation-settings>` for what the standard can say of the settings (the mode is in our own data).
pub(super) fn calc_xml(c: &Calc) -> String {
    if !c.iterate && !c.as_shown {
        return String::new();
    }
    let mut x = format!("<table:calculation-settings{}>", if c.as_shown { " table:precision-as-shown=\"true\"" } else { "" });
    if c.iterate {
        let _ = write!(x, "<table:iteration table:status=\"enable\" table:steps=\"{}\" table:maximum-difference=\"{}\"/>", c.max_iter, c.max_change);
    }
    x + "</table:calculation-settings>"
}

pub(super) fn calc_of(book: Node) -> Option<Calc> {
    let n = child(book, "calculation-settings")?;
    let mut c = Calc { as_shown: attr(n, "precision-as-shown") == Some("true"), ..Default::default() };
    for i in children(n, "iteration") {
        c.iterate = attr(i, "status") == Some("enable");
        c.max_iter = attr(i, "steps").and_then(|v| v.parse().ok()).unwrap_or(100);
        c.max_change = attr(i, "maximum-difference").and_then(|v| v.parse().ok()).unwrap_or(0.001);
    }
    (c != Calc::default()).then_some(c)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn both(a1: &str, of: &str) {
        let e = crate::formula::parse(a1).unwrap();
        assert_eq!(to_openformula(&e), format!("of:={of}"));
        assert_eq!(crate::formula::print(&crate::formula::parse(&from_openformula(&format!("of:={of}"))).unwrap()), a1);
    }

    #[test]
    fn names_are_in_order() {
        assert!(MS_NAMES.windows(2).all(|w| w[0] < w[1]));
    }

    #[test]
    fn functions_operators_and_books() {
        both("XLOOKUP(1,A1:A9,B1:B9)", "COM.MICROSOFT.XLOOKUP(1;[.A1:.A9];[.B1:.B9])");
        both("CHIDIST(1,2)", "LEGACY.CHIDIST(1;2)");
        both("FDIST(1,2,3)", "LEGACY.FDIST(1;2;3)");
        both("SUM((A1,B2:B3))", "SUM(([.A1]~[.B2:.B3]))");
        both("SUM(A1:B3 B2:C4)", "SUM([.A1:.B3]![.B2:.C4])");
        both("SUM(Jan:Mar!A1:B2)", "SUM([$Jan.A1:$Mar.B2])");
        both("SUM('Q 1:Q 2'!A1)", "SUM([$'Q 1'.A1:$'Q 2'.A1])");
        both("@A1:A3+A1#", "COM.MICROSOFT.SINGLE([.A1:.A3])+COM.MICROSOFT.ANCHORARRAY([.A1])");
        both("#DIV/0!+A1", "#DIV/0!+[.A1]");
        both("'C:\\x\\[Book 1.xlsx]Sheet1'!A2*2", "['file:///C:/x/Book%201.xlsx'#$Sheet1.A2]*2");
        // The standard's own FDIST is the left tail.
        assert_eq!(from_openformula("of:=FDIST(1;2;3)"), "F.DIST(1,2,3,TRUE)");
        assert_eq!(from_openformula("of:=ORG.LIBREOFFICE.REGEX([.A1];\"a\")"), "REGEX(A1,\"a\")");
    }
}
