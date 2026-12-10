//! Windows: GDI screen capture into a DIB section, SendInput for keys and the mouse, the pointer
//! shape from GetCursorInfo/GetIconInfo, low-level hooks that hold back the local keyboard and
//! mouse, LockWorkStation / ExitWindowsEx, and the wallpaper through SystemParametersInfo.

use super::keysym as ks;
use super::{Capturer, DisplayInfo, Input, Screen};
use crate::encode::cursor::CursorShape;
use crate::frame::Frame;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::Shutdown::*;
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::UI::HiDpi::*;
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;

pub const NAME: &str = "Windows GDI";

// ───────────────────────── the input desktop (service mode)

static FOLLOW_DESKTOP: AtomicBool = AtomicBool::new(false);

/// In service mode capture and input follow the desktop that has the keyboard: the user's desktop,
/// the sign-in and lock screens, the administrator prompt.
pub fn set_follow_input_desktop(on: bool) {
    FOLLOW_DESKTOP.store(on, Ordering::Relaxed);
}

thread_local! {
    /// The desktop handle this thread opened and sits on now (closed when it moves on).
    static THREAD_DESKTOP: std::cell::Cell<isize> = const { std::cell::Cell::new(0) };
}

fn desktop_name(desk: windows::Win32::System::StationsAndDesktops::HDESK) -> String {
    use windows::Win32::System::StationsAndDesktops::{GetUserObjectInformationW, UOI_NAME};
    let mut buf = [0u16; 128];
    let mut needed = 0u32;
    unsafe {
        if GetUserObjectInformationW(HANDLE(desk.0), UOI_NAME, Some(buf.as_mut_ptr() as *mut c_void), (buf.len() * 2) as u32, Some(&mut needed)).is_err() {
            return String::new();
        }
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end])
}

/// Moves the calling thread to the input desktop when it changed. True when the thread moved.
pub fn follow_input_desktop() -> bool {
    use windows::Win32::System::StationsAndDesktops::{CloseDesktop, GetThreadDesktop, OpenInputDesktop, SetThreadDesktop, DESKTOP_ACCESS_FLAGS, DESKTOP_CONTROL_FLAGS, HDESK};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    if !FOLLOW_DESKTOP.load(Ordering::Relaxed) {
        return false;
    }
    unsafe {
        // GENERIC_ALL: read the screen, send input, and switch to it.
        let Ok(input) = OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_ACCESS_FLAGS(0x1000_0000)) else { return false };
        let Ok(current) = GetThreadDesktop(GetCurrentThreadId()) else {
            let _ = CloseDesktop(input);
            return false;
        };
        if desktop_name(input) == desktop_name(current) {
            let _ = CloseDesktop(input);
            return false;
        }
        if SetThreadDesktop(input).is_err() {
            let _ = CloseDesktop(input);
            return false;
        }
        let old = THREAD_DESKTOP.with(|c| c.replace(input.0 as isize));
        if old != 0 {
            let _ = CloseDesktop(HDESK(old as *mut c_void));
        }
        true
    }
}

/// Ctrl+Alt+Del for real: only a service may ask for it (and the SoftwareSASGeneration policy allows it).
fn send_secure_attention() -> bool {
    use windows::core::{s, w};
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    if !FOLLOW_DESKTOP.load(Ordering::Relaxed) {
        return false;
    }
    unsafe {
        let Ok(lib) = LoadLibraryW(w!("sas.dll")) else { return false };
        let Some(f) = GetProcAddress(lib, s!("SendSAS")) else { return false };
        let send_sas: extern "system" fn(i32) = std::mem::transmute(f);
        send_sas(0);
        true
    }
}

pub fn init() {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
}

