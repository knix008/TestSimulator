//! X keysyms (what RFB key events carry): names of the special keys and the character a keysym types.

pub const BACKSPACE: u32 = 0xff08;
pub const TAB: u32 = 0xff09;
pub const RETURN: u32 = 0xff0d;
pub const PAUSE: u32 = 0xff13;
pub const SCROLL_LOCK: u32 = 0xff14;
pub const SYS_REQ: u32 = 0xff15;
pub const ESCAPE: u32 = 0xff1b;
pub const HANGUL: u32 = 0xff31;
pub const HANGUL_HANJA: u32 = 0xff34;
pub const HOME: u32 = 0xff50;
pub const LEFT: u32 = 0xff51;
pub const UP: u32 = 0xff52;
pub const RIGHT: u32 = 0xff53;
pub const DOWN: u32 = 0xff54;
pub const PAGE_UP: u32 = 0xff55;
pub const PAGE_DOWN: u32 = 0xff56;
pub const END: u32 = 0xff57;
pub const PRINT: u32 = 0xff61;
pub const INSERT: u32 = 0xff63;
pub const MENU: u32 = 0xff67;
pub const NUM_LOCK: u32 = 0xff7f;
pub const KP_ENTER: u32 = 0xff8d;
pub const KP_HOME: u32 = 0xff95;
pub const KP_LEFT: u32 = 0xff96;
pub const KP_UP: u32 = 0xff97;
pub const KP_RIGHT: u32 = 0xff98;
pub const KP_DOWN: u32 = 0xff99;
pub const KP_PAGE_UP: u32 = 0xff9a;
pub const KP_PAGE_DOWN: u32 = 0xff9b;
pub const KP_END: u32 = 0xff9c;
pub const KP_BEGIN: u32 = 0xff9d;
pub const KP_INSERT: u32 = 0xff9e;
pub const KP_DELETE: u32 = 0xff9f;
pub const KP_MULTIPLY: u32 = 0xffaa;
pub const KP_ADD: u32 = 0xffab;
pub const KP_SEPARATOR: u32 = 0xffac;
pub const KP_SUBTRACT: u32 = 0xffad;
pub const KP_DECIMAL: u32 = 0xffae;
pub const KP_DIVIDE: u32 = 0xffaf;
pub const KP_0: u32 = 0xffb0;
pub const KP_9: u32 = 0xffb9;
pub const F1: u32 = 0xffbe;
pub const F24: u32 = 0xffd5;
pub const SHIFT_L: u32 = 0xffe1;
pub const SHIFT_R: u32 = 0xffe2;
pub const CONTROL_L: u32 = 0xffe3;
pub const CONTROL_R: u32 = 0xffe4;
pub const CAPS_LOCK: u32 = 0xffe5;
pub const META_L: u32 = 0xffe7;
pub const META_R: u32 = 0xffe8;
pub const ALT_L: u32 = 0xffe9;
pub const ALT_R: u32 = 0xffea;
pub const SUPER_L: u32 = 0xffeb;
pub const SUPER_R: u32 = 0xffec;
pub const ISO_LEVEL3_SHIFT: u32 = 0xfe03;
pub const DELETE: u32 = 0xffff;

pub fn is_modifier(keysym: u32) -> bool {
    matches!(keysym, SHIFT_L | SHIFT_R | CONTROL_L | CONTROL_R | ALT_L | ALT_R | META_L | META_R | SUPER_L | SUPER_R | ISO_LEVEL3_SHIFT | CAPS_LOCK)
}

/// The character a keysym types, if it is a character key.
pub fn to_char(keysym: u32) -> Option<char> {
    match keysym {
        0x20..=0x7e | 0xa0..=0xff => char::from_u32(keysym),
        // Keysyms 0x01000000 + Unicode code point.
        0x0100_0000..=0x0110_ffff => char::from_u32(keysym - 0x0100_0000),
        KP_0..=KP_9 => char::from_u32('0' as u32 + keysym - KP_0),
        KP_MULTIPLY => Some('*'),
        KP_ADD => Some('+'),
        KP_SUBTRACT => Some('-'),
        KP_DECIMAL => Some('.'),
        KP_DIVIDE => Some('/'),
        // A few legacy keysyms that viewers still send.
        0x20ac => Some('€'),
        _ => legacy(keysym),
    }
}

/// Legacy keysym blocks: Latin-2…4, Cyrillic, Greek and Korean (Hangul jamo) — the common ones.
fn legacy(keysym: u32) -> Option<char> {
    match keysym {
        // Cyrillic small/capital letters (0x6c0–0x6ff) map onto U+0430–U+044F / U+0410–U+042F in this order.
        0x6c0..=0x6ff => {
            const ORDER: &str = "юабцдефгхийклмнопярстужвьызшэщчъЮАБЦДЕФГХИЙКЛМНОПЯРСТУЖВЬЫЗШЭЩЧЪ";
            ORDER.chars().nth((keysym - 0x6c0) as usize)
        }
        // Greek letters (0x7e1–0x7f9 small, 0x7c1–0x7d9 capital) follow U+03B1 / U+0391.
        0x7e1..=0x7f9 => char::from_u32(0x3b1 + keysym - 0x7e1),
        0x7c1..=0x7d9 => char::from_u32(0x391 + keysym - 0x7c1),
        // Hangul compatibility jamo (0xea1–0xebf) follow U+3131.
        0xea1..=0xebf => char::from_u32(0x3131 + keysym - 0xea1),
        0xec0..=0xed3 => char::from_u32(0x314f + keysym - 0xebf),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn characters() {
        assert_eq!(to_char(0x41), Some('A'));
        assert_eq!(to_char(0x0100_ac00), Some('가'));
        assert_eq!(to_char(0x6c1), Some('а'));
        assert_eq!(to_char(0xea1), Some('ㄱ'));
        assert_eq!(to_char(RETURN), None);
    }
}
