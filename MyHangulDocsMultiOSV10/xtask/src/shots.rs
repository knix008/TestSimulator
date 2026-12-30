//! `cargo xtask shots`: the user's guide pictures. The app runs from its sources in a headless Edge /
//! Chrome; for each language (ko, en) test/guide-shots.js sets up one scene after another and each is
//! photographed into doc/images/<language>/<name>.png (the guide links them as images/<language>/…).
use crate::cdp::{self, Browser};
use crate::serve::{self, Site};
use crate::util::root;
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};

const SCENES: &str = "test/guide-shots.js";
const WIDTH: u32 = 1360;
const HEIGHT: u32 = 900;

pub fn shots() -> Result<()> {
    // SHOTS_SCENES (another scenes file under test/) and SHOTS_OUT (a folder) photograph other scenes
    // somewhere else, e.g. every template while checking them; the guide uses the defaults.
    let scenes = std::env::var("SHOTS_SCENES").unwrap_or_else(|_| SCENES.to_string());
    let out_root = std::env::var("SHOTS_OUT").map(std::path::PathBuf::from).unwrap_or_else(|_| root().join("doc").join("images"));
    capture(&scenes, &out_root)
}

/// `cargo xtask samples`: the examples of the start page as files, to look at and to test with.
pub fn samples() -> Result<()> {
    crate::util::run("cargo", &["run", "--quiet", "-p", "hangulcore", "--profile", "quick", "--example", "samples", "--", &root().join("samples").to_string_lossy()], &root())
}

/// `cargo xtask thumbs`: the first page of each example as the start page shows it. Run it after changing an
/// example or the layout; the pictures are checked in.
pub fn thumbs() -> Result<()> {
    crate::web::wasm(false, true)?;
    let server = serve::start(Site::Sources { tests: true }, 0)?;
    let (_browser, mut page) = Browser::launch(WIDTH, HEIGHT)?;
    page.goto_app(&format!("{}?quiet", server.url))?;
    let out = root().join("assets").join("thumbs");
    std::fs::create_dir_all(&out)?;
    let count = page.eval("return globalThis.__app.sampleList().samples.length;")?.as_u64().context("no examples")?;
    for n in 0..count {
        let data = page.eval(&format!("const {{ ask }} = await import('/src/engine.js'); const {{ toBase64 }} = await import('/src/platform/native.js'); const doc = ask('sample', {{ n: {n}, name: 'x' }}).value.doc; const r = toBase64(ask('page_png', {{ doc, page: 0, scale: 0.5 }}).data); ask('close', {{ doc }}); return r;"))?;
        std::fs::write(out.join(format!("{:02}.png", n + 1)), base64(data.as_str().context("no picture")?)?)?;
    }
    println!("{count} pictures: {}", out.display());
    Ok(())
}

/// Runs every scene of `scenes` in each language and photographs it into `out_root`/<language>/.
fn capture(scenes: &str, out_root: &std::path::Path) -> Result<()> {
    // KEEP_WASM: the module built before (as for the tests).
    if std::env::var_os("KEEP_WASM").is_none() {
        crate::web::wasm(false, true)?;
    }
    let server = serve::start(Site::Sources { tests: true }, 0)?;
    let (_browser, mut page) = Browser::launch(WIDTH, HEIGHT)?;
    // SHOTS_LANGUAGE: one language only, so that both can be photographed side by side.
    let only = std::env::var("SHOTS_LANGUAGE").unwrap_or_default();
    for language in ["ko", "en"].into_iter().filter(|l| only.is_empty() || only == *l) {
        let out = out_root.join(language);
        std::fs::create_dir_all(&out)?;
        page.goto_app(&format!("{}?quiet", server.url))?;
        // The same look every time: the light theme, no transition, the chosen language.
        page.eval(&format!(
            "globalThis.__app.set({{ language: {}, theme: 'light' }}); globalThis.__shots = await import(new URL('/{scenes}', location.origin).href); return true;",
            cdp::lit(language)
        ))?;
        cdp::sleep(600);
        let names = page.eval("return __shots.names();")?;
        let names = names.as_array().context("no scenes")?.clone();
        for (i, scene) in names.iter().enumerate() {
            let name = scene[0].as_str().unwrap_or("scene");
            let clip = page.eval(&format!("return await __shots.run({i});")).with_context(|| format!("scene {name}"))?;
            let mut params = json!({ "format": "png", "captureBeyondViewport": false });
            if clip.is_object() {
                params["clip"] = json!({ "x": clip["x"], "y": clip["y"], "width": clip["width"], "height": clip["height"], "scale": clip.get("scale").cloned().unwrap_or(json!(1)) });
            }
            let shot = page.send("Page.captureScreenshot", params)?;
            let data = shot["data"].as_str().context("no picture")?;
            let file = out.join(format!("{name}.png"));
            std::fs::write(&file, base64(data)?)?;
            println!("  {language}/{name}.png  {}", describe(&clip));
        }
    }
    println!("\nPictures: {}", out_root.display());
    Ok(())
}

fn describe(clip: &Value) -> String {
    if clip.is_object() {
        format!("{}×{}", clip["width"], clip["height"])
    } else {
        format!("{WIDTH}×{HEIGHT} (the window)")
    }
}

/// Standard base64 (the DevTools protocol's binary data) to bytes.
fn base64(text: &str) -> Result<Vec<u8>> {
    let value = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    };
    let clean: Vec<u8> = text.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=').collect();
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    for chunk in clean.chunks(4) {
        let mut n = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            let Some(v) = value(c) else { bail!("not base64") };
            n |= v << (18 - 6 * i);
        }
        out.push((n >> 16) as u8);
        if chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(n as u8);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn decodes_base64() {
        assert_eq!(super::base64("TWFu").unwrap(), b"Man");
        assert_eq!(super::base64("TWE=").unwrap(), b"Ma");
        assert_eq!(super::base64("TQ==").unwrap(), b"M");
    }
}
