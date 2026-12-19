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
