//! JSON entry point: `call(method, args)`. See API.md.

use crate::obj::Model;
use crate::text::{self, Item};
use crate::{annot, compare, cstream, edit, encrypt, forms, images, load, meta, ocr, optimize, sign};
use base64::Engine as _;
use hayro::hayro_interpret::{InterpreterSettings, RenderContent};
use hayro::hayro_syntax::page::{Page, Rotation};
use hayro::hayro_syntax::{DecryptionError, LoadPdfError, Pdf};
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{PixmapSettings, RenderCache, RenderSettings};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};

struct Doc {
    name: String,
    /// Shared so rendering and text extraction run without holding the registry lock.
    pdf: Arc<Pdf>,
    model: Model,
    encrypted: bool,
    /// The password the file was opened with and what its protection allowed (kept for saving it protected again).
    password: String,
    perms: Option<encrypt::Perms>,
    /// Bumped on every edit.
    generation: u64,
    /// Text runs per page, filled on demand and dropped on every edit.
    text: HashMap<usize, Arc<Vec<Item>>>,
}

struct Registry {
    next: u32,
    docs: HashMap<u32, Doc>,
}

static REG: LazyLock<Mutex<Registry>> = LazyLock::new(|| Mutex::new(Registry { next: 1, docs: HashMap::new() }));

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

fn decode_b64(s: &str) -> Result<Vec<u8>, String> {
    // Tolerate a data: URL prefix.
    let s = s.trim();
    let s = s.find(";base64,").map(|i| &s[i + 8..]).unwrap_or(s);
    b64().decode(s).map_err(|e| format!("bad base64: {e}"))
}

fn load_error(e: LoadPdfError) -> String {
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
    if !data.windows(5).take(1024).any(|w| w == b"%PDF-") {
        return Err("invalid PDF".into());
    }
    let encrypted = is_encrypted(&data);
    let pdf = Pdf::new_with_password(data, password).map_err(|e| match e {
        // A wrong key can make an encrypted file look malformed.
        LoadPdfError::Invalid if encrypted => "password".to_string(),
        e => load_error(e),
    })?;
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

fn load_model(bytes: &[u8]) -> Result<Model, String> {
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

fn doc_json(id: u32, d: &Doc) -> Value {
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
        "outline": meta::outline(&d.model),
        "encrypted": d.encrypted,
        "permissions": d.perms.map(|p| json!({ "print": p.print, "copy": p.copy, "edit": p.edit, "annotate": p.annotate })),
        "fields": forms::fields(&d.model).iter().filter(|f| f.kind != "push").count(),
        "signatures": forms::fields(&d.model).iter().filter(|f| f.kind == "signature" && d.model.dict(f.obj).is_some_and(|x| x.contains("V"))).count(),
        "version": format!("{maj}.{min}"),
    })
}

fn id_arg(args: &Value) -> Result<u32, String> {
    args.get("id").and_then(|v| v.as_u64()).map(|v| v as u32).ok_or_else(|| "id missing".into())
}

fn page_arg(args: &Value, pdf: &Pdf) -> Result<usize, String> {
    let p = args.get("page").and_then(|v| v.as_u64()).ok_or("page missing")? as usize;
    if p >= pdf.pages().len() {
        return Err(format!("page {p} out of range"));
    }
    Ok(p)
}

fn with_doc<T>(args: &Value, f: impl FnOnce(u32, &mut Doc) -> Result<T, String>) -> Result<T, String> {
    let id = id_arg(args)?;
    let mut reg = REG.lock().map_err(|_| "registry poisoned")?;
    let d = reg.docs.get_mut(&id).ok_or_else(|| format!("no document {id}"))?;
    f(id, d)
}

/// Render a page to a pixmap (white background), keeping the bitmap within sane bounds.
fn render_pixmap(pdf: &Pdf, page: usize, scale: f64, annots: bool) -> Result<hayro::vello_cpu::Pixmap, String> {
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
    let settings = InterpreterSettings { render_content: content, ..Default::default() };
    let cache = RenderCache::new();
    Ok(hayro::render(p, &cache, &settings, &RenderSettings::default(), &PixmapSettings { x_scale: s as f32, y_scale: s as f32, bg_color: WHITE }))
}

/// A copy of the document reduced to one page whose drawing is changed by `f`, for special renders.
fn single_page(m: &Model, page: usize, f: impl FnOnce(&mut Model, u32)) -> Result<Pdf, String> {
    let mut c = m.clone();
    edit::keep(&mut c, &[page])?;
    let p = c.pages[0];
    f(&mut c, p);
    Pdf::new(c.write()).map_err(load_error)
}

