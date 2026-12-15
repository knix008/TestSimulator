//! Remote control on macOS: Quartz events. The system lets a program make them once the user allowed it
//! under System Settings → Privacy & Security → Accessibility; `prepare` opens that question.

/// The macOS virtual-key code of a DOM `KeyboardEvent.code`.
pub fn key_of(code: &str) -> Option<u16> {
    #[rustfmt::skip]
    const KEYS: &[(&str, u16)] = &[
        ("KeyA", 0), ("KeyS", 1), ("KeyD", 2), ("KeyF", 3), ("KeyH", 4), ("KeyG", 5), ("KeyZ", 6), ("KeyX", 7), ("KeyC", 8), ("KeyV", 9), ("IntlBackslash", 10), ("KeyB", 11), ("KeyQ", 12), ("KeyW", 13), ("KeyE", 14),
        ("KeyR", 15), ("KeyY", 16), ("KeyT", 17), ("Digit1", 18), ("Digit2", 19), ("Digit3", 20), ("Digit4", 21), ("Digit6", 22), ("Digit5", 23), ("Equal", 24), ("Digit9", 25), ("Digit7", 26), ("Minus", 27),
        ("Digit8", 28), ("Digit0", 29), ("BracketRight", 30), ("KeyO", 31), ("KeyU", 32), ("BracketLeft", 33), ("KeyI", 34), ("KeyP", 35), ("Enter", 36), ("KeyL", 37), ("KeyJ", 38), ("Quote", 39), ("KeyK", 40),
        ("Semicolon", 41), ("Backslash", 42), ("Comma", 43), ("Slash", 44), ("KeyN", 45), ("KeyM", 46), ("Period", 47), ("Tab", 48), ("Space", 49), ("Backquote", 50), ("Backspace", 51), ("Escape", 53),
        ("MetaRight", 54), ("MetaLeft", 55), ("ShiftLeft", 56), ("CapsLock", 57), ("AltLeft", 58), ("ControlLeft", 59), ("ShiftRight", 60), ("AltRight", 61), ("ControlRight", 62),
        ("NumpadDecimal", 65), ("NumpadMultiply", 67), ("NumpadAdd", 69), ("NumLock", 71), ("NumpadDivide", 75), ("NumpadEnter", 76), ("NumpadSubtract", 78), ("NumpadEqual", 81),
        ("Numpad0", 82), ("Numpad1", 83), ("Numpad2", 84), ("Numpad3", 85), ("Numpad4", 86), ("Numpad5", 87), ("Numpad6", 88), ("Numpad7", 89), ("Numpad8", 91), ("Numpad9", 92),
        ("F5", 96), ("F6", 97), ("F7", 98), ("F3", 99), ("F8", 100), ("F9", 101), ("Lang2", 102), ("F11", 103), ("Lang1", 104), ("F13", 105), ("F16", 106), ("F14", 107), ("F10", 109), ("ContextMenu", 110), ("F12", 111),
        ("F15", 113), ("Insert", 114), ("Home", 115), ("PageUp", 116), ("Delete", 117), ("F4", 118), ("End", 119), ("F2", 120), ("PageDown", 121), ("F1", 122), ("ArrowLeft", 123), ("ArrowRight", 124), ("ArrowDown", 125), ("ArrowUp", 126),
    ];
    KEYS.iter().find(|(c, _)| *c == code).map(|(_, k)| *k)
}

#[cfg(target_os = "macos")]
pub use quartz::{finish, play, prepare, press};

#[cfg(target_os = "macos")]
mod quartz {
    use super::key_of;
    use serde_json::Value;
    use std::ffi::c_void;
    use std::ptr::null;
    use std::sync::Mutex;
    use std::time::Instant;

