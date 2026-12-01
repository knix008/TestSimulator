//! How test results look: coloured, in columns that line up, in English. Names are never cut: a
//! long one wraps inside its own column.
//!
//!   live line   Elapsed · # · Result · Time · Group · Test          (as each test finishes)
//!   results     Result · Group · Test · Time · Bar                    (per category: failures first, then slowest)
//!   summary     Category · Pass · Fail · Skip · Total · Rate · Pass bar · Time   (a box)
use serde::Serialize;
use std::io::{IsTerminal, Write};
use std::sync::Mutex;

#[derive(Clone, Debug, Serialize)]
pub struct TestResult {
    pub group: String,
    pub name: String,
    pub ok: bool,
    /// Some(reason or "") when the test was skipped.
    pub skipped: Option<String>,
    pub ms: f64,
    pub reason: Option<String>,
}

impl TestResult {
    pub fn pass(group: &str, name: &str, ms: f64) -> Self {
        TestResult { group: group.into(), name: name.into(), ok: true, skipped: None, ms, reason: None }
    }
    pub fn fail(group: &str, name: &str, ms: f64, reason: &str) -> Self {
        TestResult { group: group.into(), name: name.into(), ok: false, skipped: None, ms, reason: Some(reason.into()) }
    }
}

/// "draw: a rectangle drag …" → ("draw", "a rectangle drag …"); names without a prefix keep theirs.
pub fn split_name(name: &str, fallback: &str) -> (String, String) {
    if let Some((g, rest)) = name.split_once(": ") {
        let ok = !g.is_empty() && g.len() <= 25 && g.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) && g.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == ' ' || c == '-');
        if ok {
            return (g.to_string(), rest.to_string());
        }
    }
    (fallback.to_string(), name.to_string())
}

fn colour_on() -> bool {
    (std::io::stdout().is_terminal() || std::env::var_os("FORCE_COLOR").is_some()) && std::env::var_os("NO_COLOR").is_none()
}

pub fn paint(code: &str, text: &str) -> String {
    if colour_on() {
        format!("\x1b[{code}m{text}\x1b[0m")
    } else {
        text.to_string()
    }
}

pub mod c {
    use super::paint;
    pub fn bold(t: &str) -> String { paint("1", t) }
    pub fn dim(t: &str) -> String { paint("2", t) }
    pub fn red(t: &str) -> String { paint("31", t) }
    pub fn green(t: &str) -> String { paint("32", t) }
    pub fn yellow(t: &str) -> String { paint("33", t) }
    pub fn blue(t: &str) -> String { paint("34", t) }
    pub fn magenta(t: &str) -> String { paint("35", t) }
    pub fn cyan(t: &str) -> String { paint("36", t) }
    pub fn gray(t: &str) -> String { paint("90", t) }
    pub fn inverse_green(t: &str) -> String { paint("30;42", t) }
    pub fn inverse_red(t: &str) -> String { paint("97;41", t) }
    pub fn inverse_blue(t: &str) -> String { paint("97;44", t) }
    pub fn inverse_gray(t: &str) -> String { paint("30;47", t) }
    pub fn orange(t: &str) -> String { paint("38;5;208", t) }
    pub fn purple(t: &str) -> String { paint("38;5;141", t) }
}

pub type Tint = fn(&str) -> String;

/// Terminal cells: Hangul and other wide characters take two.
pub fn cells(text: &str) -> usize {
    text.chars()
        .map(|ch| {
            let u = ch as u32;
            let wide = (0x1100..=0x115f).contains(&u) || (0x2e80..=0xa4cf).contains(&u) || (0xac00..=0xd7a3).contains(&u) || (0xf900..=0xfaff).contains(&u) || (0xfe30..=0xfe4f).contains(&u) || (0xff00..=0xff60).contains(&u) || (0xffe0..=0xffe6).contains(&u) || (0x1f300..=0x1faff).contains(&u);
            if wide {
                2
            } else {
                1
            }
        })
        .sum()
}

/// Padded (or, for headers only, shortened with …) to `width` cells.
pub fn fit(text: &str, width: usize) -> String {
    let total = cells(text);
    let mut out = String::new();
    for ch in text.chars() {
        let next = format!("{out}{ch}");
        if cells(&next) > width - usize::from(total > width) {
            return format!("{out}…{}", " ".repeat(width.saturating_sub(cells(&out) + 1)));
        }
        out = next;
    }
    format!("{out}{}", " ".repeat(width.saturating_sub(cells(&out))))
}

