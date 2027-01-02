//! Every test, the groups side by side, one summary.
use crate::{cdp, serve, util};
use anyhow::{anyhow, Result};
use std::time::Instant;

pub struct Line {
    pub group: String,
    pub name: String,
    pub error: String,
    pub ms: u128,
}

/// The tests cargo runs in one of our crates.
fn crate_tests(group: &str, package: &str) -> Result<Vec<Line>> {
    let start = Instant::now();
    let o = util::command("cargo").args(["test", "-p", package, "--color", "never"]).current_dir(util::root()).output()?;
    let text = String::from_utf8_lossy(&o.stdout).into_owned();
    let mut out: Vec<Line> = text
        .lines()
        .filter_map(|l| l.strip_prefix("test ")?.split_once(" ... "))
        .map(|(n, r)| Line { group: group.into(), name: n.into(), error: if r.starts_with("ok") { String::new() } else { text.lines().find(|l| l.contains(n) && l.contains("panicked")).unwrap_or("failed").into() }, ms: 0 })
        .collect();
    if out.is_empty() || !o.status.success() && out.iter().all(|l| l.error.is_empty()) {
        out.push(Line { group: group.into(), name: "builds".into(), error: String::from_utf8_lossy(&o.stderr).lines().filter(|l| l.starts_with("error")).collect::<Vec<_>>().join(" "), ms: 0 });
    }
    if let Some(l) = out.last_mut() {
        l.ms = start.elapsed().as_millis();
    }
    Ok(out)
}

/// The files of test/pages, each in its own headless browser; each check is one function.
fn pages(shots: bool, which: &str) -> Result<Vec<Line>> {
    crate::wasm("quick")?;
    let server = serve::start(0)?;
    let folder = util::root().join("test/pages");
    let mut files: Vec<String> = std::fs::read_dir(&folder)?.flatten().filter_map(|f| f.file_name().to_string_lossy().strip_suffix(".js").map(String::from)).filter(|n| n != "common").collect();
    files.sort();
    if which != "page" {
        files.retain(|f| which.split(',').any(|w| w == f));
    }
    let common = std::fs::read_to_string(folder.join("common.js"))?;
    std::fs::create_dir_all(util::root().join("test-results"))?;
    // Four browsers at a time: more of them starve each other and the waits get unreliable.
    let next = std::sync::atomic::AtomicUsize::new(0);
    let mut out: Vec<(usize, Vec<Line>)> = std::thread::scope(|s| {
        let work: Vec<_> = (0..4.min(files.len()))
            .map(|_| {
                s.spawn(|| {
                    let mut mine = vec![];
                    while let Some((i, f)) = { let i = next.fetch_add(1, std::sync::atomic::Ordering::SeqCst); files.get(i).map(|f| (i, f)) } {
                        mine.push((i, page(shots, f, &common, &server.url, false).unwrap_or_else(|e| vec![Line { group: f.clone(), name: "starts".into(), error: format!("{e:#}"), ms: 0 }])));
                    }
                    mine
                })
            })
            .collect();
        work.into_iter().flat_map(|w| w.join().unwrap()).collect()
    });
    out.sort_by_key(|o| o.0);
    Ok(out.into_iter().flat_map(|o| o.1).collect())
}

/// The real map services, one tile each.
fn live() -> Result<Vec<Line>> {
    crate::wasm("quick")?;
    page(false, "live", "", &serve::start(0)?.url, true)
}

fn page(shots: bool, file: &str, common: &str, url: &str, live: bool) -> Result<Vec<Line>> {
    let (_browser, mut p) = cdp::Browser::launch(1440, 900)?;
    // Nothing leaves the computer: maps, heights, houses and names come from serve.rs.
    p.send("Page.addScriptToEvaluateOnNewDocument", serde_json::json!({ "source": format!("globalThis.__MYWORLD_FAKE__ = {}; try {{ localStorage.setItem('myworldmap.settings', JSON.stringify({{ language: 'ko', theme: 'light', tutorial: false }})); }} catch {{}}", if live { "''" } else { "`${location.origin}/`" }) }))?;
    p.goto_app(url)?;
    let code = std::fs::read_to_string(util::root().join(format!("test/{}/{file}.js", if live { "live" } else { "pages" })))?;
    p.eval(&format!("{common}\n{code}\nwindow.__checks = checks;"))?;
    let names: Vec<String> = p.eval("return Object.keys(window.__checks);")?.as_array().ok_or_else(|| anyhow!("no checks"))?.iter().filter_map(|v| v.as_str().map(String::from)).collect();
    let folder = util::root().join("test-results");
    let mut out = vec![];
    for n in names {
        let (start, before) = (Instant::now(), p.errors.len());
        let mut error = p.eval(&format!("await window.__checks[{}]();", cdp::lit(&n))).err().map(|e| e.to_string()).unwrap_or_default();
        if error.is_empty() && p.errors.len() > before {
            error = format!("console: {}", p.errors[before..].join(" | "));
        }
        if shots || !error.is_empty() {
            p.picture(&folder.join(format!("{file}-{}.png", n.replace(' ', "-"))))?;
        }
        out.push(Line { group: file.into(), name: n, error, ms: start.elapsed().as_millis() });
    }
    Ok(out)
}

pub fn run(args: &[String]) -> Result<()> {
    let only = args.iter().position(|a| a == "--only").and_then(|i| args.get(i + 1)).cloned().unwrap_or_else(|| "engine,server,page,desktop".into());
    let shots = args.iter().any(|a| a == "--shots");
    let start = Instant::now();
    // --only engine, server, desktop, live, page (all of it), or files of test/pages such as land,sun
    let wants = |g: &str| only.split(',').any(|o| o == g);
    let which = if wants("page") { "page".to_string() } else { only.split(',').filter(|o| !["engine", "server", "desktop", "live"].contains(o)).collect::<Vec<_>>().join(",") };
    let lines: Vec<Line> = std::thread::scope(|s| {
        let rust = |group: &'static str, package: &'static str| (group, wants(group).then(|| s.spawn(move || crate_tests(group, package))));
        let p = (!which.is_empty()).then(|| s.spawn(|| pages(shots, &which)));
        let real = wants("live").then(|| s.spawn(live));
        [rust("engine", "worldcore"), rust("server", "worldserver"), ("page", p), rust("desktop", "myworldmap"), ("live", real), ("desktop", wants("desktop").then(|| s.spawn(move || crate::desktop::run(shots))))]
            .into_iter()
            .filter_map(|(g, j)| Some((g, j?)))
            .flat_map(|(group, j)| j.join().unwrap().unwrap_or_else(|e| vec![Line { group: group.into(), name: "starts".into(), error: format!("{e:#}"), ms: 0 }]))
            .collect()
    });
    for (i, l) in lines.iter().enumerate() {
        let badge = if l.error.is_empty() { "\x1b[30;42m PASS \x1b[0m" } else { "\x1b[97;41m FAIL \x1b[0m" };
        println!("{:>3}  {badge}  {:>6} ms  {:<10} {}", i + 1, l.ms, l.group, l.name);
        if !l.error.is_empty() {
            println!("                                  {}", l.error);
        }
    }
    let bad = lines.iter().filter(|l| !l.error.is_empty()).count();
    println!("\n{} passed, {bad} failed, {:.1} s", lines.len() - bad, start.elapsed().as_secs_f64());
    if bad > 0 {
        std::process::exit(1);
    }
    Ok(())
}
