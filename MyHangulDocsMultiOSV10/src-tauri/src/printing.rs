//! Printing without a dialog: the print window (src/windows/print.js) chose the printer and all the rest, and
//! sends each sheet as a picture as sharp as the printer needs. Windows: straight to the printer's driver.
//! macOS and Linux: the sheets become one PDF file for `lp`.
//! `MYHANGULDOCS_PRINT_DIR` (tests) names a folder that takes the sheets instead of a printer.
use crate::{blocking, say, R};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex};

#[derive(Serialize)]
pub struct Printers {
    printers: Vec<String>,
    /// The one the system uses when nobody chooses.
    usual: String,
}
#[derive(Serialize)]
pub struct About {
    /// It writes files: the page asks where to and writes a PDF itself.
    file: bool,
}
#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct Job {
    printer: String,
    name: String,
    copies: u16,
    collate: bool,
    color: bool,
    /// one, long or short
    duplex: String,
    dpi: u32,
    width_mm: f64,
    height_mm: f64,
}

/// A sheet: red, green and blue of each dot, the first row on top.
struct Sheet {
    width: usize,
    height: usize,
    rgb: Vec<u8>,
    size_mm: (f64, f64),
}
fn decode(png: &[u8], size_mm: (f64, f64), color: bool) -> R<Sheet> {
    let mut decoder = png::Decoder::new(png);
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(say)?;
    let mut raw = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut raw).map_err(say)?;
    let step = info.color_type.samples();
    let mut rgb = Vec::with_capacity(info.width as usize * info.height as usize * 3);
    for p in raw[..info.buffer_size()].chunks_exact(step) {
        let (c, alpha) = match step {
            1 => ([p[0]; 3], 255),
            2 => ([p[0]; 3], p[1]),
            3 => ([p[0], p[1], p[2]], 255),
            _ => ([p[0], p[1], p[2]], p[3]),
        };
        // On white paper, in greys where no colour is wanted.
        let c = if alpha == 255 { c } else { c.map(|v| ((u32::from(v) * u32::from(alpha) + 255 * (255 - u32::from(alpha))) / 255) as u8) };
        rgb.extend(if color { c } else { [((u32::from(c[0]) * 299 + u32::from(c[1]) * 587 + u32::from(c[2]) * 114) / 1000) as u8; 3] });
    }
    Ok(Sheet { width: info.width as usize, height: info.height as usize, rgb, size_mm })
}

/// Where the sheets of a job go.
trait Out {
    fn sheet(&mut self, sheet: Sheet) -> R<()>;
    /// `keep`: print what came; otherwise forget it.
    fn end(&mut self, keep: bool) -> R<()>;
}

/// The tests' printer: a folder.
struct Folder {
    dir: PathBuf,
    sheets: usize,
}
impl Folder {
    fn new(dir: PathBuf, job: &Job) -> R<Self> {
        std::fs::create_dir_all(&dir).map_err(say)?;
        std::fs::write(dir.join("job.json"), serde_json::to_vec_pretty(job).map_err(say)?).map_err(say)?;
        Ok(Self { dir, sheets: 0 })
    }
}
impl Out for Folder {
    fn sheet(&mut self, s: Sheet) -> R<()> {
        self.sheets += 1;
        let file = std::fs::File::create(self.dir.join(format!("sheet-{}.png", self.sheets))).map_err(say)?;
        let mut encoder = png::Encoder::new(std::io::BufWriter::new(file), s.width as u32, s.height as u32);
        encoder.set_color(png::ColorType::Rgb);
        encoder.write_header().map_err(say)?.write_image_data(&s.rgb).map_err(say)
    }
    fn end(&mut self, keep: bool) -> R<()> {
        std::fs::write(self.dir.join(if keep { "printed" } else { "stopped" }), self.sheets.to_string()).map_err(say)
    }
}

fn open(job: &Job) -> R<Box<dyn Out>> {
    match std::env::var_os("MYHANGULDOCS_PRINT_DIR") {
        Some(dir) => Ok(Box::new(Folder::new(dir.into(), job)?)),
        None => system::open(job),
    }
}