/// The page with its signature fields drawn (other annotations are drawn by the page itself).
fn signed_widgets(m: &Model, page: usize) -> Vec<u32> {
    let Some(&p) = m.pages.get(page) else { return Vec::new() };
    let on_page: Vec<u32> = m.dict(p).and_then(|d| m.rarray(d.get("Annots"))).map(|a| a.iter().filter_map(|o| o.as_ref_id()).collect()).unwrap_or_default();
    forms::fields(m)
        .into_iter()
        .filter(|f| f.kind == "signature")
        .flat_map(|f| f.widgets)
        .filter(|w| on_page.contains(w) && m.dict(*w).is_some_and(|d| d.contains("AP")))
        // Pictures put on the page (a drawn signature, initials) are part of the page's look too.
        .chain(on_page.iter().copied().filter(|&a| m.dict(a).is_some_and(|d| d.name("Subtype") == Some(b"Stamp".as_slice()) && d.name("Name") == Some(b"Picture".as_slice()))))
        .collect()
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
    let settings = InterpreterSettings { render_content: content, ..Default::default() };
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
fn page_items(id: u32, pages: Option<Vec<usize>>) -> Result<Vec<Arc<Vec<Item>>>, String> {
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

fn pdf_of(args: &Value) -> Result<Arc<Pdf>, String> {
    with_doc(args, |_, d| Ok(d.pdf.clone()))
}

fn write_b64(m: &Model) -> Value {
    json!(b64().encode(m.write()))
}

/// The document becomes the file `bytes` (its own bytes with something appended).
fn adopt(d: &mut Doc, bytes: Vec<u8>) -> Result<(), String> {
    let pdf = Pdf::new(bytes).map_err(load_error)?;
    let mut model = load::load(&pdf)?;
    annot::normalize(&mut model);
    d.pdf = Arc::new(pdf);
    d.model = model;
    d.generation += 1;
    d.text.clear();
    Ok(())
}

pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "pdf.open" => {
            let data = decode_b64(args.get("data").and_then(|v| v.as_str()).ok_or("data missing")?)?;
            let password = args.get("password").and_then(|v| v.as_str()).unwrap_or("");
            let name = args.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let perms = if is_encrypted(&data) { encrypt::permissions_of(&data) } else { None };
            let (pdf, model, encrypted) = parse(data, password)?;
            let doc = Doc {
                name,
                pdf: Arc::new(pdf),
                model,
                encrypted,
                password: password.to_string(),
                perms,
                generation: 0,
                text: HashMap::new(),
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
            let pdf = pdf_of(args)?;
            let page = page_arg(args, &pdf)?;
            let scale = args.get("scale").and_then(|v| v.as_f64()).unwrap_or(1.0);
            let annots = args.get("annots").and_then(|v| v.as_bool()).unwrap_or(true);
            let no_text = args.get("noText").and_then(|v| v.as_bool()).unwrap_or(false);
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
                    .map(Some);
                }
                let sigs = if annots { Vec::new() } else { signed_widgets(&d.model, page) };
                if sigs.is_empty() {
                    return Ok(None);
                }
                single_page(&d.model, page, |m, p| {
                    for w in sigs {
                        forms::stamp_appearance(m, p, w);
                    }
                })
                .map(Some)
            })?;
            match special {
                Some(one) => render_png(&one, 0, scale, annots),
                None => render_png(&pdf, page, scale, annots),
            }
        }
        "pdf.thumb" => {
            let pdf = pdf_of(args)?;
            let page = page_arg(args, &pdf)?;
            let width = args.get("width").and_then(|v| v.as_f64()).unwrap_or(160.0).max(1.0);
            let (w, _) = pdf.pages()[page].render_dimensions();
            render_png(&pdf, page, width / w.max(1.0) as f64, true)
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
            for (p, items) in page_items(id, None)?.iter().enumerate() {
                for (rects, snippet) in text::search_page(items, q, mc, ww) {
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
            let mut m = d.model.clone();
            for (i, op) in ops.iter().enumerate() {
                edit::apply(&mut m, op, &load_model).map_err(|e| format!("op {i}: {e}"))?;
            }
            // A signed document is changed by appending, so its signatures keep covering what was signed.
            let bytes = if sign::has_signatures(&d.model) && !d.encrypted {
                m.write_update(d.pdf.data().as_ref(), &d.model)
            } else {
                m.write()
            };
            let pdf = Pdf::new(bytes).map_err(load_error)?;
            d.pdf = Arc::new(pdf);
            d.model = m;
            d.generation += 1;
            d.text.clear();
            Ok(doc_json(id, d))
        }),
        "pdf.bytes" => with_doc(args, |_, d| Ok(json!(b64().encode(d.pdf.data().as_ref())))),
        // The protection the file was opened with (the password typed and the permissions), so the
        // editor can keep it when the file is saved again.
        "pdf.protection" => with_doc(args, |_, d| {
            Ok(match d.perms.filter(|_| d.encrypted) {
                Some(p) => json!({ "password": d.password, "permissions": { "print": p.print, "copy": p.copy, "edit": p.edit, "annotate": p.annotate } }),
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
            let mut m = d.model.clone();
            edit::keep(&mut m, &pages)?;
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
                let mut m = d.model.clone();
                edit::keep(&mut m, &(from..=to).collect::<Vec<_>>())?;
                out.push(write_b64(&m));
            }
            Ok(json!(out))
        }),
        "pdf.merge" => {
            let files = args.get("files").and_then(|v| v.as_array()).ok_or("files missing")?;
            let mut it = files.iter();
            let first = it.next().ok_or("files is empty")?;
            let mut m = load_model(&decode_b64(first.as_str().ok_or("files[] must be base64")?)?)?;
            for f in it {
                let src = load_model(&decode_b64(f.as_str().ok_or("files[] must be base64")?)?)?;
                let all: Vec<usize> = (0..src.pages.len()).collect();
                let at = m.pages.len();
                edit::import(&mut m, &src, &all, at)?;
            }
            Ok(write_b64(&m))
        }
        "pdf.fromImages" => {
            let pages = args.get("pages").and_then(|v| v.as_array()).ok_or("pages missing")?;
            Ok(write_b64(&images::from_images(pages)?))
        }
        "pdf.compose" => Ok(write_b64(&crate::compose::compose(args)?)),
        "pdf.outline" => with_doc(args, |_, d| Ok(json!(meta::outline(&d.model)))),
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
        "pdf.signatures" => {
            let trusted: Vec<Vec<u8>> = args.get("trusted").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).filter_map(|s| decode_b64(s).ok()).collect()).unwrap_or_default();
            with_doc(args, |_, d| Ok(json!(sign::verify(&d.model, d.pdf.data().as_ref(), &trusted, args))))
        }
        // Keeps the certificates and answers the checks rest on in the file (long-term validation).
        "pdf.ltvAdd" => {
            let trusted: Vec<Vec<u8>> = args.get("trusted").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).filter_map(|s| decode_b64(s).ok()).collect()).unwrap_or_default();
            with_doc(args, |id, d| {
                let added = sign::add_validation_data(&d.model, d.pdf.data().as_ref(), &trusted, args);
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
            let mut m = d.model.clone();
            if args.get("converted").and_then(|v| v.as_bool()).unwrap_or(false) {
                optimize::archival(&mut m);
            }
            Ok(json!(crate::pdfa::check(&m)))
        }),
        "pdf.timestampReply" => sign::timestamp_reply(args),
        "pdf.sign" => with_doc(args, |id, d| {
            match sign::sign(&d.model, d.pdf.data().as_ref(), args)? {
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
            for line in ocr::recognize_lang(&gray, lang)? {
                for wd in &line.words {
                    words.push(json!({
                        "text": wd.text, "x": text::r2(wd.x * k), "y": text::r2(wd.y * k), "w": text::r2(wd.w * k), "h": text::r2(wd.h * k),
                        "baseline": text::r2(line.baseline * k), "size": text::r2(line.size * k),
                    }));
                }
            }
            let _ = ph;
            Ok(json!({ "skipped": false, "words": words }))
        }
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
        "pdf.tables" => {
            let id = id_arg(args)?;
            let pages = page_items(id, None)?;
            Ok(json!(pages.iter().enumerate().map(|(p, items)| json!({ "page": p, "rows": compare::table(items) })).collect::<Vec<_>>()))
        }
        _ => Err(format!("unknown method: {method}")),
    }
}

/// `pdf.save { id, protect?, compact?, pdfa?, seed? }`: the file to write to disk. Without options it is
/// the document as it is (`pdf.bytes`).
fn save(d: &Doc, args: &Value) -> Result<Value, String> {
    let protect = args.get("protect").filter(|p| p.is_object());
    let compact = args.get("compact").and_then(|v| v.as_bool()).unwrap_or(false);
    let pdfa = args.get("pdfa").and_then(|v| v.as_bool()).unwrap_or(false);
    if protect.is_none() && !compact && !pdfa {
        return Ok(json!(b64().encode(d.pdf.data().as_ref())));
    }
    if protect.is_some() && pdfa {
        return Err("an archival file cannot be password protected".into());
    }
    let mut m = d.model.clone();
    if pdfa {
        optimize::archival(&mut m);
    }
    let enc = match protect {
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
    Ok(json!(b64().encode(m.write_with(enc.as_ref(), compact && enc.is_none()))))
}
