//! Package designfile: View › New Window (a mirror window on the same document), View › Arrange All /
//! Cascade, and Swap Displays (slide show + presenter view change displays).
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const MAIN: &str = "main";
const AUDIENCE: &str = "audience";
const PRESENTER: &str = "presenter";
pub const MIRROR_PREFIX: &str = "mirror-";

/// Labels of the open mirror windows, in creation order.
fn mirrors(app: &AppHandle) -> Vec<WebviewWindow> {
    let mut v: Vec<(u64, WebviewWindow)> = app
        .webview_windows()
        .into_iter()
        .filter_map(|(l, w)| l.strip_prefix(MIRROR_PREFIX).and_then(|n| n.parse::<u64>().ok()).map(|n| (n, w)))
        .collect();
    v.sort_by_key(|(n, _)| *n);
    v.into_iter().map(|(_, w)| w).collect()
}

/// Next free mirror label (`mirror-2`, `mirror-3` … — the main window is window 1).
pub fn next_mirror_label(existing: &[String]) -> String {
    let mut n = 2u64;
    while existing.iter().any(|l| l == &format!("{MIRROR_PREFIX}{n}")) {
        n += 1;
    }
    format!("{MIRROR_PREFIX}{n}")
}

/// Opens a mirror window (mirror.html). Async: creating a window from a sync command deadlocks the Windows webview.
#[tauri::command]
pub async fn df_mirror_open(app: AppHandle, title: Option<String>, edit: Option<String>) -> Result<String, String> {
    let labels: Vec<String> = app.webview_windows().keys().cloned().collect();
    let label = next_mirror_label(&labels);
    let n = label.trim_start_matches(MIRROR_PREFIX).to_string();
    // package limits: `edit` (host + session query) = a full editing window (index.html, frameless like
    // the main window, its own dialog windows); without it the older read-only mirror page
    let url = match edit.as_deref().filter(|q| q.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '=' | '&' | '-' | '_'))) {
        Some(q) => format!("index.html?editwin={n}&{q}"),
        None => format!("mirror.html?n={n}"),
    };
    let editing = url.starts_with("index.html");
    let mut b = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(url.into()))
        .title(title.unwrap_or_else(|| format!("MySpeechMaster : {n}")))
        .inner_size(if editing { 1280.0 } else { 1000.0 }, if editing { 800.0 } else { 660.0 })
        .min_inner_size(520.0, 360.0)
        .resizable(true);
    if editing {
        let popups = app.clone();
        b = b
            .decorations(false)
            .on_new_window(move |url, features| {
                if url.scheme() == "about" {
                    return crate::dialog_window(&popups, &url, features);
                }
                tauri::webview::NewWindowResponse::Deny
            })
            .disable_drag_drop_handler();
    }
    if let Some(main) = app.get_webview_window(MAIN) {
        if let Ok(p) = main.outer_position() {
            let s = main.scale_factor().unwrap_or(1.0);
            let k = (n.parse::<f64>().unwrap_or(2.0) - 1.0) * 32.0;
            b = b.position(f64::from(p.x) / s + 40.0 + k, f64::from(p.y) / s + 40.0 + k);
        }
    }
    let w = b.build().map_err(|e| e.to_string())?;
    let _ = w.set_focus();
    Ok(label)
}

/// Cells of an "Arrange All" tiling: n windows side by side in up to two rows (x, y, w, h).
pub fn tile_cells(n: usize, x: i32, y: i32, w: u32, h: u32) -> Vec<(i32, i32, u32, u32)> {
    if n == 0 {
        return vec![];
    }
    let rows = if n > 3 { 2 } else { 1 };
    let cols = n.div_ceil(rows);
    let cw = w / cols as u32;
    let ch = h / rows as u32;
    (0..n)
        .map(|i| {
            let (r, c) = (i / cols, i % cols);
            (x + (c as u32 * cw) as i32, y + (r as u32 * ch) as i32, cw, ch)
        })
        .collect()
}
/// Cells of a cascade: each window 70 % of the work area, 36 px (scaled) further down and right.
pub fn cascade_cells(n: usize, x: i32, y: i32, w: u32, h: u32, step: i32) -> Vec<(i32, i32, u32, u32)> {
    let (cw, ch) = ((w as f64 * 0.7) as u32, (h as f64 * 0.7) as u32);
    (0..n).map(|i| (x + step * i as i32, y + step * i as i32, cw, ch)).collect()
}

/// View › Arrange All (`mode` "all") / Cascade ("cascade"): the main window and its mirror windows.
#[tauri::command]
pub async fn df_windows_arrange(app: AppHandle, mode: String) -> Result<usize, String> {
    let main = app.get_webview_window(MAIN).ok_or("no main window")?;
    let mut list = vec![main.clone()];
    list.extend(mirrors(&app));
    let mon = main.current_monitor().ok().flatten().or_else(|| main.primary_monitor().ok().flatten()).ok_or("no display")?;
    let a = mon.work_area();
    let step = (36.0 * mon.scale_factor()) as i32;
    let cells = if mode == "cascade" { cascade_cells(list.len(), a.position.x, a.position.y, a.size.width, a.size.height, step) } else { tile_cells(list.len(), a.position.x, a.position.y, a.size.width, a.size.height) };
    for (w, (x, y, cw, ch)) in list.iter().zip(cells) {
        let _ = w.unmaximize();
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
        let _ = w.set_size(tauri::PhysicalSize::new(cw, ch));
        let _ = w.set_focus();
    }
    Ok(list.len())
}

/// Swap Displays: the audience window goes to the presenter view's display (full screen) and the
/// presenter view to the audience's display (maximised).
#[tauri::command]
pub async fn df_show_swap_displays(app: AppHandle) -> Result<bool, String> {
    let (Some(aud), Some(pv)) = (app.get_webview_window(AUDIENCE), app.get_webview_window(PRESENTER)) else { return Ok(false) };
    let (Some(ma), Some(mp)) = (aud.current_monitor().ok().flatten(), pv.current_monitor().ok().flatten()) else { return Ok(false) };
    let _ = aud.set_fullscreen(false);
    let _ = pv.unmaximize();
    let (pa, sa) = (*mp.position(), *mp.size());
    let _ = aud.set_position(tauri::PhysicalPosition::new(pa.x, pa.y));
    let _ = aud.set_size(tauri::PhysicalSize::new(sa.width, sa.height));
    let wa = ma.work_area();
    let _ = pv.set_position(tauri::PhysicalPosition::new(wa.position.x, wa.position.y));
    let _ = pv.set_size(tauri::PhysicalSize::new(wa.size.width, wa.size.height));
    let _ = aud.set_fullscreen(true);
    let _ = pv.maximize();
    let _ = pv.set_focus();
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mirror_labels_count_up() {
        assert_eq!(next_mirror_label(&["main".into()]), "mirror-2");
        assert_eq!(next_mirror_label(&["main".into(), "mirror-2".into(), "mirror-3".into()]), "mirror-4");
    }
    #[test]
    fn tiles_fill_the_work_area() {
        let c = tile_cells(2, 0, 0, 1000, 800);
        assert_eq!(c, vec![(0, 0, 500, 800), (500, 0, 500, 800)]);
        let c = tile_cells(4, 0, 0, 1000, 800);
        assert_eq!(c.len(), 4);
        assert_eq!(c[3], (500, 400, 500, 400));
        let k = cascade_cells(3, 10, 10, 1000, 800, 36);
        assert_eq!(k[2], (82, 82, 700, 560));
    }
}