    type Ref = *const c_void;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Point {
        x: f64,
        y: f64,
    }
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Rect {
        origin: Point,
        size: Point,
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        static kAXTrustedCheckOptionPrompt: Ref;
        static kCGWindowOwnerPID: Ref;
        static kCGWindowLayer: Ref;
        fn AXIsProcessTrustedWithOptions(options: Ref) -> u8;
        fn CGMainDisplayID() -> u32;
        fn CGDisplayBounds(display: u32) -> Rect;
        fn CGEventCreateMouseEvent(source: Ref, kind: u32, at: Point, button: u32) -> Ref;
        fn CGEventCreateKeyboardEvent(source: Ref, key: u16, down: bool) -> Ref;
        fn CGEventCreateScrollWheelEvent2(source: Ref, units: u32, wheels: u32, w1: i32, w2: i32, w3: i32) -> Ref;
        fn CGEventSetFlags(event: Ref, flags: u64);
        fn CGEventSetIntegerValueField(event: Ref, field: u32, value: i64);
        fn CGEventPost(tap: u32, event: Ref);
        fn CGEventPostToPid(pid: i32, event: Ref);
        fn CGWindowListCopyWindowInfo(option: u32, relative: u32) -> Ref;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFBooleanTrue: Ref;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;
        fn CFDictionaryCreate(allocator: Ref, keys: *const Ref, values: *const Ref, count: isize, on_key: *const c_void, on_value: *const c_void) -> Ref;
        fn CFDictionaryGetValue(dictionary: Ref, key: Ref) -> Ref;
        fn CFArrayGetCount(array: Ref) -> isize;
        fn CFArrayGetValueAtIndex(array: Ref, i: isize) -> Ref;
        fn CFNumberGetValue(number: Ref, kind: isize, out: *mut c_void) -> u8;
        fn CFRelease(object: Ref);
    }

    /// A press: when, where, which button, and the how-manieth in a row (double clicks).
    type Click = (Instant, Point, u64, i64);

    /// What is held (the modifier keys as event flags, the button), where the pointer is, the last press.
    struct State {
        flags: u64,
        button: Option<u64>,
        at: Point,
        click: Option<Click>,
    }
    static STATE: Mutex<State> = Mutex::new(State { flags: 0, button: None, at: Point { x: 0.0, y: 0.0 }, click: None });

    fn flag_of(code: &str) -> u64 {
        match code {
            "ShiftLeft" | "ShiftRight" => 0x2_0000,
            "ControlLeft" | "ControlRight" => 0x4_0000,
            "AltLeft" | "AltRight" => 0x8_0000,
            "MetaLeft" | "MetaRight" => 0x10_0000,
            _ => 0,
        }
    }

    /// Whether the user allowed it; with `ask` the system shows its question and the way to the setting.
    fn trusted(ask: bool) -> bool {
        // SAFETY: the dictionary lives until it is released after the call.
        unsafe {
            if !ask {
                return AXIsProcessTrustedWithOptions(null()) != 0;
            }
            let (key, value) = (kAXTrustedCheckOptionPrompt, kCFBooleanTrue);
            let options = CFDictionaryCreate(null(), &key, &value, 1, &raw const kCFTypeDictionaryKeyCallBacks, &raw const kCFTypeDictionaryValueCallBacks);
            let yes = AXIsProcessTrustedWithOptions(options) != 0;
            CFRelease(options);
            yes
        }
    }

    pub fn prepare() -> Result<(), String> {
        if trusted(true) { Ok(()) } else { Err("rc.macPermission".into()) }
    }

    pub fn finish() {
        let mut s = STATE.lock().unwrap();
        s.flags = 0;
        s.button = None;
    }

    /// Posts an event (to one program, or to the one in front) and lets go of it.
    fn post(event: Ref, flags: u64, pid: Option<i32>) -> Result<(), String> {
        if event.is_null() {
            return Err("rc.blocked".into());
        }
        // SAFETY: `event` was just created by Quartz and is released once, here.
        unsafe {
            CGEventSetFlags(event, flags);
            match pid {
                Some(p) => CGEventPostToPid(p, event),
                None => CGEventPost(0, event),
            }
            CFRelease(event);
        }
        Ok(())
    }

