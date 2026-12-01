//! `cargo xtask test` — every MySVGEditor test, category by category, then the results and a summary.
//!
//!   cargo xtask test                         unit · rust · gui · desktop (Windows)
//!   cargo xtask test --only unit,rust        just those (comma separated)
//!   cargo xtask test --skip desktop          everything except those
//!   cargo xtask test --shots                 GUI screenshots in test-results/gui/
//!   cargo xtask test --only gui --filter knife   GUI checks whose name contains "knife"
//!
//! Categories: unit (the JavaScript modules in a headless browser: the Rust core through WebAssembly,
//! matrices, paths, colours, history, settings, shapes, the app's data) · rust (cargo test:
//! crates/svgcore, src-tauri and xtask) · gui (a fresh web build in a headless Edge / Chrome, real
//! mouse and keys) · desktop (Windows: the built app — windows, printing into PDF files, the Rust
//! side's export, geometry, launch arguments). test-results/results.json and report.txt keep the run.
mod desktop;
mod gui;

use crate::cdp::{self, Browser};
use crate::report::{self, c, line, TestResult, Tint};
use crate::serve::{self, Site};
use crate::spinner::{spin, stop};
use crate::util::{self, root};
use crate::web;
use anyhow::Result;
use std::io::{BufRead, BufReader};
use std::process::Stdio;
use std::time::Instant;

pub struct Options {
    pub shots: bool,
    pub filter: Option<String>,
}

type Report<'a> = &'a mut dyn FnMut(TestResult);

struct Category {
    id: &'static str,
    title: &'static str,
    subtitle: &'static str,
    tint: Tint,
    run: fn(Report, &Options) -> Result<()>,
}

fn categories() -> Vec<Category> {
    vec![
        Category { id: "unit", title: "Unit tests", subtitle: "the JavaScript modules in a headless browser — the Rust core through WebAssembly: matrices, paths, nodes, shapes; colours, history, settings, the app's data", tint: c::purple, run: run_unit },
        Category { id: "rust", title: "Rust tests", subtitle: "cargo test — crates/svgcore (paths, booleans, curve fitting, stroke, trace, SVG text, colours, shapes, samples, Markdown, picture files), src-tauri and xtask", tint: c::magenta, run: run_rust },
        Category { id: "gui", title: "GUI · web", subtitle: "a fresh web build in a headless Edge / Chrome with real mouse and keys: drawing, selecting, paths, text, panels, export, layout", tint: c::blue, run: gui::run },
        Category { id: "desktop", title: "Desktop · Windows", subtitle: "the built app: its windows, printing through WebView2 into PDF files, the Rust side (export, booleans, clean up, pictures, launch arguments)", tint: c::orange, run: desktop::run },
    ]
}

fn tail(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().map(str::trim_end).filter(|l| !l.is_empty()).collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}

