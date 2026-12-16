//! The XKEYBOARD extension: the same keyboard as the core protocol's, told in XKB's way.
use crate::event::Ev;
use crate::ext::*;
use crate::keys::{self, Keymap};
use crate::server::*;
use crate::wire::*;

/// The keyboard's number, also in XInput2.
pub const KEYBOARD: u8 = 3;

/// What a client wants: bits of event types, the parts of the state, and no releases of repeated keys.
#[derive(Default, Clone, Copy)]
pub struct Wish {
    events: u16,
    state: u16,
    pub no_repeat_release: bool,
}

const SHIFT: u8 = 1;
const LOCK: u8 = 2;
const MOD1: u8 = 8;
const MOD2: u8 = 16;
const MOD4: u8 = 64;
const MOD5: u8 = 128;

const VMODS: [(&str, u8); 5] = [("NumLock", MOD2), ("Alt", MOD1), ("LevelThree", MOD5), ("Super", MOD4), ("Meta", MOD1)];

/// A key type: name, levels, and for each combination of modifiers (real, virtual) the level it selects.
type Type = (&'static str, &'static [&'static str], u8, u16, &'static [(u8, u16, u8)]);
const L3: u16 = 4;
const TYPES: [Type; 6] = [
    ("ONE_LEVEL", &["Any"], 0, 0, &[]),
    ("TWO_LEVEL", &["Base", "Shift"], SHIFT, 0, &[(SHIFT, 0, 1)]),
    ("ALPHABETIC", &["Base", "Caps"], SHIFT | LOCK, 0, &[(SHIFT, 0, 1), (LOCK, 0, 1)]),
    ("KEYPAD", &["Base", "Number"], SHIFT, 1, &[(SHIFT, 0, 1), (0, 1, 1)]),
    ("FOUR_LEVEL", &["Base", "Shift", "Alt Base", "Shift Alt"], SHIFT, L3, &[(SHIFT, 0, 1), (0, L3, 2), (SHIFT, L3, 3)]),
    ("FOUR_LEVEL_SEMIALPHABETIC", &["Base", "Shift", "Alt Base", "Shift Alt"], SHIFT | LOCK, L3, &[(SHIFT, 0, 1), (LOCK, 0, 1), (0, L3, 2), (SHIFT, L3, 3), (LOCK, L3, 2), (SHIFT | LOCK, L3, 3)]),
];

/// The real modifiers behind virtual ones.
fn real(v: u16) -> u8 {
    VMODS.iter().enumerate().filter(|(i, _)| v >> i & 1 == 1).fold(0, |a, (_, m)| a | m.1)
}

/// The type of a key and the symbols of its levels.
fn describe(k: &Keymap, code: usize) -> (u8, Vec<u32>) {
    let mut s = k.syms[code];
    // The third level has its own shift key here; the core protocol knows it as "Mode_switch".
    if s[0] == 0xff7e {
        s[0] = 0xfe03;
    }
    let n = s.iter().rposition(|s| *s != 0).map_or(0, |i| i + 1);
    let pair = |a: u32, b: u32| {
        let c = |s: u32| char::from_u32(if s > 0x0100_0000 { s - 0x0100_0000 } else { s });
        match (c(a), c(b)) {
            (Some(a), Some(b)) => a != b && a.is_alphabetic() && a.to_uppercase().eq([b]),
            _ => false,
        }
    };
    let letter = pair(s[0], s[1]);
    match n {
        0 => (0, vec![]),
        1 => (0, vec![s[0]]),
        2 if (0xff80..=0xffb9).contains(&s[1]) => (3, s[..2].to_vec()),
        2 => (if letter { 2 } else { 1 }, s[..2].to_vec()),
        _ => (if letter { 5 } else { 4 }, s.to_vec()),
    }
}

/// The four letters that name a key by its place.
fn place(code: usize) -> [u8; 4] {
    let row = |p: &str, n: usize| format!("{p}{n:02}");
    let name = match code {
        9 => "ESC".into(),
        10..=21 => row("AE", code - 9),
        24..=35 => row("AD", code - 23),
        38..=48 => row("AC", code - 37),
        52..=61 => row("AB", code - 51),
        67..=76 => row("FK", code - 66),
        95 | 96 => row("FK", code - 84),
        _ => {
            let known: &[(usize, &str)] = &[
                (22, "BKSP"), (23, "TAB"), (36, "RTRN"), (37, "LCTL"), (49, "TLDE"), (50, "LFSH"), (51, "BKSL"), (62, "RTSH"), (63, "KPMU"), (64, "LALT"), (65, "SPCE"), (66, "CAPS"), (77, "NMLK"), (78, "SCLK"),
                (79, "KP7"), (80, "KP8"), (81, "KP9"), (82, "KPSU"), (83, "KP4"), (84, "KP5"), (85, "KP6"), (86, "KPAD"), (87, "KP1"), (88, "KP2"), (89, "KP3"), (90, "KP0"), (91, "KPDL"), (94, "LSGT"), (97, "AB11"),
                (104, "KPEN"), (105, "RCTL"), (106, "KPDV"), (107, "PRSC"), (108, "RALT"), (110, "HOME"), (111, "UP"), (112, "PGUP"), (113, "LEFT"), (114, "RGHT"), (115, "END"), (116, "DOWN"), (117, "PGDN"), (118, "INS"), (119, "DELE"),
                (121, "MUTE"), (122, "VOL-"), (123, "VOL+"), (127, "PAUS"), (130, "HNGL"), (131, "HJCV"), (132, "AE13"), (133, "LWIN"), (134, "RWIN"), (135, "COMP"),
            ];
            known.iter().find(|k| k.0 == code).map_or(format!("I{code:03}"), |k| k.1.into())
        }
    };
    let mut b = [0; 4];
    b[..name.len()].copy_from_slice(name.as_bytes());
    b
}

/// The virtual modifiers of a key.
fn virtual_of(k: &Keymap, code: usize) -> u16 {
    match (k.modifier(code as u8) as u8, describe(k, code).1.first()) {
        (_, None) => 0,
        (MOD2, _) => 1,
        (MOD1, _) => 2 | 16,
        (MOD5, _) => L3,
        (MOD4, _) => 8,
        _ => 0,
    }
}

impl Server {
    fn locked(&self) -> u8 {
        self.input.mods as u8 & (keys::LOCK as u8 | MOD2)
    }

    /// The modifiers are no longer `old`: told to those who follow the keyboard's state.
    pub fn keyboard_state_changed(&mut self, old: u16, key: u8, event: u8) {
        let (mods, locked) = (self.input.mods as u8, self.locked());
        if old as u8 == mods {
            return;
        }
        let base = mods & !locked;
        // All modifiers, those held down, those locked, and their look in the older protocol.
        let changed: u16 = 1 | if old as u8 & !(LOCK | MOD2) != base { 2 } else { 0 } | if old as u8 & (LOCK | MOD2) != locked { 8 } else { 0 } | 0x100 | 0x200 | 0x400 | 0x800 | 0x1000;
        let now = self.now();
        let e = Ev::new(EV_XKB, 2).u32(now).u8(KEYBOARD).u8(mods).u8(base).u8(0).u8(locked).u8(0).d16(0).d16(0).u8(0).u8(mods).u8(mods).u8(mods).u8(mods).u8(mods).d16(self.input.buttons as i32).d16(changed as i32).u8(key).u8(event);
        let to: Vec<u32> = self.ext.xkb.iter().filter(|(_, w)| w.events & 4 != 0 && w.state & changed != 0).map(|w| *w.0).collect();
        self.send_ev(&to, &e);
        if old as u8 & (LOCK | MOD2) != locked {
            let lamps = self.lamps();
            let e = Ev::new(EV_XKB, 4).u32(now).u8(KEYBOARD).u8(0).u8(0).u8(0).u32(lamps).u32(3);
            let to: Vec<u32> = self.ext.xkb.iter().filter(|(_, w)| w.events & 16 != 0).map(|w| *w.0).collect();
            self.send_ev(&to, &e);
        }
    }
    fn lamps(&self) -> u32 {
        (self.input.mods & keys::LOCK != 0) as u32 | ((self.input.mods & MOD2 as u16 != 0) as u32) << 1
    }

    /// The symbols of some keys changed.
    pub fn keyboard_map_changed(&mut self, first: u8, count: u8) {
        let now = self.now();
        let e = Ev::new(EV_XKB, 1).u32(now).u8(KEYBOARD).u8(0).d16(2 | 4).u8(keys::MIN).u8(keys::MAX).u8(0).u8(0).u8(first).u8(count).zeros(6).u8(keys::MIN).u8(248);
        let to: Vec<u32> = self.ext.xkb.iter().filter(|(_, w)| w.events & 2 != 0).map(|w| *w.0).collect();
        self.send_ev(&to, &e);
    }

    fn get_map(&mut self, c: u32, r: &mut Rd) -> XResult {
        r.skip(2)?;
        let (full, partial) = (r.u16()?, r.u16()?);
        let (ft, nt, fs, ns) = (r.u8()?, r.u8()?, r.u8()?, r.u8()?);
        let present = (full | partial) & 0xff;
        let k = self.keymap.clone();
        let types = if full & 1 != 0 { 0..TYPES.len() } else { (ft as usize).min(TYPES.len())..(ft as usize + nt as usize).min(TYPES.len()) };
        let syms = if full & 2 != 0 || ns == 0 { keys::MIN as usize..256 } else { fs as usize..(fs as usize + ns as usize).min(256) };
        let on = |bit: u16| present >> bit & 1 == 1;
        let described: Vec<(u8, Vec<u32>)> = syms.clone().map(|i| describe(&k, i)).collect();
        let modmap: Vec<(u8, u8)> = (keys::MIN..=keys::MAX).map(|i| (i, k.modifier(i) as u8)).filter(|m| m.1 != 0).collect();
        let vmodmap: Vec<(u8, u16)> = (keys::MIN..=keys::MAX).map(|i| (i, virtual_of(&k, i as usize))).filter(|m| m.1 != 0).collect();
        let total: usize = described.iter().map(|d| d.1.len()).sum();
        self.reply(c, KEYBOARD, |r| {
            let all = |r: &mut Reply, yes: bool| {
                r.u8(if yes { keys::MIN } else { 0 }).u8(if yes { 248 } else { 0 });
            };
            r.u16(0).u8(keys::MIN).u8(keys::MAX).u16(present);
            r.u8(if on(0) { types.start as u8 } else { 0 }).u8(if on(0) { types.len() as u8 } else { 0 }).u8(TYPES.len() as u8);
            r.u8(if on(1) { syms.start as u8 } else { 0 }).u16(if on(1) { total as u16 } else { 0 }).u8(if on(1) { syms.len() as u8 } else { 0 });
            // Actions and behaviours: none; the keys are just counted.
            r.u8(if on(4) { keys::MIN } else { 0 }).u16(0).u8(if on(4) { 248 } else { 0 });
            all(r, on(5));
            r.u8(0);
            all(r, on(3));
            r.u8(0);
            all(r, on(2));
            r.u8(if on(2) { modmap.len() as u8 } else { 0 });
            all(r, on(7));
            r.u8(if on(7) { vmodmap.len() as u8 } else { 0 }).u8(0).u16(if on(6) { (1 << VMODS.len()) - 1 } else { 0 });
            if on(0) {
                for (_, levels, mask, vmask, map) in &TYPES[types] {
                    r.u8(mask | real(*vmask)).u8(*mask).u16(*vmask).u8(levels.len() as u8).u8(map.len() as u8).u8(0).u8(0);
                    for (m, v, level) in *map {
                        r.u8(1).u8(m | real(*v)).u8(*level).u8(*m).u16(*v).u16(0);
                    }
                }
            }
            if on(1) {
                for (t, s) in &described {
                    r.u8(*t).zero(3).u8(!s.is_empty() as u8).u8(s.len() as u8).u16(s.len() as u16);
                    s.iter().for_each(|s| {
                        r.u32(*s);
                    });
                }
            }
            if on(4) {
                r.zero(248);
            }
            if on(6) {
                VMODS.iter().for_each(|v| {
                    r.u8(v.1);
                });
                r.pad4();
            }
            if on(2) {
                modmap.iter().for_each(|m| {
                    r.u8(m.0).u8(m.1);
                });
                r.pad4();
            }
            if on(7) {
                vmodmap.iter().for_each(|m| {
                    r.u8(m.0).u8(0).u16(m.1);
                });
            }
        });
        Ok(())
    }

    fn get_names(&mut self, c: u32, r: &mut Rd) -> XResult {
        r.skip(4)?;
        // Not the geometry's alternative symbols and the radio groups: there are none.
        let which = r.u32()? & 0x1fff;
        let parts: Vec<u32> = ["evdev+aliases(qwerty)", "pc(pc105)", "pc+us+inet(evdev)", "pc+us+inet(evdev)", "complete", "complete"].iter().map(|n| self.atom(n)).collect();
        let types: Vec<u32> = TYPES.iter().map(|t| self.atom(t.0)).collect();
        let levels: Vec<u32> = TYPES.iter().flat_map(|t| t.1).map(|n| self.atom(n)).collect();
        let lamps: Vec<u32> = ["Caps Lock", "Num Lock", "Scroll Lock"].iter().map(|n| self.atom(n)).collect();
        let vmods: Vec<u32> = VMODS.iter().map(|n| self.atom(n.0)).collect();
        let group = self.atom("English (US)");
        self.reply(c, KEYBOARD, |r| {
            let on = |bit: u32| which >> bit & 1 == 1;
            r.u32(which).u8(keys::MIN).u8(keys::MAX).u8(TYPES.len() as u8).u8(on(12) as u8).u16(if on(11) { (1 << VMODS.len()) - 1 } else { 0 });
            r.u8(keys::MIN).u8(248).u32(if on(8) { 7 } else { 0 }).u8(0).u8(0).u16(levels.len() as u16).u32(0);
            let put = |r: &mut Reply, v: &[u32]| {
                v.iter().for_each(|a| {
                    r.u32(*a);
                });
            };
            (0..6).filter(|b| on(*b)).for_each(|b| put(r, &parts[b as usize..][..1]));
            if on(6) {
                put(r, &types);
            }
            if on(7) {
                TYPES.iter().for_each(|t| {
                    r.u8(t.1.len() as u8);
                });
                r.pad4();
                put(r, &levels);
            }
            if on(8) {
                put(r, &lamps);
            }
            if on(11) {
                put(r, &vmods);
            }
            if on(12) {
                put(r, &[group]);
            }
            if on(9) {
                (keys::MIN as usize..256).for_each(|k| {
                    r.bytes(&place(k));
                });
            }
        });
        Ok(())
    }

    fn select(&mut self, c: u32, r: &mut Rd) -> XResult {
        r.skip(2)?;
        let (affect, clear, all) = (r.u16()?, r.u16()?, r.u16()?);
        let (amap, map) = (r.u16()?, r.u16()?);
        let mut w = self.ext.xkb.get(&c).copied().unwrap_or_default();
        w.events = w.events & !clear | all;
        if all & 4 != 0 {
            w.state = u16::MAX;
        }
        if affect & 2 != 0 && (clear | all) & 2 == 0 && amap != 0 {
            w.events = w.events & !2 | if map != 0 { 2 } else { 0 };
        }
        // The details of each kind, in the size of its own mask.
        for bit in (0..12).filter(|b| *b != 1 && affect & !(clear | all) & 1 << b != 0) {
            let (a, v) = match bit {
                3..=5 => (r.u32()?, r.u32()?),
                7..=9 => (r.u8()? as u32, r.u8()? as u32),
                _ => (r.u16()? as u32, r.u16()? as u32),
            };
            if bit == 2 {
                w.state = w.state & !(a as u16) | (a & v) as u16;
            }
            w.events = w.events & !(1 << bit) | if v != 0 { 1 << bit } else { 0 };
        }
        self.ext.xkb.insert(c, w);
        Ok(())
    }

    pub fn xkb_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        match minor {
            0 => self.reply(c, 1, |r| {
                r.u16(1).u16(0);
            }),
            1 => self.select(c, r)?,
            3 => self.bell(0),
            4 => {
                let (mods, locked, buttons) = (self.input.mods as u8, self.locked(), self.input.buttons);
                self.reply(c, KEYBOARD, |r| {
                    r.u8(mods).u8(mods & !locked).u8(0).u8(locked).u8(0).u8(0).u16(0).u16(0).u8(mods).u8(mods).u8(mods).u8(mods).u8(mods).u8(0).u16(buttons);
                });
            }
            5 => {
                r.skip(2)?;
                let (affect, locks) = (r.u8()? & (LOCK | MOD2), r.u8()?);
                let old = self.input.mods;
                self.input.mods = old & !(affect as u16) | (affect & locks) as u16;
                self.keyboard_state_changed(old, 0, 0);
            }
            6 => self.reply(c, KEYBOARD, |r| {
                r.u8(1).u8(1).u8(0).u8(0).u8(0).u8(0).u8(0).u8(0).u16(0).u16(0).u16(400).u16(33).u16(300).u16(300).u16(160).u16(40).u16(30).u16(30).u16(500).u16(0).u16(120).u16(0).u16(0).u16(0);
                r.u32(0).u32(0).u32(1).bytes(&[255; 32]);
            }),
            8 => self.get_map(c, r)?,
            10 => self.reply(c, KEYBOARD, |r| {
                // One rule: modifier keys set their modifiers while they are held down.
                r.u8(0).u8(0).u16(0).u16(1).u16(1).zero(16);
                r.u32(0).u8(0xff).u8(2).u8(0xff).u8(0).u8(1).u8(4).zero(6);
            }),
            12 => {
                let lamps = self.lamps();
                self.reply(c, KEYBOARD, |r| {
                    r.u32(lamps);
                });
            }
            13 => {
                r.skip(4)?;
                let which = r.u32()? & 7;
                self.reply(c, KEYBOARD, |r| {
                    r.u32(which).u32(7).u8(which.count_ones() as u8).zero(15);
                    for m in [LOCK, MOD2, 0].iter().enumerate().filter(|(i, _)| which >> i & 1 == 1).map(|m| *m.1) {
                        r.u8(0).u8(0).u8(0).u8(if m != 0 { 8 } else { 0 }).u8(m).u8(m).u16(0).u32(0);
                    }
                });
            }
            15 => {
                r.skip(8)?;
                let name = r.u32()?;
                let i = ["Caps Lock", "Num Lock", "Scroll Lock"].iter().position(|n| self.atom(n) == name);
                let lamps = self.lamps();
                self.reply(c, KEYBOARD, |r| {
                    let n = i.unwrap_or(0);
                    let m = [LOCK, MOD2, 0][n];
                    r.u32(name).u8(i.is_some() as u8).u8((i.is_some() && lamps >> n & 1 == 1) as u8).u8(1).u8(n as u8).u8(0).u8(0).u8(0).u8(8).u8(m).u8(m).u16(0).u32(0).u8(1);
                });
            }
            17 => self.get_names(c, r)?,
            19 => self.reply(c, KEYBOARD, |r| {
                r.u32(0).u8(0);
            }),
            21 => {
                r.skip(4)?;
                let (change, value) = (r.u32()?, r.u32()?);
                let w = self.ext.xkb.entry(c).or_default();
                if change & 1 != 0 {
                    w.no_repeat_release = value & 1 != 0;
                }
                let v = w.no_repeat_release as u32;
                self.reply(c, KEYBOARD, |r| {
                    r.u32(1).u32(v).u32(0).u32(0);
                });
            }
            22 => self.reply(c, KEYBOARD, |_| {}),
            23 => self.reply(c, KEYBOARD, |r| {
                r.u8(keys::MIN).u8(keys::MAX).u8(0).u8(0).u16(0).u16(0);
            }),
            24 => {
                let kind = self.atom("KEYBOARD");
                self.reply(c, KEYBOARD, |r| {
                    let name = "Virtual core keyboard";
                    r.u16(0).u16(0x1f).u16(0).u16(0).u8(0).u8(0).u8(0).u8(0).u8(0).u8(1).u16(0).u16(0).u16(0).u32(kind).u16(name.len() as u16).bytes(name.as_bytes());
                });
            }
            // Changes through XKB itself: the keyboard is the computer's, its layout stays.
            7 | 9 | 11 | 14 | 16 | 18 | 20 | 25 => {
                if minor == 25 {
                    self.reply(c, KEYBOARD, |_| {});
                }
            }
            101 => self.reply(c, 0, |_| {}),
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keys_and_their_types() {
        let k = Keymap::us();
        assert_eq!(describe(&k, 38), (2, vec!['a' as u32, 'A' as u32]));
        assert_eq!(describe(&k, 10), (1, vec!['1' as u32, '!' as u32]));
        assert_eq!((describe(&k, 79).0, describe(&k, 9).0, describe(&k, 200).1.len()), (3, 0, 0));
        assert_eq!((&place(38), &place(95), &place(9)), (b"AC01", b"FK11", b"ESC\0"));
        assert_eq!(virtual_of(&k, 64), 18);
    }
}
