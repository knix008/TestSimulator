//! HWP 5: a compound file with streams of records.
mod oldchart;
pub mod ole;
pub mod read;
mod write;

pub use read::{read, read_summary};
pub use write::write;
/// Lines of paragraphs by their number: first unit, y, height, height of the letters, base line, gap, x, width, flags.
pub type Segs = std::collections::HashMap<u64, Vec<[i32; 9]>>;

pub const fn id(s: &[u8; 4]) -> u32 {
    (s[0] as u32) << 24 | (s[1] as u32) << 16 | (s[2] as u32) << 8 | s[3] as u32
}
pub fn id_text(v: u32) -> String {
    v.to_be_bytes().iter().map(|b| *b as char).collect()
}
pub fn text_id(s: &str) -> u32 {
    let b = s.as_bytes();
    (0..4).fold(0, |v, i| v << 8 | *b.get(i).unwrap_or(&b' ') as u32)
}

/// Record tags.
pub mod tag {
    pub const PROPS: u16 = 16;
    pub const ID_MAP: u16 = 17;
    pub const BIN: u16 = 18;
    pub const FACE: u16 = 19;
    pub const BORDER: u16 = 20;
    pub const CHAR: u16 = 21;
    pub const TABDEF: u16 = 22;
    pub const NUMBERING: u16 = 23;
    pub const BULLET: u16 = 24;
    pub const PARA: u16 = 25;
    pub const STYLE: u16 = 26;
    pub const DISTRIBUTE: u16 = 28;
    pub const COMPAT: u16 = 30;
    pub const LAYOUT_COMPAT: u16 = 31;
    pub const P_HEAD: u16 = 66;
    pub const P_TEXT: u16 = 67;
    pub const P_CHAR: u16 = 68;
    pub const P_LINE: u16 = 69;
    pub const P_RANGE: u16 = 70;
    pub const CTRL: u16 = 71;
    pub const LIST: u16 = 72;
    pub const PAGE: u16 = 73;
    pub const NOTE: u16 = 74;
    pub const PAGE_BORDER: u16 = 75;
    pub const COMP: u16 = 76;
    pub const TABLE: u16 = 77;
    pub const LINE: u16 = 78;
    pub const RECT: u16 = 79;
    pub const ELLIPSE: u16 = 80;
    pub const ARC: u16 = 81;
    pub const POLYGON: u16 = 82;
    pub const CURVE: u16 = 83;
    pub const OLE: u16 = 84;
    pub const PICTURE: u16 = 85;
    pub const CONTAINER: u16 = 86;
    pub const CTRL_DATA: u16 = 87;
    pub const EQ: u16 = 88;
    pub const TEXTART: u16 = 90;
    pub const FORM: u16 = 91;
    pub const MEMO_SHAPE: u16 = 92;
    pub const MEMO_LIST: u16 = 93;
    pub const TRACK: u16 = 96;
    pub const TRACK_AUTHOR: u16 = 97;
}
