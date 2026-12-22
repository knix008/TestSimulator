//! JSON entry point: `call(method, args)`. See API.md.

use crate::obj::Model;
use crate::text::{self, Item};
use crate::{annot, compare, cstream, edit, encrypt, forms, images, load, meta, ocr, optimize, sign};
use base64::Engine as _;
use hayro::hayro_interpret::RenderContent;
use hayro::hayro_syntax::page::{Page, Rotation};
use hayro::hayro_syntax::{DecryptionError, LoadPdfError, Pdf};
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{PixmapSettings, RenderCache, RenderSettings};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};

pub(crate) struct Doc {
    pub name: String,
    /// The file as last written. Shared so rendering and text extraction run without holding the registry lock.
    pdf: Arc<Pdf>,
    /// The model `pdf` was read from or written as; another one than `model` while edits wait to be written.
    written: Arc<Model>,
    pub model: Arc<Model>,
    /// Something was taken out for good: the next write leaves nothing of the old file behind.
    rewrite: bool,
    encrypted: bool,
    /// The password the file was opened with and what its protection allowed (kept for saving it protected again).
    password: String,
    perms: Option<encrypt::Perms>,
    /// Bumped when the pages' own drawing changes (or their number).
    generation: u64,
    /// Bumped on every edit.
    edits: u64,
    /// Text runs per page, filled on demand and dropped when the pages change.
    text: HashMap<usize, Arc<Vec<Item>>>,
    /// Layers shown or hidden while looking (not part of the file).
    pub layers: HashMap<u32, bool>,
    /// One-page copies for drawing a page with its signatures, pictures and foreign notes: (page, edits) → file.
    views: Vec<(usize, u64, Option<Arc<Pdf>>)>,
    /// Earlier states, for undo.
    snaps: Vec<(u32, State)>,
    next_snap: u32,
}

/// A document at one moment; the parts are shared with the ones before and after.
#[derive(Clone)]
struct State {
    pdf: Arc<Pdf>,
    written: Arc<Model>,
    model: Arc<Model>,
    rewrite: bool,
}

impl Doc {
    /// The file with every edit in it.
    pub fn fresh(&mut self) -> Result<Arc<Pdf>, String> {
        if !Arc::ptr_eq(&self.written, &self.model) {
            // A signed document is changed by appending, so its signatures keep covering what was signed.
            let bytes = if !self.rewrite && !self.encrypted && sign::has_signatures(&self.written) {
                self.model.write_update(self.pdf.data().as_ref(), &self.written)
            } else {
                self.model.write()
            };
            self.pdf = Arc::new(Pdf::new(bytes).map_err(load_error)?);
            self.written = self.model.clone();
            self.rewrite = false;
        }
        Ok(self.pdf.clone())
    }

    pub fn edits(&self) -> u64 {
        self.edits
    }

    fn state(&self) -> State {
        State { pdf: self.pdf.clone(), written: self.written.clone(), model: self.model.clone(), rewrite: self.rewrite }
    }

    /// How many earlier states are worth keeping: fewer for documents with very many objects.
    fn undo_limit(&self) -> usize {
        (3_000_000 / self.model.objs.len().max(1)).clamp(4, 60)
    }

    fn touched(&mut self, pages_too: bool) {
        self.edits += 1;
        self.views.clear();
        if pages_too {
            self.generation += 1;
            self.text.clear();
        }
    }
}

/// Takes a model changed by the document's own scripts (on opening, on a page): no step to undo.
pub(crate) fn adopt_model(d: &mut Doc, m: Model) {
    d.model = Arc::new(m);
    d.touched(false);
}

/// Edits that leave the pages' own drawing as it is: the page need not be drawn or read again.
const LIGHT: [&str; 22] = [
    "addAnnot", "updateAnnot", "removeAnnot", "setMeta", "setFields", "resetFields", "updateField", "addField", "removeField", "copyField", "importData", "moveField", "tabOrder",
    "setOutline", "setLabels", "attachFile", "removeAttachment", "setView",
    "fieldEvent", "setScripts", "setPageActions", "setFieldAction",
];

/// Edits that take something out of the file for good.
const CLEARING: [&str; 3] = ["redact", "applyRedactions", "sanitize"];

struct Registry {
    next: u32,
    docs: HashMap<u32, Doc>,
}

static REG: LazyLock<Mutex<Registry>> = LazyLock::new(|| Mutex::new(Registry { next: 1, docs: HashMap::new() }));

pub(crate) fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

pub(crate) fn decode_b64(s: &str) -> Result<Vec<u8>, String> {
    // Tolerate a data: URL prefix.
    let s = s.trim();
    let s = s.find(";base64,").map(|i| &s[i + 8..]).unwrap_or(s);
    b64().decode(s).map_err(|e| format!("bad base64: {e}"))
}

pub(crate) fn load_error(e: LoadPdfError) -> String {
    match e {
        LoadPdfError::Decryption(DecryptionError::PasswordProtected) => "password".into(),
        LoadPdfError::Decryption(DecryptionError::UnsupportedAlgorithm) => "unsupported encryption".into(),
        LoadPdfError::Decryption(DecryptionError::InvalidEncryption) => "invalid encryption".into(),
        LoadPdfError::Invalid => "invalid PDF".into(),
    }
}