    pub fn play(ev: &Value) -> Result<(), String> {
        if !trusted(false) {
            return Err("rc.macPermission".into());
        }
        let f = |k: &str| ev.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
        let mut s = STATE.lock().unwrap();
        let kind = ev.get("k").and_then(|v| v.as_str()).unwrap_or("");
        if matches!(kind, "move" | "down" | "up") {
            // SAFETY: plain calls without pointers.
            let b = unsafe { CGDisplayBounds(CGMainDisplayID()) };
            s.at = Point { x: b.origin.x + f("x").clamp(0.0, 1.0) * (b.size.x - 1.0), y: b.origin.y + f("y").clamp(0.0, 1.0) * (b.size.y - 1.0) };
        }
        let at = s.at;
        // The DOM's 0 left, 1 middle, 2 right; Quartz: 0 left, 1 right, 2 other.
        let b = ev.get("b").and_then(|v| v.as_u64()).unwrap_or(0);
        match kind {
            "move" => {
                let (t, n) = match s.button {
                    Some(0) => (6, 0),
                    Some(2) => (7, 1),
                    Some(_) => (27, 2),
                    None => (5, 0),
                };
                // SAFETY: creates one event from plain values.
                post(unsafe { CGEventCreateMouseEvent(null(), t, at, n) }, s.flags, None)
            }
            "down" | "up" | "release" => {
                let down = kind == "down";
                let (t, n) = match (b, down) {
                    (0, true) => (1, 0),
                    (0, false) => (2, 0),
                    (2, true) => (3, 1),
                    (2, false) => (4, 1),
                    (_, true) => (25, 2),
                    (_, false) => (26, 2),
                };
                if down {
                    let again = match s.click {
                        Some((when, p, was, n)) if was == b && (p.x - at.x).abs() < 5.0 && (p.y - at.y).abs() < 5.0 && when.elapsed().as_millis() < 500 => n + 1,
                        _ => 1,
                    };
                    s.click = Some((Instant::now(), at, b, again));
                }
                s.button = down.then_some(b);
                // SAFETY: creates one event from plain values.
                let e = unsafe { CGEventCreateMouseEvent(null(), t, at, n) };
                if !e.is_null() {
                    // SAFETY: the event is alive until `post` releases it; field 1 is its click count.
                    unsafe { CGEventSetIntegerValueField(e, 1, s.click.map_or(1, |c| c.3)) };
                }
                post(e, s.flags, None)
            }
            "wheel" => {
                let (dy, dx) = (-(f("dy").clamp(-2000.0, 2000.0) as i32), -(f("dx").clamp(-2000.0, 2000.0) as i32));
                // SAFETY: creates one event from plain values (unit 0: pixels).
                post(unsafe { CGEventCreateScrollWheelEvent2(null(), 0, 2, dy, dx, 0) }, s.flags, None)
            }
            "key" => {
                let code = ev.get("code").and_then(|v| v.as_str()).unwrap_or("");
                let key = key_of(code).ok_or("rc.unknownKey")?;
                let down = ev.get("down").and_then(|v| v.as_bool()).unwrap_or(true);
                if down {
                    s.flags |= flag_of(code);
                } else {
                    s.flags &= !flag_of(code);
                }
                // SAFETY: creates one event from plain values.
                post(unsafe { CGEventCreateKeyboardEvent(null(), key, down) }, s.flags, None)
            }
            _ => Err("rc.badEvent".into()),
        }
    }

    /// The program of the frontmost ordinary window that is not ours.
    fn other_program() -> Option<i32> {
        let number = |d: Ref, key: Ref| -> Option<i32> {
            let mut n = 0i32;
            // SAFETY: `d` is a window's dictionary, alive while its array is; type 3 is a 32-bit integer.
            unsafe {
                let v = CFDictionaryGetValue(d, key);
                (!v.is_null() && CFNumberGetValue(v, 3, (&raw mut n).cast()) != 0).then_some(n)
            }
        };
        // SAFETY: the list (front to back; on screen, without the desktop) is released at the end.
        unsafe {
            let list = CGWindowListCopyWindowInfo(1 | 16, 0);
            if list.is_null() {
                return None;
            }
            let me = std::process::id() as i32;
            let found = (0..CFArrayGetCount(list)).find_map(|i| {
                let w = CFArrayGetValueAtIndex(list, i);
                if number(w, kCGWindowLayer) != Some(0) {
                    return None;
                }
                number(w, kCGWindowOwnerPID).filter(|p| *p != me)
            });
            CFRelease(list);
            found
        }
    }

    pub fn press(code: &str) -> Result<(), String> {
        prepare()?;
        let pid = other_program().ok_or("slides.noWindow")?;
        let key = key_of(code).ok_or("rc.unknownKey")?;
        for down in [true, false] {
            // SAFETY: creates one event from plain values.
            post(unsafe { CGEventCreateKeyboardEvent(null(), key, down) }, 0, Some(pid))?;
        }
        Ok(())
    }
}
