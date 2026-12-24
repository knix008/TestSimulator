//! Recording what this computer sends and receives, for a set time, to look for clear-text passwords
//! and dangerous traffic in it. The recording itself is done by a tool of the system (pktmon on Windows,
//! tcpdump elsewhere), which needs administrator rights: the system asks for them. This program starts
//! itself once more with those rights for the recording alone (`HELPER`), and reads the file without them.
//!
//! Only this computer's own traffic: the network card is not told to take in that of others.
use crate::engine::Engine;
use crate::error::{err, Result};
use crate::model::Target;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const HELPER: &str = "--record-traffic";
const FILE: &str = "traffic.pcapng";
/// What the helper and the program tell each other, as files in the recording's folder.
const BEGAN: &str = "began";
const END: &str = "end";
const WRONG: &str = "wrong.txt";

/// What a recording is doing now; None in the engine: there is none.
#[derive(Clone)]
pub struct State { pub step: &'static str, pub until: i64, pub scan: i64, pub error: String, dir: PathBuf }

fn quiet(program: &Path) -> Command {
    let mut c = Command::new(program);
    c.stdin(Stdio::null());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    c
}
/// The system's own tool, by its full path: this runs with administrator rights.
fn tool() -> Option<PathBuf> {
    let places: Vec<PathBuf> = if cfg!(windows) { vec![PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("System32\\pktmon.exe")] } else { ["/usr/sbin/tcpdump", "/usr/bin/tcpdump", "/sbin/tcpdump"].iter().map(PathBuf::from).collect() };
    places.into_iter().find(|p| p.is_file())
}
fn go(c: &mut Command) -> std::result::Result<(), String> {
    let o = c.stdout(Stdio::piped()).stderr(Stdio::piped()).output().map_err(|e| e.to_string())?;
    if o.status.success() { return Ok(()) }
    Err(crate::util::clip(format!("{} {}", String::from_utf8_lossy(&o.stdout).trim(), String::from_utf8_lossy(&o.stderr).trim()).trim(), 300))
}
/// Waits for the end of the time, or for the word to stop.
fn wait(dir: &Path, seconds: u64) {
    let end = Instant::now() + Duration::from_secs(seconds);
    while Instant::now() < end && !dir.join(END).exists() { std::thread::sleep(Duration::from_millis(200)) }
}
fn record(tool: &Path, dir: &Path, seconds: u64) -> std::result::Result<(), String> {
    let out = dir.join(FILE);
    let began = || std::fs::write(dir.join(BEGAN), b"").map_err(|e| e.to_string());
    if cfg!(windows) {
        let raw = dir.join("traffic.etl");
        // When somebody else records already this fails, and theirs goes on.
        go(quiet(tool).args(["start", "--capture", "--comp", "nics", "--pkt-size", "0", "--file-size", "400", "--file-name"]).arg(&raw))?;
        let ok = began();
        if ok.is_ok() { wait(dir, seconds) }
        go(quiet(tool).arg("stop"))?;
        ok?;
        go(quiet(tool).arg("etl2pcap").arg(&raw).arg("--out").arg(&out))?;
        let _ = std::fs::remove_file(raw);
    } else {
        // -p: only what is meant for this computer. -U: every packet is in the file at once.
        let mut c = quiet(tool);
        c.args(["-p", "-n", "-U", "-s", "0", "-C", "400", "-W", "1"]);
        if cfg!(target_os = "linux") { c.args(["-i", "any"]); }
        let mut child = c.arg("-w").arg(&out).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        std::thread::sleep(Duration::from_millis(600));
        if let Ok(Some(s)) = child.try_wait() { return Err(format!("tcpdump: {s}")) }
        let ok = began();
        if ok.is_ok() { wait(dir, seconds) }
        let _ = child.kill();
        let _ = child.wait();
        ok?;
        // Some versions number their files.
        if !out.is_file() { let _ = std::fs::rename(dir.join(format!("{FILE}0")), &out); }
        // Made by the administrator: the user has to be able to read it.
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; let _ = std::fs::set_permissions(&out, std::fs::Permissions::from_mode(0o644)); }
    }
    Ok(())
}
/// Every program of ours calls this first: with the helper's arguments it records, and that is all it does.
pub fn helper(args: &[String]) -> Option<i32> {
    if args.first().map(String::as_str) != Some(HELPER) { return None }
    let (Some(dir), Some(seconds)) = (args.get(1).map(PathBuf::from), args.get(2).and_then(|s| s.parse::<u64>().ok())) else { return Some(2) };
    // Only into a folder that the program made for it.
    if !dir.is_absolute() || !dir.join("recording").is_file() || !(1..=900).contains(&seconds) { return Some(2) }
    let done = match tool() { Some(t) => record(&t, &dir, seconds), None => Err("no tool".into()) };
    match done {
        Ok(()) => Some(0),
        Err(e) => { let _ = std::fs::write(dir.join(WRONG), e); Some(1) }
    }
}

