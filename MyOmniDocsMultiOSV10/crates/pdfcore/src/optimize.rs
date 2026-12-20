//! Making files smaller (pictures re-encoded and scaled down, streams compressed, duplicates merged,
//! clutter removed) and the archival (PDF/A-style) save.

use crate::cstream::inflate;
use crate::obj::{deflate, name, Dict, Model, Obj, Stream};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::Arc;

fn image_pixels(s: &Stream) -> Option<(usize, usize, usize, Vec<u8>)> {
    let d = &s.dict;
    if !d.is_type("Subtype", "Image") || d.contains("ImageMask") || d.contains("Decode") || d.contains("DecodeParms") || d.contains("Mask") {
        return None;
    }
    let bpc = d.get("BitsPerComponent").and_then(|o| o.as_f64()).unwrap_or(0.0) as u32;
    let comps = match d.get("ColorSpace") {
        Some(Obj::Name(n)) if n == b"DeviceRGB" => 3,
        Some(Obj::Name(n)) if n == b"DeviceGray" => 1,
        _ => return None,
    };
    let w = d.get("Width").and_then(|o| o.as_f64())? as usize;
    let h = d.get("Height").and_then(|o| o.as_f64())? as usize;
    if bpc != 8 || w == 0 || h == 0 {
        return None;
    }
    let data = match d.get("Filter") {
        None => s.data.to_vec(),
        Some(Obj::Name(f)) if f == b"FlateDecode" => inflate(&s.data)?,
        _ => return None,
    };
    (data.len() >= w * h * comps).then_some((w, h, comps, data))
}

/// Box-filter down so the longer side is at most `max_side`.
fn shrink(w: usize, h: usize, c: usize, px: &[u8], max_side: usize) -> (usize, usize, Vec<u8>) {
    let longer = w.max(h);
    if max_side == 0 || longer <= max_side {
        return (w, h, px[..w * h * c].to_vec());
    }
    let f = longer as f64 / max_side as f64;
    let (nw, nh) = (((w as f64 / f).round() as usize).max(1), ((h as f64 / f).round() as usize).max(1));
    let mut out = vec![0u8; nw * nh * c];
    for y in 0..nh {
        let (y0, y1) = ((y as f64 * f) as usize, (((y + 1) as f64 * f) as usize).min(h).max((y as f64 * f) as usize + 1));
        for x in 0..nw {
            let (x0, x1) = ((x as f64 * f) as usize, (((x + 1) as f64 * f) as usize).min(w).max((x as f64 * f) as usize + 1));
            for k in 0..c {
                let mut sum = 0u32;
                let mut cnt = 0u32;
                for yy in y0..y1.min(h) {
                    for xx in x0..x1.min(w) {
                        sum += px[(yy * w + xx) * c + k] as u32;
                        cnt += 1;
                    }
                }
                out[(y * nw + x) * c + k] = (sum / cnt.max(1)) as u8;
            }
        }
    }
    (nw, nh, out)
}

/// What takes the room: bytes of each kind, `{ total, pictures, fonts, content, forms, attached, rest }`, and the
/// largest pictures.
pub fn sizes(m: &Model) -> Value {
    let live = m.live();
    let mut contents = HashSet::new();
    let mut fonts = HashSet::new();
    for &p in &m.pages {
        let mut refs = Vec::new();
        if let Some(c) = m.dict(p).and_then(|d| d.get("Contents")) {
            crate::obj::collect_refs(c, &mut refs);
            if let Obj::Array(a) = m.resolve(c) {
                a.iter().for_each(|o| crate::obj::collect_refs(o, &mut refs));
            }
        }
        contents.extend(refs);
    }
    for &i in &live {
        if let Some(Obj::Dict(d)) = m.get(i) {
            fonts.extend(["FontFile", "FontFile2", "FontFile3", "ToUnicode", "CIDToGIDMap"].iter().filter_map(|k| d.get(k).and_then(|o| o.as_ref_id())));
        }
    }
    let mut n = [0usize; 6];
    let mut pictures = 0;
    for &i in &live {
        let (k, size) = match m.get(i) {
            Some(Obj::Stream(s)) => {
                let k = if s.dict.is_type("Subtype", "Image") {
                    pictures += 1;
                    0
                } else if fonts.contains(&i) {
                    1
                } else if contents.contains(&i) {
                    2
                } else if s.dict.is_type("Subtype", "Form") {
                    3
                } else if s.dict.is_type("Type", "EmbeddedFile") {
                    4
                } else {
                    5
                };
                (k, s.data.len() + 80)
            }
            Some(o) => {
                let mut b = Vec::new();
                crate::obj::write_keyed(&mut b, o, &live);
                (5, b.len() + 30)
            }
            None => continue,
        };
        n[k] += size;
    }
    serde_json::json!({ "total": n.iter().sum::<usize>(), "pictures": n[0], "fonts": n[1], "content": n[2], "forms": n[3], "attached": n[4], "rest": n[5], "pictureCount": pictures })
}

