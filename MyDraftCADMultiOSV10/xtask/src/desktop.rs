//! The desktop program itself, driven through its WebView2: its window, files, printing.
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
    let o = util::command("cargo").args(["build", "-p", "mydraftcad", "--color", "never"]).current_dir(util::root()).output()?;
    if !o.status.success() {
        bail!("{}", String::from_utf8_lossy(&o.stderr).lines().filter(|l| l.starts_with("error")).collect::<Vec<_>>().join(" "));
    }
    let server = serve::start(0)?;
    let folder = util::temp_dir("mydraftcad-desktop")?;
    let r = checks(&server.url, &folder, shots);
    cdp::sleep(400);
    let _ = std::fs::remove_dir_all(&folder);
    r
}

/// A made-up AI service: it lists one model, and draws a circle for whoever brings the right key.
fn service() -> Result<String> {
    use std::io::{Read, Write};
    let l = std::net::TcpListener::bind("127.0.0.1:0")?;
    let url = format!("http://{}/v1", l.local_addr()?);
    std::thread::spawn(move || {
        for mut c in l.incoming().flatten() {
            let (mut heard, mut b) = (vec![], [0; 16384]);
            loop {
                let t = String::from_utf8_lossy(&heard).to_lowercase();
                let long = t.split("content-length: ").nth(1).and_then(|x| x.split('\r').next()).and_then(|x| x.parse::<usize>().ok()).unwrap_or(0);
                if heard.windows(4).position(|w| w == b"\r\n\r\n").is_some_and(|i| heard.len() >= i + 4 + long) {
                    break;
                }
                match c.read(&mut b) {
                    Ok(n) if n > 0 => heard.extend(&b[..n]),
                    _ => break,
                }
            }
            let t = String::from_utf8_lossy(&heard);
            let (status, body) = if !t.to_lowercase().contains("authorization: bearer kept-secret\r\n") {
                ("401 Unauthorized", r#"{"error":{"message":"no key"}}"#.to_string())
            } else if t.starts_with("GET") {
                ("200 OK", r#"{"data":[{"id":"made-up"}]}"#.into())
            } else {
                let say = |t: &str| format!("data: {}\n\n", serde_json::json!({ "choices": [{ "delta": { "content": t } }] }));
                ("200 OK", format!("{}{}data: {}\n\ndata: [DONE]\n\n", say("원입니다.\n```design\n"), say("circle; 0,0; 7\n```"), r#"{"choices":[{"delta":{},"finish_reason":"stop"}]}"#))
            };
            let _ = write!(c, "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        }
    });
    Ok(url)
}

/// Another AI program: it starts this one with --mcp and speaks with it a line at a time.
fn outsider(exe: &Path, folder: &Path, p: &mut cdp::Page) -> Result<()> {
    use serde_json::{json, Value};
    use std::io::{BufRead, BufReader, Write};
    let mut c = util::command(&exe.to_string_lossy()).arg("--mcp").env("MYDRAFTCAD_CONFIG_DIR", folder).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).spawn()?;
    let (mut say, mut hear) = (c.stdin.take().ok_or(anyhow!("no input"))?, BufReader::new(c.stdout.take().ok_or(anyhow!("no output"))?));
    let _end = Running(c);
    let mut ask = |method: &str, params: Value| -> Result<Value> {
        writeln!(say, "{}", json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }))?;
        let mut l = String::new();
        hear.read_line(&mut l)?;
        Ok(serde_json::from_str::<Value>(&l)?["result"].take())
    };
    if ask("initialize", json!({ "protocolVersion": "2025-06-18" }))?["serverInfo"]["name"] != "mydraftcad" { bail!("no greeting") }
    let mut call = |name: &str, args: Value, good: bool| -> Result<Value> {
        let r = ask("tools/call", json!({ "name": name, "arguments": args }))?;
        if r["isError"] == good { bail!("{name}: {}", r["content"][0]["text"]) }
        Ok(r["content"][0].clone())
    };
    // Shut until the user opens it in the settings.
    call("look", json!({}), false)?;
    p.eval("await window.__app.run('new'); window.__app.run('settings-link'); for (let i = 0; i < 100 && !document.querySelector('[data-set=link]'); i++) await new Promise((r) => setTimeout(r, 50));
      document.querySelector('.link-on-cursor').click(); for (let i = 0; i < 100 && !document.querySelector('.link-off-cursor'); i++) await new Promise((r) => setTimeout(r, 50));
      if (!document.querySelector('.link-off-cursor')) throw new Error('not registered: ' + document.querySelector('.link-pane .result').textContent); return 1;")?;
    p.picture(&util::root().join("test-results/desktop-link.png"))?;
    let list: Value = serde_json::from_str(&std::fs::read_to_string(folder.join("cursor.json"))?)?;
    if list["mcpServers"]["mydraftcad"]["args"] != json!(["--mcp"]) { bail!("the list: {list}") }
    p.eval("document.querySelector('[data-set=link]').click(); document.querySelector('.dialog [data-b=ok]').click(); return 1;")?;
    let end = Instant::now() + Duration::from_secs(10);
    while !folder.join("link.json").exists() {
        if Instant::now() > end { bail!("it does not listen") }
        cdp::sleep(50);
    }
    call("draw", json!({ "lines": ["rect; 0,0; 100,60", "circle; 50,30; 10"] }), true)?;
    if p.eval("return window.__app.state.count;")? != 2 { bail!("nothing is drawn") }
    if call("picture", json!({}), true)?["data"].as_str().is_none_or(|d| !d.starts_with("iVBOR") || d.len() < 2000) { bail!("no picture") }
    call("save", json!({}), false)?;
    call("undo", json!({}), true)?;
    p.eval("const a = window.__app; a.keep({ link: false }); a.applied(false); for (let i = 0; i < 100 && a.state.count; i++) await new Promise((r) => setTimeout(r, 50)); return 1;")?;
    let end = Instant::now() + Duration::from_secs(10);
    while folder.join("link.json").exists() {
        if Instant::now() > end { bail!("it goes on listening") }
        cdp::sleep(50);
    }
    call("look", json!({}), false)?;
    // The drawing that was on show before comes back.
    p.eval("const a = window.__app; const { ask } = await import('/src/engine.js'); ask('close', { id: a.state.tab }); const t = ask('state').tabs.find((x) => a.paths.has(x.id)); await a.run(`doc-${t.id}`); return 1;")?;
    Ok(())
}

fn checks(url: &str, folder: &Path, shots: bool) -> Result<Vec<Line>> {
    let file = folder.join("도면 1.mdc");
    std::fs::copy(util::root().join("samples/flange.ko.mdc"), &file)?;
    let model = folder.join("블록.sc");
    std::fs::copy(util::root().join("test/files/block.sc"), &model)?;
    let port = util::free_port(9850)?;
    let exe = util::root().join("target/debug").join(format!("MyDraftCAD{}", std::env::consts::EXE_SUFFIX));
    let exe = if exe.exists() { exe } else { util::root().join("target/debug/mydraftcad.exe") };
    let mut app = Running(util::command(&exe.to_string_lossy()).arg(&model).arg(&file).env("MYDRAFTCAD_PAGE", url).env("MYDRAFTCAD_CONFIG_DIR", folder).env("MYDRAFTCAD_DEBUG_PORT", port.to_string()).spawn()?);
    let mut p = page(port, "index.html").or_else(|_| page(port, "127.0.0.1"))?;
    // The files open one after the other: the drawing comes last.
    p.wait_for(&format!("window.__app?.ready && window.__app.view === 'draw' && window.__app.paths.get(window.__app.state.tab) === {}", cdp::lit(&file.to_string_lossy())), 30_000)?;
    let code = std::fs::read_to_string(util::root().join("test/desktop/desktop.js"))?;
    let lit = cdp::lit;
    let file_text = file.to_string_lossy().into_owned();
    p.eval(&format!("const FILE = {}, MODEL = {}, PDF = {}, PAGE = {}, AI = {};\n{code}\nwindow.__checks = checks;", lit(&file_text), lit(&model.to_string_lossy()), lit(&folder.join("out.pdf").to_string_lossy()), lit(url), lit(&service()?)))?;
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
    let start = Instant::now();
    add("Cursor and Claude draw through the program", start, outsider(&exe, folder, &mut p));
    // Windows beside the main one.
    let start = Instant::now();
    add("the drawing prints into a PDF without a dialog", start, (|| {
        p.eval("await window.__app.run('print'); return 1;")?;
        let mut w = page(port, "print.html")?;
        w.wait_for("window.__print && document.querySelectorAll('.page svg').length", 15_000)?;
        if shots {
            w.picture(&results.join("desktop-print-window.png"))?;
        }
        let pdf = folder.join("out.pdf");
        w.eval(&format!("await window.__TAURI__.core.invoke('print_test', {{ job: window.__print.wanted(), path: {} }});", lit(&pdf.to_string_lossy())))?;
        let b = std::fs::read(&pdf)?;
        let pages = String::from_utf8_lossy(&b).matches("/Type /Page\n").count() + String::from_utf8_lossy(&b).matches("/Type /Page\r").count();
        if !b.starts_with(b"%PDF") || b.len() < 5000 || pages > 1 {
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
        p.eval("const { ask } = await import('/src/engine.js'); window.__app.do(() => ask('script', { text: 'text\\ntext=kept at the end\\n0,0\\nk' })); window.__app.run('win-close'); return 1;")?;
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
