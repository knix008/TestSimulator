//! Printing straight to a chosen printer, without the system's print dialog (the print window's
//! Print button). Windows only: WebView2 prints the calling window's print view silently with a
//! printer name and the page setup. On other systems the printer list is empty and the print window
//! uses the system dialog instead (`print_window`).
//!
//! Errors come back as short codes ("unavailable", "failed", "timeout" or a system message); the
//! print window shows them in the user's language.
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

/// What the print window asks for. Sizes are in millimetres, the paper already turned for landscape.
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
    #[serde(default)]
    pub margin_top_mm: f64,
    #[serde(default)]
    pub margin_right_mm: f64,
    #[serde(default)]
    pub margin_bottom_mm: f64,
    #[serde(default)]
    pub margin_left_mm: f64,
    /// "" (all pages) or a list such as "1-3,5".
    #[serde(default)]
    pub page_ranges: String,
    /// "color" (default) or "gray".
    #[serde(default)]
    pub color: String,
    /// "" / "one" (one-sided), "long" or "short" (two-sided, flipped on that edge).
    #[serde(default)]
    pub duplex: String,
    #[serde(default = "yes")]
    pub background: bool,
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
    /// Printers that write a file and ask for its name (Microsoft Print to PDF, the XPS writer: port
    /// PORTPROMPT: or FILE:). WebView2 cannot print to them without a dialog, so the print window
    /// saves a PDF for them instead.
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

/// The job in WebView2's units: inches for the paper and the margins, copies inside what a printer accepts.
#[derive(Debug, PartialEq)]
pub struct JobValues {
    pub width: f64,
    pub height: f64,
    pub margins: [f64; 4],
    pub copies: i32,
}

pub fn job_values(job: &PrintJob) -> JobValues {
    let inch = |mm: f64| (mm.max(0.0)) / MM_PER_INCH;
    JobValues {
        width: inch(job.width_mm),
        height: inch(job.height_mm),
        margins: [inch(job.margin_top_mm), inch(job.margin_right_mm), inch(job.margin_bottom_mm), inch(job.margin_left_mm)],
        copies: job.copies.clamp(1, 999),
    }
}

/// A page list WebView2 accepts ("1-3,5"): digits, commas and dashes only; anything else is "all pages".
pub fn clean_ranges(text: &str) -> String {
    let compact: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    let valid = !compact.is_empty()
        && compact.split(',').all(|part| {
            let mut ends = part.split('-');
            let first = ends.next().unwrap_or("");
            let second = ends.next();
            ends.next().is_none()
                && !first.is_empty()
                && first.chars().all(|c| c.is_ascii_digit())
                && second.is_none_or(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
        });
    if valid {
        compact
    } else {
        String::new()
    }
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
        let v = job_values(job);
        let environment: ICoreWebView2Environment6 = webview.environment().cast()?;
        let settings = environment.CreatePrintSettings()?;
        settings.SetOrientation(COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT)?;
        settings.SetPageWidth(v.width)?;
        settings.SetPageHeight(v.height)?;
        settings.SetMarginTop(v.margins[0])?;
        settings.SetMarginRight(v.margins[1])?;
        settings.SetMarginBottom(v.margins[2])?;
        settings.SetMarginLeft(v.margins[3])?;
        settings.SetShouldPrintBackgrounds(job.background)?;
        settings.SetShouldPrintHeaderAndFooter(false)?;
        let more: ICoreWebView2PrintSettings2 = settings.cast()?;
        more.SetCopies(v.copies)?;
        more.SetColorMode(if job.color == "gray" { COREWEBVIEW2_PRINT_COLOR_MODE_GRAYSCALE } else { COREWEBVIEW2_PRINT_COLOR_MODE_COLOR })?;
        more.SetDuplex(match job.duplex.as_str() {
            "long" => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_LONG_EDGE,
            "short" => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_SHORT_EDGE,
            _ => COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED,
        })?;
        let ranges = clean_ranges(&job.page_ranges);
        if !ranges.is_empty() {
            more.SetPageRanges(PCWSTR(HSTRING::from(ranges.as_str()).as_ptr()))?;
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
                            (Ok(()), COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE) => Err("unavailable".to_string()),
                            (Ok(()), _) => Err("failed".to_string()),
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

    /// The same pages in a PDF file: for printers that write a file, and for the tests (no paper).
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
                            Ok(()) => Err("failed".to_string()),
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
            .map_err(|_| "timeout".to_string())?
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
        Err("direct printing needs Windows".to_string())
    }
}

pub use platform::{print, print_to_pdf, printers};

#[cfg(test)]
mod tests {
    use super::*;

    fn job() -> PrintJob {
        serde_json::from_str(r#"{"widthMm":297,"heightMm":210,"marginTopMm":25.4,"marginLeftMm":12.7,"copies":5000}"#).unwrap()
    }

    #[test]
    fn a4_landscape_and_margins_in_inches_and_copies_in_range() {
        let v = job_values(&job());
        assert!((v.width - 11.692).abs() < 0.001);
        assert!((v.height - 8.268).abs() < 0.001);
        assert!((v.margins[0] - 1.0).abs() < 1e-9 && (v.margins[3] - 0.5).abs() < 1e-9 && v.margins[1] == 0.0);
        assert_eq!(v.copies, 999);
        assert_eq!(job_values(&PrintJob { copies: 0, ..job() }).copies, 1);
    }

    #[test]
    fn the_print_window_sends_camel_case_with_defaults() {
        let j: PrintJob = serde_json::from_str(r#"{"widthMm":210,"heightMm":297}"#).unwrap();
        assert_eq!(j.copies, 1);
        assert_eq!(j.printer, "");
        assert!(j.background);
        assert_eq!(j.duplex, "");
    }

    #[test]
    fn page_ranges_are_checked() {
        assert_eq!(clean_ranges(" 1-3, 5 "), "1-3,5");
        assert_eq!(clean_ranges("2"), "2");
        assert_eq!(clean_ranges(""), "");
        assert_eq!(clean_ranges("1-"), "");
        assert_eq!(clean_ranges("a-3"), "");
        assert_eq!(clean_ranges("1-2-3"), "");
    }

    #[test]
    fn ports_that_ask_for_a_file_name() {
        assert!(is_file_port("PORTPROMPT:"));
        assert!(is_file_port("file:"));
        assert!(is_file_port("LPT1:, FILE:"));
        assert!(!is_file_port("USB001"));
        assert!(!is_file_port(""));
    }

    #[test]
    fn listing_printers_never_fails() {
        let list = printers();
        assert!(list.file_printers.iter().all(|name| list.printers.contains(name)));
    }
}
