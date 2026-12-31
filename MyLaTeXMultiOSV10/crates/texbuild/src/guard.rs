//! Keeps the built-in engine from writing anywhere but its own folders. TeX documents can open files for writing,
//! and the engine writes them wherever the document says; a document from a stranger must not reach the user's files.
//!
//! * Windows: the engine runs at the low integrity level (a labelled copy of it), and only its folders are labelled so
//!   that such a process may write there.
//! * Linux: Landlock, set on the process before the engine starts. Reading can be closed too (`closed`).
//! * macOS: `sandbox-exec`.
use crate::{quiet, R};
use std::path::{Path, PathBuf};
use std::process::Command;

pub struct Guard {
    /// The engine to start.
    exe: PathBuf,
    /// Whether writing elsewhere is stopped.
    pub on: bool,
    #[allow(dead_code)] writes: Vec<PathBuf>,
    #[allow(dead_code)] reads: Option<Vec<PathBuf>>,
}
/// `home`: a folder for the copy of the engine; `writes`: where it may write; `reads`: nothing else of the user's may be
/// read (Linux), None = everything may.
pub fn guard(exe: &Path, home: &Path, writes: &[&Path], reads: Option<Vec<PathBuf>>) -> Guard {
    for w in writes { let _ = std::fs::create_dir_all(w); }
    let writes: Vec<PathBuf> = writes.iter().map(|w| w.to_path_buf()).collect();
    match prepare(exe, home, &writes) { Ok(exe) => Guard { exe, on: true, writes, reads }, Err(_) => Guard { exe: exe.into(), on: false, writes, reads } }
}

#[cfg(windows)]
fn label(path: &Path, how: &str, deep: bool) -> R<()> {
    let tool = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("System32\\icacls.exe");
    let run = |args: &[&str]| -> R<bool> { let mut c = quiet(&tool); c.arg(path).args(args).arg("/Q"); if deep { c.arg("/T"); } Ok(c.output().map_err(crate::say)?.status.success()) };
    if run(&["/setintegritylevel", how])? { return Ok(()) }
    // On a drive where everybody may change files, the owner of one may still not label it: the owner gets that right.
    let all = if path.is_dir() { "*S-1-3-4:(OI)(CI)F" } else { "*S-1-3-4:F" };
    if run(&["/grant", all])? && run(&["/setintegritylevel", how])? { return Ok(()) }
    Err("the folder cannot be labelled".into())
}
#[cfg(windows)]
fn prepare(exe: &Path, home: &Path, writes: &[PathBuf]) -> R<PathBuf> {
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let m = std::fs::metadata(exe).map_err(crate::say)?;
    let when = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
    // A copy: the installed file belongs to the program and stays as it is.
    let dir = home.join("engine").join(format!("{:x}-{:x}", m.len(), when)); let to = dir.join("tectonic.exe");
    if !dir.join("ready").is_file() {
        std::fs::create_dir_all(&dir).map_err(crate::say)?;
        std::fs::copy(exe, &to).map_err(crate::say)?;
        label(&to, "L", false)?;
        std::fs::write(dir.join("ready"), "").map_err(crate::say)?;
    }
    for w in writes { let mark = w.join(".engine-may-write"); if !mark.is_file() { label(w, "(OI)(CI)L", false)?; std::fs::write(mark, "").map_err(crate::say)?; } }
    Ok(to)
}
#[cfg(target_os = "linux")]
fn prepare(exe: &Path, _: &Path, _: &[PathBuf]) -> R<PathBuf> {
    use landlock::{Access, AccessFs, CompatLevel, Compatible, Ruleset, RulesetAttr, ABI};
    // Asked with nothing missing allowed: is it there at all?
    Ruleset::default().set_compatibility(CompatLevel::HardRequirement).handle_access(AccessFs::from_all(ABI::V1)).and_then(|r| r.create()).map_err(crate::say)?;
    Ok(exe.into())
}
#[cfg(target_os = "macos")]
fn prepare(exe: &Path, _: &Path, _: &[PathBuf]) -> R<PathBuf> { if Path::new("/usr/bin/sandbox-exec").is_file() { Ok(exe.into()) } else { Err("no sandbox-exec".into()) } }
#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn prepare(_: &Path, _: &Path, _: &[PathBuf]) -> R<PathBuf> { Err("no guard on this system".into()) }

impl Guard {
    pub fn command(&self) -> Command {
        #[cfg(target_os = "macos")]
        if self.on {
            let real = |p: &PathBuf| std::fs::canonicalize(p).unwrap_or_else(|_| p.clone()).display().to_string().replace('\\', "\\\\").replace('"', "\\\"");
            let may: String = self.writes.iter().map(|w| format!("(subpath \"{}\")", real(w))).collect();
            let mut c = Command::new("/usr/bin/sandbox-exec");
            c.arg("-p").arg(format!("(version 1)(allow default)(deny file-write*)(allow file-write* {may}(literal \"/dev/null\")(literal \"/dev/dtracehelper\"))")).arg(&self.exe);
            return c;
        }
        #[allow(unused_mut)]
        let mut c = quiet(&self.exe);
        #[cfg(target_os = "linux")]
        if self.on {
            use std::os::unix::process::CommandExt;
            let (writes, reads, exe) = (self.writes.clone(), self.reads.clone(), self.exe.clone());
            // SAFETY: the closure only opens folders and sets the rules of the new process.
            unsafe { c.pre_exec(move || rules(&writes, reads.as_deref(), &exe).map_err(|e| std::io::Error::other(e.to_string()))); }
        }
        c
    }
}
#[cfg(target_os = "linux")]
fn rules(writes: &[PathBuf], reads: Option<&[PathBuf]>, exe: &Path) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    use landlock::{Access, AccessFs, PathBeneath, PathFd, Ruleset, RulesetAttr, RulesetCreatedAttr, ABI};
    let (all, read) = (AccessFs::from_all(ABI::V3), AccessFs::from_read(ABI::V3));
    let mut r = Ruleset::default().handle_access(all)?.create()?;
    for w in writes { r = r.add_rule(PathBeneath::new(PathFd::new(w)?, all))?; }
    r = r.add_rule(PathBeneath::new(PathFd::new("/dev/null")?, AccessFs::ReadFile | AccessFs::WriteFile))?;
    match reads {
        None => r = r.add_rule(PathBeneath::new(PathFd::new("/")?, read))?,
        Some(list) => for p in list.iter().map(PathBuf::as_path).chain([exe]).chain(["/usr", "/lib", "/lib64", "/bin", "/etc/ssl", "/etc/pki", "/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf", "/etc/fonts", "/etc/ld.so.cache", "/run/systemd/resolve", "/dev/urandom"].map(Path::new)) {
            // (Rules for a file may not speak of folders.)
            if let Ok(fd) = PathFd::new(p) { let a = if p.is_dir() { read } else { AccessFs::ReadFile | AccessFs::Execute }; r = r.add_rule(PathBeneath::new(fd, a))?; }
        },
    }
    r.restrict_self()?;
    Ok(())
}
