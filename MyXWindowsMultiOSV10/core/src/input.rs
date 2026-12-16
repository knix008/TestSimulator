//! Pointer and keyboard: which window gets an event, grabs, focus, and enter and leave events.
use crate::event::*;
use crate::host::{CursorDef, HostCmd};
use crate::server::*;
use crate::wire::*;
use std::collections::VecDeque;
use std::rc::Rc;

#[derive(Clone)]
pub struct Grab {
    pub client: u32,
    pub window: u32,
    pub owner_events: bool,
    pub mask: u32,
    /// A grab made with XInput2 gets that extension's events, these.
    pub xi: Option<u32>,
    pub cursor: Option<Rc<Cursor>>,
    pub sync_pointer: bool,
    pub sync_keyboard: bool,
    /// Started by a button or key; ends when all are released.
    pub passive: bool,
    /// The grab that every button press makes for the program that got it.
    pub implicit: bool,
    pub key: u8,
}

#[derive(Clone, Copy, Debug)]
pub enum Dev {
    Motion { win: Option<u32>, x: i32, y: i32 },
    Button { n: u8, down: bool },
    Key { code: u8, down: bool },
}

impl Dev {
    fn is_key(&self) -> bool {
        matches!(self, Dev::Key { .. })
    }
}

pub struct Input {
    pub x: i32,
    pub y: i32,
    /// The top-level window under the pointer, and the innermost window there (the root otherwise).
    pub top: Option<u32>,
    pub win: u32,
    /// Button bits as they appear in events (1 << 8 is button 1).
    pub buttons: u16,
    pub mods: u16,
    pub down: [bool; 256],
    pub focus: u32,
    pub revert: u8,
    pub focus_time: u32,
    pub pointer: Option<Grab>,
    pub keyboard: Option<Grab>,
    pub times: (u32, u32),
    /// Pointer and keyboard wait for AllowEvents.
    pub frozen: (bool, bool),
    pub queue: VecDeque<Dev>,
    /// The event that activated a synchronous grab, for replaying it, and the grab's window.
    pub replay: Option<(Dev, u32)>,
    /// Freeze again at the next event (SyncPointer, SyncKeyboard).
    pub once: (bool, bool),
    pub hinted: Option<(u32, u32)>,
    /// The press and release that come from holding a key down.
    pub repeating: bool,
    pub last_used: u32,
    pub cursor: Option<std::sync::Arc<CursorDef>>,
}

/// Who got an event.
#[derive(Clone, Copy)]
pub struct Hit {
    win: u32,
    client: u32,
    xi: Option<u32>,
}

impl Default for Input {
    fn default() -> Self {
        Input {
            x: 0,
            y: 0,
            top: None,
            win: ROOT,
            buttons: 0,
            mods: 0,
            down: [false; 256],
            focus: 1,
            revert: 1,
            focus_time: 0,
            pointer: None,
            keyboard: None,
            times: (0, 0),
            frozen: (false, false),
            queue: VecDeque::new(),
            replay: None,
            once: (false, false),
            hinted: None,
            repeating: false,
            last_used: 0,
            cursor: None,
        }
    }
}

/// The pointer's picture as long as no program gives another one.
fn arrow() -> std::sync::Arc<CursorDef> {
    let (w, h) = (11, 17);
    let argb = (0..w * h).map(|i| (i % w, i / w)).map(|(x, y)| if x > y || y > 16 - x { 0 } else if x == 0 || x == y || y == 16 - x { 0xffff_ffff } else { 0xff00_0000 }).collect();
    std::sync::Arc::new(CursorDef { standard: Some(68), w, h, hot: (0, 0), argb })
}

impl Input {
    pub fn cursor_def(&self) -> std::sync::Arc<CursorDef> {
        self.cursor.clone().unwrap_or_else(arrow)
    }
}

const ANY_MOD: u16 = 0x8000;

impl Server {
    pub fn state(&self) -> u16 {
        self.input.buttons | self.input.mods
    }

    // ------------------------------------------------------------ devices

    /// An event of a device; it waits while a program has frozen that device.
    pub fn device(&mut self, d: Dev) {
        self.input.last_used = self.now();
        let i = &mut self.input;
        let wait = if d.is_key() { i.frozen.1 } else { i.frozen.0 };
        if wait || i.queue.iter().any(|q| q.is_key() == d.is_key()) {
            i.queue.push_back(d);
            return;
        }
        self.handle(d, None);
    }

    fn thaw(&mut self) {
        while let Some(at) = self.input.queue.iter().position(|d| !(if d.is_key() { self.input.frozen.1 } else { self.input.frozen.0 })) {
            let d = self.input.queue.remove(at).unwrap();
            self.handle(d, None);
        }
    }