// ───────────── jobs: each on a thread of its own, since a printer's drawing surface stays on the thread that made it

enum Say {
    Sheet(Vec<u8>, (f64, f64), mpsc::Sender<R<()>>),
    End(bool, mpsc::Sender<R<()>>),
}
static JOBS: Mutex<Option<HashMap<u64, mpsc::Sender<Say>>>> = Mutex::new(None);
static NEXT: AtomicU64 = AtomicU64::new(1);
fn jobs<T>(f: impl FnOnce(&mut HashMap<u64, mpsc::Sender<Say>>) -> T) -> T {
    f(JOBS.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new))
}

fn begin(job: Job) -> R<u64> {
    let (ready, started) = mpsc::channel();
    let (tell, hear) = mpsc::channel();
    std::thread::spawn(move || {
        let mut out = match open(&job) {
            Ok(out) => {
                let _ = ready.send(Ok(()));
                out
            }
            Err(e) => {
                let _ = ready.send(Err(e));
                return;
            }
        };
        for said in hear {
            match said {
                Say::Sheet(png, size, answer) => {
                    let _ = answer.send(decode(&png, size, job.color).and_then(|s| out.sheet(s)));
                }
                Say::End(keep, answer) => {
                    let _ = answer.send(out.end(keep));
                    return;
                }
            }
        }
        // Whoever printed is gone.
        let _ = out.end(false);
    });
    started.recv().map_err(say)??;
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    jobs(|j| j.insert(id, tell));
    Ok(id)
}
fn ask(to: Option<mpsc::Sender<Say>>, what: impl FnOnce(mpsc::Sender<R<()>>) -> Say) -> R<()> {
    let (tell, hear) = mpsc::channel();
    to.ok_or("no such print job")?.send(what(tell)).map_err(|_| "the print job has ended")?;
    hear.recv().map_err(|_| "the print job has ended")?
}

/// Off the main thread: with network printers it takes seconds.
#[tauri::command]
pub async fn printers() -> R<Printers> {
    blocking(|| match std::env::var_os("MYHANGULDOCS_PRINT_DIR") {
        Some(_) => Ok(Printers { printers: vec!["Test printer".into()], usual: "Test printer".into() }),
        None => Ok(system::printers()),
    })
    .await
}
#[tauri::command]
pub async fn printer_info(printer: String) -> R<About> {
    blocking(move || Ok(About { file: std::env::var_os("MYHANGULDOCS_PRINT_DIR").is_none() && system::writes_files(&printer) })).await
}
#[tauri::command]
pub async fn print_begin(job: Job) -> R<u64> {
    blocking(move || begin(job)).await
}
#[tauri::command]
pub async fn print_sheet(id: u64, png: String, width_mm: f64, height_mm: f64) -> R<()> {
    use base64::Engine;
    blocking(move || {
        let png = base64::engine::general_purpose::STANDARD.decode(png).map_err(say)?;
        ask(jobs(|j| j.get(&id).cloned()), |answer| Say::Sheet(png, (width_mm, height_mm), answer))
    })
    .await
}
#[tauri::command]
pub async fn print_end(id: u64, keep: bool) -> R<()> {
    blocking(move || ask(jobs(|j| j.remove(&id)), |answer| Say::End(keep, answer))).await
}

/// Sheets of common sizes have a number; the rest are told by their measures.
#[cfg_attr(not(windows), allow(dead_code))]
fn paper_number(w: f64, h: f64) -> Option<i16> {
    const KNOWN: [(i16, f64, f64); 8] = [(8, 297.0, 420.0), (9, 210.0, 297.0), (11, 148.0, 210.0), (70, 105.0, 148.0), (12, 257.0, 364.0), (13, 182.0, 257.0), (1, 215.9, 279.4), (5, 215.9, 355.6)];
    let (w, h) = (w.min(h), w.max(h));
    KNOWN.iter().find(|(_, a, b)| (w - a).abs() < 1.5 && (h - b).abs() < 1.5).map(|k| k.0)
}

