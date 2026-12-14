//! package macros: BASIC macro projects (`ppt/vbaProject.bin`, the macro project format spec).
//!
//! * [`decompress`] / [`compress`] — the MS-OVBA 2.4.1 RLE-LZ77 "CompressedContainer"
//! * [`read_project`] — the `VBA/dir` stream → project name, code page and every module's source
//!   bytes (in the project's code page; the page decodes them — Architecture.md › Extension: macros)
//! * [`write_project`] — a new compound file (`PROJECT`, `PROJECTwm`, `VBA/_VBA_PROJECT`, `VBA/dir`,
//!   module streams) for macros edited in MySpeechMaster. `_VBA_PROJECT` carries version 0xFFFF, so the
//!   host application recompiles the sources (no performance cache is written).
//! * [`macros_json`] / [`bin_for_export`] — the document model side (`doc.macros`).

use crate::bundle::Bundle;
use crate::cfb;
use serde_json::{json, Value};

// ───────────────────────────────────────────────────────── compression (MS-OVBA 2.4.1)

fn copy_token_help(difference: usize) -> (u16, u16, u32) {
    // bit count = max(ceil(log2(difference)), 4)
    let mut bits = 0u32;
    while (1usize << bits) < difference {
        bits += 1;
    }
    let bits = bits.max(4);
    let length_mask: u16 = 0xFFFF >> bits;
    let offset_mask: u16 = !length_mask;
    (length_mask, offset_mask, bits)
}

/// CompressedContainer → bytes.
pub fn decompress(data: &[u8]) -> Result<Vec<u8>, String> {
    if data.is_empty() || data[0] != 0x01 {
        return Err("macro project: not a compressed container (signature byte)".into());
    }
    let mut out: Vec<u8> = Vec::with_capacity(data.len() * 3);
    let mut p = 1usize;
    while p + 2 <= data.len() {
        let header = u16::from_le_bytes([data[p], data[p + 1]]);
        let size = (header & 0x0FFF) as usize + 3;
        let flag = header & 0x8000 != 0;
        let chunk_end = (p + size).min(data.len());
        p += 2;
        let start = out.len();
        if !flag {
            // raw chunk: 4096 bytes
            let end = (p + 4096).min(data.len());
            out.extend_from_slice(&data[p..end]);
            p = end;
            continue;
        }
        while p < chunk_end {
            let flags = data[p];
            p += 1;
            for bit in 0..8 {
                if p >= chunk_end {
                    break;
                }
                if flags & (1 << bit) == 0 {
                    out.push(data[p]);
                    p += 1;
                } else {
                    if p + 2 > chunk_end {
                        return Err("macro project: truncated copy token".into());
                    }
                    let token = u16::from_le_bytes([data[p], data[p + 1]]);
                    p += 2;
                    let (length_mask, offset_mask, bits) = copy_token_help(out.len() - start);
                    let length = (token & length_mask) as usize + 3;
                    let offset = ((token & offset_mask) >> (16 - bits)) as usize + 1;
                    if offset > out.len() - start {
                        return Err("macro project: copy token points before the chunk".into());
                    }
                    let from = out.len() - offset;
                    for k in 0..length {
                        let b = out[from + k];
                        out.push(b);
                    }
                }
            }
        }
        p = chunk_end;
    }
    Ok(out)
}

