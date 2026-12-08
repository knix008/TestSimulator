//! The desktop checks (Windows): the built app (src-tauri, `cargo tauri build --no-bundle`, or the exe
//! MYDESIGNER_E2E_EXE names) started with a throw-away WebView2 profile and a DevTools port, so the user's
//! own MyDesigner — its settings, its recent files, a running copy — is never touched. The page checks
//! of test/checks.js run inside it (injected: the app has no test/ folder), then what only the
//! desktop has: files written to disk in every format and read back, the dialog windows.
use super::{fixtures_js, run_page_checks, Options, Report, CHECKS_FILE};
use crate::cdp::{self, lit, Page};
use crate::report::TestResult;
use crate::spinner::spin;
use crate::util::{self, root};
use anyhow::{bail, Result};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::time::Instant;

const NAME: &str = "MyDesigner";

/// The app's process and its profile folder: ended and removed when the checks are done.
struct App(Child, PathBuf);

impl Drop for App {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
        cdp::sleep(400);
        let _ = std::fs::remove_dir_all(&self.1);
    }
}

/// The page of the window whose view is `view` ("main", "dialog", "menu", "guide") and that shows
/// `selector` (dialog windows are kept and reused, so one view can be several windows).
fn window_with(port: u16, view: &str, selector: &str, timeout_ms: u64) -> Result<Page> {
    let end = Instant::now() + std::time::Duration::from_millis(timeout_ms);
    let test = format!("return String(window.__MYDESIGNER_VIEW__ ?? 'main') === {} && !!document.querySelector({});", lit(view), lit(selector));
    while Instant::now() < end {
        for (_, ws) in cdp::targets(port) {
            if let Ok(mut page) = Page::connect(&ws, view) {
                if page.eval(&test).ok().and_then(|v| v.as_bool()) == Some(true) {
                    return Ok(page);
                }
            }
        }
        cdp::sleep(200);
    }
    bail!("no {view} window with {selector} appeared")
}

fn window(port: u16, view: &str, timeout_ms: u64) -> Result<Page> {
    window_with(port, view, "body", timeout_ms)
}

fn check(report: Report, group: &str, name: &str, f: impl FnOnce() -> Result<()>) {
    spin(&format!("Desktop: {name}…"));
    let start = Instant::now();
    let outcome = f();
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    report(match outcome {
        Ok(()) => TestResult::pass(group, name, ms),
        Err(e) => TestResult::fail(group, name, ms, format!("{e:#}").lines().next().unwrap_or("")),
    });
}

fn files_roundtrip(main: &mut Page, dir: &Path) -> Result<()> {
    let dir = dir.to_string_lossy().replace('\\', "/");
    // A design with a text, saved as .mdsn and .json and exported as PowerPoint, PDF, PNG and SVG
    // through the app's own file commands; then the saved ones are opened from disk again.
    let body = format!(
        "const a = globalThis.__mydesigner; const native = await import(new URL('/src/platform/native.js', location.origin).href);
         const {{ exportDesign }} = await import(new URL('/src/design/exporter.js', location.origin).href);
         await a.newDesign({{ preset: 'presentation' }}); await new Promise((r) => setTimeout(r, 900));
         await a.addItem({{ kind: 'text', preset: 'heading' }}); a.setProp('text', 'Desktop file 한글');
         const bad = [];
         for (const f of ['mdsn', 'json']) {{
           const path = {dir} + '/saved.' + f;
           await native.saveDocument(a.design(), f, {{ path }});
         }}
         for (const f of ['pptx', 'pdf', 'png', 'svg']) {{
           const out = await exportDesign(a.design(), f, {{ scale: 0.5 }});
           let s = ''; for (const b of out.bytes) s += String.fromCharCode(b);
           await globalThis.__TAURI_INTERNALS__.invoke('write_base64_file', {{ path: {dir} + '/saved.' + f, data: btoa(s), op: 'export' }});
         }}
         for (const f of ['mdsn', 'json']) {{
           const doc = await a.openFile({{ path: {dir} + '/saved.' + f }});
           if (!a.api.texts().includes('Desktop file 한글') || doc?.name !== 'saved.' + f) bad.push(f);
         }}
         // The PowerPoint written holds each page as a slide picture; an imported file is a new,
         // untitled design named after the file without its extension.
         const deck = await a.openFile({{ path: {dir} + '/saved.pptx' }});
         if (deck?.name !== 'saved' || a.api.count('image') < 1) bad.push('pptx:' + deck?.name + ':' + a.api.count('image'));
         return bad;",
        dir = lit(&dir)
    );
    let bad = main.eval(&body)?;
    if bad.as_array().is_some_and(|a| !a.is_empty()) {
        bail!("not read back: {bad}");
    }
    let magic: [(&str, &[u8]); 6] = [("mdsn", b"PK"), ("json", b"{"), ("pptx", b"PK"), ("pdf", b"%PDF"), ("png", b"\x89PNG"), ("svg", b"<svg")];
    for (f, head) in magic {
        let path = Path::new(&dir).join(format!("saved.{f}"));
        let bytes = std::fs::read(&path).unwrap_or_default();
        if !bytes.starts_with(head) {
            bail!("{} is not a .{f} file ({} bytes)", path.display(), bytes.len());
        }
    }
    Ok(())
}