    /// `below`: replayed, so passive grabs from that window outwards do not count.
    fn handle(&mut self, d: Dev, below: Option<u32>) {
        match d {
            Dev::Motion { win, x, y } => self.motion(win, x, y),
            Dev::Button { n, down } => self.button(n, down, below),
            Dev::Key { code, down } => self.key(code, down, below),
        }
    }

    fn window_under(&self) -> u32 {
        let Some(top) = (if self.rooted { self.input.top.map(|_| ROOT) } else { self.input.top }).filter(|t| self.wins.get(t).is_some_and(|w| w.mapped)) else { return ROOT };
        let mut w = top;
        loop {
            let (ox, oy) = self.origin(w);
            match self.child_at(w, self.input.x - ox, self.input.y - oy) {
                Some(k) => w = k,
                None => return w,
            }
        }
    }

    /// The windows changed under a pointer that stood still.
    pub fn repick(&mut self) {
        let to = self.window_under();
        self.enter_window(to);
    }

    fn enter_window(&mut self, to: u32) {
        let from = self.input.win;
        if from != to {
            self.input.win = to;
            self.input.hinted = None;
            self.crossing(from, to, 0);
            self.update_cursor();
        }
    }

    fn motion(&mut self, win: Option<u32>, x: i32, y: i32) {
        let was = (self.input.x, self.input.y);
        let moved = was != (x, y);
        (self.input.x, self.input.y, self.input.top) = (x, y, win);
        self.repick();
        if !moved {
            return;
        }
        self.xi_raw(17, 0, (x - was.0, y - was.1));
        let b = self.input.buttons;
        let mut mask = POINTER_MOTION | (b as u32 & 0x1f00);
        if b != 0 {
            mask |= BUTTON_MOTION;
        }
        self.pointer_event(6, 0, mask);
    }

    fn button(&mut self, n: u8, down: bool, below: Option<u32>) {
        self.input.hinted = None;
        self.xi_raw(if down { 15 } else { 16 }, n as u32, (0, 0));
        let bit = if (1..=5).contains(&n) { 1u16 << (7 + n) } else { 0 };
        if !down {
            self.pointer_event(5, n, BUTTON_RELEASE);
            self.input.buttons &= !bit;
            if self.input.buttons == 0 && self.input.pointer.as_ref().is_some_and(|g| g.passive || g.implicit) {
                self.end_pointer_grab();
            }
            return;
        }
        if self.input.pointer.is_some() {
            self.pointer_event(4, n, BUTTON_PRESS);
        } else if !self.passive(false, n, self.input.win, below, Dev::Button { n, down }) {
            if let Some(Hit { win: w, client: c, xi }) = self.pointer_event(4, n, BUTTON_PRESS) {
                let mask = if xi.is_some() { 0 } else { self.wins[&w].masks.iter().find(|m| m.0 == c).map_or(0, |m| m.1) };
                self.input.pointer = Some(Grab {
                    client: c,
                    window: w,
                    owner_events: mask & OWNER_GRAB != 0,
                    mask,
                    xi,
                    cursor: None,
                    sync_pointer: false,
                    sync_keyboard: false,
                    passive: false,
                    implicit: true,
                    key: 0,
                });
            }
        }
        self.input.buttons |= bit;
    }

    fn key(&mut self, code: u8, down: bool, below: Option<u32>) {
        self.input.hinted = None;
        let repeat = down && self.input.down[code as usize];
        if repeat {
            self.input.repeating = true;
            self.key(code, false, below);
            self.input.repeating = true;
        }
        self.xi_raw(if down { 13 } else { 14 }, code as u32, (0, 0));
        let was = self.input.mods;
        let m = self.keymap.modifier(code);
        if down {
            let start = self.key_start();
            if self.input.keyboard.is_none() {
                self.passive(true, code, start, below, Dev::Key { code, down });
            }
            self.key_event(2, code, KEY_PRESS);
            self.input.down[code as usize] = true;
            // Lock keys change on every other press; the host corrects them when it knows better.
            if m & (crate::keys::LOCK | 16) != 0 {
                if !repeat {
                    self.input.mods ^= m;
                }
            } else {
                self.input.mods |= m;
            }
        } else {
            self.key_event(3, code, KEY_RELEASE);
            self.input.down[code as usize] = false;
            if m & (crate::keys::LOCK | 16) == 0 {
                let others = (0..256).filter(|k| self.input.down[*k]).fold(0, |a, k| a | self.keymap.modifier(k as u8));
                self.input.mods &= !m | others;
            }
            if !self.input.repeating && self.input.keyboard.as_ref().is_some_and(|g| g.passive && g.key == code) {
                self.end_keyboard_grab();
            }
        }
        if !self.input.repeating {
            self.keyboard_state_changed(was, code, if down { 2 } else { 3 });
        }
        self.input.repeating = false;
    }

