//! `cargo xtask test [--only a,b] [--skip a,b] [--filter regex-free substring] [--quick]`
//!
//! Groups:
//!   rust      cargo test of every crate (protocol, drawing, windows, the engine in the app)
//!   warnings  the workspace builds with no warnings at all
//!   js        the pages' modules under Node (translations, settings, Markdown, icons, menus …)
//!   desktop   the app itself with a throw-away settings folder, driven through its page (Windows)
//!   web       the browser access in a headless browser (MYX_BROWSER, or Edge where it usually is)
//!
//! Every line is one test, the columns stay aligned and long names wrap inside their column.

use crate::util::{self, root};
use anyhow::{bail, Context, Result};
use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::time::Instant;

const GROUPS: &[&str] = &["rust", "warnings", "js", "desktop", "web"];
const NAME_WIDTH: usize = 72;

#[derive(Clone, Copy, PartialEq)]
enum Outcome {
    Pass,
    Fail,
    Skip,
}

struct Row {
    group: String,
    outcome: Outcome,
}

struct Runner {
    start: Instant,
    rows: Vec<Row>,
    failures: Vec<(String, String, String)>,
    filter: Option<String>,
}

const RESET: &str = "\x1b[0m";
const DIM: &str = "\x1b[2m";
const BOLD: &str = "\x1b[1m";

fn badge(o: Outcome) -> &'static str {
    match o {
        Outcome::Pass => "\x1b[30;42m PASS \x1b[0m",
        Outcome::Fail => "\x1b[97;41m FAIL \x1b[0m",
        Outcome::Skip => "\x1b[30;43m SKIP \x1b[0m",
    }
}

fn time_colour(secs: f64) -> &'static str {
    if secs < 0.5 {
        "\x1b[32m"
    } else if secs < 3.0 {
        "\x1b[33m"
    } else {
        "\x1b[31m"
    }
}

/// Splits `text` into lines of at most `width` characters, at spaces where possible.
fn wrap(text: &str, width: usize) -> Vec<String> {
    let mut lines = Vec::new();
    let mut line = String::new();
    for word in text.split(' ') {
        let mut word = word.to_string();
        while word.chars().count() > width {
            if !line.is_empty() {
                lines.push(std::mem::take(&mut line));
            }
            let head: String = word.chars().take(width).collect();
            word = word.chars().skip(width).collect();
            lines.push(head);
        }
        let need = if line.is_empty() { word.chars().count() } else { line.chars().count() + 1 + word.chars().count() };
        if need > width && !line.is_empty() {
            lines.push(std::mem::take(&mut line));
        }
        if !line.is_empty() {
            line.push(' ');
        }
        line.push_str(&word);
    }
    if !line.is_empty() || lines.is_empty() {
        lines.push(line);
    }
    lines
}

impl Runner {
    fn header(&self) {
        println!("{BOLD}{:>8}  {:>4}  {:<6}  {:>7}  {:<8}  {}{RESET}", "Elapsed", "#", "Result", "Time", "Group", "Test");
        println!("{DIM}{}{RESET}", "─".repeat(8 + 2 + 4 + 2 + 6 + 2 + 7 + 2 + 8 + 2 + NAME_WIDTH));
    }

    fn wanted(&self, name: &str) -> bool {
        self.filter.as_ref().is_none_or(|f| name.to_lowercase().contains(&f.to_lowercase()))
    }

