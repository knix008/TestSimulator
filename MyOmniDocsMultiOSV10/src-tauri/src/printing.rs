//! Printing straight to a chosen printer, without the system's print dialog.
//!
//! Windows only: WebView2 prints silently with a printer name. On other systems the printer
//! list is empty, and the print window then falls back to the system dialog.
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

/// What the print window asks for. Paper sizes are in millimetres, as the sheets are drawn.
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
    /// "1-3,5" (empty: every page).
    #[serde(default)]
    pub page_ranges: String,
    /// color or gray (empty: the printer's own).
    #[serde(default)]
    pub color: String,
    /// one, long (two-sided, flipped on the long edge), short (on the short edge); empty: the printer's own.
    #[serde(default)]
    pub duplex: String,
    /// Several copies one whole copy after another (else each page n times).
    #[serde(default = "yes")]
    pub collate: bool,
    /// Pages on one sheet: 1, 2, 4, 6, 9 or 16.
    #[serde(default = "one")]
    pub pages_per_sheet: i32,
}

fn yes() -> bool {
    true
}

/// The pages per sheet a printer takes (1, 2, 4, 6, 9, 16): anything else is 1.
pub fn pages_per_sheet(n: i32) -> i32 {
    if [1, 2, 4, 6, 9, 16].contains(&n) { n } else { 1 }
}

fn one() -> i32 {
    1
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterList {
    pub printers: Vec<String>,
    pub default_printer: String,
}

const MM_PER_INCH: f64 = 25.4;

/// Inches for WebView2, and the number of copies inside what a printer accepts.
pub fn job_values(job: &PrintJob) -> (f64, f64, i32) {
    (job.width_mm / MM_PER_INCH, job.height_mm / MM_PER_INCH, job.copies.clamp(1, 999))
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::sync::mpsc;
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{PrintCompletedHandler, PrintToPdfCompletedHandler};
    use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Graphics::Printing::{EnumPrintersW, GetDefaultPrinterW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_4W};

    pub fn printers() -> PrinterList {
        let mut names = Vec::new();
        unsafe {
            let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
            let (mut needed, mut count) = (0u32, 0u32);
            let _ = EnumPrintersW(flags, PCWSTR::null(), 4, None, &mut needed, &mut count);
            if needed > 0 {
                // A u64 buffer keeps the records aligned.
                let mut buffer = vec![0u64; (needed as usize).div_ceil(8)];
                let bytes = std::slice::from_raw_parts_mut(buffer.as_mut_ptr().cast::<u8>(), needed as usize);
                if EnumPrintersW(flags, PCWSTR::null(), 4, Some(bytes), &mut needed, &mut count).is_ok() {
                    let records = std::slice::from_raw_parts(buffer.as_ptr().cast::<PRINTER_INFO_4W>(), count as usize);
                    for record in records {
                        if let Ok(name) = record.pPrinterName.to_string() {
                            names.push(name);
                        }
                    }
                }
            }
            // Once, with room for any name: with network printers each call can take seconds.
            let mut length = 1024u32;
            let mut wide = vec![0u16; length as usize];
            let default_printer = if GetDefaultPrinterW(Some(PWSTR(wide.as_mut_ptr())), &mut length).as_bool() {
                String::from_utf16_lossy(&wide[..(length as usize).saturating_sub(1)])
            } else {
                String::new()
            };
            names.sort_by_key(|name| name.to_lowercase());
            PrinterList { printers: names, default_printer }
        }
    }

    /// Print settings of one job: the sheets fill the paper (their own margins are in the drawing).
    unsafe fn settings_of(webview: &tauri::webview::PlatformWebview, job: &PrintJob) -> windows::core::Result<ICoreWebView2PrintSettings> {
        let (width, height, copies) = job_values(job);
        let environment: ICoreWebView2Environment6 = webview.environment().cast()?;
        let settings = environment.CreatePrintSettings()?;
        settings.SetOrientation(COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT)?;
        settings.SetPageWidth(width)?;
        settings.SetPageHeight(height)?;
        for set in [ICoreWebView2PrintSettings::SetMarginTop, ICoreWebView2PrintSettings::SetMarginBottom, ICoreWebView2PrintSettings::SetMarginLeft, ICoreWebView2PrintSettings::SetMarginRight] {
            set(&settings, 0.0)?;
        }
        settings.SetShouldPrintBackgrounds(true)?;
        settings.SetShouldPrintHeaderAndFooter(false)?;
        let more: ICoreWebView2PrintSettings2 = settings.cast()?;
        more.SetCopies(copies)?;
        more.SetCollation(if job.collate { COREWEBVIEW2_PRINT_COLLATION_COLLATED } else { COREWEBVIEW2_PRINT_COLLATION_UNCOLLATED })?;
        more.SetPagesPerSide(pages_per_sheet(job.pages_per_sheet))?;
        if !job.page_ranges.is_empty() {
            more.SetPageRanges(PCWSTR(HSTRING::from(job.page_ranges.as_str()).as_ptr()))?;
        }
        match job.color.as_str() {
            "gray" => more.SetColorMode(COREWEBVIEW2_PRINT_COLOR_MODE_GRAYSCALE)?,
            "color" => more.SetColorMode(COREWEBVIEW2_PRINT_COLOR_MODE_COLOR)?,
            _ => {}
        }
        match job.duplex.as_str() {
            "one" => more.SetDuplex(COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED)?,
            "long" => more.SetDuplex(COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_LONG_EDGE)?,
            "short" => more.SetDuplex(COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_SHORT_EDGE)?,
            _ => {}
        }
        if !job.printer.is_empty() {
            more.SetPrinterName(PCWSTR(HSTRING::from(job.printer.as_str()).as_ptr()))?;
        }
        Ok(settings)
    }

    /// Sends the window's print view to the printer. The answer arrives on the window's thread:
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
                            (Ok(()), COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE) => Err(crate::tr!("프린터를 사용할 수 없습니다", "The printer is not available")),
                            (Ok(()), _) => Err(crate::tr!("인쇄하지 못했습니다", "Printing failed")),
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

    /// The same pages in a PDF file: lets the tests see what would be printed, without a printer or a dialog.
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
                            Ok(()) => Err("PDF failed".to_string()),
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

    /// The system's own print dialog: a window that can be moved anywhere (the browser's preview would
    /// open inside the print window).
    pub fn system_dialog(window: &WebviewWindow) -> Result<(), String> {
        let fallback = window.clone();
        window
            .with_webview(move |webview| unsafe {
                let shown = (|| -> windows::core::Result<()> {
                    let core: ICoreWebView2_16 = webview.controller().CoreWebView2()?.cast()?;
                    core.ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_SYSTEM)
                })();
                if shown.is_err() {
                    let _ = fallback.print();
                }
            })
            .map_err(|error| error.to_string())
    }

    async fn wait(receiver: mpsc::Receiver<Result<(), String>>) -> Result<(), String> {
        tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(std::time::Duration::from_secs(120)))
            .await
            .map_err(|error| error.to_string())?
            .map_err(|_| crate::tr!("인쇄 응답이 없습니다", "The printer did not answer"))?
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    pub fn printers() -> PrinterList {
        PrinterList::default()
    }

    pub fn system_dialog(window: &WebviewWindow) -> Result<(), String> {
        window.print().map_err(|error| error.to_string())
    }

    pub async fn print(_window: &WebviewWindow, _job: PrintJob) -> Result<(), String> {
        Err("direct printing needs Windows".to_string())
    }

    pub async fn print_to_pdf(_window: &WebviewWindow, _job: PrintJob, _path: String) -> Result<(), String> {
        Err("direct printing needs Windows".to_string())
    }
}

