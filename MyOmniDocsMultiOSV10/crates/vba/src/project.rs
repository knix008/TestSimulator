//! A macro project as files keep it (`vbaProject.bin`, or a storage inside a 97-2003 document):
//! read into modules with their sources, changed, and written back.
//!
//! Writing keeps every stream it does not understand (form designers, references). The compiled
//! cache of the program that wrote the file is left out, as the format allows: the version in the
//! `_VBA_PROJECT` stream says "no cache", so every reader compiles the sources again.

use crate::ovba::{compress, decompress};
use encoding_rs::Encoding;
use sha1::{Digest, Sha1};
use std::io::{Cursor, Read, Write};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModuleKind {
    /// A standard module.
    Module,
    Class,
    /// Belongs to the document, a sheet or the workbook.
    Document,
    /// A user form (its designer is a storage of its own).
    Form,
}

impl ModuleKind {
    pub fn id(self) -> &'static str {
        match self {
            ModuleKind::Module => "module",
            ModuleKind::Class => "class",
            ModuleKind::Document => "document",
            ModuleKind::Form => "form",
        }
    }
    pub fn parse(id: &str) -> ModuleKind {
        match id {
            "class" => ModuleKind::Class,
            "document" => ModuleKind::Document,
            "form" => ModuleKind::Form,
            _ => ModuleKind::Module,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Module {
    pub name: String,
    stream: String,
    pub kind: ModuleKind,
    /// The whole text, `Attribute` lines included, lines ended by CR LF.
    pub source: String,
    pub private: bool,
    pub read_only: bool,
    doc: String,
    help: u32,
}

/// What a project's protection says.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Protection {
    /// The sources are shown only after the password.
    pub locked: bool,
    salt: [u8; 4],
    hash: [u8; 20],
    has_password: bool,
}

#[derive(Debug, Clone)]
pub struct Project {
    pub name: String,
    pub code_page: u16,
    pub modules: Vec<Module>,
    pub protection: Protection,
    /// The project carried a digital signature inside its own container.
    pub signed: bool,
    /// Every stream (path with `/`, without the leading one) as read.
    streams: Vec<(String, Vec<u8>)>,
    storages: Vec<String>,
    /// The `dir` records before the modules (project information and references), as read.
    info: Vec<(u16, Vec<u8>)>,
    /// The `PROJECT` stream's text.
    text: String,
}

/// The encoding of a code page (949 → Korean, 932 → Japanese…); 1252 when unknown.
pub fn encoding_of(code_page: u16) -> &'static Encoding {
    use encoding_rs::*;
    match code_page {
        949 | 51949 | 1361 => EUC_KR,
        932 => SHIFT_JIS,
        936 => GBK,
        54936 => GB18030,
        950 => BIG5,
        874 => WINDOWS_874,
        1250 => WINDOWS_1250,
        1251 => WINDOWS_1251,
        1253 => WINDOWS_1253,
        1254 => WINDOWS_1254,
        1255 => WINDOWS_1255,
        1256 => WINDOWS_1256,
        1257 => WINDOWS_1257,
        1258 => WINDOWS_1258,
        10000 => MACINTOSH,
        65001 => UTF_8,
        _ => WINDOWS_1252,
    }
}

pub fn decode(bytes: &[u8], code_page: u16) -> String {
    encoding_of(code_page).decode_without_bom_handling(bytes).0.into_owned()
}

/// Text in a code page; a character it cannot hold becomes `?`.
pub fn encode(text: &str, code_page: u16) -> Vec<u8> {
    let enc = encoding_of(code_page);
    let (bytes, _, lossy) = enc.encode(text);
    if !lossy {
        return bytes.into_owned();
    }
    let mut out = Vec::with_capacity(text.len());
    let mut buf = [0u8; 4];
    for c in text.chars() {
        let (b, _, bad) = enc.encode(c.encode_utf8(&mut buf));
        if bad {
            out.push(b'?');
        } else {
            out.extend_from_slice(&b);
        }
    }
    out
}