    fn record(&mut self, group: &str, name: &str, outcome: Outcome, secs: f64, detail: &str) {
        self.rows.push(Row { group: group.into(), outcome });
        let elapsed = self.start.elapsed().as_secs_f64();
        let lines = wrap(name, NAME_WIDTH);
        let time = if secs > 0.0 { format!("{}{:>6.2}s{RESET}", time_colour(secs), secs) } else { format!("{DIM}{:>7}{RESET}", "—") };
        println!(
            "{DIM}{:>5}:{:04.1}{RESET}  {:>4}  {}  {}  \x1b[36m{:<8}{RESET}  {}",
            (elapsed / 60.0) as u32,
            elapsed % 60.0,
            self.rows.len(),
            badge(outcome),
            time,
            group,
            lines[0]
        );
        for l in &lines[1..] {
            println!("{:>8}  {:>4}  {:<6}  {:>7}  {:<8}  {}", "", "", "", "", "", l);
        }
        if outcome == Outcome::Fail {
            for l in detail.lines().take(12) {
                for w in wrap(l, NAME_WIDTH) {
                    println!("{:>8}  {:>4}  {:<6}  {:>7}  {:<8}  \x1b[31m{}{RESET}", "", "", "", "", "", w);
                }
            }
            self.failures.push((group.into(), name.into(), detail.into()));
        }
    }

    fn summary(&self) -> bool {
        println!();
        println!("{BOLD}{:<10}  {:>5}  {:>5}  {:>5}  {:>5}  {:>7}  {}{RESET}", "Group", "Total", "Pass", "Fail", "Skip", "Rate", "Pass bar");
        println!("{DIM}{}{RESET}", "─".repeat(10 + 2 + 5 * 4 + 8 + 2 + 7 + 2 + 30));
        let mut groups: Vec<&str> = Vec::new();
        for r in &self.rows {
            if !groups.contains(&r.group.as_str()) {
                groups.push(&r.group);
            }
        }
        let line = |name: &str, rows: Vec<&Row>| {
            let total = rows.len();
            let pass = rows.iter().filter(|r| r.outcome == Outcome::Pass).count();
            let fail = rows.iter().filter(|r| r.outcome == Outcome::Fail).count();
            let skip = rows.iter().filter(|r| r.outcome == Outcome::Skip).count();
            let ran = (total - skip).max(1);
            let rate = pass as f64 * 100.0 / ran as f64;
            let filled = (rate / 100.0 * 30.0).round() as usize;
            let colour = if fail > 0 { "\x1b[31m" } else { "\x1b[32m" };
            println!(
                "{:<10}  {:>5}  \x1b[32m{:>5}{RESET}  {}{:>5}{RESET}  \x1b[33m{:>5}{RESET}  {colour}{:>6.1}%{RESET}  {colour}{}{DIM}{}{RESET}",
                name,
                total,
                pass,
                if fail > 0 { "\x1b[31m" } else { DIM },
                fail,
                skip,
                rate,
                "█".repeat(filled),
                "░".repeat(30 - filled)
            );
        };
        for g in &groups {
            line(g, self.rows.iter().filter(|r| r.group == *g).collect());
        }
        println!("{DIM}{}{RESET}", "─".repeat(10 + 2 + 5 * 4 + 8 + 2 + 7 + 2 + 30));
        line("all", self.rows.iter().collect());
        let secs = self.start.elapsed().as_secs_f64();
        println!("{DIM}in {}:{:04.1}{RESET}", (secs / 60.0) as u32, secs % 60.0);
        if !self.failures.is_empty() {
            println!("\n{BOLD}\x1b[31mFailed{RESET}");
            for (g, n, _) in &self.failures {
                println!("  \x1b[36m{g:<8}{RESET}  {n}");
            }
        }
        let _ = std::fs::create_dir_all(root().join("test-results"));
        self.failures.is_empty()
    }
}

