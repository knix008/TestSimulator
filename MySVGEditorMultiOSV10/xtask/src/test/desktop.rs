//! Desktop checks (Windows): the built app itself (src-tauri/target/release/MySVGEditor.exe, or
//! MYSVGEDITOR_E2E_EXE) with a throw-away WebView2 profile and a DevTools port, so the user's own
//! settings and a running copy are never touched. The print window is a window of its own; printing
//! goes through the real WebView2 print settings into a PDF file (a test hook) instead of paper.
use super::{expect, run_checks, wait, Check, Options, Report};
use crate::cdp::{self, lit, Get, Page};
use crate::report::TestResult;
use crate::spinner::spin;
use crate::util::{self, root, NAME};
use anyhow::{bail, Result};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

pub(super) struct Desktop {
    port: u16,
    profile: PathBuf,
    pid: u32,
    used: HashSet<String>,
    main: Option<Page>,
    /// Errors of the windows already closed.
    errors: Vec<String>,
}

impl Desktop {
    /// The window whose view is `view` (main, dialog, guide, menu): all load the same page.
    fn connect(&mut self, view: &str, timeout_ms: u64) -> Result<Page> {
        let end = Instant::now() + Duration::from_millis(timeout_ms);
        while Instant::now() < end {
            for (id, ws) in cdp::targets(self.port) {
                if self.used.contains(&id) {
                    continue;
                }
                let Ok(mut page) = Page::connect(&ws, view) else { continue };
                let v = page.eval("return String(window.__MYSVGEDITOR_VIEW__ ?? 'main');").unwrap_or_default();
                if v.as_str() == Some(view) {
                    self.used.insert(id);
                    return Ok(page);
                }
            }
            wait(200);
        }
        bail!("no {view} window")
    }
    fn main(&mut self) -> &mut Page {
        self.main.as_mut().expect("the main window is connected by the first check")
    }
    fn ev(&mut self, body: &str) -> Result<Value> {
        self.main().eval(body)
    }
    /// Starts something in the main window without waiting for it (it may open a window that waits).
    fn fire(&mut self, body: &str) {
        let page = self.main();
        let _ = page.send("Runtime.evaluate", json!({ "expression": format!("(async () => {{ {body} }})()"), "awaitPromise": false }));
    }
}

fn until(page: &mut Page, expr: &str, timeout_ms: u64) -> Result<()> {
    page.wait_for(expr, timeout_ms).map_err(|_| anyhow::anyhow!("timed out: {expr}"))
}

struct PdfInfo {
    pages: usize,
    w: i64,
    h: i64,
    bytes: u64,
}

impl std::fmt::Display for PdfInfo {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{{ pages: {}, w: {}, h: {}, bytes: {} }}", self.pages, self.w, self.h, self.bytes)
    }
}

fn pdf_info(file: &Path) -> Result<PdfInfo> {
    let bytes = std::fs::read(file)?;
    let text: String = bytes.iter().map(|&b| b as char).collect();
    let mut w = 0;
    let mut h = 0;
    if let Some(i) = text.find("/MediaBox") {
        let rest = &text[i + 9..];
        if let (Some(a), Some(b)) = (rest.find('['), rest.find(']')) {
            let nums: Vec<f64> = rest[a + 1..b].split_whitespace().filter_map(|n| n.parse().ok()).collect();
            if nums.len() == 4 {
                w = nums[2].round() as i64;
                h = nums[3].round() as i64;
            }
        }
    }
    // "/Type /Page" not followed by "s" (that is /Pages).
    let mut pages = 0;
    let b = text.as_bytes();
    let mut i = 0;
    while let Some(k) = text[i..].find("/Type") {
        let mut j = i + k + 5;
        while j < b.len() && b[j].is_ascii_whitespace() {
            j += 1;
        }
        if text[j..].starts_with("/Page") && b.get(j + 5).is_some_and(|c| *c != b's') {
            pages += 1;
        }
        i = j;
    }
    Ok(PdfInfo { pages, w, h, bytes: bytes.len() as u64 })
}

/// Clicks Print in the print window with the test hook set, and waits for the PDF.
fn print_to_pdf(d: &Desktop, dialog: &mut Page, name: &str) -> Result<PdfInfo> {
    let file = d.profile.join(format!("{name}.pdf"));
    let path = file.to_string_lossy().to_string();
    let _ = dialog.send("Runtime.evaluate", json!({ "expression": format!("window.__MYSVGEDITOR_PRINT_TO__ = {}; document.querySelector('[data-dialog-button=\"print\"]').click();", lit(&path)) }));
    for _ in 0..160 {
        if file.metadata().is_ok_and(|m| m.len() > 0) {
            break;
        }
        wait(150);
    }
    wait(400);
    if !file.exists() {
        bail!("{name}: no PDF was printed");
    }
    pdf_info(&file)
}

