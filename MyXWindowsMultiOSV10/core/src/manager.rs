//! The built-in window manager: top-level windows become windows of this computer, with its title bars.
use crate::event::*;
use crate::host::{HostCmd, HostEvent, TopInfo};
use crate::region::Rect;
use crate::server::*;
use crate::window::Change;

pub const ATOM_ATOM: u32 = 4;
pub const CARDINAL: u32 = 6;
pub const INTEGER: u32 = 19;
pub const STRING: u32 = 31;
pub const WINDOW: u32 = 33;
const WM_NAME: u32 = 39;
const WM_NORMAL_HINTS: u32 = 40;
const WM_HINTS: u32 = 35;
const WM_TRANSIENT_FOR: u32 = 68;

impl Server {
    /// The numbers of a 32-bit property.
    pub fn longs(&self, w: u32, name: u32) -> Vec<u32> {
        let p = self.wins.get(&w).and_then(|w| w.props.iter().find(|p| p.name == name && p.format == 32));
        p.map(|p| p.data.chunks_exact(4).map(|b| u32::from_le_bytes(b.try_into().unwrap())).collect()).unwrap_or_default()
    }
    fn text(&self, w: u32, name: u32) -> Option<String> {
        let p = self.wins.get(&w)?.props.iter().find(|p| p.name == name && p.format == 8)?;
        let b = p.data.split(|b| *b == 0).next().unwrap_or(&[]);
        Some(match std::str::from_utf8(b) {
            Ok(s) if p.typ != STRING || s.is_ascii() => s.to_string(),
            _ => b.iter().filter(|b| **b >= 32).map(|b| *b as char).collect(),
        })
    }
    pub fn set_longs(&mut self, w: u32, name: u32, typ: u32, v: &[u32]) {
        let data = v.iter().flat_map(|v| v.to_le_bytes()).collect();
        self.set_property(w, Property { name, typ, format: 32, data });
    }

    pub fn make_manager(&mut self) {
        let mut w = self.blank_window(ROOT, 24, VIS24);
        w.popup = true;
        self.wins.insert(CHECK, w);
        self.wins.get_mut(&ROOT).unwrap().children.push(CHECK);
        self.make_resources();
        if self.rooted {
            // A window manager of the desktop's own comes.
            return;
        }
        let (check, name, utf8, supported) = (self.atom("_NET_SUPPORTING_WM_CHECK"), self.atom("_NET_WM_NAME"), self.atom("UTF8_STRING"), self.atom("_NET_SUPPORTED"));
        self.set_longs(ROOT, check, WINDOW, &[CHECK]);
        self.set_longs(CHECK, check, WINDOW, &[CHECK]);
        self.set_property(CHECK, Property { name, typ: utf8, format: 8, data: VENDOR.into() });
        let list = ["_NET_SUPPORTING_WM_CHECK", "_NET_WM_NAME", "_NET_WM_ICON", "_NET_ACTIVE_WINDOW", "_NET_WORKAREA", "_NET_NUMBER_OF_DESKTOPS", "_NET_CURRENT_DESKTOP", "_NET_WM_MOVERESIZE", "_NET_WM_STATE", "_NET_WM_STATE_FULLSCREEN", "_NET_WM_STATE_MAXIMIZED_HORZ", "_NET_WM_STATE_MAXIMIZED_VERT", "_NET_WM_STATE_ABOVE", "_NET_CLIENT_LIST", "_NET_CLOSE_WINDOW"].map(|n| self.atom(n));
        self.set_longs(ROOT, supported, ATOM_ATOM, &list);
        self.publish_work_area();
        self.set_longs(ROOT, list[5], CARDINAL, &[1]);
        self.set_longs(ROOT, list[6], CARDINAL, &[0]);
    }

