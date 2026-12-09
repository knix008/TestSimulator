//! `cargo xtask icons`: the icons rendered (resvg) into everything the build needs —
//!   assets/icon.svg     → assets/icon.png (1024²), public/icon.png (web favicon), src-tauri/icons/*
//!                         (cargo tauri icon), assets/icon.ico / icon.icns / icon-256.png
//!   assets/project.svg  → assets/project.png, src-tauri/icons/project.png (256²), project.ico, project.icns
//!                         (the .mapd project document icon)
//!   assets/template.svg → the same for template.* (the .mapdt template icon)
//!   installer pictures  → src-tauri/windows/installerHeader.bmp (150×57), installerSidebar.bmp (164×314)
use crate::util::{self, root};
use anyhow::{anyhow, Context, Result};
use resvg::{tiny_skia, usvg};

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
    pixmap
        .pixels()
        .iter()
        .flat_map(|p| {
            let c = p.demultiply();
            [c.red(), c.green(), c.blue(), c.alpha()]
        })
        .collect()
}

fn png(pixmap: &tiny_skia::Pixmap) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, pixmap.width(), pixmap.height());
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.write_header()?.write_image_data(&rgba(pixmap))?;
    }
    Ok(out)
}

/// 24-bit bottom-up BMP, the format NSIS expects.
fn bmp(pixmap: &tiny_skia::Pixmap) -> Vec<u8> {
    let (w, h) = (pixmap.width() as usize, pixmap.height() as usize);
    let row = (w * 3).div_ceil(4) * 4;
    let mut b = vec![0u8; 54 + row * h];
    b[0..2].copy_from_slice(b"BM");
    let total = b.len() as u32;
    b[2..6].copy_from_slice(&total.to_le_bytes());
    b[10..14].copy_from_slice(&54u32.to_le_bytes());
    b[14..18].copy_from_slice(&40u32.to_le_bytes());
    b[18..22].copy_from_slice(&(w as i32).to_le_bytes());
    b[22..26].copy_from_slice(&(h as i32).to_le_bytes());
    b[26..28].copy_from_slice(&1u16.to_le_bytes());
    b[28..30].copy_from_slice(&24u16.to_le_bytes());
    b[34..38].copy_from_slice(&((row * h) as u32).to_le_bytes());
    let px = rgba(pixmap);
    for y in 0..h {
        for x in 0..w {
            let s = (y * w + x) * 4;
            let t = 54 + (h - 1 - y) * row + x * 3;
            b[t] = px[s + 2];
            b[t + 1] = px[s + 1];
            b[t + 2] = px[s];
        }
    }
    b
}

fn tauri_icon(source: &std::path::Path, output: Option<&std::path::Path>) -> Result<()> {
    let mut args = vec!["tauri".to_string(), "icon".into(), source.to_string_lossy().into_owned()];
    if let Some(out) = output {
        args.push("--output".into());
        args.push(out.to_string_lossy().into_owned());
    }
    let status = util::command("cargo").args(&args).current_dir(root()).status().context("cargo tauri icon (install it with `cargo install tauri-cli --version ^2`)")?;
    if !status.success() {
        anyhow::bail!("cargo tauri icon failed ({status})");
    }
    Ok(())
}

pub fn icons() -> Result<()> {
    let root = root();
    let opt = options();
    let assets = root.join("assets");
    let icons = root.join("src-tauri").join("icons");
    let svg = std::fs::read_to_string(assets.join("icon.svg"))?;

    let icon = render(&svg, 1024, 1024, &opt)?;
    let png_path = assets.join("icon.png");
    std::fs::write(&png_path, png(&icon)?)?;
    std::fs::create_dir_all(root.join("public"))?;
    std::fs::copy(&png_path, root.join("public").join("icon.png"))?;

    // The installer pictures: a white header with the icon on the right; a sidebar with a gradient,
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
  <defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="164" y2="314"><stop offset="0" stop-color="#8fb0ff"/><stop offset="1" stop-color="#2a2b9c"/></linearGradient></defs>
  <rect width="164" height="314" fill="url(#g)"/>
  <g font-family="Segoe UI, sans-serif" text-anchor="middle" fill="#ffffff">
    <text x="82" y="186" font-size="19" font-weight="bold">MyAppDesigner</text>
    <text x="82" y="208" font-size="12" fill-opacity="0.85">App &amp; UI design</text>
    <text x="82" y="290" font-size="12" fill-opacity="0.85">SHKWON</text>
  </g>
</svg>"##;
        let mut p = render(back, 164, 314, &opt)?;
        let big = render(&svg, 120, 120, &opt)?;
        p.draw_pixmap(22, 34, big.as_ref(), &tiny_skia::PixmapPaint::default(), tiny_skia::Transform::identity(), None);
        p
    };
    let windows = root.join("src-tauri").join("windows");
    std::fs::create_dir_all(&windows)?;
    std::fs::write(windows.join("installerHeader.bmp"), bmp(&header))?;
    std::fs::write(windows.join("installerSidebar.bmp"), bmp(&sidebar))?;

    tauri_icon(&png_path, None)?;
    // The desktop app does not need the mobile icon sets `tauri icon` also writes.
    for mobile in ["android", "ios"] {
        let _ = std::fs::remove_dir_all(icons.join(mobile));
    }
    // Nor the Windows Store (appx) logos: the bundle lists only the icons in tauri.conf.json.
    for entry in std::fs::read_dir(&icons)?.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if (name.starts_with("Square") && name.ends_with("Logo.png")) || name == "StoreLogo.png" {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    std::fs::copy(icons.join("icon.ico"), assets.join("icon.ico"))?;
    std::fs::copy(icons.join("icon.icns"), assets.join("icon.icns"))?;
    std::fs::copy(icons.join("128x128@2x.png"), assets.join("icon-256.png"))?;

    // File-type icons: tauri icon into a scratch folder, then keep .ico / .icns / 256 px PNG.
    for name in ["project", "template"] {
        let svg = std::fs::read_to_string(assets.join(format!("{name}.svg")))?;
        let source = assets.join(format!("{name}.png"));
        std::fs::write(&source, png(&render(&svg, 1024, 1024, &opt)?)?)?;
        let scratch = util::temp_dir(&format!("myappdesigner-{name}-icon-"))?;
        tauri_icon(&source, Some(&scratch))?;
        std::fs::copy(scratch.join("icon.ico"), icons.join(format!("{name}.ico")))?;
        std::fs::copy(scratch.join("icon.icns"), icons.join(format!("{name}.icns")))?;
        std::fs::write(icons.join(format!("{name}.png")), png(&render(&svg, 256, 256, &opt)?)?)?;
        let _ = std::fs::remove_dir_all(&scratch);
    }
    println!("assets/icon.png·project.png·template.png, icon.ico·icns·256, src-tauri/icons/* (project.*, template.*), public/icon.png and the installer BMPs are written");
    Ok(())
}