fn utf16(text: &str) -> Vec<u8> {
    text.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

fn from_utf16(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
    String::from_utf16_lossy(&units)
}

/// Splits a decompressed `dir` stream into its records.
fn records(data: &[u8]) -> Vec<(u16, Vec<u8>)> {
    let mut out = Vec::new();
    let mut at = 0;
    while at + 6 <= data.len() {
        let id = u16::from_le_bytes([data[at], data[at + 1]]);
        let mut size = u32::from_le_bytes([data[at + 2], data[at + 3], data[at + 4], data[at + 5]]) as usize;
        if id == 0x0009 {
            // The version record's size field says 4, its data is 6 bytes long.
            size = 6;
        }
        at += 6;
        let end = at.saturating_add(size).min(data.len());
        out.push((id, data[at..end].to_vec()));
        at = end;
    }
    out
}

fn put_record(out: &mut Vec<u8>, id: u16, data: &[u8]) {
    out.extend_from_slice(&id.to_le_bytes());
    let size = if id == 0x0009 { 4 } else { data.len() as u32 };
    out.extend_from_slice(&size.to_le_bytes());
    out.extend_from_slice(data);
}

/// Path → bytes of every stream, and the storages.
type Tree = (Vec<(String, Vec<u8>)>, Vec<String>);

fn read_tree(file: &mut cfb::CompoundFile<Cursor<&[u8]>>, base: &str) -> Result<Tree, String> {
    let mut streams = Vec::new();
    let mut storages = Vec::new();
    let root = format!("/{base}");
    let entries: Vec<(String, bool)> = file.walk_storage(&root).map_err(|e| e.to_string())?.map(|e| (e.path().to_string_lossy().replace('\\', "/"), e.is_stream())).collect();
    for (path, is_stream) in entries {
        let rel = path.trim_start_matches('/').strip_prefix(base).unwrap_or("").trim_start_matches('/').to_string();
        if rel.is_empty() {
            continue;
        }
        if is_stream {
            let mut data = Vec::new();
            file.open_stream(&path).map_err(|e| e.to_string())?.read_to_end(&mut data).map_err(|e| e.to_string())?;
            streams.push((rel, data));
        } else {
            storages.push(rel);
        }
    }
    Ok((streams, storages))
}

/// Where a compound file keeps its macro project: "" (a vbaProject.bin), `_VBA_PROJECT_CUR` (a
/// 97-2003 workbook) or `Macros` (a 97-2003 document).
pub fn find_base(bytes: &[u8]) -> Option<String> {
    let file = cfb::CompoundFile::open(Cursor::new(bytes)).ok()?;
    ["", "_VBA_PROJECT_CUR", "Macros"].iter().find(|b| file.is_stream(if b.is_empty() { "/VBA/dir".to_string() } else { format!("/{b}/VBA/dir") })).map(|b| b.to_string())
}

/// The project of a compound file as a vbaProject.bin of its own.
pub fn extract(bytes: &[u8], base: &str) -> Result<Vec<u8>, String> {
    let mut file = cfb::CompoundFile::open(Cursor::new(bytes)).map_err(|e| format!("macro project: {e}"))?;
    let (streams, storages) = read_tree(&mut file, base)?;
    write_tree(None, "", &streams, &storages)
}

/// Puts a vbaProject.bin into a compound file under `base` (an older one there is replaced).
pub fn implant(bytes: &[u8], base: &str, project: &[u8]) -> Result<Vec<u8>, String> {
    let mut file = cfb::CompoundFile::open(Cursor::new(project)).map_err(|e| format!("macro project: {e}"))?;
    let (streams, storages) = read_tree(&mut file, "")?;
    write_tree(Some(bytes), base, &streams, &storages)
}

fn write_tree(into: Option<&[u8]>, base: &str, streams: &[(String, Vec<u8>)], storages: &[String]) -> Result<Vec<u8>, String> {
    let err = |e: std::io::Error| format!("macro project: {e}");
    let mut file = match into {
        // Version 3 (512-byte sectors): what every office program writes.
        None => cfb::CompoundFile::create_with_version(cfb::Version::V3, Cursor::new(Vec::new())).map_err(err)?,
        Some(bytes) => {
            let mut f = cfb::CompoundFile::open(Cursor::new(bytes.to_vec())).map_err(err)?;
            let root = format!("/{base}");
            if f.exists(&root) {
                f.remove_storage_all(&root).map_err(err)?;
            }
            f
        }
    };
    let prefix = if base.is_empty() { String::new() } else { format!("/{base}") };
    if !prefix.is_empty() {
        file.create_storage_all(&prefix).map_err(err)?;
    }
    for s in storages {
        file.create_storage_all(format!("{prefix}/{s}")).map_err(err)?;
    }
    for (path, data) in streams {
        let full = format!("{prefix}/{path}");
        if let Some((dir, _)) = full.rsplit_once('/') {
            if !dir.is_empty() {
                file.create_storage_all(dir).map_err(err)?;
            }
        }
        file.create_stream(&full).map_err(err)?.write_all(data).map_err(err)?;
    }
    file.flush().map_err(err)?;
    Ok(file.into_inner().into_inner())
}

/// Puts one stream into a compound file (made, or replaced).
pub fn put_stream(bytes: &[u8], path: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let err = |e: std::io::Error| format!("compound file: {e}");
    let mut f = cfb::CompoundFile::open(Cursor::new(bytes.to_vec())).map_err(err)?;
    f.create_stream(path).map_err(err)?.write_all(data).map_err(err)?;
    f.flush().map_err(err)?;
    Ok(f.into_inner().into_inner())
}

/// Reads one stream of a compound file.
pub fn get_stream(bytes: &[u8], path: &str) -> Option<Vec<u8>> {
    let mut f = cfb::CompoundFile::open(Cursor::new(bytes)).ok()?;
    let mut data = Vec::new();
    f.open_stream(path).ok()?.read_to_end(&mut data).ok()?;
    Some(data)
}

// ───────────────────────── the scrambled values of the PROJECT stream

fn unscramble(hex: &str) -> Option<Vec<u8>> {
    let bytes: Vec<u8> = (0..hex.len() / 2).filter_map(|i| u8::from_str_radix(hex.get(i * 2..i * 2 + 2)?, 16).ok()).collect();
    if bytes.len() < 7 {
        return None;
    }
    let seed = bytes[0];
    let (mut enc2, mut enc1) = (bytes[1], bytes[2]);
    let mut plain1 = seed ^ bytes[2];
    let mut out = Vec::new();
    for &b in &bytes[3..] {
        let v = b ^ enc2.wrapping_add(plain1);
        enc2 = enc1;
        enc1 = b;
        plain1 = v;
        out.push(v);
    }
    let skip = (seed & 6) as usize / 2;
    let len = u32::from_le_bytes(out.get(skip..skip + 4)?.try_into().ok()?) as usize;
    out.get(skip + 4..(skip + 4).checked_add(len)?).map(<[u8]>::to_vec)
}

fn scramble(data: &[u8], project_id: &str, seed: u8) -> String {
    let key = project_id.bytes().fold(0u8, u8::wrapping_add);
    let mut bytes = vec![seed, seed ^ 2, seed ^ key];
    let (mut enc2, mut enc1) = (bytes[1], bytes[2]);
    let mut plain1 = key;
    let skip = (seed & 6) as usize / 2;
    let mut plain = vec![7u8; skip];
    plain.extend_from_slice(&(data.len() as u32).to_le_bytes());
    plain.extend_from_slice(data);
    for v in plain {
        let b = v ^ enc2.wrapping_add(plain1);
        enc2 = enc1;
        enc1 = b;
        plain1 = v;
        bytes.push(b);
    }
    bytes.iter().map(|b| format!("{b:02X}")).collect()
}

fn project_value<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    text.lines().find_map(|l| l.strip_prefix(key)?.strip_prefix('=')).map(|v| v.trim().trim_matches('"'))
}

