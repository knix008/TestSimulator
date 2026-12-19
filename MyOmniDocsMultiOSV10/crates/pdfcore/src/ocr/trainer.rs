//! Makes `cjk.bin`, and measures how well pages are read. Both need fonts that are not in the project:
//!
//! `OCR_FONTS=<folder of OFL fonts> cargo test -p pdfcore --release --lib train_model -- --ignored --nocapture`
//! `OCR_TEST_FONTS=<font files, ; between, #n after a file for its nth face> cargo test ... measure_pages ...`
//!
//! The fonts the model was trained on, all under the SIL Open Font License 1.1, are listed in NOTICE.txt.

use super::*;
use crate::content::n;
use crate::fonts::Writer;
use crate::obj::{flate_stream, name, nums, Dict, Obj};
use crate::sfnt::Face;
use hayro::hayro_syntax::Pdf;
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

const ASCII: &str = "\u{b7}\u{300c}\u{300d}\u{300e}\u{300f}\u{3001}\u{3002}\u{3008}\u{3009}\u{300a}\u{300b}\u{201c}\u{201d}\u{2018}\u{2019}\u{2026}\u{203b}0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz.,:;!?'\"()[]-/%&+=*#@~<>";

fn face(path: &str, index: u32) -> Option<Arc<Face>> {
    Face::parse(Arc::new(std::fs::read(path).ok()?), index).map(Arc::new)
}

/// The features of every character the face has, drawn in lines as text is, at several sizes.
fn samples(face: &Arc<Face>, ems: &[f64]) -> Vec<(char, Vec<f32>)> {
    let hangul: Vec<char> = super::super::ksx1001::syllables().into_iter().chain(include_str!("hanja.txt").chars().filter(|c| !c.is_whitespace())).filter(|&c| face.gid(c) != 0).collect();
    let ascii: Vec<char> = ASCII.chars().filter(|&c| face.gid(c) != 0).collect();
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
    let mut out = Vec::new();
    let Ok(pdf) = Pdf::new(bytes) else { return out };
    let page = &pdf.pages()[0];
    for &em in ems {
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
                let runs: Vec<Run> = owner[k].iter().flat_map(|&p| comps[p].runs.iter().copied()).collect();
                if let Some(f) = kfeature(&runs, &b) {
                    out.push((g.c, f));
                }
            }
        }
    }
    out
}

/// Which prototype of a character a font's samples go into.
fn group(name: &str) -> usize {
    if name.starts_with("NotoSans") {
        0
    } else if name.starts_with("NotoSerif") {
        1
    } else if ["Myeongjo", "Batang", "Song", "Hahmlet"].iter().any(|k| name.contains(k)) {
        3
    } else {
        2
    }
}

/// The eigenvectors of a symmetric matrix, largest eigenvalue first (Jacobi rotations).
fn eigenvectors(a: &mut [f64], n: usize) -> Vec<Vec<f64>> {
    let mut v = vec![0f64; n * n];
    (0..n).for_each(|i| v[i * n + i] = 1.0);
    for _ in 0..14 {
        let off: f64 = (0..n).flat_map(|i| (0..i).map(move |j| (i, j))).map(|(i, j)| a[i * n + j] * a[i * n + j]).sum();
        let diag: f64 = (0..n).map(|i| a[i * n + i] * a[i * n + i]).sum();
        if off < 1e-18 * diag {
            break;
        }
        for p in 0..n {
            for q in p + 1..n {
                let apq = a[p * n + q];
                if apq.abs() < 1e-14 * (a[p * n + p].abs() + a[q * n + q].abs()) {
                    continue;
                }
                let th = (a[q * n + q] - a[p * n + p]) / (2.0 * apq);
                let t = th.signum() / (th.abs() + (th * th + 1.0).sqrt());
                let t = if th == 0.0 { 1.0 } else { t };
                let c = 1.0 / (t * t + 1.0).sqrt();
                let s = t * c;
                for k in 0..n {
                    let (x, y) = (a[k * n + p], a[k * n + q]);
                    a[k * n + p] = c * x - s * y;
                    a[k * n + q] = s * x + c * y;
                }
                for k in 0..n {
                    let (x, y) = (a[p * n + k], a[q * n + k]);
                    a[p * n + k] = c * x - s * y;
                    a[q * n + k] = s * x + c * y;
                }
                // Rows of v are the vectors.
                for k in 0..n {
                    let (x, y) = (v[p * n + k], v[q * n + k]);
                    v[p * n + k] = c * x - s * y;
                    v[q * n + k] = s * x + c * y;
                }
            }
        }
    }
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&i, &j| a[j * n + j].total_cmp(&a[i * n + i]));
    order.into_iter().map(|i| v[i * n..(i + 1) * n].to_vec()).collect()
}

