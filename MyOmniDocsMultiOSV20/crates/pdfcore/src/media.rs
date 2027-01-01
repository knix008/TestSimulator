//! Sounds, films and 3D models that stand on the pages: what there is, and one of them as a file. Nothing
//! is played or fetched here; what lies outside the document is only named.

use crate::filters;
use crate::geom::View;
use crate::obj::{decode_text, Dict, Model, Obj, Stream};
use serde_json::{json, Value};

enum From<'a> {
    /// A sound described by its stream: rate, channels, bits.
    Sound(&'a Stream),
    File(&'a Stream),
    /// The name of a file (or address) that is not part of the document.
    Outside(String),
}

struct Found<'a> {
    page: usize,
    annot: u32,
    rect: [f64; 4],
    kind: &'static str,
    name: String,
    mime: String,
    from: From<'a>,
}

fn str_of(m: &Model, d: &Dict, k: &str) -> String {
    d.get(k).and_then(|o| m.resolve(o).as_str_bytes()).map(decode_text).unwrap_or_default()
}

fn last_name(s: &str) -> &str {
    s.rsplit(['/', '\\', ':']).next().unwrap_or(s)
}

/// A file description: its name, and its data when the document carries it.
fn spec<'a>(m: &'a Model, o: &'a Obj) -> Option<(String, From<'a>)> {
    if let Obj::Str(s) = m.resolve(o) {
        let s = decode_text(s);
        return Some((last_name(&s).to_string(), From::Outside(s)));
    }
    let d = m.rdict(o)?;
    let full = [str_of(m, d, "UF"), str_of(m, d, "F")].into_iter().find(|s| !s.is_empty()).unwrap_or_default();
    let data = d.get("EF").and_then(|o| m.rdict(o)).and_then(|ef| ef.get("UF").or_else(|| ef.get("F")).or_else(|| ef.0.first().map(|x| &x.1)));
    match data.map(|s| m.resolve(s)) {
        Some(Obj::Stream(s)) => Some((last_name(&full).to_string(), From::File(s))),
        _ if full.is_empty() => None,
        _ => Some((last_name(&full).to_string(), From::Outside(full))),
    }
}

const TYPES: [(&str, &str, &str); 24] = [
    ("mp4", "video/mp4", "film"),
    ("m4v", "video/mp4", "film"),
    ("mov", "video/quicktime", "film"),
    ("webm", "video/webm", "film"),
    ("ogv", "video/ogg", "film"),
    ("avi", "video/x-msvideo", "film"),
    ("mpg", "video/mpeg", "film"),
    ("mpeg", "video/mpeg", "film"),
    ("wmv", "video/x-ms-wmv", "film"),
    ("flv", "video/x-flv", "film"),
    ("f4v", "video/mp4", "film"),
    ("3gp", "video/3gpp", "film"),
    ("mkv", "video/x-matroska", "film"),
    ("mp3", "audio/mpeg", "sound"),
    ("m4a", "audio/mp4", "sound"),
    ("aac", "audio/aac", "sound"),
    ("wav", "audio/wav", "sound"),
    ("ogg", "audio/ogg", "sound"),
    ("flac", "audio/flac", "sound"),
    ("aif", "audio/aiff", "sound"),
    ("wma", "audio/x-ms-wma", "sound"),
    ("mid", "audio/midi", "sound"),
    ("u3d", "model/u3d", "model"),
    ("prc", "model/prc", "model"),
];

/// The type told by the first bytes.
fn sniff(b: &[u8]) -> Option<&'static str> {
    Some(match b {
        [_, _, _, _, b'f', b't', b'y', b'p', b'q', b't', ..] => "mov",
        [_, _, _, _, b'f', b't', b'y', b'p', b'M', b'4', b'A', ..] => "m4a",
        [_, _, _, _, b'f', b't', b'y', b'p', ..] => "mp4",
        [0x1a, 0x45, 0xdf, 0xa3, ..] => "webm",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'A', b'V', b'E', ..] => "wav",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'A', b'V', b'I', ..] => "avi",
        [b'I', b'D', b'3', ..] | [0xff, 0xfb | 0xf3 | 0xf2, ..] => "mp3",
        [b'O', b'g', b'g', b'S', ..] => "ogg",
        [b'f', b'L', b'a', b'C', ..] => "flac",
        [b'F', b'L', b'V', ..] => "flv",
        [0, 0, 1, 0xba | 0xb3, ..] => "mpg",
        [b'U', b'3', b'D', 0, ..] => "u3d",
        [b'P', b'R', b'C', ..] => "prc",
        _ => return None,
    })
}