fn read_protection(text: &str) -> Protection {
    let mut p = Protection::default();
    if let Some(state) = project_value(text, "CMG").and_then(unscramble) {
        p.locked = state.first().is_some_and(|b| b & 7 != 0);
    }
    if let Some(h) = project_value(text, "DPB").and_then(unscramble).filter(|h| h.len() == 29 && h[0] == 0xFF) {
        let nulls = u32::from_le_bytes([h[1], h[2], h[3], 0]);
        for i in 0..4 {
            p.salt[i] = if nulls >> i & 1 == 0 { 0 } else { h[4 + i] };
        }
        for i in 0..20 {
            p.hash[i] = if nulls >> (4 + i) & 1 == 0 { 0 } else { h[8 + i] };
        }
        p.has_password = true;
        p.locked = true;
    }
    p
}

/// One module as an editor sends it back: its name now, its name before ("" for a new one), its
/// kind and the code (without the hidden attributes).
#[derive(Debug, Clone)]
pub struct Edited {
    pub name: String,
    pub was: String,
    pub kind: ModuleKind,
    pub code: String,
}

impl Project {
    /// Reads a `vbaProject.bin`.
    pub fn read(bytes: &[u8]) -> Result<Project, String> {
        let mut file = cfb::CompoundFile::open(Cursor::new(bytes)).map_err(|e| format!("macro project: {e}"))?;
        let (streams, storages) = read_tree(&mut file, "")?;
        let get = |name: &str| streams.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, d)| d.as_slice());
        let dir = decompress(get("VBA/dir").ok_or("macro project: no dir stream")?)?;
        let recs = records(&dir);
        let code_page = recs.iter().find(|(id, _)| *id == 0x0003).and_then(|(_, d)| Some(u16::from_le_bytes([*d.first()?, *d.get(1)?]))).unwrap_or(1252);
        let name = recs.iter().find(|(id, _)| *id == 0x0004).map(|(_, d)| decode(d, code_page)).unwrap_or_default();
        let split = recs.iter().position(|(id, _)| *id == 0x000F).unwrap_or(recs.len());
        let info = recs[..split].to_vec();
        let text = get("PROJECT").map(|d| decode(d, code_page)).unwrap_or_default();

        let mut modules: Vec<Module> = Vec::new();
        let mut cur: Option<(Module, u32, bool)> = None;
        for (id, d) in &recs[split..] {
            if *id == 0x0019 {
                let name = decode(d, code_page);
                cur = Some((Module { stream: name.clone(), name, kind: ModuleKind::Module, source: String::new(), private: false, read_only: false, doc: String::new(), help: 0 }, 0, false));
                continue;
            }
            let long = d.get(..4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(0);
            if *id == 0x002B {
                let Some((mut m, offset, classy)) = cur.take() else { continue };
                let data = get(&format!("VBA/{}", m.stream)).unwrap_or(&[]);
                let packed = data.get(offset as usize..).unwrap_or(&[]);
                // A wrong offset (some writers): the source is the last container in the stream.
                let plain = match decompress(packed) {
                    Ok(p) => p,
                    Err(_) if data.is_empty() => Vec::new(),
                    Err(e) => find_container(data).ok_or(e)?,
                };
                m.source = normal_lines(decode(&plain, code_page).trim_end_matches('\0'));
                m.kind = kind_of(&text, &m.name, classy);
                modules.push(m);
                continue;
            }
            let Some((m, offset, classy)) = cur.as_mut() else { continue };
            match id {
                0x0047 => m.name = from_utf16(d),
                0x001A => m.stream = decode(d, code_page),
                0x0032 => m.stream = from_utf16(d),
                0x001C => m.doc = decode(d, code_page),
                0x001E => m.help = long,
                0x0031 => *offset = long,
                0x0022 => *classy = true,
                0x0025 => m.read_only = true,
                0x0028 => m.private = true,
                _ => {}
            }
        }
        let signed = streams.iter().any(|(n, _)| n.contains("DigitalSignature"));
        Ok(Project { name, code_page, modules, protection: read_protection(&text), signed, streams, storages, info, text })
    }

    /// Whether `password` opens a protected project.
    pub fn check_password(&self, password: &str) -> bool {
        if !self.protection.has_password {
            return !self.protection.locked;
        }
        let mut h = Sha1::new();
        h.update(encode(password, self.code_page));
        h.update(self.protection.salt);
        h.finalize().as_slice() == self.protection.hash
    }

    /// A new project for a document of `host` (xl, word, ppt) whose document modules have these
    /// names (the first one is the workbook's or the document's, the rest the sheets').
    pub fn create(host: &str, documents: &[String], code_page: u16) -> Project {
        let mut info: Vec<(u16, Vec<u8>)> = vec![
            (0x0001, 3u32.to_le_bytes().to_vec()),
            (0x0002, 0x409u32.to_le_bytes().to_vec()),
            (0x0014, 0x409u32.to_le_bytes().to_vec()),
            (0x0003, code_page.to_le_bytes().to_vec()),
            (0x0004, b"VBAProject".to_vec()),
            (0x0005, vec![]),
            (0x0040, vec![]),
            (0x0006, vec![]),
            (0x003D, vec![]),
            (0x0007, vec![0; 4]),
            (0x0008, vec![0; 4]),
        ];
        let mut version = 0x5F0A_29C3u32.to_le_bytes().to_vec();
        version.extend_from_slice(&3u16.to_le_bytes());
        info.push((0x0009, version));
        info.push((0x000C, vec![]));
        info.push((0x003C, vec![]));
        let mut reference = |name: &str, libid: &str| {
            info.push((0x0016, name.as_bytes().to_vec()));
            info.push((0x003E, utf16(name)));
            let mut d = (libid.len() as u32).to_le_bytes().to_vec();
            d.extend_from_slice(libid.as_bytes());
            d.extend_from_slice(&[0; 6]);
            info.push((0x000D, d));
        };
        reference("stdole", "*\\G{00020430-0000-0000-C000-000000000046}#2.0#0#C:\\Windows\\System32\\stdole2.tlb#OLE Automation");
        reference("Office", "*\\G{2DF8D04C-5BFA-101B-BDE5-00AA0044DE52}#2.0#0#C:\\Program Files\\Common Files\\Microsoft Shared\\OFFICE16\\MSO.DLL#Microsoft Office 16.0 Object Library");
        let id = "{8E2B4F60-1C5D-4A7E-9B36-5D0F7C21A948}";
        let text = format!(
            "ID=\"{id}\"\r\nName=\"VBAProject\"\r\nHelpContextID=\"0\"\r\nVersionCompatible32=\"393222000\"\r\nCMG=\"{}\"\r\nDPB=\"{}\"\r\nGC=\"{}\"\r\n\r\n[Host Extender Info]\r\n&H00000001={{3832D640-CF90-11CF-8E43-00A0C911005A}};VBE;&H00000000\r\n\r\n[Workspace]\r\n",
            scramble(&[0; 4], id, 0x41),
            scramble(&[0], id, 0x83),
            scramble(&[0xFF], id, 0xC5),
        );
        let mut p = Project { name: "VBAProject".into(), code_page, modules: vec![], protection: Protection::default(), signed: false, streams: vec![], storages: vec!["VBA".into()], info, text };
        for (i, d) in documents.iter().enumerate() {
            p.add_document(d, host, i == 0);
        }
        p
    }

    /// Adds a document module (a sheet added after the project was made gets one).
    pub fn add_document(&mut self, name: &str, host: &str, main: bool) {
        let base = match (host, main) {
            ("xl", true) => "0{00020819-0000-0000-C000-000000000046}",
            ("xl", false) => "0{00020820-0000-0000-C000-000000000046}",
            ("word", _) => "1Normal.ThisDocument",
            _ => "0{91493441-5A91-11CF-8700-00AA0060263B}",
        };
        let source = format!(
            "Attribute VB_Name = \"{name}\"\r\nAttribute VB_Base = \"{base}\"\r\nAttribute VB_GlobalNameSpace = False\r\nAttribute VB_Creatable = False\r\nAttribute VB_PredeclaredId = True\r\nAttribute VB_Exposed = True\r\nAttribute VB_TemplateDerived = {}\r\nAttribute VB_Customizable = True\r\n",
            if host == "word" { "True" } else { "False" }
        );
        self.modules.push(Module { name: name.into(), stream: name.into(), kind: ModuleKind::Document, source, private: false, read_only: false, doc: String::new(), help: 0 });
    }

    /// Adds a user form: its code, and its designer's streams (`f`, `o`).
    pub fn add_form(&mut self, name: &str, code: &str, designer: Vec<(String, Vec<u8>)>) {
        let header = format!(
            "Attribute VB_Name = \"{name}\"\r\nAttribute VB_Base = \"0{{FCFB3D2A-A0FA-1068-A738-08002B3371B5}}\"\r\nAttribute VB_GlobalNameSpace = False\r\nAttribute VB_Creatable = False\r\nAttribute VB_PredeclaredId = True\r\nAttribute VB_Exposed = False\r\nAttribute VB_TemplateDerived = False\r\nAttribute VB_Customizable = False\r\n"
        );
        self.modules.push(Module { name: name.into(), stream: name.into(), kind: ModuleKind::Form, source: join_source(&header, code, name), private: false, read_only: false, doc: String::new(), help: 0 });
        self.storages.push(name.into());
        self.streams.extend(designer.into_iter().map(|(s, d)| (format!("{name}/{s}"), d)));
    }

    /// The module of a new form, with type numbers no other form has.
    fn new_form(&self, name: &str) -> Module {
        let mut h = Sha1::new();
        h.update(self.text.as_bytes());
        h.update(name.as_bytes());
        h.update(self.modules.iter().flat_map(|m| m.source.bytes()).collect::<Vec<u8>>());
        let one = h.finalize();
        let mut h = Sha1::new();
        h.update(one);
        let two = h.finalize();
        let id = |b: &[u8]| {
            let x: String = b[..16].iter().map(|b| format!("{b:02X}")).collect();
            format!("{{{}-{}-4{}-A{}-{}}}", &x[..8], &x[8..12], &x[13..16], &x[17..20], &x[20..32])
        };
        let source = format!(
            "Attribute VB_Name = \"{name}\"\r\nAttribute VB_Base = \"0{}{}\"\r\nAttribute VB_GlobalNameSpace = False\r\nAttribute VB_Creatable = False\r\nAttribute VB_PredeclaredId = True\r\nAttribute VB_Exposed = False\r\nAttribute VB_TemplateDerived = False\r\nAttribute VB_Customizable = False\r\n",
            id(&one), id(&two)
        );
        Module { name: name.into(), stream: name.into(), kind: ModuleKind::Form, source, private: false, read_only: false, doc: String::new(), help: 0 }
    }
    fn rename_designer(&mut self, was: &str, name: &str) {
        let top = |path: &str| path.split('/').next().unwrap_or("").eq_ignore_ascii_case(was);
        for (path, _) in &mut self.streams {
            if top(path) && path.contains('/') {
                *path = format!("{name}{}", &path[was.len()..]);
            }
        }
        for s in &mut self.storages {
            if top(s) {
                *s = format!("{name}{}", &s[was.len()..]);
            }
        }
    }
    /// Puts a form's designer in: these streams (below the form's storage) take the place of those
    /// there. `folders` are the storages in use; what lies in others goes.
    pub fn set_designer(&mut self, form: &str, files: Vec<(String, Vec<u8>)>, folders: &[String]) {
        let top = format!("{form}/");
        let below = |path: &str| -> Option<String> { path.get(..top.len()).filter(|t| t.eq_ignore_ascii_case(&top)).map(|_| path[top.len()..].to_string()) };
        let used = |rest: &str| match rest.rfind('/') { Some(i) => folders.iter().any(|f| rest[..=i].eq_ignore_ascii_case(f) || (rest.len() > f.len() && rest[..f.len()].eq_ignore_ascii_case(f) && !rest[f.len()..].starts_with('i'))), None => true };
        self.streams.retain(|(p, _)| below(p).is_none_or(|rest| used(&rest) && !files.iter().any(|(n, _)| n.eq_ignore_ascii_case(&rest))));
        self.storages.retain(|s| !s.eq_ignore_ascii_case(form) && below(s).is_none());
        self.storages.push(form.into());
        self.storages.extend(folders.iter().map(|f| format!("{form}/{}", f.trim_end_matches('/'))));
        self.streams.extend(files.into_iter().map(|(n, d)| (format!("{form}/{n}"), d)));
        self.need_forms_library();
    }
    /// Code with forms refers to the library of their controls.
    fn need_forms_library(&mut self) {
        let there = self.info.iter().any(|(id, d)| match id { 0x0016 | 0x003E => decode(d, 1252).replace('\0', "").eq_ignore_ascii_case("MSForms"), _ => false });
        if !there {
            let libid = "*\\G{0D452EE1-E08F-101A-852E-02608C4D0BB4}#2.0#0#C:\\Windows\\SysWOW64\\FM20.DLL#Microsoft Forms 2.0 Object Library";
            self.info.push((0x0016, b"MSForms".to_vec()));
            self.info.push((0x003E, utf16("MSForms")));
            let mut d = (libid.len() as u32).to_le_bytes().to_vec();
            d.extend_from_slice(libid.as_bytes());
            d.extend_from_slice(&[0; 6]);
            self.info.push((0x000D, d));
        }
        if !self.text.lines().any(|l| l.starts_with("Package=")) {
            let line = "Package={AC9F2F90-E877-11CE-9F68-00AA00574A4F}\r\n";
            let at = self.text.find('\n').map_or(0, |i| i + 1);
            self.text.insert_str(at, line);
        }
    }

    /// Takes away the document modules of sheets that are gone (`names`: those still there).
    pub fn keep_documents(&mut self, names: &[String]) {
        self.modules.retain(|m| m.kind != ModuleKind::Document || names.iter().any(|n| n.eq_ignore_ascii_case(&m.name)));
    }

    /// Puts edited modules in place of the ones there. Document modules can be edited, not added,
    /// renamed or removed; a new form gets its designer with `set_designer`.
    pub fn set_modules(&mut self, list: &[Edited]) -> Result<(), String> {
        let mut out: Vec<Module> = Vec::new();
        for e in list {
            let name = &e.name;
            if !valid_name(name) {
                return Err(format!("not a module name: {name}"));
            }
            if out.iter().any(|m| m.name.eq_ignore_ascii_case(name)) {
                return Err(format!("two modules named {name}"));
            }
            let old = self.modules.iter().find(|m| !e.was.is_empty() && m.name.eq_ignore_ascii_case(&e.was));
            match old {
                Some(old) => {
                    let old = old.clone();
                    let mut m = old.clone();
                    if m.kind != ModuleKind::Document && m.name != *name {
                        if m.kind == ModuleKind::Form {
                            self.rename_designer(&m.name.clone(), name);
                        }
                        m.name = name.clone();
                        m.stream = name.clone();
                    }
                    m.source = join_source(&old.source, &e.code, &m.name);
                    out.push(m);
                }
                None if e.kind == ModuleKind::Form => {
                    let mut m = self.new_form(name);
                    m.source = join_source(&m.source, &e.code, name);
                    out.push(m);
                }
                None => {
                    let kind = if e.kind == ModuleKind::Class { ModuleKind::Class } else { ModuleKind::Module };
                    out.push(Module { name: name.clone(), stream: name.clone(), kind, source: join_source(&new_header(kind, name), &e.code, name), private: false, read_only: false, doc: String::new(), help: 0 });
                }
            }
        }
        // A document module never goes away with an edit.
        for m in &self.modules {
            if m.kind == ModuleKind::Document && !out.iter().any(|o| o.name == m.name) {
                out.push(m.clone());
            }
        }
        self.modules = out;
        Ok(())
    }

    /// A code page that has every character of the sources: the project's own when it can, else another
    /// one. Gives the characters no page has together with the rest ("" when nothing is lost).
    pub fn fit_code_page(&mut self) -> String {
        const PAGES: [u16; 14] = [949, 932, 936, 950, 1252, 1250, 1251, 1253, 1254, 1257, 874, 1255, 1256, 1258];
        let all: std::collections::BTreeSet<char> = self.modules.iter().flat_map(|m| [&m.source, &m.name, &m.stream, &m.doc]).chain([&self.name]).flat_map(|t| t.chars()).filter(|c| !c.is_ascii()).collect();
        let text: String = all.iter().collect();
        let missing = |cp: u16| -> String { let mut b = [0u8; 4]; all.iter().filter(|c| encoding_of(cp).encode(c.encode_utf8(&mut b)).2).collect() };
        let lost = missing(self.code_page);
        // What was written in the old page outside the modules stays as it is, so it has to be plain.
        let sized = |d: &[u8], at: usize| -> (bool, usize) {
            let n = d.get(at..at + 4).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize);
            (d.get(at + 4..at.saturating_add(4).saturating_add(n)).is_some_and(|t| t.is_ascii()), at.saturating_add(4).saturating_add(n))
        };
        let plain = self.info.iter().all(|(id, d)| match id {
            0x0004 | 0x0005 | 0x0006 | 0x000C | 0x0016 | 0x0033 => d.is_ascii(),
            0x000D | 0x002F => sized(d, 0).0,
            0x000E => { let (a, next) = sized(d, 0); a && sized(d, next).0 }
            _ => true,
        }) && self.streams.iter().filter(|(p, _)| p.ends_with("VBFrame")).all(|(_, d)| d.is_ascii());
        if lost.is_empty() || !plain {
            return lost;
        }
        match PAGES.into_iter().find(|cp| !encoding_of(*cp).encode(&text).2) {
            Some(cp) => {
                self.code_page = cp;
                for (id, d) in &mut self.info {
                    if *id == 0x0003 {
                        *d = cp.to_le_bytes().to_vec();
                    }
                }
                String::new()
            }
            None => lost,
        }
    }

    /// Writes the project as a `vbaProject.bin`, without any compiled cache or signature.
    pub fn write(&self) -> Result<Vec<u8>, String> {
        let cp = self.code_page;
        let mut dir = Vec::new();
        for (id, d) in &self.info {
            put_record(&mut dir, *id, d);
        }
        put_record(&mut dir, 0x000F, &(self.modules.len() as u16).to_le_bytes());
        put_record(&mut dir, 0x0013, &0xFFFFu16.to_le_bytes());
        for m in &self.modules {
            put_record(&mut dir, 0x0019, &encode(&m.name, cp));
            put_record(&mut dir, 0x0047, &utf16(&m.name));
            put_record(&mut dir, 0x001A, &encode(&m.stream, cp));
            put_record(&mut dir, 0x0032, &utf16(&m.stream));
            put_record(&mut dir, 0x001C, &encode(&m.doc, cp));
            put_record(&mut dir, 0x0048, &utf16(&m.doc));
            put_record(&mut dir, 0x0031, &[0; 4]);
            put_record(&mut dir, 0x001E, &m.help.to_le_bytes());
            put_record(&mut dir, 0x002C, &0xFFFFu16.to_le_bytes());
            put_record(&mut dir, if m.kind == ModuleKind::Module { 0x0021 } else { 0x0022 }, &[]);
            if m.read_only {
                put_record(&mut dir, 0x0025, &[]);
            }
            if m.private {
                put_record(&mut dir, 0x0028, &[]);
            }
            put_record(&mut dir, 0x002B, &[]);
        }
        put_record(&mut dir, 0x0010, &[]);

        let mut streams: Vec<(String, Vec<u8>)> = vec![("VBA/dir".into(), compress(&dir)), ("VBA/_VBA_PROJECT".into(), vec![0xCC, 0x61, 0xFF, 0xFF, 0, 0, 0])];
        for m in &self.modules {
            streams.push((format!("VBA/{}", m.stream), compress(&encode(&m.source, cp))));
        }
        streams.push(("PROJECT".into(), encode(&self.project_text(), cp)));
        let mut wm = Vec::new();
        for m in &self.modules {
            wm.extend(encode(&m.name, cp));
            wm.push(0);
            wm.extend(utf16(&m.name));
            wm.extend([0, 0]);
        }
        wm.extend([0, 0]);
        streams.push(("PROJECTwm".into(), wm));
        // Everything else (form designers, licences) as it was; designers of removed forms go.
        let forms: Vec<&str> = self.modules.iter().filter(|m| m.kind == ModuleKind::Form).map(|m| m.name.as_str()).collect();
        let keep = |path: &str| {
            let top = path.split('/').next().unwrap_or("");
            !top.eq_ignore_ascii_case("VBA") && !top.contains("DigitalSignature") && (!path.contains('/') || forms.iter().any(|f| f.eq_ignore_ascii_case(top)))
        };
        for (path, data) in &self.streams {
            if keep(path) && !matches!(path.to_ascii_uppercase().as_str(), "PROJECT" | "PROJECTWM") {
                streams.push((path.clone(), data.clone()));
            }
        }
        let storages: Vec<String> = self.storages.iter().filter(|s| keep(&format!("{s}/x")) || s.eq_ignore_ascii_case("VBA")).cloned().collect();
        write_tree(None, "", &streams, &storages)
    }

    /// The `PROJECT` text with a line for each module there is now.
    fn project_text(&self) -> String {
        let module_lines = self.modules.iter().map(|m| match m.kind {
            ModuleKind::Module => format!("Module={}", m.name),
            ModuleKind::Class => format!("Class={}", m.name),
            ModuleKind::Document => format!("Document={}/&H00000000", m.name),
            ModuleKind::Form => format!("BaseClass={}", m.name),
        });
        let mut lines: Vec<String> = Vec::new();
        let mut section = String::new();
        let mut placed = false;
        for line in self.text.lines() {
            if line.starts_with('[') {
                section = line.trim().to_string();
            }
            let key = line.split('=').next().unwrap_or("");
            if section.is_empty() && matches!(key, "Module" | "Class" | "Document" | "BaseClass") {
                continue;
            }
            // A window position of a module that is gone.
            if section == "[Workspace]" && line.contains('=') && !self.modules.iter().any(|m| m.name == key) {
                continue;
            }
            lines.push(line.to_string());
            if !placed && key == "ID" {
                lines.extend(module_lines.clone());
                placed = true;
            }
        }
        if !placed {
            lines.splice(0..0, module_lines);
        }
        let mut out = lines.join("\r\n");
        out.push_str("\r\n");
        out
    }

    /// A stream of a form's designer (`f`, `o`, `\u{3}VBFrame`…), also inside its nested storages.
    pub fn designer(&self, form: &str, stream: &str) -> Option<&[u8]> {
        let path = format!("{form}/{stream}");
        self.streams.iter().find(|(n, _)| n.eq_ignore_ascii_case(&path)).map(|(_, d)| d.as_slice())
    }
}

