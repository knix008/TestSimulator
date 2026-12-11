//! `cargo xtask test` — every MyYOLOWorks test, category by category, then the results and a summary.
//!
//!   cargo xtask test                            all categories (the installer build excluded)
//!   cargo xtask test --only js,rust             just those (comma separated)
//!   cargo xtask test --skip desktop             everything except those
//!   cargo xtask test --quick                    js · conformance · package · rust (no app window)
//!   cargo xtask test --installer                also build the Windows installer and check it
//!   cargo xtask test --only desktop --filter popup   only tests / cases whose "group name" matches (regex)
//!
//! Categories: js · conformance · package (the JavaScript tests of test/unit, test/conformance and
//! test/static in a headless browser) · rust (cargo test: src-tauri and xtask) · db (real database
//! servers, test/db.local.json) · web (the web build in a headless Edge / Chrome) · desktop and
//! tutorial (the real app on Windows) · installer (opt-in). test-results/results.json and report.txt
//! keep the run.
mod installer;

use crate::report::{self, c, line, TestResult, Tint};
use crate::runner::{self, Limits};
use crate::spinner::{spin, stop};
use crate::util::{self, root, tail};
use crate::{docs, tasks, web};
use anyhow::{bail, Result};
use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::Stdio;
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
        Category { id: "js", title: "JS unit tests", subtitle: "metamodel · model/view editing · toolbox · rendering · layout · file format · StarUML/Mermaid/PlantUML · code generation · reverse engineering · validation · documents · translations · icons", tint: c::cyan, run: |r, o| run_folder("unit", r, o), opt_in: false },
        Category { id: "conformance", title: "Conformance", subtitle: "StarUML · Enterprise Architect · PlantUML: their diagrams and features one by one", tint: c::purple, run: |r, o| run_folder("conformance", r, o), opt_in: false },
        Category { id: "package", title: "Packaging · icons · documents", subtitle: "3D icons · file types · installer languages · user data question · old installation removed · several copies · documents included", tint: c::magenta, run: run_package, opt_in: false },
        Category { id: "rust", title: "Rust unit tests", subtitle: "src-tauri (file I/O and progress · fonts · window positions · several copies) and xtask (server, documents, report)", tint: c::orange, run: run_rust, opt_in: false },
        Category { id: "db", title: "Database integration", subtitle: "real MariaDB/MySQL · SQL Server (test/db.local.json) · a temporary PostgreSQL server · save/read/list/delete projects", tint: c::green, run: run_db, opt_in: false },
        Category { id: "web", title: "E2E · web", subtitle: "the web build driven in a headless Edge / Chrome (DevTools protocol)", tint: c::blue, run: run_web, opt_in: false },
        Category { id: "desktop", title: "E2E · desktop", subtitle: "the real app: menus · toolbar · popups · diagrams · Model Explorer · files · printing · settings (DevTools protocol + Win32)", tint: c::yellow, run: run_desktop, opt_in: false },
        Category { id: "tutorial", title: "Tutorial", subtitle: "every step of the tutorial in the real app (no errors)", tint: c::cyan, run: run_tutorial, opt_in: false },
        Category { id: "installer", title: "Installer", subtitle: "cargo xtask build win → the NSIS installer checked · the installer hooks run against a fake installation", tint: c::orange, run: installer::run, opt_in: true },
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

fn run_folder(folder: &str, report: Report, options: &Options) -> Result<()> {
    spin(&format!("starting a headless browser for test/{folder}…"));
    run_job("folder", &format!("&folder={folder}"), Limits::default(), folder, report, options)
}

