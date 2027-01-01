//! `cargo xtask test` — every MyOmniDocs test, category by category, then the results and a summary.
//!
//!   cargo xtask test                         rust · gui · desktop (Windows)
//!   cargo xtask test --only rust,gui         just those (comma separated)
//!   cargo xtask test --skip desktop          everything except those
//!   cargo xtask test --filter table          only the GUI / desktop checks whose name has "table"
//!
//! Categories: rust (cargo test: crates/docscore — the readers and writers of every format, the
//! editor's HTML, templates — crates/docscore-wasm, src-tauri and xtask) · gui (the app from its
//! sources in a headless Edge / Chrome: test/checks.js, the same checks the desktop runs) · desktop
//! (Windows: the built app with its WebView2 — the checks, files written to and read from disk, the
//! dialog windows). GUI_PART=k/n runs one part of the page checks (for runs side by side).
//! test-results/results.json and report.txt keep the run.
mod desktop;
mod gui;

use crate::english::english;
use crate::report::{self, c, line, TestResult, Tint};
use crate::spinner::{spin, stop};
use crate::util::{self, root};
use crate::web;
use anyhow::Result;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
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
        Category { id: "rust", title: "Rust tests", subtitle: "cargo test — crates/docscore (documents: .docx, OpenDocument, RTF, HWP/HWPX, HTML, Markdown, text, EPUB, .odocx; the editor's HTML; templates), pdfcore, omnicore, docscore-wasm, src-tauri, xtask", tint: c::magenta, run: run_rust },
        Category { id: "gui", title: "GUI · web", subtitle: "the app from its sources in a headless Edge / Chrome: start page and the 3D change, editing, tables, notes, review, page setup, panels, files", tint: c::blue, run: gui::run },
        Category { id: "desktop", title: "Desktop · Windows", subtitle: "the built app in WebView2: the same checks, files written to disk and read back in every format, the dialog windows", tint: c::orange, run: desktop::run },
    ]
}

pub(crate) fn tail(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().map(str::trim_end).filter(|l| !l.is_empty()).collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}

