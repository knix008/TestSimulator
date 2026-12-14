// Printing straight to a printer chosen in the app's own print window — no
// second, system print window. The renderer composes every finished sheet
// (paper size, margins, pages per sheet, scale, black and white) as one JPEG at
// a known dpi, so what the preview shows is what prints; here each sheet is
// laid over the whole physical paper, and the paper size, two-sided printing,
// colour and orientation are handed to the printer driver.
//   Windows:       GDI — a printer DC with those settings in its DEVMODE
//   macOS / Linux: CUPS `lp` with the same files and the matching -o options
use serde::Serialize;

/// What print_pages returns when the user cancelled a dialog the printer
/// driver opened itself ("Print to PDF" asks for a file name). Not an error.
pub const CANCELLED: &str = "PRINT_CANCELLED";

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
pub struct Printers {
  pub printers: Vec<String>,
  pub default: Option<String>,
}

/// A paper size in millimetres, portrait (width <= height).
#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
pub struct PaperMm {
  pub width: f64,
  pub height: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Duplex {
  #[default]
  Off,
  /// Flip on the long edge (book style).
  Long,
  /// Flip on the short edge (calendar style).
  Short,
}

impl Duplex {
  pub fn parse(s: &str) -> Self {
    match s {
      "long" => Duplex::Long,
      "short" => Duplex::Short,
      _ => Duplex::Off,
    }
  }
}

#[derive(Debug, Clone)]
pub struct Job {
  pub printer: String,
  pub copies: u32,
  pub landscape: bool,
  pub title: String,
  /// "" = the printer's default paper, else one of PAPERS.
  pub paper: String,
  pub duplex: Duplex,
  /// Black and white: the driver is asked for monochrome too.
  pub gray: bool,
  /// The resolution the renderer composed the sheets at.
  pub dpi: u32,
}

/// The paper sizes the print window offers: name, Windows DMPAPER code,
/// CUPS media name, width and height in mm (portrait).
pub const PAPERS: &[(&str, i16, &str, f64, f64)] = &[
  ("A3", 8, "A3", 297.0, 420.0),
  ("A4", 9, "A4", 210.0, 297.0),
  ("A5", 11, "A5", 148.0, 210.0),
  ("B5", 13, "B5", 182.0, 257.0),
  ("Letter", 1, "Letter", 215.9, 279.4),
  ("Legal", 5, "Legal", 215.9, 355.6),
];

pub fn paper_entry(name: &str) -> Option<&'static (&'static str, i16, &'static str, f64, f64)> {
  PAPERS.iter().find(|p| p.0.eq_ignore_ascii_case(name))
}

/// The frame the renderer sends: u32 LE page count, a u32 LE length per page,
/// then the pages back to back.
pub fn split_pages(body: &[u8]) -> Result<Vec<&[u8]>, String> {
  let rd = |at: usize| -> Result<usize, String> {
    body
      .get(at..at + 4)
      .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
      .ok_or_else(|| "Print data is cut short".to_string())
  };
  let count = rd(0)?;
  if count == 0 || count > 10_000 {
    return Err("There are no pages to print.".into());
  }
  let mut lens = Vec::with_capacity(count);
  for i in 0..count {
    lens.push(rd(4 + i * 4)?);
  }
  let mut at = 4 + count * 4;
  let mut out = Vec::with_capacity(count);
  for len in lens {
    let page = body.get(at..at + len).ok_or("Print data is cut short")?;
    out.push(page);
    at += len;
  }
  Ok(out)
}

/// Where an image of `iw`×`ih` lands on a printable area of `pw`×`ph`:
/// as large as fits, aspect kept, centred. (x, y, w, h)
pub fn fit_rect(iw: u32, ih: u32, pw: i32, ph: i32) -> (i32, i32, i32, i32) {
  if iw == 0 || ih == 0 || pw <= 0 || ph <= 0 {
    return (0, 0, pw.max(0), ph.max(0));
  }
  let s = (pw as f64 / iw as f64).min(ph as f64 / ih as f64);
  let w = (iw as f64 * s).round() as i32;
  let h = (ih as f64 * s).round() as i32;
  ((pw - w) / 2, (ph - h) / 2, w, h)
}

