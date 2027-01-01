//! Typesets every sample of the start page in both languages and says what is wrong with it.
//!   cargo run -p texbuild --example samples -- [--home folder] [--thumbs folder] [--cache zip] [names…]
//! `--thumbs`: the picture of each sample; `--cache`: all the engine needed for it and for what the menus insert,
//! packed, so that the program works without a network from the first start.
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::sync::Mutex;
use texbuild::desk::Desk;

/// Packages of the menus, the symbols and the completion that no sample uses.
const MORE: [&str; 5] = [
    "\\documentclass{article}\n\\usepackage[hangul]{kotex}\\usepackage{amsmath,amssymb,amsthm,mathtools,mathrsfs,bm,siunitx,cancel,physics,braket,esint,wasysym,textcomp,stmaryrd}\n\\begin{document}\n$\\bm{x}\\coloneqq\\mathscr{L}\\cancel{y}\\oiint\\ket{a}$ \\SI{3}{\\metre\\per\\second} \\textbf{굵게} \\emph{기울임} \\textsf{고딕} \\texttt{타자}\n\\end{document}",
    "\\documentclass[twoside]{book}\n\\usepackage[hangul]{kotex}\\usepackage{graphicx,epstopdf,subcaption,float,wrapfig,rotating,pdfpages,array,tabularx,longtable,multirow,makecell,colortbl,xcolor,booktabs,threeparttable,diagbox,caption}\n\\begin{document}\\tableofcontents\\listoffigures\\listoftables\n\\chapter{A}\\begin{tabularx}{5cm}{X}a\\\\\\end{tabularx}\\begin{longtable}{l}\\multirow{2}{*}{a}\\\\ b\\end{longtable}\n\\end{document}",
    "\\documentclass{article}\n\\usepackage{amsmath,natbib,url,hyperref,cleveref,imakeidx,glossaries,csquotes,enumitem,setspace,parskip,microtype,fancyhdr,titlesec,titletoc,lipsum,blindtext,todonotes,soul,ulem,verbatim,listings,fancyvrb,algorithm,algpseudocode,geometry,lscape,pdflscape,multicol,parcolumns,lettrine,footmisc,endnotes,marginnote,changepage,datetime2,xspace,etoolbox,comment,appendix,authblk,draftwatermark}\n\\usepackage[most]{tcolorbox}\n\\begin{document}\\section{A}\\label{a}\\cref{a} \\lipsum[1] \\hl{b} \\todo{c} \\begin{lstlisting}\nx\n\\end{lstlisting}\n\\end{document}",
    "\\documentclass{article}\n\\usepackage{tikz,pgfplots,circuitikz,tikz-cd,chemfig,forest,pgfgantt,smartdiagram}\\usepackage[version=4]{mhchem}\\pgfplotsset{compat=1.18}\\usetikzlibrary{arrows.meta,positioning,calc,shapes,shapes.geometric,shapes.misc,decorations.pathmorphing,decorations.pathreplacing,patterns,matrix,fit,backgrounds,automata,mindmap,trees,intersections,angles,quotes,shadows,through}\n\\begin{document}\\ce{H2O}\\begin{tikzpicture}\\draw(0,0)--(1,1);\\end{tikzpicture}\\begin{tikzcd}A\\arrow[r]&B\\end{tikzcd}\n\\end{document}",
    "\\documentclass{scrartcl}\n\\usepackage{fontspec,unicode-math,fontawesome5,polyglossia,ragged2e}\\setmathfont{latinmodern-math.otf}\n\\begin{document}\\faIcon{home} $\\alpha\\int$ \\textsc{Small} {\\Huge big} {\\tiny small}\n\\end{document}",
];

