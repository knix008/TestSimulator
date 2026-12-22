//! The program's windows on the screen: every window of the program (each is a process of its own, see
//! suite.rs) is listed, put side by side, one above the other, in a grid or in a cascade on the work area
//! of the monitor the asking window is on, and brought to the front. On other systems than Windows only
//! the asking window is known.
use serde::Serialize;
use tauri::WebviewWindow;

/// A window of the program: `id` is the system's handle as text.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ProgramWindow {
    pub id: String,
    pub title: String,
    pub own: bool,
    pub minimized: bool,
}

/// A rectangle on the screen (physical pixels).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// Where `n` windows go in `area`: tiled (a grid, rows of about equal length), horizontal (one above the
/// other), vertical (side by side) or cascade (each a step lower and to the right, 3/4 of the area).
pub fn tiles(n: usize, mode: &str, area: Area) -> Vec<Area> {
    if n == 0 {
        return Vec::new();
    }
    let n32 = n as i32;
    match mode {
        "horizontal" => (0..n32).map(|i| Area { x: area.x, y: area.y + area.h * i / n32, w: area.w, h: area.h * (i + 1) / n32 - area.h * i / n32 }).collect(),
        "vertical" => (0..n32).map(|i| Area { x: area.x + area.w * i / n32, y: area.y, w: area.w * (i + 1) / n32 - area.w * i / n32, h: area.h }).collect(),
        "cascade" => {
            let step = 32;
            let w = (area.w * 3 / 4).max(320).min(area.w);
            let h = (area.h * 3 / 4).max(240).min(area.h);
            let room_x = ((area.w - w) / step).max(1);
            let room_y = ((area.h - h) / step).max(1);
            (0..n32).map(|i| Area { x: area.x + (i % room_x) * step, y: area.y + (i % room_y) * step, w, h }).collect()
        }
        _ => {
            // As many columns as the square root says; the rows take the rest, the last rows may be longer.
            let cols = (n as f64).sqrt().ceil() as i32;
            let rows = (n32 + cols - 1) / cols;
            let mut out = Vec::with_capacity(n);
            let mut left = n32;
            for r in 0..rows {
                let in_row = left / (rows - r);
                left -= in_row;
                let y = area.y + area.h * r / rows;
                let h = area.h * (r + 1) / rows - area.h * r / rows;
                for c in 0..in_row {
                    out.push(Area { x: area.x + area.w * c / in_row, y, w: area.w * (c + 1) / in_row - area.w * c / in_row, h });
                }
            }
            out
        }
    }
}

#[cfg(windows)]
mod sys {
    use super::{Area, ProgramWindow};
    use windows::core::{BOOL, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindow, GetWindowLongPtrW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, SetWindowPos, ShowWindow, GWL_EXSTYLE, GW_OWNER, SWP_NOACTIVATE, SWP_NOZORDER, SW_RESTORE, WS_EX_TOOLWINDOW,
    };

