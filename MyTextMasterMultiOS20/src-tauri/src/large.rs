//! Files of any size. The file stays on the disk: a document is a list of pieces of it (and of the
//! text typed since), so opening takes no time and the memory used does not depend on the size.
//! The page shows a window of rows; edits come as row / column and change only the piece list.
//! Searching, replacing and saving run through the pieces block by block. Bytes nobody edited are
//! written back exactly as they were, in the file's own character set and line ending.
use crate::files;
use crate::job::{Job, Steady};
use memchr::{memchr_iter, memrchr};
use regex::bytes::{Regex, RegexBuilder};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, RwLock};

/// Newlines are counted once per chunk of this many bytes.
const CHUNK: u64 = 256 * 1024;
/// A line longer than this is shown in several rows (the file is not changed by that).
const SEGMENT: usize = 8192;
/// What is loaded around a place, and each time the window grows.
const BEFORE: u64 = 64 * 1024;
const AFTER: u64 = 192 * 1024;
const BLOCK: u64 = 4 * 1024 * 1024;
/// A match may reach this far over the end of a block.
const OVERLAP: u64 = 64 * 1024;
/// More replacements than this are written to a temporary file instead of becoming pieces.
const MAX_REPLACED_PIECES: usize = 200_000;

/// Find / replace in files reads smaller files whole.
pub const WHOLE_FILE: u64 = 8 * 1024 * 1024;

const MEMORY: u32 = 0;

fn text<E: std::fmt::Display>(error: E) -> String {
    error.to_string()
}

// ───────────────────────── sources: the file, the typed text, temporary files

#[cfg(windows)]
fn read_some(file: &File, buffer: &mut [u8], at: u64) -> std::io::Result<usize> {
    std::os::windows::fs::FileExt::seek_read(file, buffer, at)
}
#[cfg(unix)]
fn read_some(file: &File, buffer: &mut [u8], at: u64) -> std::io::Result<usize> {
    std::os::unix::fs::FileExt::read_at(file, buffer, at)
}

enum Data {
    Memory(RwLock<Vec<u8>>),
    Disk(RwLock<Option<File>>),
}

struct Source {
    data: Data,
    len: u64,
    newline: Newline,
    /// counts[i]: the newlines before chunk i. Filled by a background thread.
    counts: RwLock<Vec<u64>>,
    indexed: AtomicU64,
}

impl Source {
    fn memory(newline: Newline) -> Arc<Source> {
        Arc::new(Source { data: Data::Memory(RwLock::new(Vec::new())), len: 0, newline, counts: RwLock::new(Vec::new()), indexed: AtomicU64::new(0) })
    }

    fn disk(file: File, len: u64, newline: Newline) -> Arc<Source> {
        let source = Arc::new(Source { data: Data::Disk(RwLock::new(Some(file))), len, newline, counts: RwLock::new(vec![0]), indexed: AtomicU64::new(0) });
        if newline.width > 0 {
            let weak = Arc::downgrade(&source);
            std::thread::spawn(move || {
                let mut at = 0u64;
                let mut total = 0u64;
                let mut buffer = vec![0u8; (CHUNK * 8) as usize];
                // The document was closed: the source is gone and the thread ends.
                while let Some(source) = weak.upgrade() {
                    if at >= source.len {
                        break;
                    }
                    let n = (source.len - at).min(buffer.len() as u64) as usize;
                    if source.read(at, &mut buffer[..n]).is_err() {
                        break;
                    }
                    {
                        let mut counts = source.counts.write().unwrap();
                        for chunk in buffer[..n].chunks(CHUNK as usize) {
                            total += source.newline.count(chunk);
                            counts.push(total);
                        }
                    }
                    at += n as u64;
                    source.indexed.store(at, Ordering::Release);
                }
            });
        }
        source
    }

    fn read(&self, at: u64, out: &mut [u8]) -> Result<(), String> {
        match &self.data {
            Data::Memory(bytes) => {
                let bytes = bytes.read().unwrap();
                out.copy_from_slice(&bytes[at as usize..at as usize + out.len()]);
                Ok(())
            }
            Data::Disk(file) => {
                let file = file.read().unwrap();
                let file = file.as_ref().ok_or("the file is closed")?;
                let mut done = 0;
                while done < out.len() {
                    match read_some(file, &mut out[done..], at + done as u64) {
                        Ok(0) => return Err("파일이 다른 프로그램에서 짧아졌습니다. 다시 불러오세요. / The file was shortened by another program: reload it.".into()),
                        Ok(n) => done += n,
                        Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {}
                        Err(error) => return Err(text(error)),
                    }
                }
                Ok(())
            }
        }
    }

    fn newlines_before(&self, at: u64) -> Option<u64> {
        if self.indexed.load(Ordering::Acquire) < at {
            return None;
        }
        let chunk = at / CHUNK;
        let before = *self.counts.read().unwrap().get(chunk as usize)?;
        let mut rest = vec![0u8; (at - chunk * CHUNK) as usize];
        self.read(chunk * CHUNK, &mut rest).ok()?;
        Some(before + self.newline.count(&rest))
    }

    fn newlines(&self, from: u64, to: u64) -> Option<u64> {
        if let Data::Memory(bytes) = &self.data {
            return Some(self.newline.count(&bytes.read().unwrap()[from as usize..to as usize]));
        }
        Some(self.newlines_before(to)? - self.newlines_before(from)?)
    }

    /// The place just after the nth newline (n ≥ 1) at or after `from`.
    fn after_newline(&self, from: u64, n: u64) -> Option<u64> {
        if let Data::Memory(bytes) = &self.data {
            let bytes = bytes.read().unwrap();
            return self.newline.nth(&bytes[from as usize..], n).map(|at| from + at as u64);
        }
        let wanted = self.newlines_before(from)? + n;
        let (chunk, before) = {
            let counts = self.counts.read().unwrap();
            let chunk = counts.partition_point(|&c| c < wanted).checked_sub(1)?;
            (chunk as u64, counts[chunk])
        };
        let start = chunk * CHUNK;
        let mut buffer = vec![0u8; CHUNK.min(self.len - start) as usize];
        self.read(start, &mut buffer).ok()?;
        self.newline.nth(&buffer, wanted - before).map(|at| start + at as u64)
    }
}

// ───────────────────────── characters and line ends

/// How a line ends in the bytes: the character (\n, or \r in old Mac files) and its width.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Newline {
    byte: u8,
    /// 1: one byte; 2: UTF-16; 0: bytes without lines (the hex editor).
    width: usize,
    big_endian: bool,
}

impl Newline {
    fn is_at(&self, unit: &[u8]) -> bool {
        if self.width == 2 {
            unit.len() == 2 && if self.big_endian { unit[0] == 0 && unit[1] == self.byte } else { unit[1] == 0 && unit[0] == self.byte }
        } else {
            unit[0] == self.byte
        }
    }
    fn count(&self, bytes: &[u8]) -> u64 {
        match self.width {
            1 => memchr_iter(self.byte, bytes).count() as u64,
            2 => bytes.chunks_exact(2).filter(|u| self.is_at(u)).count() as u64,
            _ => 0,
        }
    }
    /// The index of the first newline.
    fn find(&self, bytes: &[u8]) -> Option<usize> {
        match self.width {
            1 => memchr::memchr(self.byte, bytes),
            2 => bytes.chunks_exact(2).position(|u| self.is_at(u)).map(|i| i * 2),
            _ => None,
        }
    }
    fn rfind(&self, bytes: &[u8]) -> Option<usize> {
        match self.width {
            1 => memrchr(self.byte, bytes),
            2 => bytes.chunks_exact(2).rposition(|u| self.is_at(u)).map(|i| i * 2),
            _ => None,
        }
    }
    /// The index after the nth newline.
    fn nth(&self, bytes: &[u8], n: u64) -> Option<usize> {
        let skip = n.checked_sub(1)? as usize;
        match self.width {
            1 => memchr_iter(self.byte, bytes).nth(skip).map(|i| i + 1),
            2 => bytes.chunks_exact(2).enumerate().filter(|(_, u)| self.is_at(u)).nth(skip).map(|(i, _)| i * 2 + 2),
            _ => None,
        }
    }
}

#[derive(Clone, Copy)]
struct Charset {
    name: &'static str,
    encoding: &'static encoding_rs::Encoding,
}

impl Charset {
    fn named(name: &str) -> Option<Charset> {
        let known = ["utf-8", "utf-8-bom", "utf-16le", "utf-16be"].into_iter().chain(files::CHARSETS).find(|n| *n == name)?;
        let label = if known == "utf-8-bom" { "utf-8" } else { known };
        Some(Charset { name: known, encoding: encoding_rs::Encoding::for_label(label.as_bytes())? })
    }

    fn width(&self) -> usize {
        if self.name.starts_with("utf-16") { 2 } else { 1 }
    }

    fn decode(&self, bytes: &[u8]) -> String {
        self.encoding.decode_without_bom_handling(bytes).0.into_owned()
    }

