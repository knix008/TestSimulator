// 박스의 파일을 다른 프로그램으로 끌어 넘긴다 (Electron 의 webContents.startDrag).
//
// 탐색기와 같은 셸 데이터 객체를 넘긴다. 받는 쪽이 복사하든, 옮기든, 바로가기를 만들든
// 그 쪽이 고른다. 손을 뗄 때까지 돌아오지 않는다. 메인 스레드에서 부른다.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};

use windows::core::{implement, Interface, PCWSTR};
use windows::Win32::Foundation::{DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, HWND, POINT, SIZE};
use windows::Win32::Graphics::Gdi::{CreateDIBSection, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS};
use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, IDataObject, CLSCTX_INPROC_SERVER};
use windows::Win32::System::Ole::{DoDragDrop, IDropSource, IDropSource_Impl, OleInitialize, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_MOVE};
use windows::Win32::System::SystemServices::{MK_LBUTTON, MODIFIERKEYS_FLAGS};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    BHID_DataObject, CLSID_DragDropHelper, IDragSourceHelper, IShellItemArray, SHCreateShellItemArrayFromIDLists, SHParseDisplayName,
    SHDRAGIMAGE,
};

use crate::image::Picture;
use crate::reg::wide;
use crate::ui::DragEnd;

// 지금 박스의 것을 끌어 넘기는 중인가, 그리고 우리 박스 창이 놓인 것을 받았는가.
// 둘 다 메인 스레드에서만 바뀐다 (DoDragDrop 이 받는 쪽의 Drop 을 같은 스레드에서 부른다).
static OUT: AtomicBool = AtomicBool::new(false);
static ON_BOX: AtomicBool = AtomicBool::new(false);

// 박스 창의 받는 자리(droptarget)가 부른다. 우리가 내놓은 것이면 참이고, 받았다고 적어 둔다.
// 그러면 창에 알리지 않는다. 놓인 뒤의 일은 끌기를 시작한 쪽(after_drag_out)이 한 번만 한다.
pub fn landed_on_box() -> bool {
    if !OUT.load(Ordering::SeqCst) {
        return false;
    }
    ON_BOX.store(true, Ordering::SeqCst);
    true
}

// Esc 를 눌렀는가. 박스 창은 포커스를 받지 않아 글쇠는 앞에 있는 다른 프로그램으로 간다.
// 그래서 운영체제가 건네는 escape 는 늘 거짓이다. 실제 글쇠를 본다.
// 아래 비트는 '지난번 물은 뒤 눌렸다' 이다. 짧게 톡 친 것도 놓치지 않는다. 끌기를 시작할 때 한 번 비운다.
fn escape_pressed() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_ESCAPE};
    (unsafe { GetAsyncKeyState(VK_ESCAPE.0 as i32) } as u16 & 0x8001) != 0
}

// 왼쪽 단추가 실제로 눌려 있는가. 운영체제가 건네는 keys 는 이 스레드의 입력 상태라
// 웹뷰가 받은 누름이 빠져 있으면 끌기를 시작하자마자 놓은 것으로 끝난다. 실제 단추도 본다.
fn button_down(keys: MODIFIERKEYS_FLAGS) -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};
    if keys & MK_LBUTTON != MODIFIERKEYS_FLAGS(0) {
        return true;
    }
    // GetAsyncKeyState 는 실제 단추를 본다. 단추를 바꿔 쓰면 왼쪽 일은 오른쪽 단추가 한다.
    let key = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 { VK_RBUTTON } else { VK_LBUTTON };
    (unsafe { GetAsyncKeyState(key.0 as i32) } as u16 & 0x8000) != 0
}

#[implement(IDropSource)]
struct Source;

impl IDropSource_Impl for Source_Impl {
    fn QueryContinueDrag(&self, escape: windows::core::BOOL, keys: MODIFIERKEYS_FLAGS) -> windows::core::HRESULT {
        if escape.as_bool() || escape_pressed() {
            return DRAGDROP_S_CANCEL;
        }
        if !button_down(keys) {
            return DRAGDROP_S_DROP;
        }
        windows::core::HRESULT(0)
    }

