//! How test results look: coloured, in columns that line up, in English. Names are never cut: a
//! long one wraps inside its own column.
//!
//!   live line   Elapsed · # · Result · Time · Group · Test          (as each test finishes)
//!   results     Result · Group · Test · Time · Bar                    (per category: failures first, then slowest)
//!   summary     Category · Pass · Fail · Skip · Total · Rate · Pass bar · Time   (a box)
//!   failed      # · Category · Group · Test and, under it, the reason
//!
//! The columns take the width of the terminal (term.rs); colours are on unless NO_COLOR is set.
use serde::Serialize;
use crate::term::columns;
use std::io::Write;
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

/// The report is in English: letters of other scripts, as in a quoted text of a document, are shown as ‹ko›.
pub fn english(text: &str) -> String {
    let other = |c: char| matches!(c as u32, 0x1100..=0x11ff | 0x2e80..=0x9fff | 0xac00..=0xd7ff | 0xf900..=0xfaff);
    let mut out = String::new();
    let mut inside = false;
    for c in text.chars() {
        if other(c) {
            if !inside {
                out.push_str("‹ko›");
            }
            inside = true;
        } else {
            inside = false;
            out.push(c);
        }
    }
    out
}

impl TestResult {
    pub fn pass(group: &str, name: &str, ms: f64) -> Self {
        TestResult { group: english(group), name: english(name), ok: true, skipped: None, ms, reason: None }
    }
    pub fn fail(group: &str, name: &str, ms: f64, reason: &str) -> Self {
        TestResult { group: english(group), name: english(name), ok: false, skipped: None, ms, reason: Some(english(reason)) }
    }
}

