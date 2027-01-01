//! PostScript and EPS files as PDF, so that the engines can take such pictures and the page can show such files.
//! The program in the file reads and writes nothing, and ends after a while.
use crate::{say, write_whole, R};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const MOST: usize = 200 << 20;
pub fn is_ps(p: &str) -> bool { let e = p.rsplit('.').next().unwrap_or("").to_lowercase(); matches!(e.as_str(), "eps" | "ps" | "epsf") }

/// → the PDF, and what went wrong on the way (the pages go as far as the file could be read). EPS pictures are cut
/// to their box.
pub fn to_pdf(d: &[u8], seconds: u64) -> R<(Vec<u8>, Option<String>)> {
    if d.len() > MOST { return Err("the file is too large".into()) }
    if !(d.starts_with(b"%!") || d.starts_with(&[0xC5, 0xD0, 0xD3, 0xC6]) || d.windows(4).take(4096).any(|w| w == b"%!PS")) { return Err("this is not a PostScript file".into()) }
    // Nothing of this computer, not even its fonts: the result is the same everywhere.
    static ONCE: std::sync::Once = std::sync::Once::new(); ONCE.call_once(stet::deny_host_access);
    let d = d.to_vec();
    // Deep programs need room.
    let run = std::thread::Builder::new().stack_size(64 << 20).spawn(move || {
        let mut i = stet::Interpreter::builder().safer().suppress_output().max_page_size(14400.0).keep_partial_pages().build();
        i.context().set_timeout(Some(Duration::from_secs(seconds)));
        let r = i.render_to_pdf(&d, 720.0).map_err(say)?;
        if r.is_empty() { return Err(i.warnings().first().map_or("the PostScript file has no pages".to_string(), say)) }
        Ok((r, i.last_error().map(say)))
    }).map_err(say)?;
    run.join().unwrap_or_else(|_| Err("the PostScript file is damaged".into()))
}

/// The EPS pictures of a project as PDF files in a folder like the project's own; a picture that did not change is
/// left as it is. → what could not be changed: file and why.
pub fn pictures(root: &Path, to: &Path, tell: &dyn Fn(&str)) -> (usize, Vec<(String, String)>) {
    let mut list = vec![]; find(root, root, to, 0, &mut list);
    let (mut n, mut bad) = (0, vec![]);
    let start = Instant::now();
    for f in list {
        n += 1;
        let from = root.join(&f); let out = made(to, &f); let note = out.with_extension("txt");
        let Ok(m) = from.metadata() else { continue };
        let mark = format!("{} {:?}", m.len(), m.modified().ok());
        let old = std::fs::read_to_string(&note).unwrap_or_default(); let mut old = old.splitn(2, '\n');
        if old.next() == Some(&mark) { let why = old.next().unwrap_or("").to_string(); if !why.is_empty() { bad.push((f, why)); continue } if out.is_file() { continue } }
        if start.elapsed() > Duration::from_secs(240) { bad.push((f, "stopped: too many pictures".into())); continue }
        tell(&format!("picture {f}"));
        if let Some(d) = out.parent() { let _ = std::fs::create_dir_all(d); }
        let _ = std::fs::remove_file(&out);
        let r = std::fs::read(&from).map_err(say).and_then(|d| to_pdf(&d, 60)).and_then(|d| write_whole(&out, &d.0).map(|_| d.1));
        let why = match r { Ok(t) => t.unwrap_or_default(), Err(e) => e };
        let _ = std::fs::write(&note, format!("{mark}\n{why}"));
        if !why.is_empty() { bad.push((f, why)) }
    }
    (n, bad)
}
/// "pic/a.eps" → "<to>/pic/a-from-eps.pdf"
fn made(to: &Path, f: &str) -> PathBuf { let (stem, end) = f.rsplit_once('.').unwrap_or((f, "eps")); to.join(format!("{stem}-from-{}.pdf", if end.eq_ignore_ascii_case("ps") { "ps" } else { "eps" })) }
fn find(root: &Path, d: &Path, not: &Path, deep: usize, o: &mut Vec<String>) {
    for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
        let n = e.file_name().to_string_lossy().into_owned(); let p = e.path();
        if n.starts_with('.') || n == "node_modules" || p == not || o.len() >= 2000 { continue }
        let Ok(t) = e.file_type() else { continue };
        if t.is_dir() { if deep < 8 { find(root, &p, not, deep + 1, o) } } else if t.is_file() && is_ps(&n) { o.push(p.strip_prefix(root).unwrap_or(&p).to_string_lossy().replace('\\', "/")) }
    }
}
