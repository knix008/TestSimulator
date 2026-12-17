//! `cargo xtask test [--only a,b] [--skip a,b] [--filter substring] [--quick]`
//!
//! Groups:
//!   rust      cargo test of the server (unit tests, end-to-end over real sockets) and of its window's crate
//!   warnings  the workspace builds, and clippy passes, with no warnings at all
//!   js        the GUI's modules under Node (translations, icons, pages, settings) and the names check
//!             (no unused import, nothing imported that is not exported, no unknown call)
//!   web       the browser admin console (/admin) of a real headless server, in a headless browser: login,
//!             every page, every setting changed through the GUI and read back from the server
//!   desktop   the server with its window (WebView2 driven over CDP): start, stop, pages, settings, tray
//!
//! Every line is one test, the columns stay aligned and long names wrap inside their column.

use crate::util::{self, root};
use anyhow::{bail, Context, Result};
use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::time::Instant;

const GROUPS: &[&str] = &["rust", "warnings", "js", "web", "desktop"];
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
        Outcome::Skip => "\x1b[97;100m SKIP \x1b[0m",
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
                "{:<10}  {:>5}  \x1b[32m{:>5}{RESET}  {}{:>5}{RESET}  \x1b[90m{:>5}{RESET}  {colour}{:>6.1}%{RESET}  {colour}{}{DIM}{}{RESET}",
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
    crate::guard::start();
    let mut runner = Runner { start: Instant::now(), rows: Vec::new(), failures: Vec::new(), filter };
    runner.header();
    for g in GROUPS {
        if (!only.is_empty() && !only.iter().any(|o| o == g)) || skip.iter().any(|s| s == g) {
            continue;
        }
        let result = match *g {
            "rust" => rust(&mut runner),
            "warnings" => warnings(&mut runner),
            "js" => node_suite(&mut runner, "js", "js.test.mjs", None).and_then(|_| node_suite(&mut runner, "js", "names.mjs", None)),
            g => with_server(&mut runner, g),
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

/// The database engines the server can keep its records in, besides SQLite (which needs no server):
/// their tests run against `MYMEET_TEST_<KIND>` and are skipped when it is not set.
const DB_ENGINES: &[(&str, &str)] = &[("mysql", "MySQL"), ("mariadb", "MariaDB"), ("postgres", "PostgreSQL"), ("mssql", "SQL Server")];

/// A MariaDB of its own, in target/, on a free port: the MySQL and MariaDB engine tests run against it
/// when MariaDB is installed and no server was named. Stopped when dropped.
struct PrivateMariaDb(std::process::Child);

impl Drop for PrivateMariaDb {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn mariadb_bin() -> Option<std::path::PathBuf> {
    let exe = if cfg!(windows) { "mariadbd.exe" } else { "mariadbd" };
    let mut dirs: Vec<std::path::PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    if cfg!(windows) {
        for base in ["C:/Program Files", "C:/Program Files (x86)"] {
            if let Ok(rd) = std::fs::read_dir(base) {
                let mut found: Vec<_> = rd.flatten().map(|e| e.path()).filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("MariaDB"))).collect();
                found.sort();
                dirs.extend(found.into_iter().rev().map(|p| p.join("bin")));
            }
        }
    } else {
        dirs.extend(["/usr/sbin", "/usr/local/sbin", "/opt/homebrew/bin", "/usr/local/bin"].map(std::path::PathBuf::from));
    }
    dirs.into_iter().find(|d| d.join(exe).is_file())
}

fn start_mariadb() -> Result<(PrivateMariaDb, u16)> {
    let bin = mariadb_bin().context("no MariaDB")?;
    let dir = util::target_dir().join("test-mariadb");
    let _ = std::fs::remove_dir_all(&dir);
    let port = crate::tasks::free_port();
    let mut cmd = if cfg!(windows) {
        let mut c = util::command(&bin.join("mariadb-install-db.exe").to_string_lossy());
        c.arg(format!("--datadir={}", dir.display())).arg("--password=test").arg(format!("--port={port}")).arg("-s");
        c
    } else {
        let mut c = util::command(&bin.join("mariadb-install-db").to_string_lossy());
        c.arg(format!("--datadir={}", dir.display())).arg("--auth-root-authentication-method=normal");
        c
    };
    let out = cmd.output()?;
    if !out.status.success() {
        bail!("mariadb-install-db: {}", String::from_utf8_lossy(&out.stderr));
    }
    let mut c = util::command(&bin.join("mariadbd").to_string_lossy());
    if cfg!(windows) {
        c.arg(format!("--defaults-file={}", dir.join("my.ini").display()));
    } else {
        c.arg("--no-defaults").arg(format!("--datadir={}", dir.display())).arg(format!("--socket={}", dir.join("s.sock").display()));
    }
    c.arg(format!("--port={port}")).arg("--bind-address=127.0.0.1").stdout(Stdio::null()).stderr(Stdio::null());
    let child = PrivateMariaDb(c.spawn()?);
    let until = Instant::now() + std::time::Duration::from_secs(30);
    while std::net::TcpStream::connect(("127.0.0.1", port)).is_err() {
        if Instant::now() > until {
            bail!("MariaDB did not start on port {port}");
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
    Ok((child, port))
}

fn rust(r: &mut Runner) -> Result<()> {
    // The desktop app embeds gui/dist/: make it first.
    crate::tasks::web()?;
    // The engine tests: those with a server named run, a private MariaDB stands in for MySQL and MariaDB.
    let mut env: Vec<(String, String)> = Vec::new();
    let named = |k: &str| std::env::var(format!("MYMEET_TEST_{}", k.to_uppercase())).is_ok_and(|v| !v.is_empty());
    let mut _mariadb = None;
    if !named("mysql") || !named("mariadb") {
        if let Ok((m, port)) = start_mariadb() {
            _mariadb = Some(m);
            let user = if cfg!(windows) { "root:test" } else { "root:" };
            for (k, db) in [("mysql", "mymeet_mysql"), ("mariadb", "mymeet_mariadb")] {
                if !named(k) {
                    env.push((format!("MYMEET_TEST_{}", k.to_uppercase()), format!("{user}@127.0.0.1:{port}/{db}")));
                }
            }
        }
    }
    let ready = |k: &str| named(k) || env.iter().any(|(n, _)| *n == format!("MYMEET_TEST_{}", k.to_uppercase()));
    let mut test_args: Vec<String> = vec!["--include-ignored".into()];
    for (k, _) in DB_ENGINES {
        if !ready(k) {
            test_args.push("--skip".into());
            test_args.push(format!("db::tests::{k}_engine"));
        }
    }
    let mut last = Instant::now();
    let mut crate_name = String::new();
    let mut pending_fail: Vec<String> = Vec::new();
    let mut output = String::new();
    let mut seen = 0;
    let (ok, stderr) = lines_of(util::command("cargo").args(["test", "-p", "mymeetserver", "-p", "mynetmeeting-server-app", "--no-fail-fast", "--color", "never", "--"]).args(&test_args).envs(env.iter().cloned()), |line| {
        output.push_str(line);
        output.push('\n');
        if let Some(rest) = line.strip_prefix("     Running ") {
            // "unittests src\\lib.rs (target\\debug\\deps\\mymeet_server-1a2b.exe)": the test program's name.
            crate_name = rest.rsplit('(').next().unwrap_or("").trim_end_matches(')').replace('\\', "/").rsplit('/').next().unwrap_or("").split('-').next().unwrap_or("").to_string();
        }
        if line.starts_with("running ") {
            last = Instant::now();
        }
        if let Some(rest) = line.strip_prefix("test ") {
            if let Some((name, result)) = rest.rsplit_once(" ... ") {
                let name = if crate_name.is_empty() { name.trim().to_string() } else { format!("{crate_name}: {}", name.trim()) };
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
        let detail: String = output.split(&format!("---- {short} stdout ----")).nth(1).map(|s| s.trim_start().split("\n\n").next().unwrap_or("").to_string()).unwrap_or_default();
        r.record("rust", &name, Outcome::Fail, 0.0, &detail);
    }
    for (k, name) in DB_ENGINES {
        let test = format!("db::tests::{k}_engine");
        if !ready(k) && r.wanted(&test) {
            r.record("rust", &format!("{test} (no {name} server: set MYMEET_TEST_{}=user:password@host:port/database)", k.to_uppercase()), Outcome::Skip, 0.0, "");
        }
    }
    if !ok && seen == 0 {
        bail!("cargo test did not run:\n{}", stderr.lines().rev().take(15).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n"));
    }
    Ok(())
}

fn warnings(r: &mut Runner) -> Result<()> {
    // The desktop app embeds gui/dist/: make it first.
    crate::tasks::web()?;
    let steps: [(&str, Vec<&str>); 3] = [
        ("the workspace (server, its window) builds with no warnings", vec!["build", "--workspace", "--exclude", "xtask", "--all-targets"]),
        ("clippy finds nothing in the workspace (server, its window)", vec!["clippy", "--workspace", "--exclude", "xtask", "--all-targets"]),
        // xtask itself is running (its program is locked): it is checked, not built.
        ("clippy finds nothing in xtask", vec!["clippy", "-p", "xtask", "--all-targets"]),
    ];
    for (name, args) in steps {
        if !r.wanted(name) {
            continue;
        }
        let t = Instant::now();
        let out = util::command("cargo").args(&args).args(["--message-format", "short", "--color", "never"]).output()?;
        let text = String::from_utf8_lossy(&out.stderr).into_owned();
        let warnings: Vec<&str> = text.lines().filter(|l| l.contains("warning:") || l.starts_with("warning")).collect();
        let outcome = if out.status.success() && warnings.is_empty() { Outcome::Pass } else { Outcome::Fail };
        let detail = if out.status.success() { warnings.join("\n") } else { text.lines().filter(|l| l.contains("error")).take(10).collect::<Vec<_>>().join("\n") };
        r.record("warnings", name, outcome, t.elapsed().as_secs_f64(), &detail);
    }
    Ok(())
}

/// Runs test/<script> under Node. It prints one line per test: `@@{"name":…,"ok":true|false|null,"ms":…,"error":…}`.
fn node_suite(r: &mut Runner, group: &str, script: &str, env: Option<&[(String, String)]>) -> Result<()> {
    let mut cmd = util::command("node");
    cmd.arg(root().join("test").join(script));
    if let Some(f) = &r.filter {
        cmd.env("MYMEET_TEST_FILTER", f);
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
    if !ok && !r.failures.iter().any(|f| f.0 == group) && count > 0 {
        r.record(group, &format!("{script} ended cleanly"), Outcome::Fail, 0.0, &format!("{notes}{stderr}"));
    }
    Ok(())
}

/// test/<group>.e2e.mjs against what it drives: the web group a throw-away headless server
/// (tasks::test_server), the desktop group the debug app (its pages from gui/dist/) with its own data.
fn with_server(r: &mut Runner, group: &str) -> Result<()> {
    let Some(browser) = util::browser() else {
        r.record(group, &format!("{group} tests (no Edge or Chrome found)"), Outcome::Skip, 0.0, "");
        return Ok(());
    };
    if group == "desktop" && !cfg!(windows) {
        r.record(group, "the server with its window (driven through WebView2: Windows only)", Outcome::Skip, 0.0, "");
        return Ok(());
    }
    let mut env = vec![
        ("MYMEET_BROWSER".to_string(), browser.to_string_lossy().into_owned()),
        ("MYMEET_ADMIN_PASSWORD".to_string(), crate::tasks::TEST_ADMIN_PASSWORD.to_string()),
    ];
    if group == "desktop" {
        crate::tasks::web()?;
        util::run(util::command("cargo").args(["build", "-p", "mynetmeeting-server-app", "--quiet"]))?;
        env.push(("MYMEET_APP".to_string(), util::app_exe("debug").to_string_lossy().into_owned()));
        env.push(("MYMEET_PORT".to_string(), crate::tasks::free_port().to_string()));
        return node_suite(r, group, "desktop.e2e.mjs", Some(&env));
    }
    let server = crate::tasks::test_server(group)?;
    env.push(("MYMEET_BASE".to_string(), format!("http://127.0.0.1:{}", server.port)));
    env.push(("MYMEET_TMP".to_string(), server.dir.to_string_lossy().into_owned()));
    let result = node_suite(r, group, &format!("{group}.e2e.mjs"), Some(&env));
    drop(server);
    result
}
