//! Windows solvers built as window programs (not console ones) show a window, and some end with a message box
//! that waits for OK. Such a program runs here on a desktop of its own that nobody sees: its windows never
//! reach the user's screen, and a message box it opens is read (its text goes to the job's output) and
//! closed, so the job ends by itself.
#![cfg(windows)]

use std::collections::HashSet;
use std::io::Read;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use windows::core::{BOOL, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, WAIT_OBJECT_0, WPARAM};
use windows::Win32::System::StationsAndDesktops::{CloseDesktop, CreateDesktopW, EnumDesktopWindows, DESKTOP_CONTROL_FLAGS};
use windows::Win32::System::Threading::{
    CreateProcessW, GetExitCodeProcess, TerminateProcess, WaitForSingleObject, CREATE_UNICODE_ENVIRONMENT, PROCESS_INFORMATION, STARTF_USESHOWWINDOW,
    STARTUPINFOW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, GetClassNameW, GetWindowTextW, GetWindowThreadProcessId, PostMessageW, SW_HIDE, WM_CLOSE,
};

/// Whether `exe` is a window program (PE subsystem 2) rather than a console one.
pub fn is_window_program(exe: &Path) -> bool {
    let mut head = vec![0u8; 4096];
    let Ok(mut file) = std::fs::File::open(exe) else { return false };
    let Ok(count) = file.read(&mut head) else { return false };
    head.truncate(count);
    subsystem(&head) == Some(2)
}

fn subsystem(head: &[u8]) -> Option<u16> {
    if head.get(0..2)? != b"MZ" {
        return None;
    }
    let pe = u32::from_le_bytes(head.get(0x3c..0x40)?.try_into().ok()?) as usize;
    if head.get(pe..pe + 4)? != b"PE\0\0" {
        return None;
    }
    // Signature (4) + file header (20) + the subsystem's place in the optional header (68).
    let at = pe + 4 + 20 + 68;
    Some(u16::from_le_bytes(head.get(at..at + 2)?.try_into().ok()?))
}

pub struct Ended {
    pub code: Option<i32>,
    pub timed_out: bool,
    /// The text of every message box the program showed.
    pub messages: String,
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// One argument as the C runtime reads it back.
fn quote(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '"']) {
        return arg.to_string();
    }
    let mut out = String::from("\"");
    let mut slashes = 0;
    for ch in arg.chars() {
        match ch {
            '\\' => slashes += 1,
            '"' => {
                out.push_str(&"\\".repeat(slashes * 2 + 1));
                out.push('"');
                slashes = 0;
            }
            c => {
                out.push_str(&"\\".repeat(slashes));
                out.push(c);
                slashes = 0;
            }
        }
    }
    out.push_str(&"\\".repeat(slashes * 2));
    out.push('"');
    out
}

struct Scan {
    pid: u32,
    seen: HashSet<isize>,
    messages: String,
}