/// The inverse of the Cholesky factor (lower triangular) of a positive matrix.
fn inverse_factor(a: &[f64], n: usize) -> Vec<f64> {
    let mut l = vec![0f64; n * n];
    for i in 0..n {
        for j in 0..=i {
            let s: f64 = a[i * n + j] - (0..j).map(|k| l[i * n + k] * l[j * n + k]).sum::<f64>();
            l[i * n + j] = if i == j { s.sqrt() } else { s / l[j * n + j] };
        }
    }
    let mut inv = vec![0f64; n * n];
    for c in 0..n {
        for i in c..n {
            let s = f64::from(i == c) - (c..i).map(|k| l[i * n + k] * inv[k * n + c]).sum::<f64>();
            inv[i * n + c] = s / l[i * n + i];
        }
    }
    inv
}

fn product(a: &[f64], b: &[f64], n: usize) -> Vec<f64> {
    let mut out = vec![0f64; n * n];
    for i in 0..n {
        for k in 0..n {
            let x = a[i * n + k];
            for j in 0..n {
                out[i * n + j] += x * b[k * n + j];
            }
        }
    }
    out
}

#[test]
#[ignore]
fn train_model() {
    const DIM: usize = 128;
    let Ok(dir) = std::env::var("OCR_FONTS") else { return println!("OCR_FONTS is not set") };
    let mut files: Vec<(String, String)> = std::fs::read_dir(dir).unwrap().flatten().map(|e| (e.file_name().to_string_lossy().into_owned(), e.path().to_string_lossy().into_owned())).filter(|f| f.0.ends_with("tf")).collect();
    files.sort();
    let queue = Mutex::new(files.into_iter());
    let all: Mutex<Vec<(String, usize, Vec<(char, Vec<f32>)>)>> = Mutex::new(Vec::new());
    std::thread::scope(|s| {
        for _ in 0..8 {
            s.spawn(|| loop {
                let Some((name, path)) = queue.lock().unwrap().next() else { break };
                let list = samples(&face(&path, 0).unwrap_or_else(|| panic!("{name}: no font")), &[24.0, 34.0, 48.0, 70.0]);
                println!("{name}: {} samples", list.len());
                let g = group(&name);
                all.lock().unwrap().push((name, g, list));
            });
        }
    });
    let mut all = all.into_inner().unwrap();
    all.sort_by(|a, b| a.0.cmp(&b.0));
    let data: Vec<(char, usize, Vec<f32>)> = all.into_iter().flat_map(|(_, g, l)| l.into_iter().map(move |(c, f)| (c, g, f))).collect();
    let set: BTreeMap<char, usize> = data.iter().map(|d| d.0).collect::<std::collections::BTreeSet<_>>().into_iter().enumerate().map(|(i, c)| (c, i)).collect();
    let n = FEAT;
    let mut mean = vec![vec![0f64; n]; set.len()];
    let mut count = vec![0f64; set.len()];
    for (c, _, f) in &data {
        let k = set[c];
        count[k] += 1.0;
        mean[k].iter_mut().zip(f).for_each(|(m, v)| *m += *v as f64);
    }
    for (m, c) in mean.iter_mut().zip(&count) {
        m.iter_mut().for_each(|v| *v /= c);
    }
    // Scatter within the characters, and of their means.
    let scatter = |rows: &(dyn Fn(usize) -> Vec<f32> + Sync), len: usize| -> Vec<f64> {
        let parts: Vec<Vec<f64>> = std::thread::scope(|s| {
            let threads: Vec<_> = (0..16usize)
                .map(|t| {
                    s.spawn(move || {
                        let mut a = vec![0f32; n * n];
                        let mut sum = vec![0f64; n * n];
                        for (done, i) in (t..len).step_by(16).enumerate() {
                            let r = rows(i);
                            for p in 0..n {
                                let x = r[p];
                                a[p * n..(p + 1) * n].iter_mut().zip(&r).for_each(|(o, v)| *o += x * v);
                            }
                            if done % 512 == 511 {
                                sum.iter_mut().zip(a.iter_mut()).for_each(|(o, v)| *o += std::mem::take(v) as f64);
                            }
                        }
                        sum.iter_mut().zip(a.iter()).for_each(|(o, v)| *o += *v as f64);
                        sum
                    })
                })
                .collect();
            threads.into_iter().map(|t| t.join().unwrap()).collect()
        });
        (0..n * n).map(|k| parts.iter().map(|p| p[k]).sum::<f64>() / len as f64).collect()
    };
    let mut within = scatter(&|i| data[i].2.iter().zip(&mean[set[&data[i].0]]).map(|(a, b)| a - *b as f32).collect(), data.len());
    let centre: Vec<f64> = (0..n).map(|k| mean.iter().map(|m| m[k]).sum::<f64>() / mean.len() as f64).collect();
    let between = scatter(&|i| mean[i].iter().zip(&centre).map(|(a, b)| (a - b) as f32).collect(), mean.len());
    let ridge = 0.1 * (0..n).map(|i| within[i * n + i]).sum::<f64>() / n as f64;
    (0..n).for_each(|i| within[i * n + i] += ridge);
    let li = inverse_factor(&within, n);
    let lt: Vec<f64> = (0..n * n).map(|k| li[(k % n) * n + k / n]).collect();
    let mut m = product(&product(&li, &between, n), &lt, n);
    let vectors = eigenvectors(&mut m, n);
    let map: Vec<Vec<f32>> = vectors.iter().take(DIM).map(|v| (0..n).map(|j| (0..n).map(|k| v[k] * li[k * n + j]).sum::<f64>() as f32).collect()).collect();
    // One prototype for each character and group of fonts.
    let mut protos: BTreeMap<(usize, usize), (f32, Vec<f32>)> = BTreeMap::new();
    for (c, g, f) in &data {
        let p = protos.entry((*g, set[c])).or_insert_with(|| (0.0, vec![0.0; DIM]));
        p.0 += 1.0;
        p.1.iter_mut().zip(&map).for_each(|(o, row)| *o += row.iter().zip(f).map(|(a, b)| a * b).sum::<f32>());
    }
    for p in protos.values_mut() {
        let k = p.0;
        p.1.iter_mut().for_each(|v| *v /= k);
    }
    let rows: Vec<f32> = map.iter().map(|r| r.iter().fold(0f32, |m, v| m.max(v.abs())) / 32767.0).collect();
    let steps: Vec<f32> = (0..DIM).map(|k| protos.values().fold(0f32, |m, p| m.max(p.1[k].abs())) / 127.0).collect();
    let mut out = b"CJK1".to_vec();
    [DIM, set.len(), protos.len()].iter().for_each(|v| out.extend((*v as u32).to_le_bytes()));
    rows.iter().for_each(|v| out.extend(v.to_le_bytes()));
    map.iter().zip(&rows).for_each(|(r, s)| r.iter().for_each(|v| out.extend(((v / s).round() as i16).to_le_bytes())));
    steps.iter().for_each(|v| out.extend(v.to_le_bytes()));
    set.keys().for_each(|c| out.extend((*c as u32).to_le_bytes()));
    protos.keys().for_each(|k| out.extend((k.1 as u16).to_le_bytes()));
    protos.values().for_each(|p| p.1.iter().zip(&steps).for_each(|(v, s)| out.push((v / s).round() as i8 as u8)));
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/src/ocr/cjk.bin");
    std::fs::write(path, &out).unwrap();
    println!("{path}: {} characters, {} prototypes, {} bytes", set.len(), protos.len(), out.len());
}

