//! With the real engine: `MYOMNIDOCS_TECTONIC` names it (`cargo xtask test` sets it). Without it these say so and pass.
use std::sync::{atomic::AtomicBool, Arc};
use texbuild::{build::{build, Job, Report}, store::Store};

fn engine() -> bool { let there = std::env::var_os("MYOMNIDOCS_TECTONIC").is_some(); if !there { eprintln!("skipped: MYOMNIDOCS_TECTONIC is not set") } there }
/// A store that has most of what these documents need; `cargo xtask test` fills it.
fn cache() -> Option<std::path::PathBuf> { std::env::var_os("MYOMNIDOCS_TEST_CACHE").map(Into::into) }
fn run(files: &[(&str, &str)], more: impl Fn(&mut Job)) -> (Report, tempfile::TempDir) {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("project"); std::fs::create_dir_all(&root).unwrap();
    for (n, t) in files { let p = root.join(n); std::fs::create_dir_all(p.parent().unwrap()).unwrap(); std::fs::write(p, t).unwrap() }
    let mut j = Job { root, main: files[0].0.into(), out: d.path().join("out"), cache: cache(), seconds: 300, ..Job::default() };
    more(&mut j);
    (build(&j, &Arc::new(AtomicBool::new(false)), &|_| {}).unwrap(), d)
}

