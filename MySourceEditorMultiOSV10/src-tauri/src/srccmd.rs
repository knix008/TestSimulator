//! The core on the desktop: one srccore Engine (the project symbol database) behind a lock. `core_call` runs any
//! engine method; the rest work on the file system: reading and writing text in its encoding (with the line ending
//! the user chose), scanning project folders into the index on several threads, find and replace in files, folder
//! compare, the file state for change detection, and running the user's tools with their output.
use crate::tr;
use serde_json::{json, Value};
use srccore::encoding;
use srccore::search::{find_all, looks_binary, match_json, replace_all, Filter, Pattern};
use srccore::Engine;
use std::collections::HashSet;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter};

#[derive(Default)]
pub struct CoreState {
    engine: Mutex<Engine>,
}

impl CoreState {
    fn lock(&self) -> MutexGuard<'_, Engine> {
        self.engine.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

static CANCELLED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn is_cancelled(op: &str) -> bool {
    CANCELLED.lock().unwrap_or_else(|p| p.into_inner()).as_ref().is_some_and(|set| set.contains(op))
}

fn forget_op(op: &str) {
    if let Some(set) = CANCELLED.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
        set.remove(op);
    }
}

#[derive(Clone, serde::Serialize)]
struct Progress {
    op: String,
    done: u64,
    total: u64,
}

/// A progress callback: events at most every 50 ms, false once the user cancelled.
fn progress(app: &AppHandle, op: &str) -> impl FnMut(u64, u64) -> bool {
    let app = app.clone();
    let op = op.to_string();
    let mut last = std::time::Instant::now() - std::time::Duration::from_secs(1);
    move |done, total| {
        if !op.is_empty() && (done >= total || last.elapsed().as_millis() >= 50) {
            last = std::time::Instant::now();
            let _ = app.emit("io-progress", Progress { op: op.clone(), done, total });
        }
        op.is_empty() || !is_cancelled(&op)
    }
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| tr!("작업 실행 실패: {error}", "The task failed: {error}"))?
}

fn mtime(meta: &std::fs::Metadata) -> u64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn read_error(path: &Path, error: std::io::Error) -> String {
    tr!("파일을 읽을 수 없습니다 ({}): {error}", "Could not read the file ({}): {error}", path.display())
}

#[tauri::command]
pub async fn core_call(app: AppHandle, state: tauri::State<'_, Arc<CoreState>>, method: String, args: Value, op: Option<String>) -> Result<Value, String> {
    let state = state.inner().clone();
    let op = op.unwrap_or_default();
    blocking(move || {
        let mut report = progress(&app, &op);
        let r = state.lock().call_with(&method, &args, &mut report);
        forget_op(&op);
        r
    })
    .await
}

#[tauri::command]
pub fn core_cancel(op: String) {
    CANCELLED.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(Default::default).insert(op);
}

// ───────────────────────── reading and writing text

/// Reads a file as text: the encoding found (or the one asked for), its BOM and line ending. A binary file
/// comes with its bytes (base64) for the hex view.
#[tauri::command]
pub async fn src_read(path: PathBuf, encoding: Option<String>, fallback: Option<String>) -> Result<Value, String> {
    blocking(move || {
        let meta = std::fs::metadata(&path).map_err(|e| read_error(&path, e))?;
        if meta.is_dir() {
            return Err(tr!("폴더는 열 수 없습니다: {}", "A folder cannot be opened: {}", path.display()));
        }
        let bytes = std::fs::read(&path).map_err(|e| read_error(&path, e))?;
        let mut v = encoding::decode(&bytes, encoding.as_deref().unwrap_or("auto"), fallback.as_deref().unwrap_or("windows-1252"))?;
        v["size"] = json!(bytes.len());
        v["mtime"] = json!(mtime(&meta));
        v["readonly"] = json!(meta.permissions().readonly());
        if v["binary"].as_bool().unwrap_or(false) && bytes.len() <= 256 << 20 {
            v["data"] = json!(srccore::engine::to_b64(&bytes));
        }
        Ok(v)
    })
    .await
}

