//! X windows as windows of Windows: one thread owns them all, paints them from the engine's pixels and
//! reports mouse, keyboard and what the user does with the frames.
use crate::clipboard;
use myx_core::host::{Clip, CursorDef, Host, HostCmd, HostEvent, Look, Monitor, Screen, TopInfo};
use myx_core::keys::{self, Keymap};
use myx_core::region::Rect;
use myx_core::surface::SurfRef;
use myx_core::Handle;
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Dwm::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::DataExchange::{AddClipboardFormatListener, GetClipboardOwner};
use windows::Win32::System::Diagnostics::Debug::MessageBeep;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::*;
use windows::Win32::UI::Input::Ime::*;
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;

const CLASS: PCWSTR = w!("MyXWindowsClient");
const HUB: PCWSTR = w!("MyXWindowsHub");
const WAKE: u32 = WM_APP + 1;
/// The window that holds a whole desktop.
const ROOT: u32 = 0x40;
/// Its own entry in the window's menu.
const FULL_SCREEN: usize = 0x100;

#[derive(Clone, Copy)]
pub struct Options {
    /// New windows come to the front and take the keyboard.
    pub activate: bool,
    /// Copied things go between this computer and the programs.
    pub clipboard: bool,
    /// The input method of this computer (한글, 日本語 …) writes into X windows.
    pub ime: bool,
    /// For a whole desktop: it starts without frame, over the whole monitor.
    pub full: bool,
    /// The entry of the window's menu that does the same.
    pub full_label: &'static str,
}

pub struct WinHost {
    tx: Sender<HostCmd>,
    hub: isize,
    waiting: Arc<AtomicBool>,
    area: Arc<Mutex<Rect>>,
    screen: Screen,
}

struct Win {
    id: u32,
    surface: SurfRef,
    info: TopInfo,
    popup: bool,
    shape: Option<Vec<Rect>>,
    /// We are moving or sizing it ourselves: its messages are not the user's doing.
    busy: bool,
    minimized: bool,
    maximized: bool,
    icon: HICON,
    /// What it was before it filled the screen.
    before: Option<(WINDOW_STYLE, RECT)>,
    /// Where the last click was: text is most likely written there.
    caret: Option<(i32, i32)>,
}

struct State {
    handle: Handle,
    rx: Receiver<HostCmd>,
    waiting: Arc<AtomicBool>,
    area: Rect,
    shared_area: Arc<Mutex<Rect>>,
    opt: Options,
    /// The theme's colours; None: the system's.
    look: Option<Look>,
    hub: HWND,
    wins: HashMap<isize, Win>,
    hwnds: HashMap<u32, isize>,
    cursor: HCURSOR,
    /// Cursors already made, by the address of their definition (which is kept alive here).
    cursors: HashMap<usize, (Arc<CursorDef>, HCURSOR)>,
    grab: bool,
    /// Buttons seen pressed outside of our windows while a program holds the pointer.
    outside: [bool; 3],
    last: (i32, i32),
    wheel: (i32, i32),
    altgr: bool,
}

thread_local! {
    static STATE: RefCell<Option<State>> = const { RefCell::new(None) };
}

/// Short access to the state. Never call a window function inside: those call `wndproc` again.
fn with<R>(f: impl FnOnce(&mut State) -> R) -> Option<R> {
    STATE.with(|s| s.try_borrow_mut().ok().and_then(|mut s| s.as_mut().map(f)))
}
fn tell(e: HostEvent) {
    if let Some(h) = with(|s| s.handle.clone()) {
        h.host_event(e);
    }
}
fn key(h: HWND) -> isize {
    h.0 as isize
}
fn hwnd(h: isize) -> HWND {
    HWND(h as *mut _)
}

impl WinHost {
    pub fn new(handle: Handle, opt: Options) -> Self {
        unsafe {
            let old = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let area = all_monitors();
            let screen = Screen { w: area.w, h: area.h, dpi: GetDpiForSystem() as i32 };
            SetThreadDpiAwarenessContext(old);
            let (tx, rx) = channel();
            let waiting = Arc::new(AtomicBool::new(false));
            let (ready, hub) = channel();
            let w = waiting.clone();
            let shared = Arc::new(Mutex::new(area));
            let s = shared.clone();
            std::thread::Builder::new()
                .name("x-windows".into())
                .spawn(move || run(handle, rx, w, s, opt, ready))
                .expect("window thread");
            WinHost { tx, hub: hub.recv().expect("window thread"), waiting, area: shared, screen }
        }
    }
}

unsafe fn all_monitors() -> Rect {
    let m = |i| GetSystemMetrics(i);
    Rect::new(m(SM_XVIRTUALSCREEN), m(SM_YVIRTUALSCREEN), m(SM_CXVIRTUALSCREEN), m(SM_CYVIRTUALSCREEN))
}

/// The monitors in the coordinates of the whole area.
unsafe fn monitors(area: &Rect) -> Vec<Monitor> {
    unsafe extern "system" fn one(m: HMONITOR, _: HDC, _: *mut RECT, to: LPARAM) -> windows::core::BOOL {
        (*(to.0 as *mut Vec<HMONITOR>)).push(m);
        true.into()
    }
    let mut all: Vec<HMONITOR> = vec![];
    let _ = EnumDisplayMonitors(None, None, Some(one), LPARAM(&mut all as *mut _ as isize));
    let rect = |r: RECT| Rect::new(r.left - area.x, r.top - area.y, r.right - r.left, r.bottom - r.top);
    all.into_iter()
        .filter_map(|m| {
            let mut i = MONITORINFOEXW { monitorInfo: MONITORINFO { cbSize: size_of::<MONITORINFOEXW>() as u32, ..Default::default() }, ..Default::default() };
            GetMonitorInfoW(m, &mut i as *mut _ as *mut MONITORINFO).as_bool().then(|| {
                let name = String::from_utf16_lossy(&i.szDevice).trim_end_matches('\0').trim_start_matches(['\\', '.']).to_string();
                Monitor { name, at: rect(i.monitorInfo.rcMonitor), work: rect(i.monitorInfo.rcWork), primary: i.monitorInfo.dwFlags & 1 != 0 }
            })
        })
        .collect()
}

impl Host for WinHost {
    fn send(&mut self, cmd: HostCmd) {
        let _ = self.tx.send(cmd);
        if !self.waiting.swap(true, Ordering::AcqRel) {
            unsafe {
                let _ = PostMessageW(Some(hwnd(self.hub)), WAKE, WPARAM(0), LPARAM(0));
            }
        }
    }
    fn screen(&self) -> Screen {
        self.screen
    }
    fn keymap(&self) -> Option<Keymap> {
        Some(layout().0)
    }
    fn monitors(&self) -> Vec<Monitor> {
        unsafe {
            let old = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let m = monitors(&self.area.lock().unwrap());
            SetThreadDpiAwarenessContext(old);
            m
        }
    }
    fn pointer(&self) -> Option<(i32, i32)> {
        let a = *self.area.lock().unwrap();
        cursor_pos().map(|(x, y)| (x - a.x, y - a.y))
    }
}

