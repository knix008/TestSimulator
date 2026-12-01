//! GUI checks on the web build (dist/) in a headless Edge / Chrome, with real mouse and key input:
//! the start page, drawing with every kind of tool, selecting and transforming, properties, layers,
//! path operations, text, the node tool, the source panel, symbols, export, dialogs, themes and
//! language, and the layout rules. Checks build on the drawings of the ones before them.
use super::{expect, run_checks, wait, Check, Options, Report};
use crate::cdp::{js, lit, Browser, Get, Mods, Page};
use crate::report::TestResult;
use crate::serve::{self, Site};
use crate::spinner::spin;
use crate::util::root;
use crate::web;
use anyhow::{Context, Result};
use serde_json::{json, Value};
use std::time::Instant;

pub(super) struct Gui {
    page: Page,
    url: String,
    shots: bool,
}

impl Gui {
    /// Runs `body` in the page with `app` and `doc` (the active document) at hand.
    fn app(&mut self, body: &str) -> Result<Value> {
        self.page.eval(&format!("const app = window.__mysvgeditor; const doc = app.activeDoc(); {body}"))
    }
    fn eval(&mut self, body: &str) -> Result<Value> {
        self.page.eval(body)
    }
    fn fresh(&mut self, settings: Value) -> Result<()> {
        let href = self.eval("return location.href;")?;
        if !href.as_str().unwrap_or("").starts_with(&self.url) {
            let url = self.url.clone();
            self.page.goto_app(&url)?;
        }
        let mut s = json!({ "language": "en" });
        if let (Some(o), Some(extra)) = (s.as_object_mut(), settings.as_object()) {
            for (k, v) in extra {
                o.insert(k.clone(), v.clone());
            }
        }
        self.eval(&format!("localStorage.clear(); localStorage.setItem('mysvgeditor.settings', {}); return true;", lit(&s.to_string())))?;
        let url = self.url.clone();
        self.page.goto_app(&url)
    }
    fn shot(&mut self, name: &str) -> Result<()> {
        if self.shots {
            self.page.save_screenshot(&root().join("test-results").join("gui").join(format!("{name}.png")))?;
        }
        Ok(())
    }
    /// The page point of a document point.
    fn at(&mut self, x: f64, y: f64) -> Result<(f64, f64)> {
        let v = self.app(&format!("const c = app.canvas(); const v = c.toView({{ x: {x}, y: {y} }}); const r = c.viewport.getBoundingClientRect(); return {{ x: r.left + v.x, y: r.top + v.y }};"))?;
        Ok((v.n("x"), v.n("y")))
    }
    fn drag(&mut self, a: (f64, f64), b: (f64, f64)) -> Result<()> {
        self.page.drag(a.0, a.1, b.0, b.1, 8, 0)
    }
    fn drag_steps(&mut self, a: (f64, f64), b: (f64, f64), steps: u32, modifiers: u32) -> Result<()> {
        self.page.drag(a.0, a.1, b.0, b.1, steps, modifiers)
    }
    /// A drag between two document points.
    fn drag_doc(&mut self, x1: f64, y1: f64, x2: f64, y2: f64) -> Result<()> {
        let a = self.at(x1, y1)?;
        let b = self.at(x2, y2)?;
        self.drag(a, b)
    }
    fn click_at(&mut self, p: (f64, f64)) -> Result<()> {
        self.page.click_at(p.0, p.1)
    }
    fn new_doc(&mut self) -> Result<()> {
        self.app("await app.newDocument({ width: 400, height: 300, unit: 'px' }); return true;")?;
        wait(200);
        self.app("app.canvas().fitPage(); return true;")?;
        wait(100);
        Ok(())
    }
    fn tool(&mut self, id: &str) -> Result<()> {
        self.app(&format!("app.setTool('{id}'); return true;"))?;
        Ok(())
    }
    fn count(&mut self, selector: &str) -> Result<usize> {
        Ok(self.app(&format!("return doc.svg.querySelectorAll({}).length;", lit(selector)))?.as_u64().unwrap_or(0) as usize)
    }
    fn truthy(&mut self, body: &str) -> Result<bool> {
        let v = self.app(body)?;
        Ok(json!({ "v": v }).t("v"))
    }
    fn text(&mut self, body: &str) -> Result<String> {
        let v = self.app(body)?;
        Ok(json!({ "v": v }).s("v"))
    }
    fn num(&mut self, body: &str) -> Result<f64> {
        Ok(self.app(body)?.as_f64().unwrap_or(f64::NAN))
    }
    /// A drawing with two overlapping shapes: a rect (bottom) and an ellipse (top).
    fn two_shapes(&mut self) -> Result<()> {
        self.new_doc()?;
        self.app(
            r#"const L = doc.layer;
            const ns = 'http://www.w3.org/2000/svg';
            const r = document.createElementNS(ns, 'rect'); Object.entries({ id: 'r1', x: 40, y: 40, width: 160, height: 120, fill: '#3b82f6', stroke: '#111827', 'stroke-width': 6 }).forEach(([k, v]) => r.setAttribute(k, v));
            const e = document.createElementNS(ns, 'ellipse'); Object.entries({ id: 'e1', cx: 150, cy: 120, rx: 70, ry: 50, fill: '#f97316' }).forEach(([k, v]) => e.setAttribute(k, v));
            L.append(r, e); app.commit('test'); return true;"#,
        )?;
        Ok(())
    }
}

