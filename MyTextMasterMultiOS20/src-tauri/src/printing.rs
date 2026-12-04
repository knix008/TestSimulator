//! Printing straight to a chosen printer, without the system's print dialog, and the same pages
//! as a PDF file (Export → PDF, printers that write PDF or XPS files).
//!
//! Windows only: WebView2 prints silently with a printer name. On other systems the printer list
//! is empty, and the print window then falls back to the system dialog.
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

/// What the print window asks for. Sizes are in millimetres; the page's own CSS (@page) agrees with them.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintJob {
    /// Empty: the default printer.
    #[serde(default)]
    pub printer: String,
    #[serde(default = "one")]
    pub copies: i32,
    pub width_mm: f64,
    pub height_mm: f64,
    /// Margins on every side.
    #[serde(default)]
    pub margin_mm: f64,
    /// Pages to print, as the print dialog takes them ("1-3, 5"); empty: all.
    #[serde(default)]
    pub page_ranges: String,
    #[serde(default = "yes")]
    pub backgrounds: bool,
    /// The date, title, address and page numbers in the page margins.
    #[serde(default)]
    pub header_footer: bool,
    /// "color", "grayscale" or "" (the printer's default).
    #[serde(default)]
    pub color: String,
    /// "one", "long", "short" or "" (the printer's default).
    #[serde(default)]
    pub duplex: String,
    #[serde(default = "one")]
    pub pages_per_side: i32,
    #[serde(default = "yes")]
    pub collate: bool,
}

fn one() -> i32 {
    1
}