    /// The keyboard went to another program: nothing stays pressed.
    pub fn release_keys(&mut self) {
        for k in 0..256 {
            if self.input.down[k] {
                self.key(k as u8, false, None);
            }
        }
    }

    pub fn key_bits(&self) -> [u8; 32] {
        let mut b = [0; 32];
        (0..256).filter(|k| self.input.down[*k]).for_each(|k| b[k / 8] |= 1 << (k % 8));
        b
    }

    // ------------------------------------------------------------ delivery

    fn event_for(&self, code: u8, detail: u8, win: u32, source: u32) -> Ev {
        let child = self.child_towards(win, source);
        let (ox, oy) = self.origin(win);
        let (x, y) = (self.input.x, self.input.y);
        Ev::new(code, detail).u32(self.now()).u32(ROOT).u32(win).u32(child).i16(x).i16(y).i16(x - ox).i16(y - oy).d16(self.state() as i32).u8(1)
    }

    /// Offers an event to the windows from `from` outwards until somebody takes it.
    fn offer(&mut self, code: u8, detail: u8, from: u32, stop: u32, mask: u32, only: Option<u32>) -> Option<Hit> {
        let (mut w, mut child) = (from, 0);
        loop {
            // On each window the events of XInput2 come first; whoever gets them gets no core ones.
            let xi: Vec<(u32, u32)> = self.xi_selecting(w, code as u16).into_iter().filter(|c| only.is_none_or(|o| o == c.0)).collect();
            if let Some((client, m)) = xi.first().copied() {
                for (c, _) in &xi {
                    self.xi_input(*c, code, detail, w, child);
                }
                return Some(Hit { win: w, client, xi: Some(m) });
            }
            let to: Vec<u32> = self.selecting(w, mask).into_iter().filter(|c| only.is_none_or(|o| o == *c)).collect();
            if !to.is_empty() {
                let e = self.event_for(code, detail, w, from);
                for c in &to {
                    self.send_input(*c, w, &e, mask);
                }
                return Some(Hit { win: w, client: to[0], xi: None });
            }
            let win = self.wins.get(&w)?;
            if w == stop || win.parent == 0 || win.no_propagate & mask != 0 {
                return None;
            }
            child = w;
            w = win.parent;
        }
    }

    /// An event of XInput2, with what is special about repeated keys.
    fn xi_input(&mut self, c: u32, code: u8, detail: u8, w: u32, child: u32) {
        let repeating = self.input.repeating;
        if code == 3 && repeating {
            return;
        }
        self.xi_send(c, code as u16, detail as u32, w, child, 0, if code == 2 && repeating { 1 << 16 } else { 0 });
    }
    /// The child of `win` on the way to another window.
    fn child_towards(&self, win: u32, source: u32) -> u32 {
        let (mut child, mut w) = (0, source);
        while w != win {
            match self.wins.get(&w) {
                Some(x) => (child, w) = (w, x.parent),
                None => return 0,
            }
        }
        child
    }

    /// Sends an event, as a hint only when the program wants to ask for motion itself.
    fn send_input(&mut self, c: u32, w: u32, e: &Ev, mask: u32) {
        if e.b[0] == 3 && self.input.repeating && self.ext.xkb.get(&c).is_some_and(|w| w.no_repeat_release) {
            return;
        }
        let mut e = *e;
        if e.b[0] == 6 {
            let hints = match &self.input.pointer {
                Some(g) if g.client == c && g.window == w => g.mask & MOTION_HINT != 0,
                _ => !self.selecting(w, MOTION_HINT).is_empty() && mask & POINTER_MOTION != 0,
            };
            if hints {
                if self.input.hinted == Some((c, w)) {
                    return;
                }
                self.input.hinted = Some((c, w));
                e.b[1] = 1;
            }
        }
        self.send(c, &e);
    }

    fn pointer_event(&mut self, code: u8, detail: u8, mask: u32) -> Option<Hit> {
        let src = self.input.win;
        let sent = match self.input.pointer.clone() {
            None => self.offer(code, detail, src, 0, mask, None),
            Some(g) => {
                let direct = if g.owner_events { self.offer(code, detail, src, 0, mask, Some(g.client)) } else { None };
                if let (None, Some(m)) = (&direct, g.xi) {
                    if m >> code & 1 != 0 {
                        let child = self.child_towards(g.window, src);
                        self.xi_input(g.client, code, detail, g.window, child);
                    }
                } else if direct.is_none() && g.mask & mask != 0 {
                    let e = self.event_for(code, detail, g.window, src);
                    self.send_input(g.client, g.window, &e, mask);
                }
                Some(Hit { win: g.window, client: g.client, xi: g.xi })
            }
        };
        if code != 6 && self.input.once.0 {
            self.input.once.0 = false;
            self.input.frozen.0 = true;
        }
        sent
    }

