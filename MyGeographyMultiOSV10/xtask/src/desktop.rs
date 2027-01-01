//! The desktop program itself, driven through its WebView2: its window, files, printing, rooms.
//! It runs beside the user's own copy, with settings and browser data in a folder of its own.
use crate::test::Line;
use crate::{cdp, serve, util};
use anyhow::{anyhow, bail, Result};
use std::path::Path;
use std::process::Child;
use std::time::{Duration, Instant};

struct Running(Child);
impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// The page of a window, known by a part of its address.
fn page(port: u16, part: &str) -> Result<cdp::Page> {
    let end = Instant::now() + Duration::from_secs(30);
    while Instant::now() < end {
        for (_, ws) in cdp::targets(port) {
            if let Ok(mut p) = cdp::Page::connect(&ws, "") {
                if p.eval("return location.href;").is_ok_and(|h| h.as_str().is_some_and(|h| h.contains(part))) {
                    p.send("Page.enable", serde_json::json!({}))?;
                    return Ok(p);
                }
            }
        }
        cdp::sleep(150);
    }
    bail!("no window with {part}")
}

pub fn run(shots: bool) -> Result<Vec<Line>> {
    if !cfg!(windows) {
        println!("The desktop window is driven on Windows only.");
        return Ok(vec![]);
    }
    crate::wasm("quick")?;
    let o = util::command("cargo").args(["build", "-p", "mygeography", "--color", "never"]).current_dir(util::root()).output()?;
    if !o.status.success() {
        bail!("{}", String::from_utf8_lossy(&o.stderr).lines().filter(|l| l.starts_with("error")).collect::<Vec<_>>().join(" "));
    }
    let server = serve::start(0)?;
    let folder = util::temp_dir("mygeography-desktop")?;
    let r = checks(&server.url, &folder, shots);
    cdp::sleep(400);
    let _ = std::fs::remove_dir_all(&folder);
    r
}

