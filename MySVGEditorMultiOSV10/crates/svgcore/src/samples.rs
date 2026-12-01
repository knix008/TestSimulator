//! Example drawings of the start page (and samples/, written by `cargo xtask samples`). Each is made
//! here as SVG text, in layers, using what the editor offers: gradients, patterns, filters, markers,
//! text on a path, clipping, symbols and clones. Numbers are written the way JavaScript writes them.
use crate::geom::js_number;
use serde::Serialize;
use std::f64::consts::PI;

const NS: &str = r#"xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd""#;

/// A number as JavaScript prints it.
fn j(v: f64) -> String {
    js_number(v)
}

/// Math.round(v * 100) / 100.
fn r(v: f64) -> f64 {
    let x = (v * 100.0 + 0.5).floor() / 100.0;
    if x == 0.0 {
        0.0
    } else {
        x
    }
}

fn layer(id: &str, label: &str, body: &str) -> String {
    format!("  <g inkscape:groupmode=\"layer\" inkscape:label=\"{label}\" id=\"{id}\">\n{body}\n  </g>")
}

fn doc(w: i64, h: i64, defs: &str, layers: &[String], bg: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"no\"?>\n<svg {NS} width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\" version=\"1.1\">\n  <sodipodi:namedview id=\"namedview1\" pagecolor=\"{bg}\" inkscape:pageopacity=\"1\" inkscape:document-units=\"px\"/>\n  <defs id=\"defs1\">{defs}</defs>\n{}\n</svg>\n",
        layers.join("\n")
    )
}