    fn encode(&self, value: &str) -> Result<Vec<u8>, String> {
        match self.name {
            "utf-8" | "utf-8-bom" => Ok(value.as_bytes().to_vec()),
            // (files::encode puts a BOM in front.)
            "utf-16le" | "utf-16be" => files::encode(value, self.name).map(|bytes| bytes[2..].to_vec()),
            name => files::encode(value, name),
        }
    }

    /// Feeds the bytes one by one; `step(bytes used, UTF-16 units so far)` stops with false.
    /// Returns whether the last character was complete.
    fn walk(&self, bytes: &[u8], mut step: impl FnMut(usize, usize) -> bool) {
        let mut decoder = self.encoding.new_decoder_without_bom_handling();
        let mut out = [0u16; 16];
        let mut units = 0;
        for (i, byte) in bytes.iter().enumerate() {
            let (_, _, written, _) = decoder.decode_to_utf16(std::slice::from_ref(byte), &mut out, false);
            units += written;
            if !step(i + 1, units) {
                return;
            }
        }
    }

    /// The byte where the UTF-16 column `column` starts.
    fn byte_of(&self, bytes: &[u8], column: usize) -> usize {
        if column == 0 {
            return 0;
        }
        let mut result = bytes.len();
        self.walk(bytes, |used, units| {
            if units < column {
                return true;
            }
            // (A broken character can come out together with the next one: stay before that one.)
            result = if units == column { used } else { used - 1 };
            false
        });
        result
    }

    fn column_of(&self, bytes: &[u8]) -> usize {
        self.decode(bytes).encode_utf16().count()
    }

    fn complete(&self, bytes: &[u8]) -> bool {
        if self.name.starts_with("utf-8") {
            return match std::str::from_utf8(&bytes[bytes.len().saturating_sub(3)..]) {
                Ok(_) => true,
                // Only the tail matters; a continuation byte at the front of it does not.
                Err(_) => bytes.iter().rev().take(3).position(|b| b & 0xC0 != 0x80).is_none_or(|back| {
                    let lead = bytes[bytes.len() - 1 - back];
                    let needed = if lead >= 0xF0 { 4 } else if lead >= 0xE0 { 3 } else if lead >= 0xC0 { 2 } else { 1 };
                    back + 1 >= needed
                }),
            };
        }
        let mut decoder = self.encoding.new_decoder_without_bom_handling();
        let mut out = vec![0u16; bytes.len() + 16];
        let (_, _, first, _) = decoder.decode_to_utf16(bytes, &mut out, false);
        let (_, _, rest, _) = decoder.decode_to_utf16(&[], &mut out[first..], true);
        rest == 0
    }

    /// The largest cut ≤ bytes.len() between two characters (the bytes start at a character).
    fn cut(&self, bytes: &[u8]) -> usize {
        (bytes.len().saturating_sub(4)..=bytes.len()).rev().find(|&end| end > 0 && self.complete(&bytes[..end])).unwrap_or(bytes.len())
    }

    /// Whether a character starts at `at` (the bytes before it may begin anywhere).
    fn starts_at(&self, bytes: &[u8], at: usize) -> bool {
        match self.name {
            "utf-8" | "utf-8-bom" => bytes.get(at).is_none_or(|b| b & 0xC0 != 0x80),
            "utf-16le" | "utf-16be" => at % 2 == 0,
            _ => {
                // No second byte of a character is below 0x30: decode from behind such a byte.
                let from = bytes[..at].iter().rposition(|&b| b < 0x30).map_or(0, |i| i + 1);
                self.complete(&bytes[from..at])
            }
        }
    }
}

// ───────────────────────── pieces

#[derive(Clone, Copy, Debug)]
struct Piece {
    source: u32,
    start: u64,
    len: u64,
    newlines: Option<u64>,
}

#[derive(Clone)]
struct Snapshot {
    sources: Vec<Arc<Source>>,
    pieces: Vec<Piece>,
    len: u64,
}

impl Snapshot {
    fn read(&self, at: u64, len: u64) -> Result<Vec<u8>, String> {
        let end = (at + len).min(self.len);
        let mut out = vec![0u8; end.saturating_sub(at) as usize];
        let mut pos = 0u64;
        for piece in &self.pieces {
            if pos >= end {
                break;
            }
            let (from, to) = (at.max(pos), end.min(pos + piece.len));
            if from < to {
                self.sources[piece.source as usize].read(piece.start + from - pos, &mut out[(from - at) as usize..(to - at) as usize])?;
            }
            pos += piece.len;
        }
        Ok(out)
    }

    /// The pieces of [from, to).
    fn cut(&self, from: u64, to: u64) -> Vec<Piece> {
        let mut out = Vec::new();
        let mut pos = 0u64;
        for piece in &self.pieces {
            if pos >= to {
                break;
            }
            push_part(&mut out, piece, from.max(pos) - pos, to.min(pos + piece.len).saturating_sub(pos));
            pos += piece.len;
        }
        out
    }

    /// Calls `each(start, end, block, block start)` for the matches that start in [from, to); false stops.
    fn matches(&self, search: &Search, from: u64, to: u64, job: &Job, mut each: impl FnMut(u64, u64, &[u8], u64) -> Result<bool, String>) -> Result<(), String> {
        let mut pos = from;
        while pos < to {
            job.check()?;
            // A few bytes before, for ^ and \b.
            let base = pos - pos.min(8);
            let limit = (pos + BLOCK).min(to);
            let block = self.read(base, limit + OVERLAP - base)?;
            let mut at = (pos - base) as usize;
            let mut next = limit;
            while let Some(found) = search.regex.find_at(&block, at) {
                let start = base + found.start() as u64;
                if start >= limit {
                    break;
                }
                let aligned = search.charset.is_none_or(|c| if c.width() == 2 { start % 2 == 0 } else { c.starts_at(&block, found.start()) });
                if found.is_empty() || !aligned {
                    at = found.start() + 1;
                    if at > block.len() {
                        break;
                    }
                    continue;
                }
                let end = base + found.end() as u64;
                if !each(start, end, &block, base)? {
                    return Ok(());
                }
                at = found.end();
                next = next.max(end);
            }
            pos = next;
        }
        Ok(())
    }

    fn find(&self, search: &Search, from: u64, backward: bool, job: &Job) -> Result<Option<(u64, u64)>, String> {
        let mut hit = None;
        if !backward {
            for (a, b) in [(from, self.len), (0, from.min(self.len))] {
                self.matches(search, a, b, job, |s, e, _, _| {
                    hit = Some((s, e));
                    Ok(false)
                })?;
                if hit.is_some() {
                    break;
                }
            }
            return Ok(hit);
        }
        for (low, high) in [(0, from), (from, self.len)] {
            let mut end = high;
            while end > low && hit.is_none() {
                let start = end.saturating_sub(BLOCK).max(low);
                // (Blocks of UTF-16 start at a whole character.)
                let start = start - start % 2 * u64::from(start > low);
                self.matches(search, start, end, job, |s, e, _, _| {
                    hit = Some((s, e));
                    Ok(true)
                })?;
                end = start;
            }
            if hit.is_some() {
                break;
            }
        }
        Ok(hit)
    }

    fn write_to(&self, out: &mut impl Write, job: &Job) -> Result<(), String> {
        let mut at = 0u64;
        for piece in &self.pieces {
            let mut done = 0u64;
            while done < piece.len {
                job.check()?;
                job.at(at + done, self.len);
                let mut buffer = vec![0u8; (piece.len - done).min(BLOCK) as usize];
                self.sources[piece.source as usize].read(piece.start + done, &mut buffer)?;
                out.write_all(&buffer).map_err(text)?;
                done += buffer.len() as u64;
            }
            at += piece.len;
        }
        Ok(())
    }
}

fn push_part(out: &mut Vec<Piece>, piece: &Piece, from: u64, to: u64) {
    if from < to {
        let whole = from == 0 && to == piece.len;
        out.push(Piece { source: piece.source, start: piece.start + from, len: to - from, newlines: if whole { piece.newlines } else { None } });
    }
}

struct Search {
    regex: Regex,
    charset: Option<Charset>,
    is_regex: bool,
}

#[derive(serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    pub text: String,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub whole_word: bool,
}

impl Search {
    fn new(query: &Query, charset: Charset) -> Result<Search, String> {
        let utf8 = charset.name.starts_with("utf-8");
        if query.regex && !utf8 {
            return Err("정규식은 UTF-8 파일에서만 찾을 수 있습니다. / Regular expressions work in UTF-8 files only.".into());
        }
        let pattern = if query.regex {
            query.text.clone()
        } else if utf8 {
            regex::escape(&query.text)
        } else {
            let mut pattern = String::new();
            for c in query.text.chars() {
                let mut forms = vec![c.to_string()];
                if !query.case_sensitive {
                    forms.extend([c.to_lowercase().to_string(), c.to_uppercase().to_string()]);
                }
                forms.dedup();
                let forms: Vec<String> = forms.iter().filter_map(|form| charset.encode(form).ok()).map(|bytes| bytes.iter().map(|b| format!("\\x{b:02x}")).collect()).collect();
                if forms.is_empty() {
                    return Err(format!("'{c}' ({})", charset.name));
                }
                pattern.push_str(&format!("(?:{})", forms.join("|")));
            }
            pattern
        };
        let pattern = if query.whole_word { format!(r"\b{{start-half}}(?:{pattern})\b{{end-half}}") } else { pattern };
        let regex = RegexBuilder::new(&pattern).case_insensitive(!query.case_sensitive && utf8).unicode(utf8).multi_line(true).crlf(true).build().map_err(text)?;
        Ok(Search { regex, charset: Some(charset), is_regex: query.regex })
    }