fn checks(url: &str, folder: &Path, shots: bool) -> Result<Vec<Line>> {
    let file = folder.join("집 1.mygeo");
    std::fs::write(&file, r#"{"format":"mygeo","version":1,"name":"집 1","region":{"lon":127.5,"lat":37.5,"w":6000,"h":5000},"map":"osm","overlays":[],"height":"terrarium","date":"2026-06-21","minutes":900,"zone":"Asia/Seoul","marks":[],"shapes":[],"ways":[],"views":[],"look":{}}"#)?;
    let port = util::free_port(9850)?;
    let built = crate::tasks::target_dir().join("debug");
    let exe = built.join(format!("MyGeography{}", std::env::consts::EXE_SUFFIX));
    let exe = if exe.exists() { exe } else { built.join("mygeography.exe") };
    let mut app = Running(util::command(&exe.to_string_lossy()).arg(&file).env("MYGEOGRAPHY_PAGE", url).env("MYGEOGRAPHY_TEST_LAND", "1").env("MYGEOGRAPHY_CONFIG_DIR", folder).env("MYGEOGRAPHY_DEBUG_PORT", port.to_string()).spawn()?);
    let mut p = page(port, "index.html").or_else(|_| page(port, "127.0.0.1"))?;
    p.wait_for("window.__app && window.__app.path", 30_000)?;
    let code = std::fs::read_to_string(util::root().join("test/desktop/desktop.js"))?;
    let lit = cdp::lit;
    let file_text = file.to_string_lossy().into_owned();
    p.eval(&format!("const FILE = {}, PDF = {}, PAGE = {};\n{code}\nwindow.__checks = checks;", lit(&file_text), lit(&folder.join("out.pdf").to_string_lossy()), lit(url)))?;
    let names: Vec<String> = p.eval("return Object.keys(window.__checks);")?.as_array().into_iter().flatten().filter_map(|v| v.as_str().map(String::from)).collect();
    let mut out = vec![];
    let results = util::root().join("test-results");
    std::fs::create_dir_all(&results)?;
    let mut add = |name: &str, start: Instant, r: Result<()>| out.push(Line { group: "desktop".into(), name: name.into(), error: r.err().map(|e| format!("{e:#}")).unwrap_or_default(), ms: start.elapsed().as_millis() });
    for n in &names {
        let (start, before) = (Instant::now(), p.errors.len());
        let mut r = p.eval(&format!("await window.__checks[{}]();", lit(n))).map(|_| ());
        if r.is_ok() && p.errors.len() > before {
            r = Err(anyhow!("console: {}", p.errors[before..].join(" | ")));
        }
        if shots || r.is_err() {
            p.picture(&results.join(format!("desktop-{}.png", n.replace(' ', "-"))))?;
        }
        add(n, start, r);
    }
    // Windows beside the main one.
    let start = Instant::now();
    add("the map prints into a PDF without a dialog", start, (|| {
        p.eval("const a = window.__app; for (let i = 0; i < 300 && (a.stale || a.making); i++) await new Promise((r) => setTimeout(r, 50)); a.run('print'); return 1;")?;
        p.wait_for("document.querySelector('[data-dialog=paper]')", 8000)?;
        p.eval("document.querySelector('[data-dialog=paper] [data-b=ok]').click(); return 1;")?;
        let mut w = page(port, "print.html")?;
        w.wait_for("window.__print && document.querySelectorAll('.page svg').length", 15_000)?;
        if shots {
            w.picture(&results.join("desktop-print-window.png"))?;
        }
        let pdf = folder.join("out.pdf");
        w.eval(&format!("await window.__TAURI__.core.invoke('print_test', {{ job: window.__print.wanted(), path: {} }});", lit(&pdf.to_string_lossy())))?;
        let b = std::fs::read(&pdf)?;
        let pages = String::from_utf8_lossy(&b).matches("/Type /Page\n").count() + String::from_utf8_lossy(&b).matches("/Type /Page\r").count();
        if !b.starts_with(b"%PDF") || b.len() < 5000 || pages > 2 {
            bail!("{} bytes, {pages} pages", b.len());
        }
        if !w.errors.is_empty() {
            bail!("console: {}", w.errors.join(" | "));
        }
        let _ = w.eval("setTimeout(() => window.__TAURI__.window.getCurrentWindow().close(), 50);");
        Ok(())
    })());
    let start = Instant::now();
    add("the guide and the tutorial open in windows", start, (|| {
        for (act, part) in [("guide", "guide.html"), ("lessons", "guide.html#tutorial")] {
            p.eval(&format!("await window.__app.run('{act}'); return 1;"))?;
            let mut w = page(port, part)?;
            w.wait_for("window.__ready && document.querySelectorAll('#text h2').length > 3", 15_000)?;
            if shots {
                w.picture(&results.join(format!("desktop-{act}.png")))?;
            }
            if !w.errors.is_empty() {
                bail!("console: {}", w.errors.join(" | "));
            }
            // From the tutorial the print window opens, never the dialog of the browser.
            if act == "lessons" {
                w.eval("document.querySelector('#top [data-act=print]').click(); return 1;")?;
                let mut o = page(port, "print.html")?;
                o.wait_for("window.__ready && window.__print.settled() && document.querySelectorAll('.page .text').length > 5", 20_000)?;
                if shots {
                    o.picture(&results.join("desktop-print-document.png"))?;
                }
                let sheets = o.eval("return document.querySelectorAll('.page').length;")?.as_u64().unwrap_or(0);
                let pdf = folder.join("lessons.pdf");
                o.eval(&format!("await window.__TAURI__.core.invoke('print_test', {{ job: window.__print.wanted(), path: {} }});", lit(&pdf.to_string_lossy())))?;
                let b = std::fs::read(&pdf)?;
                let t = String::from_utf8_lossy(&b);
                let pages = t.matches("/Type /Page\n").count() + t.matches("/Type /Page\r").count();
                if !b.starts_with(b"%PDF") || (pages > 0 && pages as u64 != sheets) || b.len() < 50_000 {
                    bail!("{} bytes, {pages} pages for {sheets} sheets", b.len());
                }
                if !o.errors.is_empty() {
                    bail!("console: {}", o.errors.join(" | "));
                }
                let _ = o.eval("setTimeout(() => window.__TAURI__.window.getCurrentWindow().close(), 50);");
            }
            let _ = w.eval("setTimeout(() => window.__TAURI__.window.getCurrentWindow().close(), 50);");
            cdp::sleep(300);
        }
        Ok(())
    })());
    // Unsaved work is asked about; then the program ends.
    let start = Instant::now();
    add("closing asks, saves and ends the program", start, (|| {
        p.eval("window.__app.change((d) => { d.name = 'kept at the end'; }); window.__app.run('win-close'); return 1;")?;
        p.wait_for("document.querySelector('[data-dialog=unsaved]')", 5000)?;
        p.eval("document.querySelector('[data-dialog=unsaved] [data-x]').click();")?;
        cdp::sleep(400);
        if app.0.try_wait()?.is_some() {
            bail!("it closed although nothing was chosen");
        }
        p.eval("window.__app.run('win-close'); return 1;")?;
        p.wait_for("document.querySelector('[data-dialog=unsaved]')", 5000)?;
        let _ = p.eval("setTimeout(() => document.querySelector('[data-dialog=unsaved] [data-b=save]').click(), 50);");
        let end = Instant::now() + Duration::from_secs(10);
        while app.0.try_wait()?.is_none() {
            if Instant::now() > end {
                bail!("it is still running");
            }
            cdp::sleep(100);
        }
        if !std::fs::read_to_string(&file)?.contains("kept at the end") {
            bail!("it ended without saving");
        }
        Ok(())
    })());
    Ok(out)
}
