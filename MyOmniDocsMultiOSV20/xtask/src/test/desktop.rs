//! The desktop checks (Windows): the built app (src-tauri, `cargo tauri build --no-bundle`, or the exe
//! MYOMNIDOCS_E2E_EXE names) started with a throw-away WebView2 profile and a DevTools port, so the user's
//! own MyOmniDocs — its settings, its recent files, a running copy — is never touched. The page checks
//! of test/checks.js run inside it (injected: the app has no test/ folder), then what only the
//! desktop has: files written to disk in every format and read back, the dialog windows.
use super::{fixtures_js, run_page_checks, Options, Report, CHECKS_FILE};
use crate::cdp::{self, lit, Page};
use crate::report::TestResult;
use crate::serve::{self, Site};
use crate::spinner::spin;
use crate::util::{self, root};
use anyhow::{bail, Result};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::time::Instant;

const NAME: &str = "MyOmniDocs";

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

/// Two pages connected through the app's session server: the app hosts a document (on 127.0.0.1
/// only), a headless browser opens the session's link and joins, then each side types and the other
/// must show it; ending the session stops the server.
fn co_editing(main: &mut Page, _port: u16) -> Result<()> {
    let session = main.eval(
        "const a = globalThis.__myomnidocs; await a.commands.newWord.run(); await new Promise((r) => setTimeout(r, 300)); \
         a.edit('test', () => { a.view().body.innerHTML = '<p>Shared start</p>'; }); \
         const s = await a.extras.collab.startSession({ ask: false }); return { address: s.address, code: s.code };",
    )?;
    let address = session["address"].as_str().unwrap_or_default().to_string();
    let code = session["code"].as_str().unwrap_or_default().to_string();
    if !address.starts_with("127.0.0.1:") {
        bail!("the session listens on {address}, not on this computer only");
    }
    let result = (|| -> Result<()> {
        let (_browser, mut web) = cdp::Browser::launch(1200, 800)?;
        web.goto_app(&format!("http://{address}/?join={code}&host={address}"))?;
        // The link asks to join (address and code filled in): OK.
        web.wait_for("document.querySelector('.dialog-overlay .popup[data-dialog=\"form\"] [data-field=\"code\"]')?.value", 10_000)?;
        // Until the shared text is in, the document must not take typing (it would be lost).
        web.eval("globalThis.__early = { open: 0, blocked: 0 }; globalThis.__watch = setInterval(() => { const a = globalThis.__myomnidocs; if (a.extras.collab.S.session?.doc?.collab) return; if (!a.view()) return; globalThis.__early[document.getElementById('doc-host')?.inert ? 'blocked' : 'open'] += 1; }, 2); return true;")?;
        web.eval("document.querySelector('.dialog-overlay .popup[data-dialog=\"form\"] [data-dialog-button=\"ok\"]').click(); return true;")?;
        // Joined: the shared copy is in place (the document is marked once the session's text is attached).
        web.wait_for("globalThis.__myomnidocs.extras.collab.S.session?.doc?.collab === true && globalThis.__myomnidocs.view()?.body.textContent.includes('Shared start')", 15_000)?;
        main.wait_for("globalThis.__myomnidocs.extras.collab.S.session?.peers.length === 2", 8_000)?;
        let early = web.eval("clearInterval(globalThis.__watch); return { ...globalThis.__early, stuck: document.getElementById('doc-host').inert };")?;
        if early["open"].as_u64() != Some(0) || early["stuck"].as_bool() != Some(false) {
            bail!("the document took typing before the shared text was in, or stayed blocked: {early}");
        }
        // The browser types: the app shows it.
        let typed = web.eval("const v = globalThis.__myomnidocs.view(); v.body.focus(); const r = document.createRange(); r.selectNodeContents(v.body.lastElementChild); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); const ok = document.execCommand('insertText', false, ' from the browser'); return { ok, editable: v.body.isContentEditable, focus: document.hasFocus(), active: document.activeElement?.className ?? '', overlay: Boolean(document.querySelector('.dialog-overlay')), html: v.body.innerHTML.slice(0, 200) };")?;
        const STATE: &str = "const a = globalThis.__myomnidocs; const s = a.extras.collab.S; return { text: a.view()?.body.textContent ?? null, status: s.status, seq: s.session?.seq ?? null, doc: a.activeDoc()?.name ?? null, sessionDoc: s.session?.doc?.name ?? null };";
        if let Err(e) = main.wait_for("globalThis.__myomnidocs.view()?.body.textContent.includes('Shared start from the browser')", 10_000) {
            bail!("{e:#}; the app: {}; the browser: {}; typing: {typed}", main.eval(STATE).unwrap_or_default(), web.eval(STATE).unwrap_or_default());
        }
        // The app types: the browser shows it.
        main.eval("const v = globalThis.__myomnidocs.view(); v.body.focus(); const r = document.createRange(); r.selectNodeContents(v.body.lastElementChild); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); document.execCommand('insertText', false, ' and the app'); return true;")?;
        web.wait_for("globalThis.__myomnidocs.view()?.body.textContent.includes('from the browser and the app')", 10_000)?;
        let a = main.eval("return globalThis.__myomnidocs.view().body.textContent;")?;
        let b = web.eval("return globalThis.__myomnidocs.view().body.textContent;")?;
        if a != b {
            bail!("the two copies differ: {a} / {b}");
        }
        // The host ends the session: the browser is told, the server stops.
        main.eval("await globalThis.__myomnidocs.extras.collab.leaveSession(); return true;")?;
        web.wait_for("!globalThis.__myomnidocs.extras.collab.S.session", 8_000)?;
        Ok(())
    })();
    let _ = main.eval("await globalThis.__myomnidocs.extras.collab.leaveSession(); return true;");
    result?;
    if std::net::TcpStream::connect_timeout(&address.parse()?, std::time::Duration::from_millis(500)).is_ok() {
        bail!("the session server still listens after the session ended");
    }
    Ok(())
}