/// The text with its line breaks made `eol` ("crlf", "lf", "cr"); the editor gives bare LFs.
fn with_eol(text: &str, eol: &str) -> String {
    match eol {
        "crlf" => text.replace("\r\n", "\n").replace('\n', "\r\n"),
        "cr" => text.replace("\r\n", "\n").replace('\n', "\r"),
        _ => text.to_string(),
    }
}

/// Writes through a temporary file next to the target, then swaps it in (a failed write leaves the old file).
fn write_atomic(path: &Path, data: &[u8], backup: bool) -> Result<(), String> {
    let write_error = |e: std::io::Error| tr!("파일을 저장할 수 없습니다 ({}): {e}", "Could not save the file ({}): {e}", path.display());
    if backup && path.exists() {
        let mut bak = path.as_os_str().to_owned();
        bak.push(".bak");
        std::fs::copy(path, PathBuf::from(bak)).map_err(write_error)?;
    }
    let dir = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    let tmp = dir.join(format!(".{name}.mysrc-{}.tmp", std::process::id()));
    let keep_perm = std::fs::metadata(path).ok().map(|m| m.permissions());
    let result = (|| {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
        drop(f);
        if let Some(perm) = keep_perm {
            let _ = std::fs::set_permissions(&tmp, perm);
        }
        std::fs::rename(&tmp, path)
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_file(&tmp);
        // A rename can fail across devices or on locked files: write in place instead.
        return std::fs::write(path, data).map_err(|_| write_error(e));
    }
    Ok(())
}

#[tauri::command]
pub async fn src_write(path: PathBuf, text: String, encoding: String, bom: bool, eol: String, backup: Option<bool>) -> Result<Value, String> {
    blocking(move || {
        let text = with_eol(&text, &eol);
        let (bytes, lossy) = encoding::encode(&text, &encoding, bom)?;
        write_atomic(&path, &bytes, backup.unwrap_or(false))?;
        let meta = std::fs::metadata(&path).map_err(|e| read_error(&path, e))?;
        Ok(json!({ "size": bytes.len(), "mtime": mtime(&meta), "lossy": lossy }))
    })
    .await
}

/// Raw bytes (base64) to a file — the hex view saves this way.
#[tauri::command]
pub async fn src_write_bytes(path: PathBuf, data: String, backup: Option<bool>) -> Result<Value, String> {
    blocking(move || {
        use base64::Engine as _;
        let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
        write_atomic(&path, &bytes, backup.unwrap_or(false))?;
        let meta = std::fs::metadata(&path).map_err(|e| read_error(&path, e))?;
        Ok(json!({ "size": bytes.len(), "mtime": mtime(&meta) }))
    })
    .await
}

/// For change detection: does each path exist, its size, time, read-only flag, folder or not.
#[tauri::command]
pub fn src_stat(paths: Vec<PathBuf>) -> Vec<Value> {
    paths
        .iter()
        .map(|p| match std::fs::metadata(p) {
            Ok(m) => json!({ "exists": true, "size": m.len(), "mtime": mtime(&m), "readonly": m.permissions().readonly(), "dir": m.is_dir() }),
            Err(_) => json!({ "exists": false }),
        })
        .collect()
}

#[tauri::command]
pub fn src_is_file(paths: Vec<PathBuf>) -> Vec<bool> {
    paths.iter().map(|p| p.is_file()).collect()
}

#[tauri::command]
pub async fn src_create(path: PathBuf, dir: bool) -> Result<(), String> {
    blocking(move || {
        if path.exists() {
            return Err(tr!("이미 있습니다: {}", "Already exists: {}", path.display()));
        }
        let r = if dir { std::fs::create_dir_all(&path) } else { std::fs::write(&path, b"") };
        r.map_err(|e| tr!("만들 수 없습니다 ({}): {e}", "Could not create ({}): {e}", path.display()))
    })
    .await
}

#[tauri::command]
pub async fn src_rename(from: PathBuf, to: PathBuf) -> Result<(), String> {
    blocking(move || {
        if to.exists() {
            return Err(tr!("이미 있습니다: {}", "Already exists: {}", to.display()));
        }
        std::fs::rename(&from, &to).map_err(|e| tr!("이름을 바꿀 수 없습니다: {e}", "Could not rename: {e}"))
    })
    .await
}

// ───────────────────────── walking folders

/// The files under `roots` that pass the filter (folders in the exclusions are not entered), sorted.
pub fn walk(roots: &[PathBuf], filter: &Filter, limit: usize, cancel: &dyn Fn() -> bool) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack: Vec<PathBuf> = roots.iter().rev().cloned().collect();
    while let Some(p) = stack.pop() {
        if out.len() >= limit || cancel() {
            break;
        }
        let Ok(meta) = std::fs::symlink_metadata(&p) else { continue };
        if meta.is_file() {
            out.push(p);
            continue;
        }
        if !meta.is_dir() {
            continue;
        }
        let Ok(rd) = std::fs::read_dir(&p) else { continue };
        let mut entries: Vec<(String, PathBuf, bool)> = rd
            .filter_map(Result::ok)
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                let ft = e.file_type().ok()?;
                if ft.is_symlink() {
                    return None;
                }
                Some((name, e.path(), ft.is_dir()))
            })
            .collect();
        entries.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.0.to_lowercase().cmp(&b.0.to_lowercase())));
        // the stack pops from the end: push in reverse so the first entry comes first
        let mut files = Vec::new();
        let mut dirs = Vec::new();
        for (name, path, is_dir) in entries {
            if is_dir {
                if filter.folder(&name) {
                    dirs.push(path);
                }
            } else if filter.file(&name) {
                files.push(path);
            }
        }
        for d in dirs.into_iter().rev() {
            stack.push(d);
        }
        for f in files.into_iter().rev() {
            stack.push(f);
        }
    }
    out
}

