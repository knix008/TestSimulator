//! Reading Korean: the 2350 Hangul syllables of the national character set, with digits, Latin
//! letters and punctuation, from one font that has them.
//!
//! The prototypes are made at first use from a font on hand (installed on the computer, or given by
//! the page in the web build): every character is drawn on a page, rendered and measured, so no model
//! file ships. A line is read by splitting its ink into syllable cells with dynamic programming over
//! its atoms (a syllable is often two or three separate pieces side by side), each cell scored by the
//! nearest prototype; words are split at the wider gaps.

use super::*;
use crate::fonts::{find, Query, Writer};
use crate::sfnt::Face;
use std::sync::{Arc, Mutex};

const KG: usize = 24;
const KF: usize = KG * KG;
const CG: usize = 8;
const NC: usize = CG * CG;
/// Weights of top, bottom (relative to the line's band) and width (band heights).
const WG: [f32; 3] = [40.0, 40.0, 25.0];
/// Cost of one more cell: favours whole syllables over their parts read as separate characters.
const CELL: f32 = 6.0;

const ASCII: &str = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz.,:;!?'\"()[]-/%&+=*#@~<>";

#[derive(Clone)]
struct KFeat {
    fine: Vec<f32>,
    coarse: [f32; NC],
    geo: [f32; 3],
}

struct KProto {
    label: u16,
    f: KFeat,
}

pub(super) struct Hangul {
    labels: Vec<char>,
    protos: Vec<KProto>,
}

/// Vertical reference of a line: where its full-height glyphs start and end.
#[derive(Clone, Copy, Debug)]
pub(super) struct Band {
    pub top: f32,
    pub bot: f32,
    pub h: f32,
}

pub(super) fn band(atoms: &[Atom]) -> Band {
    let hmax = atoms.iter().map(|a| a.h()).max().unwrap_or(1) as f32;
    let tall: Vec<&Atom> = atoms.iter().filter(|a| a.h() as f32 >= 0.6 * hmax).collect();
    let mut tops: Vec<f32> = tall.iter().map(|a| a.y0 as f32).collect();
    let mut bots: Vec<f32> = tall.iter().map(|a| a.y1 as f32).collect();
    let top = median(&mut tops);
    let bot = median(&mut bots);
    Band { top, bot, h: (bot - top).max(2.0) }
}

fn ksplat(g: &mut [f32], x0: f32, x1: f32, y0: f32, y1: f32) {
    let cy0 = (y0.floor() as i32).max(0);
    let cy1 = (y1.ceil() as i32).min(KG as i32);
    let cx0 = (x0.floor() as i32).max(0);
    let cx1 = (x1.ceil() as i32).min(KG as i32);
    for cy in cy0..cy1 {
        let fy = y1.min(cy as f32 + 1.0) - y0.max(cy as f32);
        if fy <= 0.0 {
            continue;
        }
        for cx in cx0..cx1 {
            let fx = x1.min(cx as f32 + 1.0) - x0.max(cx as f32);
            if fx > 0.0 {
                g[cy as usize * KG + cx as usize] += fx * fy;
            }
        }
    }
}

fn kfeature(runs: &[Run], b: &Band) -> Option<KFeat> {
    let bb = runs_bbox(runs)?;
    let (w, h) = ((bb[2] - bb[0]) as f32, (bb[3] - bb[1]) as f32);
    let s = KG as f32 / w.max(h).max(0.45 * b.h);
    let ox = (KG as f32 - w * s) * 0.5;
    let oy = (KG as f32 - h * s) * 0.5;
    let mut fine = vec![0f32; KF];
    for r in runs {
        let gy0 = oy + (r.y - bb[1]) as f32 * s;
        let gx0 = ox + (r.x0 - bb[0]) as f32 * s;
        let gx1 = ox + (r.x1 - bb[0]) as f32 * s;
        ksplat(&mut fine, gx0, gx1, gy0, gy0 + s);
    }
    for v in fine.iter_mut() {
        *v = v.min(1.0);
    }
    let mut tmp = vec![0f32; KF];
    for y in 0..KG {
        for x in 0..KG {
            let l = fine[y * KG + x.saturating_sub(1)];
            let r = fine[y * KG + (x + 1).min(KG - 1)];
            tmp[y * KG + x] = 0.25 * l + 0.5 * fine[y * KG + x] + 0.25 * r;
        }
    }
    for y in 0..KG {
        for x in 0..KG {
            let u = tmp[y.saturating_sub(1) * KG + x];
            let d = tmp[(y + 1).min(KG - 1) * KG + x];
            fine[y * KG + x] = 0.25 * u + 0.5 * tmp[y * KG + x] + 0.25 * d;
        }
    }
    let mut coarse = [0f32; NC];
    let k = KG / CG;
    for y in 0..KG {
        for x in 0..KG {
            coarse[(y / k) * CG + x / k] += fine[y * KG + x] / (k * k) as f32 * 3.0;
        }
    }
    let geo = [(bb[1] as f32 - b.top) / b.h, (bb[3] as f32 - b.bot) / b.h, w / b.h];
    Some(KFeat { fine, coarse, geo })
}

