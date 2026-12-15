//! Printing straight to a chosen printer, without the system's print dialog (the print window,
//! src/ui/printwin.js): the printers of this computer, and the calling window's print view sent to one.
//!
//! Windows only: WebView2 prints silently with a printer name. On other systems the printer list is
//! empty, and the print window then falls back to the system dialog. Errors are codes the page
//! translates (print.unavailable, print.failed, print.noAnswer).
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

/// What the print window asks for. Paper sizes are in millimetres, as the sheets are drawn (a landscape
/// sheet is simply wider than high: the sheets carry their own margins).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(windows), allow(dead_code))] // only WebView2 prints straight to a printer
pub struct PrintJob {
    /// Empty: the default printer.
    #[serde(default)]
    pub printer: String,
    #[serde(default = "one")]
    pub copies: i32,
    pub width_mm: f64,
    pub height_mm: f64,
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

#[cfg_attr(not(windows), allow(dead_code))] // only WebView2 prints straight to a printer
const MM_PER_INCH: f64 = 25.4;

/// Inches for WebView2, and the number of copies inside what a printer accepts.
#[cfg_attr(not(windows), allow(dead_code))] // only WebView2 prints straight to a printer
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
        // SAFETY: the buffer is sized by the first call and outlives the records read from it.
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
            let mut length = 0u32;
            let _ = GetDefaultPrinterW(None, &mut length);
            let mut wide = vec![0u16; length as usize];
            let default_printer = if length > 0 && GetDefaultPrinterW(Some(PWSTR(wide.as_mut_ptr())), &mut length).as_bool() {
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
            // SAFETY: WebView2 calls on the window's own webview, on its thread.
            .with_webview(move |webview| unsafe {
                let begin = (|| -> windows::core::Result<()> {
                    let core: ICoreWebView2_16 = webview.controller().CoreWebView2()?.cast()?;
                    let settings = settings_of(&webview, &job)?;
                    let done = sender.clone();
                    let handler = PrintCompletedHandler::create(Box::new(move |result, status| {
                        let answer = match (result, status) {
                            (Ok(()), COREWEBVIEW2_PRINT_STATUS_SUCCEEDED) => Ok(()),
                            (Ok(()), COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE) => Err("print.unavailable".to_string()),
                            (Ok(()), _) => Err("print.failed".to_string()),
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
            // SAFETY: WebView2 calls on the window's own webview, on its thread.
            .with_webview(move |webview| unsafe {
                let begin = (|| -> windows::core::Result<()> {
                    let core: ICoreWebView2_7 = webview.controller().CoreWebView2()?.cast()?;
                    let settings = settings_of(&webview, &job)?;
                    let done = sender.clone();
                    let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
                        let _ = done.send(match result {
                            Ok(()) if ok => Ok(()),
                            Ok(()) => Err("print.failed".to_string()),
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
            .map_err(|_| "print.noAnswer".to_string())?
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    pub fn printers() -> PrinterList {
        PrinterList::default()
    }

    pub async fn print(_window: &WebviewWindow, _job: PrintJob) -> Result<(), String> {
        Err("print.unavailable".to_string())
    }

    pub async fn print_to_pdf(_window: &WebviewWindow, _job: PrintJob, _path: String) -> Result<(), String> {
        Err("print.unavailable".to_string())
    }
}

/// The printers of this computer (none: the print window uses the system dialog).
#[tauri::command]
pub fn list_printers() -> PrinterList {
    platform::printers()
}

/// Prints the calling window's print view straight to a printer, with no dialog.
#[tauri::command]
pub async fn print_direct(window: WebviewWindow, job: PrintJob) -> Result<(), String> {
    platform::print(&window, job).await
}

/// The same pages as a PDF file (the tests check what would be printed, on no paper).
#[tauri::command]
pub async fn print_pages_to_pdf(window: WebviewWindow, job: PrintJob, path: String) -> Result<(), String> {
    platform::print_to_pdf(&window, job, path).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a4_landscape_in_inches_and_copies_in_range() {
        let job = PrintJob { printer: String::new(), copies: 5000, width_mm: 297.0, height_mm: 210.0 };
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
    }

    #[test]
    fn listing_printers_never_fails() {
        // Whatever this machine has: no panic, and the default is one of the list when both exist.
        let list = platform::printers();
        if !list.default_printer.is_empty() && !list.printers.is_empty() {
            assert!(list.printers.iter().any(|name| name == &list.default_printer) || list.default_printer.starts_with("\\\\"));
        }
    }
}