fn threads() -> usize {
    std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(2, 12)
}

fn read_text(path: &Path, max: u64, fallback: &str) -> Option<String> {
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    if len > max {
        return None;
    }
    let mut bytes = Vec::with_capacity(len as usize);
    f.read_to_end(&mut bytes).ok()?;
    if looks_binary(&bytes) {
        return None;
    }
    let v = encoding::decode(&bytes, "auto", fallback).ok()?;
    v.get("text").and_then(Value::as_str).map(str::to_string)
}

/// Reads every source file under the roots into the symbol database, on several threads.
#[tauri::command]
pub async fn src_project_scan(app: AppHandle, state: tauri::State<'_, Arc<CoreState>>, roots: Vec<PathBuf>, include: String, exclude: String, max_size: Option<u64>, fallback: Option<String>, clear: Option<bool>, op: String) -> Result<Value, String> {
    let state = state.inner().clone();
    blocking(move || {
        let filter = Filter::new(&include, &exclude);
        let cancel = || is_cancelled(&op);
        let files = walk(&roots, &filter, 200_000, &cancel);
        let total = files.len() as u64;
        let max = max_size.unwrap_or(8 << 20);
        let fallback = fallback.unwrap_or_else(|| "windows-1252".into());
        let next = std::sync::atomic::AtomicUsize::new(0);
        let done = std::sync::atomic::AtomicU64::new(0);
        let entries: Mutex<Vec<srccore::index::FileEntry>> = Mutex::new(Vec::with_capacity(files.len()));
        let skipped = std::sync::atomic::AtomicUsize::new(0);
        let report = Mutex::new(progress(&app, &op));
        std::thread::scope(|scope| {
            for _ in 0..threads() {
                scope.spawn(|| loop {
                    let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    if i >= files.len() || is_cancelled(&op) {
                        break;
                    }
                    let path = &files[i];
                    let stamp = std::fs::metadata(path).map(|m| mtime(&m)).unwrap_or(0);
                    match read_text(path, max, &fallback) {
                        Some(text) => {
                            let e = srccore::index::prepare(&path.to_string_lossy(), text, None, stamp);
                            entries.lock().unwrap_or_else(|p| p.into_inner()).push(e);
                        }
                        None => {
                            skipped.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        }
                    }
                    let d = done.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
                    if d % 16 == 0 || d == total {
                        let _ = (report.lock().unwrap_or_else(|p| p.into_inner()))(d, total);
                    }
                });
            }
        });
        if is_cancelled(&op) {
            forget_op(&op);
            return Err("cancelled".into());
        }
        let entries = entries.into_inner().unwrap_or_else(|p| p.into_inner());
        let mut engine = state.lock();
        if clear.unwrap_or(true) {
            engine.index.clear();
        }
        let mut symbols = 0;
        let count = entries.len();
        for e in entries {
            symbols += e.symbols.len();
            engine.index.insert(e);
        }
        forget_op(&op);
        Ok(json!({ "files": count, "symbols": symbols, "skipped": skipped.into_inner(), "walked": total }))
    })
    .await
}