    fn exe_of(pid: u32) -> Option<String> {
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
            let _ = CloseHandle(handle);
            ok.then(|| String::from_utf16_lossy(&buf[..len as usize]).to_lowercase())
        }
    }

    struct Found {
        list: Vec<(HWND, u32, i64)>,
    }

    unsafe extern "system" fn each(hwnd: HWND, data: LPARAM) -> BOOL {
        let found = unsafe { &mut *(data.0 as *mut Found) };
        unsafe {
            let shown = IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool();
            let owned = GetWindow(hwnd, GW_OWNER).is_ok_and(|o| !o.is_invalid());
            let tool = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOOLWINDOW.0 as isize != 0;
            if shown && !owned && !tool {
                let mut pid = 0u32;
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
                let mut r = Default::default();
                let area = if GetWindowRect(hwnd, &mut r).is_ok() { i64::from(r.right - r.left) * i64::from(r.bottom - r.top) } else { 0 };
                found.list.push((hwnd, pid, area));
            }
        }
        BOOL(1)
    }

    fn title(hwnd: HWND) -> String {
        let mut buf = [0u16; 512];
        let n = unsafe { GetWindowTextW(hwnd, &mut buf) }.max(0) as usize;
        String::from_utf16_lossy(&buf[..n])
    }

    /// The main window of every running copy of the program (the largest top-level window of each process).
    pub fn windows(own: isize) -> Vec<(HWND, ProgramWindow)> {
        let me = std::env::current_exe().ok().map(|p| p.to_string_lossy().to_lowercase());
        let own_pid = std::process::id();
        let mut found = Found { list: Vec::new() };
        unsafe {
            let _ = EnumWindows(Some(each), LPARAM(&mut found as *mut Found as isize));
        }
        let mut best: Vec<(u32, HWND, i64)> = Vec::new();
        let mut exes: std::collections::HashMap<u32, Option<String>> = std::collections::HashMap::new();
        for (hwnd, pid, area) in found.list {
            if pid == own_pid {
                if hwnd.0 as isize != own {
                    continue;
                }
            } else {
                let exe = exes.entry(pid).or_insert_with(|| exe_of(pid));
                if exe.is_none() || exe.as_deref() != me.as_deref() {
                    continue;
                }
            }
            match best.iter_mut().find(|b| b.0 == pid) {
                Some(b) if b.2 < area => *b = (pid, hwnd, area),
                Some(_) => {}
                None => best.push((pid, hwnd, area)),
            }
        }
        best.into_iter()
            .map(|(_, hwnd, _)| {
                let w = ProgramWindow { id: (hwnd.0 as isize).to_string(), title: title(hwnd), own: hwnd.0 as isize == own, minimized: unsafe { IsIconic(hwnd).as_bool() } };
                (hwnd, w)
            })
            .collect()
    }

    pub fn work_area(own: isize) -> Option<Area> {
        unsafe {
            let monitor = MonitorFromWindow(HWND(own as _), MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            if !GetMonitorInfoW(monitor, &mut info).as_bool() {
                return None;
            }
            let r = info.rcWork;
            Some(Area { x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top })
        }
    }

    pub fn place(hwnd: HWND, a: Area) {
        unsafe {
            if IsIconic(hwnd).as_bool() || windows::Win32::UI::WindowsAndMessaging::IsZoomed(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let _ = SetWindowPos(hwnd, None, a.x, a.y, a.w, a.h, SWP_NOZORDER | SWP_NOACTIVATE);
        }
    }

    pub fn front(hwnd: HWND) {
        unsafe {
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let _ = SetForegroundWindow(hwnd);
        }
    }
}

#[cfg(windows)]
fn own_handle(window: &WebviewWindow) -> isize {
    window.hwnd().map(|h| h.0 as isize).unwrap_or(0)
}

/// The windows of the program, the asking one marked `own`.
#[tauri::command]
pub fn program_windows(window: WebviewWindow) -> Vec<ProgramWindow> {
    #[cfg(windows)]
    {
        sys::windows(own_handle(&window)).into_iter().map(|(_, w)| w).collect()
    }
    #[cfg(not(windows))]
    {
        vec![ProgramWindow { id: "own".into(), title: window.title().unwrap_or_default(), own: true, minimized: window.is_minimized().unwrap_or(false) }]
    }
}

/// Puts the program's windows (`ids`, or all of them) in `mode` on the asking window's monitor. → how many
#[tauri::command]
pub fn arrange_program_windows(window: WebviewWindow, mode: String, ids: Option<Vec<String>>) -> Result<usize, String> {
    #[cfg(windows)]
    {
        let own = own_handle(&window);
        let mut list = sys::windows(own);
        if let Some(ids) = &ids {
            list.retain(|(_, w)| ids.contains(&w.id));
            list.sort_by_key(|(_, w)| ids.iter().position(|i| *i == w.id));
        } else {
            // The asking window first.
            list.sort_by_key(|(_, w)| !w.own);
        }
        let area = sys::work_area(own).ok_or("no monitor")?;
        let places = tiles(list.len(), &mode, area);
        for ((hwnd, _), a) in list.iter().zip(places) {
            sys::place(*hwnd, a);
        }
        if mode == "cascade" {
            // The last one in front, the asking window too.
            if let Some((hwnd, _)) = list.iter().rev().find(|(_, w)| w.own) {
                sys::front(*hwnd);
            }
        }
        Ok(list.len())
    }
    #[cfg(not(windows))]
    {
        let _ = ids;
        let monitor = window.current_monitor().map_err(|e| e.to_string())?.ok_or("no monitor")?;
        let r = monitor.work_area();
        let area = Area { x: r.position.x, y: r.position.y, w: r.size.width as i32, h: r.size.height as i32 };
        let a = tiles(1, &mode, area)[0];
        let _ = window.unmaximize();
        window.set_position(tauri::PhysicalPosition::new(a.x, a.y)).map_err(|e| e.to_string())?;
        window.set_size(tauri::PhysicalSize::new(a.w as u32, a.h as u32)).map_err(|e| e.to_string())?;
        Ok(1)
    }
}

/// Brings a window of the program to the front.
#[tauri::command]
pub fn focus_program_window(window: WebviewWindow, id: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        let own = own_handle(&window);
        let (hwnd, _) = sys::windows(own).into_iter().find(|(_, w)| w.id == id).ok_or("no such window")?;
        sys::front(hwnd);
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = id;
        let _ = window.unminimize();
        window.set_focus().map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AREA: Area = Area { x: 0, y: 0, w: 1200, h: 900 };

    #[test]
    fn tiles_cover_the_area_without_overlap() {
        for n in 1..=7 {
            let t = tiles(n, "tiled", AREA);
            assert_eq!(t.len(), n);
            let sum: i64 = t.iter().map(|a| i64::from(a.w) * i64::from(a.h)).sum();
            assert_eq!(sum, 1200 * 900, "{n} windows");
        }
        let three = tiles(3, "tiled", AREA);
        assert_eq!(three[0], Area { x: 0, y: 0, w: 1200, h: 450 });
        assert_eq!(three[1].w, 600);
    }

    #[test]
    fn horizontal_stacks_and_vertical_sits_side_by_side() {
        let h = tiles(2, "horizontal", AREA);
        assert_eq!(h, vec![Area { x: 0, y: 0, w: 1200, h: 450 }, Area { x: 0, y: 450, w: 1200, h: 450 }]);
        let v = tiles(3, "vertical", AREA);
        assert_eq!(v.iter().map(|a| a.x).collect::<Vec<_>>(), vec![0, 400, 800]);
        assert!(v.iter().all(|a| a.h == 900));
    }

    #[test]
    fn cascade_steps_down_and_right() {
        let c = tiles(3, "cascade", AREA);
        assert_eq!(c[1].x - c[0].x, 32);
        assert_eq!(c[2].y - c[1].y, 32);
        assert!(c.iter().all(|a| a.w == 900 && a.h == 675));
    }
}
