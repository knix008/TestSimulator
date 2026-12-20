//! What a macro does to the computer: starting programs, deleting, moving and renaming files and folders,
//! their attributes, keys for other programs, and what the environment says. Each is worked out here in
//! full (the real program, every file by its whole path), shown in the permission window (permit.rs) and
//! done only when the user allows it. Places of the system are never deleted or moved, whatever is said.
use crate::macrofiles::risky;
use crate::permit::{self, Choice};
use crate::tr;
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, WebviewWindow};

/// What the page asks for a running macro.
#[derive(Deserialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Request {
    /// The run: what the user allows for it ends with it.
    pub run: String,
    /// The macro and its document, for the window.
    pub name: String,
    pub document: String,
    pub what: String,
    pub path: String,
    pub to: String,
    /// A program with its arguments; keys; the name of a variable.
    pub text: String,
    /// The folder a program starts in.
    pub folder: String,
    pub number: i64,
    /// Wait for the program; give its output back.
    pub wait: bool,
    pub output: bool,
    /// Replace what is there.
    pub replace: bool,
}

/// A failure as the language numbers it.
#[derive(Debug, PartialEq)]
pub struct Fail(pub i32, pub String);
type Done<T> = Result<T, Fail>;

fn fail<T>(number: i32, text: String) -> Done<T> {
    Err(Fail(number, text))
}
fn io(number: i32, path: &Path) -> impl FnOnce(std::io::Error) -> Fail + '_ {
    move |e| Fail(number, format!("{}: {e}", path.display()))
}

#[derive(Debug, PartialEq, Clone)]
enum Act {
    Start { program: PathBuf, args: String, folder: Option<PathBuf>, hidden: bool, wait: bool, output: bool },
    /// Files and folders that go to the recycle bin.
    Delete(Vec<PathBuf>),
    Move(Vec<(PathBuf, PathBuf)>, bool),
    CopyFolder(PathBuf, PathBuf, bool),
    Attributes(PathBuf, i64),
    Variable(String),
    /// Folders of the system, drives.
    Look(String, i64, String),
    Keys(Vec<Stroke>, String),
    Front(String),
}

// ───────────────────────── paths

/// Letters of one case on Windows, one kind of separator.
fn plain(path: &Path) -> String {
    let t = path.to_string_lossy().replace('\\', "/");
    let t = if t.len() > 1 { t.trim_end_matches('/') } else { &t };
    if cfg!(windows) { t.to_lowercase() } else { t.to_string() }
}
fn within(folder: &Path, path: &Path) -> bool {
    let (f, p) = (plain(folder), plain(path));
    p == f || p.starts_with(&format!("{}/", f.trim_end_matches('/')))
}

/// Without the prefix Windows puts before a path it made full itself.
fn shown(path: PathBuf) -> PathBuf {
    let t = path.to_string_lossy();
    if let Some(rest) = t.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    t.strip_prefix(r"\\?\").map(PathBuf::from).unwrap_or(path)
}

/// The real place of a path: links, short names and `..` in its folder resolved. A link itself stays one.
fn real(text: &str) -> Done<PathBuf> {
    let path = Path::new(text);
    if !path.is_absolute() || text.starts_with(r"\\.\") || text.starts_with(r"\\?\") || text.starts_with("//") {
        return fail(52, tr!("전체 경로가 아닙니다: {text}", "Not a full path: {text}"));
    }
    if path.components().skip(1).any(|c| cfg!(windows) && c.as_os_str().to_string_lossy().contains(':')) {
        return fail(52, tr!("잘못된 이름입니다: {text}", "A bad name: {text}"));
    }
    let link = fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink());
    if !link {
        if let Ok(p) = path.canonicalize() {
            return Ok(shown(p));
        }
    }
    let (Some(folder), Some(Component::Normal(name))) = (path.parent(), path.components().next_back()) else { return fail(52, tr!("잘못된 이름입니다: {text}", "A bad name: {text}")) };
    let folder = folder.canonicalize().map_err(|_| Fail(76, tr!("폴더를 찾을 수 없습니다: {}", "Folder not found: {}", folder.display())))?;
    Ok(shown(folder.join(name)))
}

fn folder_of(path: &Path) -> PathBuf {
    path.parent().unwrap_or(path).to_path_buf()
}

/// The user's own folder.
fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// Whether a path belongs to the system, or holds something that does: never deleted, moved or replaced.
fn protected(path: &Path) -> bool {
    if path.parent().is_none() {
        return true; // the root of a drive or of a shared folder
    }
    let given = |name: &str| std::env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute());
    // With everything in them.
    let mut whole: Vec<PathBuf> = Vec::new();
    // Only themselves (and what they are in).
    let mut alone: Vec<PathBuf> = Vec::new();
    if cfg!(windows) {
        whole.extend(["SystemRoot", "windir", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "CommonProgramFiles"].iter().filter_map(|n| given(n)));
        // Also when the environment does not say so.
        if let Some(root) = path.ancestors().last() {
            whole.extend(["Windows", "Program Files", "Program Files (x86)", "$Recycle.Bin", "System Volume Information", "Recovery", "Boot"].iter().map(|n| root.join(n)));
        }
        alone.extend(["ProgramData", "PUBLIC", "APPDATA", "LOCALAPPDATA"].iter().filter_map(|n| given(n)));
        alone.extend(given("APPDATA").and_then(|p| p.parent().map(Path::to_path_buf)));
    } else {
        let temp = std::env::temp_dir().canonicalize().unwrap_or_else(|_| std::env::temp_dir());
        let of_system = ["/bin", "/boot", "/dev", "/etc", "/lib", "/lib32", "/lib64", "/opt", "/proc", "/root", "/run", "/sbin", "/sys", "/usr", "/var", "/private", "/System", "/Library", "/Applications"];
        if temp == path || !within(&temp, path) {
            let media = path.starts_with("/run/media") || path.starts_with("/run/user");
            whole.extend(of_system.iter().filter(|p| !(media && **p == "/run")).map(PathBuf::from));
        }
        // A mounted drive is a root as well.
        let parts = path.components().count();
        if (path.starts_with("/Volumes") || path.starts_with("/mnt")) && parts <= 3 || path.starts_with("/media") && parts <= 4 || path.starts_with("/run/media") && parts <= 5 {
            return true;
        }
    }
    alone.extend(home());
    alone.push(std::env::temp_dir());
    // The program and its settings.
    whole.extend(std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)));
    whole.extend(given("MYOMNIDOCS_CONFIG_DIR"));
    whole.iter().any(|p| within(p, path) || within(path, p)) || alone.iter().any(|p| within(path, p) || p.canonicalize().is_ok_and(|p| within(path, &shown(p))))
}

/// Refuses what is protected, also behind a link.
fn free(path: PathBuf) -> Done<PathBuf> {
    let behind = path.canonicalize().map(shown).unwrap_or_else(|_| path.clone());
    if protected(&path) || protected(&behind) {
        return fail(70, tr!("시스템의 폴더와 파일은 매크로로 지우거나 옮길 수 없습니다: {}", "Folders and files of the system cannot be deleted or moved by a macro: {}", path.display()));
    }
    Ok(path)
}

