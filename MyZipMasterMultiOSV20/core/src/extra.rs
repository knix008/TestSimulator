//! Operations on top of the basic ones: updating an archive from its sources (add, update,
//! freshen, synchronize), finding files and text inside archives, comparing two archives or an
//! archive and a folder, estimating a result before compressing, and checksums of the entries in
//! an archive.

use std::collections::{BTreeMap, BTreeSet};
use std::io::{self, Read, Write};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::formats::zip;
use crate::model::*;
use crate::ops::{self, CreateOptions, Failure, ListOptions, ModifyOptions, SourceSpec};
use crate::tools::Hasher;
use crate::vfs::Fs;

// ── Updating from sources ─────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UpdateOptions {
    pub path: String,
    pub password: Option<String>,
    pub encoding: Option<String>,
    pub sources: Vec<SourceSpec>,
    /// "add" (add and replace), "update" (add new, replace older), "freshen" (replace older
    /// only) or "sync" (update, and remove what the sources no longer have).
    pub mode: String,
    pub exclude: Vec<String>,
    pub include: Vec<String>,
    pub level: Option<u32>,
    /// With no archive yet, what to make (default from the extension).
    pub format: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateReport {
    pub added: Vec<String>,
    pub replaced: Vec<String>,
    pub deleted: Vec<String>,
    pub unchanged: u64,
    /// The archive did not exist and was made.
    pub created: bool,
    pub info: Option<ArchiveInfo>,
}

/// DOS times have two-second steps: closer than that is the same time.
fn newer(disk: Option<i64>, stored: Option<i64>) -> bool {
    match (disk, stored) {
        (Some(d), Some(s)) => d > s + 1,
        (Some(_), None) => true,
        _ => false,
    }
}

pub fn update(ctx: &Ctx, opts: &UpdateOptions) -> Result<UpdateReport> {
    let mode = if opts.mode.is_empty() { "add" } else { opts.mode.as_str() };
    if !matches!(mode, "add" | "update" | "freshen" | "sync") {
        return Err(Error::Invalid(format!("unknown update mode {mode}")));
    }
    let gather = CreateOptions {
        output: opts.path.clone(),
        sources: opts.sources.clone(),
        exclude: opts.exclude.clone(),
        include: opts.include.clone(),
        ..CreateOptions::default()
    };
    let items = ops::gather_items(ctx, &gather)?;

    // No archive yet: everything goes into a new one (freshen has nothing to freshen).
    if !ctx.fs.exists(&opts.path) {
        if mode == "freshen" {
            return Ok(UpdateReport::default());
        }
        let ext = opts.path.rsplit('.').next().unwrap_or("zip").to_lowercase();
        let create = CreateOptions {
            output: opts.path.clone(),
            format: opts.format.clone().unwrap_or(ext),
            level: opts.level,
            password: opts.password.clone(),
            sources: opts.sources.clone(),
            exclude: opts.exclude.clone(),
            include: opts.include.clone(),
            ..CreateOptions::default()
        };
        ops::create(ctx, &create)?;
        let info = ops::list(ctx, &ListOptions { path: opts.path.clone(), password: opts.password.clone(), encoding: opts.encoding.clone() })?;
        return Ok(UpdateReport { added: items.iter().filter(|i| !i.is_dir).map(|i| i.name.clone()).collect(), created: true, info: Some(info), ..Default::default() });
    }

    let info = ops::list(ctx, &ListOptions { path: opts.path.clone(), password: opts.password.clone(), encoding: opts.encoding.clone() })?;
    let stored: BTreeMap<&str, &Entry> = info.entries.iter().map(|e| (e.path.trim_end_matches('/'), e)).collect();
    let mut report = UpdateReport::default();
    let mut add = Vec::new();
    for item in &items {
        if item.is_dir {
            if !stored.contains_key(item.name.as_str()) && mode != "freshen" {
                add.push(SourceSpec { path: item.source.clone(), name: Some(item.name.clone()) });
            }
            continue;
        }
        match stored.get(item.name.as_str()) {
            None if mode == "freshen" => {}
            None => {
                report.added.push(item.name.clone());
                add.push(SourceSpec { path: item.source.clone(), name: Some(item.name.clone()) });
            }
            Some(e) => {
                if mode == "add" || newer(item.mtime, e.mtime) {
                    report.replaced.push(item.name.clone());
                    add.push(SourceSpec { path: item.source.clone(), name: Some(item.name.clone()) });
                } else {
                    report.unchanged += 1;
                }
            }
        }
    }
    let mut delete = Vec::new();
    if mode == "sync" {
        let names: BTreeSet<&str> = items.iter().map(|i| i.name.as_str()).collect();
        for e in &info.entries {
            let p = e.path.trim_end_matches('/');
            if !names.contains(p) {
                delete.push(p.to_string());
                if !e.is_dir {
                    report.deleted.push(p.to_string());
                }
            }
        }
    }
    // Folders are added one by one above, so only plain files and new folders go in; the
    // walker must not walk a folder again.
    let add: Vec<SourceSpec> = add.into_iter().filter(|s| !s.path.is_empty()).collect();
    let add_files: Vec<SourceSpec> = add
        .into_iter()
        .filter(|s| ctx.fs.meta(&s.path).ok().flatten().is_some_and(|m| !m.is_dir))
        .collect();
    let new_dirs: Vec<String> = items
        .iter()
        .filter(|i| i.is_dir && !stored.contains_key(i.name.as_str()) && mode != "freshen")
        .map(|i| i.name.clone())
        .collect();
    if add_files.is_empty() && delete.is_empty() && new_dirs.is_empty() {
        report.info = Some(info);
        return Ok(report);
    }
    let changed = ops::modify(
        ctx,
        &ModifyOptions {
            path: opts.path.clone(),
            password: opts.password.clone(),
            encoding: opts.encoding.clone(),
            add: add_files,
            delete,
            mkdir: new_dirs,
            level: opts.level,
            ..ModifyOptions::default()
        },
    )?;
    report.info = Some(changed);
    Ok(report)
}

