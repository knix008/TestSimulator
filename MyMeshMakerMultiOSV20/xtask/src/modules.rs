//! The page's JavaScript, made into what a browser loads by itself: JSX becomes plain calls, and the
//! names of libraries ("three", "react" …) become the files of vendor/. Nothing is bundled: every
//! source file stays a module of its own. Used by the server (serve.rs) and the web build (web.rs).
use anyhow::{bail, Result};
use oxc::allocator::Allocator;
use oxc::codegen::{Codegen, CodegenOptions};
use oxc::parser::Parser;
use oxc::semantic::SemanticBuilder;
use oxc::span::SourceType;
use oxc::transformer::{TransformOptions, Transformer};
use std::path::Path;

/// Libraries by the name the sources import them with → their address on the site.
const LIBRARIES: [(&str, &str); 10] = [
    ("react", "vendor/react/react.js"),
    ("react/jsx-runtime", "vendor/react/jsx-runtime.js"),
    ("react-dom", "vendor/react-dom/react-dom.js"),
    ("react-dom/client", "vendor/react-dom/client.js"),
    ("scheduler", "vendor/scheduler/scheduler.js"),
    ("i18next", "vendor/i18next/i18next.js"),
    ("react-i18next", "vendor/react-i18next/index.js"),
    ("three", "vendor/three/three.module.min.js"),
    ("@tauri-apps/api/core", "vendor/tauri-api/core.js"),
    ("@tauri-apps/api/webviewWindow", "vendor/tauri-api/webviewWindow.js"),
];

/// Names only the test page's modules use (xtask/page/).
const TEST_LIBRARIES: [(&str, &str); 2] = [("vitest", "__xtask/vitest.js"), ("@testing-library/react", "__xtask/testing-library.js")];

/// The address (from the site's top) a library name stands for.
pub fn library(name: &str) -> Option<String> {
    if let Some(rest) = name.strip_prefix("three/examples/jsm/") {
        return Some(format!("vendor/three/jsm/{rest}"));
    }
    if let Some(rest) = name.strip_prefix("node:") {
        return Some(format!("__xtask/node/{rest}.js"));
    }
    LIBRARIES.iter().chain(&TEST_LIBRARIES).find(|(n, _)| *n == name).map(|(_, to)| to.to_string())
}

/// `to` as a relative address for a module at `from` (both from the site's top).
pub fn relative(from: &str, to: &str) -> String {
    let dir: Vec<&str> = from.split('/').collect();
    let dir = &dir[..dir.len() - 1];
    let target: Vec<&str> = to.split('/').collect();
    let same = dir.iter().zip(&target[..target.len() - 1]).take_while(|(a, b)| a == b).count();
    let up = "../".repeat(dir.len() - same);
    format!("{}{}", if up.is_empty() { "./" } else { &up }, target[same..].join("/"))
}

/// One module name in a source: where it stands (without its quotes) and whether it is a fixed import.
#[derive(Debug, PartialEq)]
pub struct Import {
    pub start: usize,
    pub end: usize,
    pub name: String,
    pub fixed: bool,
}

/// Every module the source names, in order.
pub fn imports(code: &str, kind: SourceType) -> Result<Vec<Import>> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, code, kind).parse();
    if let Some(problem) = parsed.diagnostics.into_iter().next() {
        bail!("{problem}");
    }
    let mut list: Vec<(oxc::span::Span, bool)> = Vec::new();
    let record = parsed.module_record;
    for (_, requests) in record.requested_modules.iter() {
        list.extend(requests.iter().map(|r| (r.span, true)));
    }
    list.extend(record.dynamic_imports.iter().map(|d| (d.module_request, false)));
    let mut out: Vec<Import> = list
        .into_iter()
        .filter_map(|(span, fixed)| {
            let (start, end) = (span.start as usize, span.end as usize);
            let quoted = code.get(start..end)?;
            let quote = quoted.chars().next()?;
            // import(expression) is left to the browser.
            (matches!(quote, '"' | '\'' | '`') && quoted.len() >= 2 && quoted.ends_with(quote) && !quoted.contains("${"))
                .then(|| Import { start: start + 1, end: end - 1, name: quoted[1..quoted.len() - 1].to_string(), fixed })
        })
        .collect();
    out.sort_by_key(|i| i.start);
    Ok(out)
}