/// The files under the roots that pass the filter (quick open without a project, folder compare).
#[tauri::command]
pub async fn src_list_files(roots: Vec<PathBuf>, include: String, exclude: String, limit: Option<usize>) -> Result<Vec<String>, String> {
    blocking(move || {
        let filter = Filter::new(&include, &exclude);
        Ok(walk(&roots, &filter, limit.unwrap_or(50_000), &|| false).into_iter().map(|p| p.to_string_lossy().into_owned()).collect())
    })
    .await
}

/// Find in files on disk (folders or single files), on several threads.
#[tauri::command]
pub async fn src_find_in_files(app: AppHandle, roots: Vec<PathBuf>, include: String, exclude: String, pattern: Value, limit: Option<usize>, fallback: Option<String>, op: String) -> Result<Value, String> {
    blocking(move || {
        let re = Pattern::from_json(&pattern).compile()?;
        let filter = Filter::new(&include, &exclude);
        let cancel = || is_cancelled(&op);
        let files = walk(&roots, &filter, 500_000, &cancel);
        let limit = limit.unwrap_or(20_000).max(1);
        let fallback = fallback.unwrap_or_else(|| "windows-1252".into());
        let total = files.len() as u64;
        let next = std::sync::atomic::AtomicUsize::new(0);
        let done = std::sync::atomic::AtomicU64::new(0);
        let shown = std::sync::atomic::AtomicUsize::new(0);
        let results: Mutex<Vec<(usize, Value, usize)>> = Mutex::new(Vec::new());
        let report = Mutex::new(progress(&app, &op));
        std::thread::scope(|scope| {
            for _ in 0..threads() {
                scope.spawn(|| loop {
                    let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    if i >= files.len() || is_cancelled(&op) {
                        break;
                    }
                    if let Some(text) = read_text(&files[i], 64 << 20, &fallback) {
                        let room = limit.saturating_sub(shown.load(std::sync::atomic::Ordering::Relaxed));
                        let (m, c) = find_all(&text, &re, room.max(1));
                        if c > 0 {
                            shown.fetch_add(m.len(), std::sync::atomic::Ordering::Relaxed);
                            let v = json!({ "path": files[i].to_string_lossy(), "count": c, "matches": m.iter().map(match_json).collect::<Vec<_>>() });
                            results.lock().unwrap_or_else(|p| p.into_inner()).push((i, v, c));
                        }
                    }
                    let d = done.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
                    if d % 32 == 0 || d == total {
                        let _ = (report.lock().unwrap_or_else(|p| p.into_inner()))(d, total);
                    }
                });
            }
        });
        if is_cancelled(&op) {
            forget_op(&op);
            return Err("cancelled".into());
        }
        let mut results = results.into_inner().unwrap_or_else(|p| p.into_inner());
        results.sort_by_key(|r| r.0);
        let count: usize = results.iter().map(|r| r.2).sum();
        forget_op(&op);
        Ok(json!({ "files": results.into_iter().map(|r| r.1).collect::<Vec<_>>(), "count": count, "fileCount": total, "truncated": shown.into_inner() >= limit }))
    })
    .await
}