fn find_container(data: &[u8]) -> Option<Vec<u8>> {
    (0..data.len().saturating_sub(3)).rev().find_map(|i| {
        if data[i] != 1 || data[i + 2] & 0x70 != 0x30 {
            return None;
        }
        decompress(&data[i..]).ok().filter(|t| t.starts_with(b"Attribut"))
    })
}

fn kind_of(text: &str, name: &str, classy: bool) -> ModuleKind {
    for line in text.lines() {
        let Some((key, value)) = line.split_once('=') else { continue };
        let value = value.split('/').next().unwrap_or("");
        if !value.eq_ignore_ascii_case(name) {
            continue;
        }
        match key {
            "Module" => return ModuleKind::Module,
            "Class" => return ModuleKind::Class,
            "Document" => return ModuleKind::Document,
            "BaseClass" => return ModuleKind::Form,
            _ => {}
        }
    }
    if classy {
        ModuleKind::Class
    } else {
        ModuleKind::Module
    }
}

pub fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_alphabetic()) && chars.all(|c| c.is_alphanumeric() || c == '_') && name.chars().count() <= 31
}

fn normal_lines(text: &str) -> String {
    let mut out = text.replace("\r\n", "\n").replace('\r', "\n").replace('\n', "\r\n");
    if !out.is_empty() && !out.ends_with("\r\n") {
        out.push_str("\r\n");
    }
    out
}

