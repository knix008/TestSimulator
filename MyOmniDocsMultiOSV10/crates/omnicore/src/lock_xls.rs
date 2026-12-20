//! Old .xls workbooks with a password: opened (RC4, or the older XOR), and written with the strongest way the
//! format has (RC4 with 128-bit keys out of SHA-1; weaker than the newer formats, which the page says). The
//! workbook, the pivot caches and the change history are encrypted record by record; everything else goes into one
//! stream, "encryption", but the macros, which the format leaves in the clear.

use crate::lock_parts::{filepass, open_stream, rc4, records, session, sha1, xor_key, XlsKey, NO_PASSWORD};
use docscore::crypt::{NEED_PASSWORD, WRONG_PASSWORD};
use std::io::{Cursor, Read, Seek, Write};
use std::path::{Path, PathBuf};

type Res<T> = Result<T, String>;
type File = cfb::CompoundFile<Cursor<Vec<u8>>>;

const CACHES: &str = "_SX_DB_CUR";
const HISTORY: &str = "Revision Log";
/// Streams and storages that are not encrypted in this format, by their names.
const CLEAR: [&str; 7] = ["_VBA_PROJECT_CUR", "User Names", "\u{1}CompObj", "\u{1}Ole", "_signatures", "_xmlsignatures", "\u{6}DataSpaces"];
/// What the others are packed into.
const APART: &str = "/encryption";
const SUMMARY: &str = "\u{5}SummaryInformation";
const DOC_SUMMARY: &str = "\u{5}DocumentSummaryInformation";

fn text(e: std::io::Error) -> String {
    e.to_string()
}

fn u32_at(d: &[u8], i: usize) -> usize {
    d.get(i..i.saturating_add(4)).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
}

fn read<F: Read + Seek>(file: &mut cfb::CompoundFile<F>, path: impl AsRef<Path>) -> Vec<u8> {
    let mut d = Vec::new();
    let _ = file.open_stream(path).and_then(|mut s| s.read_to_end(&mut d));
    d
}

fn write(file: &mut File, path: impl AsRef<Path>, data: &[u8]) -> Res<()> {
    file.create_stream(path).and_then(|mut s| s.write_all(data)).map_err(text)
}

/// Copies what stands in the storage `from` to the storage `to` of another file.
fn copy(file: &mut File, from: &Path, out: &mut File, to: &Path) -> Res<()> {
    let class = *file.entry(from).map_err(text)?.clsid();
    if to != Path::new("/") {
        out.create_storage(to).map_err(text)?;
    }
    if !class.is_nil() {
        out.set_storage_clsid(to, class).map_err(text)?;
    }
    let list: Vec<(PathBuf, String, bool)> = file.read_storage(from).map_err(text)?.map(|e| (e.path().to_path_buf(), e.name().to_string(), e.is_stream())).collect();
    for (path, name, stream) in list {
        if stream {
            let data = read(file, &path);
            write(out, to.join(&name), &data)?;
        } else {
            copy(file, &path, out, &to.join(&name))?;
        }
    }
    Ok(())
}

fn empty() -> Res<File> {
    cfb::CompoundFile::create(Cursor::new(Vec::new())).map_err(text)
}

fn done(mut file: File) -> Res<Vec<u8>> {
    file.flush().map_err(text)?;
    Ok(file.into_inner().into_inner())
}

/// Puts `head` (FILEPASS) at `at`, or takes `cut` bytes away there; what says a place in the stream follows.
fn splice(stream: &mut Vec<u8>, at: usize, cut: usize, head: &[u8]) {
    let moved = |stream: &mut Vec<u8>, pos: usize| {
        let v = u32_at(stream, pos);
        if pos + 4 <= stream.len() && v >= at + cut && v != 0 {
            stream[pos..pos + 4].copy_from_slice(&((v - cut + head.len()) as u32).to_le_bytes());
        }
    };
    let eight = stream.get(4..6) == Some(&[0, 6]);
    let mut i = 0;
    while i + 4 <= stream.len() {
        let (id, len) = (u16::from_le_bytes([stream[i], stream[i + 1]]), u16::from_le_bytes([stream[i + 2], stream[i + 3]]) as usize);
        match id {
            // BOUNDSHEET; EXTSST: each some strings; INDEX: the column widths and the rows' blocks
            0x0085 => moved(stream, i + 4),
            0x00FF => (0..(len.max(2) - 2) / 8).for_each(|k| moved(stream, i + 6 + k * 8)),
            0x020B if eight => (3..len / 4).for_each(|k| moved(stream, i + 4 + k * 4)),
            _ => {}
        }
        i += 4 + len;
    }
    stream.splice(at..at + cut, head.iter().copied());
}

