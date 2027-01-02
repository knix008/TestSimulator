//! The page needs three functions (and `listen`, to hear how far long ones have come): `take` gives room for a question, `call` answers it and
//! `give` takes the answer back. An answer is its length (u32, little endian) and then its bytes.
use worldcore::api::App;
use std::cell::RefCell;

thread_local! {
    static APP: RefCell<App> = RefCell::new(App::default());
}

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" {
    /// The page is told how far a long calculation has come.
    fn tell(share: f64);
}
#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub extern "C" fn listen() {
    worldcore::tell::listen(|share| unsafe { tell(share) });
}

fn hand_over(bytes: Vec<u8>) -> *mut u8 {
    let mut out = (bytes.len() as u32).to_le_bytes().to_vec();
    out.extend(bytes);
    Box::into_raw(out.into_boxed_slice()) as *mut u8
}

#[no_mangle]
pub extern "C" fn take(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

/// # Safety
/// `ptr` and `len` are what `take` gave.
#[no_mangle]
pub unsafe extern "C" fn call(ptr: *mut u8, len: usize) -> *mut u8 {
    let question = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len));
    hand_over(APP.with(|a| a.borrow_mut().answer(&question)))
}

/// # Safety
/// `ptr` is what `call` gave.
#[no_mangle]
pub unsafe extern "C" fn give(ptr: *mut u8) {
    let len = u32::from_le_bytes([*ptr, *ptr.add(1), *ptr.add(2), *ptr.add(3)]) as usize + 4;
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}
