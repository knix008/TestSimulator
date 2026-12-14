//! `cargo xtask icons`: assets/icon.svg rendered (resvg) into everything the build needs —
//!   assets/icon.png (1024²), assets/icon-256.png (the pages), src-tauri/icons/* (cargo tauri icon),
//!   src-tauri/windows/installerHeader.bmp (150×57) and installerSidebar.bmp (164×314).
use crate::util;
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

/// 24-bit bottom-up BMP, the format the Windows installer expects.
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
            // Over white: the installer pictures have no transparency.
            let a = u32::from(px[s + 3]);
            let over = |c: u8| ((u32::from(c) * a + 255 * (255 - a)) / 255) as u8;
            b[t] = over(px[s + 2]);
            b[t + 1] = over(px[s + 1]);
            b[t + 2] = over(px[s]);
        }
    }
    b
}

pub fn icons() -> Result<()> {
    let opt = options();
    let assets = util::gui().join("assets");
    let svg = std::fs::read_to_string(assets.join("icon.svg"))?;

    let png_path = assets.join("icon.png");
    std::fs::write(&png_path, png(&render(&svg, 1024, 1024, &opt)?)?)?;
    std::fs::write(assets.join("icon-256.png"), png(&render(&svg, 256, 256, &opt)?)?)?;

    let header = {
        let mut p = tiny_skia::Pixmap::new(150, 57).unwrap();
        p.fill(tiny_skia::Color::WHITE);
        let small = render(&svg, 47, 47, &opt)?;
        p.draw_pixmap(100, 5, small.as_ref(), &tiny_skia::PixmapPaint::default(), tiny_skia::Transform::identity(), None);
        p
    };
    let sidebar = {
        let back = r##"<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314">
  <defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="164" y2="314"><stop offset="0" stop-color="#2ed3b7"/><stop offset="1" stop-color="#07544d"/></linearGradient></defs>
  <rect width="164" height="314" fill="url(#g)"/>
  <g font-family="Segoe UI, sans-serif" text-anchor="middle" fill="#ffffff">
    <text x="82" y="186" font-size="15" font-weight="bold">MyNetMeetingServer</text>
    <text x="82" y="208" font-size="12" fill-opacity="0.85">Meeting server</text>
    <text x="82" y="290" font-size="12" fill-opacity="0.85">SHKWON</text>
  </g>
</svg>"##;
        let mut p = render(back, 164, 314, &opt)?;
        let big = render(&svg, 120, 120, &opt)?;
        p.draw_pixmap(22, 34, big.as_ref(), &tiny_skia::PixmapPaint::default(), tiny_skia::Transform::identity(), None);
        p
    };
    let windows = util::gui().join("src-tauri").join("windows");
    std::fs::create_dir_all(&windows)?;
    std::fs::write(windows.join("installerHeader.bmp"), bmp(&header))?;
    std::fs::write(windows.join("installerSidebar.bmp"), bmp(&sidebar))?;

    let status = util::command("cargo")
        .args(["tauri", "icon", &png_path.to_string_lossy(), "--output", &util::gui().join("src-tauri").join("icons").to_string_lossy()])
        .status()
        .context("cargo tauri icon (install it with `cargo install tauri-cli --version ^2`)")?;
    if !status.success() {
        anyhow::bail!("cargo tauri icon failed ({status})");
    }
    let icons = util::gui().join("src-tauri").join("icons");
    for mobile in ["android", "ios"] {
        let _ = std::fs::remove_dir_all(icons.join(mobile));
    }
    for f in std::fs::read_dir(&icons)?.flatten() {
        let name = f.file_name().to_string_lossy().into_owned();
        if name.starts_with("Square") || name == "StoreLogo.png" {
            let _ = std::fs::remove_file(f.path());
        }
    }
    println!("gui/assets/icon.png, gui/assets/icon-256.png, gui/src-tauri/icons/* and the installer pictures are written");
    Ok(())
}