/// Runs this program with administrator rights and waits for it; the system asks the user.
#[cfg(windows)]
fn elevated(args: &[String]) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_CANCELLED};
    use windows_sys::Win32::System::Threading::{WaitForSingleObject, INFINITE};
    use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
    let wide = |s: &std::ffi::OsStr| s.encode_wide().chain([0]).collect::<Vec<u16>>();
    let me = wide(std::env::current_exe()?.as_os_str());
    // A path cannot hold a quotation mark; one that ends in a backslash would swallow the closing one.
    let line = wide(args.iter().map(|a| format!("\"{}\"", a.trim_end_matches('\\'))).collect::<Vec<_>>().join(" ").as_ref());
    let verb = wide("runas".as_ref());
    let mut i: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    i.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    i.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
    i.lpVerb = verb.as_ptr();
    i.lpFile = me.as_ptr();
    i.lpParameters = line.as_ptr();
    // The strings live until the call is over; the handle is closed once.
    unsafe {
        if ShellExecuteExW(&mut i) == 0 { return if GetLastError() == ERROR_CANCELLED { err("record-refused", "") } else { err("record-rights", GetLastError()) } }
        if i.hProcess.is_null() { return err("record-rights", "") }
        WaitForSingleObject(i.hProcess, INFINITE);
        CloseHandle(i.hProcess);
    }
    Ok(())
}
#[cfg(not(windows))]
fn elevated(args: &[String]) -> Result<()> {
    let me = std::env::current_exe()?;
    let root = crate::util::run("id", &["-u"], 5).is_some_and(|t| t.trim() == "0");
    let mut c = if root { Command::new(&me) } else if cfg!(target_os = "macos") {
        // For the shell inside, and once more for the script around it.
        let line = std::iter::once(me.to_string_lossy().into_owned()).chain(args.iter().cloned()).map(|a| format!("'{}'", a.replace('\'', "'\\''"))).collect::<Vec<_>>().join(" ");
        let mut c = Command::new("/usr/bin/osascript");
        c.arg("-e").arg(format!("do shell script \"{}\" with administrator privileges", line.replace('\\', "\\\\").replace('"', "\\\"")));
        c
    } else { let mut c = Command::new("pkexec"); c.arg(&me); c };
    if root || !cfg!(target_os = "macos") { c.args(args); }
    let s = c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map_err(|e| crate::error::Error::new("record-rights", e))?;
    // 0: done, 1: the helper says what went wrong; else the rights were not given.
    let refused = !root && if cfg!(target_os = "macos") { !s.success() } else { matches!(s.code(), Some(126 | 127) | None) };
    if refused { err("record-refused", "") } else { Ok(()) }
}

pub fn state(e: &Engine) -> Value {
    let on = tool().is_some();
    match &*e.record.lock().unwrap_or_else(|p| p.into_inner()) {
        Some(s) => json!({ "possible": on, "step": s.step, "until": s.until, "scanId": s.scan, "error": s.error }),
        None => json!({ "possible": on, "step": "" }),
    }
}
fn set(e: &Engine, change: impl FnOnce(&mut State)) {
    if let Some(s) = e.record.lock().unwrap_or_else(|p| p.into_inner()).as_mut() { change(s) }
}

