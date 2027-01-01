//! Build the mutable [`Model`] from a parsed (and, if needed, decrypted) file.

use crate::obj::{name, nums, Dict, Model, Obj, Stream};
use hayro::hayro_syntax::object::{MaybeRef, Object, ObjectIdentifier};
use hayro::hayro_syntax::page::Rotation;
use hayro::hayro_syntax::{Pdf, PdfVersion};
use std::collections::HashMap;

struct Loader<'a> {
    pdf: &'a Pdf,
    /// (number, generation) -> number in the model.
    ids: HashMap<(u32, i32), u32>,
    queue: Vec<(u32, i32)>,
    model: Model,
}

impl Loader<'_> {
    fn id_for(&mut self, num: u32, gen: i32) -> u32 {
        if let Some(&id) = self.ids.get(&(num, gen)) {
            return id;
        }
        // Keep the file's numbers where possible so annotation ids stay stable across saves.
        let id = if gen == 0 && num > 0 && !self.model.objs.contains_key(&num) {
            self.model.objs.insert(num, Obj::Null);
            num
        } else {
            self.model.alloc()
        };
        self.ids.insert((num, gen), id);
        self.queue.push((num, gen));
        id
    }

    fn conv_maybe(&mut self, m: MaybeRef<Object<'_>>) -> Obj {
        match m {
            MaybeRef::Ref(r) => Obj::Ref(self.id_for(r.obj_number, r.gen_number)),
            MaybeRef::NotRef(o) => self.conv(&o),
        }
    }

    fn conv_dict(&mut self, d: &hayro::hayro_syntax::object::Dict<'_>) -> Dict {
        let mut out = Dict::new();
        for (k, v) in d.entries() {
            let v = self.conv_maybe(v);
            out.0.push((k.as_ref().to_vec(), v));
        }
        out
    }

    fn conv(&mut self, o: &Object<'_>) -> Obj {
        match o {
            Object::Null(_) => Obj::Null,
            Object::Boolean(b) => Obj::Bool(*b),
            Object::Number(n) => {
                if n.to_string().contains(['.', 'e', 'E']) {
                    Obj::Real(n.as_f64())
                } else {
                    Obj::Int(n.as_i64())
                }
            }
            Object::String(s) => Obj::Str(s.as_bytes().to_vec()),
            Object::Name(n) => Obj::Name(n.as_ref().to_vec()),
            Object::Dict(d) => Obj::Dict(self.conv_dict(d)),
            Object::Array(a) => {
                let items: Vec<_> = a.raw_iter().collect();
                Obj::Array(items.into_iter().map(|m| self.conv_maybe(m)).collect())
            }
            Object::Stream(s) => {
                let mut dict = self.conv_dict(s.dict());
                dict.remove("Length");
                // Data is decrypted but still encoded; a crypt filter entry would be stale.
                if dict.name("Filter") == Some(b"Crypt") {
                    dict.remove("Filter");
                    dict.remove("DecodeParms");
                }
                Obj::Stream(Stream { dict, data: std::sync::Arc::new(s.raw_data().into_owned()) })
            }
        }
    }

    fn drain(&mut self) {
        while let Some((num, gen)) = self.queue.pop() {
            let id = self.ids[&(num, gen)];
            let obj = self.pdf.xref().get::<Object<'_>>(ObjectIdentifier::new(num, gen));
            let o = match obj {
                Some(o) => self.conv(&o),
                None => Obj::Null,
            };
            self.model.objs.insert(id, o);
        }
    }
}

/// Find the trailer's `/Info` reference (the parser does not expose it).
fn find_info_ref(data: &[u8]) -> Option<(u32, i32)> {
    let pos = data.windows(5).rposition(|w| w == b"/Info")?;
    let tail = &data[pos + 5..data.len().min(pos + 40)];
    let s = std::str::from_utf8(tail).ok().or_else(|| {
        let end = tail.iter().position(|&b| b >= 0x80).unwrap_or(tail.len());
        std::str::from_utf8(&tail[..end]).ok()
    })?;
    let mut it = s.split(|c: char| c.is_whitespace() || c == '/' || c == '>').filter(|t| !t.is_empty());
    let num: u32 = it.next()?.parse().ok()?;
    let gen: i32 = it.next()?.parse().ok()?;
    (it.next()? == "R").then_some((num, gen))
}