fn colour_on() -> bool {
    std::env::var_os("NO_COLOR").is_none()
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

/// The width of the Group column (a little less in a narrow terminal).
fn group_width() -> usize {
    if columns() < 110 { 16 } else { 24 }
}
const LIVE_FIXED: usize = 2 + 9 + 2 + 4 + 2 + 6 + 2 + 9 + 2 + 2;

pub fn live_header() {
    line(&c::gray(&format!("  {:>9}  {:>4}  {:<6}  {:>9}  {}  Test", "Elapsed", "#", "Result", "Time", fit("Group", group_width()))));
}

/// One finished test, as it finishes.
pub fn live_row(r: &TestResult, count: usize, elapsed_ms: f64, tint: Tint) {
    let name_width = 24.max(columns().saturating_sub(LIVE_FIXED + group_width()));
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
        Col { text: r.group.clone(), wrap: Some(group_width()), blank: 0, colour: Some(&c::cyan) },
        Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
        Col { text: format!("{}{skip_note}", r.name), wrap: Some(name_width), blank: 0, colour: Some(name_colour) },
    ]);
    if !r.ok {
        if let Some(reason) = &r.reason {
            // Under the name, in its column.
            for text in reason.lines().map(str::trim).filter(|l| !l.is_empty()).take(8) {
                for part in wrap(text, name_width) {
                    line(&format!("{}{}", " ".repeat(LIVE_FIXED + group_width()), c::yellow(part.trim_end())));
                }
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
    let bars = if columns() < 110 { 0 } else { 16 };
    let most = columns().saturating_sub(3 + 6 + 2 + group_width() + 2 + 2 + 9 + 2 + bars).max(24);
    let width = results.iter().map(|r| cells(&r.name)).max().unwrap_or(30).clamp(24, most);
    let failed = results.iter().any(|r| !r.ok);
    line("");
    line(&format!("{} {} {}", if failed { c::inverse_red(" FAIL ") } else { c::inverse_green(" PASS ") }, c::bold(&tint(title)), c::gray(&format!("({} tests · {})", results.len(), format_ms(ms)))));
    line(&c::gray(&format!("   {:<6}  {}  {}  {:>9}  {}", "Result", fit("Group", group_width()), fit("Test", width), "Time", if bars > 0 { "Bar" } else { "" })));
    let mut sorted: Vec<&TestResult> = results.iter().collect();
    sorted.sort_by(|a, b| a.ok.cmp(&b.ok).then(a.skipped.is_some().cmp(&b.skipped.is_some())).then(b.ms.partial_cmp(&a.ms).unwrap_or(std::cmp::Ordering::Equal)));
    let slowest = sorted.iter().map(|r| r.ms).fold(1.0, f64::max);
    for r in sorted {
        let tc = time_colour(r.ms);
        let name_colour: &dyn Fn(&str) -> String = if r.skipped.is_some() { &c::gray } else if r.ok { &|x: &str| x.to_string() } else { &c::red };
        let bar = if bars > 0 { "█".repeat(((r.ms / slowest) * bars as f64).round().max(1.0) as usize) } else { String::new() };
        rows(vec![
            Col { text: "   ".into(), wrap: None, blank: 3, colour: None },
            Col { text: badge(r), wrap: None, blank: 6, colour: None },
            Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
            Col { text: r.group.clone(), wrap: Some(group_width()), blank: 0, colour: Some(&c::cyan) },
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

/// The summary box; returns the totals. Without the pass bar where the terminal is too narrow for it.
pub fn summary_table(categories: &[Category], total_ms: f64) -> Counts {
    let b = |t: &str| c::bold(&c::blue(t));
    let bars = columns() >= 121;
    let title = if columns() >= 98 { 28 } else { 20 };
    let mut widths = vec![title, 6, 6, 6, 6, 7];
    if bars {
        widths.push(20);
    }
    widths.push(10);
    let rule = |left: &str, mid: &str, right: &str| line(&b(&format!("{left}{}{right}", widths.iter().map(|w| "─".repeat(w + 2)).collect::<Vec<_>>().join(mid))));
    let row = |parts: Vec<String>| line(&format!("{0} {1} {0}", b("│"), parts.join(&format!(" {} ", b("│")))));
    let cells_of = |name: String, k: &Counts, all: usize, time: String, strong: bool| {
        let heavy = |t: String| if strong { c::bold(&t) } else { t };
        let ran = k.passed + k.failed;
        let rate = format!("{:>7}", if ran > 0 { format!("{:.1}%", k.passed as f64 / ran as f64 * 100.0) } else { "—".into() });
        let mut parts = vec![
            name,
            c::green(&heavy(format!("{:>6}", k.passed))),
            if k.failed > 0 { c::red(&heavy(format!("{:>6}", k.failed))) } else { c::gray(&heavy(format!("{:>6}", k.failed))) },
            c::gray(&heavy(format!("{:>6}", k.skipped))),
            heavy(format!("{all:>6}")),
            if k.failed > 0 { c::red(&heavy(rate)) } else { c::green(&heavy(rate)) },
        ];
        if bars {
            parts.push(pass_bar(k.passed, ran));
        }
        parts.push(time);
        parts
    };
    line("");
    rule("┌", "┬", "┐");
    let mut head = vec![fit("Category", title), format!("{:>6}", "Pass"), format!("{:>6}", "Fail"), format!("{:>6}", "Skip"), format!("{:>6}", "Total"), format!("{:>7}", "Rate")];
    if bars {
        head.push(fit("Pass bar", 20));
    }
    head.push(format!("{:>10}", "Time"));
    row(head.iter().map(|h| c::bold(h)).collect());
    rule("├", "┼", "┤");
    let mut t = Counts { passed: 0, failed: 0, skipped: 0 };
    let mut total = 0;
    for cat in categories {
        let k = counts(cat.results);
        t.passed += k.passed;
        t.failed += k.failed;
        t.skipped += k.skipped;
        total += cat.results.len();
        let per = cat.ms / cat.results.len().max(1) as f64;
        row(cells_of((cat.tint)(&fit(cat.title, title)), &k, cat.results.len(), time_colour(per)(&format!("{:>10}", format_ms(cat.ms))), false));
    }
    rule("├", "┼", "┤");
    row(cells_of(c::bold(&fit("Total", title)), &t, total, c::bold(&format!("{:>10}", format_ms(total_ms))), true));
    rule("└", "┴", "┘");
    line("");
    if t.failed > 0 {
        failed_table(categories, t.failed);
    } else {
        let skipped = if t.skipped > 0 { format!(", {} skipped", t.skipped) } else { String::new() };
        line(&c::inverse_green(&c::bold(&format!(" ✔ All tests passed ({}{skipped}) ", t.passed))));
    }
    t
}

/// The failed tests in columns, the first line of the reason under each name.
fn failed_table(categories: &[Category], failed: usize) {
    line(&format!("{} {}", c::inverse_red(&c::bold(&format!(" ✖ {failed} failed "))), c::red("Failed tests and the first line of the reason")));
    let lead = 3 + 3 + 2 + 8 + 2 + group_width() + 2;
    let width = columns().saturating_sub(lead).max(24);
    line(&c::gray(&format!("   {:>3}  {:<8}  {}  Test", "#", "Category", fit("Group", group_width()))));
    let mut n = 0;
    for cat in categories {
        for r in cat.results.iter().filter(|r| !r.ok) {
            n += 1;
            rows(vec![
                Col { text: format!("   {}  ", c::red(&format!("{n:>3}"))), wrap: None, blank: 8, colour: None },
                Col { text: (cat.tint)(&format!("{:<8}", cat.id)), wrap: None, blank: 8, colour: None },
                Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
                Col { text: r.group.clone(), wrap: Some(group_width()), blank: 0, colour: Some(&c::cyan) },
                Col { text: "  ".into(), wrap: None, blank: 2, colour: None },
                Col { text: r.name.clone(), wrap: Some(width), blank: 0, colour: Some(&c::red) },
            ]);
            if let Some(reason) = r.reason.as_deref().and_then(|x| x.lines().map(str::trim).find(|l| !l.is_empty())) {
                for part in wrap(reason, width) {
                    line(&format!("{}{}", " ".repeat(lead), c::yellow(part.trim_end())));
                }
            }
        }
    }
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
        assert_eq!(format_ms(1500.0), "1.50 s");
    }

    /// Every line of the report fits the terminal, and the columns of the box stand under each other.
    #[test]
    fn the_report_lines_up() {
        let mut results = vec![TestResult::pass("cmd sheet", "sh.sum: adds the numbers above", 12.0), TestResult::pass("a group with a rather long name of its own", &"a long name that goes on ".repeat(12), 6200.0)];
        results.push(TestResult::fail("cmd word", "bold: makes the text bold", 340.0, "timed out waiting for the bold text\nand a second line of the reason"));
        live_header();
        for (i, r) in results.iter().enumerate() {
            live_row(r, i + 1, 1000.0 * i as f64, c::blue);
        }
        results_table("GUI · web", &results, 6552.0, c::blue);
        summary_table(&[Category { id: "gui", title: "GUI · web", tint: c::blue, results: &results, ms: 6552.0 }, Category { id: "desktop", title: "Desktop · Windows", tint: c::orange, results: &results[..2], ms: 712.0 }], 7264.0);
        let lines = TRANSCRIPT.lock().unwrap().clone();
        for l in &lines {
            assert!(cells(l) <= columns(), "{} cells in {}: {l}", cells(l), columns());
        }
        let edges = |l: &str| l.char_indices().filter(|(_, ch)| "│┌┬┐├┼┤└┴┘".contains(*ch)).map(|(at, _)| cells(&l[..at])).collect::<Vec<_>>();
        let box_lines: Vec<_> = lines.iter().filter(|l| l.starts_with(['│', '┌', '├', '└'])).map(|l| edges(l)).collect();
        assert!(box_lines.len() == 8 && box_lines.iter().all(|e| *e == box_lines[0]), "{box_lines:?}");
        assert!(lines.iter().all(|l| l.is_ascii() || !l.chars().any(|c| ('가'..='힣').contains(&c))));
    }
}
