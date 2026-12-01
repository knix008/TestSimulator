//! `cargo xtask icons`: assets/icon.svg rendered (resvg) into everything the build needs —
//!   assets/icon.png (1024²), public/icon.png (web favicon), src-tauri/icons/* (cargo tauri icon),
//!   assets/icon.ico / icon.icns / icon-256.png, and the installer pictures
//!   src-tauri/windows/installerHeader.bmp (150×57) and installerSidebar.bmp (164×314).
//! `cargo xtask guide-images`: the pictures of the user's guide (doc/images/{ko,en}/*.webp), taken from
//!   the real web app in a headless Edge / Chrome.
use crate::cdp::{lit, Browser, Mods};
use crate::serve::{self, Site};
use crate::util::{self, root};
use crate::web;
use anyhow::{anyhow, Context, Result};
use resvg::{tiny_skia, usvg};
use serde_json::json;

fn options() -> usvg::Options<'static> {
    let mut opt = usvg::Options::default();
    opt.fontdb_mut().load_system_fonts();
    opt
}

/// An SVG text rendered into a w × h picture (scaled to fit).
fn render(svg: &str, w: u32, h: u32, opt: &usvg::Options) -> Result<tiny_skia::Pixmap> {
    let tree = usvg::Tree::from_str(svg, opt)?;
    let mut pixmap = tiny_skia::Pixmap::new(w, h).ok_or_else(|| anyhow!("empty picture"))?;
    let size = tree.size();
    let k = (w as f32 / size.width()).min(h as f32 / size.height());
    resvg::render(&tree, tiny_skia::Transform::from_scale(k, k), &mut pixmap.as_mut());
    Ok(pixmap)
}

/// Straight (not premultiplied) RGBA bytes.
fn rgba(pixmap: &tiny_skia::Pixmap) -> Vec<u8> {
    pixmap.pixels().iter().flat_map(|p| {
        let c = p.demultiply();
        [c.red(), c.green(), c.blue(), c.alpha()]
    }).collect()
}

pub fn icons() -> Result<()> {
    let root = root();
    let opt = options();
    let svg = std::fs::read_to_string(root.join("assets").join("icon.svg"))?;
    let icon = render(&svg, 1024, 1024, &opt)?;
    let png = svgcore::raster::encode_png(&rgba(&icon), 1024, 1024).map_err(|e| anyhow!(e))?;
    let png_path = root.join("assets").join("icon.png");
    std::fs::write(&png_path, &png)?;
    std::fs::create_dir_all(root.join("public"))?;
    std::fs::write(root.join("public").join("icon.png"), &png)?;

    // The installer pictures: a white header with the icon on the right, a sidebar with a gradient,
    // the icon and the name.
    let header = {
        let mut p = tiny_skia::Pixmap::new(150, 57).unwrap();
        p.fill(tiny_skia::Color::WHITE);
        let small = render(&svg, 47, 47, &opt)?;
        p.draw_pixmap(100, 5, small.as_ref(), &tiny_skia::PixmapPaint::default(), tiny_skia::Transform::identity(), None);
        p
    };
    let sidebar = {
        let back = r##"<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9db8ff"/><stop offset="1" stop-color="#2a1f8f"/></linearGradient></defs>
  <rect width="164" height="314" fill="url(#g)"/>
  <g font-family="Segoe UI, Arial, sans-serif" text-anchor="middle" fill="#ffffff">
    <text x="82" y="186" font-size="19" font-weight="bold">MySVGEditor</text>
    <text x="82" y="208" font-size="12" fill-opacity="0.85">Vector graphics · SVG</text>
    <text x="82" y="290" font-size="12">SHKWON</text>
  </g>
</svg>"##;
        let mut p = render(back, 164, 314, &opt)?;
        let big = render(&svg, 120, 120, &opt)?;
        p.draw_pixmap(22, 34, big.as_ref(), &tiny_skia::PixmapPaint::default(), tiny_skia::Transform::identity(), None);
        p
    };
    let windows = root.join("src-tauri").join("windows");
    std::fs::create_dir_all(&windows)?;
    std::fs::write(windows.join("installerHeader.bmp"), svgcore::raster::encode_bmp(&rgba(&header), 150, 57).map_err(|e| anyhow!(e))?)?;
    std::fs::write(windows.join("installerSidebar.bmp"), svgcore::raster::encode_bmp(&rgba(&sidebar), 164, 314).map_err(|e| anyhow!(e))?)?;

    util::run("cargo", &["tauri", "icon", &png_path.to_string_lossy()], &root).context("cargo tauri icon")?;
    let icons = root.join("src-tauri").join("icons");
    // The desktop app does not need the mobile icon sets `tauri icon` also writes.
    for mobile in ["android", "ios"] {
        let _ = std::fs::remove_dir_all(icons.join(mobile));
    }
    std::fs::copy(icons.join("icon.ico"), root.join("assets").join("icon.ico"))?;
    std::fs::copy(icons.join("icon.icns"), root.join("assets").join("icon.icns"))?;
    std::fs::copy(icons.join("128x128@2x.png"), root.join("assets").join("icon-256.png"))?;
    println!("assets/icon.png, icon.ico·icns·256, src-tauri/icons/*, public/icon.png and the installer BMPs are written");
    Ok(())
}