/// A composed sheet covers the whole physical paper (`phys_w`×`phys_h`), but a
/// printer DC's origin is the corner of its printable area, `off_x`/`off_y`
/// in from the paper's edge. The sheet is fitted to the paper (it already has
/// the paper's shape, so this only absorbs rounding or a paper the driver
/// swapped) and moved by the offset, so the margins the user chose are
/// measured from the edge of the paper. (x, y, w, h) in device pixels.
pub fn sheet_rect(iw: u32, ih: u32, phys_w: i32, phys_h: i32, off_x: i32, off_y: i32) -> (i32, i32, i32, i32) {
  let (x, y, w, h) = fit_rect(iw, ih, phys_w, phys_h);
  (x - off_x, y - off_y, w, h)
}

pub fn clamp_copies(n: u32) -> u32 {
  n.clamp(1, 99)
}

pub fn clamp_dpi(n: u32) -> u32 {
  n.clamp(36, 600)
}

/// Paper size as a portrait pair, from a device's physical size.
pub fn portrait_mm(w_mm: f64, h_mm: f64) -> PaperMm {
  let round = |v: f64| (v * 10.0).round() / 10.0;
  PaperMm { width: round(w_mm.min(h_mm)), height: round(w_mm.max(h_mm)) }
}

/// The CUPS -o options for a job (everything but the printer, copies and title).
#[cfg_attr(windows, allow(dead_code))]
pub fn cups_options(job: &Job) -> Vec<String> {
  let mut o = vec![
    "collate=true".to_string(),
    if job.landscape { "orientation-requested=4" } else { "orientation-requested=3" }.to_string(),
    // The sheets are paper-sized images: print them at their own resolution.
    format!("ppi={}", clamp_dpi(job.dpi)),
    "position=center".to_string(),
    match job.duplex {
      Duplex::Off => "sides=one-sided",
      Duplex::Long => "sides=two-sided-long-edge",
      Duplex::Short => "sides=two-sided-short-edge",
    }
    .to_string(),
  ];
  if let Some(p) = paper_entry(&job.paper) {
    o.push(format!("media={}", p.2));
  }
  if job.gray {
    o.push("print-color-mode=monochrome".to_string());
  }
  o
}

// ── Windows ─────────────────────────────────────────────────
#[cfg(windows)]
mod platform {
  use super::{paper_entry, portrait_mm, sheet_rect, Duplex, Job, PaperMm, Printers, CANCELLED};
  use windows::core::{HSTRING, PCWSTR, PWSTR};
  use windows::Win32::Foundation::{GetLastError, ERROR_CANCELLED};
  use windows::Win32::Graphics::Gdi::{
    CreateDCW, CreateICW, DeleteDC, GetDeviceCaps, SetBrushOrgEx, SetStretchBltMode, StretchDIBits, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, DEVMODEW, DIB_RGB_COLORS, DMCOLOR_COLOR, DMCOLOR_MONOCHROME, DMDUP_HORIZONTAL,
    DMDUP_SIMPLEX, DMDUP_VERTICAL, DM_COLOR, DM_DUPLEX, DM_ORIENTATION, DM_PAPERSIZE, HALFTONE, LOGPIXELSX,
    LOGPIXELSY, PHYSICALHEIGHT, PHYSICALOFFSETX, PHYSICALOFFSETY, PHYSICALWIDTH, SRCCOPY,
  };
  use windows::Win32::Graphics::Printing::{
    ClosePrinter, DocumentPropertiesW, EnumPrintersW, GetDefaultPrinterW, OpenPrinterW, PRINTER_ENUM_CONNECTIONS,
    PRINTER_ENUM_LOCAL, PRINTER_HANDLE, PRINTER_INFO_4W,
  };
  use windows::Win32::Storage::Xps::{EndDoc, EndPage, StartDocW, StartPage, DOCINFOW};

