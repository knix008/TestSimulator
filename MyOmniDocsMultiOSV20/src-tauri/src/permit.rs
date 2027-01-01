//! The permission window: what a macro wants to do (or the messages that would be sent), in a window the
//! program itself opens and whose answer it takes from that window alone. The page cannot answer for the
//! user: the window's name is made here, and only a call from the window of that name counts. Closing the
//! window means no.
use serde_json::Value;
use std::collections::HashMap;
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Choice {
    Once,
    /// The same again needs no question until the macro ends.
    Run,
    Refuse,
}

static WAITING: Mutex<Option<HashMap<String, Sender<Choice>>>> = Mutex::new(None);

fn waiting<T>(f: impl FnOnce(&mut HashMap<String, Sender<Choice>>) -> T) -> T {
    f(WAITING.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashMap::new))
}

/// The answer of the window `label`; false when no such window was asked.
fn answer(label: &str, choice: &str) -> bool {
    let choice = match choice {
        "once" => Choice::Once,
        "run" => Choice::Run,
        _ => Choice::Refuse,
    };
    waiting(|w| w.remove(label)).is_some_and(|s| s.send(choice).is_ok())
}

/// Opens the window and waits for the answer. Not for the main thread: the window needs it.
pub fn ask(app: &AppHandle, owner: &str, params: &Value) -> Choice {
    let mut bytes = [0u8; 12];
    if getrandom::getrandom(&mut bytes).is_err() {
        return Choice::Refuse;
    }
    let label = format!("permit-{}", bytes.iter().map(|b| format!("{b:02x}")).collect::<String>());
    let (sender, receiver) = channel();
    waiting(|w| w.insert(label.clone(), sender));
    if open(app, owner, &label, params).is_err() {
        answer(&label, "");
    }
    receiver.recv().unwrap_or(Choice::Refuse)
}

fn open(app: &AppHandle, owner: &str, label: &str, params: &Value) -> Result<(), String> {
    let parent = app.get_webview_window(owner).or_else(|| app.get_webview_window("main")).ok_or("no owner window")?;
    const SIZE: (f64, f64) = (560.0, 320.0);
    let title = "MyOmniDocs";
    let init = serde_json::json!({ "id": label, "kind": "permit", "params": params, "owner": parent.label(), "title": title, "width": SIZE.0, "height": SIZE.1, "fixed": false });
    let script = format!("window.__MYOMNIDOCS_VIEW__ = 'dialog'; window.__MYOMNIDOCS_DIALOG__ = JSON.parse({});", serde_json::to_string(&init.to_string()).map_err(|e| e.to_string())?);
    let (x, y) = crate::centred_on(&parent, SIZE.0, SIZE.1);
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::default())
        .additional_browser_args(crate::BROWSER_ARGS)
        .title(title)
        .decorations(false)
        .shadow(true)
        .resizable(false)
        .inner_size(SIZE.0, SIZE.1)
        .position(x, y)
        .visible(false)
        .parent(&parent)
        .map_err(|e| e.to_string())?
        .initialization_script(&script)
        .build()
        .map_err(|e| e.to_string())?;
    let label = label.to_string();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            answer(&label, "");
        }
    });
    Ok(())
}

/// From the permission window: "once", "run" or anything else for no.
#[tauri::command]
pub fn permit_answer(window: WebviewWindow, choice: String) -> bool {
    answer(window.label(), &choice)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_window_that_was_asked_answers() {
        let (sender, receiver) = channel();
        waiting(|w| w.insert("permit-test".into(), sender));
        assert!(!answer("main", "once") && !answer("permit-other", "run"));
        assert!(receiver.try_recv().is_err());
        assert!(answer("permit-test", "once"));
        assert_eq!(receiver.recv().unwrap(), Choice::Once);
        // The window is closed afterwards: that says nothing more.
        assert!(!answer("permit-test", ""));
        let (sender, receiver) = channel();
        waiting(|w| w.insert("permit-closed".into(), sender));
        answer("permit-closed", "");
        assert_eq!(receiver.recv().unwrap(), Choice::Refuse);
    }
}
