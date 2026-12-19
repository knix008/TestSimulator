//! The print window (src/components/PrintWindow.jsx): the printers of this computer, its page straight to the
//! chosen one, and the same page as a PDF file.
//!
//! Windows prints without a dialog through WebView2. Elsewhere the list is empty and the system's own print
//! dialog opens, which chooses the printer. Errors the page knows: `unavailable`, `failed`, `timeout`.
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

/// Paper sizes are in millimetres, of the sheet held upright.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct PrintJob {
    /// Empty: the default printer.
    #[serde(default)]
    pub printer: String,
    pub copies: i32,
    pub color: bool,
    /// `off`, `long` (turned over the long edge) or `short`
    pub duplex: String,
    pub landscape: bool,
    pub width_mm: f64,
    pub height_mm: f64,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterList {
    pub printers: Vec<String>,
    pub default_printer: String,
}

/// Listing network printers can take a while: never on the window's thread.
#[tauri::command]
pub async fn print_list() -> Result<PrinterList, String> {
    tauri::async_runtime::spawn_blocking(platform::printers).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn print_page(window: WebviewWindow, job: PrintJob) -> Result<(), String> {
    platform::print(&window, job).await
}

#[tauri::command]
pub async fn print_pdf(window: WebviewWindow, job: PrintJob, path: String) -> Result<(), String> {
    platform::print_to_pdf(&window, job, path).await
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;
    use tauri::webview::PlatformWebview;
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{PrintCompletedHandler, PrintToPdfCompletedHandler};
    use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Graphics::Printing::{EnumPrintersW, GetDefaultPrinterW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_4W};

    const MM_PER_INCH: f64 = 25.4;
    type Answer = Result<(), String>;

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
                    for record in std::slice::from_raw_parts(buffer.as_ptr().cast::<PRINTER_INFO_4W>(), count as usize) {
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

    /// The sheets fill the paper: their margins are in the page itself.
    unsafe fn settings_of(webview: &PlatformWebview, job: &PrintJob, pdf: bool) -> windows::core::Result<ICoreWebView2PrintSettings> {
        let environment: ICoreWebView2Environment6 = webview.environment().cast()?;
        let settings = environment.CreatePrintSettings()?;
        settings.SetOrientation(if job.landscape { COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE } else { COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT })?;
        settings.SetPageWidth(job.width_mm / MM_PER_INCH)?;
        settings.SetPageHeight(job.height_mm / MM_PER_INCH)?;
        for set in [ICoreWebView2PrintSettings::SetMarginTop, ICoreWebView2PrintSettings::SetMarginBottom, ICoreWebView2PrintSettings::SetMarginLeft, ICoreWebView2PrintSettings::SetMarginRight] {
            set(&settings, 0.0)?;
        }
        settings.SetShouldPrintBackgrounds(true)?;
        settings.SetShouldPrintHeaderAndFooter(false)?;
        if !pdf {
            let more: ICoreWebView2PrintSettings2 = settings.cast()?;
            more.SetCopies(job.copies.clamp(1, 999))?;
            more.SetColorMode(if job.color { COREWEBVIEW2_PRINT_COLOR_MODE_COLOR } else { COREWEBVIEW2_PRINT_COLOR_MODE_GRAYSCALE })?;
            more.SetDuplex(match job.duplex.as_str() {
                "long" => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_LONG_EDGE,
                "short" => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_SHORT_EDGE,
                _ => COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED,
            })?;
            if !job.printer.is_empty() {
                more.SetPrinterName(PCWSTR(HSTRING::from(job.printer.as_str()).as_ptr()))?;
            }
        }
        Ok(settings)
    }

    /// Starts on the window's thread, waits for the answer on a worker.
    async fn ask(window: &WebviewWindow, begin: impl FnOnce(&PlatformWebview, mpsc::Sender<Answer>) -> windows::core::Result<()> + Send + 'static) -> Answer {
        let (sender, receiver) = mpsc::channel::<Answer>();
        window
            .with_webview(move |webview| {
                if let Err(error) = begin(&webview, sender.clone()) {
                    let _ = sender.send(Err(error.to_string()));
                }
            })
            .map_err(|error| error.to_string())?;
        tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(Duration::from_secs(180)))
            .await
            .map_err(|error| error.to_string())?
            .map_err(|_| "timeout".to_string())?
    }

    pub async fn print(window: &WebviewWindow, job: PrintJob) -> Answer {
        ask(window, move |webview, done| unsafe {
            let core: ICoreWebView2_16 = webview.controller().CoreWebView2()?.cast()?;
            let settings = settings_of(webview, &job, false)?;
            let handler = PrintCompletedHandler::create(Box::new(move |result, status| {
                let _ = done.send(match (result, status) {
                    (Ok(()), COREWEBVIEW2_PRINT_STATUS_SUCCEEDED) => Ok(()),
                    (Ok(()), COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE) => Err("unavailable".into()),
                    (Ok(()), _) => Err("failed".into()),
                    (Err(error), _) => Err(error.to_string()),
                });
                Ok(())
            }));
            core.Print(&settings, &handler)
        })
        .await
    }

    pub async fn print_to_pdf(window: &WebviewWindow, job: PrintJob, path: String) -> Answer {
        ask(window, move |webview, done| unsafe {
            let core: ICoreWebView2_7 = webview.controller().CoreWebView2()?.cast()?;
            let settings = settings_of(webview, &job, true)?;
            let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
                let _ = done.send(match result {
                    Ok(()) if ok => Ok(()),
                    Ok(()) => Err("failed".into()),
                    Err(error) => Err(error.to_string()),
                });
                Ok(())
            }));
            core.PrintToPdf(PCWSTR(HSTRING::from(path.as_str()).as_ptr()), &settings, &handler)
        })
        .await
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    pub fn printers() -> PrinterList {
        PrinterList::default()
    }

    /// The system's print dialog.
    pub async fn print(window: &WebviewWindow, _job: PrintJob) -> Result<(), String> {
        window.print().map_err(|error| error.to_string())
    }

    pub async fn print_to_pdf(_window: &WebviewWindow, _job: PrintJob, _path: String) -> Result<(), String> {
        Err("failed".to_string())
    }
}