/// The files (or folders) a path with `*` and `?` in its name means.
fn matching(text: &str, folders: bool) -> Done<Vec<PathBuf>> {
    let name = text.rsplit(['\\', '/']).next().unwrap_or("");
    let missing = || Fail(if folders { 76 } else { 53 }, tr!("찾을 수 없습니다: {text}", "Not found: {text}"));
    if !name.contains(['*', '?']) {
        let p = real(text)?;
        let meta = fs::symlink_metadata(&p).map_err(|_| missing())?;
        // (A link to a folder is deleted like a folder.)
        let dir = meta.is_dir() || fs::metadata(&p).is_ok_and(|m| m.is_dir());
        return if dir == folders { Ok(vec![p]) } else { Err(missing()) };
    }
    let folder = real(text[..text.len() - name.len()].trim_end_matches(if text.len() - name.len() > 3 { &['\\', '/'][..] } else { &[][..] }))?;
    let pattern: Vec<char> = if name == "*.*" { vec!['*'] } else { name.to_lowercase().chars().collect() };
    let mut out: Vec<PathBuf> = fs::read_dir(&folder)
        .map_err(io(76, &folder))?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir() == folders && p.file_name().is_some_and(|n| crate::macrofiles::fits(&pattern, &n.to_string_lossy().to_lowercase().chars().collect::<Vec<_>>())))
        .collect();
    out.sort();
    if out.is_empty() { Err(missing()) } else { Ok(out) }
}

/// Where each of `from` goes: into a folder (a path that ends with a separator, or a folder that is there,
/// or several things at once), else to that very name.
fn targets(from: &[PathBuf], to: &str, replace: bool) -> Done<Vec<(PathBuf, PathBuf)>> {
    let into = to.ends_with(['\\', '/']) || from.len() > 1;
    let at = real(if to.len() > 3 { to.trim_end_matches(['\\', '/']) } else { to })?;
    if into && !at.is_dir() {
        return fail(76, tr!("폴더를 찾을 수 없습니다: {}", "Folder not found: {}", at.display()));
    }
    from.iter()
        .map(|f| {
            let target = if into { at.join(f.file_name().unwrap_or_default()) } else { at.clone() };
            if !f.is_dir() && risky(&target) {
                return fail(70, tr!("매크로는 프로그램 파일을 만들 수 없습니다: {}", "Macros cannot make program files: {}", target.display()));
            }
            if within(f, &target) && plain(f) != plain(&target) {
                return fail(5, tr!("폴더를 자기 안으로 옮기거나 복사할 수 없습니다: {}", "A folder cannot go into itself: {}", f.display()));
            }
            if target.exists() && plain(f) != plain(&target) && (!replace || target.is_dir()) {
                return fail(58, tr!("이미 있습니다: {}", "It is there already: {}", target.display()));
            }
            Ok((f.clone(), free(target)?))
        })
        .collect()
}

// ───────────────────────── programs

/// The program at the start of a command line and the rest of it.
fn program_of(line: &str, folder: &str) -> Done<(PathBuf, String)> {
    let line = line.trim();
    let missing = || Fail(53, tr!("프로그램을 찾을 수 없습니다: {line}", "Program not found: {line}"));
    if let Some(rest) = line.strip_prefix('"') {
        let (program, args) = rest.split_once('"').ok_or_else(missing)?;
        return Ok((find_program(program, folder).ok_or_else(missing)?, args.trim().to_string()));
    }
    // Blanks in an unquoted path: the shortest beginning that is a program, as the system reads it.
    for (i, _) in line.match_indices(' ').chain([(line.len(), "")]) {
        if let Some(p) = find_program(&line[..i], folder) {
            return Ok((p, line[i..].trim().to_string()));
        }
    }
    Err(missing())
}

fn find_program(name: &str, folder: &str) -> Option<PathBuf> {
    let name = name.trim();
    if name.is_empty() {
        return None;
    }
    let endings: &[&str] = if cfg!(windows) { &["", ".exe", ".com", ".bat", ".cmd"] } else { &[""] };
    let usable = |p: &Path| {
        if !p.is_file() {
            return false;
        }
        #[cfg(unix)]
        return std::os::unix::fs::PermissionsExt::mode(&fs::metadata(p).map(|m| m.permissions()).unwrap_or_else(|_| std::os::unix::fs::PermissionsExt::from_mode(0))) & 0o111 != 0;
        #[cfg(not(unix))]
        p.extension().is_some_and(|e| ["exe", "com", "bat", "cmd"].contains(&e.to_string_lossy().to_lowercase().as_str()))
    };
    let with = |base: PathBuf| endings.iter().map(|e| PathBuf::from(format!("{}{e}", base.display()))).find(|p| usable(p));
    let found = if name.contains(['\\', '/']) {
        let p = Path::new(name);
        with(if p.is_absolute() { p.to_path_buf() } else { Path::new(folder).join(p) })
    } else {
        // (Not the document's folder: a program beside a file does not take the place of the system's.)
        std::env::split_paths(&std::env::var_os("PATH")?).filter(|d| d.is_absolute()).find_map(|d| with(d.join(name)))
    };
    found.filter(|p| p.is_absolute()).and_then(|p| p.canonicalize().ok()).map(shown)
}

/// Words of a command line where no shell splits them ("…" and '…' keep blanks).
#[cfg(not(windows))]
fn words(line: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut now: Option<String> = None;
    let mut quote = None;
    for c in line.chars() {
        match (c, quote) {
            (c, Some(q)) if c == q => quote = None,
            ('"' | '\'', None) => {
                quote = Some(c);
                now.get_or_insert_with(String::new);
            }
            (c, None) if c.is_whitespace() => out.extend(now.take()),
            _ => now.get_or_insert_with(String::new).push(c),
        }
    }
    out.extend(now);
    out
}

/// Runs whose macro was stopped: nothing waits for their programs any more.
static STOPPED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn start(run: &str, program: &Path, args: &str, folder: Option<&Path>, hidden: bool, wait: bool, output: bool) -> Done<Value> {
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const NO_WINDOW: u32 = 0x0800_0000;
        const NEW_CONSOLE: u32 = 0x10;
        c.creation_flags(if hidden || output { NO_WINDOW } else { NEW_CONSOLE });
        if !args.is_empty() {
            c.raw_arg(args);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = hidden;
        c.args(words(args));
    }
    c.stdin(Stdio::null());
    if output {
        c.stdout(Stdio::piped()).stderr(Stdio::piped());
    } else {
        c.stdout(Stdio::null()).stderr(Stdio::null());
    }
    if let Some(f) = folder.filter(|f| f.is_dir()) {
        c.current_dir(f);
    }
    let mut child = c.spawn().map_err(io(53, program))?;
    let id = child.id();
    if !wait && !output {
        // Nobody waits for it; on Unix it still has to be taken note of when it ends.
        #[cfg(unix)]
        std::thread::spawn(move || child.wait());
        return Ok(json!({ "id": id }));
    }
    let reader = |pipe: Option<Box<dyn std::io::Read + Send>>| {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(p) = pipe {
                let _ = std::io::Read::read_to_end(&mut std::io::Read::take(p, 50_000_000), &mut bytes);
            }
            base64::engine::general_purpose::STANDARD.encode(bytes)
        })
    };
    let out = reader(child.stdout.take().map(|p| Box::new(p) as _));
    let err = reader(child.stderr.take().map(|p| Box::new(p) as _));
    loop {
        if let Some(status) = child.try_wait().map_err(io(51, program))? {
            return Ok(json!({ "id": id, "code": status.code().unwrap_or(-1), "out": out.join().unwrap_or_default(), "err": err.join().unwrap_or_default() }));
        }
        if STOPPED.lock().unwrap_or_else(|p| p.into_inner()).as_ref().is_some_and(|s| s.contains(run)) {
            return fail(18, tr!("중단했습니다.", "Stopped."));
        }
        std::thread::sleep(Duration::from_millis(30));
    }
}