/// Replace in files: each file is rewritten in its own encoding, BOM and line endings; `.bak` copies on request.
#[tauri::command]
pub async fn src_replace_in_files(app: AppHandle, files: Vec<PathBuf>, pattern: Value, replacement: String, backup: bool, fallback: Option<String>, op: String) -> Result<Value, String> {
    blocking(move || {
        let pat = Pattern::from_json(&pattern);
        let re = pat.compile()?;
        let fallback = fallback.unwrap_or_else(|| "windows-1252".into());
        let mut report = progress(&app, &op);
        let mut changed = Vec::new();
        let mut errors = Vec::new();
        let mut total = 0;
        for (i, path) in files.iter().enumerate() {
            if !report(i as u64, files.len() as u64) {
                return Err("cancelled".into());
            }
            let Ok(bytes) = std::fs::read(path) else {
                errors.push(json!({ "path": path.to_string_lossy(), "error": "read" }));
                continue;
            };
            if looks_binary(&bytes) {
                continue;
            }
            let v = encoding::decode(&bytes, "auto", &fallback)?;
            let text = v["text"].as_str().unwrap_or("");
            let (out, n) = replace_all(text, &re, &replacement, pat.regex, None);
            if n == 0 {
                continue;
            }
            let enc = v["encoding"].as_str().unwrap_or("utf-8");
            let (new_bytes, _) = encoding::encode(&out, enc, v["bom"].as_bool().unwrap_or(false))?;
            match write_atomic(path, &new_bytes, backup) {
                Ok(()) => {
                    total += n;
                    changed.push(json!({ "path": path.to_string_lossy(), "count": n }));
                }
                Err(e) => errors.push(json!({ "path": path.to_string_lossy(), "error": e })),
            }
        }
        report(files.len() as u64, files.len() as u64);
        forget_op(&op);
        Ok(json!({ "changed": changed, "count": total, "errors": errors }))
    })
    .await
}

/// Folder compare: files only on one side, the same, or different (by size, then content).
#[tauri::command]
pub async fn src_compare_folders(a: PathBuf, b: PathBuf, include: String, exclude: String) -> Result<Value, String> {
    blocking(move || {
        let filter = Filter::new(&include, &exclude);
        let rel = |root: &Path, list: Vec<PathBuf>| -> Vec<(String, PathBuf)> { list.into_iter().filter_map(|p| p.strip_prefix(root).ok().map(|r| (r.to_string_lossy().replace('\\', "/"), p.clone()))).collect() };
        let la = rel(&a, walk(&[a.clone()], &filter, 100_000, &|| false));
        let lb = rel(&b, walk(&[b.clone()], &filter, 100_000, &|| false));
        let mb: std::collections::BTreeMap<String, PathBuf> = lb.into_iter().collect();
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for (r, pa) in &la {
            seen.insert(r.clone());
            let sa = std::fs::metadata(pa).map(|m| m.len()).unwrap_or(0);
            match mb.get(r) {
                None => out.push(json!({ "rel": r, "status": "onlyA", "sizeA": sa })),
                Some(pb) => {
                    let sb = std::fs::metadata(pb).map(|m| m.len()).unwrap_or(0);
                    let same = sa == sb && std::fs::read(pa).ok() == std::fs::read(pb).ok();
                    out.push(json!({ "rel": r, "status": if same { "same" } else { "different" }, "sizeA": sa, "sizeB": sb }));
                }
            }
        }
        for (r, pb) in &mb {
            if !seen.contains(r) {
                out.push(json!({ "rel": r, "status": "onlyB", "sizeB": std::fs::metadata(pb).map(|m| m.len()).unwrap_or(0) }));
            }
        }
        out.sort_by(|x, y| x["rel"].as_str().cmp(&y["rel"].as_str()));
        Ok(json!({ "items": out }))
    })
    .await
}

// ───────────────────────── the user's tools (UltraEdit "Tool configuration")