pub(super) fn run(report: Report, options: &Options) -> Result<()> {
    if !cfg!(windows) {
        report(TestResult { skipped: Some("Windows only".into()), ..TestResult::pass("desktop", "the desktop checks", 0.0) });
        return Ok(());
    }
    // The app as it is now: built (incrementally) unless MYDESIGNER_E2E_EXE names one to test.
    let given = std::env::var_os("MYDESIGNER_E2E_EXE").map(PathBuf::from);
    let exe = given.clone().unwrap_or_else(|| root().join("target").join("release").join(format!("{NAME}.exe")));
    if given.is_none() {
        spin("building the desktop app (cargo tauri build --no-bundle)…");
        let start = Instant::now();
        let out = util::command("cargo").args(["tauri", "build", "--no-bundle"]).current_dir(root()).stdout(Stdio::piped()).stderr(Stdio::piped()).output()?;
        if !out.status.success() {
            let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
            report(TestResult::fail("build", "the desktop app builds (cargo tauri build)", start.elapsed().as_secs_f64() * 1000.0, &super::tail(&text, 12)));
            return Ok(());
        }
        report(TestResult::pass("build", "the desktop app builds (cargo tauri build)", start.elapsed().as_secs_f64() * 1000.0));
    }
    if !exe.exists() {
        report(TestResult::fail("build", "the desktop app exists", 0.0, &format!("no desktop build at {}", exe.display())));
        return Ok(());
    }
    spin("Desktop: starting the app…");
    let port = util::free_port(9700 + (std::process::id() % 150) as u16)?;
    let profile = util::temp_dir("mydesigner-desktop")?;
    let child = util::command(&exe.to_string_lossy())
        .env("WEBVIEW2_USER_DATA_FOLDER", &profile)
        .env("MYDESIGNER_NO_TUTORIAL", "1")
        .env("MYDESIGNER_CONFIG_DIR", &profile)
        .env("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", format!("--remote-debugging-port={port}"))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let _app = App(child, profile.clone());
    let start = Instant::now();
    let mut main = match window(port, "main", 30_000).and_then(|mut p| p.wait_for("globalThis.__mydesignerBooted === true", 20_000).map(|_| p)) {
        Ok(page) => {
            report(TestResult::pass("start", "the app starts and its main window boots", start.elapsed().as_secs_f64() * 1000.0));
            page
        }
        Err(e) => {
            report(TestResult::fail("start", "the app starts and its main window boots", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
            return Ok(());
        }
    };
    // The checks, injected as a module from a blob (they load the app's modules by absolute URL).
    let source = std::fs::read_to_string(root().join(CHECKS_FILE))?;
    main.eval(&fixtures_js()?)?;
    main.eval(&format!(
        "const url = URL.createObjectURL(new Blob([{}], {{ type: 'text/javascript' }})); globalThis.__checks = await import(url); return true;",
        serde_json::to_string(&source)?
    ))?;
    run_page_checks(&mut main, options.filter.as_deref(), report, "Desktop")?;
    if options.filter.as_deref().is_some_and(|f| !"files dialog".contains(f)) {
        return Ok(());
    }
    let dir = profile.join("files");
    std::fs::create_dir_all(&dir)?;
    check(report, "files", "every format is written to disk and read back from it", || files_roundtrip(&mut main, &dir));
    check(report, "dialog", "Settings opens in a window of its own, fixed size, every tab fits", || {
        main.eval("globalThis.__mydesigner.run('settings'); return true;")?;
        let mut dialog = window_with(port, "dialog", "[data-settings-tab]", 10_000)?;
        dialog.wait_for("document.querySelectorAll('[data-settings-tab]').length === 9", 8_000)?;
        let overflow = dialog.eval(
            "const out = []; for (const b of document.querySelectorAll('[data-settings-tab]')) { b.click(); await new Promise((r) => setTimeout(r, 80)); const p = document.querySelector('.settings-pane'); if (p.scrollHeight > p.clientHeight + 1) out.push(b.dataset.settingsTab); } return out;",
        )?;
        if overflow.as_array().is_some_and(|a| !a.is_empty()) {
            bail!("tabs that scroll: {overflow}");
        }
        dialog.eval("document.querySelector('[data-dialog-button=\"close\"]').click(); return true;")?;
        Ok(())
    });
    // Print: a window of its own, fixed, with a preview that does not scroll; its Print writes the job
    // (to a PDF here, through the test hook, so no paper is used).
    let printed = dir.join("print-main.pdf").to_string_lossy().replace('\\', "/");
    check(report, "dialog", "Print opens a window of its own: printer, page setup, one-sheet preview, prints the pages", || {
        main.eval("const a = globalThis.__mydesigner; await a.newDesign({ preset: 'presentation' }); await new Promise((r) => setTimeout(r, 600)); await a.addItem({ kind: 'text', preset: 'heading' }); await a.pageCommand('append', 0); a.run('print'); return true;")?;
        let mut dialog = window_with(port, "dialog", ".print-dialog .pw-sheet", 10_000)?;
        dialog.wait_for("document.querySelectorAll('.print-dialog .pw-sheet').length === 2", 8_000)?;
        let bad = dialog.eval(
            "const box = document.querySelector('.print-dialog'); const out = [];
             for (const k of ['printer', 'paper', 'margin', 'fit', 'range']) if (!box.querySelector(`[data-print=\"${k}\"]`)) out.push('no ' + k);
             for (const sel of ['.print-setup', '.pw-preview']) { const el = box.querySelector(sel); if (el.scrollHeight > el.clientHeight + 1) out.push(sel + ' scrolls'); }
             if (document.documentElement.scrollHeight > innerHeight + 1) out.push('the window scrolls');
             const edge = box.getBoundingClientRect();
             for (const e of box.querySelectorAll('button, select, input')) { const r = e.getBoundingClientRect(); if (r.width && (r.bottom > edge.bottom + 1 || r.right > edge.right + 1)) out.push('cut: ' + (e.dataset.print || e.className)); }
             return out;",
        )?;
        if bad.as_array().is_some_and(|a| !a.is_empty()) {
            bail!("{bad}");
        }
        dialog.eval(&format!("globalThis.__MYDESIGNER_PRINT_TO__ = {}; document.querySelector('[data-dialog-button=\"print\"]').click(); return true;", lit(&printed)))?;
        let end = Instant::now() + std::time::Duration::from_secs(20);
        while Instant::now() < end && !std::fs::read(&printed).is_ok_and(|b| b.starts_with(b"%PDF")) {
            cdp::sleep(250);
        }
        if !std::fs::read(&printed).is_ok_and(|b| b.starts_with(b"%PDF")) {
            bail!("the print did not reach {printed}");
        }
        Ok(())
    });
    check(report, "dialog", "the guide's Print opens the same print window from the guide window", || {
        main.eval("globalThis.__mydesigner.run('userGuide'); return true;")?;
        let mut guide = window_with(port, "guide", "[data-guide=\"print\"]", 15_000)?;
        guide.eval("document.querySelector('[data-guide=\"print\"]').click(); return true;")?;
        let mut dialog = window_with(port, "dialog", ".print-dialog [data-print=\"pageNumbers\"]", 15_000)?;
        dialog.wait_for("document.querySelectorAll('.print-dialog .pw-sheet').length >= 1", 15_000)?;
        dialog.eval("document.querySelector('[data-dialog-button=\"cancel\"]').click(); return true;")?;
        Ok(())
    });
    check(report, "dialog", "About shows the version", || {
        main.eval("globalThis.__mydesigner.run('about'); return true;")?;
        let mut dialog = window_with(port, "dialog", ".about-version", 10_000)?;
        dialog.wait_for("document.querySelector('.about-version')?.textContent.startsWith('v')", 8_000)?;
        dialog.eval("document.querySelector('[data-dialog-button=\"ok\"]').click(); return true;")?;
        Ok(())
    });
    Ok(())
}
