//! E-books: a zip package of XHTML pages.
use super::*;
use crate::util::esc;
use std::cell::RefCell;
use std::io::{Cursor, Read, Write};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

pub fn unzip(data: &[u8]) -> Result<HashMap<String, Vec<u8>>, String> {
    let mut z = ZipArchive::new(Cursor::new(data)).map_err(|_| "the file is damaged")?;
    let mut m = HashMap::new();
    let mut total = 0u64;
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|_| "the file is damaged")?;
        let mut v = vec![];
        (&mut f).take(400_000_000).read_to_end(&mut v).map_err(|_| "the file is damaged")?;
        total += v.len() as u64;
        if total > 800_000_000 { return Err("the file is too large".into()) }
        m.insert(f.name().replace('\\', "/"), v);
    }
    Ok(m)
}
pub fn zip(files: Vec<(String, Vec<u8>)>, first_plain: bool) -> Result<Vec<u8>, String> {
    let mut z = ZipWriter::new(Cursor::new(vec![]));
    for (i, (n, d)) in files.into_iter().enumerate() {
        let o = SimpleFileOptions::default().compression_method(if i == 0 && first_plain { CompressionMethod::Stored } else { CompressionMethod::Deflated });
        z.start_file(n, o).map_err(|e| e.to_string())?;
        z.write_all(&d).map_err(|e| e.to_string())?;
    }
    Ok(z.finish().map_err(|e| e.to_string())?.into_inner())
}
/// "a/b/../c.png" from the folder of `base`.
pub fn join(base: &str, rel: &str) -> String {
    let rel = percent(rel.split(['#', '?']).next().unwrap_or(rel));
    let mut v: Vec<&str> = base.rsplit_once('/').map_or(vec![], |b| b.0.split('/').collect());
    for p in rel.split('/') { match p { ".." => { v.pop(); } "." | "" => {} p => v.push(p) } }
    v.join("/")
}
fn percent(s: &str) -> String {
    let b = s.as_bytes();
    let mut o = vec![];
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' { if let Some(v) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) { o.push(v); i += 3; continue } }
        o.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&o).into()
}
pub fn read(data: &[u8]) -> Result<Document, String> {
    let m = unzip(data)?;
    let bad = || "the book is damaged".to_string();
    let text = |n: &str| m.get(n).map(|d| String::from_utf8_lossy(d).to_string());
    let c = text("META-INF/container.xml").ok_or_else(bad)?;
    let x = roxmltree::Document::parse(&c).map_err(|_| bad())?;
    let opf = x.descendants().find_map(|n| n.attribute("full-path")).ok_or_else(bad)?.to_string();
    let s = text(&opf).ok_or_else(bad)?;
    let x = roxmltree::Document::parse(&s).map_err(|_| bad())?;
    let items: HashMap<&str, &str> = x.descendants().filter(|n| n.tag_name().name() == "item").filter_map(|n| Some((n.attribute("id")?, n.attribute("href")?))).collect();
    let mut out: Option<crate::edit::Editor> = None;
    for r in x.descendants().filter(|n| n.tag_name().name() == "itemref") {
        let Some(h) = r.attribute("idref").and_then(|i| items.get(i)) else { continue };
        let page = join(&opf, h);
        let Some(s) = text(&page) else { continue };
        let d = html::read(&s, &|src| m.get(&join(&page, src)).cloned());
        match &mut out {
            None => out = Some(crate::edit::Editor::new(d)),
            Some(e) => {
                let mut im = crate::edit::list::Import::new(&d);
                for (i, p) in d.sections[0].paras.iter().enumerate() {
                    let mut p = (**p).clone();
                    im.para(&mut e.doc, &mut p);
                    crate::edit::renew(&mut p);
                    if i == 0 { p.brk = 4 }
                    e.doc.sections[0].paras.push(Arc::new(p));
                }
            }
        }
    }
    let mut d = out.ok_or_else(bad)?.doc;
    let one = |t: &str| x.descendants().find(|n| n.tag_name().name() == t).and_then(|n| n.text()).unwrap_or("").trim().to_string();
    (d.meta.title, d.meta.author) = (one("title"), one("creator"));
    Ok(d)
}
pub fn write(doc: &Document) -> Result<Vec<u8>, String> {
    let pics: RefCell<Vec<(String, String, Vec<u8>)>> = Default::default();
    let image = |id: u16, b: &Bin| {
        let (kind, data) = if matches!(b.ext.as_str(), "png" | "jpg" | "jpeg" | "gif") { (b.ext.clone(), b.data.to_vec()) } else { crate::picture::for_screen(&b.data, 0, 0, 0).unwrap_or(("png".into(), b.data.to_vec())) };
        let kind = kind.rsplit('/').next().unwrap_or("png").to_string();
        let n = format!("images/p{id}.{kind}");
        let mut v = pics.borrow_mut();
        if !v.iter().any(|x| x.0 == n) { v.push((n.clone(), format!("image/{}", kind.replace("jpg", "jpeg")), data)) }
        n
    };
    let mut o = html::Out { doc, counted: crate::count::count(doc), notes: vec![], image: &image };
    // A chapter begins with each large heading.
    let mut parts: Vec<(String, Vec<Arc<Para>>)> = vec![];
    for s in &doc.sections {
        for p in &s.paras {
            if parts.is_empty() || heading_of(&doc.info, p) == Some(1) && parts.last().is_some_and(|x| x.1.iter().any(|p| !p.is_empty())) { parts.push((p.plain().trim().to_string(), vec![])) }
            parts.last_mut().unwrap().1.push(p.clone());
        }
    }
    let title = if doc.meta.title.is_empty() { parts[0].0.clone() } else { doc.meta.title.clone() };
    let title = if title.is_empty() { "문서".into() } else { title };
    let mut files: Vec<(String, Vec<u8>)> = vec![("mimetype".into(), b"application/epub+zip".to_vec()), ("META-INF/container.xml".into(), br#"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#.to_vec())];
    let (mut man, mut spine, mut nav) = (String::new(), String::new(), String::new());
    for (i, (name, l)) in parts.iter().enumerate() {
        let body = o.blocks(l) + &o.note_list();
        // XHTML: single tags are closed and only its own names are used.
        let mut body = body.replace("<br>", "<br/>").replace("<hr>", "<hr/>").replace("&nbsp;", "&#160;").replace("&emsp;", "&#8195;");
        let mut at = 0;
        while let Some(k) = body[at..].find("<img ").map(|k| k + at) { let e = body[k..].find('>').map_or(body.len(), |e| e + k); body.insert(e, '/'); at = e + 1 }
        files.push((format!("c{i}.xhtml"), format!("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>{}</title><link rel=\"stylesheet\" href=\"book.css\"/></head><body>\n{body}</body></html>", esc(name)).into_bytes()));
        man += &format!("<item id=\"c{i}\" href=\"c{i}.xhtml\" media-type=\"application/xhtml+xml\"/>");
        spine += &format!("<itemref idref=\"c{i}\"/>");
        nav += &format!("<li><a href=\"c{i}.xhtml\">{}</a></li>", esc(if name.is_empty() { &title } else { name }));
    }
    files.push(("book.css".into(), b"body{line-height:1.6}p{margin:0 0 .4em}img{max-width:100%}td,th{padding:2px 6px}".to_vec()));
    files.push(("nav.xhtml".into(), format!("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\"><head><title>{0}</title></head><body><nav epub:type=\"toc\"><ol>{nav}</ol></nav></body></html>", esc(&title)).into_bytes()));
    for (i, (n, t, d)) in pics.take().into_iter().enumerate() { man += &format!("<item id=\"i{i}\" href=\"{n}\" media-type=\"{t}\"/>"); files.push((n, d)) }
    files.push(("book.opf".into(), format!("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<package xmlns=\"http://www.idpf.org/2007/opf\" version=\"3.0\" unique-identifier=\"id\"><metadata xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:identifier id=\"id\">urn:uuid:{}</dc:identifier><dc:title>{}</dc:title><dc:creator>{}</dc:creator><dc:language>ko</dc:language><meta property=\"dcterms:modified\">{}</meta></metadata><manifest><item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/><item id=\"css\" href=\"book.css\" media-type=\"text/css\"/>{man}</manifest><spine>{spine}</spine></package>",
        { let r = crate::util::random(); let h: String = r.iter().map(|b| format!("{b:02x}")).collect(); format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..]) }, esc(&title), esc(&doc.meta.author), crate::util::time_text(doc.meta.modified)).into_bytes()));
    zip(files, true)
}
