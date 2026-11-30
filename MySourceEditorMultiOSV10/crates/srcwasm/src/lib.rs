//! srccore for the browser. The page (a Web Worker, src/core/core-worker.js) loads the .wasm and talks through
//! these exports (no wasm-bindgen):
//!   sc_alloc(len) → ptr          reserve `len` bytes for a request
//!   sc_free(ptr, len)            give a buffer back
//!   sc_call(ptr, len) → ptr      run {"method": ..., "args": {...}} (UTF-8 JSON); result JSON {"ok": v} | {"error": "…"}
//!   sc_result_len(ptr) → len     the length of a buffer this module returned
//! Imports: env.sc_progress(done, total) → 1 to go on, 0 to cancel (long calls report through it).
use srccore::Engine;
use std::cell::RefCell;
use std::collections::HashMap;

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" {
    fn sc_progress(done: f64, total: f64) -> i32;
}

#[cfg(target_arch = "wasm32")]
fn report(done: u64, total: u64) -> bool {
    unsafe { sc_progress(done as f64, total as f64) != 0 }
}
#[cfg(not(target_arch = "wasm32"))]
fn report(_done: u64, _total: u64) -> bool {
    true
}

thread_local! {
    static ENGINE: RefCell<Engine> = RefCell::new(Engine::new());
    static LENS: RefCell<HashMap<usize, usize>> = RefCell::new(HashMap::new());
}

fn give(bytes: Vec<u8>) -> *mut u8 {
    let len = bytes.len();
    let boxed = if len == 0 { vec![0u8].into_boxed_slice() } else { bytes.into_boxed_slice() };
    let ptr = Box::into_raw(boxed) as *mut u8;
    LENS.with(|l| l.borrow_mut().insert(ptr as usize, len));
    ptr
}

#[no_mangle]
pub extern "C" fn sc_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len.max(1));
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr` must come from `sc_alloc(len)` or be a result of this module.
#[no_mangle]
pub unsafe extern "C" fn sc_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    match LENS.with(|l| l.borrow_mut().remove(&(ptr as usize))) {
        Some(n) => drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, n.max(1)))),
        None => drop(Vec::from_raw_parts(ptr, 0, len.max(1))),
    }
}

#[no_mangle]
pub extern "C" fn sc_result_len(ptr: *const u8) -> usize {
    LENS.with(|l| l.borrow().get(&(ptr as usize)).copied().unwrap_or(0))
}

/// # Safety
/// `ptr..ptr+len` must be a request written into a buffer from `sc_alloc`.
#[no_mangle]
pub unsafe extern "C" fn sc_call(ptr: *const u8, len: usize) -> *mut u8 {
    let input = std::slice::from_raw_parts(ptr, len);
    let reply = match serde_json::from_slice::<serde_json::Value>(input) {
        Ok(req) => {
            let method = req.get("method").and_then(|m| m.as_str()).unwrap_or("").to_string();
            let args = req.get("args").cloned().unwrap_or(serde_json::Value::Null);
            match ENGINE.with(|e| e.borrow_mut().call_with(&method, &args, &mut report)) {
                Ok(v) => serde_json::json!({ "ok": v }),
                Err(e) => serde_json::json!({ "error": e }),
            }
        }
        Err(e) => serde_json::json!({ "error": format!("bad request: {e}") }),
    };
    give(serde_json::to_vec(&reply).unwrap_or_else(|_| b"{\"error\":\"encode\"}".to_vec()))
}