unsafe extern "system" fn monitor_proc(monitor: HMONITOR, _dc: HDC, _rect: *mut RECT, data: LPARAM) -> windows::core::BOOL {
    let list = &mut *(data.0 as *mut Vec<DisplayInfo>);
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
    if GetMonitorInfoW(monitor, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO).as_bool() {
        let r = info.monitorInfo.rcMonitor;
        let end = info.szDevice.iter().position(|c| *c == 0).unwrap_or(info.szDevice.len());
        let name = String::from_utf16_lossy(&info.szDevice[..end]).trim_start_matches("\\\\.\\").to_string();
        list.push(DisplayInfo { index: list.len(), name, x: r.left, y: r.top, width: (r.right - r.left) as u32, height: (r.bottom - r.top) as u32, primary: info.monitorInfo.dwFlags & 1 != 0 });
    }
    windows::core::BOOL(1)
}

pub fn displays() -> Vec<DisplayInfo> {
    let mut list: Vec<DisplayInfo> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(monitor_proc), LPARAM(&mut list as *mut Vec<DisplayInfo> as isize));
    }
    list
}

fn virtual_screen() -> (i32, i32, u32, u32) {
    unsafe { (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN), GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1) as u32, GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1) as u32) }
}

/// The desktop area a display setting stands for, then the part of it.
fn area(display: &str, part: Option<(u32, u32, u32, u32)>) -> Result<(i32, i32, u32, u32), String> {
    let (x, y, w, h) = if display == "all" || display.is_empty() {
        virtual_screen()
    } else {
        let index: usize = display.parse().map_err(|_| format!("unknown display {display}"))?;
        let list = displays();
        let d = list.get(index).ok_or_else(|| format!("display {index} does not exist"))?;
        (d.x, d.y, d.width, d.height)
    };
    Ok(match part {
        Some((px, py, pw, ph)) => {
            let px = px.min(w - 1);
            let py = py.min(h - 1);
            (x + px as i32, y + py as i32, pw.clamp(1, w - px), ph.clamp(1, h - py))
        }
        None => (x, y, w, h),
    })
}

struct Gdi {
    dc: HDC,
    bitmap: HBITMAP,
    old: HGDIOBJ,
    bits: *mut u8,
    w: u32,
    h: u32,
}

impl Gdi {
    fn new(w: u32, h: u32) -> Result<Gdi, String> {
        unsafe {
            let dc = CreateCompatibleDC(None);
            if dc.is_invalid() {
                return Err("CreateCompatibleDC failed".into());
            }
            let mut bmi = BITMAPINFO::default();
            bmi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
            bmi.bmiHeader.biWidth = w as i32;
            bmi.bmiHeader.biHeight = -(h as i32);
            bmi.bmiHeader.biPlanes = 1;
            bmi.bmiHeader.biBitCount = 32;
            bmi.bmiHeader.biCompression = BI_RGB.0;
            let mut bits: *mut c_void = std::ptr::null_mut();
            let bitmap = CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0).map_err(|e| e.to_string())?;
            let old = SelectObject(dc, bitmap.into());
            Ok(Gdi { dc, bitmap, old, bits: bits as *mut u8, w, h })
        }
    }
}