fn yes() -> bool {
    true
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterList {
    pub printers: Vec<String>,
    pub default_printer: String,
    /// Printers that write a file and ask for its name (port PORTPROMPT: or FILE:). WebView2 cannot
    /// print to them without a dialog, so the print window writes a PDF for them instead.
    #[serde(default)]
    pub file_printers: Vec<String>,
}

/// Whether a printer port asks for a file name instead of printing (PORTPROMPT:, FILE:).
pub fn is_file_port(port: &str) -> bool {
    port.split(',').any(|p| {
        let p = p.trim().to_ascii_uppercase();
        p == "PORTPROMPT:" || p == "FILE:"
    })
}

const MM_PER_INCH: f64 = 25.4;

/// Inches for WebView2: (width, height, margin), the copies and pages per sheet inside what a printer accepts.
pub fn job_values(job: &PrintJob) -> (f64, f64, f64, i32, i32) {
    let pages_per_side = [1, 2, 4, 6, 9, 16].into_iter().find(|&n| n == job.pages_per_side).unwrap_or(1);
    (
        job.width_mm / MM_PER_INCH,
        job.height_mm / MM_PER_INCH,
        job.margin_mm.clamp(0.0, 50.0) / MM_PER_INCH,
        job.copies.clamp(1, 999),
        pages_per_side,
    )
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::sync::mpsc;
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{PrintCompletedHandler, PrintToPdfCompletedHandler};
    use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Graphics::Printing::{EnumPrintersW, GetDefaultPrinterW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_5W};

    pub fn printers() -> PrinterList {
        let mut names = Vec::new();
        let mut file_printers = Vec::new();
        unsafe {
            let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
            let (mut needed, mut count) = (0u32, 0u32);
            // Level 5: the name and the port (a port that asks for a file name marks a file printer).
            let _ = EnumPrintersW(flags, PCWSTR::null(), 5, None, &mut needed, &mut count);
            if needed > 0 {
                // A u64 buffer keeps the records aligned.
                let mut buffer = vec![0u64; (needed as usize).div_ceil(8)];
                let bytes = std::slice::from_raw_parts_mut(buffer.as_mut_ptr().cast::<u8>(), needed as usize);
                if EnumPrintersW(flags, PCWSTR::null(), 5, Some(bytes), &mut needed, &mut count).is_ok() {
                    let records = std::slice::from_raw_parts(buffer.as_ptr().cast::<PRINTER_INFO_5W>(), count as usize);
                    for record in records {
                        if let Ok(name) = record.pPrinterName.to_string() {
                            let port = if record.pPortName.is_null() { String::new() } else { record.pPortName.to_string().unwrap_or_default() };
                            if is_file_port(&port) {
                                file_printers.push(name.clone());
                            }
                            names.push(name);
                        }
                    }
                }
            }
            let mut length = 0u32;
            let _ = GetDefaultPrinterW(None, &mut length);
            let mut wide = vec![0u16; length as usize];
            let default_printer = if length > 0 && GetDefaultPrinterW(Some(PWSTR(wide.as_mut_ptr())), &mut length).as_bool() {
                String::from_utf16_lossy(&wide[..(length as usize).saturating_sub(1)])
            } else {
                String::new()
            };
            names.sort_by_key(|name| name.to_lowercase());
            PrinterList { printers: names, default_printer, file_printers }
        }
    }

    /// The print settings of one job.
    unsafe fn settings_of(webview: &tauri::webview::PlatformWebview, job: &PrintJob) -> windows::core::Result<ICoreWebView2PrintSettings> {
        let (width, height, margin, copies, pages_per_side) = job_values(job);
        let environment: ICoreWebView2Environment6 = webview.environment().cast()?;
        let settings = environment.CreatePrintSettings()?;
        settings.SetOrientation(COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT)?;
        settings.SetPageWidth(width)?;
        settings.SetPageHeight(height)?;
        for set in [ICoreWebView2PrintSettings::SetMarginTop, ICoreWebView2PrintSettings::SetMarginBottom, ICoreWebView2PrintSettings::SetMarginLeft, ICoreWebView2PrintSettings::SetMarginRight] {
            set(&settings, margin)?;
        }
        settings.SetShouldPrintBackgrounds(job.backgrounds)?;
        settings.SetShouldPrintHeaderAndFooter(job.header_footer)?;
        let more: ICoreWebView2PrintSettings2 = settings.cast()?;
        more.SetCopies(copies)?;
        more.SetPagesPerSide(pages_per_side)?;
        more.SetCollation(if job.collate { COREWEBVIEW2_PRINT_COLLATION_COLLATED } else { COREWEBVIEW2_PRINT_COLLATION_UNCOLLATED })?;
        more.SetColorMode(match job.color.as_str() {
            "color" => COREWEBVIEW2_PRINT_COLOR_MODE_COLOR,
            "grayscale" => COREWEBVIEW2_PRINT_COLOR_MODE_GRAYSCALE,
            _ => COREWEBVIEW2_PRINT_COLOR_MODE_DEFAULT,
        })?;
        more.SetDuplex(match job.duplex.as_str() {
            "one" => COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED,
            "long" => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_LONG_EDGE,
            "short" => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_SHORT_EDGE,
            _ => COREWEBVIEW2_PRINT_DUPLEX_DEFAULT,
        })?;
        if !job.printer.is_empty() {
            more.SetPrinterName(PCWSTR(HSTRING::from(job.printer.as_str()).as_ptr()))?;
        }
        let ranges = job.page_ranges.trim();
        if !ranges.is_empty() {
            more.SetPageRanges(PCWSTR(HSTRING::from(ranges).as_ptr()))?;
        }
        Ok(settings)
    }

    /// Sends the window's page to the printer. The answer arrives on the window's thread:
    /// this waits on a worker, never on that thread.
    pub async fn print(window: &WebviewWindow, job: PrintJob) -> Result<(), String> {
        let (sender, receiver) = mpsc::channel::<Result<(), String>>();
        let start = sender.clone();
        window
            .with_webview(move |webview| unsafe {
                let begin = (|| -> windows::core::Result<()> {
                    let core: ICoreWebView2_16 = webview.controller().CoreWebView2()?.cast()?;
                    let settings = settings_of(&webview, &job)?;
                    let done = sender.clone();
                    let handler = PrintCompletedHandler::create(Box::new(move |result, status| {
                        let answer = match (result, status) {
                            (Ok(()), COREWEBVIEW2_PRINT_STATUS_SUCCEEDED) => Ok(()),
                            (Ok(()), COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE) => Err("printer-unavailable".to_string()),
                            (Ok(()), _) => Err("print-failed".to_string()),
                            (Err(error), _) => Err(error.to_string()),
                        };
                        let _ = done.send(answer);
                        Ok(())
                    }));
                    core.Print(&settings, &handler)
                })();
                if let Err(error) = begin {
                    let _ = start.send(Err(error.to_string()));
                }
            })
            .map_err(|error| error.to_string())?;
        wait(receiver).await
    }

    /// The same pages in a PDF file.
    pub async fn print_to_pdf(window: &WebviewWindow, job: PrintJob, path: String) -> Result<(), String> {
        let (sender, receiver) = mpsc::channel::<Result<(), String>>();
        let start = sender.clone();
        window
            .with_webview(move |webview| unsafe {
                let begin = (|| -> windows::core::Result<()> {
                    let core: ICoreWebView2_7 = webview.controller().CoreWebView2()?.cast()?;
                    let settings = settings_of(&webview, &job)?;
                    let done = sender.clone();
                    let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
                        let _ = done.send(match result {
                            Ok(()) if ok => Ok(()),
                            Ok(()) => Err("pdf-failed".to_string()),
                            Err(error) => Err(error.to_string()),
                        });
                        Ok(())
                    }));
                    core.PrintToPdf(PCWSTR(HSTRING::from(path.as_str()).as_ptr()), &settings, &handler)
                })();
                if let Err(error) = begin {
                    let _ = start.send(Err(error.to_string()));
                }
            })
            .map_err(|error| error.to_string())?;
        wait(receiver).await
    }

    async fn wait(receiver: mpsc::Receiver<Result<(), String>>) -> Result<(), String> {
        tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(std::time::Duration::from_secs(120)))
            .await
            .map_err(|error| error.to_string())?
            .map_err(|_| "no-answer".to_string())?
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    pub fn printers() -> PrinterList {
        PrinterList::default()
    }

    pub async fn print(_window: &WebviewWindow, _job: PrintJob) -> Result<(), String> {
        Err("direct printing needs Windows".to_string())
    }

    pub async fn print_to_pdf(_window: &WebviewWindow, _job: PrintJob, _path: String) -> Result<(), String> {
        Err("PDF output needs Windows".to_string())
    }
}

