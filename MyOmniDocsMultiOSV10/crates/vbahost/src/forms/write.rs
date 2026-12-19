//! A form put into the streams of its designer again: what the form designer of the app changed is
//! written anew, every control it left alone goes back as the file had it.

use super::design::{Raw, EDIT_BITS};
use super::{Control, Font, Form, Kind};
use std::collections::HashMap;
use vba::run::value::Value;

type Res<T> = Result<T, String>;

/// The class numbers of the controls in a site.
const CLASSES: &[(Kind, u16)] = &[
    (Kind::Page, 7), (Kind::Image, 12), (Kind::Frame, 14), (Kind::SpinButton, 16), (Kind::CommandButton, 17), (Kind::TabStrip, 18), (Kind::Label, 21), (Kind::TextBox, 23), (Kind::ListBox, 24), (Kind::ComboBox, 25),
    (Kind::CheckBox, 26), (Kind::OptionButton, 27), (Kind::ToggleButton, 28), (Kind::ScrollBar, 47), (Kind::MultiPage, 57),
];
/// What belongs to the place of a control on its holder, not to the control's own data.
const SITE: &[&str] = &["left", "top", "visible", "tabstop", "tabindex", "default", "cancel", "tag", "controltiptext", "controlsource", "rowsource", "helpcontextid", "index", "text", "listindex", "selstart", "sellength"];

/// A block of properties: the fixed values, then the long ones.
struct Out {
    mask: u64,
    fixed: Vec<u8>,
    extra: Vec<u8>,
}

impl Out {
    fn new() -> Out {
        Out { mask: 0, fixed: Vec::new(), extra: Vec::new() }
    }
    fn put(&mut self, bit: u32, size: usize, v: i64) {
        self.mask |= 1 << bit;
        self.fixed.resize(self.fixed.len().next_multiple_of(size), 0);
        self.fixed.extend(&v.to_le_bytes()[..size]);
    }
    /// A value the block does not need when it is the default (`v` is None).
    fn opt(&mut self, bit: u32, size: usize, v: Option<i64>) {
        if let Some(v) = v {
            self.put(bit, size, v);
        }
    }
    fn flag(&mut self, bit: u32) {
        self.mask |= 1 << bit;
    }
    fn pair(&mut self, bit: u32, a: i32, b: i32) {
        self.mask |= 1 << bit;
        self.extra.extend(a.to_le_bytes());
        self.extra.extend(b.to_le_bytes());
    }
    /// The size of a text in the fixed part; the letters follow later with `letters`.
    fn text(&mut self, bit: u32, t: &str) {
        if !t.is_empty() {
            self.put(bit, 4, i64::from(size_of(t)));
        }
    }
    fn letters(&mut self, t: &str) {
        if !t.is_empty() {
            self.extra.extend(letters(t));
        }
    }
    fn done(mut self, major: u8, wide: bool) -> Res<Vec<u8>> {
        self.fixed.resize(self.fixed.len().next_multiple_of(4), 0);
        let n = if wide { 8 } else { 4 };
        let size = u16::try_from(n + self.fixed.len() + self.extra.len()).map_err(|_| "a text of the form is too long")?;
        let mut out = vec![0, major];
        out.extend(size.to_le_bytes());
        out.extend(&self.mask.to_le_bytes()[..n]);
        out.append(&mut self.fixed);
        out.append(&mut self.extra);
        Ok(out)
    }
}

fn narrow(t: &str) -> bool {
    t.chars().all(|c| (c as u32) < 256)
}
fn size_of(t: &str) -> u32 {
    if narrow(t) { 0x8000_0000 | t.chars().count() as u32 } else { t.encode_utf16().count() as u32 * 2 }
}
fn letters(t: &str) -> Vec<u8> {
    let mut b: Vec<u8> = if narrow(t) { t.chars().map(|c| c as u8).collect() } else { t.encode_utf16().flat_map(u16::to_le_bytes).collect() };
    b.resize(b.len().next_multiple_of(4), 0);
    b
}
/// Points as the file counts: hundredths of a millimetre.
fn hm(v: f64) -> i32 {
    (v * 2540.0 / 72.0).round() as i32
}
fn num(c: &Control, name: &str) -> f64 {
    c.get(name).to_f64().unwrap_or(0.0)
}
/// A property that was set.
fn set(c: &Control, name: &str) -> Option<i64> {
    c.has(name).then(|| c.number(name))
}

