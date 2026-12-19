//! The designer data of a form: the `f` stream (the form and the sites of its controls), the `o`
//! stream (the controls themselves) and a storage `iNN` for each control that holds others.

use super::{Control, Font, Form, Kind};
use base64::Engine;
use std::rc::Rc;
use vba::run::value::Value;

type Res<T> = Result<T, String>;

/// Where a form's streams are read from: the path below the form's storage → the bytes.
pub type Streams<'a> = &'a dyn Fn(&str) -> Option<Vec<u8>>;

/// A block of properties: fixed-size values, each aligned to its size, then the long ones.
struct Block<'a> {
    d: &'a [u8],
    at: usize,
    mask: u64,
}

fn short() -> String {
    "the form's data ends too early".into()
}

impl Block<'_> {
    /// Reads the version, the size and the mask; gives the block and where the next thing starts.
    fn open(d: &[u8], major: u8, wide: bool) -> Res<(Block<'_>, usize)> {
        let head = d.get(..4).ok_or_else(short)?;
        if head[1] != major {
            return Err(format!("unknown version {}.{}", head[1], head[0]));
        }
        let end = 4 + u16::from_le_bytes([head[2], head[3]]) as usize;
        let d = d.get(..end).ok_or_else(short)?;
        let n = if wide { 8 } else { 4 };
        let mask = d.get(4..4 + n).ok_or_else(short)?.iter().rev().fold(0u64, |a, b| a << 8 | *b as u64);
        Ok((Block { d, at: 4 + n, mask }, end))
    }
    fn raw(&mut self, size: usize) -> Res<u32> {
        self.at = self.at.next_multiple_of(size);
        let b = self.d.get(self.at..self.at + size).ok_or_else(short)?;
        self.at += size;
        Ok(b.iter().rev().fold(0, |a, b| a << 8 | *b as u32))
    }
    fn has(&self, bit: u32) -> bool {
        self.mask >> bit & 1 != 0
    }
    /// The value of a bit of the mask; None when it is the default.
    fn get(&mut self, bit: u32, size: usize) -> Res<Option<u32>> {
        if self.has(bit) { self.raw(size).map(Some) } else { Ok(None) }
    }
    /// From here on the values that are not in the fixed part.
    fn align(&mut self) {
        self.at = self.at.next_multiple_of(4);
    }
    fn pair(&mut self, bit: u32) -> Res<Option<(i32, i32)>> {
        if !self.has(bit) {
            return Ok(None);
        }
        Ok(Some((self.raw(4)? as i32, self.raw(4)? as i32)))
    }
    /// A text whose length came in the fixed part (the top bit: one byte for each letter).
    fn string(&mut self, len: Option<u32>) -> Res<Option<String>> {
        let Some(len) = len else { return Ok(None) };
        let n = (len & 0x7FFF_FFFF) as usize;
        let b = self.d.get(self.at..self.at.checked_add(n).ok_or_else(short)?).ok_or_else(short)?;
        self.at += n;
        self.align();
        Ok(Some(if len >> 31 != 0 { b.iter().map(|c| *c as char).collect() } else { wide(b) }))
    }
}

fn wide(b: &[u8]) -> String {
    let units: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    String::from_utf16_lossy(&units)
}

fn points(himetric: i32) -> f64 {
    (himetric as f64 * 72.0 / 2540.0 * 100.0).round() / 100.0
}

const PICTURE: [u8; 16] = [0x04, 0x52, 0xE3, 0x0B, 0x91, 0x8F, 0xCE, 0x11, 0x9D, 0xE3, 0x00, 0xAA, 0x00, 0x4B, 0xB8, 0x51];
const STD_FONT: [u8; 16] = [0x03, 0x52, 0xE3, 0x0B, 0x91, 0x8F, 0xCE, 0x11, 0x9D, 0xE3, 0x00, 0xAA, 0x00, 0x4B, 0xB8, 0x51];