/// The Rust core as WebAssembly (the page needs it), built when its sources changed.
pub(crate) fn wasm(report: Report) -> bool {
    spin("building the Rust core as WebAssembly (when changed)…");
    let start = Instant::now();
    match web::wasm_quiet() {
        Ok(()) => true,
        Err(e) => {
            report(TestResult::fail("build", "the Rust core builds as WebAssembly (crates/svgwasm)", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
            false
        }
    }
}

/// The JavaScript unit tests (test/unit/*.test.js) in a headless browser, served from the sources.
fn run_unit(report: Report, _: &Options) -> Result<()> {
    if !wasm(report) {
        return Ok(());
    }
    spin("starting a headless browser for the unit tests…");
    let server = serve::start(Site::Sources { tests: true }, 0)?;
    let (_browser, mut page) = Browser::launch(1200, 800)?;
    page.send("Page.navigate", serde_json::json!({ "url": format!("{}test/unit/index.html", server.url) }))?;
    spin("running the unit tests…");
    page.wait_for("window.__unit && window.__unit.done", 60_000)?;
    let unit = page.eval("return window.__unit;")?;
    if let Some(error) = unit["error"].as_str() {
        report(TestResult::fail("unit", "the test files load", 0.0, error));
    }
    for r in unit["results"].as_array().cloned().unwrap_or_default() {
        let file = r["file"].as_str().unwrap_or("");
        let (group, name) = report::split_name(r["name"].as_str().unwrap_or(""), "");
        let group = if group.is_empty() { file.to_string() } else { format!("{file} › {group}") };
        let ms = r["ms"].as_f64().unwrap_or(0.0);
        report(if r["ok"].as_bool() == Some(true) { TestResult::pass(&group, &name, ms) } else { TestResult::fail(&group, &name, ms, r["reason"].as_str().unwrap_or("failed")) });
    }
    // The development server (cargo xtask start / serve) serves the sources as they are: the app
    // starts from them with no build step, the guide included.
    spin("starting the app from the sources…");
    let start = Instant::now();
    let dev = page.goto_app(&server.url).and_then(|_| {
        page.send("Page.navigate", serde_json::json!({ "url": format!("{}?view=guide", server.url) }))?;
        page.wait_for("document.querySelector('.guide-toc-list li') && document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')", 15_000)
    });
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    report(match dev {
        Ok(()) => TestResult::pass("dev server", "the app and the guide start from the sources (no build step)", ms),
        Err(e) => TestResult::fail("dev server", "the app and the guide start from the sources (no build step)", ms, &format!("{e:#}")),
    });
    report(if page.errors.is_empty() { TestResult::pass("unit", "no errors in the console", 0.0) } else { TestResult::fail("unit", "no errors in the console", 0.0, &page.errors.join(" | ")) });
    Ok(())
}

/// cargo test, single-threaded, each test timed from the streamed output.
fn cargo_test(manifest: &str, prefix: &str, report: Report) -> Result<()> {
    spin(&format!("compiling {prefix}… (the first run takes a while)"));
    let mut child = util::command("cargo")
        .args(["test", "--manifest-path", manifest, "--", "--test-threads=1"])
        .current_dir(root())
        .env("CARGO_TERM_COLOR", "never")
        .env("RUST_BACKTRACE", "0")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let stderr = child.stderr.take().unwrap();
    let prefix_owned = prefix.to_string();
    let err_thread = std::thread::spawn(move || {
        let mut all = String::new();
        for l in BufReader::new(stderr).lines().map_while(Result::ok) {
            if let Some(rest) = l.trim().strip_prefix("Compiling ") {
                spin(&format!("compiling {prefix_owned}… {}", rest.split_whitespace().next().unwrap_or("")));
            } else if l.trim().starts_with("Running ") {
                spin(&format!("running {prefix_owned} tests…"));
            }
            all.push_str(&l);
            all.push('\n');
        }
        all
    });
    let mut last = Instant::now();
    let mut failed: Vec<(String, String, f64)> = Vec::new();
    let mut failure_text: std::collections::HashMap<String, Vec<String>> = Default::default();
    let mut current: Option<String> = None;
    let group_of = |name: &str| {
        let parts: Vec<&str> = name.split("::").collect();
        let inner: Vec<&str> = parts[..parts.len() - 1].iter().copied().filter(|p| *p != "tests").collect();
        if inner.is_empty() { prefix.to_string() } else { format!("{prefix} › {}", inner.join("::")) }
    };
    for l in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
        if let Some(rest) = l.strip_prefix("test ") {
            if let Some((name, outcome)) = rest.rsplit_once(" ... ") {
                let ms = last.elapsed().as_secs_f64() * 1000.0;
                last = Instant::now();
                let short = name.rsplit("::").next().unwrap_or(name).replace('_', " ");
                match outcome.trim() {
                    "ok" => report(TestResult::pass(&group_of(name), &short, ms)),
                    "ignored" => report(TestResult { skipped: Some("ignored".into()), ..TestResult::pass(&group_of(name), &short, ms) }),
                    _ => failed.push((name.to_string(), short, ms)),
                }
                continue;
            }
        }
        if l.starts_with("running ") {
            last = Instant::now();
        }
        if let Some(name) = l.strip_prefix("---- ").and_then(|r| r.strip_suffix(" stdout ----")) {
            current = Some(name.to_string());
            continue;
        }
        if l.starts_with("failures:") || l.starts_with("test result:") {
            current = None;
        }
        if let Some(name) = &current {
            if !l.trim().is_empty() {
                failure_text.entry(name.clone()).or_default().push(l.clone());
            }
        }
    }
    let status = child.wait()?;
    let stderr_text = err_thread.join().unwrap_or_default();
    for (name, short, ms) in &failed {
        let text = failure_text.get(name).map(|v| v.join("\n")).unwrap_or_else(|| "FAILED".into());
        report(TestResult::fail(&group_of(name), short, *ms, &text));
    }
    if !status.success() && failed.is_empty() {
        let errors: Vec<&str> = stderr_text.lines().filter(|l| l.starts_with("error")).take(12).collect();
        report(TestResult::fail(prefix, "compiles", 0.0, &if errors.is_empty() { tail(&stderr_text, 12) } else { errors.join("\n") }));
    }
    Ok(())
}

fn run_rust(report: Report, _: &Options) -> Result<()> {
    cargo_test("crates/svgcore/Cargo.toml", "core", report)?;
    cargo_test("src-tauri/Cargo.toml", "desktop", report)?;
    cargo_test("xtask/Cargo.toml", "xtask", report)?;
    Ok(())
}

/// A check of the GUI or desktop tests.
pub(crate) struct Check<C> {
    pub name: &'static str,
    pub run: fn(&mut C) -> Result<()>,
}

/// Runs checks in order, each reported as it finishes (`fail_shot` takes a picture on a failure).
pub(crate) fn run_checks<C>(ctx: &mut C, checks: Vec<Check<C>>, filter: Option<&str>, report: Report, label: &str, mut fail_shot: impl FnMut(&mut C, usize)) {
    let mut n = 0;
    for check in checks {
        if filter.is_some_and(|f| !check.name.contains(f)) {
            continue;
        }
        n += 1;
        spin(&format!("{label}: {}…", check.name));
        let start = Instant::now();
        let outcome = (check.run)(ctx);
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        let (group, name) = report::split_name(check.name, "general");
        match outcome {
            Ok(()) => report(TestResult::pass(&group, &name, ms)),
            Err(e) => {
                let reason = format!("{e:#}");
                report(TestResult::fail(&group, &name, ms, reason.lines().next().unwrap_or("")));
                fail_shot(ctx, n);
            }
        }
    }
}

/// `cargo xtask test …`
pub fn main(args: &[String]) -> Result<()> {
    let list = |name: &str| -> Option<Vec<String>> {
        let i = args.iter().position(|a| a == &format!("--{name}") || a.starts_with(&format!("--{name}=")))?;
        let value = if args[i].contains('=') { args[i].split_once('=').unwrap().1.to_string() } else { args.get(i + 1).cloned().unwrap_or_default() };
        Some(value.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect())
    };
    let all = categories();
    let mut selected: Vec<&str> = all.iter().map(|c| c.id).filter(|id| *id != "desktop" || cfg!(windows)).collect();
    if let Some(only) = list("only") {
        let unknown: Vec<&String> = only.iter().filter(|o| !all.iter().any(|c| c.id == o.as_str())).collect();
        if !unknown.is_empty() {
            anyhow::bail!("unknown category: {} (unit, rust, gui, desktop)", unknown.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", "));
        }
        selected = all.iter().map(|c| c.id).filter(|id| only.iter().any(|o| o == id)).collect();
    }
    if let Some(skip) = list("skip") {
        selected.retain(|id| !skip.iter().any(|s| s == id));
    }
    let options = Options { shots: args.iter().any(|a| a == "--shots"), filter: list("filter").and_then(|v| v.into_iter().next()) };
    std::fs::create_dir_all(root().join("test-results"))?;

    let total = Instant::now();
    line("");
    line(&format!("{} {}", c::inverse_blue(&c::bold(" MySVGEditor tests ")), c::gray(&util::iso_now())));
    line(&c::gray(&format!("  categories: {}   (cargo xtask test --only unit,rust · --skip desktop · --shots · --filter name)", selected.join(", "))));

    let mut done: Vec<(&Category, Vec<TestResult>, f64)> = Vec::new();
    for cat in all.iter().filter(|c| selected.contains(&c.id)) {
        line("");
        line(&format!("{} {} {}", (cat.tint)("▌"), c::bold(&(cat.tint)(cat.title)), c::gray(&format!("— {}", cat.subtitle))));
        report::live_header();
        let mut results: Vec<TestResult> = Vec::new();
        let start = Instant::now();
        {
            let mut push = |r: TestResult| {
                results.push(r.clone());
                report::live_row(&r, results.len(), start.elapsed().as_secs_f64() * 1000.0, cat.tint);
            };
            if let Err(e) = (cat.run)(&mut push, &options) {
                push(TestResult::fail("runner", "runner error", 0.0, &format!("{e:#}")));
            }
        }
        stop();
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        report::category_footer(&results, ms);
        done.push((cat, results, ms));
    }
    stop();
    line("");
    line(&c::bold(&c::blue(&format!("{} Results (by category · failures first · slowest first) {}", "━".repeat(4), "━".repeat(60)))));
    for (cat, results, ms) in &done {
        report::results_table(cat.title, results, *ms, cat.tint);
    }
    let cats: Vec<report::Category> = done.iter().map(|(cat, results, ms)| report::Category { id: cat.id, title: cat.title, tint: cat.tint, results, ms: *ms }).collect();
    let totals = report::summary_table(&cats, total.elapsed().as_secs_f64() * 1000.0);
    let json = serde_json::json!({
        "date": util::iso_now(),
        "selected": selected,
        "passed": totals.passed, "failed": totals.failed, "skipped": totals.skipped,
        "categories": done.iter().map(|(cat, results, ms)| {
            let k = report::counts(results);
            serde_json::json!({ "id": cat.id, "title": cat.title, "ms": ms.round(), "passed": k.passed, "failed": k.failed, "results": results })
        }).collect::<Vec<_>>(),
    });
    std::fs::write(root().join("test-results").join("results.json"), serde_json::to_string_pretty(&json)?)?;
    let transcript = report::TRANSCRIPT.lock().unwrap().join("\n");
    std::fs::write(root().join("test-results").join("report.txt"), format!("MySVGEditor test report — {}\n\n{transcript}\n", util::iso_now()))?;
    line(&c::gray("  Details: test-results/results.json · test-results/report.txt"));
    std::process::exit(if totals.failed > 0 { 1 } else { 0 });
}

/// What the GUI and desktop checks share.
pub(crate) fn expect(cond: bool, message: impl FnOnce() -> String) -> Result<()> {
    if cond {
        Ok(())
    } else {
        anyhow::bail!(message())
    }
}

pub(crate) use cdp::sleep as wait;
