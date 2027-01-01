//! `cargo xtask test` — every test, category by category, then the results and a summary.
//!
//!   cargo xtask test                       js · rust · engine (no window, no conversion)
//!   cargo xtask test --all                 also print3d · web · desktop
//!   cargo xtask test --only js,rust        just those (comma separated)
//!   cargo xtask test --skip engine         everything except those
//!   cargo xtask test --only web --filter light   only tests whose "group name" matches (regex; js, print3d, web, desktop)
//!
//! test-results/<categories>.json and .txt keep the run.
use crate::engine;
use crate::report::{self, c, line, TestResult, Tint};
use crate::runner::{self, Limits};
use crate::serve::{self, Site};
use crate::tasks;
use crate::spinner::{spin, stop};
use crate::util::{self, root, tail, NAME};
use crate::web;
use anyhow::{bail, Result};
use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::process::Stdio;
use std::sync::mpsc::channel;
use std::sync::Mutex;
use std::time::{Duration, Instant};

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
    opt_in: bool,
}

fn categories() -> Vec<Category> {
    vec![
        Category { id: "js", title: "Page unit tests", subtitle: "settings · logs · engine client · 3D formats · 3D printing · tutorial · documents and examples", tint: c::cyan, run: run_js, opt_in: false },
        Category { id: "rust", title: "Rust unit tests", subtitle: "the desktop app · the engine launcher · xtask", tint: c::orange, run: run_rust, opt_in: false },
        Category { id: "engine", title: "Engine unit tests", subtitle: "engine/tests with the engine's own Python", tint: c::purple, run: run_engine, opt_in: false },
        Category { id: "print3d", title: "E2E · 3D printing", subtitle: "the web build: every way to \"Save for 3D printing\" (no engine)", tint: c::magenta, run: run_print3d, opt_in: true },
        Category { id: "web", title: "E2E · web", subtitle: "the web build with the engine: start screen, conversion, 3D view, formats, printing, settings, tutorial", tint: c::blue, run: run_web, opt_in: true },
        Category { id: "desktop", title: "E2E · desktop", subtitle: "the real app with the page inside (no engine)", tint: c::yellow, run: run_desktop, opt_in: true },
    ]
}

/// One message of a job page as a result.
fn result_of(v: &Value) -> TestResult {
    let skipped = match v.get("skipped") {
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Bool(true)) => Some(String::new()),
        _ => None,
    };
    TestResult {
        group: v.get("group").and_then(Value::as_str).unwrap_or("").to_string(),
        name: v.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
        ok: v.get("ok").and_then(Value::as_bool).unwrap_or(false),
        skipped,
        ms: v.get("ms").and_then(Value::as_f64).unwrap_or(0.0),
        reason: v.get("error").and_then(Value::as_str).map(String::from),
    }
}