/// JSX (and, with `small`, spaces and comments) out of a source.
fn plain(code: &str, file: &str, small: bool) -> Result<String> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, code, SourceType::jsx()).parse();
    if let Some(problem) = parsed.diagnostics.into_iter().next() {
        bail!("{file}: {problem}");
    }
    let mut program = parsed.program;
    let scoping = SemanticBuilder::new().with_excess_capacity(2.0).build(&program).semantic.into_scoping();
    let done = Transformer::new(&allocator, Path::new(file), &TransformOptions::default()).build_with_scoping(scoping, &mut program);
    if let Some(problem) = done.diagnostics.into_iter().next() {
        bail!("{file}: {problem}");
    }
    let options = if small { CodegenOptions::minify() } else { CodegenOptions::default() };
    Ok(Codegen::new().with_options(options).build(&program).code)
}

/// A source file as the browser gets it. `at` is its address from the site's top ("src/App.js").
pub fn compile(code: &str, at: &str, small: bool) -> Result<String> {
    // The libraries are finished files: only their imports are looked at.
    let code = if at.starts_with("vendor/") || (!small && !at.ends_with(".jsx")) { code.to_string() } else { plain(code, at, small)? };
    let mut out = String::with_capacity(code.len());
    let mut from = 0;
    for import in imports(&code, SourceType::mjs()).map_err(|e| anyhow::anyhow!("{at}: {e}"))? {
        let name = match library(&import.name) {
            Some(to) => relative(at, &to),
            None if import.name.starts_with('.') || import.name.starts_with('/') => match import.name.strip_suffix(".jsx") {
                Some(stem) => format!("{stem}.js"),
                None => continue,
            },
            None => bail!("{at}: no library \"{}\" in vendor/ (xtask/src/modules.rs)", import.name),
        };
        out.push_str(&code[from..import.start]);
        out.push_str(&name);
        from = import.end;
    }
    out.push_str(&code[from..]);
    Ok(out)
}

/// The module at `name` as seen from the module at `from`, from the site's top.
pub fn join(from: &str, name: &str) -> String {
    let mut parts: Vec<&str> = from.split('/').collect();
    parts.pop();
    for p in name.split('/') {
        match p {
            "." | "" => {}
            ".." => {
                parts.pop();
            }
            p => parts.push(p),
        }
    }
    parts.join("/")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jsx_becomes_calls_and_libraries_become_files() {
        let js = compile("import React, { useState } from 'react';\nimport B from './B.jsx';\nexport default () => <B a={1}>가<b/></B>;\n", "src/components/A.jsx", false).unwrap();
        assert!(js.contains("../../vendor/react/react.js"), "{js}");
        assert!(js.contains("../../vendor/react/jsx-runtime.js"), "{js}");
        assert!(js.contains("./B.js\""), "{js}");
        assert!(!js.contains("<B"), "{js}");
    }

    #[test]
    fn only_real_imports_are_changed() {
        let code = "const s = \"from 'three'\"; // import 'three'\nconst m = await import('three/examples/jsm/loaders/X.js');\nconst n = await import(url);\nexport { a } from \"three\";\n";
        let js = compile(code, "src/lib/f.js", false).unwrap();
        assert_eq!(js, "const s = \"from 'three'\"; // import 'three'\nconst m = await import('../../vendor/three/jsm/loaders/X.js');\nconst n = await import(url);\nexport { a } from \"../../vendor/three/three.module.min.js\";\n");
    }

    #[test]
    fn unknown_libraries_and_mistakes_are_told() {
        assert!(compile("import x from 'lodash';", "src/a.js", false).unwrap_err().to_string().contains("lodash"));
        assert!(compile("const = 1;", "src/a.jsx", false).is_err());
    }

    #[test]
    fn addresses() {
        assert_eq!(relative("src/main.js", "vendor/react/react.js"), "../vendor/react/react.js");
        assert_eq!(relative("vendor/three/jsm/loaders/A.js", "vendor/three/three.module.min.js"), "../../three.module.min.js");
        assert_eq!(relative("vendor/react/jsx-runtime.js", "vendor/react/react.js"), "./react.js");
        assert_eq!(join("src/lib/a.js", "../i18n.js"), "src/i18n.js");
    }
}