    fn key_start(&self) -> u32 {
        match self.input.focus {
            0 => 0,
            1 => self.input.win,
            f if self.input.win == f || self.is_inside(self.input.win, f) => self.input.win,
            f => f,
        }
    }

    fn key_event(&mut self, code: u8, key: u8, mask: u32) {
        let start = self.key_start();
        let stop = if self.input.focus > 1 { self.input.focus } else { ROOT };
        match self.input.keyboard.clone() {
            Some(g) => {
                let direct = if g.owner_events && start != 0 { self.offer(code, key, start, stop, mask, Some(g.client)) } else { None };
                if let (None, Some(m)) = (&direct, g.xi) {
                    if m >> code & 1 != 0 {
                        let child = self.child_towards(g.window, self.input.win);
                        self.xi_input(g.client, code, key, g.window, child);
                    }
                } else if direct.is_none() {
                    let e = self.event_for(code, key, g.window, self.input.win);
                    self.send_input(g.client, g.window, &e, mask);
                }
            }
            None if start != 0 => {
                self.offer(code, key, start, stop, mask, None);
            }
            None => {}
        }
        if self.input.once.1 {
            self.input.once.1 = false;
            self.input.frozen.1 = true;
        }
    }

    // ------------------------------------------------------------ grabs

    /// Looks for a grab of this button or key, from the root inwards. For buttons the event is sent too.
    fn passive(&mut self, key: bool, detail: u8, start: u32, below: Option<u32>, d: Dev) -> bool {
        let mut path = vec![];
        let mut w = start;
        while let Some(win) = self.wins.get(&w) {
            if Some(w) == below {
                break;
            }
            path.push(w);
            w = win.parent;
        }
        let mods = self.input.mods & 0xff;
        let hit = path.iter().rev().find_map(|w| self.wins[w].grabs.iter().find(|g| g.key == key && (g.detail == 0 || g.detail == detail) && (g.mods == ANY_MOD || g.mods == mods)).cloned());
        let Some(p) = hit else { return false };
        let grab = Grab { key: if key { detail } else { 0 }, ..p.grab };
        let (sp, sk, win) = (grab.sync_pointer, grab.sync_keyboard, grab.window);
        if key {
            self.input.keyboard = Some(grab);
        } else {
            let from = self.input.win;
            self.crossing(from, win, 1);
            self.input.pointer = Some(grab);
            self.pointer_event(4, detail, BUTTON_PRESS);
            self.update_cursor();
        }
        self.input.frozen = (self.input.frozen.0 | sp, self.input.frozen.1 | sk);
        if if key { sk } else { sp } {
            self.input.replay = Some((d, win));
        }
        true
    }

    fn end_pointer_grab(&mut self) {
        if let Some(g) = self.input.pointer.take() {
            if !g.implicit {
                let to = self.input.win;
                self.crossing(g.window, to, 2);
                if !g.passive {
                    self.host.send(HostCmd::Grab(false));
                }
            }
            self.input.frozen.0 = false;
            self.input.once.0 = false;
            if g.sync_keyboard {
                self.input.frozen.1 = false;
            }
            self.input.replay = None;
            self.update_cursor();
            self.thaw();
        }
    }

    fn end_keyboard_grab(&mut self) {
        if let Some(g) = self.input.keyboard.take() {
            self.input.frozen.1 = false;
            self.input.once.1 = false;
            if g.sync_pointer {
                self.input.frozen.0 = false;
            }
            self.input.replay = None;
            self.thaw();
        }
    }

    /// CurrentTime (0) or a time that is not in the future and not before `last`.
    fn time_ok(&self, t: u32, last: u32) -> bool {
        t == 0 || (t.wrapping_sub(last) as i32 >= 0 && self.now().wrapping_sub(t) as i32 >= 0)
    }
    pub fn cursor_arg(&self, r: &mut Rd) -> XResult<Option<Rc<Cursor>>> {
        let id = r.u32()?;
        if id == 0 {
            return Ok(None);
        }
        self.cursors.get(&id).cloned().map(Some).ok_or(XErr(BAD_CURSOR, id))
    }

    pub fn grab_pointer(&mut self, c: u32, owner: u8, r: &mut Rd) -> XResult {
        let window = self.win_arg(r)?;
        let (mask, pm, km) = (r.u16()? as u32, r.u8()?, r.u8()?);
        let confine = r.u32()?;
        if confine != 0 && !self.wins.contains_key(&confine) {
            return Err(XErr(BAD_WINDOW, confine));
        }
        let cursor = self.cursor_arg(r)?;
        let t = r.u32()?;
        let g = Grab { client: c, window, owner_events: owner != 0, mask, xi: None, cursor, sync_pointer: pm == 0, sync_keyboard: km == 0, passive: false, implicit: false, key: 0 };
        let status = self.start_grab(g, false, t);
        self.reply(c, status, |_| {});
        Ok(())
    }