pub fn guide_images() -> Result<()> {
    web::build()?;
    let server = serve::start(Site::Folder(root().join("dist")), 0)?;
    let url = server.url.clone();
    let (_browser, mut page) = Browser::launch(1280, 800)?;
    let mut count = 0;
    for language in ["ko", "en"] {
        let dir = root().join("doc").join("images").join(language);
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir)?;
        let href = page.eval("return location.href;")?;
        if !href.as_str().unwrap_or("").starts_with(&url) {
            page.goto_app(&url)?;
        }
        let settings = json!({ "language": language, "theme": "light", "animationSpeed": 0 }).to_string();
        page.eval(&format!("localStorage.clear(); localStorage.setItem('mysvgeditor.settings', {}); return true;", lit(&settings)))?;
        page.goto_app(&url)?;
        crate::cdp::sleep(1500);
        let mut shot = |page: &mut crate::cdp::Page, name: &str, selector: Option<&str>, pad: f64| -> Result<()> {
            let clip = match selector {
                None => None,
                Some(sel) => {
                    let r = page.eval(&format!("const el = document.querySelector({}); if (!el) return null; const r = el.getBoundingClientRect(); return {{ x: r.left, y: r.top, width: r.width, height: r.height }};", lit(sel)))?;
                    if r.is_null() {
                        anyhow::bail!("{name}: no {sel}");
                    }
                    let (x, y, w, h) = (r["x"].as_f64().unwrap_or(0.0), r["y"].as_f64().unwrap_or(0.0), r["width"].as_f64().unwrap_or(0.0), r["height"].as_f64().unwrap_or(0.0));
                    Some(((x - pad).max(0.0), (y - pad).max(0.0), (w + 2.0 * pad).min(1280.0), (h + 2.0 * pad).min(800.0)))
                }
            };
            let bytes = page.screenshot("webp", clip)?;
            std::fs::write(dir.join(format!("{name}.webp")), bytes)?;
            count += 1;
            Ok(())
        };
        let app = |page: &mut crate::cdp::Page, body: &str| page.eval(&format!("const app = window.__mysvgeditor; const doc = app.activeDoc(); {body}"));
        shot(&mut page, "start", None, 0.0)?;
        app(&mut page, "await app.openSample('cat'); return true;")?;
        crate::cdp::sleep(800);
        app(&mut page, "app.updateSettings({ leftTab: 'layers', rightTab: 'props', bottomOpen: false }); return true;")?;
        crate::cdp::sleep(300);
        shot(&mut page, "window", None, 0.0)?;
        shot(&mut page, "toolbox", Some("#toolbox"), 0.0)?;
        shot(&mut page, "palette", Some("#palette-bar"), 0.0)?;
        // A selected path with its handles, then the same path in the node tool.
        app(&mut page, "const p = doc.svg.querySelector('path'); app.select([p]); return true;")?;
        crate::cdp::sleep(300);
        shot(&mut page, "select", Some("#canvas-slot"), 0.0)?;
        shot(&mut page, "properties", Some("#right-panel"), 0.0)?;
        shot(&mut page, "layers", Some("#left-panel-body"), 0.0)?;
        app(&mut page, "app.setTool('node'); return true;")?;
        crate::cdp::sleep(300);
        shot(&mut page, "nodes", Some("#canvas-slot"), 0.0)?;
        app(&mut page, "app.setTool('select'); app.select([]); app.updateSettings({ leftTab: 'symbols' }); return true;")?;
        crate::cdp::sleep(400);
        shot(&mut page, "symbols", Some("#left-panel-body"), 0.0)?;
        app(&mut page, "app.updateSettings({ leftTab: 'layers', bottomOpen: true, bottomTab: 'source' }); return true;")?;
        crate::cdp::sleep(600);
        shot(&mut page, "source", None, 0.0)?;
        app(&mut page, "app.updateSettings({ bottomOpen: false }); return true;")?;
        for (command, name) in [("exportDialog", "export"), ("print", "print"), ("settings", "settings")] {
            app(&mut page, &format!("app.run('{command}'); return true;"))?;
            crate::cdp::sleep(if command == "print" { 1800 } else { 700 });
            shot(&mut page, name, Some(".popup"), 0.0)?;
            page.key("Escape", Mods::NONE)?;
            crate::cdp::sleep(300);
        }
    }
    println!("doc/images/: {count} pictures");
    Ok(())
}