struct Walk<'a> {
    m: &'a Model,
    out: Vec<Found<'a>>,
}

impl<'a> Walk<'a> {
    fn put(&mut self, at: (usize, u32, [f64; 4]), usual: &'static str, name: String, mime: String, from: From<'a>) {
        let m = self.m;
        let first = || match &from {
            From::File(s) => filters::decode(m, s).as_deref().and_then(sniff),
            _ => None,
        };
        let ext = name.rsplit_once('.').map(|x| x.1.to_ascii_lowercase()).unwrap_or_default();
        let known = TYPES.iter().find(|t| t.0 == ext).or_else(|| first().and_then(|e| TYPES.iter().find(|t| t.0 == e))).or_else(|| TYPES.iter().find(|t| t.1 == mime));
        let kind = known.map_or(usual, |t| t.2);
        let mime = if matches!(from, From::Sound(_)) { "audio/wav".into() } else { known.map(|t| t.1.to_string()).or(Some(mime).filter(|s| !s.is_empty())).unwrap_or_else(|| "application/octet-stream".into()) };
        let n = self.out.len() + 1;
        let end = match (&from, known) {
            (From::Sound(_), _) => "wav",
            (_, Some(t)) => t.0,
            _ => "bin",
        };
        let name = if name.is_empty() {
            format!("{kind}-{n}.{end}")
        } else if name.contains('.') {
            name
        } else {
            format!("{name}.{end}")
        };
        if self.out.iter().any(|f| f.annot == at.1 && f.name == name) {
            return;
        }
        self.out.push(Found { page: at.0, annot: at.1, rect: at.2, kind, name, mime, from });
    }

    fn sound(&mut self, at: (usize, u32, [f64; 4]), o: &'a Obj, title: &str) {
        let Obj::Stream(s) = self.m.resolve(o) else { return };
        match s.dict.get("F").and_then(|f| spec(self.m, f)) {
            Some((n, f)) => self.put(at, "sound", n, String::new(), f),
            None => self.put(at, "sound", title.to_string(), "audio/wav".into(), From::Sound(s)),
        }
    }

    /// What a rendition (or the first playable one of a choice) shows.
    fn rendition(&mut self, at: (usize, u32, [f64; 4]), o: &'a Obj, depth: u32) {
        let m = self.m;
        let Some(d) = m.rdict(o).filter(|_| depth < 8) else { return };
        if d.name("S") == Some(b"SR") {
            for r in m.rarray(d.get("R")).into_iter().flatten() {
                self.rendition(at, r, depth + 1);
            }
            return;
        }
        let mut clip = d.get("C").and_then(|o| m.rdict(o));
        // A part of a clip names the clip.
        for _ in 0..8 {
            match clip.filter(|c| c.name("S") == Some(b"MCS")).and_then(|c| c.get("D")).and_then(|o| m.rdict(o)) {
                Some(c) => clip = Some(c),
                None => break,
            }
        }
        let Some(c) = clip else { return };
        let mime = str_of(m, c, "CT");
        let title = str_of(m, c, "N");
        let usual = if mime.starts_with("audio/") { "sound" } else { "film" };
        match c.get("D") {
            Some(f) if matches!(m.resolve(f), Obj::Stream(_)) => {
                if let Obj::Stream(s) = m.resolve(f) {
                    self.put(at, usual, title, mime, From::File(s));
                }
            }
            Some(f) => {
                if let Some((n, f)) = spec(m, f) {
                    self.put(at, usual, n, mime, f);
                }
            }
            None => {}
        }
    }

    fn action(&mut self, at: (usize, u32, [f64; 4]), o: &'a Obj, depth: u32) {
        let m = self.m;
        let Some(a) = m.rdict(o).filter(|_| depth < 8) else { return };
        match a.name("S") {
            Some(b"Rendition") => {
                if let Some(r) = a.get("R") {
                    self.rendition(at, r, 0);
                }
            }
            Some(b"Sound") => {
                if let Some(s) = a.get("Sound") {
                    self.sound(at, s, "");
                }
            }
            _ => {}
        }
        match a.get("Next").map(|n| (n, m.resolve(n))) {
            Some((_, Obj::Array(l))) => l.iter().for_each(|n| self.action(at, n, depth + 1)),
            Some((n, Obj::Dict(_))) => self.action(at, n, depth + 1),
            _ => {}
        }
    }

