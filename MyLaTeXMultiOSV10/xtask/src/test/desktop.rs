//! The desktop checks (Windows): the built app (the exe MYLATEX_E2E_EXE names, or the release build)
//! started with a throw-away profile, settings folder and DevTools port, so the user's own MyLaTeX is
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
    if let Some(e) = std::env::var_os("MYLATEX_E2E_EXE") {
        return Ok(e.into());
    }
    let built = util::target_dir().join("release").join("MyLaTeX.exe");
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

/// Waits until a window has closed: one that is still closing would be taken for the next.
fn gone(port: u16, label: &str) -> Result<()> {
    let end = Instant::now() + std::time::Duration::from_secs(10);
    while Instant::now() < end {
        if window(port, label, 1).is_err() {
            return Ok(());
        }
        cdp::sleep(150);
    }
    bail!("the window {label} is still there")
}

/// One conversation with the program started as `--mcp`.
struct Outside(Child, BufReader<std::process::ChildStdout>, u64);
impl Outside {
    fn start(exe: &Path, folder: &Path) -> Result<Self> {
        let mut c = Command::new(exe).arg("--mcp").env("MYLATEX_CONFIG_DIR", folder).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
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
    let folder = util::temp_dir("mylatex-desktop")?;
    let port = util::free_port(9900 + (std::process::id() % 90) as u16)?;
    // A document in a folder with a space and Korean in its name.
    let project = folder.join("내 문서");
    std::fs::create_dir_all(&project)?;
    let doc = project.join("한글 문서.tex");
    std::fs::write(&doc, "\\documentclass{article}\r\n\\usepackage[hangul]{kotex}\r\n\\begin{document}\r\n바깥에서 연 글입니다.\r\n\\end{document}\r\n")?;
    spin("starting the desktop app…");
    let child = util::command(&exe.to_string_lossy())
        .arg(&doc)
        .env("MYLATEX_CONFIG_DIR", folder.join("config"))
        .env("MYLATEX_PRINT_DIR", folder.join("printed"))
        .env("MYLATEX_OPEN_LOG", folder.join("opened.txt"))
        .env("WEBVIEW2_USER_DATA_FOLDER", folder.join("webview"))
        .env("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let mut app = App(child, folder.clone());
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
        main.eval(&format!("{quiet} await wait(() => a.docs.some((d) => d.kind === 'tex' && d.path === '한글 문서.tex' && !d.view.readOnly)); return true;")).map(|_| ())
    });
    step("typesetting", "a file on the disk becomes pages, with the engine of the program", &mut || {
        let v = main.eval(&format!("{quiet} const r = await a.build({{ quiet: true }}); return [r.ok, r.engine, a.project.pdf?.pages.length ?? 0, r.notes.map((n) => n.text)];"))?;
        if v[0] != true || v[2].as_u64() != Some(1) {
            bail!("{v}");
        }
        Ok(())
    });
    step("files", "saving keeps the line ends of the file", &mut || {
        main.eval(&format!("{quiet} const v = a.view; const p = v.text().indexOf('글입니다'); v.edits([{{ from: p, to: p, insert: '새 ' }}]); await a.save(a.doc, {{ build: false }}); return true;"))?;
        let t = std::fs::read_to_string(&doc)?;
        if !t.contains("새 글입니다") || t.matches("\r\n").count() != t.matches('\n').count() {
            bail!("{t:?}");
        }
        Ok(())
    });
    step("files", "a sample becomes a folder among the projects and is typeset", &mut || {
        main.eval(&format!("{quiet} await a.newProject('', {{ sample: 'labreport', name: '실험: 보고서', language: 'ko' }}); const r = await a.build({{ quiet: true }}); if (!r.ok) throw new Error(JSON.stringify(r.notes)); return true;"))?;
        let there = std::fs::read_dir(folder.join("config").join("projects"))?.flatten().any(|e| e.path().join("main.tex").is_file());
        if !there {
            bail!("no main.tex among the projects");
        }
        Ok(())
    });
    for (ext, call) in [("pdf", "return { data: a.project.pdf.bytes }"), ("ps", "return m.ask('pdf_ps', { pdf: a.pdfNow().id })"), ("eps", "return m.ask('pdf_eps', { pdf: a.pdfNow().id, page: 0 })")] {
        let to = project.join(format!("결과 문서.{ext}"));
        step("files", &format!("a page is written as .{ext} and that file opens"), &mut || {
            let v = main.eval(&format!("{quiet} const m = await import(new URL('/src/engine.js', location.origin).href); const b = await import(new URL('/src/platform/backend.js', location.origin).href); const back = a.doc; const r = (() => {{ {call}; }})(); await b.ask('write', {{ root: {}, path: '결과 문서.{ext}' }}, r.data); await a.openFile({{ path: {} }}); await wait(() => a.doc.kind === 'pdf'); const n = a.doc.view.sizes.length; await a.close(); a.show(back); return n;", lit(&project.to_string_lossy()), lit(&to.to_string_lossy())))?;
            if std::fs::metadata(&to)?.len() < 500 || v.as_u64().unwrap_or(0) < 1 {
                bail!("{v} pages");
            }
            Ok(())
        });
    }
    step("windows", "the preview stands in a window of its own and comes back", &mut || {
        main.eval(&format!("{quiet} a.previewWindow(); return true;"))?;
        let mut w = window(port, "preview", 15_000)?;
        w.wait_for("document.querySelector('.preview-pages canvas, .preview-pages img')", 20_000)?;
        main.eval(&format!("{quiet} a.previewWindow(); await wait(() => a.settings.previewPlace === 'beside' && document.querySelector('#preview-pane').offsetWidth > 100); return true;"))?;
        gone(port, "preview")
    });
    step("windows", "the preview's window fits its page, prints, and its own button closes it", &mut || {
        main.eval(&format!("{quiet} a.previewWindow(); return true;"))?;
        let mut w = window(port, "preview", 15_000)?;
        w.wait_for("document.querySelector('.preview-pages canvas') && document.querySelector('[data-resize-grip]') && document.querySelectorAll('.guide-statusbar .guide-status-text').length === 4", 20_000)?;
        w.wait_for("innerWidth > 500", 5_000)?;
        // The page grows with the window: whole pages first, then a size chosen by hand.
        for how in ["page", "in"] {
            w.eval(&format!("document.querySelector('[data-pv=\"{how}\"]').click(); return true;"))?;
            let zoom = "return Number.parseFloat(document.querySelector('.preview-scale').textContent);";
            let small = w.eval(zoom)?.as_f64().unwrap_or(0.0);
            w.eval("globalThis.wasWide = innerWidth; document.querySelector('[data-window=\"maximize\"]').click(); return true;")?;
            w.wait_for("innerWidth > wasWide + 100", 5_000)?;
            cdp::sleep(500);
            let large = w.eval(zoom)?.as_f64().unwrap_or(0.0);
            w.eval("document.querySelector('[data-window=\"maximize\"]').click(); return true;")?;
            w.wait_for("innerWidth === wasWide", 5_000)?;
            cdp::sleep(500);
            let back = w.eval(zoom)?.as_f64().unwrap_or(0.0);
            if large <= small || (back - small).abs() > 2.5 {
                bail!("{how}: {small} % became {large} % and then {back} %");
            }
        }
        w.eval("document.querySelector('[data-pv=\"print\"]').click(); return true;")?;
        let mut p = window(port, "dlg-print", 15_000)?;
        p.wait_for("document.querySelector('.pw-paper-sheet img')?.naturalWidth > 100 && document.querySelector('[data-o=\"printer\"]') && document.querySelector('[data-dialog-grip]')", 20_000)?;
        let _ = p.eval("setTimeout(() => document.querySelector('[data-dialog-button=\"cancel\"]').click(), 0); return true;");
        cdp::sleep(400);
        let _ = w.eval("setTimeout(() => document.querySelector('[data-window=\"close\"]').click(), 0); return true;");
        main.eval(&format!("{quiet} await wait(() => a.settings.previewPlace === 'beside' && document.querySelector('#preview-pane').offsetWidth > 100); return true;"))?;
        gone(port, "preview")?;
        // And it opens again.
        main.eval(&format!("{quiet} a.previewWindow(); return true;"))?;
        window(port, "preview", 15_000)?.wait_for("document.querySelector('.preview-pages canvas')", 20_000)?;
        main.eval(&format!("{quiet} a.previewWindow(); await wait(() => a.settings.previewPlace === 'beside'); return true;")).map(|_| ())
    });
    cdp::sleep(500);
    for (doc, name) in [("guide", "the user's guide"), ("tutorial", "the tutorial")] {
        step("windows", &format!("{name} has a title row, a status bar and the resize marker"), &mut || {
            main.eval(&format!("{quiet} a.act('{}'); return true;", if doc == "guide" { "guide" } else { "tutorialDoc" }))?;
            let mut w = window(port, "guide", 15_000).or_else(|_| window(port, doc, 2_000))?;
            w.wait_for("document.querySelector('.guide-titlebar') && document.querySelector('.guide-statusbar [data-resize-grip]')?.getBoundingClientRect().width > 10 && document.querySelector('#guide-host').textContent.length > 200", 15_000)?;
            // Its button opens the print window with all pages, pictures included.
            w.eval("document.querySelector('[data-guide=\"print\"]').click(); return true;")?;
            let mut p = window(port, "dlg-print", 40_000).map_err(|e| anyhow::anyhow!("{e}; the program says {}", main.eval("return JSON.stringify([globalThis.__app.message, globalThis.__app.log.slice(-3)]);").unwrap_or_default()))?;
            p.wait_for("document.querySelector('.pw-paper-sheet img')?.naturalWidth > 100", 20_000)?;
            p.wait_for("(() => { const e = document.querySelector('[data-o=\"printer\"]'); return e && e.options.length > 0 && !/찾는 중|Looking/.test(e.textContent) && document.querySelectorAll('.print-setup .print-row').length > 15; })()", 20_000)?;
            let _ = p.eval("setTimeout(() => document.querySelector('[data-dialog-button=\"cancel\"]').click(), 0); return true;");
            gone(port, "dlg-print")?;
            let _ = w.eval("setTimeout(() => document.querySelector('[data-window=\"close\"]').click(), 0); return true;");
            cdp::sleep(600);
            Ok(())
        });
    }
    step("files", "typesetting saves nothing, and closing asks about what is not saved", &mut || {
        main.eval(&format!("{quiet} const d = a.docs.find((d) => d.path === '한글 문서.tex'); a.show(d); const v = a.view; const p = v.text().indexOf('글입니다'); v.edits([{{ from: p, to: p, insert: '아직 ' }}]); const r = await a.build({{ quiet: true }}); if (!r.pdf) throw new Error(JSON.stringify(r.notes)); if (!a.dirty(d)) throw new Error('it counts as saved'); const m = await import(new URL('/src/engine.js', location.origin).href); if (!m.call('pdf_text', {{ pdf: a.pdfNow().id }}).includes('아직')) throw new Error('the new words are not on the page'); return true;"))?;
        if std::fs::read_to_string(&doc)?.contains("아직") {
            bail!("the file was written");
        }
        for (button, stays) in [("extra", true), ("no", false)] {
            main.eval(&format!("{quiet} globalThis.closing = a.close(a.docs.find((d) => d.path === '한글 문서.tex')); return true;"))?;
            let mut w = window(port, "dlg-confirm", 15_000)?;
            w.wait_for(&format!("document.querySelector('[data-dialog-button=\"{button}\"]')"), 10_000)?;
            let _ = w.eval(&format!("setTimeout(() => document.querySelector('[data-dialog-button=\"{button}\"]').click(), 0); return true;"));
            let there = main.eval("await closing; return globalThis.__app.docs.some((d) => d.path === '한글 문서.tex');")?;
            if there != stays {
                bail!("{button}: the document is {}", if stays { "gone" } else { "still open" });
            }
            cdp::sleep(300);
        }
        if std::fs::read_to_string(&doc)?.contains("아직") {
            bail!("the file was written");
        }
        Ok(())
    });
    step("files", "a document goes out as Word, HTML and Markdown", &mut || {
        let v = main.eval(&format!("{quiet} const o = []; for (const f of ['docx', 'html', 'md']) {{ const r = await a.exported(f); const t = new TextDecoder().decode(r.data); o.push([r.data.length, r.lost.length, r.undrawn, f === 'docx' ? t.startsWith('PK') : /실|report/i.test(t)]); }} return o;"))?;
        if v.as_array().is_none_or(|l| l.len() != 3 || l.iter().any(|x| x[0].as_u64().unwrap_or(0) < 1000 || x[1] != 0 || x[2] != 0 || x[3] != true)) {
            bail!("{v}");
        }
        Ok(())
    });
    step("files", "a folder is opened, and its place is shown", &mut || {
        let other = folder.join("다른 폴더");
        std::fs::create_dir_all(&other)?;
        std::fs::write(other.join("main.tex"), "\\documentclass{article}\n\\begin{document}\nfolder\n\\end{document}\n")?;
        main.eval(&format!("{quiet} globalThis.__mylatexFolder = {}; a.act('openFolder'); await wait(() => a.view?.text().includes('folder')); delete globalThis.__mylatexFolder; a.act('reveal'); await new Promise((r) => setTimeout(r, 400)); return true;", lit(&other.to_string_lossy())))?;
        let shown = std::fs::read_to_string(folder.join("opened.txt")).unwrap_or_default();
        if !shown.contains("다른 폴더") {
            bail!("what was shown: {shown}");
        }
        main.eval(&format!("{quiet} await a.close(); return true;")).map(|_| ())
    });
    step("windows", "settings open in a window of their own", &mut || {
        main.eval("globalThis.__app.settingsWindow('general'); return true;")?;
        let mut w = window(port, "dlg-", 15_000)?;
        w.wait_for("document.querySelector('.settings-dialog .settings-pane')", 10_000)?;
        w.wait_for("innerWidth > 600", 5_000)?;
        w.eval("document.querySelector('.popup-close, [data-dialog-button=\"cancel\"], .popup-foot button')?.click(); return true;").map(|_| ())
    });
    cdp::sleep(500);
    step("printing", "the printer button of the start page opens the print window", &mut || {
        main.eval(&format!("{quiet} a.home(); await wait(() => a.onStart && document.querySelector('#toolbar [data-command=\"print\"]')); document.querySelector('#toolbar [data-command=\"print\"]').click(); return true;"))?;
        let mut p = window(port, "dlg-print", 15_000)?;
        p.wait_for("document.querySelector('.pw-paper-sheet img')?.naturalWidth > 100", 20_000)?;
        let _ = p.eval("setTimeout(() => document.querySelector('[data-dialog-button=\"cancel\"]').click(), 0); return true;");
        gone(port, "dlg-print")
    });
    step("printing", "the print window sends every sheet to the printer at once", &mut || {
        main.eval(&format!("{quiet} a.print(); return true;"))?;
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
        if hello["serverInfo"]["title"] != "MyLaTeX" {
            bail!("{hello}");
        }
        let tools = o.ask("tools/list", json!({}))?;
        if tools["tools"].as_array().map(Vec::len) != Some(9) {
            bail!("the tools are {tools}");
        }
        for (name, args) in [("documents", json!({ "action": "new", "name": "밖에서" })), ("write", json!({ "path": "main.tex", "text": "\\documentclass{article}\n\\usepackage[hangul]{kotex}\n\\begin{document}\n밖에서 쓴 글\n\\end{document}\n" })), ("typeset", json!({}))] {
            let v = o.tool(name, args)?;
            if v["isError"] == true {
                bail!("{name}: {v}");
            }
        }
        let v = o.tool("look", json!({ "page": 1 }))?;
        if v["content"][0]["type"] != "image" {
            bail!("no picture came: {v}");
        }
        let there = main.eval("return globalThis.__app.view.text().includes('밖에서 쓴 글');")?;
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
    run_page_checks(&mut main, options.filter.as_deref(), report, "desktop")?;
    if options.filter.as_deref().is_some_and(|f| !"exit ends the program".contains(f)) {
        return Ok(());
    }
    let start = Instant::now();
    let _ = main.eval("const a = globalThis.__app; for (const d of [...a.docs]) a.drop(d); setTimeout(() => a.act('exit'), 50); return true;");
    while app.0.try_wait()?.is_none() && start.elapsed().as_secs() < 15 {
        cdp::sleep(100);
    }
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    report(if app.0.try_wait()?.is_some() { TestResult::pass("start", "exit ends the program", ms) } else { TestResult::fail("start", "exit ends the program", ms, "it still runs") });
    Ok(())
}
