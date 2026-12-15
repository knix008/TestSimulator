//! Remote control on Linux. On X11: the XTest extension, through the libraries the desktop has (opened
//! while running, so the program starts without them). On Wayland a program cannot press keys by itself:
//! the desktop portal (org.freedesktop.portal.RemoteDesktop) asks the user once, then takes the events.

/// The Linux key number (input-event-codes.h) of a DOM `KeyboardEvent.code`; X11's is 8 more.
pub fn key_of(code: &str) -> Option<u16> {
    #[rustfmt::skip]
    const KEYS: &[(&str, u16)] = &[
        ("Escape", 1), ("Digit1", 2), ("Digit2", 3), ("Digit3", 4), ("Digit4", 5), ("Digit5", 6), ("Digit6", 7), ("Digit7", 8), ("Digit8", 9), ("Digit9", 10), ("Digit0", 11), ("Minus", 12), ("Equal", 13), ("Backspace", 14),
        ("Tab", 15), ("KeyQ", 16), ("KeyW", 17), ("KeyE", 18), ("KeyR", 19), ("KeyT", 20), ("KeyY", 21), ("KeyU", 22), ("KeyI", 23), ("KeyO", 24), ("KeyP", 25), ("BracketLeft", 26), ("BracketRight", 27), ("Enter", 28),
        ("ControlLeft", 29), ("KeyA", 30), ("KeyS", 31), ("KeyD", 32), ("KeyF", 33), ("KeyG", 34), ("KeyH", 35), ("KeyJ", 36), ("KeyK", 37), ("KeyL", 38), ("Semicolon", 39), ("Quote", 40), ("Backquote", 41), ("ShiftLeft", 42),
        ("Backslash", 43), ("KeyZ", 44), ("KeyX", 45), ("KeyC", 46), ("KeyV", 47), ("KeyB", 48), ("KeyN", 49), ("KeyM", 50), ("Comma", 51), ("Period", 52), ("Slash", 53), ("ShiftRight", 54), ("NumpadMultiply", 55),
        ("AltLeft", 56), ("Space", 57), ("CapsLock", 58), ("F1", 59), ("F2", 60), ("F3", 61), ("F4", 62), ("F5", 63), ("F6", 64), ("F7", 65), ("F8", 66), ("F9", 67), ("F10", 68), ("NumLock", 69), ("ScrollLock", 70),
        ("Numpad7", 71), ("Numpad8", 72), ("Numpad9", 73), ("NumpadSubtract", 74), ("Numpad4", 75), ("Numpad5", 76), ("Numpad6", 77), ("NumpadAdd", 78), ("Numpad1", 79), ("Numpad2", 80), ("Numpad3", 81), ("Numpad0", 82), ("NumpadDecimal", 83),
        ("IntlBackslash", 86), ("F11", 87), ("F12", 88), ("NumpadEnter", 96), ("ControlRight", 97), ("NumpadDivide", 98), ("PrintScreen", 99), ("AltRight", 100), ("Home", 102), ("ArrowUp", 103), ("PageUp", 104), ("ArrowLeft", 105),
        ("ArrowRight", 106), ("End", 107), ("ArrowDown", 108), ("PageDown", 109), ("Insert", 110), ("Delete", 111), ("Pause", 119), ("Lang1", 122), ("Lang2", 123), ("MetaLeft", 125), ("MetaRight", 126), ("ContextMenu", 127),
    ];
    KEYS.iter().find(|(c, _)| *c == code).map(|(_, k)| *k)
}

#[cfg(target_os = "linux")]
pub use desktop::{finish, play, prepare, press};

#[cfg(target_os = "linux")]
mod desktop {
    use super::key_of;
    use serde_json::{Value, json};

    fn wayland() -> bool {
        std::env::var("XDG_SESSION_TYPE").is_ok_and(|t| t.eq_ignore_ascii_case("wayland")) || (std::env::var_os("WAYLAND_DISPLAY").is_some() && std::env::var_os("DISPLAY").is_none())
    }

    pub fn prepare() -> Result<(), String> {
        if wayland() { portal::open() } else { x11::with(|_| Ok(())) }
    }

