//! `cargo xtask vendor`: the page's libraries → vendor/, which is kept in git. Each comes from its
//! published package at the version written here, checked against its checksum; only the files the
//! page uses are taken. React is published for Node (CommonJS), so it is wrapped as browser modules.
//! Run it after changing a version here, or after importing another three.js module.
use crate::modules;
use crate::util::root;
use anyhow::{bail, Context, Result};
use base64::Engine;
use oxc::span::SourceType;
use sha2::{Digest, Sha512};
use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
use std::path::Path;

/// Package, version, SHA-512 as the registry publishes it.
const PACKAGES: [(&str, &str, &str); 7] = [
    ("three", "0.170.0", "FQK+LEpYc0fBD+J8g6oSEyyNzjp+Q7Ks1C568WWaoMRLW+TkNNWmenWeGgJjV105Gd+p/2ql1ZcjYvNiPZBhuQ=="),
    ("react", "18.3.1", "wS+hAgJShR0KhEvPJArfuPVN1+Hz1t0Y6n5jLrGQbkb4urgPE/0Rve+1kMB1v/oWgHgm4WIcV+i7F2pTVj+2iQ=="),
    ("react-dom", "18.3.1", "5m4nQKp+rZRb09LNH59GM4BxTh9251/ylbKIbpe7TpGxfJ+9kv6BLkLBXIjjspbgbnIBNqlI23tRnTWT0snUIw=="),
    ("scheduler", "0.23.2", "UOShsPwz7NrMUqhR6t0hWjFduvOzbtv7toDH1/hIrfRNIDBnnBWd0CwJTGvTpngVlmwGCdP9/Zl/tVrDqcuYzQ=="),
    ("i18next", "23.16.8", "06r/TitrM88Mg5FdUXAKL96dJMzgqLE5dv3ryBAra4KCwD9mJ4ndOTS95ZuymIGoE+2hzfdaMak2X11/es7ZWg=="),
    ("react-i18next", "14.1.3", "wZnpfunU6UIAiJ+bxwOiTmBOAaB14ha97MjOEnLGac2RJ+h/maIYXZuTHlmyqQVX1UVHmU1YDTQ5vxLmwfXTjw=="),
    ("@tauri-apps/api", "2.12.4", "pVmfis+4zT8H0Qhp3xPZx9Ju7kpzvA6rr/PSJPyuwfvucTQ8sVt61NYU9KMkK703UFlYadFmjKA4HhybOtN0gg=="),
];

type Files = BTreeMap<String, Vec<u8>>;

fn package(name: &str, version: &str, sha512: &str) -> Result<Files> {
    let base = name.rsplit('/').next().unwrap();
    let url = format!("https://registry.npmjs.org/{name}/-/{base}-{version}.tgz");
    println!("[vendor] {name} {version}");
    let mut data = Vec::new();
    ureq::get(&url).call().with_context(|| url.clone())?.into_reader().read_to_end(&mut data)?;
    if base64::engine::general_purpose::STANDARD.encode(Sha512::digest(&data)) != sha512 {
        bail!("{name} {version}: the checksum does not match");
    }
    let mut files = Files::new();
    for entry in tar::Archive::new(flate2::read::GzDecoder::new(&data[..])).entries()? {
        let mut entry = entry?;
        let path = entry.path()?.to_string_lossy().replace('\\', "/");
        if let (true, Some((_, rel))) = (entry.header().entry_type().is_file(), path.split_once('/')) {
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes)?;
            files.insert(rel.to_string(), bytes);
        }
    }
    Ok(files)
}

fn take<'a>(files: &'a Files, name: &str) -> Result<&'a [u8]> {
    files.get(name).map(Vec::as_slice).with_context(|| format!("no {name} in the package"))
}

/// `names` and everything they import from the same package.
fn reach(files: &Files, names: impl IntoIterator<Item = String>) -> Result<BTreeSet<String>> {
    let mut seen = BTreeSet::new();
    let mut todo: Vec<String> = names.into_iter().collect();
    while let Some(name) = todo.pop() {
        if !seen.insert(name.clone()) {
            continue;
        }
        let code = std::str::from_utf8(take(files, &name)?)?;
        for import in modules::imports(code, SourceType::mjs()).with_context(|| name.clone())? {
            if import.name.starts_with('.') {
                todo.push(modules::join(&name, &import.name));
            }
        }
    }
    Ok(seen)
}

/// The names a CommonJS file gives (`exports.name =`), without React's internals.
fn exported(code: &str) -> BTreeSet<String> {
    code.match_indices("exports.")
        .filter_map(|(i, _)| {
            let rest = &code[i + 8..];
            let end = rest.find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '$'))?;
            (rest[end..].starts_with('=') && !rest[end..].starts_with("==") && !rest.starts_with("__")).then(|| rest[..end].to_string())
        })
        .collect()
}

/// A CommonJS file as a browser module; `needs` are the libraries it requires.
fn wrap(code: &str, needs: &[&str]) -> String {
    let imports: String = needs.iter().enumerate().map(|(i, n)| format!("import need{i} from '{n}';\n")).collect();
    let table: Vec<String> = needs.iter().enumerate().map(|(i, n)| format!("'{n}': need{i}")).collect();
    let names: Vec<String> = exported(code).into_iter().collect();
    format!(
        "// Wrapped as a browser module by `cargo xtask vendor`.\n{imports}const exports = {{}};\n((exports, require) => {{\n{}\n}})(exports, (name) => ({{ {} }})[name]);\nexport default exports;\nexport const {{ {} }} = exports;\n",
        code.trim_end(),
        table.join(", "),
        names.join(", ")
    )
}

