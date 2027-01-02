//! The pictures on the start page, made by the program itself: `cargo xtask pictures [ids]`.
//! The forty places → assets/places/ (real maps and heights: this needs the network), the looks of
//! the turning earth → assets/backdrops/. `--to FOLDER` puts them elsewhere.
use crate::{cdp, serve, util};
use anyhow::{anyhow, Result};
use std::sync::atomic::{AtomicUsize, Ordering};

pub fn run(args: &[String]) -> Result<()> {
    crate::wasm("quick")?;
    let to = args.iter().position(|a| a == "--to").and_then(|i| args.get(i + 1)).map_or_else(|| util::root().join("assets"), std::path::PathBuf::from);
    let named: Vec<&String> = args.iter().take_while(|a| !a.starts_with("--")).collect();
    let server = serve::start(0)?;
    let open = || -> Result<(cdp::Browser, cdp::Page)> {
        let (b, mut p) = cdp::Browser::launch(1200, 800)?;
        p.goto_app(&server.url)?;
        Ok((b, p))
    };
    let jobs: Vec<(String, String)> = {
        let (_b, mut p) = open()?;
        p.eval("const [{ PLACES }, { SITES }] = await Promise.all([import('/src/places.js'), import('/src/home.js')]); return [...PLACES.map((e) => ['places', e.id]), ...SITES.map((s) => ['backdrops', s[0]])];")?
            .as_array().into_iter().flatten()
            .filter_map(|j| Some((j[0].as_str()?.to_string(), j[1].as_str()?.to_string())))
            .filter(|(kind, id)| named.is_empty() || named.iter().any(|n| *n == id || *n == kind))
            .collect()
    };
    let next = AtomicUsize::new(0);
    let bad: Vec<String> = std::thread::scope(|s| {
        let work: Vec<_> = (0..3.min(jobs.len()))
            .map(|_| {
                s.spawn(|| -> Result<Vec<String>> {
                    let (_browser, mut p) = open()?;
                    let mut bad = vec![];
                    while let Some((kind, id)) = jobs.get(next.fetch_add(1, Ordering::SeqCst)) {
                        let r = p.eval(&format!("const [KIND, ID] = [{}, {}];\n{}", cdp::lit(kind), cdp::lit(id), include_str!("pictures.js")));
                        match r.and_then(|v| v.as_str().map(cdp::unbase64).filter(|b| b.len() > 300).ok_or_else(|| anyhow!("nothing came"))) {
                            Ok(b) => {
                                println!("{kind:<10} {id:<14} {:>6} bytes", b.len());
                                let file = to.join(kind).join(format!("{id}.webp"));
                                std::fs::create_dir_all(file.parent().unwrap())?;
                                std::fs::write(file, b)?;
                            }
                            Err(e) => bad.push(format!("{kind}/{id}: {e:#}")),
                        }
                    }
                    Ok(bad)
                })
            })
            .collect();
        work.into_iter().map(|w| w.join().unwrap()).collect::<Result<Vec<_>>>().map(|v| v.concat())
    })?;
    if bad.is_empty() { Ok(()) } else { Err(anyhow!(bad.join("\n"))) }
}
