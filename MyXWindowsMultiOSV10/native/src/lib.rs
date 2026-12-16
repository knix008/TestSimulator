//! The engine's windows on the screen of this computer. `host` makes the one for the running system.
#[cfg(windows)]
mod clipboard;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::Options;

#[cfg(not(windows))]
#[derive(Clone, Copy)]
pub struct Options {
    pub activate: bool,
    pub clipboard: bool,
    pub ime: bool,
    pub full: bool,
    pub full_label: &'static str,
}

/// The host that shows X windows here. Only Windows has one so far: elsewhere nothing is shown.
pub fn host(handle: myx_core::Handle, opt: Options) -> Box<dyn myx_core::host::Host> {
    #[cfg(windows)]
    return Box::new(windows::WinHost::new(handle, opt));
    #[cfg(not(windows))]
    {
        let _ = (handle, opt);
        Box::new(myx_core::host::Headless::new(1280, 800))
    }
}
