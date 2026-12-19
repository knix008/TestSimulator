//! The terminal: its width, and colours switched on in a Windows console.
use std::sync::OnceLock;

/// What the window shows in a line (COLUMNS says otherwise; 160 when it is not a terminal).
pub fn columns() -> usize {
    static WIDTH: OnceLock<usize> = OnceLock::new();
    *WIDTH.get_or_init(|| std::env::var("COLUMNS").ok().and_then(|c| c.parse().ok()).or_else(imp::width).unwrap_or(160).max(80))
}

pub fn prepare() {
    imp::colours();
}

#[cfg(windows)]
mod imp {
    #[repr(C)]
    #[derive(Default)]
    struct Info {
        size: [i16; 2],
        cursor: [i16; 2],
        attributes: u16,
        window: [i16; 4],
        largest: [i16; 2],
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetStdHandle(which: u32) -> isize;
        fn GetConsoleMode(handle: isize, mode: *mut u32) -> i32;
        fn SetConsoleMode(handle: isize, mode: u32) -> i32;
        fn GetConsoleScreenBufferInfo(handle: isize, info: *mut Info) -> i32;
    }
    const OUTPUT: u32 = -11i32 as u32;
    const ESCAPES: u32 = 0x0004; // ENABLE_VIRTUAL_TERMINAL_PROCESSING

    pub fn width() -> Option<usize> {
        let mut info = Info::default();
        // SAFETY: a plain query into a structure of the documented layout.
        let ok = unsafe { GetConsoleScreenBufferInfo(GetStdHandle(OUTPUT), &mut info) };
        // (One less: a line that fills the last cell would wrap.)
        (ok != 0).then(|| (info.window[2] - info.window[0]) as usize)
    }

    pub fn colours() {
        let mut mode = 0;
        // SAFETY: reads and sets the mode of our own output, when it is a console.
        unsafe {
            let handle = GetStdHandle(OUTPUT);
            if GetConsoleMode(handle, &mut mode) != 0 {
                SetConsoleMode(handle, mode | ESCAPES);
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use std::io::IsTerminal;

    pub fn width() -> Option<usize> {
        if !std::io::stdout().is_terminal() {
            return None;
        }
        let out = std::process::Command::new("stty").arg("size").stdin(std::process::Stdio::inherit()).output().ok()?;
        String::from_utf8_lossy(&out.stdout).split_whitespace().nth(1)?.parse().ok()
    }

    pub fn colours() {}
}
