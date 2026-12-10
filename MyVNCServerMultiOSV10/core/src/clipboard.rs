//! The system clipboard (text). In test-picture mode an in-memory clipboard stands in, so tests
//! never change the user's real clipboard.

use std::sync::Mutex;

static MEMORY: Mutex<String> = Mutex::new(String::new());

pub fn get(test_mode: bool) -> Option<String> {
    if test_mode {
        return Some(MEMORY.lock().unwrap().clone());
    }
    arboard::Clipboard::new().ok()?.get_text().ok()
}

pub fn set(test_mode: bool, text: &str) -> bool {
    if test_mode {
        *MEMORY.lock().unwrap() = text.to_string();
        return true;
    }
    arboard::Clipboard::new().and_then(|mut c| c.set_text(text.to_string())).is_ok()
}

/// RFB text has LF line ends; the system's may differ.
pub fn to_wire(text: &str) -> String {
    text.replace("\r\n", "\n")
}

pub fn from_wire(text: &str) -> String {
    if cfg!(windows) {
        text.replace("\r\n", "\n").replace('\n', "\r\n")
    } else {
        text.to_string()
    }
}