    fn rich(&mut self, at: (usize, u32, [f64; 4]), d: &'a Dict) {
        let m = self.m;
        let Some(c) = d.get("RichMediaContent").and_then(|o| m.rdict(o)) else { return };
        let mut files: Vec<&'a Obj> = Vec::new();
        // What the settings play comes first, then whatever else the note carries.
        for conf in m.rarray(c.get("Configurations")).into_iter().flatten().filter_map(|o| m.rdict(o)) {
            for i in m.rarray(conf.get("Instances")).into_iter().flatten().filter_map(|o| m.rdict(o)) {
                files.extend(i.get("Asset"));
            }
        }
        fn tree<'a>(m: &'a Model, o: &'a Obj, out: &mut Vec<&'a Obj>, depth: u32) {
            let Some(d) = m.rdict(o).filter(|_| depth < 24) else { return };
            out.extend(m.rarray(d.get("Names")).map(|a| a.as_slice()).unwrap_or_default().chunks_exact(2).map(|p| &p[1]));
            for k in m.rarray(d.get("Kids")).into_iter().flatten() {
                tree(m, k, out, depth + 1);
            }
        }
        if let Some(a) = c.get("Assets") {
            tree(m, a, &mut files, 0);
        }
        for f in files {
            let Some((n, f)) = spec(m, f) else { continue };
            // Players, skins and scripts are not what the note shows.
            let ext = n.rsplit_once('.').map(|x| x.1.to_ascii_lowercase()).unwrap_or_default();
            if TYPES.iter().any(|t| t.0 == ext) {
                self.put(at, "film", n, String::new(), f);
            }
        }
    }

    fn model(&mut self, at: (usize, u32, [f64; 4]), o: &'a Obj) {
        let m = self.m;
        let s = match m.resolve(o) {
            Obj::Stream(s) => s,
            Obj::Dict(d) => match d.get("3DD").map(|o| m.resolve(o)) {
                Some(Obj::Stream(s)) => s,
                _ => return,
            },
            _ => return,
        };
        let prc = s.dict.name("Subtype") == Some(b"PRC");
        self.put(at, "model", String::new(), if prc { "model/prc" } else { "model/u3d" }.into(), From::File(s));
    }
}

fn all(m: &Model) -> Vec<Found<'_>> {
    let mut w = Walk { m, out: Vec::new() };
    for (pi, &p) in m.pages.iter().enumerate() {
        let mut view = None;
        for a in m.dict(p).and_then(|d| m.rarray(d.get("Annots"))).into_iter().flatten().filter_map(|o| o.as_ref_id()) {
            let Some(d) = m.dict(a) else { continue };
            if m.rnum(d.get("F")).unwrap_or(0.0) as i64 & 2 != 0 {
                continue;
            }
            let rect = m.rect(d.get("Rect")).unwrap_or_default();
            let at = (pi, a, view.get_or_insert_with(|| View::of(m, p)).rect_to_view(rect));
            match d.name("Subtype") {
                Some(b"Sound") => {
                    if let Some(s) = d.get("Sound") {
                        w.sound(at, s, "");
                    }
                }
                Some(b"Movie") => {
                    if let Some((n, f)) = d.get("Movie").and_then(|o| m.rdict(o)).and_then(|x| x.get("F")).and_then(|f| spec(m, f)) {
                        w.put(at, "film", n, String::new(), f);
                    }
                }
                Some(b"RichMedia") => w.rich(at, d),
                Some(b"3D") => {
                    if let Some(x) = d.get("3DD") {
                        w.model(at, x);
                    }
                }
                _ => {}
            }
            if let Some(x) = d.get("A") {
                w.action(at, x, 0);
            }
            for (_, x) in d.get("AA").and_then(|o| m.rdict(o)).map(|x| x.0.as_slice()).unwrap_or_default() {
                w.action(at, x, 0);
            }
        }
    }
    w.out
}

