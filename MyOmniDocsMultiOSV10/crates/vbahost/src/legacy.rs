//! Macro projects in the binary files of 97-2003: a storage of its own in workbooks and documents, a
//! packed object of the record stream in presentations.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use vba::project::{extract, find_base, get_stream, implant, put_stream};

const BOOK: &str = "_VBA_PROJECT_CUR";
const DOC: &str = "Macros";
const MAX: u64 = 1 << 28;

/// The streams of a presentation.
const STREAM: &str = "/PowerPoint Document";
const USER: &str = "/Current User";

const DOCUMENT: u16 = 0x03E8;
const MASTER_LIST: u16 = 0x0FF0;
const DOC_INFO_LIST: u16 = 0x07D0;
const VBA_INFO: u16 = 0x03FF;
const VBA_INFO_ATOM: u16 = 0x0400;
const OLE_STORAGE: u16 = 0x1011;
const USER_EDIT: u16 = 0x0FF5;
const DIRECTORY: u16 = 0x1772;

/// The project of a binary file: the package folder it belongs to (xl, word, ppt) and its vbaProject.bin.
pub fn read(file: &[u8]) -> Option<(&'static str, Vec<u8>)> {
    if !file.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        return None;
    }
    match find_base(file).as_deref() {
        Some(BOOK) => return extract(file, BOOK).ok().map(|p| ("xl", p)),
        Some(DOC) => return extract(file, DOC).ok().map(|p| ("word", p)),
        _ => {}
    }
    Some(("ppt", Deck::open(file)?.project()?))
}

/// The file with the project in it; the file is one this app wrote.
pub fn write(file: &[u8], dir: &str, project: &[u8]) -> Result<Vec<u8>, String> {
    match dir {
        "xl" => implant(&sheetcore::io::xls_macro::with_project_flag(file)?, BOOK, project),
        "word" => implant(file, DOC, project),
        _ => Deck::open(file).ok_or("not a presentation")?.with_project(file, project),
    }
}

/// The app's own macros and the keys of macros, in a stream other programs leave alone.
const OWN: &str = "/MyOmniDocs Macros";
pub fn own_macros(file: &[u8]) -> Option<Vec<u8>> {
    get_stream(file, OWN)
}
pub fn with_own_macros(file: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    put_stream(file, OWN, data)
}

/// What kind of binary office file it is: xl, word, ppt.
pub fn kind(file: &[u8]) -> Option<&'static str> {
    if !file.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        return None;
    }
    [("/Workbook", "xl"), ("/Book", "xl"), ("/WordDocument", "word"), (STREAM, "ppt")].iter().find(|(s, _)| get_stream(file, s).is_some()).map(|x| x.1)
}

fn u32_at(d: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(d.get(at..at + 4)?.try_into().ok()?))
}

/// A record: version, instance, type, its data's range.
#[derive(Clone, Copy)]
struct Rec {
    ver: u8,
    inst: u16,
    kind: u16,
    from: usize,
    to: usize,
}

fn rec(d: &[u8], at: usize) -> Option<Rec> {
    let head = u32_at(d, at)?;
    let from = at + 8;
    let to = from.checked_add(u32_at(d, at + 4)? as usize).filter(|&e| e <= d.len())?;
    Some(Rec { ver: (head & 15) as u8, inst: (head >> 4 & 0xFFF) as u16, kind: (head >> 16) as u16, from, to })
}

fn kids(d: &[u8], r: Rec) -> Vec<Rec> {
    let mut out = Vec::new();
    let mut at = r.from;
    while let Some(k) = rec(d, at).filter(|k| k.to <= r.to) {
        out.push(k);
        at = k.to;
    }
    out
}

fn record(ver: u8, inst: u16, kind: u16, data: &[u8]) -> Vec<u8> {
    let mut out = (ver as u16 | inst << 4).to_le_bytes().to_vec();
    out.extend(kind.to_le_bytes());
    out.extend((data.len() as u32).to_le_bytes());
    out.extend(data);
    out
}

/// The record stream of a presentation with its table of objects.
struct Deck {
    data: Vec<u8>,
    user: Vec<u8>,
    /// Object id → place, the newest edit's.
    objects: BTreeMap<u32, usize>,
    document: u32,
    /// Where the newest edit is.
    edit: usize,
}

impl Deck {
    fn open(file: &[u8]) -> Option<Deck> {
        let data = get_stream(file, STREAM)?;
        let user = get_stream(file, USER)?;
        let edit = u32_at(&user, 16)? as usize;
        let mut d = Deck { data, user, objects: BTreeMap::new(), document: 0, edit };
        let (mut at, mut seen) = (edit, 0);
        while let Some(e) = rec(&d.data, at).filter(|r| r.kind == USER_EDIT && seen < 1000) {
            let words: Vec<u32> = (0..5).filter_map(|i| u32_at(&d.data[..e.to], e.from + i * 4)).collect();
            let &[_, _, last, directory, document] = words.as_slice() else { return None };
            if seen == 0 {
                d.document = document;
            }
            let list = rec(&d.data, directory as usize).filter(|r| r.kind == DIRECTORY)?;
            let mut p = list.from;
            while let Some(head) = u32_at(&d.data[..list.to], p) {
                p += 4;
                for k in 0..head >> 20 {
                    let Some(place) = u32_at(&d.data[..list.to], p) else { break };
                    d.objects.entry((head & 0xFFFFF) + k).or_insert(place as usize);
                    p += 4;
                }
            }
            seen += 1;
            if last == 0 || last as usize == at {
                break;
            }
            at = last as usize;
        }
        (d.document != 0).then_some(d)
    }

    fn object(&self, id: u32) -> Option<Rec> {
        rec(&self.data, *self.objects.get(&id)?)
    }