    fn bytes(needle: &[u8]) -> Result<Search, String> {
        let pattern: String = needle.iter().map(|b| format!("\\x{b:02x}")).collect();
        Ok(Search { regex: RegexBuilder::new(&pattern).unicode(false).size_limit(64 << 20).build().map_err(text)?, charset: None, is_regex: false })
    }

    /// What a match becomes: the text, with $1 … filled in for a regular expression.
    fn replacement(&self, block: &[u8], at: usize, with: &[u8]) -> Vec<u8> {
        if !self.is_regex {
            return with.to_vec();
        }
        let mut out = Vec::new();
        if let Some(captures) = self.regex.captures_at(block, at) {
            captures.expand(with, &mut out);
        }
        out
    }
}

// ───────────────────────── a document

#[derive(Clone, Copy, Debug, PartialEq)]
struct Row {
    /// Bytes, with the line end.
    len: u64,
    /// Bytes of the line end: 0 for a row that is only a part of a long line, and for the last row.
    end: u8,
}

/// The rows the page holds. `base` is the number of the first one: it goes down when rows are
/// added in front, so a row keeps its number while edits are on their way.
#[derive(Default)]
struct View {
    base: i64,
    start: u64,
    rows: VecDeque<Row>,
}

impl View {
    fn end(&self) -> u64 {
        self.start + self.rows.iter().map(|r| r.len).sum::<u64>()
    }
    fn index(&self, row: i64) -> Result<usize, String> {
        usize::try_from(row - self.base).ok().filter(|i| *i < self.rows.len()).ok_or_else(|| format!("row {row} is not loaded"))
    }
    fn start_of(&self, index: usize) -> u64 {
        self.start + self.rows.iter().take(index).map(|r| r.len).sum::<u64>()
    }
}

struct Change {
    at: u64,
    removed: Vec<Piece>,
    inserted: Vec<Piece>,
    group: u64,
    before: u64,
    after: u64,
}

struct Doc {
    path: PathBuf,
    charset: Charset,
    newline: Newline,
    eol: &'static str,
    /// The BOM: not part of the text, written back in front of it.
    head: Vec<u8>,
    body: Snapshot,
    undo: Vec<Change>,
    redo: Vec<Change>,
    version: u64,
    saved: u64,
    versions: u64,
    view: View,
    mtime: u64,
}

const fn length(pieces: &[Piece]) -> u64 {
    let (mut sum, mut i) = (0, 0);
    while i < pieces.len() {
        sum += pieces[i].len;
        i += 1;
    }
    sum
}

#[derive(Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub size: u64,
    /// The number of lines; null while they are still being counted.
    pub lines: Option<u64>,
    /// The line number of the window's first row.
    pub first_line: Option<u64>,
    pub start: u64,
    pub end: u64,
    pub dirty: bool,
    pub can_undo: bool,
    pub can_redo: bool,
    /// 0…1000 of the running search, replacement or save.
    pub permille: u32,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub base: i64,
    /// The rows, joined with \n.
    pub text: String,
    /// The rows (index) that go on in the next row: a long line.
    pub soft: Vec<u32>,
    pub at_start: bool,
    pub at_end: bool,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub from_row: i64,
    pub from_column: usize,
    pub to_row: i64,
    pub to_column: usize,
    pub from: u64,
    pub to: u64,
}

#[derive(Serialize, Debug, Default)]
pub struct Reply {
    pub status: Status,
    pub page: Option<Page>,
    pub place: Option<Place>,
    pub count: Option<u64>,
}

#[derive(Serialize, Debug)]
pub struct Opened {
    pub id: u32,
    pub encoding: &'static str,
    pub eol: &'static str,
    pub mtime: u64,
    pub readonly: bool,
    pub reply: Reply,
}

/// The character set from the beginning, the middle and the end of a file; an error for a binary file.
fn detect(file: &File, len: u64) -> Result<Charset, String> {
    let sample = |at: u64| -> Result<Vec<u8>, String> {
        let mut bytes = vec![0u8; (len - at).min(1 << 20) as usize];
        let mut done = 0;
        while done < bytes.len() {
            match read_some(file, &mut bytes[done..], at + done as u64).map_err(text)? {
                0 => break,
                n => done += n,
            }
        }
        bytes.truncate(done);
        Ok(bytes)
    };
    let head = sample(0)?;
    let name = if head.starts_with(&[0xEF, 0xBB, 0xBF]) {
        "utf-8-bom"
    } else if head.starts_with(&[0xFF, 0xFE]) {
        "utf-16le"
    } else if head.starts_with(&[0xFE, 0xFF]) {
        "utf-16be"
    } else if head.iter().take(8192).filter(|&&b| b == 0).count() > 8 {
        return Err(files::BINARY.into());
    } else {
        let valid = |bytes: &[u8], inside: bool| {
            let skip = if inside { bytes.iter().take(3).take_while(|b| **b & 0xC0 == 0x80).count() } else { 0 };
            match std::str::from_utf8(&bytes[skip..]) {
                Ok(_) => true,
                Err(error) => error.error_len().is_none(),
            }
        };
        if valid(&head, false) && valid(&sample(len / 2)?, true) && valid(&sample(len.saturating_sub(1 << 20))?, true) { "utf-8" } else { "euc-kr" }
    };
    Ok(Charset::named(name).unwrap())
}

impl Doc {
    fn open(path: &Path, encoding: Option<&str>) -> Result<Doc, String> {
        let file = File::open(path).map_err(text)?;
        let info = files::stat(path)?;
        let hex = encoding == Some("bytes");
        let charset = match encoding {
            Some("bytes") => Charset::named("utf-8").unwrap(),
            Some(name) => Charset::named(name).ok_or_else(|| format!("unknown encoding: {name}"))?,
            None => detect(&file, info.size)?,
        };
        let mut head = vec![0u8; info.size.min(1 << 20) as usize];
        let got = Source::disk(file.try_clone().map_err(text)?, info.size, Newline { byte: 0, width: 0, big_endian: false });
        got.read(0, &mut head)?;
        let bom: &[u8] = match charset.name {
            _ if hex => &[],
            "utf-8" | "utf-8-bom" => &[0xEF, 0xBB, 0xBF],
            "utf-16le" => &[0xFF, 0xFE],
            "utf-16be" => &[0xFE, 0xFF],
            _ => &[],
        };
        let skip = if !bom.is_empty() && head.starts_with(bom) { bom.len() } else { 0 };
        let mut newline = Newline { byte: b'\n', width: if hex { 0 } else { charset.width() }, big_endian: charset.name == "utf-16be" };
        let body = &head[skip..];
        let crs = Newline { byte: b'\r', ..newline }.count(body);
        let lfs = newline.count(body);
        let eol = if lfs == 0 && crs > 0 {
            newline.byte = b'\r';
            "cr"
        } else if crs * 2 > lfs {
            "crlf"
        } else {
            "lf"
        };
        let source = Source::disk(file, info.size, newline);
        let len = info.size - skip as u64;
        let pieces = if len > 0 { vec![Piece { source: 1, start: skip as u64, len, newlines: None }] } else { Vec::new() };
        Ok(Doc {
            path: path.to_path_buf(),
            charset,
            newline,
            eol,
            head: head[..skip].to_vec(),
            body: Snapshot { sources: vec![Source::memory(newline), source], pieces, len },
            undo: Vec::new(),
            redo: Vec::new(),
            version: 0,
            saved: 0,
            versions: 0,
            view: View::default(),
            mtime: info.mtime,
        })
    }

    /// Replaces [at, at + len) by pieces; returns the ones taken out.
    fn splice(&mut self, at: u64, len: u64, inserted: Vec<Piece>) -> Vec<Piece> {
        let end = at + len;
        let (mut first, mut last) = (self.body.pieces.len(), self.body.pieces.len());
        let (mut first_pos, mut pos) = (self.body.len, 0u64);
        for (i, piece) in self.body.pieces.iter().enumerate() {
            let next = pos + piece.len;
            if first == self.body.pieces.len() && next > at {
                first = i;
                first_pos = pos;
            }
            if next >= end && next > at {
                last = i + 1;
                break;
            }
            pos = next;
        }
        let touched: Vec<Piece> = self.body.pieces[first..last].to_vec();
        let (mut new, mut removed, mut tail) = (Vec::new(), Vec::new(), Vec::new());
        let mut pos = first_pos;
        for piece in &touched {
            let clip = |x: u64| x.clamp(pos, pos + piece.len) - pos;
            push_part(&mut new, piece, 0, clip(at));
            push_part(&mut removed, piece, clip(at), clip(end));
            push_part(&mut tail, piece, clip(end), piece.len);
            pos += piece.len;
        }
        self.body.len = self.body.len - len + length(&inserted);
        new.extend(inserted);
        new.extend(tail);
        self.body.pieces.splice(first..last, new);
        removed
    }