fn new_header(kind: ModuleKind, name: &str) -> String {
    match kind {
        ModuleKind::Class => format!(
            "Attribute VB_Name = \"{name}\"\r\nAttribute VB_Base = \"0{{FCFB3D2A-A0FA-1068-A738-08002B3371B5}}\"\r\nAttribute VB_GlobalNameSpace = False\r\nAttribute VB_Creatable = False\r\nAttribute VB_PredeclaredId = False\r\nAttribute VB_Exposed = False\r\nAttribute VB_TemplateDerived = False\r\nAttribute VB_Customizable = False\r\n"
        ),
        _ => format!("Attribute VB_Name = \"{name}\"\r\n"),
    }
}

/// An attribute inside the code: the member it belongs to (lower case) and its line.
pub type MemberAttr = (String, String);

/// The parts of a module's text: the hidden header (with its `Attribute` lines), the code as an
/// editor shows it, and the hidden member attributes.
pub fn split_source(source: &str) -> (String, String, Vec<MemberAttr>) {
    let mut header = String::new();
    let mut code: Vec<&str> = Vec::new();
    let mut members = Vec::new();
    let mut in_header = true;
    let mut in_block = 0;
    for line in source.lines() {
        let t = line.trim_start();
        let word = t.split_whitespace().next().unwrap_or("").to_ascii_lowercase();
        if in_header {
            // Exported files also carry VERSION … BEGIN … END.
            if word == "version" || word == "begin" || in_block > 0 {
                if word == "begin" {
                    in_block += 1;
                }
                if word == "end" {
                    in_block -= 1;
                }
                header.push_str(line);
                header.push_str("\r\n");
                continue;
            }
            if word == "attribute" {
                header.push_str(line);
                header.push_str("\r\n");
                continue;
            }
            in_header = false;
        }
        if word == "attribute" {
            let rest = t[9..].trim_start();
            let name = rest.split(['=', ' ']).next().unwrap_or("");
            if let Some((member, _)) = name.split_once('.') {
                members.push((member.to_lowercase(), line.to_string()));
            }
            continue;
        }
        code.push(line);
    }
    (header, code.join("\n"), members)
}

