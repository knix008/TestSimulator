//! The print window (print.html): a window of its own, the printers of this computer, its sheets straight to the
//! chosen printer, and the same sheets as a PDF file.
//!
//! Windows prints without a dialog through WebView2. Elsewhere the printer list is empty and the system's own print
//! dialog opens, which chooses the printer. Errors the page knows: `unavailable`, `failed`, `timeout`, `file-printer`.
use crate::{popout, window_icon, BROWSER_ARGS};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const LABEL: &str = "print";
const SIZE: (f64, f64) = (1240.0, 860.0);

/// The sheet as it is laid out, in millimetres: a landscape sheet is wider than tall.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct PrintJob {
    /// Empty: the default printer.
    #[serde(default)]
    pub printer: String,
    #[serde(default = "one")]
    pub copies: i32,
    #[serde(default = "yes")]
    pub collate: bool,
    #[serde(default = "yes")]
    pub color: bool,
    /// `off`, `long` (turned over the long edge) or `short`
    #[serde(default)]
    pub duplex: String,
    pub width_mm: f64,
    pub height_mm: f64,
}

fn one() -> i32 {
    1
}
fn yes() -> bool {
    true
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Printer {
    pub name: String,
    pub is_default: bool,
    /// It writes a file and its driver would ask for the name in a dialog: the page makes the PDF itself instead.
    pub file_output: bool,
}

/// What the page may ask the window for: `doc=UsersGuide.html`, `job=ab12&n=3`.
pub fn safe_query(query: &str) -> Option<String> {
    let fine = query.len() < 200 && !query.contains("..") && query.chars().all(|c| c.is_ascii_alphanumeric() || "._-=&".contains(c));
    fine.then(|| query.to_string())
}

/// Printers that write a file instead of paper, by port or by name.
pub fn writes_file(name: &str, port: &str) -> bool {
    let port = port.trim().to_ascii_uppercase();
    let name = name.to_lowercase();
    port.split(',').any(|p| matches!(p.trim(), "FILE:" | "PORTPROMPT:")) || port.ends_with(".PDF") || port.ends_with(".XPS") || port.contains("ONENOTE")
        || name.contains("print to pdf") || name.contains("xps document writer") || name.contains("onenote") || name.ends_with(" pdf")
}

/// Inches for WebView2: the paper upright, and whether it lies on its side.
pub fn paper_inches(job: &PrintJob) -> (f64, f64, bool) {
    let (w, h) = (job.width_mm.clamp(10.0, 5000.0) / 25.4, job.height_mm.clamp(10.0, 5000.0) / 25.4);
    (w.min(h), w.max(h), w > h)
}

/// Opens the print window, or shows new content in the one that is open.
#[tauri::command]
pub async fn open_print_window(app: AppHandle, query: String, title: String) -> Result<(), String> {
    let query = safe_query(&query).ok_or_else(|| format!("not a print address: {query}"))?;
    static CREATING: Mutex<()> = Mutex::new(());
    let _guard = CREATING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.eval(format!("location.replace('/print.html?{query}')"));
        let _ = window.set_title(&title);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    // Not larger than the screen it opens on.
    let (width, height) = app
        .get_webview_window("main")
        .and_then(|main| main.current_monitor().ok().flatten())
        .map(|monitor| {
            let area = monitor.work_area().size.to_logical::<f64>(monitor.scale_factor());
            (SIZE.0.min(area.width - 20.0), SIZE.1.min(area.height - 50.0))
        })
        .unwrap_or(SIZE);
    let _building = popout::Building::begin();
    let window = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App(format!("print.html?{query}").into()))
        .title(title)
        .decorations(true)
        .resizable(true)
        .inner_size(width, height)
        .min_inner_size(860.0, 560.0)
        .center()
        .additional_browser_args(BROWSER_ARGS)
        .build()
        .map_err(|error| error.to_string())?;
    window_icon::apply(&window);
    Ok(())
}

/// Listing network printers can take seconds: never on the window's thread.
#[tauri::command]
pub async fn print_list() -> Result<Vec<Printer>, String> {
    tauri::async_runtime::spawn_blocking(platform::printers).await.map_err(|e| e.to_string())
}