pub fn version_tuple(v: PdfVersion) -> (u8, u8) {
    match v {
        PdfVersion::Pdf10 => (1, 0),
        PdfVersion::Pdf11 => (1, 1),
        PdfVersion::Pdf12 => (1, 2),
        PdfVersion::Pdf13 => (1, 3),
        PdfVersion::Pdf14 => (1, 4),
        PdfVersion::Pdf15 => (1, 5),
        PdfVersion::Pdf16 => (1, 6),
        PdfVersion::Pdf17 => (1, 7),
        PdfVersion::Pdf20 => (2, 0),
    }
}

/// Copy every object reachable from the catalog, the info dictionary and the pages, and flatten the page tree.
pub fn load(pdf: &Pdf) -> Result<Model, String> {
    let mut l = Loader { pdf, ids: HashMap::new(), queue: Vec::new(), model: Model::default() };
    l.model.version = version_tuple(pdf.version());
    let root = pdf.xref().root_id();
    l.model.root = l.id_for(root.obj_number, root.gen_number);
    if let Some((n, g)) = find_info_ref(pdf.data().as_ref()) {
        if pdf.xref().get::<Object<'_>>(ObjectIdentifier::new(n, g)).and_then(|o| o.into_dict()).is_some() {
            l.model.info = Some(l.id_for(n, g));
        }
    }
    let mut pages = Vec::new();
    for page in pdf.pages().iter() {
        let pid = match page.raw().obj_id() {
            Some(id) => l.id_for(id.obj_number, id.gen_number),
            None => {
                let d = l.conv_dict(page.raw());
                l.model.add(d)
            }
        };
        let media = page.media_box();
        let crop = page.crop_box();
        let rot = match page.rotation() {
            Rotation::None => 0,
            Rotation::Horizontal => 90,
            Rotation::Flipped => 180,
            Rotation::FlippedHorizontal => 270,
        };
        pages.push((pid, [media.x0, media.y0, media.x1, media.y1], [crop.x0, crop.y0, crop.x1, crop.y1], rot));
    }
    l.drain();
    let mut m = l.model;
    if m.dict(m.root).is_none() {
        return Err("invalid PDF: no catalog".into());
    }
    if m.info.is_none() {
        // Rebuild the info dictionary from the parsed metadata when the reference could not be found.
        let md = pdf.metadata();
        let mut d = Dict::new();
        for (k, v) in [
            ("Title", &md.title),
            ("Author", &md.author),
            ("Subject", &md.subject),
            ("Keywords", &md.keywords),
            ("Creator", &md.creator),
            ("Producer", &md.producer),
        ] {
            if let Some(v) = v {
                d.set(k, Obj::Str(v.to_vec()));
            }
        }
        if !d.0.is_empty() {
            m.info = Some(m.add(d));
        }
    }

    // Materialize inherited attributes, then hang every page directly off one page tree node.
    let mut flat = Vec::new();
    for (pid, media, crop, rot) in pages {
        // A page the tree lists twice is shown twice: the second one is a page of its own.
        let pid = if flat.contains(&pid) {
            let copy = m.add(m.dict(pid).cloned().unwrap_or_default());
            if let Some(d) = m.dict_mut(copy) {
                d.remove("Annots");
            }
            copy
        } else {
            pid
        };
        let resources = inherited(&m, pid, "Resources").unwrap_or(Obj::Dict(Dict::new()));
        let Some(d) = m.dict_mut(pid) else { continue };
        d.set("Type", name("Page"));
        d.set("MediaBox", nums(&media));
        if crop != media {
            d.set("CropBox", nums(&crop));
        } else {
            d.remove("CropBox");
        }
        if rot != 0 {
            d.set("Rotate", rot as i64);
        } else {
            d.remove("Rotate");
        }
        d.set("Resources", resources);
        flat.push(pid);
    }
    let pages_root = m.add(Dict::new().with("Type", name("Pages")));
    m.pages_root = pages_root;
    m.pages = flat;
    let root = m.root;
    if let Some(c) = m.dict_mut(root) {
        c.set("Type", name("Catalog"));
        c.set("Pages", Obj::Ref(pages_root));
    }
    m.sync_pages();
    Ok(m)
}

fn inherited(m: &Model, pid: u32, key: &str) -> Option<Obj> {
    let mut cur = pid;
    for _ in 0..64 {
        let d = m.dict(cur)?;
        if let Some(v) = d.get(key) {
            return Some(v.clone());
        }
        cur = d.get("Parent")?.as_ref_id()?;
    }
    None
}