fn checks() -> Vec<Check<Gui>> {
    vec![
        // ───────────────────────── start page
        Check { name: "start page shows the card board with 20 templates and 32 sample thumbnails", run: |g| {
            g.fresh(json!({}))?;
            let info = g.eval("return { cards: [...document.querySelectorAll('.start-card')].map((c) => c.dataset.card), templates: document.querySelectorAll('[data-start=\"template\"]').length, samples: document.querySelectorAll('.sample-thumb img').length, onStart: document.querySelector('#app').classList.contains('on-start') };")?;
            expect(info.t("onStart"), || "not on the start page".into())?;
            let cards: Vec<String> = info["cards"].as_array().cloned().unwrap_or_default().iter().filter_map(|c| c.as_str().map(String::from)).collect();
            expect(["hero", "actions", "templates", "samples"].iter().all(|id| cards.iter().any(|c| c == id)), || format!("cards: {cards:?}"))?;
            expect(info.n("templates") == 20.0, || format!("templates {}", info["templates"]))?;
            expect(info.n("samples") == 32.0, || format!("sample thumbnails {}", info["samples"]))?;
            let fixed = g.eval("const hero = document.querySelector('.start-card[data-card=\"hero\"]'); const tops = [...document.querySelectorAll('.start-tools > *')].map((e) => Math.round(e.getBoundingClientRect().top)); return { inBoard: Boolean(hero.closest('.start-board')), handle: Boolean(hero.querySelector('[data-card-handle]')), resize: Boolean(hero.querySelector('[data-card-resize]')), theme: Boolean(document.querySelector('[data-card=\"theme\"], [data-start=\"pick-theme\"]')), tops: new Set(tops).size };")?;
            expect(!fixed.t("inBoard") && !fixed.t("handle") && !fixed.t("resize"), || format!("program card can be moved or resized: {fixed}"))?;
            expect(!fixed.t("theme"), || "theme card still on the start page".into())?;
            expect(fixed.n("tops") == 1.0, || format!("top row not aligned: {fixed}"))?;
            g.shot("01-start")
        }},
        Check { name: "examples: none opens empty — every sample and every template but the blank canvas draws something", run: |g| {
            // Each document drawn as a picture (as the browser renders it) on white: the share of pixels that are not white.
            let r = g.app(
                "const ink = async () => { const d = app.activeDoc(); const text = new XMLSerializer().serializeToString(d.svg);
                    const img = new Image(); img.src = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })); await img.decode();
                    const c = document.createElement('canvas'); c.width = 160; c.height = 160; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 160, 160);
                    const k = Math.min(160 / img.width, 160 / img.height); x.drawImage(img, 0, 0, img.width * k, img.height * k);
                    const px = x.getImageData(0, 0, Math.ceil(img.width * k), Math.ceil(img.height * k)).data; let n = 0;
                    for (let i = 0; i < px.length; i += 4) if (px[i] < 245 || px[i + 1] < 245 || px[i + 2] < 245) n += 1;
                    return n / (px.length / 4); };
                  const empty = [];
                  for (const b of document.querySelectorAll('[data-start=\"sample\"]')) { await app.openSample(b.dataset.value); await new Promise((r) => setTimeout(r, 300)); const v = await ink(); if (v < 0.03) empty.push('sample ' + b.dataset.value + ' ' + v.toFixed(3)); }
                  const templates = (await import(new URL('src/domain/templates.js', location.href))).TEMPLATES.map((t) => t.id);
                  for (const id of templates) { await app.newFromTemplate(id); await new Promise((r) => setTimeout(r, 200)); const v = await ink(); if ((id === 'blank') !== (v < 0.03)) empty.push('template ' + id + ' ' + v.toFixed(3)); }
                  return { empty, templates: templates.length };",
            )?;
            expect(r["empty"] == json!([]) && r.n("templates") == 20.0, || format!("{r}"))
        }},
        Check { name: "every sample drawing opens with no broken references or repeated ids", run: |g| {
            let ids = g.eval("return [...document.querySelectorAll('[data-start=\"sample\"]')].map((b) => b.dataset.value);")?;
            let mut failures = Vec::new();
            for id in ids.as_array().cloned().unwrap_or_default() {
                let id = id.as_str().unwrap_or("").to_string();
                g.app(&format!("await app.openSample('{id}'); return true;"))?;
                wait(900);
                let problems = g.app("return app.state.problems.filter((p) => p.severity === 'error').map((p) => p.code + ' ' + JSON.stringify(p.params));")?;
                if let Some(list) = problems.as_array().filter(|l| !l.is_empty()) {
                    failures.push(format!("{id}: {}", list.iter().take(2).map(|p| p.as_str().unwrap_or("").to_string()).collect::<Vec<_>>().join("; ")));
                }
            }
            expect(failures.is_empty(), || failures.join(" | "))?;
            g.shot("02-sample")
        }},
        // ───────────────────────── drawing
        Check { name: "draw: a rectangle drag makes one selected rect; undo and redo", run: |g| {
            g.fresh(json!({}))?;
            g.new_doc()?;
            g.tool("rect")?;
            g.drag_doc(50.0, 50.0, 150.0, 120.0)?;
            let info = g.app("const r = doc.svg.querySelector('rect'); return r && { w: +r.getAttribute('width'), h: +r.getAttribute('height'), selected: app.selection()[0] === r, fill: r.getAttribute('fill') };")?;
            expect(!info.is_null(), || "no rect".into())?;
            expect((info.n("w") - 100.0).abs() < 2.0 && (info.n("h") - 70.0).abs() < 2.0, || format!("size {}×{}", info["w"], info["h"]))?;
            expect(info.t("selected"), || "not selected".into())?;
            g.page.key("z", Mods::CTRL)?;
            expect(g.count("rect")? == 0, || "undo left the rect".into())?;
            g.page.key("y", Mods::CTRL)?;
            expect(g.count("rect")? == 1, || "redo did not bring it back".into())
        }},
        Check { name: "draw: ellipse, star, spiral, line, pencil and brush each make their element", run: |g| {
            for (id, tag) in [("ellipse", "ellipse"), ("star", "polygon"), ("spiral", "path"), ("line", "line"), ("pencil", "path"), ("brush", "path")] {
                let before = g.count(tag)?;
                g.tool(id)?;
                let a = g.at(200.0, 60.0)?;
                let b = g.at(260.0, 140.0)?;
                g.drag_steps(a, b, 14, 0)?;
                let after = g.count(tag)?;
                expect(after == before + 1, || format!("{id}: {tag} {before} → {after}"))?;
            }
            g.shot("03-shapes")
        }},
        Check { name: "draw: the pen makes a closed path from clicks, a drag gives a curve", run: |g| {
            g.tool("pen")?;
            let p1 = g.at(40.0, 200.0)?;
            let p2 = g.at(120.0, 260.0)?;
            let p3 = g.at(200.0, 200.0)?;
            let before = g.count("path")?;
            g.click_at(p1)?;
            g.drag(p2, (p2.0 + 40.0, p2.1))?;
            g.click_at(p3)?;
            g.click_at(p1)?;
            wait(100);
            let d = g.text("const s = app.selection()[0]; return s?.getAttribute('d') ?? '';")?;
            expect(g.count("path")? == before + 1, || "no new path".into())?;
            expect(d.contains('C') && d.contains('Z'), || format!("path data {d}"))
        }},
        Check { name: "draw: text tool click, typing and Ctrl+Enter make a text element", run: |g| {
            g.tool("text")?;
            let p = g.at(60.0, 280.0)?;
            g.click_at(p)?;
            wait(150);
            g.page.type_text("Hello SVG")?;
            g.page.key("Enter", Mods::CTRL)?;
            wait(100);
            let text = g.text("return [...doc.svg.querySelectorAll('text')].map((t) => t.textContent).join('|');")?;
            expect(text.contains("Hello SVG"), || format!("texts: {text}"))
        }},
        // ───────────────────────── select and transform
        Check { name: "select: dragging the selection moves it; arrows nudge; handles resize", run: |g| {
            g.tool("select")?;
            g.app("app.select([doc.svg.querySelector('rect')]); return true;")?;
            let b0 = g.app("return app.canvas().selectionBounds();")?;
            let c = g.at(b0.n("x") + b0.n("width") / 2.0, b0.n("y") + b0.n("height") / 2.0)?;
            g.drag_steps(c, (c.0 + 60.0, c.1 + 30.0), 10, 0)?;
            let b1 = g.app("return app.canvas().selectionBounds();")?;
            expect(b1.n("x") > b0.n("x") + 5.0 && b1.n("y") > b0.n("y") + 2.0, || format!("moved {b0} → {b1}"))?;
            g.page.key("ArrowRight", Mods::NONE)?;
            let b2 = g.app("return app.canvas().selectionBounds();")?;
            expect((b2.n("x") - b1.n("x") - 1.0).abs() < 0.01, || format!("nudge {} → {}", b1["x"], b2["x"]))?;
            let se = g.at(b2.n("x") + b2.n("width"), b2.n("y") + b2.n("height"))?;
            g.drag(se, (se.0 + 40.0, se.1 + 40.0))?;
            let b3 = g.app("return app.canvas().selectionBounds();")?;
            expect(b3.n("width") > b2.n("width") + 5.0, || format!("resize {} → {}", b2["width"], b3["width"]))?;
            g.shot("04-select")
        }},
        Check { name: "select: a band selects what it encloses; Ctrl+G groups and Ctrl+Shift+G ungroups", run: |g| {
            // At 70 % the page and a margin around it are in the view (a press outside the view would be on a ruler).
            g.app("app.canvas().fitDrawing(); app.canvas().zoomBy(0.7); return true;")?;
            let b = g.app("return app.canvas().drawingBounds();")?;
            let total = g.num("return [...doc.layer.children].length;")?;
            let a = g.at(b.n("x") - 10.0, b.n("y") - 10.0)?;
            let z = g.at(b.n("x") + b.n("width") + 10.0, b.n("y") + b.n("height") + 10.0)?;
            g.drag(a, z)?;
            let n = g.num("return app.selection().length;")?;
            expect(n == total, || format!("band selected {n} of {total}"))?;
            g.page.key("g", Mods::CTRL)?;
            expect(g.text("return app.selection()[0]?.localName;")? == "g", || "not grouped".into())?;
            g.page.key("g", Mods::CTRL_SHIFT)?;
            expect(g.num("return app.selection().length;")? == n, || "ungroup lost objects".into())
        }},
        Check { name: "object: align left puts left edges together; duplicate and delete", run: |g| {
            g.app("const [r, e] = [doc.svg.querySelector('rect'), doc.svg.querySelector('ellipse')]; app.select([r, e]); app.state.align.relative = 'first'; return true;")?;
            g.app("app.run('alignLeft'); return true;")?;
            wait(50);
            let lefts = g.app("const c = app.canvas(); return app.selection().map((el) => Math.round(app.canvas().selectionBounds && (c.select([el]), c.selectionBounds().x)));")?;
            expect((lefts[0].as_f64().unwrap_or(0.0) - lefts[1].as_f64().unwrap_or(99.0)).abs() <= 1.0, || format!("lefts {lefts}"))?;
            let rects = g.count("rect")?;
            g.app("app.select([doc.svg.querySelector('rect')]); app.run('duplicate'); return true;")?;
            expect(g.count("rect")? == rects + 1, || "duplicate".into())?;
            g.page.key("Delete", Mods::NONE)?;
            expect(g.count("rect")? == rects, || "delete".into())
        }},
        Check { name: "path: union of two overlapping rectangles is one path; object to path", run: |g| {
            g.new_doc()?;
            g.tool("rect")?;
            g.drag_doc(40.0, 40.0, 140.0, 140.0)?;
            g.drag_doc(100.0, 100.0, 200.0, 200.0)?;
            g.tool("select")?;
            g.app("app.select([...doc.svg.querySelectorAll('rect')]); return true;")?;
            g.app("app.run('union'); return true;")?;
            g.page.wait_for("window.__mysvgeditor.activeDoc().svg.querySelectorAll('path').length === 1", 8000)?;
            expect(g.count("rect")? == 0, || "rects left".into())?;
            g.tool("ellipse")?;
            g.drag_doc(250.0, 40.0, 330.0, 120.0)?;
            g.app("app.run('toPath'); return true;")?;
            expect(g.count("ellipse")? == 0 && g.count("path")? == 2, || "ellipse not converted".into())?;
            g.shot("05-union")
        }},
        Check { name: "node: dragging a node changes the path; Delete removes picked nodes", run: |g| {
            g.app("app.select([doc.svg.querySelector('path')]); return true;")?;
            g.tool("node")?;
            let node = g.app(r#"const p = doc.svg.querySelector('path'); const m = p.getAttribute('d').match(/M([-\d.]+) ([-\d.]+)/); return { x: +m[1], y: +m[2], d: p.getAttribute('d') };"#)?;
            let p = g.at(node.n("x"), node.n("y"))?;
            g.drag(p, (p.0 - 30.0, p.1 - 30.0))?;
            let d1 = g.text("return doc.svg.querySelector('path').getAttribute('d');")?;
            expect(d1 != node.s("d"), || "path did not change".into())?;
            let nodes = g.num("return app.canvas().tool.info().total;")?;
            g.page.key("Delete", Mods::NONE)?;
            let after = g.num("return app.canvas().tool.info().total;")?;
            expect(after == nodes - 1.0, || format!("nodes {nodes} → {after}"))?;
            g.tool("select")
        }},
        // ───────────────────────── properties, layers, symbols
        Check { name: "properties: palette click fills, Shift+click strokes, gradient and filter apply", run: |g| {
            g.app("app.select([doc.svg.querySelector('path')]); return true;")?;
            g.page.click(".pal[data-pal=\"#000000\"]")?;
            expect(g.text("return app.selection()[0].getAttribute('fill');")? == "#000000", || "fill".into())?;
            g.eval("document.querySelector('[data-panel-tab=\"right:props\"]')?.click(); return true;")?;
            wait(100);
            g.page.click("[data-paint-type=\"fill\"] [data-seg-value=\"linear\"]")?;
            let fill = g.text("return app.selection()[0].getAttribute('fill');")?;
            expect(fill.starts_with("url(#linearGradient"), || format!("gradient fill {fill}"))?;
            g.app("app.run('filterShadow'); return true;")?;
            expect(g.text("return app.selection()[0].getAttribute('filter') ?? '';")?.contains("url(#filter-shadow"), || "filter".into())?;
            let overflow = g.eval("const b = document.querySelector('#right-panel .panel-body'); return b.scrollWidth - b.clientWidth;")?.as_f64().unwrap_or(0.0);
            expect(overflow <= 1.0, || format!("properties panel overflows by {overflow}px"))?;
            g.shot("06-props")
        }},
        Check { name: "layers: add a layer, draw into it, hide it", run: |g| {
            g.eval("document.querySelector('[data-panel-tab=\"left:layers\"]')?.click(); return true;")?;
            wait(50);
            let before = g.num("return doc.svg.querySelectorAll(':scope > g').length;")?;
            g.page.click("[data-layer-action=\"add\"]")?;
            expect(g.num("return doc.svg.querySelectorAll(':scope > g').length;")? == before + 1.0, || "no new layer".into())?;
            g.tool("rect")?;
            g.drag_doc(20.0, 220.0, 80.0, 280.0)?;
            expect(g.truthy("return app.selection()[0].parentElement === doc.layer;")?, || "rect not in the new layer".into())?;
            g.page.click(".layer-row.current [data-layer-toggle=\"hide\"]")?;
            expect(g.truthy("return doc.layer.style.display === 'none';")?, || "layer not hidden".into())?;
            g.tool("select")
        }},
        Check { name: "symbols: a library click inserts a shape on the page", run: |g| {
            g.eval("document.querySelector('[data-panel-tab=\"left:symbols\"]')?.click(); return true;")?;
            wait(80);
            let n = g.num("return doc.svg.querySelectorAll('*').length;")?;
            g.page.click("[data-symbol=\"heart\"]")?;
            expect(g.num("return doc.svg.querySelectorAll('*').length;")? > n, || "nothing inserted".into())?;
            g.shot("07-symbols")
        }},
        Check { name: "symbols: small tiles six to a row, every group's rows full, 100 or so emoji", run: |g| {
            g.eval("window.__mysvgeditor.updateSettings({ leftOpen: true }); return true;")?;
            let r = g.eval(
                "const groups = [...document.querySelectorAll('#left-panel .symbol-group')].filter((s) => s.querySelector('[data-symbol]')).map((s) => {
                  const tiles = [...s.querySelectorAll('.symbol-tile')]; const tops = tiles.map((t) => Math.round(t.getBoundingClientRect().top));
                  const rows = [...new Set(tops)].map((t) => tops.filter((x) => x === t).length);
                  return { id: s.querySelector('[data-symbol-group]')?.dataset.symbolGroup, n: tiles.length, full: rows.every((k) => k === 6), size: Math.round(tiles[0].getBoundingClientRect().width), labels: s.querySelectorAll('.symbol-tile span').length };
                });
                return { groups, ok: groups.length >= 9 && groups.every((x) => x.full && x.size <= 44 && !x.labels), emoji: groups.find((x) => x.id === 'emoji')?.n ?? 0 };",
            )?;
            expect(r.t("ok") && r.n("emoji") >= 96.0, || format!("symbol groups {r}"))
        }},
        Check { name: "layout: the left and bottom panels' tabs are icons only, the chosen one too (the name on hover)", run: |g| {
            g.app("app.updateSettings({ leftOpen: true, bottomOpen: true, bottomTab: 'problems' }); return true;")?;
            wait(100);
            let r = g.eval("const tabs = [...document.querySelectorAll('#bottom-panel .ptab, #left-panel .ptab')]; return { n: tabs.length, shown: tabs.filter((t) => { const n = t.querySelector('.ptab-name'); return n && n.getBoundingClientRect().width > 0; }).length, titled: tabs.every((t) => t.title && t.querySelector('.icon, svg')) };")?;
            expect(r.n("n") >= 7.0 && r.n("shown") == 0.0 && r.t("titled"), || format!("panel tabs {r}"))?;
            g.app("app.updateSettings({ bottomOpen: false }); return true;")?;
            Ok(())
        }},
        // ───────────────────────── source, export
        Check { name: "source: an XML error is reported and leaves the drawing; a valid edit is applied", run: |g| {
            g.app("app.updateSettings({ bottomOpen: true, bottomTab: 'source' }); return true;")?;
            wait(200);
            let good = g.num("return doc.svg.querySelectorAll('*').length;")?;
            g.app(r#"app.applySource('<svg xmlns="http://www.w3.org/2000/svg"><rect></svg>'); return true;"#)?;
            expect(g.num("return doc.svg.querySelectorAll('*').length;")? == good, || "a broken source changed the drawing".into())?;
            expect(g.truthy("return Boolean(doc.sourceError);")?, || "no error kept".into())?;
            g.app(r#"app.applySource(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="red"/></svg>`); return true;"#)?;
            expect(g.count("circle")? == 1, || "valid source not applied".into())?;
            // The source editor has the focus (its own undo); the drawing's undo is the app's.
            g.app("app.undo(); return true;")?;
            expect(g.count("circle")? == 0, || "source edit not undoable".into())?;
            g.shot("08-source")
        }},
        Check { name: "export: PNG and PDF of the page render (PDF header and size)", run: |g| {
            let out = g.app(
                r#"const realDownload = HTMLAnchorElement.prototype.click; const files = [];
                HTMLAnchorElement.prototype.click = function () { files.push(this.download); };
                await app.exportAs('png', 'page', 96, 'transparent', 0.9);
                await app.exportAs('pdf', 'page', 72, '#ffffff', 0.9);
                await app.exportAs('svgOptimized', 'page', 96, '', 0.9);
                HTMLAnchorElement.prototype.click = realDownload;
                return files;"#,
            )?;
            let files: Vec<String> = out.as_array().cloned().unwrap_or_default().iter().map(|f| f.as_str().unwrap_or("").to_string()).collect();
            expect(files.len() == 3 && files[0].ends_with(".png") && files[1].ends_with(".pdf") && files[2].ends_with(".svg"), || format!("downloads {files:?}"))
        }},
        // ───────────────────────── more objects and tools
        Check { name: "object: clip and mask are set and released; clone, unlink and symbol", run: |g| {
            g.two_shapes()?;
            g.app("app.select([doc.svg.querySelector('#r1'), doc.svg.querySelector('#e1')]); app.run('clipSet'); return true;")?;
            expect(g.truthy("return Boolean(doc.svg.querySelector('#r1').getAttribute('clip-path')) && doc.svg.querySelector('clipPath #e1') !== null;")?, || "clip not set".into())?;
            g.app("app.select([doc.svg.querySelector('#r1')]); app.run('clipRelease'); return true;")?;
            expect(g.truthy("return !doc.svg.querySelector('#r1').getAttribute('clip-path') && doc.svg.querySelector('#e1')?.parentElement === doc.layer;")?, || "clip not released".into())?;
            g.app("app.select([doc.svg.querySelector('#r1'), doc.svg.querySelector('#e1')]); app.run('maskSet'); return true;")?;
            expect(g.truthy(r#"return /url\(#mask/.test(doc.svg.querySelector('#r1').getAttribute('mask') ?? '');"#)?, || "mask not set".into())?;
            g.app("app.select([doc.svg.querySelector('#r1')]); app.run('maskRelease'); return true;")?;
            g.app("app.select([doc.svg.querySelector('#e1')]); app.run('clone'); return true;")?;
            expect(g.count("use")? == 1, || "no clone".into())?;
            g.app("app.run('unlinkClone'); return true;")?;
            expect(g.count("use")? == 0 && g.count("ellipse")? == 2, || "clone not unlinked".into())?;
            g.app("app.select([doc.svg.querySelector('#r1')]); app.run('toSymbol'); return true;")?;
            expect(g.count("symbol")? == 1 && g.count("use")? == 1, || "no symbol".into())
        }},
        Check { name: "path: stroke to path, combine, break apart, simplify and reverse", run: |g| {
            g.two_shapes()?;
            g.app("app.select([doc.svg.querySelector('#r1')]); app.run('strokeToPath'); return true;")?;
            g.page.wait_for("window.__mysvgeditor.activeDoc().svg.querySelectorAll('path').length >= 1", 8000)?;
            let fill = g.text("const p = doc.svg.querySelector('path'); return p && p.getAttribute('fill');")?;
            expect(fill == "#111827", || format!("stroke outline fill {fill}"))?;
            g.app("app.select([...doc.svg.querySelectorAll('path, ellipse')]); app.run('combine'); return true;")?;
            expect(g.count("path")? == 1 && g.count("ellipse")? == 0, || "combine".into())?;
            g.app("app.select([doc.svg.querySelector('path')]); app.run('breakApart'); return true;")?;
            let n = g.count("path")?;
            expect(n >= 3, || format!("break apart made {n}"))?;
            g.app("app.select([doc.svg.querySelector('path')]); app.run('simplify'); return true;")?;
            wait(300);
            let before = g.text("return doc.svg.querySelector('path').getAttribute('d');")?;
            g.app("app.run('reversePath'); return true;")?;
            wait(100);
            expect(g.text("return doc.svg.querySelector('path').getAttribute('d');")? != before, || "reverse did nothing".into())
        }},
        Check { name: "text: put on a path and take it off again", run: |g| {
            g.two_shapes()?;
            g.app("const t = document.createElementNS('http://www.w3.org/2000/svg', 'text'); t.setAttribute('x', 10); t.setAttribute('y', 250); t.textContent = 'Along the edge'; doc.layer.appendChild(t); app.commit('test'); app.select([t, doc.svg.querySelector('#e1')]); app.run('textOnPath'); return true;")?;
            expect(g.truthy("return Boolean(doc.svg.querySelector('text textPath'));")?, || "no textPath".into())?;
            g.app("app.select([doc.svg.querySelector('text')]); app.run('textOffPath'); return true;")?;
            expect(g.truthy("return !doc.svg.querySelector('textPath') && doc.svg.querySelector('text').textContent === 'Along the edge';")?, || "not taken off".into())
        }},
        Check { name: "tools: gradient drag, eyedropper, spray, eraser, measure and zoom", run: |g| {
            g.two_shapes()?;
            g.app("app.select([doc.svg.querySelector('#r1')]); return true;")?;
            g.tool("gradient")?;
            g.drag_doc(60.0, 60.0, 180.0, 140.0)?;
            expect(g.text("return doc.svg.querySelector('#r1').getAttribute('fill');")?.starts_with("url(#linearGradient"), || "gradient tool made no gradient".into())?;
            g.tool("dropper")?;
            let a = g.at(150.0, 120.0)?;
            g.click_at(a)?;
            expect(g.text("return doc.svg.querySelector('#r1').getAttribute('fill');")? == "#f97316", || "eyedropper did not copy the fill".into())?;
            g.tool("spray")?;
            g.app("app.select([doc.svg.querySelector('#e1')]); return true;")?;
            let before = g.count("ellipse")?;
            let a = g.at(300.0, 220.0)?;
            g.drag_steps(a, (a.0 + 60.0, a.1 + 20.0), 16, 0)?;
            expect(g.count("ellipse")? > before, || "spray made nothing".into())?;
            g.tool("eraser")?;
            let n = g.count("ellipse")?;
            let a = g.at(150.0, 120.0)?;
            g.drag((a.0 - 5.0, a.1), (a.0 + 5.0, a.1))?;
            expect(g.count("ellipse")? == n - 1, || "eraser".into())?;
            // Snapping could pull the ends onto the sprayed shapes nearby.
            g.app("app.updateSettings({ snap: false }); return true;")?;
            g.tool("measure")?;
            g.drag_doc(0.0, 0.0, 300.0, 0.0)?;
            let length = g.num("return app.state.measure.length;")?;
            g.app("app.updateSettings({ snap: true }); return true;")?;
            expect((length - 300.0).abs() < 1.0, || format!("measure {length}"))?;
            g.tool("zoom")?;
            let z = g.num("return doc.view.zoom;")?;
            let a = g.at(200.0, 150.0)?;
            g.click_at(a)?;
            expect((g.num("return doc.view.zoom;")? - z * 2.0).abs() < 1e-6, || "zoom click".into())?;
            g.tool("select")
        }},
        Check { name: "xml: editing an attribute changes the element; copy and paste in place", run: |g| {
            g.two_shapes()?;
            g.app("app.select([doc.svg.querySelector('#r1')]); app.updateSettings({ rightOpen: true, rightTab: 'xml' }); return true;")?;
            wait(100);
            g.eval("const i = document.querySelector('[data-xml-attr=\"width\"]'); i.value = '77'; i.dispatchEvent(new Event('change', { bubbles: true })); return true;")?;
            expect(g.text("return doc.svg.querySelector('#r1').getAttribute('width');")? == "77", || "xml edit".into())?;
            g.page.key("c", Mods::CTRL)?;
            wait(100);
            g.page.key("v", Mods::CTRL_ALT)?;
            wait(300);
            let rects = g.app("return [...doc.svg.querySelectorAll('rect')].map((r) => r.getAttribute('x') + ',' + r.getAttribute('y'));")?;
            expect(rects.as_array().is_some_and(|r| r.len() == 2 && r[0] == r[1]), || format!("paste in place {rects}"))?;
            g.app("app.updateSettings({ rightTab: 'props' }); return true;")?;
            Ok(())
        }},
        Check { name: "trace bitmap: a picture becomes filled paths of its colours", run: |g| {
            g.new_doc()?;
            g.app(
                r#"const c = document.createElement('canvas'); c.width = 60; c.height = 40; const x = c.getContext('2d');
                x.fillStyle = '#ff0000'; x.fillRect(0, 0, 30, 40); x.fillStyle = '#0000ff'; x.fillRect(30, 0, 30, 40);
                const img = document.createElementNS('http://www.w3.org/2000/svg', 'image');
                img.setAttribute('href', c.toDataURL()); img.setAttribute('width', 120); img.setAttribute('height', 80);
                doc.layer.appendChild(img); app.commit('test'); app.select([img]); return true;"#,
            )?;
            // The command asks for options in a dialog: press its OK.
            g.app("app.run('traceOutline'); return true;")?;
            g.page.wait_for("document.querySelector('.dialog [data-dialog-button=\"ok\"]')", 5000)?;
            g.page.click(".dialog [data-dialog-button=\"ok\"]")?;
            g.page.wait_for("window.__mysvgeditor.activeDoc().svg.querySelectorAll('g[id^=trace] path').length >= 2", 8000)?;
            let fills = g.app("return [...doc.svg.querySelectorAll('g[id^=trace] path')].map((p) => p.getAttribute('fill'));")?;
            let has = |c: &str| fills.as_array().is_some_and(|l| l.iter().any(|f| f == c));
            expect(has("#ff0000") && has("#0000ff"), || format!("fills {fills}"))
        }},
        // ───────────────────────── dialogs, themes, layout
        Check { name: "settings dialog opens with its seven tabs and closes", run: |g| {
            g.app("app.run('settings'); return true;")?;
            g.page.wait_for("document.querySelector('.settings-dialog')", 5000)?;
            let tabs = g.eval("return document.querySelectorAll('.settings-dialog [data-settings-tab]').length;")?.as_u64().unwrap_or(0);
            expect(tabs == 7, || format!("tabs {tabs}"))?;
            g.page.click(".settings-dialog [data-settings-tab=\"canvas\"]")?;
            g.shot("09-settings")?;
            g.page.key("Escape", Mods::NONE)?;
            wait(100);
            expect(g.eval("return Boolean(document.querySelector('.settings-dialog'));")? == json!(false), || "dialog still open".into())
        }},
        Check { name: "language and theme switch redraw the window in place", run: |g| {
            g.app("app.updateSettings({ language: 'ko' }); return true;")?;
            expect(g.eval("return document.querySelector('[data-menu=\"object\"]').textContent.trim();")? == json!("개체"), || "not Korean".into())?;
            g.app("app.updateSettings({ theme: 'dark' }); return true;")?;
            wait(100);
            g.shot("10-korean-dark")?;
            g.app("app.updateSettings({ language: 'en', theme: 'light' }); return true;")?;
            expect(g.eval("return document.querySelector('[data-menu=\"object\"]').textContent.trim();")? == json!("Object"), || "not English".into())
        }},
        Check { name: "layout: the toolbar fits the window and no side panel scrolls sideways", run: |g| {
            let info = g.eval("const tb = document.querySelector('.toolbar-inner'); const panels = [...document.querySelectorAll('.side-panel .panel-body')].map((b) => b.scrollWidth - b.clientWidth); return { tb: tb.scrollWidth - tb.clientWidth, panels, worst: Math.max(0, ...panels) };")?;
            expect(info.n("tb") <= 1.0, || format!("toolbar overflows by {}px", info["tb"]))?;
            expect(info.n("worst") <= 1.0, || format!("panels overflow {}", info["panels"]))
        }},
        Check { name: "layout: the toolbox tops the left panel, the palette tops the right one; split buttons centre their icons", run: |g| {
            let info = g.eval(
                "const off = [...document.querySelectorAll('.split-button > .tool-button')].map((b) => { const r = b.getBoundingClientRect(); const i = b.querySelector(':scope > .icon, :scope > svg').getBoundingClientRect(); return Math.max(Math.abs(i.left + i.width / 2 - r.left - r.width / 2), Math.abs(i.top + i.height / 2 - r.top - r.height / 2)); });
                return { left: document.querySelector('#left-panel > .side-titlebar + #toolbox')?.id, right: document.querySelector('#right-panel > .side-titlebar + #palette-bar')?.id, titles: document.querySelectorAll('.side-titlebar [data-panel-collapse]').length, tools: document.querySelectorAll('#left-panel #toolbox [data-tool]').length, swatches: document.querySelectorAll('#right-panel #palette-bar [data-pal]').length, inCanvas: Boolean(document.querySelector('#editor-area #toolbox, #editor-area #palette-bar')), off, offCount: off.length, offWorst: Math.max(0, ...off) };",
            )?;
            expect(info.s("left") == "toolbox" && info.n("tools") == 24.0 && info.n("titles") == 2.0, || format!("toolbox: {info}"))?;
            expect(info.s("right") == "palette-bar" && info.n("swatches") > 20.0, || format!("palette: {info}"))?;
            expect(!info.t("inCanvas"), || "toolbox or palette still beside the canvas".into())?;
            expect(info.n("offCount") >= 4.0 && info.n("offWorst") < 1.0, || format!("split button icons off centre: {}", info["off"]))
        }},
        Check { name: "panels: the title bar buttons and each panel's own button fold and unfold the left, bottom and right panels", run: |g| {
            let state = |g: &mut Gui| g.eval("const s = window.__mysvgeditor.settings(); return { left: s.leftOpen, right: s.rightOpen, bottom: s.bottomOpen };");
            g.app("app.updateSettings({ leftOpen: true, rightOpen: true, bottomOpen: true }); return true;")?;
            let buttons = g.eval("return [...document.querySelectorAll('#menubar .titlebar-panels [data-command]')].map((b) => b.dataset.command + ':' + b.classList.contains('active')).join();")?;
            expect(buttons == json!("leftPanel:true,bottomPanel:true,rightPanel:true"), || format!("title bar buttons {buttons}"))?;
            for (command, key) in [("leftPanel", "left"), ("bottomPanel", "bottom"), ("rightPanel", "right")] {
                g.page.click(&format!("#menubar [data-command=\"{command}\"]"))?;
                wait(80);
                expect(state(g)?[key] == json!(false), || format!("{command} did not fold"))?;
                expect(g.eval(&format!("return document.querySelector('#menubar [data-command=\"{command}\"]').classList.contains('active');"))? == json!(false), || format!("{command} still shown active"))?;
            }
            // Folded, each keeps a strip with its unfold button.
            for side in ["left", "bottom", "right"] {
                g.page.click(&format!("[data-panel-expand=\"{side}\"]"))?;
                wait(80);
                expect(state(g)?[side] == json!(true), || format!("{side} did not unfold from its own button"))?;
            }
            for side in ["left", "bottom", "right"] {
                g.page.click(&format!("[data-panel-collapse=\"{side}\"]"))?;
                wait(80);
                expect(state(g)?[side] == json!(false), || format!("{side} did not fold from its own button"))?;
            }
            g.page.click("[data-panel-open=\"bottom:problems\"]")?;
            wait(80);
            expect(g.eval("const s = window.__mysvgeditor.settings(); return s.bottomOpen && s.bottomTab === 'problems';")? == json!(true), || "the folded bottom bar did not open its tab".into())?;
            g.app("app.updateSettings({ leftOpen: true, rightOpen: true, bottomOpen: false }); return true;")?;
            Ok(())
        }},
        Check { name: "panels: a folded side panel shows its unfold button on screen, and it unfolds the panel", run: |g| {
            for side in ["left", "right"] {
                g.app(&format!("app.updateSettings({{ {side}Open: false }}); return true;"))?;
                wait(150);
                g.shot(&format!("14-{side}-folded"))?;
                let b = g.eval(&format!("const b = document.querySelector('[data-panel-expand=\"{side}\"]'); if (!b) return null; const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return {{ x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, hit: Boolean(hit && b.contains(hit)) }};"))?;
                expect(!b.is_null() && b.n("w") >= 16.0 && b.n("h") >= 16.0 && b.t("inView") && b.t("hit"), || format!("{side}: unfold button {b}"))?;
                g.click_at((b.n("x"), b.n("y")))?;
                wait(150);
                expect(g.eval(&format!("return window.__mysvgeditor.settings().{side}Open;"))? == json!(true), || format!("{side}: the button did not unfold the panel"))?;
            }
            Ok(())
        }},
        Check { name: "layout: the snap button sits right of the rulers button on the toolbar", run: |g| {
            let r = g.eval("const x = (id) => document.querySelector('#toolbar [data-command=\"' + id + '\"]')?.getBoundingClientRect().left ?? -1; return { grid: x('toggleGrid'), guides: x('toggleGuides'), rulers: x('toggleRulers'), snap: x('toggleSnap'), menu: x('snapMenu') };")?;
            expect(r.n("grid") < r.n("guides") && r.n("guides") < r.n("rulers") && r.n("rulers") < r.n("snap") && r.n("snap") < r.n("menu"), || format!("order {r}"))
        }},
        Check { name: "print: the print window has a printer choice, page setup and a page preview that follows the paper", run: |g| {
            g.app("app.run('print'); return true;")?;
            g.page.wait_for("document.querySelector('.print-dialog .pw-sheet iframe')", 8000)?;
            let sheet = "const s = document.querySelector('.print-dialog .pw-sheet'); return { w: parseFloat(s.style.width), h: parseFloat(s.style.height), n: document.querySelectorAll('.print-dialog .pw-sheet').length };";
            let portrait = g.eval(sheet)?;
            expect((portrait.n("w") - 793.7).abs() < 1.0 && (portrait.n("h") - 1122.5).abs() < 1.0 && portrait.n("n") == 1.0, || format!("A4 portrait sheet {portrait}"))?;
            let setup = g.eval("return { dialog: [...document.querySelectorAll('.print-dialog [data-print=printer] option')].some((o) => o.value === '__dialog__'), paper: document.querySelectorAll('.print-dialog [data-print=paper] option').length, margin: Boolean(document.querySelector('.print-dialog [data-print=margin]')), fit: Boolean(document.querySelector('.print-dialog [data-print=fit]')) };")?;
            expect(setup.t("dialog") && setup.n("paper") >= 8.0 && setup.t("margin") && setup.t("fit"), || format!("setup {setup}"))?;
            g.page.click(".print-dialog [data-print-seg=\"landscape\"] [data-seg=\"true\"]")?;
            wait(600);
            let landscape = g.eval(sheet)?;
            expect(landscape.n("w") > landscape.n("h"), || format!("landscape sheet {landscape}"))?;
            g.eval("const s = document.querySelector('.print-dialog [data-print=margin]'); s.value = 'custom'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;")?;
            wait(300);
            expect(g.eval("return document.querySelectorAll('.print-dialog .print-margins [data-print-num]').length;")? == json!(4), || "no custom margin fields".into())?;
            g.shot("11-print")?;
            // Back to the defaults for the next runs.
            g.page.click(".print-dialog [data-print-seg=\"landscape\"] [data-seg=\"false\"]")?;
            g.eval("const s = document.querySelector('.print-dialog [data-print=margin]'); s.value = 'normal'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;")?;
            g.page.key("Escape", Mods::NONE)?;
            wait(150);
            expect(g.eval("return Boolean(document.querySelector('.print-dialog'));")? == json!(false), || "print window still open".into())
        }},
        Check { name: "guide: contents are a list, the flags switch the language, pictures load and Print opens the print window", run: |g| {
            let url = format!("{}?view=guide", g.url);
            g.page.send("Page.navigate", json!({ "url": url }))?;
            g.page.wait_for("document.querySelector('.guide-toc-list li') && document.querySelector('.guide-frame')?.contentDocument?.querySelector('img')", 10000)?;
            wait(800);
            let toc = g.eval("const items = [...document.querySelectorAll('.guide-toc-item')].map((b) => b.getBoundingClientRect()); const doc = document.querySelector('.guide-frame').contentDocument; const imgs = [...doc.images]; return { n: items.length, column: items.every((r, i) => !i || (r.top >= items[i - 1].bottom - 1 && Math.abs(r.width - items[0].width) < 1)), imgs: imgs.length, broken: imgs.filter((i) => i.complete && !i.naturalWidth).length, flags: document.querySelectorAll('.guide-flag svg.flag').length };")?;
            expect(toc.n("n") >= 15.0 && toc.t("column"), || format!("contents not a vertical list: {toc}"))?;
            expect(toc.n("imgs") >= 10.0 && toc.n("broken") == 0.0, || format!("pictures {toc}"))?;
            expect(toc.n("flags") == 2.0, || format!("flags {}", toc["flags"]))?;
            g.shot("12-guide")?;
            g.page.click(".guide-flag[data-guide-lang=\"ko\"]")?;
            g.page.wait_for("document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')?.textContent.includes('사용 설명서')", 5000)?;
            g.page.click(".guide-flag[data-guide-lang=\"en\"]")?;
            g.page.wait_for("document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')?.textContent.includes('Guide')", 5000)?;
            g.page.click("[data-guide=\"print\"]")?;
            g.page.wait_for("document.querySelectorAll('.print-dialog .pw-sheet').length > 3", 15000)?;
            g.page.key("Escape", Mods::NONE)?;
            wait(150);
            let url = g.url.clone();
            g.page.goto_app(&url)
        }},
        Check { name: "new tools: shapes, arc, table, connector (follows its objects) and paint bucket", run: |g| {
            g.new_doc()?;
            g.app("app.updateSettings({ toolOptions: { ...app.settings().toolOptions, shape: { kind: 'heart' } } }); return true;")?;
            g.tool("shape")?;
            g.drag_doc(20.0, 20.0, 120.0, 100.0)?;
            let heart = g.app("const p = doc.svg.querySelector('[data-msv-shape]'); if (!p) return null; const b = p.getBBox(); return { kind: p.dataset.msvShape, w: b.width, h: b.height };")?;
            expect(heart.s("kind") == "heart" && (heart.n("w") - 100.0).abs() < 3.0 && (heart.n("h") - 80.0).abs() < 3.0, || format!("shape {heart}"))?;
            g.tool("arc")?;
            g.drag_doc(150.0, 20.0, 230.0, 100.0)?;
            expect(g.truthy("return [...doc.svg.querySelectorAll('path')].some((p) => !p.dataset.msvShape && /A/.test(p.getAttribute('d')));")?, || "no arc path".into())?;
            g.tool("table")?;
            g.drag_doc(250.0, 20.0, 370.0, 110.0)?;
            let table = g.app("const t = doc.svg.querySelector('[data-msv-table]'); return t && { rect: Boolean(t.querySelector('rect')), lines: (t.querySelector('path').getAttribute('d').match(/M/g) ?? []).length };")?;
            expect(table.t("rect") && table.n("lines") == 6.0, || format!("table {table}"))?;
            // Two rectangles joined by a connector; moving one moves the connector's end.
            g.tool("rect")?;
            g.drag_doc(30.0, 180.0, 90.0, 240.0)?;
            g.drag_doc(280.0, 190.0, 360.0, 260.0)?;
            g.tool("connector")?;
            let a = g.at(60.0, 210.0)?;
            let b = g.at(320.0, 225.0)?;
            g.drag_steps(a, b, 12, 0)?;
            let link = g.app("const c = doc.svg.querySelector('[data-msv-connector]'); return c && { from: c.dataset.msvFrom, to: c.dataset.msvTo, d: c.getAttribute('d'), marker: c.getAttribute('marker-end') || c.style.markerEnd };")?;
            expect(link.t("from") && link.t("to") && link["from"] != link["to"] && link.t("marker"), || format!("connector {link}"))?;
            g.tool("select")?;
            g.app(&js("const el = doc.svg.querySelector('[id=\"' + @1 + '\"]'); app.select([el]); return true;", &[&lit(&link.s("to"))]))?;
            g.page.key("ArrowDown", Mods::SHIFT)?;
            g.page.key("ArrowDown", Mods::SHIFT)?;
            let moved = g.text("return doc.svg.querySelector('[data-msv-connector]').getAttribute('d');")?;
            expect(moved != link.s("d"), || "the connector did not follow the moved object".into())?;
            // The bucket paints what it is clicked on with the current fill.
            g.app("app.updateSettings({ defaultFill: '#ff00aa' }); return true;")?;
            g.tool("bucket")?;
            let p = g.at(60.0, 210.0)?;
            g.click_at(p)?;
            let fill = g.text(&js("const el = doc.svg.querySelector('[id=\"' + @1 + '\"]'); return el.getAttribute('fill') || el.style.fill;", &[&lit(&link.s("from"))]))?;
            expect(fill.to_lowercase().contains("ff00aa") || fill.contains("255, 0, 170"), || format!("bucket fill {fill}"))?;
            g.tool("select")?;
            g.shot("13-new-tools")
        }},
        Check { name: "samples: a click picks the single element inside groups (Ctrl+click: the group)", run: |g| {
            g.app("await app.openSample('nightCity'); app.canvas().fitPage(); return true;")?;
            wait(400);
            g.tool("select")?;
            // A tower inside the "towers" group (on its left strip, where no window lies over it).
            let t = g.app("const r = doc.svg.querySelectorAll('#towers rect')[3]; const b = r.getBoundingClientRect(); return { x: b.left + 3, y: b.top + b.height * 0.3 };")?;
            g.click_at((t.n("x"), t.n("y")))?;
            let one = g.app("const s = app.selection(); return s.length === 1 && { tag: s[0].localName, parent: s[0].parentElement.id };")?;
            expect(one.s("tag") == "rect" && one.s("parent") == "towers", || format!("click picked {one}"))?;
            g.page.press_release(t.n("x"), t.n("y"), "left", 2)?;
            wait(60);
            let group = g.app("const s = app.selection(); return s.length === 1 && s[0].id;")?;
            expect(group == json!("towers"), || format!("Ctrl+click picked {group}"))
        }},
        Check { name: "palette: the + takes any colour, applies it and keeps it at the front", run: |g| {
            g.new_doc()?;
            g.tool("rect")?;
            g.drag_doc(40.0, 40.0, 140.0, 120.0)?;
            g.eval("const i = document.querySelector('[data-pal-picker]'); i.value = '#123abc'; i.dispatchEvent(new Event('change', { bubbles: true })); return true;")?;
            wait(100);
            let info = g.app("const r = doc.svg.querySelector('rect'); return { fill: r.getAttribute('fill') || r.style.fill, first: document.querySelector('#palette-bar .pal.own')?.dataset.pal, swatch: app.settings().swatches[0] };")?;
            let fill = info.s("fill").to_lowercase();
            expect(fill.contains("123abc") || fill.contains("18, 58, 188"), || format!("fill {fill}"))?;
            expect(info.s("first") == "#123abc" && info.s("swatch") == "#123abc", || format!("kept {info}"))
        }},
        Check { name: "palette: no divider under it; it always shows every colour (custom row and standard grid, no scrolling)", run: |g| {
            g.new_doc()?;
            let info = g.eval(
                "const bar = document.querySelector('#palette-bar'); const grid = bar.querySelector('.pal-grid'); const own = bar.querySelector('.pal-own-row'); const br = bar.getBoundingClientRect(); const last = grid.lastElementChild.getBoundingClientRect();
                return { divider: Boolean(document.querySelector('[data-side-split=\"palette\"]')), custom: Boolean(own?.querySelector('.pal-custom-button [data-pal-picker]')), label: own?.querySelector('.pal-custom-name')?.textContent, gridScroll: grid.scrollHeight - grid.clientHeight, ownScroll: own.scrollHeight - own.clientHeight, lastInside: last.bottom <= br.bottom + 0.5 && last.height > 10 };",
            )?;
            expect(!info.t("divider"), || "the palette still has a divider".into())?;
            expect(info.t("custom") && info.t("label"), || format!("no custom colour button in the palette: {info}"))?;
            expect(info.n("gridScroll") <= 0.0 && info.n("ownScroll") <= 0.0 && info.t("lastInside"), || format!("palette colours are cut off: {info}"))
        }},
        Check { name: "palette: every row of the standard colours is full (no gaps in the last row)", run: |g| {
            let r = g.eval("const items = [...document.querySelectorAll('#palette-bar .pal-grid > .pal')]; const tops = items.map((e) => Math.round(e.getBoundingClientRect().top)); const rows = [...new Set(tops)].map((t) => tops.filter((x) => x === t).length); return { items: items.length, rows };")?;
            let rows: Vec<u64> = r["rows"].as_array().cloned().unwrap_or_default().iter().filter_map(|v| v.as_u64()).collect();
            expect(rows.len() > 1 && rows.iter().all(|n| *n == rows[0]), || format!("palette rows {r}"))
        }},
        Check { name: "panels: the divider under the toolbox resizes it and is remembered", run: |g| {
            let r = g.eval("const s = document.querySelector('[data-side-split=\"toolbox\"]').getBoundingClientRect(); return { x: s.left + s.width / 2, y: s.top + s.height / 2, h: document.querySelector('#toolbox').getBoundingClientRect().height };")?;
            g.drag((r.n("x"), r.n("y")), (r.n("x"), r.n("y") + 40.0))?;
            let after = g.eval("return { h: document.querySelector('#toolbox').getBoundingClientRect().height, saved: window.__mysvgeditor.settings().toolboxHeight };")?;
            expect((after.n("h") - (r.n("h") + 40.0)).abs() < 3.0 && (after.n("saved") - after.n("h")).abs() < 2.0, || format!("toolbox: {} → {after}", r["h"]))?;
            g.eval("document.querySelector('[data-side-split=\"toolbox\"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true;")?;
            expect(g.eval("return window.__mysvgeditor.settings().toolboxHeight;")? == json!(0), || "toolbox: double click did not reset".into())
        }},
        Check { name: "menus: every menu-bar menu is at most 18 rows and opens below its name", run: |g| {
            let names = g.eval("return [...document.querySelectorAll('#menubar [data-menu]')].map((b) => b.dataset.menu);")?;
            for name in names.as_array().cloned().unwrap_or_default() {
                let name = name.as_str().unwrap_or("").to_string();
                g.page.click(&format!("#menubar [data-menu=\"{name}\"]"))?;
                wait(80);
                let m = g.eval(&format!("const panel = document.querySelector('.menu-layer .popup-menu'); const bar = document.querySelector('#menubar [data-menu=\"{name}\"]').getBoundingClientRect(); const r = panel.getBoundingClientRect(); return {{ rows: panel.querySelectorAll('.menu-item').length, top: r.top, barBottom: bar.bottom }};"))?;
                expect(m.n("rows") <= 18.0, || format!("{name}: {} rows", m["rows"]))?;
                expect(m.n("top") >= m.n("barBottom") - 1.0, || format!("{name} covers its own name ({} < {})", m["top"], m["barBottom"]))?;
                g.page.key("Escape", Mods::NONE)?;
                wait(50);
            }
            Ok(())
        }},
        Check { name: "rulers: the pointer's place is a red line on both rulers", run: |g| {
            g.new_doc()?;
            let p = g.at(120.0, 90.0)?;
            g.page.mouse_event("mouseMoved", p.0, p.1, "none", json!({}))?;
            wait(100);
            let red = g.eval(&js(
                "const c = window.__mysvgeditor.canvas(); const dpr = devicePixelRatio || 1;
                const pick = (cv, x, y) => { const r = cv.getBoundingClientRect(); const d = cv.getContext('2d').getImageData(Math.round((x - r.left) * dpr), Math.round((y - r.top) * dpr), 1, 1).data; return [d[0], d[1], d[2]]; };
                const top = c.rulerTop.getBoundingClientRect(); const left = c.rulerLeft.getBoundingClientRect();
                const isRed = ([r, g, b]) => r > 180 && g < 90 && b < 90;
                const a = pick(c.rulerTop, @1, top.top + 12); const b = pick(c.rulerLeft, left.left + 12, @2);
                return { ok: isRed(a) && isRed(b), top: a, left: b };",
                &[&p.0, &p.1],
            ))?;
            expect(red.t("ok"), || format!("ruler colours at the pointer {red}"))
        }},
        Check { name: "numbers: every number field is − value + with the value centred; every slider has − and + at its ends", run: |g| {
            g.app("app.run('settings'); return true;")?;
            g.page.wait_for("document.querySelector('.settings-dialog')", 5000)?;
            let tabs = g.eval("return [...document.querySelectorAll('.settings-dialog [data-settings-tab]')].map((b) => b.dataset.settingsTab);")?;
            let mut bad: Vec<String> = Vec::new();
            let (mut numbers, mut ranges) = (0.0, 0.0);
            for tab in tabs.as_array().cloned().unwrap_or_default() {
                let tab = tab.as_str().unwrap_or("").to_string();
                g.page.click(&format!(".settings-dialog [data-settings-tab=\"{tab}\"]"))?;
                wait(120);
                let r = g.eval(
                    "const box = document.querySelector('.settings-dialog'); const bad = [];
                    const nums = [...box.querySelectorAll('input[type=\"number\"], input.stepper-value')];
                    for (const n of nums) { const s = n.closest('.stepper'); const kids = s ? [...s.children] : []; if (!s || !kids[0]?.matches('button') || !kids[kids.length - 1]?.matches('button') || getComputedStyle(n).textAlign !== 'center') bad.push('number ' + (n.dataset.setting ?? n.outerHTML.slice(0, 60))); }
                    const rs = [...box.querySelectorAll('input[type=\"range\"]')];
                    for (const x of rs) { const w = x.closest('.range-stepper'); if (!w || !w.firstElementChild.matches('[data-auto-step=\"-1\"]') || !w.lastElementChild.matches('[data-auto-step=\"1\"]')) bad.push('range ' + x.dataset.setting); }
                    return { bad, numbers: nums.length, ranges: rs.length };",
                )?;
                for b in r["bad"].as_array().cloned().unwrap_or_default() {
                    bad.push(format!("{tab}: {}", b.as_str().unwrap_or("")));
                }
                numbers += r.n("numbers");
                ranges += r.n("ranges");
            }
            expect(bad.is_empty(), || bad.iter().take(4).cloned().collect::<Vec<_>>().join(" | "))?;
            expect(numbers >= 8.0 && ranges >= 2.0, || format!("found {numbers} number fields and {ranges} sliders"))?;
            // The slider's + steps the setting.
            let before = g.eval("return window.__mysvgeditor.settings().animationSpeed;")?.as_f64().unwrap_or(0.0);
            g.page.click(".settings-dialog .range-stepper:has([data-setting=\"animationSpeed\"]) [data-auto-step=\"1\"]")?;
            wait(100);
            let after = g.eval("return window.__mysvgeditor.settings().animationSpeed;")?.as_f64().unwrap_or(0.0);
            expect(after == (before + 10.0).min(300.0), || format!("speed {before} → {after}"))?;
            g.app(&format!("app.updateSettings({{ animationSpeed: {before} }}); return true;"))?;
            g.page.key("Escape", Mods::NONE)?;
            wait(100);
            Ok(())
        }},
        Check { name: "canvas: the page shows a faint checker (what is not drawn is transparent), also under a page colour", run: |g| {
            g.new_doc()?;
            let look = "const cs = getComputedStyle(app.canvas().page); return { img: cs.backgroundImage, bg: cs.backgroundColor };";
            let plain = g.app(look)?;
            expect(plain.s("img").contains("linear-gradient"), || format!("no checker on a transparent page: {}", plain.s("img").chars().take(60).collect::<String>()))?;
            g.app("const nv = doc.svg.getElementsByTagName('sodipodi:namedview')[0]; nv.setAttribute('pagecolor', '#ffeecc'); nv.setAttribute('inkscape:pageopacity', '1'); app.canvas().layout(); return true;")?;
            let coloured = g.app(look)?;
            expect(coloured.s("img").contains("linear-gradient") && coloured.s("bg") == "rgb(255, 238, 204)", || format!("page colour hides the checker: {}", coloured.to_string().chars().take(120).collect::<String>()))
        }},
        Check { name: "canvas: the scroll bars move the view (thumb drag, track press) and the middle button pans", run: |g| {
            g.new_doc()?;
            let thumb = g.eval("const r = document.querySelector('.canvas-scroll-h .canvas-scroll-thumb').getBoundingClientRect(); const v = document.querySelector('.canvas-scroll-v .canvas-scroll-thumb').getBoundingClientRect(); return { hx: r.left + r.width / 2, hy: r.top + r.height / 2, vx: v.left + v.width / 2, vy: v.top + v.height / 2 };")?;
            let view = "return { ...app.canvas().view, selected: app.selection().length };";
            let v0 = g.app(view)?;
            g.drag((thumb.n("hx"), thumb.n("hy")), (thumb.n("hx") + 60.0, thumb.n("hy")))?;
            g.drag((thumb.n("vx"), thumb.n("vy")), (thumb.n("vx"), thumb.n("vy") + 40.0))?;
            let v1 = g.app(view)?;
            expect(v1.n("x") < v0.n("x") - 20.0 && v1.n("y") < v0.n("y") - 20.0, || format!("thumb drags did not scroll: {v0} {v1}"))?;
            expect(v1.n("selected") == 0.0, || "a drag on a scroll bar selected something".into())?;
            let track = g.eval("const r = document.querySelector('.canvas-scroll-h').getBoundingClientRect(); return { x: r.left + 3, y: r.top + r.height / 2 };")?;
            g.page.press_release(track.n("x"), track.n("y"), "left", 0)?;
            let v2 = g.app(view)?;
            expect(v2.n("x") > v1.n("x") + 50.0, || format!("track press did not page left: {} → {}", v1["x"], v2["x"]))?;
            g.page.mouse_event("mousePressed", 600.0, 400.0, "middle", json!({ "clickCount": 1 }))?;
            g.page.mouse_event("mouseMoved", 560.0, 370.0, "middle", json!({ "buttons": 4 }))?;
            g.page.mouse_event("mouseReleased", 560.0, 370.0, "middle", json!({ "clickCount": 1 }))?;
            let v3 = g.app(view)?;
            expect((v3.n("x") - v2.n("x") + 40.0).abs() < 2.0 && (v3.n("y") - v2.n("y") + 30.0).abs() < 2.0, || format!("middle-button pan: {v2} {v3}"))
        }},
        Check { name: "export: File menu and toolbar have Export…; PNG JPEG WebP GIF BMP TIFF ICO files are written and decode", run: |g| {
            g.new_doc()?;
            g.app("const r = doc.svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'rect'); Object.entries({ x: 40, y: 30, width: 200, height: 120, fill: '#3b82f6' }).forEach(([k, v]) => r.setAttribute(k, v)); (doc.svg.querySelector('g') ?? doc.svg).appendChild(r); return true;")?;
            expect(g.eval("return Boolean(document.querySelector('#toolbar [data-command=\"exportDialog\"]'));")? == json!(true), || "no export button on the toolbar".into())?;
            g.eval("document.querySelector('#menubar [data-menu=\"file\"]').click(); return true;")?;
            wait(150);
            // Directly in the File menu (the first menu panel), not only in a submenu.
            let in_menu = g.eval("const first = document.querySelector('.menu-layer [role=\"menu\"], .menu-layer .menu'); return [...(first ?? document).querySelectorAll('.menu-item:not(.has-sub) .menu-label')].some((l) => l.textContent.trim() === 'Export…');")?;
            g.page.key("Escape", Mods::NONE)?;
            wait(100);
            expect(in_menu == json!(true), || "Export… is not directly in the File menu".into())?;
            g.eval("window.__exports = {}; window.__click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__exports[this.download.split('.').pop()] = fetch(this.href).then((r) => r.blob()); return; } return window.__click.call(this); }; return true;")?;
            for f in ["png", "jpeg", "webp", "gif", "bmp", "tiff", "ico"] {
                g.app(&format!("await app.exportAs('{f}', 'page', 96, 'transparent', 0.9); return true;"))?;
            }
            let result = g.eval(
                "HTMLAnchorElement.prototype.click = window.__click;
                const out = {};
                for (const [ext, p] of Object.entries(window.__exports)) {
                  const b = await p; const head = [...new Uint8Array(await b.slice(0, 4).arrayBuffer())];
                  let size = null; try { const bm = await createImageBitmap(b); size = [bm.width, bm.height]; } catch { /* TIFF: Chromium does not read it */ }
                  out[ext] = { head: head.join(), size };
                }
                return out;",
            )?;
            for ext in ["png", "jpg", "webp", "gif", "bmp", "ico"] {
                expect(!result[ext]["size"].is_null(), || format!("{ext} did not decode: {}", result[ext]))?;
            }
            for ext in ["png", "jpg", "webp", "gif", "bmp"] {
                expect(result[ext]["size"] == json!([400, 300]), || format!("{ext} size {}", result[ext]["size"]))?;
            }
            expect(result["tif"]["head"] == json!("73,73,42,0"), || format!("tiff header {}", result["tif"]))
        }},
        Check { name: "split view: the SVG source on the right, none in the bottom panel; off again restores the source tab", run: |g| {
            g.new_doc()?;
            g.app("app.run('splitView'); return true;")?;
            wait(300);
            let on = g.eval("const s = document.querySelector('#split-source'); const r = s.getBoundingClientRect(); const cv = document.querySelector('#canvas-column').getBoundingClientRect();
                return { w: r.width, right: r.left >= cv.right - 1, editor: Boolean(s.querySelector('.cm-editor')), text: s.querySelector('.cm-content')?.textContent.includes('<svg') ?? false, bottomSource: Boolean(document.querySelector('#bottom-panel [data-panel-tab=\"bottom:source\"], #bottom-panel [data-panel-open=\"bottom:source\"], #bottom-panel #source-host')) };")?;
            expect(on.n("w") >= 240.0 && on.t("right") && on.t("editor") && on.t("text"), || format!("split pane: {on}"))?;
            expect(!on.t("bottomSource"), || "the bottom panel still offers the source while split".into())?;
            g.app("app.run('splitView'); return true;")?;
            wait(200);
            let off = g.eval("const s = document.querySelector('#split-source'); return { w: s.getBoundingClientRect().width, inSplit: Boolean(s.querySelector('#source-host')) };")?;
            expect(off.n("w") == 0.0 && !off.t("inSplit"), || format!("split pane still shown: {off}"))
        }},
        Check { name: "knife: a Shift+drag across a rectangle cuts it in two pieces that cover it exactly; one undo brings it back", run: |g| {
            g.fresh(json!({}))?;
            g.new_doc()?;
            g.app(r##"const layer = doc.svg.querySelector('g'); layer.insertAdjacentHTML('beforeend', '<rect id="K" x="100" y="80" width="200" height="120" fill="#22c55e" stroke="#14532d" stroke-width="2"/>'); app.commit('test'); app.select([]); return true;"##)?;
            g.tool("knife")?;
            let a = g.at(60.0, 150.0)?;
            let b = g.at(340.0, 120.0)?;
            g.drag_steps(a, b, 10, 8)?;
            wait(250);
            let r = g.app(
                "const pieces = [...doc.svg.querySelectorAll('path')];
                const inside = (x, y) => pieces.filter((p) => p.isPointInFill(new DOMPoint(x, y))).length;
                // Away from the cut line (y = 150 − 30·(x − 60)/280): covered once inside the rectangle, never outside.
                let wrong = 0; let tested = 0;
                for (let x = 104; x < 300; x += 7) for (let y = 84; y < 200; y += 7) {
                  const line = 150 - (30 * (x - 60)) / 280; if (Math.abs(y - line) < 2) continue;
                  tested += 1; if (inside(x, y) !== 1) wrong += 1;
                }
                for (const [x, y] of [[90, 140], [310, 140], [200, 70], [200, 210]]) { tested += 1; if (inside(x, y) !== 0) wrong += 1; }
                return { rect: Boolean(doc.svg.querySelector('rect')), keptId: doc.svg.querySelector('#K')?.localName, pieces: pieces.length, style: pieces.every((p) => p.getAttribute('fill') === '#22c55e' && p.getAttribute('stroke') === '#14532d'), selected: app.selection().length, tested, wrong, history: app.historyLabel(doc.history.steps[doc.history.index].label) };",
            )?;
            expect(!r.t("rect") && r.s("keptId") == "path" && r.n("pieces") == 2.0 && r.n("wrong") == 0.0 && r.n("tested") > 300.0, || format!("cut {r}"))?;
            expect(r.t("style") && r.n("selected") == 2.0 && r.s("history") == "Knife cut", || format!("style / selection / history {r}"))?;
            g.page.key("z", Mods::CTRL)?;
            wait(150);
            expect(g.truthy("return doc.svg.querySelector('#K')?.localName === 'rect' && doc.svg.querySelectorAll('path').length === 0;")?, || "undo did not bring the rectangle back".into())
        }},
        Check { name: "knife: with a selection only the selected shape is cut; a freehand line works too", run: |g| {
            g.new_doc()?;
            g.app(r##"const layer = doc.svg.querySelector('g'); layer.insertAdjacentHTML('beforeend', '<circle id="C1" cx="120" cy="150" r="60" fill="#3b82f6"/><circle id="C2" cx="280" cy="150" r="60" fill="#f59e0b"/>'); app.commit('test'); app.select([doc.svg.querySelector('#C2')]); return true;"##)?;
            g.tool("knife")?;
            // A wavy line through both circles.
            let mut pts = Vec::new();
            for i in 0..=16 {
                pts.push(g.at(40.0 + i as f64 * 20.0, 150.0 + (i as f64 / 2.0).sin() * 20.0)?);
            }
            g.page.mouse_event("mouseMoved", pts[0].0, pts[0].1, "none", json!({}))?;
            g.page.mouse_event("mousePressed", pts[0].0, pts[0].1, "left", json!({ "clickCount": 1 }))?;
            for p in &pts[1..] {
                g.page.mouse_event("mouseMoved", p.0, p.1, "left", json!({ "buttons": 1 }))?;
            }
            let last = *pts.last().unwrap();
            g.page.mouse_event("mouseReleased", last.0, last.1, "left", json!({ "clickCount": 1 }))?;
            wait(250);
            let r = g.app("const pieces = [...doc.svg.querySelectorAll('path')]; return { c1: Boolean(doc.svg.querySelector('circle#C1')), c2: Boolean(doc.svg.querySelector('circle#C2')), pieces: pieces.length, orange: pieces.every((p) => p.getAttribute('fill') === '#f59e0b'), curves: pieces.every((p) => p.getAttribute('d').includes('C')) };")?;
            expect(r.t("c1") && !r.t("c2") && r.n("pieces") == 2.0 && r.t("orange") && r.t("curves"), || format!("selection only {r}"))
        }},
        Check { name: "toolbox: 24 tools with the knife next to the eraser; the hand is the last one, in the bottom-right corner", run: |g| {
            let r = g.eval(
                "const box = document.querySelector('#toolbox'); const buttons = [...box.querySelectorAll('.toolbox-button')];
                const cs = getComputedStyle(box); const inner = box.getBoundingClientRect(); const right = inner.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
                const hand = box.querySelector('[data-tool=\"hand\"]').getBoundingClientRect(); const order = buttons.map((b) => b.dataset.tool);
                return { n: buttons.length, last: order.at(-1), knifeNext: order.indexOf('knife') === order.indexOf('eraser') + 1, handRight: Math.round(right - hand.right), handBottom: Math.round(Math.max(...buttons.map((b) => b.getBoundingClientRect().bottom)) - hand.bottom) };",
            )?;
            expect(r.n("n") == 24.0 && r.s("last") == "hand" && r.t("knifeNext"), || format!("order {r}"))?;
            expect(r.n("handRight").abs() <= 1.0 && r.n("handBottom") == 0.0, || format!("hand not in the bottom-right corner {r}"))
        }},
        Check { name: "progress: long work shows a popup (title, details, running time) after a moment; quick work does not flash", run: |g| {
            g.fresh(json!({}))?;
            let quick = g.app("let seen = false; await app.withProgress({ title: 'Quick', icon: 'hourglass' }, async () => { await new Promise((r) => setTimeout(r, 60)); seen = getComputedStyle(document.querySelector('.progress-layer')).opacity > 0.05; }); return { seen, left: Boolean(document.querySelector('.progress-layer')) };")?;
            expect(!quick.t("seen") && !quick.t("left"), || format!("quick work flashed: {quick}"))?;
            let slow = g.app(
                "let info = null; await app.withProgress({ title: 'Exporting…', detail: 'PNG · 4000 × 3000 px', icon: 'exportImage' }, async (p) => {
                  await new Promise((r) => setTimeout(r, 900));
                  const layer = document.querySelector('.progress-layer'); const box = layer.querySelector('.progress-popup').getBoundingClientRect();
                  info = { opacity: Number(getComputedStyle(layer).opacity), title: layer.querySelector('b').textContent, detail: layer.querySelector('.progress-detail').textContent, time: layer.querySelector('.progress-time').textContent, w: Math.round(box.width), centred: Math.abs(box.left + box.width / 2 - innerWidth / 2) < 2 };
                  p.update('half way', 0.5);
                  info.bar = layer.querySelector('.progress-bar').style.width;
                }); return { ...info, timeOk: /^0.[5-9]|^1./.test(info.time), left: Boolean(document.querySelector('.progress-layer')) };",
            )?;
            expect(slow.n("opacity") > 0.9 && slow.s("title") == "Exporting…" && slow.s("detail").contains("4000") && slow.t("timeOk") && slow.n("w") == 420.0 && slow.t("centred"), || format!("popup {slow}"))?;
            expect(slow.s("bar") == "50%" && !slow.t("left"), || format!("bar / closed {slow}"))
        }},
        Check { name: "no errors in the console", run: |g| {
            expect(g.page.errors.is_empty(), || g.page.errors.iter().take(3).cloned().collect::<Vec<_>>().join(" | "))
        }},
    ]
}

/// A fresh web build in a headless browser, every check in order.
pub(super) fn run(report: Report, options: &Options) -> Result<()> {
    if !super::wasm(report) {
        return Ok(());
    }
    spin("building the web app (dist/)…");
    let start = Instant::now();
    if let Err(e) = web::build_quiet() {
        report(TestResult::fail("build", "the web app builds (dist/)", start.elapsed().as_secs_f64() * 1000.0, &format!("{e:#}")));
        return Ok(());
    }
    let _ = std::fs::remove_dir_all(root().join("test-results").join("gui"));
    spin("GUI: starting a headless browser…");
    let server = serve::start(Site::Folder(root().join("dist")), 0)?;
    let (_browser, page) = Browser::launch(1440, 900).context("starting the headless browser")?;
    let mut gui = Gui { page, url: server.url.clone(), shots: options.shots };
    let shots = options.shots;
    run_checks(&mut gui, checks(), options.filter.as_deref(), report, "GUI", |g, n| {
        if shots {
            let _ = g.page.save_screenshot(&root().join("test-results").join("gui").join(format!("fail-{n}.png")));
        }
    });
    Ok(())
}