    fn new_version(&mut self) -> u64 {
        self.versions += 1;
        self.versions
    }

    fn change(&mut self, at: u64, len: u64, inserted: Vec<Piece>, group: u64) {
        let removed = self.splice(at, len, inserted.clone());
        let (before, after) = (self.version, self.new_version());
        self.version = after;
        self.redo.clear();
        self.undo.push(Change { at, removed, inserted, group, before, after });
    }

    /// Replaces [at, at + len) by bytes. Edits of one group are undone together.
    fn edit(&mut self, at: u64, len: u64, bytes: &[u8], group: u64) {
        if len == 0 && bytes.is_empty() {
            return;
        }
        let Data::Memory(memory) = &self.body.sources[MEMORY as usize].data else { unreachable!() };
        let start = {
            let mut memory = memory.write().unwrap();
            memory.extend_from_slice(bytes);
            (memory.len() - bytes.len()) as u64
        };
        // Typing on: the last piece just gets longer.
        if len == 0 && self.version != self.saved {
            if let Some(last) = self.undo.last_mut().filter(|c| c.group == group && c.removed.is_empty() && c.inserted.len() == 1) {
                let piece = &mut last.inserted[0];
                if piece.source == MEMORY && piece.start + piece.len == start && last.at + piece.len == at {
                    let mut pos = 0;
                    let same = self.body.pieces.iter_mut().find(|p| {
                        pos += p.len;
                        pos >= at
                    });
                    if let Some(same) = same.filter(|p| p.source == MEMORY && p.start + p.len == start) {
                        same.len += bytes.len() as u64;
                        same.newlines = None;
                        piece.len += bytes.len() as u64;
                        piece.newlines = None;
                        self.body.len += bytes.len() as u64;
                        self.versions += 1;
                        self.version = self.versions;
                        last.after = self.versions;
                        self.redo.clear();
                        return;
                    }
                }
            }
        }
        let inserted = if bytes.is_empty() { Vec::new() } else { vec![Piece { source: MEMORY, start, len: bytes.len() as u64, newlines: None }] };
        self.change(at, len, inserted, group);
    }

    /// One step back (or forward again); returns the place that changed.
    fn step(&mut self, redo: bool) -> Option<(u64, u64)> {
        let mut place = None;
        let group = (if redo { &self.redo } else { &self.undo }).last()?.group;
        while let Some(change) = (if redo { &mut self.redo } else { &mut self.undo }).pop_if(|c| c.group == group) {
            let (out, back) = if redo { (&change.removed, &change.inserted) } else { (&change.inserted, &change.removed) };
            self.splice(change.at, length(out), back.clone());
            self.version = if redo { change.after } else { change.before };
            // (Replace all changes everything: the cursor just goes to the top.)
            let size = length(back);
            place = Some((change.at, change.at + if size > OVERLAP { 0 } else { size }));
            (if redo { &mut self.undo } else { &mut self.redo }).push(change);
        }
        place
    }

    // ───────── lines

    fn newlines_before(&mut self, at: u64) -> Option<u64> {
        let mut pos = 0u64;
        let mut total = 0u64;
        for piece in &mut self.body.pieces {
            if pos >= at {
                break;
            }
            let source = &self.body.sources[piece.source as usize];
            if pos + piece.len <= at {
                if piece.newlines.is_none() {
                    piece.newlines = source.newlines(piece.start, piece.start + piece.len);
                }
                total += piece.newlines?;
            } else {
                total += source.newlines(piece.start, piece.start + at - pos)?;
            }
            pos += piece.len;
        }
        Some(total)
    }

    /// Where a line (1-based) starts; past the end: the end.
    fn line_start(&mut self, line: u64) -> Option<u64> {
        let mut left = line.saturating_sub(1);
        if left == 0 {
            return Some(0);
        }
        self.newlines_before(self.body.len)?;
        let mut pos = 0u64;
        for piece in &self.body.pieces {
            let here = piece.newlines?;
            if here >= left {
                let source = &self.body.sources[piece.source as usize];
                return source.after_newline(piece.start, left).map(|at| pos + at - piece.start);
            }
            left -= here;
            pos += piece.len;
        }
        Some(self.body.len)
    }

    // ───────── rows

    /// A good place to start reading at or before `at`: a line start when one is near, a character otherwise.
    fn align(&self, at: u64) -> Result<u64, String> {
        if at == 0 || at >= self.body.len {
            return Ok(at.min(self.body.len));
        }
        let width = self.charset.width() as u64;
        let at = at - at % width;
        let from = at.saturating_sub(BEFORE);
        let bytes = self.body.read(from, at - from + 4)?;
        let here = (at - from) as usize;
        if let Some(i) = self.newline.rfind(&bytes[..here]) {
            return Ok(from + (i + self.newline.width) as u64);
        }
        if from == 0 {
            return Ok(0);
        }
        Ok((here.saturating_sub(4)..=here).rev().find(|&i| (i as u64).is_multiple_of(width) && self.charset.starts_at(&bytes, i)).map_or(at, |i| from + i as u64))
    }

    /// The bytes [from, to) as rows. `last`: to is the end of the document (which always has a last row).
    fn rows(&self, bytes: &[u8], last: bool) -> Vec<Row> {
        let mut rows = Vec::new();
        let mut at = 0;
        while at < bytes.len() {
            let rest = &bytes[at..];
            let near = &rest[..rest.len().min(SEGMENT)];
            let (len, end) = match self.newline.find(near) {
                Some(i) => {
                    let w = self.newline.width;
                    let cr = self.newline.byte == b'\n' && i >= w && Newline { byte: b'\r', ..self.newline }.is_at(&rest[i - w..i]);
                    (i + w, if cr { 2 * w } else { w })
                }
                None if near.len() < SEGMENT => (near.len(), 0),
                None => {
                    let mut cut = self.charset.cut(near);
                    let w = self.newline.width;
                    if cut > w && (Newline { byte: b'\r', ..self.newline }).is_at(&near[cut - w..cut]) {
                        cut -= w; // \r\n stays together
                    }
                    (cut, 0)
                }
            };
            rows.push(Row { len: len as u64, end: end as u8 });
            at += len;
        }
        if last && rows.last().is_none_or(|r| r.end > 0) {
            rows.push(Row { len: 0, end: 0 });
        }
        rows
    }

    /// A block that starts at `from` and ends after a row, about `size` long.
    fn block(&self, from: u64, size: u64) -> Result<(Vec<u8>, bool), String> {
        let mut bytes = self.body.read(from, size)?;
        if from + bytes.len() as u64 >= self.body.len {
            return Ok((bytes, true));
        }
        let end = self.newline.rfind(&bytes).map_or_else(|| self.charset.cut(&bytes), |i| i + self.newline.width);
        bytes.truncate(end);
        Ok((bytes, false))
    }

    fn page(&self, base: i64, bytes: &[u8], rows: &[Row], at_start: bool, at_end: bool) -> Page {
        let mut page = Page { base, at_start, at_end, ..Page::default() };
        let mut at = 0usize;
        for (i, row) in rows.iter().enumerate() {
            if i > 0 {
                page.text.push('\n');
            }
            let line = self.charset.decode(&bytes[at..at + row.len as usize - row.end as usize]);
            if line.contains('\n') { page.text.push_str(&line.replace('\n', "\u{240A}")) } else { page.text.push_str(&line) }
            if row.end == 0 && !(at_end && i + 1 == rows.len()) {
                page.soft.push(i as u32);
            }
            at += row.len as usize;
        }
        page
    }

    /// A new window around `at`.
    fn load(&mut self, at: u64) -> Result<Page, String> {
        let at = at.min(self.body.len);
        let start = self.align(at.saturating_sub(BEFORE))?;
        let (bytes, last) = self.block(start, at - start + AFTER)?;
        let rows = self.rows(&bytes, last);
        let base = self.view.base + self.view.rows.len() as i64 + 1;
        let page = self.page(base, &bytes, &rows, start == 0, last);
        self.view = View { base, start, rows: rows.into() };
        Ok(page)
    }

    /// The window grows upwards or downwards: the added rows.
    fn more(&mut self, up: bool) -> Result<Page, String> {
        if up {
            let end = self.view.start;
            let start = self.align(end.saturating_sub(AFTER))?;
            let bytes = self.body.read(start, end - start)?;
            let rows = self.rows(&bytes, false);
            let base = self.view.base - rows.len() as i64;
            let page = self.page(base, &bytes, &rows, start == 0, false);
            for row in rows.into_iter().rev() {
                self.view.rows.push_front(row);
            }
            self.view.base = base;
            self.view.start = start;
            return Ok(page);
        }
        let start = self.view.end();
        let base = self.view.base + self.view.rows.len() as i64;
        let done = start >= self.body.len && self.view.rows.back().is_some_and(|r| r.end == 0);
        if done {
            return Ok(Page { base, at_end: true, ..Page::default() });
        }
        let (bytes, last) = self.block(start, AFTER)?;
        let rows = self.rows(&bytes, last);
        let page = self.page(base, &bytes, &rows, false, last);
        self.view.rows.extend(rows);
        Ok(page)
    }