/// What a control had in the file beside its properties, so it is written again as it was.
#[derive(Clone, Default, Debug, PartialEq)]
pub struct Raw {
    /// Its number among the controls of its holder, its class, flags, group and help.
    pub site: u32,
    pub class: u16,
    pub flags: u32,
    pub group: u16,
    pub licence: Option<String>,
    /// Its part of the `o` stream.
    pub part: Vec<u8>,
    /// The files of its picture and its mouse pointer.
    pub picture: Option<Vec<u8>>,
    pub icon: Option<Vec<u8>>,
    /// A holder's own: the classes of controls of other makers, and the strip of a set of pages.
    pub classes: Vec<u8>,
    pub class_count: u16,
    pub strip: Vec<u8>,
    pub strip_site: u32,
    pub next: u32,
}

/// A picture file as a data URL the page can draw (drawings recorded as calls become SVG).
pub fn shown(b: &[u8]) -> Option<String> {
    let url = |mime: &str, b: &[u8]| format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(b));
    let mime = match b {
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [0xFF, 0xD8, ..] => "image/jpeg",
        [b'G', b'I', b'F', ..] => "image/gif",
        [b'B', b'M', ..] => "image/bmp",
        [0, 0, 1 | 2, 0, ..] => "image/x-icon",
        _ => return docscore::picconv::shown(b, "picture").map(|(b, n)| url(if n.ends_with(".svg") { "image/svg+xml" } else { "image/png" }, &b)),
    };
    Some(url(mime, b))
}

/// A picture after a property block: its file.
fn picture(d: &[u8], at: &mut usize) -> Res<Vec<u8>> {
    let head = d.get(*at..*at + 24).ok_or_else(short)?;
    if head[..16] != PICTURE {
        return Err("unknown picture".into());
    }
    let size = u32::from_le_bytes([head[20], head[21], head[22], head[23]]) as usize;
    let b = d.get(*at + 24..(*at + 24).checked_add(size).ok_or_else(short)?).ok_or_else(short)?;
    *at += 24 + size;
    Ok(b.to_vec())
}
fn set_picture(c: &mut Control, raw: &mut Raw, file: Vec<u8>) {
    c.picture = shown(&file);
    raw.picture = Some(file);
}

/// The text properties that follow a control's own.
fn text_props(d: &[u8], at: &mut usize, c: &mut Control) -> Res<()> {
    if *at >= d.len() {
        return Ok(());
    }
    let (mut b, end) = Block::open(&d[*at..], 2, false)?;
    let name = b.get(0, 4)?;
    let effects = b.get(1, 4)?.unwrap_or(0);
    let height = b.get(2, 4)?;
    b.get(4, 1)?;
    b.get(5, 1)?;
    let align = b.get(6, 1)?;
    let weight = b.get(7, 2)?;
    b.align();
    if let Some(n) = b.string(name)? {
        c.font.name = n;
    }
    c.font.bold = effects & 1 != 0 || weight.is_some_and(|w| w >= 600);
    c.font.italic = effects & 2 != 0;
    c.font.underline = effects & 4 != 0;
    c.font.strike = effects & 8 != 0;
    if let Some(h) = height {
        c.font.size = (h as f64 / 20.0 * 4.0).round() / 4.0;
    }
    if let Some(a) = align {
        // Stored as left 1, right 2, middle 3; macros count left 1, middle 2, right 3.
        c.set("textalign", Value::Long(match a { 2 => 3, 3 => 2, _ => 1 }));
    }
    *at += end;
    Ok(())
}

/// Bits of the boxes one types in.
pub const EDIT_BITS: &[(&str, u32)] = &[("dragbehavior", 19), ("enterfieldbehavior", 21), ("selectionmargin", 26), ("autowordselect", 27), ("autotab", 30)];

