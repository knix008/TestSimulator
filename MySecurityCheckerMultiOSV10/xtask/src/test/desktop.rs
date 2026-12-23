//! The desktop checks (Windows): the built app (src-tauri, `cargo tauri build --no-bundle`, or the exe
//! MYSECCHECK_E2E_EXE names) started with a throw-away WebView2 profile and a DevTools port, so the user's
//! own MySecurityChecker — its results, its settings, a running copy — is never touched. The page checks of
//! test/checks.js run inside it (injected: the app has no test/ folder), then its separate windows.
use super::{run_page_checks, Options, Report, CHECKS_FILE};
use crate::cdp::{self, lit, Page};
use crate::report::TestResult;
use crate::spinner::spin;
use crate::util::{self, root};
use anyhow::{bail, Result};
use std::path::PathBuf;
use std::process::{Child, Stdio};
use std::time::Instant;

const NAME: &str = "MySecurityChecker";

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
    let test = format!("return String(window.__MYSECCHECK_VIEW__ ?? 'main') === {} && !!document.querySelector({});", lit(view), lit(selector));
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

/// The pictures of every size in an .ico file, as they are stored (a program file holds the same bytes).
fn pictures(ico: &[u8]) -> impl Iterator<Item = &[u8]> {
    let word = |at: usize| u32::from_le_bytes([ico[at], ico[at + 1], ico[at + 2], ico[at + 3]]) as usize;
    (0..usize::from(ico[4])).map(move |i| &ico[word(6 + i * 16 + 12)..][..word(6 + i * 16 + 8)])
}

