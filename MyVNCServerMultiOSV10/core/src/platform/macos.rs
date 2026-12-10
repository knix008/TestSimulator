//! macOS: Core Graphics display images, CGEvent for the keyboard and mouse. The system asks the
//! user once to allow "Screen Recording" and "Accessibility" for the program.

use super::keysym as ks;
use super::{Capturer, DisplayInfo, Input, Screen};
use crate::encode::cursor::CursorShape;
use crate::frame::Frame;
use core_graphics::display::{CGDisplay, CGRect};
use core_graphics::event::{CGEvent, CGEventFlags, CGEventTapLocation, CGEventType, CGMouseButton, ScrollEventUnit};
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use core_graphics::geometry::{CGPoint, CGSize};
use core_graphics::window::{kCGNullWindowID, kCGWindowImageDefault, kCGWindowListOptionOnScreenOnly};
use std::process::Command;

pub const NAME: &str = "macOS Core Graphics";

pub fn init() {}

pub fn displays() -> Vec<DisplayInfo> {
    let ids = CGDisplay::active_displays().unwrap_or_default();
    ids.iter()
        .enumerate()
        .map(|(i, id)| {
            let d = CGDisplay::new(*id);
            let b = d.bounds();
            DisplayInfo { index: i, name: format!("Display {}", i + 1), x: b.origin.x as i32, y: b.origin.y as i32, width: d.pixels_wide() as u32, height: d.pixels_high() as u32, primary: d.is_main() }
        })
        .collect()
}

/// The area in points (macOS desktop units).
fn area(display: &str) -> Result<CGRect, String> {
    let ids = CGDisplay::active_displays().map_err(|e| format!("{e:?}"))?;
    if display == "all" || display.is_empty() {
        let mut rect: Option<CGRect> = None;
        for id in ids {
            let b = CGDisplay::new(id).bounds();
            rect = Some(match rect {
                None => b,
                Some(r) => {
                    let x0 = r.origin.x.min(b.origin.x);
                    let y0 = r.origin.y.min(b.origin.y);
                    let x1 = (r.origin.x + r.size.width).max(b.origin.x + b.size.width);
                    let y1 = (r.origin.y + r.size.height).max(b.origin.y + b.size.height);
                    CGRect::new(&CGPoint::new(x0, y0), &CGSize::new(x1 - x0, y1 - y0))
                }
            });
        }
        return rect.ok_or_else(|| "no display".to_string());
    }
    let index: usize = display.parse().map_err(|_| format!("unknown display {display}"))?;
    let id = *ids.get(index).ok_or_else(|| format!("display {index} does not exist"))?;
    Ok(CGDisplay::new(id).bounds())
}

pub struct MacCapturer {
    rect: CGRect,
}

impl Capturer for MacCapturer {
    fn capture(&mut self) -> Result<Frame, String> {
        let image = CGDisplay::screenshot(self.rect, kCGWindowListOptionOnScreenOnly, kCGNullWindowID, kCGWindowImageDefault).ok_or("screen capture failed (is Screen Recording allowed?)")?;
        let (w, h) = (image.width() as u32, image.height() as u32);
        let row = image.bytes_per_row();
        let data = image.data();
        let bytes = data.bytes();
        let mut frame = Frame::new(w, h);
        let out_row = (w * 4) as usize;
        for y in 0..h as usize {
            frame.data[y * out_row..(y + 1) * out_row].copy_from_slice(&bytes[y * row..y * row + out_row]);
        }
        Ok(frame)
    }
}

pub fn open(display: &str, part: Option<(u32, u32, u32, u32)>) -> Result<Screen, String> {
    let full = area(display)?;
    // Pixels per point of the display (2 on Retina screens).
    let scale_px = displays().first().map(|d| d.width as f64 / CGDisplay::main().bounds().size.width.max(1.0)).unwrap_or(1.0).max(1.0);
    let rect = match part {
        Some((x, y, w, h)) => CGRect::new(&CGPoint::new(full.origin.x + x as f64 / scale_px, full.origin.y + y as f64 / scale_px), &CGSize::new(w as f64 / scale_px, h as f64 / scale_px)),
        None => full,
    };
    Ok(Screen { capturer: Box::new(MacCapturer { rect }), origin: (rect.origin.x, rect.origin.y), scale: 1.0 / scale_px, name: display.to_string(), test: false })
}

/// keysym → macOS virtual key code (US layout positions).
fn keycode(keysym: u32) -> Option<u16> {
    let code = match keysym {
        ks::RETURN | ks::KP_ENTER => 36,
        ks::TAB => 48,
        0x20 => 49,
        ks::BACKSPACE => 51,
        ks::ESCAPE => 53,
        ks::META_L | ks::SUPER_L | ks::META_R | ks::SUPER_R => 55,
        ks::SHIFT_L => 56,
        ks::CAPS_LOCK => 57,
        ks::ALT_L => 58,
        ks::CONTROL_L => 59,
        ks::SHIFT_R => 60,
        ks::ALT_R | ks::ISO_LEVEL3_SHIFT => 61,
        ks::CONTROL_R => 62,
        ks::HOME | ks::KP_HOME => 115,
        ks::PAGE_UP | ks::KP_PAGE_UP => 116,
        ks::DELETE | ks::KP_DELETE => 117,
        ks::END | ks::KP_END => 119,
        ks::PAGE_DOWN | ks::KP_PAGE_DOWN => 121,
        ks::LEFT | ks::KP_LEFT => 123,
        ks::RIGHT | ks::KP_RIGHT => 124,
        ks::DOWN | ks::KP_DOWN => 125,
        ks::UP | ks::KP_UP => 126,
        0xffbe => 122,
        0xffbf => 120,
        0xffc0 => 99,
        0xffc1 => 118,
        0xffc2 => 96,
        0xffc3 => 97,
        0xffc4 => 98,
        0xffc5 => 100,
        0xffc6 => 101,
        0xffc7 => 109,
        0xffc8 => 103,
        0xffc9 => 111,
        _ => {
            let c = ks::to_char(keysym)?.to_ascii_lowercase();
            const KEYS: &str = "asdfhgzxcv\0bqweryt123465=97-80]ou[ip\rlj'k;\\,/nm.\t `";
            return KEYS.chars().position(|k| k == c && k != '\0' && k != '\r' && k != '\t').map(|i| i as u16);
        }
    };
    Some(code)
}