  const DM_IN_BUFFER: u32 = 8;
  const DM_OUT_BUFFER: u32 = 2;

  pub fn list() -> Printers {
    let mut out = Printers::default();
    unsafe {
      let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
      let (mut needed, mut count) = (0u32, 0u32);
      let _ = EnumPrintersW(flags, PCWSTR::null(), 4, None, &mut needed, &mut count);
      if needed > 0 {
        let mut buf = vec![0u8; needed as usize];
        if EnumPrintersW(flags, PCWSTR::null(), 4, Some(&mut buf), &mut needed, &mut count).is_ok() {
          let infos = std::slice::from_raw_parts(buf.as_ptr() as *const PRINTER_INFO_4W, count as usize);
          for info in infos {
            if let Ok(name) = info.pPrinterName.to_string() {
              if !name.is_empty() && !out.printers.contains(&name) {
                out.printers.push(name);
              }
            }
          }
        }
      }
      let mut len = 0u32;
      let _ = GetDefaultPrinterW(None, &mut len);
      if len > 0 {
        let mut buf = vec![0u16; len as usize];
        if GetDefaultPrinterW(Some(PWSTR(buf.as_mut_ptr())), &mut len).as_bool() {
          let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
          out.default = Some(String::from_utf16_lossy(&buf[..end]));
        }
      }
    }
    out
  }

  /// What a job asks of the driver, laid over the printer's own settings.
  #[derive(Default)]
  struct Wanted {
    landscape: bool,
    paper: Option<i16>,
    duplex: Option<Duplex>,
    gray: Option<bool>,
  }

  /// The printer's own settings with ours laid over them.
  unsafe fn devmode(name: &HSTRING, want: &Wanted) -> Option<Vec<u8>> {
    let mut h = PRINTER_HANDLE::default();
    OpenPrinterW(name, &mut h, None).ok()?;
    let size = DocumentPropertiesW(None, h, name, None, None, 0);
    let result = if size > 0 {
      let mut buf = vec![0u8; size as usize];
      let dm = buf.as_mut_ptr() as *mut DEVMODEW;
      if DocumentPropertiesW(None, h, name, Some(dm), None, DM_OUT_BUFFER) >= 0 {
        (*dm).Anonymous1.Anonymous1.dmOrientation = if want.landscape { 2 } else { 1 };
        (*dm).dmFields |= DM_ORIENTATION;
        if let Some(code) = want.paper {
          (*dm).Anonymous1.Anonymous1.dmPaperSize = code;
          (*dm).dmFields |= DM_PAPERSIZE;
        }
        if let Some(d) = want.duplex {
          (*dm).dmDuplex = match d {
            Duplex::Off => DMDUP_SIMPLEX,
            Duplex::Long => DMDUP_VERTICAL,
            Duplex::Short => DMDUP_HORIZONTAL,
          };
          (*dm).dmFields |= DM_DUPLEX;
        }
        if let Some(gray) = want.gray {
          (*dm).dmColor = if gray { DMCOLOR_MONOCHROME } else { DMCOLOR_COLOR };
          (*dm).dmFields |= DM_COLOR;
        }
        let _ = DocumentPropertiesW(None, h, name, Some(dm), Some(dm), DM_IN_BUFFER | DM_OUT_BUFFER);
        Some(buf)
      } else {
        None
      }
    } else {
      None
    };
    let _ = ClosePrinter(h);
    result
  }

