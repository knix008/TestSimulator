//! JSON entry point: `call(method, args)`. See API.md.

use crate::obj::Model;
use crate::text::{self, Item};
use crate::{annot, edit, images, load, meta};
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

pub fn call(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "pdf.open" => {
            let data = decode_b64(args.get("data").and_then(|v| v.as_str()).ok_or("data missing")?)?;
            let password = args.get("password").and_then(|v| v.as_str()).unwrap_or("");
            let name = args.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let (pdf, model, encrypted) = parse(data, password)?;
            let doc = Doc { name, pdf: Arc::new(pdf), model, encrypted, generation: 0, text: HashMap::new() };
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
            render_png(&pdf, page, scale, annots)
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
            let pdf = Pdf::new(m.write()).map_err(load_error)?;
            d.pdf = Arc::new(pdf);
            d.model = m;
            d.generation += 1;
            d.text.clear();
            Ok(doc_json(id, d))
        }),
        "pdf.bytes" => with_doc(args, |_, d| Ok(json!(b64().encode(d.pdf.data().as_ref())))),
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
        "pdf.outline" => with_doc(args, |_, d| Ok(json!(meta::outline(&d.model)))),
        _ => Err(format!("unknown method: {method}")),
    }
}
