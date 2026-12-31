//! The GUI checks in a headless Edge / Chrome: the program's own server on the sources (no build step),
//! with the real typesetting engine, then test/checks.js one check at a time.
use super::{load_checks, run_page_checks, Options, Report};
use crate::cdp::Browser;
use crate::report::TestResult;
use crate::serve::Local;
use crate::spinner::spin;
use anyhow::Result;
use serde_json::json;

/// Exceptions of the page, from its first line on.
pub(super) const ERRORS: &str = "globalThis.__mylatexErrors = []; addEventListener('error', (e) => globalThis.__mylatexErrors.push(String(e.message))); addEventListener('unhandledrejection', (e) => globalThis.__mylatexErrors.push(String(e.reason?.stack ?? e.reason)));";

pub(super) fn run(report: Report, options: &Options) -> Result<()> {
    if !super::wasm(report) {
        return Ok(());
    }
    spin("starting the server and a headless browser…");
    let server = Local::start()?;
    let (_browser, mut page) = Browser::launch(1500, 950)?;
    // (The checks come in as a module of their own, which the pages of the server do not allow.)
    page.send("Page.setBypassCSP", json!({ "enabled": true }))?;
    page.send("Page.addScriptToEvaluateOnNewDocument", json!({ "source": ERRORS }))?;
    let mut step = |name: &str, group: &str, work: &mut dyn FnMut() -> Result<()>| {
        let start = std::time::Instant::now();
        let r = work();
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        let ok = r.is_ok();
        report(match r { Ok(()) => TestResult::pass(group, name, ms), Err(e) => TestResult::fail(group, name, ms, &format!("{e:#}")) });
        ok
    };
    if !step("the app starts from the sources", "start", &mut || page.goto_app(&format!("{}?quiet", server.url))) {
        return Ok(());
    }
    load_checks(&mut page)?;
    run_page_checks(&mut page, options.filter.as_deref(), report, "GUI")?;
    if options.filter.as_deref().is_none_or(|f| f.contains("accounts")) && std::env::var("GUI_PART").ok().is_none_or(|p| p.starts_with("1/")) {
        with_accounts(report, options)?;
    }
    if options.filter.is_some() {
        return Ok(());
    }
    let mut step = |name: &str, group: &str, work: &mut dyn FnMut() -> Result<()>| {
        let start = std::time::Instant::now();
        let r = work();
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        report(match r { Ok(()) => TestResult::pass(group, name, ms), Err(e) => TestResult::fail(group, name, ms, &format!("{e:#}")) });
    };
    step("the preview's window shows the pages it is handed, and they follow its size", "windows", &mut || {
        page.send("Page.navigate", json!({ "url": format!("{}?view=preview&quiet", server.url) }))?;
        page.wait_for("document.querySelector('.guide-statusbar')?.children.length && document.querySelector('.guide-statusbar .resize-grip')", 20_000)?;
        page.eval(&format!("const line = new BroadcastChannel('mylatex-preview'); const pdf = new Uint8Array({}); line.postMessage({{ t: 'pdf', bytes: pdf, name: 'Two', main: 'main.tex' }}); return true;", json!(include_bytes!("../../../crates/latexcore/tests/two-pages.pdf").to_vec())))?;
        page.wait_for("document.querySelectorAll('.preview-pages .page').length === 2 && /2/.test(document.querySelector('.preview-at')?.textContent ?? '')", 15_000)?;
        let mut wide = vec![];
        for (w, h) in [(1000, 900), (600, 500)] {
            page.send("Emulation.setDeviceMetricsOverride", json!({ "width": w, "height": h, "deviceScaleFactor": 1, "mobile": false }))?;
            crate::cdp::sleep(500);
            wide.push(page.eval("return document.querySelector('.preview-pages .page').getBoundingClientRect().width;")?.as_f64().unwrap_or(0.0));
        }
        page.send("Emulation.clearDeviceMetricsOverride", json!({}))?;
        if wide[0] < wide[1] * 1.2 { anyhow::bail!("the page is {wide:?} wide in a large and a small window") }
        page.eval("document.querySelector('[data-pv=\"print\"]').click(); return true;")?;
        page.wait_for("document.querySelector('.pw-paper-sheet') && document.querySelector('.print-setup')", 15_000)
    });
    step("the user's guide shows its contents and text", "guide", &mut || {
        page.send("Page.navigate", json!({ "url": format!("{}?view=guide", server.url) }))?;
        page.wait_for("document.querySelector('.guide-toc-list li') && document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')", 20_000)
    });
    step("the tutorial document shows its contents and text", "guide", &mut || {
        page.send("Page.navigate", json!({ "url": format!("{}?view=guide&doc=tutorial", server.url) }))?;
        page.wait_for("document.querySelector('.guide-toc-list li') && document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')", 20_000)
    });
    Ok(())
}

/// A server with accounts, its first start: test/accounts.js.
fn with_accounts(report: Report, options: &Options) -> Result<()> {
    spin("starting a server with accounts…");
    let server = Local::open(true)?;
    let (_browser, mut page) = Browser::launch(1300, 850)?;
    page.send("Page.setBypassCSP", json!({ "enabled": true }))?;
    page.send("Page.addScriptToEvaluateOnNewDocument", json!({ "source": format!("{ERRORS} globalThis.__serverCode = {};", crate::cdp::lit(&server.code)) }))?;
    page.send("Page.navigate", json!({ "url": format!("{}?quiet", server.url) }))?;
    page.wait_for("document.querySelector('.signin') && window.__app", 20_000)?;
    super::load_checks_of(&mut page, "test/accounts.js")?;
    super::run_all_checks(&mut page, options.filter.as_deref(), report, "Accounts")
}