/// bytes → CompressedContainer (greedy longest match inside each 4096-byte chunk).
pub fn compress(data: &[u8]) -> Vec<u8> {
    let mut out = vec![0x01u8];
    let mut pos = 0usize;
    if data.is_empty() {
        return out;
    }
    while pos < data.len() {
        let end = (pos + 4096).min(data.len());
        let chunk = &data[pos..end];
        let mut body: Vec<u8> = Vec::with_capacity(chunk.len() + chunk.len() / 8 + 4);
        let mut i = 0usize;
        while i < chunk.len() {
            let flag_at = body.len();
            body.push(0);
            let mut flags = 0u8;
            for bit in 0..8 {
                if i >= chunk.len() {
                    break;
                }
                let (length_mask, _, bits) = copy_token_help(i);
                let max_len = length_mask as usize + 3;
                let max_off = 1usize << (16 - bits);
                let mut best_len = 0usize;
                let mut best_off = 0usize;
                if i > 0 {
                    let lo = i.saturating_sub(max_off);
                    let mut c = i;
                    while c > lo {
                        c -= 1;
                        let mut l = 0usize;
                        while l < max_len && i + l < chunk.len() && chunk[c + l] == chunk[i + l] {
                            l += 1;
                        }
                        if l > best_len {
                            best_len = l;
                            best_off = i - c;
                            if l == max_len {
                                break;
                            }
                        }
                    }
                }
                if best_len >= 3 {
                    let token = (((best_off - 1) as u16) << (16 - bits)) | ((best_len - 3) as u16);
                    body.extend_from_slice(&token.to_le_bytes());
                    flags |= 1 << bit;
                    i += best_len;
                } else {
                    body.push(chunk[i]);
                    i += 1;
                }
            }
            body[flag_at] = flags;
        }
        if body.len() > 4096 {
            // a raw chunk holds exactly 4096 bytes
            let header: u16 = 0x3FFF;
            out.extend_from_slice(&header.to_le_bytes());
            out.extend_from_slice(chunk);
            out.resize(out.len() + (4096 - chunk.len()), 0);
        } else {
            let header: u16 = 0x8000 | 0x3000 | ((body.len() + 2 - 3) as u16 & 0x0FFF);
            out.extend_from_slice(&header.to_le_bytes());
            out.extend_from_slice(&body);
        }
        pos = end;
    }
    out
}

// ───────────────────────────────────────────────────────── project (MS-OVBA 2.3)

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Module {
    pub name: String,
    pub stream: String,
    /// `standard` | `class` | `document`
    pub kind: String,
    /// The module's source text in the project code page (with its `Attribute` lines).
    pub source: Vec<u8>,
}

#[derive(Debug, Clone, Default)]
pub struct Project {
    pub name: String,
    pub codepage: u16,
    pub modules: Vec<Module>,
}

fn u16_at(d: &[u8], p: usize) -> u16 {
    d.get(p..p + 2).map(|s| u16::from_le_bytes([s[0], s[1]])).unwrap_or(0)
}
fn u32_at(d: &[u8], p: usize) -> u32 {
    d.get(p..p + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]])).unwrap_or(0)
}
fn latin(b: &[u8]) -> String {
    b.iter().map(|&c| c as char).collect()
}
fn utf16(b: &[u8]) -> String {
    String::from_utf16_lossy(&b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>())
}

/// Reads `vbaProject.bin`: the project name, code page and module sources.
pub fn read_project(bin: &[u8]) -> Result<Project, String> {
    let c = cfb::read(bin)?;
    let dir_c = c.get("VBA/dir").ok_or("macro project: the dir stream is missing")?;
    let dir = decompress(dir_c)?;
    let mut proj = Project { codepage: 1252, ..Default::default() };
    struct M {
        name: String,
        name_u: Option<String>,
        stream: String,
        stream_u: Option<String>,
        offset: u32,
        kind: String,
    }
    let mut mods: Vec<M> = Vec::new();
    let mut cur: Option<M> = None;
    let mut p = 0usize;
    while p + 6 <= dir.len() {
        let id = u16_at(&dir, p);
        let size = u32_at(&dir, p + 2) as usize;
        p += 6;
        if id == 0x0009 {
            // PROJECTVERSION: Reserved (=4) is the "size"; Major (4) + Minor (2) follow
            p += 6;
            continue;
        }
        let data = dir.get(p..(p + size).min(dir.len())).unwrap_or(&[]);
        p += size;
        match id {
            0x0003 => proj.codepage = u16_at(data, 0),
            0x0004 => proj.name = latin(data),
            0x0019 => {
                if let Some(m) = cur.take() {
                    mods.push(m);
                }
                cur = Some(M { name: latin(data), name_u: None, stream: String::new(), stream_u: None, offset: 0, kind: "standard".into() });
            }
            0x0047 => {
                if let Some(m) = cur.as_mut() {
                    m.name_u = Some(utf16(data));
                }
            }
            0x001A => {
                if let Some(m) = cur.as_mut() {
                    m.stream = latin(data);
                }
            }
            0x0032 => {
                if let Some(m) = cur.as_mut() {
                    m.stream_u = Some(utf16(data));
                }
            }
            0x0031 => {
                if let Some(m) = cur.as_mut() {
                    m.offset = u32_at(data, 0);
                }
            }
            0x0021 => {
                if let Some(m) = cur.as_mut() {
                    m.kind = "standard".into();
                }
            }
            0x0022 => {
                if let Some(m) = cur.as_mut() {
                    m.kind = "class".into();
                }
            }
            0x002B => {
                if let Some(m) = cur.take() {
                    mods.push(m);
                }
            }
            0x0010 => break,
            _ => {}
        }
    }
    if let Some(m) = cur.take() {
        mods.push(m);
    }
    // document modules: PROJECT lists them as "Document=Name/&H…"
    let project_text = c.get("PROJECT").map(latin).unwrap_or_default();
    for m in mods {
        let stream = m.stream_u.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| m.stream.clone());
        let raw = c.get(&format!("VBA/{stream}")).or_else(|| c.get(&format!("VBA/{}", m.stream))).ok_or_else(|| format!("macro project: the stream of module {} is missing", m.name))?;
        let text = raw.get(m.offset as usize..).ok_or("macro project: bad module offset")?;
        let source = decompress(text)?;
        let name = m.name_u.clone().filter(|s| !s.is_empty()).unwrap_or(m.name.clone());
        let kind = if m.kind == "class" && project_text.lines().any(|l| l.trim().to_ascii_lowercase().starts_with(&format!("document={}/", m.name.to_ascii_lowercase()))) { "document".to_string() } else { m.kind };
        proj.modules.push(Module { name, stream, kind, source });
    }
    Ok(proj)
}