    /// Takes the pointer or the keyboard for one program: 0, or why that is not possible.
    pub fn start_grab(&mut self, g: Grab, keyboard: bool, t: u32) -> u8 {
        let (held, last) = if keyboard { (&self.input.keyboard, self.input.times.1) } else { (&self.input.pointer, self.input.times.0) };
        if held.as_ref().is_some_and(|o| o.client != g.client) {
            return 1;
        }
        if !self.viewable(g.window) {
            return 3;
        }
        if !self.time_ok(t, last) {
            return 2;
        }
        if !keyboard && self.input.frozen.0 && self.input.keyboard.as_ref().is_some_and(|o| o.client != g.client) {
            return 4;
        }
        let time = if t == 0 { self.now() } else { t };
        let (sp, sk) = (g.sync_pointer, g.sync_keyboard);
        if keyboard {
            self.input.times.1 = time;
            self.input.keyboard = Some(g);
            self.input.frozen = (self.input.frozen.0 || sp, sk);
        } else {
            self.input.times.0 = time;
            if self.input.pointer.as_ref().is_none_or(|g| g.implicit) {
                let from = self.input.win;
                self.crossing(from, g.window, 1);
            }
            self.input.pointer = Some(g);
            self.input.frozen = (sp, self.input.frozen.1 || sk);
            self.host.send(HostCmd::Grab(true));
            self.update_cursor();
        }
        self.thaw();
        0
    }

    pub fn grab_keyboard(&mut self, c: u32, owner: u8, r: &mut Rd) -> XResult {
        let window = self.win_arg(r)?;
        let (t, pm, km) = (r.u32()?, r.u8()?, r.u8()?);
        let g = Grab { client: c, window, owner_events: owner != 0, mask: 0, xi: None, cursor: None, sync_pointer: pm == 0, sync_keyboard: km == 0, passive: false, implicit: false, key: 0 };
        let status = self.start_grab(g, true, t);
        self.reply(c, status, |_| {});
        Ok(())
    }

    pub fn ungrab_device(&mut self, c: u32, keyboard: bool, r: &mut Rd) -> XResult {
        let t = r.u32()?;
        self.stop_grab(c, keyboard, t);
        Ok(())
    }
    pub fn stop_grab(&mut self, c: u32, keyboard: bool, t: u32) {
        let (g, last) = if keyboard { (&self.input.keyboard, self.input.times.1) } else { (&self.input.pointer, self.input.times.0) };
        if g.as_ref().is_some_and(|g| g.client == c) && self.time_ok(t, last) {
            if keyboard {
                self.end_keyboard_grab();
            } else {
                self.end_pointer_grab();
            }
        }
    }
    /// The computer takes over a drag: no program holds the pointer any more.
    pub fn let_go(&mut self) {
        self.end_pointer_grab();
        self.input.buttons = 0;
    }

    pub fn add_passive(&mut self, p: Passive, w: u32) -> XResult {
        let both = |a: u16, b: u16, any: u16| a == any || b == any || a == b;
        let clash = |g: &Passive| g.key == p.key && both(g.mods, p.mods, ANY_MOD) && both(g.detail as u16, p.detail as u16, 0);
        if self.wins[&w].grabs.iter().any(|g| g.client != p.client && clash(g)) {
            return Err(XErr(BAD_ACCESS, 0));
        }
        let grabs = &mut self.wins.get_mut(&w).unwrap().grabs;
        grabs.retain(|g| !(g.client == p.client && g.key == p.key && g.detail == p.detail && g.mods == p.mods));
        // The most specific first: an exact key before "any key".
        let at = grabs.iter().position(|g| (g.detail == 0, g.mods == ANY_MOD) >= (p.detail == 0, p.mods == ANY_MOD)).unwrap_or(grabs.len());
        grabs.insert(at, p);
        Ok(())
    }

    pub fn grab_button(&mut self, c: u32, owner: u8, r: &mut Rd) -> XResult {
        let window = self.win_arg(r)?;
        let (mask, pm, km) = (r.u16()? as u32, r.u8()?, r.u8()?);
        r.skip(4)?;
        let cursor = self.cursor_arg(r)?;
        let detail = r.u8()?;
        r.skip(1)?;
        let mods = r.u16()?;
        let grab = Grab { client: c, window, owner_events: owner != 0, mask, xi: None, cursor, sync_pointer: pm == 0, sync_keyboard: km == 0, passive: true, implicit: false, key: 0 };
        self.add_passive(Passive { client: c, key: false, detail, mods, grab }, window)
    }

