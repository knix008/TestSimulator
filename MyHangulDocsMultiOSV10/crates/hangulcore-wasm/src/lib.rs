//! The engine for the page. Four functions are the whole interface:
//!
//! * `hd_alloc(n)` gives room for a request, `hd_free(p, n)` takes it back.
//! * `hd_call(p, n, d, m)` runs the request `{"m": method, "v": arguments}` of `n` bytes at `p` with
//!   the `m` bytes at `d` (a file, a font …) and gives the address of the answer.
//! * `hd_len()` is the length of that answer: `[length of the JSON: u32][JSON][bytes]`, the JSON
//!   being `{"ok": value}` or `{"error": text}`. The page frees it with `hd_free(address, length)`.

use hangulcore::api::App;
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};

thread_local! {
    static APP: RefCell<App> = RefCell::new({ watch(); App::new() });
    static LEN: Cell<usize> = const { Cell::new(0) };
}

// `hd_progress(stage, done, total)`: the page hears how far long work is.
#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" { fn hd_progress(stage: u32, done: u32, total: u32); }
#[cfg(target_arch = "wasm32")]
fn watch() { hangulcore::util::on_progress(|s, d, t| unsafe { hd_progress(s as u32, d, t) }) }
#[cfg(not(target_arch = "wasm32"))]
fn watch() {}

fn boxed(bytes: Vec<u8>) -> *mut u8 { Box::into_raw(bytes.into_boxed_slice()) as *mut u8 }

#[no_mangle]
pub extern "C" fn hd_alloc(n: usize) -> *mut u8 { boxed(vec![0; n]) }

/// # Safety
/// `p` and `n` are an address and length given by `hd_alloc` or `hd_call`, and are not used again.
#[no_mangle]
pub unsafe extern "C" fn hd_free(p: *mut u8, n: usize) {
    if !p.is_null() { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, n))); }
}

/// # Safety
/// `p`/`n` and `d`/`m` are blocks given by `hd_alloc` (or an empty one).
#[no_mangle]
pub unsafe extern "C" fn hd_call(p: *const u8, n: usize, d: *const u8, m: usize) -> *mut u8 {
    let bytes = |p: *const u8, n: usize| if n == 0 { &[][..] } else { std::slice::from_raw_parts(p, n) };
    let (request, data) = (bytes(p, n), bytes(d, m));
    let reply = serde_json::from_slice::<Value>(request).map_err(|e| e.to_string()).and_then(|r| {
        let method = r["m"].as_str().unwrap_or_default();
        APP.with(|a| a.borrow_mut().call(method, &r["v"], data))
    });
    let (value, extra) = match reply {
        Ok((v, extra)) => (json!({ "ok": v }), extra),
        Err(e) => (json!({ "error": e }), Vec::new()),
    };
    let text = serde_json::to_vec(&value).unwrap_or_default();
    let mut out = Vec::with_capacity(4 + text.len() + extra.len());
    out.extend_from_slice(&(text.len() as u32).to_le_bytes());
    out.extend_from_slice(&text);
    out.extend_from_slice(&extra);
    LEN.with(|l| l.set(out.len()));
    boxed(out)
}

#[no_mangle]
pub extern "C" fn hd_len() -> usize { LEN.with(Cell::get) }