    pub fn finish() {
        if wayland() {
            portal::close();
        }
    }

    pub fn play(ev: &Value) -> Result<(), String> {
        if wayland() { portal::play(ev) } else { x11::with(|x| x.play(ev)) }
    }

    pub fn press(code: &str) -> Result<(), String> {
        if wayland() {
            // Wayland does not tell which windows there are: the key goes to the one in front.
            portal::open()?;
        } else {
            x11::with(|x| x.bring_other())?;
            std::thread::sleep(std::time::Duration::from_millis(80));
        }
        play(&json!({ "k": "key", "code": code, "down": true }))?;
        play(&json!({ "k": "key", "code": code, "down": false }))
    }

    mod x11 {
        use super::*;
        use std::ffi::{CStr, c_char, c_int, c_long, c_uint, c_ulong, c_void};
        use std::ptr::{null, null_mut};
        use std::sync::Mutex;

        unsafe extern "C" {
            fn dlopen(name: *const c_char, flags: c_int) -> *mut c_void;
            fn dlsym(library: *mut c_void, name: *const c_char) -> *mut c_void;
        }

        type Display = *mut c_void;

        /// A request to the window manager, as XSendEvent takes it (an XEvent is 24 longs).
        #[repr(C)]
        struct ClientMessage {
            kind: c_int,
            serial: c_ulong,
            send_event: c_int,
            display: Display,
            window: c_ulong,
            message: c_ulong,
            format: c_int,
            data: [c_long; 5],
            rest: [c_long; 12],
        }

        type Property = unsafe extern "C" fn(Display, c_ulong, c_ulong, c_long, c_long, c_int, c_ulong, *mut c_ulong, *mut c_int, *mut c_ulong, *mut c_ulong, *mut *mut u8) -> c_int;
        type Fake = unsafe extern "C" fn(Display, c_uint, c_int, c_ulong) -> c_int;

        pub struct X {
            display: Display,
            root: unsafe extern "C" fn(Display) -> c_ulong,
            screen: unsafe extern "C" fn(Display) -> c_int,
            width: unsafe extern "C" fn(Display, c_int) -> c_int,
            height: unsafe extern "C" fn(Display, c_int) -> c_int,
            flush: unsafe extern "C" fn(Display) -> c_int,
            atom: unsafe extern "C" fn(Display, *const c_char, c_int) -> c_ulong,
            property: Property,
            free: unsafe extern "C" fn(*mut u8) -> c_int,
            send: unsafe extern "C" fn(Display, c_ulong, c_int, c_long, *mut ClientMessage) -> c_int,
            motion: unsafe extern "C" fn(Display, c_int, c_int, c_int, c_ulong) -> c_int,
            button: Fake,
            key: Fake,
            /// What is left of the wheel's way to the next notch, down and to the right.
            wheel: (f64, f64),
        }
        // SAFETY: the connection is used by one thread at a time (the mutex below).
        unsafe impl Send for X {}
        static OPEN: Mutex<Option<X>> = Mutex::new(None);

        fn library(names: &[&CStr]) -> Result<*mut c_void, String> {
            // SAFETY: opens a system library by name (2: bind everything now).
            names.iter().map(|n| unsafe { dlopen(n.as_ptr(), 2) }).find(|l| !l.is_null()).ok_or_else(|| "rc.noXtest".to_string())
        }

        /// # Safety
        /// `T` is the type of the function `name` in the library.
        unsafe fn function<T: Copy>(library: *mut c_void, name: &CStr) -> Result<T, String> {
            assert_eq!(size_of::<T>(), size_of::<*mut c_void>());
            // SAFETY: the library is open for good; the caller vouches for the type.
            unsafe {
                let f = dlsym(library, name.as_ptr());
                if f.is_null() { Err("rc.noXtest".into()) } else { Ok(std::mem::transmute_copy(&f)) }
            }
        }

