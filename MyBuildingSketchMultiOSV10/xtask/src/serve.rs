//! The web version from the sources as they are (index.html, src/, doc/, assets/ and public/ at the
//! top; nothing cached, so a reload shows the latest code), with rooms for working together.
use crate::util;
use anyhow::Result;
use bimserver::{http, Hub};
use std::sync::Arc;

pub struct Server {
    pub url: String,
}

/// These come from the project folder, everything else from public/.
pub const SOURCE_TOPS: [&str; 7] = ["index.html", "print.html", "guide.html", "src", "doc", "assets", "samples"];

/// Starts serving on 127.0.0.1:`port` (0: any free port) in the background.
pub fn start(port: u16) -> Result<Server> {
    let files: http::Files = Arc::new(|path: &str| {
        let top = path.split('/').next().unwrap_or("");
        let file = if SOURCE_TOPS.contains(&top) { util::root().join(path) } else { util::root().join("public").join(path) };
        std::fs::read(file).ok()
    });
    let port = http::start("127.0.0.1", port, Arc::new(Hub::default()), files)?;
    Ok(Server { url: format!("http://127.0.0.1:{port}/") })
}