fn cursor_pos() -> Option<(i32, i32)> {
    let mut p = POINT::default();
    unsafe {
        // Server and window threads both ask: always in real pixels.
        let old = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let ok = GetCursorPos(&mut p).is_ok();
        SetThreadDpiAwarenessContext(old);
        ok.then_some((p.x, p.y))
    }
}

/// The key symbols of the current keyboard layout, and whether it has a third level (AltGr).
fn layout() -> (Keymap, bool) {
    let mut map = Keymap::us();
    let mut third = false;
    unsafe {
        let hkl = GetKeyboardLayout(0);
        for code in (10..=21).chain(24..=35).chain(38..=49).chain(51..=61).chain([94]) {
            let scan = code as u32 - 8;
            let vk = MapVirtualKeyExW(scan, MAPVK_VSC_TO_VK_EX, Some(hkl));
            if vk == 0 {
                continue;
            }
            let mut syms = [0u32; 4];
            for (level, s) in syms.iter_mut().enumerate() {
                let mut keys = [0u8; 256];
                if level & 1 != 0 {
                    keys[VK_SHIFT.0 as usize] = 0x80;
                }
                if level & 2 != 0 {
                    keys[VK_CONTROL.0 as usize] = 0x80;
                    keys[VK_MENU.0 as usize] = 0x80;
                }
                let mut out = [0u16; 8];
                // Flag 4: the keyboard's own state (a pending dead key) stays as it is.
                let n = ToUnicodeEx(vk, scan, &keys, &mut out, 4, Some(hkl));
                if n == 0 {
                    continue;
                }
                let Some(c) = char::from_u32(out[0] as u32).filter(|c| !c.is_control()) else { continue };
                *s = if n < 0 { dead(c) } else { keys::keysym(c) };
                third |= level >= 2;
            }
            if syms[0] != 0 {
                map.syms[code] = syms;
            }
        }
    }
    if third {
        map.use_altgr();
    }
    (map, third)
}

fn dead(c: char) -> u32 {
    match c {
        '`' => 0xfe50,
        '´' | '\'' => 0xfe51,
        '^' => 0xfe52,
        '~' => 0xfe53,
        '¨' | '"' => 0xfe57,
        '°' => 0xfe58,
        'ˇ' => 0xfe5a,
        '¸' => 0xfe5b,
        c => keys::keysym(c),
    }
}

// ---------------------------------------------------------------- the window thread

fn run(handle: Handle, rx: Receiver<HostCmd>, waiting: Arc<AtomicBool>, shared_area: Arc<Mutex<Rect>>, opt: Options, ready: Sender<isize>) {
    unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let inst: HINSTANCE = GetModuleHandleW(None).unwrap_or_default().into();
        // The program's own icon, for windows without one.
        let icon = LoadIconW(Some(inst), PCWSTR(32512 as *const u16)).or_else(|_| LoadIconW(None, IDI_APPLICATION)).unwrap_or_default();
        for (name, proc) in [(CLASS, wndproc as unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT), (HUB, hubproc)] {
            let c = WNDCLASSEXW { cbSize: size_of::<WNDCLASSEXW>() as u32, lpfnWndProc: Some(proc), hInstance: inst, hIcon: icon, lpszClassName: name, ..Default::default() };
            // Registered already when the server was started before: that is fine.
            RegisterClassExW(&c);
        }
        let area = *shared_area.lock().unwrap();
        // Never shown, but an ordinary window: only those hear that the monitors changed.
        let hub = CreateWindowExW(WS_EX_TOOLWINDOW, HUB, PCWSTR::null(), WS_POPUP, 0, 0, 0, 0, None, None, Some(inst), None).expect("hub window");
        let arrow = LoadCursorW(None, IDC_ARROW).unwrap_or_default();
        STATE.with(|s| {
            *s.borrow_mut() = Some(State {
                handle,
                rx,
                waiting,
                area,
                shared_area,
                opt,
                look: None,
                hub,
                wins: HashMap::new(),
                hwnds: HashMap::new(),
                cursor: arrow,
                cursors: HashMap::new(),
                grab: false,
                outside: [false; 3],
                last: (i32::MIN, 0),
                wheel: (0, 0),
                altgr: layout().1,
            })
        });
        let _ = ready.send(key(hub));
        if opt.clipboard && AddClipboardFormatListener(hub).is_ok() {
            copied(hub);
        }
        let mut m = MSG::default();
        while GetMessageW(&mut m, None, 0, 0).0 > 0 {
            // The input method works on this.
            let _ = TranslateMessage(&m);
            DispatchMessageW(&m);
        }
        STATE.with(|s| *s.borrow_mut() = None);
    }
}

unsafe extern "system" fn hubproc(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WAKE => {
            with(|s| s.waiting.store(false, Ordering::Release));
            while let Some(c) = with(|s| s.rx.try_recv().ok()).flatten() {
                command(c);
            }
            LRESULT(0)
        }
        WM_TIMER if wp.0 == 2 => {
            let _ = KillTimer(Some(h), 2);
            copied(h);
            LRESULT(0)
        }
        WM_TIMER if wp.0 == 3 => {
            watch_moves();
            LRESULT(0)
        }
        WM_TIMER => {
            watch_outside();
            LRESULT(0)
        }
        WM_CLIPBOARDUPDATE => {
            if GetClipboardOwner().ok() != Some(h) {
                copied(h);
            }
            LRESULT(0)
        }
        WM_DISPLAYCHANGE => {
            monitors_changed();
            LRESULT(0)
        }
        WM_SETTINGCHANGE => {
            if wp.0 as u32 == SPI_SETWORKAREA.0 {
                monitors_changed();
            }
            LRESULT(0)
        }
        _ => DefWindowProcW(h, msg, wp, lp),
    }
}

/// Tells the programs what this computer's clipboard holds now.
unsafe fn copied(hub: HWND) {
    match clipboard::read(hub) {
        Some(c) if c != Clip::default() => tell(HostEvent::Clipboard(c)),
        Some(_) => {}
        // Still in use: a little later.
        None => {
            SetTimer(Some(hub), 2, 100, None);
        }
    }
}

unsafe fn monitors_changed() {
    let area = all_monitors();
    let desk = with(|s| {
        let desk = s.hwnds.contains_key(&ROOT);
        if !desk {
            s.area = area;
            *s.shared_area.lock().unwrap() = area;
        }
        desk
    });
    if desk == Some(true) {
        return;
    }
    tell(HostEvent::Screen(Screen { w: area.w, h: area.h, dpi: GetDpiForSystem() as i32 }, monitors(&area)));
    // The corner of the whole area may be another one now.
    for (h, id) in with(|s| s.wins.iter().map(|(h, w)| (hwnd(*h), w.id)).collect::<Vec<_>>()).unwrap_or_default() {
        if !IsIconic(h).as_bool() {
            let (x, y) = client_origin(h);
            tell(HostEvent::Moved { win: id, x, y });
        }
    }
}