fn memmem(bytes: &[u8], part: &[u8]) -> bool {
    bytes.windows(part.len()).any(|w| w[0] == part[0] && w == part)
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

pub(super) fn run(report: Report, options: &Options) -> Result<()> {
    if !cfg!(windows) {
        report(TestResult { skipped: Some("Windows only".into()), ..TestResult::pass("desktop", "the desktop checks", 0.0) });
        return Ok(());
    }
    // The app as it is now: built (incrementally) unless MYSECCHECK_E2E_EXE names one to test.
    let given = std::env::var_os("MYSECCHECK_E2E_EXE").map(PathBuf::from);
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
    check(report, "build", "the program files carry the icon of assets/icon.ico (taskbar, shortcuts)", || {
        let icon = std::fs::read(root().join("assets").join("icon.ico"))?;
        let web = root().join("target").join("release").join("mysecuritychecker-web.exe");
        for file in [Some(exe.clone()), web.is_file().then_some(web)].into_iter().flatten() {
            let bytes = std::fs::read(&file)?;
            if !pictures(&icon).all(|p| memmem(&bytes, p)) {
                bail!("{} has another icon: build it again", file.display());
            }
        }
        Ok(())
    });
    spin("Desktop: starting the app…");
    let port = util::free_port(9700 + (std::process::id() % 150) as u16)?;
    let profile = util::temp_dir("mysecuritychecker-desktop")?;
    let child = util::command(&exe.to_string_lossy())
        .env("MYSECCHECK_DATA", profile.join("data"))
        .env("WEBVIEW2_USER_DATA_FOLDER", profile.join("webview"))
        .env("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", format!("--remote-debugging-port={port}"))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let _app = App(child, profile.clone());
    let start = Instant::now();
    let mut main = match window(port, "main", 30_000).and_then(|mut p| p.wait_for("globalThis.__mysecuritycheckerBooted === true", 20_000).map(|_| p)) {
        Ok(page) => {
            report(TestResult::pass("start", "the app starts and its main window boots", start.elapsed().as_secs_f64() * 1000.0));
            page
        }
        Err(e) => {
            report(TestResult::fail("start", "the app starts and its main window boots", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
            return Ok(());
        }
    };
    // The checks, run as plain code: the app's content policy allows no modules from elsewhere.
    main.eval(&format!("{} return true;", crate::webserver::given()?))?;
    let source = std::fs::read_to_string(root().join(CHECKS_FILE))?.replace("\nexport ", "\n");
    main.eval(&format!("{source}\nglobalThis.__checks = {{ names, run }}; return true;"))?;
    run_page_checks(&mut main, options.filter.as_deref(), report, "Desktop")?;
    if options.filter.is_some() {
        return Ok(());
    }
    check(report, "dialog", "Settings opens in a window of its own, fixed size, every tab fits", || {
        main.eval("globalThis.__mysecuritychecker.run('settings'); return true;")?;
        let mut dialog = window_with(port, "dialog", "[data-settings-tab]", 10_000)?;
        dialog.wait_for("document.querySelectorAll('[data-settings-tab]').length === 7", 8_000)?;
        dialog.eval("document.querySelector('[data-settings-tab=\"ai\"]').click(); return true;")?;
        dialog.wait_for("document.querySelector('.ai-manager [data-act=\"add\"]')", 5_000)?;
        let overflow = dialog.eval(
            "const out = []; for (const b of document.querySelectorAll('[data-settings-tab]')) { b.click(); await new Promise((r) => setTimeout(r, 80)); const p = document.querySelector('.settings-pane'); if (p.scrollHeight > p.clientHeight + 1) out.push(b.dataset.settingsTab); } return out;",
        )?;
        if overflow.as_array().is_some_and(|a| !a.is_empty()) {
            bail!("tabs that scroll: {overflow}");
        }
        dialog.eval("document.querySelector('[data-dialog-button=\"close\"]').click(); return true;")?;
        Ok(())
    });
    check(report, "dialog", "About shows the version, and opens the licenses", || {
        main.eval("globalThis.__mysecuritychecker.run('about'); return true;")?;
        let mut dialog = window_with(port, "dialog", ".about-version", 10_000)?;
        dialog.wait_for("document.querySelector('.about-version')?.textContent.startsWith('v')", 8_000)?;
        // The license text and the libraries' list are files of the build: they must be in it.
        dialog.eval("document.querySelector('[data-open-licenses]').click(); return true;")?;
        let mut licenses = window_with(port, "dialog", ".licenses pre", 10_000)?;
        licenses.wait_for("document.querySelector('.licenses pre').textContent.includes('TERMS AND CONDITIONS') && document.querySelectorAll('.licenses tbody tr').length > 100", 8_000)?;
        licenses.eval("setTimeout(() => document.querySelector('[data-dialog-button=\"ok\"]').click(), 50); return true;")?;
        dialog.eval("document.querySelector('[data-dialog-button=\"ok\"]').click(); return true;")?;
        Ok(())
    });
    check(report, "windows", "a target's settings open in a window of their own, and nothing scrolls", || {
        main.eval("globalThis.__mysecuritychecker.run('newTarget'); return true;")?;
        let mut page = window_with(port, "dialog", ".target-dialog .kind-tile", 12_000)?;
        for kind in ["host", "network", "web", "source"] {
            page.eval(&format!("document.querySelector('[data-kind=\"{kind}\"]').click(); return true;"))?;
            page.wait_for(&format!("document.querySelector('.kind-tile.on')?.dataset.kind === '{kind}'"), 4_000)?;
            let over = page.eval("const p = document.querySelector('.popup-body'); return p.scrollHeight - p.clientHeight;")?;
            if over.as_i64().unwrap_or(0) > 1 {
                bail!("{kind}: {over} px too long");
            }
        }
        page.eval("setTimeout(() => document.querySelector('[data-dialog-button=\"cancel\"]').click(), 50); return true;")?;
        Ok(())
    });
    check(report, "windows", "a finding judged in its own window is judged in the main one", || {
        main.eval("await globalThis.__mysecuritychecker.showModule('results'); document.querySelector('.finding-row').dispatchEvent(new MouseEvent('click', { bubbles: true })); globalThis.__mysecuritychecker.run('details'); return true;")?;
        let mut page = window_with(port, "dialog", ".finding-dialog .d-status", 12_000)?;
        page.eval("document.querySelector('.finding-dialog [data-status=\"confirmed\"]').click(); return true;")?;
        main.wait_for("globalThis.__mysecuritychecker.ctx.data.findings.some((f) => f.status === 'confirmed')", 8_000)?;
        page.wait_for("document.querySelector('[data-status=\"confirmed\"].on')", 8_000)?;
        page.eval("setTimeout(() => document.querySelector('[data-dialog-button=\"ok\"]').click(), 50); return true;")?;
        main.eval("await globalThis.__mysecuritychecker.run('undo'); return true;")?;
        Ok(())
    });
    check(report, "windows", "the print window: printers, minimize button, preview", || {
        main.eval("globalThis.__mysecuritychecker.run('print'); return true;")?;
        let mut what = window_with(port, "dialog", ".report-dialog", 12_000)?;
        what.eval("setTimeout(() => document.querySelector('[data-dialog-button=\"ok\"]').click(), 50); return true;")?;
        let mut page = window_with(port, "dialog", ".print-dialog", 12_000)?;
        page.wait_for("document.querySelector('.pw-sheet') && document.querySelector('[data-dialog-minimize]') && document.querySelectorAll('.print-dialog select')[0].options.length > 0", 15_000)?;
        page.eval("setTimeout(() => document.querySelector('[data-dialog-button=\"cancel\"]').click(), 50); return true;")?;
        Ok(())
    });
    for kind in ["userGuide", "tutorial"] {
        check(report, "windows", &format!("{kind} opens in a window of its own with its pictures, and prints"), || {
            main.eval(&format!("globalThis.__mysecuritychecker.run('{kind}'); return true;"))?;
            let mut page = window_with(port, "guide", ".guide-toc-list li", 12_000)?;
            page.wait_for("[...document.querySelector('.guide-frame').contentDocument.images].length > 3 && [...document.querySelector('.guide-frame').contentDocument.images].every((i) => i.complete && i.naturalWidth > 0)", 12_000)?;
            page.eval("document.querySelector('[data-guide=\"print\"]').click(); return true;")?;
            let mut print = window_with(port, "dialog", ".print-dialog .pw-sheet", 20_000)?;
            print.eval("setTimeout(() => document.querySelector('[data-dialog-button=\"cancel\"]').click(), 50); return true;")?;
            page.eval("setTimeout(() => document.querySelector('[data-window=\"close\"]').click(), 300); return true;")?;
            cdp::sleep(900);
            Ok(())
        });
    }
    Ok(())
}
