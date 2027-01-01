//! What the three object models share: the object wrapper, reading arguments, colours, questions.

use std::any::Any;
use std::rc::Rc;
use vba::run::error::{RtError, Run};
use vba::run::objects::{HostObject, HostRef, Obj};
use vba::run::value::Value;
use vba::run::vm::{Args, Outcome};

/// The objects of one app.
pub trait Kind: PartialEq + Clone + 'static {
    fn type_name(&self) -> String;
}

pub struct Node<K: Kind>(pub K);

impl<K: Kind> HostObject for Node<K> {
    fn type_name(&self) -> String {
        self.0.type_name()
    }
    fn same(&self, other: &dyn HostObject) -> bool {
        other.as_any().downcast_ref::<Node<K>>().is_some_and(|o| o.0 == self.0)
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

pub fn href<K: Kind>(k: K) -> HostRef {
    Rc::new(Node(k))
}
/// An object as a value.
pub fn wrap<K: Kind>(k: K) -> Value {
    Value::obj(Obj::Host(href(k)))
}
/// An object as a member's result.
pub fn give<K: Kind>(k: K) -> Run<Outcome> {
    Ok(Outcome::Done(wrap(k)))
}
pub fn node<K: Kind>(h: &HostRef) -> Run<K> {
    h.as_any().downcast_ref::<Node<K>>().map(|n| n.0.clone()).ok_or_else(|| RtError::new(438))
}
pub fn done(v: Value) -> Run<Outcome> {
    Ok(Outcome::Done(v))
}
pub fn text(s: &str) -> Run<Outcome> {
    done(Value::str(s))
}
pub fn boolean(b: bool) -> Run<Outcome> {
    done(Value::Bool(b))
}
thread_local! {
    /// The size of the app's window in points, as the page gives it with each call.
    static WINDOW: std::cell::Cell<(f64, f64)> = const { std::cell::Cell::new((960.0, 600.0)) };
}

pub fn set_window(width: f64, height: f64) {
    WINDOW.set((width, height));
}

/// Left, Top, Width, Height and the usable size of the window; forms are placed with them.
pub fn window_edge(name: &str) -> Option<f64> {
    match name {
        "left" | "top" => Some(0.0),
        "width" | "usablewidth" => Some(WINDOW.get().0),
        "height" | "usableheight" => Some(WINDOW.get().1),
        _ => None,
    }
}

pub fn long(n: i64) -> Run<Outcome> {
    done(Value::int(n))
}
pub fn double(n: f64) -> Run<Outcome> {
    done(Value::Double(n))
}
pub fn nothing() -> Run<Outcome> {
    done(Value::Empty)
}
/// The result of statements that answer True.
pub fn yes() -> Run<Outcome> {
    boolean(true)
}

/// Reading optional arguments that hold plain values.
pub trait ArgsX {
    fn text(&self, i: usize, name: &str) -> Run<Option<String>>;
    fn num(&self, i: usize, name: &str) -> Run<Option<f64>>;
    fn int(&self, i: usize, name: &str) -> Run<Option<i64>>;
    fn flag(&self, i: usize, name: &str) -> Run<Option<bool>>;
}

impl ArgsX for Args {
    fn text(&self, i: usize, name: &str) -> Run<Option<String>> {
        self.get(i, name).map(|v| v.to_text().map(|t| t.to_string())).transpose()
    }
    fn num(&self, i: usize, name: &str) -> Run<Option<f64>> {
        self.get(i, name).map(|v| v.to_f64()).transpose()
    }
    fn int(&self, i: usize, name: &str) -> Run<Option<i64>> {
        self.get(i, name).map(|v| v.to_whole(i32::MIN as i64, i32::MAX as i64)).transpose()
    }
    fn flag(&self, i: usize, name: &str) -> Run<Option<bool>> {
        self.get(i, name).map(|v| v.to_bool()).transpose()
    }
}

/// "#rrggbb" → the language's colour number (red in the low byte).
pub fn rgb_number(hex: &str) -> i64 {
    let h = hex.trim_start_matches('#');
    let h = if h.len() == 3 { h.chars().flat_map(|c| [c, c]).collect::<String>() } else { h.to_string() };
    let n = i64::from_str_radix(h.get(..6).unwrap_or("0"), 16).unwrap_or(0);
    ((n & 0xFF) << 16) | (n & 0xFF00) | (n >> 16)
}

/// System colour numbers (&H80000005…) become the usual light look.
pub fn hex_color(n: i64) -> String {
    let n = if n & 0x8000_0000 != 0 && n & 0x7FFF_FFFF < 25 {
        const SYSTEM: [i64; 25] = [0xC8C8C8, 0, 0xD1B499, 0xDBCDBF, 0xF0F0F0, 0xFFFFFF, 0x646464, 0, 0, 0, 0xB4B4B4, 0xFCF7F4, 0xABABAB, 0xD77800, 0xFFFFFF, 0xF0F0F0, 0xA0A0A0, 0x6D6D6D, 0, 0, 0xFFFFFF, 0x696969, 0xE3E3E3, 0, 0xE1FFFF];
        SYSTEM[(n & 0xFF) as usize]
    } else {
        n
    };
    format!("#{:02x}{:02x}{:02x}", n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF)
}

/// The classic 56-colour palette (ColorIndex 1‥56) as rrggbb.
pub const PALETTE: [u32; 56] = [
    0x000000, 0xFFFFFF, 0xFF0000, 0x00FF00, 0x0000FF, 0xFFFF00, 0xFF00FF, 0x00FFFF, 0x800000, 0x008000, 0x000080, 0x808000, 0x800080, 0x008080, 0xC0C0C0, 0x808080, 0x9999FF, 0x993366, 0xFFFFCC, 0xCCFFFF, 0x660066, 0xFF8080, 0x0066CC, 0xCCCCFF, 0x000080, 0xFF00FF, 0xFFFF00, 0x00FFFF, 0x800080, 0x800000, 0x008080, 0x0000FF, 0x00CCFF, 0xCCFFFF, 0xCCFFCC, 0xFFFF99, 0x99CCFF, 0xFF99CC, 0xCC99FF, 0xFFCC99, 0x3366FF, 0x33CCCC, 0x99CC00, 0xFFCC00, 0xFF9900, 0xFF6600, 0x666699, 0x969696, 0x003366, 0x339966, 0x003300, 0x333300, 0x993300, 0x993366, 0x333399, 0x333333,
];

pub fn palette_hex(i: i64) -> Run<String> {
    if !(1..=56).contains(&i) {
        return Err(RtError::new(380));
    }
    Ok(format!("#{:06x}", PALETTE[i as usize - 1]))
}

/// The nearest palette entry.
pub fn palette_index(hex: &str) -> i64 {
    let n = i64::from_str_radix(hex.trim_start_matches('#').get(..6).unwrap_or("0"), 16).unwrap_or(0);
    let part = |v: i64, s: i64| (v >> s) & 0xFF;
    (0..56).min_by_key(|&i| [16, 8, 0].iter().map(|&s| (part(PALETTE[i as usize] as i64, s) - part(n, s)).pow(2)).sum::<i64>()).unwrap_or(0) + 1
}

/// Wildcard text (`*`, `?`, `~` escapes) against a whole text.
pub fn wild(pattern: &[char], s: &[char]) -> bool {
    match pattern.first() {
        None => s.is_empty(),
        Some('*') => (0..=s.len()).any(|i| wild(&pattern[1..], &s[i..])),
        Some('?') => !s.is_empty() && wild(&pattern[1..], &s[1..]),
        Some('~') if pattern.len() > 1 => s.first() == Some(&pattern[1]) && wild(&pattern[2..], &s[1..]),
        Some(c) => s.first() == Some(c) && wild(&pattern[1..], &s[1..]),
    }
}

/// An argument that names a thing: a text, or a number from 1.
pub enum Which {
    Name(String),
    At(usize),
}

pub fn which(v: &Value) -> Run<Which> {
    Ok(match v {
        Value::Str(s) => Which::Name(s.to_lowercase()),
        v => Which::At(usize::try_from(v.to_i32()?).map_err(|_| RtError::new(9))?.checked_sub(1).ok_or_else(|| RtError::new(9))?),
    })
}

/// A member macros may not use here.
pub fn not_here(what: &str) -> RtError {
    RtError::say(445, &format!("{what} does not work here."), &format!("{what} 은(는) 여기서 쓸 수 없습니다."))
}