/// A sound's samples as a WAV file.
fn wav(m: &Model, s: &Stream) -> Option<Vec<u8>> {
    let data = filters::decode(m, s)?;
    let num = |k: &str, def: f64| m.rnum(s.dict.get(k)).unwrap_or(def);
    let rate = num("R", 11025.0).clamp(1.0, 768_000.0) as u32;
    let ch = num("C", 1.0).clamp(1.0, 32.0) as u16;
    let bits = match num("B", 8.0) as u32 {
        0..=8 => 8u16,
        9..=16 => 16,
        17..=24 => 24,
        _ => 32,
    };
    // Samples stand with the high byte first; WAV has the low byte first, and one byte without a sign.
    let (format, bits, body) = match s.dict.name("E") {
        Some(b"muLaw") => (7u16, 8, data),
        Some(b"ALaw") => (6, 8, data),
        e if bits == 8 => (1, 8, if e == Some(b"Signed") { data.iter().map(|b| b ^ 0x80).collect() } else { data }),
        e => {
            let n = bits as usize / 8;
            let flip = if e == Some(b"Signed") { 0 } else { 0x80 };
            (1, bits, data.chunks_exact(n).flat_map(|c| { let mut v = c.to_vec(); v[0] ^= flip; v.reverse(); v }).collect::<Vec<u8>>())
        }
    };
    let block = ch * bits / 8;
    let mut o = Vec::with_capacity(body.len() + 44);
    o.extend_from_slice(b"RIFF");
    o.extend_from_slice(&(body.len() as u32 + 36).to_le_bytes());
    o.extend_from_slice(b"WAVEfmt \x10\0\0\0");
    o.extend_from_slice(&format.to_le_bytes());
    o.extend_from_slice(&ch.to_le_bytes());
    o.extend_from_slice(&rate.to_le_bytes());
    o.extend_from_slice(&(rate * u32::from(block)).to_le_bytes());
    o.extend_from_slice(&block.to_le_bytes());
    o.extend_from_slice(&bits.to_le_bytes());
    o.extend_from_slice(b"data");
    o.extend_from_slice(&(body.len() as u32).to_le_bytes());
    o.extend_from_slice(&body);
    Some(o)
}

/// `pdf.media { id }`: `[{ index, page, annot, rect, kind: "sound" | "film" | "model", name, mime, size, outside? }]`.
pub fn read(m: &Model) -> Vec<Value> {
    all(m)
        .iter()
        .enumerate()
        .map(|(i, f)| {
            let mut v = json!({ "index": i, "page": f.page, "annot": crate::annot::annot_id(m, f.annot), "rect": f.rect.map(crate::text::r2), "kind": f.kind, "name": f.name, "mime": f.mime });
            match &f.from {
                From::Outside(s) => v["outside"] = json!(s),
                From::File(s) if !s.dict.contains("Filter") => v["size"] = json!(s.data.len()),
                From::File(s) | From::Sound(s) => v["size"] = json!(filters::decode(m, s).map_or(s.data.len(), |d| d.len())),
            }
            v
        })
        .collect()
}

/// `pdf.mediaFile { id, index }`: name, type, data.
pub fn file(m: &Model, v: &Value) -> Result<(String, String, Vec<u8>), String> {
    let i = v.get("index").and_then(|x| x.as_u64()).ok_or("index missing")? as usize;
    let f = all(m).into_iter().nth(i).ok_or("no such sound or film")?;
    let data = match &f.from {
        From::Sound(s) => wav(m, s),
        From::File(s) => filters::decode(m, s),
        From::Outside(_) => return Err("the file is not part of the document".into()),
    };
    Ok((f.name, f.mime, data.ok_or("the data cannot be read")?))
}

// ───────────────────────── putting sound, films and models on a page

