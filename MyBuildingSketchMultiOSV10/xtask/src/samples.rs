//! The examples as buildings that can be opened: samples/schemes.txt says in short what each one is,
//! `cargo xtask samples` builds them into samples/NN-name.mbs and takes their pictures.
use crate::{pictures, util};
use anyhow::{anyhow, Result};
use std::sync::atomic::{AtomicUsize, Ordering};

pub fn run(ids: &[String]) -> Result<()> {
    let all: Vec<_> = bimcore::samples::list().into_iter().filter(|s| ids.is_empty() || ids.contains(&s.id)).collect();
    let folder = util::root().join("samples");
    std::fs::create_dir_all(&folder)?;
    let next = AtomicUsize::new(0);
    std::thread::scope(|s| {
        let work: Vec<_> = (0..4).map(|_| s.spawn(|| -> Result<()> {
            while let Some(one) = all.get(next.fetch_add(1, Ordering::SeqCst)) {
                let d = bimcore::samples::finished(&one.id).map_err(|e| anyhow!("{}: {e}", one.id))?;
                std::fs::write(folder.join(&one.file), d.to_json())?;
            }
            Ok(())
        })).collect();
        work.into_iter().try_for_each(|w| w.join().unwrap())
    })?;
    println!("samples/: {} buildings", all.len());
    pictures::run(ids)
}
