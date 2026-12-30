//! The desktop checks (Windows): the built app (the exe MYHANGULDOCS_E2E_EXE names, or the release build)
//! started with a throw-away profile, settings folder and DevTools port, so the user's own MyHangulDocs is
//! never touched. No printer is used: the sheets go into a folder.
use super::gui::ERRORS;
use super::{load_checks, run_page_checks, Options, Report};
use crate::cdp::{self, lit, Page};
use crate::report::TestResult;
use crate::spinner::spin;
use crate::util;
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Instant;

/// The app's process and its folder: ended and removed when the checks are done.
struct App(Child, PathBuf);
impl Drop for App {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
        cdp::sleep(500);
        let _ = std::fs::remove_dir_all(&self.1);
    }
}

fn exe() -> Result<PathBuf> {
    if let Some(e) = std::env::var_os("MYHANGULDOCS_E2E_EXE") {
        return Ok(e.into());
    }
    let built = util::target_dir().join("release").join("MyHangulDocs.exe");
    if !built.exists() || std::fs::metadata(&built)?.modified()? < util::newest(&util::root().join("src")).max(util::newest(&util::root().join("src-tauri").join("src"))) {
        spin("building the desktop app… (some minutes)");
        let o = util::command("cargo").args(["tauri", "build", "--no-bundle"]).current_dir(util::root()).output()?;
        if !o.status.success() {
            bail!("the app does not build: {}", super::tail(&String::from_utf8_lossy(&o.stderr), 8));
        }
    }
    Ok(built)
}

/// The window whose label starts with `label`, once it is there.
fn window(port: u16, label: &str, timeout_ms: u64) -> Result<Page> {
    let end = Instant::now() + std::time::Duration::from_millis(timeout_ms);
    while Instant::now() < end {
        for (_, ws) in cdp::targets(port) {
            let Ok(mut page) = Page::connect(&ws, label) else { continue };
            if page.eval("return globalThis.__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? '';").is_ok_and(|v| v.as_str().is_some_and(|l| l.starts_with(label))) {
                return Ok(page);
            }
        }
        cdp::sleep(150);
    }
    bail!("no window {label}")
}