/// Wrapped to `width` cells (at spaces where it can); every line padded to the width.
pub fn wrap(text: &str, width: usize) -> Vec<String> {
    let mut lines = Vec::new();
    let mut current = String::new();
    for word in text.split(' ').filter(|w| !w.is_empty()) {
        if !current.is_empty() && cells(&format!("{current} {word}")) > width {
            lines.push(std::mem::take(&mut current));
        } else if !current.is_empty() {
            current.push(' ');
        }
        for ch in word.chars() {
            if cells(&format!("{current}{ch}")) > width {
                lines.push(std::mem::take(&mut current));
            }
            current.push(ch);
        }
    }
    if !current.is_empty() || lines.is_empty() {
        lines.push(current);
    }
    lines.into_iter().map(|l| { let pad = width.saturating_sub(cells(&l)); format!("{l}{}", " ".repeat(pad)) }).collect()
}

/// Everything printed, without colours (test-results/report.txt).
pub static TRANSCRIPT: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn strip(text: &str) -> String {
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            for c in chars.by_ref() {
                if c == 'm' {
                    break;
                }
            }
        } else {
            out.push(ch);
        }
    }
    out
}

pub fn line(text: &str) {
    crate::spinner::pause();
    println!("{text}");
    let _ = std::io::stdout().flush();
    TRANSCRIPT.lock().unwrap().push(strip(text));
    crate::spinner::resume();
}

struct Col<'a> {
    text: String,
    wrap: Option<usize>,
    blank: usize,
    colour: Option<&'a dyn Fn(&str) -> String>,
}

fn rows(cols: Vec<Col>) {
    let wrapped: Vec<Vec<String>> = cols.iter().map(|c| if let Some(w) = c.wrap { wrap(&c.text, w) } else { vec![c.text.clone()] }).collect();
    let height = wrapped.iter().map(|w| w.len()).max().unwrap_or(1);
    for i in 0..height {
        let mut out = String::new();
        for (k, c) in cols.iter().enumerate() {
            match wrapped[k].get(i) {
                None => out.push_str(&" ".repeat(c.wrap.unwrap_or(c.blank))),
                Some(part) => out.push_str(&match c.colour { Some(f) => f(part), None => part.clone() }),
            }
        }
        line(out.trim_end());
    }
}

pub fn format_ms(ms: f64) -> String {
    if ms >= 60_000.0 {
        format!("{}m {:.0}s", (ms / 60_000.0).floor(), (ms % 60_000.0) / 1000.0)
    } else if ms >= 1000.0 {
        format!("{:.2} s", ms / 1000.0)
    } else {
        format!("{} ms", ms.round())
    }
}

fn time_colour(ms: f64) -> Tint {
    if ms >= 5000.0 {
        c::red
    } else if ms >= 1000.0 {
        c::yellow
    } else if ms >= 200.0 {
        c::cyan
    } else {
        c::gray
    }
}

/// PASS green, FAIL red, SKIP grey (a skip is not a warning).
fn badge(r: &TestResult) -> String {
    if r.skipped.is_some() {
        c::inverse_gray(" SKIP ")
    } else if r.ok {
        c::inverse_green(" PASS ")
    } else {
        c::inverse_red(" FAIL ")
    }
}

pub const GROUP_WIDTH: usize = 18;
const LIVE_FIXED: usize = 2 + 9 + 2 + 4 + 2 + 6 + 2 + 9 + 2 + 2;

fn columns() -> usize {
    std::env::var("COLUMNS").ok().and_then(|c| c.parse().ok()).unwrap_or(160)
}

pub fn live_header() {
    line(&c::gray(&format!("  {:>9}  {:>4}  {:<6}  {:>9}  {}  Test", "Elapsed", "#", "Result", "Time", fit("Group", GROUP_WIDTH))));
}

/// One finished test, as it finishes.
pub fn live_row(r: &TestResult, count: usize, elapsed_ms: f64, tint: Tint) {
    let name_width = 30.max(columns().saturating_sub(LIVE_FIXED + GROUP_WIDTH));
    let skip_note = match &r.skipped {
        Some(s) if !s.is_empty() => format!(" — {s}"),
        _ => String::new(),
    };
    let name_colour: &dyn Fn(&str) -> String = if r.skipped.is_some() { &c::gray } else if r.ok { &|x: &str| x.to_string() } else { &c::red };
    let tc = time_colour(r.ms);
    rows(vec![
        Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
        Col { text: c::gray(&format!("{:>9}", format_ms(elapsed_ms))), wrap: None, blank: 9, colour: None },
        Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
        Col { text: tint(&format!("{count:>4}")), wrap: None, blank: 4, colour: None },
        Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
        Col { text: badge(r), wrap: None, blank: 6, colour: None },
        Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
        Col { text: tc(&format!("{:>9}", format_ms(r.ms))), wrap: None, blank: 9, colour: None },
        Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
        Col { text: r.group.clone(), wrap: Some(GROUP_WIDTH), blank: 0, colour: Some(&c::cyan) },
        Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
        Col { text: format!("{}{skip_note}", r.name), wrap: Some(name_width), blank: 0, colour: Some(name_colour) },
    ]);
    if !r.ok {
        if let Some(reason) = &r.reason {
            let joined = reason.lines().take(8).collect::<Vec<_>>().join(" | ");
            for part in wrap(&joined, 40.max(columns().saturating_sub(10))) {
                line(&format!("        {}", c::red(part.trim_end())));
            }
        }
    }
}