// ───────────────────────── the recycle bin

/// Whether what is deleted there can be taken back.
fn has_bin(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        let root = path.ancestors().last().unwrap_or(path);
        // 3: a fixed drive.
        !plain(root).starts_with("//") && unsafe { windows::Win32::Storage::FileSystem::GetDriveTypeW(&HSTRING::from(root.as_os_str())) } == 3
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        home().is_some()
    }
}

/// The tests keep what they delete out of the user's recycle bin.
fn own_bin() -> Option<PathBuf> {
    if cfg!(test) {
        return Some(std::env::temp_dir().join(format!("myomnidocs-bin-{}", std::process::id())));
    }
    std::env::var_os("MYOMNIDOCS_CONFIG_DIR").map(|d| PathBuf::from(d).join("bin"))
}

/// A name that is free in a folder: "a.txt", "a.txt.1"…
fn free_name(folder: &Path, path: &Path) -> PathBuf {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    (0..).map(|i| folder.join(if i == 0 { name.clone() } else { format!("{name}.{i}") })).find(|p| fs::symlink_metadata(p).is_err()).unwrap_or_else(|| folder.join(&name))
}

fn remove(path: &Path) -> Done<()> {
    if let Some(bin) = own_bin() {
        fs::create_dir_all(&bin).map_err(io(75, &bin))?;
        return move_one(path, &free_name(&bin, path));
    }
    system_remove(path)
}

#[cfg(windows)]
fn system_remove(path: &Path) -> Done<()> {
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW};
    // A list that ends with an empty name.
    let from: Vec<u16> = path.as_os_str().to_string_lossy().encode_utf16().chain([0, 0]).collect();
    let mut op = SHFILEOPSTRUCTW { wFunc: FO_DELETE, pFrom: PCWSTR(from.as_ptr()), fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT).0 as u16, ..Default::default() };
    let code = unsafe { SHFileOperationW(&mut op) };
    let (aborted, hwnd) = (op.fAnyOperationsAborted.as_bool(), op.hwnd);
    let _ = hwnd;
    if code != 0 || aborted || fs::symlink_metadata(path).is_ok() {
        return fail(75, tr!("지울 수 없습니다: {} ({code})", "Could not delete: {} ({code})", path.display()));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn system_remove(path: &Path) -> Done<()> {
    let bin = home().map(|h| h.join(".Trash")).ok_or_else(|| Fail(75, "no home folder".into()))?;
    move_one(path, &free_name(&bin, path))
}

/// The recycle bin as the desktops of Linux share it: the file, and a note where it was.
#[cfg(all(unix, not(target_os = "macos")))]
fn system_remove(path: &Path) -> Done<()> {
    let data = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| home().map(|h| h.join(".local/share"))).ok_or_else(|| Fail(75, "no home folder".into()))?;
    let (files, info) = (data.join("Trash/files"), data.join("Trash/info"));
    for d in [&files, &info] {
        fs::create_dir_all(d).map_err(io(75, d))?;
    }
    let to = free_name(&files, path);
    let note = info.join(format!("{}.trashinfo", to.file_name().unwrap_or_default().to_string_lossy()));
    let now = Command::new("date").arg("+%Y-%m-%dT%H:%M:%S").output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    let place: String = path.to_string_lossy().split('/').map(crate::oauth::encode).collect::<Vec<_>>().join("/");
    fs::write(&note, format!("[Trash Info]\nPath={place}\nDeletionDate={now}\n")).map_err(io(75, &note))?;
    move_one(path, &to).inspect_err(|_| {
        let _ = fs::remove_file(&note);
    })
}

// ───────────────────────── moving and copying

fn copy_all(from: &Path, to: &Path, replace: bool) -> Done<()> {
    let meta = fs::symlink_metadata(from).map_err(io(53, from))?;
    if meta.file_type().is_symlink() {
        return Ok(()); // what a link points to is not the folder's
    }
    if meta.is_dir() {
        fs::create_dir_all(to).map_err(io(75, to))?;
        for e in fs::read_dir(from).map_err(io(76, from))?.flatten() {
            copy_all(&e.path(), &to.join(e.file_name()), replace)?;
        }
        return Ok(());
    }
    if to.exists() && !replace {
        return fail(58, tr!("이미 있습니다: {}", "It is there already: {}", to.display()));
    }
    fs::copy(from, to).map(|_| ()).map_err(io(75, from))
}

fn move_one(from: &Path, to: &Path) -> Done<()> {
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    // Another drive: a copy, and the old one goes when the copy is whole.
    if fs::symlink_metadata(from).map_err(io(53, from))?.file_type().is_symlink() {
        return fail(75, tr!("옮길 수 없습니다: {}", "Could not move: {}", from.display()));
    }
    copy_all(from, to, true)?;
    if from.is_dir() { fs::remove_dir_all(from) } else { fs::remove_file(from) }.map_err(io(75, from))
}

fn attributes(path: &Path, bits: i64) -> Done<()> {
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        use windows::Win32::Storage::FileSystem::{SetFileAttributesW, FILE_FLAGS_AND_ATTRIBUTES};
        // Read only, hidden, system, archive; none of them is "normal".
        let bits = (bits & 0x27) as u32;
        unsafe { SetFileAttributesW(&HSTRING::from(path.as_os_str()), FILE_FLAGS_AND_ATTRIBUTES(if bits == 0 { 0x80 } else { bits })) }.map_err(|e| Fail(75, format!("{}: {e}", path.display())))
    }
    #[cfg(not(windows))]
    {
        let mut p = fs::metadata(path).map_err(io(53, path))?.permissions();
        // (Only the owner's right to write: not everybody's.)
        let mode = std::os::unix::fs::PermissionsExt::mode(&p);
        std::os::unix::fs::PermissionsExt::set_mode(&mut p, if bits & 1 != 0 { mode & !0o222 } else { mode | 0o200 });
        fs::set_permissions(path, p).map_err(io(75, path))
    }
}

// ───────────────────────── what the system says