fn star(cx: f64, cy: f64, n: f64, r1: f64, r2: f64) -> String {
    let rot = -90.0;
    (0..(n as i64 * 2))
        .map(|i| {
            let a = ((rot + (i as f64 * 180.0) / n) * PI) / 180.0;
            let rr = if i % 2 == 1 { r2 } else { r1 };
            format!("{},{}", j(r(cx + rr * a.cos())), j(r(cy + rr * a.sin())))
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn polar(cx: f64, cy: f64, radius: f64, deg: f64) -> (f64, f64) {
    (cx + radius * ((deg * PI) / 180.0).cos(), cy + radius * ((deg * PI) / 180.0).sin())
}

fn arc(cx: f64, cy: f64, radius: f64, a0: f64, a1: f64) -> String {
    let p = polar(cx, cy, radius, a0);
    let q = polar(cx, cy, radius, a1);
    format!("M{} {}L{} {}A{} {} 0 {} 1 {} {}Z", j(r(cx)), j(r(cy)), j(r(p.0)), j(r(p.1)), j(radius), j(radius), if a1 - a0 > 180.0 { 1 } else { 0 }, j(r(q.0)), j(r(q.1)))
}

// ───────────────────────── the drawings

fn landscape() -> String {
    let defs = r##"
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e3c72"/><stop offset="0.55" stop-color="#f6a14b"/><stop offset="1" stop-color="#ffd59e"/></linearGradient>
    <radialGradient id="sunGlow"><stop offset="0" stop-color="#fff7c2"/><stop offset="0.5" stop-color="#ffd36b"/><stop offset="1" stop-color="#ff9f43" stop-opacity="0"/></radialGradient>
    <linearGradient id="lake" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6b26b"/><stop offset="1" stop-color="#274b7a"/></linearGradient>"##;
    let hills = [("#5b3a6b", "M0 380C120 300 220 330 320 290C420 250 520 320 640 280C720 255 780 270 800 260V600H0Z"), ("#3d2a5a", "M0 430C100 380 200 410 300 370C400 330 500 400 600 360C700 330 760 360 800 350V600H0Z")]
        .iter()
        .enumerate()
        .map(|(i, (c, d))| format!("    <path id=\"hill{}\" d=\"{d}\" fill=\"{c}\"/>", i + 1))
        .collect::<Vec<_>>()
        .join("\n");
    let trees = (0..14i64)
        .map(|i| {
            let x = 20 + i * 57;
            let h = 40 + (i * 37) % 30;
            format!("    <path d=\"M{x} 470L{} {}L{} 470Z\" fill=\"#1d1630\"/>", x + 14, 470 - h, x + 28)
        })
        .collect::<Vec<_>>()
        .join("\n");
    doc(
        800,
        600,
        defs,
        &[
            layer("layer1", "Sky", "    <rect width=\"800\" height=\"600\" fill=\"url(#sky)\"/>\n    <circle cx=\"400\" cy=\"330\" r=\"150\" fill=\"url(#sunGlow)\"/>\n    <circle cx=\"400\" cy=\"330\" r=\"56\" fill=\"#fff1b8\"/>"),
            layer("layer2", "Hills", &format!("{hills}\n{trees}")),
            layer("layer3", "Lake", "    <rect y=\"470\" width=\"800\" height=\"130\" fill=\"url(#lake)\" opacity=\"0.92\"/>\n    <path d=\"M300 500H500M330 520H470M360 540H440\" stroke=\"#fff4cf\" stroke-width=\"4\" stroke-linecap=\"round\" opacity=\"0.7\"/>"),
        ],
        "#ffffff",
    )
}

fn night_city() -> String {
    let defs = r##"
    <linearGradient id="night" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1026"/><stop offset="1" stop-color="#2b2f77"/></linearGradient>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>"##;
    let mut stars = String::new();
    for i in 0..60i64 {
        stars += &format!("<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"#fff\" opacity=\"{}\"/>", (i * 137) % 800, (i * 71) % 300, j((i % 3) as f64 * 0.6 + 0.6), j(0.4 + (i % 5) as f64 / 8.0));
    }
    let mut towers = String::new();
    let mut windows = String::new();
    for i in 0..12i64 {
        let x = i * 68;
        let h = 140 + (i * 53) % 180;
        towers += &format!("<rect x=\"{x}\" y=\"{}\" width=\"60\" height=\"{h}\" fill=\"{}\"/>", 600 - h, if i % 2 == 1 { "#141a3b" } else { "#1b2350" });
        let mut wy = 600 - h + 14;
        while wy < 580 {
            let mut wx = x + 8;
            while wx < x + 54 {
                if (wx * 7 + wy * 3) % 5 < 2 {
                    windows += &format!("<rect x=\"{wx}\" y=\"{wy}\" width=\"7\" height=\"10\" fill=\"#ffd66b\"/>");
                }
                wx += 14;
            }
            wy += 22;
        }
    }
    doc(
        800,
        600,
        defs,
        &[
            layer("layer1", "Sky", &format!("    <rect width=\"800\" height=\"600\" fill=\"url(#night)\"/>\n    <g id=\"stars\">{stars}</g>\n    <circle cx=\"640\" cy=\"110\" r=\"60\" fill=\"#fdf3c4\" filter=\"url(#glow)\" opacity=\"0.6\"/>\n    <circle cx=\"640\" cy=\"110\" r=\"42\" fill=\"#fdf3c4\"/>\n    <circle cx=\"658\" cy=\"98\" r=\"40\" fill=\"#151c45\"/>")),
            layer("layer2", "Buildings", &format!("    <g id=\"towers\">{towers}</g>\n    <g id=\"windows\">{windows}</g>")),
        ],
        "#0b1026",
    )
}

fn logo_badge() -> String {
    let defs = r##"
    <linearGradient id="badgeFill" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff7a59"/><stop offset="1" stop-color="#c2185b"/></linearGradient>
    <path id="ringPath" d="M100 300A200 200 0 1 1 500 300A200 200 0 1 1 100 300"/>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000" flood-opacity="0.3"/></filter>"##;
    doc(
        600,
        600,
        defs,
        &[
            layer("layer1", "Badge", &format!("    <circle cx=\"300\" cy=\"300\" r=\"250\" fill=\"url(#badgeFill)\" filter=\"url(#shadow)\"/>\n    <circle cx=\"300\" cy=\"300\" r=\"230\" fill=\"none\" stroke=\"#fff\" stroke-width=\"4\" stroke-dasharray=\"2 8\" stroke-linecap=\"round\"/>\n    <polygon points=\"{}\" fill=\"#fff6d5\"/>", star(300.0, 280.0, 5.0, 110.0, 46.0))),
            layer("layer2", "Text", "    <text font-family=\"Georgia, serif\" font-size=\"34\" font-weight=\"bold\" fill=\"#fff\" letter-spacing=\"6\"><textPath href=\"#ringPath\" startOffset=\"25%\" text-anchor=\"middle\">HANDMADE • SINCE 2026 •</textPath></text>\n    <text x=\"300\" y=\"440\" font-family=\"Arial, sans-serif\" font-size=\"40\" font-weight=\"bold\" fill=\"#fff\" text-anchor=\"middle\">STAR STUDIO</text>"),
        ],
        "#ffffff",
    )
}

fn icon_set() -> String {
    let icons = [
        r#"<path d="M12 3l9 8h-3v9h-5v-6h-2v6H6v-9H3z"/>"#,
        r#"<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-7 8-7s8 3 8 7z"/>"#,
        r##"<path d="M4 6h16v12H4z"/><path d="M4 6l8 7 8-7" fill="none" stroke="#fff" stroke-width="1.6"/>"##,
        r#"<circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M14.5 14.5L20 20" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>"#,
        r#"<path d="M12 21s-8-6-8-12a4.5 4.5 0 0 1 8-2.5A4.5 4.5 0 0 1 20 9c0 6-8 12-8 12z"/>"#,
        r#"<path d="M12 2l3 6.5 7 .8-5.2 4.8 1.4 7L12 17.6 5.8 21l1.4-7L2 9.3l7-.8z"/>"#,
        r#"<path d="M13 2L4 14h6l-1 8 9-12h-6z"/>"#,
        r#"<path d="M6 10V8a6 6 0 0 1 12 0v2"  fill="none" stroke="currentColor" stroke-width="2.2"/><rect x="4" y="10" width="16" height="11" rx="2"/>"#,
    ];
    let colors = ["#ef4444", "#f59e0b", "#10b981", "#3b82f6", "#8b5cf6", "#ec4899", "#14b8a6", "#64748b"];
    let symbols: String = icons.iter().enumerate().map(|(i, body)| format!("<symbol id=\"icon{}\" viewBox=\"0 0 24 24\">{body}</symbol>", i + 1)).collect();
    let uses = (0..icons.len() as i64)
        .map(|i| {
            let x = 40 + (i % 4) * 140;
            let y = 50 + (i / 4) * 150;
            format!("    <rect x=\"{x}\" y=\"{y}\" width=\"110\" height=\"110\" rx=\"26\" fill=\"{}\"/>\n    <use href=\"#icon{}\" x=\"{}\" y=\"{}\" width=\"60\" height=\"60\" fill=\"#fff\" color=\"#fff\"/>", colors[i as usize], i + 1, x + 25, y + 25)
        })
        .collect::<Vec<_>>()
        .join("\n");
    doc(600, 360, &symbols, &[layer("layer1", "Icons", &uses)], "#f8fafc")
}

fn bar_chart() -> String {
    let data = [("Jan", 42.0), ("Feb", 58.0), ("Mar", 51.0), ("Apr", 73.0), ("May", 66.0), ("Jun", 88.0), ("Jul", 95.0), ("Aug", 81.0)];
    let defs = r##"<linearGradient id="bar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#60a5fa"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient>
    <marker id="arrowEnd" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#334155"/></marker>"##;
    let mut grid = String::new();
    let mut v = 0.0;
    while v <= 100.0 {
        let y = 420.0 - v * 3.2;
        grid += &format!("<line x1=\"80\" y1=\"{}\" x2=\"760\" y2=\"{}\" stroke=\"#e2e8f0\"/><text x=\"70\" y=\"{}\" font-size=\"12\" text-anchor=\"end\" fill=\"#64748b\">{}</text>", j(y), j(y), j(y + 4.0), j(v));
        v += 20.0;
    }
    let bars: String = data
        .iter()
        .enumerate()
        .map(|(i, (m, v))| {
            let x = 110.0 + i as f64 * 82.0;
            let h = v * 3.2;
            format!("<rect x=\"{}\" y=\"{}\" width=\"48\" height=\"{}\" rx=\"6\" fill=\"url(#bar)\"/><text x=\"{}\" y=\"{}\" font-size=\"13\" font-weight=\"bold\" text-anchor=\"middle\" fill=\"#1e293b\">{}</text><text x=\"{}\" y=\"442\" font-size=\"13\" text-anchor=\"middle\" fill=\"#475569\">{m}</text>", j(x), j(420.0 - h), j(h), j(x + 24.0), j(410.0 - h), j(*v), j(x + 24.0))
        })
        .collect();
    let line = data.iter().enumerate().map(|(i, (_, v))| format!("{}{} {}", if i > 0 { "L" } else { "M" }, 134 + i * 82, j(r(420.0 - v * 3.2 - 12.0)))).collect::<Vec<_>>().join(" ");
    doc(
        800,
        500,
        defs,
        &[
            layer("layer1", "Axes", &format!("    <g font-family=\"Arial, sans-serif\">{grid}</g>\n    <path d=\"M80 430V60M70 420H770\" stroke=\"#334155\" stroke-width=\"2\" fill=\"none\" marker-end=\"url(#arrowEnd)\"/>")),
            layer("layer2", "Bars", &format!("    <g font-family=\"Arial, sans-serif\">{bars}</g>\n    <path d=\"{line}\" fill=\"none\" stroke=\"#f97316\" stroke-width=\"3\" stroke-dasharray=\"6 4\"/>")),
            layer("layer3", "Title", "    <text x=\"400\" y=\"40\" font-family=\"Arial, sans-serif\" font-size=\"24\" font-weight=\"bold\" text-anchor=\"middle\" fill=\"#0f172a\">Monthly visitors (thousands)</text>"),
        ],
        "#ffffff",
    )
}

fn pie_chart() -> String {
    let data = [("Design", 32.0, "#6366f1"), ("Code", 27.0, "#22c55e"), ("Tests", 16.0, "#f59e0b"), ("Docs", 11.0, "#ef4444"), ("Other", 14.0, "#06b6d4")];
    let mut a = -90.0;
    let mut slices = String::new();
    for (_, v, c) in data {
        let a1 = a + (v / 100.0) * 360.0;
        let mid = polar(300.0, 260.0, 130.0, (a + a1) / 2.0);
        slices += &format!("<path d=\"{}\" fill=\"{c}\" stroke=\"#fff\" stroke-width=\"3\"/><text x=\"{}\" y=\"{}\" font-size=\"16\" font-weight=\"bold\" fill=\"#fff\" text-anchor=\"middle\">{}%</text>", arc(300.0, 260.0, 180.0, a, a1), j(r(mid.0)), j(r(mid.1)), j(v));
        a = a1;
    }
    let legend: String = data.iter().enumerate().map(|(i, (name, _, c))| format!("<rect x=\"540\" y=\"{}\" width=\"20\" height=\"20\" rx=\"4\" fill=\"{c}\"/><text x=\"570\" y=\"{}\" font-size=\"16\" fill=\"#1f2937\">{name}</text>", 150 + i * 34, 165 + i * 34)).collect();
    doc(
        720,
        520,
        r#"<filter id="soft"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-opacity="0.25"/></filter>"#,
        &[
            layer("layer1", "Pie", &format!("    <g font-family=\"Arial, sans-serif\" filter=\"url(#soft)\">{slices}</g>\n    <circle cx=\"300\" cy=\"260\" r=\"70\" fill=\"#fff\"/>\n    <text x=\"300\" y=\"268\" font-family=\"Arial, sans-serif\" font-size=\"22\" font-weight=\"bold\" text-anchor=\"middle\" fill=\"#111827\">Time</text>")),
            layer("layer2", "Legend", &format!("    <g font-family=\"Arial, sans-serif\">{legend}</g>")),
        ],
        "#ffffff",
    )
}

fn infographic() -> String {
    let steps = [("Plan", "#0ea5e9"), ("Draw", "#8b5cf6"), ("Review", "#f43f5e"), ("Ship", "#10b981")];
    let body: String = steps
        .iter()
        .enumerate()
        .map(|(i, (name, c))| {
            let x = 70 + i as i64 * 180;
            format!("<path d=\"M{x} 150H{}L{} 200L{} 250H{x}L{} 200Z\" fill=\"{c}\"/><text x=\"{}\" y=\"207\" font-size=\"22\" font-weight=\"bold\" fill=\"#fff\" text-anchor=\"middle\">{name}</text><circle cx=\"{}\" cy=\"320\" r=\"34\" fill=\"none\" stroke=\"{c}\" stroke-width=\"6\"/><text x=\"{}\" y=\"330\" font-size=\"26\" font-weight=\"bold\" fill=\"{c}\" text-anchor=\"middle\">{}</text>", x + 140, x + 170, x + 140, x + 30, x + 85, x + 85, x + 85, i + 1)
        })
        .collect();
    doc(800, 420, "", &[layer("layer1", "Steps", &format!("    <text x=\"400\" y=\"80\" font-family=\"Arial, sans-serif\" font-size=\"30\" font-weight=\"bold\" text-anchor=\"middle\" fill=\"#1e293b\">Four steps to a drawing</text>\n    <g font-family=\"Arial, sans-serif\">{body}</g>"))], "#f1f5f9")
}

fn flowchart() -> String {
    let defs = r##"<marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#475569"/></marker>"##;
    let bx = |x: f64, y: f64, w: f64, h: f64, text: &str, fill: &str, shape: &str| {
        let outline = match shape {
            "rect" => format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" rx=\"8\" fill=\"{fill}\" stroke=\"#334155\" stroke-width=\"2\"/>", j(x), j(y), j(w), j(h)),
            "pill" => format!("<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" rx=\"{}\" fill=\"{fill}\" stroke=\"#334155\" stroke-width=\"2\"/>", j(x), j(y), j(w), j(h), j(h / 2.0)),
            _ => format!("<path d=\"M{} {}L{} {}L{} {}L{} {}Z\" fill=\"{fill}\" stroke=\"#334155\" stroke-width=\"2\"/>", j(x + w / 2.0), j(y), j(x + w), j(y + h / 2.0), j(x + w / 2.0), j(y + h), j(x), j(y + h / 2.0)),
        };
        format!("{outline}<text x=\"{}\" y=\"{}\" font-size=\"16\" text-anchor=\"middle\" fill=\"#0f172a\">{text}</text>", j(x + w / 2.0), j(y + h / 2.0 + 6.0))
    };
    let shapes = [
        bx(300.0, 30.0, 200.0, 56.0, "Start", "#bbf7d0", "pill"),
        bx(300.0, 130.0, 200.0, 60.0, "Open a file", "#dbeafe", "rect"),
        bx(290.0, 230.0, 220.0, 110.0, "Is it SVG?", "#fef3c7", "diamond"),
        bx(80.0, 400.0, 200.0, 60.0, "Place the picture", "#dbeafe", "rect"),
        bx(520.0, 400.0, 200.0, 60.0, "Edit the drawing", "#dbeafe", "rect"),
        bx(300.0, 520.0, 200.0, 56.0, "Save", "#fecaca", "pill"),
    ]
    .join("");
    let lines: String = ["M400 86V130", "M400 190V230", "M290 285H180V400", "M510 285H620V400", "M180 460V548H300", "M620 460V548H500"].iter().map(|d| format!("<path d=\"{d}\" fill=\"none\" stroke=\"#475569\" stroke-width=\"2\" marker-end=\"url(#arr)\"/>")).collect();
    doc(
        800,
        610,
        defs,
        &[
            layer("layer1", "Connectors", &format!("    {lines}")),
            layer("layer2", "Shapes", &format!("    <g font-family=\"Arial, sans-serif\">{shapes}</g>\n    <text x=\"230\" y=\"275\" font-family=\"Arial, sans-serif\" font-size=\"14\" fill=\"#475569\">no</text>\n    <text x=\"540\" y=\"275\" font-family=\"Arial, sans-serif\" font-size=\"14\" fill=\"#475569\">yes</text>")),
        ],
        "#ffffff",
    )
}

fn mandala() -> String {
    let mut petals = String::new();
    let colors = ["#f43f5e", "#f97316", "#eab308", "#14b8a6"];
    for ring in 0..4i64 {
        let n = 8 + ring * 4;
        let rad = 60 + ring * 55;
        for i in 0..n {
            petals += &format!("<ellipse cx=\"300\" cy=\"{}\" rx=\"{}\" ry=\"{}\" fill=\"{}\" opacity=\"0.85\" transform=\"rotate({} 300 300)\"/>", 300 - rad, 14 + ring * 4, 30 + ring * 6, colors[ring as usize], j(r((360.0 / n as f64) * i as f64)));
        }
    }
    doc(
        600,
        600,
        r##"<radialGradient id="core"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#7c3aed"/></radialGradient>"##,
        &[
            layer("layer1", "Petals", &format!("    <g id=\"petals\">{petals}</g>")),
            layer("layer2", "Core", &format!("    <circle cx=\"300\" cy=\"300\" r=\"48\" fill=\"url(#core)\"/>\n    <polygon points=\"{}\" fill=\"#fff\" opacity=\"0.8\"/>", star(300.0, 300.0, 8.0, 40.0, 18.0))),
        ],
        "#1e1b4b",
    )
}

fn pattern_tiles() -> String {
    let defs = r##"
    <pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="10" cy="10" r="4" fill="#f472b6"/></pattern>
    <pattern id="stripes" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="16" fill="#38bdf8"/></pattern>
    <pattern id="checks" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="12" height="12" fill="#a3e635"/><rect x="12" y="12" width="12" height="12" fill="#a3e635"/></pattern>
    <pattern id="waves" width="40" height="20" patternUnits="userSpaceOnUse"><path d="M0 10Q10 0 20 10T40 10" fill="none" stroke="#fb923c" stroke-width="3"/></pattern>"##;
    let tiles = ["dots", "stripes", "checks", "waves"]
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let (c, row) = ((i % 2) as i64, (i / 2) as i64);
            format!("<rect x=\"{}\" y=\"{}\" width=\"260\" height=\"180\" rx=\"20\" fill=\"url(#{p})\" stroke=\"#334155\" stroke-width=\"3\"/><text x=\"{}\" y=\"{}\" font-family=\"Arial, sans-serif\" font-size=\"28\" font-weight=\"bold\" text-anchor=\"middle\" fill=\"#0f172a\" paint-order=\"stroke\" stroke=\"#fff\" stroke-width=\"6\">{p}</text>", 40 + c * 290, 40 + row * 210, 170 + c * 290, 140 + row * 210)
        })
        .collect::<Vec<_>>()
        .join("\n    ");
    doc(620, 470, defs, &[layer("layer1", "Tiles", &format!("    {tiles}"))], "#ffffff")
}

fn typography() -> String {
    let defs = r##"<linearGradient id="title" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ec4899"/><stop offset="0.5" stop-color="#8b5cf6"/><stop offset="1" stop-color="#06b6d4"/></linearGradient>
    <path id="wavePath" d="M60 330C200 250 300 410 440 330S680 250 740 330"/>
    <filter id="drop"><feDropShadow dx="3" dy="5" stdDeviation="3" flood-opacity="0.35"/></filter>"##;
    doc(
        800,
        460,
        defs,
        &[layer(
            "layer1",
            "Lettering",
            r##"    <text x="400" y="150" font-family="Impact, Arial Black, sans-serif" font-size="110" fill="url(#title)" text-anchor="middle" filter="url(#drop)">VECTOR</text>
    <text x="400" y="215" font-family="Georgia, serif" font-size="34" font-style="italic" fill="#334155" text-anchor="middle" letter-spacing="4">type that scales forever</text>
    <use href="#wavePath" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="4 6"/>
    <text font-family="Arial, sans-serif" font-size="30" font-weight="bold" fill="#0f766e"><textPath href="#wavePath" startOffset="50%" text-anchor="middle">Text can follow any path ~ 글자가 길을 따라 갑니다</textPath></text>"##,
        )],
        "#ffffff",
    )
}

fn technical() -> String {
    let defs = r##"<marker id="dim" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#0f172a"/></marker>
    <pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V8" stroke="#64748b" stroke-width="1.5"/></pattern>"##;
    doc(
        800,
        520,
        defs,
        &[
            layer("layer1", "Part", "    <path d=\"M150 140H560L650 230V390H150Z\" fill=\"url(#hatch)\" stroke=\"#0f172a\" stroke-width=\"3\"/>\n    <circle cx=\"300\" cy=\"265\" r=\"55\" fill=\"#fff\" stroke=\"#0f172a\" stroke-width=\"3\"/>\n    <circle cx=\"480\" cy=\"300\" r=\"34\" fill=\"#fff\" stroke=\"#0f172a\" stroke-width=\"3\"/>\n    <path d=\"M230 265H370M300 195V335M440 300H520M480 260V340\" stroke=\"#ef4444\" stroke-dasharray=\"12 4 2 4\" stroke-width=\"1.5\"/>"),
            layer("layer2", "Dimensions", "    <path d=\"M150 440H650\" stroke=\"#0f172a\" stroke-width=\"1.5\" marker-start=\"url(#dim)\" marker-end=\"url(#dim)\"/>\n    <text x=\"400\" y=\"432\" font-family=\"Consolas, monospace\" font-size=\"16\" text-anchor=\"middle\">500</text>\n    <path d=\"M100 140V390\" stroke=\"#0f172a\" stroke-width=\"1.5\" marker-start=\"url(#dim)\" marker-end=\"url(#dim)\"/>\n    <text x=\"90\" y=\"270\" font-family=\"Consolas, monospace\" font-size=\"16\" text-anchor=\"middle\" transform=\"rotate(-90 90 270)\">250</text>\n    <text x=\"300\" y=\"185\" font-family=\"Consolas, monospace\" font-size=\"14\" text-anchor=\"middle\">⌀110</text>"),
            layer("layer3", "Title block", "    <rect x=\"560\" y=\"455\" width=\"230\" height=\"56\" fill=\"#fff\" stroke=\"#0f172a\" stroke-width=\"2\"/>\n    <text x=\"572\" y=\"478\" font-family=\"Arial, sans-serif\" font-size=\"14\" font-weight=\"bold\">BRACKET  A-102</text>\n    <text x=\"572\" y=\"500\" font-family=\"Arial, sans-serif\" font-size=\"12\" fill=\"#475569\">Scale 1:2 · Steel · MySVGEditor</text>"),
        ],
        "#ffffff",
    )
}

fn floor_plan() -> String {
    doc(
        800,
        560,
        r##"<pattern id="tiles" width="30" height="30" patternUnits="userSpaceOnUse"><rect width="30" height="30" fill="#f8fafc" stroke="#e2e8f0"/></pattern>"##,
        &[
            layer("layer1", "Floors", "    <rect x=\"60\" y=\"60\" width=\"680\" height=\"440\" fill=\"#fefce8\"/>\n    <rect x=\"460\" y=\"60\" width=\"280\" height=\"200\" fill=\"url(#tiles)\"/>"),
            layer("layer2", "Walls", "    <path d=\"M60 60H740V500H60Z M460 60V260H740 M60 300H330M400 300H460V500 M330 300V500\" fill=\"none\" stroke=\"#1f2937\" stroke-width=\"10\" stroke-linejoin=\"square\"/>\n    <path d=\"M460 170A60 60 0 0 1 400 230\" fill=\"none\" stroke=\"#94a3b8\" stroke-width=\"2\"/>"),
            layer("layer3", "Labels", "    <g font-family=\"Arial, sans-serif\" font-size=\"20\" fill=\"#334155\" text-anchor=\"middle\"><text x=\"260\" y=\"190\">Living room</text><text x=\"600\" y=\"170\">Kitchen</text><text x=\"195\" y=\"410\">Bedroom</text><text x=\"395\" y=\"410\">Bath</text><text x=\"600\" y=\"390\">Study</text></g>"),
        ],
        "#ffffff",
    )
}

fn map() -> String {
    let pins = ["#ef4444", "#8b5cf6", "#0ea5e9"]
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let x = [180, 470, 640][i];
            let y = [270, 270, 290][i];
            format!("    <path d=\"M{x} {y}c-14 -20 -22 -30 -22 -42a22 22 0 0 1 44 0c0 12 -8 22 -22 42z\" fill=\"{c}\" filter=\"url(#pinShadow)\"/><circle cx=\"{x}\" cy=\"{}\" r=\"8\" fill=\"#fff\"/>", y - 42)
        })
        .collect::<Vec<_>>()
        .join("\n");
    doc(
        800,
        560,
        r#"<filter id="pinShadow"><feDropShadow dx="0" dy="3" stdDeviation="2" flood-opacity="0.4"/></filter>"#,
        &[
            layer("layer1", "Land", "    <rect width=\"800\" height=\"560\" fill=\"#bfdbfe\"/>\n    <path d=\"M60 80C180 40 320 90 420 60C540 30 700 70 750 140C790 220 720 300 740 380C760 460 660 520 540 500C420 480 340 530 220 500C110 470 40 400 60 300C75 220 20 140 60 80Z\" fill=\"#dcfce7\" stroke=\"#86efac\" stroke-width=\"3\"/>\n    <path d=\"M380 70C360 160 420 240 380 330C350 400 400 460 390 505\" fill=\"none\" stroke=\"#60a5fa\" stroke-width=\"10\" stroke-linecap=\"round\"/>"),
            layer("layer2", "Roads", "    <path d=\"M100 300C220 260 300 320 420 280S640 240 720 300\" fill=\"none\" stroke=\"#fff\" stroke-width=\"12\" stroke-linecap=\"round\"/>\n    <path d=\"M100 300C220 260 300 320 420 280S640 240 720 300\" fill=\"none\" stroke=\"#f59e0b\" stroke-width=\"3\" stroke-dasharray=\"14 10\"/>"),
            layer("layer3", "Pins", &pins),
        ],
        "#ffffff",
    )
}