/// Whether a trailer (at the end, or the first-page trailer of a linearized file) names an encryption dictionary.
fn is_encrypted(data: &[u8]) -> bool {
    let tail = &data[data.len().saturating_sub(65536)..];
    let head = &data[..data.len().min(8192)];
    [tail, head].iter().any(|part| part.windows(8).any(|w| w == b"/Encrypt"))
}

/// Parse a file into the renderer's view and the editable model. Encrypted files come back decrypted.
fn parse(data: Vec<u8>, password: &str) -> Result<(Pdf, Model, bool), String> {
    let data = Arc::new(data);
    if !data.windows(5).take(1024).any(|w| w == b"%PDF-") {
        return Err("invalid PDF".into());
    }
    let encrypted = is_encrypted(&data);
    let pdf = match Pdf::new_with_password(data.clone(), password) {
        // A wrong key can make an encrypted file look malformed.
        Err(LoadPdfError::Invalid) if encrypted => return Err("password".into()),
        // Damaged beyond the reader's own repair: put together from the objects found in it.
        Err(LoadPdfError::Invalid) => crate::raw::recover(&data).and_then(|d| Pdf::new(d).ok()).ok_or_else(|| load_error(LoadPdfError::Invalid))?,
        r => r.map_err(load_error)?,
    };
    let mut model = load::load(&pdf)?;
    annot::normalize(&mut model);
    forms::fix_needed_appearances(&mut model);
    if encrypted {
        let plain = model.write();
        let pdf = Pdf::new(plain).map_err(load_error)?;
        return Ok((pdf, model, true));
    }
    Ok((pdf, model, false))
}

pub(crate) fn load_model(bytes: &[u8]) -> Result<Model, String> {
    parse(bytes.to_vec(), "").map(|(_, m, _)| m)
}

fn rotation(p: &Page<'_>) -> i32 {
    match p.rotation() {
        Rotation::None => 0,
        Rotation::Horizontal => 90,
        Rotation::Flipped => 180,
        Rotation::FlippedHorizontal => 270,
    }
}

pub(crate) fn doc_json(id: u32, d: &Doc) -> Value {
    let pages: Vec<Value> = d
        .pdf
        .pages()
        .iter()
        .map(|p| {
            let (w, h) = p.render_dimensions();
            json!({ "width": text::r2(w as f64), "height": text::r2(h as f64), "rotation": rotation(p) })
        })
        .collect();
    let (maj, min) = load::version_tuple(d.pdf.version());
    json!({
        "id": id,
        "name": d.name,
        "pages": pages,
        "meta": meta::read(&d.model),
        "outline": crate::outline::read(&d.model),
        "labels": crate::outline::labels(&d.model),
        "opening": crate::outline::opening(&d.model),
        "layers": crate::layers::read(&d.model, &d.layers).len(),
        "attachments": crate::attach::read(&d.model).len(),
        "encrypted": d.encrypted,
        "permissions": d.perms.map(|p| p.json()),
        "fields": forms::fields(&d.model).iter().filter(|f| f.kind != "push").count(),
        "signatures": forms::fields(&d.model).iter().filter(|f| f.kind == "signature" && d.model.dict(f.obj).is_some_and(|x| x.contains("V"))).count(),
        "version": format!("{maj}.{min}"),
    })
}

fn id_arg(args: &Value) -> Result<u32, String> {
    args.get("id").and_then(|v| v.as_u64()).map(|v| v as u32).ok_or_else(|| "id missing".into())
}

pub(crate) fn page_arg(args: &Value, pdf: &Pdf) -> Result<usize, String> {
    let p = args.get("page").and_then(|v| v.as_u64()).ok_or("page missing")? as usize;
    if p >= pdf.pages().len() {
        return Err(format!("page {p} out of range"));
    }
    Ok(p)
}

pub(crate) fn with_doc<T>(args: &Value, f: impl FnOnce(u32, &mut Doc) -> Result<T, String>) -> Result<T, String> {
    let id = id_arg(args)?;
    let mut reg = REG.lock().map_err(|_| "registry poisoned")?;
    let d = reg.docs.get_mut(&id).ok_or_else(|| format!("no document {id}"))?;
    f(id, d)
}

/// Render a page to a pixmap (white background), keeping the bitmap within sane bounds.
pub(crate) fn render_pixmap(pdf: &Pdf, page: usize, scale: f64, annots: bool) -> Result<hayro::vello_cpu::Pixmap, String> {
    let p = pdf.pages().get(page).ok_or_else(|| format!("page {page} out of range"))?;
    let (w, h) = p.render_dimensions();
    let mut s = scale.max(0.01);
    s = s.min(12000.0 / w.max(h) as f64);
    let area = w as f64 * h as f64 * s * s;
    if area > 60e6 {
        s *= (60e6 / area).sqrt();
    }
    let mut content = RenderContent::PAGE;
    if annots {
        content |= RenderContent::ANNOTATIONS;
    }
    let settings = crate::substitute::settings(content);
    let cache = RenderCache::new();
    Ok(hayro::render(p, &cache, &settings, &RenderSettings::default(), &PixmapSettings { x_scale: s as f32, y_scale: s as f32, bg_color: WHITE }))
}

