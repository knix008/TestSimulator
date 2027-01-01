//! Reads the projects of every file in a folder (VBA_CORPUS): only for checking by hand.

use vba::lang::compiler::{compile, Source};
use vba::run::vm::NoHost;

#[test]
fn outside_files() {
    let Ok(dir) = std::env::var("VBA_CORPUS") else { return };
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let path = e.path();
        let Ok(bytes) = std::fs::read(&path) else { continue };
        let Some(base) = vba::project::find_base(&bytes) else {
            println!("{}: no project in its container", path.display());
            continue;
        };
        let inner = vba::project::extract(&bytes, &base).unwrap();
        let p = vba::project::Project::read(&inner).unwrap();
        println!("{}: {:?} cp{} locked={} signed={}", path.display(), p.name, p.code_page, p.protection.locked, p.signed);
        let sources: Vec<Source> = p.modules.iter().map(|m| Source { name: m.name.clone(), kind: m.kind, source: m.source.clone() }).collect();
        for m in &p.modules {
            println!("  {:?} {} {} lines", m.kind, m.name, m.source.lines().count());
        }
        let c = compile(&sources, p.code_page, &NoHost);
        println!("  mistakes: {:?}", c.errors);
        let again = vba::project::Project::read(&p.write().unwrap()).unwrap();
        assert_eq!(again.modules.iter().map(|m| &m.source).collect::<Vec<_>>(), p.modules.iter().map(|m| &m.source).collect::<Vec<_>>());
    }
}

#[test]
fn show_sources() {
    let Ok(file) = std::env::var("VBA_FILE") else { return };
    let bytes = std::fs::read(file).unwrap();
    let base = vba::project::find_base(&bytes).unwrap();
    let p = vba::project::Project::read(&vba::project::extract(&bytes, &base).unwrap()).unwrap();
    for m in &p.modules {
        println!("--- {} {:?}\n{}", m.name, m.kind, m.source);
    }
}
