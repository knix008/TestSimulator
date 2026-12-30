//! Lays documents out, writes them as PDF and draws the pages, next to a reference PDF when there is one.
//! HANGUL_PAIRS=list of `sample|pdf`, HANGUL_OUT=folder, HANGUL_ONE=part of a name, HANGUL_DRAW=pages to draw.
use hangulcore::*;
use std::{cell::RefCell, path::Path, rc::Rc};
#[path = "lines.rs"]
#[allow(dead_code)]
mod lines;

fn draw(pdf: &[u8], page: usize, scale: f32) -> Option<Vec<u8>> {
    use hayro::{hayro_interpret::InterpreterSettings, hayro_syntax::Pdf, render, vello_cpu::color::palette::css::WHITE, PixmapSettings, RenderCache, RenderSettings};
    let pdf = Pdf::new(pdf.to_vec()).ok()?;
    let page = pdf.pages().get(page)?;
    render(page, &RenderCache::new(), &InterpreterSettings::default(), &RenderSettings::default(), &PixmapSettings { x_scale: scale, y_scale: scale, bg_color: WHITE }).into_png().ok()
}

#[test]
fn drawn_pages() {
    let Ok(pairs) = std::env::var("HANGUL_PAIRS") else { return };
    let out = std::env::var("HANGUL_OUT").unwrap_or(".".into());
    let one = std::env::var("HANGUL_ONE").unwrap_or_default();
    let show: usize = std::env::var("HANGUL_DRAW").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    let from: usize = std::env::var("HANGUL_FROM").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    let list = std::fs::read_to_string(pairs).unwrap();
    let list: Vec<(&str, &str)> = list.lines().filter_map(|l| l.split_once('|')).filter(|l| l.0.contains(&one)).collect();
    let next = std::sync::atomic::AtomicUsize::new(0);
    let rows = std::sync::Mutex::new(vec![]);
    std::thread::scope(|t| for _ in 0..8 { std::thread::Builder::new().stack_size(32 << 20).spawn_scoped(t, || {
        lines::fonts();
        while let Some((s, r)) = list.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
            let name = Path::new(s).file_name().unwrap().to_string_lossy().to_string();
            let run = std::panic::catch_unwind(|| {
                let d = std::fs::read(s).unwrap();
                let doc = convert::open(&name, &d, "")?;
                let t0 = std::time::Instant::now();
                let cache = RefCell::new(layout::Cache::default());
                let lay = layout::layout(&doc, &cache, 0);
                let t1 = t0.elapsed().as_millis();
                let sheets: Vec<pdf::Sheet> = lay.pages.iter().map(|p| pdf::Sheet { w: p.w as f64, h: p.h as f64, parts: vec![pdf::Part { m: model::IDENTITY, clip: None, ops: Rc::new(paint::paint(&doc, p)) }] }).collect();
                let v = pdf::write(&sheets, &doc.bins, &Default::default());
                let _ = std::fs::write(format!("{out}/{name}.pdf"), &v);
                Ok::<_, String>((lay.pages.len(), t1, t0.elapsed().as_millis(), v))
            });
            let known = if r.is_empty() { None } else { std::fs::read(r).ok() };
            let want = known.as_ref().and_then(|d| hayro::hayro_syntax::Pdf::new(d.clone()).ok()).map_or(0, |p| p.pages().len());
            let text = match run {
                Ok(Ok((n, a, b, v))) => {
                    for i in from..from + show {
                        if let Some(p) = draw(&v, i, 1.3) { let _ = std::fs::write(format!("{out}/{name}-{i}a.png"), p); }
                        if let Some(p) = known.as_ref().and_then(|k| draw(k, i, 1.3)) { let _ = std::fs::write(format!("{out}/{name}-{i}b.png"), p); }
                    }
                    format!("{} {n:4} {want:4}  {a:5} ms {b:5} ms  {name}", if want == 0 { "?" } else if n == want { "=" } else { "x" })
                }
                Ok(Err(e)) => format!("e {name}: {e}"),
                Err(_) => format!("! {name} stopped"),
            };
            rows.lock().unwrap().push(text);
        }
    }).unwrap(); });
    let mut rows = rows.into_inner().unwrap();
    rows.sort();
    println!("{}", rows.join("\n"));
}