fn main() {
    let mut a = std::env::args().skip(1).peekable(); let (mut home, mut thumbs, mut cache, mut only) = (None, None, None, vec![]);
    while let Some(x) = a.next() { match x.as_str() { "--home" => home = a.next().map(PathBuf::from), "--thumbs" => thumbs = a.next().map(PathBuf::from), "--cache" => cache = a.next().map(PathBuf::from), _ => only.push(x) } }
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().expect("the project");
    let own = std::env::temp_dir().join(format!("myomnidocs-samples-{}", std::process::id())); let home = home.unwrap_or_else(|| own.clone());
    let mut desk = Desk::new(&home, false); desk.with.push(root.join("assets/fonts"));
    if texbuild::engine::builtin().is_none() { eprintln!("the engine is missing: MYOMNIDOCS_TECTONIC names it"); std::process::exit(1) }
    let index: Value = serde_json::from_slice(&std::fs::read(root.join("public/latex/index.json")).expect("public/latex/index.json")).expect("the list of the samples");
    let mut jobs: Vec<(Value, &str)> = vec![];
    for s in index["samples"].as_array().expect("samples") { if only.is_empty() || only.iter().any(|o| s["id"] == **o) { for l in ["ko", "en"] { jobs.push((s.clone(), l)) } } }
    if let Some(t) = &thumbs { std::fs::create_dir_all(t).expect("a folder for the pictures") }
    let (next, bad) = (AtomicUsize::new(0), AtomicUsize::new(0)); let extra = if only.is_empty() { MORE.len() } else { 0 }; let told = Mutex::new(());
    // The first one alone: the engine writes its format file then, once.
    let work = |n: usize| {
        let p = own.join(format!("p{n}")); let _ = std::fs::create_dir_all(&p);
        let (name, language, main, s) = if let Some((s, l)) = jobs.get(n) {
            for f in s["files"].as_array().into_iter().flatten().filter_map(|f| f.as_str()) { let shared = s["shared"].as_array().is_some_and(|a| a.iter().any(|x| x == f)); let to = p.join(f); let _ = std::fs::create_dir_all(to.parent().unwrap()); std::fs::copy(root.join("public/latex").join(s["id"].as_str().unwrap()).join(if shared { "all" } else { l }).join(f), to).expect(f); }
            (s["id"].as_str().unwrap().to_string(), *l, s["main"].as_str().unwrap().to_string(), Some(s))
        } else { std::fs::write(p.join("main.tex"), MORE[n - jobs.len()]).expect("a file"); (format!("menus {}", n - jobs.len() + 1), "", "main.tex".into(), None) };
        let t = std::time::Instant::now();
        let r = desk.call("build", &json!({ "root": p, "main": main, "seconds": 600 }), &[], &|_, _| {}).map(|r| r.0);
        let pdf = desk.call("result", &json!({ "root": p, "main": main, "what": "pdf" }), &[], &|_, _| {}).map(|r| r.1).ok().filter(|d| !d.is_empty());
        let (mut ok, mut note, mut pages) = (false, String::new(), 0);
        match &r { Ok(r) => { ok = r["ok"] == true && pdf.is_some(); for n in r["notes"].as_array().into_iter().flatten().filter(|n| n["level"] == "error" || s.is_some() && n["level"] == "warning") { if s.is_some() { ok = false } note += &format!(" · {}:{} {}", n["file"].as_str().unwrap_or(""), n["line"], n["text"].as_str().unwrap_or("").chars().take(160).collect::<String>()) } } Err(e) => note = e.clone() }
        if let Some(d) = pdf { let d = latexcore::pdf::Pdf::open(d).expect("a PDF"); let z = d.sizes(); pages = z.len();
            if let (Some(t), Some(s)) = (&thumbs, s) { let at = (s["page"].as_u64().unwrap_or(0) as usize).min(pages - 1); let w = if s["wide"] == true { 372.0 } else { 264.0 }; std::fs::write(t.join(format!("{name}-{language}.png")), d.png(at, w / z[at].0).expect("a picture")).expect("writing a picture") } }
        if !ok { bad.fetch_add(1, SeqCst); }
        let _g = told.lock(); println!("{} {name:<14} {language:<2} {pages:>2} p {:>5.1} s{note}", if ok { "ok  " } else { "BAD " }, t.elapsed().as_secs_f32());
    };
    if next.load(SeqCst) < jobs.len() + extra { work(next.fetch_add(1, SeqCst)) }
    std::thread::scope(|t| { for _ in 0..std::thread::available_parallelism().map_or(2, |n| (n.get() / 2).clamp(1, 8)) { t.spawn(|| loop { let n = next.fetch_add(1, SeqCst); if n >= jobs.len() + extra { break } work(n) }); } });
    let bad = bad.load(SeqCst); println!("{} documents, {bad} with something wrong", jobs.len() + extra);
    if let Some(z) = cache.filter(|_| bad == 0) { let n = pack(&desk.cache(), &z).expect("packing"); println!("{n} files in {} ({} MB)", z.display(), std::fs::metadata(&z).map_or(0, |m| m.len() >> 20)) }
    let _ = std::fs::remove_dir_all(own); std::process::exit((bad > 0) as i32)
}
fn pack(from: &Path, to: &Path) -> std::io::Result<usize> {
    if let Some(d) = to.parent() { std::fs::create_dir_all(d)? }
    let part = to.with_extension("part"); let mut z = zip::ZipWriter::new(std::fs::File::create(&part)?); let how = zip::write::SimpleFileOptions::default(); let mut n = 0; let mut todo = vec![from.to_path_buf()];
    while let Some(d) = todo.pop() { let mut l: Vec<_> = std::fs::read_dir(&d)?.flatten().map(|e| e.path()).collect(); l.sort(); for p in l { if p.file_name().is_some_and(|n| n == ".engine-may-write" || n == "fontconfig") { continue } if p.is_dir() { todo.push(p) } else { let mut b = vec![]; std::fs::File::open(&p)?.read_to_end(&mut b)?; z.start_file(p.strip_prefix(from).unwrap().to_string_lossy().replace('\\', "/"), how)?; z.write_all(&b)?; n += 1 } } }
    z.finish()?; std::fs::rename(part, to)?; Ok(n)
}
