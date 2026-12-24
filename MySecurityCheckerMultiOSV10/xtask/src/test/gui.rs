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
    page.eval(&format!("{} return true;", crate::webserver::given(&server.data)?))?;
    page.eval(&format!("globalThis.__checks = await import(new URL('/{CHECKS_FILE}', location.origin).href); return true;"))?;
    run_page_checks(&mut page, options.filter.as_deref(), report, "GUI")?;
    if options.filter.as_deref().is_none_or(|f| "relay sign-in".contains(f)) {
        let start = std::time::Instant::now();
        let name = "somebody signs in with a browser, and the check gets behind the sign-in";
        let done = signed_in(&mut page, &server.url);
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        report(match done {
            Ok(()) => TestResult::pass("relay", name, ms),
            Err(e) => TestResult::fail("relay", name, ms, &format!("{e:#}")),
        });
    }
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

/// The practice shop as a person uses it, through the relay: the form of the sign-in, a link behind it.
fn signed_in(page: &mut crate::cdp::Page, home: &str) -> Result<()> {
    let start = "const call = async (method, args) => { const r = await (await fetch('api', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MySecurityChecker': '1' }, body: JSON.stringify({ method, args }) })).json(); if (r.error) throw new Error(r.error); return r.ok; };";
    let url = page.eval(&format!("{start} const {{ address }} = await call('practice', {{}}); const {{ id }} = await call('saveTarget', {{ target: {{ name: 'Signed in', kind: 'web', address, authorized: true, options: {{ active: true, practice: address }} }} }}); return (await call('relayStart', {{ id }})).url;"))?;
    let url = url.as_str().unwrap_or("").to_string();
    page.send("Page.navigate", serde_json::json!({ "url": format!("{url}login") }))?;
    page.wait_for("document.querySelector('input[name=pw]')", 8_000)?;
    page.eval("document.querySelector('input[name=user]').value = 'kim'; document.querySelector('input[name=pw]').value = 'x'; setTimeout(() => document.querySelector('form button').click(), 50); return true;")?;
    page.wait_for("location.pathname === '/my' && document.querySelector('main a')", 8_000)?;
    page.eval("setTimeout(() => document.querySelector('main a').click(), 50); return true;")?;
    page.wait_for("location.pathname === '/my/orders' && document.querySelector('main p')", 8_000)?;
    let stayed = page.eval("return location.origin;")?;
    anyhow::ensure!(url.starts_with(stayed.as_str().unwrap_or("-")), "it left the relay: {stayed}");
    page.goto_app(home)?;
    let places = page.eval(&format!("{start} const {{ targetId }} = await call('relayState', {{ since: 0 }}); const kept = await call('relayKeep', {{}}); if (!kept.signedIn) throw new Error('no sign-in was seen'); await call('relayStop', {{}}); const {{ scanId }} = await call('start', {{ id: targetId }}); let v; do {{ await new Promise((r) => setTimeout(r, 200)); v = await call('scan', {{ id: scanId, language: 'en' }}); }} while (v.scan.state === 'running'); return v.findings.filter((f) => f.rule === 'web.sqli-error').map((f) => f.location).join(' ');"))?;
    anyhow::ensure!(places.as_str().unwrap_or("").contains("/my/orders"), "the fault behind the sign-in was not found: {places}");
    Ok(())
}
