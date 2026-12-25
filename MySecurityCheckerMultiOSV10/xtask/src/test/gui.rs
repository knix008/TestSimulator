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
    if super::first_part() && options.filter.as_deref().is_none_or(|f| "relay sign-in".contains(f)) {
        let start = std::time::Instant::now();
        let name = "somebody signs in with a browser, and the check gets behind the sign-in";
        let done = signed_in(&mut page, &server.url);
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        report(match done {
            Ok(()) => TestResult::pass("relay", name, ms),
            Err(e) => TestResult::fail("relay", name, ms, &format!("{e:#}")),
        });
    }
    if super::first_part() && options.filter.as_deref().is_none_or(|f| "shell side panels".contains(f)) {
        let start = std::time::Instant::now();
        let name = "both side panels start at one smallest width, their bars equally thick at every scale";
        let done = side_panels(&mut page, &server.url);
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        report(match done {
            Ok(()) => TestResult::pass("shell", name, ms),
            Err(e) => TestResult::fail("shell", name, ms, &format!("{e:#}")),
        });
    }
    if super::first_part() && options.filter.as_deref().is_none_or(|f| "code window".contains(f)) {
        let start = std::time::Instant::now();
        let name = "the code of a finding: its line is shown, edited, saved and asked about when the file has changed";
        let done = code_window(&mut page, &server);
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        report(match done {
            Ok(()) => TestResult::pass("code", name, ms),
            Err(e) => TestResult::fail("code", name, ms, &format!("{e:#}")),
        });
    }
    if super::first_part() && options.filter.as_deref().is_none_or(|f| "tutorial window".contains(f)) {
        let start = std::time::Instant::now();
        let name = "the window that offers it opens at the start, over the start page only, until it is told not to";
        let done = tutorial_window(&mut page, &server.url);
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        report(match done {
            Ok(()) => TestResult::pass("tutorial", name, ms),
            Err(e) => TestResult::fail("tutorial", name, ms, &format!("{e:#}")),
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

/// A copy of the sample is edited, never the sample itself.
fn tutorial_window(page: &mut crate::cdp::Page, home: &str) -> Result<()> {
    const WINDOW: &str = "document.querySelector('.welcome-dialog')";
    page.goto_app(home)?;
    page.eval("__mysecuritychecker.updateSettings({ showStartPage: true, showTutorial: true }); return true;")?;
    let script = page.send("Page.addScriptToEvaluateOnNewDocument", serde_json::json!({ "source": "delete globalThis.__MYSECCHECK_NO_WELCOME__;" }))?;
    let done = (|| -> Result<()> {
        // It opens; whoever leaves the start page closes it.
        page.goto_app(home)?;
        page.wait_for(WINDOW, 5_000)?;
        page.wait_for("document.activeElement?.dataset.dialogButton", 2_000)?;
        let seen = page.eval("const b = document.querySelector('.welcome-dialog'); return { box: b.querySelector('[data-again]').checked, buttons: b.querySelectorAll('.popup-foot .button').length, focus: document.activeElement?.dataset.dialogButton ?? '', line: b.querySelector('.welcome-again').offsetWidth === b.querySelector('.welcome').clientWidth, cut: [...b.querySelectorAll('span, p, h2')].some((x) => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== 'inline'), start: __mysecuritychecker.state.showStart };")?;
        anyhow::ensure!(seen == serde_json::json!({ "box": true, "buttons": 3, "focus": "tour", "line": true, "cut": false, "start": true }), "the window: {seen}");
        page.eval("__mysecuritychecker.showMain(); return true;")?;
        page.wait_for("!document.querySelector('.welcome-dialog') && !__mysecuritychecker.state.showStart", 5_000)?;
        // Help brings it back, over the start page.
        page.eval("await new Promise((r) => setTimeout(r, 1500)); __mysecuritychecker.run('welcome'); return true;")?;
        page.wait_for("document.querySelector('.welcome-dialog') && __mysecuritychecker.state.showStart", 8_000)?;
        page.eval("document.querySelector('.welcome-dialog [data-again]').click(); document.querySelector('.welcome-dialog [data-dialog-button=later]').click(); return true;")?;
        let quiet = |page: &mut crate::cdp::Page, why: &str| -> Result<()> {
            page.goto_app(home)?;
            let there = page.eval("await new Promise((r) => setTimeout(r, 1300)); return Boolean(document.querySelector('.welcome-dialog'));")?;
            anyhow::ensure!(there == false, "it opened although {why}");
            Ok(())
        };
        quiet(page, "it was told not to")?;
        page.eval("__mysecuritychecker.updateSettings({ showStartPage: false, showTutorial: true }); return true;")?;
        quiet(page, "there is no start page")?;
        page.eval("__mysecuritychecker.updateSettings({ showStartPage: true }); return true;")?;
        // Its button starts the tutorial. A page loaded anew in the middle of it brings the project back.
        page.goto_app(home)?;
        page.wait_for(WINDOW, 5_000)?;
        let mine = page.eval("return JSON.stringify([__mysecuritychecker.ctx.state.project, __mysecuritychecker.ctx.state.targets]);")?;
        page.eval("document.querySelector('.welcome-dialog [data-dialog-button=tour]').click(); return true;")?;
        page.wait_for("__mysecuritychecker.tutorial.state().active && !__mysecuritychecker.tutorial.state().busy && document.querySelector('.tour-outline')", 10_000)?;
        page.eval("__mysecuritychecker.tutorial.go(__mysecuritychecker.tutorial.steps().indexOf('score')); return true;")?;
        // Left while its check is under way, as a reload does.
        page.wait_for("__mysecuritychecker.ctx.state.project.sample === 'web-shop' && __mysecuritychecker.ctx.state.scans.some((s) => s.state === 'running')", 20_000)?;
        page.eval("__mysecuritychecker.updateSettings({ showTutorial: false }); return true;")?;
        page.goto_app(home)?;
        let back = page.eval("return JSON.stringify([__mysecuritychecker.ctx.state.project, __mysecuritychecker.ctx.state.targets]);")?;
        anyhow::ensure!(back == mine, "the project after a reload: {back}, before: {mine}");
        Ok(())
    })();
    page.send("Page.removeScriptToEvaluateOnNewDocument", script)?;
    done
}

fn code_window(page: &mut crate::cdp::Page, server: &WebServer) -> Result<()> {
    let folder = server.data.join("edited");
    std::fs::create_dir_all(&folder)?;
    let file = folder.join("app.js");
    let before = "const { exec } = require('child_process');\r\nconst app = require('express')();\n\r\napp.get('/ping', (req, res) => {\r\n  exec('ping ' + req.query.host);\r\n});\r\n// 끝\r\n";
    std::fs::write(&file, before)?;
    let call = "const call = async (method, args) => { const r = await (await fetch('api', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MySecurityChecker': '1' }, body: JSON.stringify({ method, args }) })).json(); if (r.error) throw new Error(r.error); return r.ok; };";
    page.goto_app(&server.url)?;
    let at = page.eval(&format!("{call} const {{ id }} = await call('saveTarget', {{ target: {{ name: 'Edited', kind: 'source', address: {}, authorized: true, options: {{}} }} }}); const {{ scanId }} = await call('start', {{ id }}); let v; do {{ await new Promise((r) => setTimeout(r, 150)); v = await call('scan', {{ id: scanId, language: 'en' }}); }} while (v.scan.state === 'running'); const f = v.findings.find((x) => x.location === 'app.js:5'); if (!f) throw new Error('found: ' + v.findings.map((x) => x.location)); return {{ scan: scanId, finding: f.id }};", crate::cdp::lit(&folder.to_string_lossy())))?;
    page.send("Page.navigate", serde_json::json!({ "url": format!("{}?view=code&scan={}&finding={}", server.url, at["scan"], at["finding"]) }))?;
    page.wait_for("globalThis.__code?.editor && document.querySelector('.code-line.pointed')", 10_000)?;
    let shown = page.eval("const p = document.querySelector('.code-line.pointed').getBoundingClientRect(); const v = document.querySelector('.code-view').getBoundingClientRect(); return { line: __code.editor.place, seen: p.top >= v.top && p.bottom <= v.bottom, text: document.querySelector('.code-line.pointed').textContent, marks: document.querySelectorAll('.code-marks [data-id]').length, about: document.querySelector('.code-about h3')?.textContent.length ?? 0, dirty: __code.dirty(), told: document.querySelector('.dialog')?.textContent ?? '' };")?;
    anyhow::ensure!(shown["line"] == 5 && shown["seen"] == true && shown["text"] == "  exec('ping ' + req.query.host);" && shown["marks"].as_i64() > Some(0) && shown["about"].as_i64() > Some(5) && shown["dirty"] == false && shown["told"] == "", "shown: {shown}");
    // The coloured letters lie exactly under the ones that are typed, wherever the text is scrolled.
    page.eval("const b = document.querySelector('.code-view > textarea'); const c = document.querySelector('.code-line'); const [x, y] = [getComputedStyle(b), getComputedStyle(c)]; for (const k of ['fontFamily', 'fontSize', 'lineHeight', 'letterSpacing', 'tabSize', 'fontWeight', 'paddingLeft']) if (x[k] !== y[k]) throw new Error(`${k}: ${x[k]} and ${y[k]}`); return true;")?;
    // Two lines typed above: the mark goes along. Undo takes them back, redo brings them again.
    page.eval("const b = document.querySelector('.code-view > textarea'); b.focus(); b.setSelectionRange(0, 0); document.execCommand('insertText', false, '// new\\n// lines\\n'); if (__code.editor.place !== 7 || !__code.dirty()) throw new Error(`the mark is at ${__code.editor.place}`); await __code.act('undo'); if (__code.dirty() || __code.editor.place !== 5) throw new Error(`undo: ${__code.editor.place}`); await __code.act('redo'); if (!__code.dirty() || document.querySelector('[data-act=save]').disabled) throw new Error('redo'); return true;")?;
    page.eval("await __code.act('save'); if (__code.dirty()) throw new Error('not saved'); return true;")?;
    let now = std::fs::read_to_string(&file)?;
    anyhow::ensure!(now == format!("// new\r\n// lines\r\n{before}"), "the file: {now:?}");
    // Somebody else changes it: nothing is overwritten before the question is answered.
    std::fs::write(&file, "// other\n")?;
    page.eval("const b = document.querySelector('.code-view > textarea'); b.focus(); b.setSelectionRange(0, 0); document.execCommand('insertText', false, 'x'); __code.act('save'); return true;")?;
    page.wait_for("document.querySelector('.dialog [data-dialog-button=yes]')", 6_000)?;
    page.eval("document.querySelector('.dialog .dialog-close').click(); return true;")?;
    page.wait_for("!document.querySelector('.dialog')", 4_000)?;
    anyhow::ensure!(std::fs::read_to_string(&file)? == "// other\n", "overwritten without an answer");
    page.eval("__code.act('reload'); return true;")?;
    page.wait_for("document.querySelector('.dialog [data-dialog-button=yes]')", 4_000)?;
    page.eval("document.querySelector('.dialog [data-dialog-button=yes]').click(); return true;")?;
    page.wait_for("__code.editor.text === '// other\\n' && !__code.dirty()", 6_000)?;
    // Searching, and nothing cut off in the smallest window.
    page.eval("__code.act('find'); const f = document.querySelector('.code-find input'); f.value = 'other'; f.dispatchEvent(new Event('input', { bubbles: true })); if (!/1 \\/ 1/.test(document.querySelector('.code-found').textContent)) throw new Error('find'); return true;")?;
    page.send("Emulation.setDeviceMetricsOverride", serde_json::json!({ "width": 760, "height": 420, "deviceScaleFactor": 1, "mobile": false }))?;
    crate::cdp::sleep(200);
    let over = page.eval("return ['.code-tools', '.code-find', '.guide-statusbar', '.code-body', '.code-side > .panel-head'].filter((q) => { const x = document.querySelector(q); return x.scrollWidth > x.clientWidth + 1 || x.getBoundingClientRect().right > innerWidth + 1; }).map((q) => `${q} ${document.querySelector(q).scrollWidth}/${document.querySelector(q).clientWidth}/${innerWidth}`).join(' ') + (document.documentElement.scrollHeight > innerHeight ? ' page' : '');")?;
    page.send("Emulation.setDeviceMetricsOverride", serde_json::json!({ "width": 1500, "height": 950, "deviceScaleFactor": 1, "mobile": false }))?;
    anyhow::ensure!(over == "", "cut off: {over}");
    Ok(())
}

/// Widths dragged in the last run are not kept, and the bars are measured in the picture itself.
fn side_panels(page: &mut crate::cdp::Page, home: &str) -> Result<()> {
    page.eval("__mysecuritychecker.updateSettings({ showStartPage: false, leftOpen: true, rightOpen: true, leftWidth: 333, rightWidth: 444 }); return true;")?;
    // Whole pixels at every scale, as a real window has them.
    for scale in [1.0, 1.25, 1.5, 1.75] {
        page.send("Emulation.setDeviceMetricsOverride", serde_json::json!({ "width": 1500, "height": 960, "deviceScaleFactor": scale, "mobile": false }))?;
        page.goto_app(home)?;
        page.wait_for("document.querySelector('#side-pane').offsetWidth && !document.querySelector('#side-pane.folded')", 8_000)?;
        crate::cdp::sleep(500);
        let at = page.eval("const r = (q) => document.querySelector(q).getBoundingClientRect(); const [a, b] = [r('.left-split'), r('#side-pane .split')]; return { panels: [r('#left-pane').width, r('#side-pane .side-main').width], rails: [r('#rail').width, r('#side-pane .side-rail').width], bars: [a.left + a.width / 2, b.left + b.width / 2] };")?;
        for (what, wanted) in [("panels", 200.0), ("rails", 36.0)] {
            let n = |i: usize| at[what][i].as_f64().unwrap_or(-1.0);
            anyhow::ensure!((n(0) - wanted).abs() < 0.1 && (n(1) - wanted).abs() < 0.1, "scale {scale}: {what} {}", at[what]);
        }
        let shot = page.send("Page.captureScreenshot", serde_json::json!({ "format": "png" }))?;
        let picture = resvg::tiny_skia::Pixmap::decode_png(&crate::shots::base64(shot["data"].as_str().unwrap_or(""))?)?;
        let y = (picture.height() as f64 * 0.55) as u32;
        let thick = |x: f64| {
            let x = (x * scale) as u32;
            let color = picture.pixel(x, y);
            let like = |x: &u32| picture.pixel(*x, y) == color;
            (x..picture.width()).take_while(like).count() + (0..x).rev().take_while(like).count()
        };
        let (a, b) = (thick(at["bars"][0].as_f64().unwrap_or(0.0)), thick(at["bars"][1].as_f64().unwrap_or(0.0)));
        anyhow::ensure!(a == b && a as f64 == (4.0 * scale).round(), "scale {scale}: the bars are {a} and {b} pixels thick");
    }
    page.send("Emulation.setDeviceMetricsOverride", serde_json::json!({ "width": 1500, "height": 950, "deviceScaleFactor": 1, "mobile": false }))?;
    page.eval("__mysecuritychecker.updateSettings({ showStartPage: true }); return true;")?;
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