#[derive(Clone, serde::Serialize)]
struct ToolOutput {
    op: String,
    stream: &'static str,
    text: String,
}

static RUNNING: Mutex<Vec<(String, u32)>> = Mutex::new(Vec::new());

/// Runs a program (no shell unless asked), streaming its output as `tool-output` events; returns the exit code.
#[tauri::command]
pub async fn src_run_tool(app: AppHandle, program: String, args: Vec<String>, cwd: Option<PathBuf>, shell: Option<bool>, input: Option<String>, op: String) -> Result<Value, String> {
    blocking(move || {
        use std::process::{Command, Stdio};
        let mut cmd = if shell.unwrap_or(false) {
            let line = std::iter::once(program.clone()).chain(args.iter().map(|a| if a.contains(' ') { format!("\"{a}\"") } else { a.clone() })).collect::<Vec<_>>().join(" ");
            if cfg!(windows) {
                let mut c = Command::new("cmd");
                c.arg("/C").arg(line);
                c
            } else {
                let mut c = Command::new("sh");
                c.arg("-c").arg(line);
                c
            }
        } else {
            let mut c = Command::new(&program);
            c.args(&args);
            c
        };
        if let Some(dir) = cwd.filter(|d| d.is_dir()) {
            cmd.current_dir(dir);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
        let started = std::time::Instant::now();
        let mut child = cmd.spawn().map_err(|e| tr!("실행할 수 없습니다 ({program}): {e}", "Could not run ({program}): {e}"))?;
        RUNNING.lock().unwrap_or_else(|p| p.into_inner()).push((op.clone(), child.id()));
        if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
            std::thread::spawn(move || {
                let _ = stdin.write_all(text.as_bytes());
            });
        }
        let pipe = |reader: Option<Box<dyn Read + Send>>, stream: &'static str| {
            let app = app.clone();
            let op = op.clone();
            std::thread::spawn(move || {
                let Some(mut r) = reader else { return String::new() };
                let mut all = String::new();
                let mut buf = [0u8; 8192];
                let mut pending: Vec<u8> = Vec::new();
                while let Ok(n) = r.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    pending.extend_from_slice(&buf[..n]);
                    // send whole UTF-8 characters (or whatever the console code page gave)
                    let cut = match std::str::from_utf8(&pending) {
                        Ok(_) => pending.len(),
                        Err(e) => e.valid_up_to().max(if pending.len() > 8 { pending.len() } else { 0 }),
                    };
                    if cut > 0 {
                        let text = String::from_utf8_lossy(&pending[..cut]).into_owned();
                        pending.drain(..cut);
                        all.push_str(&text);
                        let _ = app.emit("tool-output", ToolOutput { op: op.clone(), stream, text });
                    }
                }
                if !pending.is_empty() {
                    let text = String::from_utf8_lossy(&pending).into_owned();
                    all.push_str(&text);
                    let _ = app.emit("tool-output", ToolOutput { op: op.clone(), stream, text });
                }
                all
            })
        };
        let out = pipe(child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>), "stdout");
        let err = pipe(child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>), "stderr");
        let status = child.wait().map_err(|e| e.to_string())?;
        RUNNING.lock().unwrap_or_else(|p| p.into_inner()).retain(|(o, _)| o != &op);
        let stdout = out.join().unwrap_or_default();
        let stderr = err.join().unwrap_or_default();
        Ok(json!({ "code": status.code(), "stdout": stdout, "stderr": stderr, "ms": started.elapsed().as_millis() as u64 }))
    })
    .await
}

/// Stops a running tool.
/// Runs git in a folder (the Git window: status, diff with HEAD, log, blame, stage, commit). The output comes back as
/// text and as bytes (base64: `git show HEAD:file` is decoded in the file's own encoding by the page).
#[tauri::command]
pub async fn src_git(cwd: PathBuf, args: Vec<String>, input: Option<String>) -> Result<Value, String> {
    blocking(move || run_git(&cwd, &args, input.as_deref())).await
}