fn geometric_poster() -> String {
    let colors = ["#ef4444", "#f59e0b", "#10b981", "#3b82f6", "#8b5cf6", "#ec4899"];
    let mut shapes = String::new();
    for i in 0..6i64 {
        for jj in 0..9i64 {
            let (x, y) = (40 + i * 90, 40 + jj * 90);
            let c = colors[((i + jj) % 6) as usize];
            shapes += &match (i * 3 + jj * 5) % 4 {
                0 => format!("<circle cx=\"{}\" cy=\"{}\" r=\"36\" fill=\"{c}\"/>", x + 40, y + 40),
                1 => format!("<rect x=\"{}\" y=\"{}\" width=\"68\" height=\"68\" fill=\"{c}\"/>", x + 6, y + 6),
                2 => format!("<path d=\"M{} {}L{} {}L{} {}Z\" fill=\"{c}\"/>", x + 4, y + 76, x + 40, y + 4, x + 76, y + 76),
                _ => format!("<path d=\"M{} {}H{}A72 72 0 0 1 {} {}Z\" fill=\"{c}\"/>", x + 4, y + 4, x + 76, x + 4, y + 76),
            };
        }
    }
    doc(620, 900, "", &[layer("layer1", "Shapes", &format!("    <g id=\"grid\" opacity=\"0.92\">{shapes}</g>"))], "#111827")
}