#[test]
fn a_whole_document() {
    if !engine() { return }
    let (r, d) = run(&[("main.tex", "\\documentclass{article}\\usepackage{kotex,imakeidx,hyperref}\\makeindex[title=낱말,intoc]\\begin{document}\\tableofcontents\\section{하나}\\label{s}\\index{나무}\\index{Tree}본문 \\ref{s} \\cite{k}\\input{ch/two}\\bibliographystyle{plain}\\bibliography{refs}\\printindex\\end{document}"), ("ch/two.tex", "\\section{둘}\n두 번째 파일\n"), ("refs.bib", "@book{k, title={Sources}, author={Kim, A.}, publisher={P}, year=2020}")], |_| {});
    assert!(r.ok, "{:?}\n{}", r.notes, r.log);
    let p = latexcore::pdf::Pdf::open(std::fs::read(r.pdf.unwrap()).unwrap()).unwrap();
    let t: String = (0..p.sizes().len()).map(|i| p.text(i)).collect();
    for w in ["하나", "둘", "두 번째 파일", "Sources", "나무", "Tree", "낱말"] { assert!(t.contains(w), "{w} in {t}") }
    assert!(!t.contains("??") && !t.contains("[?]"), "{t}");
    assert!(r.deps && r.strange.is_empty(), "{:?}", r.strange);
    let s = latexcore::synctex::Sync::open(&std::fs::read(r.sync.unwrap()).unwrap()).unwrap();
    assert!(!s.forward("ch/two.tex", 2).is_empty());
    // Nothing is written beside the sources.
    assert_eq!(std::fs::read_dir(d.path().join("project")).unwrap().count(), 3);
}
#[test]
fn errors_say_where() {
    if !engine() { return }
    let (r, _d) = run(&[("main.tex", "\\documentclass{article}\n\\begin{document}\nfine\n\\undefinedthing\n\\input{sub}\n\\end{document}"), ("sub.tex", "a\n$x_1_2$\n")], |_| {});
    assert!(!r.ok && r.pdf.is_some());
    let e: Vec<_> = r.notes.iter().filter(|n| n.level == "error").map(|n| (n.file.as_str(), n.line, n.hint.as_str())).collect();
    assert_eq!(e, [("main.tex", 4, "undefined"), ("sub.tex", 2, "double")], "{:?}\n{}", r.notes, r.log);
}
#[test]
fn a_missing_package_is_named() {
    if !engine() { return }
    let (r, _d) = run(&[("main.tex", "\\documentclass{article}\n\\usepackage{nosuchthing-xyz}\n\\begin{document}\nx\n\\end{document}")], |_| {});
    assert!(!r.ok);
    assert!(r.notes.iter().any(|n| n.hint == "package" && n.text.contains("nosuchthing-xyz.sty")), "{:?}\n{}", r.notes, r.log);
}
#[test]
fn files_from_elsewhere_are_told() {
    if !engine() { return }
    let other = tempfile::NamedTempFile::with_suffix(".tex").unwrap(); std::fs::write(other.path(), "secret").unwrap();
    let t = format!("\\documentclass{{article}}\\begin{{document}}\\input{{{}}}\\end{{document}}", other.path().display().to_string().replace('\\', "/"));
    let (r, _d) = run(&[("main.tex", &t)], |_| {});
    assert_eq!(r.strange.len(), 1, "{:?} {}", r.strange, r.log);
    let d = tempfile::tempdir().unwrap(); let root = d.path().join("project"); std::fs::create_dir_all(&root).unwrap();
    std::fs::write(d.path().join("up.tex"), "secret").unwrap(); std::fs::write(root.join("main.tex"), "\\documentclass{article}\\begin{document}\\input{../up}\\end{document}").unwrap();
    let r = build(&Job { root, out: d.path().join("out"), cache: cache(), ..Job::default() }, &Arc::new(AtomicBool::new(false)), &|_| {}).unwrap();
    assert_eq!(r.strange.len(), 1, "{:?} {}", r.strange, r.log);
}
#[test]
fn a_document_writes_nothing_elsewhere() {
    if !engine() { return }
    let e = tempfile::tempdir().unwrap(); let abs = e.path().join("abs.txt").display().to_string().replace('\\', "/");
    let t = format!("\\documentclass{{article}}\\newwrite\\f\\begin{{document}}\\immediate\\openout\\f=../evil.txt \\immediate\\write\\f{{x}}\\immediate\\closeout\\f\\immediate\\openout\\f={abs} \\immediate\\write\\f{{x}}\\immediate\\closeout\\f x\\end{{document}}");
    let (r, d) = run(&[("main.tex", &t)], |_| {});
    assert!(r.guarded && !r.ok && r.written.len() == 1, "{}", r.log);
    assert!(!d.path().join("evil.txt").exists() && !e.path().join("abs.txt").exists());
}
#[test]
fn own_packages_come_first_and_long_runs_stop() {
    if !engine() { return }
    let h = tempfile::tempdir().unwrap(); let s = Store::new(h.path());
    s.add("mine.sty", b"\\ProvidesPackage{mine}\\newcommand{\\mine}{own words}").unwrap();
    let f = s.folders(true);
    let (r, _d) = run(&[("main.tex", "\\documentclass{article}\\usepackage{mine}\\begin{document}\\mine\\end{document}")], |j| j.search = f.clone());
    assert!(r.ok, "{:?}", r.notes);
    let (r, _d) = run(&[("main.tex", "\\documentclass{article}\\begin{document}\\loop\\iftrue\\repeat\\end{document}")], |j| j.seconds = 5);
    assert!(!r.ok && r.seconds < 12.0 && r.notes[0].text.contains("stopped after"), "{:?}", r.notes);
}
/// How much two pages differ: the mean distance of their dots, 0 to 255.
fn unlike(a: &latexcore::pdf::Pdf, b: &latexcore::pdf::Pdf, page: usize) -> f64 {
    let (w, h, x) = a.dots(page, 1.5).unwrap(); let (w2, h2, y) = b.dots(page, 1.5).unwrap();
    assert!(w.abs_diff(w2) < 3 && h.abs_diff(h2) < 3, "{w}×{h} {w2}×{h2}");
    let mut s = 0u64; for r in 0..h.min(h2) as usize { for c in 0..w.min(w2) as usize { s += x[(r * w as usize + c) * 4 + 1].abs_diff(y[(r * w2 as usize + c) * 4 + 1]) as u64 } }
    s as f64 / (w as f64 * h as f64)
}
const EPS: &str = "%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 100 100 300 200\n%%EndComments\n1 0 0 setrgbcolor 100 100 200 100 rectfill 0 0 1 setrgbcolor 150 120 moveto 100 0 rlineto 0 60 rlineto closepath fill 0 setgray /Helvetica findfont 20 scalefont setfont 110 180 moveto (EPS words) show showpage\n%%EOF\n";
#[test]
fn eps_pictures_and_postscript() {
    if !engine() { return }
    let (r, _d) = run(&[("ch/main.tex", "\\documentclass{article}\\usepackage{kotex}\\usepackage{graphicx}\\usepackage{tikz}\\graphicspath{{pic/}}\\begin{document}한글 그림 $\\int_0^1 x^2\\,dx$\n\n\\includegraphics[width=8cm]{a}\n\n\\includegraphics[width=4cm]{../b.eps}\n\n\\begin{tikzpicture}\\draw[dashed,->] (0,0)--(3,1);\\shade[left color=red,right color=blue] (4,0) rectangle (6,1);\\fill[even odd rule] (8,0) circle(1) (8,0) circle(.5);\\end{tikzpicture}\\newpage 둘째 쪽\\end{document}"), ("ch/pic/a.eps", EPS), ("b.eps", EPS), ("bad.eps", "%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 9 9\nnosuchoperator\n")], |_| {});
    assert!(r.ok, "{:?}\n{}", r.notes, r.log);
    assert!(r.notes.iter().any(|n| n.file == "bad.eps" && n.level == "warning"), "{:?}", r.notes);
    assert!(r.strange.is_empty(), "{:?}", r.strange);
    let d = std::fs::read(r.pdf.unwrap()).unwrap();
    if let Some(k) = std::env::var_os("MYOMNIDOCS_KEEP") { std::fs::write(std::path::Path::new(&k).join("eps.pdf"), &d).unwrap() }
    let p = latexcore::pdf::Pdf::open(d).unwrap();
    let (_, _, dots) = p.dots(0, 1.0).unwrap(); let red = dots.chunks_exact(4).filter(|c| c[0] > 200 && c[1] < 60 && c[2] < 60).count();
    assert!(red > 10000, "{red}");
    // PDF → PostScript → PDF is the same page again.
    let (t, flat) = latexcore::ps::write(&p, &[0, 1], "시험 test").unwrap(); assert_eq!(flat, 0); assert!(t.is_ascii());
    if let Some(k) = std::env::var_os("MYOMNIDOCS_KEEP") { std::fs::write(std::path::Path::new(&k).join("out.ps"), &t).unwrap() }
    let q = texbuild::ps::to_pdf(t.as_bytes(), 60).unwrap(); assert_eq!(q.1, None); let q = q.0;
    if let Some(k) = std::env::var_os("MYOMNIDOCS_KEEP") { std::fs::write(std::path::Path::new(&k).join("back.pdf"), &q).unwrap() }
    let q = latexcore::pdf::Pdf::open(q).unwrap(); assert_eq!(q.sizes().len(), 2);
    for i in 0..2 { let u = unlike(&p, &q, i); assert!(u < 1.0, "page {i}: {u}") }
    let (e, _) = latexcore::ps::eps(&p, 1, true, "x").unwrap();
    let e = latexcore::pdf::Pdf::open(texbuild::ps::to_pdf(e.as_bytes(), 60).unwrap().0).unwrap(); let s = e.sizes();
    assert!(s.len() == 1 && s[0].0 < 500.0, "{s:?}");
}
#[test]
fn postscript_that_never_ends_or_reaches_out() {
    let t = std::time::Instant::now();
    let whole = |d: &[u8], s| texbuild::ps::to_pdf(d, s).is_ok_and(|r| r.1.is_none());
    assert!(!whole(b"%!PS\n{} loop", 2) && t.elapsed().as_secs() < 20);
    assert!(whole(b"%!PS\n1 pop showpage", 5) && !whole(b"%!PS\n(Cargo.toml) (r) file pop showpage", 5));
    assert!(texbuild::ps::to_pdf(b"hello", 5).is_err());
}
#[test]
fn hangul_with_and_without_its_package() {
    if !engine() { return }
    let body = "\\begin{document}\\section{머리말}가나다라 \\textbf{굵은 글} \\textit{기운 글} $x$ 국민의 自由\\end{document}";
    let (r, _d) = run(&[("한글 이름.tex", &format!("\\documentclass{{article}}\\usepackage{{kotex}}{body}"))], |_| {});
    assert!(r.ok, "{:?}", r.notes); let t = latexcore::pdf::Pdf::open(std::fs::read(r.pdf.unwrap()).unwrap()).unwrap().text(0);
    for w in ["머리말", "가나다라", "굵은", "기운", "自由"] { assert!(t.contains(w), "{w} in {t}") }
    let (r, _d) = run(&[("a.tex", &format!("\\documentclass{{article}}{body}"))], |_| {});
    eprintln!("without: {:?}", r.notes);
}