  /// The printer's default paper, in mm, portrait.
  pub fn paper(printer: &str) -> Option<PaperMm> {
    unsafe {
      let name = HSTRING::from(printer);
      let dm = devmode(&name, &Wanted::default());
      let dm_ptr = dm.as_ref().map(|b| b.as_ptr() as *const DEVMODEW);
      let ic = CreateICW(PCWSTR::null(), &name, PCWSTR::null(), dm_ptr);
      if ic.is_invalid() {
        return None;
      }
      let w = GetDeviceCaps(Some(ic), PHYSICALWIDTH) as f64;
      let h = GetDeviceCaps(Some(ic), PHYSICALHEIGHT) as f64;
      let dx = GetDeviceCaps(Some(ic), LOGPIXELSX) as f64;
      let dy = GetDeviceCaps(Some(ic), LOGPIXELSY) as f64;
      let _ = DeleteDC(ic);
      if w <= 0.0 || h <= 0.0 || dx <= 0.0 || dy <= 0.0 {
        return None;
      }
      Some(portrait_mm(w / dx * 25.4, h / dy * 25.4))
    }
  }

  pub fn print(job: &Job, pages: &[image::RgbImage]) -> Result<(), String> {
    unsafe {
      let name = HSTRING::from(job.printer.as_str());
      let want = Wanted {
        landscape: job.landscape,
        paper: paper_entry(&job.paper).map(|p| p.1),
        duplex: Some(job.duplex),
        gray: if job.gray { Some(true) } else { None },
      };
      let dm = devmode(&name, &want);
      let dm_ptr = dm.as_ref().map(|b| b.as_ptr() as *const DEVMODEW);
      let hdc = CreateDCW(PCWSTR::null(), &name, PCWSTR::null(), dm_ptr);
      if hdc.is_invalid() {
        return Err(format!("Could not open the printer \"{}\".", job.printer));
      }
      let title = HSTRING::from(if job.title.is_empty() { "MyEBookReader" } else { job.title.as_str() });
      let info = DOCINFOW {
        cbSize: std::mem::size_of::<DOCINFOW>() as i32,
        lpszDocName: PCWSTR(title.as_ptr()),
        ..Default::default()
      };
      let result = (|| {
        if StartDocW(hdc, &info) <= 0 {
          if GetLastError() == ERROR_CANCELLED {
            return Err(CANCELLED.into());
          }
          return Err(format!("The printer \"{}\" did not accept the job.", job.printer));
        }
        let phys_w = GetDeviceCaps(Some(hdc), PHYSICALWIDTH);
        let phys_h = GetDeviceCaps(Some(hdc), PHYSICALHEIGHT);
        let off_x = GetDeviceCaps(Some(hdc), PHYSICALOFFSETX);
        let off_y = GetDeviceCaps(Some(hdc), PHYSICALOFFSETY);
        // Copies are printed as whole sets (collated); not every driver honours dmCopies.
        for _ in 0..job.copies {
          for img in pages {
            if StartPage(hdc) <= 0 {
              let _ = EndDoc(hdc);
              return Err("The printer stopped accepting pages.".into());
            }
            let (iw, ih) = img.dimensions();
            draw(hdc, img, sheet_rect(iw, ih, phys_w, phys_h, off_x, off_y));
            EndPage(hdc);
          }
        }
        EndDoc(hdc);
        Ok(())
      })();
      let _ = DeleteDC(hdc);
      result
    }
  }

  unsafe fn draw(hdc: windows::Win32::Graphics::Gdi::HDC, img: &image::RgbImage, (x, y, w, h): (i32, i32, i32, i32)) {
    let (iw, ih) = img.dimensions();
    // 24-bit BGR rows, each padded to 4 bytes, top-down (negative height).
    let stride = ((iw as usize * 3) + 3) & !3;
    let mut bits = vec![0u8; stride * ih as usize];
    for (y, row) in img.rows().enumerate() {
      let line = &mut bits[y * stride..y * stride + iw as usize * 3];
      for (x, p) in row.enumerate() {
        line[x * 3] = p[2];
        line[x * 3 + 1] = p[1];
        line[x * 3 + 2] = p[0];
      }
    }
    let bmi = BITMAPINFO {
      bmiHeader: BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: iw as i32,
        biHeight: -(ih as i32),
        biPlanes: 1,
        biBitCount: 24,
        biCompression: BI_RGB.0,
        ..Default::default()
      },
      ..Default::default()
    };
    SetStretchBltMode(hdc, HALFTONE);
    let _ = SetBrushOrgEx(hdc, 0, 0, None);
    StretchDIBits(
      hdc, x, y, w, h, 0, 0, iw as i32, ih as i32,
      Some(bits.as_ptr() as *const _), &bmi, DIB_RGB_COLORS, SRCCOPY,
    );
  }
}

