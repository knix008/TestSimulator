//! MySVGEditor's core logic in Rust, shared by the desktop side (linked natively into src-tauri) and
//! the page (compiled to WebAssembly by crates/svgwasm, called synchronously).
pub mod colors;
pub mod geom;
pub mod geometry;
pub mod markdown;
pub mod pathdata;
pub mod raster;
pub mod samples;
pub mod shapes;
pub mod svgtext;
pub mod templates;
pub mod trace;