const PICTURE: [u8; 16] = [0x04, 0x52, 0xE3, 0x0B, 0x91, 0x8F, 0xCE, 0x11, 0x9D, 0xE3, 0x00, 0xAA, 0x00, 0x4B, 0xB8, 0x51];
const TEXT_PROPS: [u8; 16] = [0x20, 0x09, 0xC2, 0xAF, 0x4E, 0xDA, 0xCE, 0x11, 0xB9, 0x43, 0x00, 0xAA, 0x00, 0x68, 0x87, 0xB4];

fn picture(b: &[u8]) -> Vec<u8> {
    let mut out = PICTURE.to_vec();
    out.extend(0x746Cu32.to_le_bytes());
    out.extend((b.len() as u32).to_le_bytes());
    out.extend(b);
    out
}
/// The file of a control's picture: the one the form had, or the one chosen since.
fn picture_of(c: &Control, old: Option<&Control>) -> Option<Vec<u8>> {
    use base64::Engine;
    let kept = old.and_then(|o| o.raw.as_ref()).and_then(|r| r.picture.clone());
    match &c.picture {
        None => kept.filter(|_| old.is_some_and(|o| o.picture.is_none())),
        Some(url) if old.is_some_and(|o| o.picture.as_ref() == Some(url)) && kept.is_some() => kept,
        Some(url) => base64::engine::general_purpose::STANDARD.decode(url.split_once(";base64,")?.1).ok(),
    }
}

fn text_props(c: &Control) -> Res<Vec<u8>> {
    let f = &c.font;
    let mut b = Out::new();
    b.text(0, &f.name);
    let look = i64::from(f.bold) | i64::from(f.italic) << 1 | i64::from(f.underline) << 2 | i64::from(f.strike) << 3;
    b.opt(1, 4, (look != 0).then_some(look));
    b.put(2, 4, (f.size * 20.0).round() as i64);
    b.put(5, 1, 2);
    // Stored as left 1, right 2, middle 3; macros count left 1, middle 2, right 3.
    let align = match set(c, "textalign") { Some(2) => Some(3), Some(3) => Some(2), Some(n) => Some(n), None if matches!(c.kind, Kind::CommandButton | Kind::ToggleButton) => Some(3), None => None };
    b.opt(6, 1, align);
    b.opt(7, 2, f.bold.then_some(700));
    b.letters(&f.name);
    b.done(2, false)
}

/// The bits most controls share, from what they were.
fn common_bits(c: &Control) -> i64 {
    let mut bits: u32 = match c.kind { Kind::Label => 0x0080_001B, Kind::CommandButton | Kind::Image => 0x1B, _ => 0x2C80_081B };
    let mut bit = |n: u32, on: bool| bits = if on { bits | 1 << n } else { bits & !(1 << n) };
    bit(1, c.on("enabled"));
    if super::prop(c.kind, "locked").is_some() { bit(2, c.on("locked")) }
    if super::prop(c.kind, "backstyle").is_some() { bit(3, c.number("backstyle") != 0) }
    if super::prop(c.kind, "wordwrap").is_some() { bit(23, c.on("wordwrap")) }
    if super::prop(c.kind, "autosize").is_some() { bit(28, c.on("autosize")) }
    if c.is_list() {
        bit(10, c.on("columnheads"));
        bit(12, c.on("matchrequired"));
        // A list one cannot type into.
        bit(14, c.kind == Kind::ComboBox && c.number("style") != 2);
    }
    if matches!(c.kind, Kind::TextBox | Kind::ListBox) {
        bit(11, c.on("integralheight"));
    }
    if matches!(c.kind, Kind::CheckBox | Kind::OptionButton) {
        bit(13, c.number("alignment") == 0);
    }
    if matches!(c.kind, Kind::TextBox | Kind::ComboBox) {
        for (name, n) in EDIT_BITS {
            if c.has(name) { bit(*n, c.number(name) != 0) }
        }
    }
    if c.kind == Kind::TextBox {
        for (name, n) in [("multiline", 31), ("enterkeybehavior", 20), ("tabkeybehavior", 22), ("hideselection", 29)] {
            bit(n, c.on(name));
        }
        bit(14, true);
    }
    let ime = c.number("imemode") as u32 & 15;
    i64::from(bits | ime << 15)
}
fn key(c: &Control) -> Option<i64> {
    c.words("accelerator").encode_utf16().next().map(i64::from)
}
fn enabled_bits(c: &Control) -> Option<i64> {
    (!c.on("enabled")).then_some(0x19)
}

