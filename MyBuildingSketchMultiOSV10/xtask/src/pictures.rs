//! The pictures of the examples on the start page, taken from the models themselves
//! (samples/pictures/, part of `cargo xtask samples`).
use crate::{cdp, serve, util};
use anyhow::{anyhow, Result};
use std::sync::atomic::{AtomicUsize, Ordering};

pub fn run(ids: &[String]) -> Result<()> {
    crate::wasm("quick")?;
    let server = serve::start(0)?;
    let ids: Vec<String> = if ids.is_empty() { (1..=40).map(|i| format!("{i:02}")).collect() } else { ids.to_vec() };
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
