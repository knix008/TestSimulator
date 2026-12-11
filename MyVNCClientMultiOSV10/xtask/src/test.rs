//! `cargo xtask test [--only a,b] [--skip a,b] [--filter regex-free substring] [--quick]`
//!
//! Groups:
//!   rust      cargo test of every crate (protocol, decoders, security, address book, end-to-end over TCP)
//!   warnings  the workspace builds with no warnings at all
//!   js        the pages' modules under Node (translations, settings, addresses, keys, frames …)
//!   web       the web edition in a headless browser (Edge or Chrome) against a test server
//!   desktop   the desktop app (debug build, its own settings folder) against a test server
//!   pair      this client against the real MyVNCServer (built from ../MyVNCServerMultiOSV10)
//!
//! Every line is one test, the columns stay aligned and long names wrap inside their column.

use crate::util::{self, root};
use anyhow::{bail, Context, Result};
use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const GROUPS: &[&str] = &["rust", "warnings", "js", "web", "desktop", "pair"];
/// The other program of the pair, in the folder next to this project.
const OTHER: &str = "MyVNCServerMultiOSV10";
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
        println!("{BOLD}{:>8}  {:>4}  {:<6}  {:>7}  {:<8}  Test{RESET}", "Elapsed", "#", "Result", "Time", "Group");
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
        println!("{BOLD}{:<10}  {:>5}  {:>5}  {:>5}  {:>5}  {:>7}  Pass bar{RESET}", "Group", "Total", "Pass", "Fail", "Skip", "Rate");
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
        skip.push("web".into());
        skip.push("desktop".into());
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
            "web" => with_server(&mut runner, "web", "web.e2e.mjs"),
            "desktop" => with_server(&mut runner, "desktop", "desktop.e2e.mjs"),
            _ => pair(&mut runner),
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
    let name = "the workspace (core, desktop app, test server, xtask) builds with no warnings";
    if !r.wanted(name) {
        return Ok(());
    }
    let t = Instant::now();
    // The desktop app embeds dist/: make it first.
    crate::tasks::web(false)?;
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
        cmd.env("MYVNC_TEST_FILTER", f);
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

struct ServerProcess(Child);

impl Drop for ServerProcess {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map(|a| a.port()).unwrap_or(15900)
}

