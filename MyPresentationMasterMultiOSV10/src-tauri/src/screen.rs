//! Insert › Screenshot (pictures package): the visible top-level windows of other programs
//! ("Available Windows"), a picture of one window, and the whole screen for Screen Clipping
//! (this program's windows hidden while it is taken).
//!
//! Pictures come back raw (`tauri::ipc::Response`): u32 width | u32 height | RGBA rows,
//! little endian — the page turns them into a canvas. Windows uses Win32 (EnumWindows,
//! PrintWindow with PW_RENDERFULLCONTENT so GPU-drawn windows are captured too, BitBlt of the
//! virtual screen). Other systems compile to "not available"; the page then uses the
//! browser's getDisplayMedia picker.
use serde::Serialize;
use tauri::ipc::Response;
use tauri::Manager;

#[derive(Serialize, Clone, Debug)]
pub struct WinInfo {
    pub id: i64,
    pub title: String,
    pub w: i32,
    pub h: i32,
}

/// RGBA picture → raw response bytes (scaled so the longer side is ≤ max_side when given).
pub fn pack_rgba(w: u32, h: u32, rgba: &[u8], max_side: Option<u32>) -> Vec<u8> {
    let (ow, oh) = match max_side {
        Some(m) if m > 0 && w.max(h) > m => {
            let k = m as f64 / w.max(h) as f64;
            (((w as f64 * k).round() as u32).max(1), ((h as f64 * k).round() as u32).max(1))
        }
        _ => (w, h),
    };
    let mut out = Vec::with_capacity(8 + (ow * oh * 4) as usize);
    out.extend_from_slice(&ow.to_le_bytes());
    out.extend_from_slice(&oh.to_le_bytes());
    if ow == w && oh == h {
        out.extend_from_slice(rgba);
        return out;
    }
    // box filter: average the source pixels each target pixel covers
    for y in 0..oh {
        let y0 = (y as u64 * h as u64 / oh as u64) as u32;
        let y1 = (((y + 1) as u64 * h as u64 / oh as u64) as u32).max(y0 + 1).min(h);
        for x in 0..ow {
            let x0 = (x as u64 * w as u64 / ow as u64) as u32;
            let x1 = (((x + 1) as u64 * w as u64 / ow as u64) as u32).max(x0 + 1).min(w);
            let mut acc = [0u64; 4];
            let mut n = 0u64;
            for sy in y0..y1 {
                for sx in x0..x1 {
                    let i = ((sy * w + sx) * 4) as usize;
                    for c in 0..4 {
                        acc[c] += rgba[i + c] as u64;
                    }
                    n += 1;
                }
            }
            for c in 0..4 {
                out.push((acc[c] / n.max(1)) as u8);
            }
        }
    }
    out
}