/// The streams of records beside the workbook itself.
fn beside(file: &File) -> Vec<PathBuf> {
    let mut list = vec![PathBuf::from("/").join(HISTORY)];
    if let Ok(caches) = file.read_storage(Path::new("/").join(CACHES)) {
        list.extend(caches.filter(|e| e.is_stream()).map(|e| e.path().to_path_buf()));
    }
    list.retain(|p| file.is_stream(p));
    list
}

/// An .xls in the clear, as it was before it was locked (None: it has no password).
pub fn open_xls(bytes: &[u8], password: &str) -> Res<Option<Vec<u8>>> {
    let Ok(mut file) = cfb::CompoundFile::open(Cursor::new(bytes.to_vec())) else { return Ok(None) };
    let Some(name) = ["/Workbook", "/Book"].into_iter().find(|n| file.exists(n)) else { return Ok(None) };
    let mut stream = read(&mut file, name);
    let Some((at, len)) = filepass(&stream) else { return Ok(None) };
    let record = stream[at + 4..at + 4 + len].to_vec();
    let given = if password.is_empty() { NO_PASSWORD } else { password };
    let refused = || if password.is_empty() { NEED_PASSWORD } else { WRONG_PASSWORD };
    let xor = record.len() == 4 || (record.len() == 6 && record[..2] == [0, 0]);
    let open: Box<dyn Fn(&mut [u8])> = if xor {
        let key = xor_key(&record, given)?.ok_or_else(refused)?;
        Box::new(move |s| records(s, |start, len, from, data| (from..data.len()).for_each(|i| data[i] = data[i].rotate_left(3) ^ key[(start + len + i) % 16])))
    } else {
        let key = XlsKey::of(&record, given)?.ok_or_else(refused)?;
        for (name, data, storage) in unpack(&read(&mut file, APART), &key) {
            let to = Path::new("/").join(&name);
            if !storage {
                write(&mut file, &to, &data)?;
            } else if !file.exists(&to) {
                let mut inner = cfb::CompoundFile::open(Cursor::new(data)).map_err(text)?;
                copy(&mut inner, Path::new("/"), &mut file, &to)?;
            }
        }
        if file.is_stream(APART) {
            file.remove_stream(APART).map_err(text)?;
        }
        Box::new(move |s| open_stream(s, &key))
    };
    open(&mut stream);
    splice(&mut stream, at, 4 + len, &[]);
    write(&mut file, name, &stream)?;
    for path in beside(&file) {
        let mut data = read(&mut file, &path);
        open(&mut data);
        write(&mut file, &path, &data)?;
    }
    done(file).map(Some)
}

/// The streams and storages (true) of the "encryption" stream.
fn unpack(data: &[u8], key: &XlsKey) -> Vec<(String, Vec<u8>, bool)> {
    let part = |at: usize, n: usize, block: u32| {
        let mut d = data.get(at..at.saturating_add(n).min(data.len())).unwrap_or(&[]).to_vec();
        rc4(&key.block(block), &mut d);
        d
    };
    let list = part(u32_at(data, 0), u32_at(data, 4), 0);
    let (mut out, mut at) = (Vec::new(), 4);
    for _ in 0..u32_at(&list, 0) {
        let Some(head) = list.get(at..at + 16) else { break };
        let letters = head[10] as usize;
        let name: Vec<u16> = list[at + 16..].chunks_exact(2).take(letters).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        let name = String::from_utf16_lossy(&name);
        if !name.is_empty() && !name.contains(['/', '\\']) {
            out.push((name, part(u32_at(head, 0), u32_at(head, 4), u16::from_le_bytes([head[8], head[9]]) as u32), head[11] & 1 == 0));
        }
        at += 16 + letters * 2 + 2;
    }
    out
}

