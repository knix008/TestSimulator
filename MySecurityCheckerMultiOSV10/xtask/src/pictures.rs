//! `cargo xtask icons`: the drawing in assets/ rendered (resvg) into everything the build needs.
//!   assets/icon.svg  (the program) → assets/icon.png (1024²), icon.ico, icon.icns, icon-256.png,
//!                                    public/icon.png (web favicon), src-tauri/icons/* (cargo tauri icon)
//!   plus the installer pictures src-tauri/windows/installerHeader.bmp (150×57) and
//!   installerSidebar.bmp (164×314).
use crate::util::{self, root};
use anyhow::{anyhow, Context, Result};
use resvg::{tiny_skia, usvg};

fn options() -> usvg::Options<'static> {
    let mut opt = usvg::Options::default();
    opt.fontdb_mut().load_system_fonts();
    opt
}

/// An SVG text rendered into a w × h picture (scaled to fit, centred).
fn render(svg: &str, w: u32, h: u32, opt: &usvg::Options) -> Result<tiny_skia::Pixmap> {
    let tree = usvg::Tree::from_str(svg, opt)?;
    let mut pixmap = tiny_skia::Pixmap::new(w, h).ok_or_else(|| anyhow!("empty picture"))?;
    let size = tree.size();
    let k = (w as f32 / size.width()).min(h as f32 / size.height());
    let (dx, dy) = ((w as f32 - size.width() * k) / 2.0, (h as f32 - size.height() * k) / 2.0);
    resvg::render(&tree, tiny_skia::Transform::from_row(k, 0.0, 0.0, k, dx, dy), &mut pixmap.as_mut());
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

fn encode_png(pixmap: &tiny_skia::Pixmap) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, pixmap.width(), pixmap.height());
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header()?;
        writer.write_image_data(&rgba(pixmap))?;
    }
    Ok(out)
}

/// A 24-bit BMP (bottom-up rows) on white — what the NSIS installer pages take.
fn encode_bmp(pixmap: &tiny_skia::Pixmap) -> Vec<u8> {
    let (w, h) = (pixmap.width() as usize, pixmap.height() as usize);
    let stride = (w * 3 + 3) & !3;
    let size = 54 + stride * h;
    let mut out = Vec::with_capacity(size);
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&(size as u32).to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&54u32.to_le_bytes());
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&(w as i32).to_le_bytes());
    out.extend_from_slice(&(h as i32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&24u16.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&((stride * h) as u32).to_le_bytes());
    out.extend_from_slice(&2835u32.to_le_bytes());
    out.extend_from_slice(&2835u32.to_le_bytes());
    out.extend_from_slice(&[0; 8]);
    let px = rgba(pixmap);
    for y in (0..h).rev() {
        let start = out.len();
        for x in 0..w {
            let i = (y * w + x) * 4;
            let a = u32::from(px[i + 3]);
            let blend = |c: u8| ((u32::from(c) * a + 255 * (255 - a)) / 255) as u8;
            out.extend_from_slice(&[blend(px[i + 2]), blend(px[i + 1]), blend(px[i])]);
        }
        out.resize(start + stride, 0);
    }
    out
}

pub fn icons() -> Result<()> {
    let root = root();
    let assets = root.join("assets");
    let opt = options();
    let svg = std::fs::read_to_string(assets.join("icon.svg")).context("assets/icon.svg")?;
    let png_path = assets.join("icon.png");
    std::fs::write(&png_path, encode_png(&render(&svg, 1024, 1024, &opt)?)?)?;
    std::fs::create_dir_all(root.join("public"))?;
    std::fs::copy(&png_path, root.join("public").join("icon.png"))?;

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
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7fb2ff"/><stop offset="1" stop-color="#173a8c"/></linearGradient></defs>
  <rect width="164" height="314" fill="url(#g)"/>
  <g font-family="Segoe UI, Arial, sans-serif" text-anchor="middle" fill="#ffffff">
    <text x="82" y="186" font-size="16" font-weight="bold">MySecurityChecker</text>
    <text x="82" y="208" font-size="12" fill-opacity="0.85">Security checks</text>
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
    std::fs::write(windows.join("installerHeader.bmp"), encode_bmp(&header))?;
    std::fs::write(windows.join("installerSidebar.bmp"), encode_bmp(&sidebar))?;

    util::run("cargo", &["tauri", "icon", &png_path.to_string_lossy()], &root).context("cargo tauri icon")?;
    let icons = root.join("src-tauri").join("icons");
    // The desktop app does not need the mobile icon sets `tauri icon` also writes.
    for mobile in ["android", "ios"] {
        let _ = std::fs::remove_dir_all(icons.join(mobile));
    }
    std::fs::copy(icons.join("icon.ico"), assets.join("icon.ico"))?;
    std::fs::copy(icons.join("icon.icns"), assets.join("icon.icns"))?;
    std::fs::copy(icons.join("128x128@2x.png"), assets.join("icon-256.png"))?;

    // The icon of .msec files: a page with the program's shield.
    let page = std::fs::read_to_string(assets.join("project.svg")).context("assets/project.svg")?;
    let page_png = assets.join("project.png");
    std::fs::write(&page_png, encode_png(&render(&page, 1024, 1024, &opt)?)?)?;
    let made = root.join("src-tauri").join("target").join("project-icon");
    let _ = std::fs::remove_dir_all(&made);
    util::run("cargo", &["tauri", "icon", &page_png.to_string_lossy(), "-o", &made.to_string_lossy()], &root).context("cargo tauri icon")?;
    std::fs::copy(made.join("icon.ico"), assets.join("project.ico"))?;
    std::fs::copy(made.join("icon.icns"), assets.join("project.icns"))?;
    std::fs::copy(made.join("128x128@2x.png"), &page_png)?;
    std::fs::remove_dir_all(&made)?;

    println!("assets/: icon.png·ico·icns·256, project.png·ico·icns; src-tauri/icons/*, public/icon.png and the installer BMPs are written");
    Ok(())
}
