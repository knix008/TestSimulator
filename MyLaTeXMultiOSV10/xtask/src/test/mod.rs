//! `cargo xtask test` — every MyLaTeX test, category by category, then the results and a summary.
//!
//!   cargo xtask test                         rust · samples · gui · desktop (Windows)
//!   cargo xtask test --only rust,gui         just those (comma separated)
//!   cargo xtask test --skip desktop          everything except those
//!   cargo xtask test --filter table          only the GUI / desktop checks whose name has "table"
//!
//! Categories: rust (cargo test: the LaTeX core, the typesetting desk with the real engine, the server with
//! accounts and writing together, src-tauri and xtask) · samples (all 48 in both languages are typeset without a
//! warning) · gui (the page on the program's own server in a headless Edge / Chrome: test/checks.js) ·
//! desktop (Windows: the built app with its WebView2 — the same checks, files on disk, the windows, printing
//! into a folder, the connection for other AI programs).
//! GUI_PART=k/n runs one part of the page checks (for runs side by side).
//! test-results/results.json and report.txt keep the run.
mod desktop;
mod gui;

use crate::report::{self, c, line, TestResult, Tint};
use crate::spinner::{spin, stop};
use crate::util::{self, root};
use crate::web;
use anyhow::Result;
use std::io::{BufRead, BufReader};
use std::process::Stdio;
use std::time::Instant;

pub struct Options {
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
        Category { id: "rust", title: "Rust tests", subtitle: "cargo test — the LaTeX core, typesetting with packages, PS and EPS, the server and writing together, src-tauri, xtask", tint: c::magenta, run: run_rust },
        Category { id: "samples", title: "Samples", subtitle: "the 48 samples of the start page, in Korean and English, typeset without errors or warnings", tint: c::green, run: run_samples },
        Category { id: "gui", title: "GUI · web", subtitle: "the page on its own server in a headless Edge / Chrome: start page, editing, typesetting, preview, packages, formats, menus, panels, windows, the assistant, alignment", tint: c::blue, run: gui::run },
        Category { id: "desktop", title: "Desktop · Windows", subtitle: "the built app in WebView2: the same checks, files on disk, dialog windows, printing into a folder, other AI programs", tint: c::orange, run: desktop::run },
    ]
}

pub(crate) fn tail(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().map(str::trim_end).filter(|l| !l.is_empty()).collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}

