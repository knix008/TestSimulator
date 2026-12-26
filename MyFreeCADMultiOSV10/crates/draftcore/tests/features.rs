//! "done" in features.txt must point at a test that exists.
use std::fs;

#[test]
fn done_means_tested() {
    let root = env!("CARGO_MANIFEST_DIR");
    let mut code = String::new();
    for dir in ["src", "tests"] {
        for f in fs::read_dir(format!("{root}/{dir}")).unwrap().flatten() {
            code += &fs::read_to_string(f.path()).unwrap_or_default();
        }
    }
    let mut pages = String::new();
    for dir in ["test/pages", "test/desktop", "xtask/src"] {
        for f in fs::read_dir(format!("{root}/../../{dir}")).into_iter().flatten().flatten() {
            pages += &fs::read_to_string(f.path()).unwrap_or_default();
        }
    }
    code += &fs::read_to_string(format!("{root}/../draftcli/src/main.rs")).unwrap_or_default();
    let text = fs::read_to_string(format!("{root}/features.txt")).unwrap();
    let mut n = [0; 3];
    for l in text.lines().filter(|l| !l.starts_with('#') && !l.is_empty()) {
        let f: Vec<&str> = l.split('|').collect();
        assert_eq!(f.len(), 6, "{l}");
        match f[4] {
            "done" => {
                for t in f[5].split(';') {
                    assert!(!t.is_empty() && (code.contains(&format!("fn {t}(")) || pages.contains(&format!("'{t}': async")) || pages.contains(&format!("add(\"{t}\""))), "no test {t} for {l}");
                }
                n[0] += 1;
            }
            "partial" => n[1] += 1,
            "missing" => n[2] += 1,
            s => panic!("unknown state {s}"),
        }
    }
    println!("features: {} done, {} partial, {} missing", n[0], n[1], n[2]);
}