/// The bits most controls share.
fn common_bits(c: &mut Control, bits: u32) {
    c.set("enabled", Value::Bool(bits & 2 != 0));
    c.set("locked", Value::Bool(bits & 4 != 0));
    c.set("backstyle", Value::Long((bits >> 3 & 1) as i32));
    c.set("wordwrap", Value::Bool(bits >> 23 & 1 != 0));
    c.set("autosize", Value::Bool(bits >> 28 & 1 != 0));
    if matches!(c.kind, Kind::ListBox | Kind::ComboBox) {
        c.set("columnheads", Value::Bool(bits >> 10 & 1 != 0));
        c.set("matchrequired", Value::Bool(bits >> 12 & 1 != 0));
    }
    if matches!(c.kind, Kind::TextBox | Kind::ListBox) {
        c.set("integralheight", Value::Bool(bits >> 11 & 1 != 0));
    }
    if matches!(c.kind, Kind::TextBox | Kind::ListBox | Kind::ComboBox) && bits >> 15 & 15 != 0 {
        c.set("imemode", Value::Long((bits >> 15 & 15) as i32));
    }
    if matches!(c.kind, Kind::TextBox | Kind::ComboBox) {
        for (name, bit) in EDIT_BITS {
            c.set(name, if matches!(*name, "dragbehavior" | "enterfieldbehavior") { Value::Long((bits >> bit & 1) as i32) } else { Value::Bool(bits >> bit & 1 != 0) });
        }
    }
    if c.kind == Kind::TextBox {
        c.set("multiline", Value::Bool(bits >> 31 & 1 != 0));
        c.set("enterkeybehavior", Value::Bool(bits >> 20 & 1 != 0));
        c.set("tabkeybehavior", Value::Bool(bits >> 22 & 1 != 0));
        c.set("hideselection", Value::Bool(bits >> 29 & 1 != 0));
    }
    if matches!(c.kind, Kind::CheckBox | Kind::OptionButton) {
        c.set("alignment", Value::Long(1 - (bits >> 13 & 1) as i32));
    }
}

fn set_int(c: &mut Control, name: &'static str, v: Option<u32>) {
    if let Some(v) = v {
        c.set(name, Value::Long(v as i32));
    }
}
fn set_text(c: &mut Control, name: &'static str, v: Option<String>) {
    if let Some(v) = v {
        c.set(name, Value::str(&v));
    }
}
fn set_size(c: &mut Control, v: Option<(i32, i32)>) {
    if let Some((w, h)) = v {
        c.set("width", Value::Single(points(w) as f32));
        c.set("height", Value::Single(points(h) as f32));
    }
}
fn set_key(c: &mut Control, v: Option<u32>) {
    if let Some(k) = v.and_then(char::from_u32) {
        c.set("accelerator", Value::str(&k.to_string()));
    }
}

