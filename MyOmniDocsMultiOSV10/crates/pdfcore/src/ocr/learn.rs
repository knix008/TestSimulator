//! Makes `latin.bin`: the prototypes of the Latin letters, digits and marks, and the pages the tests draw.

use super::*;
use crate::content::{lit, n, winansi};
use crate::fonts::Writer;
use crate::obj::{flate_stream, name, nums, Dict, Obj};
use crate::sfnt::Face;
use hayro::hayro_interpret::{InterpreterSettings, RenderContent};
use hayro::hayro_syntax::page::Page;
use hayro::hayro_syntax::Pdf;
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{PixmapSettings, RenderCache, RenderSettings};
use std::sync::Arc;

// ---------------------------------------------------------------------------------------------
// Building and rendering text pages (training, tests)
// ---------------------------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------------------------
// Training
// ---------------------------------------------------------------------------------------------

const TRAIN_FONTS: [&str; 12] = [
    "Helvetica",
    "Helvetica-Bold",
    "Helvetica-Oblique",
    "Helvetica-BoldOblique",
    "Times-Roman",
    "Times-Bold",
    "Times-Italic",
    "Times-BoldItalic",
    "Courier",
    "Courier-Bold",
    "Courier-Oblique",
    "Courier-BoldOblique",
];

const CORPUS: [&str; 6] = [
    "The quick brown fox jumps over the lazy dog; it is 1234567890 (yes).",
    "PACK MY BOX WITH FIVE DOZEN LIQUOR JUGS! Sphinx of black quartz, judge vow?",
    "\"Quoted\" & 'single' marks: $45.99, 12% off, mail@site #7 [a+b]*c=d/e-f.",
    "Waltz, bad nymph, for quick jigs vex. Fluffy waffles fit; office affairs In If.",
    "How vexingly quick daft zebras jump! Glib jocks quiz nymph to vex a dwarf.",
    "Kq Zv Jw Qy Xm: GHIJKLMNOPQRSTUVWXYZ 0O 1lI 5S 8B 2Z; 3/4 = 0.75 & 6*8 = 48",
];

/// Pixels per em of the training renders.
const TRAIN_EMS: [f64; 3] = [24.0, 34.0, 50.0];

/// The prototypes of the standard fonts.
fn standard() -> Vec<(String, Proto)> {
    let size = 10.0;
    let pitch = 12.5;
    let mut runs = Vec::new();
    let mut y = 14.0;
    for f in TRAIN_FONTS {
        for t in CORPUS {
            runs.push(TextRun { font: f, size, x: 6.0, y, text: t });
            y += pitch;
        }
    }
    let pdf = Pdf::new(build_pdf(&runs, 490.0, y)).expect("training page");
    prototypes(&pdf, size)
}

/// The prototypes of a font file.
fn of_face(face: &Arc<Face>) -> Vec<(String, Proto)> {
    let (size, pitch) = (10.0, 15.0);
    let mut m = crate::edit::empty_model();
    let mut w = Writer::new(false);
    let (mut cs, mut font, mut widest) = (String::new(), 0, 0f64);
    let height = pitch * (CORPUS.len() + 1) as f64;
    for (i, l) in CORPUS.iter().enumerate() {
        let s = w.shape_with(&mut m, face, l);
        font = s.font;
        widest = widest.max(s.width(size));
        cs += &format!("BT /F1 {} Tf 8 {} Td {} Tj ET\n", n(size), n(height - pitch * (i + 1) as f64), s.show());
    }
    let content = m.add(flate_stream(Dict::new(), cs.as_bytes()));
    let page = m.add(
        Dict::new()
            .with("Type", name("Page"))
            .with("MediaBox", nums(&[0.0, 0.0, widest + 16.0, height]))
            .with("Resources", Dict::new().with("Font", Dict::new().with("F1", Obj::Ref(font))))
            .with("Contents", Obj::Ref(content)),
    );
    m.pages.push(page);
    m.sync_pages();
    let pdf = Pdf::new(m.write()).expect("training page");
    prototypes(&pdf, size)
}