        impl X {
            fn open() -> Result<X, String> {
                let x = library(&[c"libX11.so.6", c"libX11.so"])?;
                let t = library(&[c"libXtst.so.6", c"libXtst.so"])?;
                // SAFETY: the signatures are those of Xlib.h and XTest.h.
                unsafe {
                    let open: unsafe extern "C" fn(*const c_char) -> Display = function(x, c"XOpenDisplay")?;
                    let display = open(null());
                    if display.is_null() {
                        return Err("rc.blocked".into());
                    }
                    Ok(X {
                        display,
                        root: function(x, c"XDefaultRootWindow")?,
                        screen: function(x, c"XDefaultScreen")?,
                        width: function(x, c"XDisplayWidth")?,
                        height: function(x, c"XDisplayHeight")?,
                        flush: function(x, c"XFlush")?,
                        atom: function(x, c"XInternAtom")?,
                        property: function(x, c"XGetWindowProperty")?,
                        free: function(x, c"XFree")?,
                        send: function(x, c"XSendEvent")?,
                        motion: function(t, c"XTestFakeMotionEvent")?,
                        button: function(t, c"XTestFakeButtonEvent")?,
                        key: function(t, c"XTestFakeKeyEvent")?,
                        wheel: (0.0, 0.0),
                    })
                }
            }

            pub fn play(&mut self, ev: &Value) -> Result<(), String> {
                let f = |k: &str| ev.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
                let d = self.display;
                let kind = ev.get("k").and_then(|v| v.as_str()).unwrap_or("");
                // SAFETY: calls on the open connection, from the one thread that holds it.
                unsafe {
                    if matches!(kind, "move" | "down" | "up") {
                        let n = (self.screen)(d);
                        let at = |v: f64, size: c_int| (v.clamp(0.0, 1.0) * f64::from(size - 1)).round() as c_int;
                        (self.motion)(d, n, at(f("x"), (self.width)(d, n)), at(f("y"), (self.height)(d, n)), 0);
                    }
                    match kind {
                        "move" => {}
                        "down" | "up" | "release" => {
                            // X counts left 1, middle 2, right 3.
                            let b = ev.get("b").and_then(|v| v.as_u64()).unwrap_or(0).min(2) as c_uint + 1;
                            (self.button)(d, b, c_int::from(kind == "down"), 0);
                        }
                        "wheel" => {
                            // Buttons 4 up, 5 down, 6 left, 7 right: one press per notch of 100.
                            self.wheel.0 += f("dy").clamp(-2000.0, 2000.0) / 100.0;
                            self.wheel.1 += f("dx").clamp(-2000.0, 2000.0) / 100.0;
                            for (way, back, on) in [(&mut self.wheel.0, 4, 5), (&mut self.wheel.1, 6, 7)] {
                                let notches = way.trunc();
                                *way -= notches;
                                for _ in 0..notches.abs() as u32 {
                                    let b = if notches < 0.0 { back } else { on };
                                    (self.button)(d, b, 1, 0);
                                    (self.button)(d, b, 0, 0);
                                }
                            }
                        }
                        "key" => {
                            let code = ev.get("code").and_then(|v| v.as_str()).unwrap_or("");
                            let key = key_of(code).ok_or("rc.unknownKey")?;
                            let down = ev.get("down").and_then(|v| v.as_bool()).unwrap_or(true);
                            (self.key)(d, c_uint::from(key) + 8, c_int::from(down), 0);
                        }
                        _ => return Err("rc.badEvent".into()),
                    }
                    (self.flush)(d);
                }
                Ok(())
            }

            /// A window property made of numbers (window ids, a process id).
            fn numbers(&self, window: c_ulong, name: &CStr) -> Vec<c_ulong> {
                let (mut kind, mut format, mut count, mut left, mut data) = (0, 0, 0, 0, null_mut());
                // SAFETY: Xlib fills the pointers; its 32-bit items come as longs; the data is freed once.
                unsafe {
                    let atom = (self.atom)(self.display, name.as_ptr(), 0);
                    if (self.property)(self.display, window, atom, 0, 4096, 0, 0, &mut kind, &mut format, &mut count, &mut left, &mut data) != 0 || data.is_null() {
                        return Vec::new();
                    }
                    let out = if format == 32 { std::slice::from_raw_parts(data.cast::<c_ulong>(), count as usize).to_vec() } else { Vec::new() };
                    (self.free)(data);
                    out
                }
            }

