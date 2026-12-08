//! designcore for the browser. The page loads the .wasm and talks through four exports:
//!   dc_alloc(len) -> ptr        reserve `len` bytes for the request (UTF-8 JSON)
//!   dc_call(ptr, len) -> ptr    run {"method": ..., "args": {...}}; the reply buffer
//!   dc_result_len(ptr) -> len   the reply's length
//!   dc_free(ptr, len)           give a buffer back (request or reply)
//! The reply is JSON: {"ok": value} or {"error": "message"} (designcore::api::call_json).
//! Every buffer is a boxed slice, so its capacity is exactly its length and dc_free can
//! rebuild it from (ptr, len). src/platform/core.js is the other side.

use std::cell::RefCell;
use std::collections::HashMap;

thread_local! {
    static LENS: RefCell<HashMap<usize, usize>> = RefCell::new(HashMap::new());
}

fn leak(bytes: Box<[u8]>) -> *mut u8 {
    Box::into_raw(bytes) as *mut u8
}

#[no_mangle]
pub extern "C" fn dc_alloc(len: usize) -> *mut u8 {
    leak(vec![0u8; len.max(1)].into_boxed_slice())
}

/// # Safety
/// `ptr` must come from `dc_alloc(len)` or be a reply of `dc_call` whose length is `len`.
#[no_mangle]
pub unsafe extern "C" fn dc_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    LENS.with(|l| l.borrow_mut().remove(&(ptr as usize)));
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len.max(1))));
}

#[no_mangle]
pub extern "C" fn dc_result_len(ptr: *const u8) -> usize {
    LENS.with(|l| l.borrow().get(&(ptr as usize)).copied().unwrap_or(0))
}

/// # Safety
/// `ptr` must point at `len` readable bytes (from `dc_alloc`).
#[no_mangle]
pub unsafe extern "C" fn dc_call(ptr: *const u8, len: usize) -> *mut u8 {
    let input = std::slice::from_raw_parts(ptr, len);
    // The reply is JSON, never empty, so (ptr, len) always describes the whole box.
    let reply = designcore::api::call_json(&String::from_utf8_lossy(input)).into_bytes().into_boxed_slice();
    let out_len = reply.len();
    let out = leak(reply);
    LENS.with(|l| l.borrow_mut().insert(out as usize, out_len));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn call_through_the_abi() {
        let request = br#"{"method":"version","args":{}}"#;
        unsafe {
            let p = dc_alloc(request.len());
            std::ptr::copy_nonoverlapping(request.as_ptr(), p, request.len());
            let reply = dc_call(p, request.len());
            dc_free(p, request.len());
            let n = dc_result_len(reply);
            let text = std::str::from_utf8(std::slice::from_raw_parts(reply, n)).unwrap().to_string();
            dc_free(reply, n);
            assert!(text.starts_with(r#"{"ok":"#), "{text}");
        }
    }
}
