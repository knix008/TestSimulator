//! Functions the workbook's macros define: the macro host installs a function here, and a formula
//! with a name no built-in function has asks it.

use crate::eval::{Ctx, V};
use crate::formula::Expr;
use std::cell::{Cell, RefCell};
use std::sync::OnceLock;

/// What the macro host gives.
pub struct Hook {
    /// Calls a function of a workbook's macros (its name in upper case); None: there is none.
    pub call: fn(book: u32, ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V>,
    /// Whether a function is worked out again at every calculation.
    pub volatile: fn(book: u32, name: &str) -> bool,
}

static HOOK: OnceLock<Hook> = OnceLock::new();

thread_local! {
    /// The workbook being calculated on this thread.
    static BOOK: Cell<u32> = const { Cell::new(0) };
    /// Its folder (with the closing separator) and file name; None until it is saved.
    static FILE: RefCell<Option<(String, String)>> = const { RefCell::new(None) };
}

pub fn install(hook: Hook) {
    let _ = HOOK.set(hook);
}

/// Remembers the workbook being calculated until it is dropped.
pub struct Scope(u32, Option<(String, String)>);

pub fn enter(book: u32, file: &Option<(String, String)>) -> Scope {
    Scope(BOOK.replace(book), FILE.replace(file.clone()))
}

/// The file of the workbook being calculated.
pub fn file() -> Option<(String, String)> {
    FILE.with_borrow(Clone::clone)
}

impl Drop for Scope {
    fn drop(&mut self) {
        BOOK.set(self.0);
        FILE.set(self.1.take());
    }
}

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    let book = BOOK.get();
    (HOOK.get()?.call)(book, ctx, name, args)
}

pub fn is_volatile(name: &str) -> bool {
    HOOK.get().is_some_and(|h| (h.volatile)(BOOK.get(), name))
}