pub fn main(args: &[String]) -> Result<()> {
    let list = |flag: &str| -> Vec<String> {
        args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).map(|v| v.split(',').map(|s| s.trim().to_string()).collect()).unwrap_or_default()
    };
    let only = list("--only");
    let mut skip = list("--skip");
    if args.iter().any(|a| a == "--quick") {
        skip.extend(["desktop".into(), "web".into()]);
    }
    let filter = args.iter().position(|a| a == "--filter").and_then(|i| args.get(i + 1)).cloned();
    for g in only.iter().chain(skip.iter()) {
        if !GROUPS.contains(&g.as_str()) {
            bail!("unknown group '{g}' (groups: {})", GROUPS.join(", "));
        }
    }
    let mut runner = Runner { start: Instant::now(), rows: Vec::new(), failures: Vec::new(), filter };
    runner.header();
    for g in GROUPS {
        if (!only.is_empty() && !only.iter().any(|o| o == g)) || skip.iter().any(|s| s == g) {
            continue;
        }
        let result = match *g {
            "rust" => rust(&mut runner),
            "warnings" => warnings(&mut runner),
            "js" => node_suite(&mut runner, "js", "js.test.mjs", None),
            "desktop" => desktop(&mut runner),
            _ => web(&mut runner),
        };
        if let Err(e) = result {
            runner.record(g, &format!("{g} group could run"), Outcome::Fail, 0.0, &format!("{e:#}"));
        }
    }
    if runner.summary() {
        Ok(())
    } else {
        bail!("{} test(s) failed", runner.failures.len())
    }
}

/// Lines of a child's stdout as they come; stderr is collected for the failure report.
fn lines_of(cmd: &mut Command, mut each: impl FnMut(&str)) -> Result<(bool, String)> {
    let mut child = cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().with_context(|| format!("starting {cmd:?}"))?;
    let stderr = child.stderr.take().unwrap();
    let err_thread = std::thread::spawn(move || {
        let mut s = String::new();
        for l in BufReader::new(stderr).lines().map_while(Result::ok) {
            s.push_str(&l);
            s.push('\n');
        }
        s
    });
    for line in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
        each(&line);
    }
    let status = child.wait()?;
    Ok((status.success(), err_thread.join().unwrap_or_default()))
}

fn rust(r: &mut Runner) -> Result<()> {
    let mut last = Instant::now();
    let mut crate_name = String::new();
    let mut pending_fail: Vec<String> = Vec::new();
    let mut output = String::new();
    let mut seen = 0;
    let (ok, stderr) = lines_of(util::command("cargo").args(["test", "--workspace", "--exclude", "xtask", "--no-fail-fast", "--color", "never"]), |line| {
        output.push_str(line);
        output.push('\n');
        if let Some(rest) = line.strip_prefix("     Running ") {
            crate_name = rest.split(['(', ' ']).next().unwrap_or("").replace('\\', "/").rsplit('/').next().unwrap_or("").split('-').next().unwrap_or("").to_string();
        }
        if line.starts_with("running ") {
            last = Instant::now();
        }
        if let Some(rest) = line.strip_prefix("test ") {
            if let Some((name, result)) = rest.rsplit_once(" ... ") {
                let name = format!("{crate_name}: {}", name.trim());
                if !r.wanted(&name) {
                    return;
                }
                let secs = last.elapsed().as_secs_f64();
                last = Instant::now();
                seen += 1;
                match result.trim() {
                    "ok" => r.record("rust", &name, Outcome::Pass, secs, ""),
                    "ignored" => r.record("rust", &name, Outcome::Skip, secs, ""),
                    _ => pending_fail.push(name),
                }
            }
        }
    })?;
    for name in pending_fail {
        let short = name.split(": ").nth(1).unwrap_or(&name).to_string();
        let detail: String = output.split(&format!("---- {short} stdout ----")).nth(1).map(|s| s.split("\n\n").next().unwrap_or("").to_string()).unwrap_or_default();
        r.record("rust", &name, Outcome::Fail, 0.0, &detail);
    }
    if !ok && seen == 0 {
        bail!("cargo test did not run:\n{}", stderr.lines().rev().take(15).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n"));
    }
    Ok(())
}

fn warnings(r: &mut Runner) -> Result<()> {
    let name = "the workspace (every crate and xtask) builds with no warnings";
    if !r.wanted(name) {
        return Ok(());
    }
    let t = Instant::now();
    // The desktop app embeds dist/: make it first.
    crate::tasks::web()?;
    // xtask itself is running (its program is locked): it is checked, everything else built.
    let out = util::command("cargo").args(["build", "--workspace", "--exclude", "xtask", "--all-targets", "--message-format", "short", "--color", "never"]).output()?;
    let check = util::command("cargo").args(["check", "-p", "xtask", "--all-targets", "--message-format", "short", "--color", "never"]).output()?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stderr), String::from_utf8_lossy(&check.stderr));
    let out = if out.status.success() { check } else { out };
    let warnings: Vec<&str> = text.lines().filter(|l| l.contains("warning:") || l.starts_with("warning")).collect();
    let outcome = if out.status.success() && warnings.is_empty() { Outcome::Pass } else { Outcome::Fail };
    let detail = if out.status.success() { warnings.join("\n") } else { text.lines().filter(|l| l.contains("error")).take(10).collect::<Vec<_>>().join("\n") };
    r.record("warnings", name, outcome, t.elapsed().as_secs_f64(), &detail);
    Ok(())
}

