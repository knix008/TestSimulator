//! The pictures of the user's guide and the tutorial, taken from the running program in both
//! languages: `cargo xtask shots [scene ...]` → doc/images/{ko,en}/NAME.webp
//! Scenes named model_ID are the pictures of the 3D models on the start page → samples/solid/ID.webp,
//! film_ID the 48 pictures of those that move → samples/solid/ID.film.webp.
//! While working on the page: `--from FILE` takes further scenes (`scenes.name = async () => …`)
//! from a file, `--to FOLDER` puts the pictures there, `--ko` leaves the English ones out.
use crate::{cdp, serve, util};
use anyhow::{anyhow, Result};
use serde_json::json;
use std::sync::atomic::{AtomicUsize, Ordering};

pub fn run(args: &[String]) -> Result<()> {
    let after = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1));
    let only: Vec<String> = args.iter().enumerate().filter(|(i, a)| !a.starts_with("--") && !(*i > 0 && matches!(args[i - 1].as_str(), "--from" | "--to"))).map(|(_, a)| a.clone()).collect();
    let extra = after("--from").map(std::fs::read_to_string).transpose()?.unwrap_or_default();
    let target = after("--to").map(std::path::PathBuf::from).unwrap_or_else(|| util::root().join("doc/images"));
    let languages: &[&str] = if args.iter().any(|a| a == "--ko") { &["ko"] } else { &["ko", "en"] };
    crate::wasm("quick")?;
    let server = serve::start(0)?;
    let common = std::fs::read_to_string(util::root().join("test/pages/common.js"))?;
    let code = format!("{common}\n{}\n{extra}", include_str!("shots.js"));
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
    let jobs: Vec<(&str, &String)> = languages.iter().flat_map(|l| names.iter().filter(move |n| *l == "ko" || !(n.starts_with("model_") || n.starts_with("film_"))).map(move |n| (*l, n))).collect();
    let next = AtomicUsize::new(0);
    let bad: Vec<String> = std::thread::scope(|s| {
        let work: Vec<_> = (0..4.min(jobs.len()))
            .map(|_| {
                s.spawn(|| -> Result<Vec<String>> {
                    let (_browser, mut p) = open("ko")?;
                    let mut bad = vec![];
                    while let Some((language, name)) = jobs.get(next.fetch_add(1, Ordering::SeqCst)) {
                        let film = name.strip_prefix("film_").map(|n| format!("{n}.film"));
                        let model = name.strip_prefix("model_").or(film.as_deref());
                        let folder = if model.is_some() { util::root().join("samples/solid") } else { target.join(language) };
                        std::fs::create_dir_all(&folder)?;
                        let r = begin(&mut p, &server.url, language).and_then(|_| p.eval(&format!("{code}\nconst part = await scenes[{}](); document.querySelector('#notice')?.remove(); if (!part) return null; const r = document.querySelector(part).getBoundingClientRect(); if (part === '#cut') return [r.x, r.y, r.width, r.height]; return [Math.max(0, r.x - 10), Math.max(0, r.y - 10), r.width + 20, r.height + 20];", cdp::lit(name))));
                        match r {
                            Ok(at) => p.part(&folder.join(format!("{}.webp", model.unwrap_or(name))), at.as_array().map(|a| json!({ "x": a[0], "y": a[1], "width": a[2], "height": a[3], "scale": if film.is_some() { 2 } else { 1 } })))?,
                            Err(e) => bad.push(format!("{language}/{name}: {e:#}")),
                        }
                    }
                    Ok(bad)
                })
            })
            .collect();
        work.into_iter().map(|w| w.join().unwrap()).collect::<Result<Vec<_>>>().map(|v| v.concat())
    })?;
    println!("{}: {} of {} pictures", target.display(), jobs.len() - bad.len(), jobs.len());
    if bad.is_empty() { Ok(()) } else { Err(anyhow!(bad.join("\n"))) }
}

/// A fresh page in a language, without the welcome window.
pub fn begin(p: &mut cdp::Page, url: &str, language: &str) -> Result<()> {
    p.eval(&format!("localStorage.clear(); localStorage.setItem('mydraftcad.settings', JSON.stringify({{ language: '{language}', tutorial: false, theme: 'light' }})); return 1;"))?;
    p.eval("window.__old = 1; setTimeout(() => location.reload(), 0); return 1;")?;
    p.wait_for("!window.__old && document.readyState === 'complete' && window.__app?.ready", 20_000).map_err(|e| anyhow!("{e:#} ({url})"))
}
