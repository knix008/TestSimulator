//! Every method the page can call, called: one that is added without a line here fails the test.
use latexcore::api::App;
use serde_json::{json, Value};

const SAVED: &[u8] = include_bytes!("two-pages.pdf");
const SYNC: &str = "SyncTeX Version:1\nInput:1:C:/p/main.tex\nUnit:1\nMagnification:1000\nX Offset:0\nY Offset:0\nContent:\n{1\n[1,9:0,0:40000000,50000000,0\n(1,5:4736286,9472573:22609920,455111,127431\nx1,5:4736286,9472573\n)\n]\n}1\n";
const MAIN: &str = "\\documentclass[11pt]{article}\n\\usepackage{amsmath}\n\\begin{document}\n\\section{One}\\label{sec:one}\nWords \\ref{sec:one} \\cite{knuth}\n\\input{part}\n\\bibliography{refs}\n\\end{document}\n";

/// The names in `src` that stand before `=>` in a match on the method, between two marks.
fn names(src: &str, from: &str, to: &str) -> Vec<String> {
    let a = src.find(from).unwrap(); let b = src[a..].find(to).map_or(src.len(), |b| a + b);
    src[a..b].lines().filter_map(|l| l.trim().strip_prefix('"')?.split_once('"')).filter(|(_, r)| r.trim_start().starts_with("=>")).map(|(n, _)| n.to_string()).collect()
}