/// One conversation with the program started as `--mcp`.
struct Outside(Child, BufReader<std::process::ChildStdout>, u64);
impl Outside {
    fn start(exe: &Path, folder: &Path) -> Result<Self> {
        let mut c = Command::new(exe).arg("--mcp").env("MYHANGULDOCS_CONFIG_DIR", folder).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
        let out = BufReader::new(c.stdout.take().context("no output")?);
        Ok(Self(c, out, 0))
    }
    fn ask(&mut self, method: &str, params: Value) -> Result<Value> {
        self.2 += 1;
        writeln!(self.0.stdin.as_mut().context("no input")?, "{}", json!({ "jsonrpc": "2.0", "id": self.2, "method": method, "params": params }))?;
        let mut l = String::new();
        self.1.read_line(&mut l)?;
        Ok(serde_json::from_str::<Value>(&l)?["result"].take())
    }
    fn tool(&mut self, name: &str, arguments: Value) -> Result<Value> {
        self.ask("tools/call", json!({ "name": name, "arguments": arguments }))
    }
}
impl Drop for Outside {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

pub(super) fn run(report: Report, options: &Options) -> Result<()> {
    if !cfg!(windows) {
        return Ok(());
    }
    let exe = exe()?;
    let folder = util::temp_dir("myhanguldocs-desktop")?;
    let port = util::free_port(9900 + (std::process::id() % 90) as u16)?;
    let doc = folder.join("한글 문서.hwpx");
    std::fs::copy(std::fs::read_dir(util::root().join("samples"))?.flatten().map(|e| e.path()).find(|p| p.extension().is_some_and(|e| e == "hwpx")).context("no .hwpx among the samples")?, &doc)?;
    spin("starting the desktop app…");
    let child = util::command(&exe.to_string_lossy())
        .arg(&doc)
        .env("MYHANGULDOCS_CONFIG_DIR", folder.join("config"))
        .env("MYHANGULDOCS_PRINT_DIR", folder.join("printed"))
        .env("MYHANGULDOCS_OPEN_LOG", folder.join("opened.txt"))
        .env("WEBVIEW2_USER_DATA_FOLDER", folder.join("webview"))
        .env("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let _app = App(child, folder.clone());
    let mut results = Vec::new();
    let start = Instant::now();
    let mut main = match window(port, "main", 40_000).and_then(|mut p| p.wait_for("globalThis.__app?.ready", 30_000).map(|()| p)) {
        Ok(p) => p,
        Err(e) => {
            report(TestResult::fail("start", "the built app starts", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
            return Ok(());
        }
    };
    main.eval(ERRORS)?;
    let mut step = |group: &str, name: &str, work: &mut dyn FnMut() -> Result<()>| {
        if options.filter.as_deref().is_some_and(|f| !f.split('|').any(|p| name.contains(p) || group.contains(p))) {
            return;
        }
        spin(&format!("desktop: {name}…"));
        let start = Instant::now();
        let r = work();
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        results.push(match r { Ok(()) => TestResult::pass(group, name, ms), Err(e) => TestResult::fail(group, name, ms, &format!("{e:#}")) });
    };
    let quiet = "const a = globalThis.__app; const wait = async (f, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('waited too long for ' + f); await new Promise((r) => setTimeout(r, 40)); } };";
    step("start", "the built app opens the file of its command line", &mut || {
        main.eval(&format!("{quiet} await wait(() => a.docs.some((d) => d.kind === 'hwp' && d.path?.endsWith('.hwpx') && d.view.state?.pages > 0)); return true;")).map(|_| ())
    });
    for ext in ["hwp", "hwpx", "docx", "odt", "rtf", "html", "md", "txt", "pdf"] {
        let to = folder.join(format!("새 폴더/결과 문서.{ext}"));
        step("files", &format!("saves as .{ext} and opens it again"), &mut || {
            let v = main.eval(&format!("{quiet} const {{ runTool }} = await import(new URL('/src/ai/tools.js', location.origin).href); await a.openSample(0); const s = await runTool(a, 'documents', {{ action: 'save', path: {0}, format: '{ext}' }}); if (s.bad) throw new Error(s.text); const o = await runTool(a, 'documents', {{ action: 'open', path: {0} }}); if (o.bad) throw new Error(o.text); return a.doc.kind;", lit(&to.to_string_lossy())))?;
            let size = std::fs::metadata(&to)?.len();
            if size < 100 {
                bail!("only {size} bytes");
            }
            if v != match ext { "md" => "md", "pdf" => "pdf", _ => "hwp" } {
                bail!("opened as {v}");
            }
            Ok(())
        });
    }
    step("windows", "settings open in a window of their own", &mut || {
        main.eval("globalThis.__app.settingsWindow('general'); return true;")?;
        let mut w = window(port, "dlg-", 15_000)?;
        w.wait_for("document.querySelector('.settings-dialog .settings-pane')", 10_000)?;
        w.wait_for("innerWidth > 600", 5_000)?;
        w.eval("document.querySelector('.popup-close, [data-dialog-button=\"cancel\"], .popup-foot button')?.click(); return true;").map(|_| ())
    });
    cdp::sleep(500);
    step("printing", "the print window sends every sheet to the printer at once", &mut || {
        main.eval(&format!("{quiet} await a.openSample(0); a.print(); return true;"))?;
        let mut w = window(port, "dlg-print", 15_000)?;
        w.wait_for("document.querySelector('.pw-paper-sheet img')?.naturalWidth > 100 && !document.querySelector('[data-dialog-button=\"ok\"]').disabled", 20_000)?;
        let sheets = w.eval("return Number(document.querySelector('.pw-at').textContent.split('/')[1]);")?.as_u64().unwrap_or(0);
        let _ = w.eval("setTimeout(() => document.querySelector('[data-dialog-button=\"ok\"]').click(), 0); return true;");
        let done = folder.join("printed").join("printed");
        let end = Instant::now() + std::time::Duration::from_secs(60);
        while !done.exists() {
            if Instant::now() > end {
                bail!("nothing was printed");
            }
            cdp::sleep(100);
        }
        cdp::sleep(100);
        let n: u64 = std::fs::read_to_string(&done)?.parse()?;
        if n != sheets || n == 0 {
            bail!("{n} of {sheets} sheets arrived");
        }
        let job: Value = serde_json::from_slice(&std::fs::read(folder.join("printed").join("job.json"))?)?;
        if job["printer"] != "Test printer" || (job["width_mm"].as_f64().unwrap_or(0.0) - 210.0).abs() > 1.0 {
            bail!("the job says {job}");
        }
        Ok(())
    });
    step("other programs", "another AI program works on the open document", &mut || {
        main.eval(&format!("{quiet} a.set({{ mcpOn: true }}); await new Promise((r) => setTimeout(r, 600)); return true;"))?;
        let mut o = Outside::start(&exe, &folder.join("config"))?;
        let hello = o.ask("initialize", json!({ "protocolVersion": "2025-06-18" }))?;
        if hello["serverInfo"]["title"] != "MyHangulDocs" {
            bail!("{hello}");
        }
        let tools = o.ask("tools/list", json!({}))?;
        if tools["tools"].as_array().map(Vec::len) != Some(5) {
            bail!("the tools are {tools}");
        }
        let v = o.tool("documents", json!({ "action": "new" }))?;
        if v["isError"] == true {
            bail!("{v}");
        }
        let v = o.tool("commands", json!({ "commands": [{ "method": "insert_text", "args": { "text": "밖에서 쓴 글" } }] }))?;
        if v["isError"] == true {
            bail!("{v}");
        }
        let v = o.tool("look", json!({ "page": 1 }))?;
        if v["content"][0]["type"] != "image" {
            bail!("no picture came");
        }
        let there = main.eval("return globalThis.__app.doc.engine !== undefined && (await import(new URL('/src/engine.js', location.origin).href)).call('stats', { doc: globalThis.__app.doc.engine }).chars > 0;")?;
        if there != true {
            bail!("the words did not arrive");
        }
        Ok(())
    });
    for r in results {
        report(r);
    }
    spin("desktop: the checks of the page…");
    load_checks(&mut main)?;
    run_page_checks(&mut main, options.filter.as_deref(), report, "desktop")
}