pub use platform::{print, print_to_pdf, printers};

#[cfg(test)]
mod tests {
    use super::*;

    fn job(json: &str) -> PrintJob {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn a4_landscape_in_inches_and_values_in_range() {
        let j = job(r#"{"widthMm":297,"heightMm":210,"marginMm":25.4,"copies":5000,"pagesPerSide":3}"#);
        let (width, height, margin, copies, per_side) = job_values(&j);
        assert!((width - 11.692).abs() < 0.001);
        assert!((height - 8.268).abs() < 0.001);
        assert!((margin - 1.0).abs() < 1e-9);
        assert_eq!(copies, 999);
        assert_eq!(per_side, 1, "3 pages per sheet is not a layout: one");
        assert_eq!(job_values(&job(r#"{"widthMm":1,"heightMm":1,"copies":0,"pagesPerSide":4}"#)).3, 1);
        assert_eq!(job_values(&job(r#"{"widthMm":1,"heightMm":1,"pagesPerSide":4}"#)).4, 4);
    }

    #[test]
    fn the_print_window_sends_camel_case_with_defaults() {
        let j = job(r#"{"widthMm":210,"heightMm":297}"#);
        assert_eq!(j.copies, 1);
        assert_eq!(j.printer, "");
        assert_eq!(j.page_ranges, "");
        assert!(j.backgrounds && j.collate && !j.header_footer);
        assert_eq!(j.pages_per_side, 1);
        let full = job(r#"{"widthMm":210,"heightMm":297,"pageRanges":"1-2, 4","color":"grayscale","duplex":"long","headerFooter":true,"collate":false}"#);
        assert_eq!(full.page_ranges, "1-2, 4");
        assert_eq!(full.color, "grayscale");
        assert_eq!(full.duplex, "long");
        assert!(full.header_footer && !full.collate);
    }

    #[test]
    fn ports_that_ask_for_a_file_name() {
        assert!(is_file_port("PORTPROMPT:"));
        assert!(is_file_port("file:"));
        assert!(is_file_port("LPT1:, FILE:"));
        assert!(!is_file_port("USB001"));
        assert!(!is_file_port("nul:"));
        assert!(!is_file_port(""));
    }

    #[test]
    fn listing_printers_never_fails() {
        let list = printers();
        assert!(list.file_printers.iter().all(|name| list.printers.contains(name)));
    }
}
