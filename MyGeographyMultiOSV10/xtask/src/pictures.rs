//! The pictures on the start page, made by the program itself: `cargo xtask pictures [ids]`.
//! Examples → assets/examples/ (real maps and heights: this needs the network), moving
//! backgrounds → assets/backdrops/. `--to FOLDER` puts them elsewhere. `cargo xtask samples [ids]`
//! makes the example maps themselves → samples/, with marks and measures from the real heights.
use crate::{cdp, serve, util};
use anyhow::{anyhow, Result};
use std::sync::atomic::{AtomicUsize, Ordering};

pub fn run(args: &[String], samples: bool) -> Result<()> {
    crate::wasm("quick")?;
    let to = args.iter().position(|a| a == "--to").and_then(|i| args.get(i + 1)).map_or_else(|| util::root().join(if samples { "" } else { "assets" }), std::path::PathBuf::from);
    let named: Vec<&String> = args.iter().take_while(|a| !a.starts_with("--")).collect();
    let server = serve::start(0)?;
    let open = || -> Result<(cdp::Browser, cdp::Page)> {
        let (b, mut p) = cdp::Browser::launch(1200, 800)?;
        p.goto_app(&server.url)?;
        Ok((b, p))
    };
    let jobs: Vec<(String, String)> = {
        let (_b, mut p) = open()?;
        p.eval("const [{ EXAMPLES }, { SITES }] = await Promise.all([import('/src/examples.js'), import('/src/home.js')]); return [...EXAMPLES.map((e) => ['samples', `${e.group}/${e.id}`]), ...EXAMPLES.map((e) => ['examples', e.id]), ...SITES.map((s) => ['backdrops', s[0]])];")?
            .as_array().into_iter().flatten()
            .filter_map(|j| Some((j[0].as_str()?.to_string(), j[1].as_str()?.to_string())))
            .filter(|(kind, id)| (kind == "samples") == samples && (named.is_empty() || named.iter().any(|n| *n == id || id.ends_with(&format!("/{n}")))))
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
                                let file = to.join(kind).join(format!("{id}.{}", if samples { "mygeo" } else { "webp" }));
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
