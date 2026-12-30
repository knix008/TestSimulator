//! Compares our lines with the lines stored in real documents. HANGUL_SAMPLES names the folder.
use hangulcore::{font, hwp, model::*, text::*};
use std::collections::BTreeMap;

pub fn fonts() {
    for f in ["HANBatang.ttf", "HANBatangB.ttf", "HANDotum.ttf", "HANDotumB.ttf", "batang.ttc", "gulim.ttc", "malgun.ttf", "malgunbd.ttf", "times.ttf", "timesbd.ttf", "arial.ttf", "arialbd.ttf", "HANBatangExt.ttf", "HYHWPEQ.TTF", "seguisym.ttf"] {
        if let Ok(d) = std::fs::read(format!("C:/Windows/Fonts/{f}")) {
            font::with(|b| b.add(d, None));
        }
    }
}

#[test]
fn stored_lines() {
    let Ok(dir) = std::env::var("HANGUL_SAMPLES") else { return };
    let one = std::env::var("HANGUL_ONE").ok();
    let known = std::env::var("HANGUL_KNOWN").is_ok();
    let mut files: Vec<_> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|e| e == "hwp")).collect();
    files.retain(|f| one.as_ref().map_or(f.metadata().unwrap().len() < 1_500_000, |o| f.to_string_lossy().contains(o)));
    files.sort();
    let next = std::sync::atomic::AtomicUsize::new(0);
    let out = std::sync::Mutex::new((vec![], BTreeMap::<String, usize>::new()));
    let work = || {
        fonts();
        while let Some(f) = files.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
            let Ok(d) = hwp::read(&std::fs::read(f).unwrap(), None) else { continue };
            let segs = d.lines.clone();
            let counted = Counted::default();
            let set = Setter { info: &d.info, counted: &counted, tab: 8000, page: (1, 1), size: &|p, n| p.ctrls[n].common().map_or((0, 0, 0.85), |o| (o.w, o.h, 0.85)), lines: None, tight: false };
            let (mut ok, mut bad, mut why) = (0, 0, BTreeMap::<String, usize>::new());
            d.walk(&mut |p| {
                let Some(s) = segs.get(&p.rev).filter(|s| s.len() > 1) else { return };
                let ps = d.info.ps(p.ps);
                // Rows next to an object have other widths; those are for the page test.
                if ps.head() != 0 || p.text.iter().any(|u| u.c == TAB) || s.windows(2).skip(1).any(|w| w[0][7] != w[1][7]) || s.iter().any(|l| l[7] < 3000) || p.ctrls.iter().any(|c| c.common().is_some_and(|o| o.inline() == 0) || matches!(c, Ctrl::AutoNum { .. })) {
                    return;
                }
                let here = |c: &Unit| { let l = lang_of(c.c); font::with(|b| b.has(d.info.font_name(l, d.info.cs(c.cs).fonts[l]))) };
                if known && !p.text.iter().all(|c| c.c == OBJ || c.c == ' ' || here(c)) { return }
                let own = (ps.indent / 2).max(0);
                let lay = set.set(&std::sync::Arc::new(p.clone()), s[0][7] + own + ps.left / 2 + ps.right / 2, 0, None);
                if let Ok(want) = std::env::var("HANGUL_FIT") {
                    let u: Vec<char> = p.text.iter().map(|u| u.c).collect();
                    let cs = d.info.cs(p.text[0].cs);
                    if p.text.iter().all(|t| t.cs == p.text[0].cs) && d.info.font_name(0, cs.fonts[0]) == want && !u.contains(&OBJ) && !u.contains(&LINE) && ps.hangul_break() == 1 {
                        let sum = |r: &[char]| { let mut v = [0.0f32; 5]; for c in r { let l = lang_of(*c); let w = set.glyph(*c, p.text[0].cs).w / cs.size as f32; match *c { ' ' => v[2] += 1.0, _ if l == 0 => v[0] += 1.0, _ if l == 2 => v[1] += 1.0, _ if l == 1 => v[3] += w, _ => v[4] += w } } v };
                        for k in 0..s.len() - 1 {
                            let (a, b) = (s[k][0] as usize, s[k + 1][0] as usize);
                            let mut e = b; while e > a && u[e - 1] == ' ' { e -= 1 }
                            let full = s[k][7] as f32 / cs.size as f32;
                            let next = b + 1;
                            let tail = u[a..next].iter().all(|c| lang_of(*c) == 0 || *c == ' ') || (lang_of(u[b]) == 0 && lang_of(u[next.min(u.len() - 1)]) == 0);
                            println!("FIT {} {} {} {full} {:?} {:?} {}", cs.ratio[0], cs.spacing[0], ps.squeeze(), sum(&u[a..e]), sum(&u[a..next]), tail);
                        }
                    }
                }
                let a: Vec<i32> = lay.rows.iter().map(|r| r.from as i32).collect();
                let b: Vec<i32> = s.iter().map(|l| l[0]).collect();
                if a == b { ok += 1 } else {
                    bad += 1;
                    if one.is_some() && bad < 12 {
                        let k = a.iter().zip(&b).position(|(x, y)| x != y).unwrap_or(a.len().min(b.len()) - 1).max(1) - 1;
                        let t: String = p.text[b[k] as usize..].iter().take(70).map(|u| u.c).collect();
                        let cs = d.info.cs(p.text[b[k] as usize].cs);
                        let g: Vec<String> = lay.glyphs[b[k] as usize..].iter().take(24).map(|g| format!("{}{}", g.c, g.w as i32)).collect(); println!("{} fsp {} auto {} {} attr {:x}", g.join(" "), cs.font_space(), ps.auto_latin(), ps.auto_digit(), cs.attr); println!("w {} ps {:?} al {} ratio {:?} sp {:?} size {} font {} {}\n   ours {a:?}\n   file {b:?}\n   used {:?} {t}", s[k][7], (ps.latin_break(), ps.hangul_break(), ps.squeeze()), ps.align(), &cs.ratio[..2], &cs.spacing[..2], cs.size, d.info.font_name(0, cs.fonts[0]), d.info.font_name(1, cs.fonts[1]), lay.rows[k.min(lay.rows.len() - 1)].used);
                    }
                }
                for (r, l) in lay.rows.iter().zip(s) {
                    for (n, x, y) in [("h", r.h, l[2]), ("th", r.th, l[3]), ("base", r.base, l[4]), ("gap", r.gap, l[5]), ("w", r.w, l[7]), ("x", r.x, l[6])] {
                        if (x - y).abs() > 8 {
                            *why.entry(n.to_string()).or_default() += 1;
                            if one.is_some() && why[n] < 5 { println!("{n}: ours {x} file {y} kind {} {} indent {} left {} seg {l:?}", ps.spacing_kind(), ps.spacing, ps.indent, ps.left) }
                        }
                    }
                    *why.entry("rows".into()).or_default() += 1;
                }
            });
            let mut o = out.lock().unwrap();
            o.0.push((ok, bad, f.file_name().unwrap().to_string_lossy().to_string(), why.clone()));
            for (k, v) in why {
                *o.1.entry(k).or_default() += v;
            }
        }
    };
    std::thread::scope(|s| (0..6).for_each(|_| drop(s.spawn(work))));
    let (mut v, sum) = out.into_inner().unwrap();
    let (a, b) = v.iter().fold((0, 0), |t, x| (t.0 + x.0, t.1 + x.1));
    println!("paragraphs with the same lines: {a} of {} ({:.1}%)\nrows that differ: {sum:?}", a + b, a as f64 * 100.0 / (a + b).max(1) as f64);
    v.sort_by_key(|x| std::cmp::Reverse(x.1));
    v.iter().take(22).for_each(|x| println!("{:5} good {:5} bad  {}  {:?}", x.0, x.1, x.2, x.3));
}