fn geo_d(a: &[f32; 3], b: &[f32; 3]) -> f32 {
    (0..3).map(|i| WG[i] * (a[i] - b[i]) * (a[i] - b[i])).sum()
}

impl Hangul {
    /// Nearest label and its distance.
    fn classify(&self, f: &KFeat) -> Option<(char, f32)> {
        let mut coarse: Vec<(f32, u32)> = self
            .protos
            .iter()
            .enumerate()
            .map(|(i, p)| {
                let mut d = geo_d(&p.f.geo, &f.geo);
                for k in 0..NC {
                    let t = p.f.coarse[k] - f.coarse[k];
                    d += t * t;
                }
                (d, i as u32)
            })
            .collect();
        let k = 64.min(coarse.len());
        if k == 0 {
            return None;
        }
        if k < coarse.len() {
            coarse.select_nth_unstable_by(k - 1, |a, b| a.0.total_cmp(&b.0));
            coarse.truncate(k);
        }
        coarse
            .iter()
            .map(|&(_, i)| {
                let p = &self.protos[i as usize];
                let mut d = geo_d(&p.f.geo, &f.geo);
                for (a, b) in p.f.fine.iter().zip(f.fine.iter()) {
                    let t = a - b;
                    d += t * t;
                }
                (p.label, d)
            })
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(l, d)| (self.labels[l as usize], d))
    }
}

static MODEL: Mutex<Option<(String, Arc<Hangul>)>> = Mutex::new(None);

/// The Korean prototypes, made from fonts that have Hangul (None when no such font is at hand): a
/// gothic (sans) and a myeongjo (serif) face when there are both, so print in either reads well.
pub(super) fn model() -> Option<Arc<Hangul>> {
    let chars = "가나다라마바사아자차카타파하 한글 Aa1";
    let mut faces: Vec<Arc<Face>> = Vec::new();
    for style in ["sans", "serif", ""] {
        if let Some(f) = find(&Query { chars: chars.into(), style: style.into(), ..Default::default() }) {
            if !faces.iter().any(|g| g.ps_name == f.ps_name) {
                faces.push(f);
            }
        }
    }
    if faces.is_empty() {
        return None;
    }
    let key = faces.iter().map(|f| f.ps_name.as_str()).collect::<Vec<_>>().join("|");
    let mut slot = MODEL.lock().ok()?;
    if let Some((name, m)) = slot.as_ref() {
        if *name == key {
            return Some(m.clone());
        }
    }
    let mut all = Hangul { labels: Vec::new(), protos: Vec::new() };
    for f in &faces {
        let one = train(f);
        for p in one.protos {
            let c = one.labels[p.label as usize];
            let label = match all.labels.iter().position(|&x| x == c) {
                Some(i) => i,
                None => {
                    all.labels.push(c);
                    all.labels.len() - 1
                }
            };
            all.protos.push(KProto { label: label as u16, f: p.f });
        }
    }
    let m = Arc::new(all);
    *slot = Some((key, m.clone()));
    Some(m)
}

/// Pixels per em of the training renders.
const EMS: [f64; 2] = [38.0, 56.0];