/// Runs test/<script> under Node. It prints one line per test: `@@{"name":…,"ok":true|false|null,"ms":…,"error":…}`.
fn node_suite(r: &mut Runner, group: &str, script: &str, env: Option<&[(String, String)]>) -> Result<()> {
    let mut cmd = util::command("node");
    cmd.arg(root().join("test").join(script));
    if let Some(f) = &r.filter {
        cmd.env("MYX_TEST_FILTER", f);
    }
    for (k, v) in env.unwrap_or(&[]) {
        cmd.env(k, v);
    }
    let mut count = 0;
    let mut notes = String::new();
    let (ok, stderr) = lines_of(&mut cmd, |line| {
        let Some(json) = line.strip_prefix("@@") else {
            notes.push_str(line);
            notes.push('\n');
            return;
        };
        let Ok(v) = serde_json::from_str::<Value>(json) else { return };
        let name = v["name"].as_str().unwrap_or("?");
        let outcome = match v["ok"].as_bool() {
            Some(true) => Outcome::Pass,
            Some(false) => Outcome::Fail,
            None => Outcome::Skip,
        };
        count += 1;
        r.record(group, name, outcome, v["ms"].as_f64().unwrap_or(0.0) / 1000.0, v["error"].as_str().unwrap_or(""));
    })?;
    if !ok && count == 0 {
        bail!("node {script} failed:\n{notes}{stderr}");
    }
    if !ok && !r.failures.iter().any(|f| f.0 == group) {
        r.record(group, &format!("{script} ended cleanly"), Outcome::Fail, 0.0, &format!("{notes}{stderr}"));
    }
    Ok(())
}

/// The debug app with its own settings folder, WebView2's debugging port and display 60, driven by test/desktop.e2e.mjs.
fn desktop(r: &mut Runner) -> Result<()> {
    if !cfg!(windows) {
        r.record("desktop", "the app driven through its page (WebView2: Windows only)", Outcome::Skip, 0.0, "");
        return Ok(());
    }
    let app = crate::tasks::debug_app()?;
    node_suite(r, "desktop", "desktop.e2e.mjs", Some(&[("MYX_APP".to_string(), app.to_string_lossy().into_owned())]))
}

/// `--web` in a headless browser, driven by test/web.e2e.mjs.
fn web(r: &mut Runner) -> Result<()> {
    let edge = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"];
    let browser = std::env::var("MYX_BROWSER").ok().or_else(|| edge.iter().find(|p| std::path::Path::new(p).exists()).map(|p| p.to_string()));
    let Some(browser) = browser.filter(|_| cfg!(windows)) else {
        r.record("web", "X windows in a browser (needs Windows, and Edge or MYX_BROWSER)", Outcome::Skip, 0.0, "");
        return Ok(());
    };
    let app = crate::tasks::debug_app()?;
    node_suite(r, "web", "web.e2e.mjs", Some(&[("MYX_APP".to_string(), app.to_string_lossy().into_owned()), ("MYX_BROWSER".to_string(), browser)]))
}