/// The Rust core as WebAssembly (the page needs it), built when its sources changed. With KEEP_WASM set the
/// last build is used as it is (while the core is being edited).
pub(crate) fn wasm(report: Report) -> bool {
    if std::env::var_os("KEEP_WASM").is_some() && root().join("public").join("latexcore.wasm").exists() {
        return true;
    }
    spin("building the Rust core as WebAssembly (when changed)…");
    let start = Instant::now();
    match web::wasm_quiet() {
        Ok(()) => true,
        Err(e) => {
            report(TestResult::fail("build", "the Rust core builds as WebAssembly (crates/latexcore-wasm)", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
            false
        }
    }
}

/// cargo test, single-threaded, each test timed from the streamed output.
fn cargo_test(args: &[&str], prefix: &str, report: Report) -> Result<()> {
    spin(&format!("compiling {prefix}… (the first run takes a while)"));
    let mut all_args = vec!["test"];
    all_args.extend_from_slice(args);
    all_args.extend_from_slice(&["--", "--test-threads=1"]);
    let mut child = util::command("cargo")
        .args(&all_args)
        .current_dir(root())
        .env("CARGO_TERM_COLOR", "never")
        .env("RUST_BACKTRACE", "0")
        .env("MYLATEX_TECTONIC", crate::kit::tectonic()?)
        .env("MYLATEX_TEST_CACHE", crate::kit::unpacked()?)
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
    let mut binary = String::new();
    let group_of = |binary: &str, name: &str| {
        let parts: Vec<&str> = name.split("::").collect();
        let inner: Vec<&str> = parts[..parts.len() - 1].iter().copied().filter(|p| *p != "tests").collect();
        let base = if binary.is_empty() { prefix.to_string() } else { format!("{prefix} › {binary}") };
        // The innermost module names the group (export::epub → epub), so it fits its column.
        match inner.last() { Some(module) => format!("{base} › {}", module.replace('_', " ")), None => base }
    };
    for l in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
        if let Some(rest) = l.strip_prefix("test ") {
            if let Some((name, outcome)) = rest.rsplit_once(" ... ") {
                let ms = last.elapsed().as_secs_f64() * 1000.0;
                last = Instant::now();
                let short = name.rsplit("::").next().unwrap_or(name).replace('_', " ");
                match outcome.trim() {
                    "ok" => report(TestResult::pass(&group_of(&binary, name), &short, ms)),
                    "ignored" => report(TestResult { skipped: Some("ignored".into()), ..TestResult::pass(&group_of(&binary, name), &short, ms) }),
                    _ => failed.push((group_of(&binary, name), name.to_string(), ms)),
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
        // "     Running tests\office_files.rs (…)": the integration test file, as a group.
        if let Some(rest) = l.trim().strip_prefix("Running ") {
            binary = rest.split_whitespace().next().unwrap_or("").replace('\\', "/").rsplit('/').next().unwrap_or("").trim_end_matches(".rs").to_string();
            if binary == "lib" || binary == "main" {
                binary.clear();
            }
        }
    }
    let status = child.wait()?;
    let stderr_text = err_thread.join().unwrap_or_default();
    for (group, name, ms) in &failed {
        let text = failure_text.get(name).map(|v| v.join("\n")).unwrap_or_else(|| "FAILED".into());
        let short = name.rsplit("::").next().unwrap_or(name).replace('_', " ");
        report(TestResult::fail(group, &short, *ms, &text));
    }
    if !status.success() && failed.is_empty() {
        let errors: Vec<&str> = stderr_text.lines().filter(|l| l.starts_with("error")).take(12).collect();
        report(TestResult::fail(prefix, "compiles", 0.0, &if errors.is_empty() { tail(&stderr_text, 12) } else { errors.join("\n") }));
    }
    // A warning is a defect too (the build must be clean).
    let warnings: Vec<&str> = stderr_text.lines().filter(|l| l.starts_with("warning") && !l.contains("generated") && !l.contains("profiles for the non root package")).take(8).collect();
    report(if warnings.is_empty() { TestResult::pass(prefix, "builds without warnings", 0.0) } else { TestResult::fail(prefix, "builds without warnings", 0.0, &warnings.join(" | ")) });
    Ok(())
}

/// Every sample in both languages: crates/texbuild/examples/samples.rs, a row for each.
fn run_samples(report: Report, _: &Options) -> Result<()> {
    spin("typesetting the samples…");
    let mut child = crate::kit::checker(&[])?.stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
    let mut rows = 0;
    for l in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
        let mut w = l.split_whitespace();
        let ok = match w.next() { Some("ok") => true, Some("BAD") => false, _ => continue };
        let id = w.next().unwrap_or("").to_string();
        let what = w.next().unwrap_or("").to_string();
        let ms = l.split(" p ").nth(1).and_then(|r| r.trim().split(' ').next()?.parse::<f64>().ok()).unwrap_or(0.0) * 1000.0;
        rows += 1;
        let (group, name) = if id == "menus" { ("menus", format!("the packages of the menus, {what}")) } else { (if what == "ko" { "Korean" } else { "English" }, id) };
        report(if ok { TestResult::pass(group, &name, ms) } else { TestResult::fail(group, &name, ms, l.split(" · ").skip(1).collect::<Vec<_>>().join(" · ").as_str()) });
        spin("typesetting the samples…");
    }
    child.wait()?;
    if rows < 80 {
        report(TestResult::fail("samples", "all of them ran", 0.0, &format!("only {rows} ran")));
    }
    Ok(())
}

fn run_rust(report: Report, _: &Options) -> Result<()> {
    cargo_test(&["-p", "latexcore"], "core", report)?;
    cargo_test(&["-p", "texbuild"], "typesetting", report)?;
    cargo_test(&["-p", "mylatex-server"], "server", report)?;
    cargo_test(&["-p", "mylatex"], "desktop", report)?;
    cargo_test(&["--manifest-path", "xtask/Cargo.toml"], "xtask", report)
}

/// test/checks.js, as the page runs it: names() and run(i).
pub(crate) const CHECKS_FILE: &str = "test/checks.js";
/// The checks as a module the page can load wherever it runs (the built app has no test/ folder).
pub(crate) fn load_checks(page: &mut crate::cdp::Page) -> Result<()> {
    load_checks_of(page, CHECKS_FILE)
}
pub(crate) fn load_checks_of(page: &mut crate::cdp::Page, checks: &str) -> Result<()> {
    for (file, name) in [("test/align.js", "__align"), (checks, "__checks")] {
        let text = std::fs::read_to_string(root().join(file))?;
        page.eval(&format!("const u = URL.createObjectURL(new Blob([{}], {{ type: 'text/javascript' }})); globalThis.{name} = await import(u); return true;", crate::cdp::lit(&text)))?;
    }
    Ok(())
}

/// `GUI_PART=2/5`: only the second fifth of the checks, in their usual order, so several runs side by
/// side (each with a browser and a server of its own) go through all of them sooner.
fn part_of(count: usize, part: Option<&str>) -> std::ops::Range<usize> {
    let numbers = part.and_then(|p| p.split_once('/')).and_then(|(k, n)| Some((k.parse::<usize>().ok()?, n.parse::<usize>().ok()?)));
    match numbers {
        Some((k, n)) if k >= 1 && k <= n => count * (k - 1) / n..count * k / n,
        _ => 0..count,
    }
}

/// Runs the checks of test/checks.js in `page` (already loaded as `globalThis.__checks`), each
/// reported as it finishes; the page's console errors are a check of their own at the end.
pub(crate) fn run_page_checks(page: &mut crate::cdp::Page, filter: Option<&str>, report: Report, label: &str) -> Result<()> {
    let part = std::env::var("GUI_PART").ok();
    run_checks(page, filter, report, label, part.as_deref())
}
/// The same, all of them whatever GUI_PART says (they build on each other).
pub(crate) fn run_all_checks(page: &mut crate::cdp::Page, filter: Option<&str>, report: Report, label: &str) -> Result<()> {
    run_checks(page, filter, report, label, None)
}
fn run_checks(page: &mut crate::cdp::Page, filter: Option<&str>, report: Report, label: &str, part: Option<&str>) -> Result<()> {
    let names: Vec<String> = serde_json::from_value(page.eval("return globalThis.__checks.names();")?)?;
    let part = part_of(names.len(), part);
    for (i, name) in names.iter().enumerate() {
        if !part.contains(&i) || filter.is_some_and(|f| !f.split('|').any(|p| name.contains(p))) {
            continue;
        }
        spin(&format!("{label}: {name}…"));
        let (group, short) = name.split_once(" › ").unwrap_or(("general", name));
        let start = Instant::now();
        match page.eval(&format!("return globalThis.__checks.run({i});")) {
            Ok(v) if v["skipped"].is_string() => report(TestResult { skipped: v["skipped"].as_str().map(String::from), ..TestResult::pass(group, short, 0.0) }),
            Ok(v) if v["ok"].as_bool() == Some(true) => report(TestResult::pass(group, short, v["ms"].as_f64().unwrap_or(0.0))),
            Ok(v) => report(TestResult::fail(group, short, v["ms"].as_f64().unwrap_or(0.0), v["reason"].as_str().unwrap_or("failed"))),
            Err(e) => report(TestResult::fail(group, short, start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}"))),
        }
    }
    let errors = page.eval("return (globalThis.__mylatexErrors ?? []).slice();").ok().and_then(|v| serde_json::from_value::<Vec<String>>(v).ok()).unwrap_or_default();
    let mut all = page.errors.clone();
    all.extend(errors);
    // (Not an error: the browser measures the rest in the next frame.)
    all.retain(|e| !e.contains("ResizeObserver loop"));
    report(if all.is_empty() { TestResult::pass("console", "no errors in the console", 0.0) } else { TestResult::fail("console", "no errors in the console", 0.0, &all.join(" | ")) });
    Ok(())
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
            anyhow::bail!("unknown category: {} (rust, samples, gui, desktop)", unknown.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", "));
        }
        selected = all.iter().map(|c| c.id).filter(|id| only.iter().any(|o| o == id)).collect();
    }
    if let Some(skip) = list("skip") {
        selected.retain(|id| !skip.iter().any(|s| s == id));
    }
    let options = Options { filter: list("filter").and_then(|v| v.into_iter().next()) };
    std::fs::create_dir_all(root().join("test-results"))?;

    crate::term::prepare();
    let total = Instant::now();
    line("");
    line(&format!("{} {}", c::inverse_blue(&c::bold(" MyLaTeX tests ")), c::gray(&util::iso_now())));
    line(&c::gray(&format!("  categories: {}   (cargo xtask test --only rust,gui · --skip desktop · --filter name)", selected.join(", "))));

    let mut done: Vec<(&Category, Vec<TestResult>, f64)> = Vec::new();
    for cat in all.iter().filter(|c| selected.contains(&c.id)) {
        line("");
        line(&format!("{} {}", (cat.tint)("▌"), c::bold(&(cat.tint)(cat.title))));
        for part in report::wrap(cat.subtitle, crate::term::columns().saturating_sub(2)) {
            line(&c::gray(&format!("  {}", part.trim_end())));
        }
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
    let heading = " Results (by category · failures first · slowest first) ";
    line(&c::bold(&c::blue(&format!("━━━━{heading}{}", "━".repeat(crate::term::columns().min(140).saturating_sub(4 + heading.chars().count()))))));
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
    std::fs::write(root().join("test-results").join("report.txt"), format!("MyLaTeX test report — {}\n\n{transcript}\n", util::iso_now()))?;
    line(&c::gray("  Details: test-results/results.json · test-results/report.txt"));
    std::process::exit(if totals.failed > 0 { 1 } else { 0 });
}

#[cfg(test)]
mod tests {
    fn read(folder: &std::path::Path, end: &str, out: &mut String) {
        for e in std::fs::read_dir(folder).unwrap().flatten() {
            if e.path().is_dir() { read(&e.path(), end, out) } else if e.path().extension().is_some_and(|x| x == end) { out.push_str(&std::fs::read_to_string(e.path()).unwrap()) }
        }
    }
    /// Nothing the desktop program offers its page is forgotten by the page, and nothing the page asks for is missing.
    #[test]
    fn the_page_and_the_program_know_each_other() {
        let root = crate::util::root();
        let lib = std::fs::read_to_string(root.join("src-tauri/src/lib.rs")).unwrap();
        let list = lib.split_once("generate_handler![").unwrap().1.split_once(']').unwrap().0;
        let offered: Vec<&str> = list.split(',').map(|x| x.trim().rsplit("::").next().unwrap()).filter(|x| !x.is_empty()).collect();
        let mut page = String::new();
        read(&root.join("src"), "js", &mut page);
        let unused: Vec<_> = offered.iter().filter(|x| !page.contains(&format!("'{x}'"))).collect();
        assert!(offered.len() > 40 && unused.is_empty(), "nobody calls {unused:?}");
        let missing: Vec<&str> = page.split("invoke('").skip(1).filter_map(|x| x.split('\'').next()).filter(|x| !x.contains([':', '|', '$']) && !offered.contains(x)).collect();
        assert!(missing.is_empty(), "the program has no {missing:?}");
    }
    /// The commands that only the program has are pressed by the desktop checks.
    #[test]
    fn the_programs_own_commands_are_checked() {
        let root = crate::util::root();
        let checks = std::fs::read_to_string(root.join("test/checks.js")).unwrap();
        let list = checks.split_once("ELSEWHERE = [").unwrap().1.split_once(']').unwrap().0;
        let other = std::fs::read_to_string(root.join("xtask/src/test/desktop.rs")).unwrap() + &std::fs::read_to_string(root.join("test/accounts.js")).unwrap();
        for id in list.split(',').map(|x| x.trim().trim_matches('\'')) {
            assert!(other.contains(&format!("act('{id}')")), "nothing presses {id}");
        }
    }
    #[test]
    fn a_part_of_the_checks() {
        assert_eq!(super::part_of(10, Some("2/5")), 2..4);
        assert_eq!(super::part_of(10, Some("6/5")), 0..10);
        assert_eq!(super::part_of(10, None), 0..10);
    }
}