    fn project(&self) -> Option<Vec<u8>> {
        let d = &self.data;
        let doc = self.object(self.document).filter(|r| r.kind == DOCUMENT)?;
        let list = kids(d, doc).into_iter().find(|r| r.kind == DOC_INFO_LIST)?;
        let info = kids(d, list).into_iter().find(|r| r.kind == VBA_INFO)?;
        let atom = kids(d, info).into_iter().find(|r| r.kind == VBA_INFO_ATOM)?;
        let store = self.object(u32_at(d, atom.from)?).filter(|r| r.kind == OLE_STORAGE)?;
        let body = &d[store.from..store.to];
        if store.inst == 0 {
            return Some(body.to_vec());
        }
        let mut out = Vec::new();
        flate2::read::ZlibDecoder::new(body.get(4..)?).take(MAX).read_to_end(&mut out).ok()?;
        Some(out)
    }

    /// One more edit behind the others: the project, and the document record that names it.
    fn with_project(&self, file: &[u8], project: &[u8]) -> Result<Vec<u8>, String> {
        let d = &self.data;
        let doc = self.object(self.document).filter(|r| r.kind == DOCUMENT).ok_or("the presentation has no document record")?;
        let id = self.objects.keys().max().copied().unwrap_or(0) + 1;
        let mut atom = id.to_le_bytes().to_vec();
        atom.extend(1u32.to_le_bytes());
        atom.extend(2u32.to_le_bytes());
        let info = record(15, 1, VBA_INFO, &record(2, 0, VBA_INFO_ATOM, &atom));
        let parts = kids(d, doc);
        let whole = |r: &Rec| &d[r.from - 8..r.to];
        let mut body = Vec::new();
        let known = parts.iter().any(|r| r.kind == DOC_INFO_LIST);
        for p in &parts {
            if p.kind == DOC_INFO_LIST {
                let mut inner: Vec<u8> = kids(d, *p).iter().filter(|r| r.kind != VBA_INFO).flat_map(|r| whole(r).to_vec()).collect();
                inner.extend(&info);
                body.extend(record(p.ver, p.inst, p.kind, &inner));
                continue;
            }
            body.extend(whole(p));
            if !known && p.kind == MASTER_LIST && p.inst == 1 {
                body.extend(record(15, 0, DOC_INFO_LIST, &info));
            }
        }
        let mut z = flate2::write::ZlibEncoder::new((project.len() as u32).to_le_bytes().to_vec(), flate2::Compression::default());
        let packed = z.write_all(project).and_then(|()| z.finish()).map_err(|e| e.to_string())?;

        let mut out = d.clone();
        let doc_at = out.len() as u32;
        out.extend(record(doc.ver, doc.inst, DOCUMENT, &body));
        let store_at = out.len() as u32;
        out.extend(record(0, 1, OLE_STORAGE, &packed));
        let directory = out.len() as u32;
        let list: Vec<u8> = [self.document | 1 << 20, doc_at, id | 1 << 20, store_at].iter().flat_map(|w| w.to_le_bytes()).collect();
        out.extend(record(0, 0, DIRECTORY, &list));
        let edit_at = out.len() as u32;
        let last = rec(d, self.edit).ok_or("the presentation has no edit record")?;
        let mut edit = d[last.from..last.to].to_vec();
        if edit.len() < 24 || self.user.len() < 20 {
            return Err("the presentation has no edit record".into());
        }
        for (at, v) in [(8, self.edit as u32), (12, directory), (20, id)] {
            edit[at..at + 4].copy_from_slice(&v.to_le_bytes());
        }
        out.extend(record(last.ver, last.inst, USER_EDIT, &edit));
        let mut user = self.user.clone();
        user[16..20].copy_from_slice(&edit_at.to_le_bytes());
        put_stream(&put_stream(file, STREAM, &out)?, USER, &user)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use vba::project::Project;

    fn made(host: &str, names: &[&str]) -> Vec<u8> {
        Project::create(host, &names.iter().map(|n| n.to_string()).collect::<Vec<_>>(), 949).write().unwrap()
    }

    #[test]
    fn workbook_document_and_presentation() {
        let book = sheetcore::io::xls_write::write(&sheetcore::Workbook::new("en")).unwrap();
        let word = docscore::export::doc::write(&docscore::model::Document { blocks: vec![docscore::model::Block::para("p", "Text")], ..Default::default() }).unwrap();
        let pres: slidecore::model::Pres = serde_json::from_value(slidecore::api::call("slide.new", &json!({})).unwrap()).unwrap();
        let deck = slidecore::ppt_write::write(&pres).unwrap();
        for (file, dir, names) in [(book, "xl", vec!["ThisWorkbook", "Sheet1"]), (word, "word", vec!["ThisDocument"]), (deck, "ppt", vec![])] {
            assert_eq!((kind(&file), read(&file).is_none()), (Some(dir), true));
            let p = made(dir, &names);
            let full = write(&file, dir, &p).unwrap();
            let (d, back) = read(&full).unwrap();
            assert_eq!(d, dir);
            let modules = Project::read(&back).unwrap().modules.len();
            assert_eq!(modules, names.len());
            // Once more: the newer project counts.
            let again = write(&full, dir, &made(dir, &["ThisWorkbook", "A", "B"])).unwrap();
            assert_eq!(Project::read(&read(&again).unwrap().1).unwrap().modules.len(), 3);
            match dir {
                "ppt" => assert_eq!(slidecore::import("a.ppt", &again).unwrap().slides.len(), pres.slides.len()),
                "word" => assert!(serde_json::to_string(&docscore::import("a.doc", &again).unwrap()).unwrap().contains("Text")),
                _ => assert_eq!(sheetcore::io::xls_read::read(&again).unwrap().doc.sheets.len(), 1),
            }
        }
    }
}