pub struct Counts {
    pub passed: usize,
    pub failed: usize,
    pub skipped: usize,
}

pub fn counts(results: &[TestResult]) -> Counts {
    Counts {
        passed: results.iter().filter(|r| r.ok && r.skipped.is_none()).count(),
        failed: results.iter().filter(|r| !r.ok).count(),
        skipped: results.iter().filter(|r| r.skipped.is_some()).count(),
    }
}

/// The line under a category's live lines.
pub fn category_footer(results: &[TestResult], ms: f64) {
    let k = counts(results);
    let fail = format!("✖ {:>4} failed", k.failed);
    line(&format!("  {} {}   {}   {}   {}", c::gray("└"), c::green(&format!("✔ {:>4} passed", k.passed)), if k.failed > 0 { c::red(&fail) } else { c::gray(&fail) }, c::gray(&format!("○ {:>4} skipped", k.skipped)), c::gray(&format!("⏱ {:>9}", format_ms(ms)))));
}

/// Every test of a category: failures first, then slowest first, with a time bar.
pub fn results_table(title: &str, results: &[TestResult], ms: f64, tint: Tint) {
    let width = results.iter().map(|r| cells(&r.name)).max().unwrap_or(30).clamp(30, 70);
    let failed = results.iter().any(|r| !r.ok);
    line("");
    line(&format!("{} {} {}", if failed { c::inverse_red(" FAIL ") } else { c::inverse_green(" PASS ") }, c::bold(&tint(title)), c::gray(&format!("({} tests · {})", results.len(), format_ms(ms)))));
    line(&c::gray(&format!("   {:<6}  {}  {}  {:>9}  Bar", "Result", fit("Group", GROUP_WIDTH), fit("Test", width), "Time")));
    let mut sorted: Vec<&TestResult> = results.iter().collect();
    sorted.sort_by(|a, b| a.ok.cmp(&b.ok).then(a.skipped.is_some().cmp(&b.skipped.is_some())).then(b.ms.partial_cmp(&a.ms).unwrap_or(std::cmp::Ordering::Equal)));
    let slowest = sorted.iter().map(|r| r.ms).fold(1.0, f64::max);
    for r in sorted {
        let tc = time_colour(r.ms);
        let name_colour: &dyn Fn(&str) -> String = if r.skipped.is_some() { &c::gray } else if r.ok { &|x: &str| x.to_string() } else { &c::red };
        let bar = "█".repeat(((r.ms / slowest) * 16.0).round().max(1.0) as usize);
        rows(vec![
            Col { text: "   ".into(), wrap: None, blank: 3, colour: None },
            Col { text: badge(r), wrap: None, blank: 6, colour: None },
            Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
            Col { text: r.group.clone(), wrap: Some(GROUP_WIDTH), blank: 0, colour: Some(&c::cyan) },
            Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
            Col { text: r.name.clone(), wrap: Some(width), blank: 0, colour: Some(name_colour) },
            Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
            Col { text: tc(&format!("{:>9}", format_ms(r.ms))), wrap: None, blank: 9, colour: None },
            Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
            Col { text: tc(&bar), wrap: None, blank: 0, colour: None },
        ]);
    }
}

fn pass_bar(ok: usize, all: usize) -> String {
    let n = if all > 0 { (((ok as f64 / all as f64) * 20.0).round() as usize).min(if ok < all { 19 } else { 20 }) } else { 0 };
    let red = if all > 0 && ok < all { 20 - n } else { 0 };
    format!("{}{}{}", c::green(&"█".repeat(n)), c::red(&"█".repeat(red)), " ".repeat(20 - n - red))
}

pub struct Category<'a> {
    pub id: &'a str,
    pub title: &'a str,
    pub tint: Tint,
    pub results: &'a [TestResult],
    pub ms: f64,
}