impl Drop for Gdi {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.old);
            let _ = DeleteObject(self.bitmap.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

pub struct GdiCapturer {
    display: String,
    part: Option<(u32, u32, u32, u32)>,
    rect: (i32, i32, u32, u32),
    gdi: Option<Gdi>,
}

// GDI handles belong to the process, not a thread; the capturer is used by one thread at a time.
unsafe impl Send for GdiCapturer {}

impl Capturer for GdiCapturer {
    fn capture(&mut self) -> Result<Frame, String> {
        if follow_input_desktop() {
            self.gdi = None;
        }
        let rect = area(&self.display, self.part)?;
        if rect != self.rect || self.gdi.is_none() {
            self.rect = rect;
            self.gdi = Some(Gdi::new(rect.2, rect.3)?);
        }
        let gdi = self.gdi.as_ref().unwrap();
        unsafe {
            let screen = GetDC(None);
            let ok = BitBlt(gdi.dc, 0, 0, gdi.w as i32, gdi.h as i32, Some(screen), rect.0, rect.1, SRCCOPY);
            ReleaseDC(None, screen);
            ok.map_err(|e| format!("screen capture failed: {e}"))?;
            let len = (gdi.w * gdi.h * 4) as usize;
            let data = std::slice::from_raw_parts(gdi.bits, len).to_vec();
            Ok(Frame { width: gdi.w, height: gdi.h, data })
        }
    }
}

pub fn open(display: &str, part: Option<(u32, u32, u32, u32)>) -> Result<Screen, String> {
    let rect = area(display, part)?;
    let name = if display == "all" { "All displays".to_string() } else { displays().get(display.parse::<usize>().unwrap_or(0)).map(|d| d.name.clone()).unwrap_or_default() };
    Ok(Screen { capturer: Box::new(GdiCapturer { display: display.to_string(), part, rect, gdi: None }), origin: (rect.0 as f64, rect.1 as f64), scale: 1.0, name, test: false })
}

// ───────────────────────── input

static LAST_INJECT: AtomicU32 = AtomicU32::new(0);

fn send(inputs: &[INPUT]) {
    follow_input_desktop();
    LAST_INJECT.store(unsafe { GetTickCount() }, Ordering::Relaxed);
    unsafe {
        SendInput(inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

fn mouse(dx: i32, dy: i32, data: i32, flags: MOUSE_EVENT_FLAGS) -> INPUT {
    INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx, dy, mouseData: data as u32, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
}

fn keyboard(vk: u16, scan: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
}

/// keysym → (virtual key, extended).
fn special_vk(keysym: u32) -> Option<(u16, bool)> {
    let vk = |v: VIRTUAL_KEY, ext: bool| Some((v.0, ext));
    match keysym {
        ks::BACKSPACE => vk(VK_BACK, false),
        ks::TAB => vk(VK_TAB, false),
        ks::RETURN => vk(VK_RETURN, false),
        ks::PAUSE => vk(VK_PAUSE, false),
        ks::SCROLL_LOCK => vk(VK_SCROLL, false),
        ks::SYS_REQ | ks::PRINT => vk(VK_SNAPSHOT, true),
        ks::ESCAPE => vk(VK_ESCAPE, false),
        ks::HANGUL => vk(VK_HANGUL, false),
        ks::HANGUL_HANJA => vk(VK_HANJA, false),
        ks::HOME => vk(VK_HOME, true),
        ks::LEFT => vk(VK_LEFT, true),
        ks::UP => vk(VK_UP, true),
        ks::RIGHT => vk(VK_RIGHT, true),
        ks::DOWN => vk(VK_DOWN, true),
        ks::PAGE_UP => vk(VK_PRIOR, true),
        ks::PAGE_DOWN => vk(VK_NEXT, true),
        ks::END => vk(VK_END, true),
        ks::INSERT => vk(VK_INSERT, true),
        ks::DELETE => vk(VK_DELETE, true),
        ks::MENU => vk(VK_APPS, true),
        ks::NUM_LOCK => vk(VK_NUMLOCK, true),
        ks::KP_ENTER => vk(VK_RETURN, true),
        ks::KP_HOME => vk(VK_HOME, false),
        ks::KP_LEFT => vk(VK_LEFT, false),
        ks::KP_UP => vk(VK_UP, false),
        ks::KP_RIGHT => vk(VK_RIGHT, false),
        ks::KP_DOWN => vk(VK_DOWN, false),
        ks::KP_PAGE_UP => vk(VK_PRIOR, false),
        ks::KP_PAGE_DOWN => vk(VK_NEXT, false),
        ks::KP_END => vk(VK_END, false),
        ks::KP_BEGIN => vk(VK_CLEAR, false),
        ks::KP_INSERT => vk(VK_INSERT, false),
        ks::KP_DELETE => vk(VK_DELETE, false),
        ks::KP_MULTIPLY => vk(VK_MULTIPLY, false),
        ks::KP_ADD => vk(VK_ADD, false),
        ks::KP_SEPARATOR => vk(VK_SEPARATOR, false),
        ks::KP_SUBTRACT => vk(VK_SUBTRACT, false),
        ks::KP_DECIMAL => vk(VK_DECIMAL, false),
        ks::KP_DIVIDE => vk(VK_DIVIDE, true),
        ks::KP_0..=ks::KP_9 => Some((VK_NUMPAD0.0 + (keysym - ks::KP_0) as u16, false)),
        ks::F1..=ks::F24 => Some((VK_F1.0 + (keysym - ks::F1) as u16, false)),
        ks::SHIFT_L => vk(VK_LSHIFT, false),
        ks::SHIFT_R => vk(VK_RSHIFT, false),
        ks::CONTROL_L => vk(VK_LCONTROL, false),
        ks::CONTROL_R => vk(VK_RCONTROL, true),
        ks::CAPS_LOCK => vk(VK_CAPITAL, false),
        ks::ALT_L => vk(VK_LMENU, false),
        ks::ALT_R | ks::ISO_LEVEL3_SHIFT => vk(VK_RMENU, true),
        ks::META_L | ks::SUPER_L => vk(VK_LWIN, true),
        ks::META_R | ks::SUPER_R => vk(VK_RWIN, true),
        _ => None,
    }
}

#[derive(Default)]
pub struct WinInput {
    buttons: u8,
    shift: bool,
    /// Keys we pressed and not yet released: (vk, extended, unicode char).
    held: Vec<(u16, bool, u16)>,
}

impl WinInput {
    fn held_vk(&self, vk: u16) -> bool {
        // Ctrl and Alt are held as VK_CONTROL/VK_MENU or their left/right forms.
        let forms: &[u16] = match vk {
            0x11 => &[0x11, 0xa2, 0xa3],
            0x12 => &[0x12, 0xa4, 0xa5],
            _ => &[],
        };
        self.held.iter().any(|(v, _, _)| forms.contains(v))
    }

    fn key_input(vk: u16, ext: bool, down: bool) -> INPUT {
        let scan = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) } as u16;
        let mut flags = if down { KEYBD_EVENT_FLAGS(0) } else { KEYEVENTF_KEYUP };
        if ext {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        keyboard(vk, scan, flags)
    }
}

impl Input for WinInput {
    fn key(&mut self, keysym: u32, down: bool) {
        if matches!(keysym, ks::SHIFT_L | ks::SHIFT_R) {
            self.shift = down;
        }
        // Ctrl+Alt+Del cannot be typed: in service mode the system is asked for it instead.
        if down && matches!(keysym, 0xffff | 0xff9f) && self.held_vk(0x11) && self.held_vk(0x12) && send_secure_attention() {
            return;
        }
        if let Some((vk, ext)) = special_vk(keysym) {
            send(&[Self::key_input(vk, ext, down)]);
            self.track(vk, ext, 0, down);
            return;
        }
        let Some(ch) = ks::to_char(keysym) else { return };
        let mut units = [0u16; 2];
        let utf16 = ch.encode_utf16(&mut units);
        if utf16.len() == 1 {
            let scan = unsafe { VkKeyScanW(utf16[0]) };
            if scan != -1 {
                let vk = (scan & 0xff) as u16;
                let mods = ((scan >> 8) & 0xff) as u8;
                let needs_shift = mods & 1 != 0;
                // Ctrl+Alt (AltGr) characters: let the unicode path type them.
                if mods & 6 == 0 {
                    let mut seq = Vec::new();
                    if down && needs_shift && !self.shift {
                        seq.push(Self::key_input(VK_LSHIFT.0, false, true));
                    }
                    seq.push(Self::key_input(vk, false, down));
                    if down && needs_shift && !self.shift {
                        seq.push(Self::key_input(VK_LSHIFT.0, false, false));
                    }
                    send(&seq);
                    self.track(vk, false, 0, down);
                    return;
                }
            }
        }
        // Characters the keyboard layout has no key for: typed as unicode.
        for unit in utf16.iter() {
            let flags = if down { KEYEVENTF_UNICODE } else { KEYEVENTF_UNICODE | KEYEVENTF_KEYUP };
            send(&[keyboard(0, *unit, flags)]);
            self.track(0, false, *unit, down);
        }
    }

    fn scancode(&mut self, keysym: u32, code: u32, down: bool) {
        if code == 0 {
            return self.key(keysym, down);
        }
        let ext = code & 0x80 != 0 || code > 0xff;
        let scan = (code & 0x7f) as u16;
        let mut flags = KEYEVENTF_SCANCODE;
        if !down {
            flags |= KEYEVENTF_KEYUP;
        }
        if ext {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        if matches!(keysym, ks::SHIFT_L | ks::SHIFT_R) {
            self.shift = down;
        }
        send(&[keyboard(0, scan, flags)]);
        let vk = unsafe { MapVirtualKeyW(scan as u32 | if ext { 0xe000 } else { 0 }, MAPVK_VSC_TO_VK_EX) } as u16;
        self.track(vk, ext, 0, down);
    }

    fn pointer(&mut self, x: f64, y: f64, buttons: u8) {
        let (vx, vy, vw, vh) = virtual_screen();
        let nx = (((x - vx as f64) * 65535.0) / (vw.max(2) - 1) as f64).round() as i32;
        let ny = (((y - vy as f64) * 65535.0) / (vh.max(2) - 1) as f64).round() as i32;
        let mut seq = vec![mouse(nx, ny, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK)];
        let changed = buttons ^ self.buttons;
        let pairs = [(1u8, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP), (2, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP), (4, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP)];
        for (bit, press, release) in pairs {
            if changed & bit != 0 {
                seq.push(mouse(0, 0, 0, if buttons & bit != 0 { press } else { release }));
            }
        }
        // Wheel "buttons" act when pressed.
        let pressed = buttons & !self.buttons;
        if pressed & 8 != 0 {
            seq.push(mouse(0, 0, 120, MOUSEEVENTF_WHEEL));
        }
        if pressed & 16 != 0 {
            seq.push(mouse(0, 0, -120, MOUSEEVENTF_WHEEL));
        }
        if pressed & 32 != 0 {
            seq.push(mouse(0, 0, -120, MOUSEEVENTF_HWHEEL));
        }
        if pressed & 64 != 0 {
            seq.push(mouse(0, 0, 120, MOUSEEVENTF_HWHEEL));
        }
        if changed & 128 != 0 {
            seq.push(mouse(0, 0, 1, if buttons & 128 != 0 { MOUSEEVENTF_XDOWN } else { MOUSEEVENTF_XUP }));
        }
        send(&seq);
        self.buttons = buttons;
    }

    fn release_all(&mut self) {
        let held = std::mem::take(&mut self.held);
        for (vk, ext, unit) in held.into_iter().rev() {
            if unit != 0 {
                send(&[keyboard(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)]);
            } else {
                send(&[Self::key_input(vk, ext, false)]);
            }
        }
        if self.buttons & 7 != 0 {
            let mut seq = Vec::new();
            for (bit, release) in [(1u8, MOUSEEVENTF_LEFTUP), (2, MOUSEEVENTF_MIDDLEUP), (4, MOUSEEVENTF_RIGHTUP)] {
                if self.buttons & bit != 0 {
                    seq.push(mouse(0, 0, 0, release));
                }
            }
            send(&seq);
        }
        self.buttons = 0;
        self.shift = false;
    }
}

impl WinInput {
    fn track(&mut self, vk: u16, ext: bool, unit: u16, down: bool) {
        let key = (vk, ext, unit);
        if down {
            if !self.held.contains(&key) {
                self.held.push(key);
            }
        } else {
            self.held.retain(|k| *k != key);
        }
    }
}

pub fn input() -> Option<Box<dyn Input>> {
    Some(Box::new(WinInput::default()))
}

// ───────────────────────── pointer

pub fn cursor_position() -> Option<(f64, f64)> {
    let mut p = POINT::default();
    unsafe { GetCursorPos(&mut p).ok()? };
    Some((p.x as f64, p.y as f64))
}

unsafe fn bitmap_size(bitmap: HBITMAP) -> Option<(i32, i32)> {
    let mut bm = BITMAP::default();
    let n = GetObjectW(bitmap.into(), std::mem::size_of::<BITMAP>() as i32, Some(&mut bm as *mut BITMAP as *mut c_void));
    (n != 0).then_some((bm.bmWidth, bm.bmHeight))
}

unsafe fn bitmap_bits(dc: HDC, bitmap: HBITMAP, w: i32, h: i32) -> Option<Vec<u8>> {
    let mut bmi = BITMAPINFO::default();
    bmi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
    bmi.bmiHeader.biWidth = w;
    bmi.bmiHeader.biHeight = -h;
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB.0;
    let mut buf = vec![0u8; (w * h * 4) as usize];
    let lines = GetDIBits(dc, bitmap, 0, h as u32, Some(buf.as_mut_ptr() as *mut c_void), &mut bmi, DIB_RGB_COLORS);
    (lines != 0).then_some(buf)
}

pub fn cursor_shape(last: u64) -> Option<(u64, CursorShape)> {
    follow_input_desktop();
    unsafe {
        let mut ci = CURSORINFO { cbSize: std::mem::size_of::<CURSORINFO>() as u32, ..Default::default() };
        GetCursorInfo(&mut ci).ok()?;
        if ci.flags.0 & CURSOR_SHOWING.0 == 0 {
            let id = 0xffff_ffff;
            return (last != id).then(|| (id, CursorShape { width: 0, height: 0, hot_x: 0, hot_y: 0, rgba: Vec::new() }));
        }
        let id = ci.hCursor.0 as u64;
        if id == last || id == 0 {
            return None;
        }
        let mut info = ICONINFO::default();
        GetIconInfo(HICON(ci.hCursor.0), &mut info).ok()?;
        let dc = GetDC(None);
        let result = (|| {
            let (mw, mh) = bitmap_size(info.hbmMask)?;
            if !info.hbmColor.is_invalid() {
                let (w, h) = bitmap_size(info.hbmColor)?;
                let color = bitmap_bits(dc, info.hbmColor, w, h)?;
                let mask = bitmap_bits(dc, info.hbmMask, mw, mh)?;
                let has_alpha = color.chunks_exact(4).any(|p| p[3] != 0);
                let mut rgba = Vec::with_capacity((w * h * 4) as usize);
                for (i, p) in color.chunks_exact(4).enumerate() {
                    let a = if has_alpha { p[3] } else if mask[i * 4] == 0 { 255 } else { 0 };
                    rgba.extend_from_slice(&[p[2], p[1], p[0], a]);
                }
                Some(CursorShape { width: w as u16, height: h as u16, hot_x: info.xHotspot as u16, hot_y: info.yHotspot as u16, rgba })
            } else {
                // Monochrome: the top half is AND, the bottom half XOR.
                let h = mh / 2;
                let bits = bitmap_bits(dc, info.hbmMask, mw, mh)?;
                let mut rgba = Vec::with_capacity((mw * h * 4) as usize);
                for i in 0..(mw * h) as usize {
                    let and = bits[i * 4] != 0;
                    let xor = bits[(i + (mw * h) as usize) * 4] != 0;
                    rgba.extend_from_slice(match (and, xor) {
                        (false, false) => &[0, 0, 0, 255],
                        (false, true) => &[255, 255, 255, 255],
                        (true, false) => &[0, 0, 0, 0],
                        (true, true) => &[0, 0, 0, 255],
                    });
                }
                Some(CursorShape { width: mw as u16, height: h as u16, hot_x: info.xHotspot as u16, hot_y: info.yHotspot as u16, rgba })
            }
        })();
        ReleaseDC(None, dc);
        if !info.hbmMask.is_invalid() {
            let _ = DeleteObject(info.hbmMask.into());
        }
        if !info.hbmColor.is_invalid() {
            let _ = DeleteObject(info.hbmColor.into());
        }
        result.map(|shape| (id, shape))
    }
}

// ───────────────────────── local user

static PREV_INPUT: AtomicU32 = AtomicU32::new(0);
static LAST_LOCAL: AtomicU32 = AtomicU32::new(0);

pub fn local_idle_ms() -> Option<u64> {
    let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    unsafe {
        if !GetLastInputInfo(&mut info).as_bool() {
            return None;
        }
    }
    let t = info.dwTime;
    if t != PREV_INPUT.swap(t, Ordering::Relaxed) {
        // Input within a moment of our own injection is ours.
        let ours = t.wrapping_sub(LAST_INJECT.load(Ordering::Relaxed)) < 250;
        if !ours {
            LAST_LOCAL.store(t, Ordering::Relaxed);
        }
    }
    let local = LAST_LOCAL.load(Ordering::Relaxed);
    if local == 0 {
        return None;
    }
    Some(unsafe { GetTickCount() }.wrapping_sub(local) as u64)
}

static BLOCK: AtomicBool = AtomicBool::new(false);
static HOOKS: Mutex<bool> = Mutex::new(false);

unsafe extern "system" fn keyboard_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 && BLOCK.load(Ordering::Relaxed) {
        let info = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        if info.flags.0 & LLKHF_INJECTED.0 == 0 {
            return LRESULT(1);
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

unsafe extern "system" fn mouse_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 && BLOCK.load(Ordering::Relaxed) {
        let info = &*(lparam.0 as *const MSLLHOOKSTRUCT);
        if info.flags & LLMHF_INJECTED == 0 {
            return LRESULT(1);
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

/// Holds back the local keyboard and mouse (not the remote ones) while `on`.
pub fn block_local_input(on: bool) -> bool {
    BLOCK.store(on, Ordering::Relaxed);
    if on {
        let mut started = HOOKS.lock().unwrap();
        if !*started {
            *started = true;
            std::thread::spawn(|| unsafe {
                let k = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_hook), None, 0);
                let m = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook), None, 0);
                if k.is_err() || m.is_err() {
                    return;
                }
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            });
        }
    }
    true
}

pub fn lock_session() -> Result<(), String> {
    unsafe { LockWorkStation().map_err(|e| e.to_string()) }
}

pub fn log_off() -> Result<(), String> {
    unsafe { ExitWindowsEx(EWX_LOGOFF, SHTDN_REASON_MAJOR_OTHER).map_err(|e| e.to_string()) }
}

static WALLPAPER: Mutex<Option<Vec<u16>>> = Mutex::new(None);

pub fn hide_wallpaper(hide: bool) {
    unsafe {
        let mut saved = WALLPAPER.lock().unwrap();
        if hide {
            if saved.is_some() {
                return;
            }
            let mut buf = vec![0u16; 520];
            if SystemParametersInfoW(SPI_GETDESKWALLPAPER, buf.len() as u32, Some(buf.as_mut_ptr() as *mut c_void), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)).is_ok() {
                *saved = Some(buf);
                let mut empty = [0u16; 1];
                let _ = SystemParametersInfoW(SPI_SETDESKWALLPAPER, 0, Some(empty.as_mut_ptr() as *mut c_void), SPIF_SENDCHANGE);
            }
        } else if let Some(mut buf) = saved.take() {
            let _ = SystemParametersInfoW(SPI_SETDESKWALLPAPER, 0, Some(buf.as_mut_ptr() as *mut c_void), SPIF_SENDCHANGE);
        }
    }
}
