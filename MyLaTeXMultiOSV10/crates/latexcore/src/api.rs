//! The one way into the engine: a method, its arguments as JSON and bytes beside them; the answer likewise.
//!
//! Projects are known by a name the caller gives (`project`); PDF files by a number the engine gives.
use crate::pdf::Pdf;
use crate::project::Project;
use crate::synctex::Sync;
use crate::util::{esc, Args};
use crate::{bib, complete, convert, count, doc, docx, export, format, log, formula, math, ps, read, sheets, table};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

#[derive(Default)]
pub struct App { projects: HashMap<String, Project>, pdfs: BTreeMap<u32, (Pdf, Vec<u8>)>, syncs: HashMap<String, Sync>, last: u32 }
type Answer = Result<(Value, Vec<u8>), String>;

impl App {
    pub fn new() -> App { App::default() }
    pub fn call(&mut self, method: &str, v: &Value, bytes: &[u8]) -> Answer {
        let text = |b: &[u8]| String::from_utf8_lossy(b).into_owned();
        let val = |v: Value| Ok((v, vec![]));
        // --- a project
        if let Some(m) = method.strip_prefix("project_") {
            let name = v.s("project").to_string();
            if m == "close" { self.projects.remove(&name); return val(json!(true)) }
            let p = self.projects.entry(name).or_default();
            let main = if v.s("main").is_empty() { p.main_of(v.s("path")) } else { v.s("main").to_string() };
            return val(match m {
                "set" => { p.set(v.s("path"), v.s("text")); json!(main) }
                "remove" => { p.remove(v.s("path")); json!(true) }
                "names" => { p.names = v["names"].as_array().map(|n| n.iter().filter_map(|n| n.as_str().map(crate::util::tidy)).collect()).unwrap_or_default(); let n = p.names.clone(); p.files.retain(|f, _| n.contains(f)); p.bibs.retain(|f, _| n.contains(f)); json!(n.len()) }
                "main" => json!(main),
                "roots" => json!(p.files.iter().filter(|f| f.1.is_root).map(|f| f.0).collect::<Vec<_>>()),
                "info" => json!({ "main": main, "files": p.all(&main), "outline": p.outline(&main), "labels": p.labels(&main), "floats": p.floats(&main), "todos": p.todos(&main), "sources": p.sources(&main), "bibs": p.bib_files(&main), "problems": p.problems(&main), "packages": p.packages(&main), "class": p.files.get(&main).map(|f| f.class.clone()), "options": p.files.get(&main).map(|f| f.class_options.clone()), "program": p.files.get(&main).map(|f| f.program.clone()) }),
                "complete" => complete::at(p, &main, v.s("path"), v.s("before")),
                "find" => return Err("find works on texts".into()),
                "target" => json!(p.target(&main, v.s("path"), v.s("name"), &[".tex", ".bib", ".png", ".jpg", ".jpeg", ".pdf", ".eps", ".ps"])),
                _ => return Err(format!("unknown method: {method}")),
            });
        }
        // --- a PDF file
        if matches!(method, "pdf_page" | "pdf_words" | "pdf_text" | "pdf_find" | "pdf_links" | "pdf_outline" | "pdf_pictures" | "pdf_bytes" | "pdf_ps" | "pdf_eps" | "print_sheets" | "print_page" | "print") {
            let id = v.i("pdf").or_else(|| v.i("doc")).unwrap_or(0) as u32;
            let (pdf, raw) = self.pdfs.get(&id).ok_or("the PDF file is not open")?;
            let page = v.i("page").unwrap_or(0) as usize;
            return match method {
                "pdf_page" => Ok((Value::Null, pdf.png(page, v.n("scale").unwrap_or(1.0) as f32).ok_or("no such page")?)),
                "pdf_words" => val(json!(pdf.rows(page).iter().map(|r| { let at: Vec<f64> = r.letters.iter().flat_map(|l| std::iter::repeat_n(l.x, l.s.chars().count())).collect(); json!({ "text": r.text(), "x": r.x0, "w": r.x1 - r.x0, "y": r.y, "size": r.size, "at": at }) }).collect::<Vec<_>>())),
                "pdf_text" => val(json!((0..pdf.sizes().len()).filter(|p| v["page"].is_null() || *p == page).map(|p| pdf.text(p)).collect::<Vec<_>>().join("\n"))),
                "pdf_find" => val(json!(pdf.find(v.s("text")))),
                "pdf_links" => val(json!(pdf.links(page))),
                "pdf_outline" => val(json!(pdf.outline())),
                "pdf_pictures" => val(json!([])),
                "pdf_bytes" => Ok((Value::Null, raw.clone())),
                "pdf_ps" => { let (t, flat) = ps::write(pdf, &ps::chosen(v.s("pages"), pdf.sizes().len()), v.s("name"))?; Ok((json!({ "flat": flat }), t.into_bytes())) }
                "pdf_eps" => { let (t, flat) = ps::eps(pdf, page, v["tight"].as_bool().unwrap_or(true), v.s("name"))?; Ok((json!({ "flat": flat }), t.into_bytes())) }
                "print_sheets" => val(sheets::told(&sheets::sheets(pdf, v)?)),
                "print_page" => { let s = sheets::sheets(pdf, v)?; let n = v.i("sheet").unwrap_or(0) as usize; Ok((Value::Null, sheets::sheet_png(pdf, s.get(n).ok_or("no such sheet")?, v, v.n("dots").unwrap_or(1.0))?)) }
                _ => {
                    // Nothing to change: the file itself, so that its letters stay letters.
                    let zero = |k: &str| v["margins"].n(k).unwrap_or(0.0) == 0.0;
                    let plain = v.s("pages").trim().is_empty() && v.s("odd_even").is_empty() && !v.b("reverse") && !v.b("booklet") && !v.b("border") && v.i("per_sheet").unwrap_or(1) == 1 && v.s("watermark").is_empty() && v["paper"].is_null() && v["scale"].is_null() && ["left", "right", "top", "bottom"].iter().all(|k| zero(k)) && v.i("copies").unwrap_or(1) == 1;
                    if plain { return Ok((Value::Null, raw.clone())) }
                    Ok((Value::Null, sheets::write(pdf, &sheets::sheets(pdf, v)?, v)?))
                }
            };
        }
        match method {
            "open_pdf" => { let pdf = Pdf::open(bytes.to_vec())?; let s = pdf.sizes(); self.last += 1; self.pdfs.insert(self.last, (pdf, bytes.to_vec())); val(json!({ "pdf": self.last, "pages": s })) }
            "close_pdf" => { self.pdfs.remove(&(v.i("pdf").unwrap_or(0) as u32)); val(json!(true)) }
            "sync_open" => { let s = Sync::open(bytes)?; self.syncs.insert(v.s("project").into(), s); val(json!(true)) }
            "sync_close" => { self.syncs.remove(v.s("project")); val(json!(true)) }
            "sync_forward" => val(json!(self.syncs.get(v.s("project")).map(|s| s.forward(v.s("path"), v.i("line").unwrap_or(1) as u32)).unwrap_or_default())),
            "sync_back" => val(json!(self.syncs.get(v.s("project")).and_then(|s| s.back(v.i("page").unwrap_or(0) as usize, v.n("x").unwrap_or(0.0), v.n("y").unwrap_or(0.0))))),
            // --- texts
            "read" => val(json!(read::read(v.s("text")))),
            "log" => val(json!(log::parse(&if bytes.is_empty() { v.s("text").to_string() } else { text(bytes) }))),
            "count" => val(json!(count::count(v.s("text")))),
            "format" => val(json!(format::tidy(v.s("text"), &format::Look { indent: if v["indent"].is_null() { "  ".into() } else { " ".repeat(v.i("indent").unwrap_or(2).clamp(0, 8) as usize) }, align: v["align"].as_bool().unwrap_or(true), blank: v.i("blank").unwrap_or(1).clamp(1, 5) as usize }))),
            "math" => val(json!(math::mathml(v.s("tex"), v["block"].as_bool().unwrap_or(true))?)),
            "formula" => val(formula::view(v.s("tex"), v["block"].as_bool().unwrap_or(true), &v["at"].as_array().map(|a| a.iter().map(|x| x.as_u64().unwrap_or(0) as usize).collect::<Vec<_>>()).unwrap_or_default(), v.b("braces"))?),
            "bib_parse" => val(json!(bib::parse(v.s("text")))),
            "bib_write" => { let e = entry(v); val(json!(bib::write(&e))) }
            "bib_key" => { let e = entry(v); let taken: Vec<String> = v["taken"].as_array().map(|t| t.iter().filter_map(|k| k.as_str().map(String::from)).collect()).unwrap_or_default(); val(json!(bib::key(&e.fields, &taken))) }
            "bib_tidy" => val(json!(bib::tidy(v.s("text"), v.b("sort")))),
            "bib_kinds" => val(json!(bib::KINDS.iter().map(|k| json!({ "kind": k.0, "must": k.1, "may": k.2 })).collect::<Vec<_>>())),
            "table_write" => val(json!(table::write(v))),
            "table_read" => val(table::read(v.s("text"))),
            "table_cells" => val(json!(table::cells(v.s("text")))),
            "safe" => val(json!(table::safe(v.s("text")))),
            "from_markdown" => { let b = convert::from_markdown(v.s("text"), v.b("chapters")); val(json!(if v.b("whole") { let ko = v.s("text").chars().any(|c| ('가'..='힣').contains(&c)); convert::document(&b, v.s("title"), ko) } else { b })) }
            // --- the document for other programs: what it needs besides its text, and then the file
            "export_read" => { let d = doc::read(v.s("text"), v.s("bibs"), v.s("today")); val(json!({ "pictures": d.pictures(), "drawings": export::drawings(&d), "drawn": d.drawings.len(), "title": d.title })) }
            "export_write" => {
                let d = doc::read(v.s("text"), v.s("bibs"), v.s("today")); let mut p = export::Pictures::default(); let mut rest = bytes;
                let mut take = |n: usize| { let (a, b) = rest.split_at(n.min(rest.len())); rest = b; a };
                for x in v["pictures"].as_array().into_iter().flatten() { let b = take(x.i("size").unwrap_or(0).max(0) as usize); if let Some(i) = export::Img::read(b) { p.files.insert(x.s("name").into(), i); } }
                let b = take(v.i("drawn").unwrap_or(0).max(0) as usize); if !b.is_empty() { let pdf = Pdf::open(b.to_vec())?; if pdf.sizes().len() == d.drawings.len() { p.drawn = (0..d.drawings.len()).map(|i| export::Img::page(&pdf, i)).collect() } }
                let lost: Vec<String> = d.pictures().into_iter().filter(|n| !p.files.contains_key(n)).collect();
                let out = match v.s("format") { "html" => export::html(&d, &p, v.s("name")).into_bytes(), "md" => export::markdown(&d, &p).into_bytes(), "docx" => docx::write(&d, &p, v.s("name")), f => return Err(format!("unknown format: {f}")) };
                Ok((json!({ "lost": lost, "undrawn": if p.drawn.len() < d.drawings.len() { d.drawings.len() } else { 0 } }), out))
            }
            "to_markdown" => val(json!(convert::to_text(v.s("text"), true))),
            "to_text" => val(json!(convert::to_text(v.s("text"), false))),
            "md_html" => val(json!(md_html(v.s("text")))),
            "packages" => val(json!(complete::packages())),
            "package_of" => val(json!(complete::package_of(v.s("name")))),
            "diff" => {
                let d = similar::TextDiff::from_lines(v.s("before"), v.s("after"));
                val(json!(d.iter_all_changes().map(|c| json!([match c.tag() { similar::ChangeTag::Equal => 0, similar::ChangeTag::Delete => -1, similar::ChangeTag::Insert => 1 }, c.value().trim_end_matches('\n')])).collect::<Vec<_>>()))
            }
            _ => Err(format!("unknown method: {method}")),
        }
    }
}
fn entry(v: &Value) -> bib::Entry { bib::Entry { key: v.s("key").into(), kind: v.s("kind").into(), fields: v["fields"].as_object().map(|f| f.iter().filter_map(|(k, x)| x.as_str().map(|x| (k.clone(), x.to_string()))).collect()).unwrap_or_default(), ..bib::Entry::default() } }
/// Markdown as HTML for the guides and the assistant; HTML inside it is shown as text.
fn md_html(s: &str) -> String {
    use pulldown_cmark::{html, Event, Options, Parser};
    let e = Parser::new_ext(s, Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS).map(|e| match e { Event::Html(h) | Event::InlineHtml(h) => Event::Text(h), e => e });
    let mut out = String::new(); html::push_html(&mut out, e); let _ = esc; out
}