/// A control's own data, as its part of the `o` stream.
fn part(c: &Control, old: Option<&Control>) -> Res<Vec<u8>> {
    let pic = picture_of(c, old);
    let icon = c.raw.as_ref().and_then(|r| r.icon.clone());
    let (w, h) = (hm(num(c, "width")), hm(num(c, "height")));
    let has = |f: &Option<Vec<u8>>| f.as_ref().map(|_| 0xFFFF);
    let mut b = Out::new();
    let mut out = match c.kind {
        Kind::CommandButton | Kind::Label => {
            let caption = c.words("caption");
            b.opt(0, 4, set(c, "forecolor"));
            b.opt(1, 4, set(c, "backcolor"));
            b.put(2, 4, common_bits(c));
            b.text(3, &caption);
            b.opt(4, 4, set(c, "pictureposition"));
            b.opt(6, 1, set(c, "mousepointer"));
            if c.kind == Kind::Label {
                b.opt(7, 4, set(c, "bordercolor"));
                b.opt(8, 2, set(c, "borderstyle"));
                b.opt(9, 2, set(c, "specialeffect"));
                b.opt(10, 2, has(&pic));
                b.opt(11, 2, key(c));
                b.opt(12, 2, has(&icon));
            } else {
                b.opt(7, 2, has(&pic));
                b.opt(8, 2, key(c));
                if !c.on("takefocusonclick") {
                    b.flag(9);
                }
                b.opt(10, 2, has(&icon));
            }
            b.letters(&caption);
            b.pair(5, w, h);
            b.done(2, false)?
        }
        Kind::Image => {
            if c.on("autosize") {
                b.flag(2);
            }
            b.opt(3, 4, set(c, "bordercolor"));
            b.opt(4, 4, set(c, "backcolor"));
            b.opt(5, 1, set(c, "borderstyle"));
            b.opt(6, 1, set(c, "mousepointer"));
            b.opt(7, 1, set(c, "picturesizemode"));
            b.opt(8, 1, set(c, "specialeffect"));
            b.opt(10, 2, has(&pic));
            b.opt(11, 1, set(c, "picturealignment"));
            if c.on("picturetiling") {
                b.flag(12);
            }
            b.put(13, 4, common_bits(c));
            b.opt(14, 2, has(&icon));
            b.pair(9, w, h);
            b.done(2, false)?
        }
        Kind::SpinButton => {
            b.opt(0, 4, set(c, "forecolor"));
            b.opt(1, 4, set(c, "backcolor"));
            b.opt(2, 4, enabled_bits(c));
            b.opt(5, 4, set(c, "min"));
            b.opt(6, 4, set(c, "max"));
            b.opt(7, 4, set(c, "value"));
            b.opt(10, 4, set(c, "smallchange"));
            b.opt(11, 4, set(c, "orientation"));
            b.opt(12, 4, set(c, "delay"));
            b.opt(13, 2, has(&icon));
            b.opt(14, 1, set(c, "mousepointer"));
            b.pair(3, w, h);
            b.done(2, false)?
        }
        Kind::ScrollBar => {
            b.opt(0, 4, set(c, "forecolor"));
            b.opt(1, 4, set(c, "backcolor"));
            b.opt(2, 4, enabled_bits(c));
            b.opt(4, 1, set(c, "mousepointer"));
            b.opt(5, 4, set(c, "min"));
            b.opt(6, 4, set(c, "max"));
            b.opt(7, 4, set(c, "value"));
            b.opt(11, 4, set(c, "smallchange"));
            b.opt(12, 4, set(c, "largechange"));
            b.opt(13, 4, set(c, "orientation"));
            b.opt(14, 2, set(c, "proportionalthumb").map(|v| if v != 0 { 0xFFFF } else { 0 }));
            b.opt(15, 4, set(c, "delay"));
            b.opt(16, 2, has(&icon));
            b.pair(3, w, h);
            b.done(2, false)?
        }
        Kind::TabStrip => return strip(c, &c.tabs, &[]),
        _ => {
            let (value, caption, group) = (value_text(c), c.words("caption"), c.words("groupname"));
            let style = match c.kind { Kind::TextBox => 1, Kind::ListBox => 2, Kind::ComboBox if c.number("style") == 2 => 7, Kind::ComboBox => 3, Kind::CheckBox => 4, Kind::OptionButton => 5, _ => 6 };
            let widths: Vec<Option<f64>> = { let t = c.words("columnwidths"); if t.trim().is_empty() { Vec::new() } else { t.split(';').map(|w| w.trim().trim_end_matches("pt").trim().parse().ok()).collect() } };
            b.put(0, 4, common_bits(c));
            b.opt(1, 4, set(c, "backcolor"));
            b.opt(2, 4, set(c, "forecolor"));
            b.opt(3, 4, set(c, "maxlength").filter(|n| *n > 0));
            b.opt(4, 1, set(c, "borderstyle"));
            b.opt(5, 1, set(c, "scrollbars"));
            b.opt(6, 1, (style != 1).then_some(style));
            b.opt(7, 1, set(c, "mousepointer"));
            b.opt(9, 2, c.words("passwordchar").encode_utf16().next().map(i64::from));
            b.opt(10, 4, c.words("listwidth").trim().trim_end_matches("pt").trim().parse::<f64>().ok().filter(|w| *w > 0.0).map(|w| i64::from(hm(w))));
            b.opt(11, 2, set(c, "boundcolumn"));
            b.opt(12, 2, set(c, "textcolumn"));
            b.opt(13, 2, set(c, "columncount"));
            b.opt(14, 2, set(c, "listrows"));
            b.opt(15, 2, (!widths.is_empty()).then_some(widths.len() as i64));
            b.opt(16, 1, set(c, "matchentry"));
            b.opt(17, 1, set(c, "liststyle"));
            b.opt(18, 1, set(c, "showdropbuttonwhen").or((c.kind == Kind::ComboBox).then_some(2)));
            b.opt(20, 1, set(c, "dropbuttonstyle"));
            b.opt(21, 1, set(c, "multiselect").or(c.on("triplestate").then_some(1)));
            b.text(22, &value);
            b.text(23, &caption);
            b.opt(24, 4, set(c, "pictureposition"));
            b.opt(25, 4, set(c, "bordercolor"));
            b.opt(26, 4, set(c, "specialeffect"));
            b.opt(27, 2, has(&icon));
            b.opt(28, 2, has(&pic));
            b.opt(29, 2, key(c));
            b.flag(31);
            b.text(32, &group);
            b.pair(8, w, h);
            b.letters(&value);
            b.letters(&caption);
            b.letters(&group);
            let mut out = b.done(2, true)?;
            out.extend(icon.iter().flat_map(|p| picture(p)));
            out.extend(pic.iter().flat_map(|p| picture(p)));
            out.extend(text_props(c)?);
            for w in widths {
                let mut b = Out::new();
                b.opt(0, 4, w.map(|w| i64::from(hm(w))));
                out.extend(b.done(2, false)?);
            }
            return Ok(out);
        }
    };
    out.extend(pic.iter().flat_map(|p| picture(p)));
    out.extend(icon.iter().flat_map(|p| picture(p)));
    if matches!(c.kind, Kind::CommandButton | Kind::Label) {
        out.extend(text_props(c)?);
    }
    Ok(out)
}