/// The finest resolution every picture is shown with, in dots per inch.
fn shown_dpi(m: &Model) -> HashMap<u32, f64> {
    let mut out: HashMap<u32, f64> = HashMap::new();
    for &p in &m.pages {
        let Ok(c) = crate::cstream::page_content(m, p) else { continue };
        let (_, pics) = crate::cstream::walk(m, p, &crate::cstream::parse(&c));
        let xo = m.dict(p).and_then(|d| d.get("Resources")).and_then(|o| m.rdict(o)).and_then(|r| r.get("XObject")).and_then(|o| m.rdict(o));
        for pic in pics {
            let Some(id) = xo.and_then(|x| x.0.iter().find(|k| k.0 == pic.name)).and_then(|x| x.1.as_ref_id()) else { continue };
            let w = m.dict(id).and_then(|d| m.rnum(d.get("Width"))).unwrap_or(0.0);
            let shown = pic.matrix[0].hypot(pic.matrix[1]);
            if shown > 0.1 {
                // Shown several times: the largest counts.
                let dpi = w / shown * 72.0;
                out.entry(id).and_modify(|d| *d = d.min(dpi)).or_insert(dpi);
            }
        }
    }
    out
}

/// `optimize { quality?: 75, dpi?, maxSide?: 2000, gray?: false, images?: true, dedupe?: true, stripMetadata?: false,
/// dropThumbs?: true, dropBookmarks?, dropAttachments?, dropScripts?, flatten?: "fields" | "notes" | "both" }`.
pub fn optimize(m: &mut Model, v: &Value) -> Result<(), String> {
    let quality = v.get("quality").and_then(|x| x.as_u64()).unwrap_or(75).clamp(10, 100) as u8;
    let max_side = v.get("maxSide").and_then(|x| x.as_u64()).unwrap_or(2000) as usize;
    let images = v.get("images").and_then(|x| x.as_bool()).unwrap_or(true);
    let on = |k: &str| v.get(k).and_then(|x| x.as_bool()).unwrap_or(false);
    let gray = on("gray");
    // Pictures finer than `dpi` as shown come down to it.
    let dpi = v.get("dpi").and_then(|x| x.as_f64()).filter(|d| *d > 0.0);
    let shown = if dpi.is_some() { shown_dpi(m) } else { HashMap::new() };
    let flat = v.get("flatten").and_then(|x| x.as_str()).unwrap_or("");
    if matches!(flat, "fields" | "both") {
        crate::forms::flatten(m, &Value::Null)?;
    }
    if matches!(flat, "notes" | "both") {
        crate::annot::flatten(m, &Value::Null)?;
    }
    if ["dropBookmarks", "dropAttachments", "dropScripts"].iter().any(|k| on(k)) {
        crate::sanitize::run(m, &serde_json::json!({ "bookmarks": on("dropBookmarks"), "attachments": on("dropAttachments"), "scripts": on("dropScripts") }))?;
    }
    let dedupe = v.get("dedupe").and_then(|x| x.as_bool()).unwrap_or(true);
    let strip = v.get("stripMetadata").and_then(|x| x.as_bool()).unwrap_or(false);

    // Pictures that serve as masks of others stay lossless.
    let mut masks = HashSet::new();
    for o in m.objs.values() {
        if let Obj::Stream(s) = o {
            if let Some(r) = s.dict.get("SMask").and_then(|x| x.as_ref_id()) {
                masks.insert(r);
            }
        }
    }
    let ids: Vec<u32> = m.objs.keys().copied().collect();
    for id in ids {
        let Some(Obj::Stream(s)) = m.objs.get(&id) else { continue };
        let s = s.clone();
        if s.dict.is_type("Type", "Metadata") || s.dict.is_type("Type", "XRef") {
            continue;
        }
        if s.dict.is_type("Subtype", "Image") {
            if !images || masks.contains(&id) {
                continue;
            }
            let limit = |w: usize, h: usize| match (dpi, shown.get(&id)) {
                // Only clearly finer ones: every new encoding costs a little sharpness.
                (Some(d), Some(&have)) if have > d * 1.2 => ((w.max(h) as f64 * d / have) as usize).max(16).min(if max_side > 0 { max_side } else { usize::MAX }),
                _ => max_side,
            };
            let plain = image_pixels(&s);
            // Pictures kept in other ways (JPEG, indexed colours …) are read by the renderer.
            let plain = plain.or_else(|| {
                let dict = |k: &str| s.dict.get(k).and_then(|x| x.as_f64()).unwrap_or(0.0) as usize;
                let (w, h) = (dict("Width"), dict("Height"));
                let big = w.max(h) > limit(w, h) && limit(w, h) > 0 || gray;
                if !big || s.dict.contains("ImageMask") || s.dict.contains("Mask") || dict("BitsPerComponent") == 1 {
                    return None;
                }
                let p = crate::pixels::decode(m, id, None).filter(|p| !p.stencil && p.w == w && p.h == h)?;
                Some((p.w, p.h, if p.gray { 1 } else { 3 }, p.data))
            });
            let Some((w, h, c, px)) = plain else { continue };
            let (c, px) = if gray && c == 3 {
                (1, px.chunks_exact(3).map(|p| ((p[0] as u32 * 299 + p[1] as u32 * 587 + p[2] as u32 * 114) / 1000) as u8).collect())
            } else {
                (c, px)
            };
            let (nw, nh, px) = shrink(w, h, c, &px, limit(w, h));
            let mut jpg = Vec::new();
            let ct = if c == 3 { jpeg_encoder::ColorType::Rgb } else { jpeg_encoder::ColorType::Luma };
            if jpeg_encoder::Encoder::new(&mut jpg, quality).encode(&px, nw as u16, nh as u16, ct).is_err() {
                continue;
            }
            if jpg.len() < s.data.len() || gray && c == 1 && nw == w && s.dict.get("ColorSpace") != Some(&name("DeviceGray")) {
                let mut d = s.dict.clone();
                d.set("Filter", name("DCTDecode"));
                d.set("ColorSpace", name(if c == 3 { "DeviceRGB" } else { "DeviceGray" }));
                d.set("BitsPerComponent", 8);
                d.remove("Decode");
                d.set("Width", nw);
                d.set("Height", nh);
                d.remove("DecodeParms");
                m.objs.insert(id, Obj::Stream(Stream { dict: d, data: Arc::new(jpg) }));
            }
            continue;
        }
        match s.dict.get("Filter") {
            None => {
                let z = deflate(&s.data);
                if z.len() + 20 < s.data.len() {
                    let mut d = s.dict.clone();
                    d.set("Filter", name("FlateDecode"));
                    m.objs.insert(id, Obj::Stream(Stream { dict: d, data: Arc::new(z) }));
                }
            }
            Some(Obj::Name(f)) if f == b"FlateDecode" && !s.dict.contains("DecodeParms") => {
                if let Some(raw) = inflate(&s.data) {
                    let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
                    use std::io::Write as _;
                    let _ = e.write_all(&raw);
                    if let Ok(z) = e.finish() {
                        if z.len() < s.data.len() {
                            m.objs.insert(id, Obj::Stream(Stream { dict: s.dict.clone(), data: Arc::new(z) }));
                        }
                    }
                }
            }
            _ => {}
        }
    }

    // Clutter: page thumbnails and private application data; on request the metadata stream too.
    for p in m.pages.clone() {
        if let Some(d) = m.dict_mut(p) {
            d.remove("Thumb");
            d.remove("PieceInfo");
        }
    }
    let root = m.root;
    if let Some(c) = m.dict_mut(root) {
        c.remove("PieceInfo");
        if strip {
            c.remove("Metadata");
        }
    }
    if dedupe {
        merge_duplicates(m);
    }
    Ok(())
}