// ───────────────────────── reading pages

/// Korean text as official and scholarly documents print it, Hangul and Hanja together.
const MIXED: [&str; 12] = [
    "悠久한 歷史와 傳統에 빛나는 우리 大韓國民은 3·1運動으로 建立된",
    "大韓民國臨時政府의 法統과 不義에 抗拒한 4·19民主理念을 繼承하고,",
    "祖國의 民主改革과 平和的 統一의 使命에 立脚하여 正義·人道와",
    "同胞愛로써 民族의 團結을 공고히 하고, 모든 社會的 弊習과 不義를",
    "打破하며, 自律과 調和를 바탕으로 自由民主的 基本秩序를 더욱",
    "확고히 하여 政治·經濟·社會·文化의 모든 領域에 있어서 各人의",
    "機會를 균등히 하고, 能力을 最高度로 발휘하게 하며, 自由와 權利에",
    "따르는 責任과 義務를 완수하게 하여, 안으로는 國民生活의 균등한",
    "향상을 기하고 밖으로는 항구적인 世界平和와 人類共榮에 이바지함",
    "계약(契約) 제12조(損害賠償) 甲은 乙에게 2024年 5月 31日까지",
    "見利思義 見危授命 溫故知新 靑出於藍 過猶不及 事必歸正",
    "訓民正音(1446年)은 世宗大王이 創製하신 우리 글자이다.",
];
const PLAIN: [&str; 8] = [
    "회의는 매주 월요일 오전 10시에 3층 대회의실에서 열립니다.",
    "참석이 어려우면 하루 전까지 담당자에게 알려 주시기 바랍니다.",
    "지난달 매출은 전년보다 12.5% 늘어난 3,480만 원이었습니다.",
    "새 기능은 문서 편집과 표 계산, 발표 자료에 모두 쓸 수 있다.",
    "나는 왜 그렇게 생각했는지 스스로에게 물어보지 않을 수 없었다.",
    "깨끗한 물과 맑은 공기는 모든 생명이 살아가는 바탕이 된다.",
    "비밀번호는 여덟 자 이상이어야 하며 숫자를 포함해야 합니다.",
    "닭과 값, 흙과 넋, 앉다와 많다처럼 겹받침이 있는 낱말도 읽는다.",
];

