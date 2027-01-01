//! `cargo xtask catalog`: writes engine/mymeshmaker/catalog.json — the programs and weights the
//! engine downloads on demand, pinned to a release / commit with size and SHA-256 as the publishers'
//! own APIs give them. Run by hand to move to newer versions.
use crate::util::root;
use anyhow::{Context, Result};
use serde_json::{json, Map, Value};

fn get(url: &str) -> Result<Value> {
    Ok(ureq::get(url).set("User-Agent", "xtask").call().with_context(|| url.to_string())?.into_json()?)
}

/// A program: repository, release, program, and the files of each kind of computer.
type Runtime = (&'static str, &'static str, &'static str, &'static str, &'static [(&'static str, &'static [&'static str])]);
const RUNTIMES: [Runtime; 2] = [
    ("trellis-cpp", "pwilkin/trellis.cpp", "v0.8.1", "trellis-cli", &[("win-cuda", &["trellis-cuda12-windows-x64.zip"]), ("linux-cuda", &["trellis-cuda12-linux-x64.tar.gz"])]),
    (
        "sd-cpp",
        "leejet/stable-diffusion.cpp",
        "master-1352-400a530",
        "sd-cli",
        &[
            ("win-cuda", &["sd-master-400a530-bin-win-cuda12-x64.zip", "cudart-sd-bin-win-cu12-x64.zip"]),
            ("win-cpu", &["sd-master-400a530-bin-win-cpu-x64.zip"]),
            ("linux-cuda", &["sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64-cuda12.zip"]),
            ("linux-cpu", &["sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64.zip"]),
            ("mac-arm", &["sd-master-400a530-bin-Darwin-macOS-26.7.3-arm64.zip"]),
        ],
    ),
];

const T: &str = "ilintar/trellis2-gguf";
/// Weights: name, folder, files (repository, file, its name here if another).
type Weights = (&'static str, &'static str, &'static [(&'static str, &'static str, &'static str)]);
const WEIGHTS: [Weights; 5] = [
    (
        "trellis2-512",
        "trellis2-q8",
        &[(T, "q8/dinov3.gguf", ""), (T, "q8/ss_flow.gguf", ""), (T, "q8/ss_dec.gguf", ""), (T, "q8/shape_flow_512.gguf", ""), (T, "q8/shape_dec.gguf", ""), (T, "q8/tex_flow_512.gguf", ""), (T, "q8/tex_dec.gguf", "")],
    ),
    ("trellis2-1024", "trellis2-q8", &[(T, "q8/shape_flow_1024.gguf", ""), (T, "q8/tex_flow_1024.gguf", "")]),
    ("trellis2-encoder", "trellis2-q8", &[(T, "shape_enc.gguf", "")]),
    (
        "flux2-klein",
        "flux2-klein",
        &[
            ("leejet/FLUX.2-klein-4B-GGUF", "flux-2-klein-4b-Q4_0.gguf", ""),
            ("unsloth/Qwen3-4B-GGUF", "Qwen3-4B-Q4_K_M.gguf", ""),
            ("black-forest-labs/FLUX.2-klein-4B", "vae/diffusion_pytorch_model.safetensors", "flux2-vae.safetensors"),
        ],
    ),
    ("da3-base", "da3-base", &[("depth-anything/DA3-BASE", "model.safetensors", ""), ("depth-anything/DA3-BASE", "config.json", "")]),
];

fn find<'a>(list: &'a Value, key: &str, name: &str) -> Result<&'a Value> {
    list.as_array().and_then(|l| l.iter().find(|x| x[key] == name)).with_context(|| format!("{name} is not in the release"))
}

fn sha(asset: &Value) -> String {
    asset["digest"].as_str().unwrap_or("").replace("sha256:", "")
}

fn release(repo: &str, tag: &str) -> Result<Value> {
    get(&format!("https://api.github.com/repos/{repo}/releases/tags/{tag}"))
}

pub fn run() -> Result<()> {
    let mut runtimes = Map::new();
    for (name, repo, tag, program, kinds) in RUNTIMES {
        let found = release(repo, tag)?;
        let mut builds = Map::new();
        for (kind, files) in kinds {
            let list: Result<Vec<Value>> = files.iter().map(|f| find(&found["assets"], "name", f).map(|a| json!({ "name": f, "size": a["size"], "sha256": sha(a) }))).collect();
            builds.insert(kind.to_string(), list?.into());
        }
        runtimes.insert(name.into(), json!({ "version": tag, "program": program, "base": format!("https://github.com/{repo}/releases/download/{tag}"), "builds": builds }));
    }
    // The newer trellis.cpp this project builds itself for Windows (trellis.rs →
    // engine/runtimes/trellis-win): it can also texture a finished mesh and reduce faces. Only the
    // program itself (3 MB) comes with the app; ggml and NVIDIA's libraries are those of the published
    // v0.8.1, which is built from the same ggml commit (f8697b33). Moving either version: check that
    // `git ls-tree <commit> thirdparty/ggml` still gives the same commit for both.
    let base = release("pwilkin/trellis.cpp", "v0.8.1")?;
    let libs = find(&base["assets"], "name", "trellis-cuda-windows-x64.zip")?;
    runtimes.insert(
        "trellis-cpp-new".into(),
        json!({
            "version": "v0.9.1-6b9d57fb5", "program": "trellis-cli", "bundled": "trellis-win", "minDriver": 580, "base": "",
            "builds": { "win-cuda": [{ "name": libs["name"], "url": libs["browser_download_url"], "size": libs["size"], "sha256": sha(libs) }] },
        }),
    );
    let mut repos: std::collections::HashMap<&str, Value> = Default::default();
    let mut weights = Map::new();
    for (name, folder, files) in WEIGHTS {
        let mut list = Vec::new();
        for (repo, file, other) in files {
            if !repos.contains_key(repo) {
                repos.insert(repo, get(&format!("https://huggingface.co/api/models/{repo}?blobs=true"))?);
            }
            let found = &repos[repo];
            let s = find(&found["siblings"], "rfilename", file)?;
            let mut entry = json!({ "repo": repo, "commit": found["sha"], "file": file });
            if !other.is_empty() {
                entry["as"] = json!(other);
            }
            entry["size"] = s["size"].clone();
            entry["sha256"] = json!(s["lfs"]["sha256"].as_str().unwrap_or(""));
            list.push(entry);
        }
        weights.insert(name.into(), json!({ "folder": folder, "files": list }));
    }
    // One space of indentation, as the file has always had.
    let mut out = Vec::new();
    let mut writer = serde_json::Serializer::with_formatter(&mut out, serde_json::ser::PrettyFormatter::with_indent(b" "));
    serde::Serialize::serialize(&json!({ "runtimes": runtimes, "weights": weights }), &mut writer)?;
    out.push(b'\n');
    std::fs::write(root().join("engine/mymeshmaker/catalog.json"), out)?;
    println!("engine/mymeshmaker/catalog.json written");
    Ok(())
}
