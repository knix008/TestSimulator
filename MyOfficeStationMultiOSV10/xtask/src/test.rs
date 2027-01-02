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

/// The tests cargo runs in our crates.
fn crate_tests(group: &str, package: &str) -> Result<Vec<Line>> {
    let start = Instant::now();
    let o = util::command("cargo").args(["test", "-p", package, "--color", "never"]).current_dir(util::root()).output()?;
    let text = String::from_utf8_lossy(&o.stdout).into_owned();
    let mut out: Vec<Line> = text
        .lines()
        .filter_map(|l| l.strip_prefix("test ")?.split_once(" ... "))
        .map(|(n, r)| Line { group: group.into(), name: n.into(), error: if r.starts_with("ok") { String::new() } else { text.lines().skip_while(|l| !(l.contains(n) && l.contains("panicked"))).take(4).collect::<Vec<_>>().join(" ") }, ms: 0 })
        .collect();
    if !o.status.success() && out.iter().all(|l| l.error.is_empty()) {
        out.push(Line { group: group.into(), name: "builds".into(), error: String::from_utf8_lossy(&o.stderr).lines().filter(|l| l.starts_with("error")).collect::<Vec<_>>().join(" "), ms: 0 });
    }
    if let Some(l) = out.last_mut() {
        l.ms = start.elapsed().as_millis();
    }
    Ok(out)
}

/// Runs the checks of a file in the page, one after the other.
pub fn checks(p: &mut cdp::Page, group: &str, file: &str, camera: &str, shots: bool) -> Result<Vec<Line>> {
    let test = util::root().join("test");
    let common = std::fs::read_to_string(test.join("pages/common.js"))?;
    let code = std::fs::read_to_string(test.join(file))?;
    p.eval(&format!("const CAMERA = {};\n{common}\n{code}\nwindow.__checks = checks;", cdp::lit(camera)))?;
    let names: Vec<String> = p.eval("return Object.keys(window.__checks);")?.as_array().ok_or_else(|| anyhow!("no checks"))?.iter().filter_map(|v| v.as_str().map(String::from)).collect();
    let folder = util::root().join("test-results");
    std::fs::create_dir_all(&folder)?;
    let mut out = vec![];
    for n in names {
        let (start, before) = (Instant::now(), p.errors.len());
        let mut error = p.eval(&format!("await window.__checks[{}]();", cdp::lit(&n))).err().map(|e| e.to_string()).unwrap_or_default();
        if error.is_empty() && p.errors.len() > before {
            error = format!("console: {}", p.errors[before..].join(" | "));
        }
        if shots || !error.is_empty() {
            p.picture(&folder.join(format!("{group}-{}.png", n.replace([' ', ',', ':'], "-"))))?;
        }
        out.push(Line { group: group.into(), name: n, error, ms: start.elapsed().as_millis() });
    }
    Ok(out)
}

/// A file of test/pages with a station and a browser of its own; layout also in a small window.
fn page(file: &str, width: u32, height: u32, shots: bool) -> Result<Vec<Line>> {
    let station = serve::Station::start()?;
    let (_browser, mut p) = cdp::Browser::launch(width, height)?;
    p.goto_app(&station.url)?;
    let group = if width == 1440 { file.to_string() } else { format!("{file} {width}") };
    checks(&mut p, &group, &format!("pages/{file}.js"), &station.camera, shots)
}

pub fn run(args: &[String]) -> Result<()> {
    let only = args.iter().position(|a| a == "--only").and_then(|i| args.get(i + 1)).cloned().unwrap_or_else(|| "net,terminal,face,camera,server,web,page,desktop".into());
    let shots = args.iter().any(|a| a == "--shots");
    let start = Instant::now();
    let wants = |g: &str| only.split(',').any(|o| o == g);
    let files: Vec<(&str, u32, u32)> = [("basics", 1440, 900), ("work", 1440, 900), ("plans", 1440, 900), ("build", 1440, 900), ("tools", 1440, 900), ("manage", 1440, 900), ("chat", 1440, 900), ("layout", 1440, 900), ("layout", 1010, 640), ("layout", 480, 900)].into_iter().filter(|f| wants("page") || wants(f.0)).collect();
    if !files.is_empty() || wants("desktop") {
        serve::build(&["station", "camera", "web"])?;
    }
    let lines: Vec<Line> = std::thread::scope(|s| {
        let mut jobs = vec![];
        // One after the other in one thread: cargo locks its folder anyway.
        jobs.push(("rust".to_string(), s.spawn(|| {
            let mut out = vec![];
            for (g, package) in [("net", "net"), ("terminal", "terminal"), ("face", "face"), ("camera", "camera"), ("server", "station"), ("web", "web")] {
                if wants(g) { out.extend(crate_tests(g, package)?) }
            }
            if wants("desktop") {
                out.extend(crate_tests("desktop", "myofficestation")?);
                serve::build(&["myofficestation", "cameraapp"])?;
                // Two programs with folders and ports of their own.
                let (a, b) = std::thread::scope(|s| { let b = s.spawn(|| crate::desktop::camera(shots)); (crate::desktop::run(shots), b.join().unwrap()) });
                out.extend(a?);
                out.extend(b?);
            }
            Ok(out)
        })));
        for (f, w, h) in files {
            jobs.push((f.to_string(), s.spawn(move || page(f, w, h, shots))));
        }
        jobs.into_iter().flat_map(|(group, j)| j.join().unwrap().unwrap_or_else(|e: anyhow::Error| vec![Line { group, name: "starts".into(), error: format!("{e:#}"), ms: 0 }])).collect()
    });
    let wide = lines.iter().map(|l| l.group.len()).max().unwrap_or(0);
    for (i, l) in lines.iter().enumerate() {
        let badge = if l.error.is_empty() { "\x1b[30;42m PASS \x1b[0m" } else { "\x1b[97;41m FAIL \x1b[0m" };
        println!("{:>3}  {badge}  {:>6} ms  {:<wide$}  {}", i + 1, l.ms, l.group, l.name);
        if !l.error.is_empty() {
            println!("{:>28}{}", "", l.error);
        }
    }
    let bad = lines.iter().filter(|l| !l.error.is_empty()).count();
    println!("\n{} passed, {bad} failed, {:.1} s", lines.len() - bad, start.elapsed().as_secs_f64());
    if bad > 0 {
        std::process::exit(1);
    }
    Ok(())
}
