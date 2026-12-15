//! Remote control on Windows: SendInput.

use serde_json::{Value, json};
use windows::Win32::Foundation::{HWND, LPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::BOOL;

/// The Windows virtual-key code of a DOM `KeyboardEvent.code`.
pub fn vk_of(code: &str) -> Option<u16> {
    if let Some(c) = code.strip_prefix("Key") {
        let ch = c.chars().next()?;
        return ch.is_ascii_uppercase().then_some(ch as u16);
    }
    if let Some(d) = code.strip_prefix("Digit") {
        let ch = d.chars().next()?;
        return ch.is_ascii_digit().then_some(ch as u16);
    }
    if let Some(n) = code.strip_prefix('F').and_then(|n| n.parse::<u16>().ok()) {
        return (1..=24).contains(&n).then_some(0x70 + n - 1);
    }
    if let Some(d) = code.strip_prefix("Numpad").and_then(|n| n.parse::<u16>().ok()) {
        return (d <= 9).then_some(0x60 + d);
    }
    Some(match code {
        "Backspace" => 0x08,
        "Tab" => 0x09,
        "Enter" | "NumpadEnter" => 0x0D,
        "ShiftLeft" => 0xA0,
        "ShiftRight" => 0xA1,
        "ControlLeft" => 0xA2,
        "ControlRight" => 0xA3,
        "AltLeft" => 0xA4,
        "AltRight" => 0xA5,
        "Pause" => 0x13,
        "CapsLock" => 0x14,
        "Escape" => 0x1B,
        "Space" => 0x20,
        "PageUp" => 0x21,
        "PageDown" => 0x22,
        "End" => 0x23,
        "Home" => 0x24,
        "ArrowLeft" => 0x25,
        "ArrowUp" => 0x26,
        "ArrowRight" => 0x27,
        "ArrowDown" => 0x28,
        "PrintScreen" => 0x2C,
        "Insert" => 0x2D,
        "Delete" => 0x2E,
        "MetaLeft" => 0x5B,
        "MetaRight" => 0x5C,
        "ContextMenu" => 0x5D,
        "NumpadMultiply" => 0x6A,
        "NumpadAdd" => 0x6B,
        "NumpadSubtract" => 0x6D,
        "NumpadDecimal" => 0x6E,
        "NumpadDivide" => 0x6F,
        "NumLock" => 0x90,
        "ScrollLock" => 0x91,
        "Semicolon" => 0xBA,
        "Equal" => 0xBB,
        "Comma" => 0xBC,
        "Minus" => 0xBD,
        "Period" => 0xBE,
        "Slash" => 0xBF,
        "Backquote" => 0xC0,
        "BracketLeft" => 0xDB,
        "Backslash" => 0xDC,
        "BracketRight" => 0xDD,
        "Quote" => 0xDE,
        "Lang1" => 0x15,
        "Lang2" => 0x19,
        _ => return None,
    })
}

fn mouse(flags: MOUSE_EVENT_FLAGS, x: i32, y: i32, data: i32) -> INPUT {
    INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: x, dy: y, mouseData: data as u32, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
}

fn send(inputs: &[INPUT]) -> Result<(), String> {
    // SAFETY: plain Win32 input on well-formed INPUT records.
    let sent = unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
    if sent as usize == inputs.len() {
        Ok(())
    } else {
        Err("rc.blocked".into())
    }
}

pub fn play(ev: &Value) -> Result<(), String> {
    let f = |k: &str| ev.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
    let abs = |v: f64| (v.clamp(0.0, 1.0) * 65535.0).round() as i32;
    let (x, y) = (abs(f("x")), abs(f("y")));
    let at = mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE, x, y, 0);
    match ev.get("k").and_then(|v| v.as_str()).unwrap_or("") {
        "move" => send(&[at]),
        "down" | "up" | "release" => {
            let down = ev["k"] == "down";
            let flag = match ev.get("b").and_then(|v| v.as_u64()).unwrap_or(0) {
                1 => if down { MOUSEEVENTF_MIDDLEDOWN } else { MOUSEEVENTF_MIDDLEUP },
                2 => if down { MOUSEEVENTF_RIGHTDOWN } else { MOUSEEVENTF_RIGHTUP },
                _ => if down { MOUSEEVENTF_LEFTDOWN } else { MOUSEEVENTF_LEFTUP },
            };
            let click = mouse(flag, 0, 0, 0);
            if ev["k"] == "release" { send(&[click]) } else { send(&[at, click]) }
        }
        "wheel" => {
            let dy = -(f("dy").clamp(-2000.0, 2000.0) as i32);
            let dx = f("dx").clamp(-2000.0, 2000.0) as i32;
            let mut list = Vec::new();
            if dy != 0 {
                list.push(mouse(MOUSEEVENTF_WHEEL, 0, 0, dy));
            }
            if dx != 0 {
                list.push(mouse(MOUSEEVENTF_HWHEEL, 0, 0, dx));
            }
            send(&list)
        }
        "key" => {
            let code = ev.get("code").and_then(|v| v.as_str()).unwrap_or("");
            let vk = vk_of(code).ok_or("rc.unknownKey")?;
            let down = ev.get("down").and_then(|v| v.as_bool()).unwrap_or(true);
            let extended = matches!(vk, 0x21..=0x28 | 0x2D | 0x2E | 0xA3 | 0xA5 | 0x5B | 0x5C | 0x6F) || code == "NumpadEnter";
            let mut flags = if down { KEYBD_EVENT_FLAGS(0) } else { KEYEVENTF_KEYUP };
            if extended {
                flags |= KEYEVENTF_EXTENDEDKEY;
            }
            let input = INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } };
            send(&[input])
        }
        _ => Err("rc.badEvent".into()),
    }
}