/// One prototype for each label, font (every `CORPUS.len()` lines are one) and size of a page of corpus lines.
fn prototypes(pdf: &Pdf, size: f64) -> Vec<(String, Proto)> {
    let page = &pdf.pages()[0];

    // (label, sum of features, count) per label, font and size.
    let mut labels: Vec<String> = Vec::new();
    let mut acc: Vec<(u16, usize, Box<[f32; NF]>, [f32; 16], [f32; 3], f32)> = Vec::new();
    let mut key: std::collections::HashMap<(u16, usize), usize> = std::collections::HashMap::new();
    for (si, &em) in TRAIN_EMS.iter().enumerate() {
        let scale = em / size;
        let img = render_gray(page, scale);
        let bin = binarize(&img);
        let mut comps = components(&bin, img.w, img.h);
        comps.retain(|c| c.area >= 2);
        let chars = page_chars(page, scale);
        // Lines by baseline.
        let mut lines: Vec<(f32, f32, Vec<&GtChar>)> = Vec::new();
        for c in &chars {
            match lines.last_mut() {
                Some(l) if (l.0 - c.base).abs() < 0.5 => l.2.push(c),
                _ => lines.push((c.base, c.size, vec![c])),
            }
        }
        let mut by_line: Vec<Vec<usize>> = vec![Vec::new(); lines.len()];
        for (i, c) in comps.iter().enumerate() {
            let cy = c.cy();
            if let Some(k) = lines.iter().position(|l| cy > l.0 - 0.9 * l.1 && cy < l.0 + 0.33 * l.1) {
                by_line[k].push(i);
            }
        }
        for (li, (_, em_px, gt)) in lines.iter().enumerate() {
            let font = li / CORPUS.len();
            let atoms = make_atoms(&comps, &by_line[li]);
            let m = line_metrics(&atoms);
            if !m.known {
                continue;
            }
            let gt: Vec<&GtChar> = gt.iter().copied().filter(|c| !c.c.is_whitespace()).collect();
            // Link atoms and characters, then take linked groups as samples.
            let na = atoms.len();
            let mut parent: Vec<u32> = (0..(na + gt.len()) as u32).collect();
            let mut has_atom = vec![false; gt.len()];
            for (ai, a) in atoms.iter().enumerate() {
                let cx = a.cx();
                let k = gt.iter().position(|c| cx >= c.x0 && cx < c.x1).or_else(|| {
                    gt.iter()
                        .enumerate()
                        .map(|(k, c)| (k, (cx - (c.x0 + c.x1) * 0.5).abs()))
                        .filter(|p| p.1 < 0.5 * em_px)
                        .min_by(|a, b| a.1.total_cmp(&b.1))
                        .map(|p| p.0)
                });
                if let Some(k) = k {
                    union(&mut parent, ai as u32, (na + k) as u32);
                    has_atom[k] = true;
                }
            }
            // A character without an atom of its own is part of a wider one (touching glyphs).
            for (k, c) in gt.iter().enumerate() {
                if has_atom[k] {
                    continue;
                }
                let cx = (c.x0 + c.x1) * 0.5;
                for (ai, a) in atoms.iter().enumerate() {
                    if (a.x0 as f32) <= cx && cx < a.x1 as f32 && a.h() as f32 > 0.3 * m.xh {
                        union(&mut parent, ai as u32, (na + k) as u32);
                    }
                }
            }
            let mut groups: std::collections::BTreeMap<u32, (Vec<usize>, Vec<usize>)> = Default::default();
            for ai in 0..na {
                let r = find(&mut parent, ai as u32);
                groups.entry(r).or_default().0.push(ai);
            }
            for k in 0..gt.len() {
                let r = find(&mut parent, (na + k) as u32);
                groups.entry(r).or_default().1.push(k);
            }
            for (_, (ga, gc)) in groups {
                // Several characters form one sample only when their ink is one atom, and only for
                // the overhanging f (other touching glyphs are cut apart when reading).
                if ga.is_empty() || gc.is_empty() || gc.len() > 3 {
                    continue;
                }
                if gc.len() > 1 && (ga.len() > 1 || !gc.iter().any(|&k| gt[k].c == 'f')) {
                    continue;
                }
                if gc.windows(2).any(|w| w[1] != w[0] + 1) {
                    continue;
                }
                let label: String = gc.iter().map(|&k| gt[k].c).collect();
                let runs: Vec<Run> =
                    ga.iter().flat_map(|&ai| atoms[ai].parts.iter().flat_map(|&p| comps[p].runs.iter().copied())).collect();
                let Some((f, _)) = feature(&runs, &m) else { continue };
                let li = match labels.iter().position(|l| *l == label) {
                    Some(i) => i,
                    None => {
                        labels.push(label);
                        labels.len() - 1
                    }
                } as u16;
                let slot = *key.entry((li, font * TRAIN_EMS.len() + si)).or_insert_with(|| {
                    acc.push((li, 0, Box::new([0.0; NF]), [0.0; 16], [0.0; 3], 0.0));
                    acc.len() - 1
                });
                let e = &mut acc[slot];
                e.1 += 1;
                for i in 0..NF {
                    e.2[i] += f.fine[i];
                }
                for i in 0..16 {
                    e.3[i] += f.coarse[i];
                }
                for i in 0..3 {
                    e.4[i] += f.geo[i];
                }
                e.5 = e.5.max(f.geo[2]);
            }
        }
    }
    acc.into_iter()
        .map(|(label, count, fine, _, geo, _)| {
            let k = 1.0 / count as f32;
            let fine = fine.map(|v| v * k);
            (labels[label as usize].clone(), Proto { label: 0, coarse: coarse_of(&fine), fine, geo: geo.map(|v| v * k) })
        })
        .collect()
}