/// The same for the other editors: each side makes a change of its own, both must end with both.
/// `make` opens the document in the app, `change` makes the change `N` (1 or 2), `read` gives what is compared.
fn co_editing_office(main: &mut Page, kind: &str, make: &str, change: &str, read: &str) -> Result<()> {
    main.eval(&format!("const a = globalThis.__myomnidocs; {make} return true;"))?;
    main.wait_for(&format!("globalThis.__myomnidocs.activeEditor('{kind}')"), 8_000)?;
    let session = main.eval("const s = await globalThis.__myomnidocs.extras.collab.startSession({ ask: false }); return { address: s.address, code: s.code };")?;
    let address = session["address"].as_str().unwrap_or_default().to_string();
    let code = session["code"].as_str().unwrap_or_default().to_string();
    let result = (|| -> Result<()> {
        let (_browser, mut web) = cdp::Browser::launch(1200, 800)?;
        web.goto_app(&format!("http://{address}/?join={code}&host={address}"))?;
        web.wait_for("document.querySelector('.dialog-overlay .popup[data-dialog=\"form\"] [data-field=\"code\"]')?.value", 10_000)?;
        web.eval("document.querySelector('.dialog-overlay .popup[data-dialog=\"form\"] [data-dialog-button=\"ok\"]').click(); return true;")?;
        web.wait_for("globalThis.__myomnidocs.extras.collab.S.session?.doc?.collab === true", 15_000)?;
        main.wait_for("globalThis.__myomnidocs.extras.collab.S.session?.peers.length === 2", 8_000)?;
        let script = |n: u32| format!("const N = {n}; const e = globalThis.__myomnidocs.activeEditor('{kind}'); {change} return true;");
        let shows = |n: u32| format!("(() => {{ const e = globalThis.__myomnidocs.activeEditor('{kind}'); return JSON.stringify({read}).includes('Shared change {n}'); }})()");
        web.eval(&script(1))?;
        main.wait_for(&shows(1), 10_000)?;
        main.eval(&script(2))?;
        web.wait_for(&shows(2), 10_000)?;
        // An editor may read its list again after a change: both changes must be there on both sides.
        for page in [&mut *main, &mut web] {
            page.wait_for(&format!("{} && {}", shows(1), shows(2)), 10_000)?;
        }
        let value = format!("const e = globalThis.__myomnidocs.activeEditor('{kind}'); return JSON.stringify({read});");
        let (a, b) = (main.eval(&value)?, web.eval(&value)?);
        let text = a.as_str().unwrap_or_default();
        if a != b || !text.contains("Shared change 1") || !text.contains("Shared change 2") {
            bail!("the two copies differ or lost a change: {a} / {b}");
        }
        Ok(())
    })();
    let _ = main.eval("await globalThis.__myomnidocs.extras.collab.leaveSession(); return true;");
    result
}