/// The samples of a WAV file: rate, channels, bits, and the samples as a sound stream stores them (high byte
/// first, with a sign).
fn pcm_of_wav(b: &[u8]) -> Result<(u32, u16, u16, Vec<u8>), String> {
    if b.len() < 44 || &b[0..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        return Err("the sound is not a WAV file".into());
    }
    let (mut at, mut fmt, mut data) = (12usize, None, None);
    while at + 8 <= b.len() {
        let id = &b[at..at + 4];
        let len = u32::from_le_bytes([b[at + 4], b[at + 5], b[at + 6], b[at + 7]]) as usize;
        let body = &b[at + 8..(at + 8 + len).min(b.len())];
        match id {
            b"fmt " if body.len() >= 16 => fmt = Some(body),
            b"data" => data = Some(body),
            _ => {}
        }
        at += 8 + len + (len & 1);
    }
    let (f, d) = (fmt.ok_or("the WAV file has no format")?, data.ok_or("the WAV file has no samples")?);
    let format = u16::from_le_bytes([f[0], f[1]]);
    if format != 1 {
        return Err("only plain (PCM) WAV sound can be put in".into());
    }
    let ch = u16::from_le_bytes([f[2], f[3]]);
    let rate = u32::from_le_bytes([f[4], f[5], f[6], f[7]]);
    let bits = u16::from_le_bytes([f[14], f[15]]);
    let out = match bits {
        8 => d.iter().map(|x| x ^ 0x80).collect(),
        16 | 24 | 32 => d.chunks_exact(bits as usize / 8).flat_map(|c| c.iter().rev().copied().collect::<Vec<u8>>()).collect(),
        _ => return Err(format!("{bits}-bit sound is not supported")),
    };
    Ok((rate, ch.max(1), bits, out))
}

fn rect_user(m: &Model, pi: usize, v: &Value) -> Result<[f64; 4], String> {
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let r: Vec<f64> = v.get("rect").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
    if r.len() != 4 || r[2] <= 0.0 || r[3] <= 0.0 {
        return Err("rect must be [x, y, w, h]".into());
    }
    Ok(View::of(m, page).rect_to_user([r[0], r[1], r[2], r[3]]))
}

fn push_annot(m: &mut Model, pi: usize, id: u32) {
    let page = m.pages[pi];
    let mut list = m.dict(page).and_then(|d| m.rarray(d.get("Annots"))).cloned().unwrap_or_default();
    list.push(Obj::Ref(id));
    if let Some(d) = m.dict_mut(page) {
        d.set("Annots", Obj::Array(list));
    }
}

/// The look of a player: the poster picture, or a dark box with a play sign (a cube for a model).
fn player_look(m: &mut Model, r: [f64; 4], poster: Option<&str>, kind: &str) -> Result<u32, String> {
    use crate::content::n;
    let (w, h) = (r[2] - r[0], r[3] - r[1]);
    let mut res = Dict::new();
    let mut c = String::new();
    if let Some(p) = poster.filter(|p| !p.is_empty()) {
        let data = crate::api::decode_b64(p.find(";base64,").map_or(p, |i| &p[i + 8..]))?;
        let (img, _, _) = crate::images::image_object(m, &data, "")?;
        res.set("XObject", Dict::new().with("Im0", Obj::Ref(img)));
        c += &format!("q {} 0 0 {} 0 0 cm /Im0 Do Q\n", n(w), n(h));
    } else {
        c += &format!("0.13 0.14 0.16 rg 0 0 {} {} re f\n", n(w), n(h));
    }
    let s = w.min(h) * 0.18;
    let (cx, cy) = (w / 2.0, h / 2.0);
    c += "1 1 1 rg 1 1 1 RG\n";
    match kind {
        "model" => {
            // A cube.
            c += &format!(
                "{} w {} {} m {} {} l {} {} l {} {} l h S {} {} m {} {} l {} {} l {} {} l S {} {} m {} {} l S\n",
                n(s * 0.08),
                n(cx - s), n(cy - s), n(cx + s * 0.6), n(cy - s), n(cx + s * 0.6), n(cy + s * 0.6), n(cx - s), n(cy + s * 0.6),
                n(cx - s), n(cy + s * 0.6), n(cx - s * 0.4), n(cy + s), n(cx + s), n(cy + s), n(cx + s * 0.6), n(cy + s * 0.6),
                n(cx + s), n(cy + s), n(cx + s), n(cy - s * 0.4)
            );
            c += &format!("{} {} m {} {} l S\n", n(cx + s), n(cy - s * 0.4), n(cx + s * 0.6), n(cy - s));
        }
        "sound" => {
            c += &format!("{} {} m {} {} l {} {} l {} {} l {} {} l {} {} l h f\n", n(cx - s), n(cy - s * 0.4), n(cx - s * 0.4), n(cy - s * 0.4), n(cx + s * 0.3), n(cy - s), n(cx + s * 0.3), n(cy + s), n(cx - s * 0.4), n(cy + s * 0.4), n(cx - s), n(cy + s * 0.4));
        }
        _ => {
            c += &format!("{} {} m {} {} l {} {} l h f\n", n(cx - s * 0.7), n(cy - s), n(cx + s), n(cy), n(cx - s * 0.7), n(cy + s));
        }
    }
    let d = Dict::new().with("Type", crate::obj::name("XObject")).with("Subtype", crate::obj::name("Form")).with("BBox", crate::obj::nums(&[0.0, 0.0, w, h])).with("Resources", res);
    Ok(m.add(crate::obj::flate_stream(d, c.as_bytes())))
}

