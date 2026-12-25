//! The pictures of the user's guide and the tutorial, taken from the running program in both
//! languages: `cargo xtask shots [scene ...]` → doc/images/{ko,en}/NAME.webp
use crate::{cdp, serve, util};
use anyhow::{anyhow, Result};
use serde_json::json;
use std::sync::atomic::{AtomicUsize, Ordering};

pub fn run(only: &[String]) -> Result<()> {
    crate::wasm("quick")?;
    let server = serve::start(0)?;
    let common = std::fs::read_to_string(util::root().join("test/pages/common.js"))?;
    let code = format!("{common}\n{}", include_str!("shots.js"));
    let open = |language: &str| -> Result<(cdp::Browser, cdp::Page)> {
        let (b, mut p) = cdp::Browser::launch(1280, 800)?;
        p.goto_app(&server.url)?;
        begin(&mut p, &server.url, language)?;
        Ok((b, p))
    };
    let names: Vec<String> = {
        let (_b, mut p) = open("ko")?;
        p.eval(&format!("{code}\nreturn Object.keys(scenes);"))?.as_array().into_iter().flatten().filter_map(|v| v.as_str().map(String::from)).filter(|n| only.is_empty() || only.contains(n)).collect()
    };
    let jobs: Vec<(&str, &String)> = ["ko", "en"].iter().flat_map(|l| names.iter().map(move |n| (*l, n))).collect();
    let next = AtomicUsize::new(0);
    let bad: Vec<String> = std::thread::scope(|s| {
        let work: Vec<_> = (0..4.min(jobs.len()))
            .map(|_| {
                s.spawn(|| -> Result<Vec<String>> {
                    let (_browser, mut p) = open("ko")?;
                    let mut bad = vec![];
                    while let Some((language, name)) = jobs.get(next.fetch_add(1, Ordering::SeqCst)) {
                        let folder = util::root().join("doc/images").join(language);
                        std::fs::create_dir_all(&folder)?;
                        let r = begin(&mut p, &server.url, language).and_then(|_| p.eval(&format!("{code}\nconst part = await scenes[{}](); document.querySelector('#notice')?.remove(); if (!part) return null; const r = document.querySelector(part).getBoundingClientRect(); return [Math.max(0, r.x - 10), Math.max(0, r.y - 10), r.width + 20, r.height + 20];", cdp::lit(name))));
                        match r {
                            Ok(at) => p.part(&folder.join(format!("{name}.webp")), at.as_array().map(|a| json!({ "x": a[0], "y": a[1], "width": a[2], "height": a[3], "scale": 1 })))?,
                            Err(e) => bad.push(format!("{language}/{name}: {e:#}")),
                        }
                    }
                    Ok(bad)
                })
            })
            .collect();
        work.into_iter().map(|w| w.join().unwrap()).collect::<Result<Vec<_>>>().map(|v| v.concat())
    })?;
    println!("doc/images: {} of {} pictures", jobs.len() - bad.len(), jobs.len());
    if bad.is_empty() { Ok(()) } else { Err(anyhow!(bad.join("\n"))) }
}

/// A fresh page in a language, without the welcome window.
pub fn begin(p: &mut cdp::Page, url: &str, language: &str) -> Result<()> {
    p.eval(&format!("window.onbeforeunload = null; window.__app.saved = true; localStorage.clear(); localStorage.setItem('mybuildingsketch.settings', JSON.stringify({{ language: '{language}', tutorial: false, theme: 'light' }})); return 1;"))?;
    p.eval("window.__old = 1; setTimeout(() => location.reload(), 0); return 1;")?;
    p.wait_for("!window.__old && document.readyState === 'complete' && window.__app", 20_000).map_err(|e| anyhow!("{e:#} ({url})"))
}