    fn top_info(&mut self, w: u32) -> TopInfo {
        let (net_name, net_icon, motif) = (self.atom("_NET_WM_NAME"), self.atom("_NET_WM_ICON"), self.atom("_MOTIF_WM_HINTS"));
        let mut i = TopInfo { title: self.text(w, net_name).or_else(|| self.text(w, WM_NAME)).unwrap_or_default(), frame: true, min: (1, 1), inc: (1, 1), ..Default::default() };
        let h = self.longs(w, WM_NORMAL_HINTS);
        if h.len() >= 15 {
            let pair = |bit: u32, at: usize| (h[0] & bit != 0 && h.len() > at + 1).then(|| (h[at] as i32, h[at + 1] as i32)).filter(|p| p.0 >= 0 && p.1 >= 0);
            let (min, base) = (pair(16, 5), pair(256, 15));
            i.min = min.or(base).unwrap_or((1, 1));
            i.max = pair(32, 7).unwrap_or((0, 0));
            i.inc = pair(64, 9).map_or((1, 1), |p| (p.0.max(1), p.1.max(1)));
            i.base = base.or(min).unwrap_or((0, 0));
        }
        let m = self.longs(w, motif);
        if m.len() >= 3 && m[0] & 2 != 0 {
            i.frame = m[2] != 0;
        }
        // Several pictures may follow each other: the one nearest to 32 pixels from above.
        let icons = self.longs(w, net_icon);
        let (mut at, mut best) = (0, None::<(i32, i32, usize)>);
        while at + 2 < icons.len() {
            let (iw, ih) = (icons[at] as usize, icons[at + 1] as usize);
            if iw == 0 || ih == 0 || iw > 1024 || ih > 1024 || at + 2 + iw * ih > icons.len() {
                break;
            }
            let rank = |w: i32| if w >= 32 { w - 32 } else { 1000 - w };
            if best.is_none_or(|b| rank(iw as i32) < rank(b.0)) {
                best = Some((iw as i32, ih as i32, at + 2));
            }
            at += 2 + iw * ih;
        }
        i.icon = best.map(|(w, h, p)| (w, h, icons[p..p + (w * h) as usize].to_vec()));
        i
    }

    pub fn before_show(&mut self, w: u32) {
        if !self.wins[&w].popup {
            let state = self.atom("WM_STATE");
            self.set_longs(w, state, state, &[1, 0]);
        }
    }

    pub fn show_top(&mut self, id: u32) {
        let info = self.top_info(id);
        let hints = self.longs(id, WM_NORMAL_HINTS);
        let w = &self.wins[&id];
        let Some(surface) = w.surface.clone() else { return };
        let placed = w.popup || w.placed || hints.first().is_some_and(|f| f & 5 != 0);
        let at = Rect::new(w.x, w.y, w.w + 2 * w.bw, w.h + 2 * w.bw);
        let (popup, shape) = (w.popup, self.top_shape(id));
        let owner = self.longs(id, WM_TRANSIENT_FOR).first().copied().and_then(|o| self.top_of(o)).filter(|o| *o != id && self.wins[o].mapped);
        let owner = owner.or_else(|| self.top_of(self.input.focus).filter(|_| popup)).unwrap_or(0);
        self.infos.insert(id, info.clone());
        self.host.send(HostCmd::Show { win: id, at, placed, popup, owner, info, surface, shape });
        if !popup {
            let prop = self.atom("_NET_WM_STATE");
            let wanted = self.longs(id, prop);
            let bits = self.state_bits(&wanted);
            self.states.insert(id, bits);
            if bits != 0 {
                self.host.send(HostCmd::State { win: id, maximized: bits & 1 != 0, full: bits & 2 != 0, above: bits & 4 != 0 });
            }
            self.list_windows();
        }
    }

    pub fn top_shape(&self, id: u32) -> Option<Vec<Rect>> {
        let w = &self.wins[&id];
        w.bounding.as_ref().map(|b| b.at(w.bw, w.bw).rects)
    }

    pub fn after_hide(&mut self, w: u32) {
        self.infos.remove(&w);
        if !self.wins[&w].popup {
            let state = self.atom("WM_STATE");
            self.set_longs(w, state, state, &[0, 0]);
            self.states.remove(&w);
            self.list_windows();
        }
    }