/// Objects with the same content become one (references follow).
fn merge_duplicates(m: &mut Model) {
    for _ in 0..3 {
        let live: BTreeSet<u32> = m.live();
        let keep: HashSet<u32> = [m.root].into_iter().chain(m.info).chain(m.pages.iter().copied()).chain([m.pages_root]).collect();
        let mut seen: HashMap<Vec<u8>, u32> = HashMap::new();
        let mut map: HashMap<u32, u32> = HashMap::new();
        for &id in &live {
            if keep.contains(&id) {
                continue;
            }
            let Some(o) = m.objs.get(&id) else { continue };
            let mut key = Vec::new();
            crate::obj::write_keyed(&mut key, o, &live);
            match seen.get(&key) {
                Some(&first) => {
                    map.insert(id, first);
                }
                None => {
                    seen.insert(key, id);
                }
            }
        }
        if map.is_empty() {
            return;
        }
        fn walk(o: &mut Obj, map: &HashMap<u32, u32>) {
            match o {
                Obj::Ref(r) => {
                    if let Some(&t) = map.get(r) {
                        *r = t;
                    }
                }
                Obj::Array(a) => a.iter_mut().for_each(|x| walk(x, map)),
                Obj::Dict(d) => d.0.iter_mut().for_each(|(_, x)| walk(x, map)),
                Obj::Stream(s) => s.dict.0.iter_mut().for_each(|(_, x)| walk(x, map)),
                _ => {}
            }
        }
        for o in m.objs.values_mut() {
            walk(o, &map);
        }
    }
}