const TWO_SHAPES: &str = r##"<circle id="A" cx="70" cy="75" r="45" fill="#e11d48"/><rect id="B" x="80" y="40" width="90" height="70" fill="#2563eb" transform="rotate(15 125 75)"/>"##;

/// Page helpers: a fresh document with markup in its layer; fill / stroke membership in document coordinates.
const HELPERS: &str = r#"
    const app = window.__mysvgeditor;
    window.__fresh = async (markup) => {
      await app.newDocument({ width: 200, height: 150, unit: 'px' });
      await new Promise((r) => setTimeout(r, 150));
      const doc = app.activeDoc();
      doc.svg.querySelector('g').insertAdjacentHTML('beforeend', markup);
      app.commit('test');
      return doc;
    };
    const local = (el, x, y) => { const m = el.transform?.baseVal?.consolidate()?.matrix; return m ? new DOMPoint(x, y).matrixTransform(m.inverse()) : new DOMPoint(x, y); };
    window.__inFill = (el, x, y) => el.isPointInFill(local(el, x, y));
    // Near an edge of any of the elements (those points are not judged: fitted outlines are within ~0.1).
    window.__near = (els, x, y, w = 1.6) => els.some((el) => {
      const sw = el.getAttribute('stroke-width'); const st = el.getAttribute('stroke');
      el.setAttribute('stroke', '#000'); el.setAttribute('stroke-width', String(w));
      const hit = el.isPointInStroke(local(el, x, y));
      if (sw === null) el.removeAttribute('stroke-width'); else el.setAttribute('stroke-width', sw);
      if (st === null) el.removeAttribute('stroke'); else el.setAttribute('stroke', st);
      return hit;
    });
    window.__grid = () => { const out = []; for (let x = 2.3; x < 200; x += 3.1) for (let y = 1.7; y < 150; y += 3.1) out.push([x, y]); return out; };
    return true;"#;

fn print_ready(dialog: &mut Page, timeout: u64) -> Result<()> {
    until(dialog, "document.querySelectorAll('.print-dialog .pw-sheet iframe').length && document.querySelectorAll('.print-dialog [data-print=printer] option').length > 1", timeout)
}

const SET: &str = "const set = (sel, v) => { const el = document.querySelector(sel); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };";