/// The name a declaration line gives (Sub, Function, Property, a variable).
fn declared_name(line: &str) -> Option<String> {
    let mut any = false;
    for w in line.split(|c: char| c.is_whitespace() || c == '(' || c == ',' || c == ':').filter(|w| !w.is_empty()) {
        match w.to_ascii_lowercase().as_str() {
            "public" | "private" | "friend" | "static" | "sub" | "function" | "property" | "get" | "let" | "set" | "const" | "withevents" | "global" | "dim" => any = true,
            _ => return any.then(|| w.trim_end_matches(['$', '%', '&', '!', '#', '@', '^']).to_lowercase()),
        }
    }
    None
}

/// Puts edited code back under the hidden attributes of the old text.
pub fn join_source(old: &str, code: &str, name: &str) -> String {
    let (header, _, mut members) = split_source(old);
    let mut out = String::new();
    for line in header.lines() {
        if line.trim_start().to_ascii_lowercase().starts_with("attribute vb_name") {
            out.push_str(&format!("Attribute VB_Name = \"{name}\"\r\n"));
        } else {
            out.push_str(line);
            out.push_str("\r\n");
        }
    }
    let code = code.replace("\r\n", "\n").replace('\r', "\n");
    let code = code.trim_end_matches('\n');
    if code.is_empty() {
        return out;
    }
    let mut continued = false;
    let mut pending: Option<String> = None;
    for line in code.split('\n') {
        out.push_str(line);
        out.push_str("\r\n");
        if !continued {
            pending = declared_name(line);
        }
        continued = line.ends_with(" _");
        if continued {
            continue;
        }
        if let Some(n) = pending.take() {
            let mut i = 0;
            while i < members.len() {
                if members[i].0 == n {
                    out.push_str(&members.remove(i).1);
                    out.push_str("\r\n");
                } else {
                    i += 1;
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn letters_the_code_page_does_not_have() {
        let mut p = Project::create("xl", &["ThisWorkbook".into()], 1252);
        let with = |p: &mut Project, code: &str| p.set_modules(&[edit("ThisWorkbook", "ThisWorkbook", ModuleKind::Document, ""), edit("M", if p.modules.len() > 1 { "M" } else { "" }, ModuleKind::Module, code)]).unwrap();
        with(&mut p, "' caf\u{e9}\r\n");
        assert_eq!((p.fit_code_page().as_str(), p.code_page), ("", 1252));
        with(&mut p, "x = \"한글\"\r\n");
        assert_eq!((p.fit_code_page().as_str(), p.code_page), ("", 949));
        let q = Project::read(&p.write().unwrap()).unwrap();
        assert!(q.code_page == 949 && q.modules[1].source.contains("한글"));
        with(&mut p, "x = \"한\u{e9}\"\r\n");
        assert_eq!((p.fit_code_page().as_str(), p.code_page), ("\u{e9}", 949));
    }

    fn edit(name: &str, was: &str, kind: ModuleKind, code: &str) -> Edited {
        Edited { name: name.into(), was: was.into(), kind, code: code.into() }
    }

    #[test]
    fn a_new_project_round_trips() {
        let mut p = Project::create("xl", &["ThisWorkbook".into(), "Sheet1".into()], 949);
        p.set_modules(&[
            edit("ThisWorkbook", "ThisWorkbook", ModuleKind::Document, ""),
            edit("Sheet1", "Sheet1", ModuleKind::Document, "Private Sub Worksheet_Change(ByVal Target As Range)\nEnd Sub"),
            edit("Module1", "", ModuleKind::Module, "Sub 안녕()\n    MsgBox \"반갑습니다\"\nEnd Sub\n"),
            edit("Person", "", ModuleKind::Class, "Public Name As String"),
        ])
        .unwrap();
        let bin = p.write().unwrap();
        assert_eq!(find_base(&bin).as_deref(), Some(""));
        let mut q = Project::read(&bin).unwrap();
        assert_eq!(q.code_page, 949);
        assert_eq!(q.name, "VBAProject");
        assert!(!q.protection.locked && !q.signed);
        let kinds: Vec<_> = q.modules.iter().map(|m| (m.name.as_str(), m.kind)).collect();
        assert_eq!(kinds, [("ThisWorkbook", ModuleKind::Document), ("Sheet1", ModuleKind::Document), ("Module1", ModuleKind::Module), ("Person", ModuleKind::Class)]);
        assert!(q.modules[2].source.contains("Sub 안녕()") && q.modules[2].source.starts_with("Attribute VB_Name = \"Module1\""));
        assert!(q.modules[3].source.contains("FCFB3D2A"));
        // Renamed and removed modules follow in every stream.
        q.set_modules(&[edit("Main", "Module1", ModuleKind::Module, "Sub A()\nEnd Sub")]).unwrap();
        let r = Project::read(&q.write().unwrap()).unwrap();
        let names: Vec<_> = r.modules.iter().map(|m| m.name.as_str()).collect();
        assert_eq!(names, ["Main", "ThisWorkbook", "Sheet1"]);
        assert!(r.text.contains("Module=Main") && !r.text.contains("Module1") && !r.text.contains("Person"));
        assert!(q.set_modules(&[edit("1x", "", ModuleKind::Module, "")]).is_err());
    }

    #[test]
    fn a_project_inside_another_compound_file() {
        let p = Project::create("word", &["ThisDocument".into()], 1252).write().unwrap();
        let mut f = cfb::CompoundFile::create(Cursor::new(Vec::new())).unwrap();
        f.create_stream("/WordDocument").unwrap().write_all(b"text").unwrap();
        let doc = f.into_inner().into_inner();
        assert_eq!(find_base(&doc), None);
        let with = implant(&doc, "Macros", &p).unwrap();
        assert_eq!(find_base(&with).as_deref(), Some("Macros"));
        assert_eq!(get_stream(&with, "/WordDocument").unwrap(), b"text");
        let back = Project::read(&extract(&with, "Macros").unwrap()).unwrap();
        assert_eq!(back.modules[0].name, "ThisDocument");
        // Replacing one that is there.
        assert!(implant(&with, "Macros", &p).is_ok());
    }

    #[test]
    fn hidden_attributes_stay() {
        let old = "Attribute VB_Name = \"C\"\r\nAttribute VB_Creatable = False\r\nOption Explicit\r\nPublic Function Item(i)\r\nAttribute Item.VB_UserMemId = 0\r\n  Item = i\r\nEnd Function\r\n";
        let (_, code, members) = split_source(old);
        assert_eq!(code, "Option Explicit\nPublic Function Item(i)\n  Item = i\nEnd Function");
        assert_eq!(members.len(), 1);
        let new = join_source(old, &format!("{code}\nSub More()\nEnd Sub"), "D");
        assert!(new.starts_with("Attribute VB_Name = \"D\"\r\nAttribute VB_Creatable"));
        assert!(new.contains("Item(i)\r\nAttribute Item.VB_UserMemId = 0\r\n  Item = i"), "{new}");
    }

    #[test]
    fn scrambled_values() {
        for seed in [0u8, 0x41, 0x83, 0xFE] {
            assert_eq!(unscramble(&scramble(&[1, 2, 3], "{AB}", seed)).unwrap(), [1, 2, 3]);
        }
        // A protected project: the password's salted hash.
        let mut h = Sha1::new();
        h.update(b"secret");
        h.update([9u8, 0, 7, 5]);
        let digest = h.finalize();
        let mut data = vec![0xFFu8, 0, 0, 0, 9, 1, 7, 5];
        let mut bits = 0b1101u32;
        for (i, b) in digest.iter().enumerate() {
            data.push(if *b == 0 { 1 } else { *b });
            if *b != 0 {
                bits |= 1 << (4 + i);
            }
        }
        data[1..4].copy_from_slice(&bits.to_le_bytes()[..3]);
        data.push(0);
        let mut p = Project::create("word", &["ThisDocument".into()], 1252);
        p.text = p.text.lines().map(|l| if l.starts_with("DPB=") { format!("DPB=\"{}\"", scramble(&data, "{X}", 5)) } else { l.to_string() }).collect::<Vec<_>>().join("\r\n");
        let q = Project::read(&p.write().unwrap()).unwrap();
        assert!(q.protection.locked && q.check_password("secret") && !q.check_password("Secret"));
    }
}