    pub fn grab_key(&mut self, c: u32, owner: u8, r: &mut Rd) -> XResult {
        let window = self.win_arg(r)?;
        let (mods, detail, pm, km) = (r.u16()?, r.u8()?, r.u8()?, r.u8()?);
        let grab = Grab { client: c, window, owner_events: owner != 0, mask: 0, xi: None, cursor: None, sync_pointer: pm == 0, sync_keyboard: km == 0, passive: true, implicit: false, key: detail };
        self.add_passive(Passive { client: c, key: true, detail, mods, grab }, window)
    }

    pub fn ungrab_passive(&mut self, c: u32, key: bool, detail: u8, r: &mut Rd) -> XResult {
        let w = self.win_arg(r)?;
        let mods = r.u16()?;
        self.remove_passive(c, w, key, detail, mods);
        Ok(())
    }
    pub fn remove_passive(&mut self, c: u32, w: u32, key: bool, detail: u8, mods: u16) {
        self.wins.get_mut(&w).unwrap().grabs.retain(|g| !(g.client == c && g.key == key && (detail == 0 || g.detail == detail) && (mods == ANY_MOD || g.mods == mods)));
    }

    pub fn change_grab(&mut self, c: u32, r: &mut Rd) -> XResult {
        let cursor = self.cursor_arg(r)?;
        let (t, mask) = (r.u32()?, r.u16()? as u32);
        let ok = self.time_ok(t, self.input.times.0);
        if let Some(g) = self.input.pointer.as_mut().filter(|g| g.client == c && !g.implicit && ok) {
            (g.cursor, g.mask) = (cursor, mask);
            self.update_cursor();
        }
        Ok(())
    }

    pub fn allow_events(&mut self, c: u32, mode: u8, r: &mut Rd) -> XResult {
        r.u32()?;
        if mode > 7 {
            return Err(XErr(BAD_VALUE, mode as u32));
        }
        self.allow(c, mode)
    }
    pub fn allow(&mut self, c: u32, mode: u8) -> XResult {
        let has = |g: &Option<Grab>| g.as_ref().is_some_and(|g| g.client == c);
        let (p, k) = (has(&self.input.pointer), has(&self.input.keyboard));
        if !(p || k) {
            return Ok(());
        }
        match mode {
            0 | 1 => {
                self.input.frozen.0 = false;
                self.input.once.0 = mode == 1;
            }
            3 | 4 => {
                self.input.frozen.1 = false;
                self.input.once.1 = mode == 4;
            }
            2 | 5 => {
                let Some((d, w)) = self.input.replay.take() else { return Ok(()) };
                if d.is_key() != (mode == 5) {
                    self.input.replay = Some((d, w));
                    return Ok(());
                }
                // The event is processed again as if the grab had not been there.
                let rest = std::mem::take(&mut self.input.queue);
                if let Dev::Button { n, .. } = d {
                    self.end_pointer_grab();
                    self.input.buttons &= !(1u16 << (7 + n.min(8)));
                } else {
                    self.end_keyboard_grab();
                }
                if let Dev::Key { code, .. } = d {
                    self.input.down[code as usize] = false;
                }
                self.handle(d, Some(w));
                self.input.queue.extend(rest);
            }
            _ => {
                self.input.frozen = (false, false);
                self.input.once = (mode == 7, mode == 7);
            }
        }
        self.thaw();
        Ok(())
    }

    // ------------------------------------------------------------ enter, leave, focus

    fn ancestors(&self, mut w: u32) -> Vec<u32> {
        let mut v = vec![];
        while let Some(x) = self.wins.get(&w) {
            v.push(w);
            w = x.parent;
        }
        v
    }

    /// The windows between two, as (window, entering, detail) in the order of their events.
    fn route(&self, from: u32, to: u32) -> Vec<(u32, bool, u8)> {
        const ANCESTOR: u8 = 0;
        const VIRTUAL: u8 = 1;
        const INFERIOR: u8 = 2;
        const NONLINEAR: u8 = 3;
        const NONLINEAR_VIRTUAL: u8 = 4;
        let (a, b) = (self.ancestors(from), self.ancestors(to));
        if a.is_empty() {
            return b.iter().take(1).map(|w| (*w, true, NONLINEAR)).collect();
        }
        let mut out = vec![];
        if let Some(i) = b.iter().position(|w| *w == from) {
            out.push((from, false, INFERIOR));
            out.extend(b[1..i].iter().rev().map(|w| (*w, true, VIRTUAL)));
            out.push((to, true, ANCESTOR));
        } else if let Some(i) = a.iter().position(|w| *w == to) {
            out.push((from, false, ANCESTOR));
            out.extend(a[1..i].iter().map(|w| (*w, false, VIRTUAL)));
            out.push((to, true, INFERIOR));
        } else {
            let shared = a.iter().rev().zip(b.iter().rev()).take_while(|(x, y)| x == y).count();
            out.push((from, false, NONLINEAR));
            out.extend(a[1..a.len().saturating_sub(shared).max(1)].iter().map(|w| (*w, false, NONLINEAR_VIRTUAL)));
            out.extend(b[1..b.len().saturating_sub(shared).max(1)].iter().rev().map(|w| (*w, true, NONLINEAR_VIRTUAL)));
            out.push((to, true, NONLINEAR));
        }
        out
    }

