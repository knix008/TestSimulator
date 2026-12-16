//! Copying and pasting between this computer and X programs, and typing text that no key has.
use crate::event::Ev;
use crate::host::{Clip, HostCmd};
use crate::input::Dev;
use crate::manager::{ATOM_ATOM, STRING};
use crate::server::*;

const PRIMARY: u32 = 1;
/// Larger things stay where they are.
const MAX: usize = 64 << 20;

/// What is being fetched from a program.
#[derive(PartialEq)]
enum Step {
    Kinds,
    Text,
    Picture,
}

#[derive(Default)]
pub struct Sharing {
    /// What this computer's clipboard holds.
    ours: Clip,
    asking: Option<(Step, u32, u32)>,
    /// Arrives in pieces.
    pieces: Option<Vec<u8>>,
}

/// The text types programs ask for, all answered with UTF-8 (the last one with Latin-1).
const TEXTS: [&str; 6] = ["UTF8_STRING", "text/plain;charset=utf-8", "text/plain;charset=UTF-8", "TEXT", "text/plain", "STRING"];
const PNG: &str = "image/png";

impl Server {
    pub fn own(&mut self, sel: u32) {
        let now = self.now();
        if let Some((w, c, _)) = self.selections.insert(sel, (CHECK, 0, now)) {
            if c != 0 {
                self.send(c, &Ev::new(29, 0).u32(now).u32(w).u32(sel));
            }
        }
        self.selection_changed(sel, CHECK, 0, now);
    }

    /// Something was copied on this computer: from now on it is what programs paste.
    pub fn computer_copied(&mut self, c: Clip) {
        if self.cfg.clipboard == 0 || c == Clip::default() {
            return;
        }
        self.clip.ours = c;
        self.clip.asking = None;
        let clipboard = self.atom("CLIPBOARD");
        self.own(clipboard);
        self.own(PRIMARY);
    }

    /// Owners of selections went away.
    pub fn selections_gone(&mut self, kind: u8, gone: impl Fn(&(u32, u32, u32)) -> bool) {
        let list: Vec<(u32, u32)> = self.selections.iter().filter(|s| gone(s.1)).map(|s| (*s.0, s.1 .2)).collect();
        for (sel, t) in list {
            self.selections.remove(&sel);
            self.selection_changed(sel, 0, kind, t);
        }
    }

    /// A program pastes what this computer holds.
    pub fn paste(&mut self, c: u32, who: u32, sel: u32, target: u32, prop: u32, time: u32) {
        let name = self.atoms[target as usize - 1].clone();
        let prop = if prop == 0 { target } else { prop };
        let ours = self.clip.ours.clone();
        let p = match (name.as_str(), ours) {
            ("TARGETS", o) => {
                let mut v = vec![target, self.atom("TIMESTAMP")];
                if o.text.is_some() {
                    v.extend(TEXTS.map(|t| self.atom(t)));
                }
                if o.png.is_some() {
                    v.push(self.atom(PNG));
                }
                Some((ATOM_ATOM, 32, v.iter().flat_map(|a| a.to_le_bytes()).collect()))
            }
            ("TIMESTAMP", _) => Some((crate::manager::INTEGER, 32, self.selections.get(&sel).map_or(0, |s| s.2).to_le_bytes().to_vec())),
            ("STRING", Clip { text: Some(t), .. }) => Some((STRING, 8, t.chars().map(|c| if (c as u32) < 256 { c as u8 } else { b'?' }).collect())),
            ("TEXT", Clip { text: Some(t), .. }) => Some((self.atom("UTF8_STRING"), 8, t.into_bytes())),
            (n, Clip { text: Some(t), .. }) if TEXTS.contains(&n) => Some((target, 8, t.into_bytes())),
            (PNG, Clip { png: Some(b), .. }) => Some((target, 8, b)),
            _ => None,
        };
        let done = p.is_some();
        if let Some((typ, format, data)) = p {
            self.set_property(who, Property { name: prop, typ, format, data });
        }
        self.send(c, &Ev::new(31, 0).u32(time).u32(who).u32(sel).u32(target).u32(if done { prop } else { 0 }));
    }