// ── macOS / Linux (CUPS) ────────────────────────────────────
#[cfg(not(windows))]
mod platform {
  use super::{cups_options, paper_entry, Job, PaperMm, Printers};
  use std::process::Command;

  pub fn list() -> Printers {
    let mut out = Printers::default();
    if let Ok(o) = Command::new("lpstat").arg("-a").output() {
      for line in String::from_utf8_lossy(&o.stdout).lines() {
        if let Some(name) = line.split_whitespace().next() {
          if !out.printers.iter().any(|p| p == name) {
            out.printers.push(name.to_string());
          }
        }
      }
    }
    if let Ok(o) = Command::new("lpstat").arg("-d").output() {
      let text = String::from_utf8_lossy(&o.stdout);
      if let Some(name) = text.split(':').nth(1).map(str::trim).filter(|s| !s.is_empty()) {
        out.default = Some(name.to_string());
      }
    }
    out
  }

  /// The printer's default PageSize from `lpoptions -l` (the choice marked *).
  pub fn paper(printer: &str) -> Option<PaperMm> {
    let o = Command::new("lpoptions").arg("-p").arg(printer).arg("-l").output().ok()?;
    let text = String::from_utf8_lossy(&o.stdout);
    let line = text.lines().find(|l| l.starts_with("PageSize"))?;
    let pick = line.split_whitespace().find(|w| w.starts_with('*'))?.trim_start_matches('*');
    paper_entry(pick).map(|p| PaperMm { width: p.3, height: p.4 })
  }

  pub fn print_files(job: &Job, files: &[std::path::PathBuf]) -> Result<(), String> {
    let mut cmd = Command::new("lp");
    cmd.arg("-d").arg(&job.printer).arg("-n").arg(job.copies.to_string());
    for opt in cups_options(job) {
      cmd.arg("-o").arg(opt);
    }
    if !job.title.is_empty() {
      cmd.arg("-t").arg(&job.title);
    }
    let o = cmd.args(files).output().map_err(|e| format!("lp: {e}"))?;
    if o.status.success() {
      Ok(())
    } else {
      Err(String::from_utf8_lossy(&o.stderr).trim().to_string())
    }
  }
}

pub fn list_printers() -> Printers {
  platform::list()
}

/// The paper a printer uses by default (for "printer default" in the print window).
pub fn printer_paper(printer: &str) -> Option<PaperMm> {
  if printer.trim().is_empty() {
    return None;
  }
  platform::paper(printer)
}

