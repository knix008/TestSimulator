//! The pictures of the examples on the start page, taken from the models themselves
//! (samples/pictures/, part of `cargo xtask samples`), and those of the moving backgrounds.
use crate::{cdp, serve, util};
use anyhow::{anyhow, Result};
use std::sync::atomic::{AtomicUsize, Ordering};

pub fn run(ids: &[String]) -> Result<()> {
    crate::wasm("quick")?;
    let server = serve::start(0)?;
    let ids: Vec<String> = if ids.is_empty() { (1..=65).map(|i| format!("{i:02}")).collect() } else { ids.to_vec() };
    let folder = util::root().join("samples/pictures");
    std::fs::create_dir_all(&folder)?;
    let next = AtomicUsize::new(0);
    std::thread::scope(|s| {
        let work: Vec<_> = (0..4.min(ids.len()))
            .map(|_| {
                s.spawn(|| -> Result<()> {
                    let (_browser, mut p) = cdp::Browser::launch(1200, 800)?;
                    p.goto_app(&server.url)?;
                    while let Some(id) = ids.get(next.fetch_add(1, Ordering::SeqCst)) {
                        let v = p.eval(&include_str!("pictures.js").replace("ID)", &format!("{})", cdp::lit(id))))?;
                        for (i, end) in ["", "-frame"].iter().enumerate() {
                            let b = v[i].as_str().and_then(bimcore::cloud::unbase64).ok_or_else(|| anyhow!("{id}: no picture"))?;
                            std::fs::write(folder.join(format!("{id}{end}.webp")), b)?;
                        }
                    }
                    Ok(())
                })
            })
            .collect();
        work.into_iter().try_for_each(|w| w.join().unwrap())
    })?;
    println!("samples/pictures: {} examples", ids.len());
    Ok(())
}

/// The small pictures of the moving backgrounds → assets/backdrops/. For looking at them closely:
/// `cargo xtask backdrops [ids] --to FOLDER [--size 960x540] [--view near] [--light night] [--part 0.6]`.
pub fn backdrops(args: &[String]) -> Result<()> {
    crate::wasm("quick")?;
    let after = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).map(String::as_str);
    let source = std::fs::read_to_string(util::root().join("src/home.js"))?;
    let list = source.split("export const SITES = [").nth(1).and_then(|t| t.split("];").next()).ok_or_else(|| anyhow!("no SITES in home.js"))?;
    let named: Vec<&String> = args.iter().take_while(|a| !a.starts_with("--")).collect();
    let ids: Vec<&str> = list.split("['").skip(1).filter_map(|t| t.split('\'').next()).filter(|id| named.is_empty() || named.iter().any(|n| n == id)).collect();
    let folder = after("--to").map_or_else(|| util::root().join("assets/backdrops"), std::path::PathBuf::from);
    std::fs::create_dir_all(&folder)?;
    let (w, h) = after("--size").unwrap_or("240x135").split_once('x').ok_or_else(|| anyhow!("--size WIDTHxHEIGHT"))?;
    let (w, h, part): (u32, u32, f64) = (w.parse()?, h.parse()?, after("--part").unwrap_or("0.6").parse()?);
    let (view, light) = (after("--view").unwrap_or("far"), after("--light").unwrap_or("day"));
    let server = serve::start(0)?;
    let next = AtomicUsize::new(0);
    std::thread::scope(|s| {
        let work: Vec<_> = (0..4.min(ids.len()))
            .map(|_| {
                s.spawn(|| -> Result<()> {
                    let (_browser, mut p) = cdp::Browser::launch(1200, 800)?;
                    p.goto_app(&server.url)?;
                    while let Some(id) = ids.get(next.fetch_add(1, Ordering::SeqCst)) {
                        let what = format!("[{}, {w}, {h}, {}, {}, {part}]", cdp::lit(id), cdp::lit(view), cdp::lit(light));
                        let v = p.eval(&include_str!("backdrops.js").replace("WHAT", &what))?;
                        let b = v["picture"].as_str().and_then(bimcore::cloud::unbase64).ok_or_else(|| anyhow!("{id}: no picture"))?;
                        std::fs::write(folder.join(format!("{id}.webp")), b)?;
                        println!("{id:<12} {:>8} triangles {:>5} calls {:>6.2} ms to move", v["triangles"], v["calls"], v["ms"].as_f64().unwrap_or(0.0));
                    }
                    Ok(())
                })
            })
            .collect();
        work.into_iter().try_for_each(|w| w.join().unwrap())
    })
}