#[cfg(windows)]
mod system {
    use super::*;
    use windows::core::{HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::Graphics::Printing::*;
    use windows::Win32::Storage::Xps::{AbortDoc, DeviceCapabilitiesW, EndDoc, EndPage, StartDocW, StartPage, DC_COLLATE, DC_COPIES, DOCINFOW, PRINTER_DEVICE_CAPABILITIES};

    pub fn printers() -> Printers {
        let mut names = Vec::new();
        // SAFETY: the system fills a buffer of the size it asked for; the records in it are read while it lives.
        unsafe {
            let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
            let (mut needed, mut count) = (0u32, 0u32);
            let _ = EnumPrintersW(flags, PCWSTR::null(), 4, None, &mut needed, &mut count);
            if needed > 0 {
                let mut buffer = vec![0u64; (needed as usize).div_ceil(8)];
                let bytes = std::slice::from_raw_parts_mut(buffer.as_mut_ptr().cast::<u8>(), needed as usize);
                if EnumPrintersW(flags, PCWSTR::null(), 4, Some(bytes), &mut needed, &mut count).is_ok() {
                    let records = std::slice::from_raw_parts(buffer.as_ptr().cast::<PRINTER_INFO_4W>(), count as usize);
                    names.extend(records.iter().filter_map(|r| r.pPrinterName.to_string().ok()));
                }
            }
            let mut length = 1024u32;
            let mut wide = vec![0u16; length as usize];
            let usual = if GetDefaultPrinterW(Some(PWSTR(wide.as_mut_ptr())), &mut length).as_bool() { String::from_utf16_lossy(&wide[..(length as usize).saturating_sub(1)]) } else { String::new() };
            names.sort_by_key(|name| name.to_lowercase());
            Printers { printers: names, usual }
        }
    }

    struct Printer(PRINTER_HANDLE);
    impl Printer {
        fn open(name: &str) -> R<Self> {
            let mut handle = PRINTER_HANDLE::default();
            // SAFETY: the name lives through the call; the handle is closed on drop.
            unsafe { OpenPrinterW(&HSTRING::from(name), &mut handle, None) }.map_err(|e| format!("{name}: {}", e.message()))?;
            Ok(Self(handle))
        }
    }
    impl Drop for Printer {
        fn drop(&mut self) {
            // SAFETY: opened above, closed once.
            let _ = unsafe { ClosePrinter(self.0) };
        }
    }

    fn port_of(name: &str) -> Option<String> {
        let printer = Printer::open(name).ok()?;
        let mut needed = 0u32;
        // SAFETY: as in `printers`.
        unsafe {
            let _ = GetPrinterW(printer.0, 2, None, &mut needed);
            let mut buffer = vec![0u64; (needed as usize).div_ceil(8).max(1)];
            let bytes = std::slice::from_raw_parts_mut(buffer.as_mut_ptr().cast::<u8>(), needed as usize);
            GetPrinterW(printer.0, 2, Some(bytes), &mut needed).ok()?;
            (*buffer.as_ptr().cast::<PRINTER_INFO_2W>()).pPortName.to_string().ok()
        }
    }
    pub fn writes_files(name: &str) -> bool {
        port_of(name).is_some_and(|p| matches!(p.to_uppercase().as_str(), "PORTPROMPT:" | "FILE:"))
    }

    /// The driver's settings with ours in them.
    struct Settings {
        name: HSTRING,
        printer: Printer,
        mode: Vec<u64>,
    }
    impl Settings {
        fn mode(&mut self) -> &mut DEVMODEW {
            // SAFETY: the buffer is as long as the driver asked for, and aligned.
            unsafe { &mut *self.mode.as_mut_ptr().cast::<DEVMODEW>() }
        }
        /// The driver looks over what was set and corrects what it cannot do.
        fn agree(&mut self) -> R<()> {
            let at = self.mode.as_mut_ptr().cast::<DEVMODEW>();
            // SAFETY: in and out may be the same buffer.
            let r = unsafe { DocumentPropertiesW(None, self.printer.0, &self.name, Some(at), Some(at), (DM_IN_BUFFER | DM_OUT_BUFFER).0) };
            if r < 0 { Err("the printer does not take these settings".into()) } else { Ok(()) }
        }
        fn paper(&mut self, (w, h): (f64, f64)) {
            let m = self.mode();
            let wide = w > h;
            // SAFETY: the printer's side of the union is the one in use.
            let p = unsafe { &mut m.Anonymous1.Anonymous1 };
            p.dmOrientation = if wide { DMORIENT_LANDSCAPE as i16 } else { DMORIENT_PORTRAIT as i16 };
            m.dmFields |= DM_ORIENTATION | DM_PAPERSIZE;
            match paper_number(w, h) {
                Some(n) => {
                    p.dmPaperSize = n;
                    m.dmFields &= !(DM_PAPERWIDTH | DM_PAPERLENGTH);
                }
                None => {
                    p.dmPaperSize = DMPAPER_USER as i16;
                    p.dmPaperWidth = (w.min(h) * 10.0).round() as i16;
                    p.dmPaperLength = (w.max(h) * 10.0).round() as i16;
                    m.dmFields |= DM_PAPERWIDTH | DM_PAPERLENGTH;
                }
            }
        }
        fn can(&self, what: PRINTER_DEVICE_CAPABILITIES) -> i32 {
            // SAFETY: only a number is asked for.
            unsafe { DeviceCapabilitiesW(&self.name, PCWSTR::null(), what, None, None) }
        }
    }
    fn settings(job: &Job) -> R<Settings> {
        let printer = Printer::open(&job.printer)?;
        let name = HSTRING::from(job.printer.as_str());
        // SAFETY: first the size, then a buffer of it.
        let size = unsafe { DocumentPropertiesW(None, printer.0, &name, None, None, 0) };
        if size <= 0 { return Err(format!("{}: no settings", job.printer)) }
        let mut s = Settings { name, printer, mode: vec![0u64; (size as usize).div_ceil(8)] };
        let at = s.mode.as_mut_ptr().cast::<DEVMODEW>();
        // SAFETY: as above.
        if unsafe { DocumentPropertiesW(None, s.printer.0, &s.name, Some(at), None, DM_OUT_BUFFER.0) } < 0 { return Err(format!("{}: no settings", job.printer)) }
        s.paper((job.width_mm, job.height_mm));
        let m = s.mode();
        m.dmColor = if job.color { DMCOLOR_COLOR } else { DMCOLOR_MONOCHROME };
        m.dmDuplex = match job.duplex.as_str() { "long" => DMDUP_VERTICAL, "short" => DMDUP_HORIZONTAL, _ => DMDUP_SIMPLEX };
        m.dmFields |= DM_COLOR | DM_DUPLEX;
        Ok(s)
    }

    struct Paper {
        dc: HDC,
        settings: Settings,
        now: (f64, f64),
        /// How often each sheet is sent, and how often all of them.
        each: u16,
        again: u16,
        kept: Vec<Sheet>,
        /// Begun and not ended yet.
        begun: bool,
    }
    pub fn open(job: &Job) -> R<Box<dyn Out>> {
        let mut s = settings(job)?;
        let copies = job.copies.max(1);
        // The printer makes the copies when it can, in the order that is wanted.
        let own = copies > 1 && s.can(DC_COPIES) >= i32::from(copies) && (!job.collate || s.can(DC_COLLATE) == 1);
        {
            let m = s.mode();
            m.Anonymous1.Anonymous1.dmCopies = if own { copies as i16 } else { 1 };
            m.dmCollate = if job.collate { DMCOLLATE_TRUE } else { DMCOLLATE_FALSE };
            m.dmFields |= DM_COPIES | DM_COLLATE;
        }
        s.agree()?;
        // SAFETY: the settings live as long as the drawing surface; every handle is given back on drop.
        let dc = unsafe { CreateDCW(PCWSTR::null(), &s.name, PCWSTR::null(), Some(s.mode.as_ptr().cast())) };
        if dc.is_invalid() { return Err(format!("{}: cannot be used", job.printer)) }
        let mut p = Paper { dc, settings: s, now: (job.width_mm, job.height_mm), each: 1, again: 1, kept: vec![], begun: true };
        if !own { if job.collate { p.again = copies } else { p.each = copies } }
        let title = HSTRING::from(job.name.as_str());
        let info = DOCINFOW { cbSize: size_of::<DOCINFOW>() as i32, lpszDocName: PCWSTR(title.as_ptr()), ..Default::default() };
        // SAFETY: the title lives through the call.
        if unsafe { StartDocW(p.dc, &info) } <= 0 { p.begun = false; return Err(format!("{}: the job was not taken", job.printer)) }
        Ok(Box::new(p))
    }
    impl Paper {
        fn draw(&mut self, s: &Sheet) -> R<()> {
            if (s.size_mm.0 - self.now.0).abs() > 0.5 || (s.size_mm.1 - self.now.1).abs() > 0.5 {
                self.now = s.size_mm;
                self.settings.paper(s.size_mm);
                self.settings.agree()?;
                // SAFETY: between two pages the surface may take new settings.
                unsafe { ResetDCW(self.dc, self.settings.mode.as_ptr().cast()) };
            }
            let stride = (s.width * 3).next_multiple_of(4);
            // SAFETY: the rows given to each call are inside `rows`; the header tells their number.
            unsafe {
                if StartPage(self.dc) <= 0 { return Err("the printer did not take the page".into()) }
                let cap = |i| f64::from(GetDeviceCaps(Some(self.dc), i));
                let (kx, ky) = (cap(LOGPIXELSX) / 25.4, cap(LOGPIXELSY) / 25.4);
                let (left, top) = (cap(PHYSICALOFFSETX), cap(PHYSICALOFFSETY));
                let (w, h) = (s.size_mm.0 * kx, s.size_mm.1 * ky);
                SetStretchBltMode(self.dc, HALFTONE);
                let _ = SetBrushOrgEx(self.dc, 0, 0, None);
                // In bands: some drivers do not take a whole sheet at once.
                let mut y = 0;
                while y < s.height {
                    let n = 512.min(s.height - y);
                    let mut rows = vec![0u8; stride * n];
                    let mut ink = false;
                    for (r, row) in rows.chunks_exact_mut(stride).enumerate() {
                        let from = &s.rgb[(y + r) * s.width * 3..][..s.width * 3];
                        ink |= from.iter().any(|v| *v != 255);
                        for (to, c) in row.chunks_exact_mut(3).zip(from.chunks_exact(3)) { to.copy_from_slice(&[c[2], c[1], c[0]]) }
                    }
                    if ink {
                        let header = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: s.width as i32, biHeight: -(n as i32), biPlanes: 1, biBitCount: 24, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
                        let at = |row: usize| (row as f64 * h / s.height as f64 - top).round() as i32;
                        if StretchDIBits(self.dc, (-left).round() as i32, at(y), w.round() as i32, at(y + n) - at(y), 0, 0, s.width as i32, n as i32, Some(rows.as_ptr().cast()), &header, DIB_RGB_COLORS, SRCCOPY) == 0 { return Err("the printer did not take the picture of the page".into()) }
                    }
                    y += n;
                }
                if EndPage(self.dc) <= 0 { return Err("the printer did not finish the page".into()) }
            }
            Ok(())
        }
    }
    impl Out for Paper {
        fn sheet(&mut self, s: Sheet) -> R<()> {
            for _ in 0..self.each { self.draw(&s)? }
            if self.again > 1 { self.kept.push(s) }
            Ok(())
        }
        fn end(&mut self, keep: bool) -> R<()> {
            self.begun = false;
            let kept = std::mem::take(&mut self.kept);
            let r = if keep { (1..self.again).try_for_each(|_| kept.iter().try_for_each(|s| self.draw(s))) } else { Err(String::new()) };
            // SAFETY: the job was begun in `open`.
            unsafe {
                if r.is_err() { AbortDoc(self.dc); return if keep { r } else { Ok(()) } }
                if EndDoc(self.dc) <= 0 { return Err("the printer did not finish the job".into()) }
            }
            Ok(())
        }
    }
    impl Drop for Paper {
        fn drop(&mut self) {
            // SAFETY: made in `open`, given back once.
            unsafe {
                if self.begun { AbortDoc(self.dc); }
                let _ = DeleteDC(self.dc);
            }
        }
    }

    #[cfg(test)]
    mod tests {
        /// Nothing is printed: only what the drivers of this computer tell.
        #[test]
        fn the_printers_of_this_computer_tell_about_themselves() {
            let p = super::printers();
            assert!(p.usual.is_empty() || p.printers.contains(&p.usual));
            for name in &p.printers { if name.contains("PDF") { assert!(super::writes_files(name) || super::port_of(name).is_some(), "{name}") } }
            assert!(!super::writes_files("no such printer"));
        }
    }
}

#[cfg(not(windows))]
mod system {
    use super::*;
    use std::path::Path;
    use std::process::Command;