fn value_text(c: &Control) -> String {
    match (c.kind, c.get("value")) {
        (Kind::CheckBox | Kind::OptionButton | Kind::ToggleButton, Value::Bool(b)) => if b { "1" } else { "0" }.into(),
        (Kind::CheckBox | Kind::OptionButton | Kind::ToggleButton | Kind::ListBox, _) => String::new(),
        _ => c.words("value"),
    }
}

/// A strip of tabs: the control, or the one a set of pages keeps its captions in.
fn strip(c: &Control, tabs: &[(String, String)], states: &[u32]) -> Res<Vec<u8>> {
    let list = |t: &mut dyn Iterator<Item = &String>| t.flat_map(|s| { let mut b = size_of(s).to_le_bytes().to_vec(); b.extend(letters(s)); b }).collect::<Vec<u8>>();
    let (captions, names) = (list(&mut tabs.iter().map(|t| &t.1)), list(&mut tabs.iter().map(|t| &t.0)));
    let none: Vec<u8> = tabs.iter().flat_map(|_| 0x8000_0000u32.to_le_bytes()).collect();
    let n = tabs.len() as i64;
    let mut b = Out::new();
    b.put(0, 4, c.number("value"));
    b.opt(1, 4, set(c, "backcolor"));
    b.opt(2, 4, set(c, "forecolor"));
    b.put(5, 4, captions.len() as i64);
    b.opt(6, 1, set(c, "mousepointer"));
    b.opt(8, 4, set(c, "taborientation"));
    b.opt(9, 4, set(c, "style"));
    if c.on("multirow") {
        b.flag(10);
    }
    b.put(15, 4, none.len() as i64);
    b.put(17, 4, names.len() as i64);
    b.opt(18, 4, (!c.on("enabled")).then_some(0x19));
    b.flag(19);
    b.put(20, 4, n);
    b.put(21, 4, none.len() as i64);
    b.put(22, 4, n);
    b.put(23, 4, none.len() as i64);
    b.pair(4, hm(num(c, "width")), hm(num(c, "height")));
    for x in [&captions, &none, &names, &none, &none] {
        b.extra.extend(x);
    }
    let mut out = b.done(2, false)?;
    out.extend(text_props(c)?);
    for i in 0..tabs.len() {
        out.extend(states.get(i).copied().unwrap_or(3).to_le_bytes());
    }
    Ok(out)
}