/// A one-page PDF, made in the page and opened in the app.
const MAKE_PDF: &str = r#"const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>'];
    let out = '%PDF-1.4\n'; const at = [];
    objects.forEach((body, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 4\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    await a.openOfficeBytes('shared.pdf', btoa(out));"#;

/// The page of the window whose view is `view` ("main", "dialog", "menu", "guide") and that shows
/// `selector` (dialog windows are kept and reused, so one view can be several windows).
fn window_with(port: u16, view: &str, selector: &str, timeout_ms: u64) -> Result<Page> {
    let end = Instant::now() + std::time::Duration::from_millis(timeout_ms);
    let test = format!("return String(window.__MYOMNIDOCS_VIEW__ ?? 'main') === {} && !!document.querySelector({});", lit(view), lit(selector));
    while Instant::now() < end {
        for (_, ws) in cdp::targets(port) {
            if let Ok(mut page) = Page::connect(&ws, view) {
                if page.eval(&test).ok().and_then(|v| v.as_bool()) == Some(true) {
                    // (The window behaves as the active one while another program is in front.)
                    page.send("Emulation.setFocusEmulationEnabled", serde_json::json!({ "enabled": true }))?;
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

/// Runs a command whose form is a window of its own, fills it in there and presses OK.
fn form_in_window(main: &mut Page, port: u16, command: &str, field: &str, values: &str) -> Result<()> {
    main.eval(&format!("globalThis.__formDone = false; Promise.resolve(globalThis.__myomnidocs.run({})).catch((e) => {{ globalThis.__formError = String(e); }}).finally(() => {{ globalThis.__formDone = true; }}); return true;", lit(command)))?;
    let mut dialog = window_with(port, "dialog", &format!("[data-field=\"{field}\"]"), 10_000)?;
    dialog.eval(&format!(
        "const values = {values}; for (const [name, value] of Object.entries(values)) {{ const el = document.querySelector(`[data-field=\"${{name}}\"]`); if (!el) throw new Error(`no field ${{name}}`); if (el.type === 'checkbox') el.checked = value; else el.value = value; for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, {{ bubbles: true }})); }} document.querySelector('[data-dialog-button=\"ok\"]').click(); return true;"
    ))?;
    main.wait_for("globalThis.__formDone", 8_000)
}

/// The interface at another size: the main window, a menu's window and a dialog's window.
fn interface_size(main: &mut Page, port: u16) -> Result<()> {
    main.eval("const a = globalThis.__myomnidocs; await a.newDocument(); await new Promise((r) => setTimeout(r, 1200)); return true;")?;
    let look = "const p = document.querySelector('.page-stack .sheet').getBoundingClientRect().width * devicePixelRatio; const cut = [...document.querySelectorAll('#menubar button, #toolbar button, #formatbar button, #statusbar button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5); }).length; return { ratio: devicePixelRatio, paper: p, cut };";
    let usual = main.eval(look)?;
    let n = |v: &serde_json::Value, k: &str| v[k].as_f64().unwrap_or(0.0);
    let result = (|| -> Result<()> {
        for percent in [125u32, 150, 200] {
            main.eval(&format!("globalThis.__myomnidocs.updateSettings({{ uiZoom: {percent} }}, {{ quiet: true }}); await new Promise((r) => setTimeout(r, 900)); return true;"))?;
            let now = main.eval(look)?;
            if (n(&now, "ratio") / n(&usual, "ratio") - f64::from(percent) / 100.0).abs() > 0.02 || (n(&now, "paper") - n(&usual, "paper")).abs() > 3.0 || n(&now, "cut") > 0.0 {
                bail!("{percent} %: {now}, at 100 % {usual}");
            }
            main.eval("document.querySelector('#menubar [data-menu]').click(); return true;")?;
            let mut menu = window_with(port, "menu", ".popup-menu", 8_000)?;
            cdp::sleep(400);
            let fits = menu.eval("const r = document.querySelector('.popup-menu').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;")?;
            if fits.as_bool() != Some(true) {
                bail!("{percent} %: the menu is cut off in its window");
            }
            main.eval("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true;")?;
            main.eval("globalThis.__myomnidocs.run('settings'); return true;")?;
            let mut dialog = window_with(port, "dialog", "[data-settings-tab]", 10_000)?;
            cdp::sleep(600);
            let cut = dialog.eval("return [...document.querySelectorAll('.popup button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && !b.closest('.settings-page') && (r.right > innerWidth + 1 || r.bottom > innerHeight + 1); }).length;")?;
            dialog.eval("document.querySelector('[data-dialog-button=\"close\"]').click(); return true;")?;
            if cut.as_u64() != Some(0) {
                bail!("{percent} %: {cut} buttons of the settings window are cut off");
            }
            cdp::sleep(400);
        }
        Ok(())
    })();
    let _ = main.eval("globalThis.__myomnidocs.updateSettings({ uiZoom: 100 }, { quiet: true }); await new Promise((r) => setTimeout(r, 600)); return true;");
    result
}

/// "Double-clicked files: in a tab of the running window": a second start gives its file over and ends.
fn file_to_tab(main: &mut Page, exe: &Path, profile: &Path, port: u16) -> Result<()> {
    let file = profile.join("handed over.md");
    std::fs::write(&file, "# Handed over\n")?;
    main.eval("globalThis.__myomnidocs.updateSettings({ openIn: 'tab' }, { quiet: true }); await new Promise((r) => setTimeout(r, 500)); return true;")?;
    let mut second = util::command(&exe.to_string_lossy())
        .arg(&file)
        .env("WEBVIEW2_USER_DATA_FOLDER", profile)
        .env("MYOMNIDOCS_CONFIG_DIR", profile.join("config"))
        .env("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", format!("--remote-debugging-port={port} --enable-automation"))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let mut ended = false;
    for _ in 0..50 {
        ended = second.try_wait()?.is_some();
        if ended {
            break;
        }
        cdp::sleep(200);
    }
    if !ended {
        let _ = second.kill();
    }
    let shown = main.wait_for("globalThis.__myomnidocs.state.docs.some((d) => d.name === 'handed over.md')", 8_000);
    main.eval("globalThis.__myomnidocs.updateSettings({ openIn: 'window' }, { quiet: true }); return true;")?;
    if !ended {
        bail!("the second start did not end");
    }
    shown
}

fn files_roundtrip(main: &mut Page, dir: &Path) -> Result<()> {
    let dir = dir.to_string_lossy().replace('\\', "/");
    let body = format!(
        "const a = globalThis.__myomnidocs; const native = await import(new URL('/src/platform/native.js', location.origin).href);
         await a.newDocument(); await new Promise((r) => setTimeout(r, 900));
         const v = a.view(); v.body.focus(); document.execCommand('insertText', false, 'Desktop file 한글'); a.flushTyping();
         const model = await a.modelOf(a.activeDoc()); const bad = [];
         for (const f of ['odocx', 'docx', 'doc', 'odt', 'rtf', 'html', 'md', 'txt', 'epub']) {{
           const path = {dir} + '/saved.' + f;
           await native.saveDocument(model, f, {{ path }});
           const doc = await a.openFile({{ path }});
           const text = f === 'md' ? doc.editor.text : a.view().body.textContent;
           if (!text.includes('Desktop file 한글') || doc.name !== 'saved.' + f) bad.push(f);
         }}
         return bad;",
        dir = lit(&dir)
    );
    let bad = main.eval(&body)?;
    if bad.as_array().is_some_and(|a| !a.is_empty()) {
        bail!("not read back: {bad}");
    }
    for f in ["odocx", "docx", "doc", "odt", "rtf", "html", "md", "txt", "epub"] {
        let path = Path::new(&dir).join(format!("saved.{f}"));
        let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        if size == 0 {
            bail!("{} is empty", path.display());
        }
    }
    Ok(())
}

pub(super) fn run(report: Report, options: &Options) -> Result<()> {
    if !cfg!(windows) {
        report(TestResult { skipped: Some("Windows only".into()), ..TestResult::pass("desktop", "the desktop checks", 0.0) });
        return Ok(());
    }
    // The app as it is now: built (incrementally) unless MYOMNIDOCS_E2E_EXE names one to test.
    let given = std::env::var_os("MYOMNIDOCS_E2E_EXE").map(PathBuf::from);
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
    let profile = util::temp_dir("myomnidocs-desktop")?;
    let child = util::command(&exe.to_string_lossy())
        .env("WEBVIEW2_USER_DATA_FOLDER", &profile)
        // The app's own settings, secrets and versions in the throw-away profile (never the user's credential store).
        .env("MYOMNIDOCS_CONFIG_DIR", profile.join("config"))
        .env("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", format!("--remote-debugging-port={port} --enable-automation"))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let _app = App(child, profile.clone());
    let start = Instant::now();
    let mut main = match window(port, "main", 30_000).and_then(|mut p| p.wait_for("globalThis.__myomnidocsBooted === true", 20_000).map(|_| p)) {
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
    // checks.js loads its parts (the office editors' checks) by name: here each is a blob of its own.
    let mut parts = serde_json::Map::new();
    for name in super::CHECK_PARTS {
        parts.insert((*name).to_string(), serde_json::Value::String(std::fs::read_to_string(root().join("test").join(name))?));
    }
    main.eval(&format!(
        // A part that imports another one gets that one's blob (a blob has no folder to look in).
        "const texts = {}; const made = {{}}; const url = (name) => made[name] ??= URL.createObjectURL(new Blob([texts[name].replace(/from '\\.\\/([\\w-]+\\.js)'/g, (all, other) => (texts[other] ? `from '${{url(other)}}'` : all))], {{ type: 'text/javascript' }})); for (const name of Object.keys(texts)) url(name); globalThis.__checkParts = made; return true;",
        serde_json::Value::Object(parts)
    ))?;
    main.eval(&format!(
        "const url = URL.createObjectURL(new Blob([{}], {{ type: 'text/javascript' }})); globalThis.__checks = await import(url); return true;",
        serde_json::to_string(&source)?
    ))?;
    // The stand-ins for an AI model server and a WebDAV drive (fake.rs), on a test server of 127.0.0.1.
    let fakes = serve::start(Site::Sources { tests: true }, 0)?;
    main.eval(&format!("globalThis.__fakeServer = {}; return true;", lit(&fakes.url)))?;
    run_page_checks(&mut main, options.filter.as_deref(), report, "Desktop")?;
    if options.filter.as_deref().is_some_and(|f| !"files dialog co-editing".contains(f)) {
        return Ok(());
    }
    check(report, "co-editing", "a browser joins the app's session from its link; typing on either side reaches the other", || co_editing(&mut main, port));
    check(report, "co-editing", "two pages share a spreadsheet: cells typed on either side reach the other", || {
        co_editing_office(
            &mut main,
            "sheet",
            "await a.newOffice('sheet');",
            "await e.apply('test', [{ op: 'set', sheet: 0, r: N, c: 0, input: `Shared change ${N}` }]);",
            "[1, 2].map((r) => e.cell(r, 0, 0))",
        )
    });
    check(report, "co-editing", "two pages share a presentation: changes on either side reach the other", || {
        co_editing_office(
            &mut main,
            "slide",
            "await a.newOffice('slide');",
            "e.change('test', () => { e.pres.slides[0].notes = `${e.pres.slides[0].notes ?? ''} Shared change ${N}`; });",
            "e.pres.slides[0].notes ?? ''",
        )
    });
    check(report, "co-editing", "two pages share a PDF: notes added on either side reach the other", || {
        co_editing_office(
            &mut main,
            "pdf",
            MAKE_PDF,
            "await e.edit('annot', [{ op: 'addAnnot', annot: { type: 'text', page: 0, rect: [40 * N, 40, 20, 20], contents: `Shared change ${N}` } }]);",
            "(e.annots.get(0) ?? []).map((x) => x.contents).sort()",
        )
    });
    let dir = profile.join("files");
    std::fs::create_dir_all(&dir)?;
    check(report, "files", "every format is written to disk and read back from it", || files_roundtrip(&mut main, &dir));
    check(report, "dialog", "Settings opens in a window of its own, fixed size, every tab fits", || {
        main.eval("globalThis.__myomnidocs.run('settings'); return true;")?;
        let mut dialog = window_with(port, "dialog", "[data-settings-tab]", 10_000)?;
        dialog.wait_for("document.querySelectorAll('[data-settings-tab]').length === 16", 8_000)?;
        let overflow = dialog.eval(
            "const out = []; for (const b of document.querySelectorAll('[data-settings-tab]')) { b.click(); await new Promise((r) => setTimeout(r, 80)); const p = document.querySelector('.settings-pane'); if (p.scrollHeight > p.clientHeight + 1) out.push(b.dataset.settingsTab); } return out;",
        )?;
        if overflow.as_array().is_some_and(|a| !a.is_empty()) {
            bail!("tabs that scroll: {overflow}");
        }
        dialog.eval("document.querySelector('[data-dialog-button=\"close\"]').click(); return true;")?;
        Ok(())
    });
    // The measuring code of the alignment checks (test/align.js), run in a window of its own.
    let align = std::fs::read_to_string(root().join("test").join("align.js"))?.replace("export function", "function");
    let measure = |page: &mut Page, selector: &str, bars: &str| -> Result<()> {
        let found = page.eval(&format!("{align}\nreturn alignmentProblems({}, {{ bars: {bars} }});", lit(selector)))?;
        match found.as_array() {
            Some(list) if !list.is_empty() => bail!("{} out of line: {}", list.len(), list.iter().take(12).filter_map(|v| v.as_str()).collect::<Vec<_>>().join(" | ")),
            _ => Ok(()),
        }
    };
    check(report, "dialog", "Settings lines up: every tab, measured in its own window", || {
        main.eval("globalThis.__myomnidocs.run('settings'); return true;")?;
        let mut dialog = window_with(port, "dialog", "[data-settings-tab]", 10_000)?;
        let tabs = dialog.eval("return [...document.querySelectorAll('[data-settings-tab]')].map((b) => b.dataset.settingsTab);")?;
        for tab in tabs.as_array().cloned().unwrap_or_default() {
            let tab = tab.as_str().unwrap_or_default().to_string();
            dialog.eval(&format!("document.querySelector('[data-settings-tab={}]').click(); await new Promise((r) => setTimeout(r, 120)); return true;", lit(&tab)))?;
            measure(&mut dialog, ".popup", "['.popup-head']").map_err(|e| anyhow::anyhow!("{tab}: {e}"))?;
        }
        dialog.eval("document.querySelector('[data-dialog-button=\"close\"]').click(); return true;")?;
        Ok(())
    });
    for (command, field, what) in [("app.keys", "[data-keys-find]", "own shortcuts"), ("app.bar", "[data-bar-find]", "own tool bar buttons")] {
        check(report, "dialog", &format!("The window for {what} opens by itself and lines up"), || {
            main.eval(&format!("Promise.resolve(globalThis.__myomnidocs.run({})).catch(() => {{}}); return true;", lit(command)))?;
            let mut dialog = window_with(port, "dialog", field, 10_000)?;
            measure(&mut dialog, ".popup", "['.popup-head']")?;
            dialog.eval("document.querySelector('[data-dialog-button=\"cancel\"]').click(); return true;")?;
            Ok(())
        });
    }
    for (doc, command, label) in [("guide", "a.run('userGuide');", "the user's guide"), ("tutorial", "a.run('tutorial'); document.querySelector('[data-tour=\"guide\"]').click(); a.tour().close();", "the tutorial")] {
        check(report, "help", &format!("{label} opens in a window of its own; its bars line up; Print opens the print window"), || {
            main.eval(&format!("const a = globalThis.__myomnidocs; {command} return true;"))?;
            let selector = format!("#app[data-doc=\"{doc}\"] .guide-toc-item");
            let mut win = window_with(port, "guide", &selector, 15_000)?;
            win.wait_for("document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')", 10_000)?;
            measure(&mut win, ".guide-window", "['.guide-titlebar', '.guide-statusbar']")?;
            // Print: the print window (printer, page setup, preview) opens; it is closed with Cancel, never printed.
            win.eval("document.querySelector('[data-guide=\"print\"]').click(); return true;")?;
            let mut print = window_with(port, "dialog", ".print-row", 15_000)?;
            print.wait_for("document.querySelector('[data-print=\"printer\"]') && document.querySelector('[data-print=\"paper\"]') && document.querySelector('.pw-sheet .pw-page')", 15_000)?;
            measure(&mut print, ".popup", "['.popup-head']")?;
            print.eval("document.querySelector('[data-dialog-button=\"cancel\"]').click(); return true;")?;
            win.eval("document.querySelector('[data-window=\"close\"]').click(); return true;")?;
            Ok(())
        });
    }
    check(report, "dialog", "The interface at 125, 150 and 200 %: main window, menu and settings windows whole, paper as large as before", || interface_size(&mut main, port));
    check(report, "files", "A double-clicked file goes to a tab of the running window, if that is the setting", || file_to_tab(&mut main, &exe, &profile, port));
    check(report, "dialog", "Table rows and cells: their windows are filled in and change the table", || {
        main.eval("const a = globalThis.__myomnidocs; await a.newDocument(); a.edit('test', () => { a.view().body.innerHTML = '<table><tbody><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></tbody></table><p>x</p>'; }); globalThis.__caret = () => { const v = a.view(); v.body.focus(); getSelection().collapse(v.body.querySelector('td').firstChild, 1); }; globalThis.__caret(); await new Promise((r) => setTimeout(r, 400)); return true;")?;
        form_in_window(&mut main, port, "tableRowsCols", "count", "{ what: 'below', count: '2' }")?;
        main.wait_for("globalThis.__myomnidocs.view().body.querySelectorAll('tr').length === 4", 4_000)?;
        main.eval("globalThis.__caret(); await new Promise((r) => setTimeout(r, 300)); return true;")?;
        form_in_window(&mut main, port, "cellsDelete", "what", "{ what: 'text' }")?;
        main.wait_for("globalThis.__myomnidocs.view().body.querySelector('td').textContent.trim() === ''", 4_000)
    });
    check(report, "dialog", "A link on a slide: its window is filled in and the shape has it", || {
        main.eval("const a = globalThis.__myomnidocs; await a.newOffice('slide'); const e = a.activeEditor('slide'); globalThis.__shape = e.insert({ type: 'shape', shape: 'rect', x: 100, y: 100, w: 200, h: 100, text: { paragraphs: [{ runs: [{ text: 'Alpha', size: 18 }] }] } }).id; await new Promise((r) => setTimeout(r, 400)); return true;")?;
        form_in_window(&mut main, port, "sl.link", "tip", "{ place: '#next', tip: 'On' }")?;
        main.wait_for("(() => { const x = globalThis.__myomnidocs.activeEditor('slide').find(globalThis.__shape); return x.link === '#next' && x.linkTip === 'On'; })()", 4_000)
    });
    check(report, "dialog", "About shows the version", || {
        main.eval("globalThis.__myomnidocs.run('about'); return true;")?;
        let mut dialog = window_with(port, "dialog", ".about-version", 10_000)?;
        dialog.wait_for("document.querySelector('.about-version')?.textContent.startsWith('v')", 8_000)?;
        // Wide and low, no lines down its sides, nothing to scroll.
        let look = dialog.eval("const p = document.querySelector('.popup'); const s = getComputedStyle(p); return { w: innerWidth, h: innerHeight, left: s.borderLeftWidth, right: s.borderRightWidth, scroll: [...document.querySelectorAll('.popup *')].some((x) => x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(x).overflowY)) };")?;
        if look["left"] != "0px" || look["right"] != "0px" || look["w"].as_f64().unwrap_or(0.0) < 900.0 || look["w"].as_f64() <= look["h"].as_f64() || look["scroll"] == true {
            bail!("the about window: {look}");
        }
        dialog.eval("document.querySelector('[data-dialog-button=\"ok\"]').click(); return true;")?;
        Ok(())
    });
    check(report, "dialog", "Spelling opens in a window of its own with suggestions, lines up and writes the corrections", || {
        main.eval("const a = globalThis.__myomnidocs; await a.newDocument(); a.edit('test', () => { a.view().body.innerHTML = '<p>The documnet. 이렇게 하면 안되요.</p>'; }); setTimeout(() => a.run('spelling'), 50); return true;")?;
        let mut dialog = window_with(port, "dialog", ".spell-context mark", 20_000)?;
        dialog.wait_for("[...document.querySelectorAll('.spell-word')].some((b) => b.textContent === 'document')", 10_000)?;
        measure(&mut dialog, ".popup", "['.popup-head']")?;
        dialog.eval("document.querySelector('[data-spell=\"change\"]').click(); await new Promise((r) => setTimeout(r, 400)); document.querySelector('[data-spell=\"change\"]')?.click(); return true;").ok();
        main.wait_for("globalThis.__myomnidocs.view().body.textContent.includes('The document. 이렇게 하면 안 돼요.')", 8_000)?;
        Ok(())
    });
    Ok(())
}