/// `addMedia { page, rect, name, data, poster?, title? }`: a film or a sound (any of the usual types) played in
/// a box of the page, carried in the document; a 3D model (U3D or PRC) becomes a 3D note. The notes give the
/// new note's id.
pub fn add_media(m: &mut Model, v: &Value) -> Result<(), String> {
    use crate::obj::{name, text};
    let pi = v.get("page").and_then(|x| x.as_u64()).ok_or("addMedia.page missing")? as usize;
    let r = rect_user(m, pi, v)?;
    let nm = v.get("name").and_then(|x| x.as_str()).filter(|s| !s.trim().is_empty()).ok_or("addMedia.name missing")?.trim().to_string();
    let data = crate::api::decode_b64(v.get("data").and_then(|x| x.as_str()).ok_or("addMedia.data missing")?)?;
    let ext = nm.rsplit_once('.').map(|x| x.1.to_ascii_lowercase()).unwrap_or_default();
    let known = TYPES.iter().find(|t| t.0 == ext).or_else(|| sniff(&data).and_then(|e| TYPES.iter().find(|t| t.0 == e))).ok_or("this kind of file cannot be played")?;
    let title = v.get("title").and_then(|x| x.as_str()).unwrap_or(&nm).to_string();
    let look = player_look(m, r, v.get("poster").and_then(|x| x.as_str()), known.2)?;
    let id = m.alloc();
    let key = format!("annot-{id}");
    let mut d = Dict::new()
        .with("Type", name("Annot"))
        .with("Rect", crate::obj::nums(&r))
        .with("P", Obj::Ref(m.pages[pi]))
        .with("F", 4)
        .with("NM", text(&key))
        .with("Contents", text(&title))
        .with("AP", Dict::new().with("N", Obj::Ref(look)));
    if known.2 == "model" {
        let sub = if known.0 == "prc" { "PRC" } else { "U3D" };
        let s = m.add(crate::obj::flate_stream(Dict::new().with("Type", name("3D")).with("Subtype", name(sub)), &data));
        d.set("Subtype", name("3D"));
        d.set("3DD", Obj::Ref(s));
        d.set("3DA", Dict::new().with("A", name("PO")).with("D", name("PC")));
        d.set("3DI", true);
    } else {
        let file = crate::attach::spec(m, &nm, &data, "", "", None);
        let clip = Dict::new().with("Type", name("MediaClip")).with("S", name("MCD")).with("N", text(&title)).with("CT", Obj::Str(known.1.as_bytes().to_vec())).with("D", Obj::Ref(file)).with("P", Dict::new().with("TF", Obj::Str(b"TEMPACCESS".to_vec())));
        let rendition = Dict::new()
            .with("Type", name("Rendition"))
            .with("S", name("MR"))
            .with("N", text(&title))
            .with("C", clip)
            .with("P", Dict::new().with("Type", name("MediaPlayParams")).with("BE", Dict::new().with("C", true)));
        d.set("Subtype", name("Screen"));
        d.set("T", text(&title));
        d.set("A", Dict::new().with("Type", name("Action")).with("S", name("Rendition")).with("OP", 0).with("AN", Obj::Ref(id)).with("R", rendition));
        d.set("MK", Dict::new().with("BG", crate::obj::nums(&[0.0, 0.0, 0.0])));
    }
    m.objs.insert(id, Obj::Dict(d));
    push_annot(m, pi, id);
    m.notes.push(json!({ "op": "addMedia", "id": key, "kind": known.2 }));
    Ok(())
}