fn train(face: &Arc<Face>) -> Hangul {
    let hangul: Vec<char> = super::ksx1001::syllables().into_iter().filter(|&c| face.gid(c) != 0).collect();
    let ascii: Vec<char> = ASCII.chars().filter(|&c| face.gid(c) != 0).collect();
    let mut labels: Vec<char> = hangul.clone();
    labels.extend(ascii.iter().copied());
    // Lines mix syllables with the other characters, as text does; each ASCII character comes back
    // several times.
    let per_line = 36;
    let mut seq: Vec<char> = Vec::new();
    let mut ai = 0;
    for (i, &c) in hangul.iter().enumerate() {
        seq.push(c);
        if i % 5 == 4 && !ascii.is_empty() {
            seq.push(ascii[ai % ascii.len()]);
            ai += 1;
        }
    }
    while ai < ascii.len() * 3 && !ascii.is_empty() {
        seq.push(ascii[ai % ascii.len()]);
        ai += 1;
        if ai % 4 == 0 {
            seq.push(hangul[(ai * 7) % hangul.len().max(1)]);
        }
    }
    let lines: Vec<String> = seq.chunks(per_line).map(|c| c.iter().map(|ch| format!("{ch}  ")).collect::<String>()).collect();
    let size = 10.0;
    let pitch = 15.0;
    let mut m = crate::edit::empty_model();
    let mut w = Writer::new(false);
    let mut cs = String::new();
    let mut font = 0;
    for (i, l) in lines.iter().enumerate() {
        let s = w.shape_with(&mut m, face, l);
        font = s.font;
        cs += &format!("BT /F1 {} Tf 8 {} Td {} Tj ET\n", n(size), n(pitch * (lines.len() - i) as f64), s.show());
    }
    let height = pitch * (lines.len() + 1) as f64;
    let width = per_line as f64 * size * 1.8 + 16.0;
    let content = m.add(flate_stream(Dict::new(), cs.as_bytes()));
    let page = m.add(
        Dict::new()
            .with("Type", name("Page"))
            .with("MediaBox", nums(&[0.0, 0.0, width, height]))
            .with("Resources", Dict::new().with("Font", Dict::new().with("F1", Obj::Ref(font))))
            .with("Contents", Obj::Ref(content)),
    );
    m.pages.push(page);
    m.sync_pages();
    let bytes = m.write();
    let mut acc: Vec<(u16, u32, KFeat)> = Vec::new();
    let mut slot: std::collections::HashMap<(u16, usize), usize> = Default::default();
    let Ok(pdf) = Pdf::new(bytes) else { return Hangul { labels, protos: Vec::new() } };
    let page = &pdf.pages()[0];
    for (si, &em) in EMS.iter().enumerate() {
        let scale = em / size;
        let img = render_gray(page, scale);
        let bin = binarize(&img);
        let mut comps = components(&bin, img.w, img.h);
        comps.retain(|c| c.area >= 2);
        let chars = page_chars(page, scale);
        let mut rows: Vec<(f32, f32, Vec<&GtChar>)> = Vec::new();
        for c in chars.iter().filter(|c| !c.c.is_whitespace()) {
            match rows.last_mut() {
                Some(l) if (l.0 - c.base).abs() < 0.5 => l.2.push(c),
                _ => rows.push((c.base, c.size, vec![c])),
            }
        }
        for (base, em_px, gt) in &rows {
            let mut owner: Vec<Vec<usize>> = vec![Vec::new(); gt.len()];
            let mut ids = Vec::new();
            for (i, c) in comps.iter().enumerate() {
                let cy = c.cy();
                if cy < base - 1.0 * em_px || cy > base + 0.35 * em_px {
                    continue;
                }
                let cx = (c.x0 + c.x1) as f32 * 0.5;
                if let Some(k) = gt.iter().position(|g| cx >= g.x0 - 0.12 * em_px && cx < g.x1 + 0.12 * em_px) {
                    owner[k].push(i);
                    ids.push(i);
                }
            }
            let atoms = make_atoms(&comps, &ids);
            if atoms.is_empty() {
                continue;
            }
            let b = band(&atoms);
            for (k, g) in gt.iter().enumerate() {
                let Some(label) = labels.iter().position(|&c| c == g.c) else { continue };
                let runs: Vec<Run> = owner[k].iter().flat_map(|&p| comps[p].runs.iter().copied()).collect();
                let Some(f) = kfeature(&runs, &b) else { continue };
                let key = (label as u16, si);
                match slot.get(&key) {
                    Some(&i) => {
                        let e = &mut acc[i];
                        e.1 += 1;
                        for (a, v) in e.2.fine.iter_mut().zip(f.fine.iter()) {
                            *a += v;
                        }
                        for (a, v) in e.2.coarse.iter_mut().zip(f.coarse.iter()) {
                            *a += v;
                        }
                        for (a, v) in e.2.geo.iter_mut().zip(f.geo.iter()) {
                            *a += v;
                        }
                    }
                    None => {
                        slot.insert(key, acc.len());
                        acc.push((label as u16, 1, f));
                    }
                }
            }
        }
    }
    let protos = acc
        .into_iter()
        .map(|(label, count, mut f)| {
            let k = 1.0 / count as f32;
            f.fine.iter_mut().for_each(|v| *v *= k);
            f.coarse.iter_mut().for_each(|v| *v *= k);
            f.geo.iter_mut().for_each(|v| *v *= k);
            KProto { label, f }
        })
        .collect();
    Hangul { labels, protos }
}