/// The Rust core as WebAssembly (the page needs it), built when its sources changed. With KEEP_WASM set the
/// last build is used as it is (while the core is being edited).
pub(crate) fn wasm(report: Report) -> bool {
    if std::env::var_os("KEEP_WASM").is_some() && root().join("public").join("docscore.wasm").exists() {
        return true;
    }
    spin("building the Rust core as WebAssembly (when changed)…");
    let start = Instant::now();
    match web::wasm_quiet() {
        Ok(()) => true,
        Err(e) => {
            report(TestResult::fail("build", "the Rust core builds as WebAssembly (crates/docscore-wasm)", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
            false
        }
    }
}

/// cargo test, single-threaded, each test timed from the streamed output.
fn cargo_test(args: &[&str], prefix: &str, report: Report) -> Result<()> { cargo_test_with(args, prefix, &[], report) }

fn cargo_test_with(args: &[&str], prefix: &str, env: &[(&str, PathBuf)], report: Report) -> Result<()> {
    spin(&format!("compiling {prefix}… (the first run takes a while)"));
    let mut all_args = vec!["test"];
    all_args.extend_from_slice(args);
    all_args.extend_from_slice(&["--", "--test-threads=1"]);
    let mut child = util::command("cargo")
        .args(&all_args)
        .current_dir(root())
        .envs(env.iter().map(|(k, v)| (*k, v.as_os_str())))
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

fn run_rust(report: Report, _: &Options) -> Result<()> {
    cargo_test(&["-p", "docscore"], "core", report)?;
    cargo_test(&["-p", "pdfcore"], "pdf", report)?;
    cargo_test(&["-p", "sheetcore"], "sheet", report)?;
    cargo_test(&["-p", "slidecore"], "slide", report)?;
    cargo_test(&["-p", "spellcore"], "spell", report)?;
    cargo_test(&["-p", "omnicore"], "router", report)?;
    cargo_test(&["-p", "collab", "--features", "server"], "collab", report)?;
    cargo_test(&["-p", "docscore-wasm"], "wasm", report)?;
    cargo_test(&["-p", "latexcore", "-p", "latexcore-wasm"], "latex", report)?;
    // Typesetting for real, with the engine and the files the program carries.
    let kit = [("MYOMNIDOCS_TECTONIC", crate::kit::tectonic()?), ("MYOMNIDOCS_TEST_CACHE", crate::kit::unpacked()?)];
    cargo_test_with(&["-p", "texbuild"], "typesetting", &kit, report)?;
    typeset_samples(report)?;
    cargo_test(&["-p", "myomnidocs"], "desktop", report)?;
    cargo_test(&["--manifest-path", "xtask/Cargo.toml"], "xtask", report)?;
    Ok(())
}

/// Every LaTeX sample, in both languages, typeset without an error and without the network.
fn typeset_samples(report: Report) -> Result<()> {
    spin("typesetting the LaTeX samples…");
    let start = Instant::now();
    let out = crate::kit::checker(&[])?.stdout(Stdio::piped()).stderr(Stdio::piped()).output()?;
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    let what = "every LaTeX sample is typeset in Korean and in English";
    report(if out.status.success() { TestResult::pass("typesetting › samples", what, ms) } else { TestResult::fail("typesetting › samples", what, ms, &tail(&format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)), 20)) });
    Ok(())
}

/// test/checks.js, as the page runs it: names() and run(i).
pub(crate) const CHECKS_FILE: &str = "test/checks.js";
/// The parts checks.js loads (files in test/): the spreadsheet and presentation editors' command checks.
pub(crate) const CHECK_PARTS: &[&str] = &["checks-diagram.js", "checks-markdown.js", "checks-latex.js", "checks-sheet.js", "checks-sheet-tbl.js", "checks-sheet-fn.js", "checks-sheet-chx.js", "checks-sheet-ana.js", "checks-sheet-aud.js", "checks-sheet-misc.js", "checks-sheet-pvt.js", "checks-sheet-shp.js", "checks-sheet-more.js", "checks-sheet-nxt.js", "checks-slide.js", "checks-slide-draw.js", "checks-slide-plus.js", "checks-slide-more.js", "checks-slide-charts.js", "checks-slide-look.js", "checks-slide-tools.js", "checks-spell.js", "checks-word.js", "checks-wordplus.js", "checks-wordtable.js", "checks-tableflow.js", "checks-tabledialogs.js", "checks-wordpicture.js", "checks-hwpobj.js", "checks-wordreview.js", "checks-wordformat.js", "checks-share.js", "checks-vba.js", "checks-dictation.js", "checks-pdfsig.js", "checks-pdfview.js", "checks-pdfdoc.js", "checks-textbar.js", "checks-app.js", "checks-pdfjs.js", "checks-pdfprod.js", "checks-wordgap.js", "checks-sheetgap.js", "checks-sheetgap-dev.js", "checks-sheetgap-quick.js", "checks-sheetgap-win.js", "checks-slidegap.js", "checks-inkgap.js", "checks-dggap.js", "checks-tbgap.js", "checks-slidefile.js", "checks-sheetdata.js", "checks-wordfile.js", "checks-wordobj.js", "checks-sheetdata-chart.js", "checks-sheetdata-calc.js", "checks-flow.js", "checks-structure.js", "checks-align.js", "align.js", "penstrokes.js"];

/// The fixture files (crates/docscore/tests/fixtures), as the JavaScript that gives them to the page.
pub(crate) fn fixtures_js() -> Result<String> {
    let dir = root().join("crates").join("docscore").join("tests").join("fixtures");
    let mut map = serde_json::Map::new();
    for entry in std::fs::read_dir(&dir)?.flatten() {
        let path = entry.path();
        if path.is_file() {
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            map.insert(name, serde_json::Value::String(base64(&std::fs::read(&path)?)));
        }
    }
    Ok(format!("globalThis.__myomnidocsFixtures = {};", serde_json::Value::Object(map)))
}

fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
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
    let names: Vec<String> = serde_json::from_value(page.eval("return globalThis.__checks.names();")?)?;
    let part = part_of(names.len(), std::env::var("GUI_PART").ok().as_deref());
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
    let errors = page.eval("return (globalThis.__myomnidocsErrors ?? []).slice();").ok().and_then(|v| serde_json::from_value::<Vec<String>>(v).ok()).unwrap_or_default();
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
            anyhow::bail!("unknown category: {} (rust, gui, desktop)", unknown.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", "));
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
    line(&format!("{} {}", c::inverse_blue(&c::bold(" MyOmniDocs tests ")), c::gray(&util::iso_now())));
    line(&c::gray(&format!("  categories: {}   (cargo xtask test --only rust,gui · --skip desktop · --filter name)", selected.join(", "))));

    let mut done: Vec<(&Category, Vec<TestResult>, f64)> = Vec::new();
    let mut originals = Vec::new();
    for cat in all.iter().filter(|c| selected.contains(&c.id)) {
        line("");
        line(&format!("{} {}", (cat.tint)("▌"), c::bold(&(cat.tint)(cat.title))));
        for part in report::wrap(cat.subtitle, crate::term::columns().saturating_sub(2)) {
            line(&c::gray(&format!("  {}", part.trim_end())));
        }
        report::live_header();
        let mut results: Vec<TestResult> = Vec::new();
        let mut original: std::collections::HashMap<usize, String> = Default::default();
        let start = Instant::now();
        {
            let mut push = |mut r: TestResult| {
                // Shown in English; results.json keeps a reason's own words.
                if r.name.chars().any(|c| !c.is_ascii()) {
                    r.name = english(&r.name);
                }
                if let Some(reason) = r.reason.take() {
                    let shown = english(&reason);
                    if shown != reason {
                        original.insert(results.len(), reason);
                    }
                    r.reason = Some(shown);
                }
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
        originals.push(original);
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
        "categories": done.iter().zip(&originals).map(|((cat, results, ms), original)| {
            let k = report::counts(results);
            serde_json::json!({ "id": cat.id, "title": cat.title, "ms": ms.round(), "passed": k.passed, "failed": k.failed, "results": results, "originalReasons": original })
        }).collect::<Vec<_>>(),
    });
    std::fs::write(root().join("test-results").join("results.json"), serde_json::to_string_pretty(&json)?)?;
    let transcript = report::TRANSCRIPT.lock().unwrap().join("\n");
    std::fs::write(root().join("test-results").join("report.txt"), format!("MyOmniDocs test report — {}\n\n{transcript}\n", util::iso_now()))?;
    line(&c::gray("  Details: test-results/results.json · test-results/report.txt"));
    std::process::exit(if totals.failed > 0 { 1 } else { 0 });
}

#[cfg(test)]
mod tests {
    #[test]
    fn base64_matches_the_standard() {
        assert_eq!(super::base64(b""), "");
        assert_eq!(super::base64(b"f"), "Zg==");
        assert_eq!(super::base64(b"fo"), "Zm8=");
        assert_eq!(super::base64(b"foo"), "Zm9v");
        assert_eq!(super::base64("한글".as_bytes()), "7ZWc6riA");
    }
}