    fn told(program: &str, args: &[&str]) -> String {
        Command::new(program).args(args).env("LC_ALL", "C").output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default()
    }
    pub fn printers() -> Printers {
        let mut printers: Vec<String> = told("lpstat", &["-e"]).lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();
        printers.sort_by_key(|n| n.to_lowercase());
        let usual = told("lpstat", &["-d"]).split_once(':').map(|(_, n)| n.trim().to_string()).unwrap_or_default();
        Printers { printers, usual }
    }
    pub fn writes_files(_: &str) -> bool { false }

    struct Lp { job: Job, pages: super::Pdf }
    pub fn open(job: &Job) -> R<Box<dyn Out>> { Ok(Box::new(Lp { job: job.clone(), pages: super::Pdf::default() })) }
    impl Out for Lp {
        fn sheet(&mut self, s: Sheet) -> R<()> {
            let mut z = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::fast());
            std::io::Write::write_all(&mut z, &s.rgb).map_err(say)?;
            self.pages.page(&s, &z.finish().map_err(say)?);
            Ok(())
        }
        fn end(&mut self, keep: bool) -> R<()> {
            if !keep { return Ok(()) }
            let file = std::env::temp_dir().join(format!("myhanguldocs-{}-{}.pdf", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
            std::fs::write(&file, std::mem::take(&mut self.pages).finish()).map_err(say)?;
            let r = lp(&self.job, &file);
            let _ = std::fs::remove_file(&file);
            r
        }
    }
    fn lp(job: &Job, file: &Path) -> R<()> {
        let (w, h) = (job.width_mm.min(job.height_mm).round(), job.width_mm.max(job.height_mm).round());
        let sides = match job.duplex.as_str() { "long" => "two-sided-long-edge", "short" => "two-sided-short-edge", _ => "one-sided" };
        let mut c = Command::new("lp");
        c.args(["-d", &job.printer, "-n", &job.copies.max(1).to_string(), "-t", &job.name]);
        for o in [format!("media=Custom.{w}x{h}mm"), format!("sides={sides}"), format!("print-color-mode={}", if job.color { "color" } else { "monochrome" }), format!("collate={}", job.collate), "fit-to-page=false".into()] { c.args(["-o", &o]); }
        let o = c.arg("--").arg(file).output().map_err(say)?;
        if o.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&o.stderr).trim().to_string()) }
    }
}