/// Compares where paragraphs of the body stand with the lines stored in the files.
/// HANGUL_SAMPLES=folder, HANGUL_ONE=part of a name.
#[test]
fn stored_places() {
    let Ok(dir) = std::env::var("HANGUL_SAMPLES") else { return };
    let one = std::env::var("HANGUL_ONE").ok();
    let mut files: Vec<_> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|e| e == "hwp")).collect();
    files.retain(|f| one.as_ref().is_none_or(|o| f.to_string_lossy().contains(o)));
    let next = std::sync::atomic::AtomicUsize::new(0);
    let rows = std::sync::Mutex::new(vec![]);
    std::thread::scope(|t| for _ in 0..8 { std::thread::Builder::new().stack_size(32 << 20).spawn_scoped(t, || {
        lines::fonts();
        while let Some(f) = files.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
            let Ok(d) = hwp::read(&std::fs::read(f).unwrap(), None) else { continue };
            let segs = d.lines.clone();
            let lay = layout::layout(&d, &RefCell::new(layout::Cache::default()), 0);
            // Paragraph → page and height of its rows.
            let mut ours = std::collections::HashMap::<(usize, u32), Vec<(usize, i32, i32, usize)>>::new();
            fn walk(items: &[layout::Item], y0: i32, page: usize, p: &layout::Page, ours: &mut std::collections::HashMap<(usize, u32), Vec<(usize, i32, i32, usize)>>) {
                for i in items {
                    if let layout::Item::Row { para, row, y, lay, .. } = i {
                        ours.entry((p.sec, *para)).or_default().push((page, y + y0 - p.area[1], lay.rows[*row as usize].h, lay.rows[*row as usize].from));
                    }
                }
            }
            for (n, p) in lay.pages.iter().enumerate() { walk(&p.items, 0, n, p, &mut ours); }
            let (mut good, mut bad, mut jump, mut first) = (0, 0, 0, vec![]);
            let mut last: Option<(i32, i32)> = None;
            let mut why = String::new();
            for (si, s) in d.sections.iter().enumerate() {
                for (pi, p) in s.paras.iter().enumerate() {
                    let (Some(a), Some(b)) = (ours.get(&(si, pi as u32)), segs.get(&p.rev)) else { continue };
                    if std::env::var("HANGUL_LOW").is_ok() {
                        let g = &s.def.page;
                        let body = g.size().1 - g.top - g.header - g.bottom - g.footer;
                        for r in b.iter().filter(|r| r[1] + r[2] > body) {
                            println!("LOW {:6} over, h {} th {} gap {} text {} ctrls {} {}", r[1] + r[2] - body, r[2], r[3], r[5], p.text.len(), p.ctrls.len(), f.file_name().unwrap().to_string_lossy());
                        }
                    }
                    if std::env::var("HANGUL_TB").is_ok() {
                        let fl: Vec<_> = p.ctrls.iter().filter_map(|c| c.common()).filter(|o| o.inline() == 0).collect();
                        if let ([o], Some(nx)) = (&fl[..], s.paras.get(pi + 1)) {
                            if let (true, Some(n), Some(pv)) = (o.vrel() == 2 && o.wrap() == 1, segs.get(&nx.rev).and_then(|v| v.first()), pi.checked_sub(1).and_then(|i| segs.get(&s.paras[i].rev)).and_then(|v| v.last())) {
                                println!("TB {}.{pi} prev end {} y {:?} last+h+gap {} next {} | h {} oy {} m {:?} before {} after {} nb {} text {} cap {} ours {} {}", si, pv[1] + pv[2] + pv[5], b.iter().map(|r| r[1]).collect::<Vec<_>>(), b.last().map_or(0, |r| r[1] + r[2] + r[5]), n[1], o.h, o.y, &o.margin, d.info.ps(p.ps).before, d.info.ps(p.ps).after, d.info.ps(nx.ps).before, p.text.len() - p.ctrls.len(), p.ctrls.iter().any(|c| c.caption().is_some()), a.first().map_or(0, |r| r.1), f.file_name().unwrap().to_string_lossy());
                            }
                        }
                    }
                    let Some(b0) = b.first() else { continue };
                    let a0 = a[0];
                    if std::env::var("HANGUL_SHOW").is_ok_and(|v| v.split_once('-').is_some_and(|(x, y)| pi >= x.parse().unwrap() && pi <= y.parse().unwrap())) {
                        println!("{si}.{pi} ours {:?}\n      file {:?}", a.iter().map(|r| (r.0 + 1, r.1, r.2)).collect::<Vec<_>>(), b.iter().map(|r| (r[1], r[2])).collect::<Vec<_>>());
                    }
                    // Where the first row of each page differs.
                    let ka = a.windows(2).position(|w| w[1].0 != w[0].0 || w[1].1 < w[0].1);
                    let kb = b.windows(2).position(|w| w[1][1] < w[0][1]);
                    if a.len() == b.len() && ka != kb {
                        jump += 1;
                        first.push(format!("     {si}.{pi} page {} SPLIT ours {ka:?} at {:?} file {kb:?} at {:?} ps {}", a0.0 + 1, ka.map(|k| a[k].1), kb.map(|k| b[k][1]), p.ps));
                    }
                    // The way from the paragraph before to this one, within a page.
                    if let Some((pa, pb)) = last {
                        if a0.1 > pa && b0[1] > pb {
                            let d = (a0.1 - pa) - (b0[1] - pb);
                            if d.abs() < 30 { good += 1 } else {
                                bad += 1;
                                let t: String = p.text.iter().map(|u| if u.c == model::OBJ { '§' } else { u.c }).take(36).collect();
                                first.push(format!("     {si}.{pi} page {} step {} file {} ({d:+}) before: {why} | {t}", a0.0 + 1, a0.1 - pa, b0[1] - pb));
                            }
                        } else if (a0.1 > pa) != (b0[1] > pb) {
                            jump += 1;
                            first.push(format!("     {si}.{pi} page {} {} ours {} file {} before: {why}", a0.0 + 1, if a0.1 > pa { "FILE BREAKS" } else { "WE BREAK" }, a0.1, b0[1]));
                        }
                    }
                    why = format!("h {}/{} rows {}/{} gap {} ctrls {} ps {}", a0.2, b0[2], a.len(), b.len(), b0[5], p.ctrls.iter().map(|c| c.common().map_or("-".to_string(), |o| format!("{}{}", o.inline(), o.wrap()))).collect::<String>(), p.ps);
                    last = Some((a0.1, b0[1]));

                }
            }
            rows.lock().unwrap().push((bad + jump, good, jump, f.file_name().unwrap().to_string_lossy().to_string(), first));
        }
    }).unwrap(); });
    let mut v = rows.into_inner().unwrap();
    v.sort();
    let (b, g) = v.iter().fold((0, 0), |t, x| (t.0 + x.0, t.1 + x.1));
    println!("steps the same: {g} of {}", b + g);
    for x in v {
        println!("{:5} good {:5} bad {:4} breaks  {}", x.1, x.0, x.2, x.3);
        if one.is_some() { println!("{}", x.4.join("\n")) }
    }
}