#[test]
fn fonts_of_the_computer_by_name() {
    if !engine() { return }
    let nanum = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/fonts");
    let doc = |f: &str| format!("\\documentclass{{article}}\\usepackage{{kotex}}\\setmainfont{{{f}}}\\setmainhangulfont{{{f}}}\\begin{{document}}Words 낱말 \\textbf{{굵게}}\\end{{document}}");
    let named = |r: &Report| String::from_utf8_lossy(&std::fs::read(r.pdf.as_ref().unwrap()).unwrap()).into_owned();
    let (r, _d) = run(&[("main.tex", &doc("NanumMyeongjo"))], |j| j.search.push(nanum.clone()));
    assert!(r.ok && r.strange.is_empty() && !named(&r).is_empty(), "{:?} {:?}\n{}", r.notes, r.strange, r.log);
    if cfg!(windows) {
        let (r, _d) = run(&[("main.tex", &doc("맑은 고딕"))], |_| {});
        assert!(r.ok && r.strange.is_empty(), "{:?} {:?}\n{}", r.notes, r.strange, r.log);
    }
    // A name nobody has is a mistake of its line, not the end of the engine.
    let (r, _d) = run(&[("main.tex", &doc("없는 글꼴").replace("\\setmainfont", "\n\\setmainfont"))], |_| {});
    assert!(!r.ok && r.notes.iter().any(|n| n.line == 2 && n.text.contains("없는 글꼴")), "{:?}\n{}", r.notes, r.log);
}
/// What is typed but not saved is typeset, and the files stay as they are.
#[test]
fn texts_that_are_not_saved() {
    if !engine() { return }
    let files = [("main.tex", "\\documentclass{article}\\usepackage{graphicx}\\begin{document}old words \\input{ch/one}\\input{ch/two}\\end{document}"), ("ch/one.tex", "saved part\n"), ("ch/two.tex", "old part\n")];
    let (r, d) = run(&files, |j| { let o = j.out.join("over"); std::fs::create_dir_all(o.join("ch")).unwrap(); std::fs::write(o.join("main.tex"), files[0].1.replace("old", "new")).unwrap(); std::fs::write(o.join("ch/two.tex"), "\nnew part \\nothing\n").unwrap(); j.over = Some(o) });
    let p = latexcore::pdf::Pdf::open(std::fs::read(r.pdf.as_ref().unwrap()).unwrap()).unwrap(); let t = p.text(0);
    for w in ["new words", "saved part", "new part"] { assert!(t.contains(w), "{w} in {t}") }
    let e = r.notes.iter().find(|n| n.level == "error").unwrap(); assert_eq!((e.file.as_str(), e.line), ("ch/two.tex", 2), "{e:?}");
    let s = latexcore::synctex::Sync::open(&std::fs::read(r.sync.unwrap()).unwrap()).unwrap(); let root = d.path().join("project"); let whole = root.join("ch/one.tex").to_string_lossy().replace('\\', "/");
    assert!(!s.forward(&whole, 1).is_empty()); assert!(!s.forward(&root.join("ch/two.tex").to_string_lossy(), 2).is_empty(), "the project's name of the file");
    assert_eq!(std::fs::read_to_string(root.join("ch/two.tex")).unwrap(), "old part\n");
}
