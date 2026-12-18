//! The GUI checks in a headless Edge / Chrome: the app served from its sources (no build step), the
//! fixture files handed to the page, then test/checks.js one check at a time.
use super::{fixtures_js, run_page_checks, Options, Report, CHECKS_FILE};
use crate::cdp::Browser;
use crate::report::TestResult;
use crate::serve::{self, Site};
use crate::spinner::spin;
use anyhow::Result;

pub(super) fn run(report: Report, options: &Options) -> Result<()> {
    if !super::wasm(report) {
        return Ok(());
    }
    spin("starting a headless browser…");
    let server = serve::start(Site::Sources { tests: true }, 0)?;
    let (_browser, mut page) = Browser::launch(1500, 950)?;
    // The PDF checks write Korean text: the page may read the computer's fonts, as a user allows it to.
    let _ = page.send("Browser.grantPermissions", serde_json::json!({ "permissions": ["localFonts"] }));
    page.send("Page.addScriptToEvaluateOnNewDocument", serde_json::json!({ "source": "globalThis.__myomnidocsErrors = []; addEventListener('error', (e) => globalThis.__myomnidocsErrors.push(String(e.message)));" }))?;
    let start = std::time::Instant::now();
    match page.goto_app(&server.url) {
        Ok(()) => report(TestResult::pass("start", "the app starts from the sources", start.elapsed().as_secs_f64() * 1000.0)),
        Err(e) => {
            report(TestResult::fail("start", "the app starts from the sources", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
            return Ok(());
        }
    }
    page.eval(&fixtures_js()?)?;
    // The stand-ins for an AI model server and a WebDAV drive (fake.rs) live on the same test server.
    page.eval(&format!("globalThis.__fakeServer = {}; return true;", crate::cdp::lit(&server.url)))?;
    page.eval(&format!("globalThis.__checks = await import(new URL('/{CHECKS_FILE}', location.origin).href); return true;"))?;
    run_page_checks(&mut page, options.filter.as_deref(), report, "GUI")?;
    // The user's guide opens in its own view, from the same sources.
    let start = std::time::Instant::now();
    let guide = page.send("Page.navigate", serde_json::json!({ "url": format!("{}?view=guide", server.url) })).and_then(|_| page.wait_for("document.querySelector('.guide-toc-list li') && document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')", 15_000));
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    report(match guide {
        Ok(()) => TestResult::pass("guide", "the user's guide shows its contents and text", ms),
        Err(e) => TestResult::fail("guide", "the user's guide shows its contents and text", ms, &format!("{e:#}")),
    });
    Ok(())
}