// ───────────────────────── archival save

/// A small sRGB display profile (ICC version 2), built in code.
pub fn srgb_icc() -> Vec<u8> {
    fn s15(v: f64) -> [u8; 4] {
        ((v * 65536.0).round() as i32).to_be_bytes()
    }
    fn xyz(x: f64, y: f64, z: f64) -> Vec<u8> {
        let mut t = b"XYZ \0\0\0\0".to_vec();
        for v in [x, y, z] {
            t.extend_from_slice(&s15(v));
        }
        t
    }
    let mut desc = b"desc\0\0\0\0".to_vec();
    let label = b"sRGB IEC61966-2.1\0";
    desc.extend_from_slice(&(label.len() as u32).to_be_bytes());
    desc.extend_from_slice(label);
    desc.extend_from_slice(&[0u8; 4 + 4 + 2 + 1 + 67]);
    let mut cprt = b"text\0\0\0\0".to_vec();
    cprt.extend_from_slice(b"No copyright, use freely\0");
    let curv = {
        let mut c = b"curv\0\0\0\0".to_vec();
        c.extend_from_slice(&1u32.to_be_bytes());
        c.extend_from_slice(&[0x02, 0x33]);
        c
    };
    let tags: Vec<(&[u8; 4], Vec<u8>)> = vec![
        (b"desc", desc),
        (b"cprt", cprt),
        (b"wtpt", xyz(0.9642, 1.0, 0.8249)),
        (b"rXYZ", xyz(0.4361, 0.2225, 0.0139)),
        (b"gXYZ", xyz(0.3851, 0.7169, 0.0971)),
        (b"bXYZ", xyz(0.1431, 0.0606, 0.7141)),
        (b"rTRC", curv.clone()),
        (b"gTRC", curv.clone()),
        (b"bTRC", curv),
    ];
    let mut table = (tags.len() as u32).to_be_bytes().to_vec();
    let mut body = Vec::new();
    let base = 128 + 4 + 12 * tags.len();
    for (sig, data) in &tags {
        while body.len() % 4 != 0 {
            body.push(0);
        }
        table.extend_from_slice(*sig);
        table.extend_from_slice(&((base + body.len()) as u32).to_be_bytes());
        table.extend_from_slice(&(data.len() as u32).to_be_bytes());
        body.extend_from_slice(data);
    }
    while body.len() % 4 != 0 {
        body.push(0);
    }
    let size = 128 + table.len() + body.len();
    let mut h = Vec::with_capacity(size);
    h.extend_from_slice(&(size as u32).to_be_bytes());
    h.extend_from_slice(&[0; 4]);
    h.extend_from_slice(&[0x02, 0x10, 0, 0]);
    h.extend_from_slice(b"mntrRGB XYZ ");
    h.extend_from_slice(&[0x07, 0xea, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0]);
    h.extend_from_slice(b"acsp");
    h.extend_from_slice(&[0; 4 + 4 + 4 + 4 + 8 + 4]);
    h.extend_from_slice(&s15(0.9642));
    h.extend_from_slice(&s15(1.0));
    h.extend_from_slice(&s15(0.8249));
    h.resize(128, 0);
    h.extend_from_slice(&table);
    h.extend_from_slice(&body);
    h
}