pub use platform::{print, print_to_pdf, printers, system_dialog};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a4_landscape_in_inches_and_copies_in_range() {
        let job: PrintJob = serde_json::from_str(r#"{"copies":5000,"widthMm":297,"heightMm":210}"#).unwrap();
        let (width, height, copies) = job_values(&job);
        assert!((width - 11.692).abs() < 0.001);
        assert!((height - 8.268).abs() < 0.001);
        assert_eq!(copies, 999);
        assert_eq!(job_values(&PrintJob { copies: 0, ..job }).2, 1);
    }

    #[test]
    fn the_print_window_sends_camel_case_and_copies_default_to_one() {
        let job: PrintJob = serde_json::from_str(r#"{"widthMm":210,"heightMm":297}"#).unwrap();
        assert_eq!(job.copies, 1);
        assert_eq!(job.printer, "");
        assert!(job.collate && job.pages_per_sheet == 1 && job.page_ranges.is_empty());
        let job: PrintJob = serde_json::from_str(r#"{"widthMm":210,"heightMm":297,"pageRanges":"1-3","color":"gray","duplex":"long","collate":false,"pagesPerSheet":4}"#).unwrap();
        assert_eq!((job.page_ranges.as_str(), job.color.as_str(), job.duplex.as_str(), job.collate, job.pages_per_sheet), ("1-3", "gray", "long", false, 4));
        assert_eq!((pages_per_sheet(3), pages_per_sheet(9), pages_per_sheet(0)), (1, 9, 1));
    }

    #[test]
    fn listing_printers_never_fails() {
        // Whatever this machine has: no panic, and the default is one of the list when both exist.
        let list = printers();
        if !list.default_printer.is_empty() && !list.printers.is_empty() {
            assert!(list.printers.iter().any(|name| name == &list.default_printer) || list.default_printer.starts_with("\\\\"));
        }
    }
}