/// Whether a control's own data is what the file had.
fn untouched(c: &Control, old: &Control) -> bool {
    let look = |c: &Control| { let mut l: Vec<String> = c.set_names().filter(|n| !SITE.contains(n)).map(|n| format!("{n}={}", super::plain(&c.get(n)))).collect(); l.sort(); l };
    c.kind == old.kind && c.font == old.font && c.picture == old.picture && c.tabs == old.tabs && look(c) == look(old)
}

/// The site of a control: its name, number, place and order.
struct Site<'a> {
    name: &'a str,
    number: u32,
    class: u16,
    flags: u32,
    size: usize,
    order: i64,
    group: u16,
    licence: Option<&'a str>,
    control: Option<&'a Control>,
}

fn site(s: &Site) -> Res<Vec<u8>> {
    let words = |n: &str| s.control.map(|c| c.words(n)).unwrap_or_default();
    let (tag, tip, source, rows) = (words("tag"), words("controltiptext"), words("controlsource"), words("rowsource"));
    let licence = s.licence.unwrap_or("");
    let mut b = Out::new();
    b.text(0, s.name);
    b.text(1, &tag);
    b.put(2, 4, i64::from(s.number));
    b.opt(3, 4, s.control.and_then(|c| set(c, "helpcontextid")).filter(|n| *n != 0));
    b.put(4, 4, i64::from(s.flags));
    b.opt(5, 4, (s.size > 0).then_some(s.size as i64));
    b.opt(6, 2, (s.order >= 0).then_some(s.order));
    b.put(7, 2, i64::from(s.class));
    b.opt(9, 2, (s.group != 0).then_some(i64::from(s.group)));
    b.text(11, &tip);
    b.text(12, licence);
    b.text(13, &source);
    b.text(14, &rows);
    b.letters(s.name);
    b.letters(&tag);
    b.pair(8, s.control.map_or(0, |c| hm(num(c, "left"))), s.control.map_or(0, |c| hm(num(c, "top"))));
    for t in [&tip as &str, licence, &source, &rows] {
        b.letters(t);
    }
    b.done(0, false)
}

