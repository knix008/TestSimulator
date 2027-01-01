//! What the page's site is made of: where each address comes from in the project. The server answers
//! from it directly (so a reload shows every edit), the web build writes it into dist/.
use crate::util::{self, root};
use anyhow::Result;
use std::path::PathBuf;

/// Addresses whose files stand elsewhere in the project.
const ALIASES: [(&str, &str); 3] = [("icon.svg", "assets/icon.svg"), ("file-icon.svg", "assets/file-icon.svg"), ("codecs", "vendor/codecs")];
/// Folders (and the page) served under their own name.
pub const TOPS: [&str; 5] = ["index.html", "src", "vendor", "doc", "samples"];

/// Written when it is asked for: the version, time and commit the About window shows.
pub const BUILD_INFO: &str = "src/build-info.js";

/// The file behind an address ("src/App.js" → src/App.jsx), None for none.
pub fn file(address: &str, tests: bool) -> Option<PathBuf> {
    for (from, to) in ALIASES {
        if let Some(rest) = address.strip_prefix(from) {
            if rest.is_empty() || rest.starts_with('/') {
                return Some(root().join(format!("{to}{rest}")));
            }
        }
    }
    let top = address.split('/').next().unwrap_or("");
    let path = if tests && top == "__xtask" {
        root().join("xtask/page").join(address.trim_start_matches("__xtask/"))
    } else if TOPS.contains(&top) || (tests && top == "test") {
        root().join(address)
    } else {
        return None;
    };
    // Modules are addressed as .js whatever they are written in.
    if !path.exists() && address.ends_with(".js") {
        return Some(path.with_extension("jsx"));
    }
    Some(path)
}

/// Is this one of the page's modules (and not a plain script, such as the documents' or the decoders')?
pub fn is_module(address: &str) -> bool {
    let code = [".js", ".jsx", ".mjs"].iter().any(|e| address.ends_with(e));
    code && ["src/", "vendor/", "test/", "__xtask/"].iter().any(|d| address.starts_with(d)) && !address.starts_with("vendor/codecs/")
}

pub fn build_info() -> Result<String> {
    let git = |args: &[&str]| util::git(args).unwrap_or_default();
    let info = serde_json::json!({
        "productName": util::NAME,
        "version": util::version()?,
        "buildTime": util::iso_now(),
        "gitCommit": git(&["rev-parse", "--short", "HEAD"]),
        "gitBranch": git(&["rev-parse", "--abbrev-ref", "HEAD"]),
    });
    Ok(format!("// Written by xtask (site.rs).\nexport default {info};\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_and_their_files() {
        assert_eq!(file("src/App.js", false), Some(root().join("src/App.jsx")));
        assert_eq!(file("src/i18n.js", false), Some(root().join("src/i18n.js")));
        assert_eq!(file("icon.svg", false), Some(root().join("assets/icon.svg")));
        assert_eq!(file("codecs/draco/draco_decoder.wasm", false), Some(root().join("vendor/codecs/draco/draco_decoder.wasm")));
        assert_eq!(file("src-tauri/Cargo.toml", false), None);
        // The tests' pages are there for the tests only.
        assert_eq!(file("test/lib.test.js", false), None);
        assert_eq!(file("__xtask/runner.html", true), Some(root().join("xtask/page").join("runner.html")));
    }

    #[test]
    fn modules_and_plain_scripts() {
        assert!(is_module("src/App.js") && is_module("vendor/three/three.module.min.js"));
        assert!(!is_module("doc/theme.js") && !is_module("vendor/codecs/basis/basis_transcoder.js") && !is_module("src/App.css"));
    }
}