fn greeting_card() -> String {
    let defs = r##"<radialGradient id="bgCard" cx="0.5" cy="0.35" r="0.8"><stop offset="0" stop-color="#fff1f2"/><stop offset="1" stop-color="#fecdd3"/></radialGradient>
    <linearGradient id="heart" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fb7185"/><stop offset="1" stop-color="#be123c"/></linearGradient>"##;
    let colors = ["#f43f5e", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7"];
    let mut confetti = String::new();
    for i in 0..40i64 {
        let (x, y) = ((i * 97) % 600, (i * 53) % 400);
        confetti += &format!("<rect x=\"{x}\" y=\"{y}\" width=\"8\" height=\"14\" rx=\"2\" fill=\"{}\" transform=\"rotate({} {} {})\" opacity=\"0.7\"/>", colors[(i % 5) as usize], (i * 37) % 180, x + 4, y + 7);
    }
    doc(
        600,
        400,
        defs,
        &[
            layer("layer1", "Background", &format!("    <rect width=\"600\" height=\"400\" rx=\"24\" fill=\"url(#bgCard)\"/>\n    <g id=\"confetti\">{confetti}</g>")),
            layer("layer2", "Heart", "    <path d=\"M300 330C220 270 160 220 160 160C160 115 195 90 230 90C258 90 285 108 300 135C315 108 342 90 370 90C405 90 440 115 440 160C440 220 380 270 300 330Z\" fill=\"url(#heart)\"/>"),
            layer("layer3", "Message", "    <text x=\"300\" y=\"215\" font-family=\"Georgia, serif\" font-size=\"34\" font-style=\"italic\" fill=\"#fff\" text-anchor=\"middle\">Thank you!</text>\n    <text x=\"300\" y=\"375\" font-family=\"Arial, sans-serif\" font-size=\"18\" fill=\"#9f1239\" text-anchor=\"middle\">고맙습니다</text>"),
        ],
        "#ffffff",
    )
}

fn clip_mask() -> String {
    let defs = r##"<clipPath id="clipCircle" clipPathUnits="userSpaceOnUse"><circle cx="200" cy="200" r="150"/></clipPath>
    <linearGradient id="fadeG" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>
    <mask id="fadeMask" maskUnits="userSpaceOnUse" x="400" y="50" width="300" height="300"><rect x="400" y="50" width="300" height="300" fill="url(#fadeG)"/></mask>"##;
    let stripes: String = (0..12i64).map(|i| format!("<rect x=\"{}\" y=\"50\" width=\"25\" height=\"300\" fill=\"{}\"/>", 50 + i * 25, if i % 2 == 1 { "#0ea5e9" } else { "#f97316" })).collect();
    let stripes2: String = (0..12i64).map(|i| format!("<rect x=\"{}\" y=\"50\" width=\"25\" height=\"300\" fill=\"{}\"/>", 400 + i * 25, if i % 2 == 1 { "#22c55e" } else { "#a855f7" })).collect();
    doc(
        750,
        420,
        defs,
        &[
            layer("layer1", "Clipped", &format!("    <g clip-path=\"url(#clipCircle)\">{stripes}</g>\n    <text x=\"200\" y=\"395\" font-family=\"Arial, sans-serif\" font-size=\"18\" text-anchor=\"middle\">clip-path</text>")),
            layer("layer2", "Masked", &format!("    <g mask=\"url(#fadeMask)\">{stripes2}</g>\n    <text x=\"550\" y=\"395\" font-family=\"Arial, sans-serif\" font-size=\"18\" text-anchor=\"middle\">mask</text>")),
        ],
        "#ffffff",
    )
}

fn filters() -> String {
    let defs = r##"<filter id="f-blur"><feGaussianBlur stdDeviation="5"/></filter>
    <filter id="f-shadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="6" dy="6" stdDeviation="4" flood-opacity="0.45"/></filter>
    <filter id="f-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur in="SourceAlpha" stdDeviation="8" result="b"/><feFlood flood-color="#facc15"/><feComposite in2="b" operator="in" result="g"/><feMerge><feMergeNode in="g"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <filter id="f-rough"><feTurbulence type="turbulence" baseFrequency="0.05" numOctaves="2" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="10"/></filter>
    <filter id="f-gray"><feColorMatrix type="saturate" values="0"/></filter>
    <filter id="f-hue"><feColorMatrix type="hueRotate" values="140"/></filter>"##;
    let body: String = ["blur", "shadow", "glow", "rough", "gray", "hue"]
        .iter()
        .enumerate()
        .map(|(i, n)| {
            let x = 70 + (i % 3) as i64 * 220;
            let y = 60 + (i / 3) as i64 * 210;
            format!("<rect x=\"{x}\" y=\"{y}\" width=\"140\" height=\"120\" rx=\"20\" fill=\"#3b82f6\" filter=\"url(#f-{n})\"/><circle cx=\"{}\" cy=\"{}\" r=\"22\" fill=\"#f43f5e\" filter=\"url(#f-{n})\"/><text x=\"{}\" y=\"{}\" font-size=\"18\" text-anchor=\"middle\" fill=\"#0f172a\">{n}</text>", x + 105, y + 30, x + 70, y + 160)
        })
        .collect();
    doc(720, 470, defs, &[layer("layer1", "Effects", &format!("    <g font-family=\"Arial, sans-serif\">{body}</g>"))], "#ffffff")
}

fn robot() -> String {
    doc(
        500,
        600,
        r##"<linearGradient id="metal" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#94a3b8"/><stop offset="0.5" stop-color="#e2e8f0"/><stop offset="1" stop-color="#64748b"/></linearGradient>"##,
        &[
            layer("layer1", "Body", "    <rect x=\"140\" y=\"250\" width=\"220\" height=\"210\" rx=\"30\" fill=\"url(#metal)\" stroke=\"#334155\" stroke-width=\"4\"/>\n    <rect x=\"90\" y=\"270\" width=\"40\" height=\"150\" rx=\"20\" fill=\"#64748b\"/><rect x=\"370\" y=\"270\" width=\"40\" height=\"150\" rx=\"20\" fill=\"#64748b\"/>\n    <rect x=\"170\" y=\"460\" width=\"50\" height=\"100\" rx=\"16\" fill=\"#475569\"/><rect x=\"280\" y=\"460\" width=\"50\" height=\"100\" rx=\"16\" fill=\"#475569\"/>\n    <circle cx=\"250\" cy=\"340\" r=\"36\" fill=\"#0ea5e9\" stroke=\"#fff\" stroke-width=\"6\"/>"),
            layer("layer2", "Head", "    <line x1=\"250\" y1=\"60\" x2=\"250\" y2=\"110\" stroke=\"#334155\" stroke-width=\"6\"/><circle cx=\"250\" cy=\"55\" r=\"14\" fill=\"#ef4444\"/>\n    <rect x=\"150\" y=\"105\" width=\"200\" height=\"140\" rx=\"40\" fill=\"url(#metal)\" stroke=\"#334155\" stroke-width=\"4\"/>\n    <circle cx=\"205\" cy=\"170\" r=\"22\" fill=\"#111827\"/><circle cx=\"295\" cy=\"170\" r=\"22\" fill=\"#111827\"/><circle cx=\"212\" cy=\"163\" r=\"7\" fill=\"#fff\"/><circle cx=\"302\" cy=\"163\" r=\"7\" fill=\"#fff\"/>\n    <path d=\"M210 215Q250 240 290 215\" fill=\"none\" stroke=\"#111827\" stroke-width=\"6\" stroke-linecap=\"round\"/>"),
        ],
        "#e0f2fe",
    )
}

fn cat() -> String {
    doc(
        500,
        500,
        "",
        &[layer(
            "layer1",
            "Cat",
            r##"    <circle cx="250" cy="270" r="160" fill="#fdba74"/>
    <path d="M115 180L110 40L210 125Z M385 180L390 40L290 125Z" fill="#fdba74"/>
    <path d="M128 160L130 75L190 128Z M372 160L370 75L310 128Z" fill="#fda4af"/>
    <ellipse cx="190" cy="250" rx="26" ry="34" fill="#1f2937"/><ellipse cx="310" cy="250" rx="26" ry="34" fill="#1f2937"/>
    <circle cx="198" cy="238" r="9" fill="#fff"/><circle cx="318" cy="238" r="9" fill="#fff"/>
    <path d="M235 305H265L250 322Z" fill="#f43f5e"/>
    <path d="M250 322Q232 352 205 340M250 322Q268 352 295 340" fill="none" stroke="#1f2937" stroke-width="5" stroke-linecap="round"/>
    <path d="M90 300H175M95 330L175 318M410 300H325M405 330L325 318" stroke="#7c2d12" stroke-width="4" stroke-linecap="round"/>"##,
        )],
        "#fef9c3",
    )
}

fn calendar() -> String {
    let days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    let mut cells = String::new();
    for i in 0..35i64 {
        let d = i - 2;
        let (x, y) = (40 + (i % 7) * 100, 170 + (i / 7) * 80);
        cells += &format!("<rect x=\"{x}\" y=\"{y}\" width=\"92\" height=\"72\" rx=\"10\" fill=\"{}\" stroke=\"#e2e8f0\"/>", if d == 14 { "#6366f1" } else { "#fff" });
        if d > 0 && d <= 30 {
            let fill = if d == 14 { "#fff" } else if i % 7 > 4 { "#ef4444" } else { "#1e293b" };
            cells += &format!("<text x=\"{}\" y=\"{}\" font-size=\"18\" font-weight=\"bold\" fill=\"{fill}\">{d}</text>", x + 10, y + 26);
        }
    }
    let heads: String = days.iter().enumerate().map(|(i, d)| format!("<text x=\"{}\" y=\"150\" font-size=\"16\" text-anchor=\"middle\" fill=\"#64748b\">{d}</text>", 86 + i * 100)).collect();
    doc(780, 600, "", &[layer("layer1", "Calendar", &format!("    <rect width=\"780\" height=\"600\" fill=\"#f1f5f9\"/>\n    <text x=\"40\" y=\"80\" font-family=\"Arial, sans-serif\" font-size=\"40\" font-weight=\"bold\" fill=\"#1e293b\">November 2026</text>\n    <g font-family=\"Arial, sans-serif\">{heads}{cells}</g>"))], "#ffffff")
}

fn business_card() -> String {
    format!(
        r##"<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg {NS} width="90mm" height="50mm" viewBox="0 0 90 50" version="1.1">
  <sodipodi:namedview id="namedview1" pagecolor="#ffffff" inkscape:pageopacity="1" inkscape:document-units="mm"/>
  <defs id="defs1"><linearGradient id="band" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f766e"/><stop offset="1" stop-color="#14b8a6"/></linearGradient></defs>
  <g inkscape:groupmode="layer" inkscape:label="Card" id="layer1">
    <rect width="90" height="50" fill="#ffffff"/>
    <path d="M0 0H34L22 50H0Z" fill="url(#band)"/>
    <circle cx="14" cy="17" r="7" fill="none" stroke="#fff" stroke-width="1.2"/><path d="M10 17L13 20L18 14" fill="none" stroke="#fff" stroke-width="1.2"/>
    <text x="40" y="20" font-family="Arial, sans-serif" font-size="6" font-weight="bold" fill="#0f172a">Hong Gildong</text>
    <text x="40" y="26" font-family="Arial, sans-serif" font-size="3.2" fill="#0f766e">Vector Designer</text>
    <text x="40" y="36" font-family="Arial, sans-serif" font-size="2.8" fill="#475569">hello@example.com</text>
    <text x="40" y="40" font-family="Arial, sans-serif" font-size="2.8" fill="#475569">+82 10-0000-0000</text>
  </g>
</svg>
"##
    )
}

fn app_icon() -> String {
    doc(
        512,
        512,
        r##"<linearGradient id="iconBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#818cf8"/><stop offset="1" stop-color="#4338ca"/></linearGradient>
    <linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <filter id="iconShadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-opacity="0.35"/></filter>"##,
        &[layer("layer1", "Icon", "    <rect x=\"32\" y=\"32\" width=\"448\" height=\"448\" rx=\"100\" fill=\"url(#iconBg)\" filter=\"url(#iconShadow)\"/>\n    <path d=\"M70 110C70 80 90 60 130 60H382C422 60 442 80 442 110V200C340 250 170 250 70 200Z\" fill=\"url(#gloss)\"/>\n    <path d=\"M150 360C190 220 260 150 360 150\" fill=\"none\" stroke=\"#fff\" stroke-width=\"22\" stroke-linecap=\"round\"/>\n    <circle cx=\"150\" cy=\"360\" r=\"30\" fill=\"#fff\"/><circle cx=\"360\" cy=\"150\" r=\"30\" fill=\"#fff\"/><rect x=\"230\" y=\"230\" width=\"52\" height=\"52\" rx=\"8\" fill=\"#fde047\" transform=\"rotate(45 256 256)\"/>")],
        "#ffffff",
    )
}

fn weather_widget() -> String {
    doc(
        640,
        300,
        r##"<linearGradient id="wbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#6366f1"/></linearGradient>"##,
        &[
            layer("layer1", "Card", "    <rect x=\"20\" y=\"20\" width=\"600\" height=\"260\" rx=\"32\" fill=\"url(#wbg)\"/>\n    <circle cx=\"150\" cy=\"130\" r=\"50\" fill=\"#fde047\"/>\n    <path d=\"M120 190C100 190 90 176 90 162C90 146 104 136 118 138C122 118 138 106 158 106C180 106 196 122 197 142C211 143 218 154 218 165C218 179 207 190 192 190Z\" fill=\"#fff\"/>"),
            layer("layer2", "Text", "    <text x=\"300\" y=\"130\" font-family=\"Arial, sans-serif\" font-size=\"72\" font-weight=\"bold\" fill=\"#fff\">23°</text>\n    <text x=\"300\" y=\"175\" font-family=\"Arial, sans-serif\" font-size=\"24\" fill=\"#e0f2fe\">Seoul · Partly cloudy</text>\n    <text x=\"300\" y=\"220\" font-family=\"Arial, sans-serif\" font-size=\"18\" fill=\"#e0f2fe\">H 26°  L 17°  ·  Rain 10%</text>"),
        ],
        "#ffffff",
    )
}

fn underwater() -> String {
    let defs = r##"
    <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22d3ee"/><stop offset="0.45" stop-color="#0369a1"/><stop offset="1" stop-color="#082f49"/></linearGradient>
    <linearGradient id="ray" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="fishA" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fb923c"/><stop offset="1" stop-color="#facc15"/></linearGradient>"##;
    let rays: String = [120i64, 300, 470, 640].iter().enumerate().map(|(i, x)| format!("<path d=\"M{x} 0H{}L{} 600H{}Z\" fill=\"url(#ray)\"/>", x + 50, x + 140 - i as i64 * 20, x + 30 - i as i64 * 20)).collect();
    let fish = |x: i64, y: i64, s: f64, flip: bool, fill: &str| {
        format!("<g transform=\"translate({x} {y}) scale({} {})\"><path d=\"M-40 0C-20 -26 20 -26 36 0C20 26 -20 26 -40 0Z\" fill=\"{fill}\"/><path d=\"M34 0L62 -20V20Z\" fill=\"{fill}\"/><circle cx=\"-22\" cy=\"-5\" r=\"5\" fill=\"#0f172a\"/><path d=\"M-4 -18Q4 0 -4 18\" fill=\"none\" stroke=\"#fff\" stroke-width=\"3\" opacity=\"0.6\"/></g>", j(if flip { -s } else { s }), j(s))
    };
    let bubbles: String = (0..18i64).map(|i| format!("<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"none\" stroke=\"#e0f2fe\" stroke-width=\"2\" opacity=\"0.7\"/>", 560 + (i * 37) % 90, 520 - i * 28, 3 + (i % 4) * 2)).collect();
    let weeds: String = [60i64, 110, 690, 740].iter().enumerate().map(|(i, x)| format!("<path d=\"M{x} 600C{} 520 {} 470 {x} {}\" fill=\"none\" stroke=\"{}\" stroke-width=\"12\" stroke-linecap=\"round\"/>", x - 30, x + 30, 380 + i as i64 * 15, if i % 2 == 1 { "#15803d" } else { "#22c55e" })).collect();
    doc(
        800,
        600,
        defs,
        &[
            layer("layer1", "Water", &format!("    <rect width=\"800\" height=\"600\" fill=\"url(#sea)\"/>\n    <g id=\"rays\">{rays}</g>")),
            layer("layer2", "Sea bed", &format!("    <path d=\"M0 540C150 500 300 560 450 530C600 500 700 550 800 520V600H0Z\" fill=\"#fcd34d\"/>\n    {weeds}\n    <path d=\"M300 560C300 520 340 500 370 520C390 490 440 500 440 540Z\" fill=\"#f472b6\"/>")),
            layer("layer3", "Fish", &format!("    {}\n    {}\n    {}\n    <g id=\"bubbles\">{bubbles}</g>", fish(260, 220, 1.4, false, "url(#fishA)"), fish(520, 330, 1.0, true, "#38bdf8"), fish(380, 430, 0.8, false, "#a78bfa"))),
        ],
        "#082f49",
    )
}

fn flower_garden() -> String {
    let flower = |x: i64, y: i64, n: i64, rad: f64, petal: &str, core: &str| {
        let petals: String = (0..n).map(|i| format!("<ellipse cx=\"0\" cy=\"{}\" rx=\"{}\" ry=\"{}\" fill=\"{petal}\" transform=\"rotate({})\"/>", j(-rad), j(rad * 0.45), j(rad * 0.8), j((360.0 / n as f64) * i as f64))).collect();
        format!("<g transform=\"translate({x} {y})\"><path d=\"M0 0C-10 80 10 160 0 {}\" fill=\"none\" stroke=\"#15803d\" stroke-width=\"6\"/><path d=\"M0 120C30 90 60 100 70 110C50 130 20 130 0 120Z\" fill=\"#22c55e\"/>{petals}<circle r=\"{}\" fill=\"{core}\"/></g>", 600 - y, j(rad * 0.55))
    };
    let butterfly = r##"<g transform="translate(560 150) rotate(-15)"><path d="M0 0C-50 -70 -110 -30 -80 10C-110 40 -60 80 0 10Z" fill="#a855f7"/><path d="M0 0C50 -70 110 -30 80 10C110 40 60 80 0 10Z" fill="#c084fc"/><ellipse rx="6" ry="30" cy="5" fill="#3b0764"/><path d="M-3 -24Q-16 -50 -24 -52M3 -24Q16 -50 24 -52" fill="none" stroke="#3b0764" stroke-width="3"/></g>"##;
    doc(
        800,
        600,
        r##"<linearGradient id="gsky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#bae6fd"/><stop offset="1" stop-color="#f0fdf4"/></linearGradient>"##,
        &[
            layer("layer1", "Sky", "    <rect width=\"800\" height=\"600\" fill=\"url(#gsky)\"/>\n    <circle cx=\"110\" cy=\"100\" r=\"50\" fill=\"#fde047\"/>\n    <path d=\"M0 470C200 430 500 500 800 450V600H0Z\" fill=\"#86efac\"/>"),
            layer("layer2", "Flowers", &format!("    {}\n    {}\n    {}\n    {}", flower(170, 330, 8, 40.0, "#f472b6", "#fde047"), flower(330, 260, 12, 46.0, "#fb923c", "#7c2d12"), flower(500, 350, 6, 38.0, "#60a5fa", "#fef9c3"), flower(660, 300, 10, 42.0, "#f87171", "#facc15"))),
            layer("layer3", "Butterfly", &format!("    {butterfly}")),
        ],
        "#f0fdf4",
    )
}

fn web_banner() -> String {
    let defs = r##"<linearGradient id="bannerBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4f46e5"/><stop offset="1" stop-color="#db2777"/></linearGradient>
    <filter id="btnShadow" x="-20%" y="-40%" width="140%" height="200%"><feDropShadow dx="0" dy="6" stdDeviation="6" flood-opacity="0.3"/></filter>"##;
    let dots: String = (0..40i64).map(|i| format!("<circle cx=\"{}\" cy=\"{}\" r=\"4\" fill=\"#fff\" opacity=\"0.25\"/>", 900 + (i % 8) * 28, 40 + (i / 8) * 28)).collect();
    doc(
        1200,
        400,
        defs,
        &[
            layer("layer1", "Background", &format!("    <rect width=\"1200\" height=\"400\" fill=\"url(#bannerBg)\"/>\n    <circle cx=\"1080\" cy=\"380\" r=\"220\" fill=\"#fff\" opacity=\"0.08\"/>\n    <circle cx=\"960\" cy=\"300\" r=\"120\" fill=\"#fff\" opacity=\"0.08\"/>\n    <g id=\"dots\">{dots}</g>")),
            layer("layer2", "Copy", "    <text x=\"80\" y=\"150\" font-family=\"Arial, sans-serif\" font-size=\"64\" font-weight=\"bold\" fill=\"#fff\">Design in vectors</text>\n    <text x=\"80\" y=\"205\" font-family=\"Arial, sans-serif\" font-size=\"26\" fill=\"#e0e7ff\">Sharp at every size — logos, icons and illustrations</text>\n    <g filter=\"url(#btnShadow)\"><rect x=\"80\" y=\"250\" width=\"220\" height=\"60\" rx=\"30\" fill=\"#fff\"/><text x=\"190\" y=\"289\" font-family=\"Arial, sans-serif\" font-size=\"22\" font-weight=\"bold\" fill=\"#4f46e5\" text-anchor=\"middle\">Get started</text></g>\n    <rect x=\"320\" y=\"250\" width=\"200\" height=\"60\" rx=\"30\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2\"/><text x=\"420\" y=\"289\" font-family=\"Arial, sans-serif\" font-size=\"22\" fill=\"#fff\" text-anchor=\"middle\">Learn more</text>"),
        ],
        "#4f46e5",
    )
}

fn event_ticket() -> String {
    let holes: String = (0..12i64).map(|k| format!("<circle cx=\"560\" cy=\"{}\" r=\"4\" fill=\"#f1f5f9\"/>", 40 + k * 20)).collect();
    doc(
        800,
        300,
        r##"<linearGradient id="ticketBg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0f172a"/><stop offset="1" stop-color="#312e81"/></linearGradient>
    <clipPath id="ticketShape"><path d="M20 20H780V130A20 20 0 0 0 780 170V280H20V170A20 20 0 0 0 20 130Z"/></clipPath>"##,
        &[
            layer("layer1", "Ticket", &format!("    <g clip-path=\"url(#ticketShape)\"><rect x=\"20\" y=\"20\" width=\"760\" height=\"260\" fill=\"url(#ticketBg)\"/><rect x=\"560\" y=\"20\" width=\"220\" height=\"260\" fill=\"#facc15\"/><path d=\"M60 280L260 20H330L130 280Z\" fill=\"#fff\" opacity=\"0.05\"/></g>\n    <g id=\"perforation\">{holes}</g>")),
            layer("layer2", "Text", "    <text x=\"60\" y=\"80\" font-family=\"Arial, sans-serif\" font-size=\"18\" letter-spacing=\"4\" fill=\"#a5b4fc\">LIVE IN CONCERT</text>\n    <text x=\"60\" y=\"150\" font-family=\"Arial, sans-serif\" font-size=\"56\" font-weight=\"bold\" fill=\"#fff\">Night Waves</text>\n    <text x=\"60\" y=\"200\" font-family=\"Arial, sans-serif\" font-size=\"20\" fill=\"#e2e8f0\">Sat 12 Dec 2026 · 19:30 · Hall A</text>\n    <text x=\"60\" y=\"245\" font-family=\"Arial, sans-serif\" font-size=\"16\" fill=\"#94a3b8\">Row F · Seat 21</text>\n    <text x=\"670\" y=\"110\" font-family=\"Arial, sans-serif\" font-size=\"18\" font-weight=\"bold\" fill=\"#0f172a\" text-anchor=\"middle\">ADMIT ONE</text>\n    <text x=\"670\" y=\"175\" font-family=\"Arial, sans-serif\" font-size=\"48\" font-weight=\"bold\" fill=\"#0f172a\" text-anchor=\"middle\">F21</text>\n    <text x=\"670\" y=\"230\" font-family=\"monospace\" font-size=\"16\" fill=\"#0f172a\" text-anchor=\"middle\">No. 004217</text>"),
        ],
        "#f1f5f9",
    )
}

fn line_chart() -> String {
    let values = [32.0, 45.0, 41.0, 58.0, 64.0, 60.0, 78.0, 85.0, 80.0, 96.0, 104.0, 118.0];
    let months = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
    let x = |i: usize| 90 + i as i64 * 56;
    let y = |v: f64| 420.0 - v * 2.8;
    let line: String = values.iter().enumerate().map(|(i, v)| format!("{}{} {}", if i > 0 { "L" } else { "M" }, x(i), j(r(y(*v))))).collect();
    let mut grid = String::new();
    let mut v = 0.0;
    while v <= 120.0 {
        grid += &format!("<line x1=\"80\" y1=\"{}\" x2=\"720\" y2=\"{}\" stroke=\"#e2e8f0\"/><text x=\"70\" y=\"{}\" font-size=\"13\" text-anchor=\"end\" fill=\"#64748b\">{}</text>", j(r(y(v))), j(r(y(v))), j(r(y(v)) + 5.0), j(v));
        v += 30.0;
    }
    let points: String = values.iter().enumerate().map(|(i, v)| format!("<circle cx=\"{}\" cy=\"{}\" r=\"5\" fill=\"#fff\" stroke=\"#0ea5e9\" stroke-width=\"3\"/>", x(i), j(r(y(*v))))).collect();
    let labels: String = months.iter().enumerate().map(|(i, m)| format!("<text x=\"{}\" y=\"445\" font-size=\"13\" text-anchor=\"middle\" fill=\"#64748b\">{m}</text>", x(i))).collect();
    doc(
        760,
        480,
        r##"<linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0ea5e9" stop-opacity="0.35"/><stop offset="1" stop-color="#0ea5e9" stop-opacity="0"/></linearGradient>"##,
        &[
            layer("layer1", "Axes", &format!("    <g font-family=\"Arial, sans-serif\">{grid}{labels}<text x=\"80\" y=\"50\" font-size=\"24\" font-weight=\"bold\" fill=\"#0f172a\">Monthly visitors (thousands)</text></g>")),
            layer("layer2", "Data", &format!("    <path d=\"{line}L{} 420L{} 420Z\" fill=\"url(#area)\"/>\n    <path d=\"{line}\" fill=\"none\" stroke=\"#0ea5e9\" stroke-width=\"4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n    <g id=\"points\">{points}</g>", x(11), x(0))),
        ],
        "#ffffff",
    )
}

fn timeline() -> String {
    let events = [("2019", "Idea", "#f43f5e"), ("2020", "First sketch", "#f97316"), ("2022", "Prototype", "#eab308"), ("2024", "Launch", "#22c55e"), ("2025", "1 million users", "#0ea5e9"), ("2026", "Version 2", "#8b5cf6")];
    let body: String = events
        .iter()
        .enumerate()
        .map(|(i, (year, text, color))| {
            let cx = 90 + i as i64 * 124;
            let up = i % 2 == 0;
            let ty: i64 = if up { 130 } else { 290 };
            format!("<line x1=\"{cx}\" y1=\"210\" x2=\"{cx}\" y2=\"{}\" stroke=\"{color}\" stroke-width=\"3\"/><circle cx=\"{cx}\" cy=\"210\" r=\"14\" fill=\"#fff\" stroke=\"{color}\" stroke-width=\"5\"/><rect x=\"{}\" y=\"{}\" width=\"112\" height=\"34\" rx=\"17\" fill=\"{color}\"/><text x=\"{cx}\" y=\"{}\" font-size=\"18\" font-weight=\"bold\" text-anchor=\"middle\" fill=\"#fff\">{year}</text><text x=\"{cx}\" y=\"{}\" font-size=\"15\" text-anchor=\"middle\" fill=\"#334155\">{text}</text>", if up { 160 } else { 260 }, cx - 56, ty - 30, ty - 7, if up { ty - 42 } else { ty + 26 })
        })
        .collect();
    doc(
        780,
        380,
        "",
        &[
            layer("layer1", "Line", "    <rect width=\"780\" height=\"380\" fill=\"#f8fafc\"/>\n    <line x1=\"40\" y1=\"210\" x2=\"740\" y2=\"210\" stroke=\"#cbd5e1\" stroke-width=\"6\" stroke-linecap=\"round\"/>\n    <text x=\"40\" y=\"50\" font-family=\"Arial, sans-serif\" font-size=\"26\" font-weight=\"bold\" fill=\"#0f172a\">Our story</text>"),
            layer("layer2", "Events", &format!("    <g font-family=\"Arial, sans-serif\">{body}</g>")),
        ],
        "#ffffff",
    )
}

fn circuit() -> String {
    let resistor = |x: i64, y: i64| format!("<path d=\"M{x} {y}h20l6 -12l12 24l12 -24l12 24l12 -24l12 24l6 -12h20\" fill=\"none\" stroke=\"#0f172a\" stroke-width=\"3\" stroke-linejoin=\"round\"/>");
    doc(
        720,
        440,
        r##"<pattern id="board" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="#dbeafe" stroke-width="1"/></pattern>"##,
        &[
            layer("layer1", "Paper", "    <rect width=\"720\" height=\"440\" fill=\"url(#board)\"/>"),
            layer("layer2", "Wires", "    <path d=\"M120 120H260M372 120H480V180M480 260V320H120V250M120 190V120\" fill=\"none\" stroke=\"#0f172a\" stroke-width=\"3\"/>\n    <path d=\"M480 120H600V180M600 260V320H480\" fill=\"none\" stroke=\"#0f172a\" stroke-width=\"3\"/>\n    <circle cx=\"480\" cy=\"120\" r=\"5\" fill=\"#0f172a\"/><circle cx=\"480\" cy=\"320\" r=\"5\" fill=\"#0f172a\"/>"),
            layer("layer3", "Parts", &format!("    {}\n    <path d=\"M100 190H140M108 202H132M100 214H140M108 226H132M100 238H140M108 250H132\" stroke=\"#0f172a\" stroke-width=\"3\"/>\n    <path d=\"M460 180H500M460 196H500\" stroke=\"#0f172a\" stroke-width=\"4\"/><path d=\"M480 196V260\" stroke=\"#0f172a\" stroke-width=\"3\"/>\n    <path d=\"M584 180L616 180L600 212Z M584 212H616\" fill=\"#f43f5e\" stroke=\"#0f172a\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M600 212V260\" stroke=\"#0f172a\" stroke-width=\"3\"/><path d=\"M624 186L644 170M630 198L650 182\" stroke=\"#f43f5e\" stroke-width=\"2.5\" stroke-linecap=\"round\"/>", resistor(256, 120))),
            layer("layer4", "Labels", "    <g font-family=\"Arial, sans-serif\" font-size=\"16\" fill=\"#1d4ed8\"><text x=\"296\" y=\"100\">R1 220 Ω</text><text x=\"40\" y=\"226\">9 V</text><text x=\"390\" y=\"196\">C1 10 µF</text><text x=\"630\" y=\"230\">D1 LED</text><text x=\"40\" y=\"60\" font-size=\"22\" font-weight=\"bold\" fill=\"#0f172a\">LED circuit</text></g>"),
        ],
        "#eff6ff",
    )
}

fn gears() -> String {
    #[allow(clippy::too_many_arguments)]
    fn gear(cx: f64, cy: f64, teeth: f64, outer: f64, inner: f64, hole: f64, fill: &str, rot: f64) -> String {
        let step = 360.0 / teeth;
        let mut pts = Vec::new();
        for i in 0..teeth as i64 {
            let a = rot + i as f64 * step;
            for (da, rr) in [(-step * 0.32, inner), (-step * 0.18, outer), (step * 0.18, outer), (step * 0.32, inner)] {
                let p = polar(cx, cy, rr, a + da);
                pts.push(format!("{},{}", j(r(p.0)), j(r(p.1))));
            }
        }
        format!(
            "<g><polygon points=\"{}\" fill=\"{fill}\" stroke=\"#1e293b\" stroke-width=\"3\" stroke-linejoin=\"round\"/><circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"#f8fafc\" stroke=\"#1e293b\" stroke-width=\"3\"/><path d=\"M{} {}h{}v{}h-{}Z\" fill=\"#1e293b\"/></g>",
            pts.join(" "), j(cx), j(cy), j(hole), j(cx - hole * 0.25), j(cy - hole), j(hole * 0.5), j(hole * 0.3), j(hole * 0.5)
        )
    }
    doc(
        720,
        480,
        r#"<filter id="gearShadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="4" dy="6" stdDeviation="4" flood-opacity="0.25"/></filter>"#,
        &[
            layer("layer1", "Back", "    <rect width=\"720\" height=\"480\" fill=\"#f8fafc\"/>\n    <text x=\"40\" y=\"56\" font-family=\"Arial, sans-serif\" font-size=\"24\" font-weight=\"bold\" fill=\"#0f172a\">Gear train  2 : 1</text>"),
            layer("layer2", "Gears", &format!("    <g filter=\"url(#gearShadow)\">{}{}{}</g>", gear(250.0, 270.0, 20.0, 150.0, 128.0, 30.0, "#f59e0b", 0.0), gear(476.0, 196.0, 10.0, 80.0, 58.0, 20.0, "#38bdf8", 18.0), gear(560.0, 370.0, 8.0, 66.0, 46.0, 16.0, "#a3e635", 4.0))),
        ],
        "#ffffff",
    )
}

// ───────────────────────── the list

#[derive(Serialize, Clone, Debug)]
pub struct Sample {
    pub id: &'static str,
    pub group: &'static str,
    pub file: &'static str,
    /// [name, description] in Korean and in English.
    pub ko: [&'static str; 2],
    pub en: [&'static str; 2],
    pub icon: &'static str,
}

type Make = fn() -> String;

const LIST: &[(&str, &str, &str, Make, &str, &str, &str, &str)] = &[
    ("landscape", "art", "landscape.svg", landscape, "노을 풍경", "Sunset landscape", "그라데이션 하늘, 언덕, 호수", "Gradient sky, hills and a lake"),
    ("nightCity", "art", "night-city.svg", night_city, "밤의 도시", "Night city", "별, 달, 불 켜진 창문", "Stars, the moon and lit windows"),
    ("mandala", "art", "mandala.svg", mandala, "만다라", "Mandala", "회전 변환으로 만든 꽃잎", "Petals made by rotation"),
    ("robot", "art", "robot.svg", robot, "로봇", "Robot", "기본 도형과 금속 그라데이션", "Basic shapes and a metal gradient"),
    ("cat", "art", "cat.svg", cat, "고양이", "Cat", "경로와 타원으로 그린 얼굴", "A face of paths and ellipses"),
    ("poster", "art", "geometric-poster.svg", geometric_poster, "기하 포스터", "Geometric poster", "원·사각형·삼각형 격자", "A grid of circles, squares and triangles"),
    ("underwater", "art", "underwater.svg", underwater, "바닷속", "Under the sea", "빛줄기, 물고기, 물방울", "Light rays, fish and bubbles"),
    ("garden", "art", "flower-garden.svg", flower_garden, "꽃밭과 나비", "Flower garden", "회전 복사한 꽃잎과 나비", "Rotated petals and a butterfly"),
    ("logo", "design", "logo-badge.svg", logo_badge, "로고 배지", "Logo badge", "경로 위의 글자와 그림자", "Text on a path and a shadow"),
    ("icons", "design", "icon-set.svg", icon_set, "아이콘 모음", "Icon set", "심볼과 복제(use)", "Symbols and clones (use)"),
    ("appIcon", "design", "app-icon.svg", app_icon, "앱 아이콘", "App icon", "광택과 그림자가 있는 512 px 아이콘", "A 512 px icon with gloss and shadow"),
    ("card", "design", "business-card.svg", business_card, "명함", "Business card", "90 × 50 mm 인쇄용", "90 × 50 mm for print"),
    ("greeting", "design", "greeting-card.svg", greeting_card, "감사 카드", "Greeting card", "하트와 색종이", "A heart and confetti"),
    ("weather", "design", "weather-widget.svg", weather_widget, "날씨 위젯", "Weather widget", "둥근 카드 UI", "A rounded card UI"),
    ("banner", "design", "web-banner.svg", web_banner, "웹 배너", "Web banner", "1200 × 400 머리 그림과 버튼", "A 1200 × 400 hero with buttons"),
    ("ticket", "design", "event-ticket.svg", event_ticket, "공연 티켓", "Event ticket", "클립 모양과 절취선", "A clipped shape and a perforation"),
    ("bars", "data", "bar-chart.svg", bar_chart, "막대 그래프", "Bar chart", "축·격자·화살표 마커", "Axes, grid and arrow markers"),
    ("pie", "data", "pie-chart.svg", pie_chart, "원 그래프", "Pie chart", "호(arc)로 만든 조각과 범례", "Arc slices and a legend"),
    ("steps", "data", "infographic.svg", infographic, "단계 인포그래픽", "Step infographic", "화살표 띠와 번호", "Chevrons and numbers"),
    ("flow", "data", "flowchart.svg", flowchart, "순서도", "Flowchart", "판단·처리 도형과 연결선", "Decision and process shapes with connectors"),
    ("calendar", "data", "calendar.svg", calendar, "달력", "Calendar", "격자 배치와 강조", "A grid layout and a highlight"),
    ("map", "data", "map.svg", map, "지도", "Map", "강, 길, 위치 표시", "A river, a road and pins"),
    ("line", "data", "line-chart.svg", line_chart, "꺾은선 그래프", "Line chart", "선, 점, 그라데이션 영역", "A line, points and a gradient area"),
    ("timeline", "data", "timeline.svg", timeline, "연표", "Timeline", "위아래로 번갈아 놓은 사건", "Events placed above and below"),
    ("technical", "tech", "technical-drawing.svg", technical, "기계 도면", "Technical drawing", "해칭 패턴과 치수선", "A hatch pattern and dimension lines"),
    ("floorplan", "tech", "floor-plan.svg", floor_plan, "평면도", "Floor plan", "벽, 문, 방 이름", "Walls, a door and room names"),
    ("typography", "tech", "typography.svg", typography, "글자 디자인", "Typography", "그라데이션 글자와 경로 위 글자", "Gradient lettering and text on a path"),
    ("patterns", "tech", "patterns.svg", pattern_tiles, "패턴 채우기", "Pattern fills", "점·줄무늬·체크·물결", "Dots, stripes, checks and waves"),
    ("clipmask", "tech", "clip-and-mask.svg", clip_mask, "클립과 마스크", "Clip and mask", "원으로 자르기, 그라데이션으로 가리기", "Clipped by a circle, faded by a gradient"),
    ("filters", "tech", "filters.svg", filters, "필터 효과", "Filter effects", "흐림·그림자·빛·거칠게·흑백·색조", "Blur, shadow, glow, rough, grey and hue"),
    ("circuit", "tech", "circuit.svg", circuit, "회로도", "Circuit diagram", "저항·전지·축전기·LED 기호", "Resistor, battery, capacitor and LED symbols"),
    ("gears", "tech", "gears.svg", gears, "톱니바퀴", "Gears", "계산으로 만든 톱니와 그림자", "Computed teeth and a shadow"),
];

fn icon_of(group: &str) -> &'static str {
    match group {
        "art" => "brush",
        "design" => "logoBadge",
        "data" => "chartBar",
        _ => "ruler",
    }
}

/// Every sample in start-page order.
pub fn list() -> Vec<Sample> {
    LIST.iter().map(|&(id, group, file, _, ko, en, ko_tip, en_tip)| Sample { id, group, file, ko: [ko, ko_tip], en: [en, en_tip], icon: icon_of(group) }).collect()
}

/// The SVG text of a sample (None for an unknown id).
pub fn make(id: &str) -> Option<String> {
    LIST.iter().find(|s| s.0 == id).map(|s| (s.3)())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn every_sample_is_well_formed_svg_with_unique_ids() {
        let all = list();
        assert_eq!(all.len(), 32);
        assert_eq!(all.iter().map(|s| s.id).collect::<HashSet<_>>().len(), 32);
        assert_eq!(all.iter().map(|s| s.file).collect::<HashSet<_>>().len(), 32);
        for s in &all {
            let text = make(s.id).unwrap();
            assert!(text.starts_with("<?xml") && text.trim_end().ends_with("</svg>"), "{}", s.id);
            assert!(crate::svgtext::check(&text).is_ok(), "{} does not parse", s.id);
            let opens = text.matches("<g").count();
            let closes = text.matches("</g>").count() + text.matches("/>").count();
            assert!(closes >= opens, "{}", s.id);
        }
        assert!(make("nope").is_none());
    }

    #[test]
    fn numbers_are_written_like_javascript() {
        // (i % 3) * 0.6 + 0.6 for i = 2 is 1.7999999999999998 in both languages.
        assert!(make("nightCity").unwrap().contains("r=\"1.7999999999999998\""));
        assert!(make("garden").unwrap().contains("rx=\"20.7\""));
    }
}