            /// When our own window is in front, the one behind it comes to the front.
            pub fn bring_other(&mut self) -> Result<(), String> {
                // SAFETY: a call on the open connection.
                let root = unsafe { (self.root)(self.display) };
                let me = c_ulong::from(std::process::id());
                let ours = |w: c_ulong| self.numbers(w, c"_NET_WM_PID").first() == Some(&me);
                if self.numbers(root, c"_NET_ACTIVE_WINDOW").first().is_some_and(|w| *w != 0 && !ours(*w)) {
                    return Ok(());
                }
                // The list goes from the back to the front.
                let window = self.numbers(root, c"_NET_CLIENT_LIST_STACKING").into_iter().rev().find(|w| !ours(*w)).ok_or("slides.noWindow")?;
                // SAFETY: the event is as large as an XEvent; 33 is ClientMessage, the mask is what window managers listen to.
                unsafe {
                    let message = (self.atom)(self.display, c"_NET_ACTIVE_WINDOW".as_ptr(), 0);
                    let mut ev = ClientMessage { kind: 33, serial: 0, send_event: 1, display: self.display, window, message, format: 32, data: [2, 0, 0, 0, 0], rest: [0; 12] };
                    (self.send)(self.display, root, 0, (1 << 19) | (1 << 20), &mut ev);
                    (self.flush)(self.display);
                }
                Ok(())
            }
        }

        pub fn with<T>(run: impl FnOnce(&mut X) -> Result<T, String>) -> Result<T, String> {
            let mut open = OPEN.lock().unwrap();
            if open.is_none() {
                *open = Some(X::open()?);
            }
            run(open.as_mut().unwrap())
        }
    }

    mod portal {
        use super::*;
        use std::collections::HashMap;
        use std::sync::Mutex;
        use zbus::blocking::{Connection, Proxy};
        use zbus::zvariant::{DynamicType, OwnedObjectPath, OwnedValue, Value as Variant};

        const NAME: &str = "org.freedesktop.portal.Desktop";
        const PATH: &str = "/org/freedesktop/portal/desktop";
        const REMOTE: &str = "org.freedesktop.portal.RemoteDesktop";
        type Options = HashMap<&'static str, Variant<'static>>;
        type Answer = HashMap<String, OwnedValue>;

        struct Session {
            bus: Connection,
            path: OwnedObjectPath,
            /// The shared picture the positions are in, and its size.
            stream: u32,
            size: (f64, f64),
        }
        static OPEN: Mutex<Option<Session>> = Mutex::new(None);

        fn failed(e: zbus::Error) -> String {
            eprintln!("remote control: {e}");
            "rc.noPortal".into()
        }

        fn options(token: &str, more: Option<(&'static str, Variant<'static>)>) -> Options {
            let mut o = Options::from([("handle_token", Variant::from(token.to_string()))]);
            o.extend(more);
            o
        }

        /// A request of the portal: its answer comes as a signal on an object of its own.
        fn ask<B: serde::Serialize + DynamicType>(bus: &Connection, interface: &str, method: &str, n: u32, body: impl FnOnce(&str) -> B) -> Result<Answer, String> {
            let token = format!("mynetmeeting{}_{n}", std::process::id());
            let me = bus.unique_name().map(|n| n.trim_start_matches(':').replace('.', "_")).unwrap_or_default();
            let answer = Proxy::new(bus, NAME, format!("{PATH}/request/{me}/{token}"), "org.freedesktop.portal.Request").map_err(failed)?;
            let mut answers = answer.receive_signal("Response").map_err(failed)?;
            Proxy::new(bus, NAME, PATH, interface).map_err(failed)?.call_method(method, &body(&token)).map_err(failed)?;
            let message = answers.next().ok_or("rc.noPortal")?;
            let (code, results): (u32, Answer) = message.body().deserialize().map_err(failed)?;
            if code == 0 { Ok(results) } else { Err("rc.portalDenied".into()) }
        }