/// Reads one control's own properties from its part of the `o` stream.
fn control(c: &mut Control, d: &[u8], raw: &mut Raw) -> Res<()> {
    let at;
    let mut pics = false;
    let icon;
    match c.kind {
        Kind::CommandButton | Kind::Label => {
            let label = c.kind == Kind::Label;
            let (mut b, end) = Block::open(d, 2, false)?;
            let (fore, back) = (b.get(0, 4)?, b.get(1, 4)?);
            let bits = b.get(2, 4)?;
            let caption = b.get(3, 4)?;
            set_int(c, "pictureposition", b.get(4, 4)?);
            set_int(c, "mousepointer", b.get(6, 1)?);
            if label {
                set_int(c, "bordercolor", b.get(7, 4)?);
                set_int(c, "borderstyle", b.get(8, 2)?);
                set_int(c, "specialeffect", b.get(9, 2)?);
                pics = b.get(10, 2)?.is_some();
                set_key(c, b.get(11, 2)?);
                icon = b.get(12, 2)?.is_some();
            } else {
                pics = b.get(7, 2)?.is_some();
                set_key(c, b.get(8, 2)?);
                icon = b.get(10, 2)?.is_some();
                c.set("takefocusonclick", Value::Bool(!b.has(9)));
            }
            b.align();
            let caption = b.string(caption)?;
            set_text(c, "caption", caption);
            set_size(c, b.pair(5)?);
            set_int(c, "forecolor", fore);
            set_int(c, "backcolor", back);
            common_bits(c, bits.unwrap_or(if label { 0x0080_001B } else { 0x1B }));
            at = end;
        }
        Kind::Image => {
            let (mut b, end) = Block::open(d, 2, false)?;
            if b.has(2) {
                c.set("autosize", Value::Bool(true));
            }
            set_int(c, "bordercolor", b.get(3, 4)?);
            set_int(c, "backcolor", b.get(4, 4)?);
            set_int(c, "borderstyle", b.get(5, 1)?);
            set_int(c, "mousepointer", b.get(6, 1)?);
            set_int(c, "picturesizemode", b.get(7, 1)?);
            set_int(c, "specialeffect", b.get(8, 1)?);
            pics = b.get(10, 2)?.is_some();
            set_int(c, "picturealignment", b.get(11, 1)?);
            if b.has(12) {
                c.set("picturetiling", Value::Bool(true));
            }
            if let Some(v) = b.get(13, 4)? {
                common_bits(c, v);
            }
            icon = b.get(14, 2)?.is_some();
            b.align();
            set_size(c, b.pair(9)?);
            at = end;
        }
        Kind::SpinButton => {
            let (mut b, end) = Block::open(d, 2, false)?;
            set_int(c, "forecolor", b.get(0, 4)?);
            set_int(c, "backcolor", b.get(1, 4)?);
            if let Some(v) = b.get(2, 4)? {
                c.set("enabled", Value::Bool(v & 2 != 0));
            }
            set_int(c, "min", b.get(5, 4)?);
            set_int(c, "max", b.get(6, 4)?);
            set_int(c, "value", b.get(7, 4)?);
            b.get(8, 4)?;
            b.get(9, 4)?;
            set_int(c, "smallchange", b.get(10, 4)?);
            set_int(c, "orientation", b.get(11, 4)?);
            set_int(c, "delay", b.get(12, 4)?);
            icon = b.get(13, 2)?.is_some();
            set_int(c, "mousepointer", b.get(14, 1)?);
            b.align();
            set_size(c, b.pair(3)?);
            at = end;
        }
        Kind::ScrollBar => {
            let (mut b, end) = Block::open(d, 2, false)?;
            set_int(c, "forecolor", b.get(0, 4)?);
            set_int(c, "backcolor", b.get(1, 4)?);
            if let Some(v) = b.get(2, 4)? {
                c.set("enabled", Value::Bool(v & 2 != 0));
            }
            set_int(c, "mousepointer", b.get(4, 1)?);
            set_int(c, "min", b.get(5, 4)?);
            set_int(c, "max", b.get(6, 4)?);
            set_int(c, "value", b.get(7, 4)?);
            b.get(9, 4)?;
            b.get(10, 4)?;
            set_int(c, "smallchange", b.get(11, 4)?);
            set_int(c, "largechange", b.get(12, 4)?);
            set_int(c, "orientation", b.get(13, 4)?);
            b.get(14, 2)?;
            set_int(c, "delay", b.get(15, 4)?);
            icon = b.get(16, 2)?.is_some();
            b.align();
            set_size(c, b.pair(3)?);
            at = end;
        }
        Kind::TabStrip => {
            let (mut b, end) = Block::open(d, 2, false)?;
            set_int(c, "value", b.get(0, 4)?);
            set_int(c, "backcolor", b.get(1, 4)?);
            set_int(c, "forecolor", b.get(2, 4)?);
            let items = b.get(5, 4)?;
            b.get(6, 1)?;
            set_int(c, "taborientation", b.get(8, 4)?);
            set_int(c, "style", b.get(9, 4)?);
            b.get(11, 4)?;
            b.get(12, 4)?;
            let tips = b.get(15, 4)?;
            let names = b.get(17, 4)?;
            if let Some(v) = b.get(18, 4)? {
                c.set("enabled", Value::Bool(v & 2 != 0));
            }
            b.get(20, 4)?;
            let tags = b.get(21, 4)?;
            b.get(22, 4)?;
            b.get(23, 4)?;
            icon = b.get(24, 2)?.is_some();
            b.align();
            set_size(c, b.pair(4)?);
            let mut list = |size: Option<u32>| -> Res<Vec<String>> {
                let mut out = Vec::new();
                let end = b.at + size.unwrap_or(0) as usize;
                while b.at < end {
                    let n = b.raw(4)?;
                    out.push(b.string(Some(n))?.unwrap_or_default());
                }
                Ok(out)
            };
            let captions = list(items)?;
            list(tips)?;
            let names = list(names)?;
            list(tags)?;
            c.tabs = captions.iter().enumerate().map(|(i, t)| (names.get(i).cloned().unwrap_or_else(|| format!("Tab{}", i + 1)), t.clone())).collect();
            at = end;
        }
        Kind::TextBox | Kind::ListBox | Kind::ComboBox | Kind::CheckBox | Kind::OptionButton | Kind::ToggleButton => {
            let (mut b, end) = Block::open(d, 2, true)?;
            let bits = b.get(0, 4)?;
            set_int(c, "backcolor", b.get(1, 4)?);
            set_int(c, "forecolor", b.get(2, 4)?);
            set_int(c, "maxlength", b.get(3, 4)?);
            set_int(c, "borderstyle", b.get(4, 1)?);
            set_int(c, "scrollbars", b.get(5, 1)?);
            let style = b.get(6, 1)?;
            set_int(c, "mousepointer", b.get(7, 1)?);
            if let Some(p) = b.get(9, 2)?.and_then(char::from_u32) {
                c.set("passwordchar", Value::str(&p.to_string()));
            }
            if let Some(w) = b.get(10, 4)? {
                c.set("listwidth", Value::str(&format!("{} pt", points(w as i32))));
            }
            set_int(c, "boundcolumn", b.get(11, 2)?);
            set_int(c, "textcolumn", b.get(12, 2)?.map(|v| v as i16 as u32));
            set_int(c, "columncount", b.get(13, 2)?.map(|v| v as i16 as u32));
            set_int(c, "listrows", b.get(14, 2)?);
            let columns = b.get(15, 2)?.unwrap_or(0);
            set_int(c, "matchentry", b.get(16, 1)?);
            set_int(c, "liststyle", b.get(17, 1)?);
            set_int(c, "showdropbuttonwhen", b.get(18, 1)?);
            set_int(c, "dropbuttonstyle", b.get(20, 1)?);
            // (On check boxes, option and toggle buttons the same entry is TripleState.)
            let several = b.get(21, 1)?;
            if matches!(c.kind, Kind::CheckBox | Kind::OptionButton | Kind::ToggleButton) {
                if let Some(v) = several {
                    c.set("triplestate", Value::Bool(v != 0));
                }
            } else {
                set_int(c, "multiselect", several);
            }
            let value = b.get(22, 4)?;
            let caption = b.get(23, 4)?;
            set_int(c, "pictureposition", b.get(24, 4)?);
            set_int(c, "bordercolor", b.get(25, 4)?);
            set_int(c, "specialeffect", b.get(26, 4)?);
            icon = b.get(27, 2)?.is_some();
            pics = b.get(28, 2)?.is_some();
            set_key(c, b.get(29, 2)?);
            let group = b.get(32, 4)?;
            b.align();
            set_size(c, b.pair(8)?);
            let value = b.string(value)?;
            let caption = b.string(caption)?;
            let group = b.string(group)?;
            common_bits(c, bits.unwrap_or(0x2C80_081B));
            if c.kind == Kind::ComboBox && style == Some(7) {
                c.set("style", Value::Long(2));
            }
            set_text(c, "caption", caption);
            set_text(c, "groupname", group);
            if let Some(v) = value {
                let v = match c.kind {
                    Kind::CheckBox | Kind::OptionButton | Kind::ToggleButton => match v.as_str() { "1" | "-1" => Value::Bool(true), "0" => Value::Bool(false), _ => Value::Null },
                    Kind::ListBox => Value::Null,
                    _ => Value::str(&v),
                };
                c.set("value", v);
            }
            let mut pos = end;
            if icon {
                raw.icon = Some(picture(d, &mut pos)?);
            }
            if pics {
                set_picture(c, raw, picture(d, &mut pos)?);
            }
            text_props(d, &mut pos, c)?;
            // The widths of the columns.
            let mut widths = Vec::new();
            for _ in 0..columns {
                let Ok((mut b, end)) = Block::open(d.get(pos..).unwrap_or(&[]), 2, false) else { break };
                widths.push(b.get(0, 4)?.map_or(String::new(), |w| format!("{} pt", points(w as i32))));
                pos += end;
            }
            if !widths.is_empty() {
                c.set("columnwidths", Value::str(&widths.join(";")));
            }
            return Ok(());
        }
        _ => return Ok(()),
    }
    let mut pos = at;
    if pics {
        set_picture(c, raw, picture(d, &mut pos)?);
    }
    if icon {
        raw.icon = Some(picture(d, &mut pos)?);
    }
    if !matches!(c.kind, Kind::Image | Kind::SpinButton | Kind::ScrollBar) {
        text_props(d, &mut pos, c)?;
    }
    Ok(())
}