// ───────────────────────────────────────────────────────── writing

fn rec(out: &mut Vec<u8>, id: u16, data: &[u8]) {
    out.extend_from_slice(&id.to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
}
fn utf16le(s: &str) -> Vec<u8> {
    s.encode_utf16().flat_map(|u| u.to_le_bytes()).collect()
}
/// Names are written in the code page when they are ASCII (always the case for BASIC identifiers we create).
fn mbcs(s: &str) -> Vec<u8> {
    s.chars().map(|c| if (c as u32) < 256 { c as u8 } else { b'_' }).collect()
}

/// MS-OVBA 2.4.3 data encryption (used for the CMG / DPB / GC project properties).
fn encrypt_data(seed: u8, project_id: &str, data: &[u8]) -> String {
    let proj_key: u8 = project_id.bytes().fold(0u8, |a, b| a.wrapping_add(b));
    let version: u8 = 2;
    let mut out = vec![seed, seed ^ version, seed ^ proj_key];
    let mut unenc1 = proj_key;
    let mut enc1 = seed ^ proj_key;
    let mut enc2 = seed ^ version;
    let ignored = ((seed & 6) / 2) as usize;
    let mut push = |b: u8, out: &mut Vec<u8>| {
        let e = b ^ enc2.wrapping_add(unenc1);
        out.push(e);
        enc2 = enc1;
        enc1 = e;
        unenc1 = b;
    };
    for k in 0..ignored {
        push((k as u8).wrapping_mul(37).wrapping_add(seed), &mut out);
    }
    for b in (data.len() as u32).to_le_bytes() {
        push(b, &mut out);
    }
    for &b in data {
        push(b, &mut out);
    }
    out.iter().map(|b| format!("{b:02X}")).collect()
}

fn guid_from(seed: &[u8]) -> String {
    // a stable pseudo-random GUID from the sources (FNV-1a)
    let mut h: u64 = 0xcbf29ce484222325;
    let mut words = [0u32; 4];
    for (i, w) in words.iter_mut().enumerate() {
        for &b in seed.iter().chain([i as u8].iter()) {
            h ^= b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        *w = (h >> 16) as u32;
    }
    format!("{{{:08X}-{:04X}-{:04X}-{:04X}-{:08X}{:04X}}}", words[0], words[1] & 0xFFFF, (words[1] >> 16) & 0x0FFF | 0x4000, words[2] & 0x3FFF | 0x8000, words[3], words[2] >> 16)
}

/// A new vbaProject.bin with `modules` (sources in `codepage`, each starting with its Attribute lines).
pub fn write_project(name: &str, codepage: u16, modules: &[Module]) -> Vec<u8> {
    let name = if name.trim().is_empty() { "VBAProject" } else { name };
    // dir
    let mut d = Vec::new();
    rec(&mut d, 0x0001, &1u32.to_le_bytes()); // SYSKIND win32
    rec(&mut d, 0x0002, &0x409u32.to_le_bytes()); // LCID
    rec(&mut d, 0x0014, &0x409u32.to_le_bytes()); // LCIDINVOKE
    rec(&mut d, 0x0003, &codepage.to_le_bytes());
    rec(&mut d, 0x0004, &mbcs(name));
    rec(&mut d, 0x0005, &[]);
    rec(&mut d, 0x0040, &[]);
    rec(&mut d, 0x0006, &[]);
    rec(&mut d, 0x003D, &[]);
    rec(&mut d, 0x0007, &0u32.to_le_bytes());
    rec(&mut d, 0x0008, &0u32.to_le_bytes());
    // PROJECTVERSION: Id, Reserved (4), Major, Minor
    d.extend_from_slice(&0x0009u16.to_le_bytes());
    d.extend_from_slice(&4u32.to_le_bytes());
    d.extend_from_slice(&1u32.to_le_bytes());
    d.extend_from_slice(&0u16.to_le_bytes());
    rec(&mut d, 0x000C, &[]);
    rec(&mut d, 0x003C, &[]);
    // reference: OLE Automation (stdole)
    let libid = b"*\\G{00020430-0000-0000-C000-000000000046}#2.0#0#C:\\Windows\\System32\\stdole2.tlb#OLE Automation";
    rec(&mut d, 0x0016, b"stdole");
    rec(&mut d, 0x003E, &utf16le("stdole"));
    let mut reg = Vec::new();
    reg.extend_from_slice(&(libid.len() as u32).to_le_bytes());
    reg.extend_from_slice(libid);
    reg.extend_from_slice(&0u32.to_le_bytes());
    reg.extend_from_slice(&0u16.to_le_bytes());
    rec(&mut d, 0x000D, &reg);
    rec(&mut d, 0x000F, &(modules.len() as u16).to_le_bytes());
    rec(&mut d, 0x0013, &0xFFFFu16.to_le_bytes());
    for m in modules {
        rec(&mut d, 0x0019, &mbcs(&m.name));
        rec(&mut d, 0x0047, &utf16le(&m.name));
        let stream = if m.stream.is_empty() { &m.name } else { &m.stream };
        rec(&mut d, 0x001A, &mbcs(stream));
        rec(&mut d, 0x0032, &utf16le(stream));
        rec(&mut d, 0x001C, &[]);
        rec(&mut d, 0x0048, &[]);
        rec(&mut d, 0x0031, &0u32.to_le_bytes());
        rec(&mut d, 0x001E, &0u32.to_le_bytes());
        rec(&mut d, 0x002C, &0xFFFFu16.to_le_bytes());
        rec(&mut d, if m.kind == "standard" { 0x0021 } else { 0x0022 }, &[]);
        rec(&mut d, 0x002B, &[]);
    }
    rec(&mut d, 0x0010, &[]);
    // PROJECT
    let all: Vec<u8> = modules.iter().flat_map(|m| m.source.iter().copied()).collect();
    let id = guid_from(&all);
    let mut pj = format!("ID=\"{id}\"\r\n");
    for m in modules {
        match m.kind.as_str() {
            "class" => pj.push_str(&format!("Class={}\r\n", m.name)),
            "document" => pj.push_str(&format!("Document={}/&H00000000\r\n", m.name)),
            _ => pj.push_str(&format!("Module={}\r\n", m.name)),
        }
    }
    let seed = all.iter().fold(0x5Bu8, |a, b| a.wrapping_add(*b)) | 1;
    pj.push_str(&format!(
        "Name=\"{name}\"\r\nHelpContextID=\"0\"\r\nVersionCompatible32=\"393222000\"\r\nCMG=\"{}\"\r\nDPB=\"{}\"\r\nGC=\"{}\"\r\n\r\n[Host Extender Info]\r\n&H00000001={{3832D640-CF90-11CF-8E43-00A0C911005A}};VBE;&H00000000\r\n\r\n[Workspace]\r\n",
        encrypt_data(seed, &id, &0u32.to_le_bytes()),
        encrypt_data(seed.wrapping_add(2), &id, &[0u8]),
        encrypt_data(seed.wrapping_add(4), &id, &[0xFFu8])
    ));
    for m in modules {
        pj.push_str(&format!("{}=0, 0, 0, 0, C\r\n", m.name));
    }
    // PROJECTwm: name (MBCS) 0, name (UTF-16) 0 0, …, 0 0
    let mut wm = Vec::new();
    for m in modules {
        wm.extend_from_slice(&mbcs(&m.name));
        wm.push(0);
        wm.extend_from_slice(&utf16le(&m.name));
        wm.extend_from_slice(&[0, 0]);
    }
    wm.extend_from_slice(&[0, 0]);
    let mut streams: Vec<(String, Vec<u8>)> = vec![
        ("PROJECT".into(), mbcs(&pj)),
        ("PROJECTwm".into(), wm),
        ("VBA/_VBA_PROJECT".into(), vec![0xCC, 0x61, 0xFF, 0xFF, 0x00, 0x00, 0x00]),
        ("VBA/dir".into(), compress(&d)),
    ];
    for m in modules {
        let stream = if m.stream.is_empty() { m.name.clone() } else { m.stream.clone() };
        streams.push((format!("VBA/{stream}"), compress(&m.source)));
    }
    cfb::write(&streams)
}

// ───────────────────────────────────────────────────────── document model

fn b64(d: &[u8]) -> String {
    crate::offcrypto::b64_encode(d)
}

/// Best-effort text of source bytes (the page re-decodes `raw` with the project's code page).
fn lossy(b: &[u8], codepage: u16) -> String {
    if codepage == 65001 {
        return String::from_utf8_lossy(b).into_owned();
    }
    // Windows-1252 / Latin-1 (bytes ≥ 0x80 of other code pages are fixed by the page)
    b.iter().map(|&c| c as char).collect()
}

/// `doc.macros` for an imported project (media id of the original bin).
pub fn macros_json(p: &Project, media_id: &str) -> Value {
    let modules: Vec<Value> = p
        .modules
        .iter()
        .map(|m| json!({ "name": m.name, "lang": "basic", "kind": m.kind, "source": lossy(&m.source, p.codepage), "raw": b64(&m.source), "codepage": p.codepage, "stream": m.stream }))
        .collect();
    json!({ "vbaProject": media_id, "projectName": p.name, "codepage": p.codepage, "modules": modules })
}

fn norm(b: &[u8]) -> Vec<u8> {
    // compare sources ignoring line-end style and trailing blank lines
    let mut v: Vec<u8> = b.iter().copied().filter(|&c| c != b'\r').collect();
    while v.last().is_some_and(|c| *c == b'\n' || *c == b' ') {
        v.pop();
    }
    v
}

/// The vbaProject.bin to write for a macro-enabled save: the original part when its BASIC modules are
/// unchanged, a new project when they were edited (or created in MySpeechMaster), None without BASIC modules.
/// Each BASIC module of `doc.macros.modules` should carry `encoded` (base64 of its full text in the
/// project code page, Attribute lines included); otherwise its `source` is written as Windows-1252.
pub fn bin_for_export(doc: &Value, b: &Bundle) -> Option<Vec<u8>> {
    let macros = doc.get("macros")?;
    let basic_mods: Vec<&Value> = macros.get("modules").and_then(|m| m.as_array()).map(|a| a.iter().filter(|m| matches!(m.get("lang").and_then(|l| l.as_str()).unwrap_or("basic"), "basic" | "vba")).collect()).unwrap_or_default();
    let original = macros.get("vbaProject").and_then(|v| v.as_str()).and_then(|id| b.media(id)).map(|m| m.data.clone());
    if basic_mods.is_empty() {
        return None;
    }
    let codepage = macros.get("codepage").and_then(|c| c.as_u64()).unwrap_or(1252) as u16;
    let mods: Vec<Module> = basic_mods
        .iter()
        .map(|m| {
            let name = m.get("name").and_then(|n| n.as_str()).unwrap_or("Module1").to_string();
            let kind = m.get("kind").and_then(|n| n.as_str()).unwrap_or("standard").to_string();
            let stream = m.get("stream").and_then(|n| n.as_str()).unwrap_or(&name).to_string();
            let source = match m.get("encoded").and_then(|e| e.as_str()) {
                Some(e) => crate::offcrypto::b64_decode(e),
                None => {
                    let src = m.get("source").and_then(|s| s.as_str()).unwrap_or("");
                    let text = if src.trim_start().to_ascii_lowercase().starts_with("attribute vb_name") { src.to_string() } else { format!("Attribute VB_Name = \"{name}\"\r\n{src}") };
                    text.replace("\r\n", "\n").replace('\n', "\r\n").chars().map(|c| if (c as u32) < 256 { c as u8 } else { b'?' }).collect()
                }
            };
            Module { name, stream, kind, source }
        })
        .collect();
    if let Some(orig) = original {
        if let Ok(p) = read_project(&orig) {
            let same = p.modules.len() == mods.len()
                && mods.iter().all(|m| p.modules.iter().any(|o| o.name.eq_ignore_ascii_case(&m.name) && o.kind == m.kind && norm(&o.source) == norm(&m.source)));
            if same {
                return Some(orig);
            }
        }
    }
    let name = macros.get("projectName").and_then(|n| n.as_str()).unwrap_or("VBAProject");
    Some(write_project(name, codepage, &mods))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spec_example_decompresses() {
        // MS-OVBA 3.2.1: "#aaabcdefaaaaghijaaaaaklaaamnopqaaaaaaaaaaaarstuvwxyzaaa"
        let c: Vec<u8> = vec![
            0x01, 0x2F, 0xB0, 0x00, 0x23, 0x61, 0x61, 0x61, 0x62, 0x63, 0x64, 0x65, 0x82, 0x66, 0x00, 0x70, 0x61, 0x67, 0x68, 0x69, 0x6A, 0x01, 0x38, 0x08, 0x61, 0x6B, 0x6C, 0x00,
            0x30, 0x6D, 0x6E, 0x6F, 0x70, 0x06, 0x71, 0x02, 0x70, 0x04, 0x10, 0x72, 0x73, 0x74, 0x75, 0x76, 0x10, 0x77, 0x78, 0x79, 0x7A, 0x00, 0x3C,
        ];
        let d = decompress(&c).unwrap();
        assert_eq!(String::from_utf8(d).unwrap(), "#aaabcdefaaaaghijaaaaaklaaamnopqaaaaaaaaaaaarstuvwxyzaaa");
    }

    #[test]
    fn compress_round_trips() {
        let mut samples: Vec<Vec<u8>> = vec![b"".to_vec(), b"abc".to_vec(), b"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".to_vec()];
        let mut big = Vec::new();
        for i in 0..3000 {
            big.extend_from_slice(format!("Sub Macro{i}()\r\n    MsgBox \"Hello {i}\"\r\nEnd Sub\r\n").as_bytes());
        }
        samples.push(big);
        let noise: Vec<u8> = (0..9000u32).map(|i| (i.wrapping_mul(2654435761) >> 13) as u8).collect();
        samples.push(noise);
        for s in samples {
            let c = compress(&s);
            assert_eq!(decompress(&c).unwrap(), s);
        }
    }

    #[test]
    fn project_write_read() {
        let mods = vec![
            Module { name: "Module1".into(), stream: "Module1".into(), kind: "standard".into(), source: b"Attribute VB_Name = \"Module1\"\r\nSub Hello()\r\n    MsgBox \"Hi\"\r\nEnd Sub\r\n".to_vec() },
            Module { name: "Tools".into(), stream: "Tools".into(), kind: "standard".into(), source: b"Attribute VB_Name = \"Tools\"\r\nFunction Twice(x)\r\n    Twice = x * 2\r\nEnd Function\r\n".to_vec() },
        ];
        let bin = write_project("VBAProject", 1252, &mods);
        let p = read_project(&bin).unwrap();
        assert_eq!(p.name, "VBAProject");
        assert_eq!(p.codepage, 1252);
        assert_eq!(p.modules, mods);
    }
}