fn checks() -> Vec<Check<Desktop>> {
    vec![
        Check { name: "desktop: the window starts with its own title bar; the panel buttons sit at its right", run: |d| {
            let mut main = d.connect("main", 30000)?;
            until(&mut main, "window.__mysvgeditorBooted && document.querySelector('#menubar .menubar-item')", 30000)?;
            d.main = Some(main);
            d.ev("await window.__mysvgeditor.openSample('logo'); return true;")?;
            wait(600);
            let info = d.ev("return { desktop: window.__mysvgeditor.desktop, controls: document.querySelectorAll('.window-controls button').length, panels: [...document.querySelectorAll('#menubar .titlebar-panels [data-command]')].map((b) => b.dataset.command).join(), order: document.querySelector('#menubar .titlebar-panels')?.nextElementSibling?.className };")?;
            expect(info.t("desktop") && info.n("controls") == 3.0, || format!("window {info}"))?;
            expect(info.s("panels") == "leftPanel,bottomPanel,rightPanel" && info.s("order").contains("window-controls"), || format!("title bar {info}"))?;
            // The Tauri API comes from Tauri itself (withGlobalTauri), not from npm: every part the page uses is there.
            let api = d.ev("const T = window.__TAURI__ ?? {}; return { core: typeof T.core?.invoke, event: typeof T.event?.listen, emitTo: typeof T.event?.emitTo, window: typeof T.window?.getCurrentWindow, webview: typeof T.webview?.getCurrentWebview, webviewWindow: typeof T.webviewWindow?.getCurrentWebviewWindow, save: typeof T.dialog?.save, open: typeof T.dialog?.open };")?;
            expect(api.as_object().is_some_and(|o| o.values().all(|v| v == "function")), || format!("window.__TAURI__ {api}"))
        }},
        Check { name: "print window: a window of its own with this computer's printers, copies, two-sided, colour and the preview", run: |d| {
            d.fire("window.__mysvgeditor.run('print');");
            let mut dialog = d.connect("dialog", 30000)?;
            print_ready(&mut dialog, 20000)?;
            let info = dialog.eval("const printers = [...document.querySelectorAll('.print-dialog [data-print=printer] option')].map((o) => o.value); return { printers, n: printers.length, system: printers.includes(''), chooser: printers.includes('__dialog__'), copies: Boolean(document.querySelector('[data-print-num=copies]')), duplex: Boolean(document.querySelector('[data-print=duplex]')), color: Boolean(document.querySelector('[data-print-seg=color]')), sheets: document.querySelectorAll('.print-dialog .pw-sheet').length };")?;
            expect(info.n("n") >= 3.0 && info.t("system") && info.t("chooser"), || format!("printers {}", info["printers"]))?;
            expect(info.t("copies") && info.t("duplex") && info.t("color") && info.n("sheets") == 1.0, || format!("setup {info}"))?;
            let pdf = print_to_pdf(d, &mut dialog, "drawing")?;
            d.errors.append(&mut dialog.errors);
            expect(pdf.pages == 1 && pdf.w == 595 && pdf.h == 842 && pdf.bytes > 10000, || format!("A4 drawing {pdf}"))
        }},
        Check { name: "print: Letter landscape with narrow margins prints on that paper", run: |d| {
            wait(500);
            d.fire("window.__mysvgeditor.run('print');");
            let mut dialog = d.connect("dialog", 30000)?;
            print_ready(&mut dialog, 20000)?;
            dialog.eval(&format!("{SET} set('[data-print=paper]', 'Letter'); document.querySelector('[data-print-seg=landscape] [data-seg=true]').click(); set('[data-print=margin]', 'narrow'); return true;"))?;
            until(&mut dialog, "parseFloat(document.querySelector('.print-dialog .pw-sheet')?.style.width) > parseFloat(document.querySelector('.print-dialog .pw-sheet')?.style.height)", 8000)?;
            let pdf = print_to_pdf(d, &mut dialog, "letter")?;
            d.errors.append(&mut dialog.errors);
            expect(pdf.pages == 1 && pdf.w == 792 && pdf.h == 612, || format!("Letter landscape {pdf}"))
        }},
        Check { name: "guide: a window with a contents list and pictures; Print gives the same pages as its preview", run: |d| {
            wait(500);
            d.fire("window.__mysvgeditor.run('userGuide');");
            let mut guide = d.connect("guide", 30000)?;
            until(&mut guide, "document.querySelector('.guide-toc-list li') && document.querySelector('.guide-frame')?.contentDocument?.images.length", 20000)?;
            wait(1000);
            let g = guide.eval("const doc = document.querySelector('.guide-frame').contentDocument; return { toc: document.querySelectorAll('.guide-toc-item').length, imgs: doc.images.length, loaded: [...doc.images].filter((i) => i.naturalWidth > 0).length, flags: document.querySelectorAll('.guide-flag svg').length };")?;
            expect(g.n("toc") >= 15.0 && g.n("imgs") >= 10.0 && g.n("loaded") == g.n("imgs") && g.n("flags") == 2.0, || format!("guide {g}"))?;
            let _ = guide.send("Runtime.evaluate", json!({ "expression": "document.querySelector('[data-guide=print]').click();" }));
            let mut dialog = d.connect("dialog", 30000)?;
            until(&mut dialog, "document.querySelectorAll('.print-dialog .pw-sheet').length > 3", 30000)?;
            wait(500);
            // Back to A4 portrait (the last check left Letter landscape).
            dialog.eval(&format!("{SET} set('[data-print=paper]', 'A4'); document.querySelector('[data-print-seg=landscape] [data-seg=false]').click(); set('[data-print=margin]', 'normal'); return true;"))?;
            wait(2500);
            let sheets = dialog.eval("return document.querySelectorAll('.print-dialog .pw-sheet').length;")?.as_u64().unwrap_or(0) as i64;
            let pdf = print_to_pdf(d, &mut dialog, "guide")?;
            d.errors.append(&mut dialog.errors);
            d.errors.append(&mut guide.errors);
            expect(pdf.w == 595 && pdf.h == 842 && (pdf.pages as i64 - sheets).abs() <= 1 && pdf.pages > 3, || format!("guide pages: preview {sheets}, printed {pdf}"))
        }},
        Check { name: "menus: in the smallest window the View menu opens in a window of its own, below its name, and its items work", run: |d| {
            // The smallest window the app allows.
            d.ev("const min = Math.ceil(window.__mysvgeditor.state.minWidth || 900); await window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', { label: 'main', value: { Logical: { width: min, height: 640 } } }); return true;")?;
            wait(600);
            let size = d.ev("return { w: innerWidth, h: innerHeight };")?;
            expect(size.n("h") <= 660.0, || format!("window not at its smallest: {size}"))?;
            let view = d.ev("const b = document.querySelector('#menubar [data-menu=view]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, bottom: b.bottom };")?;
            let before = d.ev("return window.__mysvgeditor.settings().showRulers;")?;
            d.main().click_at(view.n("x"), view.n("y"))?;
            let mut menu = d.connect("menu", 15000)?;
            until(&mut menu, "document.querySelector('.menu-layer .popup-menu') && document.visibilityState === 'visible'", 10000)?;
            let placed = menu.eval("const panel = document.querySelector('.menu-layer .popup-menu'); const r = panel.getBoundingClientRect(); return { rows: panel.querySelectorAll('.menu-item').length, top: r.top + window.screenY, bottom: r.bottom, inner: innerHeight };")?;
            let main_top = d.ev("return window.screenY;")?.as_f64().unwrap_or(0.0);
            expect(placed.n("rows") <= 18.0, || format!("View menu has {} rows", placed["rows"]))?;
            expect(placed.n("top") >= main_top + view.n("bottom") - 2.0, || format!("the menu covers the View name: menu top {}, name bottom {}", placed["top"], main_top + view.n("bottom")))?;
            expect(placed.n("bottom") <= placed.n("inner"), || "the menu is cut off by its window".into())?;
            // A submenu (Zoom) opens beside it, still in the menu window.
            let zoom = menu.eval("const b = document.querySelector('.menu-layer .popup-menu .menu-item.has-sub').getBoundingClientRect(); return { x: b.left + 20, y: b.top + b.height / 2 };")?;
            menu.mouse_event("mouseMoved", zoom.n("x"), zoom.n("y"), "none", json!({}))?;
            until(&mut menu, "document.querySelectorAll('.menu-layer .popup-menu').length === 2", 5000)?;
            // An item runs in the main window, and the menu window goes away.
            let rulers = menu.eval("const items = [...document.querySelectorAll('.menu-layer .popup-menu')][0].querySelectorAll('.menu-item'); const item = [...items].find((b) => b.getAttribute('role') === 'menuitemcheckbox'); const r = item.getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 };")?;
            menu.mouse_event("mouseMoved", rulers.n("x"), rulers.n("y"), "none", json!({}))?;
            wait(250);
            menu.click_at(rulers.n("x"), rulers.n("y"))?;
            let main = d.main();
            until(main, &format!("window.__mysvgeditor.settings().showRulers !== {before}"), 5000)?;
            until(&mut menu, "document.visibilityState === 'hidden' || !document.querySelector('.menu-layer .popup-menu')", 5000)?;
            d.errors.append(&mut menu.errors);
            d.ev(&format!("window.__mysvgeditor.updateSettings({{ showRulers: {before} }}); return true;"))?;
            Ok(())
        }},
        // ───────────────────────── the Rust side (export, trace, geometry, SVG text, launch arguments)
        Check { name: "rust: launch arguments — one renderer for all windows, no GPU process of its own, the GPU only when there is one", run: |d| {
            let script = format!("$all = Get-CimInstance Win32_Process; $ids = @({}); do {{ $n = $ids.Count; $ids = @($ids + ($all | Where-Object {{ $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId }} | ForEach-Object {{ $_.ProcessId }})) }} while ($ids.Count -ne $n); ($all | Where-Object {{ $ids -contains $_.ProcessId }} | ForEach-Object {{ if ($_.CommandLine -match '--type=([a-z-]+)') {{ $Matches[1] }} else {{ 'main' }} }}) -join ','", d.pid);
            let out = util::command("powershell").args(["-NoProfile", "-Command", &script]).output()?;
            let tree: Vec<String> = String::from_utf8_lossy(&out.stdout).trim().split(',').map(String::from).collect();
            let renderers = tree.iter().filter(|t| *t == "renderer").count();
            expect(renderers == 1 && !tree.iter().any(|t| t == "gpu-process"), || format!("processes {}", tree.join(" ")))?;
            let options = d.ev("return window.__TAURI_INTERNALS__.invoke('launch_options');")?;
            // The GPU is used when this computer has one (and the option is on); otherwise software.
            expect(options["hardwareAcceleration"] == json!(true) && options["gpu"].is_boolean() && options["gpuInUse"] == options["gpu"], || format!("launch options {options}"))
        }},
        Check { name: "rust: path booleans match the shapes point by point (union, difference, intersection, exclusion)", run: |d| {
            d.ev(HELPERS)?;
            for (op, rule) in [("union", "a || b"), ("difference", "a && !b"), ("intersection", "a && b"), ("exclusion", "a !== b")] {
                let r = d.ev(&cdp::js(
                    r#"const app = window.__mysvgeditor;
                    const doc = await window.__fresh(@1);
                    const A = doc.svg.querySelector('#A'); const B = doc.svg.querySelector('#B');
                    const grid = window.__grid().filter(([x, y]) => !window.__near([A, B], x, y));
                    const want = grid.map(([x, y]) => { const a = window.__inFill(A, x, y); const b = window.__inFill(B, x, y); return @2; });
                    app.select([A, B]);
                    await app.commands['@3'].run();
                    const out = app.selection();
                    let wrong = 0;
                    grid.forEach(([x, y], i) => { if (out.some((p) => window.__inFill(p, x, y)) !== want[i]) wrong += 1; });
                    const d = out[0]?.getAttribute('d') ?? '';
                    return { pieces: out.length, tested: grid.length, wrong, curves: d.includes('C'), nodes: (d.match(/[MLCZ]/g) ?? []).length, fill: out[0]?.getAttribute('fill') };"#,
                    &[&lit(TWO_SHAPES), &rule, &op],
                ))?;
                expect(r.n("pieces") == 1.0 && r.n("tested") > 2000.0 && r.n("wrong") == 0.0, || format!("{op}: {r}"))?;
                expect(r.t("curves") && r.n("nodes") < 40.0 && r.s("fill") == "#e11d48", || format!("{op}: curves stay curves, style of the bottom shape: {r}"))?;
            }
            Ok(())
        }},
        Check { name: "rust: division gives pieces covering the bottom shape without overlap; cut gives open pieces", run: |d| {
            let r = d.ev(&cdp::js(
                r#"const app = window.__mysvgeditor;
                let doc = await window.__fresh(@1);
                const A = doc.svg.querySelector('#A'); const B = doc.svg.querySelector('#B');
                const grid = window.__grid().filter(([x, y]) => !window.__near([A, B], x, y));
                const inA = grid.map(([x, y]) => window.__inFill(A, x, y));
                app.select([A, B]);
                await app.commands.division.run();
                const pieces = app.selection();
                let wrong = 0; let overlap = 0;
                grid.forEach(([x, y], i) => { const n = pieces.filter((p) => window.__inFill(p, x, y)).length; if ((n > 0) !== inA[i]) wrong += 1; if (n > 1) overlap += 1; });
                doc = await window.__fresh(@1);
                app.select([doc.svg.querySelector('#A'), doc.svg.querySelector('#B')]);
                await app.commands.cutPath.run();
                const cut = app.selection();
                return { pieces: pieces.length, tags: pieces.map((p) => p.localName).join(), wrong, overlap, cut: cut.length, open: cut.every((p) => !/Z/i.test(p.getAttribute('d'))) };"#,
                &[&lit(TWO_SHAPES)],
            ))?;
            expect(r.n("pieces") == 2.0 && r.s("tags") == "path,path" && r.n("wrong") == 0.0 && r.n("overlap") == 0.0, || format!("division {r}"))?;
            expect(r.n("cut") == 2.0 && r.t("open"), || format!("cut {r}"))
        }},
        Check { name: "rust: stroke to path covers exactly what the stroke painted (round caps and joins)", run: |d| {
            let r = d.ev(
                r##"const app = window.__mysvgeditor;
                const doc = await window.__fresh('<path id="S" d="M20 100 C60 20 120 20 170 100" fill="none" stroke="#16a34a" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>');
                const S = doc.svg.querySelector('#S');
                const stroked = (x, y, w) => { S.setAttribute('stroke-width', String(w)); const hit = S.isPointInStroke(new DOMPoint(x, y)); S.setAttribute('stroke-width', '12'); return hit; };
                const grid = window.__grid().filter(([x, y]) => stroked(x, y, 13.6) === stroked(x, y, 10.4));
                const want = grid.map(([x, y]) => S.isPointInStroke(new DOMPoint(x, y)));
                app.select([S]);
                await app.commands.strokeToPath.run();
                const outline = app.selection().find((p) => p.getAttribute('fill') === '#16a34a');
                let wrong = 0;
                grid.forEach(([x, y], i) => { if (outline.isPointInFill(new DOMPoint(x, y)) !== want[i]) wrong += 1; });
                return { tested: grid.length, wrong, nodes: outline.getAttribute('d').match(/[MLCZ]/g).length, originalGone: !doc.svg.querySelector('#S') };"##,
            )?;
            expect(r.n("tested") > 2000.0 && r.n("wrong") == 0.0 && r.t("originalGone") && r.n("nodes") < 60.0, || format!("stroke {r}"))
        }},
        Check { name: "rust: simplify keeps the look with fewer nodes; smooth makes curves; flatten makes lines", run: |d| {
            let steps: Vec<String> = (0..60).map(|i| format!("L{} {:.2}", 10 + i * 3, 75.0 + (i as f64 * 0.25).sin() * 30.0)).collect();
            let wobble = format!("<path id=\"P\" d=\"M10 75 {}\" fill=\"none\" stroke=\"#000\"/>", steps.join(" "));
            let r = d.ev(&cdp::js(
                r##"const app = window.__mysvgeditor;
                const nodes = (el) => (el.getAttribute('d').match(/[MLCZ]/g) ?? []).length;
                let doc = await window.__fresh(@1);
                let P = doc.svg.querySelector('#P');
                const L0 = P.getTotalLength(); const samples = Array.from({ length: 51 }, (_, i) => P.getPointAtLength(L0 * i / 50));
                const before = nodes(P);
                app.select([P]); await app.commands.simplify.run(); P = app.selection()[0];
                const L1 = P.getTotalLength(); const pts = Array.from({ length: 400 }, (_, i) => P.getPointAtLength(L1 * i / 399));
                const dev = Math.max(...samples.map((s) => Math.min(...pts.map((q) => Math.hypot(q.x - s.x, q.y - s.y)))));
                const after = nodes(P);
                doc = await window.__fresh('<path id="Q" d="M40 40 L160 40 L160 110 L40 110 Z" fill="#999"/>');
                app.select([doc.svg.querySelector('#Q')]); await app.commands.smooth.run();
                const smooth = app.selection()[0].getAttribute('d');
                doc = await window.__fresh('<circle id="C" cx="100" cy="75" r="50" fill="#999"/>');
                app.select([doc.svg.querySelector('#C')]); await app.commands.flatten.run();
                const flat = app.selection()[0].getAttribute('d');
                return { before, after, dev, smooth: (smooth.match(/C/g) ?? []).length, flatCurves: flat.includes('C'), flatLines: (flat.match(/L/g) ?? []).length };"##,
                &[&lit(&wobble)],
            ))?;
            expect(r.n("after") < r.n("before") / 3.0 && r.n("dev") < 3.0, || format!("simplify {r}"))?;
            expect(r.n("smooth") == 4.0 && !r.t("flatCurves") && r.n("flatLines") > 8.0, || format!("smooth / flatten {r}"))
        }},
        Check { name: "rust: clean up removes comments, unused defs and empty groups, keeps layers, one undo step", run: |d| {
            let r = d.ev(
                r##"const app = window.__mysvgeditor;
                const doc = await window.__fresh('<!-- note --><rect id="R" x="10.123456" y="10" width="50" height="40" fill="url(#gUsed)"/><g id="emptyGroup"></g>');
                const defs = doc.svg.querySelector('defs') ?? doc.svg.insertBefore(document.createElementNS('http://www.w3.org/2000/svg', 'defs'), doc.svg.firstChild);
                defs.insertAdjacentHTML('beforeend', '<linearGradient id="gUsed"><stop offset="0" stop-color="#f00"/></linearGradient><linearGradient id="gUnused"/>');
                app.commit('test');
                await app.commands.cleanup.run();
                const text = new XMLSerializer().serializeToString(app.activeDoc().svg);
                const after = { unusedGone: !text.includes('gUnused'), usedKept: text.includes('gUsed'), commentGone: !text.includes('note'), emptyGone: !text.includes('emptyGroup'), rounded: text.includes('x="10.123"'), layerKept: Boolean(app.activeDoc().svg.querySelector('g')) };
                app.undo();
                return { ...after, undone: new XMLSerializer().serializeToString(app.activeDoc().svg).includes('gUnused') };"##,
            )?;
            expect(r.as_object().is_some_and(|o| o.values().all(|v| v == &json!(true))), || format!("clean up {r}"))
        }},
        Check { name: "rust: export writes every picture format and vector PDF; trace (native) and SVG text (WebAssembly core) work", run: |d| {
            d.ev("await window.__mysvgeditor.openSample('logo'); return true;")?;
            wait(600);
            let out = d.profile.join("export");
            std::fs::create_dir_all(&out)?;
            let magic = [("png", "89504e47"), ("jpeg", "ffd8ff"), ("webp", "52494646"), ("avif", "000000"), ("gif", "47494638"), ("bmp", "424d"), ("tiff", "49492a00"), ("ico", "00000100"), ("pdf", "25504446")];
            for (format, head_hex) in magic {
                let file = out.join(format!("logo.{format}"));
                let path = file.to_string_lossy().replace('\\', "/");
                let r = d.ev(&cdp::js(
                    "const doc = window.__mysvgeditor.activeDoc(); const vb = doc.svg.viewBox.baseVal;
                    const c = doc.svg.cloneNode(true); c.setAttribute('width', 320); c.setAttribute('height', Math.round(320 * vb.height / vb.width));
                    return await window.__TAURI_INTERNALS__.invoke('export_document', { request: { svg: new XMLSerializer().serializeToString(c), format: '@1', quality: 0.9, title: 'logo' }, path: @2 });",
                    &[&format, &lit(&path)],
                ))?;
                let bytes = std::fs::read(&file)?;
                let head: String = bytes.iter().take(4).map(|b| format!("{b:02x}")).collect();
                expect(head.starts_with(head_hex) && r.n("bytes") > 100.0, || format!("{format}: {head} {r}"))?;
                if format == "avif" {
                    expect(bytes.get(4..12) == Some(b"ftypavif"), || "avif brand".into())?;
                }
                if format == "pdf" {
                    let text: String = bytes.iter().map(|&b| b as char).collect();
                    expect(!text.contains("/Subtype /Image"), || "the PDF is vector".into())?;
                }
            }
            let t = d.ev(
                r##"const c = document.createElement('canvas'); c.width = 60; c.height = 40; const x = c.getContext('2d');
                x.fillStyle = '#ff0000'; x.fillRect(0, 0, 60, 40); x.fillStyle = '#0000ff'; x.fillRect(20, 10, 20, 20);
                const r = await window.__TAURI_INTERNALS__.invoke('trace_image', { request: { href: c.toDataURL('image/png'), colors: 2, detail: 160 } });
                // SVG text: the Rust core as WebAssembly in the page.
                const core = window.__mysvgeditor.core;
                const o = core('optimize', { text: '<svg xmlns="http://www.w3.org/2000/svg"><metadata/><g><path d="M0.12345 1L2 3"/></g></svg>', precision: 2, indent: true });
                const p = core('pretty', { text: '<svg><g><rect/></g></svg>' });
                return { fills: r.paths.map((q) => q.fill).join(), size: [r.width, r.height].join(), o: o.text, p };"##,
            )?;
            expect(t.s("fills") == "#ff0000,#0000ff" && t.s("size") == "60,40", || format!("trace {t}"))?;
            expect(t.s("o").contains("d=\"M0.12 1L2 3\"") && !t.s("o").contains("metadata") && t.s("p") == "<svg>\n  <g>\n    <rect/>\n  </g>\n</svg>", || format!("svg text {t}"))
        }},
        Check { name: "rust: the problems panel — repeated ids, broken references, outside pictures, empty groups (Rust) and invisible shapes (page)", run: |d| {
            let r = d.ev(
                r##"const app = window.__mysvgeditor;
                await window.__fresh('<rect id="dup" x="5" y="5" width="20" height="20" fill="url(#missing)"/><rect id="dup" x="40" y="5" width="20" height="20" fill="#000"/><image href="photo.png" x="0" y="0" width="10" height="10"/><g id="emptyG"></g><rect id="ghost" x="70" y="5" width="20" height="20" fill="none" stroke="none"/>');
                const start = Date.now();
                while (Date.now() - start < 5000 && !app.state.problems.some((p) => p.code === 'invisible')) await new Promise((r) => setTimeout(r, 100));
                return app.state.problems.map((p) => ({ code: p.code, where: p.where }));"##,
            )?;
            let list = r.as_array().cloned().unwrap_or_default();
            for code in ["duplicateId", "brokenRef", "externalImages", "emptyGroup", "invisible"] {
                expect(list.iter().any(|p| p["code"] == code), || format!("{code} missing: {r}"))?;
            }
            let dup = list.iter().find(|p| p["code"] == "duplicateId").map(|p| p.s("where")).unwrap_or_default();
            expect(dup == "<rect> #dup" && list.iter().any(|p| p["code"] == "invisible" && p["where"] == "<rect> #ghost"), || format!("elements {r}"))
        }},
        Check { name: "rust: a very large picture is imported scaled to 4096 px (memory), a small one unchanged", run: |d| {
            let big = d.profile.join("big-photo.png").to_string_lossy().replace('\\', "/");
            let small = d.profile.join("small.png").to_string_lossy().replace('\\', "/");
            d.ev(&cdp::js(
                r##"const inv = window.__TAURI_INTERNALS__.invoke;
                const svg = (w, h) => '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><rect width="' + w + '" height="' + h + '" fill="#3b82f6"/><circle cx="' + w / 2 + '" cy="' + h / 2 + '" r="' + h / 3 + '" fill="#f59e0b"/></svg>';
                await inv('export_document', { request: { svg: svg(6000, 3000), format: 'png' }, path: @1 });
                await inv('export_document', { request: { svg: svg(300, 200), format: 'png' }, path: @2 });
                return true;"##,
                &[&lit(&big), &lit(&small)],
            ))?;
            let r = d.ev(&cdp::js(
                "const app = window.__mysvgeditor;
                await window.__fresh('');
                const sizeOf = (href) => new Promise((res) => { const i = new Image(); i.onload = () => res([i.naturalWidth, i.naturalHeight].join()); i.src = href; });
                await app.importFile({ path: @1 });
                const bigEl = app.selection()[0];
                await app.importFile({ path: @2 });
                const smallEl = app.selection()[0];
                const href = (el) => el.getAttribute('href') ?? el.getAttribute('xlink:href');
                const log = app.state.log.slice(-3).map((l) => l.text);
                return { big: await sizeOf(href(bigEl)), small: await sizeOf(href(smallEl)), logged: log.some((l) => /6000/.test(l) && /4096/.test(l)), log };",
                &[&lit(&big), &lit(&small)],
            ))?;
            expect(r.s("big") == "4096,2048" && r.s("small") == "300,200", || format!("sizes {r}"))?;
            expect(r.t("logged"), || format!("the scaling is logged {}", r["log"]))
        }},
        Check { name: "rust: no JavaScript library is loaded from npm (no paper.js; CodeMirror comes from vendor/)", run: |d| {
            let r = d.ev("return { paper: performance.getEntriesByType('resource').filter((e) => /paper/i.test(e.name)).map((e) => e.name), global: typeof window.paper, npm: performance.getEntriesByType('resource').filter((e) => /node_modules|@vite|@fs/.test(e.name)).map((e) => e.name) };")?;
            expect(r["paper"] == json!([]) && r.s("global") == "undefined" && r["npm"] == json!([]), || format!("libraries {r}"))
        }},
        Check { name: "desktop: no errors in any window", run: |d| {
            let mut all = d.errors.clone();
            if let Some(m) = d.main.as_ref() {
                all.extend(m.errors.iter().cloned());
            }
            expect(all.is_empty(), || all.iter().take(3).cloned().collect::<Vec<_>>().join(" | "))
        }},
    ]
}