fn drive_list() -> Vec<Value> {
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        use windows::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW};
        let there = unsafe { GetLogicalDrives() };
        (0..26u8)
            .filter(|i| there & (1 << i) != 0)
            .map(|i| {
                let letter = char::from(b'A' + i);
                let root = HSTRING::from(format!("{letter}:\\"));
                let kind = unsafe { GetDriveTypeW(&root) };
                let (mut free, mut total, mut serial) = (0u64, 0u64, 0u32);
                let (mut name, mut system) = ([0u16; 261], [0u16; 261]);
                let ready = unsafe { GetVolumeInformationW(&root, Some(&mut name), Some(&mut serial), None, None, Some(&mut system)) }.is_ok();
                if ready {
                    let _ = unsafe { GetDiskFreeSpaceExW(&root, Some(&mut free), Some(&mut total), None) };
                }
                let text = |t: &[u16]| String::from_utf16_lossy(&t[..t.iter().position(|c| *c == 0).unwrap_or(t.len())]);
                // The kinds as the file system object numbers them.
                let kind = match kind { 2 => 1, 3 => 2, 4 => 3, 5 => 4, 6 => 5, _ => 0 };
                json!({ "letter": letter.to_string(), "path": format!("{letter}:"), "type": kind, "ready": ready, "free": free, "total": total, "name": text(&name), "system": text(&system), "serial": serial as i32 })
            })
            .collect()
    }
    #[cfg(not(windows))]
    {
        let out = Command::new("df").args(["-k", "-P"]).output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
        out.lines()
            .skip(1)
            .filter(|l| l.starts_with('/'))
            .filter_map(|l| {
                let f: Vec<&str> = l.split_whitespace().collect();
                let place = f.get(5..)?.join(" ");
                let size = |i: usize| f[i].parse::<u64>().unwrap_or(0) * 1024;
                Some(json!({ "letter": "", "path": place, "type": 2, "ready": true, "free": size(3), "total": size(1), "name": f[0], "system": "", "serial": 0 }))
            })
            .collect()
    }
}

/// A folder of the user by the name scripts give it: "Desktop", "MyDocuments"…
fn named_folder(name: &str) -> Option<PathBuf> {
    #[cfg(windows)]
    {
        use windows::Win32::UI::Shell::SHGetFolderPathW;
        let id = match name.to_lowercase().as_str() {
            "desktop" => 0x10,
            "mydocuments" => 0x05,
            "favorites" => 0x06,
            "startup" => 0x07,
            "recent" => 0x08,
            "sendto" => 0x09,
            "startmenu" => 0x0B,
            "nethood" => 0x13,
            "fonts" => 0x14,
            "templates" => 0x15,
            "alluserstartmenu" | "allusersstartmenu" => 0x16,
            "allusersprograms" => 0x17,
            "allusersstartup" => 0x18,
            "allusersdesktop" => 0x19,
            "appdata" => 0x1A,
            "printhood" => 0x1B,
            "programs" => 0x02,
            _ => return None,
        };
        let mut text = [0u16; 260];
        unsafe { SHGetFolderPathW(None, id, None, 0, &mut text) }.ok()?;
        Some(PathBuf::from(String::from_utf16_lossy(&text[..text.iter().position(|c| *c == 0)?])))
    }
    #[cfg(not(windows))]
    {
        let h = home()?;
        Some(match name.to_lowercase().as_str() {
            "desktop" => h.join("Desktop"),
            "mydocuments" => h.join("Documents"),
            "templates" => h.join("Templates"),
            "appdata" => if cfg!(target_os = "macos") { h.join("Library/Application Support") } else { h.join(".config") },
            _ => return None,
        })
    }
}

fn look(what: &str, number: i64, name: &str) -> Done<Value> {
    Ok(match what {
        "drives" => json!({ "items": drive_list() }),
        _ => {
            let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| "/usr".into());
            let path = match number {
                0 => root,
                3 => return Ok(json!({ "path": named_folder(name).map_or(String::new(), |p| p.to_string_lossy().into_owned()) })),
                1 => if cfg!(windows) { root.join("System32") } else { root.join("lib") },
                _ => std::env::temp_dir(),
            };
            json!({ "path": path.to_string_lossy().trim_end_matches(if cfg!(windows) { '\\' } else { '/' }) })
        }
    })
}

/// A variable of the environment by its name or its number ("NAME=value"), or a text with %NAMES% in it.
fn variable(name: &str) -> String {
    if name.contains('%') {
        let (mut out, mut rest) = (String::new(), name);
        while let Some((before, after)) = rest.split_once('%') {
            out.push_str(before);
            // An unknown name stays as it stands.
            match after.split_once('%').and_then(|(n, more)| Some((std::env::var_os(n).filter(|_| !n.is_empty())?, more))) {
                Some((v, more)) => {
                    out.push_str(&v.to_string_lossy());
                    rest = more;
                }
                None => {
                    out.push('%');
                    rest = after;
                }
            }
        }
        return out + rest;
    }
    match name.parse::<usize>() {
        Ok(n) => std::env::vars_os().nth(n.saturating_sub(1)).map_or(String::new(), |(k, v)| format!("{}={}", k.to_string_lossy(), v.to_string_lossy())),
        Err(_) => std::env::var_os(name).map_or(String::new(), |v| v.to_string_lossy().into_owned()),
    }
}

// ───────────────────────── keys

#[derive(Debug, PartialEq, Clone)]
struct Stroke {
    shift: bool,
    ctrl: bool,
    alt: bool,
    key: Key,
}
#[derive(Debug, PartialEq, Clone)]
enum Key {
    Letter(char),
    /// A key without a letter, by its Windows number.
    Code(u16),
}

/// "^(ac){ENTER 2}text~" → the keys one after another.
fn strokes(text: &str) -> Done<Vec<Stroke>> {
    let bad = || Fail(5, tr!("SendKeys: 키를 읽을 수 없습니다: {text}", "SendKeys: the keys cannot be read: {text}"));
    let c: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let (mut i, mut held, mut group) = (0, [false; 3], None::<[bool; 3]>);
    while i < c.len() {
        let mut add = |key: Key, n: usize, held: &mut [bool; 3]| {
            let g = group.unwrap_or_default();
            let on = |k: usize| held[k] || g[k];
            for _ in 0..n.min(1000) {
                out.push(Stroke { shift: on(0), ctrl: on(1), alt: on(2), key: key.clone() });
            }
            *held = [false; 3];
        };
        match c[i] {
            '+' => held[0] = true,
            '^' => held[1] = true,
            '%' => held[2] = true,
            '(' => {
                group = Some(held);
                held = [false; 3];
            }
            ')' => group = None,
            '~' => add(Key::Code(0x0D), 1, &mut held),
            '{' => {
                // "{}}" is the brace itself.
                let end = (i + 2..c.len()).find(|&k| c[k] == '}').ok_or_else(bad)?;
                let inside: String = c[i + 1..end].iter().collect();
                let (name, n) = match inside.rsplit_once(' ').and_then(|(a, b)| Some((a.to_string(), b.parse::<usize>().ok()?))) {
                    Some((a, n)) if !a.is_empty() => (a, n),
                    _ => (inside, 1),
                };
                let mut letters = name.chars();
                let key = match (letters.next(), letters.next()) {
                    (Some(one), None) => Key::Letter(one),
                    _ => Key::Code(code_of(&name.to_uppercase()).ok_or_else(bad)?),
                };
                add(key, n, &mut held);
                i = end;
            }
            '\r' | '\n' => {
                if !(c[i] == '\n' && i > 0 && c[i - 1] == '\r') {
                    add(Key::Code(0x0D), 1, &mut held);
                }
            }
            x => add(Key::Letter(x), 1, &mut held),
        }
        i += 1;
    }
    Ok(out)
}