/// A copy of the document reduced to one page whose drawing is changed by `f`, for special renders.
pub(crate) fn single_page(m: &Model, page: usize, f: impl FnOnce(&mut Model, u32)) -> Result<Pdf, String> {
    let mut c = m.clone();
    edit::keep(&mut c, &[page])?;
    let p = c.pages[0];
    f(&mut c, p);
    Pdf::new(c.write()).map_err(load_error)
}

/// The annotations that are drawn with the page: signature fields and buttons, pictures put on the page,
/// and the notes of other programs (with the look they were given). The editor draws the rest itself.
fn drawn_with_page(m: &Model, page: usize) -> Vec<u32> {
    let Some(&p) = m.pages.get(page) else { return Vec::new() };
    let on_page: Vec<u32> = m.dict(p).and_then(|d| m.rarray(d.get("Annots"))).map(|a| a.iter().filter_map(|o| o.as_ref_id()).collect()).unwrap_or_default();
    if on_page.is_empty() {
        return on_page;
    }
    let widgets: std::collections::HashSet<u32> = forms::fields(m).into_iter().filter(|f| matches!(f.kind, "signature" | "push")).flat_map(|f| f.widgets).collect();
    on_page.into_iter().filter(|&a| m.dict(a).is_some_and(|d| if d.is_type("Subtype", "Widget") { widgets.contains(&a) && d.contains("AP") } else { annot::drawn(m, a) })).collect()
}

/// The copy of page `page` that is drawn instead of it, when it needs one (see [`drawn_with_page`]; layers switched while looking).
fn view_of(d: &mut Doc, page: usize, annots: bool) -> Result<Option<Arc<Pdf>>, String> {
    let key = page * 2 + usize::from(annots);
    if let Some((_, _, v)) = d.views.iter().find(|v| v.0 == key && v.1 == d.edits) {
        return Ok(v.clone());
    }
    let extra = if annots { Vec::new() } else { drawn_with_page(&d.model, page) };
    // Drawn with its notes and fields while edits of them wait to be written: from a copy of the page.
    let waiting = annots && !Arc::ptr_eq(&d.written, &d.model);
    let view = if extra.is_empty() && d.layers.is_empty() && !waiting {
        None
    } else {
        let layers = d.layers.clone();
        Some(Arc::new(single_page(&d.model, page, |m, p| {
            for w in extra {
                forms::stamp_appearance(m, p, w);
            }
            crate::layers::show(m, &layers);
        })?))
    };
    if d.views.len() >= 12 {
        d.views.remove(0);
    }
    d.views.push((key, d.edits, view.clone()));
    Ok(view)
}

/// The other layers are kept as they are: switched while looking, for every page.
pub(crate) fn switch_layers(d: &mut Doc, layers: HashMap<u32, bool>) {
    d.layers = layers;
    d.views.clear();
}

fn render_png(pdf: &Pdf, page: usize, scale: f64, annots: bool) -> Result<Value, String> {
    let p = pdf.pages().get(page).ok_or_else(|| format!("page {page} out of range"))?;
    let (w, h) = p.render_dimensions();
    // Keep the bitmap within sane bounds.
    let mut s = scale.max(0.01);
    let max_side = 12000.0;
    s = s.min(max_side / w.max(h) as f64);
    let area = w as f64 * h as f64 * s * s;
    if area > 60e6 {
        s *= (60e6 / area).sqrt();
    }
    s = s.max(1.0 / w.min(h) as f64);
    let mut content = RenderContent::PAGE;
    if annots {
        content |= RenderContent::ANNOTATIONS;
    }
    let settings = crate::substitute::settings(content);
    let cache = RenderCache::new();
    let pix = hayro::render(
        p,
        &cache,
        &settings,
        &RenderSettings::default(),
        &PixmapSettings { x_scale: s as f32, y_scale: s as f32, bg_color: WHITE },
    );
    let (pw, ph) = (pix.width(), pix.height());
    let png = pix.into_png().map_err(|e| format!("png: {e}"))?;
    Ok(json!({ "png": b64().encode(png), "width": pw, "height": ph }))
}

/// Text runs of the given pages; extraction happens outside the registry lock.
pub(crate) fn page_items(id: u32, pages: Option<Vec<usize>>) -> Result<Vec<Arc<Vec<Item>>>, String> {
    let (pdf, generation, mut cached) = {
        let reg = REG.lock().map_err(|_| "registry poisoned")?;
        let d = reg.docs.get(&id).ok_or_else(|| format!("no document {id}"))?;
        (d.pdf.clone(), d.generation, d.text.clone())
    };
    let pages = pages.unwrap_or_else(|| (0..pdf.pages().len()).collect());
    let mut fresh = Vec::new();
    let mut out = Vec::with_capacity(pages.len());
    for p in pages {
        let page = pdf.pages().get(p).ok_or_else(|| format!("page {p} out of range"))?;
        let items = match cached.get(&p) {
            Some(i) => i.clone(),
            None => {
                let i = Arc::new(text::items(&text::page_glyphs(page)));
                cached.insert(p, i.clone());
                fresh.push((p, i.clone()));
                i
            }
        };
        out.push(items);
    }
    if !fresh.is_empty() {
        let mut reg = REG.lock().map_err(|_| "registry poisoned")?;
        if let Some(d) = reg.docs.get_mut(&id).filter(|d| d.generation == generation) {
            d.text.extend(fresh);
        }
    }
    Ok(out)
}