/// The streams of a form, and the storages (below the form's) that are in use.
#[derive(Default)]
pub struct Streams {
    pub files: Vec<(String, Vec<u8>)>,
    pub folders: Vec<String>,
}

/// What every storage of a holder says of itself.
fn about(page: bool) -> Vec<u8> {
    let mut b = vec![1, 0, 0xFE, 0xFF, 3, 0x0A, 0, 0, 0xFF, 0xFF, 0xFF, 0xFF];
    let class: [u8; 16] = [0xF0, 0x69, 0x2A, 0xC6, 0xDC, 0x16, 0xCE, 0x11, 0x9E, 0x98, 0x00, 0xAA, 0x00, 0x57, 0x4A, 0x4F];
    let multi: [u8; 16] = [0x70, 0x13, 0xE3, 0x46, 0x7A, 0x32, 0xCE, 0x11, 0x84, 0xCE, 0x00, 0xAA, 0x00, 0x3F, 0xBE, 0xAB];
    b.extend(if page { multi } else { class });
    for t in if page { ["Microsoft Forms 2.0 MultiPage", "Embedded Object", "Forms.MultiPage.1"] } else { ["Microsoft Forms 2.0 Form", "Embedded Object", "Forms.Form.1"] } {
        b.extend((t.len() as u32 + 1).to_le_bytes());
        b.extend(t.bytes());
        b.push(0);
    }
    b.extend([0xF4, 0x39, 0xB2, 0x71]);
    b.extend([0; 12]);
    b
}

fn font(f: &Font) -> Option<Vec<u8>> {
    if *f == Font::default() {
        return None;
    }
    let mut c = Control::new(0, "", Kind::Form, None);
    c.font = f.clone();
    let mut out = TEXT_PROPS.to_vec();
    out.extend(text_props(&c).ok()?);
    Some(out)
}