    fn crossing(&mut self, from: u32, to: u32, mode: u8) {
        if from == to {
            return;
        }
        for (w, enter, detail) in self.route(from, to) {
            let mask = if enter { ENTER } else { LEAVE };
            let mut e = self.event_for(if enter { 7 } else { 8 }, detail, w, w);
            let kind = if enter { 7 } else { 8 };
            let holder = self.input.pointer.as_ref().filter(|g| !g.implicit || mode == 0).map(|g| (g.client, g.window, g.owner_events, g.xi));
            let mut xi: Vec<u32> = self.xi_selecting(w, kind).iter().map(|c| c.0).collect();
            if let Some((c, win, all, m)) = holder {
                xi.retain(|x| all && *x == c);
                if xi.is_empty() && w == win && m.is_some_and(|m| m >> kind & 1 != 0) {
                    xi.push(c);
                }
            }
            for c in xi {
                self.xi_send(c, kind, detail as u32, w, 0, mode, 0);
            }
            let f = self.input.focus;
            let focused = f == 1 || f == w || (f > 1 && self.is_inside(w, f));
            (e.b[30], e.b[31]) = (mode, 2 | focused as u8);
            match &self.input.pointer {
                Some(g) if !g.implicit || mode == 0 => {
                    let (c, win, all, gm) = (g.client, g.window, g.owner_events, g.mask);
                    if (all && self.selecting(w, mask).contains(&c)) || (w == win && gm & mask != 0) {
                        self.send(c, &e);
                    }
                }
                _ => {
                    self.deliver(w, mask, &e);
                }
            }
        }
    }

    pub fn focus_to(&mut self, to: u32, revert: u8, time: u32) {
        let from = self.input.focus;
        (self.input.focus, self.input.revert, self.input.focus_time) = (to, revert, time);
        if from == to {
            return;
        }
        // None and PointerRoot are outside of all windows: the whole way from the root is told.
        let steps: Vec<(u32, bool, u8)> = match (from > 1, to > 1) {
            (true, true) => self.route(from, to),
            (true, false) => {
                let mut v = vec![(from, false, 3)];
                v.extend(self.ancestors(from).iter().skip(1).map(|w| (*w, false, 4)));
                v.push((ROOT, true, if to == 1 { 6 } else { 7 }));
                v
            }
            (false, true) => {
                let mut v = vec![(ROOT, false, if from == 1 { 6 } else { 7 })];
                v.extend(self.ancestors(to).iter().skip(1).rev().map(|w| (*w, true, 4)));
                v.push((to, true, 3));
                v
            }
            _ => vec![(ROOT, false, if from == 1 { 6 } else { 7 }), (ROOT, true, if to == 1 { 6 } else { 7 })],
        };
        let mode = if self.input.keyboard.is_some() { 3 } else { 0 };
        let keys = self.key_bits();
        for (w, into, detail) in steps {
            let e = Ev::new(if into { 9 } else { 10 }, detail).u32(w).u8(mode);
            self.xi_focus(w, into, detail, mode);
            if self.deliver(w, FOCUS_CHANGE, &e) && into {
                let mut k = Ev::new(11, 0);
                k.b[1..].copy_from_slice(&keys[1..]);
                self.deliver(w, KEYMAP_STATE, &k);
            }
        }
    }

    pub fn set_focus(&mut self, _c: u32, revert: u8, r: &mut Rd) -> XResult {
        let (w, t) = (r.u32()?, r.u32()?);
        self.focus_request(w, revert, t)
    }
    pub fn focus_request(&mut self, w: u32, revert: u8, t: u32) -> XResult {
        if w > 1 {
            if !self.wins.contains_key(&w) {
                return Err(XErr(BAD_WINDOW, w));
            }
            if !self.viewable(w) {
                return Err(XErr(BAD_MATCH, w));
            }
        }
        if self.time_ok(t, self.input.focus_time) {
            let time = if t == 0 { self.now() } else { t };
            if let Some(top) = self.top_of(w).filter(|t| !self.rooted && self.top_of(self.input.focus) != Some(*t) && !self.wins[t].popup) {
                self.host.send(HostCmd::Focus(top));
            }
            self.focus_to(w, revert, time);
        }
        Ok(())
    }