/// The desktop's own coordinates begin at the corner of its window.
unsafe fn follow_desktop(h: HWND) {
    let mut p = POINT::default();
    if ClientToScreen(h, &mut p).as_bool() && !IsIconic(h).as_bool() {
        with(|s| {
            (s.area.x, s.area.y) = (p.x, p.y);
            *s.shared_area.lock().unwrap() = s.area;
        });
    }
}

/// Over the whole monitor without a frame, or back.
unsafe fn fill_screen(h: HWND, on: bool) {
    let Some(before) = with(|s| s.wins.get(&key(h)).map(|w| w.before)).flatten() else { return };
    if on == before.is_some() {
        return;
    }
    let style = WINDOW_STYLE(GetWindowLongPtrW(h, GWL_STYLE) as u32);
    if let Some((old, r)) = before {
        with(|s| s.wins.get_mut(&key(h)).map(|w| w.before = None));
        SetWindowLongPtrW(h, GWL_STYLE, (old | WS_VISIBLE).0 as isize);
        let _ = SetWindowPos(h, None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        return;
    }
    let mut r = RECT::default();
    let _ = GetWindowRect(h, &mut r);
    with(|s| s.wins.get_mut(&key(h)).map(|w| w.before = Some((style, r))));
    let mut i = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let _ = GetMonitorInfoW(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST), &mut i);
    SetWindowLongPtrW(h, GWL_STYLE, (WS_POPUP | WS_VISIBLE | WS_SYSMENU).0 as isize);
    let m = i.rcMonitor;
    let _ = SetWindowPos(h, Some(HWND_TOP), m.left, m.top, m.right - m.left, m.bottom - m.top, SWP_NOACTIVATE | SWP_FRAMECHANGED);
}

/// While a program holds the pointer, clicks on other programs' windows are the holder's too
/// (they close its menus).
unsafe fn watch_outside() {
    let Some((x, y)) = cursor_pos() else { return };
    if window_at(x, y).is_some() || !GetCapture().is_invalid() {
        return;
    }
    let Some((ax, ay, last)) = with(|s| (s.area.x, s.area.y, s.last)) else { return };
    let (rx, ry) = (x - ax, y - ay);
    if last != (rx, ry) {
        with(|s| s.last = (rx, ry));
        tell(HostEvent::Motion { win: None, x: rx, y: ry });
    }
    for (i, vk) in [VK_LBUTTON, VK_MBUTTON, VK_RBUTTON].into_iter().enumerate() {
        let down = GetAsyncKeyState(vk.0 as i32) < 0;
        if with(|s| std::mem::replace(&mut s.outside[i], down) != down) == Some(true) {
            tell(HostEvent::Button { win: None, n: i as u8 + 1, down, x: rx, y: ry });
        }
    }
}

/// A program follows the pointer everywhere: where no window of ours hears it move (other programs, title
/// bars), it is looked for.
unsafe fn watch_moves() {
    let Some((x, y)) = cursor_pos() else { return };
    let mut p = POINT { x, y };
    let h = WindowFromPoint(p);
    let inside = with(|s| s.wins.contains_key(&key(h))) == Some(true) && ScreenToClient(h, &mut p).as_bool() && {
        let (w, ht) = client_size(h);
        p.x >= 0 && p.y >= 0 && p.x < w && p.y < ht
    };
    if inside || !GetCapture().is_invalid() {
        return;
    }
    let Some((ax, ay, last)) = with(|s| (s.area.x, s.area.y, s.last)) else { return };
    let at = (x - ax, y - ay);
    if last != at {
        with(|s| s.last = at);
        tell(HostEvent::Motion { win: None, x: at.0, y: at.1 });
    }
}

/// Which of our windows is at a point of the screen.
unsafe fn window_at(x: i32, y: i32) -> Option<u32> {
    let h = WindowFromPoint(POINT { x, y });
    with(|s| s.wins.get(&key(h)).map(|w| w.id)).flatten()
}

fn frame_style(i: &TopInfo, popup: bool) -> (WINDOW_STYLE, WINDOW_EX_STYLE) {
    if popup {
        return (WS_POPUP, WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST);
    }
    if !i.frame {
        // It draws its own title bar. The sizing frame is there for the system, but has no room (WM_NCCALCSIZE).
        let fixed = i.max.0 > 0 && i.max == i.min;
        return (WS_POPUP | WS_SYSMENU | WS_MINIMIZEBOX | if fixed { WINDOW_STYLE(0) } else { WS_THICKFRAME | WS_MAXIMIZEBOX }, WS_EX_APPWINDOW);
    }
    let mut s = WS_OVERLAPPEDWINDOW;
    if i.max.0 > 0 && i.max == i.min {
        s &= !(WS_THICKFRAME | WS_MAXIMIZEBOX);
    }
    (s, WINDOW_EX_STYLE(0))
}

/// How far the frame reaches beyond the content, on each side.
unsafe fn borders(style: WINDOW_STYLE, ex: WINDOW_EX_STYLE, dpi: u32) -> RECT {
    let mut r = RECT::default();
    if style & WS_CAPTION != WS_CAPTION {
        return r;
    }
    let _ = AdjustWindowRectExForDpi(&mut r, style, false, ex, dpi);
    r
}

unsafe fn client_origin(h: HWND) -> (i32, i32) {
    let mut p = POINT::default();
    let _ = ClientToScreen(h, &mut p);
    let (ax, ay) = with(|s| (s.area.x, s.area.y)).unwrap_or_default();
    (p.x - ax, p.y - ay)
}
unsafe fn client_size(h: HWND) -> (i32, i32) {
    let mut r = RECT::default();
    let _ = GetClientRect(h, &mut r);
    (r.right, r.bottom)
}
fn busy(h: HWND, on: bool) {
    with(|s| s.wins.get_mut(&key(h)).map(|w| w.busy = on));
}
fn find(id: u32) -> Option<HWND> {
    with(|s| s.hwnds.get(&id).copied()).flatten().map(hwnd)
}

/// A colour as the system writes it.
fn colour(c: u32) -> COLORREF {
    COLORREF((c & 0xff) << 16 | c & 0xff00 | c >> 16)
}