pub fn run_git(cwd: &Path, args: &[String], input: Option<&str>) -> Result<Value, String> {
    use base64::Engine as _;
    use std::process::{Command, Stdio};
    let mut cmd = Command::new("git");
    cmd.arg("-c").arg("core.quotepath=off").arg("-c").arg("color.ui=never").args(args).current_dir(cwd);
    cmd.env("GIT_TERMINAL_PROMPT", "0").env("LC_ALL", "C");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| tr!("git을 실행할 수 없습니다 (설치되어 있나요?): {e}", "Could not run git (is it installed?): {e}"))?;
    if let (Some(text), Some(mut stdin)) = (input.map(str::to_string), child.stdin.take()) {
        std::thread::spawn(move || {
            let _ = stdin.write_all(text.as_bytes());
        });
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    Ok(json!({
        "code": out.status.code().unwrap_or(-1),
        "stdout": String::from_utf8_lossy(&out.stdout),
        "data": base64::engine::general_purpose::STANDARD.encode(&out.stdout),
        "stderr": String::from_utf8_lossy(&out.stderr),
    }))
}

#[tauri::command]
pub fn src_kill_tool(op: String) -> bool {
    let pid = RUNNING.lock().unwrap_or_else(|p| p.into_inner()).iter().find(|(o, _)| *o == op).map(|(_, p)| *p);
    let Some(pid) = pid else { return false };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).creation_flags(0x0800_0000).status().is_ok()
    }
    #[cfg(unix)]
    {
        unsafe { libc::kill(pid as i32, libc::SIGTERM) == 0 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eol_conversion() {
        assert_eq!(with_eol("a\nb\n", "crlf"), "a\r\nb\r\n");
        assert_eq!(with_eol("a\r\nb", "cr"), "a\rb");
        assert_eq!(with_eol("a\nb", "lf"), "a\nb");
    }

    #[test]
    fn git_runs_in_a_repository() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let git = |args: &[&str]| run_git(root, &args.iter().map(|s| s.to_string()).collect::<Vec<_>>(), None).unwrap();
        if git(&["--version"])["code"] != 0 {
            return; // no git on this machine
        }
        git(&["init", "-q"]);
        git(&["config", "user.email", "test@example.com"]);
        git(&["config", "user.name", "Test"]);
        std::fs::write(root.join("a.c"), "int a;\n").unwrap();
        git(&["add", "a.c"]);
        assert_eq!(git(&["commit", "-q", "-m", "first"])["code"], 0);
        std::fs::write(root.join("a.c"), "int a = 1;\n").unwrap();
        let st = git(&["status", "--porcelain=v1"]);
        assert_eq!(st["stdout"].as_str().unwrap().trim(), "M a.c");
        let head = git(&["show", "HEAD:a.c"]);
        assert_eq!(head["stdout"], "int a;\n");
        let bad = git(&["show", "HEAD:nothing.c"]);
        assert_ne!(bad["code"], 0);
    }

    #[test]
    fn walk_and_write() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("src/deep")).unwrap();
        std::fs::create_dir_all(root.join("node_modules/x")).unwrap();
        std::fs::write(root.join("src/a.c"), "int a;").unwrap();
        std::fs::write(root.join("src/deep/b.h"), "int b;").unwrap();
        std::fs::write(root.join("src/c.txt"), "x").unwrap();
        std::fs::write(root.join("node_modules/x/d.c"), "x").unwrap();
        let f = Filter::new("*.c;*.h", srccore::search::DEFAULT_EXCLUDE);
        let list = walk(&[root.to_path_buf()], &f, 100, &|| false);
        let names: Vec<String> = list.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(names, vec!["a.c", "b.h"]);
        let p = root.join("out.txt");
        write_atomic(&p, b"one", false).unwrap();
        write_atomic(&p, b"two", true).unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), b"two");
        assert_eq!(std::fs::read(root.join("out.txt.bak")).unwrap(), b"one");
        assert!(read_text(&root.join("src/a.c"), 100, "utf-8").is_some());
    }
}
