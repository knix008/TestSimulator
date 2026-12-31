//! Typesetting: which engines there are (`engine`), one run from source to PDF (`build`), the index (`index`), and
//! LaTeX packages that are downloaded, installed and removed (`store`, `trial`).
pub mod build;
pub mod desk;
pub mod engine;
pub mod fonts;
pub mod guard;
pub mod index;
pub mod ps;
pub mod store;
pub mod trial;

pub type R<T> = Result<T, String>;
pub fn say(e: impl std::fmt::Display) -> String { e.to_string() }

/// A program that opens no window of its own.
pub fn quiet(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    #[allow(unused_mut)]
    let mut c = std::process::Command::new(program);
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    c
}
/// Whole or not at all.
pub fn write_whole(path: &std::path::Path, d: &[u8]) -> R<()> {
    let part = path.with_extension(format!("{}.part", std::process::id()));
    std::fs::write(&part, d).map_err(say)?;
    std::fs::rename(&part, path).map_err(|e| { let _ = std::fs::remove_file(&part); say(e) })
}