    /// The bits of a list of states.
    fn state_bits(&mut self, list: &[u32]) -> u8 {
        let names = [("_NET_WM_STATE_MAXIMIZED_HORZ", 1u8), ("_NET_WM_STATE_MAXIMIZED_VERT", 1), ("_NET_WM_STATE_FULLSCREEN", 2), ("_NET_WM_STATE_ABOVE", 4)];
        names.iter().filter(|(n, _)| list.contains(&self.atom(n))).fold(0, |a, n| a | n.1)
    }
    fn set_state(&mut self, w: u32, bits: u8, tell: bool) {
        if self.states.get(&w).is_none_or(|o| *o == bits) {
            return;
        }
        self.states.insert(w, bits);
        let all = [("_NET_WM_STATE_MAXIMIZED_HORZ", 1), ("_NET_WM_STATE_MAXIMIZED_VERT", 1), ("_NET_WM_STATE_FULLSCREEN", 2), ("_NET_WM_STATE_ABOVE", 4)];
        let prop = self.atom("_NET_WM_STATE");
        let mut list = self.longs(w, prop);
        for (n, b) in all {
            let a = self.atom(n);
            list.retain(|x| *x != a);
            if bits & b != 0 {
                list.push(a);
            }
        }
        self.set_longs(w, prop, ATOM_ATOM, &list);
        if tell {
            self.host.send(HostCmd::State { win: w, maximized: bits & 1 != 0, full: bits & 2 != 0, above: bits & 4 != 0 });
        }
    }
    fn list_windows(&mut self) {
        let mut v: Vec<u32> = self.states.keys().copied().collect();
        v.sort();
        let name = self.atom("_NET_CLIENT_LIST");
        self.set_longs(ROOT, name, WINDOW, &v);
    }
    pub fn publish_work_area(&mut self) {
        if self.rooted {
            return;
        }
        let work = self.monitors.iter().fold(Rect::default(), |a, m| a.join(&m.work));
        let w = if work.empty() { Rect::new(0, 0, self.screen.w, self.screen.h) } else { work };
        let name = self.atom("_NET_WORKAREA");
        self.set_longs(ROOT, name, CARDINAL, &[w.x.max(0) as u32, w.y.max(0) as u32, w.w as u32, w.h as u32]);
    }
    fn make_resources(&mut self) {
        self.write_resources();
        let rules = self.atom("_XKB_RULES_NAMES");
        self.set_property(ROOT, Property { name: rules, typ: STRING, format: 8, data: b"evdev\0pc105\0us\0\0\0".to_vec() });
    }

    pub fn property_changed(&mut self, w: u32, name: u32) {
        if w == CHECK {
            self.arrived(name);
        }
        if self.infos.contains_key(&w) {
            let i = self.top_info(w);
            if self.infos[&w] != i {
                self.infos.insert(w, i.clone());
                self.host.send(HostCmd::Info(w, i));
            }
        }
    }

    /// Messages to the window manager. `data` are the message's five numbers.
    pub fn manager_message(&mut self, win: u32, typ: u32, data: [u32; 5]) {
        let name = self.atoms.get(typ as usize - 1).cloned().unwrap_or_default();
        match name.as_str() {
            "WM_CHANGE_STATE" if data[0] == 3 => self.host.send(HostCmd::Iconify(win)),
            "_NET_ACTIVE_WINDOW" => self.host.send(HostCmd::Focus(win)),
            "_NET_CLOSE_WINDOW" => self.host_event(HostEvent::Close(win)),
            "_NET_WM_MOVERESIZE" if data[2] <= 8 => {
                // From here on the computer follows the pointer itself.
                self.let_go();
                self.host.send(HostCmd::Drag { win, edge: data[2] as u8 });
            }
            "_NET_WM_STATE" => {
                let bits = self.state_bits(&data[1..3]);
                let old = self.states.get(&win).copied().unwrap_or(0);
                let new = match data[0] {
                    0 => old & !bits,
                    1 => old | bits,
                    _ => old ^ bits,
                };
                self.set_state(win, new, true);
            }
            _ => {}
        }
    }

    fn protocol(&mut self, w: u32, name: &str) -> Option<Ev> {
        let (list, p) = (self.atom("WM_PROTOCOLS"), self.atom(name));
        self.longs(w, list).contains(&p).then(|| Ev::new(33, 32).u32(w).u32(list).u32(p).u32(self.now()))
    }