// ── Finding ───────────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct FindOptions {
    /// Archives, or folders to search for archives in (with their subfolders).
    pub paths: Vec<String>,
    /// `*` and `?` against the entry's name or path; empty matches every file.
    pub name: String,
    /// Text the file must contain.
    pub text: Option<String>,
    pub case_sensitive: bool,
    pub password: Option<String>,
    pub encoding: Option<String>,
    /// Stop after this many hits (default 5000).
    pub max_results: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FindHit {
    pub archive: String,
    pub entry: String,
    pub size: Option<u64>,
    pub mtime: Option<i64>,
    /// A little of the text around the first match.
    pub context: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FindReport {
    pub hits: Vec<FindHit>,
    pub archives: u64,
    pub entries: u64,
    pub failed: Vec<Failure>,
    pub truncated: bool,
}

/// Extensions worth opening when searching a folder.
pub const ARCHIVE_EXTENSIONS: &[&str] = &[
    "zip", "zipx", "jar", "war", "apk", "docx", "xlsx", "pptx", "odt", "ods", "epub", "7z", "rar", "tar", "tgz", "gz", "tbz2", "bz2", "txz", "xz",
    "tzst", "zst", "cab", "iso", "lzma", "z", "cpio", "ar", "deb", "rpm", "lzh", "lha", "arj", "squashfs", "sqsh", "sfs", "snap", "appimage", "001",
];

pub fn looks_like_archive(name: &str) -> bool {
    let lower = name.to_lowercase();
    let ext = lower.rsplit('.').next().unwrap_or("");
    ARCHIVE_EXTENSIONS.contains(&ext)
}

fn archives_under(fs: &Fs, path: &str, out: &mut Vec<String>, depth: u32) -> Result<()> {
    let Some(meta) = fs.meta(path)? else { return Ok(()) };
    if !meta.is_dir {
        out.push(path.to_string());
        return Ok(());
    }
    if depth > 32 {
        return Ok(());
    }
    let mut items = fs.read_dir(path)?;
    items.sort_by(|a, b| a.name.cmp(&b.name));
    for item in items {
        if item.meta.is_symlink {
            continue;
        }
        let full = fs.join(path, &item.name);
        if item.meta.is_dir {
            archives_under(fs, &full, out, depth + 1)?;
        } else if looks_like_archive(&item.name) {
            // Only the first part of a set: the rest open with it.
            let lower = item.name.to_lowercase();
            let later_part = lower.ends_with(".002") || lower.contains(".part") && !lower.contains(".part1.") && !lower.contains(".part01.") && !lower.contains(".part001.");
            if !later_part || lower.ends_with(".001") {
                out.push(full);
            }
        }
    }
    Ok(())
}

/// Searches a stream for a byte pattern, across the joins between writes.
struct Seeker {
    needle: Vec<u8>,
    fold: bool,
    tail: Vec<u8>,
    found: Option<String>,
}

impl Seeker {
    fn fold(&self, b: u8) -> u8 {
        if self.fold {
            b.to_ascii_lowercase()
        } else {
            b
        }
    }
}

impl Write for Seeker {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        if self.found.is_some() || self.needle.is_empty() {
            return Ok(data.len());
        }
        let mut window = std::mem::take(&mut self.tail);
        window.extend_from_slice(data);
        let n = self.needle.len();
        if window.len() >= n {
            let at = (0..=window.len() - n).find(|&i| (0..n).all(|k| self.fold(window[i + k]) == self.needle[k]));
            if let Some(i) = at {
                let from = i.saturating_sub(40);
                let to = (i + n + 40).min(window.len());
                let text = String::from_utf8_lossy(&window[from..to]).replace(['\r', '\n', '\t'], " ");
                self.found = Some(text.trim().to_string());
                return Ok(data.len());
            }
        }
        let keep = n.saturating_sub(1).min(window.len());
        self.tail = window[window.len() - keep..].to_vec();
        Ok(data.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

struct SharedSeeker(Arc<Mutex<Seeker>>);

impl Write for SharedSeeker {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().write(data)
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

struct TextFinder {
    wanted: BTreeSet<String>,
    needle: Vec<u8>,
    fold: bool,
    current: Option<Arc<Mutex<Seeker>>>,
    found: BTreeMap<String, String>,
    tally: Tally,
}

impl Visitor for TextFinder {
    fn open(&mut self, entry: &Entry) -> Result<Option<Box<dyn Write>>> {
        if entry.is_dir || !self.wanted.contains(&entry.path) {
            return Ok(None);
        }
        let s = Arc::new(Mutex::new(Seeker { needle: self.needle.clone(), fold: self.fold, tail: Vec::new(), found: None }));
        self.current = Some(s.clone());
        Ok(Some(Box::new(TallyWriter { inner: SharedSeeker(s), tally: self.tally.clone(), name: entry.path.clone() })))
    }
    fn done(&mut self, entry: &Entry) -> Result<()> {
        if let Some(s) = self.current.take() {
            if let Some(ctx) = s.lock().unwrap().found.take() {
                self.found.insert(entry.path.clone(), ctx);
            }
        }
        Ok(())
    }
    fn failed(&mut self, _: &Entry, _: Error) -> Result<()> {
        self.current = None;
        Ok(())
    }
}

pub fn find(ctx: &Ctx, opts: &FindOptions) -> Result<FindReport> {
    let mut archives = Vec::new();
    for p in &opts.paths {
        archives_under(&ctx.fs, p, &mut archives, 0)?;
    }
    let limit = opts.max_results.unwrap_or(5000);
    let pattern = opts.name.trim();
    let text = opts.text.as_deref().filter(|t| !t.is_empty());
    let mut report = FindReport::default();
    for archive in archives {
        ctx.check()?;
        let info = match ops::list(ctx, &ListOptions { path: archive.clone(), password: opts.password.clone(), encoding: opts.encoding.clone() }) {
            Ok(i) => i,
            Err(Error::Cancelled) => return Err(Error::Cancelled),
            Err(e) => {
                report.failed.push(Failure { path: archive.clone(), code: e.code().into(), detail: e.detail() });
                continue;
            }
        };
        report.archives += 1;
        report.entries += info.entries.len() as u64;
        let by_name: Vec<&Entry> = info
            .entries
            .iter()
            .filter(|e| !e.is_dir)
            .filter(|e| {
                pattern.is_empty() || {
                    let base = e.path.rsplit('/').next().unwrap_or(&e.path);
                    ops::glob_match(pattern, base) || ops::glob_match(pattern, &e.path)
                }
            })
            .collect();
        let hits: Vec<(&Entry, Option<String>)> = match text {
            None => by_name.into_iter().map(|e| (e, None)).collect(),
            Some(t) => {
                let needle: Vec<u8> = if opts.case_sensitive { t.as_bytes().to_vec() } else { t.to_lowercase().into_bytes() };
                let mut finder = TextFinder {
                    wanted: by_name.iter().map(|e| e.path.clone()).collect(),
                    needle,
                    fold: !opts.case_sensitive,
                    current: None,
                    found: BTreeMap::new(),
                    tally: Tally::new(ctx, by_name.iter().map(|e| e.size.unwrap_or(0)).sum()),
                };
                if info.encrypted && opts.password.is_none() {
                    report.failed.push(Failure { path: archive.clone(), code: "password_required".into(), detail: String::new() });
                    continue;
                }
                let (set, d) = ops::open_set(&ctx.fs, &archive)?;
                if let Err(e) = ops::visit(ctx, &set, d, opts.password.as_deref(), opts.encoding.as_deref(), &mut finder) {
                    if matches!(e, Error::Cancelled) {
                        return Err(e);
                    }
                    report.failed.push(Failure { path: archive.clone(), code: e.code().into(), detail: e.detail() });
                }
                by_name.into_iter().filter_map(|e| finder.found.get(&e.path).map(|c| (e, Some(c.clone())))).collect()
            }
        };
        for (e, context) in hits {
            if report.hits.len() >= limit {
                report.truncated = true;
                return Ok(report);
            }
            report.hits.push(FindHit { archive: archive.clone(), entry: e.path.clone(), size: e.size, mtime: e.mtime, context });
        }
    }
    Ok(report)
}

// ── Comparing ─────────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CompareOptions {
    /// An archive or a folder.
    pub left: String,
    pub right: String,
    pub left_password: Option<String>,
    pub right_password: Option<String>,
    pub encoding: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CompareItem {
    pub path: String,
    /// "same", "changed", "left" (only on the left) or "right".
    pub status: String,
    pub left_size: Option<u64>,
    pub right_size: Option<u64>,
    pub left_time: Option<i64>,
    pub right_time: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CompareReport {
    pub items: Vec<CompareItem>,
    pub same: u64,
    pub changed: u64,
    pub only_left: u64,
    pub only_right: u64,
}

#[derive(Clone, Copy)]
struct Facts {
    size: Option<u64>,
    crc: Option<u32>,
    mtime: Option<i64>,
}

struct CrcCollector {
    tally: Tally,
    current: Option<Arc<Mutex<crc32fast::Hasher>>>,
    out: BTreeMap<String, u32>,
}

struct SharedCrc(Arc<Mutex<crc32fast::Hasher>>);

impl Write for SharedCrc {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().update(data);
        Ok(data.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Visitor for CrcCollector {
    fn open(&mut self, entry: &Entry) -> Result<Option<Box<dyn Write>>> {
        if entry.is_dir || entry.is_link {
            return Ok(None);
        }
        let h = Arc::new(Mutex::new(crc32fast::Hasher::new()));
        self.current = Some(h.clone());
        Ok(Some(Box::new(TallyWriter { inner: SharedCrc(h), tally: self.tally.clone(), name: entry.path.clone() })))
    }
    fn done(&mut self, entry: &Entry) -> Result<()> {
        if let Some(h) = self.current.take() {
            let h = std::mem::take(&mut *h.lock().unwrap());
            self.out.insert(entry.path.clone(), h.finalize());
        }
        Ok(())
    }
}

fn side(ctx: &Ctx, path: &str, password: &Option<String>, encoding: &Option<String>) -> Result<BTreeMap<String, Facts>> {
    let meta = ctx.fs.meta(path)?.ok_or_else(|| Error::Io(format!("{path}: not found")))?;
    let mut out = BTreeMap::new();
    if meta.is_dir {
        let mut files = Vec::new();
        walk_folder(&ctx.fs, path, "", &mut files)?;
        let tally = Tally::new(ctx, files.iter().map(|f| f.2).sum());
        for (rel, full, size, mtime) in files {
            ctx.check()?;
            let mut h = crc32fast::Hasher::new();
            let mut src = ctx.fs.open(&full)?;
            let mut buf = vec![0u8; 256 * 1024];
            loop {
                let n = src.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                h.update(&buf[..n]);
                tally.add(n as u64, &rel);
            }
            out.insert(rel, Facts { size: Some(size), crc: Some(h.finalize()), mtime });
        }
        return Ok(out);
    }
    let info = ops::list(ctx, &ListOptions { path: path.to_string(), password: password.clone(), encoding: encoding.clone() })?;
    let files: Vec<&Entry> = info.entries.iter().filter(|e| !e.is_dir && !e.is_link).collect();
    for e in &files {
        out.insert(e.path.clone(), Facts { size: e.size, crc: e.crc, mtime: e.mtime });
    }
    // Formats that keep no checksum (tar, cpio, ...) are read through once.
    if files.iter().any(|e| e.crc.is_none()) {
        if info.encrypted && password.is_none() {
            return Err(Error::PasswordRequired);
        }
        let (set, d) = ops::open_set(&ctx.fs, path)?;
        let mut c = CrcCollector { tally: Tally::new(ctx, files.iter().map(|e| e.size.unwrap_or(0)).sum()), current: None, out: BTreeMap::new() };
        ops::visit(ctx, &set, d, password.as_deref(), encoding.as_deref(), &mut c)?;
        for (p, crc) in c.out {
            if let Some(f) = out.get_mut(&p) {
                f.crc = Some(crc);
                if f.size.is_none() {
                    f.size = None;
                }
            }
        }
    }
    Ok(out)
}

fn walk_folder(fs: &Fs, dir: &str, prefix: &str, out: &mut Vec<(String, String, u64, Option<i64>)>) -> Result<()> {
    let mut items = fs.read_dir(dir)?;
    items.sort_by(|a, b| a.name.cmp(&b.name));
    for item in items {
        if item.meta.is_symlink {
            continue;
        }
        let full = fs.join(dir, &item.name);
        let rel = if prefix.is_empty() { item.name.clone() } else { format!("{prefix}/{}", item.name) };
        if item.meta.is_dir {
            walk_folder(fs, &full, &rel, out)?;
        } else {
            out.push((rel, full, item.meta.size, item.meta.mtime));
        }
    }
    Ok(())
}

pub fn compare(ctx: &Ctx, opts: &CompareOptions) -> Result<CompareReport> {
    let left = side(ctx, &opts.left, &opts.left_password, &opts.encoding)?;
    let right = side(ctx, &opts.right, &opts.right_password, &opts.encoding)?;
    let names: BTreeSet<&String> = left.keys().chain(right.keys()).collect();
    let mut report = CompareReport::default();
    for name in names {
        let (l, r) = (left.get(name), right.get(name));
        let status = match (l, r) {
            (Some(a), Some(b)) => {
                if a.size == b.size && a.crc.is_some() && a.crc == b.crc {
                    report.same += 1;
                    "same"
                } else {
                    report.changed += 1;
                    "changed"
                }
            }
            (Some(_), None) => {
                report.only_left += 1;
                "left"
            }
            _ => {
                report.only_right += 1;
                "right"
            }
        };
        report.items.push(CompareItem {
            path: name.clone(),
            status: status.into(),
            left_size: l.and_then(|f| f.size),
            right_size: r.and_then(|f| f.size),
            left_time: l.and_then(|f| f.mtime),
            right_time: r.and_then(|f| f.mtime),
        });
    }
    Ok(report)
}

// ── Estimating ────────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct EstimateOptions {
    pub sources: Vec<SourceSpec>,
    pub format: String,
    pub method: String,
    pub level: Option<u32>,
    pub exclude: Vec<String>,
    pub include: Vec<String>,
    pub smart_store: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EstimateReport {
    pub files: u64,
    pub total_size: u64,
    pub sample_size: u64,
    pub sample_packed: u64,
    pub estimated_size: u64,
    /// Seconds to compress everything at the speed of the sample, where the clock is known.
    pub seconds: Option<f64>,
}

/// Files that are compressed already; the smart store keeps them as they are.
fn compressed_already(name: &str) -> bool {
    let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
    matches!(
        ext.as_str(),
        "jpg" | "jpeg" | "png" | "gif" | "webp" | "avif" | "heic" | "mp3" | "mp4" | "m4a" | "mkv" | "mov" | "avi" | "webm" | "ogg" | "opus" | "flac"
            | "zip" | "7z" | "rar" | "gz" | "bz2" | "xz" | "zst" | "docx" | "xlsx" | "pptx" | "jar" | "apk" | "pdf"
    )
}

pub fn estimate(ctx: &Ctx, opts: &EstimateOptions) -> Result<EstimateReport> {
    let gather = CreateOptions {
        output: String::new(),
        sources: opts.sources.clone(),
        exclude: opts.exclude.clone(),
        include: opts.include.clone(),
        ..CreateOptions::default()
    };
    let items = ops::gather_items(ctx, &gather)?;
    let files: Vec<&InputItem> = items.iter().filter(|i| !i.is_dir).collect();
    let total: u64 = files.iter().map(|f| f.size).sum();
    let smart = opts.smart_store.unwrap_or(true);
    let level = opts.level.unwrap_or(6).min(9);
    // The codec closest to what the format would use.
    let method = match (opts.format.as_str(), opts.method.to_lowercase().as_str()) {
        (_, "store" | "copy") => "store",
        (_, _) if level == 0 => "store",
        ("zip", m) if !m.is_empty() => {
            if m == "lzma2" {
                "xz"
            } else {
                // Only methods ZIP has; anything else counts as deflate.
                ["deflate", "bzip2", "lzma", "xz", "zstd", "ppmd"].into_iter().find(|x| *x == m).unwrap_or("deflate")
            }
        }
        ("zip", _) | ("tar.gz" | "gz", _) => "deflate",
        ("tar.bz2" | "bz2", _) => "bzip2",
        ("appimage", "deflate") => "deflate",
        ("appimage", _) => "zstd",
        ("tar.zst" | "zst", _) => "zstd",
        ("7z", "bzip2") => "bzip2",
        ("7z", "deflate") => "deflate",
        ("7z", "ppmd") => "ppmd",
        ("tar", _) => "store",
        _ => "xz",
    };
    let method_id = zip::method_id(method)?;
    // Up to 256 KB from the start of each file, 16 MB in all, spread over the files.
    let budget: u64 = 16 << 20;
    let per_file = (budget / files.len().max(1) as u64).clamp(4096, 256 << 10);
    let mut sample = Vec::new();
    let mut stored_whole = 0u64;
    let mut sampled_from = 0u64;
    for f in &files {
        ctx.check()?;
        if smart && compressed_already(&f.name) {
            stored_whole += f.size;
            continue;
        }
        if sample.len() as u64 >= budget {
            break;
        }
        let mut src = ctx.fs.open(&f.source)?;
        let mut part = Vec::new();
        (&mut src).take(per_file).read_to_end(&mut part)?;
        sampled_from += f.size;
        sample.extend(part);
    }
    let compressible_total = total - stored_whole;
    #[cfg(not(target_arch = "wasm32"))]
    let started = std::time::Instant::now();
    let packed = zip::compress_into(Vec::new(), &mut sample.as_slice(), method_id, level)?.len() as u64;
    let ratio = if sample.is_empty() { 1.0 } else { packed as f64 / sample.len() as f64 };
    let _ = sampled_from;
    let estimated = (compressible_total as f64 * ratio.min(1.0)) as u64 + stored_whole + files.len() as u64 * 80;
    #[cfg(not(target_arch = "wasm32"))]
    let seconds = {
        let took = started.elapsed().as_secs_f64();
        (!sample.is_empty()).then(|| took / sample.len() as f64 * compressible_total as f64)
    };
    #[cfg(target_arch = "wasm32")]
    let seconds = None;
    Ok(EstimateReport { files: files.len() as u64, total_size: total, sample_size: sample.len() as u64, sample_packed: packed, estimated_size: estimated, seconds })
}

// ── Checksums of entries ──────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HashEntriesOptions {
    pub path: String,
    pub password: Option<String>,
    pub encoding: Option<String>,
    /// Entry paths or folders; empty means all.
    pub selection: Vec<String>,
    pub algorithms: Vec<String>,
}

type Hashers = Arc<Mutex<Vec<(String, Hasher)>>>;

struct SharedHashers(Hashers);

impl Write for SharedHashers {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        for (_, h) in self.0.lock().unwrap().iter_mut() {
            h.update(data);
        }
        Ok(data.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

struct EntryHasher<'a> {
    names: &'a [String],
    selection: &'a [String],
    tally: Tally,
    current: Option<Hashers>,
    out: Vec<crate::tools::HashedFile>,
    failed: Vec<Failure>,
}

impl Visitor for EntryHasher<'_> {
    fn open(&mut self, entry: &Entry) -> Result<Option<Box<dyn Write>>> {
        if entry.is_dir || entry.is_link || !ops::wanted(self.selection, &entry.path) {
            return Ok(None);
        }
        let hashers = self.names.iter().map(|n| Ok((n.clone(), Hasher::new(n)?))).collect::<Result<Vec<_>>>()?;
        let shared = Arc::new(Mutex::new(hashers));
        self.current = Some(shared.clone());
        Ok(Some(Box::new(TallyWriter { inner: SharedHashers(shared), tally: self.tally.clone(), name: entry.path.clone() })))
    }
    fn done(&mut self, entry: &Entry) -> Result<()> {
        if let Some(h) = self.current.take() {
            let list = std::mem::take(&mut *h.lock().unwrap());
            self.out.push(crate::tools::HashedFile {
                path: entry.path.clone(),
                size: entry.size.unwrap_or(0),
                hashes: list.into_iter().map(|(n, h)| (n, h.finish())).collect(),
            });
        }
        Ok(())
    }
    fn failed(&mut self, entry: &Entry, error: Error) -> Result<()> {
        self.current = None;
        self.failed.push(Failure { path: entry.path.clone(), code: error.code().into(), detail: error.detail() });
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HashEntriesReport {
    pub files: Vec<crate::tools::HashedFile>,
    pub failed: Vec<Failure>,
}

pub fn hash_entries(ctx: &Ctx, opts: &HashEntriesOptions) -> Result<HashEntriesReport> {
    let info = ops::list(ctx, &ListOptions { path: opts.path.clone(), password: opts.password.clone(), encoding: opts.encoding.clone() })?;
    if info.encrypted && opts.password.is_none() {
        return Err(Error::PasswordRequired);
    }
    let names: Vec<String> = if opts.algorithms.is_empty() { vec!["crc32".into(), "sha256".into()] } else { opts.algorithms.clone() };
    for n in &names {
        Hasher::new(n)?;
    }
    let total = info.entries.iter().filter(|e| ops::wanted(&opts.selection, &e.path)).map(|e| e.size.unwrap_or(0)).sum();
    let (set, d) = ops::open_set(&ctx.fs, &opts.path)?;
    let mut v = EntryHasher { names: &names, selection: &opts.selection, tally: Tally::new(ctx, total), current: None, out: Vec::new(), failed: Vec::new() };
    ops::visit(ctx, &set, d, opts.password.as_deref(), opts.encoding.as_deref(), &mut v)?;
    Ok(HashEntriesReport { files: v.out, failed: v.failed })
}