    /// The page dropped the rows outside [first, last].
    fn trim(&mut self, first: i64, last: i64) {
        while self.view.base < first && self.view.rows.len() > 1 {
            self.view.start += self.view.rows.pop_front().unwrap().len;
            self.view.base += 1;
        }
        while self.view.base + self.view.rows.len() as i64 - 1 > last && self.view.rows.len() > 1 {
            self.view.rows.pop_back();
        }
    }

    /// The byte offset of a row and column of the window.
    fn offset(&self, row: i64, column: usize) -> Result<u64, String> {
        let index = self.view.index(row)?;
        let (start, r) = (self.view.start_of(index), self.view.rows[index]);
        let bytes = self.body.read(start, r.len - r.end as u64)?;
        Ok(start + self.charset.byte_of(&bytes, column) as u64)
    }

    fn row_column(&self, at: u64) -> Result<(i64, usize), String> {
        let mut pos = self.view.start;
        for (i, row) in self.view.rows.iter().enumerate() {
            if at < pos + row.len || i + 1 == self.view.rows.len() {
                let content = row.len - row.end as u64;
                let bytes = self.body.read(pos, at.saturating_sub(pos).min(content))?;
                return Ok((self.view.base + i as i64, self.charset.column_of(&bytes)));
            }
            pos += row.len;
        }
        Ok((self.view.base, 0))
    }

    fn place(&self, from: u64, to: u64) -> Result<Place, String> {
        let (from_row, from_column) = self.row_column(from)?;
        let (to_row, to_column) = self.row_column(to)?;
        Ok(Place { from_row, from_column, to_row, to_column, from, to })
    }

    /// An edit made in the window.
    fn edit_rows(&mut self, edit: &RowEdit) -> Result<(), String> {
        let (first, last) = (self.view.index(edit.from_row)?, self.view.index(edit.to_row)?);
        let from = self.offset(edit.from_row, edit.from_column)?;
        let to = self.offset(edit.to_row, edit.to_column)?.max(from);
        let eol = match self.eol {
            "crlf" => "\r\n",
            "cr" => "\r",
            _ => "\n",
        };
        let eol = self.charset.encode(eol)?;
        let lines: Vec<Vec<u8>> = edit.text.split('\n').map(|line| self.charset.encode(line)).collect::<Result<_, _>>()?;
        let bytes = lines.join(&eol[..]);
        let before = from - self.view.start_of(first);
        let last_row = self.view.rows[last];
        let after = self.view.start_of(last) + last_row.len - to;
        self.edit(from, to - from, &bytes, edit.group);
        let mut rows: Vec<Row> = lines.iter().map(|line| Row { len: (line.len() + eol.len()) as u64, end: eol.len() as u8 }).collect();
        rows[0].len += before;
        let tail = rows.last_mut().unwrap();
        tail.len = tail.len - eol.len() as u64 + after;
        tail.end = last_row.end;
        let rest = self.view.rows.split_off(last + 1);
        self.view.rows.truncate(first);
        self.view.rows.extend(rows);
        self.view.rows.extend(rest);
        Ok(())
    }

    fn status(&mut self) -> Status {
        let first_line = self.newlines_before(self.view.start).map(|n| n + 1);
        let lines = self.newlines_before(self.body.len).map(|n| n + 1);
        Status { size: self.body.len + self.head.len() as u64, lines, first_line, start: self.view.start, end: self.view.end(), dirty: self.version != self.saved, can_undo: !self.undo.is_empty(), can_redo: !self.redo.is_empty(), permille: 0 }
    }
}

#[derive(serde::Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RowEdit {
    pub from_row: i64,
    pub from_column: usize,
    pub to_row: i64,
    pub to_column: usize,
    pub text: String,
    pub group: u64,
}

/// Where to look: a byte offset, or a row and column of the window.
#[derive(serde::Deserialize, Debug, Clone, Copy)]
#[serde(untagged)]
pub enum At {
    Byte(u64),
    Row(i64, usize),
}

// ───────────────────────── find / replace in files, for a file that is not open

/// The lines with a match (one hit per line), at most `max`.
pub fn search_file(path: &Path, query: &str, case_sensitive: bool, whole_word: bool, max: usize) -> Result<Vec<crate::explorer::Hit>, String> {
    let doc = Doc::open(path, None)?;
    let search = Search::new(&Query { text: query.into(), case_sensitive, regex: false, whole_word }, doc.charset)?;
    let mut hits = Vec::new();
    // Counted so far: `line` is the number of the line that starts at `line_start`.
    let (mut counted, mut line, mut line_start, mut last) = (0u64, 1u64, 0u64, 0u64);
    doc.body.matches(&search, 0, doc.body.len, &Job::default(), |start, _, _, _| {
        while counted < start {
            let bytes = doc.body.read(counted, (start - counted).min(BLOCK))?;
            line += doc.newline.count(&bytes);
            if let Some(i) = doc.newline.rfind(&bytes) {
                line_start = counted + (i + doc.newline.width) as u64;
            }
            counted += bytes.len() as u64;
        }
        if line == last {
            return Ok(true);
        }
        last = line;
        let shown = doc.body.read(line_start, 1200)?;
        let end = doc.newline.find(&shown).unwrap_or(shown.len());
        let text: String = doc.charset.decode(&shown[..end]).trim_end_matches('\r').chars().take(300).collect();
        // (A column far inside an endless line is not worth reading all of it.)
        let column = if start - line_start > BLOCK { 1 } else { doc.charset.decode(&doc.body.read(line_start, start - line_start)?).chars().count() + 1 };
        hits.push(crate::explorer::Hit { path: path.to_path_buf(), line: line as usize, column, text });
        Ok(hits.len() < max)
    })?;
    Ok(hits)
}

/// Replaces every match in a file; the number replaced.
pub fn replace_in_file(path: &Path, query: &str, replacement: &str, case_sensitive: bool, whole_word: bool) -> Result<usize, String> {
    let entry = Entry { doc: Mutex::new(Doc::open(path, None)?), job: Arc::default() };
    let query = Query { text: query.into(), case_sensitive, regex: false, whole_word };
    let count = entry.replace_all(&query, replacement, 0, 1)?.count.unwrap_or(0);
    if count > 0 {
        entry.save(path)?;
    }
    Ok(count as usize)
}

// ───────────────────────── the open documents

pub struct Entry {
    doc: Mutex<Doc>,
    pub job: Arc<Job>,
}

#[derive(Default)]
pub struct Store {
    next: AtomicU32,
    docs: Mutex<HashMap<u32, Arc<Entry>>>,
}

impl Store {
    pub fn open(&self, path: &Path, encoding: Option<&str>) -> Result<Opened, String> {
        let mut doc = Doc::open(path, encoding)?;
        let page = if encoding == Some("bytes") { None } else { Some(doc.load(0)?) };
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let opened = Opened {
            id,
            encoding: doc.charset.name,
            eol: doc.eol,
            mtime: doc.mtime,
            // (Escape sequences switch the meaning of the bytes: typing in the middle would break them.)
            readonly: doc.charset.name == "iso-2022-jp",
            reply: Reply { status: doc.status(), page, ..Reply::default() },
        };
        self.docs.lock().unwrap().insert(id, Arc::new(Entry { doc: Mutex::new(doc), job: Arc::default() }));
        Ok(opened)
    }

    pub fn close(&self, id: u32) {
        if let Some(entry) = self.docs.lock().unwrap().remove(&id) {
            entry.job.cancel();
        }
    }

    pub fn get(&self, id: u32) -> Result<Arc<Entry>, String> {
        self.docs.lock().unwrap().get(&id).cloned().ok_or_else(|| "the document is closed".into())
    }
}

impl Entry {
    fn lock(&self) -> MutexGuard<'_, Doc> {
        self.doc.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn reply(&self, doc: &mut Doc, page: Option<Page>, place: Option<Place>) -> Reply {
        let status = Status { permille: self.job.permille(), ..doc.status() };
        Reply { status, page, place, count: None }
    }

    pub fn cancel(&self) {
        self.job.cancel();
    }

    pub fn status(&self) -> Reply {
        self.reply(&mut self.lock(), None, None)
    }

    pub fn load(&self, at: u64) -> Result<Reply, String> {
        let mut doc = self.lock();
        let page = doc.load(at)?;
        let at = at.min(doc.body.len);
        let place = doc.place(at, at)?;
        Ok(self.reply(&mut doc, Some(page), Some(place)))
    }

    /// Null while the lines are still being counted.
    pub fn load_line(&self, line: u64) -> Result<Option<Reply>, String> {
        let at = self.lock().line_start(line);
        at.map(|at| self.load(at)).transpose()
    }

    pub fn more(&self, up: bool) -> Result<Reply, String> {
        let mut doc = self.lock();
        let page = doc.more(up)?;
        Ok(self.reply(&mut doc, Some(page), None))
    }