const ENGLISH: [&str; 5] = [
    "Optical character recognition turns scanned pages into searchable text.",
    "In 2024, the archive held 13,579 documents (about 86% of the total).",
    "Questions? Write to help@example.org or call +1-555-0199.",
    "ALL CAPITALS STAND HERE, AND 10 / 2 = 5.",
    "Jack quickly moved the zebra, the wolf and six foxes past the ivy.",
];

/// Lines of text drawn with a face on a page, as pixels.
fn page(face: &Arc<Face>, lines: &[String], size: f64, dpi: f64) -> Gray {
    let mut m = crate::edit::empty_model();
    let mut w = Writer::new(false);
    let (mut cs, mut font, mut widest) = (String::new(), 0, 0f64);
    let lead = size * 1.7;
    for (i, l) in lines.iter().enumerate() {
        let s = w.shape_with(&mut m, face, l);
        font = s.font;
        widest = widest.max(s.width(size));
        cs += &format!("BT /F1 {} Tf 40 {} Td {} Tj ET\n", n(size), n(40.0 + lead * (lines.len() - i) as f64), s.show());
    }
    let content = m.add(flate_stream(Dict::new(), cs.as_bytes()));
    let page = m.add(
        Dict::new()
            .with("Type", name("Page"))
            .with("MediaBox", nums(&[0.0, 0.0, widest + 80.0, lead * (lines.len() + 1) as f64 + 60.0]))
            .with("Resources", Dict::new().with("Font", Dict::new().with("F1", Obj::Ref(font))))
            .with("Contents", Obj::Ref(content)),
    );
    m.pages.push(page);
    m.sync_pages();
    let pdf = Pdf::new(m.write()).unwrap();
    render_gray(&pdf.pages()[0], dpi / 72.0)
}

/// A poor scan: blurred, grey paper, noise.
fn worn(g: &Gray) -> Gray {
    let mut seed = 7u32;
    let mut noise = || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 24) as f32 / 255.0 - 0.5
    };
    let at = |x: usize, y: usize| g.px[y.min(g.h - 1) * g.w + x.min(g.w - 1)] as f32;
    let mut px = Vec::with_capacity(g.px.len());
    for y in 0..g.h {
        for x in 0..g.w {
            let mut s = 0.0;
            for (dy, wy) in [(0usize, 1.0), (1, 2.0), (2, 1.0)] {
                for (dx, wx) in [(0usize, 1.0), (1, 2.0), (2, 1.0)] {
                    s += wx * wy * at((x + dx).saturating_sub(1), (y + dy).saturating_sub(1));
                }
            }
            px.push((s / 16.0 * 0.72 + 40.0 + 50.0 * noise()).clamp(0.0, 255.0) as u8);
        }
    }
    Gray { w: g.w, h: g.h, px }
}