/// Starts a recording; what it held is checked when it has ended.
pub fn start(e: &Arc<Engine>, a: &Value) -> Result<Value> {
    if tool().is_none() { return err("record-none", if cfg!(windows) { "pktmon" } else { "tcpdump" }) }
    begin(e, a, elevated)
}
fn begin(e: &Arc<Engine>, a: &Value, run: impl FnOnce(&[String]) -> Result<()> + Send + 'static) -> Result<Value> {
    let seconds = a["seconds"].as_u64().unwrap_or(60).clamp(5, 900);
    let iocs = a["iocs"].as_str().unwrap_or("").trim().to_string();
    if !iocs.is_empty() && !Path::new(&iocs).is_file() { return err("no-file", iocs) }
    let dir = std::path::absolute(&e.dir)?.join("recordings").join(chrono::Local::now().format("%Y%m%d-%H%M%S").to_string());
    {
        let mut now = e.record.lock().unwrap_or_else(|p| p.into_inner());
        if now.as_ref().is_some_and(|s| ["asking", "recording", "reading"].contains(&s.step)) { return err("record-busy", "") }
        std::fs::create_dir_all(&dir)?;
        std::fs::write(dir.join("recording"), b"")?;
        *now = Some(State { step: "asking", until: 0, scan: 0, error: String::new(), dir: dir.clone() });
    }
    let (name, keep) = (a["name"].as_str().unwrap_or("").to_string(), a["keep"] == true);
    let (watcher, folder) = (Arc::downgrade(e), dir.clone());
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(200));
        let Some(e) = watcher.upgrade() else { return };
        if folder.join(BEGAN).exists() { set(&e, |s| if s.step == "asking" { s.step = "recording"; s.until = crate::util::now() + seconds as i64 * 1000 }); return }
        if e.record.lock().unwrap_or_else(|p| p.into_inner()).as_ref().is_none_or(|s| s.step != "asking") { return }
    });
    let e = e.clone();
    std::thread::spawn(move || {
        let args = [HELPER.to_string(), dir.to_string_lossy().into_owned(), seconds.to_string()];
        let done = run(&args).and_then(|()| match std::fs::read_to_string(dir.join(WRONG)) { Ok(t) => err("record-failed", t), Err(_) if dir.join(FILE).is_file() => Ok(()), Err(_) => err("record-failed", "") });
        // Thrown away on the user's word.
        let thrown = e.record.lock().unwrap_or_else(|p| p.into_inner()).as_ref().is_none_or(|s| s.step == "thrown");
        let result = if thrown { Ok(0) } else { done.and_then(|()| { set(&e, |s| s.step = "reading"); read(&e, &dir, &name, iocs) }) };
        if thrown || !keep || result.is_err() { let _ = std::fs::remove_dir_all(&dir); } else { for f in [BEGAN, END, "recording"] { let _ = std::fs::remove_file(dir.join(f)); } }
        set(&e, |s| match result { _ if thrown => s.step = "", Ok(scan) => { s.step = "done"; s.scan = scan } Err(x) => { s.step = "failed"; s.error = x.to_string() } });
    });
    Ok(json!(true))
}
/// Checks the recording. All recordings of a project are results of one target.
fn read(e: &Arc<Engine>, dir: &Path, name: &str, iocs: String) -> Result<i64> {
    let all = dir.parent().unwrap_or(dir).to_string_lossy().into_owned();
    let options = json!({ "recordings": true, "libraries": false, "secrets": false, "code": false, "history": false, "personal": false, "capture": true, "iocs": iocs });
    let t = {
        let s = e.store();
        match s.targets()?.into_iter().find(|t| t.flag("recordings", false) && t.address == all) {
            Some(mut t) => { t.options["iocs"] = json!(iocs); s.save_target(&t)?; t }
            None => { let t = Target { name: if name.is_empty() { "Traffic".into() } else { name.into() }, kind: "source".into(), address: all, authorized: true, options, ..Default::default() }; Target { id: s.save_target(&t)?, ..t } }
        }
    };
    e.bus.send(json!({ "type": "changed", "what": "targets" }));
    crate::scan::run_now(e, Target { address: dir.to_string_lossy().into_owned(), ..t })
}
/// Ends a recording early: `throw` away what it has, or check it.
pub fn end(e: &Engine, throw: bool) -> Result<()> {
    let mut now = e.record.lock().unwrap_or_else(|p| p.into_inner());
    let Some(s) = now.as_mut() else { return Ok(()) };
    if !["asking", "recording"].contains(&s.step) { if s.step != "reading" { *now = None } return Ok(()) }
    if throw { s.step = "thrown" }
    std::fs::write(s.dir.join(END), b"")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn until(e: &Engine, step: &str) -> Value {
        for _ in 0..200 { let s = state(e); if s["step"] == step { return s } std::thread::sleep(Duration::from_millis(50)) }
        panic!("never {step}: {}", state(e))
    }
    /// In the place of the helper: the example's recording appears, without any rights.
    fn stand_in(args: &[String]) -> Result<()> {
        let dir = PathBuf::from(&args[1]);
        assert!(args[0] == HELPER && dir.join("recording").is_file());
        std::fs::write(dir.join(BEGAN), b"")?;
        wait(&dir, args[2].parse().unwrap());
        let from = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../samples/traffic");
        let file = std::fs::read_dir(from)?.flatten().map(|f| f.path()).find(|f| crate::scan::capture::is_capture(&f.to_string_lossy())).unwrap();
        std::fs::copy(file, dir.join(FILE))?;
        Ok(())
    }

    #[test]
    fn a_recording_is_checked_and_thrown_away() {
        let dir = tempfile::tempdir().unwrap();
        let e = Engine::open(dir.path(), false, false).unwrap();
        let kept = || std::fs::read_dir(dir.path().join("recordings")).unwrap().count();
        begin(&e, &json!({ "seconds": 60, "name": "Mine" }), stand_in).unwrap();
        assert!(until(&e, "recording")["until"].as_i64().unwrap() > crate::util::now());
        assert_eq!(begin(&e, &json!({}), stand_in).unwrap_err().code, "record-busy");
        end(&e, false).unwrap();
        let id = until(&e, "done")["scanId"].as_i64().unwrap();
        assert!(e.store().findings(id).unwrap().iter().any(|f| f.rule == "traffic.password"));
        assert_eq!((kept(), e.store().targets().unwrap().len()), (0, 1));
        // The next one is a result of the same target; kept when the user wants the file.
        std::thread::sleep(Duration::from_millis(1100));
        begin(&e, &json!({ "keep": true }), stand_in).unwrap();
        until(&e, "recording");
        end(&e, false).unwrap();
        until(&e, "done");
        assert_eq!((kept(), e.store().targets().unwrap().len()), (1, 1));
        // Stopped by the user: nothing stays, nothing is checked.
        std::thread::sleep(Duration::from_millis(1100));
        begin(&e, &json!({}), stand_in).unwrap();
        until(&e, "recording");
        end(&e, true).unwrap();
        until(&e, "");
        assert_eq!((kept(), e.store().scans().unwrap().len()), (1, 2));
    }
    #[test]
    fn without_rights_there_is_no_recording() {
        let dir = tempfile::tempdir().unwrap();
        let e = Engine::open(dir.path(), false, false).unwrap();
        begin(&e, &json!({}), |_| err("record-refused", "")).unwrap();
        assert!(until(&e, "failed")["error"].as_str().unwrap().starts_with("record-refused"));
        assert!(e.store().targets().unwrap().is_empty());
    }
    #[test]
    fn the_helper_does_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let s = |l: &[&str]| l.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(helper(&s(&["host"])), None);
        assert_eq!(helper(&s(&[HELPER])), Some(2));
        // A folder the program did not make, a relative one, a time out of all measure.
        assert_eq!(helper(&s(&[HELPER, &dir.path().to_string_lossy(), "10"])), Some(2));
        std::fs::write(dir.path().join("recording"), b"").unwrap();
        assert_eq!(helper(&s(&[HELPER, &dir.path().to_string_lossy(), "100000"])), Some(2));
        assert_eq!(helper(&s(&[HELPER, "here", "10"])), Some(2));
    }
}
