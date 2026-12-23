//! The GUI checks in a headless Edge / Chrome: the web version (its page from the sources, its data
//! in a throw-away folder), then test/checks.js one check at a time.
use super::{run_page_checks, Options, Report, CHECKS_FILE};
use crate::cdp::Browser;
use crate::report::TestResult;
use crate::spinner::spin;
use crate::webserver::WebServer;
use anyhow::Result;

pub(super) fn run(report: Report, options: &Options) -> Result<()> {
    spin("building the web server and starting a headless browser…");
    let start = std::time::Instant::now();
    let server = match WebServer::start() {
        Ok(server) => server,
        Err(e) => {
            report(TestResult::fail("start", "the web server builds and starts", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
            return Ok(());
        }
    };
    report(TestResult::pass("start", "the web server builds and starts", start.elapsed().as_secs_f64() * 1000.0));
    let (_browser, mut page) = Browser::launch(1500, 950)?;
    page.send("Page.addScriptToEvaluateOnNewDocument", serde_json::json!({ "source": "globalThis.__mysecuritycheckerErrors = []; addEventListener('error', (e) => globalThis.__mysecuritycheckerErrors.push(String(e.message)));" }))?;
    let start = std::time::Instant::now();
    match page.goto_app(&server.url) {
        Ok(()) => report(TestResult::pass("start", "the app starts from the sources", start.elapsed().as_secs_f64() * 1000.0)),
        Err(e) => {
            report(TestResult::fail("start", "the app starts from the sources", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
            return Ok(());
        }
    }
    page.eval(&format!("{} return true;", crate::webserver::given()?))?;
    page.eval(&format!("globalThis.__checks = await import(new URL('/{CHECKS_FILE}', location.origin).href); return true;"))?;
    run_page_checks(&mut page, options.filter.as_deref(), report, "GUI")?;
    // The guide and the tutorial open in views of their own, from the same sources.
    for (kind, name) in [("guide", "the user's guide shows its contents and text"), ("tutorial", "the tutorial shows its contents and text")] {
        let start = std::time::Instant::now();
        let shown = page.send("Page.navigate", serde_json::json!({ "url": format!("{}?view=guide&guide={kind}", server.url) })).and_then(|_| page.wait_for("document.querySelector('.guide-toc-list li') && document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')", 15_000));
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        report(match shown {
            Ok(()) => TestResult::pass("guide", name, ms),
            Err(e) => TestResult::fail("guide", name, ms, &format!("{e:#}")),
        });
    }
    Ok(())
}