pub(crate) fn pdf_of(args: &Value) -> Result<Arc<Pdf>, String> {
    with_doc(args, |_, d| d.fresh())
}

pub(crate) fn write_b64(m: &Model) -> Value {
    json!(b64().encode(m.write()))
}

/// The document becomes the file `bytes` (its own bytes with something appended).
fn adopt(d: &mut Doc, bytes: Vec<u8>) -> Result<(), String> {
    let pdf = Pdf::new(bytes).map_err(load_error)?;
    let mut model = load::load(&pdf)?;
    annot::normalize(&mut model);
    d.pdf = Arc::new(pdf);
    d.model = Arc::new(model);
    d.written = d.model.clone();
    d.touched(true);
    Ok(())
}

pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "pdf.open" => {
            let data = decode_b64(args.get("data").and_then(|v| v.as_str()).ok_or("data missing")?)?;
            let password = args.get("password").and_then(|v| v.as_str()).unwrap_or("");
            let name = args.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let mut perms = if is_encrypted(&data) { encrypt::permissions_of(&data) } else { None };
            let mut data = data;
            let locked = is_encrypted(&data) && crate::pubsec::is_locked(&data);
            if locked {
                // Protected for holders of certificates: `certificate: { p12, password }` opens it.
                let c = args.get("certificate").filter(|c| c.is_object()).ok_or("certificate")?;
                let id = crate::crypto::p12_read(&sign::b64_arg(c, "p12")?, c.get("password").and_then(|v| v.as_str()).unwrap_or(""))?;
                let (plain, p) = crate::pubsec::open(&data, &id)?;
                (data, perms) = (plain, Some(p));
            }
            let (pdf, model, encrypted) = parse(data, password)?;
            let model = Arc::new(model);
            let doc = Doc {
                name,
                pdf: Arc::new(pdf),
                written: model.clone(),
                model,
                rewrite: false,
                encrypted: encrypted || locked,
                password: password.to_string(),
                perms,
                generation: 0,
                edits: 0,
                text: HashMap::new(),
                layers: HashMap::new(),
                views: Vec::new(),
                snaps: Vec::new(),
                next_snap: 1,
            };
            let mut reg = REG.lock().map_err(|_| "registry poisoned")?;
            let id = reg.next;
            reg.next += 1;
            let v = doc_json(id, &doc);
            reg.docs.insert(id, doc);
            Ok(v)
        }
        "pdf.close" => {
            let id = id_arg(args)?;
            REG.lock().map_err(|_| "registry poisoned")?.docs.remove(&id);
            Ok(Value::Null)
        }
        "pdf.info" => with_doc(args, |id, d| Ok(doc_json(id, d))),
        "pdf.render" => {
            let scale = args.get("scale").and_then(|v| v.as_f64()).unwrap_or(1.0);
            let annots = args.get("annots").and_then(|v| v.as_bool()).unwrap_or(true);
            let no_text = args.get("noText").and_then(|v| v.as_bool()).unwrap_or(false);
            // Edits of notes and fields do not touch the page's own drawing: no need to write the file for them.
            let pdf = with_doc(args, |_, d| Ok(d.pdf.clone()))?;
            let page = page_arg(args, &pdf)?;
            // Signature appearances and placed pictures belong to the page picture even when annotations are drawn by the page.
            let special = with_doc(args, |_, d| {
                if no_text {
                    return single_page(&d.model, page, |m, p| {
                        if let Ok(c) = cstream::page_content(m, p) {
                            let mut insts = cstream::parse(&c);
                            let mut k = 0;
                            while k < insts.len() {
                                if insts[k].op == "BT" {
                                    insts.insert(k + 1, cstream::Inst { args: vec![crate::obj::Obj::Int(3)], op: "Tr".into(), raw: None });
                                }
                                k += 1;
                            }
                            cstream::set_page_content(m, p, &cstream::serialize(&insts));
                        }
                    })
                    .map(|p| Some(Arc::new(p)));
                }
                view_of(d, page, annots)
            })?;
            match special {
                Some(one) => render_png(&one, 0, scale, annots),
                None => render_png(&pdf, page, scale, annots),
            }
        }
        "pdf.thumb" => {
            let pdf = with_doc(args, |_, d| Ok(d.pdf.clone()))?;
            let page = page_arg(args, &pdf)?;
            let width = args.get("width").and_then(|v| v.as_f64()).unwrap_or(160.0).max(1.0);
            let (w, _) = pdf.pages()[page].render_dimensions();
            let scale = width / w.max(1.0) as f64;
            match with_doc(args, |_, d| view_of(d, page, true))? {
                Some(one) => render_png(&one, 0, scale, true),
                None => render_png(&pdf, page, scale, true),
            }
        }
        "pdf.text" => {
            let id = id_arg(args)?;
            let page = args.get("page").and_then(|v| v.as_u64()).ok_or("page missing")? as usize;
            let items = page_items(id, Some(vec![page]))?;
            let items: Vec<Value> = items[0].iter().map(|i| i.to_json()).collect();
            Ok(json!({ "items": items }))
        }
        "pdf.search" => {
            let id = id_arg(args)?;
            let q = args.get("query").and_then(|v| v.as_str()).unwrap_or("");
            let mc = args.get("matchCase").and_then(|v| v.as_bool()).unwrap_or(false);
            let ww = args.get("wholeWord").and_then(|v| v.as_bool()).unwrap_or(false);
            let mut out = Vec::new();
            if q.trim().is_empty() {
                return Ok(json!(out));
            }
            let pattern = match args.get("regex").and_then(|v| v.as_bool()) {
                Some(true) => {
                    let q = if ww { format!(r"\b(?:{q})\b") } else { q.to_string() };
                    Some(regex_lite::RegexBuilder::new(&q).case_insensitive(!mc).multi_line(true).build().map_err(|e| format!("pattern: {e}"))?)
                }
                _ => None,
            };
            for (p, items) in page_items(id, None)?.iter().enumerate() {
                let found = match &pattern {
                    Some(re) => text::search_pattern(items, re),
                    None => text::search_page(items, q, mc, ww),
                };
                for (rects, snippet) in found {
                    out.push(json!({ "page": p, "rects": rects, "snippet": snippet }));
                }
            }
            Ok(json!(out))
        }
        "pdf.toText" => {
            let pages: Vec<String> =
                page_items(id_arg(args)?, None)?.iter().map(|i| text::page_string(i).0).collect();
            Ok(json!(pages))
        }
        "pdf.annots" => with_doc(args, |_, d| match args.get("page").and_then(|v| v.as_u64()) {
            Some(p) => Ok(json!(annot::read(&d.model, p as usize))),
            None => Ok(json!((0..d.model.pages.len()).flat_map(|p| annot::read(&d.model, p)).collect::<Vec<_>>())),
        }),
        "pdf.edit" => with_doc(args, |id, d| {
            let ops = args.get("ops").and_then(|v| v.as_array()).ok_or("ops missing")?;
            let mut m = (*d.model).clone();
            let (mut heavy, mut clears) = (false, false);
            for (i, op) in ops.iter().enumerate() {
                if let Some(job) = op.get("job").and_then(|v| v.as_u64()) {
                    m = crate::access::job_take(job, id, d.edits)?;
                }
                edit::apply(&mut m, op, &load_model).map_err(|e| format!("op {i}: {e}"))?;
                let kind = op.get("op").or_else(|| op.get("type")).and_then(|k| k.as_str()).unwrap_or("");
                heavy |= !LIGHT.contains(&kind);
                clears |= CLEARING.contains(&kind);
            }
            let notes = std::mem::take(&mut m.notes);
            let before = d.state();
            d.model = Arc::new(m);
            d.rewrite |= clears;
            if heavy {
                // The pages are read from the file: it is written now, and an edit that breaks it is refused.
                if let Err(e) = d.fresh() {
                    (d.pdf, d.written, d.model, d.rewrite) = (before.pdf, before.written, before.model, before.rewrite);
                    return Err(e);
                }
            }
            d.touched(heavy);
            let mut v = doc_json(id, d);
            if !notes.is_empty() {
                v["notes"] = json!(notes);
            }
            Ok(v)
        }),
        // Undo: the state now gets a number; `pdf.restore` goes back to it.
        "pdf.snapshot" => with_doc(args, |_, d| {
            let n = d.next_snap;
            d.next_snap += 1;
            let s = d.state();
            d.snaps.push((n, s));
            let limit = d.undo_limit();
            // Undo and redo steps together.
            while d.snaps.len() > limit * 2 {
                d.snaps.remove(0);
            }
            Ok(json!({ "snapshot": n, "limit": limit }))
        }),
        "pdf.restore" => with_doc(args, |id, d| {
            let n = args.get("snapshot").and_then(|v| v.as_u64()).ok_or("snapshot missing")? as u32;
            let s = d.snaps.iter().find(|s| s.0 == n).ok_or("that state is no longer kept")?.1.clone();
            let same_pages = Arc::ptr_eq(&s.pdf, &d.pdf);
            (d.pdf, d.written, d.model, d.rewrite) = (s.pdf, s.written, s.model, s.rewrite);
            d.touched(!same_pages);
            let mut v = doc_json(id, d);
            v["samePages"] = json!(same_pages);
            Ok(v)
        }),
        // Another file in place of this one's content: what was kept for undo stays.
        "pdf.replace" => {
            let data = decode_b64(args.get("data").and_then(|v| v.as_str()).ok_or("data missing")?)?;
            let (pdf, model, _) = parse(data, "")?;
            let (pdf, model) = (Arc::new(pdf), Arc::new(model));
            with_doc(args, |id, d| {
                (d.pdf, d.written, d.model, d.rewrite) = (pdf.clone(), model.clone(), model.clone(), false);
                d.touched(true);
                Ok(doc_json(id, d))
            })
        }
        "pdf.snapshotDrop" => with_doc(args, |_, d| {
            let gone: Vec<u64> = args.get("snapshots").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_u64()).collect()).unwrap_or_default();
            d.snaps.retain(|s| !gone.contains(&(s.0 as u64)));
            Ok(Value::Null)
        }),
        "pdf.bytes" => with_doc(args, |_, d| Ok(json!(b64().encode(d.fresh()?.data().as_ref())))),
        // The protection the file was opened with (the password typed and the permissions), so the
        // editor can keep it when the file is saved again.
        "pdf.protection" => with_doc(args, |_, d| {
            Ok(match d.perms.filter(|_| d.encrypted) {
                Some(p) => json!({ "password": d.password, "permissions": p.json() }),
                None => Value::Null,
            })
        }),
        "pdf.extract" => with_doc(args, |_, d| {
            let pages: Vec<usize> = args
                .get("pages")
                .and_then(|v| v.as_array())
                .ok_or("pages missing")?
                .iter()
                .filter_map(|p| p.as_u64().map(|p| p as usize))
                .collect();
            let mut m = (*d.model).clone();
            edit::keep(&mut m, &pages)?;
            crate::outline::prune(&mut m);
            Ok(write_b64(&m))
        }),
        "pdf.split" => with_doc(args, |_, d| {
            let ranges = args.get("ranges").and_then(|v| v.as_array()).ok_or("ranges missing")?;
            let n = d.model.pages.len();
            let mut out = Vec::new();
            for r in ranges {
                let a: Vec<usize> = r.as_array().map(|a| a.iter().filter_map(|x| x.as_u64()).map(|x| x as usize).collect()).unwrap_or_default();
                let (from, to) = match a.as_slice() {
                    [f] => (*f, *f),
                    [f, t, ..] => (*f, *t),
                    _ => return Err("ranges: [from, to] expected".into()),
                };
                if from > to || to >= n {
                    return Err(format!("range [{from}, {to}] out of bounds"));
                }
                let mut m = (*d.model).clone();
                edit::keep(&mut m, &(from..=to).collect::<Vec<_>>())?;
                crate::outline::prune(&mut m);
                out.push(write_b64(&m));
            }
            Ok(json!(out))
        }),
        "pdf.merge" => {
            let files = args.get("files").and_then(|v| v.as_array()).ok_or("files missing")?;
            let mut it = files.iter().enumerate();
            let first = it.next().ok_or("files is empty")?.1;
            // A bookmark for every file, when names are given for them.
            let titles: Vec<&str> = args.get("titles").and_then(|t| t.as_array()).map(|a| a.iter().map(|t| t.as_str().unwrap_or("")).collect()).unwrap_or_default();
            let mut m = load_model(&decode_b64(first.as_str().ok_or("files[] must be base64")?)?)?;
            if let Some(t) = titles.first().filter(|t| !t.is_empty()) {
                let kids = crate::outline::read(&m);
                crate::outline::set(&mut m, &json!({ "items": [{ "title": t, "page": 0, "children": kids }] }))?;
            }
            for (i, f) in it {
                let src = load_model(&decode_b64(f.as_str().ok_or("files[] must be base64")?)?)?;
                let all: Vec<usize> = (0..src.pages.len()).collect();
                let at = m.pages.len();
                edit::import(&mut m, &src, &all, at)?;
                crate::outline::append(&mut m, &src, &all, at, titles.get(i).copied())?;
            }
            Ok(write_b64(&m))
        }
        "pdf.fromImages" => {
            let pages = args.get("pages").and_then(|v| v.as_array()).ok_or("pages missing")?;
            Ok(write_b64(&images::from_images(pages)?))
        }
        "pdf.compose" => Ok(write_b64(&crate::compose::compose(args)?)),
        "pdf.outline" => with_doc(args, |_, d| Ok(json!(crate::outline::read(&d.model)))),
        "pdf.fields" => with_doc(args, |_, d| Ok(json!(forms::read(&d.model)))),
        "pdf.images" => with_doc(args, |_, d| {
            let p = args.get("page").and_then(|v| v.as_u64()).ok_or("page missing")? as usize;
            Ok(json!(cstream::images(&d.model, p)?))
        }),
        "pdf.fontAdd" => {
            let data = decode_b64(args.get("data").and_then(|v| v.as_str()).ok_or("data missing")?)?;
            let needed = args.get("text").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
            Ok(json!({ "faces": crate::fonts::register(data, needed)? }))
        }
        "pdf.fontStatus" => {
            let text = args.get("text").and_then(|v| v.as_str()).unwrap_or("가");
            Ok(json!({ "available": crate::fonts::available(text) }))
        }
        "pdf.fontCover" => {
            let faces: Vec<&str> = args.get("faces").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
            Ok(json!({ "missing": crate::fonts::uncovered(&faces, args.get("text").and_then(|v| v.as_str()).unwrap_or("")) }))
        }
        "pdf.certCreate" => sign::cert_create(args),
        "pdf.certInfo" => sign::cert_info(args),
        "pdf.keyStores" => sign::key_stores(args),
        "pdf.signatures" => {
            let trusted: Vec<Vec<u8>> = args.get("trusted").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).filter_map(|s| decode_b64(s).ok()).collect()).unwrap_or_default();
            with_doc(args, |_, d| {
                let pdf = d.fresh()?;
                Ok(json!(sign::verify(&d.model, pdf.data().as_ref(), &trusted, args)))
            })
        }
        // Keeps the certificates and answers the checks rest on in the file (long-term validation).
        "pdf.ltvAdd" => {
            let trusted: Vec<Vec<u8>> = args.get("trusted").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).filter_map(|s| decode_b64(s).ok()).collect()).unwrap_or_default();
            with_doc(args, |id, d| {
                let pdf = d.fresh()?;
                let added = sign::add_validation_data(&d.model, pdf.data().as_ref(), &trusted, args);
                let n = added.as_ref().map_or(0, |a| a.1);
                if let Some((bytes, _)) = added {
                    adopt(d, bytes)?;
                }
                Ok(json!({ "added": n, "doc": doc_json(id, d) }))
            })
        }
        "pdf.revocationAdd" => crate::revoke::add(args),
        "pdf.revocationClear" => Ok(crate::revoke::clear()),
        "pdf.ocspReply" => crate::revoke::ocsp_reply(args),
        "pdf.crlCreate" => crate::revoke::crl_create(args),
        "pdf.certFile" => sign::cert_file(args),
        "pdf.archiveCheck" => with_doc(args, |_, d| {
            // As the document is, or (converted) as Save as PDF/A would write it.
            let mut m = (*d.model).clone();
            if args.get("converted").and_then(|v| v.as_bool()).unwrap_or(false) {
                archive(&mut m, &d.name, args.get("level").and_then(|v| v.as_str()).unwrap_or("2b"), args)?;
            }
            // A print file has rules of its own.
            Ok(json!(match args.get("level").and_then(|v| v.as_str()).and_then(crate::pdfx::Level::of) {
                Some(l) => crate::pdfx::check(&m, l),
                None => crate::pdfa::check(&m),
            }))
        }),
        "pdf.timestampReply" => sign::timestamp_reply(args),
        "pdf.sign" => with_doc(args, |id, d| {
            let pdf = d.fresh()?;
            match sign::sign(&d.model, pdf.data().as_ref(), args)? {
                sign::Signed::File(bytes) => adopt(d, bytes)?,
                sign::Signed::Ask(request) => return Ok(json!({ "timestampRequest": b64().encode(request) })),
            }
            Ok(doc_json(id, d))
        }),
        "pdf.save" => with_doc(args, |_, d| save(d, args)),
        "pdf.ocr" => {
            let id = id_arg(args)?;
            let (pdf, has_text) = {
                let pdf = pdf_of(args)?;
                let page = page_arg(args, &pdf)?;
                let items = page_items(id, Some(vec![page]))?;
                (pdf, items[0].iter().any(|i| i.chars.iter().any(|c| c.c.is_alphanumeric())))
            };
            let page = page_arg(args, &pdf)?;
            if has_text && !args.get("force").and_then(|v| v.as_bool()).unwrap_or(false) {
                return Ok(json!({ "skipped": true, "words": [] }));
            }
            let dpi = args.get("dpi").and_then(|v| v.as_f64()).unwrap_or(300.0).clamp(100.0, 600.0);
            let s = dpi / 72.0;
            let pix = render_pixmap(&pdf, page, s, false)?;
            let (pw, ph) = (pix.width() as usize, pix.height() as usize);
            let (w, _) = pdf.pages()[page].render_dimensions();
            let k = w as f64 / pw as f64;
            let gray = ocr::gray_from_rgba(pw, ph, pix.data_as_u8_slice());
            let lang = ocr::Lang::parse(args.get("lang").and_then(|v| v.as_str()).unwrap_or("auto"));
            let mut words = Vec::new();
            for line in ocr::recognize_lang(&gray, lang) {
                for wd in &line.words {
                    words.push(json!({
                        "text": wd.text, "x": text::r2(wd.x * k), "y": text::r2(wd.y * k), "w": text::r2(wd.w * k), "h": text::r2(wd.h * k),
                        "baseline": text::r2(line.baseline * k), "size": text::r2(line.size * k), "sure": text::r2(wd.sure),
                    }));
                }
            }
            let _ = ph;
            Ok(json!({ "skipped": false, "words": words }))
        }
        "pdf.inkText" => Ok(ink_text(args)),
        "pdf.compare" => {
            let id = id_arg(args)?;
            let other = decode_b64(args.get("data").and_then(|v| v.as_str()).ok_or("data missing")?)?;
            let password = args.get("password").and_then(|v| v.as_str()).unwrap_or("");
            let theirs = Pdf::new_with_password(other, password).map_err(load_error)?;
            let mine = page_items(id, None)?;
            let their_items: Vec<Arc<Vec<Item>>> = theirs.pages().iter().map(|p| Arc::new(text::items(&text::page_glyphs(p)))).collect();
            let mut out = compare::compare(&compare::words(&mine), &compare::words(&their_items));
            out["pages"] = json!(mine.len());
            out["otherPages"] = json!(their_items.len());
            Ok(out)
        }
        "pdf.compareLook" => {
            let mine = pdf_of(args)?;
            let theirs = pdf_of(&json!({ "id": args.get("other").cloned().unwrap_or(Value::Null) }))?;
            let page = args.get("page").and_then(|v| v.as_u64()).ok_or("page missing")? as usize;
            let scale = args.get("scale").and_then(|v| v.as_f64()).unwrap_or(1.5).clamp(0.5, 4.0);
            let tolerance = args.get("tolerance").and_then(|v| v.as_f64()).unwrap_or(40.0).clamp(0.0, 255.0) as u8;
            compare::look(&render_pixmap(&mine, page, scale, true)?, &render_pixmap(&theirs, page, scale, true)?, mine.pages()[page].render_dimensions(), theirs.pages()[page].render_dimensions(), tolerance)
        }
        "pdf.tables" => {
            let id = id_arg(args)?;
            let pages = page_items(id, None)?;
            Ok(json!(pages.iter().enumerate().map(|(p, items)| json!({ "page": p, "rows": compare::table(items) })).collect::<Vec<_>>()))
        }
        _ => crate::more::call(method, args),
    }
}