fn code_of(name: &str) -> Option<u16> {
    if let Some(n) = name.strip_prefix('F').and_then(|n| n.parse::<u16>().ok()).filter(|n| (1..=16).contains(n)) {
        return Some(0x6F + n);
    }
    Some(match name {
        "BACKSPACE" | "BS" | "BKSP" => 0x08,
        "TAB" => 0x09,
        "CLEAR" => 0x0C,
        "ENTER" | "RETURN" => 0x0D,
        "BREAK" => 0x03,
        "CAPSLOCK" => 0x14,
        "ESC" | "ESCAPE" => 0x1B,
        "PGUP" => 0x21,
        "PGDN" => 0x22,
        "END" => 0x23,
        "HOME" => 0x24,
        "LEFT" => 0x25,
        "UP" => 0x26,
        "RIGHT" => 0x27,
        "DOWN" => 0x28,
        "PRTSC" => 0x2C,
        "INSERT" | "INS" => 0x2D,
        "DELETE" | "DEL" => 0x2E,
        "HELP" => 0x2F,
        "NUMLOCK" => 0x90,
        "SCROLLLOCK" => 0x91,
        _ => return None,
    })
}

#[cfg(windows)]
fn type_keys(keys: &[Stroke]) -> Done<()> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, VkKeyScanW, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, VIRTUAL_KEY};
    let one = |code: u16, scan: u16, flags: KEYBD_EVENT_FLAGS| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(code), wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } } };
    for k in keys {
        let mut list = Vec::new();
        let mut held: Vec<u16> = [(k.shift, 0x10), (k.ctrl, 0x11), (k.alt, 0x12)].iter().filter(|x| x.0).map(|x| x.1).collect();
        let mut press = Vec::new();
        match k.key {
            Key::Code(c) => press.push((c, 0, if (0x21..=0x2E).contains(&c) { KEYEVENTF_EXTENDEDKEY } else { KEYBD_EVENT_FLAGS(0) })),
            Key::Letter(x) => {
                let mut units = [0u16; 2];
                let units = x.encode_utf16(&mut units);
                let code = if held.is_empty() || units.len() > 1 { -1 } else { unsafe { VkKeyScanW(units[0]) } };
                if code == -1 {
                    press.extend(units.iter().map(|u| (0, *u, KEYEVENTF_UNICODE)));
                } else {
                    if code >> 8 & 1 != 0 && !k.shift {
                        held.push(0x10);
                    }
                    press.push(((code & 0xFF) as u16, 0, KEYBD_EVENT_FLAGS(0)));
                }
            }
        }
        list.extend(held.iter().map(|h| one(*h, 0, KEYBD_EVENT_FLAGS(0))));
        for (c, s, f) in press {
            list.push(one(c, s, f));
            list.push(one(c, s, f | KEYEVENTF_KEYUP));
        }
        list.extend(held.iter().rev().map(|h| one(*h, 0, KEYEVENTF_KEYUP)));
        if unsafe { SendInput(&list, std::mem::size_of::<INPUT>() as i32) } as usize != list.len() {
            return fail(70, tr!("키를 보낼 수 없습니다.", "The keys could not be sent."));
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    Ok(())
}

/// Elsewhere through the program each system has for it.
#[cfg(not(windows))]
fn type_keys(keys: &[Stroke]) -> Done<()> {
    let run = |program: &str, args: Vec<String>| match Command::new(program).args(args).status() {
        Ok(s) if s.success() => Ok(()),
        _ => fail(70, tr!("키를 보내려면 {program} 이(가) 필요합니다.", "Sending keys needs {program}.")),
    };
    for k in keys {
        #[cfg(target_os = "macos")]
        {
            let held: Vec<&str> = [(k.shift, "shift down"), (k.ctrl, "command down"), (k.alt, "option down")].iter().filter(|x| x.0).map(|x| x.1).collect();
            let using = if held.is_empty() { String::new() } else { format!(" using {{{}}}", held.join(", ")) };
            let what = match k.key {
                Key::Letter(x) => format!("keystroke \"{}\"", x.to_string().replace('\\', "\\\\").replace('"', "\\\"")),
                Key::Code(c) => {
                    let code = match c { 0x08 => 51, 0x09 => 48, 0x0D => 36, 0x1B => 53, 0x21 => 116, 0x22 => 121, 0x23 => 119, 0x24 => 115, 0x25 => 123, 0x26 => 126, 0x27 => 124, 0x28 => 125, 0x2E => 117, 0x70 => 122, 0x71 => 120, 0x72 => 99, 0x73 => 118, 0x74 => 96, 0x75 => 97, 0x76 => 98, 0x77 => 100, 0x78 => 101, 0x79 => 109, 0x7A => 103, 0x7B => 111, _ => return fail(5, format!("key {c}")) };
                    format!("key code {code}")
                }
            };
            run("osascript", vec!["-e".into(), format!("tell application \"System Events\" to {what}{using}")])?;
        }
        #[cfg(not(target_os = "macos"))]
        {
            let held: String = [(k.shift, "shift+"), (k.ctrl, "ctrl+"), (k.alt, "alt+")].iter().filter(|x| x.0).map(|x| x.1).collect();
            match k.key {
                Key::Letter(x) if held.is_empty() => run("xdotool", vec!["type".into(), "--".into(), x.to_string()])?,
                Key::Letter(x) => run("xdotool", vec!["key".into(), format!("{held}U{:04X}", x as u32)])?,
                Key::Code(c) => {
                    let name = match c { 0x03 => "Break".into(), 0x08 => "BackSpace".into(), 0x09 => "Tab".into(), 0x0C => "Clear".into(), 0x0D => "Return".into(), 0x14 => "Caps_Lock".into(), 0x1B => "Escape".into(), 0x21 => "Prior".into(), 0x22 => "Next".into(), 0x23 => "End".into(), 0x24 => "Home".into(), 0x25 => "Left".into(), 0x26 => "Up".into(), 0x27 => "Right".into(), 0x28 => "Down".into(), 0x2C => "Print".into(), 0x2D => "Insert".into(), 0x2E => "Delete".into(), 0x2F => "Help".into(), 0x90 => "Num_Lock".into(), 0x91 => "Scroll_Lock".into(), n => format!("F{}", n - 0x6F) };
                    run("xdotool", vec!["key".into(), format!("{held}{name}")])?
                }
            }
        }
    }
    Ok(())
}

/// Brings the window to the front whose title is the text, or begins with it, or whose program has that number.
#[cfg(windows)]
fn front(title: &str) -> Done<()> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow, SW_RESTORE};
    unsafe extern "system" fn each(h: HWND, list: LPARAM) -> BOOL {
        if IsWindowVisible(h).as_bool() {
            let mut t = [0u16; 512];
            let n = GetWindowTextW(h, &mut t);
            let mut id = 0u32;
            GetWindowThreadProcessId(h, Some(&mut id));
            if n > 0 {
                (*(list.0 as *mut Vec<(HWND, String, u32)>)).push((h, String::from_utf16_lossy(&t[..n as usize]).to_lowercase(), id));
            }
        }
        true.into()
    }
    let mut list: Vec<(HWND, String, u32)> = Vec::new();
    let _ = unsafe { EnumWindows(Some(each), LPARAM(&mut list as *mut _ as isize)) };
    let want = title.to_lowercase();
    let number = title.trim().parse::<u32>().ok();
    let found = list.iter().find(|w| w.1 == want).or_else(|| list.iter().find(|w| Some(w.2) == number)).or_else(|| list.iter().find(|w| w.1.starts_with(&want)));
    let Some((h, _, _)) = found.filter(|_| !want.is_empty()) else { return fail(5, tr!("그런 창이 없습니다: {title}", "There is no such window: {title}")) };
    unsafe {
        if IsIconic(*h).as_bool() {
            let _ = ShowWindow(*h, SW_RESTORE);
        }
        let _ = SetForegroundWindow(*h);
    }
    Ok(())
}
#[cfg(not(windows))]
fn front(title: &str) -> Done<()> {
    #[cfg(target_os = "macos")]
    let status = Command::new("osascript").args(["-e", &format!("tell application \"{}\" to activate", title.replace(['"', '\\'], ""))]).status();
    #[cfg(not(target_os = "macos"))]
    let status = Command::new("xdotool").args(["search", "--name", title, "windowactivate"]).status();
    if status.is_ok_and(|s| s.success()) { Ok(()) } else { fail(5, tr!("그런 창이 없습니다: {title}", "There is no such window: {title}")) }
}