fn holder(form: &Form, old: Option<&Form>, id: u32, path: &str, out: &mut Streams) -> Res<()> {
    let c = form.control(id).ok_or("a holder is missing")?;
    let was = old.and_then(|f| f.control(id));
    let empty = Raw::default();
    let raw = c.raw.as_deref().unwrap_or(&empty);
    let inside: Vec<&Control> = form.controls.iter().filter(|x| x.id != id && x.parent == Some(id)).collect();
    // Numbers: a control keeps its own on the holder it had; new ones count on.
    let mut numbers: HashMap<u32, u32> = HashMap::new();
    let mut next = raw.next.max(raw.strip_site).max(1);
    for x in &inside {
        if let Some(r) = x.raw.as_deref().filter(|_| old.and_then(|f| f.control(x.id)).is_some_and(|o| o.parent == x.parent)) {
            numbers.insert(x.id, r.site);
            next = next.max(r.site);
        }
    }
    for x in &inside {
        numbers.entry(x.id).or_insert_with(|| { next += 1; next });
    }
    let pages = c.kind == Kind::MultiPage;
    let mut sites: Vec<u8> = Vec::new();
    let mut o: Vec<u8> = Vec::new();
    if pages {
        // The strip with the captions comes first.
        let tabs: Vec<(String, String)> = inside.iter().map(|p| (p.name.clone(), p.words("caption"))).collect();
        let before: Option<Vec<(String, String)>> = old.map(|f| f.controls.iter().filter(|x| x.parent == Some(id)).map(|p| (p.name.clone(), p.words("caption"))).collect());
        let same = !raw.strip.is_empty() && before.as_ref() == Some(&tabs) && was.is_some_and(|w| untouched(c, w));
        let data = if same { raw.strip.clone() } else {
            let states: Vec<u32> = inside.iter().map(|p| u32::from(p.on("visible")) | u32::from(p.on("enabled")) << 1).collect();
            strip(c, &tabs, &states)?
        };
        let number = if raw.strip_site != 0 { raw.strip_site } else { next += 1; next };
        sites.extend(site(&Site { name: "", number, class: 18, flags: 0x13, size: data.len(), order: 0, group: 0, licence: None, control: None })?);
        o.extend(data);
    }
    for x in &inside {
        let r = x.raw.as_deref().unwrap_or(&empty);
        let before = old.and_then(|f| f.control(x.id));
        let nested = matches!(x.kind, Kind::Frame | Kind::MultiPage | Kind::Page);
        let streamed = if x.kind == Kind::Unknown { r.flags & 0x10 != 0 } else { !nested };
        let data = match before.filter(|b| !nested && !r.part.is_empty() && (x.kind == Kind::Unknown || untouched(x, b))) {
            Some(_) => r.part.clone(),
            None if nested || x.kind == Kind::Unknown => Vec::new(),
            None => part(x, before)?,
        };
        let base = if x.raw.is_some() { r.flags & !0x1F } else if nested { 0x0004_0020 } else { 0x20 };
        let flags = base | u32::from(x.on("tabstop")) | u32::from(x.on("visible")) << 1 | u32::from(x.on("default")) << 2 | u32::from(x.on("cancel")) << 3 | u32::from(streamed) << 4;
        let class = match CLASSES.iter().find(|k| k.0 == x.kind) { Some(_) if x.raw.is_some() && r.class != 0 => r.class, Some(k) => k.1, None => r.class };
        let order = if x.kind == Kind::Page { x.number("index") } else { x.number("tabindex") };
        sites.extend(site(&Site { name: &x.name, number: numbers[&x.id], class, flags, size: data.len(), order, group: r.group, licence: r.licence.as_deref(), control: Some(x) })?);
        o.extend(data);
    }
    let count = inside.len() + usize::from(pages);

    // The holder's own block.
    let caption = if c.kind == Kind::Page { String::new() } else { c.words("caption") };
    let pic = picture_of(c, was);
    let mut b = Out::new();
    b.opt(1, 4, set(c, "backcolor"));
    b.opt(2, 4, set(c, "forecolor"));
    b.put(3, 4, i64::from(next + 1));
    b.opt(6, 4, (!c.on("enabled")).then_some(0));
    b.opt(7, 1, set(c, "borderstyle"));
    b.opt(8, 1, set(c, "mousepointer"));
    // The low bits are the bars; 0x08 keeps them in sight.
    b.opt(9, 1, set(c, "scrollbars").map(|n| n & 3 | i64::from(c.on("keepscrollbarsvisible")) * 0x0C));
    b.opt(15, 2, raw.icon.as_ref().map(|_| 0xFFFF));
    b.opt(16, 1, set(c, "cycle"));
    b.opt(17, 1, set(c, "specialeffect").or((c.kind == Kind::Frame).then_some(3)));
    b.opt(18, 4, set(c, "bordercolor"));
    b.text(19, &caption);
    let letter = font(&c.font);
    b.opt(20, 2, letter.as_ref().map(|_| 0xFFFF));
    b.opt(21, 2, pic.as_ref().map(|_| 0xFFFF));
    b.opt(22, 4, set(c, "zoom"));
    b.opt(23, 1, set(c, "picturealignment"));
    if c.on("picturetiling") {
        b.flag(24);
    }
    b.opt(25, 1, set(c, "picturesizemode"));
    b.put(27, 4, 32000);
    b.pair(10, hm(num(c, "width")), hm(num(c, "height")));
    b.pair(11, hm(num(c, "scrollwidth")), hm(num(c, "scrollheight")));
    if num(c, "scrollleft") != 0.0 || num(c, "scrolltop") != 0.0 {
        b.pair(12, hm(num(c, "scrollleft")), hm(num(c, "scrolltop")));
    }
    b.letters(&caption);
    let mut f = b.done(4, false)?;
    f.extend(raw.icon.iter().flat_map(|p| picture(p)));
    f.extend(letter.unwrap_or_default());
    f.extend(pic.iter().flat_map(|p| picture(p)));
    f.extend(raw.class_count.to_le_bytes());
    f.extend(&raw.classes);
    // How deep each site lies (all at 0) and what it is, then the sites.
    let mut kinds: Vec<u8> = Vec::new();
    let mut left = count;
    while left > 0 {
        let n = left.min(0x7F);
        if n == 1 { kinds.extend([0, 1]) } else { kinds.extend([0, 0x80 | n as u8, 1]) }
        left -= n;
    }
    kinds.resize(kinds.len().next_multiple_of(4), 0);
    f.extend((count as u32).to_le_bytes());
    f.extend(((kinds.len() + sites.len()) as u32).to_le_bytes());
    f.extend(kinds);
    f.extend(sites);
    out.files.push((format!("{path}f"), f));
    out.files.push((format!("{path}o"), o));
    if pages {
        // What turning a page looks like (nothing), and the numbers of the pages.
        let mut x: Vec<u8> = Vec::new();
        for _ in 0..=inside.len() {
            x.extend([0, 2, 4, 0, 0, 0, 0, 0]);
        }
        let mut b = Out::new();
        b.put(1, 4, inside.len() as i64);
        b.put(2, 4, i64::from(if raw.strip_site != 0 { raw.strip_site } else { next }));
        x.extend(b.done(2, false)?);
        for p in &inside {
            x.extend(numbers[&p.id].to_le_bytes());
        }
        out.files.push((format!("{path}x"), x));
    }
    for x in inside {
        let dir = format!("{path}i{:02}/", numbers[&x.id]);
        match x.kind {
            Kind::Frame | Kind::MultiPage | Kind::Page => {
                out.folders.push(dir.clone());
                if x.raw.is_none() || !numbers_kept(old, x) {
                    out.files.push((format!("{dir}\u{1}CompObj"), about(x.kind == Kind::MultiPage)));
                }
                holder(form, old, x.id, &dir, out)?;
            }
            Kind::Unknown => out.folders.push(dir),
            _ => {}
        }
    }
    Ok(())
}
fn numbers_kept(old: Option<&Form>, c: &Control) -> bool {
    old.and_then(|f| f.control(c.id)).is_some_and(|o| o.parent == c.parent)
}