/// The document as a file for an archive (PDF/A, PDF/UA) or for print (PDF/X: "x1a", "x3", "x4").
fn archive(m: &mut Model, file: &str, level: &str, args: &Value) -> Result<(), String> {
    let Some(x) = crate::pdfx::Level::of(level) else { return optimize::archival(m, level) };
    let title = file.rsplit(['/', '\\']).next().unwrap_or("");
    let title = title.rsplit_once('.').map_or(title, |t| t.0);
    let dpi = args.get("dpi").and_then(|v| v.as_f64()).unwrap_or(300.0).clamp(72.0, 600.0);
    let press = match args.get("press").and_then(|v| v.as_str()) {
        Some(p) => Some(Arc::new(crate::pdfx::Press::of(&b64().decode(p).map_err(|e| format!("press: {e}"))?)?)),
        None => None,
    };
    crate::pdfx::with_press(press, || crate::pdfx::convert(m, x, title, sign::now(args), dpi))
}

/// Pen strokes as text: `{ strokes: [[[x, y], …]], lang? }` → the lines written, each with its strokes.
fn ink_text(args: &Value) -> Value {
    let point = |p: &Value| Some((p.get(0)?.as_f64()? as f32, p.get(1)?.as_f64()? as f32));
    let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
    let strokes: Vec<readcore::ink::Stroke> = list(&args["strokes"]).iter().map(|s| list(s).iter().filter_map(point).collect()).collect();
    let lang = ocr::Lang::parse(args.get("lang").and_then(|v| v.as_str()).unwrap_or("auto"));
    let lines = readcore::ink::read(&strokes, lang.only());
    json!({ "lines": lines.iter().map(|l| json!({ "text": l.text, "sure": text::r2(l.sure as f64), "strokes": l.strokes })).collect::<Vec<_>>() })
}