/// Pages that are one picture each, as a PDF file.
#[cfg(any(test, not(windows)))]
#[derive(Default)]
struct Pdf { body: Vec<u8>, at: Vec<usize>, pages: Vec<usize> }
#[cfg(any(test, not(windows)))]
impl Pdf {
    fn object(&mut self, text: &str, data: Option<&[u8]>) -> usize {
        if self.body.is_empty() { self.body.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"); self.at = vec![0, 0]; }
        self.at.push(self.body.len());
        let n = self.at.len();
        self.body.extend_from_slice(format!("{n} 0 obj\n{text}\n").as_bytes());
        if let Some(d) = data { self.body.extend_from_slice(b"stream\n"); self.body.extend_from_slice(d); self.body.extend_from_slice(b"\nendstream\n"); }
        self.body.extend_from_slice(b"endobj\n");
        n
    }
    fn page(&mut self, s: &Sheet, packed: &[u8]) {
        let (w, h) = (s.size_mm.0 / 25.4 * 72.0, s.size_mm.1 / 25.4 * 72.0);
        let image = self.object(&format!("<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length {} >>", s.width, s.height, packed.len()), Some(packed));
        let draw = format!("q {w:.2} 0 0 {h:.2} 0 0 cm /I Do Q");
        let content = self.object(&format!("<< /Length {} >>", draw.len()), Some(draw.as_bytes()));
        let page = self.object(&format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w:.2} {h:.2}] /Resources << /XObject << /I {image} 0 R >> >> /Contents {content} 0 R >>"), None);
        self.pages.push(page);
    }
    fn finish(mut self) -> Vec<u8> {
        let kids: Vec<String> = self.pages.iter().map(|p| format!("{p} 0 R")).collect();
        for (i, text) in ["<< /Type /Catalog /Pages 2 0 R >>".to_string(), format!("<< /Type /Pages /Kids [{}] /Count {} >>", kids.join(" "), kids.len())].iter().enumerate() {
            self.at[i] = self.body.len();
            self.body.extend_from_slice(format!("{} 0 obj\n{text}\nendobj\n", i + 1).as_bytes());
        }
        let start = self.body.len();
        self.body.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", self.at.len() + 1).as_bytes());
        for a in &self.at { self.body.extend_from_slice(format!("{a:010} 00000 n \n").as_bytes()) }
        self.body.extend_from_slice(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n", self.at.len() + 1).as_bytes());
        self.body
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(color: png::ColorType, dots: &[u8]) -> Vec<u8> {
        let mut out = vec![];
        let mut e = png::Encoder::new(&mut out, 2, 1);
        e.set_color(color);
        e.write_header().unwrap().write_image_data(dots).unwrap();
        out
    }
    #[test]
    fn a_sheet_is_read_on_white_and_in_greys() {
        let png = picture(png::ColorType::Rgba, &[255, 0, 0, 255, 0, 0, 0, 0]);
        assert_eq!(decode(&png, (1.0, 1.0), true).unwrap().rgb, [255, 0, 0, 255, 255, 255]);
        assert_eq!(decode(&png, (1.0, 1.0), false).unwrap().rgb, [76, 76, 76, 255, 255, 255]);
        assert_eq!(decode(&picture(png::ColorType::Grayscale, &[7, 9]), (1.0, 1.0), true).unwrap().rgb, [7, 7, 7, 9, 9, 9]);
        assert!(decode(b"no picture", (1.0, 1.0), true).is_err());
    }
    #[test]
    fn a_job_ends_as_it_was_told() {
        let d = tempfile::tempdir().unwrap();
        let job = Job { printer: "p".into(), name: "문서".into(), copies: 2, collate: true, color: true, duplex: "one".into(), dpi: 150, width_mm: 210.0, height_mm: 297.0 };
        let mut f = Folder::new(d.path().join("out"), &job).unwrap();
        f.sheet(decode(&picture(png::ColorType::Rgb, &[1, 2, 3, 4, 5, 6]), (210.0, 297.0), true).unwrap()).unwrap();
        f.end(true).unwrap();
        assert_eq!(std::fs::read_to_string(d.path().join("out/printed")).unwrap(), "1");
        assert!(ask(None, |a| Say::End(true, a)).is_err());
    }
    #[test]
    fn papers_have_their_numbers() {
        assert_eq!((paper_number(210.0, 297.0), paper_number(297.0, 210.0), paper_number(100.0, 100.0)), (Some(9), Some(9), None));
    }
    #[test]
    fn the_file_for_lp_is_a_pdf() {
        let s = Sheet { width: 1, height: 1, rgb: vec![0; 3], size_mm: (210.0, 297.0) };
        let mut p = Pdf::default();
        p.page(&s, b"x");
        p.page(&s, b"y");
        let b = p.finish();
        let t = String::from_utf8_lossy(&b);
        assert!(t.starts_with("%PDF-1.4") && t.contains("/Count 2") && t.contains("[0 0 595.28 841.89]"));
        let start: usize = t.rsplit("startxref\n").next().unwrap().lines().next().unwrap().parse().unwrap();
        assert_eq!(&b[start..start + 4], b"xref");
    }
}