struct App(Child, PathBuf);

impl Drop for App {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
        std::thread::sleep(Duration::from_millis(1500));
        let _ = std::fs::remove_dir_all(&self.1);
    }
}

pub(super) fn run(report: Report, options: &Options) -> Result<()> {
    if !cfg!(windows) {
        report(TestResult { skipped: Some("Windows only".into()), ..TestResult::pass("desktop", "the desktop checks", 0.0) });
        return Ok(());
    }
    // The app as it is now: built (incrementally) unless MYSVGEDITOR_E2E_EXE names one to test.
    let given = std::env::var_os("MYSVGEDITOR_E2E_EXE").map(PathBuf::from);
    let exe = given.clone().unwrap_or_else(|| root().join("src-tauri").join("target").join("release").join(format!("{NAME}.exe")));
    if given.is_none() {
        spin("building the desktop app (cargo tauri build --no-bundle)…");
        let start = Instant::now();
        let out = util::command("cargo").args(["tauri", "build", "--no-bundle"]).current_dir(root()).stdout(Stdio::piped()).stderr(Stdio::piped()).output()?;
        if !out.status.success() {
            let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
            report(TestResult::fail("build", "the desktop app builds (cargo tauri build)", start.elapsed().as_secs_f64() * 1000.0, &super::tail(&text, 12)));
            return Ok(());
        }
    }
    if !exe.exists() {
        report(TestResult::fail("build", "the desktop app exists", 0.0, &format!("no desktop build at {}", exe.display())));
        return Ok(());
    }
    spin("Desktop: starting the app…");
    let port = util::free_port(9700 + (std::process::id() % 150) as u16)?;
    let profile = util::temp_dir("mysvgeditor-desktop")?;
    let child = util::command(&exe.to_string_lossy())
        .env("WEBVIEW2_USER_DATA_FOLDER", &profile)
        .env("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", format!("--remote-debugging-port={port}"))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let pid = child.id();
    let _app = App(child, profile.clone());
    let mut d = Desktop { port, profile, pid, used: HashSet::new(), main: None, errors: Vec::new() };
    run_checks(&mut d, checks(), options.filter.as_deref(), report, "Desktop", |_, _| {});
    Ok(())
}
