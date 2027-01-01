//! The pages the tests draw.

use super::*;
use crate::content::{lit, n, winansi};
use crate::obj::{flate_stream, name, nums, Dict, Obj};
use hayro::hayro_interpret::{InterpreterSettings, RenderContent};
use hayro::hayro_syntax::page::Page;
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{PixmapSettings, RenderCache, RenderSettings};

/// One line of text to place on a generated page: baseline `y` measured from the top (points).
pub(super) struct TextRun<'a> {
    pub font: &'a str,
    pub size: f64,
    pub x: f64,
    pub y: f64,
    pub text: &'a str,
}

pub(super) fn build_pdf(runs: &[TextRun], w: f64, h: f64) -> Vec<u8> {
    let mut m = crate::edit::empty_model();
    let mut fonts: Vec<&str> = Vec::new();
    let mut cs = String::new();
    for r in runs {
        let fi = match fonts.iter().position(|f| *f == r.font) {
            Some(i) => i,
            None => {
                fonts.push(r.font);
                fonts.len() - 1
            }
        };
        cs.push_str(&format!(
            "BT /F{} {} Tf {} {} Td {} Tj ET\n",
            fi + 1,
            n(r.size),
            n(r.x),
            n(h - r.y),
            lit(&winansi(r.text))
        ));
    }
    let mut fd = Dict::new();
    for (i, f) in fonts.iter().enumerate() {
        fd.set(
            &format!("F{}", i + 1),
            Dict::new()
                .with("Type", name("Font"))
                .with("Subtype", name("Type1"))
                .with("BaseFont", name(f))
                .with("Encoding", name("WinAnsiEncoding")),
        );
    }
    let content = m.add(flate_stream(Dict::new(), cs.as_bytes()));
    let page = m.add(
        Dict::new()
            .with("Type", name("Page"))
            .with("MediaBox", nums(&[0.0, 0.0, w, h]))
            .with("Resources", Dict::new().with("Font", fd))
            .with("Contents", Obj::Ref(content)),
    );
    m.pages.push(page);
    m.sync_pages();
    m.write()
}

pub(super) fn render_gray(page: &Page<'_>, scale: f64) -> Gray {
    let settings = InterpreterSettings { render_content: RenderContent::PAGE, ..Default::default() };
    let cache = RenderCache::new();
    let pix = hayro::render(
        page,
        &cache,
        &settings,
        &RenderSettings::default(),
        &PixmapSettings { x_scale: scale as f32, y_scale: scale as f32, bg_color: WHITE },
    );
    gray_from_rgba(pix.width() as usize, pix.height() as usize, pix.data_as_u8_slice())
}

/// A glyph of a generated page in pixels: character, advance range and baseline.
pub(super) struct GtChar {
    pub c: char,
    pub x0: f32,
    pub x1: f32,
    pub base: f32,
    pub size: f32,
}

pub(super) fn page_chars(page: &Page<'_>, scale: f64) -> Vec<GtChar> {
    crate::text::page_glyphs(page)
        .into_iter()
        .filter_map(|g| {
            let c = g.text.chars().next()?;
            let s = scale as f32;
            Some(GtChar {
                c,
                x0: g.ox as f32 * s,
                x1: (g.ox + g.adv) as f32 * s,
                base: g.oy as f32 * s,
                size: g.size as f32 * s,
            })
        })
        .collect()
}