/// Turn the document into an archival (PDF/A-2B style) one: identification metadata, an sRGB output
/// intent, and only the information entries the metadata mirrors.
pub fn archival(m: &mut Model, level: &str) -> Result<(), String> {
    if !matches!(level, "2b" | "2u" | "2a" | "3b" | "3u" | "3a" | "ua") {
        return Err(format!("unknown archival level: {level}"));
    }
    let tagged = matches!(level, "2a" | "3a" | "ua");
    if tagged && crate::access::read(m, Some(1)).is_null() {
        return Err("the document has no tags".into());
    }
    if level == "ua" {
        // For readers with a screen reader only: nothing is changed for an archive.
        let md = m.add(Stream { dict: Dict::new().with("Type", name("Metadata")).with("Subtype", name("XML")), data: Arc::new(crate::pdfa::xmp(m, level).into_bytes()) });
        crate::pdfa::embed_fonts(m);
        let root = m.root;
        if let Some(c) = m.dict_mut(root) {
            c.set("Metadata", Obj::Ref(md));
        }
        m.version = m.version.max((1, 7));
        return Ok(());
    }
    crate::pdfa::fix(m, level.starts_with('3'));
    let rdf = crate::pdfa::xmp(m, level);
    let md = m.add(Stream {
        dict: Dict::new().with("Type", name("Metadata")).with("Subtype", name("XML")),
        data: Arc::new(rdf.into_bytes()),
    });
    let icc = m.add(crate::obj::flate_stream(Dict::new().with("N", 3), &srgb_icc()));
    let intent = Dict::new()
        .with("Type", name("OutputIntent"))
        .with("S", name("GTS_PDFA1"))
        .with("OutputConditionIdentifier", Obj::Str(b"sRGB IEC61966-2.1".to_vec()))
        .with("Info", Obj::Str(b"sRGB IEC61966-2.1".to_vec()))
        .with("DestOutputProfile", Obj::Ref(icc));
    let root = m.root;
    if let Some(c) = m.dict_mut(root) {
        c.set("Metadata", Obj::Ref(md));
        c.set("OutputIntents", Obj::Array(vec![Obj::Dict(intent)]));
        c.set("MarkInfo", Dict::new().with("Marked", tagged));
    }
    // Information entries the metadata above does not carry are dropped, so the two agree.
    if let Some(i) = m.info {
        if let Some(d) = m.dict_mut(i) {
            d.0.retain(|(k, _)| matches!(k.as_slice(), b"Title" | b"Author" | b"Subject"));
        }
    }
    m.version = m.version.max((1, 7));
    Ok(())
}
