//! The test picture: a moving pattern that also shows where the remote pointer is and how many keys
//! were typed. Used by the tests, on servers without a display and with `capture = "test"`.
//! Its input goes nowhere but into this picture — the real mouse and keyboard are never touched.

use super::{Capturer, Input, Screen};
use crate::frame::Frame;
use std::sync::Mutex;
use std::time::Instant;

pub const WIDTH: u32 = 1280;
pub const HEIGHT: u32 = 720;

#[derive(Default)]
struct State {
    pointer: (f64, f64),
    buttons: u8,
    keys: u32,
    /// The last keys (keysyms) pressed, newest last.
    typed: Vec<u32>,
    events: Vec<String>,
}

static STATE: Mutex<Option<State>> = Mutex::new(None);
static START: Mutex<Option<Instant>> = Mutex::new(None);
/// Freezes the moving parts (tests that compare pictures).
pub static FROZEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn with<R>(f: impl FnOnce(&mut State) -> R) -> R {
    let mut guard = STATE.lock().unwrap();
    f(guard.get_or_insert_with(State::default))
}

pub fn pointer() -> Option<(f64, f64)> {
    Some(with(|s| s.pointer))
}

/// Input events seen so far ("key 65 down", "pointer 10,20 1"), for the tests.
pub fn events() -> Vec<String> {
    with(|s| s.events.clone())
}

pub fn clear_events() {
    with(|s| s.events.clear());
}

pub struct TestCapturer {
    part: (u32, u32, u32, u32),
}

pub fn screen(part: Option<(u32, u32, u32, u32)>) -> Screen {
    let part = part.map(|(x, y, w, h)| {
        let x = x.min(WIDTH - 1);
        let y = y.min(HEIGHT - 1);
        (x, y, w.clamp(1, WIDTH - x), h.clamp(1, HEIGHT - y))
    });
    let part = part.unwrap_or((0, 0, WIDTH, HEIGHT));
    START.lock().unwrap().get_or_insert_with(Instant::now);
    Screen { capturer: Box::new(TestCapturer { part }), origin: (part.0 as f64, part.1 as f64), scale: 1.0, name: "Test pattern".into(), test: true }
}

/// The full 1280×720 picture at time `t` seconds.
pub fn draw(t: f64) -> Frame {
    let mut f = Frame::new(WIDTH, HEIGHT);
    let shift = (t * 40.0) as u32;
    for y in 0..HEIGHT {
        for x in 0..WIDTH {
            // Colour bands that stay put (good for palette encodings) …
            let band = (x / 160) % 8;
            let base = [0x2b3a55, 0x3e6b8a, 0x4f9d8f, 0x9dbf6a, 0xe0c35a, 0xe08a4a, 0xc95c6b, 0x8a5ca8][band as usize];
            // … and a soft gradient at the bottom (good for JPEG).
            let rgb = if y > HEIGHT - 160 {
                let r = ((x + shift) % 256) as u32;
                let g = (y * 255 / HEIGHT) as u32;
                let b = (255 - (x * 255 / WIDTH)) as u32;
                (r << 16) | (g << 8) | b
            } else {
                base
            };
            f.set_pixel(x, y, rgb);
        }
    }
    // A square going round.
    let cx = (WIDTH as f64 / 2.0 + (t * 1.3).cos() * 360.0) as i32;
    let cy = (HEIGHT as f64 / 2.0 - 80.0 + (t * 1.3).sin() * 180.0) as i32;
    fill(&mut f, cx - 40, cy - 40, 80, 80, 0xffffff);
    fill(&mut f, cx - 30, cy - 30, 60, 60, 0xd0402b);
    with(|s| {
        // A block per typed key (up to 32), and the pointer as a cross.
        for (i, k) in s.typed.iter().rev().take(32).enumerate() {
            let shade = 0x404040 + (k % 0x80) * 0x010101;
            fill(&mut f, 20 + i as i32 * 38, 20, 32, 32, shade);
        }
        let (px, py) = (s.pointer.0 as i32, s.pointer.1 as i32);
        let colour = if s.buttons & 1 != 0 { 0xff2020 } else { 0x101010 };
        fill(&mut f, px - 12, py - 1, 25, 3, colour);
        fill(&mut f, px - 1, py - 12, 3, 25, colour);
    });
    f
}

fn fill(f: &mut Frame, x: i32, y: i32, w: i32, h: i32, rgb: u32) {
    for yy in y.max(0)..(y + h).min(f.height as i32) {
        for xx in x.max(0)..(x + w).min(f.width as i32) {
            f.set_pixel(xx as u32, yy as u32, rgb);
        }
    }
}

impl Capturer for TestCapturer {
    fn capture(&mut self) -> Result<Frame, String> {
        let t = if FROZEN.load(std::sync::atomic::Ordering::Relaxed) { 0.0 } else { START.lock().unwrap().get_or_insert_with(Instant::now).elapsed().as_secs_f64() };
        let full = draw(t);
        let (x, y, w, h) = self.part;
        if (x, y, w, h) == (0, 0, WIDTH, HEIGHT) {
            return Ok(full);
        }
        Ok(full.crop(crate::proto::Rect::new(x as u16, y as u16, w as u16, h as u16)))
    }
}

pub struct TestInput;

impl Input for TestInput {
    fn key(&mut self, keysym: u32, down: bool) {
        with(|s| {
            s.events.push(format!("key {keysym} {}", if down { "down" } else { "up" }));
            if down {
                s.keys += 1;
                s.typed.push(keysym);
                if s.typed.len() > 64 {
                    s.typed.remove(0);
                }
            }
        });
    }
    fn scancode(&mut self, keysym: u32, code: u32, down: bool) {
        with(|s| s.events.push(format!("scancode {code} {keysym} {}", if down { "down" } else { "up" })));
        self.key(keysym, down);
    }
    fn pointer(&mut self, x: f64, y: f64, buttons: u8) {
        with(|s| {
            s.pointer = (x, y);
            if s.buttons != buttons || s.events.last().map(|e| !e.starts_with("pointer")).unwrap_or(true) {
                s.events.push(format!("pointer {},{} {}", x as i32, y as i32, buttons));
            }
            s.buttons = buttons;
        });
    }
}
