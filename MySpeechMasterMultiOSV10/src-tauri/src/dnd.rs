// package dnd: drag & drop helpers for the page (src/js/dnd/).
//   dnd_fetch      { url }                         → raw bytes of a web picture dragged from a browser (no CORS)
//   dnd_open_temp  raw bytes, header `name`        → a temp copy of an attached file, opened by the OS
//   dnd_metafile   raw EMF / WMF, header `kind`    → u32 pw | u32 ph | u32 w | u32 h | RGBA (pw × ph), Windows GDI
use std::io::Read;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::AppHandle;

const FETCH_LIMIT: u64 = 200 * 1024 * 1024;

fn body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err(crate::tr!("바이트 데이터가 필요합니다.", "Expected raw bytes.")),
    }
}
fn header(request: &Request<'_>, name: &str) -> String {
    request.headers().get(name).and_then(|v| v.to_str().ok()).map(crate::docs::decode_uri).unwrap_or_default()
}

/// Bytes of an http(s) URL (a picture dragged from a web page).
pub fn fetch(url: &str) -> Result<Vec<u8>, String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err(crate::tr!("http(s) 주소만 내려받을 수 있습니다.", "Only http(s) addresses can be downloaded."));
    }
    let agent = ureq::AgentBuilder::new().timeout(std::time::Duration::from_secs(30)).build();
    let res = agent.get(url).set("User-Agent", "Mozilla/5.0 (MySpeechMaster)").set("Accept", "image/*,*/*;q=0.8").call().map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    res.into_reader().take(FETCH_LIMIT + 1).read_to_end(&mut out).map_err(|e| e.to_string())?;
    if out.len() as u64 > FETCH_LIMIT {
        return Err(crate::tr!("파일이 너무 큽니다.", "The file is too large."));
    }
    Ok(out)
}

#[tauri::command]
pub async fn dnd_fetch(url: String) -> Result<Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || fetch(&url)).await.map_err(|e| e.to_string())??;
    Ok(Response::new(bytes))
}

/// A file name that is safe in any folder (no separators, no reserved characters).
pub fn safe_name(name: &str) -> String {
    let n: String = name.chars().map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { '_' } else { c }).collect();
    let n = n.trim().trim_matches('.').to_string();
    if n.is_empty() { "file".into() } else { n }
}

#[tauri::command]
pub async fn dnd_open_temp(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let bytes = body(&request)?;
    let name = safe_name(&header(&request, "name"));
    let dir = std::env::temp_dir().join("MySpeechMaster-attachments").join(format!("{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    app.opener().open_path(path.to_string_lossy().to_string(), None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn dnd_metafile(request: Request<'_>) -> Result<Response, String> {
    let bytes = body(&request)?;
    let kind = header(&request, "kind");
    let out = tauri::async_runtime::spawn_blocking(move || render_metafile(&bytes, &kind)).await.map_err(|e| e.to_string())??;
    Ok(Response::new(out))
}

/// Logical size (px at 96 dpi) of a placeable WMF header, if any.
pub fn wmf_placeable_size(b: &[u8]) -> Option<(u32, u32)> {
    if b.len() < 22 || u32::from_le_bytes([b[0], b[1], b[2], b[3]]) != 0x9AC6_CDD7 {
        return None;
    }
    let i16at = |p: usize| i16::from_le_bytes([b[p], b[p + 1]]) as i32;
    let (l, t, r, bt) = (i16at(6), i16at(8), i16at(10), i16at(12));
    let inch = u16::from_le_bytes([b[14], b[15]]).max(1) as f64;
    let w = ((r - l).abs() as f64 / inch * 96.0).round() as u32;
    let h = ((bt - t).abs() as f64 / inch * 96.0).round() as u32;
    (w > 0 && h > 0).then_some((w, h))
}

/// Pixel size to render a w × h picture at: small pictures twice as sharp, never above 4000 px.
pub fn render_size(w: u32, h: u32) -> (u32, u32) {
    let m = w.max(h).max(1) as f64;
    let k = if m < 1200.0 { (2400.0 / m).min(2.0) } else { (4000.0 / m).min(1.0) };
    (((w as f64) * k).round().max(1.0) as u32, ((h as f64) * k).round().max(1.0) as u32)
}

#[cfg(windows)]
fn render_metafile(bytes: &[u8], kind: &str) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::System::DataExchange::{SetWinMetaFileBits, METAFILEPICT};
    unsafe {
        let is_wmf = kind == "wmf" || wmf_placeable_size(bytes).is_some();
        let mut logical: Option<(u32, u32)> = None;
        let emf = if is_wmf {
            let (data, pict) = match wmf_placeable_size(bytes) {
                Some((w, h)) => {
                    logical = Some((w, h));
                    let pict = METAFILEPICT { mm: 8 /* MM_ANISOTROPIC */, xExt: (w as f64 * 2540.0 / 96.0) as i32, yExt: (h as f64 * 2540.0 / 96.0) as i32, hMF: Default::default() };
                    (&bytes[22..], Some(pict))
                }
                None => (bytes, None),
            };
            SetWinMetaFileBits(data, None, pict.as_ref().map(|p| p as *const METAFILEPICT))
        } else {
            SetEnhMetaFileBits(bytes)
        };
        if emf.is_invalid() {
            return Err(crate::tr!("메타파일을 읽지 못했습니다.", "The metafile could not be read."));
        }
        let mut hdr = ENHMETAHEADER::default();
        GetEnhMetaFileHeader(emf, std::mem::size_of::<ENHMETAHEADER>() as u32, Some(&mut hdr));
        if logical.is_none() {
            let f = hdr.rclFrame; // 0.01 mm
            let (fw, fh) = (((f.right - f.left) as f64 / 2540.0 * 96.0).round(), ((f.bottom - f.top) as f64 / 2540.0 * 96.0).round());
            let b = hdr.rclBounds;
            logical = if fw >= 1.0 && fh >= 1.0 { Some((fw as u32, fh as u32)) } else if b.right > b.left && b.bottom > b.top { Some(((b.right - b.left) as u32, (b.bottom - b.top) as u32)) } else { Some((800, 600)) };
        }
        let (lw, lh) = logical.unwrap();
        let (pw, ph) = render_size(lw.min(20000), lh.min(20000));
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, pw as i32, ph as i32);
        ReleaseDC(None, screen);
        let old = SelectObject(dc, bmp.into());
        let rect = RECT { left: 0, top: 0, right: pw as i32, bottom: ph as i32 };
        // drawn on white and on black: the difference gives the transparency of the background
        let mut planes = Vec::new();
        for rop in [WHITENESS, BLACKNESS] {
            let _ = PatBlt(dc, 0, 0, pw as i32, ph as i32, rop);
            SetStretchBltMode(dc, HALFTONE);
            let _ = PlayEnhMetaFile(dc, emf, &rect);
            let mut bi = BITMAPINFO::default();
            bi.bmiHeader = BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: pw as i32, biHeight: -(ph as i32), biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() };
            let mut px = vec![0u8; (pw * ph * 4) as usize];
            GetDIBits(dc, bmp, 0, ph, Some(px.as_mut_ptr() as *mut _), &mut bi, DIB_RGB_COLORS);
            planes.push(px);
        }
        SelectObject(dc, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(dc);
        let _ = DeleteEnhMetaFile(Some(emf));
        let mut out = Vec::with_capacity(16 + (pw * ph * 4) as usize);
        for v in [pw, ph, lw, lh] {
            out.extend_from_slice(&v.to_le_bytes());
        }
        out.extend(compose_alpha(&planes[0], &planes[1]));
        Ok(out)
    }
}
#[cfg(not(windows))]
fn render_metafile(_bytes: &[u8], _kind: &str) -> Result<Vec<u8>, String> {
    Err(crate::tr!("EMF/WMF 그림은 Windows에서만 바꿀 수 있습니다.", "EMF / WMF pictures can be converted on Windows only."))
}