// ───────────────────────── one request

/// What exactly would be done; whatever is refused anyway is refused here, before any question.
fn plan(q: &Request) -> Done<Act> {
    let list = |v: Vec<PathBuf>| v.into_iter().map(free).collect::<Done<Vec<_>>>();
    Ok(match q.what.as_str() {
        "shell" => {
            let (program, args) = program_of(&q.text, &q.folder)?;
            Act::Start { program, args, folder: (!q.folder.is_empty()).then(|| q.folder.clone().into()), hidden: q.number == 0, wait: q.wait, output: q.output }
        }
        "deletefile" => Act::Delete(list(matching(&q.path, false)?)?),
        "deletefolder" => Act::Delete(list(matching(&q.path, true)?)?),
        "rmdir" => {
            let p = list(matching(&q.path, true)?)?;
            if p.len() != 1 || fs::read_dir(&p[0]).map_err(io(76, &p[0]))?.next().is_some() {
                return fail(75, tr!("폴더가 비어 있지 않습니다: {}", "The folder is not empty: {}", q.path));
            }
            Act::Delete(p)
        }
        "movefile" => {
            let from = list(matching(&q.path, false)?)?;
            Act::Move(targets(&from, &q.to, false)?, false)
        }
        "movefolder" => {
            let from = list(matching(&q.path, true)?)?;
            Act::Move(targets(&from, &q.to, false)?, false)
        }
        // Name … As …: a file or a folder, to exactly that name.
        "name" => {
            let p = matching(&q.path, Path::new(&q.path).is_dir())?;
            Act::Move(targets(&list(p)?, q.to.trim_end_matches(['\\', '/']), false)?, true)
        }
        "copyfolder" => {
            let from = matching(&q.path, true)?;
            let mut pairs = Vec::new();
            for f in &from {
                let to = if q.to.ends_with(['\\', '/']) || from.len() > 1 { format!("{}{}{}", q.to.trim_end_matches(['\\', '/']), std::path::MAIN_SEPARATOR, f.file_name().unwrap_or_default().to_string_lossy()) } else { q.to.clone() };
                let to = free(real(&to)?)?;
                if within(f, &to) {
                    return fail(5, tr!("폴더를 자기 안으로 옮기거나 복사할 수 없습니다: {}", "A folder cannot go into itself: {}", f.display()));
                }
                pairs.push((f.clone(), to));
            }
            let Some((a, b)) = pairs.pop().filter(|_| pairs.is_empty()) else { return fail(5, tr!("폴더를 하나씩 복사하세요: {}", "Copy one folder at a time: {}", q.path)) };
            Act::CopyFolder(a, b, q.replace)
        }
        "setattr" => {
            let p = real(&q.path)?;
            if !p.exists() {
                return fail(53, tr!("찾을 수 없습니다: {}", "Not found: {}", q.path));
            }
            Act::Attributes(free(p)?, q.number)
        }
        "environ" => Act::Variable(q.text.clone()),
        "drives" | "folder" => Act::Look(q.what.clone(), q.number, q.text.clone()),
        "keys" => Act::Keys(strokes(&q.text)?, q.text.clone()),
        "activate" => Act::Front(q.text.clone()),
        _ => return fail(5, format!("unknown: {}", q.what)),
    })
}

/// "For this run" means: this program; things of this folder; the same kind otherwise.
fn scope(act: &Act) -> String {
    let at = |p: &Path| plain(&folder_of(p));
    match act {
        // (The same command: a shell allowed once could do anything with other arguments.)
        Act::Start { program, args, .. } => format!("start|{}|{args}", plain(program)),
        Act::Delete(l) => format!("delete|{}", l.first().map_or(String::new(), |p| at(p))),
        Act::Move(l, _) => format!("move|{}", l.first().map_or(String::new(), |p| format!("{}|{}", at(&p.0), at(&p.1)))),
        Act::CopyFolder(a, b, _) => format!("copy|{}|{}", at(a), at(b)),
        Act::Attributes(p, _) => format!("attributes|{}", at(p)),
        Act::Variable(_) | Act::Look(..) => "look".into(),
        Act::Keys(..) | Act::Front(_) => "keys".into(),
    }
}

/// What the window shows: the kind (its texts are the page's), lines with their names, a list of files.
fn question(q: &Request, act: &Act) -> Value {
    let s = |p: &Path| p.to_string_lossy().into_owned();
    let mut lines: Vec<(&str, String)> = Vec::new();
    let mut files: Vec<String> = Vec::new();
    let kind = match act {
        Act::Start { program, args, folder, .. } => {
            lines.push(("program", s(program)));
            lines.push(("arguments", args.clone()));
            if let Some(f) = folder {
                lines.push(("folder", s(f)));
            }
            "start"
        }
        Act::Delete(l) => {
            files.extend(l.iter().map(|p| s(p)));
            if l.iter().all(|p| has_bin(p)) { "delete" } else { "deleteForGood" }
        }
        Act::Move(l, rename) => {
            files.extend(l.iter().flat_map(|(a, b)| [s(a), format!("→ {}", s(b))]));
            if *rename { "rename" } else { "move" }
        }
        Act::CopyFolder(a, b, _) => {
            files.extend([s(a), format!("→ {}", s(b))]);
            "copyFolder"
        }
        Act::Attributes(p, bits) => {
            files.push(s(p));
            let names: Vec<&str> = [(1, "R"), (2, "H"), (4, "S"), (32, "A")].iter().filter(|x| bits & x.0 != 0).map(|x| x.1).collect();
            lines.push(("attributes", if names.is_empty() { "-".into() } else { names.join(" ") }));
            "attributes"
        }
        Act::Variable(n) => {
            lines.push(("variable", n.clone()));
            "look"
        }
        Act::Look(w, _, name) => {
            lines.push(("variable", format!("{w} {name}").trim().to_string()));
            "look"
        }
        Act::Keys(_, t) => {
            lines.push(("keys", t.clone()));
            "keys"
        }
        Act::Front(t) => {
            lines.push(("window", t.clone()));
            "keys"
        }
    };
    const SHOWN: usize = 200;
    let more = files.len().saturating_sub(SHOWN);
    files.truncate(SHOWN);
    json!({ "what": kind, "macro": q.name, "document": q.document, "lines": lines, "files": files, "more": more, "run": true })
}