fn encode(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// Runs a job page; its results are reported as they come, its end error (if any) as a failure.
pub(crate) fn run_job(job: &str, params: &str, limits: Limits, label: &str, report: Report, options: &Options) -> Result<()> {
    let filter = options.filter.as_deref().map(|f| format!("&filter={}", encode(f))).unwrap_or_default();
    let done = runner::run(job, &format!("{params}{filter}"), limits, &mut |m| match m.get("type").and_then(Value::as_str) {
        Some("result") => report(result_of(m)),
        Some("spin") => spin(m.get("text").and_then(Value::as_str).unwrap_or("")),
        Some("log") => line(&c::gray(&format!("        {}", m.get("text").and_then(Value::as_str).unwrap_or("")))),
        _ => {}
    })?;
    if let Some(error) = done.get("error").and_then(Value::as_str) {
        report(TestResult::fail("runner", &format!("the {label} job ran to its end"), 0.0, error));
    }
    Ok(())
}

/// cargo test, single-threaded, each test timed from the streamed output.
fn cargo_test(args: &[&str], prefix: &str, envs: &[(String, String)], nocapture: bool, report: Report) -> Result<()> {
    spin(&format!("compiling {prefix}… (the first run takes a while)"));
    let mut child = util::command("cargo")
        .args(args)
        .args(["--", "--test-threads=1"])
        .args(if nocapture { &["--nocapture"][..] } else { &[][..] })
        .current_dir(root())
        .env("CARGO_TERM_COLOR", "never")
        .env("RUST_BACKTRACE", "0")
        .envs(envs.iter().map(|(k, v)| (k.as_str(), v.as_str())))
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
    // --nocapture output: "test x ... <printed text>" waits for its ok / FAILED line.
    let mut open: Option<(String, String)> = None;
    let group_of = |name: &str| {
        let parts: Vec<&str> = name.split("::").collect();
        let inner: Vec<&str> = parts[..parts.len() - 1].iter().copied().filter(|p| *p != "tests").collect();
        if inner.is_empty() {
            prefix.to_string()
        } else {
            format!("{prefix} › {}", inner.join("::"))
        }
    };
    let mut finish = |name: &str, outcome: &str, note: &str, ms: f64, failed: &mut Vec<(String, String, f64)>| {
        let short = name.rsplit("::").next().unwrap_or(name).replace('_', " ");
        match outcome {
            "ok" if note.contains("SKIP") => {
                let reason = note.split("SKIP").nth(1).unwrap_or("").trim_start_matches(':').trim().to_string();
                report(TestResult { skipped: Some(reason), ..TestResult::pass(&group_of(name), &short, ms) })
            }
            "ok" => report(TestResult::pass(&group_of(name), &short, ms)),
            "ignored" => report(TestResult { skipped: Some("ignored".into()), ..TestResult::pass(&group_of(name), &short, ms) }),
            _ => failed.push((name.to_string(), short, ms)),
        }
    };
    for l in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
        let l = l.replace('\r', "");
        if let Some(rest) = l.strip_prefix("test ") {
            if let Some((name, outcome)) = rest.split_once(" ... ") {
                let outcome = outcome.trim();
                if ["ok", "FAILED", "ignored"].contains(&outcome) {
                    let ms = last.elapsed().as_secs_f64() * 1000.0;
                    last = Instant::now();
                    finish(name, outcome, "", ms, &mut failed);
                } else {
                    open = Some((name.to_string(), outcome.to_string()));
                }
                continue;
            }
        }
        if let Some((name, note)) = open.as_mut() {
            let t = l.trim();
            if ["ok", "FAILED", "ignored"].contains(&t) {
                let ms = last.elapsed().as_secs_f64() * 1000.0;
                last = Instant::now();
                let (name, note) = (name.clone(), note.clone());
                open = None;
                finish(&name, t, &note, ms, &mut failed);
                continue;
            }
            if !t.is_empty() {
                note.push(' ');
                note.push_str(t);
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

fn skip(report: Report, group: &str, name: &str, why: &str) {
    report(TestResult { skipped: Some(why.into()), ..TestResult::pass(group, name, 0.0) });
}

/// A step of the preparation as a result; None when it failed.
fn prepare<T>(report: Report, name: &str, work: impl FnOnce() -> Result<T>) -> Option<T> {
    spin(name);
    let start = Instant::now();
    let done = work();
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    match done {
        Ok(value) => {
            report(TestResult::pass("build", name, ms));
            Some(value)
        }
        Err(e) => {
            report(TestResult::fail("build", name, ms, &format!("{e:#}")));
            None
        }
    }
}

fn run_js(report: Report, options: &Options) -> Result<()> {
    run_job("unit", "", Limits::default(), "unit", report, options)
}

fn run_rust(report: Report, _: &Options) -> Result<()> {
    // tauri-build wants the page's folder to be there.
    if !root().join("dist").exists() {
        web::build_quiet()?;
    }
    cargo_test(&["test", "--manifest-path", "src-tauri/Cargo.toml", "--workspace", "--lib"], "app", &[], false, report)?;
    cargo_test(&["test", "--release", "--manifest-path", "xtask/Cargo.toml", "--target-dir", "xtask/target/test"], "xtask", &[], false, report)
}

/// engine/tests/test_*.py, a process for each file and a few at a time.
fn run_engine(report: Report, _: &Options) -> Result<()> {
    let Some(python) = engine::python() else {
        skip(report, "engine", "the engine's unit tests", "no Python with NumPy (cargo xtask engine installs the engine's)");
        return Ok(());
    };
    let mut files: Vec<String> = std::fs::read_dir(root().join("engine/tests"))?.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with("test_") && n.ends_with(".py")).map(|n| n.trim_end_matches(".py").to_string()).collect();
    files.sort_by(|a, b| b.cmp(a));
    let workers = std::thread::available_parallelism().map(|n| n.get() / 4).unwrap_or(1).clamp(1, 4);
    let todo = Mutex::new(files);
    let (tx, rx) = channel();
    spin("the engine's unit tests…");
    std::thread::scope(|scope| {
        for _ in 0..workers {
            let (tx, todo, python) = (tx.clone(), &todo, &python);
            scope.spawn(move || loop {
                let Some(file) = todo.lock().unwrap().pop() else { break };
                let out = util::command(&python.to_string_lossy()).args(["engine/tests/run.py", "--one", &file]).current_dir(root()).env("PYTHONPATH", root().join("engine")).env("PYTHONIOENCODING", "utf-8").output();
                let _ = tx.send((file, out));
            });
        }
        drop(tx);
        for (file, out) in rx {
            let group = file.trim_start_matches("test_").to_string();
            let out = match out {
                Ok(out) => out,
                Err(e) => {
                    report(TestResult::fail(&group, "the file runs", 0.0, &e.to_string()));
                    continue;
                }
            };
            let text = String::from_utf8_lossy(&out.stdout);
            let rows = text.rsplit_once("@@ROWS@@").and_then(|(_, t)| serde_json::from_str::<Vec<(String, f64, String, String)>>(t.lines().next()?).ok());
            let Some(rows) = rows else {
                report(TestResult::fail(&group, "the file runs", 0.0, &tail(&String::from_utf8_lossy(&out.stderr), 8)));
                continue;
            };
            for (state, seconds, name, note) in rows {
                let result = TestResult::pass(&group, &name, seconds * 1000.0);
                report(match state.as_str() {
                    "pass" => result,
                    "skip" => TestResult { skipped: Some(note), ..result },
                    _ => TestResult::fail(&group, &name, seconds * 1000.0, &tail(&note, 8)),
                });
            }
        }
    });
    Ok(())
}

const E2E: Limits = Limits { start: Duration::from_secs(60), quiet: Duration::from_secs(360) };

/// The web build, served: its address.
fn web_app(report: Report) -> Option<String> {
    prepare(report, "web build (cargo xtask web → dist/)", || {
        web::build_quiet()?;
        Ok(serve::start(Site::Folder(root().join("dist")), 0, None)?.url)
    })
}

fn run_print3d(report: Report, options: &Options) -> Result<()> {
    let Some(app) = web_app(report) else { return Ok(()) };
    run_job("print3d", &format!("&app={app}"), E2E, "3D printing", report, options)
}

fn run_web(report: Report, options: &Options) -> Result<()> {
    spin("the engine…");
    let engine = match engine::for_tests() {
        Ok(engine) => engine,
        Err(why) => {
            skip(report, "engine", "the web version with its engine", &why);
            return Ok(());
        }
    };
    let Some(app) = web_app(report) else { return Ok(()) };
    run_job("web", &format!("&app={app}&engine={}", engine.url), E2E, "web", report, options)
}

/// A debug build with the page inside, like the installed app.
fn run_desktop(report: Report, options: &Options) -> Result<()> {
    if !cfg!(windows) {
        skip(report, "desktop", "the desktop app", "Windows only (WebView2's DevTools)");
        return Ok(());
    }
    let built = prepare(report, "the app builds (cargo tauri build --debug, page inside)", || {
        let out = tasks::tauri_build(&["--debug", "--no-bundle"])?.env("CARGO_TERM_COLOR", "never").output()?;
        if !out.status.success() {
            bail!("{}", tail(&String::from_utf8_lossy(&out.stderr), 15));
        }
        Ok(root().join("src-tauri/target/debug").join(format!("{NAME}.exe")))
    });
    let Some(exe) = built else { return Ok(()) };
    run_job("desktop", &format!("&exe={}", encode(&exe.to_string_lossy())), E2E, "desktop", report, options)
}

/// `cargo xtask test …`
pub fn main(args: &[String]) -> Result<()> {
    let list = |name: &str| -> Option<Vec<String>> {
        let i = args.iter().position(|a| a == &format!("--{name}") || a.starts_with(&format!("--{name}=")))?;
        let value = if args[i].contains('=') { args[i].split_once('=').unwrap().1.to_string() } else { args.get(i + 1).cloned().unwrap_or_default() };
        Some(value.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect())
    };
    let all = categories();
    let everything = args.iter().any(|a| a == "--all");
    let mut selected: Vec<&str> = all.iter().filter(|c| !c.opt_in || everything).map(|c| c.id).collect();
    if let Some(only) = list("only") {
        let unknown: Vec<&String> = only.iter().filter(|o| !all.iter().any(|c| c.id == o.as_str())).collect();
        if !unknown.is_empty() {
            bail!("unknown category: {} ({})", unknown.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", "), all.iter().map(|c| c.id).collect::<Vec<_>>().join(", "));
        }
        selected = all.iter().map(|c| c.id).filter(|id| only.iter().any(|o| o == id)).collect();
    }
    if let Some(skip) = list("skip") {
        selected.retain(|id| !skip.iter().any(|s| s == id));
    }
    let filter = args.iter().position(|a| a == "--filter").and_then(|i| args.get(i + 1).cloned()).or_else(|| args.iter().find_map(|a| a.strip_prefix("--filter=").map(String::from)));
    let options = Options { filter };
    std::fs::create_dir_all(root().join("test-results"))?;

    let total = Instant::now();
    line("");
    line(&format!("{} {}", c::inverse_blue(&c::bold(" MyMeshMaker tests ")), c::gray(&util::iso_now())));
    line(&c::gray(&format!("  categories: {}   (cargo xtask test --all · --only js,rust · --skip engine · --filter regex)", selected.join(", "))));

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
    // A file for each choice of categories, so that several runs at a time keep theirs.
    let name = selected.join("-");
    std::fs::write(root().join("test-results").join(format!("{name}.json")), serde_json::to_string_pretty(&json)?)?;
    let transcript = report::TRANSCRIPT.lock().unwrap().join("\n");
    std::fs::write(root().join("test-results").join(format!("{name}.txt")), format!("MyMeshMaker test report — {}\n\n{transcript}\n", util::iso_now()))?;
    line(&c::gray(&format!("  Details: test-results/{name}.json · test-results/{name}.txt")));
    crate::host::kill_all();
    std::process::exit(if totals.failed > 0 { 1 } else { 0 });
}
