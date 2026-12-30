//! The GUI checks in a headless Edge / Chrome: the app served from its sources (no build step), then
//! test/checks.js one check at a time.
use super::{load_checks, run_page_checks, Options, Report};
use crate::cdp::Browser;
use crate::report::TestResult;
use crate::serve::{self, Site};
use crate::spinner::spin;
use anyhow::Result;
use serde_json::json;

/// Exceptions of the page, from its first line on.
pub(super) const ERRORS: &str = "globalThis.__myhanguldocsErrors = []; addEventListener('error', (e) => globalThis.__myhanguldocsErrors.push(String(e.message))); addEventListener('unhandledrejection', (e) => globalThis.__myhanguldocsErrors.push(String(e.reason?.stack ?? e.reason)));";

pub(super) fn run(report: Report, options: &Options) -> Result<()> {
    if !super::wasm(report) {
        return Ok(());
    }
    spin("starting a headless browser…");
    let server = serve::start(Site::Sources { tests: true }, 0)?;
    let (_browser, mut page) = Browser::launch(1500, 950)?;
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
    if options.filter.is_some() {
        return Ok(());
    }
    let mut step = |name: &str, group: &str, work: &mut dyn FnMut() -> Result<()>| {
        let start = std::time::Instant::now();
        let r = work();
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        report(match r { Ok(()) => TestResult::pass(group, name, ms), Err(e) => TestResult::fail(group, name, ms, &format!("{e:#}")) });
    };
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