pub fn print_pages(job: &Job, pages: &[&[u8]]) -> Result<usize, String> {
  if job.printer.trim().is_empty() {
    return Err("No printer was chosen.".into());
  }
  #[cfg(windows)]
  {
    let mut imgs = Vec::with_capacity(pages.len());
    for (i, p) in pages.iter().enumerate() {
      let img = image::load_from_memory(p).map_err(|e| format!("Page {} could not be read: {e}", i + 1))?;
      imgs.push(img.to_rgb8());
    }
    platform::print(job, &imgs)?;
  }
  #[cfg(not(windows))]
  {
    let dir = std::env::temp_dir().join(format!("myebookreader-print-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut files = Vec::with_capacity(pages.len());
    for (i, p) in pages.iter().enumerate() {
      let f = dir.join(format!("p{i:05}.jpg"));
      std::fs::write(&f, p).map_err(|e| e.to_string())?;
      files.push(f);
    }
    let r = platform::print_files(job, &files);
    let _ = std::fs::remove_dir_all(&dir);
    r?;
  }
  Ok(pages.len())
}

#[cfg(test)]
mod tests {
  use super::*;

  fn frame(pages: &[&[u8]]) -> Vec<u8> {
    let mut v = (pages.len() as u32).to_le_bytes().to_vec();
    for p in pages {
      v.extend_from_slice(&(p.len() as u32).to_le_bytes());
    }
    for p in pages {
      v.extend_from_slice(p);
    }
    v
  }

  fn job() -> Job {
    Job {
      printer: "P".into(),
      copies: 1,
      landscape: false,
      title: String::new(),
      paper: String::new(),
      duplex: Duplex::Off,
      gray: false,
      dpi: 150,
    }
  }

  #[test]
  fn splits_the_page_frame() {
    let body = frame(&[b"abc", b"", b"de"]);
    let pages = split_pages(&body).unwrap();
    assert_eq!(pages, vec![&b"abc"[..], &b""[..], &b"de"[..]]);
    assert!(split_pages(&frame(&[])).is_err());
    assert!(split_pages(&body[..body.len() - 1]).is_err());
    assert!(split_pages(&[1, 0]).is_err());
  }

  #[test]
  fn fits_and_centres_the_page() {
    // A portrait page on a portrait sheet fills the height or the width.
    assert_eq!(fit_rect(100, 200, 1000, 1000), (250, 0, 500, 1000));
    assert_eq!(fit_rect(200, 100, 1000, 1000), (0, 250, 1000, 500));
    assert_eq!(fit_rect(0, 10, 50, 50), (0, 0, 50, 50));
  }

  #[test]
  fn a_sheet_covers_the_paper_from_its_edge() {
    // An A4 sheet at 150 dpi on A4 paper at 600 dpi with a 4 mm unprintable edge.
    let (x, y, w, h) = sheet_rect(1240, 1754, 4960, 7016, 95, 95);
    assert_eq!((x, y), (-95, -95 + (7016 - h) / 2));
    assert!((w - 4960).abs() <= 1 && (h - 7016).abs() <= 4);
  }

  #[test]
  fn copies_and_dpi_are_clamped() {
    assert_eq!(clamp_copies(0), 1);
    assert_eq!(clamp_copies(5), 5);
    assert_eq!(clamp_copies(500), 99);
    assert_eq!(clamp_dpi(0), 36);
    assert_eq!(clamp_dpi(150), 150);
  }

  #[test]
  fn knows_the_offered_papers() {
    assert_eq!(paper_entry("a4").map(|p| p.1), Some(9));
    assert_eq!(paper_entry("Letter").map(|p| p.1), Some(1));
    assert!(paper_entry("").is_none());
    assert!(paper_entry("Tabloid").is_none());
    assert_eq!(Duplex::parse("long"), Duplex::Long);
    assert_eq!(Duplex::parse("short"), Duplex::Short);
    assert_eq!(Duplex::parse("x"), Duplex::Off);
    assert_eq!(portrait_mm(297.04, 209.97), PaperMm { width: 210.0, height: 297.0 });
  }

  #[test]
  fn cups_gets_the_page_setup() {
    let mut j = job();
    let o = cups_options(&j);
    assert!(o.contains(&"sides=one-sided".to_string()));
    assert!(o.contains(&"ppi=150".to_string()));
    assert!(!o.iter().any(|s| s.starts_with("media=") || s.starts_with("print-color-mode")));
    j.paper = "A5".into();
    j.duplex = Duplex::Short;
    j.gray = true;
    j.landscape = true;
    let o = cups_options(&j);
    for want in ["media=A5", "sides=two-sided-short-edge", "print-color-mode=monochrome", "orientation-requested=4"] {
      assert!(o.contains(&want.to_string()), "{want} in {o:?}");
    }
  }

  #[test]
  fn lists_printers_without_failing() {
    let p = list_printers();
    if let Some(d) = &p.default {
      assert!(!d.is_empty());
    }
    assert!(printer_paper("").is_none());
  }
}