    pub fn query_pointer(&mut self, c: u32, r: &mut Rd) -> XResult {
        let w = self.win_arg(r)?;
        self.input.hinted = None;
        // Also when the pointer is over other programs of this computer.
        let (x, y) = self.host.pointer().filter(|_| !self.rooted).unwrap_or((self.input.x, self.input.y));
        let (ox, oy) = self.origin(w);
        let child = if w == ROOT && !self.rooted { self.input.top.unwrap_or(0) } else { self.child_at(w, x - ox, y - oy).unwrap_or(0) };
        let state = self.state();
        self.reply(c, 1, |r| {
            r.u32(ROOT).u32(child).i16(x).i16(y).i16(x - ox).i16(y - oy).u16(state);
        });
        Ok(())
    }

    pub fn warp(&mut self, r: &mut Rd) -> XResult {
        let (src, dst) = (r.u32()?, r.u32()?);
        let (sx, sy, sw, sh, dx, dy) = (r.i16()?, r.i16()?, r.d16()?, r.d16()?, r.i16()?, r.i16()?);
        for w in [src, dst] {
            if w != 0 && !self.wins.contains_key(&w) {
                return Err(XErr(BAD_WINDOW, w));
            }
        }
        if src != 0 {
            let (ox, oy) = self.origin(src);
            let win = &self.wins[&src];
            let (sw, sh) = (if sw == 0 { win.w - sx } else { sw }, if sh == 0 { win.h - sy } else { sh });
            let (x, y) = (self.input.x - ox, self.input.y - oy);
            if x < sx || y < sy || x >= sx + sw || y >= sy + sh {
                return Ok(());
            }
        }
        self.warp_to(dst, dx, dy)
    }
    /// Moves the pointer to a place of a window, or by that much when there is none.
    pub fn warp_to(&mut self, dst: u32, dx: i32, dy: i32) -> XResult {
        if dst != 0 && !self.wins.contains_key(&dst) {
            return Err(XErr(BAD_WINDOW, dst));
        }
        let (ox, oy) = if dst == 0 { (self.input.x, self.input.y) } else { self.origin(dst) };
        let (x, y) = ((ox + dx).clamp(0, self.screen.w - 1), (oy + dy).clamp(0, self.screen.h - 1));
        self.host.send(HostCmd::Warp(x, y));
        let win = self.top_at(x, y);
        self.device(Dev::Motion { win, x, y });
        Ok(())
    }
    pub fn top_at(&self, x: i32, y: i32) -> Option<u32> {
        if self.rooted { Some(ROOT) } else { self.child_at(ROOT, x, y) }
    }

    /// Shows the cursor of the innermost window that has one, or the grab's.
    pub fn update_cursor(&mut self) {
        let grabbed = self.input.pointer.as_ref().and_then(|g| g.cursor.clone());
        let start = match &self.input.pointer {
            Some(g) if self.input.win != g.window && !self.is_inside(self.input.win, g.window) => g.window,
            _ => self.input.win,
        };
        let hidden = self.cursor_hidden();
        let found = grabbed.or_else(|| self.ancestors(start).iter().find_map(|w| self.wins[w].cursor.clone()));
        let key = if hidden { 1 } else { found.as_ref().map_or(0, |c| std::sync::Arc::as_ptr(&c.def) as usize) };
        if key != self.shown_cursor {
            self.shown_cursor = key;
            self.input.cursor = if hidden { Some(std::sync::Arc::new(CursorDef { standard: None, w: 1, h: 1, hot: (0, 0), argb: vec![0] })) } else { found.map(|c| c.def.clone()) };
            self.host.send(HostCmd::Cursor(self.input.cursor.clone()));
            self.cursor_changed();
        }
    }

    // ------------------------------------------------------------ things that go away

    /// A window is no longer shown: grabs on it end, and the focus leaves it.
    pub fn input_window_hidden(&mut self) {
        if self.input.pointer.as_ref().is_some_and(|g| !self.viewable(g.window)) {
            self.end_pointer_grab();
        }
        if self.input.keyboard.as_ref().is_some_and(|g| !self.viewable(g.window)) {
            self.end_keyboard_grab();
        }
        let f = self.input.focus;
        if f > 1 && !self.viewable(f) {
            let to = match self.input.revert {
                2 => self.ancestors(f).into_iter().skip(1).find(|w| self.viewable(*w)).unwrap_or(0),
                v => v as u32,
            };
            let now = self.now();
            self.focus_to(to, 0, now);
        }
    }

    pub fn input_window_gone(&mut self, id: u32) {
        let i = &mut self.input;
        if i.win == id {
            i.win = self.wins.get(&id).map_or(ROOT, |w| w.parent);
        }
        if i.top == Some(id) {
            i.top = None;
        }
        if i.focus == id {
            i.focus = 0;
        }
    }

    pub fn input_client_gone(&mut self, c: u32) {
        if self.input.pointer.as_ref().is_some_and(|g| g.client == c) {
            self.end_pointer_grab();
        }
        if self.input.keyboard.as_ref().is_some_and(|g| g.client == c) {
            self.end_keyboard_grab();
        }
    }
}