fn perform(q: &Request, act: &Act) -> Done<Value> {
    match act {
        Act::Start { program, args, folder, hidden, wait, output } => start(&q.run, program, args, folder.as_deref(), *hidden, *wait, *output),
        Act::Delete(l) => {
            for p in l {
                remove(p)?;
            }
            Ok(Value::Bool(true))
        }
        Act::Move(l, _) => {
            for (a, b) in l {
                move_one(a, b)?;
            }
            Ok(Value::Bool(true))
        }
        Act::CopyFolder(a, b, replace) => copy_all(a, b, *replace).map(|()| Value::Bool(true)),
        Act::Attributes(p, bits) => attributes(p, *bits).map(|()| Value::Bool(true)),
        Act::Variable(n) => Ok(json!({ "text": variable(n) })),
        Act::Look(w, n, name) => look(w, *n, name),
        // (A test sends no keys to the programs of the user.)
        Act::Keys(..) | Act::Front(_) if own_bin().is_some() => Ok(Value::Bool(true)),
        Act::Keys(k, _) => type_keys(k).map(|()| Value::Bool(true)),
        Act::Front(t) => front(t).map(|()| Value::Bool(true)),
    }
}

/// What the user allowed, by run.
static GRANTS: Mutex<Option<HashMap<String, HashSet<String>>>> = Mutex::new(None);
fn grants<T>(f: impl FnOnce(&mut HashMap<String, HashSet<String>>) -> T) -> T {
    f(GRANTS.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashMap::new))
}

fn work(q: &Request, ask: impl FnOnce(&Value) -> Choice) -> Done<Value> {
    let act = plan(q)?;
    let scope = scope(&act);
    if !grants(|g| g.get(&q.run).is_some_and(|s| s.contains(&scope))) {
        match ask(&question(q, &act)) {
            Choice::Refuse => return fail(70, tr!("사용자가 허용하지 않았습니다.", "The user did not allow it.")),
            Choice::Run if !q.run.is_empty() => grants(|g| g.entry(q.run.clone()).or_default().insert(scope)),
            _ => true,
        };
        // While the window was open the disk may have changed: only what was shown is done.
        if plan(q)? != act {
            return fail(70, tr!("그동안 파일이 바뀌었습니다.", "The files changed in the meantime."));
        }
    }
    perform(q, &act)
}

/// One thing a running macro wants to do. → its result, or `{error, number}` for the macro.
#[tauri::command]
pub async fn macro_act(app: AppHandle, window: WebviewWindow, request: Request) -> Result<Value, String> {
    let owner = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || match work(&request, |params| permit::ask(&app, &owner, params)) {
        Ok(v) => v,
        Err(Fail(number, error)) => json!({ "error": error, "number": number }),
    })
    .await
    .map_err(|e| e.to_string())
}

