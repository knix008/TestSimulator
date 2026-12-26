//! Three functions are all the page needs: `take` gives room for a question, `call` answers it and
//! `give` takes the answer back. An answer is its length (u32, little endian) and then its bytes.
use draftcore::api::App;
use std::cell::RefCell;

thread_local! {
    static APP: RefCell<App> = RefCell::new(App::default());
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

thread_local! {
    static SCENE: RefCell<Option<draftcore::render::Render>> = const { RefCell::new(None) };
}

/// The scene of a product picture (render.rs `read`). Answers nothing, or what is wrong.
/// # Safety
/// `ptr` and `len` are what `take` gave.
#[no_mangle]
pub unsafe extern "C" fn stage(ptr: *mut u8, len: usize) -> *mut u8 {
    let question = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len));
    let (scene, wrong) = match draftcore::render::read(&question) {
        Ok(r) => (Some(r), String::new()),
        Err(e) => (None, e),
    };
    SCENE.with(|s| *s.borrow_mut() = scene);
    hand_over(wrong.into_bytes())
}

/// One look at some rows of it: four 32-bit floats for each pixel.
#[no_mangle]
pub extern "C" fn look(from: usize, to: usize, round: u32) -> *mut u8 {
    hand_over(SCENE.with(|s| s.borrow().as_ref().map_or_else(Vec::new, |r| r.rows(from, to, round).iter().flat_map(|v| v.to_le_bytes()).collect())))
}
