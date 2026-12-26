//! The 3D engine → public/solid.bin (WebAssembly, packed with gzip) and solid.json (its size and a
//! mark that changes with it, so browsers may keep it). A workspace of its own with a newer Rust;
//! the first build reads about 2 GB of sources and takes half an hour, later ones seconds.
use crate::util;
use anyhow::{bail, Context, Result};
use flate2::{write::GzEncoder, Compression};
use std::{hash::Hasher, io::Write, path::PathBuf};

/// `--pack`: only packs what was built. `--fast`: without wasm-opt.
pub fn run(args: &[String]) -> Result<()> {
    let has = |a: &str| args.iter().any(|x| x == a);
    let root = util::root();
    let target = root.join("target/solid");
    if !has("--pack") {
        let ok = util::command("cargo")
            // The newer Rust that solid/rust-toolchain.toml names, not the one that runs this tool.
            .env_remove("RUSTUP_TOOLCHAIN").env_remove("CARGO").env_remove("RUSTC")
            .args(["build", "--release", "--target", "wasm32-unknown-unknown", "--target-dir"]).arg(&target)
            .current_dir(root.join("solid")).status()?.success();
        if !ok {
            bail!("the 3D engine does not build");
        }
    }
    let built = target.join("wasm32-unknown-unknown/release/solidwasm.wasm");
    let mut from = built.clone();
    if !has("--fast") {
        if let Some(tool) = optimizer() {
            let small = target.join("solid.opt.wasm");
            let age = |p: &PathBuf| std::fs::metadata(p).and_then(|m| m.modified()).ok();
            if age(&small) < age(&built) || age(&small).is_none() {
                println!("  wasm-opt makes it smaller; this takes long…");
                let ok = util::command(&tool.to_string_lossy()).arg(&built).args(["-Oz", "--all-features", "--disable-gc", "--disable-custom-descriptors", "--strip-debug", "--strip-producers", "-o"]).arg(&small).status()?.success();
                if !ok {
                    bail!("wasm-opt failed");
                }
            }
            from = small;
        }
    }
    let wasm = std::fs::read(&from).with_context(|| format!("no {}: cargo xtask solid", from.display()))?;
    let mut z = GzEncoder::new(vec![], Compression::best());
    z.write_all(&wasm)?;
    let packed = z.finish()?;
    let mut mark = std::hash::DefaultHasher::new();
    mark.write(&packed);
    let public = root.join("public");
    std::fs::create_dir_all(&public)?;
    std::fs::write(public.join("solid.bin"), &packed)?;
    std::fs::write(public.join("solid.json"), format!("{{\"size\":{},\"mark\":\"{:016x}\"}}\n", packed.len(), mark.finish()))?;
    println!("public/solid.bin: {:.1} MB, unpacked {:.1} MB", packed.len() as f64 / 1e6, wasm.len() as f64 / 1e6);
    Ok(())
}

/// Before anything is packed for users the 3D engine must be there.
pub fn need() -> Result<()> {
    if util::root().join("public/solid.bin").exists() { Ok(()) } else { run(&[]) }
}

/// wasm-opt: named by WASM_OPT, or on the PATH.
fn optimizer() -> Option<PathBuf> {
    let name = format!("wasm-opt{}", std::env::consts::EXE_SUFFIX);
    std::env::var_os("WASM_OPT").map(PathBuf::from).or_else(|| std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join(&name)).find(|p| p.exists()))
}