    pub fn host_event(&mut self, e: HostEvent) {
        match e {
            HostEvent::Close(ROOT) => (self.log)(Log::DesktopClosed),
            HostEvent::Moved { win: ROOT, .. } | HostEvent::Iconic { win: ROOT, .. } | HostEvent::Maximized { win: ROOT, .. } => {}
            HostEvent::Resized { win: ROOT, w, h } => {
                let s = crate::host::Screen { w, h, ..self.screen };
                self.screen_changed(s, vec![]);
            }
            HostEvent::Focus(_) if self.rooted => match e {
                HostEvent::Focus(None) => self.release_keys(),
                _ if self.input.focus == 0 => self.focus_to(1, 0, self.now()),
                _ => {}
            },
            HostEvent::Text(t) => self.type_text(&t),
            HostEvent::Clipboard(c) => self.computer_copied(c),
            HostEvent::Screen(s, m) => {
                if !self.rooted {
                    self.screen_changed(s, m);
                }
            }
            HostEvent::Maximized { win, on } => {
                let old = self.states.get(&win).copied().unwrap_or(0);
                self.set_state(win, old & !1 | on as u8, false);
            }
            HostEvent::Motion { win, x, y } => self.device(crate::input::Dev::Motion { win, x, y }),
            HostEvent::Button { win, n, down, x, y } => {
                self.device(crate::input::Dev::Motion { win, x, y });
                self.device(crate::input::Dev::Button { n, down });
            }
            HostEvent::Key { code, down } => {
                // Releases of keys that went to an input method, or to another window, are not ours.
                if down || self.input.down[code as usize] || !self.input.queue.is_empty() {
                    self.device(crate::input::Dev::Key { code, down });
                }
            }
            HostEvent::Keymap(k) => {
                self.keymap = k;
                self.lent.clear();
                self.mapping_changed(0, 0, 0);
                self.mapping_changed(1, crate::keys::MIN, 248);
            }
            HostEvent::Locks { caps, num } => {
                let old = self.input.mods;
                let m = &mut self.input.mods;
                *m = (*m & !(crate::keys::LOCK | 16)) | if caps { crate::keys::LOCK } else { 0 } | if num { 16 } else { 0 };
                self.keyboard_state_changed(old, 0, 0);
            }
            HostEvent::Focus(to) => self.host_focus(to),
            HostEvent::Close(w) => {
                if !self.wins.contains_key(&w) {
                    return;
                }
                match self.protocol(w, "WM_DELETE_WINDOW") {
                    Some(e) => self.send(Self::owner_of(w), &e),
                    None => self.close(Self::owner_of(w)),
                }
            }
            HostEvent::Moved { win, x, y } => {
                if let Some(w) = self.wins.get(&win).filter(|w| w.mapped) {
                    let n = Change { x, y, w: w.w, h: w.h, bw: w.bw, stack: None, by_host: true };
                    self.configure(win, n);
                }
            }
            HostEvent::Resized { win, w, h } => {
                if let Some(o) = self.wins.get(&win).filter(|w| w.mapped) {
                    let n = Change { x: o.x, y: o.y, w: (w - 2 * o.bw).max(1), h: (h - 2 * o.bw).max(1), bw: o.bw, stack: None, by_host: true };
                    self.configure(win, n);
                }
            }
            HostEvent::Iconic { win, on } => {
                if self.wins.get(&win).is_some_and(|w| w.mapped && !w.popup) {
                    let state = self.atom("WM_STATE");
                    self.set_longs(win, state, state, &[if on { 3 } else { 1 }, 0]);
                }
            }
        }
    }

    /// The computer gave the keyboard to one of our windows, or took it away.
    fn host_focus(&mut self, to: Option<u32>) {
        let active = self.atom("_NET_ACTIVE_WINDOW");
        let now = self.now();
        let Some(w) = to.filter(|w| self.wins.get(w).is_some_and(|w| w.mapped)) else {
            if to.is_none() {
                self.release_keys();
                self.focus_to(0, 0, now);
                self.set_longs(ROOT, active, WINDOW, &[0]);
            }
            return;
        };
        self.set_longs(ROOT, active, WINDOW, &[w]);
        let hints = self.longs(w, WM_HINTS);
        let wants = hints.len() < 2 || hints[0] & 1 == 0 || hints[1] != 0;
        let inside = self.top_of(self.input.focus) == Some(w);
        if wants && !inside {
            self.focus_to(w, 2, now);
        }
        if let Some(e) = self.protocol(w, "WM_TAKE_FOCUS") {
            self.send(Self::owner_of(w), &e);
        }
    }
}
