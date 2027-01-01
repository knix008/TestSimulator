//! A document that asks for packages nobody has: they are fetched on the way, from a small network of our own.
use serde_json::json;
use sha2::{Digest, Sha512};
use std::io::{Read, Write};
use texbuild::{desk::Desk, store::Store};

fn xz(d: &[u8]) -> Vec<u8> { let mut w = lzma_rust2::XzWriter::new(vec![], lzma_rust2::XzOptions::with_preset(1)).unwrap(); w.write_all(d).unwrap(); w.finish().unwrap() }
fn packed(name: &str, file: &str, text: &str) -> Vec<u8> {
    let mut t = tar::Builder::new(vec![]); let mut h = tar::Header::new_gnu(); h.set_size(text.len() as u64); h.set_mode(0o644);
    t.append_data(&mut h, format!("tex/latex/{name}/{file}"), text.as_bytes()).unwrap(); xz(&t.into_inner().unwrap())
}
/// Gives out files under their paths; ends with the test.
fn network(files: Vec<(String, Vec<u8>)>) -> String {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap(); let at = format!("http://{}", l.local_addr().unwrap());
    std::thread::spawn(move || for s in l.incoming() {
        let Ok(mut s) = s else { return }; let mut b = vec![]; let mut c = [0u8; 1]; while !b.ends_with(b"\r\n\r\n") && s.read(&mut c).unwrap_or(0) == 1 { b.push(c[0]) }
        let path = String::from_utf8_lossy(&b).split(' ').nth(1).unwrap_or("").to_string();
        let _ = match files.iter().find(|f| f.0 == path) { Some(f) => write!(s, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", f.1.len()).and_then(|_| s.write_all(&f.1)), None => write!(s, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n") };
    });
    at
}
#[test]
fn missing_packages_come_by_themselves() {
    if std::env::var_os("MYOMNIDOCS_TECTONIC").is_none() { eprintln!("skipped: MYOMNIDOCS_TECTONIC is not set"); return }
    let one = packed("zq-one", "zq-one.sty", "\\ProvidesPackage{zq-one}[2026/01/02 v1.5 x]\\RequirePackage{zq-two}\\newcommand\\one{first \\two}");
    let two = packed("zq-two", "zq-two.sty", "\\ProvidesPackage{zq-two}\\newcommand\\two{second}");
    let sum = |d: &[u8]| Sha512::digest(d).iter().map(|b| format!("{b:02x}")).collect::<String>();
    let list = ["zq-one", "zq-two"].iter().zip([&one, &two]).map(|(n, d)| format!("name {n}\ncategory Package\nrevision 3\nshortdesc Words\ncontainersize {}\ncontainerchecksum {}\nrunfiles size=1\n RELOC/tex/latex/{n}/{n}.sty\n\n", d.len(), sum(d))).collect::<String>();
    let net = network(vec![("/tlpkg/texlive.tlpdb.xz".into(), xz(list.as_bytes())), ("/archive/zq-one.tar.xz".into(), one), ("/archive/zq-two.tar.xz".into(), two)]);
    let d = tempfile::tempdir().unwrap(); let root = d.path().join("한글 폴더"); std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("글.tex"), "\\documentclass{article}\\usepackage{zq-one}\\begin{document}\\one\\end{document}").unwrap();
    let mut desk = Desk::new(&d.path().join("home"), false); desk.store = Store::from(&d.path().join("home/packages"), &net);
    let call = |m: &str, mut v: serde_json::Value| { v["root"] = json!(root); desk.call(m, &v, b"", &|_, _| {}) };
    let r = call("build", json!({ "main": "글.tex", "auto": false })).unwrap().0;
    assert!(r["ok"] == false && r["installed"].as_array().unwrap().is_empty());
    let r = call("build", json!({ "main": "글.tex" })).unwrap().0;
    assert_eq!((&r["ok"], &r["installed"]), (&json!(true), &json!(["zq-one", "zq-two"])), "{}", r["notes"]);
    let pdf = call("result", json!({ "main": "글.tex", "what": "pdf" })).unwrap().1;
    assert!(latexcore::pdf::Pdf::open(pdf).unwrap().text(0).contains("first second"));
    // Once more from where it came, though its files are damaged; then away with it.
    let f = d.path().join("home/packages/zq-two/zq-two.sty"); std::fs::write(&f, "broken").unwrap();
    call("package_again", json!({ "name": "zq-two" })).unwrap();
    assert!(std::fs::read_to_string(&f).unwrap().contains("ProvidesPackage"));
    call("package_remove", json!({ "name": "zq-two" })).unwrap();
    assert!(!f.exists() && call("package_again", json!({ "name": "zq-two" })).is_err());
}