/// `pdf.save { id, protect?, compact?, pdfa?, press?, seed? }` (`press`: the printing house's color profile): the file to write to disk. Without options it is
/// the document as it is (`pdf.bytes`).
fn save(d: &mut Doc, args: &Value) -> Result<Value, String> {
    let protect = args.get("protect").filter(|p| p.is_object());
    let compact = args.get("compact").and_then(|v| v.as_bool()).unwrap_or(false);
    // `true` (2b) or a level: "2b", "2u", "2a", "3b", "3u", "3a"; "ua" for accessible files.
    let level = args.get("pdfa").and_then(|v| v.as_str()).unwrap_or("2b");
    let pdfa = args.get("pdfa").is_some_and(|v| v.as_bool() == Some(true) || v.is_string());
    if protect.is_none() && !compact && !pdfa {
        return Ok(json!(b64().encode(d.fresh()?.data().as_ref())));
    }
    if protect.is_some() && pdfa {
        return Err("a file for an archive or for print cannot be password protected".into());
    }
    let mut m = (*d.model).clone();
    if pdfa {
        archive(&mut m, &d.name, level, args)?;
    }
    let enc = match protect {
        // For holders of certificates: `{ recipients: [{ certificates: [..], permissions }] }`.
        Some(p) if p.get("recipients").is_some() => {
            let mut groups = Vec::new();
            for g in p["recipients"].as_array().ok_or("protect.recipients must be an array")? {
                let certs = g["certificates"].as_array().into_iter().flatten().map(|c| decode_b64(c.as_str().unwrap_or(""))).collect::<Result<Vec<_>, _>>()?;
                groups.push((certs, encrypt::Perms::from_json(g.get("permissions"))));
            }
            let mut seed = args.get("seed").and_then(|v| v.as_str()).map(decode_b64).transpose()?.unwrap_or_default();
            seed.extend_from_slice(&sign::now(args).to_le_bytes());
            m.version = m.version.max((2, 0));
            Some(crate::pubsec::protect(&groups, m.doc_id(), &seed)?)
        }
        Some(p) => {
            let keep = p.get("keep").and_then(|v| v.as_bool()).unwrap_or(false);
            let s = |k: &str| p.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let (user, owner, perms) = if keep {
                (d.password.clone(), String::new(), d.perms.unwrap_or(encrypt::Perms::from_p(-1)))
            } else {
                (s("userPassword"), s("ownerPassword"), encrypt::Perms::from_json(p.get("permissions")))
            };
            if user.is_empty() && owner.is_empty() && !keep {
                return Err("a password is needed".into());
            }
            let seed = args.get("seed").and_then(|v| v.as_str()).map(decode_b64).transpose()?.unwrap_or_default();
            let mut seed = seed;
            seed.extend_from_slice(&sign::now(args).to_le_bytes());
            let aes256 = p.get("method").and_then(|v| v.as_str()).unwrap_or("aes256") != "aes128";
            Some(encrypt::Encryptor::new(&user, &owner, perms, aes256, m.doc_id(), &seed))
        }
        None => None,
    };
    Ok(json!(b64().encode(m.write_with(enc.as_ref(), compact && enc.is_none() && m.exact.is_none_or(|v| v > (1, 4))))))
}