/// A test server on free ports (the moving test picture, known passwords, a throw-away folder
/// for file transfer, a WebSocket port for the web edition); then test/<script>.
fn with_server(r: &mut Runner, group: &str, script: &str) -> Result<()> {
    let browser = util::browser();
    if group == "web" && browser.is_none() {
        r.record(group, "headless browser tests (no Edge or Chrome found)", Outcome::Skip, 0.0, "");
        return Ok(());
    }
    if group == "desktop" && !cfg!(windows) {
        r.record(group, "desktop app tests (they drive WebView2: Windows only)", Outcome::Skip, 0.0, "");
        return Ok(());
    }
    let mut packages = vec!["build", "-p", "vnc-test-server", "--quiet"];
    if group == "desktop" {
        crate::tasks::web(false)?;
        packages.extend(["-p", "myvncclient-app"]);
    }
    util::run(util::command("cargo").args(&packages))?;
    let _ = std::fs::write(root().join("buildinfo.js"), util::build_info_js());
    let dir = std::env::temp_dir().join(format!("myvncclient-test-{}-{}", group, std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let files = dir.join("files");
    std::fs::create_dir_all(&files)?;
    let (rfb, ws) = (free_port(), free_port());
    let child = util::command(&util::testserver_exe("debug").to_string_lossy())
        .args(["--port", &rfb.to_string(), "--http-port", &ws.to_string(), "--password", "secret12", "--view-password", "look1234", "--file-root"])
        .arg(&files)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let server = ServerProcess(child);
    let deadline = Instant::now() + Duration::from_secs(20);
    while std::net::TcpStream::connect(("127.0.0.1", rfb)).is_err() || std::net::TcpStream::connect(("127.0.0.1", ws)).is_err() {
        if Instant::now() > deadline {
            bail!("the test server did not open ports {rfb} and {ws}");
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let mut env = vec![
        ("MYVNC_RFB".to_string(), rfb.to_string()),
        ("MYVNC_WS".to_string(), ws.to_string()),
        ("MYVNC_PASSWORD".into(), "secret12".into()),
        ("MYVNC_VIEW_PASSWORD".into(), "look1234".into()),
        ("MYVNC_ROOT".into(), root().to_string_lossy().into_owned()),
        ("MYVNC_FILES".into(), files.to_string_lossy().into_owned()),
        ("MYVNC_TMP".into(), dir.to_string_lossy().into_owned()),
        ("MYVNC_TEST_SERVER".into(), util::testserver_exe("debug").to_string_lossy().into_owned()),
        ("MYVNC_APP".into(), util::app_exe("debug").to_string_lossy().into_owned()),
    ];
    if let Some(b) = browser {
        env.push(("MYVNC_BROWSER".into(), b.to_string_lossy().into_owned()));
    }
    let result = node_suite(r, group, script, Some(&env));
    drop(server);
    let _ = std::fs::remove_dir_all(&dir);
    result
}

/// The client and the server of this pair, connected for real: the debug desktop client against the
/// debug headless server (test picture, known passwords, admin API on, a throw-away settings folder
/// and file folder), driven by test/pair.e2e.mjs. The other project is built from its folder next to
/// this one.
fn pair(r: &mut Runner) -> Result<()> {
    if !cfg!(windows) {
        r.record("pair", "client and server together (the client app drives WebView2: Windows only)", Outcome::Skip, 0.0, "");
        return Ok(());
    }
    let other = root().parent().map(|p| p.join(OTHER)).unwrap_or_default();
    if !other.join("Cargo.toml").exists() {
        r.record("pair", &format!("client and server together ({OTHER} is not next to this project)"), Outcome::Skip, 0.0, "");
        return Ok(());
    }
    build_pair(&other)?;
    let (server_exe, app_exe) = (other_target(&other).join("debug").join(if cfg!(windows) { "myvncserver.exe" } else { "myvncserver" }), util::app_exe("debug"));
    let dir = std::env::temp_dir().join(format!("myvnc-pair-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let files = dir.join("files");
    std::fs::create_dir_all(&files)?;
    let (rfb, http) = (free_port(), free_port());
    let child = util::command(&server_exe.to_string_lossy())
        .args(["--config", &dir.join("server.json").to_string_lossy(), "--port", &rfb.to_string(), "--http-port", &http.to_string()])
        .args(["--password", "secret12", "--view-password", "look1234", "--admin-password", "admin123", "--web-admin", "--test-pattern", "--loopback", "--file-root"])
        .arg(&files)
        .env("MYVNC_CONFIG_DIR", &dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .with_context(|| format!("starting {}", server_exe.display()))?;
    let server = ServerProcess(child);
    let deadline = Instant::now() + Duration::from_secs(20);
    while std::net::TcpStream::connect(("127.0.0.1", rfb)).is_err() || std::net::TcpStream::connect(("127.0.0.1", http)).is_err() {
        if Instant::now() > deadline {
            bail!("the server did not open ports {rfb} and {http}");
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let env = vec![
        ("MYVNC_RFB".to_string(), rfb.to_string()),
        ("MYVNC_HTTP".to_string(), http.to_string()),
        ("MYVNC_PASSWORD".into(), "secret12".into()),
        ("MYVNC_VIEW_PASSWORD".into(), "look1234".into()),
        ("MYVNC_ADMIN_PASSWORD".into(), "admin123".into()),
        ("MYVNC_FILES".into(), files.to_string_lossy().into_owned()),
        ("MYVNC_TMP".into(), dir.to_string_lossy().into_owned()),
        ("MYVNC_APP".into(), app_exe.to_string_lossy().into_owned()),
    ];
    let result = node_suite(r, "pair", "pair.e2e.mjs", Some(&env));
    drop(server);
    let _ = std::fs::remove_dir_all(&dir);
    result
}

/// This app (with the pages built in) and the server program from the other project.
/// Where the other project of the pair builds: its own target/, or its own target/e2e/ when this one builds
/// elsewhere (CARGO_TARGET_DIR) — never this project's folder, whose xtask may be the one running.
fn other_target(other: &std::path::Path) -> std::path::PathBuf {
    if std::env::var_os("CARGO_TARGET_DIR").is_some() { other.join("target").join("e2e") } else { other.join("target") }
}

fn build_pair(other: &std::path::Path) -> Result<()> {
    crate::tasks::web(false)?;
    util::run(util::command("cargo").args(["build", "-p", "myvncclient-app", "--quiet"]))?;
    util::run(util::command("cargo").current_dir(other).env("CARGO_TARGET_DIR", other_target(other)).args(["build", "-p", "myvncserver", "--quiet"]))
}