#[test]
fn every_method_answers() {
    let mut a = App::new(); let mut called: Vec<String> = vec![];
    let mut c = |m: &str, v: Value, b: &[u8]| { called.push(m.into()); a.call(m, &v, b).unwrap_or_else(|e| panic!("{m}: {e}")) };
    let has = |v: &Value, w: &str| assert!(v.to_string().contains(w), "{w} is not in {v}");
    // a project
    for (p, t) in [("main.tex", MAIN), ("part.tex", "\\subsection{Two}\\label{sec:two}\n"), ("refs.bib", "@book{knuth, title={The Book}, author={Donald Knuth}, year={1984}}")] { c("project_set", json!({ "project": "p", "path": p, "text": t }), &[]); }
    assert_eq!(c("project_names", json!({ "project": "p", "names": ["main.tex", "part.tex", "refs.bib", "a.png"] }), &[]).0, 4);
    assert_eq!(c("project_main", json!({ "project": "p", "path": "part.tex" }), &[]).0, "main.tex");
    let i = c("project_info", json!({ "project": "p", "main": "main.tex" }), &[]).0; for w in ["One", "Two", "sec:two", "knuth", "amsmath", "article"] { has(&i, w) }
    has(&c("project_complete", json!({ "project": "p", "main": "main.tex", "path": "main.tex", "before": "see \\ref{sec" }), &[]).0, "sec:two");
    assert_eq!(c("project_target", json!({ "project": "p", "main": "main.tex", "path": "main.tex", "name": "part" }), &[]).0, "part.tex");
    // a PDF file
    let o = c("open_pdf", json!({}), SAVED).0; let pdf = o["pdf"].clone(); assert_eq!(o["pages"].as_array().unwrap().len(), 2);
    let png = |b: &[u8]| assert!(b.starts_with(b"\x89PNG"));
    png(&c("pdf_page", json!({ "pdf": pdf, "page": 0, "scale": 0.5 }), &[]).1);
    has(&c("pdf_words", json!({ "pdf": pdf, "page": 0 }), &[]).0, "First"); has(&c("pdf_text", json!({ "pdf": pdf }), &[]).0, "second");
    assert!(!c("pdf_find", json!({ "pdf": pdf, "text": "SECOND" }), &[]).0.as_array().unwrap().is_empty());
    assert!(!c("pdf_links", json!({ "pdf": pdf, "page": 0 }), &[]).0.as_array().unwrap().is_empty()); has(&c("pdf_outline", json!({ "pdf": pdf }), &[]).0, "First");
    assert!(c("pdf_ps", json!({ "pdf": pdf, "pages": "2", "name": "x" }), &[]).1.starts_with(b"%!PS-Adobe-3.0")); assert!(c("pdf_eps", json!({ "pdf": pdf, "page": 0 }), &[]).1.starts_with(b"%!PS-Adobe-3.0 EPSF"));
    has(&c("print_sheets", json!({ "pdf": pdf, "per_sheet": 2 }), &[]).0, "1"); png(&c("print_page", json!({ "pdf": pdf, "sheet": 0, "dots": 0.5 }), &[]).1);
    assert_eq!(c("print", json!({ "pdf": pdf }), &[]).1, SAVED); assert!(c("print", json!({ "pdf": pdf, "pages": "2" }), &[]).1.starts_with(b"%PDF"));
    c("close_pdf", json!({ "pdf": pdf }), &[]);
    c("sync_open", json!({ "project": "p" }), SYNC.as_bytes()); assert_eq!(c("sync_forward", json!({ "project": "p", "path": "main.tex", "line": 5 }), &[]).0[0]["page"], 0);
    assert_eq!(c("sync_back", json!({ "project": "p", "page": 0, "x": 100.0, "y": 140.0 }), &[]).0["line"], 5); c("sync_close", json!({ "project": "p" }), &[]);
    // texts
    c("read", json!({ "text": MAIN }), &[]); has(&c("log", json!({ "text": "(./main.tex\n! Undefined control sequence.\nl.5 \\nothing\n" }), &[]).0, "5");
    assert_eq!(c("count", json!({ "text": MAIN }), &[]).0["heads"], 1); has(&c("format", json!({ "text": "\\begin{itemize}\n\\item a\n\\end{itemize}" }), &[]).0, "  \\\\item a");
    has(&c("math", json!({ "tex": "\\frac12" }), &[]).0, "mfrac"); has(&c("formula", json!({ "tex": "x^2", "at": [0] }), &[]).0, "msup");
    let b = c("bib_parse", json!({ "text": "@book{k, title={T}, author={A B}, year={1984}}" }), &[]).0; has(&b, "1984"); let e = b[0].clone();
    has(&c("bib_write", e.clone(), &[]).0, "@book{k"); let mut e = e; e["taken"] = json!([]); has(&c("bib_key", e, &[]).0, "1984");
    has(&c("bib_tidy", json!({ "text": "@book{k,title={T}}\n@book{a,title={S}}", "sort": true }), &[]).0, "@book{a"); has(&c("bib_kinds", json!({}), &[]).0, "article");
    let t = c("table_read", json!({ "text": "\\begin{tabular}{lr}\na & b \\\\\n1 & 2 \\\\\n\\end{tabular}" }), &[]).0; has(&t, "\"b\""); has(&c("table_write", t, &[]).0, "a & b");
    assert_eq!(c("safe", json!({ "text": "50% & a_b" }), &[]).0, "50\\% \\& a\\_b"); has(&c("from_markdown", json!({ "text": "# A\n\n**b**", "whole": true, "title": "T" }), &[]).0, "\\\\section{A}");
    has(&c("to_text", json!({ "text": MAIN }), &[]).0, "Words"); has(&c("md_html", json!({ "text": "# A" }), &[]).0, "<h1>A</h1>");
    has(&c("packages", json!({}), &[]).0, "amsmath"); assert_eq!(c("diff", json!({ "before": "a\nb\n", "after": "a\nc\n" }), &[]).0, json!([[0, "a"], [-1, "b"], [1, "c"]]));
    // the document for other programs
    has(&c("export_read", json!({ "text": MAIN }), &[]).0, "pictures");
    for (f, start) in [("html", &b"<!"[..]), ("md", b"#"), ("docx", b"PK")] { let x = c("export_write", json!({ "text": MAIN, "format": f, "name": "x" }), &[]).1; assert!(x.starts_with(start), "{f}") }
    c("project_close", json!({ "project": "p" }), &[]);
    // And nothing was left out.
    let src = include_str!("../src/api.rs"); let mut all: Vec<String> = names(src, "return val(match m {", "// --- a PDF file").into_iter().map(|n| format!("project_{n}")).collect(); all.push("project_close".into());
    let pdfs = names(src, "return match method {", "match method {\n            \"open_pdf\""); assert!(pdfs.len() > 7, "{pdfs:?}"); all.extend(pdfs); all.push("print".into());
    all.extend(names(src, "\"open_pdf\" =>", "Err(format!(\"unknown method"));
    assert!(all.len() > 40, "{all:?}"); let left: Vec<_> = all.iter().filter(|n| !called.contains(n)).collect(); assert!(left.is_empty(), "no test calls {left:?}");
}
#[test]
fn what_is_wrong_is_said() {
    let mut a = App::new();
    for (m, v) in [("nothing", json!({})), ("project_nothing", json!({})), ("pdf_page", json!({ "pdf": 9 })), ("open_pdf", json!({})), ("sync_open", json!({})), ("export_write", json!({ "text": "x", "format": "odt" })), ("math", json!({ "tex": "\\frac{" }))] { assert!(a.call(m, &v, b"").is_err(), "{m}") }
}
