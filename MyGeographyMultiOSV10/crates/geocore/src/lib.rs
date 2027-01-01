//! The MyGeography engine. It knows no network and no screen: the page brings it tiles and files,
//! and it answers with heights, lights, lines and models. `api.rs` is the door.
pub mod ai;
pub mod archive;
pub mod tell;
pub mod api;
pub mod build;
pub mod buildings;
pub mod contour;
pub mod dem;
pub mod export;
pub mod geo;
pub mod import;
pub mod measure;
pub mod mvt;
pub mod raster;
pub mod roofs;
pub mod shadow;
pub mod sources;
pub mod sun;
pub mod cityscape;
pub mod synth;
pub mod things;
pub mod town;

pub type R<T> = Result<T, String>;