    fn GiveFeedback(&self, _effect: DROPEFFECT) -> windows::core::HRESULT {
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}

fn data_object(files: &[String]) -> Option<IDataObject> {
    unsafe {
        let mut pidls: Vec<*mut ITEMIDLIST> = Vec::new();
        for f in files {
            let w = wide(&f.replace('/', "\\"));
            let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
            if SHParseDisplayName(PCWSTR(w.as_ptr()), None, &mut pidl, 0, None).is_ok() && !pidl.is_null() {
                pidls.push(pidl);
            }
        }
        if pidls.is_empty() {
            return None;
        }
        let list: Vec<*const ITEMIDLIST> = pidls.iter().map(|p| *p as *const ITEMIDLIST).collect();
        let array: Option<IShellItemArray> = SHCreateShellItemArrayFromIDLists(&list).ok();
        for p in pidls {
            CoTaskMemFree(Some(p as *const c_void));
        }
        let array = array?;
        array.BindToHandler(None, &BHID_DataObject).ok()
    }
}

// 끄는 동안 커서 밑에 보일 그림. 셸은 아래에서 위로 쌓인, 곱한 알파의 비트맵을 받는다.
fn drag_image(pic: &Picture) -> Option<SHDRAGIMAGE> {
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: pic.width as i32,
            biHeight: pic.height as i32,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits: *mut c_void = std::ptr::null_mut();
    unsafe {
        let bmp = CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        let out = std::slice::from_raw_parts_mut(bits as *mut u8, (pic.width * pic.height * 4) as usize);
        let row = (pic.width * 4) as usize;
        for y in 0..pic.height as usize {
            let src = &pic.rgba[y * row..(y + 1) * row];
            let dst = &mut out[(pic.height as usize - 1 - y) * row..(pic.height as usize - y) * row];
            for (d, s) in dst.chunks_exact_mut(4).zip(src.chunks_exact(4)) {
                let a = s[3] as u32;
                d[0] = (s[2] as u32 * a / 255) as u8;
                d[1] = (s[1] as u32 * a / 255) as u8;
                d[2] = (s[0] as u32 * a / 255) as u8;
                d[3] = s[3];
            }
        }
        Some(SHDRAGIMAGE {
            sizeDragImage: SIZE { cx: pic.width as i32, cy: pic.height as i32 },
            ptOffset: POINT { x: pic.width as i32 / 2, y: pic.height as i32 / 2 },
            hbmpDragImage: bmp,
            crColorKey: windows::Win32::Foundation::COLORREF(0xffff_ffff),
        })
    }
}

// 끌어 넘긴다. 운영체제가 끌기를 받아들이지 않았으면 None.
pub fn start(_owner: HWND, files: &[String], icon: Option<&Picture>) -> Option<DragEnd> {
    unsafe {
        let _ = OleInitialize(None);
        let data = data_object(files)?;
        if let Some(pic) = icon {
            if let Ok(helper) = CoCreateInstance::<_, IDragSourceHelper>(&CLSID_DragDropHelper, None, CLSCTX_INPROC_SERVER) {
                if let Some(image) = drag_image(pic) {
                    let _ = helper.InitializeFromBitmap(&image, &data);
                }
            }
        }
        let source: IDropSource = Source.into();
        let mut effect = DROPEFFECT(0);
        ON_BOX.store(false, Ordering::SeqCst);
        OUT.store(true, Ordering::SeqCst);
        // 끌기 전에 누른 Esc 가 남아 있지 않게 비운다.
        let _ = escape_pressed();
        let hr = DoDragDrop(&data, &source, DROPEFFECT_COPY | DROPEFFECT_MOVE | DROPEFFECT_LINK, &mut effect);
        OUT.store(false, Ordering::SeqCst);
        let on_box = ON_BOX.swap(false, Ordering::SeqCst);
        let _ = data.as_raw();
        end_of(hr, effect.0, on_box)
    }
}

// DoDragDrop 의 답을 박스가 할 일로 옮긴다.
fn end_of(hr: windows::core::HRESULT, effect: u32, on_box: bool) -> Option<DragEnd> {
    if hr == DRAGDROP_S_CANCEL {
        return Some(DragEnd::Cancelled);
    }
    if hr != DRAGDROP_S_DROP {
        return None;
    }
    if on_box {
        return Some(DragEnd::OnBox);
    }
    // 받는 쪽이 '아무것도 안 함'으로 답했다: 거절했거나 넣기를 취소했다.
    // 탐색기가 직접 옮긴 경우(최적화된 옮기기)도 이렇게 답하지만, 그때는 파일이 이미 없어 따로 안다.
    Some(DragEnd::Elsewhere { acted: effect != 0 })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_drop_on_a_box_window_belongs_to_the_box() {
        assert_eq!(end_of(DRAGDROP_S_DROP, 0, true), Some(DragEnd::OnBox));
    }

    #[test]
    fn a_refused_or_cancelled_drop_does_nothing() {
        assert_eq!(end_of(DRAGDROP_S_CANCEL, 0, false), Some(DragEnd::Cancelled));
        assert_eq!(end_of(DRAGDROP_S_DROP, 0, false), Some(DragEnd::Elsewhere { acted: false }));
    }

    #[test]
    fn a_drop_another_program_took() {
        assert_eq!(end_of(DRAGDROP_S_DROP, DROPEFFECT_COPY.0, false), Some(DragEnd::Elsewhere { acted: true }));
        assert_eq!(end_of(windows::core::HRESULT(-1), 0, false), None);
    }
}