/// A line read as Korean: words (text, left, right in pixels), the number of Hangul syllables read
/// and the line's band.
pub(super) struct KoLine {
    pub words: Vec<(String, f32, f32)>,
    pub hangul: usize,
    pub chars: usize,
    /// Mean distance of the syllables read (small when the line really is Korean).
    pub hangul_d: f32,
    pub band: Band,
}

/// The gap (band heights) above which cells belong to different words: the split of the line's gaps
/// into two groups (largest between-group variance), between 0.34 and 0.5.
fn space_threshold(gaps: &[f32]) -> f32 {
    let mut g: Vec<f32> = gaps.iter().copied().filter(|g| g.is_finite()).collect();
    g.sort_by(|a, b| a.total_cmp(b));
    let n = g.len();
    let mut best = (0f32, 0.37f32);
    for k in 1..n {
        let mid = 0.5 * (g[k - 1] + g[k]);
        if !(0.34..=0.5).contains(&mid) {
            continue;
        }
        let (a, b) = g.split_at(k);
        let ma = a.iter().sum::<f32>() / a.len() as f32;
        let mb = b.iter().sum::<f32>() / b.len() as f32;
        let v = (a.len() * b.len()) as f32 / (n * n) as f32 * (mb - ma) * (mb - ma);
        if v > best.0 {
            best = (v, mid);
        }
    }
    best.1
}

pub(super) fn read_line(model: &Hangul, atoms: &[Atom], comps: &[Comp]) -> KoLine {
    let b = band(atoms);
    let n = atoms.len();
    let runs_of = |i: usize, j: usize| -> Vec<Run> { atoms[i..j].iter().flat_map(|a| a.parts.iter().flat_map(|&p| comps[p].runs.iter().copied())).collect() };
    // best[j]: (cost, start of last cell, its label)
    let mut best: Vec<(f32, usize, char)> = vec![(f32::MAX, 0, ' '); n + 1];
    best[0].0 = 0.0;
    for j in 1..=n {
        for i in (j.saturating_sub(5)..j).rev() {
            if best[i].0 == f32::MAX {
                continue;
            }
            let x0 = atoms[i..j].iter().map(|a| a.x0).min().unwrap_or(0);
            let x1 = atoms[i..j].iter().map(|a| a.x1).max().unwrap_or(0);
            if j - i > 1 {
                if (x1 - x0) as f32 > 1.3 * b.h {
                    continue;
                }
                // No word space inside a cell.
                let mut end = atoms[i].x1;
                let mut open = true;
                for a in &atoms[i + 1..j] {
                    if (a.x0 - end) as f32 > 0.34 * b.h {
                        open = false;
                        break;
                    }
                    end = end.max(a.x1);
                }
                if !open {
                    continue;
                }
            }
            let Some(f) = kfeature(&runs_of(i, j), &b) else { continue };
            let Some((c, d)) = model.classify(&f) else { continue };
            let cost = best[i].0 + d + CELL;
            if cost < best[j].0 {
                best[j] = (cost, i, c);
            }
        }
    }
    let mut cells: Vec<(char, i32, i32)> = Vec::new();
    let mut dsum = 0.0;
    let mut j = n;
    while j > 0 && best[j].0 < f32::MAX {
        let (_, i, c) = best[j];
        let x0 = atoms[i..j].iter().map(|a| a.x0).min().unwrap_or(0);
        let x1 = atoms[i..j].iter().map(|a| a.x1).max().unwrap_or(0);
        if ('\u{ac00}'..='\u{d7a3}').contains(&c) {
            dsum += best[j].0 - best[i].0 - CELL;
        }
        cells.push((c, x0, x1));
        j = i;
    }
    cells.reverse();
    // Word spaces: gaps clearly wider than the gaps between syllables.
    let gaps: Vec<f32> = cells.windows(2).map(|w| (w[1].1 - w[0].2) as f32 / b.h).collect();
    let thr = space_threshold(&gaps);
    let mut words: Vec<(String, f32, f32)> = Vec::new();
    for (k, &(c, x0, x1)) in cells.iter().enumerate() {
        if k == 0 || gaps[k - 1] > thr {
            words.push((String::new(), x0 as f32, x1 as f32));
        }
        let w = words.last_mut().unwrap();
        w.0.push(c);
        w.2 = x1 as f32;
    }
    let hangul = cells.iter().filter(|c| ('\u{ac00}'..='\u{d7a3}').contains(&c.0)).count();
    KoLine { words, hangul, chars: cells.len(), band: b, hangul_d: dsum / hangul.max(1) as f32 }
}