/// The three.js modules the sources import.
fn used_by_sources() -> Result<BTreeSet<String>> {
    fn walk(dir: &Path, out: &mut BTreeSet<String>) -> Result<()> {
        for entry in std::fs::read_dir(dir)?.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(&path, out)?;
            } else if path.extension().is_some_and(|e| e == "js" || e == "jsx" || e == "mjs") {
                let code = std::fs::read_to_string(&path)?;
                for import in modules::imports(&code, SourceType::jsx()).with_context(|| path.display().to_string())? {
                    out.extend(import.name.strip_prefix("three/").map(String::from));
                }
            }
        }
        Ok(())
    }
    let mut out = BTreeSet::new();
    for dir in ["src", "test", "xtask/page"] {
        walk(&root().join(dir), &mut out)?;
    }
    Ok(out)
}

pub fn run() -> Result<()> {
    let mut all: BTreeMap<&str, Files> = BTreeMap::new();
    for (name, version, sum) in PACKAGES {
        all.insert(name, package(name, version, sum)?);
    }
    let mut out = Files::new();
    let text = |pkg: &str, file: &str| -> Result<String> { Ok(String::from_utf8(take(&all[pkg], file)?.to_vec())?) };

    out.insert("react/react.js".into(), wrap(&text("react", "cjs/react.production.min.js")?, &[]).into());
    out.insert("react/jsx-runtime.js".into(), wrap(&text("react", "cjs/react-jsx-runtime.production.min.js")?, &["react"]).into());
    out.insert("scheduler/scheduler.js".into(), wrap(&text("scheduler", "cjs/scheduler.production.min.js")?, &[]).into());
    out.insert("react-dom/react-dom.js".into(), wrap(&text("react-dom", "cjs/react-dom.production.min.js")?, &["react", "scheduler"]).into());
    out.insert("react-dom/client.js".into(), b"import dom from './react-dom.js';\n\nexport const { createRoot, hydrateRoot } = dom;\nexport default { createRoot, hydrateRoot };\n".to_vec());

    out.insert("i18next/i18next.js".into(), take(&all["i18next"], "dist/esm/i18next.js")?.to_vec());

    let files = &all["react-i18next"];
    for name in reach(files, ["useTranslation", "initReactI18next"].map(|n| format!("dist/es/{n}.js")))? {
        out.insert(name.replace("dist/es/", "react-i18next/"), take(files, &name)?.to_vec());
    }
    out.insert("react-i18next/index.js".into(), b"// The two parts the page uses.\nexport { useTranslation } from './useTranslation.js';\nexport { initReactI18next } from './initReactI18next.js';\n".to_vec());

    let files = &all["@tauri-apps/api"];
    for name in reach(files, ["core.js", "webviewWindow.js"].map(String::from))? {
        out.insert(format!("tauri-api/{name}"), take(files, &name)?.to_vec());
    }

    let files = &all["three"];
    out.insert("three/three.module.min.js".into(), take(files, "build/three.module.min.js")?.to_vec());
    for name in reach(files, used_by_sources()?)? {
        out.insert(name.replace("examples/jsm/", "three/jsm/"), take(files, &name)?.to_vec());
    }
    // Decoders of compressed glTF, loaded by address when a file needs them (src/lib/formats.js).
    for (from, to) in [
        ("draco/gltf/draco_wasm_wrapper.js", "draco/draco_wasm_wrapper.js"),
        ("draco/gltf/draco_decoder.wasm", "draco/draco_decoder.wasm"),
        ("basis/basis_transcoder.js", "basis/basis_transcoder.js"),
        ("basis/basis_transcoder.wasm", "basis/basis_transcoder.wasm"),
    ] {
        out.insert(format!("codecs/{to}"), take(files, &format!("examples/jsm/libs/{from}"))?.to_vec());
    }

    let mut list = String::from("# Libraries\n\nThe libraries of the page, written by `cargo xtask vendor` (versions: `xtask/src/vendor.rs`). Do not edit them here.\n\n| Library | Version | Licence |\n| --- | --- | --- |\n");
    for (name, version, _) in PACKAGES {
        let files = &all[name];
        let dir = if name == "@tauri-apps/api" { "tauri-api" } else { name };
        for (file, bytes) in files.iter().filter(|(f, _)| !f.contains('/') && f.to_ascii_uppercase().starts_with("LICENSE")) {
            out.insert(format!("{dir}/{file}"), bytes.clone());
        }
        let package: serde_json::Value = serde_json::from_slice(take(files, "package.json")?)?;
        list.push_str(&format!("| {name} | {version} | {} |\n", package["license"].as_str().unwrap_or("?")));
    }
    out.insert("README.md".into(), list.into_bytes());

    let dir = root().join("vendor");
    if dir.exists() {
        std::fs::remove_dir_all(&dir)?;
    }
    let mut size = 0;
    for (name, bytes) in &out {
        let to = dir.join(name);
        std::fs::create_dir_all(to.parent().unwrap())?;
        std::fs::write(to, bytes)?;
        size += bytes.len();
    }
    println!("[vendor] vendor/: {} files, {:.1} MB", out.len(), size as f64 / 1e6);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commonjs_is_wrapped_with_its_names() {
        let js = wrap("var r=require(\"react\");exports.a=1;exports.b=function(){return exports.a==1};exports.__SECRET=2;", &["react"]);
        assert!(js.contains("import need0 from 'react';"));
        assert!(js.contains("export const { a, b } = exports;"));
    }
}