        /// The session (the user is asked once, by the desktop itself).
        pub fn open() -> Result<(), String> {
            if OPEN.lock().unwrap().is_some() {
                return Ok(());
            }
            let bus = Connection::session().map_err(failed)?;
            let mut made = ask(&bus, REMOTE, "CreateSession", 1, |t| (options(t, Some(("session_handle_token", Variant::from(t.to_string())))),))?;
            let path: String = made.remove("session_handle").and_then(|v| v.try_into().ok()).ok_or("rc.noPortal")?;
            let path = OwnedObjectPath::try_from(path).map_err(|_| "rc.noPortal")?;
            // Keyboard (1) and pointer (2), with the whole screen (1) the positions are in.
            ask(&bus, REMOTE, "SelectDevices", 2, |t| (&path, options(t, Some(("types", Variant::from(3u32))))))?;
            ask(&bus, "org.freedesktop.portal.ScreenCast", "SelectSources", 3, |t| (&path, options(t, Some(("types", Variant::from(1u32))))))?;
            let mut got = ask(&bus, REMOTE, "Start", 4, |t| (&path, "", options(t, None)))?;
            let streams: Vec<(u32, Answer)> = got.remove("streams").and_then(|v| v.try_into().ok()).ok_or("rc.noPortal")?;
            let (stream, mut about) = streams.into_iter().next().ok_or("rc.noPortal")?;
            let size: (i32, i32) = about.remove("size").and_then(|v| v.try_into().ok()).ok_or("rc.noPortal")?;
            *OPEN.lock().unwrap() = Some(Session { bus, path, stream, size: (f64::from(size.0), f64::from(size.1)) });
            Ok(())
        }

        pub fn close() {
            if let Some(s) = OPEN.lock().unwrap().take() {
                let _ = s.bus.call_method(Some(NAME), &s.path, Some("org.freedesktop.portal.Session"), "Close", &());
            }
        }

        pub fn play(ev: &Value) -> Result<(), String> {
            let open = OPEN.lock().unwrap();
            let s = open.as_ref().ok_or("rc.noPortal")?;
            let f = |k: &str| ev.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
            let none = Options::new();
            let remote = Proxy::new(&s.bus, NAME, PATH, REMOTE).map_err(failed)?;
            let kind = ev.get("k").and_then(|v| v.as_str()).unwrap_or("");
            if matches!(kind, "move" | "down" | "up") {
                let at = |v: f64, size: f64| v.clamp(0.0, 1.0) * (size - 1.0);
                remote.call_method("NotifyPointerMotionAbsolute", &(&s.path, &none, s.stream, at(f("x"), s.size.0), at(f("y"), s.size.1))).map_err(failed)?;
            }
            match kind {
                "move" => {}
                "down" | "up" | "release" => {
                    // BTN_LEFT, BTN_MIDDLE, BTN_RIGHT.
                    let b: i32 = match ev.get("b").and_then(|v| v.as_u64()).unwrap_or(0) {
                        1 => 0x112,
                        2 => 0x111,
                        _ => 0x110,
                    };
                    remote.call_method("NotifyPointerButton", &(&s.path, &none, b, u32::from(kind == "down"))).map_err(failed)?;
                }
                "wheel" => {
                    remote.call_method("NotifyPointerAxis", &(&s.path, &none, f("dx").clamp(-2000.0, 2000.0) / 8.0, f("dy").clamp(-2000.0, 2000.0) / 8.0)).map_err(failed)?;
                }
                "key" => {
                    let key = key_of(ev.get("code").and_then(|v| v.as_str()).unwrap_or("")).ok_or("rc.unknownKey")?;
                    let down = ev.get("down").and_then(|v| v.as_bool()).unwrap_or(true);
                    remote.call_method("NotifyKeyboardKeycode", &(&s.path, &none, i32::from(key), u32::from(down))).map_err(failed)?;
                }
                _ => return Err("rc.badEvent".into()),
            }
            Ok(())
        }
    }
}
