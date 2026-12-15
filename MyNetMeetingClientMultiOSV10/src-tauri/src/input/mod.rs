//! Remote control: the mouse and keyboard of the one who shares the screen, moved by the one they let
//! control it, and the keys that turn the presenter's slides. Events come from the meeting
//! (`rc input`), checked by the page (only from the person granted, only while sharing). Pointer
//! positions are 0…1 of the shared screen (the primary one).
//! Windows: SendInput (win.rs) · macOS: Quartz events, once the user allowed it in the system settings
//! (mac.rs) · Linux: XTest on X11, the desktop's own permission window on Wayland (linux.rs).

use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::sync::Mutex;

#[cfg(any(target_os = "linux", test))]
mod linux;
#[cfg(any(target_os = "macos", test))]
mod mac;
#[cfg(windows)]
mod win;

#[cfg(target_os = "linux")]
use linux as system;
#[cfg(target_os = "macos")]
use mac as system;
#[cfg(windows)]
use win as system;

/// What the other person holds down: let go when the control ends, or Shift would stay pressed.
static HELD: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

pub fn supported() -> bool {
    cfg!(any(windows, target_os = "macos", target_os = "linux"))
}

/// What pressing and releasing in this event leaves held: the key ("KeyA") or button ("#0").
fn hold(held: &mut BTreeSet<String>, ev: &Value) {
    let (name, down) = match ev["k"].as_str().unwrap_or("") {
        "key" => (ev["code"].as_str().unwrap_or("").to_string(), ev["down"].as_bool().unwrap_or(true)),
        k @ ("down" | "up") => (format!("#{}", ev["b"].as_u64().unwrap_or(0)), k == "down"),
        _ => return,
    };
    if down {
        held.insert(name);
    } else {
        held.remove(&name);
    }
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
mod here {
    use super::*;

    /// Plays one input event: {k:"move",x,y} · {k:"down"|"up",b,x,y} · {k:"wheel",dy,dx} · {k:"key",code,down}.
    pub fn play(ev: &Value) -> Result<(), String> {
        system::play(ev)?;
        hold(&mut HELD.lock().unwrap(), ev);
        Ok(())
    }

    /// Asks the system for its permission, where it wants one; Err says why control is not possible.
    /// It can wait for the user's answer: not on the window's own thread.
    pub fn prepare() -> Result<(), String> {
        system::prepare()
    }

    /// The control ended: what is still held is let go.
    pub fn release() {
        let held = std::mem::take(&mut *HELD.lock().unwrap());
        for name in held {
            let ev = match name.strip_prefix('#') {
                Some(b) => json!({ "k": "release", "b": b.parse::<u64>().unwrap_or(0) }),
                None => json!({ "k": "key", "code": name, "down": false }),
            };
            let _ = system::play(&ev);
        }
        system::finish();
    }

    /// The next, previous, first or last slide of the program that was in front of this one.
    pub fn slide(op: &str) -> Result<(), String> {
        let code = match op {
            "next" => "ArrowRight",
            "prev" => "ArrowLeft",
            "first" => "Home",
            "last" => "End",
            _ => return Err("rc.badEvent".into()),
        };
        system::press(code)
    }
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
mod here {
    use super::*;

    pub fn play(_: &Value) -> Result<(), String> {
        Err("rc.unsupported".into())
    }
    pub fn prepare() -> Result<(), String> {
        Err("rc.unsupported".into())
    }
    pub fn release() {
        hold(&mut HELD.lock().unwrap(), &json!({}));
    }
    pub fn slide(_: &str) -> Result<(), String> {
        Err("rc.unsupported".into())
    }
}
pub use here::{play, prepare, release, slide};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_held_is_known() {
        let mut held = BTreeSet::new();
        for ev in [json!({"k":"key","code":"ShiftLeft","down":true}), json!({"k":"key","code":"KeyA","down":true}), json!({"k":"key","code":"KeyA","down":false}), json!({"k":"down","b":2}), json!({"k":"move","x":0.5,"y":0.5})] {
            hold(&mut held, &ev);
        }
        assert_eq!(held.iter().map(String::as_str).collect::<Vec<_>>(), ["#2", "ShiftLeft"]);
        hold(&mut held, &json!({"k":"up","b":2}));
        assert_eq!(held.len(), 1);
    }

    #[test]
    fn every_system_knows_the_same_keys() {
        for code in [
            "KeyA", "KeyZ", "Digit0", "Digit9", "F1", "F12", "Numpad0", "Numpad9", "Enter", "NumpadEnter", "Escape", "Space", "Tab", "Backspace", "Delete", "Home", "End", "PageUp", "PageDown", "ArrowLeft",
            "ArrowRight", "ArrowUp", "ArrowDown", "ShiftLeft", "ControlLeft", "AltLeft", "MetaLeft", "ShiftRight", "ControlRight", "AltRight", "MetaRight", "Semicolon", "Equal", "Comma", "Minus", "Period",
            "Slash", "Backquote", "BracketLeft", "Backslash", "BracketRight", "Quote", "CapsLock", "NumpadAdd", "NumpadSubtract", "NumpadMultiply", "NumpadDivide", "NumpadDecimal",
        ] {
            assert!(mac::key_of(code).is_some(), "macOS: {code}");
            assert!(linux::key_of(code).is_some(), "Linux: {code}");
            #[cfg(windows)]
            assert!(win::vk_of(code).is_some(), "Windows: {code}");
        }
        assert_eq!((mac::key_of("KeyA"), linux::key_of("KeyA")), (Some(0), Some(30)));
        assert_eq!((mac::key_of("F13x"), linux::key_of("Fn")), (None, None));
    }
}