#[cfg(windows)]
mod win {
    use super::WinInfo;
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, HDC, SRCCOPY,
    };
    use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetSystemMetrics, GetWindowLongW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        GWL_EXSTYLE, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, WS_EX_TOOLWINDOW,
    };

    const PW_RENDERFULLCONTENT: u32 = 2;

    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let list = &mut *(lparam.0 as *mut Vec<WinInfo>);
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        if (GetWindowLongW(hwnd, GWL_EXSTYLE) as u32) & WS_EX_TOOLWINDOW.0 != 0 {
            return BOOL(1);
        }
        let mut cloaked: u32 = 0;
        if DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut _, 4).is_ok() && cloaked != 0 {
            return BOOL(1);
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == std::process::id() {
            return BOOL(1); // this program's own windows are not offered (as in PowerPoint)
        }
        let mut buf = [0u16; 512];
        let n = GetWindowTextW(hwnd, &mut buf);
        if n <= 0 {
            return BOOL(1);
        }
        let title = String::from_utf16_lossy(&buf[..n as usize]);
        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return BOOL(1);
        }
        let (w, h) = (r.right - r.left, r.bottom - r.top);
        if w < 40 || h < 30 || title == "Program Manager" {
            return BOOL(1);
        }
        list.push(WinInfo { id: hwnd.0 as isize as i64, title, w, h });
        BOOL(1)
    }

    pub fn list_windows() -> Result<Vec<WinInfo>, String> {
        let mut list: Vec<WinInfo> = Vec::new();
        unsafe { EnumWindows(Some(collect), LPARAM(&mut list as *mut _ as isize)) }.map_err(|e| e.to_string())?;
        Ok(list)
    }

    /// Pixels of a memory DC's bitmap as RGBA (alpha forced opaque).
    unsafe fn read_bits(dc: HDC, bmp: windows::Win32::Graphics::Gdi::HBITMAP, w: i32, h: i32) -> Result<Vec<u8>, String> {
        let mut bi = BITMAPINFO::default();
        bi.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h, // top-down rows
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        };
        let mut px = vec![0u8; (w * h * 4) as usize];
        let lines = GetDIBits(dc, bmp, 0, h as u32, Some(px.as_mut_ptr() as *mut _), &mut bi, DIB_RGB_COLORS);
        if lines == 0 {
            return Err("GetDIBits failed".into());
        }
        for p in px.chunks_exact_mut(4) {
            p.swap(0, 2);
            p[3] = 255;
        }
        Ok(px)
    }

    pub fn capture_window(id: i64) -> Result<(u32, u32, Vec<u8>), String> {
        unsafe {
            let hwnd = HWND(id as isize as *mut _);
            let mut r = RECT::default();
            GetWindowRect(hwnd, &mut r).map_err(|e| e.to_string())?;
            let (w, h) = (r.right - r.left, r.bottom - r.top);
            if w <= 0 || h <= 0 {
                return Err("empty window".into());
            }
            let screen = GetDC(None);
            let mem = CreateCompatibleDC(Some(screen));
            let bmp = CreateCompatibleBitmap(screen, w, h);
            let old = SelectObject(mem, bmp.into());
            let ok = PrintWindow(hwnd, mem, PRINT_WINDOW_FLAGS(PW_RENDERFULLCONTENT)).as_bool();
            let res = if ok { read_bits(mem, bmp, w, h) } else { Err("PrintWindow failed".into()) };
            SelectObject(mem, old);
            let _ = DeleteObject(bmp.into());
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            Ok((w as u32, h as u32, res?))
        }
    }

    pub fn capture_screen() -> Result<(u32, u32, Vec<u8>), String> {
        unsafe {
            let (x, y) = (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN));
            let (w, h) = (GetSystemMetrics(SM_CXVIRTUALSCREEN), GetSystemMetrics(SM_CYVIRTUALSCREEN));
            if w <= 0 || h <= 0 {
                return Err("no screen".into());
            }
            let screen = GetDC(None);
            let mem = CreateCompatibleDC(Some(screen));
            let bmp = CreateCompatibleBitmap(screen, w, h);
            let old = SelectObject(mem, bmp.into());
            let res = BitBlt(mem, 0, 0, w, h, Some(screen), x, y, SRCCOPY | CAPTUREBLT).map_err(|e| e.to_string()).and_then(|_| read_bits(mem, bmp, w, h));
            SelectObject(mem, old);
            let _ = DeleteObject(bmp.into());
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            Ok((w as u32, h as u32, res?))
        }
    }
}

#[cfg(not(windows))]
mod win {
    use super::WinInfo;
    const NA: &str = "screen capture: not available on this system (use the screen picker)";
    pub fn list_windows() -> Result<Vec<WinInfo>, String> {
        Ok(Vec::new())
    }
    pub fn capture_window(_id: i64) -> Result<(u32, u32, Vec<u8>), String> {
        Err(NA.into())
    }
    pub fn capture_screen() -> Result<(u32, u32, Vec<u8>), String> {
        Err(NA.into())
    }
}

#[tauri::command]
pub async fn screen_list_windows() -> Result<Vec<WinInfo>, String> {
    tauri::async_runtime::spawn_blocking(win::list_windows).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn screen_capture_window(id: i64, max_side: Option<u32>) -> Result<Response, String> {
    let (w, h, px) = tauri::async_runtime::spawn_blocking(move || win::capture_window(id)).await.map_err(|e| e.to_string())??;
    Ok(Response::new(pack_rgba(w, h, &px, max_side)))
}

/// The whole (virtual) screen; with `hide_main` this program's windows are hidden meanwhile.
#[tauri::command]
pub async fn screen_capture_screen(app: tauri::AppHandle, hide_main: Option<bool>) -> Result<Response, String> {
    let mut hidden = Vec::new();
    if hide_main.unwrap_or(true) {
        for (_, w) in app.webview_windows() {
            if w.is_visible().unwrap_or(false) {
                let _ = w.hide();
                hidden.push(w);
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(350)).await;
    }
    let shot = tauri::async_runtime::spawn_blocking(win::capture_screen).await.map_err(|e| e.to_string());
    for w in &hidden {
        let _ = w.show();
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_focus();
    }
    let (w, h, px) = shot??;
    Ok(Response::new(pack_rgba(w, h, &px, None)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pack_keeps_or_scales() {
        let px: Vec<u8> = (0..4 * 4 * 4).map(|i| (i % 256) as u8).collect();
        let full = pack_rgba(4, 4, &px, None);
        assert_eq!(&full[0..8], &[4, 0, 0, 0, 4, 0, 0, 0]);
        assert_eq!(full.len(), 8 + 64);
        let half = pack_rgba(4, 4, &[200u8; 64], Some(2));
        assert_eq!(&half[0..8], &[2, 0, 0, 0, 2, 0, 0, 0]);
        assert!(half[8..].iter().all(|&v| v == 200));
    }
    #[test]
    fn listing_windows_does_not_fail() {
        assert!(win::list_windows().is_ok());
    }
}
