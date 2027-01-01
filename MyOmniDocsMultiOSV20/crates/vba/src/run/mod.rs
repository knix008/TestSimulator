//! Running the compiled code: values, the library, built-in objects and the interpreter.
//!
//! The interpreter never waits: when it needs the user (a message box) or its time slice is over it
//! gives control back and goes on later. So an endless loop cannot hang the app, and the same code
//! runs on the desktop and in the browser's WebAssembly.

pub mod dates;
pub mod error;
pub mod finance;
pub mod format;
pub mod library;
pub mod objects;
pub mod ops;
pub mod regex;
pub mod value;
pub mod vm;

use std::cell::{Cell, RefCell};

thread_local! {
    static LANG: RefCell<String> = RefCell::new("en".into());
    /// The local date and time as a day number, given by the page.
    static NOW: Cell<f64> = const { Cell::new(46023.0) };
    static CODE_PAGE: Cell<u16> = const { Cell::new(1252) };
}

/// Sets the language of messages and date texts ("ko", "en").
pub fn set_lang(lang: &str) {
    LANG.with(|l| *l.borrow_mut() = lang.to_string());
}
pub fn lang() -> String {
    LANG.with(|l| l.borrow().clone())
}
pub fn korean() -> bool {
    LANG.with(|l| korean_lang(&l.borrow()))
}
pub fn korean_lang(lang: &str) -> bool {
    lang.starts_with("ko")
}
/// Sets "now" (a day number in local time).
pub fn set_clock(now: f64) {
    NOW.with(|n| n.set(now));
}
pub fn clock() -> f64 {
    NOW.with(Cell::get)
}
/// The code page Chr, Asc and StrConv use.
pub fn set_code_page(cp: u16) {
    CODE_PAGE.with(|c| c.set(cp));
}
pub fn code_page() -> u16 {
    CODE_PAGE.with(Cell::get)
}