    pub fn trim(&self, first: i64, last: i64) -> Reply {
        let mut doc = self.lock();
        doc.trim(first, last);
        self.reply(&mut doc, None, None)
    }

    pub fn edit(&self, edits: &[RowEdit]) -> Result<Reply, String> {
        let mut doc = self.lock();
        for edit in edits {
            doc.edit_rows(edit)?;
        }
        Ok(self.reply(&mut doc, None, None))
    }

    /// Shows [from, to): the window moves there unless it holds the place already.
    fn reveal(&self, doc: &mut Doc, from: u64, to: u64, fresh: bool) -> Result<Reply, String> {
        let inside = !fresh && from >= doc.view.start && to <= doc.view.end();
        let page = if inside { None } else { Some(doc.load(from)?) };
        let place = doc.place(from, to)?;
        Ok(self.reply(doc, page, Some(place)))
    }

    /// Undo or redo; for a text document the window is loaded again at the changed place.
    pub fn step(&self, redo: bool) -> Result<Reply, String> {
        let mut doc = self.lock();
        let Some((from, to)) = doc.step(redo) else { return Ok(self.reply(&mut doc, None, None)) };
        if doc.newline.width == 0 {
            let place = Place { from, to, ..Place::default() };
            return Ok(self.reply(&mut doc, None, Some(place)));
        }
        self.reveal(&mut doc, from, to, true)
    }

    pub fn find(&self, query: &Query, at: At, backward: bool) -> Result<Reply, String> {
        self.job.start();
        let (body, search, from) = {
            let doc = self.lock();
            let from = match at {
                At::Byte(at) => at.min(doc.body.len),
                At::Row(row, column) => doc.offset(row, column)?,
            };
            (doc.body.clone(), Search::new(query, doc.charset)?, from)
        };
        let hit = body.find(&search, from, backward, &self.job)?;
        let mut doc = self.lock();
        match hit {
            Some((from, to)) => self.reveal(&mut doc, from, to, false),
            None => Ok(self.reply(&mut doc, None, None)),
        }
    }

    /// Replaces the match at [from, to) if it is still one.
    pub fn replace(&self, query: &Query, with: &str, from: u64, to: u64, group: u64) -> Result<Reply, String> {
        let mut doc = self.lock();
        let search = Search::new(query, doc.charset)?;
        let base = from.saturating_sub(8);
        let block = doc.body.read(base, to - base + OVERLAP)?;
        let at = (from - base) as usize;
        if search.regex.find_at(&block, at).is_none_or(|m| m.start() != at || base + m.end() as u64 != to) {
            return Ok(self.reply(&mut doc, None, None));
        }
        let with = doc.charset.encode(with)?;
        let bytes = search.replacement(&block, at, &with);
        doc.edit(from, to - from, &bytes, group);
        self.reveal(&mut doc, from, from + bytes.len() as u64, true)
    }

    pub fn replace_all(&self, query: &Query, with: &str, at: u64, group: u64) -> Result<Reply, String> {
        self.job.start();
        let (body, search, with, version, newline) = {
            let doc = self.lock();
            (doc.body.clone(), Search::new(query, doc.charset)?, doc.charset.encode(with)?, doc.version, doc.newline)
        };
        let mut count = 0u64;
        // Few matches: the pieces between them stay pieces of the file.
        let mut found: Vec<(u64, u64, Vec<u8>)> = Vec::new();
        body.matches(&search, 0, body.len, &self.job, |start, end, block, base| {
            count += 1;
            self.job.at(start, body.len);
            found.push((start, end, search.replacement(block, (start - base) as usize, &with)));
            Ok(found.len() <= MAX_REPLACED_PIECES)
        })?;
        let changed = || "the document changed while replacing".to_string();
        let mut doc;
        if found.len() > MAX_REPLACED_PIECES {
            // Many: the new text goes to a temporary file (deleted when the document is closed).
            drop(found);
            count = 0;
            let file = tempfile::tempfile().map_err(text)?;
            let mut out = BufWriter::with_capacity(1 << 20, &file);
            let mut done = 0u64;
            let mut size = 0u64;
            let copy = |out: &mut BufWriter<&File>, from: u64, to: u64| -> Result<(), String> {
                let mut at = from;
                while at < to {
                    let bytes = body.read(at, (to - at).min(BLOCK))?;
                    out.write_all(&bytes).map_err(text)?;
                    at += bytes.len() as u64;
                }
                Ok(())
            };
            body.matches(&search, 0, body.len, &self.job, |start, end, block, base| {
                count += 1;
                self.job.at(start, body.len);
                // (Most gaps are inside the block that is already in the memory.)
                if done >= base { out.write_all(&block[(done - base) as usize..(start - base) as usize]).map_err(text)? } else { copy(&mut out, done, start)? }
                let new = search.replacement(block, (start - base) as usize, &with);
                out.write_all(&new).map_err(text)?;
                size += start - done + new.len() as u64;
                done = end;
                Ok(true)
            })?;
            copy(&mut out, done, body.len)?;
            size += body.len - done;
            out.flush().map_err(text)?;
            drop(out);
            doc = self.lock();
            if doc.version != version {
                return Err(changed());
            }
            doc.body.sources.push(Source::disk(file, size, newline));
            let source = doc.body.sources.len() as u32 - 1;
            let len = doc.body.len;
            let pieces = if size > 0 { vec![Piece { source, start: 0, len: size, newlines: None }] } else { Vec::new() };
            doc.change(0, len, pieces, group);
        } else {
            doc = self.lock();
            if doc.version != version {
                return Err(changed());
            }
            if count > 0 {
                let (first, last) = (found[0].0, found[found.len() - 1].1);
                let mut pieces = Vec::new();
                let old = Snapshot { sources: Vec::new(), pieces: body.cut(first, last), len: last - first };
                // One walk through the old pieces: the parts between the matches are kept.
                let mut gaps = found.windows(2).map(|w| (w[0].1 - first, w[1].0 - first)).peekable();
                let add = |pieces: &mut Vec<Piece>, doc: &Doc, bytes: &[u8]| {
                    if !bytes.is_empty() {
                        let Data::Memory(memory) = &doc.body.sources[MEMORY as usize].data else { unreachable!() };
                        let mut memory = memory.write().unwrap();
                        pieces.push(Piece { source: MEMORY, start: memory.len() as u64, len: bytes.len() as u64, newlines: None });
                        memory.extend_from_slice(bytes);
                    }
                };
                let mut next = 0;
                add(&mut pieces, &doc, &found[next].2);
                let mut pos = 0u64;
                for piece in &old.pieces {
                    let end = pos + piece.len;
                    while let Some(&(from, to)) = gaps.peek() {
                        if from >= end && from < to {
                            break;
                        }
                        push_part(&mut pieces, piece, from.max(pos) - pos, to.min(end).saturating_sub(pos));
                        if to > end {
                            break;
                        }
                        gaps.next();
                        next += 1;
                        add(&mut pieces, &doc, &found[next].2);
                    }
                    pos = end;
                }
                doc.change(first, last - first, pieces, group);
            }
        }
        let at = at.min(doc.body.len);
        let mut reply = if count > 0 { self.reveal(&mut doc, at, at, true)? } else { self.reply(&mut doc, None, None) };
        reply.count = Some(count);
        Ok(reply)
    }

    /// The bytes of [at, at + len) (the hex editor).
    pub fn bytes(&self, at: u64, len: u64) -> Result<Vec<u8>, String> {
        self.lock().body.read(at, len.min(BLOCK))
    }

    pub fn edit_bytes(&self, at: u64, len: u64, bytes: &[u8], group: u64) -> Result<Reply, String> {
        let mut doc = self.lock();
        let at = at.min(doc.body.len);
        let len = len.min(doc.body.len - at);
        doc.edit(at, len, bytes, group);
        Ok(self.reply(&mut doc, None, None))
    }

    pub fn find_bytes(&self, needle: &[u8], from: u64) -> Result<Option<(u64, u64)>, String> {
        self.job.start();
        let body = self.lock().body.clone();
        body.find(&Search::bytes(needle)?, from.min(body.len), false, &self.job)
    }