unsafe extern "system" fn look(w: HWND, found: LPARAM) -> BOOL {
    // SAFETY: called by EnumWindows with live handles; `found` points to the caller's HWND.
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(w, Some(&mut pid));
        let tool = GetWindowLongW(w, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0;
        if pid == std::process::id() || tool || !IsWindowVisible(w).as_bool() || IsIconic(w).as_bool() || GetWindowTextLengthW(w) == 0 {
            return true.into();
        }
        *(found.0 as *mut HWND) = w;
        false.into()
    }
}

/// When our own window is in front, the one behind it comes to the front.
fn bring_other() -> Result<(), String> {
    // SAFETY: plain Win32 calls; EnumWindows goes from the front to the back and ends at the first match.
    unsafe {
        let front = GetForegroundWindow();
        let mut pid = 0;
        GetWindowThreadProcessId(front, Some(&mut pid));
        if !front.is_invalid() && pid != std::process::id() {
            return Ok(());
        }
        let mut found = HWND::default();
        let _ = EnumWindows(Some(look), LPARAM(&mut found as *mut HWND as isize));
        if found.is_invalid() {
            return Err("slides.noWindow".into());
        }
        let _ = SetForegroundWindow(found);
    }
    std::thread::sleep(std::time::Duration::from_millis(60));
    Ok(())
}

/// Presses a key (a DOM code) in the program behind this one.
pub fn press(code: &str) -> Result<(), String> {
    bring_other()?;
    play(&json!({ "k": "key", "code": code, "down": true }))?;
    play(&json!({ "k": "key", "code": code, "down": false }))
}

/// SendInput needs no permission.
pub fn prepare() -> Result<(), String> {
    Ok(())
}

pub fn finish() {}

#[cfg(test)]
mod tests {
    #[test]
    fn key_codes() {
        assert_eq!(super::vk_of("KeyA"), Some(0x41));
        assert_eq!(super::vk_of("Digit7"), Some(0x37));
        assert_eq!(super::vk_of("F12"), Some(0x7B));
        assert_eq!(super::vk_of("Numpad3"), Some(0x63));
        assert_eq!(super::vk_of("ArrowLeft"), Some(0x25));
        assert_eq!(super::vk_of("Fn"), None);
        assert_eq!(super::vk_of("Keya"), None);
    }
}