/// Prints the calling window's sheets, with no dialog.
#[tauri::command]
pub async fn print_sheets(window: WebviewWindow, job: PrintJob) -> Result<(), String> {
    // Never a silent job to a printer that writes a file: its driver would put up its own dialog.
    let printers = print_list().await?;
    if printers.iter().any(|p| p.file_output && if job.printer.is_empty() { p.is_default } else { p.name == job.printer }) {
        return Err("file-printer".into());
    }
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
    use windows::core::{Interface, HSTRING, PWSTR};
    use windows::Win32::Graphics::Printing::{EnumPrintersW, GetDefaultPrinterW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_5W};

    type Answer = Result<(), String>;

    fn default_printer() -> String {
        // One call with room for any name: each call may ask the network.
        let mut wide = vec![0u16; 1024];
        let mut length = wide.len() as u32;
        if unsafe { GetDefaultPrinterW(Some(PWSTR(wide.as_mut_ptr())), &mut length) }.as_bool() {
            String::from_utf16_lossy(&wide[..wide.iter().position(|&c| c == 0).unwrap_or(0)])
        } else {
            String::new()
        }
    }

    pub fn printers() -> Vec<Printer> {
        let default = default_printer();
        let mut out = Vec::new();
        unsafe {
            let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
            let (mut needed, mut count) = (0u32, 0u32);
            let _ = EnumPrintersW(flags, None, 5, None, &mut needed, &mut count);
            if needed == 0 {
                return out;
            }
            // A u64 buffer keeps the records aligned.
            let mut buffer = vec![0u64; (needed as usize).div_ceil(8)];
            let bytes = std::slice::from_raw_parts_mut(buffer.as_mut_ptr().cast::<u8>(), needed as usize);
            if EnumPrintersW(flags, None, 5, Some(bytes), &mut needed, &mut count).is_err() {
                return out;
            }
            for record in std::slice::from_raw_parts(buffer.as_ptr().cast::<PRINTER_INFO_5W>(), count as usize) {
                if record.pPrinterName.is_null() {
                    continue;
                }
                let name = record.pPrinterName.to_string().unwrap_or_default();
                let port = if record.pPortName.is_null() { String::new() } else { record.pPortName.to_string().unwrap_or_default() };
                out.push(Printer { is_default: name == default, file_output: writes_file(&name, &port), name });
            }
        }
        out.sort_by_key(|printer| printer.name.to_lowercase());
        out
    }

    /// The sheets fill the paper: their margins are in the page itself.
    unsafe fn settings_of(webview: &PlatformWebview, job: &PrintJob, pdf: bool) -> windows::core::Result<ICoreWebView2PrintSettings> {
        let environment: ICoreWebView2Environment6 = webview.environment().cast()?;
        let settings = environment.CreatePrintSettings()?;
        let (width, height, landscape) = paper_inches(job);
        settings.SetOrientation(if landscape { COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE } else { COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT })?;
        settings.SetPageWidth(width)?;
        settings.SetPageHeight(height)?;
        for set in [ICoreWebView2PrintSettings::SetMarginTop, ICoreWebView2PrintSettings::SetMarginBottom, ICoreWebView2PrintSettings::SetMarginLeft, ICoreWebView2PrintSettings::SetMarginRight] {
            set(&settings, 0.0)?;
        }
        settings.SetScaleFactor(1.0)?;
        settings.SetShouldPrintBackgrounds(true)?;
        settings.SetShouldPrintHeaderAndFooter(false)?;
        settings.SetShouldPrintSelectionOnly(false)?;
        if !pdf {
            let more: ICoreWebView2PrintSettings2 = settings.cast()?;
            more.SetMediaSize(COREWEBVIEW2_PRINT_MEDIA_SIZE_CUSTOM)?;
            more.SetPagesPerSide(1)?;
            more.SetCopies(job.copies.clamp(1, 999))?;
            more.SetCollation(if job.collate { COREWEBVIEW2_PRINT_COLLATION_COLLATED } else { COREWEBVIEW2_PRINT_COLLATION_UNCOLLATED })?;
            more.SetColorMode(if job.color { COREWEBVIEW2_PRINT_COLOR_MODE_COLOR } else { COREWEBVIEW2_PRINT_COLOR_MODE_GRAYSCALE })?;
            more.SetDuplex(match job.duplex.as_str() {
                "long" => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_LONG_EDGE,
                "short" => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_SHORT_EDGE,
                _ => COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED,
            })?;
            if !job.printer.is_empty() {
                more.SetPrinterName(&HSTRING::from(job.printer.as_str()))?;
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
                    let _ = sender.send(Err(error.message()));
                }
            })
            .map_err(|error| error.to_string())?;
        tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(Duration::from_secs(300)))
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
                    (Err(error), _) => Err(error.message()),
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
                    Err(error) => Err(error.message()),
                });
                Ok(())
            }));
            core.PrintToPdf(&HSTRING::from(path.as_str()), &settings, &handler)
        })
        .await
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    pub fn printers() -> Vec<Printer> {
        Vec::new()
    }

    /// The system's print dialog.
    pub async fn print(window: &WebviewWindow, _job: PrintJob) -> Result<(), String> {
        window.print().map_err(|error| error.to_string())
    }

    pub async fn print_to_pdf(_window: &WebviewWindow, _job: PrintJob, _path: String) -> Result<(), String> {
        Err("failed".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn job(width_mm: f64, height_mm: f64) -> PrintJob {
        serde_json::from_str(&format!(r#"{{"widthMm":{width_mm},"heightMm":{height_mm}}}"#)).unwrap()
    }

    #[test]
    fn a_job_says_only_what_differs() {
        let job = job(210.0, 297.0);
        assert_eq!((job.copies, job.collate, job.color, job.duplex.as_str(), job.printer.as_str()), (1, true, true, "", ""));
    }

    #[test]
    fn the_paper_is_given_upright_with_its_orientation() {
        let (w, h, landscape) = paper_inches(&job(297.0, 210.0));
        assert!((w - 8.268).abs() < 0.001 && (h - 11.693).abs() < 0.001 && landscape);
        let (w, h, landscape) = paper_inches(&job(210.0, 297.0));
        assert!((w - 8.268).abs() < 0.001 && (h - 11.693).abs() < 0.001 && !landscape);
    }

    #[test]
    fn only_plain_addresses_open() {
        assert_eq!(safe_query("doc=UsersGuide.en.html").as_deref(), Some("doc=UsersGuide.en.html"));
        assert_eq!(safe_query("job=ab12&n=3").as_deref(), Some("job=ab12&n=3"));
        for bad in ["doc=../x", "a'b", "a/b", "a b", "x\"", "<"] {
            assert!(safe_query(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn printers_that_write_a_file_are_known() {
        assert!(writes_file("Microsoft Print to PDF", "PORTPROMPT:"));
        assert!(writes_file("Any", "LPT1:, file:"));
        assert!(writes_file("OneNote (Desktop)", "nul:"));
        assert!(writes_file("Microsoft XPS Document Writer", ""));
        assert!(!writes_file("Office LaserJet", "USB001"));
        assert!(!writes_file("Office LaserJet", "192.168.0.9"));
    }

    #[test]
    fn listing_printers_never_fails_and_has_at_most_one_default() {
        assert!(platform::printers().iter().filter(|p| p.is_default).count() <= 1);
    }
}