    /// A program copied something: this computer fetches it.
    pub fn copied(&mut self, sel: u32, owner: u32, time: u32) {
        let clipboard = self.atom("CLIPBOARD");
        let wanted = (sel == clipboard && self.cfg.clipboard > 0) || (sel == PRIMARY && self.cfg.clipboard > 1);
        if wanted && owner != 0 {
            let kinds = self.atom("TARGETS");
            self.ask(Step::Kinds, sel, kinds, time);
        }
    }
    fn ask(&mut self, step: Step, sel: u32, target: u32, time: u32) {
        let Some((w, c, _)) = self.selections.get(&sel).copied().filter(|s| s.1 != 0) else { return };
        let prop = self.atom("_MYX_COPY");
        self.clip.asking = Some((step, sel, time));
        self.clip.pieces = None;
        self.send(c, &Ev::new(30, 0).u32(time).u32(w).u32(CHECK).u32(sel).u32(target).u32(prop));
    }

    /// The program has answered; without a property it could not.
    pub fn received(&mut self, prop: u32) {
        let Some((step, sel, time)) = self.clip.asking.take() else { return };
        let incr = self.atom("INCR");
        let Some(at) = self.wins[&CHECK].props.iter().position(|p| p.name == prop && prop != 0) else {
            // Old programs do not tell their kinds: ask for plain text.
            if step == Step::Kinds {
                let text = self.atom("STRING");
                self.ask(Step::Text, sel, text, time);
            }
            return;
        };
        if step == Step::Kinds {
            let kinds = self.longs(CHECK, prop);
            self.wins.get_mut(&CHECK).unwrap().props.remove(at);
            let texts = ["UTF8_STRING", "text/plain;charset=utf-8", "STRING"].map(|t| self.atom(t));
            let png = self.atom(PNG);
            if let Some(t) = texts.iter().find(|t| kinds.contains(t)) {
                self.ask(Step::Text, sel, *t, time);
            } else if kinds.contains(&png) {
                self.ask(Step::Picture, sel, png, time);
            }
            return;
        }
        let p = self.wins.get_mut(&CHECK).unwrap().props.remove(at);
        if p.typ == incr {
            self.clip.asking = Some((step, sel, time));
            self.clip.pieces = Some(vec![]);
            self.property_event(CHECK, prop, true);
            return;
        }
        self.hand_over(step, p.typ == STRING, p.data);
    }

    /// A piece of something large lies on our window.
    pub fn arrived(&mut self, name: u32) {
        let Some(mut all) = self.clip.pieces.take() else { return };
        let Some(at) = self.wins[&CHECK].props.iter().position(|p| p.name == name) else {
            self.clip.pieces = Some(all);
            return;
        };
        let p = self.wins.get_mut(&CHECK).unwrap().props.remove(at);
        if p.data.is_empty() || all.len() > MAX {
            if let Some((step, ..)) = self.clip.asking.take() {
                self.hand_over(step, p.typ == STRING, all);
            }
        } else {
            all.extend(p.data);
            self.clip.pieces = Some(all);
        }
        self.property_event(CHECK, name, true);
    }

    fn hand_over(&mut self, step: Step, latin: bool, data: Vec<u8>) {
        if data.is_empty() || data.len() > MAX {
            return;
        }
        let c = if step == Step::Picture {
            Clip { png: Some(data), text: None }
        } else {
            let text = String::from_utf8(data).unwrap_or_else(|e| if latin { e.as_bytes().iter().map(|b| *b as char).collect() } else { String::from_utf8_lossy(e.as_bytes()).into_owned() });
            Clip { text: Some(text.trim_end_matches('\0').into()), png: None }
        };
        self.host.send(HostCmd::Clipboard(c));
    }

    // ------------------------------------------------------------ text

    /// Types text as if every character had a key: those without one are lent a key that is free.
    pub fn type_text(&mut self, text: &str) {
        for c in text.chars() {
            let sym = match c {
                '\n' | '\r' => 0xff0d,
                '\t' => 0xff09,
                '\u{8}' => 0xff08,
                c => crate::keys::keysym(c),
            };
            let code = (8..200).find(|k| self.keymap.syms[*k as usize][0] == sym).or_else(|| self.lent.iter().find(|l| l.1 == sym).map(|l| l.0)).unwrap_or_else(|| self.lend(sym));
            self.device(Dev::Key { code, down: true });
            self.device(Dev::Key { code, down: false });
        }
    }
    fn lend(&mut self, sym: u32) -> u8 {
        let free = (200..=254u8).find(|k| !self.lent.iter().any(|l| l.0 == *k));
        // All are lent: the one that was lent first has long been used.
        let code = free.unwrap_or_else(|| self.lent.pop_front().map_or(200, |l| l.0));
        self.lent.push_back((code, sym));
        self.keymap.syms[code as usize] = [sym, 0, 0, 0];
        self.mapping_changed(1, code, 1);
        code
    }
}
