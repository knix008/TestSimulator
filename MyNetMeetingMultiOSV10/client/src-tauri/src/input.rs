//! Remote control: the mouse and keyboard of the one who shares the screen, moved by the one they let
//! control it. Events come from the meeting (`rc input`), checked by the page (only from the person
//! granted, only while sharing). Pointer positions are 0…1 of the shared screen (the primary one).
//! Windows: SendInput. Other systems: not supported (the page says so).

use serde_json::Value;

pub fn supported() -> bool {
    cfg!(windows)
}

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

/// Plays one input event: {k:"move",x,y} · {k:"down"|"up",b,x,y} · {k:"wheel",dy,dx} · {k:"key",code,down}.
pub fn play(ev: &Value) -> Result<(), String> {
    #[cfg(windows)]
    {
        windows_input::play(ev)
    }
    #[cfg(not(windows))]
    {
        let _ = ev;
        Err("rc.unsupported".into())
    }
}

#[cfg(windows)]
mod windows_input {
    use serde_json::Value;
    use windows::Win32::UI::Input::KeyboardAndMouse::*;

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
            "down" | "up" => {
                let down = ev["k"] == "down";
                let flag = match ev.get("b").and_then(|v| v.as_u64()).unwrap_or(0) {
                    1 => if down { MOUSEEVENTF_MIDDLEDOWN } else { MOUSEEVENTF_MIDDLEUP },
                    2 => if down { MOUSEEVENTF_RIGHTDOWN } else { MOUSEEVENTF_RIGHTUP },
                    _ => if down { MOUSEEVENTF_LEFTDOWN } else { MOUSEEVENTF_LEFTUP },
                };
                send(&[at, mouse(flag, 0, 0, 0)])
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
                let vk = super::vk_of(code).ok_or("rc.unknownKey")?;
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
}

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