/// The streams of `form`; `old` is the form as the project has it.
pub fn write(form: &Form, old: Option<&Form>) -> Res<Streams> {
    let mut out = Streams::default();
    if old.is_none() {
        out.files.push(("\u{1}CompObj".into(), about(false)));
    }
    holder(form, old, 0, "", &mut out)?;
    Ok(out)
}

/// The `VBFrame` text of a form: the window around it.
pub fn frame(form: &Form, old: Option<&str>) -> String {
    let c = &form.controls[0];
    let twips = |n: &str| ((num(c, n)) * 20.0).round() as i64;
    let place = c.number("startupposition");
    let says = ["Manual", "CenterOwner", "CenterScreen", "WindowsDefault"].get(place as usize).copied().unwrap_or("CenterOwner");
    let mut lines: Vec<(&str, String)> = vec![
        ("Caption", format!("\"{}\"", c.words("caption").replace('"', "\"\""))),
        ("ClientHeight", twips("height").to_string()),
        ("ClientLeft", twips("left").max(45).to_string()),
        ("ClientTop", twips("top").max(330).to_string()),
        ("ClientWidth", twips("width").to_string()),
        ("OleObjectBlob", format!("\"{}.frx\":0000", form.name)),
        ("ShowModal", if c.on("showmodal") { String::new() } else { "0   'False".into() }),
        ("StartUpPosition", format!("{place}  '{says}")),
        ("TypeInfoVer", "1".into()),
    ];
    // Lines of the old text that say something else stay.
    let mut rest: Vec<String> = Vec::new();
    for l in old.into_iter().flat_map(str::lines) {
        let Some((k, v)) = l.split_once('=') else { continue };
        match lines.iter_mut().find(|x| x.0 == k.trim()) {
            Some(x) if matches!(x.0, "TypeInfoVer" | "ClientLeft" | "ClientTop") && !c.has("left") => x.1 = v.trim().into(),
            Some(_) => {}
            None => rest.push(l.trim_end().into()),
        }
    }
    let mut out = format!("VERSION 5.00\r\nBegin {{C62A69F0-16DC-11CE-9E98-00AA00574A4F}} {} \r\n", form.name);
    for (k, v) in lines.into_iter().filter(|l| !l.1.is_empty()) {
        out += &format!("   {k:<15} =   {v}\r\n");
    }
    for l in rest {
        out += &format!("{l}\r\n");
    }
    out + "End\r\n"
}