pub struct MacInput {
    buttons: u8,
    flags: CGEventFlags,
}

fn source() -> Option<CGEventSource> {
    CGEventSource::new(CGEventSourceStateID::HIDSystemState).ok()
}

impl Input for MacInput {
    fn key(&mut self, keysym: u32, down: bool) {
        let flag = match keysym {
            ks::SHIFT_L | ks::SHIFT_R => Some(CGEventFlags::CGEventFlagShift),
            ks::CONTROL_L | ks::CONTROL_R => Some(CGEventFlags::CGEventFlagControl),
            ks::ALT_L | ks::ALT_R | ks::ISO_LEVEL3_SHIFT => Some(CGEventFlags::CGEventFlagAlternate),
            ks::META_L | ks::META_R | ks::SUPER_L | ks::SUPER_R => Some(CGEventFlags::CGEventFlagCommand),
            _ => None,
        };
        if let Some(f) = flag {
            if down {
                self.flags.insert(f);
            } else {
                self.flags.remove(f);
            }
        }
        let Some(src) = source() else { return };
        let (code, text) = match keycode(keysym) {
            Some(c) => (c, None),
            None => match ks::to_char(keysym) {
                Some(ch) => (0, Some(ch.to_string())),
                None => return,
            },
        };
        if let Ok(event) = CGEvent::new_keyboard_event(src, code, down) {
            if let Some(t) = text {
                event.set_string(&t);
            }
            event.set_flags(self.flags);
            event.post(CGEventTapLocation::HID);
        }
    }

    fn pointer(&mut self, x: f64, y: f64, buttons: u8) {
        let Some(src) = source() else { return };
        let at = CGPoint::new(x, y);
        let kind = if buttons & 1 != 0 {
            CGEventType::LeftMouseDragged
        } else if buttons & 4 != 0 {
            CGEventType::RightMouseDragged
        } else {
            CGEventType::MouseMoved
        };
        if let Ok(e) = CGEvent::new_mouse_event(src.clone(), kind, at, CGMouseButton::Left) {
            e.post(CGEventTapLocation::HID);
        }
        let changed = buttons ^ self.buttons;
        let pairs = [(1u8, CGEventType::LeftMouseDown, CGEventType::LeftMouseUp, CGMouseButton::Left), (4, CGEventType::RightMouseDown, CGEventType::RightMouseUp, CGMouseButton::Right), (2, CGEventType::OtherMouseDown, CGEventType::OtherMouseUp, CGMouseButton::Center)];
        for (bit, press, release, button) in pairs {
            if changed & bit != 0 {
                if let Ok(e) = CGEvent::new_mouse_event(src.clone(), if buttons & bit != 0 { press } else { release }, at, button) {
                    e.post(CGEventTapLocation::HID);
                }
            }
        }
        let pressed = buttons & !self.buttons;
        let wheel = |dy: i32, dx: i32| {
            if let Ok(e) = CGEvent::new_scroll_event(src.clone(), ScrollEventUnit::LINE, 2, dy, dx, 0) {
                e.post(CGEventTapLocation::HID);
            }
        };
        if pressed & 8 != 0 {
            wheel(3, 0);
        }
        if pressed & 16 != 0 {
            wheel(-3, 0);
        }
        if pressed & 32 != 0 {
            wheel(0, 3);
        }
        if pressed & 64 != 0 {
            wheel(0, -3);
        }
        self.buttons = buttons;
    }

    fn release_all(&mut self) {
        for keysym in [ks::SHIFT_L, ks::CONTROL_L, ks::ALT_L, ks::META_L] {
            self.key(keysym, false);
        }
        if let Some((x, y)) = cursor_position() {
            self.pointer(x, y, 0);
        }
    }
}

pub fn input() -> Option<Box<dyn Input>> {
    Some(Box::new(MacInput { buttons: 0, flags: CGEventFlags::CGEventFlagNull }))
}

pub fn cursor_position() -> Option<(f64, f64)> {
    let e = CGEvent::new(source()?).ok()?;
    let p = e.location();
    Some((p.x, p.y))
}

pub fn cursor_shape(last: u64) -> Option<(u64, CursorShape)> {
    (last != 1).then(|| (1, CursorShape::arrow()))
}

pub fn local_idle_ms() -> Option<u64> {
    None
}

pub fn block_local_input(_on: bool) -> bool {
    false
}

pub fn lock_session() -> Result<(), String> {
    let ok = Command::new("pmset").arg("displaysleepnow").status().map(|s| s.success()).unwrap_or(false);
    if ok {
        Ok(())
    } else {
        Err("could not lock the screen".into())
    }
}

pub fn log_off() -> Result<(), String> {
    let ok = Command::new("osascript").args(["-e", "tell application \"System Events\" to log out"]).status().map(|s| s.success()).unwrap_or(false);
    if ok {
        Ok(())
    } else {
        Err("could not log off".into())
    }
}

pub fn hide_wallpaper(_hide: bool) {}
