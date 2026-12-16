//! The clipboard of Windows: text, and pictures as PNG.
use myx_core::host::Clip;
use windows::core::w;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::DataExchange::*;
use windows::Win32::System::Memory::*;

const CF_BITMAP: u32 = 2;
const CF_DIB: u32 = 8;
const CF_UNICODETEXT: u32 = 13;
/// Pictures with more pixels are not carried over.
const MAX_PIXELS: usize = 1 << 26;

unsafe fn png_format() -> u32 {
    RegisterClipboardFormatW(w!("PNG"))
}

unsafe fn bytes(format: u32) -> Option<Vec<u8>> {
    let h = HGLOBAL(GetClipboardData(format).ok()?.0);
    let p = GlobalLock(h);
    if p.is_null() {
        return None;
    }
    let v = std::slice::from_raw_parts(p as *const u8, GlobalSize(h)).to_vec();
    let _ = GlobalUnlock(h);
    Some(v)
}

/// What is on the clipboard; None while another program holds it.
pub unsafe fn read(owner: HWND) -> Option<Clip> {
    // Password managers mark what nobody is to look at.
    if IsClipboardFormatAvailable(RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing"))).is_ok() {
        return Some(Clip::default());
    }
    OpenClipboard(Some(owner)).ok()?;
    let mut c = Clip::default();
    if let Some(b) = bytes(CF_UNICODETEXT) {
        let units: Vec<u16> = b.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).take_while(|u| *u != 0).collect();
        c.text = Some(String::from_utf16_lossy(&units).replace("\r\n", "\n"));
    } else {
        c.png = bytes(png_format()).or_else(|| picture());
    }
    let _ = CloseClipboard();
    Some(c)
}

unsafe fn picture() -> Option<Vec<u8>> {
    let bitmap = HBITMAP(GetClipboardData(CF_BITMAP).ok()?.0);
    let mut b = BITMAP::default();
    if GetObjectW(bitmap.into(), size_of::<BITMAP>() as i32, Some(&mut b as *mut _ as *mut _)) == 0 {
        return None;
    }
    let (w, h) = (b.bmWidth, b.bmHeight);
    if w <= 0 || h <= 0 || w as usize * h as usize > MAX_PIXELS {
        return None;
    }
    let mut info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
    let mut px = vec![0u8; (w * h * 4) as usize];
    let dc = GetDC(None);
    let rows = GetDIBits(dc, bitmap, 0, h as u32, Some(px.as_mut_ptr() as *mut _), &mut info, DIB_RGB_COLORS);
    ReleaseDC(None, dc);
    if rows == 0 {
        return None;
    }
    px.chunks_exact_mut(4).for_each(|p| {
        p.swap(0, 2);
        p[3] = 255;
    });
    let mut out = vec![];
    let mut e = png::Encoder::new(&mut out, w as u32, h as u32);
    e.set_color(png::ColorType::Rgba);
    e.set_compression(png::Compression::Fast);
    e.write_header().ok()?.write_image_data(&px).ok()?;
    Some(out)
}

unsafe fn put(format: u32, data: &[u8]) {
    let Ok(h) = GlobalAlloc(GMEM_MOVEABLE, data.len().max(1)) else { return };
    let p = GlobalLock(h);
    if p.is_null() {
        return;
    }
    std::ptr::copy_nonoverlapping(data.as_ptr(), p as *mut u8, data.len());
    let _ = GlobalUnlock(h);
    // From here on the memory is the clipboard's, unless it refuses it.
    if SetClipboardData(format, Some(HANDLE(h.0))).is_err() {
        let _ = GlobalFree(Some(h));
    }
}

