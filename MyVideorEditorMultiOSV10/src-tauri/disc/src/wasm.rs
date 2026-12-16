//! The doors of the WebAssembly module (src/convert/disc-worker.js): the page gives the bytes of its
//! files when they are asked for and takes the image as it grows. A job is text, one thing a line.
use crate::bd;
use crate::data::{self, DataFile};
use crate::dvd::{self, Page};
use crate::menu::{Button, Target};
use crate::Source;
use std::io::{self, Write};

#[link(wasm_import_module = "page")]
extern "C" {
    fn read(file: u32, at: f64, to: *mut u8, len: usize) -> i32;
    fn write(from: *const u8, len: usize) -> i32;
    fn progress(part: f64);
    fn failed(from: *const u8, len: usize);
}

struct PageFile(u32, u64);

impl Source for PageFile {
    fn size(&self) -> u64 {
        self.1
    }
    fn read_at(&mut self, at: u64, buffer: &mut [u8]) -> io::Result<()> {
        if unsafe { read(self.0, at as f64, buffer.as_mut_ptr(), buffer.len()) } == 0 {
            Ok(())
        } else {
            Err(io::ErrorKind::UnexpectedEof.into())
        }
    }
}

/// Hands the image over in large pieces.
struct PageOut(Vec<u8>);

impl Write for PageOut {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.extend_from_slice(bytes);
        if self.0.len() >= 4 << 20 {
            self.flush()?;
        }
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        if !self.0.is_empty() && unsafe { write(self.0.as_ptr(), self.0.len()) } != 0 {
            return Err(io::ErrorKind::WriteZero.into());
        }
        self.0.clear();
        Ok(())
    }
}

/// Room for the text of a job.
#[no_mangle]
pub extern "C" fn room(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

/// Makes the image; 0 when all went well, otherwise `failed` was told why.
///
/// # Safety
/// `text` came from `room(len)` and is not used again.
#[no_mangle]
pub unsafe extern "C" fn make(text: *mut u8, len: usize) -> i32 {
    let text = Box::from_raw(std::ptr::slice_from_raw_parts_mut(text, len));
    match run(&String::from_utf8_lossy(&text)) {
        Ok(()) => 0,
        Err(message) => {
            failed(message.as_ptr(), message.len());
            1
        }
    }
}

fn run(text: &str) -> Result<(), String> {
    let mut out = PageOut(Vec::new());
    let report = |part| unsafe { progress(part) };
    let mut number = 0;
    let mut file = |size: &str| {
        let source: Box<dyn Source> = Box::new(PageFile(number, size.parse().unwrap_or(0)));
        number += 1;
        source
    };
    let (mut files, mut vobs, mut pages) = (Vec::new(), Vec::new(), Vec::<Page>::new());
    let (mut label, mut clock, mut video) = (String::new(), 0i64, false);
    let mut options = dvd::Options { pal: false, wide: true, chapter_minutes: 0, repeat: false, menu_plays: false };
    let mut blu = bd::Options { format: 6, rate: 1, surround: false, chapter_minutes: 0, repeat: false, menu_plays: false };
    let mut bluray = false;
    for line in text.lines() {
        let (key, rest) = line.split_once(' ').unwrap_or((line, ""));
        let on = rest == "1";
        match key {
            "label" => label = rest.into(),
            "clock" => clock = rest.parse().unwrap_or(0),
            "video" => video = on,
            "bluray" => bluray = on,
            "format" => blu.format = rest.parse().unwrap_or(6),
            "rate" => blu.rate = rest.parse().unwrap_or(1),
            "surround" => blu.surround = on,
            "pal" => options.pal = on,
            "wide" => options.wide = on,
            "chapters" => options.chapter_minutes = rest.parse().unwrap_or(0),
            "repeat" => options.repeat = on,
            "plays" => options.menu_plays = on,
            "file" => {
                let (size, path) = rest.split_once(' ').unwrap_or((rest, "file"));
                files.push(DataFile { path: path.into(), source: file(size) });
            }
            "vob" => vobs.push(file(rest)),
            "page" => pages.push(Page { stream: file(rest), buttons: Vec::new() }),
            "button" => {
                let n: Vec<u16> = rest.split(' ').filter_map(|n| n.parse().ok()).collect();
                let &[x, y, w, h, title, chapter, page] = n.as_slice() else { return Err("button".into()) };
                let to = if page > 0 { Target::Page(page as u8) } else { Target::Title(title as u8, chapter as u8) };
                pages.last_mut().ok_or("page")?.buttons.push(Button { x, y, w, h, to });
            }
            _ => {}
        }
    }
    if bluray {
        let o = bd::Options { chapter_minutes: options.chapter_minutes, repeat: options.repeat, menu_plays: options.menu_plays, ..blu };
        bd::make_image(&mut vobs, &mut pages, &label, &o, &mut out, clock, report)
    } else if video {
        dvd::make_image(&mut vobs, &mut pages, &label, &options, &mut out, clock, report)
    } else {
        data::make_image(&mut files, &label, &mut out, clock, report)
    }
    .map_err(|error| error.to_string())
}