fn text_of(hwnd: HWND) -> String {
    let mut buf = [0u16; 2048];
    let n = unsafe { GetWindowTextW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

fn class_of(hwnd: HWND) -> String {
    let mut buf = [0u16; 128];
    let n = unsafe { GetClassNameW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

unsafe extern "system" fn child_text(hwnd: HWND, data: LPARAM) -> BOOL {
    let out = &mut *(data.0 as *mut String);
    if class_of(hwnd) == "Static" {
        let text = text_of(hwnd);
        if !text.trim().is_empty() {
            out.push_str(text.trim());
            out.push('\n');
        }
    }
    BOOL(1)
}

unsafe extern "system" fn each_window(hwnd: HWND, data: LPARAM) -> BOOL {
    let scan = &mut *(data.0 as *mut Scan);
    let mut pid = 0u32;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == scan.pid && class_of(hwnd) == "#32770" {
        if scan.seen.insert(hwnd.0 as isize) {
            let mut text = String::new();
            let _ = EnumChildWindows(Some(hwnd), Some(child_text), LPARAM(&mut text as *mut String as isize));
            scan.messages.push_str(&format!("[{}] {}", text_of(hwnd), text));
        }
        // Closing a message box is its OK (or Cancel); asked again until it goes, in case it was still being set up.
        let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
    }
    BOOL(1)
}

/// Runs `exe args` in `dir` on a desktop of its own, answering its message boxes, for at most `limit`.
pub fn run(exe: &Path, args: &[String], dir: &Path, env: Option<(&str, PathBuf)>, limit: Duration) -> Result<Ended, String> {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let name = format!("MyOpenCAD-solver-{}-{}", std::process::id(), NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let name_w = wide(&name);
    // GENERIC_ALL: create windows on it, list them, read them.
    let desk = unsafe { CreateDesktopW(PCWSTR(name_w.as_ptr()), PCWSTR::null(), None, DESKTOP_CONTROL_FLAGS(0), 0x1000_0000, None) }
        .map_err(|e| format!("solver.start: desktop: {e}"))?;
    let result = (|| {
        let mut line = quote(&exe.to_string_lossy());
        for a in args {
            line.push(' ');
            line.push_str(&quote(a));
        }
        let mut line_w = wide(&line);
        let mut desk_w = wide(&name);
        let dir_w: Vec<u16> = dir.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let block: Option<Vec<u16>> = env.map(|(key, value)| {
            let mut vars: Vec<(String, String)> = std::env::vars().filter(|(k, _)| !k.eq_ignore_ascii_case(key)).collect();
            vars.push((key.to_string(), value.to_string_lossy().into_owned()));
            vars.sort_by(|a, b| a.0.to_uppercase().cmp(&b.0.to_uppercase()));
            let mut b: Vec<u16> = Vec::new();
            for (k, v) in vars {
                b.extend(format!("{k}={v}").encode_utf16());
                b.push(0);
            }
            b.push(0);
            b
        });
        let startup = STARTUPINFOW {
            cb: std::mem::size_of::<STARTUPINFOW>() as u32,
            lpDesktop: PWSTR(desk_w.as_mut_ptr()),
            dwFlags: STARTF_USESHOWWINDOW,
            wShowWindow: SW_HIDE.0 as u16,
            ..Default::default()
        };
        let mut info = PROCESS_INFORMATION::default();
        unsafe {
            CreateProcessW(
                PCWSTR::null(),
                Some(PWSTR(line_w.as_mut_ptr())),
                None,
                None,
                false,
                CREATE_UNICODE_ENVIRONMENT,
                block.as_ref().map(|b| b.as_ptr() as *const std::ffi::c_void),
                PCWSTR(dir_w.as_ptr()),
                &startup,
                &mut info,
            )
        }
        .map_err(|e| format!("solver.start: {}: {e}", exe.display()))?;
        let mut scan = Scan { pid: info.dwProcessId, seen: HashSet::new(), messages: String::new() };
        let started = Instant::now();
        let mut timed_out = false;
        loop {
            if unsafe { WaitForSingleObject(info.hProcess, 50) } == WAIT_OBJECT_0 {
                break;
            }
            unsafe {
                let _ = EnumDesktopWindows(Some(desk), Some(each_window), LPARAM(&mut scan as *mut Scan as isize));
            }
            if started.elapsed() > limit {
                timed_out = true;
                unsafe {
                    let _ = TerminateProcess(info.hProcess, 1);
                    WaitForSingleObject(info.hProcess, 5000);
                }
                break;
            }
        }
        let mut code = 0u32;
        let got = unsafe { GetExitCodeProcess(info.hProcess, &mut code) }.is_ok();
        unsafe {
            let _ = CloseHandle(info.hThread);
            let _ = CloseHandle(info.hProcess);
        }
        Ok(Ended { code: got.then_some(code as i32), timed_out, messages: scan.messages })
    })();
    unsafe {
        let _ = CloseDesktop(desk);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arguments_are_quoted_for_the_c_runtime() {
        assert_eq!(quote("-c"), "-c");
        assert_eq!(quote("a b"), "\"a b\"");
        assert_eq!(quote(""), "\"\"");
        assert_eq!(quote("a\"b"), "\"a\\\"b\"");
        assert_eq!(quote("C:\\x y\\"), "\"C:\\x y\\\\\"");
    }

    #[test]
    fn console_and_window_programs_are_told_apart() {
        // This test program is a console one; the system's notepad is a window one.
        assert!(!is_window_program(&std::env::current_exe().unwrap()));
        let notepad = PathBuf::from(std::env::var("SystemRoot").unwrap_or("C:\\Windows".into())).join("System32").join("notepad.exe");
        if notepad.is_file() {
            assert!(is_window_program(&notepad));
        }
        assert_eq!(subsystem(b"not a program"), None);
    }

    /// A window program that shows a message box ends by itself and its text is kept.
    #[test]
    fn a_message_box_is_answered() {
        let dir = std::env::temp_dir().join(format!("myopencad-gui-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        // The script host is a window program whose MsgBox is a system message box.
        let host = PathBuf::from(std::env::var("SystemRoot").unwrap_or("C:\\Windows".into())).join("System32").join("wscript.exe");
        if !host.is_file() {
            return;
        }
        std::fs::write(dir.join("box.vbs"), "MsgBox \"solver done\"\r\n").unwrap();
        let ended = run(&host, &["//nologo".to_string(), "box.vbs".to_string()], &dir, None, Duration::from_secs(30)).unwrap();
        assert!(!ended.timed_out, "{}", ended.messages);
        assert!(ended.messages.contains("solver done"), "{}", ended.messages);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