/// The summary box; returns the totals.
pub fn summary_table(categories: &[Category], total_ms: f64) -> Counts {
    let b = |t: &str| c::bold(&c::blue(t));
    line("");
    line(&b("┌──────────────────────────────┬────────┬────────┬────────┬────────┬─────────┬──────────────────────┬────────────┐"));
    line(&format!("{}{}{}{}{}{}{}{}{}{}{}{}{}{}{}{}{}", b("│"), c::bold(" Category                     "), b("│"), c::bold("  Pass  "), b("│"), c::bold("  Fail  "), b("│"), c::bold("  Skip  "), b("│"), c::bold("  Total "), b("│"), c::bold("  Rate   "), b("│"), c::bold(" Pass bar             "), b("│"), c::bold("    Time    "), b("│")));
    line(&b("├──────────────────────────────┼────────┼────────┼────────┼────────┼─────────┼──────────────────────┼────────────┤"));
    let mut t = Counts { passed: 0, failed: 0, skipped: 0 };
    let mut total = 0;
    for cat in categories {
        let k = counts(cat.results);
        t.passed += k.passed;
        t.failed += k.failed;
        t.skipped += k.skipped;
        total += cat.results.len();
        let rate = if k.passed + k.failed > 0 { format!("{:.1}%", k.passed as f64 / (k.passed + k.failed) as f64 * 100.0) } else { "—".into() };
        let bad = format!("{:>6}", k.failed);
        let per = cat.ms / cat.results.len().max(1) as f64;
        line(&format!(
            "{} {} {} {} {} {} {} {} {} {:>6} {} {} {} {} {} {} {}",
            b("│"), (cat.tint)(&fit(cat.title, 28)), b("│"), c::green(&format!("{:>6}", k.passed)), b("│"), if k.failed > 0 { c::red(&bad) } else { c::gray(&bad) }, b("│"), c::gray(&format!("{:>6}", k.skipped)), b("│"), cat.results.len(), b("│"),
            if k.failed > 0 { c::red(&format!("{rate:>7}")) } else { c::green(&format!("{rate:>7}")) }, b("│"), pass_bar(k.passed, k.passed + k.failed), b("│"), time_colour(per)(&format!("{:>10}", format_ms(cat.ms))), b("│")
        ));
    }
    line(&b("├──────────────────────────────┼────────┼────────┼────────┼────────┼─────────┼──────────────────────┼────────────┤"));
    let rate = if t.passed + t.failed > 0 { format!("{:.1}%", t.passed as f64 / (t.passed + t.failed) as f64 * 100.0) } else { "—".into() };
    let bad = c::bold(&format!("{:>6}", t.failed));
    line(&format!(
        "{} {} {} {} {} {} {} {} {} {} {} {} {} {} {} {} {}",
        b("│"), c::bold(&fit("Total", 28)), b("│"), c::green(&c::bold(&format!("{:>6}", t.passed))), b("│"), if t.failed > 0 { c::red(&bad) } else { c::gray(&bad) }, b("│"), c::gray(&c::bold(&format!("{:>6}", t.skipped))), b("│"), c::bold(&format!("{total:>6}")), b("│"),
        if t.failed > 0 { c::red(&c::bold(&format!("{rate:>7}"))) } else { c::green(&c::bold(&format!("{rate:>7}"))) }, b("│"), pass_bar(t.passed, t.passed + t.failed), b("│"), c::bold(&format!("{:>10}", format_ms(total_ms))), b("│")
    ));
    line(&b("└──────────────────────────────┴────────┴────────┴────────┴────────┴─────────┴──────────────────────┴────────────┘"));
    line("");
    if t.failed > 0 {
        line(&format!("{} {}", c::inverse_red(&c::bold(&format!(" ✖ {} failed ", t.failed))), c::red("Failed tests (first line of the reason):")));
        for cat in categories {
            for r in cat.results.iter().filter(|r| !r.ok) {
                let group = if r.group.is_empty() { String::new() } else { format!("{} › ", r.group) };
                line(&c::red(&format!("   • [{}] {group}{}", cat.id, r.name)));
                if let Some(reason) = r.reason.as_deref().and_then(|x| x.lines().map(str::trim).find(|l| !l.is_empty())) {
                    for part in wrap(reason, 60.max(columns().saturating_sub(8))) {
                        line(&c::gray(&format!("       {}", part.trim_end())));
                    }
                }
            }
        }
    } else {
        let skipped = if t.skipped > 0 { format!(", {} skipped", t.skipped) } else { String::new() };
        line(&c::inverse_green(&c::bold(&format!(" ✔ All tests passed ({}{skipped}) ", t.passed))));
    }
    t
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn widths_wrapping_and_names() {
        assert_eq!(cells("가나a"), 5);
        assert_eq!(fit("abc", 5), "abc  ");
        assert_eq!(fit("abcdef", 4), "abc…");
        assert_eq!(wrap("one two three", 7), vec!["one two", "three  "]);
        assert_eq!(split_name("draw: a rect", "x"), ("draw".into(), "a rect".into()));
        assert_eq!(split_name("no prefix here", "x"), ("x".into(), "no prefix here".into()));
        assert_eq!(format_ms(1500.0), "1.50 s");
    }
}