    /// Writes the document: to a temporary file next to the target, which then takes its name.
    pub fn save(&self, path: &Path) -> Result<files::Stat, String> {
        self.job.start();
        let (body, head, version) = {
            let doc = self.lock();
            (doc.body.clone(), doc.head.clone(), doc.version)
        };
        let (temp, file) = files::temp_beside(path)?;
        let written = (|| {
            let mut out = BufWriter::with_capacity(1 << 20, Steady::new(&file));
            out.write_all(&head).map_err(text)?;
            body.write_to(&mut out, &self.job)?;
            out.flush().map_err(text)?;
            drop(out);
            file.sync_all().map_err(text)
        })();
        drop(file);
        if let Err(error) = written {
            let _ = std::fs::remove_file(&temp);
            return Err(error);
        }
        let mut doc = self.lock();
        if std::fs::rename(&temp, path).is_err() {
            // Some file systems do not replace a file that is open: close it, and go on with the new one.
            let source = doc.body.sources[1].clone();
            let Data::Disk(slot) = &source.data else { unreachable!() };
            let mut slot = slot.write().unwrap();
            *slot = None;
            if let Err(error) = std::fs::rename(&temp, path) {
                let _ = std::fs::remove_file(&temp);
                *slot = File::open(&doc.path).ok();
                return Err(text(error));
            }
            drop(slot);
            if doc.version != version {
                return Err("the document changed while saving".into());
            }
            let encoding = if doc.newline.width == 0 { "bytes" } else { doc.charset.name };
            let view = std::mem::take(&mut doc.view);
            *doc = Doc::open(path, Some(encoding))?;
            doc.view = view;
            return files::stat(path);
        }
        doc.path = path.to_path_buf();
        doc.saved = version;
        let stat = files::stat(path)?;
        doc.mtime = stat.mtime;
        Ok(stat)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Open {
        _dir: tempfile::TempDir,
        path: PathBuf,
        store: Store,
        id: u32,
        opened: Opened,
    }

    fn open(bytes: &[u8], encoding: Option<&str>) -> Open {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("big.txt");
        std::fs::write(&path, bytes).unwrap();
        let store = Store::default();
        let opened = store.open(&path, encoding).unwrap();
        Open { _dir: dir, path, store, id: opened.id, opened }
    }

    impl Open {
        fn entry(&self) -> Arc<Entry> {
            self.store.get(self.id).unwrap()
        }
        fn all(&self) -> Vec<u8> {
            let doc = self.entry();
            let doc = doc.lock();
            doc.body.read(0, doc.body.len).unwrap()
        }
        fn indexed(&self) {
            for _ in 0..500 {
                if self.entry().status().status.lines.is_some() {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            panic!("never indexed");
        }
        /// The window's bytes are always the document's bytes at the same place.
        fn view_fits(&self) {
            let entry = self.entry();
            let doc = entry.lock();
            assert!(doc.view.end() <= doc.body.len);
            let mut pos = doc.view.start;
            for (i, row) in doc.view.rows.iter().enumerate() {
                let bytes = doc.body.read(pos, row.len).unwrap();
                let count = doc.newline.count(&bytes);
                assert_eq!(count, u64::from(row.end > 0), "row {i}");
                pos += row.len;
            }
        }
    }

    fn edit(from_row: i64, from_column: usize, to_row: i64, to_column: usize, text: &str, group: u64) -> RowEdit {
        RowEdit { from_row, from_column, to_row, to_column, text: text.into(), group }
    }
    fn query(text: &str) -> Query {
        Query { text: text.into(), case_sensitive: false, regex: false, whole_word: false }
    }
    fn lines(n: usize, eol: &str) -> String {
        (1..=n).map(|i| format!("line {i} 가나다{eol}")).collect()
    }

    #[test]
    fn scrolling_from_top_to_end_and_back_shows_every_line() {
        let all = lines(60_000, "\r\n");
        let f = open(all.as_bytes(), None);
        assert_eq!((f.opened.encoding, f.opened.eol), ("utf-8", "crlf"));
        let first = f.opened.reply.page.as_ref().unwrap();
        let mut rows: Vec<String> = first.text.split('\n').map(String::from).collect();
        let mut end = first.at_end;
        while !end {
            let page = f.entry().more(false).unwrap().page.unwrap();
            rows.extend(page.text.split('\n').map(String::from));
            end = page.at_end;
        }
        assert_eq!(rows.join("\r\n"), all);
        f.view_fits();

        let last = f.entry().load(u64::MAX).unwrap();
        let mut page = last.page.unwrap();
        let mut back: Vec<String> = page.text.split('\n').map(String::from).collect();
        while !page.at_start {
            page = f.entry().more(true).unwrap().page.unwrap();
            back.splice(0..0, page.text.split('\n').map(String::from));
        }
        assert_eq!(back.join("\r\n"), all);
        f.view_fits();
    }

    #[test]
    fn counts_lines_and_goes_to_one_also_after_edits() {
        let f = open(lines(200_000, "\n").as_bytes(), None);
        f.indexed();
        assert_eq!(f.entry().status().status.lines, Some(200_001));
        let reply = f.entry().load_line(150_000).unwrap().unwrap();
        let place = reply.place.unwrap();
        let page = reply.page.unwrap();
        assert_eq!(page.text.split('\n').nth((place.from_row - page.base) as usize).unwrap(), "line 150000 가나다");
        assert_eq!(reply.status.first_line.unwrap() + (place.from_row - page.base) as u64, 150_000);

        f.entry().edit(&[edit(place.from_row, 0, place.from_row, 0, "a\nb\n", 1)]).unwrap();
        f.view_fits();
        assert_eq!(f.entry().status().status.lines, Some(200_003));
        let reply = f.entry().load_line(150_002).unwrap().unwrap();
        let (place, page) = (reply.place.unwrap(), reply.page.unwrap());
        assert_eq!(page.text.split('\n').nth((place.from_row - page.base) as usize).unwrap(), "line 150000 가나다");
        assert_eq!(f.entry().load_line(10_000_000).unwrap().unwrap().place.unwrap().from, f.all().len() as u64);
    }

    #[test]
    fn edits_undo_redo_and_save_keep_the_rest_of_the_bytes() {
        // A broken byte in the middle stays as it is.
        let mut bytes = b"\xEF\xBB\xBFone\r\ntwo ".to_vec();
        bytes.push(0xFF);
        bytes.extend(" 한글 끝\r\nthree".as_bytes());
        let f = open(&bytes, None);
        assert_eq!(f.opened.encoding, "utf-8-bom");
        let e = f.entry();
        let base = f.opened.reply.page.as_ref().unwrap().base;
        // After "two ? 한": a column counts the broken byte as one character.
        e.edit(&[edit(base + 1, 7, base + 1, 7, "X\nY", 1)]).unwrap();
        f.view_fits();
        let mut want = b"one\r\ntwo ".to_vec();
        want.push(0xFF);
        want.extend(" 한X\r\nY글 끝\r\nthree".as_bytes());
        assert_eq!(f.all(), want);
        // Typing: one group, one undo step.
        for (i, c) in ["a", "b", "c"].into_iter().enumerate() {
            e.edit(&[edit(base + 3, 5 + i, base + 3, 5 + i, c, 2)]).unwrap();
        }
        // Deleting across a line end.
        e.edit(&[edit(base, 3, base + 1, 0, "", 3)]).unwrap();
        f.view_fits();
        assert!(f.all().starts_with(b"onetwo ") && f.all().ends_with(b"threeabc"));
        assert!(e.status().status.dirty);
        e.save(&f.path).unwrap();
        assert!(!e.status().status.dirty);
        let saved = std::fs::read(&f.path).unwrap();
        assert_eq!(saved, [&b"\xEF\xBB\xBF"[..], &f.all()].concat());
        assert_eq!(std::fs::read_dir(f.path.parent().unwrap()).unwrap().count(), 1, "no temporary file is left");
        // The old text is still there to go back to, after the save too.
        for _ in 0..3 {
            e.step(false).unwrap();
        }
        assert_eq!(f.all(), bytes[3..]);
        assert!(e.status().status.dirty && !e.status().status.can_undo);
        for _ in 0..3 {
            e.step(true).unwrap();
        }
        assert!(!e.status().status.dirty);
        assert_eq!(f.all(), saved[3..]);
        f.view_fits();
    }

    #[test]
    fn one_very_long_line_is_shown_in_rows_and_edited_in_place() {
        let long = "가나다라 abc ".repeat(40_000);
        let f = open(long.as_bytes(), None);
        let page = f.opened.reply.page.as_ref().unwrap();
        assert!(page.soft.len() > 5 && !page.text.contains('\u{FFFD}'));
        let row = page.text.split('\n').nth(3).unwrap().to_string();
        assert!(row.len() <= SEGMENT);
        f.entry().edit(&[edit(page.base + 3, 2, page.base + 3, 4, "★", 1)]).unwrap();
        f.view_fits();
        let at: usize = page.text.split('\n').take(3).map(str::len).sum::<usize>() + row.chars().take(2).map(char::len_utf8).sum::<usize>();
        let cut: usize = row.chars().skip(2).take(2).map(char::len_utf8).sum();
        assert_eq!(String::from_utf8(f.all()).unwrap(), format!("{}★{}", &long[..at], &long[at + cut..]));
        // Anywhere in it, and back to the top.
        let middle = f.entry().load(250_001).unwrap();
        assert!(!middle.page.unwrap().text.contains('\u{FFFD}'));
        while !f.entry().more(true).unwrap().page.unwrap().at_start {}
        f.view_fits();
    }

    #[test]
    fn other_character_sets() {
        for name in ["euc-kr", "shift_jis", "gb18030", "big5", "utf-16le", "utf-16be"] {
            let word = if name == "euc-kr" { "한글" } else { "日本" };
            let all: String = (0..30_000).map(|i| format!("{word} {i} {word}\r\n")).collect();
            let f = open(&files::encode(&all, name).unwrap(), Some(name));
            let page = f.opened.reply.page.as_ref().unwrap();
            assert!(!page.text.contains('\u{FFFD}'), "{name}");
            assert_eq!(page.text.split('\n').nth(7).unwrap(), format!("{word} 7 {word}"), "{name}");
            f.entry().edit(&[edit(page.base + 7, 1, page.base + 7, 1, word, 1)]).unwrap();
            f.view_fits();
            let hit = f.entry().find(&query(&format!("{word} 29999")), At::Byte(0), false).unwrap();
            let (page, place) = (hit.page.unwrap(), hit.place.unwrap());
            assert_eq!(page.text.split('\n').nth((place.from_row - page.base) as usize).unwrap(), format!("{word} 29999 {word}"), "{name}");
            assert_eq!((place.from_column, place.to_column), (0, 8), "{name}");
            f.indexed();
            assert_eq!(f.entry().status().status.lines, Some(30_001), "{name}");
            f.entry().save(&f.path).unwrap();
            let want = all.replacen(&format!("{word} 7 "), &format!("{}{word}{} 7 ", &word[..3], &word[3..]), 1);
            assert_eq!(std::fs::read(&f.path).unwrap(), files::encode(&want, name).unwrap(), "{name}");
        }
    }

    #[test]
    fn finds_forward_backward_and_around_the_end() {
        let all = format!("{}Needle 바늘\n{}", lines(150_000, "\n"), lines(150_000, "\n"));
        let at = all.find("Needle").unwrap() as u64;
        let f = open(all.as_bytes(), None);
        let e = f.entry();
        for (from, back) in [(0, false), (at + 1, false), (all.len() as u64, true), (at, true)] {
            assert_eq!(e.find(&query("needle 바늘"), At::Byte(from), back).unwrap().place.unwrap().from, at, "{from} {back}");
        }
        assert!(e.find(&Query { case_sensitive: true, ..query("needle") }, At::Byte(0), false).unwrap().place.is_none());
        let hit = e.find(&Query { regex: true, ..query(r"^line (\d+)99 가나다$") }, At::Byte(at), false).unwrap().place.unwrap();
        assert!(hit.from > at);
        assert!(e.find(&Query { regex: true, ..query("(") }, At::Byte(0), false).is_err());
    }

    #[test]
    fn a_match_across_two_blocks_is_found_once() {
        let mut bytes = vec![b'.'; BLOCK as usize * 2 + 100];
        for at in [BLOCK as usize - 3, BLOCK as usize * 2 - 1] {
            bytes[at..at + 6].copy_from_slice(b"needle");
        }
        let f = open(&bytes, None);
        assert_eq!(f.entry().replace_all(&query("needle"), "NEEDLE!", 0, 1).unwrap().count, Some(2));
        assert_eq!(f.all().len(), bytes.len() + 2);
    }

    #[test]
    fn replaces_all_with_few_and_with_very_many_matches() {
        let all = lines(250_000, "\n");
        let f = open(all.as_bytes(), None);
        let e = f.entry();
        let reply = e.replace_all(&Query { regex: true, ..query(r"line (\d+)000 ") }, "<$1>", 0, 1).unwrap();
        assert_eq!(reply.count, Some(250));
        let few = String::from_utf8(f.all()).unwrap();
        assert!(few.contains("\n<7>가나다\n") && few.contains("\n<250>가나다\n"));
        assert_eq!(few.len(), regex::Regex::new(r"line (\d+)000 ").unwrap().replace_all(&all, "<$1>").len());
        f.view_fits();
        // More than MAX_REPLACED_PIECES: through a temporary file.
        let reply = e.replace_all(&query("가나다"), "ABC", 0, 2).unwrap();
        assert_eq!(reply.count, Some(250_000));
        assert_eq!(String::from_utf8(f.all()).unwrap(), few.replace("가나다", "ABC"));
        f.indexed();
        assert_eq!(e.status().status.lines, Some(250_001));
        // Again on a document of many pieces, then everything back.
        e.step(false).unwrap();
        assert_eq!(e.replace_all(&query("<"), "", 0, 3).unwrap().count, Some(250));
        assert_eq!(String::from_utf8(f.all()).unwrap(), few.replace('<', ""));
        e.step(false).unwrap();
        e.step(false).unwrap();
        assert_eq!(String::from_utf8(f.all()).unwrap(), all);
    }

    #[test]
    fn replaces_one_match_only_if_it_still_is_one() {
        let f = open(b"aa bb aa", None);
        let e = f.entry();
        assert!(e.replace(&query("bb"), "c", 0, 2, 1).unwrap().page.is_none());
        e.replace(&query("bb"), "c", 3, 5, 1).unwrap();
        assert_eq!(f.all(), b"aa c aa");
    }

    #[test]
    fn find_and_replace_in_files_take_big_files_too() {
        let f = open(format!("{}x Needle 바늘\n{}needles", lines(500_000, "\n"), lines(10, "\n")).as_bytes(), None);
        assert!(std::fs::metadata(&f.path).unwrap().len() > WHOLE_FILE);
        let dir = f.path.parent().unwrap();
        let (hits, files) = crate::explorer::search(dir, "needle", false, false, &[]).unwrap();
        assert_eq!((hits.len(), files), (2, 1));
        assert_eq!((hits[0].line, hits[0].column, hits[0].text.as_str()), (500_001, 3, "x Needle 바늘"));
        assert_eq!(crate::explorer::search(dir, "needle", false, true, &[]).unwrap().0.len(), 1);
        let result = crate::tools::replace_in_files(&[f.path.clone()], "needle", "pin", false, true);
        assert_eq!((result.files, result.replacements, result.errors.len()), (1, 1, 0));
        assert!(String::from_utf8(std::fs::read(&f.path).unwrap()).unwrap().contains("\nx pin 바늘\n"));
    }

    #[test]
    fn hex_editing_of_the_same_kind_of_file() {
        let bytes: Vec<u8> = (0..=255u8).cycle().take(3_000_000).collect();
        let f = open(&bytes, Some("bytes"));
        let e = f.entry();
        assert_eq!(e.bytes(2_999_990, 100).unwrap(), &bytes[2_999_990..]);
        e.edit_bytes(1_000_000, 1, &[9], 1).unwrap();
        e.edit_bytes(5, 2, &[], 2).unwrap();
        assert_eq!(e.status().status.size, 2_999_998);
        assert_eq!(e.find_bytes(&[254, 255, 0], 1000).unwrap(), Some((1020, 1023)));
        e.save(&f.path).unwrap();
        let mut want = bytes.clone();
        want[1_000_000] = 9;
        want.drain(5..7);
        assert_eq!(std::fs::read(&f.path).unwrap(), want);
        e.step(false).unwrap();
        e.step(false).unwrap();
        assert_eq!(f.all(), bytes);
    }

    #[test]
    fn empty_old_mac_and_binary_files() {
        let f = open(b"", None);
        let page = f.opened.reply.page.as_ref().unwrap();
        assert!(page.at_start && page.at_end && page.text.is_empty());
        f.entry().edit(&[edit(page.base, 0, page.base, 0, "a\nb", 1)]).unwrap();
        assert_eq!(f.all(), b"a\nb");
        let f = open(b"one\rtwo\rthree", None);
        assert_eq!((f.opened.eol, f.opened.reply.page.as_ref().unwrap().text.as_str()), ("cr", "one\ntwo\nthree"));
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("x.bin"), [0u8; 100]).unwrap();
        assert!(Store::default().open(&dir.path().join("x.bin"), None).unwrap_err().contains("binary"));
    }

    #[test]
    fn a_stopped_save_leaves_the_file_alone() {
        let f = open(lines(1000, "\n").as_bytes(), None);
        let before = std::fs::read(&f.path).unwrap();
        let entry = f.entry();
        let doc = entry.lock();
        let job = Job::default();
        job.cancel();
        assert!(doc.body.write_to(&mut Vec::new(), &job).is_err());
        assert_eq!(std::fs::read(&f.path).unwrap(), before);
    }

    /// Random edits against a plain copy of the bytes.
    #[test]
    fn random_edits_match_a_plain_buffer() {
        let f = open(lines(3000, "\r\n").as_bytes(), None);
        let e = f.entry();
        let mut plain = f.all();
        let mut states = vec![plain.clone()];
        let mut seed = 12345u64;
        let mut random = move |n: u64| {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 33) % n.max(1)
        };
        for group in 0..400 {
            let at = random(plain.len() as u64 + 1);
            let len = random(40).min(plain.len() as u64 - at);
            let new = vec![b'a' + (group % 26) as u8; random(6) as usize];
            if len == 0 && new.is_empty() {
                continue;
            }
            e.edit_bytes(at, len, &new, group).unwrap();
            plain.splice(at as usize..(at + len) as usize, new);
            states.push(plain.clone());
            assert_eq!(f.all(), plain);
        }
        f.indexed();
        assert_eq!(e.status().status.lines, Some(memchr_iter(b'\n', &plain).count() as u64 + 1));
        for state in states.iter().rev().skip(1) {
            e.step(false).unwrap();
            assert_eq!(&f.all(), state);
        }
    }
}