/// `addSound { page, rect, data, contents?, color? }`: a sound note holding a recording (`data`: a plain WAV file).
pub fn add_sound(m: &mut Model, v: &Value) -> Result<(), String> {
    let data = crate::api::decode_b64(v.get("data").and_then(|x| x.as_str()).ok_or("addSound.data missing")?)?;
    let (rate, ch, bits, pcm) = pcm_of_wav(&data)?;
    let mut a = v.clone();
    a["type"] = json!("sound");
    if let Some(o) = a.as_object_mut() {
        o.remove("data");
        o.remove("op");
    }
    let id = crate::annot::add(m, &a)?;
    let (_, obj) = crate::annot::find(m, &id).ok_or("the sound note went missing")?;
    let s = m.add(crate::obj::flate_stream(
        Dict::new().with("Type", crate::obj::name("Sound")).with("R", f64::from(rate)).with("C", i64::from(ch)).with("B", i64::from(bits)).with("E", crate::obj::name("Signed")),
        &pcm,
    ));
    if let Some(d) = m.dict_mut(obj) {
        d.set("Sound", Obj::Ref(s));
        d.set("Name", crate::obj::name("Speaker"));
    }
    m.notes.push(json!({ "op": "addSound", "id": id, "seconds": pcm.len() as f64 / (f64::from(rate) * f64::from(ch) * f64::from(bits / 8)) }));
    Ok(())
}

pub fn op(m: &mut Model, kind: &str, v: &Value) -> Option<Result<(), String>> {
    Some(match kind {
        "addMedia" => add_media(m, v),
        "addSound" => add_sound(m, v),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;

    fn one_page() -> Model {
        let mut m = crate::edit::empty_model();
        let p = m.add(Dict::new().with("Type", crate::obj::name("Page")).with("MediaBox", crate::obj::nums(&[0.0, 0.0, 300.0, 300.0])));
        m.pages.push(p);
        m.sync_pages();
        m
    }

    fn wav16(samples: &[i16], rate: u32) -> Vec<u8> {
        let body: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
        let mut o = b"RIFF".to_vec();
        o.extend_from_slice(&(body.len() as u32 + 36).to_le_bytes());
        o.extend_from_slice(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
        o.extend_from_slice(&rate.to_le_bytes());
        o.extend_from_slice(&(rate * 2).to_le_bytes());
        o.extend_from_slice(b"\x02\0\x10\0data");
        o.extend_from_slice(&(body.len() as u32).to_le_bytes());
        o.extend_from_slice(&body);
        o
    }

    #[test]
    fn a_recording_goes_in_and_comes_out_the_same() {
        let mut m = one_page();
        let samples: Vec<i16> = (0..800).map(|i| ((i as f64 / 10.0).sin() * 9000.0) as i16).collect();
        let w = wav16(&samples, 8000);
        let b64 = base64::engine::general_purpose::STANDARD.encode(&w);
        add_sound(&mut m, &json!({ "page": 0, "rect": [10, 10, 20, 20], "data": b64 })).unwrap();
        assert!((m.notes.last().unwrap()["seconds"].as_f64().unwrap() - 0.1).abs() < 1e-9);
        let list = read(&m);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["kind"], json!("sound"));
        let (_, mime, back) = file(&m, &json!({ "index": 0 })).unwrap();
        assert_eq!(mime, "audio/wav");
        assert_eq!(back, w);
    }

    #[test]
    fn films_and_models_are_put_on_the_page() {
        let mut m = one_page();
        let mp4 = [0, 0, 0, 0x18, b'f', b't', b'y', b'p', b'i', b's', b'o', b'm', 0, 0, 0, 0];
        let b = |d: &[u8]| base64::engine::general_purpose::STANDARD.encode(d);
        add_media(&mut m, &json!({ "page": 0, "rect": [10, 10, 160, 90], "name": "clip.mp4", "data": b(&mp4) })).unwrap();
        add_media(&mut m, &json!({ "page": 0, "rect": [10, 120, 100, 100], "name": "part.u3d", "data": b(b"U3D\0rest") })).unwrap();
        assert!(add_media(&mut m, &json!({ "page": 0, "rect": [0, 0, 10, 10], "name": "x.txt", "data": b(b"hello") })).is_err());
        let list = read(&m);
        assert_eq!(list.len(), 2);
        assert_eq!((list[0]["kind"].as_str(), list[0]["mime"].as_str()), (Some("film"), Some("video/mp4")));
        assert_eq!(list[1]["kind"], json!("model"));
        assert_eq!(list[0]["rect"], json!([10.0, 10.0, 160.0, 90.0]));
        let (_, _, back) = file(&m, &json!({ "index": 0 })).unwrap();
        assert_eq!(back, mp4);
    }
}