/// The macro ended or is being stopped: its permissions end, and nothing waits for its programs.
#[tauri::command]
pub fn macro_act_end(run: String) {
    grants(|g| g.remove(&run));
    STOPPED.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashSet::new).insert(run);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder() -> tempfile::TempDir {
        tempfile::Builder::new().prefix("myomnidocs-act").tempdir().unwrap()
    }
    fn req(what: &str, path: &Path) -> Request {
        Request { run: "r".into(), name: "Clean".into(), document: "Book.xlsm".into(), what: what.into(), path: path.to_string_lossy().into_owned(), ..Default::default() }
    }
    fn to(what: &str, path: &Path, to: &Path) -> Request {
        Request { to: to.to_string_lossy().into_owned(), ..req(what, path) }
    }
    fn never(q: &Value) -> Choice {
        panic!("asked: {q}")
    }

    #[test]
    fn nothing_happens_unless_the_user_allows_it() {
        let d = folder();
        let (a, b) = (d.path().join("a.txt"), d.path().join("b.txt"));
        fs::write(&a, "a").unwrap();
        fs::write(&b, "b").unwrap();
        let q = Request { run: "one".into(), ..req("deletefile", &a) };
        assert_eq!(work(&q, |_| Choice::Refuse).unwrap_err().0, 70);
        assert!(a.exists());
        // The window names the macro, its document and the file with its whole path.
        work(&q, |w| {
            assert_eq!((w["macro"].as_str(), w["document"].as_str()), (Some("Clean"), Some("Book.xlsm")));
            assert!(w["files"][0].as_str().unwrap().ends_with("a.txt") && Path::new(w["files"][0].as_str().unwrap()).is_absolute());
            Choice::Once
        })
        .unwrap();
        assert!(!a.exists() && b.exists());
        // Once is once; for this run covers this folder until the run ends, and no other run.
        let q = Request { run: "one".into(), ..req("deletefile", &b) };
        let mut asked = false;
        work(&q, |_| { asked = true; Choice::Run }).unwrap();
        assert!(asked && !b.exists());
        fs::write(&b, "b").unwrap();
        work(&q, never).unwrap();
        fs::write(&b, "b").unwrap();
        assert!(work(&Request { run: "two".into(), ..q.clone() }, |_| Choice::Refuse).is_err() && b.exists());
        let sub = d.path().join("sub");
        fs::create_dir(&sub).unwrap();
        fs::write(sub.join("c.txt"), "c").unwrap();
        assert!(work(&Request { run: "one".into(), ..req("deletefile", &sub.join("c.txt")) }, |_| Choice::Refuse).is_err());
        macro_act_end("one".into());
        assert!(work(&q, |_| Choice::Refuse).is_err() && b.exists());
    }

    #[test]
    fn the_places_of_the_system_are_refused_without_a_question() {
        let mut bad: Vec<PathBuf> = vec![home().unwrap(), home().unwrap().parent().unwrap().into(), std::env::temp_dir(), std::env::current_exe().unwrap()];
        if cfg!(windows) {
            let root = PathBuf::from(std::env::var_os("SystemRoot").unwrap());
            bad.extend([root.ancestors().last().unwrap().to_path_buf(), root.clone(), root.join("System32"), root.join("System32\\drivers\\etc\\hosts"), std::env::var_os("ProgramFiles").unwrap().into(), std::env::var_os("APPDATA").unwrap().into(), r"C:\Program Files\Common Files".into()]);
        } else {
            bad.extend(["/", "/usr", "/usr/bin/env", "/etc/hosts"].map(PathBuf::from));
        }
        for p in &bad {
            assert!(protected(p), "{}", p.display());
            for what in ["deletefolder", "deletefile", "rmdir", "movefolder", "name", "setattr"] {
                let q = to(what, p, &std::env::temp_dir().join("myomnidocs-nowhere"));
                assert!(work(&q, never).is_err(), "{what} {}", p.display());
            }
        }
        let d = folder();
        let f = d.path().join("f.txt");
        fs::write(&f, "f").unwrap();
        assert!(!protected(&f) && !protected(d.path()) && !protected(&home().unwrap().join("Documents").join("a.txt")));
        // Nor is anything put there; programs are not made.
        let system = if cfg!(windows) { PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("made.txt") } else { "/usr/made.txt".into() };
        assert!(work(&to("movefile", &f, &system), never).is_err());
        assert!(work(&to("name", &f, &d.path().join("f.exe")), never).is_err());
        // Other ways to say it.
        if cfg!(windows) {
            for p in [r"C:\Users\..\Windows", r"C:\WINDOWS\", r"\\?\C:\Windows", r"\\.\C:", "Windows", r"C:windows"] {
                assert!(work(&Request { path: p.into(), ..req("deletefolder", Path::new("x")) }, never).is_err(), "{p}");
            }
        }
        assert!(f.exists());
    }

    #[test]
    fn files_and_folders_are_moved_renamed_copied_and_deleted() {
        let d = folder();
        let at = |n: &str| d.path().join(n);
        for n in ["a.tmp", "b.tmp", "keep.txt"] {
            fs::write(at(n), n).unwrap();
        }
        fs::create_dir_all(at("from/deep")).unwrap();
        fs::write(at("from/deep/x.txt"), "x").unwrap();
        let yes = |_: &Value| Choice::Once;
        let into = |p: PathBuf| PathBuf::from(format!("{}{}", p.display(), std::path::MAIN_SEPARATOR));
        work(&to("movefile", &at("*.tmp"), &into(at("from"))), |w| {
            assert_eq!(w["files"].as_array().unwrap().len(), 4);
            yes(w)
        })
        .unwrap();
        assert!(at("from/a.tmp").exists() && at("from/b.tmp").exists() && !at("a.tmp").exists() && at("keep.txt").exists());
        work(&to("name", &at("keep.txt"), &at("kept.txt")), yes).unwrap();
        assert!(at("kept.txt").exists());
        work(&to("copyfolder", &at("from"), &at("copy")), yes).unwrap();
        assert_eq!(fs::read_to_string(at("copy/deep/x.txt")).unwrap(), "x");
        // There already, into itself.
        assert_eq!(work(&to("name", &at("kept.txt"), &at("from/a.tmp")), never).unwrap_err().0, 58);
        assert!(work(&to("movefolder", &at("from"), &at("from/deep/in")), never).is_err());
        assert!(work(&to("copyfolder", &at("from"), &at("from/deep/in")), never).is_err());
        assert_eq!(work(&req("rmdir", &at("from")), never).unwrap_err().0, 75);
        work(&to("movefolder", &at("from"), &at("moved")), yes).unwrap();
        work(&req("deletefolder", &at("moved")), yes).unwrap();
        assert!(!at("moved").exists() && !at("from").exists());
        fs::create_dir(at("empty")).unwrap();
        work(&req("rmdir", &at("empty")), yes).unwrap();
        assert!(!at("empty").exists());
        assert_eq!(work(&req("deletefile", &at("none.txt")), never).unwrap_err().0, 53);
        assert_eq!(work(&req("deletefile", &at("copy")), never).unwrap_err().0, 53, "a folder is no file");
        work(&Request { number: 1, ..req("setattr", &at("kept.txt")) }, yes).unwrap();
        assert!(fs::metadata(at("kept.txt")).unwrap().permissions().readonly());
        work(&Request { number: 0, ..req("setattr", &at("kept.txt")) }, yes).unwrap();
        assert!(!fs::metadata(at("kept.txt")).unwrap().permissions().readonly());
        let _ = fs::remove_dir_all(own_bin().unwrap());
    }

    #[test]
    fn what_was_shown_is_what_is_done() {
        let d = folder();
        fs::write(d.path().join("a.log"), "").unwrap();
        // Another file comes while the window is open.
        let r = work(&req("deletefile", &d.path().join("*.log")), |_| {
            fs::write(d.path().join("b.log"), "").unwrap();
            Choice::Once
        });
        assert_eq!(r.unwrap_err().0, 70);
        assert!(d.path().join("a.log").exists());
    }

    #[cfg(windows)]
    #[test]
    fn programs_start_with_their_arguments_shown() {
        let shell = |line: &str| Request { text: line.into(), wait: true, output: true, ..req("shell", Path::new("")) };
        assert!(work(&shell("cmd /c exit 0"), |_| Choice::Refuse).is_err());
        let r = work(&shell("cmd /c echo one two& exit 3"), |w| {
            assert!(w["lines"][0][1].as_str().unwrap().to_lowercase().ends_with(r"system32\cmd.exe"), "{w}");
            assert_eq!(w["lines"][1][1], "/c echo one two& exit 3");
            Choice::Once
        })
        .unwrap();
        assert_eq!(r["code"], 3);
        let out = base64::engine::general_purpose::STANDARD.decode(r["out"].as_str().unwrap()).unwrap();
        assert!(String::from_utf8_lossy(&out).starts_with("one two"));
        // Without waiting: the number of the program.
        assert!(work(&Request { wait: false, output: false, ..shell("cmd /c exit") }, |_| Choice::Once).unwrap()["id"].as_u64().unwrap() > 0);
        assert_eq!(work(&shell("no-such-program-here /x"), never).unwrap_err().0, 53);
        let (p, args) = program_of(r#""C:\Windows\System32\cmd.exe" /c "a b""#, "").unwrap();
        assert!(p.to_string_lossy().to_lowercase().ends_with("cmd.exe") && args == r#"/c "a b""#);
    }

    #[test]
    fn keys_are_read_as_the_language_writes_them() {
        let k = strokes("^(ac)+{TAB}%{F4}{ENTER 2}{+}~{}}x").unwrap();
        let code = |c: u16| Key::Code(c);
        assert_eq!(k.len(), 10);
        assert!(k[0].ctrl && k[0].key == Key::Letter('a') && k[1].ctrl && k[1].key == Key::Letter('c'));
        assert!(k[2].shift && !k[2].ctrl && k[2].key == code(0x09) && k[3].alt && k[3].key == code(0x73));
        assert_eq!((&k[4].key, &k[5].key, &k[6].key, &k[7].key, &k[8].key, &k[9].key), (&code(13), &code(13), &Key::Letter('+'), &code(13), &Key::Letter('}'), &Key::Letter('x')));
        assert!(strokes("{NOKEY}").is_err() && strokes("{ENTER").is_err());
    }

    #[test]
    fn the_environment_is_told_when_allowed() {
        std::env::set_var("MYOMNIDOCS_ACT_TEST", "value");
        let q = Request { text: "MYOMNIDOCS_ACT_TEST".into(), ..req("environ", Path::new("")) };
        assert!(work(&q, |_| Choice::Refuse).is_err());
        assert_eq!(work(&q, |_| Choice::Once).unwrap()["text"], "value");
        let q = Request { text: "a %MYOMNIDOCS_ACT_TEST% 5% %NO_SUCH_NAME% b".into(), ..req("environ", Path::new("")) };
        assert_eq!(work(&q, |_| Choice::Once).unwrap()["text"], "a value 5% %NO_SUCH_NAME% b");
        if cfg!(windows) {
            let q = Request { number: 3, text: "Desktop".into(), ..req("folder", Path::new("")) };
            assert!(Path::new(work(&q, |_| Choice::Once).unwrap()["path"].as_str().unwrap()).is_absolute());
        }
        assert!(!work(&req("drives", Path::new("")), |_| Choice::Once).unwrap()["items"].as_array().unwrap().is_empty());
        assert!(Path::new(work(&Request { number: 2, ..req("folder", Path::new("")) }, |_| Choice::Once).unwrap()["path"].as_str().unwrap()).is_dir());
    }

    /// The system's own recycle bin, by hand: `cargo test … -- --ignored recycle`.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn the_system_takes_a_file_into_the_recycle_bin() {
        let d = folder();
        let f = d.path().join("myomnidocs-bin-check.txt");
        fs::write(&f, "check").unwrap();
        system_remove(&f).unwrap();
        assert!(!f.exists());
    }
}