/// The frame in the theme's colours. Older systems know only some of these and keep theirs.
unsafe fn dress(h: HWND) {
    let look = with(|s| s.look.clone()).flatten();
    let set = |what: DWMWINDOWATTRIBUTE, v: u32| {
        let _ = DwmSetWindowAttribute(h, what, &v as *const u32 as *const _, 4);
    };
    let of = |f: fn(&Look) -> u32| look.as_ref().map_or(DWMWA_COLOR_DEFAULT, |l| colour(f(l)).0);
    set(DWMWA_USE_IMMERSIVE_DARK_MODE, look.as_ref().is_some_and(|l| l.dark) as u32);
    set(DWMWA_CAPTION_COLOR, of(|l| l.surface));
    set(DWMWA_TEXT_COLOR, of(|l| l.text));
    set(DWMWA_BORDER_COLOR, of(|l| l.border));
}

/// What no program paints: the theme's surface.
unsafe fn blank(dc: HDC, l: &Option<Look>) -> HBRUSH {
    match l {
        Some(l) => {
            SetDCBrushColor(dc, colour(l.surface));
            HBRUSH(GetStockObject(DC_BRUSH).0)
        }
        None => GetSysColorBrush(COLOR_WINDOW),
    }
}

unsafe fn command(c: HostCmd) {
    match c {
        HostCmd::Look(l) => {
            let all = with(|s| {
                s.look = l;
                s.wins.iter().filter(|w| !w.1.popup && w.1.info.frame).map(|w| *w.0).collect::<Vec<_>>()
            });
            for h in all.unwrap_or_default().into_iter().map(hwnd) {
                dress(h);
                let _ = InvalidateRect(Some(h), None, false);
            }
        }
        HostCmd::Show { win, at, placed, popup, owner, info, surface, shape } => {
            let (style, ex) = frame_style(&info, popup);
            let Some((area, opt, owner)) = with(|s| (s.area, s.opt, s.hwnds.get(&owner).copied())) else { return };
            let b = borders(style, ex, GetDpiForSystem());
            let (w, h) = (at.w + b.right - b.left, at.h + b.bottom - b.top);
            // A wanted position is the corner of the frame.
            let (mut x, mut y) = if placed { (at.x + area.x, at.y + area.y) } else { (CW_USEDEFAULT, CW_USEDEFAULT) };
            if !popup && !placed && !info.frame {
                (x, y) = (area.x + (area.w - w) / 2, area.y + (area.h - h) / 2);
            }
            let title: Vec<u16> = info.title.encode_utf16().chain([0]).collect();
            let inst: HINSTANCE = GetModuleHandleW(None).unwrap_or_default().into();
            let Ok(hw) = CreateWindowExW(ex, CLASS, PCWSTR(title.as_ptr()), style, x, y, w, h, owner.map(hwnd), None, Some(inst), None) else { return };
            // Without the input method of this computer all keys go to the program, also 한/영.
            if !opt.ime {
                ImmAssociateContext(hw, HIMC::default());
            }
            let icon = make_icon(&info);
            with(|s| {
                s.wins.insert(key(hw), Win { id: win, surface, info, popup, shape, busy: true, minimized: false, maximized: false, icon, before: None, caret: None });
                s.hwnds.insert(win, key(hw));
            });
            if !icon.is_invalid() {
                SendMessageW(hw, WM_SETICON, Some(WPARAM(ICON_BIG as usize)), Some(LPARAM(icon.0 as isize)));
                SendMessageW(hw, WM_SETICON, Some(WPARAM(ICON_SMALL as usize)), Some(LPARAM(icon.0 as isize)));
            }
            // The monitor's own scale decides the real size of the frame.
            fit(hw, None, (at.w, at.h));
            apply_shape(hw);
            if !popup && with(|s| s.look.is_some()) == Some(true) {
                dress(hw);
            }
            let _ = ShowWindow(hw, if popup || !opt.activate { SW_SHOWNOACTIVATE } else { SW_SHOWNORMAL });
            if !popup && opt.activate {
                let _ = SetForegroundWindow(hw);
            }
            busy(hw, false);
            if win == ROOT {
                follow_desktop(hw);
                if let Ok(menu) = menu_of(hw) {
                    let label: Vec<u16> = format!("{}\tCtrl+Alt+Enter", opt.full_label).encode_utf16().chain([0]).collect();
                    let _ = AppendMenuW(menu, MF_SEPARATOR, 0, None);
                    let _ = AppendMenuW(menu, MF_STRING, FULL_SCREEN, PCWSTR(label.as_ptr()));
                }
                fill_screen(hw, opt.full);
            }
            report(hw, at);
        }
        HostCmd::Drag { win, edge } => {
            let Some(h) = find(win) else { return };
            let _ = ReleaseCapture();
            // The system's numbers for the edges, from the top left clockwise; the last one moves.
            let what = [0xf004usize, 0xf003, 0xf005, 0xf002, 0xf008, 0xf006, 0xf007, 0xf001, 0xf012][edge.min(8) as usize];
            if GetAsyncKeyState(VK_LBUTTON.0 as i32) < 0 {
                SendMessageW(h, WM_SYSCOMMAND, Some(WPARAM(what)), Some(LPARAM(0)));
            }
        }
        HostCmd::State { win, maximized, full, above } => {
            let Some(h) = find(win) else { return };
            fill_screen(h, full);
            if !full && maximized != IsZoomed(h).as_bool() {
                let _ = ShowWindow(h, if maximized { SW_MAXIMIZE } else { SW_RESTORE });
            }
            let _ = SetWindowPos(h, Some(if above { HWND_TOPMOST } else { HWND_NOTOPMOST }), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
        HostCmd::Clipboard(c) => {
            if let Some((hub, true)) = with(|s| (s.hub, s.opt.clipboard)) {
                clipboard::write(hub, &c);
            }
        }
        HostCmd::Hide(win) => {
            if let Some(h) = find(win) {
                let _ = DestroyWindow(h);
            }
        }
        HostCmd::Configure { win, at } => {
            let Some(h) = find(win) else { return };
            busy(h, true);
            let (x, y) = client_origin(h);
            if IsZoomed(h).as_bool() && client_size(h) != (at.w, at.h) {
                let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
            }
            fit(h, (at.x != x || at.y != y).then_some((at.x, at.y)), (at.w, at.h));
            busy(h, false);
            let _ = InvalidateRect(Some(h), None, false);
            report(h, at);
        }
        HostCmd::Raise(w) | HostCmd::Lower(w) => {
            let up = matches!(c, HostCmd::Raise(_));
            if let Some(h) = find(w) {
                let _ = SetWindowPos(h, Some(if up { HWND_TOP } else { HWND_BOTTOM }), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
        }
        HostCmd::Info(win, info) => {
            let Some(h) = find(win) else { return };
            let Some((old, popup)) = with(|s| s.wins.get_mut(&key(h)).map(|w| (std::mem::replace(&mut w.info, info.clone()), w.popup))).flatten() else { return };
            if old.title != info.title {
                let t: Vec<u16> = info.title.encode_utf16().chain([0]).collect();
                let _ = SetWindowTextW(h, PCWSTR(t.as_ptr()));
            }
            if old.icon != info.icon {
                let icon = make_icon(&info);
                SendMessageW(h, WM_SETICON, Some(WPARAM(ICON_BIG as usize)), Some(LPARAM(icon.0 as isize)));
                SendMessageW(h, WM_SETICON, Some(WPARAM(ICON_SMALL as usize)), Some(LPARAM(icon.0 as isize)));
                if let Some(Some(o)) = with(|s| s.wins.get_mut(&key(h)).map(|w| std::mem::replace(&mut w.icon, icon))) {
                    let _ = DestroyIcon(o);
                }
            }
            let (new, was) = (frame_style(&info, popup), frame_style(&old, popup));
            if new != was {
                let size = client_size(h);
                let origin = client_origin(h);
                busy(h, true);
                let shown = WINDOW_STYLE(GetWindowLongPtrW(h, GWL_STYLE) as u32) & (WS_VISIBLE | WS_MINIMIZE | WS_MAXIMIZE);
                SetWindowLongPtrW(h, GWL_STYLE, (new.0 | shown).0 as isize);
                SetWindowLongPtrW(h, GWL_EXSTYLE, new.1 .0 as isize);
                fit(h, Some(origin), size);
                busy(h, false);
            }
        }
        HostCmd::Shape(win, shape) => {
            if let Some(h) = find(win) {
                with(|s| s.wins.get_mut(&key(h)).map(|w| w.shape = shape));
                apply_shape(h);
            }
        }
        HostCmd::Damage(win, r) => {
            if let Some(h) = find(win) {
                let _ = InvalidateRect(Some(h), Some(&RECT { left: r.x, top: r.y, right: r.r(), bottom: r.b() }), false);
            }
        }
        HostCmd::Cursor(def) => {
            let c = make_cursor(def);
            with(|s| s.cursor = c);
            if cursor_pos().is_some_and(|(x, y)| window_at(x, y).is_some()) {
                SetCursor(Some(c));
            }
        }
        HostCmd::Focus(win) => {
            if let (Some(h), Some(true)) = (find(win), with(|s| s.opt.activate)) {
                if IsIconic(h).as_bool() {
                    let _ = ShowWindow(h, SW_RESTORE);
                }
                let _ = SetForegroundWindow(h);
            }
        }
        HostCmd::Iconify(win) => {
            if let Some(h) = find(win) {
                let _ = ShowWindow(h, SW_MINIMIZE);
            }
        }
        HostCmd::Warp(x, y) => {
            if let Some((ax, ay)) = with(|s| (s.area.x, s.area.y)) {
                let _ = SetCursorPos(x + ax, y + ay);
            }
        }
        HostCmd::Grab(on) => {
            let hub = with(|s| {
                s.grab = on;
                s.outside = [false; 3];
                s.hub
            });
            if on {
                // A button that is down already was not pressed outside.
                for (i, vk) in [VK_LBUTTON, VK_MBUTTON, VK_RBUTTON].into_iter().enumerate() {
                    let down = GetAsyncKeyState(vk.0 as i32) < 0;
                    with(|s| s.outside[i] = down);
                }
                SetTimer(hub, 1, 10, None);
            } else {
                let _ = KillTimer(hub, 1);
            }
        }
        HostCmd::Watch(on) => {
            let hub = with(|s| s.hub);
            if on {
                SetTimer(hub, 3, 16, None);
            } else {
                let _ = KillTimer(hub, 3);
            }
        }
        HostCmd::Bell(_) => {
            let _ = MessageBeep(MB_OK);
        }
        HostCmd::Quit => {
            for h in with(|s| s.wins.keys().copied().collect::<Vec<_>>()).unwrap_or_default() {
                let _ = DestroyWindow(hwnd(h));
            }
            if let Some(h) = with(|s| s.hub) {
                let _ = DestroyWindow(h);
            }
            PostQuitMessage(0);
        }
    }
}

unsafe fn menu_of(h: HWND) -> Result<HMENU, ()> {
    let m = GetSystemMenu(h, false);
    if m.is_invalid() { Err(()) } else { Ok(m) }
}

/// Gives the content a size and, when asked, a position.
unsafe fn fit(h: HWND, pos: Option<(i32, i32)>, (w, ht): (i32, i32)) {
    let style = WINDOW_STYLE(GetWindowLongPtrW(h, GWL_STYLE) as u32);
    let ex = WINDOW_EX_STYLE(GetWindowLongPtrW(h, GWL_EXSTYLE) as u32);
    let b = borders(style, ex, GetDpiForWindow(h));
    let (ax, ay) = with(|s| (s.area.x, s.area.y)).unwrap_or_default();
    let (x, y) = pos.map_or((0, 0), |p| (p.0 + ax + b.left, p.1 + ay + b.top));
    let keep = if pos.is_none() { SWP_NOMOVE } else { SET_WINDOW_POS_FLAGS(0) };
    let _ = SetWindowPos(h, None, x, y, w + b.right - b.left, ht + b.bottom - b.top, SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED | keep);
}

/// Tells the engine where the window really is, when that differs from what it wanted.
unsafe fn report(h: HWND, at: Rect) {
    let Some(id) = with(|s| s.wins.get(&key(h)).map(|w| w.id)).flatten() else { return };
    let ((x, y), (w, ht)) = (client_origin(h), client_size(h));
    if (x, y) != (at.x, at.y) {
        tell(HostEvent::Moved { win: id, x, y });
    }
    if (w, ht) != (at.w, at.h) && w > 0 && ht > 0 {
        tell(HostEvent::Resized { win: id, w, h: ht });
    }
}

unsafe fn apply_shape(h: HWND) {
    let Some((shape, popup)) = with(|s| s.wins.get(&key(h)).map(|w| (w.shape.clone(), w.popup || !w.info.frame))).flatten() else { return };
    // A window with a title bar stays a rectangle (cut, it would lose its modern frame):
    // `paint` leaves out what is outside of the shape.
    if !popup {
        let _ = InvalidateRect(Some(h), None, false);
        return;
    }
    let Some(shape) = shape else {
        SetWindowRgn(h, None, true);
        return;
    };
    // The system owns the region from here on.
    SetWindowRgn(h, Some(region(&shape)), true);
}

unsafe fn region(shape: &[Rect]) -> HRGN {
    let (all, part) = (CreateRectRgn(0, 0, 0, 0), CreateRectRgn(0, 0, 0, 0));
    for r in shape {
        let _ = SetRectRgn(part, r.x, r.y, r.r(), r.b());
        CombineRgn(Some(all), Some(all), Some(part), RGN_OR);
    }
    let _ = DeleteObject(part.into());
    all
}

/// An icon or cursor from ARGB pixels.
unsafe fn picture(w: i32, h: i32, argb: &[u32], hot: Option<(i32, i32)>) -> HICON {
    if argb.len() < (w * h) as usize || w <= 0 || h <= 0 {
        return HICON::default();
    }
    let info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
    let mut bits = std::ptr::null_mut();
    let Ok(color) = CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0) else { return HICON::default() };
    std::ptr::copy_nonoverlapping(argb.as_ptr(), bits as *mut u32, (w * h) as usize);
    let mask = CreateBitmap(w, h, 1, 1, None);
    let (hx, hy) = hot.unwrap_or((0, 0));
    let i = ICONINFO { fIcon: hot.is_none().into(), xHotspot: hx as u32, yHotspot: hy as u32, hbmMask: mask, hbmColor: color };
    let icon = CreateIconIndirect(&i).unwrap_or_default();
    let _ = DeleteObject(color.into());
    let _ = DeleteObject(mask.into());
    icon
}
unsafe fn make_icon(i: &TopInfo) -> HICON {
    i.icon.as_ref().map_or(HICON::default(), |(w, h, px)| picture(*w, *h, px, None))
}

unsafe fn make_cursor(def: Option<Arc<CursorDef>>) -> HCURSOR {
    let Some(d) = def else { return LoadCursorW(None, IDC_ARROW).unwrap_or_default() };
    // The glyphs of the X cursor font that Windows has an own cursor for.
    let own = match d.standard {
        Some(68 | 2) => Some(IDC_ARROW),
        Some(152) => Some(IDC_IBEAM),
        Some(150) => Some(IDC_WAIT),
        Some(58 | 60) => Some(IDC_HAND),
        Some(30 | 32 | 34 | 130) => Some(IDC_CROSS),
        Some(52) => Some(IDC_SIZEALL),
        Some(108 | 70 | 96) => Some(IDC_SIZEWE),
        Some(116 | 138 | 16) => Some(IDC_SIZENS),
        Some(134 | 14) => Some(IDC_SIZENWSE),
        Some(136 | 12) => Some(IDC_SIZENESW),
        Some(92) => Some(IDC_HELP),
        _ => None,
    };
    if let Some(c) = own {
        return LoadCursorW(None, c).unwrap_or_default();
    }
    let at = Arc::as_ptr(&d) as usize;
    if let Some(c) = with(|s| s.cursors.get(&at).map(|c| c.1)).flatten() {
        return c;
    }
    let c = HCURSOR(picture(d.w, d.h, &d.argb, Some(d.hot)).0);
    with(|s| {
        // Programs that animate their cursor make many: keep a few dozen at most.
        if s.cursors.len() > 64 {
            let now = s.cursor;
            s.cursors.retain(|_, o| {
                let keep = o.1 == now;
                if !keep {
                    let _ = DestroyCursor(o.1);
                }
                keep
            });
        }
        s.cursors.insert(at, (d, c));
    });
    c
}

// ---------------------------------------------------------------- messages

unsafe fn paint(h: HWND) {
    let mut ps = PAINTSTRUCT::default();
    let dc = BeginPaint(h, &mut ps);
    let win = with(|s| s.wins.get(&key(h)).map(|w| (w.surface.clone(), w.shape.clone().filter(|_| w.info.frame && !w.popup)))).flatten();
    let blank = blank(dc, &with(|s| s.look.clone()).flatten());
    if let Some((s, cut)) = win {
        let s = s.lock().unwrap_or_else(|e| e.into_inner());
        let r = ps.rcPaint;
        let (right, bottom) = (r.right.min(s.w), r.bottom.min(s.h));
        // What lies outside of the shape is never painted with the picture first: that would flicker.
        let keep = cut.as_ref().map(|_| SaveDC(dc));
        if let Some(shape) = &cut {
            let inside = region(shape);
            ExtSelectClipRgn(dc, Some(inside), RGN_AND);
            let _ = DeleteObject(inside.into());
        }
        if r.left < right && r.top < bottom {
            // From the first row that is needed: part of a top-down picture is drawn reliably that way.
            let rows = bottom - r.top;
            let info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: s.w, biHeight: -rows, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
            let from = s.px[(r.top * s.w) as usize..].as_ptr();
            StretchDIBits(dc, r.left, r.top, right - r.left, rows, r.left, 0, right - r.left, rows, Some(from as *const _), &info, DIB_RGB_COLORS, SRCCOPY);
        }
        if let Some(k) = keep {
            let _ = RestoreDC(dc, k);
        }
        if let Some(shape) = cut {
            let (outside, inside) = (CreateRectRgnIndirect(&r), region(&shape));
            CombineRgn(Some(outside), Some(outside), Some(inside), RGN_DIFF);
            let _ = FillRgn(dc, outside, blank);
            let _ = DeleteObject(outside.into());
            let _ = DeleteObject(inside.into());
        }
        // The window is ahead of the program while it is being resized.
        for rest in [RECT { left: right.max(r.left), ..r }, RECT { top: bottom.max(r.top), right, ..r }] {
            if rest.left < rest.right && rest.top < rest.bottom {
                FillRect(dc, &rest, blank);
            }
        }
    }
    let _ = EndPaint(h, &ps);
}

fn at(lp: LPARAM) -> (i32, i32) {
    (lp.0 as u16 as i16 as i32, (lp.0 >> 16) as u16 as i16 as i32)
}

unsafe fn mouse(h: HWND, (cx, cy): (i32, i32), button: Option<(u8, bool)>) {
    let mut p = POINT { x: cx, y: cy };
    let _ = ClientToScreen(h, &mut p);
    let win = window_at(p.x, p.y);
    let Some((ax, ay)) = with(|s| (s.area.x, s.area.y)) else { return };
    let (x, y) = (p.x - ax, p.y - ay);
    with(|s| s.last = (x, y));
    match button {
        None => tell(HostEvent::Motion { win, x, y }),
        Some((n, down)) => {
            // Drags go on outside of the window.
            if down && n <= 3 {
                SetCapture(h);
                with(|s| s.wins.get_mut(&key(h)).map(|w| w.caret = Some((cx, cy))));
            }
            tell(HostEvent::Button { win, n, down, x, y });
            let held = [VK_LBUTTON, VK_MBUTTON, VK_RBUTTON].iter().any(|v| GetKeyState(v.0 as i32) < 0);
            if !down && n <= 3 && !held {
                let _ = ReleaseCapture();
            }
        }
    }
}

unsafe fn key_message(wp: WPARAM, lp: LPARAM, down: bool) {
    let (vk, scan, ext) = (VIRTUAL_KEY(wp.0 as u16), (lp.0 >> 16 & 0xff) as u16, lp.0 >> 24 & 1 != 0);
    if vk == VK_CONTROL && !ext && with(|s| s.altgr) == Some(true) {
        // AltGr arrives as left Ctrl and right Alt at the same moment: that Ctrl was never pressed.
        let mut next = MSG::default();
        let found = PeekMessageW(&mut next, None, WM_KEYFIRST, WM_KEYLAST, PM_NOREMOVE).as_bool();
        if found && next.time == GetMessageTime() as u32 && next.wParam.0 as u16 == VK_MENU.0 && next.lParam.0 >> 24 & 1 != 0 {
            return;
        }
    }
    // These went to the input method; what it makes of them arrives as text.
    let ime = with(|s| s.opt.ime) == Some(true);
    if vk == VK_PROCESSKEY || (ime && (vk == VK_HANGUL || vk == VK_HANJA || vk == VK_CONVERT || vk == VK_NONCONVERT)) {
        return;
    }
    let code = if vk == VK_PAUSE { Some(127) } else { keys::from_scancode(scan, ext) };
    let Some(code) = code else { return };
    if vk == VK_SNAPSHOT && !down {
        // Print Screen reports only its release.
        tell(HostEvent::Key { code, down: true });
    }
    tell(HostEvent::Key { code, down });
    if code == 130 || code == 131 {
        // Hangul and Hanja keys have no release on some keyboards.
        if down {
            tell(HostEvent::Key { code, down: false });
        }
    }
}

unsafe fn wheel(h: HWND, wp: WPARAM, lp: LPARAM, across: bool) {
    let mut p = POINT::default();
    (p.x, p.y) = at(lp);
    let _ = ScreenToClient(h, &mut p);
    let d = (wp.0 >> 16) as u16 as i16 as i32;
    let steps = with(|s| {
        let a = if across { &mut s.wheel.1 } else { &mut s.wheel.0 };
        if (*a > 0) != (d > 0) {
            *a = 0;
        }
        *a += d;
        let n = *a / WHEEL_DELTA as i32;
        *a -= n * WHEEL_DELTA as i32;
        n
    })
    .unwrap_or(0);
    let n = match (across, steps > 0) {
        (false, true) => 4,
        (false, false) => 5,
        (true, false) => 6,
        (true, true) => 7,
    };
    for _ in 0..steps.abs() {
        mouse(h, (p.x, p.y), Some((n, true)));
        mouse(h, (p.x, p.y), Some((n, false)));
    }
}

/// The unfinished character is shown where the user clicked last.
unsafe fn start_composition(h: HWND) {
    let (_, height) = client_size(h);
    let (x, y) = with(|s| s.wins.get(&key(h)).and_then(|w| w.caret)).flatten().unwrap_or((8, height - 12));
    let size = (GetDpiForWindow(h) * 16 / 96) as i32;
    let c = ImmGetContext(h);
    let form = COMPOSITIONFORM { dwStyle: CFS_POINT, ptCurrentPos: POINT { x, y: y - size / 2 }, ..Default::default() };
    let _ = ImmSetCompositionWindow(c, &form);
    let font = LOGFONTW { lfHeight: -size, lfCharSet: DEFAULT_CHARSET, ..Default::default() };
    let _ = ImmSetCompositionFontW(c, &font);
    let _ = ImmReleaseContext(h, c);
}
unsafe fn finished_text(h: HWND) -> String {
    let c = ImmGetContext(h);
    let n = ImmGetCompositionStringW(c, GCS_RESULTSTR, None, 0).max(0) as usize;
    let mut b = vec![0u16; n / 2];
    ImmGetCompositionStringW(c, GCS_RESULTSTR, Some(b.as_mut_ptr() as *mut _), n as u32);
    let _ = ImmReleaseContext(h, c);
    String::from_utf16_lossy(&b)
}

/// While the user drags an edge: only sizes the program wants (whole characters of a terminal).
unsafe fn sizing(h: HWND, edge: usize, r: &mut RECT) {
    let Some(i) = with(|s| s.wins.get(&key(h)).map(|w| w.info.clone())).flatten() else { return };
    let (mut o, (cw, ch)) = (RECT::default(), client_size(h));
    let _ = GetWindowRect(h, &mut o);
    let (fw, fh) = (o.right - o.left - cw, o.bottom - o.top - ch);
    let snap = |v: i32, inc: i32, base: i32, min: i32, max: i32| {
        let v = if max > 0 { v.min(max) } else { v }.max(min);
        base + ((v - base) / inc) * inc
    };
    let w = snap(r.right - r.left - fw, i.inc.0, i.base.0, i.min.0, i.max.0) + fw;
    let ht = snap(r.bottom - r.top - fh, i.inc.1, i.base.1, i.min.1, i.max.1) + fh;
    let edge = edge as u32;
    if [WMSZ_LEFT, WMSZ_TOPLEFT, WMSZ_BOTTOMLEFT].contains(&edge) {
        r.left = r.right - w;
    } else {
        r.right = r.left + w;
    }
    if [WMSZ_TOP, WMSZ_TOPLEFT, WMSZ_TOPRIGHT].contains(&edge) {
        r.top = r.bottom - ht;
    } else {
        r.bottom = r.top + ht;
    }
}

unsafe extern "system" fn wndproc(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let Some(Some((id, popup, busy))) = with(|s| s.wins.get(&key(h)).map(|w| (w.id, w.popup, w.busy))) else {
        return DefWindowProcW(h, msg, wp, lp);
    };
    let done = LRESULT(0);
    match msg {
        WM_PAINT => paint(h),
        WM_ERASEBKGND => return LRESULT(1),
        WM_CLOSE => tell(HostEvent::Close(id)),
        WM_NCCALCSIZE if wp.0 != 0 && with(|s| s.wins.get(&key(h)).is_some_and(|w| !w.info.frame || w.before.is_some())) == Some(true) => {}
        WM_SYSCOMMAND if wp.0 == FULL_SCREEN => {
            let on = with(|s| s.wins.get(&key(h)).is_some_and(|w| w.before.is_none())).unwrap_or(false);
            fill_screen(h, on);
        }
        WM_IME_STARTCOMPOSITION => {
            start_composition(h);
            return DefWindowProcW(h, msg, wp, lp);
        }
        WM_IME_COMPOSITION => {
            let mut rest = lp;
            if lp.0 as u32 & GCS_RESULTSTR.0 != 0 {
                tell(HostEvent::Text(finished_text(h)));
                rest = LPARAM(lp.0 & !(GCS_RESULTSTR.0 as isize));
            }
            return DefWindowProcW(h, msg, wp, rest);
        }
        WM_IME_CHAR => {}
        WM_DESTROY => {
            let icon = with(|s| {
                s.hwnds.remove(&id);
                s.wins.remove(&key(h)).map(|w| w.icon)
            });
            if let Some(Some(i)) = icon {
                let _ = DestroyIcon(i);
            }
        }
        WM_SIZE => {
            let small = wp.0 as u32 == SIZE_MINIMIZED;
            let large = wp.0 as u32 == SIZE_MAXIMIZED;
            if !small && with(|s| s.wins.get_mut(&key(h)).map(|w| std::mem::replace(&mut w.maximized, large))).flatten() == Some(!large) {
                tell(HostEvent::Maximized { win: id, on: large });
            }
            if id == ROOT {
                follow_desktop(h);
            }
            let was = with(|s| s.wins.get_mut(&key(h)).map(|w| std::mem::replace(&mut w.minimized, small))).flatten().unwrap_or(false);
            if was != small {
                tell(HostEvent::Iconic { win: id, on: small });
            }
            if !small && !busy {
                let (w, ht) = client_size(h);
                if w > 0 && ht > 0 {
                    tell(HostEvent::Resized { win: id, w, h: ht });
                }
            }
            apply_shape(h);
        }
        WM_MOVE => {
            if id == ROOT {
                follow_desktop(h);
            }
            if !busy && !IsIconic(h).as_bool() {
                let (x, y) = client_origin(h);
                tell(HostEvent::Moved { win: id, x, y });
            }
        }
        WM_SIZING => {
            sizing(h, wp.0, &mut *(lp.0 as *mut RECT));
            return LRESULT(1);
        }
        WM_GETMINMAXINFO => {
            DefWindowProcW(h, msg, wp, lp);
            let m = &mut *(lp.0 as *mut MINMAXINFO);
            // Our own changes may be of any size, also larger than the screen.
            if busy || popup {
                m.ptMinTrackSize = POINT { x: 1, y: 1 };
                m.ptMaxTrackSize = POINT { x: 32767, y: 32767 };
            }
            if !popup && with(|s| s.wins.get(&key(h)).is_some_and(|w| !w.info.frame)) == Some(true) {
                // Without room for a frame it would cover the task bar.
                let mut i = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
                let _ = GetMonitorInfoW(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST), &mut i);
                let (all, work) = (i.rcMonitor, i.rcWork);
                m.ptMaxPosition = POINT { x: work.left - all.left, y: work.top - all.top };
                m.ptMaxSize = POINT { x: work.right - work.left, y: work.bottom - work.top };
            }
        }
        WM_SETFOCUS => {
            let on = |v: VIRTUAL_KEY| GetKeyState(v.0 as i32) & 1 != 0;
            tell(HostEvent::Locks { caps: on(VK_CAPITAL), num: on(VK_NUMLOCK) });
            tell(HostEvent::Focus(Some(id)));
        }
        WM_KILLFOCUS => {
            let ours = with(|s| s.wins.contains_key(&(wp.0 as isize))).unwrap_or(false);
            if !ours {
                tell(HostEvent::Focus(None));
            }
        }
        WM_MOUSEACTIVATE if popup => return LRESULT(MA_NOACTIVATE as isize),
        WM_SETCURSOR if lp.0 as u16 as u32 == HTCLIENT => {
            SetCursor(with(|s| s.cursor));
            return LRESULT(1);
        }
        WM_MOUSEMOVE => {
            let mut t = TRACKMOUSEEVENT { cbSize: size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: h, dwHoverTime: 0 };
            let _ = TrackMouseEvent(&mut t);
            mouse(h, at(lp), None);
        }
        WM_MOUSELEAVE_ => {
            if let Some((x, y)) = cursor_pos() {
                if window_at(x, y).is_none() {
                    let (ax, ay) = with(|s| (s.area.x, s.area.y)).unwrap_or_default();
                    tell(HostEvent::Motion { win: None, x: x - ax, y: y - ay });
                }
            }
        }
        WM_LBUTTONDOWN | WM_MBUTTONDOWN | WM_RBUTTONDOWN | WM_LBUTTONUP | WM_MBUTTONUP | WM_RBUTTONUP => {
            let (n, down) = match msg {
                WM_LBUTTONDOWN => (1, true),
                WM_MBUTTONDOWN => (2, true),
                WM_RBUTTONDOWN => (3, true),
                WM_LBUTTONUP => (1, false),
                WM_MBUTTONUP => (2, false),
                _ => (3, false),
            };
            mouse(h, at(lp), Some((n, down)));
        }
        WM_XBUTTONDOWN | WM_XBUTTONUP => {
            mouse(h, at(lp), Some((7 + (wp.0 >> 16) as u8, msg == WM_XBUTTONDOWN)));
            return LRESULT(1);
        }
        WM_MOUSEWHEEL => wheel(h, wp, lp, false),
        WM_MOUSEHWHEEL => wheel(h, wp, lp, true),
        WM_SYSKEYDOWN if id == ROOT && wp.0 as u16 == VK_RETURN.0 && GetKeyState(VK_CONTROL.0 as i32) < 0 => {
            SendMessageW(h, WM_SYSCOMMAND, Some(WPARAM(FULL_SCREEN)), Some(LPARAM(0)));
        }
        WM_SYSKEYDOWN if wp.0 as u16 == VK_F4.0 => return DefWindowProcW(h, msg, wp, lp),
        WM_KEYDOWN | WM_SYSKEYDOWN => key_message(wp, lp, true),
        WM_KEYUP | WM_SYSKEYUP => key_message(wp, lp, false),
        WM_CHAR | WM_SYSCHAR | WM_DEADCHAR | WM_SYSDEADCHAR => {}
        WM_INPUTLANGCHANGE => {
            let (map, altgr) = layout();
            with(|s| s.altgr = altgr);
            tell(HostEvent::Keymap(map));
        }
        // Moving to a monitor with another scale: X programs count in pixels, the size stays.
        WM_DPICHANGED => {}
        _ => return DefWindowProcW(h, msg, wp, lp),
    }
    done
}

const WM_MOUSELEAVE_: u32 = 0x02a3;

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};
    use x11rb::connection::Connection;
    use x11rb::protocol::xinput::{ConnectionExt as _, Device, EventMask, XIEventMask};
    use x11rb::protocol::{xproto::ConnectionExt as _, Event};

    /// No window of ours is there to hear the pointer move: the program is told all the same. The pointer
    /// itself is only looked at.
    #[test]
    fn the_pointer_is_found_beside_our_windows() {
        let quiet = Options { activate: false, clipboard: false, ime: false, full: false, full_label: "" };
        let start = |display| myx_core::start(myx_core::Config { display, ..Default::default() }, Arc::new(|_| {}), move |h| Box::new(WinHost::new(h, quiet)));
        let (display, server) = (410..440).find_map(|d| start(d).ok().map(|s| (d, s))).expect("a free display");
        let (c, _) = x11rb::connect(Some(&format!("127.0.0.1:{display}"))).unwrap();
        let root = c.setup().roots[0].root;
        c.xinput_xi_query_version(2, 2).unwrap().reply().unwrap();
        c.xinput_xi_select_events(root, &[EventMask { deviceid: Device::ALL_MASTER.into(), mask: vec![XIEventMask::RAW_MOTION] }]).unwrap().check().unwrap();
        let t = Instant::now();
        while !matches!(c.poll_for_event().unwrap(), Some(Event::XinputRawMotion(_))) {
            assert!(t.elapsed() < Duration::from_secs(3), "nothing is heard of the pointer");
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(c.query_pointer(root).unwrap().reply().is_ok());
        server.stop();
    }
}