fn distance(a: &[char], b: &[char]) -> usize {
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut diag = std::mem::replace(&mut row[0], i + 1);
        for (j, y) in b.iter().enumerate() {
            let v = (diag + usize::from(x != y)).min(row[j] + 1).min(row[j + 1] + 1);
            diag = std::mem::replace(&mut row[j + 1], v);
        }
    }
    row[b.len()]
}

/// (characters, errors, Hanja, Hanja errors) with spaces left out, and errors in spacing too.
fn score(want: &[String], img: &Gray, lang: Lang) -> (usize, usize, usize, usize, String) {
    let got: Vec<String> = recognize_lang(img, lang).unwrap().iter().map(|l| l.words.iter().map(|w| w.text.as_str()).collect::<Vec<_>>().join(" ")).collect();
    let flat = |v: &[String]| v.concat().chars().filter(|c| !c.is_whitespace()).collect::<Vec<char>>();
    let only = |v: &[char]| v.iter().copied().filter(|&c| is_hanja(c)).collect::<Vec<char>>();
    let (w, g) = (flat(want), flat(&got));
    let spaced = distance(&want.join(" ").chars().collect::<Vec<_>>(), &got.join(" ").chars().collect::<Vec<_>>());
    let report = if std::env::var("OCR_SHOW").is_ok() { format!("\n{}", want.iter().zip(&got).filter(|(a, b)| a != b).map(|(a, b)| format!("   {a}\n > {b}")).collect::<Vec<_>>().join("\n")) } else { String::new() };
    let h = only(&w);
    (w.len(), distance(&w, &g), h.len(), distance(&h, &only(&g)), format!("with spaces {spaced} errors {report}"))
}

#[test]
#[ignore]
fn measure_pages() {
    let Ok(list) = std::env::var("OCR_TEST_FONTS") else { return println!("OCR_TEST_FONTS is not set") };
    let own = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let set: Vec<char> = include_str!("hanja.txt").chars().filter(|c| !c.is_whitespace()).collect();
    // Every seventh Hanja, in lines with particles as they stand in text.
    let every: Vec<String> = set.iter().step_by(7).copied().collect::<Vec<char>>().chunks(24).map(|c| c.chunks(4).zip(["은", "를", "에", "의", "과", "로"]).map(|(w, p)| w.iter().collect::<String>() + p).collect::<Vec<_>>().join(" ")).collect();
    for item in list.split(';') {
        let (path, index) = item.split_once('#').map_or((item, 0), |(p, i)| (p, i.parse().unwrap()));
        let f = face(path, index).unwrap_or_else(|| panic!("{path}: no font"));
        for (what, lines, lang) in [("mixed", own(&MIXED), Lang::Auto), ("every 7th Hanja", every.clone(), Lang::Auto), ("Hangul only, auto", own(&PLAIN), Lang::Auto), ("Hangul only, ko", own(&PLAIN), Lang::Korean), ("English, auto", own(&ENGLISH), Lang::Auto), ("English, en", own(&ENGLISH), Lang::English)] {
            for (kind, size, dpi, poor) in [("10.5 pt 300 dpi", 10.5, 300.0, false), ("10.5 pt 200 dpi", 10.5, 200.0, false), ("worn scan 300 dpi", 10.5, 300.0, true)] {
                let mut img = page(&f, &lines, size, dpi);
                if poor {
                    img = worn(&img);
                }
                let t = std::time::Instant::now();
                let (n, e, hn, he, more) = score(&lines, &img, lang);
                let pc = |n: usize, e: usize| 100.0 * (1.0 - e as f64 / n.max(1) as f64);
                println!("{:<22} {what:<18} {kind:<18} characters {:6.2}% ({e}/{n})  Hanja {:6.2}% ({he}/{hn})  {:>5} ms  {more}", f.ps_name, pc(n, e), pc(hn, he), t.elapsed().as_millis());
            }
        }
    }
}