/// BGRA drawn on white and on black → RGBA with the background made transparent.
pub fn compose_alpha(white: &[u8], black: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; white.len()];
    for i in (0..white.len()).step_by(4) {
        let diff = (white[i + 1] as i32 - black[i + 1] as i32).clamp(0, 255);
        let a = (255 - diff) as u8;
        let un = |c: u8| if a == 0 { 0 } else { ((c as u32 * 255 + a as u32 / 2) / a as u32).min(255) as u8 };
        out[i] = un(black[i + 2]);
        out[i + 1] = un(black[i + 1]);
        out[i + 2] = un(black[i]);
        out[i + 3] = a;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dnd_safe_names_and_sizes() {
        assert_eq!(safe_name("a/b:c?.pdf"), "a_b_c_.pdf");
        assert_eq!(safe_name("  "), "file");
        assert_eq!(render_size(100, 50), (200, 100));
        assert_eq!(render_size(8000, 4000), (4000, 2000));
        let mut hdr = vec![0xD7, 0xCD, 0xC6, 0x9A, 0, 0, 0, 0, 0, 0, 0xA0, 0x05, 0xD0, 0x02, 0xA0, 0x05];
        hdr.resize(22, 0);
        assert_eq!(wmf_placeable_size(&hdr), Some((96, 48))); // 1440 × 720 twips at 1440 per inch
    }
    #[test]
    fn dnd_alpha_from_white_and_black() {
        // opaque red pixel, then a fully transparent one
        let white = [0, 0, 255, 255, 255, 255, 255, 255];
        let black = [0, 0, 255, 255, 0, 0, 0, 255];
        let out = compose_alpha(&white, &black);
        assert_eq!(&out[0..4], &[255, 0, 0, 255]);
        assert_eq!(out[7], 0);
    }
    #[test]
    fn dnd_fetch_rejects_other_schemes() {
        assert!(fetch("file:///c:/x.png").is_err());
    }
    #[cfg(windows)]
    #[test]
    fn dnd_emf_renders() {
        // a tiny EMF made by GDI: a filled rectangle
        use windows::Win32::Foundation::RECT;
        use windows::Win32::Graphics::Gdi::*;
        unsafe {
            let frame = RECT { left: 0, top: 0, right: 2540, bottom: 1270 }; // 1 × 0.5 inch
            let dc = CreateEnhMetaFileW(None, None, Some(&frame), None);
            let brush = CreateSolidBrush(windows::Win32::Foundation::COLORREF(0x0000FF));
            let r = RECT { left: 0, top: 0, right: 40, bottom: 20 };
            FillRect(dc, &r, brush);
            let emf = CloseEnhMetaFile(dc);
            let n = GetEnhMetaFileBits(emf, None);
            let mut buf = vec![0u8; n as usize];
            GetEnhMetaFileBits(emf, Some(&mut buf));
            let _ = DeleteEnhMetaFile(Some(emf));
            let _ = DeleteObject(brush.into());
            let out = render_metafile(&buf, "emf").unwrap();
            let pw = u32::from_le_bytes(out[0..4].try_into().unwrap());
            let lw = u32::from_le_bytes(out[8..12].try_into().unwrap());
            assert_eq!(lw, 96);
            assert_eq!(pw, 192);
            assert_eq!(out[16 + 0], 255); // red, top-left pixel
            assert_eq!(out[16 + 3], 255);
        }
    }
}