pub unsafe fn write(owner: HWND, c: &Clip) -> bool {
    // Another program may look at it at this moment.
    if !(0..20).any(|_| OpenClipboard(Some(owner)).is_ok() || { std::thread::sleep(std::time::Duration::from_millis(5)); false }) {
        return false;
    }
    let _ = EmptyClipboard();
    if let Some(t) = &c.text {
        let t = t.replace("\r\n", "\n").replace('\n', "\r\n");
        let b: Vec<u8> = t.encode_utf16().chain([0]).flat_map(|u| u.to_le_bytes()).collect();
        put(CF_UNICODETEXT, &b);
    }
    if let Some(p) = &c.png {
        put(png_format(), p);
        if let Some(d) = dib(p) {
            put(CF_DIB, &d);
        }
    }
    CloseClipboard().is_ok()
}

/// A picture for programs that do not know PNG.
fn dib(data: &[u8]) -> Option<Vec<u8>> {
    let mut d = png::Decoder::new(std::io::Cursor::new(data));
    d.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut r = d.read_info().ok()?;
    let n = r.output_buffer_size().filter(|n| *n <= MAX_PIXELS * 4)?;
    let mut px = vec![0; n];
    let i = r.next_frame(&mut px).ok()?;
    let per = i.color_type.samples();
    let mut out: Vec<u8> = vec![];
    for v in [40u32, i.width, i.height, 1 | 32 << 16, 0, i.width * i.height * 4, 0, 0, 0, 0] {
        out.extend(v.to_le_bytes());
    }
    // From the last row to the first.
    for line in px[..i.buffer_size()].chunks_exact(i.line_size).rev() {
        for p in line.chunks_exact(per) {
            let (r, g, b, a) = match per {
                1 => (p[0], p[0], p[0], 255),
                2 => (p[0], p[0], p[0], p[1]),
                3 => (p[0], p[1], p[2], 255),
                _ => (p[0], p[1], p[2], p[3]),
            };
            // What can be seen through shows white.
            let on = |c: u8| (c as u32 * a as u32 / 255 + 255 - a as u32) as u8;
            out.extend([on(b), on(g), on(r), 255]);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::System::StationsAndDesktops::*;
    use windows::Win32::UI::WindowsAndMessaging::*;

    /// The clipboard belongs to a window station: in one of its own the test leaves the user's alone.
    #[test]
    fn text_and_pictures_return() {
        unsafe {
            let station = CreateWindowStationW(None, 0, 0x37f, None).expect("window station");
            let old = GetProcessWindowStation().unwrap();
            SetProcessWindowStation(station).unwrap();
            let done = std::thread::spawn(|| {
                let desk = CreateDesktopW(w!("test"), None, None, DESKTOP_CONTROL_FLAGS(0), 0x1ff, None).expect("desktop");
                SetThreadDesktop(desk).unwrap();
                let h = CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), None, WINDOW_STYLE(0), 0, 0, 1, 1, None, None, None, None).unwrap();
                let text = Clip { text: Some("가나다\nline 2 €".into()), png: None };
                assert!(write(h, &text));
                assert_eq!(read(h), Some(text));
                let mut png = vec![];
                let mut e = png::Encoder::new(&mut png, 3, 2);
                e.set_color(png::ColorType::Rgb);
                e.write_header().unwrap().write_image_data(&[255, 0, 0, 0, 255, 0, 0, 0, 255, 1, 2, 3, 4, 5, 6, 7, 8, 9]).unwrap();
                assert!(write(h, &Clip { text: None, png: Some(png.clone()) }));
                assert_eq!(read(h).unwrap().png, Some(png));
                // The same picture as other programs see it.
                OpenClipboard(Some(h)).unwrap();
                let seen = picture().expect("bitmap");
                CloseClipboard().unwrap();
                let mut r = png::Decoder::new(std::io::Cursor::new(&seen)).read_info().unwrap();
                let mut px = vec![0; r.output_buffer_size().unwrap()];
                r.next_frame(&mut px).unwrap();
                assert_eq!((px[0..4].to_vec(), px[12..16].to_vec()), (vec![255, 0, 0, 255], vec![1, 2, 3, 255]));
                let _ = DestroyWindow(h);
            })
            .join();
            SetProcessWindowStation(old).unwrap();
            assert!(done.is_ok());
        }
    }
}
