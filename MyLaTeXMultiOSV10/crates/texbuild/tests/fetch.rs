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
    if std::env::var_os("MYLATEX_TECTONIC").is_none() { eprintln!("skipped: MYLATEX_TECTONIC is not set"); return }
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