fn pack(parts: &[(String, Vec<u8>, bool)], key: &XlsKey) -> Vec<u8> {
    let mut out = vec![0u8; 8];
    let mut list = (parts.len() as u32).to_le_bytes().to_vec();
    for (n, (name, data, storage)) in parts.iter().enumerate() {
        list.extend((out.len() as u32).to_le_bytes());
        list.extend((data.len() as u32).to_le_bytes());
        list.extend((n as u16).to_le_bytes());
        list.extend([name.encode_utf16().count() as u8, !storage as u8, 0, 0, 0, 0]);
        name.encode_utf16().chain([0]).for_each(|u| list.extend(u.to_le_bytes()));
        let mut data = data.clone();
        rc4(&key.block(n as u32), &mut data);
        out.extend(data);
    }
    let at = (out.len() as u32).to_le_bytes();
    out[..4].copy_from_slice(&at);
    out[4..8].copy_from_slice(&(list.len() as u32).to_le_bytes());
    rc4(&key.block(0), &mut list);
    out.extend(list);
    out
}

/// The document properties of a file that says nothing about itself.
fn nothing() -> Vec<u8> {
    let mut d = vec![0xFE, 0xFF, 0, 0, 5, 1, 2, 0];
    d.extend([0; 16]);
    d.extend(1u32.to_le_bytes());
    d.extend([0x02, 0xD5, 0xCD, 0xD5, 0x9C, 0x2E, 0x1B, 0x10, 0x93, 0x97, 0x08, 0x00, 0x2B, 0x2C, 0xF9, 0xAE]);
    [48u32, 8, 0].iter().for_each(|v| d.extend(v.to_le_bytes()));
    d
}

pub fn is_xls(bytes: &[u8]) -> bool {
    cfb::CompoundFile::open(Cursor::new(bytes)).is_ok_and(|f| f.is_stream("/Workbook"))
}

/// A plain .xls with a password.
pub fn lock_xls(bytes: &[u8], password: &str) -> Res<Vec<u8>> {
    let mut file = cfb::CompoundFile::open(Cursor::new(bytes.to_vec())).map_err(text)?;
    let mut book = read(&mut file, "/Workbook");
    if book.len() < 4 || filepass(&book).is_some() {
        return Err("not a workbook that can be locked".into());
    }
    // (Flags: the system's cryptography; the document properties are encrypted too.)
    let (key, info) = session(password, &sha1(&[&book]), 4);
    let mut head = [&0x002Fu16.to_le_bytes()[..], &(info.len() as u16 + 2).to_le_bytes(), &[1, 0]].concat();
    head.extend(info);
    let at = 4 + u16::from_le_bytes([book[2], book[3]]) as usize;
    splice(&mut book, at, 0, &head);
    open_stream(&mut book, &key); // the same both ways

    // A new file: nothing in the clear stays behind in unused parts of it.
    let mut clean = empty()?;
    let root = Path::new("/");
    let class = *file.root_entry().clsid();
    clean.set_storage_clsid(root, class).map_err(text)?;
    write(&mut clean, "/Workbook", &book)?;
    let whole = beside(&file);
    let mut apart: Vec<(String, Vec<u8>, bool)> = Vec::new();
    let list: Vec<(PathBuf, String, bool)> = file.read_root_storage().map(|e| (e.path().to_path_buf(), e.name().to_string(), e.is_stream())).collect();
    for (path, name, stream) in list {
        match (name.as_str(), stream) {
            ("Workbook", _) => {}
            // A workbook of the version before in the same file would say it all in the clear.
            ("Book", true) => {}
            (HISTORY, true) => write(&mut clean, &path, &read(&mut file, &path))?,
            (n, true) if CLEAR.contains(&n) => write(&mut clean, &path, &read(&mut file, &path))?,
            (n, false) if n == CACHES || CLEAR.contains(&n) => copy(&mut file, &path, &mut clean, &path)?,
            (_, true) => apart.push((name, read(&mut file, &path), false)),
            (_, false) => {
                let mut inner = empty()?;
                copy(&mut file, &path, &mut inner, root)?;
                apart.push((name, done(inner)?, true));
            }
        }
    }
    for path in whole {
        let mut data = read(&mut clean, &path);
        open_stream(&mut data, &key);
        write(&mut clean, &path, &data)?;
    }
    if !apart.is_empty() {
        // The properties come last, as the format has them.
        apart.sort_by_key(|p| [SUMMARY, DOC_SUMMARY].iter().position(|n| *n == p.0).map_or(0, |i| i + 1));
        write(&mut clean, APART, &pack(&apart, &key))?;
        write(&mut clean, root.join(DOC_SUMMARY), &nothing())?;
    }
    done(clean)
}
