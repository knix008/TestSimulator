//! `cargo xtask icons`: the two SVGs of assets/ rendered into the icons Tauri looks for —
//!   icon.svg      → src-tauri/icons/icon.ico · icon.icns · icon.png · 32x32.png · 128x128.png · 128x128@2x.png
//!   file-icon.svg → src-tauri/icons/file.ico · file.icns · file.png (a document)
//! They are kept in git: tauri-build puts icon.ico into the program when it compiles.
use crate::util::root;
use anyhow::{Context, Result};
use resvg::{tiny_skia, usvg};

/// A square PNG of the picture, `size` pixels wide.
fn png(tree: &usvg::Tree, size: u32) -> Result<Vec<u8>> {
    let mut picture = tiny_skia::Pixmap::new(size, size).context("empty picture")?;
    let (w, h) = (tree.size().width(), tree.size().height());
    let k = size as f32 / w.max(h);
    let middle = tiny_skia::Transform::from_scale(k, k).post_translate((size as f32 - w * k) / 2.0, (size as f32 - h * k) / 2.0);
    resvg::render(tree, middle, &mut picture.as_mut());
    let straight: Vec<u8> = picture.pixels().iter().map(|p| p.demultiply()).flat_map(|c| [c.red(), c.green(), c.blue(), c.alpha()]).collect();
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, size, size);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.write_header()?.write_image_data(&straight)?;
    Ok(out)
}

/// A Windows icon of PNG pictures (up to 256 pixels; 256 is written as 0).
fn ico(pictures: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let mut out = vec![0, 0, 1, 0, pictures.len() as u8, 0];
    let mut at = 6 + 16 * pictures.len();
    for (size, data) in pictures {
        let side = if *size >= 256 { 0 } else { *size as u8 };
        out.extend([side, side, 0, 0, 1, 0, 32, 0]);
        out.extend((data.len() as u32).to_le_bytes());
        out.extend((at as u32).to_le_bytes());
        at += data.len();
    }
    pictures.iter().for_each(|(_, data)| out.extend(data));
    out
}

/// A macOS icon of PNG pictures.
fn icns(pictures: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let mut body = Vec::new();
    for (size, data) in pictures {
        let kind = match size {
            16 => b"icp4",
            32 => b"icp5",
            64 => b"icp6",
            128 => b"ic07",
            256 => b"ic08",
            512 => b"ic09",
            _ => b"ic10",
        };
        body.extend(kind);
        body.extend((8 + data.len() as u32).to_be_bytes());
        body.extend(data);
    }
    [b"icns".as_slice(), &(8 + body.len() as u32).to_be_bytes(), &body].concat()
}

pub fn icons() -> Result<()> {
    let out = root().join("src-tauri/icons");
    std::fs::create_dir_all(&out)?;
    let mut options = usvg::Options::default();
    options.fontdb_mut().load_system_fonts();
    for (svg, name) in [("icon.svg", "icon"), ("file-icon.svg", "file")] {
        let tree = usvg::Tree::from_str(&std::fs::read_to_string(root().join("assets").join(svg))?, &options)?;
        let all = |sizes: &[u32]| sizes.iter().map(|s| Ok((*s, png(&tree, *s)?))).collect::<Result<Vec<_>>>();
        std::fs::write(out.join(format!("{name}.ico")), ico(&all(&[16, 24, 32, 48, 64, 128, 256])?))?;
        std::fs::write(out.join(format!("{name}.icns")), icns(&all(&[16, 32, 64, 128, 256, 512, 1024])?))?;
        std::fs::write(out.join(format!("{name}.png")), png(&tree, 512)?)?;
        if name == "icon" {
            for (file, size) in [("32x32.png", 32), ("128x128.png", 128), ("128x128@2x.png", 256)] {
                std::fs::write(out.join(file), png(&tree, size)?)?;
            }
        }
    }
    println!("[icons] src-tauri/icons/ written from assets/icon.svg and assets/file-icon.svg");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn icon_containers_point_at_their_pictures() {
        let pictures = vec![(16, vec![1, 2, 3]), (256, vec![4, 5])];
        let i = ico(&pictures);
        assert_eq!(&i[..8], [0, 0, 1, 0, 2, 0, 16, 16]);
        assert_eq!(i[22], 0); // 256
        let at = u32::from_le_bytes(i[34..38].try_into().unwrap()) as usize;
        assert_eq!(&i[at..], [4, 5]);
        let m = icns(&pictures);
        assert_eq!(u32::from_be_bytes(m[4..8].try_into().unwrap()) as usize, m.len());
        assert_eq!(&m[8..12], b"icp4");
    }
}
