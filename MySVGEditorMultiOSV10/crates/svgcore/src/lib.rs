//! MySVGEditor's core logic in Rust, shared by the desktop side (linked natively into src-tauri) and
//! the page (compiled to WebAssembly by crates/svgwasm, called synchronously).
pub mod geom;
pub mod geometry;
pub mod pathdata;
pub mod svgtext;
pub mod trace;