/// The static checks read the generated documents: make them when the Markdown is newer.
fn run_package(report: Report, options: &Options) -> Result<()> {
    let newest_md = ["UsersGuide.md", "UsersGuide.en.md", "docs/tutorial/README.md", "docs/tutorial/README.en.md", "src-tauri/Cargo.toml"].iter().filter_map(|f| root().join(f).metadata().and_then(|m| m.modified()).ok()).max();
    let oldest_html = ["UsersGuide.html", "UsersGuide.en.html", "Tutorial.html", "Tutorial.en.html"].iter().map(|f| root().join("docs").join(f).metadata().and_then(|m| m.modified()).ok()).min().flatten();
    if oldest_html.is_none() || newest_md > oldest_html {
        spin("making the document pages (cargo xtask docs)…");
        let start = Instant::now();
        let built = docs::build();
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        report(match built {
            Ok(_) => TestResult::pass("build", "the document pages are made (cargo xtask docs)", ms),
            Err(e) => TestResult::fail("build", "the document pages are made (cargo xtask docs)", ms, &format!("{e:#}")),
        });
    }
    run_folder("static", report, options)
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

fn run_rust(report: Report, _: &Options) -> Result<()> {
    tasks::stop_copies_here(&root().join("src-tauri").join("target").join("debug"));
    cargo_test(&["test", "--manifest-path", "src-tauri/Cargo.toml", "--lib"], "app", &[], false, report)?;
    cargo_test(&["test", "--manifest-path", "xtask/Cargo.toml"], "xtask", &[], false, report)?;
    Ok(())
}

/// Database servers for the "db" category: test/db.local.json, overridden by the environment.
fn db_env() -> Vec<(String, String)> {
    let mut env = Vec::new();
    if let Ok(text) = std::fs::read_to_string(root().join("test").join("db.local.json")) {
        if let Ok(local) = serde_json::from_str::<Value>(&text) {
            for (key, var) in [("mysql", "MYYOLOWORKS_TEST_MYSQL_URL"), ("postgres", "MYYOLOWORKS_TEST_POSTGRES_URL"), ("mssql", "MYYOLOWORKS_TEST_MSSQL_URL")] {
                if let Some(url) = local.get(key).and_then(Value::as_str) {
                    env.push((var.to_string(), url.to_string()));
                }
            }
        }
    }
    env
}

/// --nocapture: a test without its server prints "SKIP: …" and is listed as skipped.
fn run_db(report: Report, _: &Options) -> Result<()> {
    cargo_test(&["test", "--manifest-path", "src-tauri/Cargo.toml", "--test", "db_integration"], "db", &db_env(), true, &mut |mut r: TestResult| {
        r.group = r.group.replace("db › ", "");
        report(r)
    })?;
    Ok(())
}

fn run_web(report: Report, options: &Options) -> Result<()> {
    spin("web build (cargo xtask web → dist/)…");
    let start = Instant::now();
    match web::build_quiet(false) {
        Ok(_) => report(TestResult::pass("build", "web build (cargo xtask web → dist/)", start.elapsed().as_secs_f64() * 1000.0)),
        Err(e) => {
            report(TestResult::fail("build", "web build (cargo xtask web → dist/)", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
            return Ok(());
        }
    }
    run_job("e2e", "&suite=web", Limits { start: Duration::from_secs(60), quiet: Duration::from_secs(300) }, "web E2E", report, options)
}

/// The desktop app the E2E tests and the tutorial use: MYYOLOWORKS_E2E_EXE, or a debug build with the
/// page inside (like the installed app), in src-tauri/target/e2e so it never clashes with
/// `cargo xtask start`.
pub fn desktop_app(progress: &mut dyn FnMut(&str)) -> Result<PathBuf> {
    if let Some(given) = std::env::var_os("MYYOLOWORKS_E2E_EXE").map(PathBuf::from) {
        if given.is_file() {
            return Ok(given);
        }
        bail!("MYYOLOWORKS_E2E_EXE names no file: {}", given.display());
    }
    let target_dir = root().join("src-tauri").join("target").join("e2e");
    tasks::stop_copies_here(&target_dir);
    progress("web build for the app (dist/)…");
    web::build_quiet(false)?;
    let config = root().join("src-tauri").join("target").join("e2e-config.json");
    std::fs::create_dir_all(config.parent().unwrap())?;
    std::fs::write(&config, serde_json::json!({ "build": { "beforeBuildCommand": "" } }).to_string())?;
    progress("building the app (cargo tauri build --debug --no-bundle)…");
    let mut child = util::command("cargo")
        .args(["tauri", "build", "--debug", "--no-bundle", "--config", &config.to_string_lossy()])
        .env("CARGO_TARGET_DIR", &target_dir)
        .env("CARGO_TERM_COLOR", "never")
        .current_dir(root())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let out = child.stdout.take().unwrap();
    let out_thread = std::thread::spawn(move || {
        let mut s = String::new();
        for l in BufReader::new(out).lines().map_while(Result::ok) {
            s.push_str(&l);
            s.push('\n');
        }
        s
    });
    let mut all = String::new();
    for l in BufReader::new(child.stderr.take().unwrap()).lines().map_while(Result::ok) {
        if let Some(rest) = l.trim().strip_prefix("Compiling ") {
            progress(&format!("building the app… {}", rest.split_whitespace().next().unwrap_or("")));
        }
        all.push_str(&l);
        all.push('\n');
    }
    let status = child.wait()?;
    all.push_str(&out_thread.join().unwrap_or_default());
    if !status.success() {
        let errors: Vec<&str> = all.lines().filter(|l| l.trim_start().starts_with("error")).take(12).collect();
        bail!("the app does not build:\n{}", if errors.is_empty() { tail(&all, 15) } else { errors.join("\n") });
    }
    let dir = target_dir.join("debug");
    ["MyYOLOWorks.exe", "myyoloworks.exe", "MyYOLOWorks", "myyoloworks"].iter().map(|f| dir.join(f)).find(|p| p.is_file()).ok_or_else(|| anyhow::anyhow!("no app in {}", dir.display()))
}

fn build_app(report: Report) -> bool {
    let start = Instant::now();
    match desktop_app(&mut |t| spin(t)) {
        Ok(exe) => {
            std::env::set_var("MYYOLOWORKS_E2E_EXE", &exe);
            report(TestResult::pass("build", "the app builds (cargo tauri build --debug, page inside)", start.elapsed().as_secs_f64() * 1000.0));
            true
        }
        Err(e) => {
            report(TestResult::fail("build", "the app builds (cargo tauri build --debug, page inside)", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
            false
        }
    }
}

fn run_desktop(report: Report, options: &Options) -> Result<()> {
    if !cfg!(windows) {
        report(TestResult { skipped: Some("Windows only (WebView2 DevTools)".into()), ..TestResult::pass("desktop", "desktop E2E runs on Windows", 0.0) });
        return Ok(());
    }
    if !build_app(report) {
        return Ok(());
    }
    run_job("e2e", "&suite=desktop", Limits { start: Duration::from_secs(90), quiet: Duration::from_secs(300) }, "desktop E2E", report, options)
}

fn run_tutorial(report: Report, options: &Options) -> Result<()> {
    if !cfg!(windows) {
        report(TestResult { skipped: Some("Windows only (WebView2 DevTools)".into()), ..TestResult::pass("tutorial", "the tutorial check runs on Windows", 0.0) });
        return Ok(());
    }
    if std::env::var_os("MYYOLOWORKS_E2E_EXE").is_none() && !build_app(report) {
        return Ok(());
    }
    run_job("e2e", "&suite=tutorial", Limits { start: Duration::from_secs(90), quiet: Duration::from_secs(300) }, "tutorial", report, options)
}

/// `cargo xtask test …`
pub fn main(args: &[String]) -> Result<()> {
    let list = |name: &str| -> Option<Vec<String>> {
        let i = args.iter().position(|a| a == &format!("--{name}") || a.starts_with(&format!("--{name}=")))?;
        let value = if args[i].contains('=') { args[i].split_once('=').unwrap().1.to_string() } else { args.get(i + 1).cloned().unwrap_or_default() };
        Some(value.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect())
    };
    let all = categories();
    let installer = args.iter().any(|a| a == "--installer");
    let mut selected: Vec<&str> = all.iter().filter(|c| !c.opt_in || installer).map(|c| c.id).collect();
    if args.iter().any(|a| a == "--quick") {
        selected = vec!["js", "conformance", "package", "rust"];
    }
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
    // MYYOLOWORKS_E2E_ONLY (a regex) still works as --filter.
    let filter = args.iter().position(|a| a == "--filter").and_then(|i| args.get(i + 1).cloned()).or_else(|| args.iter().find_map(|a| a.strip_prefix("--filter=").map(String::from))).or_else(|| std::env::var("MYYOLOWORKS_E2E_ONLY").ok());
    let options = Options { filter };
    std::fs::create_dir_all(root().join("test-results"))?;

    let total = Instant::now();
    line("");
    line(&format!("{} {}", c::inverse_blue(&c::bold(" MyYOLOWorks tests ")), c::gray(&util::iso_now())));
    line(&c::gray(&format!("  categories: {}   (cargo xtask test --only js,rust · --skip desktop · --quick · --installer · --filter regex)", selected.join(", "))));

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
    std::fs::write(root().join("test-results").join("report.txt"), format!("MyYOLOWorks test report — {}\n\n{transcript}\n", util::iso_now()))?;
    line(&c::gray("  Details: test-results/results.json · test-results/report.txt"));
    crate::host::kill_all();
    std::process::exit(if totals.failed > 0 { 1 } else { 0 });
}