/// Reads a form (or a frame, a page) at `path` ("" or ending in `/`) with the controls in it.
fn holder(form: &mut Form, at: u32, path: &str, read: Streams, deep: usize) -> Res<()> {
    let f = read(&format!("{path}f")).ok_or("the form has no design data")?;
    let o = read(&format!("{path}o")).unwrap_or_default();
    let (mut b, end) = Block::open(&f, 4, false)?;
    let c = form.control_mut(at).ok_or_else(short)?;
    set_int(c, "backcolor", b.get(1, 4)?);
    set_int(c, "forecolor", b.get(2, 4)?);
    let mut raw = c.raw.as_deref().cloned().unwrap_or_default();
    raw.next = b.get(3, 4)?.unwrap_or(0);
    let bits = b.get(6, 4)?.unwrap_or(4);
    set_int(c, "borderstyle", b.get(7, 1)?);
    set_int(c, "mousepointer", b.get(8, 1)?);
    set_int(c, "scrollbars", b.get(9, 1)?);
    b.get(13, 4)?;
    let icon = b.get(15, 2)?.is_some();
    set_int(c, "cycle", b.get(16, 1)?);
    set_int(c, "specialeffect", b.get(17, 1)?);
    set_int(c, "bordercolor", b.get(18, 4)?);
    let caption = b.get(19, 4)?;
    let font = b.get(20, 2)?.is_some();
    let pics = b.get(21, 2)?.is_some();
    set_int(c, "zoom", b.get(22, 4)?);
    set_int(c, "picturealignment", b.get(23, 1)?);
    if b.has(24) {
        c.set("picturetiling", Value::Bool(true));
    }
    set_int(c, "picturesizemode", b.get(25, 1)?);
    b.get(26, 4)?;
    b.get(27, 4)?;
    b.align();
    // A frame's outer size is the one its holder gives; a form's is this one.
    let size = b.pair(10)?;
    for (bit, names) in [(11, ["scrollwidth", "scrollheight"]), (12, ["scrollleft", "scrolltop"])] {
        if let Some((x, y)) = b.pair(bit)?.filter(|p| *p != (0, 0)) {
            c.set(names[0], Value::Single(points(x) as f32));
            c.set(names[1], Value::Single(points(y) as f32));
        }
    }
    let caption = b.string(caption)?;
    if c.kind == Kind::Form || c.kind == Kind::Page {
        set_size(c, size);
    } else if c.get("width").to_f64().unwrap_or(0.0) <= 0.0 {
        set_size(c, size);
    }
    if c.kind != Kind::Page || caption.is_some() {
        set_text(c, "caption", caption);
    }
    c.set("enabled", Value::Bool(bits & 4 != 0));
    if c.number("scrollbars") > 3 {
        let bars = c.number("scrollbars");
        c.set("keepscrollbarsvisible", Value::Bool(bars & 0x0C != 0));
        c.set("scrollbars", Value::Long(bars as i32 & 3));
    }
    let mut pos = end;
    if icon {
        raw.icon = Some(picture(&f, &mut pos)?);
    }
    if font {
        let guid = f.get(pos..pos + 16).ok_or_else(short)?;
        pos += 16;
        if *guid == STD_FONT {
            let h = f.get(pos..pos + 11).ok_or_else(short)?;
            let n = h[10] as usize;
            let name = f.get(pos + 11..pos + 11 + n).ok_or_else(short)?;
            let weight = u16::from_le_bytes([h[4], h[5]]);
            c.font = Font { name: name.iter().map(|b| *b as char).collect(), size: (u32::from_le_bytes([h[6], h[7], h[8], h[9]]) as f64 / 10000.0 * 4.0).round() / 4.0, bold: weight >= 600, italic: h[3] & 2 != 0, underline: h[3] & 4 != 0, strike: h[3] & 8 != 0 };
            pos += 11 + n;
        } else {
            text_props(&f, &mut pos, c)?;
        }
    }
    if pics {
        set_picture(c, &mut raw, picture(&f, &mut pos)?);
    }
    // The sites: which controls there are and where.
    let mut b = Block { d: &f, at: pos, mask: 0 };
    let u16_at = |at: usize| f.get(at..at + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize).ok_or_else(short);
    if bits & 0x8000 == 0 {
        let n = u16_at(b.at)?;
        b.at += 2;
        let from = b.at;
        for _ in 0..n {
            b.at += 4 + u16_at(b.at + 2)?;
        }
        raw.class_count = n as u16;
        raw.classes = f.get(from..b.at).ok_or_else(short)?.to_vec();
    }
    c.raw = Some(Rc::new(raw));
    let word = |at: usize| f.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize).ok_or_else(short);
    let count = word(b.at)?;
    b.at += 8;
    let start = b.at;
    let mut seen = 0;
    while seen < count {
        let d = f.get(b.at..b.at + 2).ok_or_else(short)?;
        b.at += 2;
        if d[1] & 0x80 != 0 {
            seen += (d[1] & 0x7F) as usize;
            b.at += 1;
        } else {
            seen += 1;
        }
    }
    b.at = start + (b.at - start).next_multiple_of(4);
    let mut next = b.at;
    let mut stream = 0usize;
    let mut tabs: Vec<(String, String)> = Vec::new();
    let mut pages = 0usize;
    for _ in 0..count {
        let (mut s, size) = Block::open(f.get(next..).ok_or_else(short)?, 0, false)?;
        next += size;
        let name = s.get(0, 4)?;
        let tag = s.get(1, 4)?;
        let id = s.get(2, 4)?.unwrap_or(0);
        let help = s.get(3, 4)?;
        let flags = s.get(4, 4)?.unwrap_or(0x33);
        let bytes = s.get(5, 4)?.unwrap_or(0) as usize;
        let order = s.get(6, 2)?.unwrap_or(0xFFFF);
        let class = s.get(7, 2)?.unwrap_or(0x7FFF);
        let group = s.get(9, 2)?.unwrap_or(0);
        let tip = s.get(11, 4)?;
        let licence = s.get(12, 4)?;
        let source = s.get(13, 4)?;
        let rows = s.get(14, 4)?;
        s.align();
        let name = s.string(name)?.unwrap_or_default();
        let tag = s.string(tag)?;
        let place = s.pair(8)?.unwrap_or((0, 0));
        let tip = s.string(tip)?;
        let licence = s.string(licence)?;
        let source = s.string(source)?;
        let rows = s.string(rows)?;
        let part = o.get(stream..stream + bytes).unwrap_or(&[]);
        if flags & 0x10 != 0 {
            stream += bytes;
        }
        let inside = form.control(at).map(|c| c.kind);
        let kind = match class {
            7 if inside == Some(Kind::MultiPage) => Kind::Page,
            12 => Kind::Image,
            7 | 14 => Kind::Frame,
            15 => return Err("unknown control".into()),
            16 => Kind::SpinButton,
            17 => Kind::CommandButton,
            18 => Kind::TabStrip,
            21 => Kind::Label,
            23 => Kind::TextBox,
            24 => Kind::ListBox,
            25 => Kind::ComboBox,
            26 => Kind::CheckBox,
            27 => Kind::OptionButton,
            28 => Kind::ToggleButton,
            47 => Kind::ScrollBar,
            57 => Kind::MultiPage,
            // A control of another maker: its place stays empty and using it says so.
            _ => Kind::Unknown,
        };
        let mut c = Control::new(id, &name, kind, Some(at));
        c.set("left", Value::Single(points(place.0) as f32));
        c.set("top", Value::Single(points(place.1) as f32));
        c.set("visible", Value::Bool(flags & 2 != 0));
        c.set("tabstop", Value::Bool(flags & 1 != 0));
        c.set("tabindex", Value::Long(order as u16 as i16 as i32));
        c.set("default", Value::Bool(flags & 4 != 0));
        c.set("cancel", Value::Bool(flags & 8 != 0));
        set_int(&mut c, "helpcontextid", help);
        set_text(&mut c, "tag", tag);
        set_text(&mut c, "controltiptext", tip);
        set_text(&mut c, "controlsource", source);
        set_text(&mut c, "rowsource", rows);
        let mut raw = Raw { site: id, class: class as u16, flags, group: group as u16, licence, ..Raw::default() };
        if flags & 0x10 != 0 {
            control(&mut c, part, &mut raw).map_err(|e| format!("{name}: {e}"))?;
            raw.part = part.to_vec();
        }
        c.raw = Some(Rc::new(raw));
        // A set of pages keeps its captions in a tab strip of its own.
        if inside == Some(Kind::MultiPage) && c.kind == Kind::TabStrip {
            tabs = c.tabs.clone();
            let (value, style, look, font) = (c.get("value"), c.get("taborientation"), c.get("style"), c.font.clone());
            if let Some(m) = form.control_mut(at) {
                m.set("value", value);
                m.set("taborientation", style);
                m.set("style", look);
                m.font = font;
                let mut r = m.raw.as_deref().cloned().unwrap_or_default();
                r.strip = part.to_vec();
                r.strip_site = id;
                m.raw = Some(Rc::new(r));
            }
            continue;
        }
        // Control numbers are unique in their holder only.
        let own = form.next_id();
        c.id = own;
        if c.kind == Kind::Page {
            if let Some((n, t)) = tabs.get(pages) {
                if c.name.is_empty() {
                    c.name = n.clone();
                }
                c.set("caption", Value::str(t));
            }
            c.set("index", Value::Long(pages as i32));
            pages += 1;
        }
        let nested = matches!(c.kind, Kind::Frame | Kind::MultiPage | Kind::Page);
        form.controls.push(c);
        if nested && flags & 0x10 == 0 {
            if deep > 12 {
                return Err(short());
            }
            holder(form, own, &format!("{path}i{id:02}/"), read, deep + 1)?;
        }
    }
    Ok(())
}

/// Reads a form with everything on it.
pub fn read(name: &str, streams: Streams) -> Res<Form> {
    let mut form = Form::new(name);
    holder(&mut form, 0, "", streams, 0)?;
    if let Some(t) = streams("\u{3}VBFrame") {
        let t: String = t.iter().map(|b| *b as char).collect();
        let value = |key: &str| t.lines().find_map(|l| l.trim().strip_prefix(key)?.trim_start().strip_prefix('=')).map(|v| v.split('\'').next().unwrap_or("").trim().to_string());
        let c = &mut form.controls[0];
        if let Some(v) = value("StartUpPosition").and_then(|v| v.parse().ok()) {
            c.set("startupposition", Value::Long(v));
        }
        // (The form's text in the project's letters is in the other stream, in Unicode.)
        for (key, to) in [("ClientWidth", "width"), ("ClientHeight", "height")] {
            if let Some(v) = value(key).and_then(|v| v.parse::<f64>().ok()) {
                c.set(to, Value::Single((v / 20.0) as f32));
            }
        }
        if value("ShowModal").as_deref() == Some("0") {
            c.set("showmodal", Value::Bool(false));
        }
    }
    Ok(form)
}