/// `OCR_FONTS=<folder of OFL fonts> cargo test -p pdfcore --release --lib train_latin -- --ignored --nocapture`
/// writes `latin.bin`.
#[test]
#[ignore]
fn train_latin() {
    /// A prototype this near to one already kept for the same label adds nothing.
    const SAME: f32 = 0.9;
    let Ok(dir) = std::env::var("OCR_FONTS") else { return println!("OCR_FONTS is not set") };
    let mut files: Vec<_> = std::fs::read_dir(dir).unwrap().flatten().map(|e| e.path()).filter(|p| p.to_string_lossy().ends_with("tf")).collect();
    files.sort();
    let mut kept: Vec<(String, Proto)> = Vec::new();
    let mut put = |from: &str, list: Vec<(String, Proto)>| {
        let before = kept.len();
        let all = list.len();
        for (l, p) in list {
            let near = kept.iter().filter(|k| k.0 == l).map(|k| geo_d(&k.1.geo, &p.geo) + k.1.fine.iter().zip(&p.fine).map(|(a, b)| (a - b) * (a - b)).sum::<f32>()).fold(f32::MAX, f32::min);
            if near > SAME {
                kept.push((l, p));
            }
        }
        println!("{from}: {all} prototypes, {} kept", kept.len() - before);
    };
    put("standard fonts", standard());
    for f in files {
        let Some(face) = Face::parse(Arc::new(std::fs::read(&f).unwrap()), 0).map(Arc::new) else { continue };
        put(&f.file_name().unwrap().to_string_lossy(), of_face(&face));
    }
    let labels: std::collections::BTreeSet<&String> = kept.iter().map(|k| &k.0).collect();
    let labels: Vec<&String> = labels.into_iter().collect();
    let mut out = b"LAT1".to_vec();
    out.extend((labels.len() as u16).to_le_bytes());
    out.extend((kept.len() as u16).to_le_bytes());
    for l in &labels {
        out.push(l.len() as u8);
        out.extend(l.as_bytes());
    }
    for (l, p) in &kept {
        out.extend((labels.iter().position(|x| *x == l).unwrap() as u16).to_le_bytes());
        p.geo.iter().for_each(|g| out.extend(((g * 1000.0).round() as i16).to_le_bytes()));
        out.extend(p.fine.iter().map(|v| (v * 255.0).round().clamp(0.0, 255.0) as u8));
    }
    std::fs::write(concat!(env!("CARGO_MANIFEST_DIR"), "/src/ocr/latin.bin"), &out).unwrap();
    println!("{} labels, {} prototypes, {} bytes", labels.len(), kept.len(), out.len());
}
