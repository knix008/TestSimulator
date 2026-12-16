//! Keyboard: X key codes (the PC evdev numbering), key symbols and modifiers.

pub const SHIFT: u16 = 1;
pub const LOCK: u16 = 2;
pub const CONTROL: u16 = 4;

pub const MIN: u8 = 8;
pub const MAX: u8 = 255;

/// Four key symbols for every key: plain, Shift, AltGr, AltGr+Shift.
#[derive(Clone)]
pub struct Keymap {
    pub syms: Vec<[u32; 4]>,
    /// The keys of Shift, Lock, Control, Mod1 … Mod5.
    pub mods: [Vec<u8>; 8],
}

/// The key symbol of a character.
pub fn keysym(c: char) -> u32 {
    match c as u32 {
        v @ (0x20..=0x7e | 0xa0..=0xff) => v,
        0x20ac => 0x20ac,
        v => 0x0100_0000 | v,
    }
}

impl Keymap {
    /// A US keyboard.
    pub fn us() -> Self {
        let mut syms = vec![[0u32; 4]; 256];
        let rows = [
            (10, "1234567890-=", "!@#$%^&*()_+"),
            (24, "qwertyuiop[]", "QWERTYUIOP{}"),
            (38, "asdfghjkl;'`", "ASDFGHJKL:\"~"),
            (51, "\\zxcvbnm,./", "|ZXCVBNM<>?"),
            (94, "<", ">"),
        ];
        for (start, plain, shift) in rows {
            for (i, (a, b)) in plain.chars().zip(shift.chars()).enumerate() {
                syms[start + i] = [a as u32, b as u32, 0, 0];
            }
        }
        // Escape, BackSpace, Return, the modifiers, Space, function keys, locks, navigation, Hangul, Windows and media keys.
        let one: &[(usize, u32)] = &[
            (9, 0xff1b), (22, 0xff08), (36, 0xff0d), (37, 0xffe3), (50, 0xffe1), (62, 0xffe2), (64, 0xffe9), (65, 0x20), (66, 0xffe5),
            (67, 0xffbe), (68, 0xffbf), (69, 0xffc0), (70, 0xffc1), (71, 0xffc2), (72, 0xffc3), (73, 0xffc4), (74, 0xffc5), (75, 0xffc6), (76, 0xffc7),
            (95, 0xffc8), (96, 0xffc9), (77, 0xff7f), (78, 0xff14), (63, 0xffaa), (82, 0xffad), (86, 0xffab), (104, 0xff8d), (105, 0xffe4),
            (106, 0xffaf), (107, 0xff61), (108, 0xffea), (110, 0xff50), (111, 0xff52), (112, 0xff55), (113, 0xff51), (114, 0xff53), (115, 0xff57),
            (116, 0xff54), (117, 0xff56), (118, 0xff63), (119, 0xffff), (127, 0xff13), (130, 0xff31), (131, 0xff34), (133, 0xffeb), (134, 0xffec),
            (135, 0xff67), (121, 0x1008ff12), (122, 0x1008ff11), (123, 0x1008ff13), (171, 0x1008ff17), (172, 0x1008ff14), (173, 0x1008ff16), (174, 0x1008ff15),
        ];
        for (k, s) in one {
            syms[*k] = [*s, 0, 0, 0];
        }
        syms[23] = [0xff09, 0xfe20, 0, 0];
        // The keypad: its navigation symbol, and the digit that Num Lock selects.
        let pad = [(79, 0xff95, 7), (80, 0xff97, 8), (81, 0xff9a, 9), (83, 0xff96, 4), (84, 0xff9d, 5), (85, 0xff98, 6), (87, 0xff9c, 1), (88, 0xff99, 2), (89, 0xff9b, 3), (90, 0xff9e, 0)];
        for (k, nav, num) in pad {
            syms[k] = [nav, 0xffb0 + num, 0, 0];
        }
        syms[91] = [0xff9f, 0xffae, 0, 0];
        Keymap { syms, mods: [vec![50, 62], vec![66], vec![37, 105], vec![64, 108], vec![77], vec![], vec![133, 134], vec![]] }
    }
    /// Makes the right Alt key choose the third and fourth symbols, as layouts with AltGr need.
    pub fn use_altgr(&mut self) {
        self.syms[108] = [0xff7e, 0, 0, 0];
        self.mods[3].retain(|k| *k != 108);
        self.mods[7] = vec![108];
    }
    pub fn modifier(&self, key: u8) -> u16 {
        self.mods.iter().enumerate().filter(|(_, k)| k.contains(&key)).map(|(i, _)| 1 << i).sum()
    }
}

/// The key of a PC scan code (set 1) and its "extended" mark.
pub fn from_scancode(scan: u16, extended: bool) -> Option<u8> {
    if !extended {
        return match scan {
            0x01..=0x58 => Some(scan as u8 + 8),
            0x72 | 0xf2 => Some(130),
            0x71 | 0xf1 => Some(131),
            0x73 => Some(97),
            0x7d => Some(132),
            _ => None,
        };
    }
    Some(match scan {
        0x1c => 104,
        0x1d => 105,
        0x35 => 106,
        0x37 => 107,
        0x38 => 108,
        0x45 => 77,
        0x46 => 127,
        0x47 => 110,
        0x48 => 111,
        0x49 => 112,
        0x4b => 113,
        0x4d => 114,
        0x4f => 115,
        0x50 => 116,
        0x51 => 117,
        0x52 => 118,
        0x53 => 119,
        0x5b => 133,
        0x5c => 134,
        0x5d => 135,
        0x20 => 121,
        0x2e => 122,
        0x30 => 123,
        0x19 => 171,
        0x22 => 172,
        0x10 => 173,
        0x24 => 174,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn layout() {
        let k = Keymap::us();
        assert_eq!(k.syms[38][..2], [b'a' as u32, b'A' as u32]);
        assert_eq!(k.syms[48][..2], [b'\'' as u32, b'"' as u32]);
        assert_eq!(k.syms[61][..2], [b'/' as u32, b'?' as u32]);
        assert_eq!((k.modifier(50), k.modifier(37), k.modifier(38)), (SHIFT, CONTROL, 0));
        assert_eq!((from_scancode(0x1e, false), from_scancode(0x48, true)), (Some(38), Some(111)));
        assert_eq!((keysym('é'), keysym('한')), (0xe9, 0x0100_d55c));
    }
}