/// Every method of the desk, called with the real engine: one that is added without a line here fails the test.
#[test]
fn every_method_answers() {
    if std::env::var_os("MYOMNIDOCS_TECTONIC").is_none() { eprintln!("skipped: MYOMNIDOCS_TECTONIC is not set"); return }
    let one = packed("zq-one", "zq-one.sty", "\\ProvidesPackage{zq-one}[2026/01/02 v1.5 x]\\newcommand\\one{first}");
    let sum = Sha512::digest(&one).iter().map(|b| format!("{b:02x}")).collect::<String>();
    let list = format!("name zq-one\ncategory Package\nrevision 3\nshortdesc Rare words\ncontainersize {}\ncontainerchecksum {sum}\nrunfiles size=1\n RELOC/tex/latex/zq-one/zq-one.sty\n\n", one.len());
    let net = network(vec![("/tlpkg/texlive.tlpdb.xz".into(), xz(list.as_bytes())), ("/archive/zq-one.tar.xz".into(), one)]);
    let d = tempfile::tempdir().unwrap(); let root = d.path().join("p"); let mut desk = Desk::new(&d.path().join("home"), false); desk.store = Store::from(&d.path().join("home/packages"), &net);
    let called = std::cell::RefCell::new(vec![]); let r = &root;
    let ask = |desk: &Desk, m: &str, mut v: serde_json::Value, b: &[u8]| { called.borrow_mut().push(m.to_string()); if v["root"].is_null() { v["root"] = json!(r) } desk.call(m, &v, b, &|_, _| {}).unwrap_or_else(|e| panic!("{m}: {e}")) };
    let c = |m: &str, v: serde_json::Value, b: &[u8]| ask(&desk, m, v, b);
    // files
    let text = "\\documentclass{article}\\begin{document}Hello\\end{document}";
    c("mkdir", json!({ "path": "pictures" }), b""); assert!(root.join("pictures").is_dir());
    let t = c("write", json!({ "path": "main.tex" }), text.as_bytes()).0["time"].clone(); assert_eq!(c("time", json!({ "path": "main.tex" }), b"").0, t); assert_eq!(c("read", json!({ "path": "main.tex" }), b"").1, text.as_bytes());
    c("write", json!({ "path": "main.tex" }), text.replace("Hello", "Hello there").as_bytes()); assert_eq!(c("find", json!({ "text": "there" }), b"").0.as_array().unwrap().len(), 1);
    let v = c("versions", json!({ "path": "main.tex" }), b"").0; assert_eq!(c("version", json!({ "path": "main.tex", "time": v[0]["time"] }), b"").1, text.as_bytes());
    c("write", json!({ "path": "a.txt" }), b"a"); c("rename", json!({ "path": "a.txt", "to": "b.txt" }), b""); c("remove", json!({ "path": "b.txt" }), b""); assert!(!root.join("b.txt").exists());
    let gone = c("removed", json!({}), b"").0; c("restore", json!({ "time": gone[0]["time"] }), b""); assert!(root.join("b.txt").exists());
    let z = c("zip", json!({}), b"").1; let other = d.path().join("q"); c("unzip", json!({ "root": other }), &z); assert!(c("files", json!({ "root": other }), b"").0.to_string().contains("b.txt"));
    // typesetting
    assert_eq!(c("engines", json!({}), b"").0[0]["id"], "tectonic");
    let b = c("build", json!({ "main": "main.tex", "op": "1" }), b"").0; assert_eq!(b["ok"], true, "{b}"); assert!(c("result", json!({ "main": "main.tex", "what": "pdf" }), b"").1.starts_with(b"%PDF"));
    c("clean", json!({ "main": "main.tex" }), b""); assert!(desk.call("result", &json!({ "root": root, "main": "main.tex", "what": "pdf" }), b"", &|_, _| {}).is_err());
    assert!(c("typeset", json!({}), text.as_bytes()).1.starts_with(b"%PDF"));
    std::fs::write(root.join("long.tex"), "\\documentclass{article}\\begin{document}\\loop\\iftrue\\repeat\\end{document}").unwrap(); let begin = std::time::Instant::now();
    std::thread::scope(|s| { let long = s.spawn(|| desk.call("build", &json!({ "root": root, "main": "long.tex", "op": "2", "seconds": 60 }), b"", &|_, _| {})); std::thread::sleep(std::time::Duration::from_secs(1)); c("stop", json!({ "op": "2" }), b""); let _ = long.join().unwrap(); });
    assert!(begin.elapsed().as_secs() < 20, "it went on");
    // fonts and packages
    assert!(!c("fonts", json!({}), b"").0.as_array().unwrap().is_empty());
    c("package_refresh", json!({}), b""); assert_eq!(c("package_search", json!({ "text": "rare" }), b"").0["list"][0]["name"], "zq-one"); assert!(c("package_owner", json!({ "file": "zq-one.sty" }), b"").0.to_string().contains("zq-one"));
    c("package_install", json!({ "name": "zq-one", "newest": true }), b""); let there = |n: &str| c("packages", json!({}), b"").0["installed"].to_string().contains(n); assert!(there("zq-one"));
    c("package_try", json!({ "name": "zq-one" }), b""); c("package_again", json!({ "name": "zq-one" }), b""); c("package_remove", json!({ "name": "zq-one" }), b""); assert!(!there("zq-one"));
    c("package_add", json!({ "name": "mine.sty" }), b"\\ProvidesPackage{mine}\\newcommand\\mine{x}"); assert!(there("mine"));
    assert!(c("ps_pdf", json!({}), b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 20 20\n0 0 20 20 rectfill showpage\n").1.starts_with(b"%PDF"));
    // The store of the engine: one of its own here, never the one the tests share.
    let mut own = Desk::new(&d.path().join("home2"), false); own.cache = None; std::fs::create_dir_all(own.cache()).unwrap(); std::fs::write(own.cache().join("x"), b"123").unwrap();
    assert!(own.cache().starts_with(d.path())); assert_eq!(ask(&own, "cache", json!({}), b"").0["bytes"], 3); ask(&own, "cache_clear", json!({}), b""); assert_eq!(ask(&own, "cache", json!({}), b"").0["files"], 0);
    let src = include_str!("../src/desk.rs"); let src = &src[src.find("\"files\" =>").unwrap()..src.find("Err(format!(\"unknown method").unwrap()];
    let all: Vec<&str> = src.lines().filter(|l| l.starts_with("            \"")).filter_map(|l| l.trim().strip_prefix('"')?.split_once("\" =>")).map(|l| l.0).collect(); assert!(all.len() > 30, "{all:?}");
    let called = called.borrow(); let left: Vec<_> = all.iter().filter(|n| !called.iter().any(|c| c == *n)).collect(); assert!(left.is_empty(), "no test calls {left:?}");
}
